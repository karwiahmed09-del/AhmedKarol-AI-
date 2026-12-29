from __future__ import annotations

import io
import os
import unittest
from unittest.mock import patch

from docx import Document
from openpyxl import Workbook
from pypdf import PdfWriter

from app.bid_analysis.engine import analyse_document, build_analysis_payload, compare_bids
from app.bid_analysis.extraction import MAX_FILE_BYTES, ExtractedDocument, extract_document
from app.bid_analysis.schemas import Evidence, Requirement, validate_analysis_payload
from app.bid_analysis.routes import AuthenticationError, _authenticate_workspace
from starlette.requests import Request


class DocumentExtractionTests(unittest.TestCase):
    def test_extracts_plain_text_and_preserves_arabic(self):
        text = "آخر أجل لتقديم العروض 2027-02-12\nيجب تقديم شهادة المطابقة الفنية."
        result = extract_document("tender.txt", text.encode("utf-8"))
        self.assertIn("آخر أجل", result.text)
        self.assertIn("2027-02-12", result.text)
        self.assertEqual(result.extension, "txt")

    def test_extracts_docx_paragraphs_and_tables(self):
        document = Document()
        document.add_paragraph("The bidder must submit a valid technical certificate.")
        table = document.add_table(rows=2, cols=2)
        table.cell(0, 0).text = "Item"
        table.cell(0, 1).text = "Quantity"
        table.cell(1, 0).text = "Medical monitor"
        table.cell(1, 1).text = "20"
        output = io.BytesIO()
        document.save(output)
        result = extract_document("requirements.docx", output.getvalue())
        self.assertIn("technical certificate", result.text)
        self.assertIn("Medical monitor | 20", result.text)

    def test_extracts_xlsx_sheets(self):
        workbook = Workbook()
        sheet = workbook.active
        sheet.title = "Price Schedule"
        sheet.append(["Description", "Qty", "Unit Price"])
        sheet.append(["Ventilator", 12, 2500])
        output = io.BytesIO()
        workbook.save(output)
        result = extract_document("prices.xlsx", output.getvalue())
        self.assertIn("[SHEET: Price Schedule]", result.text)
        self.assertIn("Ventilator | 12 | 2500", result.text)
        self.assertEqual(result.page_count, 1)

    def test_extracts_csv(self):
        result = extract_document("prices.csv", b"Item,Qty,Price\nPump,3,1200\n")
        self.assertIn("Pump | 3 | 1200", result.text)

    def test_extracts_pdf_and_reports_page_count(self):
        writer = PdfWriter()
        writer.add_blank_page(width=300, height=300)
        output = io.BytesIO()
        writer.write(output)
        result = extract_document("blank.pdf", output.getvalue())
        self.assertEqual(result.page_count, 1)
        self.assertIn("Very little text", " ".join(result.warnings))

    def test_ocr_extracts_text_from_image_only_pdf(self):
        from PIL import Image, ImageDraw, ImageFont
        import pytesseract

        try:
            pytesseract.get_tesseract_version()
        except Exception:
            self.skipTest("Tesseract is not installed in this environment")

        image = Image.new("RGB", (2400, 900), "white")
        draw = ImageDraw.Draw(image)
        font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 78)
        draw.text((70, 180), "SUBMISSION DEADLINE 2027-02-12", fill="black", font=font)
        draw.text((70, 420), "آخر أجل لتقديم العروض", fill="black", font=font, direction="rtl")
        output = io.BytesIO()
        image.save(output, format="PDF", resolution=200.0)

        result = extract_document("scanned-notice.pdf", output.getvalue())
        self.assertIn("2027", result.text)
        self.assertIn("آخر أجل", result.text)
        self.assertTrue(any("OCR-processed" in warning for warning in result.warnings))

    def test_rejects_unsupported_and_mismatched_formats(self):
        with self.assertRaisesRegex(ValueError, "Unsupported format"):
            extract_document("payload.exe", b"not a document")
        with self.assertRaisesRegex(ValueError, "not a PDF"):
            extract_document("fake.pdf", b"not a PDF")

    def test_rejects_empty_and_oversized_files(self):
        with self.assertRaisesRegex(ValueError, "empty"):
            extract_document("empty.txt", b"")
        with self.assertRaisesRegex(ValueError, "25 MiB"):
            extract_document("large.txt", b"x" * (MAX_FILE_BYTES + 1))

    def test_rejects_corrupt_office_archive(self):
        with self.assertRaisesRegex(ValueError, "damaged"):
            extract_document("broken.docx", b"PK\x03\x04invalid")


