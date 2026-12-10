import csv
import io
import os
import re
import secrets
from typing import Annotated, Literal

from fastapi import APIRouter, Header, HTTPException
from pydantic import BaseModel, ConfigDict, Field

router = APIRouter(prefix="/v1/leads", tags=["Lead processing"])
MAX_ROWS = 1000
EMAIL = re.compile(r"[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+", re.ASCII)
HEADERS = {"name", "email", "phone", "source"}


class Weights(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    name: int = Field(default=15, ge=0, le=100)
    email: int = Field(default=35, ge=0, le=100)
    phone: int = Field(default=25, ge=0, le=100)
    source: int = Field(default=25, ge=0, le=100)


class ImportRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    csv: str = Field(min_length=1, max_length=200000)
    weights: Weights = Field(default_factory=Weights)


class LeadRow(BaseModel):
    row: int
    name: str
    email: str
    phone: str | None
    source: str | None
    score: int
    factors: dict[str, int]
    features: list[int]


class Issue(BaseModel):
    row: int
    code: Literal["INVALID_ROW", "INVALID_NAME", "INVALID_EMAIL", "INVALID_PHONE", "INVALID_SOURCE", "DUPLICATE_EMAIL"]


class Report(BaseModel):
    version: Literal["lead-v1"] = "lead-v1"
    total: int
    records: list[LeadRow]
    issues: list[Issue]


def normalize_phone(value: str) -> str | None:
    value = value.strip()
    if not value:
        return None
    if not re.fullmatch(r"\+?[0-9 ()-]+", value):
        raise ValueError("INVALID_PHONE")
    digits = re.sub(r"\D", "", value)
    if not 7 <= len(digits) <= 15:
        raise ValueError("INVALID_PHONE")
    return ("+" if value.startswith("+") else "") + digits


def clean(value: str) -> str:
    return " ".join(value.split())


def valid_text(value: str) -> bool:
    return not any(ord(c) < 32 or ord(c) == 127 for c in value)


def process_csv(payload: ImportRequest) -> Report:
    if sum(payload.weights.model_dump().values()) > 100:
        raise HTTPException(400, "Scoring weights must total at most 100")
    rows: list[LeadRow] = []
    issues: list[Issue] = []
    seen: set[str] = set()
    total = 0
    try:
        reader = csv.reader(io.StringIO(payload.csv.lstrip("\ufeff"), newline=""), strict=True)
        headers = [h.strip().lower() for h in next(reader, [])]
        if len(set(headers)) != len(headers) or not {"name", "email"} <= set(headers) or not set(headers) <= HEADERS:
            raise HTTPException(400, "CSV requires name and email; optional phone and source")
        for number, values in enumerate(reader, 2):
            if not values or all(not v.strip() for v in values):
                continue
            total += 1
            if total > MAX_ROWS:
                raise HTTPException(400, "Maximum 1000 data rows per batch")
            if len(values) != len(headers):
                issues.append(Issue(row=number, code="INVALID_ROW"))
                continue
            data = dict(zip(headers, values))
            name = clean(data["name"])
            email = data["email"].strip().lower()
            source = clean(data.get("source", "")) or None
            code = None
            if not name or len(name) > 150 or not valid_text(name):
                code = "INVALID_NAME"
            elif len(email) > 254 or not EMAIL.fullmatch(email) or ".." in email or len(email.split("@")[0]) > 64 or email.startswith(".") or email.split("@")[0].endswith("."):
                code = "INVALID_EMAIL"
            elif source and (len(source) > 80 or not valid_text(source)):
                code = "INVALID_SOURCE"
            try:
                phone = normalize_phone(data.get("phone", ""))
            except ValueError:
                phone = None
                code = code or "INVALID_PHONE"
            if code:
                issues.append(Issue(row=number, code=code))
                continue
            if email in seen:
                issues.append(Issue(row=number, code="DUPLICATE_EMAIL"))
                continue
            seen.add(email)
            features = [1, 1, int(phone is not None), int(source is not None)]
            factors = {k: weight * present for (k, weight), present in zip(payload.weights.model_dump().items(), features)}
            rows.append(LeadRow(row=number, name=name, email=email, phone=phone, source=source, score=sum(factors.values()), factors=factors, features=features))
    except csv.Error:
        raise HTTPException(400, "Malformed CSV") from None
    if not total:
        raise HTTPException(400, "CSV has no data rows")
    return Report(total=total, records=rows, issues=issues)


@router.post("/process", response_model=Report)
def process(payload: ImportRequest, token: Annotated[str | None, Header(alias="X-Processor-Token")] = None):
    expected = os.getenv("LEAD_PROCESSOR_TOKEN", "")
    if len(expected) < 32:
        raise HTTPException(503, "Processor unavailable")
    if not token or not secrets.compare_digest(token.encode(), expected.encode()):
        raise HTTPException(401, "Unauthorized")
    return process_csv(payload)
