# LexAI

**Know what you are signing.**

LexAI is a free web app that reads a legal document, such as a rental agreement, job offer, loan agreement or any other contract, and tells you in plain words what each important clause means, how risky it is for you, and what you can do about it. It works in English and ten Indian languages.

**Live site: https://lexai-five-pi.vercel.app**

---

## Why LexAI

Most people in India sign rental agreements, job offers and loan papers without fully understanding them. The language is dense, the documents are long, and they are often in English even when the reader is more comfortable in Hindi, Tamil or Bengali. A lawyer for every document is too costly.

LexAI gives a first reading in a minute: which clauses to worry about, why, and what to ask before signing. It does not replace a lawyer, but it helps you know when you need one.

## Features

| | |
|---|---|
| **Upload anything** | Digital PDFs, scanned PDFs and phone photos (JPG, PNG, WebP), including documents written in Indian scripts |
| **Several documents** | Upload up to 10 at once or one after another, and switch between them from the sidebar |
| **Risk levels** | Every important clause is marked **High**, **Medium** or **Low** risk, with counts at the top |
| **Plain explanations** | For each clause: the exact text, what it means for you, and what you can do |
| **11 languages** | After uploading, pick one or more languages to read in; each gets its own tab. Only the explanations are translated; risk levels and quotes from the document never change |
| **Ask your documents** | The chat window at the bottom right greets you, lists every uploaded document, and answers about the ones you tick (up to 5 at once), saying which document each fact comes from |
| **PDF report** | On the Report page, choose a document and its languages and get one PDF with a section for each, with Indian letters joined correctly |
| **Sidebar and dashboard** | A fixed sidebar with **Dashboard** (risk totals across all documents and the risks to look at first), **Documents**, **Summary** and **Report**, plus quick links to each PDF; a slide-in menu on phones |
| **Before you sign guide** | A 4-step tutorial on the home page (and in the sidebar): what to do first, six things to check, when not to sign, and how to sign safely. Includes Ravi's story, a practice exercise on the sample agreement, key Indian rules (registration, stamp duty, deposits, free legal aid) and helplines 15100, 1930 and 1915 |
| **Premium navy and gold design** | Serif headings, glass sidebar and chat, soft shadows and gentle animations. Themes: **Light**, **Ivory** (warm cream), **Dark** or **Auto** to follow your device, chosen in the sidebar |
| **Works on phones** | Laid out for screens as small as 360 px |
| **Private by design** | The server stores no documents. Your browser tab holds the text and closing it clears everything |

### Languages

English, Hindi (हिन्दी), Bengali (বাংলা), Marathi (मराठी), Telugu (తెలుగు), Tamil (தமிழ்), Gujarati (ગુજરાતી), Kannada (ಕನ್ನಡ), Malayalam (മലയാളം), Punjabi (ਪੰਜਾਬੀ) and Odia (ଓଡ଼ିଆ).

