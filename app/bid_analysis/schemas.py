"""Validated domain contracts for tender and bid analysis."""
from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Any


@dataclass(frozen=True)
class Evidence:
    document: str
    page: int | None
    excerpt: str

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(frozen=True)
class Requirement:
    id: str
    category: str
    description: str
    mandatory: bool
    evidence: Evidence
    status: str = "unverified"

    def to_dict(self) -> dict[str, Any]:
        return asdict(self) | {"evidence": self.evidence.to_dict()}


@dataclass(frozen=True)
class LineItem:
    description: str
    quantity: float | None
    unit: str | None
    unit_price: float | None
    total_price: float | None
    currency: str | None
    evidence: Evidence

    def to_dict(self) -> dict[str, Any]:
        return asdict(self) | {"evidence": self.evidence.to_dict()}


@dataclass(frozen=True)
class Risk:
    severity: str
    code: str
    title: str
    detail: str
    evidence: Evidence | None = None

    def to_dict(self) -> dict[str, Any]:
        return asdict(self) | {"evidence": self.evidence.to_dict() if self.evidence else None}


@dataclass
class DocumentAnalysis:
    document_name: str
    document_type: str
    language: str
    page_count: int | None
    extracted_characters: int
    truncated: bool
    deadline: str | None = None
    currency: str | None = None
    requirements: list[Requirement] = field(default_factory=list)
    line_items: list[LineItem] = field(default_factory=list)
    risks: list[Risk] = field(default_factory=list)
    extraction_warnings: list[str] = field(default_factory=list)
    ai_status: str = "deterministic_only"

    def to_dict(self) -> dict[str, Any]:
        return {
            "document_name": self.document_name,
            "document_type": self.document_type,
            "language": self.language,
            "page_count": self.page_count,
            "extracted_characters": self.extracted_characters,
            "truncated": self.truncated,
            "deadline": self.deadline,
            "currency": self.currency,
            "requirements": [item.to_dict() for item in self.requirements],
            "line_items": [item.to_dict() for item in self.line_items],
            "risks": [item.to_dict() for item in self.risks],
            "extraction_warnings": list(self.extraction_warnings),
            "ai_status": self.ai_status,
        }


def validate_analysis_payload(value: Any) -> dict[str, Any]:
    """Strictly validate the structured result before serialization or scoring."""
    import math

    def check_text(item: Any, field_name: str, maximum: int, allow_empty: bool = False) -> None:
        if not isinstance(item, str) or len(item) > maximum or (not allow_empty and not item.strip()):
            raise ValueError(f"Invalid {field_name}")

    def check_evidence(item: Any) -> None:
        if not isinstance(item, dict):
            raise ValueError("Invalid evidence object")
        check_text(item.get("document"), "evidence document", 255)
        check_text(item.get("excerpt"), "evidence excerpt", 700)
        page = item.get("page")
        if page is not None and (isinstance(page, bool) or not isinstance(page, int) or page < 1):
            raise ValueError("Invalid evidence page")

    if not isinstance(value, dict):
        raise ValueError("Analysis output must be an object")
    required = {"document_name", "requirements", "line_items", "risks"}
    if not required.issubset(value):
        raise ValueError("Analysis output is missing required fields")
    check_text(value["document_name"], "document_name", 255)
    for key in ("requirements", "line_items", "risks"):
        if not isinstance(value[key], list) or len(value[key]) > 500:
            raise ValueError(f"Invalid {key} collection")

    for item in value["requirements"]:
        if not isinstance(item, dict):
            raise ValueError("Invalid requirement object")
        check_text(item.get("id"), "requirement id", 40)
        check_text(item.get("category"), "requirement category", 64)
        check_text(item.get("description"), "requirement description", 500)
        if not isinstance(item.get("mandatory"), bool):
            raise ValueError("Invalid requirement mandatory flag")
        check_evidence(item.get("evidence"))

    for item in value["line_items"]:
        if not isinstance(item, dict):
            raise ValueError("Invalid line item object")
        check_text(item.get("description"), "line item description", 250)
        for key in ("quantity", "unit_price", "total_price"):
            number = item.get(key)
            finite = False
            if isinstance(number, (int, float)) and not isinstance(number, bool):
                try:
                    finite = math.isfinite(float(number))
                except (OverflowError, ValueError):
                    finite = False
            if number is not None and (not finite or number < 0):
                raise ValueError(f"Invalid line item {key}")
        currency = item.get("currency")
        if currency is not None:
            check_text(currency, "line item currency", 3)
            if len(currency) != 3:
                raise ValueError("Invalid line item currency")
        check_evidence(item.get("evidence"))

    for item in value["risks"]:
        if not isinstance(item, dict) or item.get("severity") not in {"low", "medium", "high", "critical"}:
            raise ValueError("Invalid risk schema")
        check_text(item.get("code"), "risk code", 64)
        check_text(item.get("title"), "risk title", 160)
        check_text(item.get("detail"), "risk detail", 1000)
        if item.get("evidence") is not None:
            check_evidence(item["evidence"])
    return value
