"""Turn an uploaded file into text."""
import asyncio
import io
import logging
import re

import pdfplumber
from pdfplumber.utils.exceptions import PdfminerException
from pdfminer.pdfdocument import PDFPasswordIncorrect

from . import ai
from .errors import AppError
from .schemas import MAX_TEXT_CHARS

log = logging.getLogger("lexai")

MAX_FILE_BYTES = 4 * 1024 * 1024  # Vercel rejects request bodies over 4.5 MB
MIN_TEXT_CHARS = 50
MAX_PAGES = 100
INDIC = re.compile(r"[\u0900-\u0D7F]")


def sniff(data: bytes) -> str:
    """Identify the file by its contents, not its name."""
    if b"%PDF-" in data[:1024]:
        return "application/pdf"
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    raise AppError("unsupported", 415)


def read_digital_pdf(data: bytes) -> str | None:
    """Text of a digital PDF, or None if Gemini should read it as an image instead."""
    try:
        with pdfplumber.open(io.BytesIO(data)) as pdf:
            if len(pdf.pages) > MAX_PAGES:
                raise AppError("too_long", 413)
            pages = []
            for page in pdf.pages:
                text = page.extract_text() or ""
                if len(text.strip()) < 20 and page.images:
                    return None  # a scanned page
                pages.append(text)
                page.close()
    except AppError:
        raise
    except PdfminerException as e:
        if e.args and isinstance(e.args[0], PDFPasswordIncorrect):
            raise AppError("locked", 422) from e
        log.warning("pdfplumber could not open the file: %r", e)
        return None
    except Exception as e:
        log.warning("pdfplumber failed: %r", e)
        return None

    text = clean("\n\n".join(pages))
    # Indian scripts come out of PDFs with their vowel signs scrambled, and
    # "(cid:12)" means the font has no text mapping. Reading the page image is better.
    if len(text) < MIN_TEXT_CHARS or text.count("(cid:") > 5 or len(INDIC.findall(text)) > 50:
        return None
    return text


def clean(text: str) -> str:
    text = re.sub(r"[^\S\n]+", " ", text.replace("\x00", ""))
    return re.sub(r"\s*\n\s*\n\s*", "\n\n", text).strip()


async def extract_text(data: bytes) -> tuple[str, bool]:
    """Returns the text, and whether it had to be cut short."""
    if len(data) > MAX_FILE_BYTES:
        raise AppError("too_large", 413)
    mime = sniff(data)
    text = None
    if mime == "application/pdf":
        text = await asyncio.to_thread(read_digital_pdf, data)
    if text is None:
        text = clean(await ai.transcribe(data, mime))
    if len(text) < MIN_TEXT_CHARS:
        raise AppError("unreadable", 422)
    return text[:MAX_TEXT_CHARS], len(text) > MAX_TEXT_CHARS