class WorkspaceAuthorizationTests(unittest.TestCase):
    def _request(self, authorization):
        return Request({
            "type": "http", "method": "POST", "path": "/api/bid-analysis/analyze",
            "headers": [(b"authorization", authorization.encode("ascii"))],
            "query_string": b"", "server": ("localhost", 10000),
            "client": ("127.0.0.1", 12345), "scheme": "http",
        })

    @patch.dict(os.environ, {"SUPABASE_URL": "https://example.supabase.co", "SUPABASE_PUBLISHABLE_KEY": "sb_publishable_test"})
    @patch("app.bid_analysis.routes._supabase_get")
    def test_workspace_access_requires_valid_user_and_membership(self, get_data):
        import uuid
        user_id = str(uuid.uuid4())
        organization_id = str(uuid.uuid4())
        get_data.side_effect = [
            {"id": user_id},
            [{"organization_id": organization_id, "user_id": user_id, "role": "member"}],
        ]
        actor = _authenticate_workspace(self._request("Bearer " + "a" * 32), organization_id)
        self.assertEqual(actor["user_id"], user_id)
        self.assertEqual(actor["organization_id"], organization_id)
        self.assertEqual(actor["role"], "member")

    @patch.dict(os.environ, {"SUPABASE_URL": "https://example.supabase.co", "SUPABASE_PUBLISHABLE_KEY": "sb_publishable_test"})
    def test_workspace_access_rejects_missing_bearer_token(self):
        import uuid
        with self.assertRaises(AuthenticationError):
            _authenticate_workspace(self._request(""), str(uuid.uuid4()))