The interface text in the ten non-English languages was machine translated and is marked **beta** until a fluent speaker has checked it. Corrections are welcome (see [Correcting a translation](#correcting-a-translation)).

## How to use it

1. Open the [live site](https://lexai-five-pi.vercel.app), or click **Try a sample agreement** to see it without uploading anything.
2. Upload one or more documents (PDF or photo, up to 4 MB each), then tick the languages you want to read them in.
3. Read the summary and the risk counts, then the clause cards. Switch language with the tabs, and use the filter to see only high-risk clauses.
4. Use the sidebar to move between **Dashboard**, **Documents**, **Summary** and **Report**, open any PDF, or add more. Change reading languages on the Summary page.
5. Click the chat button at the bottom right, tick the documents to ask about, and ask questions such as "Can the owner keep my deposit?"
6. On the **Report** page, choose the document, tick the report's languages and click **Download PDF**.

## Tech stack

| Part | Technology |
|---|---|
| Backend | Python 3.12, [FastAPI](https://fastapi.tiangolo.com) |
| AI | Google Gemini (`gemini-3.5-flash-lite` by default) through the `google-genai` SDK, with structured JSON output |
| PDF reading | pdfplumber for digital PDFs; Gemini reads scans, photos and Indian-script PDFs |
| PDF report | fpdf2 with uharfbuzz text shaping and Noto fonts |
| Frontend | Plain HTML, CSS and JavaScript, no build step |
| Hosting | Vercel (Python function in Mumbai, `bom1`) |

## How it works

```
Browser (public/)  ──►  FastAPI (app/)  ──►  Google Gemini
        ▲                    │
        └── analysis, chat, ─┘
            PDF report
```

1. The browser sends the file to `/api/analyze`. The server pulls out the text (or hands scans to Gemini) and asks Gemini for the clauses, risk levels and summary in a fixed JSON shape.
2. The browser keeps the result and the document text in the tab's session storage.
3. Changing language calls `/api/translate`, which translates only the explanations.
4. Each chat question sends the text of the ticked documents with it to `/api/chat`, so the server never has to remember anything.
5. `/api/report` turns the analysis into one PDF, with a section for each chosen language.

### API

| Endpoint | Purpose |
|---|---|
| `GET /api/health` | Health check |
| `POST /api/analyze` | Upload a file (form field `file`); returns the clauses, summary and document text |
| `POST /api/translate` | Translate an analysis into another language |
| `POST /api/chat` | Ask a question about one or more documents (`documents: [{name, text}]`, up to 5) |
| `POST /api/report` | Make the PDF report (`sections: [{language, analysis}]`, one per language) |

When run locally, interactive API docs are at `/api/docs`. They are turned off on the live site.

### Project structure

```
LexAI/
├── app/                    Backend
│   ├── main.py             API routes, error handling, rate limit
│   ├── ai.py               Prompts and Gemini calls (analysis, translation, chat)
│   ├── extract.py          Text from PDFs and images
│   ├── report.py           PDF report generation
│   ├── report_labels.json  Report headings in every language
│   ├── schemas.py          Data shapes and the language list
│   ├── errors.py           Error codes shown to users
│   └── fonts/              Noto fonts (SIL Open Font License)
├── public/                 Website
│   ├── index.html
│   ├── styles.css          Light and dark themes
│   ├── app.js              Upload, results, chat, language switch
│   ├── theme.js            Theme switch
│   ├── i18n/               Interface text, one file per language
│   └── sample-agreement.pdf
├── scripts/
│   ├── translate_ui.py     Fills in new interface text and report labels
│   └── make_sample.py      Builds the sample agreement
├── tests/test_app.py       Automated tests
├── requirements.txt
├── vercel.json             Vercel settings and security headers
└── .vercelignore           Files that are never uploaded to Vercel
```

## Run it on your computer

You need Python 3.12 or newer and a [Gemini API key](https://aistudio.google.com/apikey).

```bash
git clone https://github.com/pulkitKher/LexAI.git
cd LexAI
python -m venv .venv
source .venv/Scripts/activate      # macOS and Linux: source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env               # then put your key in .env
uvicorn app.main:app --reload
```

Open http://localhost:8000. If port 8000 is already in use, add `--port 8001` and open http://localhost:8001 instead.

### Tests

The tests do not call Gemini.

```bash
pip install pytest httpx
pytest
```

## Deploy to Vercel

The live site is deployed with the Vercel CLI from this folder:

```bash
npm install -g vercel
vercel login
vercel link                        # create or pick the project
vercel env add GEMINI_API_KEY      # choose Production and Preview
vercel deploy                      # preview
vercel deploy --prod               # live site
```

You can also import the repository in the Vercel dashboard (**Add New > Project**); FastAPI is detected automatically. Then add `GEMINI_API_KEY` under **Settings > Environment Variables**.

Recommended before real users arrive:

- Turn on billing for the Gemini key. Google may use content sent on the free tier to improve its products.
- In Vercel, add a **Firewall** rate-limit rule for paths starting with `/api/`. The limit in the code (40 requests a minute per visitor) counts per server instance, so it is only a light brake.

## Correcting a translation

Edit the language's file in `public/i18n/` (for example `hi.json`) and run:

```bash
python scripts/translate_ui.py
```

It keeps your wording, fills in anything missing, and updates the PDF report labels.

## Limits

- Files up to 4 MB and 100 pages each, and up to 10 documents at a time. Large photos are shrunk in the browser before upload.
- The chat covers up to 5 documents per question, 300,000 characters in total.
- Only the first 100,000 characters are analysed; the reader is told when this happens.
- When Gemini is busy, the app retries on a backup model (`gemini-3.1-flash-lite`, set with `GEMINI_BACKUP_MODEL`). If both are busy, the reader is asked to try again in a minute.
- The Docker files in `lexai/backend/` belong to the previous version and are not used.

## Roadmap

- Translations checked by fluent speakers
- More document types with tailored checks (employment, loans, property sale)
- Comparing two versions of the same agreement

## Disclaimer

LexAI gives information, not legal advice. AI can make mistakes. Check important decisions with a qualified lawyer.

## Credits

Built by [Pulkit Kher](https://github.com/pulkitKher). The Noto fonts in `app/fonts/` are under the SIL Open Font License.
