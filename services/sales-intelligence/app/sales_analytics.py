import os
import secrets
import logging
from datetime import datetime, timedelta
from decimal import Decimal, ROUND_HALF_UP
from threading import BoundedSemaphore
from time import monotonic
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Header, HTTPException
from pydantic import BaseModel, ConfigDict, Field, AwareDatetime, model_validator

router = APIRouter(prefix="/v1/analytics", tags=["Sales intelligence"])
slots = BoundedSemaphore(4)
log = logging.getLogger(__name__)
MAX_RECORDS = 2000
Money = Annotated[str, Field(pattern=r"^(0|[1-9][0-9]{0,13})(\.[0-9]{1,2})?$")]
Status = Literal["NEW", "CONTACTED", "QUALIFIED", "CONVERTED", "LOST"]
Kind = Literal["OPEN", "WON", "LOST"]


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Deal(StrictModel):
    id: UUID
    pipelineId: UUID
    stageId: UUID
    kind: Kind
    probability: int = Field(ge=0, le=100, strict=True)
    amount: Money
    currency: str = Field(pattern=r"^[A-Z]{3}$")
    createdAt: AwareDatetime
    expectedCloseAt: AwareDatetime | None
    closedAt: AwareDatetime | None

    @model_validator(mode="after")
    def check(self):
        if (self.kind == "WON" and self.probability != 100) or (self.kind == "LOST" and self.probability != 0):
            raise ValueError("Invalid terminal probability")
        if self.closedAt and (self.kind == "OPEN" or self.closedAt < self.createdAt):
            raise ValueError("Invalid closure event")
        return self


class Lead(StrictModel):
    id: UUID
    status: Status
    score: int = Field(ge=0, le=100, strict=True)
    createdAt: AwareDatetime


class Snapshot(StrictModel):
    asOf: AwareDatetime
    horizonDays: int = Field(default=30, ge=1, le=365, strict=True)
    opportunities: list[Deal] = Field(max_length=MAX_RECORDS)
    leads: list[Lead] = Field(max_length=MAX_RECORDS)

    @model_validator(mode="after")
    def check_snapshot(self):
        for rows in (self.opportunities, self.leads):
            if len({r.id for r in rows}) != len(rows):
                raise ValueError("Duplicate record IDs")
            if any(r.createdAt > self.asOf for r in rows):
                raise ValueError("Future creation date")
        if any(d.closedAt and d.closedAt > self.asOf for d in self.opportunities):
            raise ValueError("Future closure event")
        return self


class CurrencyMetrics(StrictModel):
    currency: str
    openCount: int
    wonCount: int
    lostCount: int
    openValue: str
    weightedOpenValue: str
    horizonWeightedValue: str
    wonValue: str
    winRatePct: float | None
    averageWonCycleDays: float | None
    wonCycleSamples: int
    velocityPerDay: str | None


class StageMetrics(StrictModel):
    pipelineId: UUID
    stageId: UUID
    currency: str
    kind: Kind
    count: int
    value: str


class Priority(StrictModel):
    id: UUID
    score: int
    status: Status


class Report(StrictModel):
    version: Literal["sales-v1"] = "sales-v1"
    asOf: AwareDatetime
    horizonDays: int
    opportunityCount: int
    leadCount: int
    currencies: list[CurrencyMetrics]
    stages: list[StageMetrics]
    leadStatusCounts: dict[Status, int]
    priorities: list[Priority]


def money(value: Decimal) -> str:
    return str(value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))


def calculate(s: Snapshot) -> Report:
    currencies = []
    stages = {}
    deadline = s.asOf + timedelta(days=s.horizonDays)
    by_currency = {}
    for deal in s.opportunities:
        by_currency.setdefault(deal.currency, []).append(deal)
        key = (deal.pipelineId, deal.stageId, deal.currency, deal.kind)
        count, total = stages.get(key, (0, Decimal(0)))
        stages[key] = (count + 1, total + Decimal(deal.amount))
    for currency, rows in sorted(by_currency.items()):
        opened = [d for d in rows if d.kind == "OPEN"]
        won = [d for d in rows if d.kind == "WON"]
        lost = [d for d in rows if d.kind == "LOST"]
        closed = len(won) + len(lost)
        win_rate = Decimal(len(won)) / closed if closed else None
        weighted = lambda d: Decimal(d.amount) * Decimal(d.probability) / 100
        cycles = [Decimal(str((d.closedAt - d.createdAt).total_seconds())) / 86400 for d in won if d.closedAt is not None]
        avg = sum(cycles, Decimal(0)) / len(cycles) if cycles else None
        avg_deal = sum((Decimal(d.amount) for d in won), Decimal(0)) / len(won) if won else None
        velocity = Decimal(len(opened)) * avg_deal * win_rate / avg if avg is not None and avg > 0 and avg_deal is not None and win_rate is not None else None
        currencies.append(CurrencyMetrics(currency=currency, openCount=len(opened), wonCount=len(won), lostCount=len(lost), openValue=money(sum((Decimal(d.amount) for d in opened), Decimal(0))), weightedOpenValue=money(sum((weighted(d) for d in opened), Decimal(0))), horizonWeightedValue=money(sum((weighted(d) for d in opened if d.expectedCloseAt and s.asOf <= d.expectedCloseAt <= deadline), Decimal(0))), wonValue=money(sum((Decimal(d.amount) for d in won), Decimal(0))), winRatePct=round(float(win_rate * 100), 2) if win_rate is not None else None, averageWonCycleDays=round(float(avg), 2) if avg is not None else None, wonCycleSamples=len(cycles), velocityPerDay=money(velocity) if velocity is not None else None))
    counts = {k: 0 for k in ("NEW", "CONTACTED", "QUALIFIED", "CONVERTED", "LOST")}
    for lead in s.leads:
        counts[lead.status] += 1
    ranked = sorted((l for l in s.leads if l.status not in ("CONVERTED", "LOST")), key=lambda l: (-l.score, l.createdAt, str(l.id)))[:20]
    return Report(asOf=s.asOf, horizonDays=s.horizonDays, opportunityCount=len(s.opportunities), leadCount=len(s.leads), currencies=currencies, stages=[StageMetrics(pipelineId=p, stageId=t, currency=c, kind=k, count=n, value=money(v)) for (p,t,c,k),(n,v) in sorted(stages.items())], leadStatusCounts=counts, priorities=[Priority(id=l.id, score=l.score, status=l.status) for l in ranked])


@router.post("/summary", response_model=Report)
def summary(payload: Snapshot, token: Annotated[str | None, Header(alias="X-Processor-Token")] = None):
    expected = os.getenv("LEAD_PROCESSOR_TOKEN", "")
    if len(expected) < 32:
        raise HTTPException(503, "Analytics unavailable")
    if not token or not secrets.compare_digest(token.encode(), expected.encode()):
        raise HTTPException(401, "Unauthorized")
    if not slots.acquire(blocking=False):
        raise HTTPException(503, "Analytics busy")
    started = monotonic()
    try:
        return calculate(payload)
    finally:
        slots.release()
        log.info("sales_analytics duration_ms=%d deals=%d leads=%d", (monotonic()-started)*1000, len(payload.opportunities), len(payload.leads))
