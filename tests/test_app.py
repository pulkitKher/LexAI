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
    text = pdf_text(build_report(Analysis(**ANALYSIS), language, "my file.pdf"))
    assert "<per day>" in text  # text is printed literally, not parsed
    assert "my file.pdf" in text
    import datetime
    assert f"/{datetime.date.today().year}" in text  # the date is not garbled


def test_report_with_very_long_clause():
    data = {**ANALYSIS, "clauses": [{**ANALYSIS["clauses"][0], "plain_explanation": "word " * 1150}]}
    assert build_report(Analysis(**data), "en").startswith(b"%PDF")


def test_report_without_clauses():
    text = pdf_text(build_report(Analysis(document_type="Recipe", summary="Cake", clauses=[]), "en"))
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
    r = client.post("/api/report", json={"analysis": body, "language": "ta"})
    assert r.headers["content-type"] == "application/pdf"


def test_rate_limit(client):
    codes = [client.post("/api/analyze", files={"file": ("x", b"x")}).status_code for _ in range(25)]
    assert codes[-1] == 429
