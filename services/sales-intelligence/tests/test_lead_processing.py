import pytest
from fastapi.testclient import TestClient
from app.main import app
from app.lead_processing import ImportRequest, process_csv
from fastapi import HTTPException

client = TestClient(app)
TOKEN = "synthetic-test-token-" + "a" * 32
CSV = "name,email,phone,source\n Alice  Example ,ALICE@example.test,+91 1234567890,Website\nBob,bob@example.test,,\nRepeat,alice@example.test,,\nBad,not-email,,\n"


def test_normalization_and_scoring():
    report = process_csv(ImportRequest(csv=CSV))
    assert report.total == 4
    assert report.records[0].name == "Alice Example"
    assert report.records[0].email == "alice@example.test"
    assert report.records[0].phone == "+911234567890"
    assert report.records[0].score == 100
    assert report.records[1].score == 50
    assert report.records[1].features == [1, 1, 0, 0]
    assert [i.code for i in report.issues] == ["DUPLICATE_EMAIL", "INVALID_EMAIL"]


def test_custom_weights():
    report = process_csv(ImportRequest(csv=CSV, weights={"name": 5, "email": 20, "phone": 10, "source": 10}))
    assert report.records[0].score == 45


@pytest.mark.parametrize("csv", ["", "other,email\nA,a@example.test", "name,email\n", 'name,email\n"unclosed,a@example.test', "name,email,email\nA,a@example.test,b@example.test"])
def test_bad_files(csv, monkeypatch):
    monkeypatch.setenv("LEAD_PROCESSOR_TOKEN", TOKEN)
    response = client.post("/v1/leads/process", json={"csv": csv}, headers={"X-Processor-Token": TOKEN})
    assert response.status_code in (400, 422)


def test_invalid_rows():
    r = process_csv(ImportRequest(csv="name,email,phone\nA,a@example.test,abc\nB,b@example.test\nC,c@example.test,1234567890"))
    assert [x.code for x in r.issues] == ["INVALID_PHONE", "INVALID_ROW"]
    assert len(r.records) == 1


def test_limit_and_large_valid_batch():
    text = "name,email\n" + "\n".join(f"Lead {i},lead{i}@example.test" for i in range(1000))
    assert len(process_csv(ImportRequest(csv=text)).records) == 1000
    with pytest.raises(HTTPException) as exc:
        process_csv(ImportRequest(csv=text + "\nExtra,extra@example.test"))
    assert exc.value.status_code == 400


def test_endpoint_security(monkeypatch):
    monkeypatch.setenv("LEAD_PROCESSOR_TOKEN", TOKEN)
    assert client.post("/v1/leads/process", json={"csv": CSV}).status_code == 401
    r = client.post("/v1/leads/process", json={"csv": CSV}, headers={"X-Processor-Token": TOKEN})
    assert r.status_code == 200
    assert r.json()["version"] == "lead-v1"
    monkeypatch.delenv("LEAD_PROCESSOR_TOKEN")
    assert client.post("/v1/leads/process", json={"csv": CSV}).status_code == 503


def test_excess_weights(monkeypatch):
    monkeypatch.setenv("LEAD_PROCESSOR_TOKEN", TOKEN)
    r = client.post("/v1/leads/process", json={"csv": CSV, "weights": {"name": 100}}, headers={"X-Processor-Token": TOKEN})
    assert r.status_code == 400
