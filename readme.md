# LexAI

**Know what you are signing.** LexAI reads a rental agreement, job offer, loan or other contract, marks each important clause as high, medium or low risk, and explains it in plain words, in English and ten Indian languages.

## What it does

- **Reads PDFs, scans and photos**, including documents written in Indian languages
- **Flags risks**: what the document says, what it means, and what to do about it
- **Answers questions** about the document in a chat window
- **Makes a PDF report** in the reader's language
- **Switches language at any time.** Only the explanations are translated, so risk levels and quotes from the document never change
- **Light and dark themes**, on phones and computers

Languages: English, Hindi, Bengali, Marathi, Telugu, Tamil, Gujarati, Kannada, Malayalam, Punjabi and Odia. All except English are machine translated and marked beta until a fluent speaker has checked them.

## Run it on your computer

You need Python 3.12 or newer and a [Gemini API key](https://aistudio.google.com).

```bash
git clone https://github.com/pulkitKher/LexAI.git
cd LexAI
python -m venv .venv
source .venv/Scripts/activate      # macOS and Linux: source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env               # then put your key in .env
uvicorn app.main:app --reload
```

Open http://localhost:8000. The API documentation is at http://localhost:8000/api/docs.

Run the tests (they do not call Gemini):

```bash
pip install pytest httpx
pytest
```

## Deploy to Vercel

1. In Vercel, choose **Add New > Project** and import this repository. Keep the root directory as it is; FastAPI is detected automatically.
2. Add `GEMINI_API_KEY` as an environment variable.
3. Deploy.
4. Under **Firewall**, add a rate-limit rule for paths starting with `/api/`. The limit in the code counts per server instance, so it is only a light brake.

Before real users upload contracts, turn on billing for the Gemini key. Google may use content sent on the free tier to improve its products.

## How it works

```
Browser (public/)  ──  FastAPI (app/)  ──  Google Gemini
```

| File | Purpose |
|---|---|
| `app/main.py` | API routes, error handling, rate limit |
| `app/extract.py` | Text from digital PDFs; scans and Indian scripts go to Gemini |
| `app/ai.py` | Prompts for analysis, translation and chat |
| `app/report.py` | PDF report, with correct joining of Indian letters |
| `app/schemas.py` | Data shapes and the language list |
| `public/` | The website: plain HTML, CSS and JavaScript |
| `public/i18n/` | Interface text in each language |
| `scripts/translate_ui.py` | Translates new interface text and refreshes the report labels |

| Endpoint | Purpose |
|---|---|
| `POST /api/analyze` | Upload a file, get its clauses and text |
| `POST /api/translate` | Translate an analysis |
| `POST /api/chat` | Ask about the document |
| `POST /api/report` | Make the PDF report |

The server keeps no documents. The browser tab holds the text and sends it along with each question.

**To correct a translation**, edit the file in `public/i18n/` and run `python scripts/translate_ui.py`. It keeps your wording and updates the report labels.

## Limits

- Files up to 4 MB and 100 pages. Large photos are shrunk in the browser first.
- Only the first 100,000 characters are analysed; the reader is told when this happens.
- The Docker files in `lexai/backend/` belong to the previous version and are on hold.

## Disclaimer

LexAI gives information, not legal advice. AI can make mistakes. Check important decisions with a qualified lawyer.

## Credits

Built by [Pulkit Kher](https://github.com/pulkitKher). MIT License. The Noto fonts in `app/fonts/` are under the SIL Open Font License.