class TenderAnalysisTests(unittest.TestCase):
    def setUp(self):
        self.tender_text = (
            "Submission deadline: 2027-02-12.\n"
            "The bidder must submit a valid ISO 9001 certificate.\n"
            "Technical specifications must include a neonatal ventilator.\n"
            "Delivery period must not exceed 60 days.\n"
            "Bid security is mandatory for every lot.\n"
            "Grand total: 100000 TND."
        )
        self.tender = ExtractedDocument("tender.txt", "txt", self.tender_text, None, False, ())

    @patch("app.bid_analysis.engine.enrich_requirements", return_value=([], "not_configured"))
    def test_analysis_extracts_deadline_requirements_and_currency(self, _ai):
        result = analyse_document(self.tender)
        self.assertEqual(result.deadline, "2027-02-12")
        self.assertEqual(result.currency, "TND")
        self.assertGreaterEqual(len(result.requirements), 3)
        self.assertTrue(any(item.mandatory for item in result.requirements))
        payload = build_analysis_payload(self.tender)
        validate_analysis_payload({
            "document_name": payload["document_name"],
            "requirements": payload["requirements"],
            "line_items": payload["line_items"],
            "risks": payload["risks"],
        })

    @patch(
        "app.bid_analysis.engine.enrich_requirements",
        return_value=(
            [Requirement(
                id="AI-REQ-001",
                category="certifications",
                description="A requirement invented by a mismatched AI category",
                mandatory=True,
                evidence=Evidence(
                    document="tender.txt",
                    page=None,
                    excerpt="The contracting authority is the Ministry of Health.",
                ),
            )],
            "validated_cloudflare_ai",
        ),
    )
    def test_ai_cannot_assign_a_category_not_supported_by_its_evidence(self, _ai):
        result = analyse_document(self.tender)
        self.assertFalse(any(
            item.description == "A requirement invented by a mismatched AI category"
            for item in result.requirements
        ))

    @patch("app.bid_analysis.engine.enrich_requirements", return_value=([], "not_configured"))
    def test_comparison_is_deterministic_and_explains_scores(self, _ai):
        tender = analyse_document(self.tender)
        bids = [
            ("bid-a.txt", "We submit ISO 9001 certificate. Neonatal ventilator included. Delivery within 45 days. Bid security provided. Grand total: 90000 TND."),
            ("bid-b.txt", "We submit ISO 9001 certificate. Neonatal ventilator included. Delivery within 60 days. Bid security provided. Grand total: 100000 TND."),
        ]
        first = compare_bids(tender, bids)
        second = compare_bids(tender, bids)
        self.assertEqual(first, second)
        self.assertTrue(first["price_comparison_enabled"])
        self.assertEqual(first["currency"], "TND")
        self.assertEqual(first["bids"][0]["bid_name"], "bid-a.txt")
        self.assertEqual(first["bids"][0]["rank"], 1)
        self.assertTrue(any(item["bid_evidence"] for item in first["bids"][0]["requirements"]))
        self.assertEqual(sum(v["max"] for v in first["bids"][0]["score_breakdown"].values()), 100)
        self.assertIn("not legal eligibility", first["disclaimer"])

    @patch("app.bid_analysis.engine.enrich_requirements", return_value=([], "not_configured"))
    def test_missing_mandatory_clause_triggers_review_not_automatic_disqualification(self, _ai):
        tender = analyse_document(self.tender)
        bid = (
            "bid-missing.txt",
            "Technical solution includes neonatal ventilator. Delivery within 45 days. "
            "Grand total: 90000 TND.",
        )
        result = compare_bids(tender, [bid])
        screening = result["bids"][0]["eligibility_screening"]
        self.assertEqual(screening["status"], "disqualification_review_required")
        self.assertTrue(screening["missing_mandatory_requirement_ids"])
        self.assertEqual(screening["decision"], "manual_legal_review_required")
        self.assertNotEqual(result["bids"][0]["readiness"], "disqualified")

    @patch("app.bid_analysis.engine.enrich_requirements", return_value=([], "not_configured"))
    def test_mixed_currencies_disable_price_ranking(self, _ai):
        tender = analyse_document(self.tender)
        bids = [
            ("bid-a.txt", "Technical solution. Grand total: 90000 TND."),
            ("bid-b.txt", "Technical solution. Grand total: 80000 EUR."),
        ]
        result = compare_bids(tender, bids)
        self.assertFalse(result["price_comparison_enabled"])
        self.assertTrue(all(item["rank"] is None for item in result["bids"]))
        self.assertTrue(all(any(r["code"] == "PRICE_NOT_COMPARABLE" for r in item["risks"]) for item in result["bids"]))

    def test_invalid_structured_output_is_rejected(self):
        with self.assertRaises(ValueError):
            validate_analysis_payload({"document_name": "x", "requirements": "not-list", "line_items": [], "risks": []})

    def test_non_finite_numeric_output_is_rejected(self):
        payload = {
            "document_name": "bid.xlsx",
            "requirements": [],
            "line_items": [{
                "description": "Ventilator", "quantity": float("nan"),
                "unit_price": 100.0, "total_price": 100.0, "currency": "TND",
                "evidence": {"document": "bid.xlsx", "page": 1, "excerpt": "Ventilator 1 100 TND"},
            }],
            "risks": [],
        }
        with self.assertRaises(ValueError):
            validate_analysis_payload(payload)


if __name__ == "__main__":
    unittest.main()
