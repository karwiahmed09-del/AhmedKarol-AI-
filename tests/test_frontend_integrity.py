from __future__ import annotations

import re
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SERVER = ROOT / "app" / "server.py"


class FrontendIntegrityTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.source = SERVER.read_text(encoding="utf-8")
        cls.function_source = (ROOT / "supabase" / "functions" / "document-intelligence" / "index.ts").read_text(encoding="utf-8")
        cls.parser_source = (ROOT / "supabase" / "functions" / "document-intelligence" / "requirement-parser.ts").read_text(encoding="utf-8")
        cls.portal_source = (ROOT / "supabase" / "functions" / "customer-portal" / "index.ts").read_text(encoding="utf-8")

    def test_inline_javascript_parses(self) -> None:
        scripts = re.findall(
            r"<script\b(?![^>]*\bsrc=)[^>]*>([\s\S]*?)</script>",
            self.source,
            flags=re.IGNORECASE,
        )
        self.assertGreater(len(scripts), 0, "No inline JavaScript was found")
        for index, script in enumerate(scripts, start=1):
            with tempfile.NamedTemporaryFile(
                mode="w", suffix=f"-inline-{index}.js", encoding="utf-8"
            ) as handle:
                handle.write(script)
                handle.flush()
                result = subprocess.run(
                    ["node", "--check", handle.name],
                    capture_output=True,
                    text=True,
                    check=False,
                )
            self.assertEqual(
                result.returncode,
                0,
                f"Inline script {index} has a JavaScript syntax error:\n{result.stderr}",
            )

    def test_supabase_auth_forms_require_cloudflare_turnstile(self) -> None:
        self.assertIn("challenges.cloudflare.com/turnstile/v0/api.js", self.source)
        self.assertIn('id="bidlens-turnstile"', self.source)
        self.assertIn('sitekey:"0x4AAAAAAHCZ_9tAMkEk-xsi"', self.source)
        self.assertIn("options:{captchaToken:window.bidLensCaptchaToken}", self.source)
        self.assertIn("captchaToken:window.bidLensCaptchaToken", self.source)
        self.assertIn("window.resetBidLensCaptcha()", self.source)
        self.assertIn("Complete the security verification first.", self.source)

    def test_document_upload_formats_match_extractor_support(self) -> None:
        self.assertIn('accept=".pdf,.docx,.xls,.xlsx,.csv,.txt"', self.source)
        self.assertNotIn('"application/msword"', self.source)
        self.assertIn('["pdf","docx","xls","xlsx","csv","txt"]', self.source)

    def test_document_list_uses_authenticated_server_catalog(self) -> None:
        self.assertIn('documentIntel("list",{})', self.source)
        self.assertIn('if (action === "list")', self.function_source)
        self.assertIn('admin.storage', self.function_source)
        self.assertIn('tender_document_analyses', self.function_source)
        self.assertIn('const folder = orgId + "/" + user.id', self.function_source)
        self.assertIn('const path = folder + "/" + file.name', self.function_source)

    def test_ai_status_recognizes_cloudflare_fallback(self) -> None:
        self.assertIn('ai_primary_provider: "Cloudflare Workers AI"', self.function_source)
        self.assertIn('ai_secondary_provider: "OpenAI API"', self.function_source)
        self.assertIn('ai_configured: true', self.function_source)
        self.assertIn('openai_chat_available: null', self.function_source)
        self.assertIn('ocr_availability_verified: false', self.function_source)
        self.assertIn('AI assistant is active via Cloudflare Workers AI', self.source)
        self.assertIn('Scanned-PDF visual OCR requires a valid OpenAI vision key', self.source)

    def test_document_health_is_liveness_only(self) -> None:
        start = self.function_source.index('if (req.method === "GET" && new URL(req.url).searchParams.get("action") === "health")')
        end = self.function_source.index('if (req.method !== "POST")', start)
        health = self.function_source[start:end]
        self.assertNotIn("checkOpenAIProvider()", health)
        self.assertIn('ai_provider_status: "not_probed_by_health"', health)
        self.assertIn("openai_chat_available: null", health)

    def test_cloudflare_is_primary_and_openai_is_secondary_chat_provider(self) -> None:
        cloudflare = self.function_source.index("Cloudflare Workers AI is the configured low-cost primary chat provider")
        openai = self.function_source.index("OpenAI is secondary: a quota/rate-limit error must not block the Cloudflare path")
        self.assertLess(cloudflare, openai)
        self.assertIn("cloudflare_http_", self.function_source[cloudflare:openai])
        self.assertIn("openai_http_", self.function_source[openai:])

    def test_assessment_treats_date_only_deadlines_as_inclusive_days(self) -> None:
        self.assertIn("dateOnlyDeadline ? deadlineRaw + ", self.portal_source)
        self.assertIn("T23:59:59.999Z", self.portal_source)
        self.assertIn("/^\\d{4}-\\d{2}-\\d{2}$/", self.portal_source)
        self.assertIn("deadline_interpretation: dateOnlyDeadline ?", self.portal_source)
        self.assertIn('method: "deterministic_weighted_rules_v5"', self.portal_source)
        self.assertIn("if (regionKnown && !regionMatch)", self.portal_source)

    def test_document_extract_is_scoped_to_authenticated_user(self) -> None:
        self.assertIn("pathParts[0] !== orgId", self.function_source)
        self.assertIn("pathParts[1] !== user.id", self.function_source)
        self.assertIn("pathParts.length !== 3", self.function_source)

    def test_document_detector_includes_arabic_procurement_clauses(self) -> None:
        arabic_terms = (
            "شروط",
            "المشاركة",
            "الابتدائي",
            "النهائي",
            "القدرة",
            "المالية",
            "السابقة",
            "المواصفات",
            "التقييم",
            "التسليم",
            "الجبائية",
            "صلاحية",
            "العروض",
            "معلوم",
            "كراس",
        )
        for term in arabic_terms:
            self.assertIn(term, self.parser_source)
        self.assertIn('[PAGE " + n + "]', self.function_source)
        self.assertIn("pdfTextLines(content.items as any[])", self.function_source)

    def test_document_parser_uses_stored_extension_not_client_display_name(self) -> None:
        self.assertIn("const storedFileName = pathParts[2]", self.function_source)
        self.assertIn('new Set(["pdf", "docx", "xls", "xlsx", "csv", "txt"])', self.function_source)
        self.assertIn("const ext = storedFileName.split", self.function_source)

    def test_document_extraction_reports_truncated_content(self) -> None:
        self.assertIn("truncatedPages: doc.numPages > 300", self.function_source)
        self.assertIn("text_truncated: textTruncated", self.function_source)
        self.assertIn("pages_truncated: extracted.truncatedPages === true", self.function_source)
        self.assertIn("const warnings = [", self.function_source)

    def test_frontend_displays_document_extraction_warnings(self) -> None:
        self.assertIn("Array.isArray(result.warnings)", self.source)
        self.assertIn("extractionWarnings.join", self.source)

    def test_referenced_dom_ids_exist(self) -> None:
        html_ids = set(re.findall(r"""\bid=["']([^"']+)["']""", self.source))
        referenced_ids = set(re.findall(r"""\$\(["']([^"']+)["']\)""", self.source))
        missing = sorted(referenced_ids - html_ids)
        self.assertEqual(missing, [], f"JavaScript references missing DOM IDs: {missing}")


if __name__ == "__main__":
    unittest.main()
