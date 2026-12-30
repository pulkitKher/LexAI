import logging
import os
import time
from collections import defaultdict, deque
from pathlib import Path

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, File, Form, Request, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse, Response
from fastapi.staticfiles import StaticFiles

from . import ai
from .errors import AppError
from .extract import MAX_FILE_BYTES, extract_text
from .report import build_report
from .schemas import (
    Analysis,
    AnalyzeResponse,
    ChatRequest,
    ChatResponse,
    Language,
    ReportRequest,
    TranslateRequest,
)

load_dotenv()
log = logging.getLogger("lexai")

app = FastAPI(
    title="LexAI",
    description="Explains legal and financial documents in Indian languages",
    version="4.0.0",
    docs_url=None if os.getenv("VERCEL") else "/api/docs",
    openapi_url=None if os.getenv("VERCEL") else "/api/openapi.json",
)


@app.exception_handler(AppError)
async def app_error(_: Request, e: AppError):
    return JSONResponse({"code": e.code}, status_code=e.status)


@app.exception_handler(Exception)
async def unexpected_error(_: Request, e: Exception):
    log.error("Unexpected error", exc_info=e)
    return JSONResponse({"code": "failed"}, status_code=500)


# A light brake on runaway use. Each server instance counts separately, so a
# Vercel Firewall rate-limit rule should sit in front of this in production.
WINDOW_SECONDS = 60
MAX_REQUESTS = 40  # reading one document in many languages takes one request each
recent: dict[str, deque[float]] = defaultdict(deque)


def rate_limit(request: Request):
    ip = request.client.host if request.client else "unknown"
    if os.getenv("VERCEL"):  # set by Vercel's proxy, which clients cannot override
        ip = request.headers.get("x-real-ip", ip)
    now = time.monotonic()
    if len(recent) > 5000:
        for key in [k for k, v in recent.items() if not v or v[-1] < now - WINDOW_SECONDS]:
            del recent[key]
    hits = recent[ip]
    while hits and hits[0] < now - WINDOW_SECONDS:
        hits.popleft()
    if len(hits) >= MAX_REQUESTS:
        raise AppError("rate_limited", 429)
    hits.append(now)


limited = [Depends(rate_limit)]


@app.get("/api/health")
async def health():
    return {"status": "ok"}


@app.post("/api/analyze", dependencies=limited)
async def analyze(file: UploadFile = File(), language: Language = Form("en")) -> AnalyzeResponse:
    data = await file.read(MAX_FILE_BYTES + 1)
    text, truncated = await extract_text(data)
    analysis = await ai.analyze(text, language)
    return AnalyzeResponse(
        language=language, analysis=analysis, text=text, truncated=truncated
    )


@app.post("/api/translate", dependencies=limited)
async def translate(body: TranslateRequest) -> Analysis:
    return await ai.translate(body.analysis, body.language)


@app.post("/api/chat", dependencies=limited)
async def chat(body: ChatRequest) -> ChatResponse:
    return ChatResponse(
        answer=await ai.answer(body.documents, body.question, body.history, body.language)
    )


@app.post("/api/report", dependencies=limited)
async def report(body: ReportRequest) -> Response:
    sections = [(s.analysis, s.language) for s in body.sections]
    pdf = await run_in_threadpool(build_report, sections, body.filename)
    return Response(
        pdf,
        media_type="application/pdf",
        headers={"Content-Disposition": 'attachment; filename="LexAI-report.pdf"'},
    )


# On Vercel, public/ is served by the CDN. Everywhere else, serve it from here.
public = Path(__file__).resolve().parent.parent / "public"
if not os.getenv("VERCEL") and public.is_dir():
    app.mount("/", StaticFiles(directory=public, html=True))
