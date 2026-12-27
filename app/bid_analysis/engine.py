"""Evidence-grounded extraction, risk detection and deterministic bid scoring."""
from __future__ import annotations

import re
import unicodedata
from collections import Counter
from datetime import date
from typing import Any

from .extraction import ExtractedDocument
from .ai import enrich_requirements
from .schemas import DocumentAnalysis, Evidence, LineItem, Requirement, Risk, validate_analysis_payload

CATEGORY_RULES: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("submission_deadline", re.compile(r"deadline|closing date|submission date|date limite|dernier délai|آخر أجل|آخر موعد|تاريخ غلق|موعد تقديم", re.I)),
    ("eligibility", re.compile(r"eligib|qualification|conditions? de participation|conditions? d.admission|شروط المشاركة|شروط الأهلية|شروط القبول", re.I)),
    ("financial_capacity", re.compile(r"financial capacity|annual turnover|chiffre d.affaires|capacité financière|رقم المعاملات|القدرة المالية|القوائم المالية", re.I)),
    ("technical_specifications", re.compile(r"technical specification|technical requirement|spécification technique|fiche technique|المواصفات الفنية|الشروط الفنية|الخصائص الفنية", re.I)),
    ("bid_security", re.compile(r"bid security|tender guarantee|cautionnement provisoire|garantie provisoire|ضمان مؤقت|الضمان الوقتي|كفالة المشاركة", re.I)),
    ("performance_security", re.compile(r"performance security|performance bond|cautionnement définitif|garantie de bonne exécution|الضمان النهائي|حسن التنفيذ", re.I)),
    ("delivery", re.compile(r"delivery period|delivery date|délai de livraison|lieu de livraison|مدة التسليم|آجال التسليم|مكان التسليم", re.I)),
    ("experience", re.compile(r"relevant experience|similar contracts|références techniques|marchés similaires|الخبرة السابقة|الصفقات المماثلة", re.I)),
    ("certifications", re.compile(r"certificate|certification|ISO\s*9001|attestation fiscale|registre national|شهادة|السجل الوطني للمؤسسات", re.I)),
    ("payment_terms", re.compile(r"payment terms|payment conditions|conditions de paiement|modalités de paiement|شروط الدفع|آجال الخلاص", re.I)),
    ("warranty", re.compile(r"warranty|guarantee period|garantie pièces|période de garantie|مدة الضمان|الضمان الفني", re.I)),
    ("training_support", re.compile(r"training|maintenance|technical support|formation|assistance technique|الصيانة|التكوين|الدعم الفني", re.I)),
)

MANDATORY_WORDS = re.compile(r"\b(must|required|shall|mandatory|obligatoire|doit|devra|exigé|exigée|impératif|condition préalable)\b|يجب|يتعين|يشترط|إجباري|إلزامي", re.I)
DATE_PATTERNS = (
    re.compile(r"\b(20\d{2})[-/](\d{1,2})[-/](\d{1,2})\b"),
    re.compile(r"\b(\d{1,2})[./-](\d{1,2})[./-](20\d{2})\b"),
)
CURRENCY_PATTERNS = (
    ("TND", re.compile(r"\b(?:TND|DT|TNDs?|dinars?\s*(?:tunisiens?)?)\b|دينار(?:\s*تونسي)?", re.I)),
    ("EUR", re.compile(r"\b(?:EUR|€|euros?)\b", re.I)),
    ("USD", re.compile(r"\b(?:USD|US\$|dollars?)\b", re.I)),
    ("GBP", re.compile(r"\b(?:GBP|£|pounds?)\b", re.I)),
    ("MAD", re.compile(r"\b(?:MAD|dirhams?)\b", re.I)),
    ("SAR", re.compile(r"\b(?:SAR|riyal(?:s)?)\b", re.I)),
)
AMOUNT_RE = re.compile(r"(?<![\w/])(?:\d{1,3}(?:[ ,.\u00a0]\d{3})+|\d+)(?:[,.]\d{1,2})?(?!\w)")
LINE_ITEM_RE = re.compile(
    r"(?P<description>.{4,100}?)\s+(?P<qty>\d+(?:[,.]\d+)?)\s+"
    r"(?P<unit>[A-Za-zÀ-ÿء-ي]{1,18})?\s*(?P<price>\d[\d ,.]*[,.]\d{1,2}|\d[\d ,.]{2,})"
    r"(?:\s+(?P<total>\d[\d ,.]*[,.]\d{1,2}|\d[\d ,.]{2,}))?$"
)


def _clean(value: str) -> str:
    return re.sub(r"\s+", " ", unicodedata.normalize("NFKC", value)).strip()


def _currency(text: str) -> str | None:
    found = [code for code, pattern in CURRENCY_PATTERNS if pattern.search(text)]
    return found[0] if len(found) == 1 else None


