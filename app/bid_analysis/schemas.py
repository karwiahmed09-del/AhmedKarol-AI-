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
    """Reject malformed structured data before it can reach scoring or UI code."""
    if not isinstance(value, dict):
        raise ValueError("Analysis output must be an object")
    required = {"document_name", "requirements", "line_items", "risks"}
    if not required.issubset(value):
        raise ValueError("Analysis output is missing required fields")
    if not isinstance(value["document_name"], str) or len(value["document_name"]) > 255:
        raise ValueError("Invalid document_name")
    for key in ("requirements", "line_items", "risks"):
        if not isinstance(value[key], list) or len(value[key]) > 500:
            raise ValueError(f"Invalid {key} collection")
    for item in value["requirements"]:
        if not isinstance(item, dict) or not isinstance(item.get("description"), str):
            raise ValueError("Invalid requirement schema")
        if not isinstance(item.get("mandatory", False), bool):
            raise ValueError("Invalid requirement mandatory flag")
    for item in value["line_items"]:
        if not isinstance(item, dict) or not isinstance(item.get("description"), str):
            raise ValueError("Invalid line item schema")
        for key in ("quantity", "unit_price", "total_price"):
            number = item.get(key)
            if number is not None and (isinstance(number, bool) or not isinstance(number, (int, float)) or number < 0):
                raise ValueError(f"Invalid line item {key}")
    for item in value["risks"]:
        if not isinstance(item, dict) or item.get("severity") not in {"low", "medium", "high", "critical"}:
            raise ValueError("Invalid risk schema")
    return value
