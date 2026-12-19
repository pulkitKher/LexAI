"""Machine-translate new interface text.

Usage:  python scripts/translate_ui.py [language codes]

Only fills in keys that are missing, so corrections made by a fluent speaker
are kept. Also refreshes app/report_labels.json, which the PDF report uses.
"""
import asyncio
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from dotenv import load_dotenv  # noqa: E402
from pydantic import BaseModel  # noqa: E402

from app import ai  # noqa: E402
from app.schemas import LANGUAGES  # noqa: E402

I18N = ROOT / "public" / "i18n"
REPORT_KEYS = ("high", "medium", "low", "original", "meaning", "action", "disclaimer",
               "verdict_high", "verdict_medium", "verdict_low", "verdict_none")


class Item(BaseModel):
    key: str
    text: str


def placeholders(text: str) -> list[str]:
    return sorted(re.findall(r"\{\w+\}", text))


async def fill(code: str, english: dict[str, str]) -> None:
    path = I18N / f"{code}.json"
    have = json.loads(path.read_text("utf-8")) if path.exists() else {}
    missing = {k: v for k, v in english.items() if k not in have}
    if missing:
        items = await ai.generate(
            json.dumps([{"key": k, "text": v} for k, v in missing.items()]),
            "Translate the interface text of LexAI, a website that explains contracts to "
            f"ordinary people in India, into {LANGUAGES[code]}. Use short, natural, everyday, "
            "polite wording and the language's own script. Address the reader respectfully. "
            "Keep LexAI, Google Gemini, PDF, JPG, PNG, WEBP, MB, AI and placeholders such as "
            "{n} unchanged. Keys starting with verdict_ are headlines telling the reader what "
            "to do; chat_ is a chat window; err_ are error messages. Return every key.",
            list[Item],
        )
        got = {i.key: i.text.strip() for i in items}
        bad = [k for k, v in missing.items()
               if not got.get(k) or placeholders(got[k]) != placeholders(v)]
        if bad:
            raise SystemExit(f"{code}: missing or broken translations: {bad}")
        have.update({k: got[k] for k in missing})
    ordered = {k: have[k] for k in english}
    path.write_text(json.dumps(ordered, ensure_ascii=False, indent=2) + "\n", "utf-8")
    print(code, "added", len(missing))


async def main() -> None:
    load_dotenv(ROOT / ".env")
    english = json.loads((I18N / "en.json").read_text("utf-8"))
    for code in sys.argv[1:] or [c for c in LANGUAGES if c != "en"]:
        await fill(code, english)
    labels = {}
    for code in LANGUAGES:
        strings = json.loads((I18N / f"{code}.json").read_text("utf-8"))
        labels[code] = {k: v for k, v in strings.items()
                        if k in REPORT_KEYS or k.startswith("report_")}
    (ROOT / "app" / "report_labels.json").write_text(
        json.dumps(labels, ensure_ascii=False, indent=1) + "\n", "utf-8")


asyncio.run(main())
