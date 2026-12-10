import json
from pathlib import Path
import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from app import assistant

app = FastAPI()
app.include_router(assistant.router)
client = TestClient(app)
secret = "synthetic-eval-secret-1234567890123456789"
headers = {"X-Processor-Token": secret}
fixture = json.loads((Path(__file__).parents[1] / "samples" / "golden-v1.json").read_text(encoding="utf-8"))

@pytest.mark.parametrize("case", fixture["cases"], ids=lambda c: c["id"])
def test_mock_grounding(case, monkeypatch):
    monkeypatch.setenv("LEAD_PROCESSOR_TOKEN", secret)
    monkeypatch.setenv("AI_PROVIDER", "mock")
    body = {k: case[k] for k in ("question", "sources")}
    r = client.post("/v1/assistant/answer", json=body, headers=headers)
    assert r.status_code == 200
    result = r.json()
    assert result["promptVersion"] == "crm-assistant-v1"
    assert result["provider"] == "mock"
    assert result["sourceIds"] == [s["id"] for s in body["sources"]]
    assert result["answer"] == "\n".join(s["text"] for s in body["sources"])

@pytest.mark.parametrize("failure", ["invented_source", "bad_json", "http_503", "timeout"])
def test_hosted_failure_falls_back(failure, monkeypatch):
    monkeypatch.setenv("LEAD_PROCESSOR_TOKEN", secret)
    monkeypatch.setenv("AI_PROVIDER", "openai")
    monkeypatch.setenv("AI_MODEL", "synthetic-model")
    monkeypatch.setenv("AI_BASE_URL", "http://127.0.0.1:1/v1")
    calls = []
    def handler(req):
        calls.append(req)
        if failure == "timeout":
            raise httpx.ReadTimeout("synthetic timeout", request=req)
        if failure == "http_503":
            return httpx.Response(503)
        content = "not json" if failure == "bad_json" else json.dumps({"answer":"invented", "sourceIds":["foreign:999"]})
        return httpx.Response(200, json={"choices":[{"message":{"content":content}}]})
    original = httpx.AsyncClient
    monkeypatch.setattr(assistant.httpx, "AsyncClient", lambda **kw: original(transport=httpx.MockTransport(handler), **kw))
    body = {k: fixture["cases"][0][k] for k in ("question", "sources")}
    r = client.post("/v1/assistant/answer", json=body, headers=headers)
    assert r.status_code == 200
    assert r.json()["provider"] == "fallback"
    assert r.json()["sourceIds"] == ["lead:1"]
    assert r.json()["answer"] == body["sources"][0]["text"]
    assert len(calls) == (2 if failure == "timeout" else 1)

def test_empty_evidence_and_unknown_fields_rejected(monkeypatch):
    monkeypatch.setenv("LEAD_PROCESSOR_TOKEN", secret)
    assert client.post("/v1/assistant/answer", json={"question":"unknown", "sources":[]}, headers=headers).status_code == 422
    body = {k: fixture["cases"][0][k] for k in ("question", "sources")}
    assert client.post("/v1/assistant/answer", json={**body, "tool":"arbitrary"}, headers=headers).status_code == 422