def _date_from_text(text: str) -> str | None:
    for line in text.splitlines():
        if not re.search(r"deadline|closing|submission|date limite|dernier délai|آخر أجل|آخر موعد|تاريخ غلق|موعد تقديم|réception des offres|remise des offres", line, re.I):
            continue
        for index, pattern in enumerate(DATE_PATTERNS):
            match = pattern.search(line)
            if not match:
                continue
            parts = [int(value) for value in match.groups()]
            year, month, day = (parts if index == 0 else (parts[2], parts[1], parts[0]))
            try:
                return date(year, month, day).isoformat()
            except ValueError:
                continue
    return None


def _evidence(document: str, line: str, page: int | None = None) -> Evidence:
    return Evidence(document=document, page=page, excerpt=_clean(line)[:700])


def _page_for_line(line: str, full_text: str) -> int | None:
    before = full_text.find(line)
    if before < 0:
        return None
    return len(re.findall(r"\[PAGE\s+\d+\]", full_text[:before], re.I)) or None


def analyse_document(document: ExtractedDocument) -> DocumentAnalysis:
    text = document.text
    language = "ar" if re.search(r"[\u0600-\u06ff]", text) else "fr" if re.search(r"\b(le|la|les|des|offre|marché|soumission)\b", text, re.I) else "en"
    requirements: list[Requirement] = []
    seen: set[tuple[str, str]] = set()
    for raw_line in text.splitlines():
        line = _clean(raw_line)
        if len(line) < 12:
            continue
        for category, pattern in CATEGORY_RULES:
            if pattern.search(line):
                key = (category, line.casefold())
                if key in seen:
                    continue
                seen.add(key)
                requirements.append(Requirement(
                    id=f"REQ-{len(requirements)+1:03d}",
                    category=category,
                    description=line[:500],
                    mandatory=bool(MANDATORY_WORDS.search(line)),
                    evidence=_evidence(document.file_name, line, _page_for_line(raw_line, text)),
                ))
                break

    ai_requirements, ai_status = enrich_requirements(text, document.file_name)
    deterministic_evidence = {item.evidence.excerpt.casefold() for item in requirements}
    for ai_requirement in ai_requirements:
        if ai_requirement.evidence.excerpt.casefold() in deterministic_evidence:
            continue
        # AI may propose structure, but it cannot invent a category: the cited
        # source excerpt must independently match the deterministic category rule.
        category_rule = next(
            (pattern for category, pattern in CATEGORY_RULES if category == ai_requirement.category),
            None,
        )
        if category_rule is None or not category_rule.search(ai_requirement.evidence.excerpt):
            continue
        requirements.append(Requirement(
            id=f"REQ-{len(requirements)+1:03d}",
            category=ai_requirement.category,
            description=ai_requirement.description,
            mandatory=ai_requirement.mandatory,
            evidence=ai_requirement.evidence,
        ))
        deterministic_evidence.add(ai_requirement.evidence.excerpt.casefold())

    line_items: list[LineItem] = []
    for raw_line in text.splitlines():
        line = _clean(raw_line)
        match = LINE_ITEM_RE.match(line)
        if not match:
            continue
        description = _clean(match.group("description"))
        if not description or re.search(r"total|subtotal|tax|tva|vat|المجموع|الأداء", description, re.I):
            continue
        quantity = _number(match.group("qty"))
        unit_price = _number(match.group("price"))
        total_price = _number(match.group("total")) if match.group("total") else (quantity * unit_price if quantity is not None and unit_price is not None else None)
        if unit_price is not None:
            line_items.append(LineItem(
                description=description[:250], quantity=quantity, unit=match.group("unit"),
                unit_price=unit_price, total_price=total_price, currency=_currency(line),
                evidence=_evidence(document.file_name, line, _page_for_line(raw_line, text)),
            ))
        if len(line_items) >= 200:
            break

    risks: list[Risk] = []
    deadline = _date_from_text(text)
    if not deadline:
        risks.append(Risk("high", "DEADLINE_NOT_FOUND", "Submission deadline not identified",
                          "No reliable submission deadline was found. Verify the official notice and all addenda."))
    if not requirements:
        risks.append(Risk("medium", "REQUIREMENTS_NOT_DETECTED", "No structured requirements detected",
                          "The document may be an administrative specification, image-only scan, or use unusual terminology. Manual review is required."))
    if document.truncated:
        risks.append(Risk("high", "DOCUMENT_TRUNCATED", "Document extraction was truncated",
                          "The full document was not processed; scoring must be treated as incomplete."))
    if len(text) < 80:
        risks.append(Risk("high", "LOW_TEXT_EXTRACTION", "Very little text was extracted",
                          "This may be a scanned PDF. OCR is required before relying on the analysis."))
    if any("cautionnement provisoire" in line.casefold() or "bid security" in line.casefold() or "الضمان الوقتي" in line for line in text.splitlines()):
        pass
    return DocumentAnalysis(
        document_name=document.file_name,
        document_type=document.extension,
        language=language,
        page_count=document.page_count,
        extracted_characters=len(text),
        truncated=document.truncated,
        deadline=deadline,
        currency=_currency(text),
        requirements=requirements[:300],
        line_items=line_items,
        risks=risks,
        extraction_warnings=list(document.warnings),
        ai_status=ai_status,
    )


