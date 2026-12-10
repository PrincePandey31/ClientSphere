from datetime import datetime, timedelta, timezone
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.sales_analytics import Snapshot, calculate, router, slots

NOW = datetime(2026, 12, 10, tzinfo=timezone.utc)
PIPELINE, STAGE = uuid4(), uuid4()


def deal(kind="OPEN", amount="1000.00", currency="INR", probability=40, **extra):
    return dict(id=uuid4(), pipelineId=PIPELINE, stageId=STAGE, kind=kind, amount=amount, currency=currency, probability=probability, createdAt=NOW-timedelta(days=20), expectedCloseAt=NOW+timedelta(days=5), closedAt=None) | extra


def lead(score=80, status="NEW"):
    return dict(id=uuid4(), score=score, status=status, createdAt=NOW-timedelta(days=1))


def snapshot(deals=(), leads=(), horizon=30):
    return Snapshot(asOf=NOW, horizonDays=horizon, opportunities=list(deals), leads=list(leads))


def test_empty():
    r = calculate(snapshot())
    assert r.opportunityCount == r.leadCount == 0
    assert r.currencies == r.priorities == []
    assert sum(r.leadStatusCounts.values()) == 0


def test_weighted_forecast_and_horizon():
    r = calculate(snapshot([deal(), deal(amount="2000", probability=70, expectedCloseAt=NOW+timedelta(days=40)), deal(amount="100", probability=10, expectedCloseAt=None)]))
    c = r.currencies[0]
    assert c.openValue == "3100.00"
    assert c.weightedOpenValue == "1810.00"
    assert c.horizonWeightedValue == "400.00"
    assert c.winRatePct is None


def test_win_rate_cycle_velocity():
    r = calculate(snapshot([deal(), deal(kind="WON", probability=100, amount="2000", closedAt=NOW-timedelta(days=10)), deal(kind="LOST", probability=0)]))
    c = r.currencies[0]
    assert c.winRatePct == 50
    assert c.averageWonCycleDays == 10
    assert c.wonCycleSamples == 1
    assert c.velocityPerDay == "100.00"
    assert c.wonValue == "2000.00"


def test_unknown_cycle():
    c = calculate(snapshot([deal(kind="WON", probability=100)])).currencies[0]
    assert c.winRatePct == 100
    assert c.averageWonCycleDays is None and c.velocityPerDay is None


def test_separate_currency_and_decimal_rounding():
    r = calculate(snapshot([deal(amount="0.01", probability=50), deal(currency="USD", amount="90071992547409.91", probability=100)]))
    assert [(c.currency,c.weightedOpenValue) for c in r.currencies] == [("INR","0.01"),("USD","90071992547409.91")]
    assert len(r.stages) == 2


def test_priority_order_and_terminal_exclusion():
    a,b,c = lead(30),lead(90,"QUALIFIED"),lead(100,"CONVERTED")
    r = calculate(snapshot(leads=[a,b,c]))
    assert [x.id for x in r.priorities] == [b["id"],a["id"]]
    assert r.leadStatusCounts["CONVERTED"] == 1


def test_invalid_values_and_duplicates():
    for d in [deal(amount="-1"),deal(probability=101),deal(kind="WON"),deal(closedAt=NOW)]:
        with pytest.raises(ValidationError): snapshot([d])
    d = deal()
    with pytest.raises(ValidationError): snapshot([d,d])
    with pytest.raises(ValidationError): snapshot(horizon=0)


def test_api_auth_validation_and_capacity(monkeypatch):
    token = "x"*64
    monkeypatch.setenv("LEAD_PROCESSOR_TOKEN",token)
    app = FastAPI(); app.include_router(router); client=TestClient(app)
    body=snapshot([deal()]).model_dump(mode="json")
    path="/v1/analytics/summary"
    assert client.post(path,json=body).status_code==401
    headers={"X-Processor-Token":token}
    assert client.post(path,json=body,headers=headers).json()["version"]=="sales-v1"
    assert client.post(path,json={**body,"horizonDays":0},headers=headers).status_code==422
    for _ in range(4): assert slots.acquire(blocking=False)
    try: assert client.post(path,json=body,headers=headers).status_code==503
    finally:
        for _ in range(4): slots.release()


def test_bounded_batch():
    with pytest.raises(ValidationError): snapshot([deal() for _ in range(2001)])
