from fastapi import FastAPI
from fastapi.testclient import TestClient
from app.assistant import router

app = FastAPI()
app.include_router(router)
client = TestClient(app)
body = {"question":"enterprise", "sources":[{"id":"lead:1","label":"Enterprise","text":"Enterprise lead score 80"}]}
secret = "synthetic-test-secret-123456789012345"

def test_auth(monkeypatch):
    monkeypatch.setenv("LEAD_PROCESSOR_TOKEN", secret)
    assert client.post("/v1/assistant/answer", json=body).status_code == 401

def test_mock(monkeypatch):
    monkeypatch.setenv("LEAD_PROCESSOR_TOKEN", secret)
    monkeypatch.setenv("AI_PROVIDER", "mock")
    r = client.post("/v1/assistant/answer", json=body, headers={"X-Processor-Token":secret})
    assert r.status_code == 200
    assert r.json()["sourceIds"] == ["lead:1"]
    assert r.json()["provider"] == "mock"

def test_provider_fallback(monkeypatch):
    monkeypatch.setenv("LEAD_PROCESSOR_TOKEN", secret)
    monkeypatch.setenv("AI_PROVIDER", "openai")
    monkeypatch.setenv("AI_MODEL", "")
    r = client.post("/v1/assistant/answer", json=body, headers={"X-Processor-Token":secret})
    assert r.status_code == 200
    assert r.json()["provider"] == "fallback"

def test_invalid_input(monkeypatch):
    monkeypatch.setenv("LEAD_PROCESSOR_TOKEN", secret)
    r = client.post("/v1/assistant/answer", json={"question":"x","sources":[]}, headers={"X-Processor-Token":secret})
    assert r.status_code == 422