def _number(raw: str | None) -> float | None:
    if not raw:
        return None
    value = re.sub(r"[\s\u00a0]", "", raw)
    if "," in value and "." in value:
        decimal = "," if value.rfind(",") > value.rfind(".") else "."
        thousands = "." if decimal == "," else ","
        value = value.replace(thousands, "").replace(decimal, ".")
    elif "," in value:
        tail = value.rsplit(",", 1)[-1]
        value = value.replace(",", "." if len(tail) <= 2 else "")
    elif "." in value:
        tail = value.rsplit(".", 1)[-1]
        if len(tail) == 3:
            value = value.replace(".", "")
    try:
        number = float(value)
        return number if number >= 0 else None
    except ValueError:
        return None


def _offer_total(text: str) -> tuple[float | None, str | None]:
    currency = _currency(text)
    totals: list[float] = []
    for line in text.splitlines():
        if re.search(r"grand total|total\s+(?:amount|price)|montant total|total général|المبلغ الجملي|المجموع العام|الإجمالي", line, re.I):
            values = [_number(match.group(0)) for match in AMOUNT_RE.finditer(line)]
            totals.extend(value for value in values if value is not None)
    if totals:
        return max(totals), currency
    # Never treat the largest quantity, unit price, guarantee or lot value as a bid total.
    # Only a clearly labelled grand total is comparable across offers.
    return None, currency


