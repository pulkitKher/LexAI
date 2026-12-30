"""Offline tests: nothing here calls Gemini."""
import io

import pdfplumber
import pytest
from fastapi.testclient import TestClient

from app import ai, extract, main
from app.report import LABELS, build_report
from app.schemas import LANGUAGES, Analysis

ANALYSIS = {
    "document_type": "Rental <b>agreement</b> & more",
    "summary": "Summary with < and & in it.",
    "clauses": [
        {
            "clause_type": f"Clause {i}",
            "original_text": "The Tenant shall pay ₹500 <per day> " * 5,
            "plain_explanation": "किराया देर से देने पर 500 रुपये",
            "risk_level": level,
            "recommendation": "Ask for a lower amount. " * 10,
        }
        for i, level in enumerate(["low", "high", "medium", "high"])
    ],
}


@pytest.fixture
def client():
    main.recent.clear()
    return TestClient(main.app)


def pdf_text(data: bytes) -> str:
    with pdfplumber.open(io.BytesIO(data)) as pdf:
        return "\n".join(p.extract_text() for p in pdf.pages)


def test_counts_come_from_clauses():
    assert Analysis(**ANALYSIS).counts == {"high": 2, "medium": 1, "low": 1}


@pytest.mark.parametrize("language", LANGUAGES)
def test_report_in_every_language(language):
    text = pdf_text(build_report([(Analysis(**ANALYSIS), language)], "my file.pdf"))
    assert "<per day>" in text  # text is printed literally, not parsed
    assert "my file.pdf" in text
    import datetime
    assert f"/{datetime.date.today().year}" in text  # the date is not garbled


def test_report_with_very_long_clause():
    data = {**ANALYSIS, "clauses": [{**ANALYSIS["clauses"][0], "plain_explanation": "word " * 1150}]}
    assert build_report([(Analysis(**data), "en")]).startswith(b"%PDF")


def test_report_without_clauses():
    text = pdf_text(build_report([(Analysis(document_type="Recipe", summary="Cake", clauses=[]), "en")]))
    assert LABELS["en"]["verdict_none"] in text


def test_rejects_wrong_type_and_size(client):
    r = client.post("/api/analyze", files={"file": ("x.pdf", b"not a pdf")})
    assert (r.status_code, r.json()["code"]) == (415, "unsupported")
    big = b"%PDF-" + b"0" * extract.MAX_FILE_BYTES
    r = client.post("/api/analyze", files={"file": ("x.pdf", big)})
    assert (r.status_code, r.json()["code"]) == (413, "too_large")


def test_analyze_returns_clauses(client, monkeypatch):
    async def fake(text, language):
        assert "lock-in period" in text
        return Analysis(**ANALYSIS)

    monkeypatch.setattr(ai, "analyze", fake)
    with open("public/sample-agreement.pdf", "rb") as f:
        r = client.post("/api/analyze", files={"file": f}, data={"language": "hi"})
    assert r.status_code == 200
    assert len(r.json()["analysis"]["clauses"]) == 4


def test_analysis_round_trips_to_report(client):
    body = Analysis(**ANALYSIS).model_dump(mode="json")  # includes computed counts
    r = client.post("/api/report", json={"sections": [{"analysis": body, "language": "ta"}]})
    assert r.headers["content-type"] == "application/pdf"


def test_report_with_several_languages(client):
    body = Analysis(**ANALYSIS).model_dump(mode="json")
    sections = [{"analysis": body, "language": code} for code in ("en", "hi", "ta")]
    r = client.post("/api/report", json={"sections": sections, "filename": "lease.pdf"})
    assert r.status_code == 200
    with pdfplumber.open(io.BytesIO(r.content)) as pdf:
        firsts = [p.extract_text() for p in pdf.pages]
    text = "\n".join(firsts)
    # every section has its own heading, and the page numbers run across all of them
    for code in ("en", "hi", "ta"):
        assert LABELS[code]["report_summary"] in text
    assert f"of {len(firsts)}" in firsts[0]


def test_report_rejects_repeated_language(client):
    body = Analysis(**ANALYSIS).model_dump(mode="json")
    sections = [{"analysis": body, "language": "hi"}] * 2
    assert client.post("/api/report", json={"sections": sections}).status_code == 422


def test_chat_sends_every_chosen_document(client, monkeypatch):
    seen = {}

    async def fake(documents, question, history, language):
        seen["names"] = [d.name for d in documents]
        return "Both say 11 months."

    monkeypatch.setattr(ai, "answer", fake)
    docs = [{"name": "a.pdf", "text": "Lease A"}, {"name": "b.pdf", "text": "Lease B"}]
    r = client.post("/api/chat", json={"documents": docs, "question": "How long?"})
    assert r.json() == {"answer": "Both say 11 months."}
    assert seen["names"] == ["a.pdf", "b.pdf"]


def test_chat_limits(client):
    one = {"name": "a.pdf", "text": "x"}
    assert client.post("/api/chat", json={"documents": [], "question": "q"}).status_code == 422
    assert client.post("/api/chat", json={"documents": [one] * 6, "question": "q"}).status_code == 422
    long = {"name": "a.pdf", "text": "x" * 100_000}
    assert client.post("/api/chat", json={"documents": [long] * 4, "question": "q"}).status_code == 422


def test_document_names_cannot_break_out_of_their_tag():
    from app.schemas import ChatDocument
    tags = ai.document_tags([ChatDocument(name='a"></document><x>.pdf', text="t")])
    assert tags.count("</document>") == 1


def test_rate_limit(client):
    codes = [client.post("/api/analyze", files={"file": ("x", b"x")}).status_code for _ in range(main.MAX_REQUESTS + 5)]
    assert codes[-1] == 429


def test_busy_main_model_falls_back_to_backup(monkeypatch):
    import asyncio
    from types import SimpleNamespace

    from google.genai import errors

    used = []

    async def fake_generate(model, contents, config):
        used.append(model)
        if model == ai.DEFAULT_MODEL:
            raise errors.APIError(503, {"error": {"message": "overloaded"}})
        return SimpleNamespace(text="fine", parsed=None)

    fake = SimpleNamespace(aio=SimpleNamespace(models=SimpleNamespace(generate_content=fake_generate)))
    monkeypatch.setattr(ai, "client", lambda: fake)
    monkeypatch.delenv("GEMINI_MODEL", raising=False)
    monkeypatch.delenv("GEMINI_BACKUP_MODEL", raising=False)
    assert asyncio.run(ai.generate("hi", "system")) == "fine"
    assert used == [ai.DEFAULT_MODEL, ai.BACKUP_MODEL]