def _token_overlap(requirement: str, offer_text: str) -> bool:
    stop = {"must", "shall", "required", "with", "from", "that", "this", "the", "and", "for", "les", "des", "une", "dans", "avec", "pour", "التي", "من", "على", "يجب"}
    tokens = {token for token in re.findall(r"[\w\u0600-\u06ff]{4,}", requirement.casefold()) if token not in stop}
    if not tokens:
        return False
    offered = offer_text.casefold()
    matched = sum(1 for token in tokens if token in offered)
    return matched >= max(1, min(2, (len(tokens) + 2) // 4))


def _matching_excerpt(requirement: str, offer_text: str) -> str | None:
    for line in offer_text.splitlines():
        excerpt = _clean(line)
        if len(excerpt) >= 8 and _token_overlap(requirement, excerpt):
            return excerpt[:700]
    return None


def compare_bids(tender: DocumentAnalysis, bids: list[tuple[str, str]]) -> dict[str, Any]:
    """Score offers with explicit evidence and deterministic arithmetic only."""
    if not bids or len(bids) > 10:
        raise ValueError("Upload between one and ten competing bid documents")
    extracted = [(name, text, *_offer_total(text)) for name, text in bids]
    known_currencies = {currency for _, _, _, currency in extracted if currency}
    comparable_currency = len(known_currencies) == 1 and all(total is not None for _, _, total, _ in extracted)
    min_total = min((total for _, _, total, _ in extracted if total is not None), default=None)
    results = []
    for name, text, total, currency in extracted:
        checks = []
        mandatory = [req for req in tender.requirements if req.mandatory]
        for req in tender.requirements:
            bid_excerpt = _matching_excerpt(req.description, text)
            matched = bid_excerpt is not None
            checks.append({
                "requirement_id": req.id,
                "category": req.category,
                "mandatory": req.mandatory,
                "status": "evidence_found" if matched else "not_verified",
                "tender_evidence": req.evidence.to_dict(),
                "bid_evidence": {"document": name, "excerpt": bid_excerpt} if bid_excerpt else None,
            })
        mandatory_checks = [item for item in checks if item["mandatory"]]
        mandatory_rate = (sum(item["status"] == "evidence_found" for item in mandatory_checks) / len(mandatory_checks)) if mandatory_checks else None
        technical_categories = {"technical_specifications", "experience", "certifications", "training_support"}
        technical = [item for item in checks if item["category"] in technical_categories]
        technical_rate = (sum(item["status"] == "evidence_found" for item in technical) / len(technical)) if technical else None
        compliance_score = round((mandatory_rate if mandatory_rate is not None else 0.0) * 40)
        technical_score = round((technical_rate if technical_rate is not None else 0.0) * 30)
        commercial_score = round((min_total / total) * 20, 2) if comparable_currency and total and min_total else 0
        delivery_terms_present = bool(re.search(r"delivery|livraison|التسليم|délai|days|jours|أيام", text, re.I))
        delivery_score = 10 if delivery_terms_present else 0
        score = max(0, min(100, round(compliance_score + technical_score + commercial_score + delivery_score)))
        risks: list[dict[str, Any]] = []
        if not mandatory_checks:
            risks.append({"severity": "medium", "code": "MANDATORY_CRITERIA_NOT_EXTRACTED", "detail": "No explicit mandatory criteria were extracted from the tender; compliance cannot be scored reliably."})
        if not technical:
            risks.append({"severity": "medium", "code": "TECHNICAL_CRITERIA_NOT_EXTRACTED", "detail": "No technical criteria were extracted from the tender; technical fit cannot be scored reliably."})
        if mandatory_checks and any(item["status"] != "evidence_found" for item in mandatory_checks):
            risks.append({"severity": "high", "code": "MANDATORY_REQUIREMENTS_UNVERIFIED", "detail": "One or more mandatory tender requirements were not evidenced in this bid."})
        if total is None:
            risks.append({"severity": "high", "code": "PRICE_NOT_VERIFIED", "detail": "A reliable total bid price could not be extracted."})
        if not comparable_currency:
            risks.append({"severity": "medium", "code": "PRICE_NOT_COMPARABLE", "detail": "Prices are not fully comparable because one or more totals are missing or currencies differ."})
        if tender.truncated:
            risks.append({"severity": "high", "code": "TENDER_EXTRACTION_INCOMPLETE", "detail": "The tender source was truncated; this comparison is incomplete."})
        missing_mandatory_ids = [
            item["requirement_id"] for item in mandatory_checks
            if item["status"] != "evidence_found"
        ]
        # Missing evidence for a mandatory clause is a disqualification-review
        # trigger, never an automated legal disqualification or eligibility verdict.
        if not mandatory_checks:
            eligibility_screening = {
                "status": "not_assessed",
                "missing_mandatory_requirement_ids": [],
                "decision": "manual_legal_review_required",
            }
        elif missing_mandatory_ids:
            eligibility_screening = {
                "status": "disqualification_review_required",
                "missing_mandatory_requirement_ids": missing_mandatory_ids,
                "decision": "manual_legal_review_required",
            }
        else:
            eligibility_screening = {
                "status": "no_missing_mandatory_evidence_detected",
                "missing_mandatory_requirement_ids": [],
                "decision": "manual_legal_review_required",
            }
        readiness = "insufficient_data" if total is None or not tender.requirements else "review_required"
        if readiness != "insufficient_data" and score >= 80 and not any(r["severity"] == "high" for r in risks):
            readiness = "strong_fit"
        elif readiness != "insufficient_data" and score < 50:
            readiness = "weak_fit"
        results.append({
            "bid_name": name, "score": score, "readiness": readiness,
            "eligibility_screening": eligibility_screening,
            "price": {"total": total, "currency": currency, "comparable": comparable_currency},
            "score_breakdown": {
                "mandatory_compliance": {"score": compliance_score, "max": 40},
                "technical": {"score": technical_score, "max": 30},
                "commercial": {"score": commercial_score, "max": 20},
                "delivery": {"score": delivery_score, "max": 10},
            },
            "requirements": checks, "risks": risks,
        })
    results.sort(key=lambda item: (-item["score"], item["price"]["total"] if item["price"]["total"] is not None else float("inf"), item["bid_name"].casefold()))
    for index, item in enumerate(results, start=1):
        item["rank"] = index if comparable_currency else None
    return {
        "scoring_method": "deterministic_v1",
        "weights": {"mandatory_compliance": 40, "technical": 30, "commercial": 20, "delivery": 10},
        "price_comparison_enabled": comparable_currency,
        "currency": next(iter(known_currencies)) if comparable_currency else None,
        "recommendation": (
            "No defensible ranking: normalize all offer totals to one currency and verify missing prices."
            if not comparable_currency else
            "Highest-scoring bid is a preliminary shortlist candidate only; verify all mandatory clauses and source documents before award."
        ),
        "bids": results,
        "disclaimer": "Scores are explainable screening indicators, not legal eligibility findings or an award decision. 'Evidence found' is not proof of compliance.",
    }


def build_analysis_payload(document: ExtractedDocument) -> dict[str, Any]:
    analysis = analyse_document(document)
    payload = analysis.to_dict()
    validate_analysis_payload({
        "document_name": payload["document_name"],
        "requirements": payload["requirements"],
        "line_items": payload["line_items"],
        "risks": payload["risks"],
    })
    return payload
