"""Builds the PDF report from an analysis."""
import json
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path

from fpdf import FPDF
from fpdf.enums import XPos, YPos

from .schemas import Analysis, Clause, RiskLevel

HERE = Path(__file__).parent
LABELS = json.loads((HERE / "report_labels.json").read_text("utf-8"))

SCRIPTS = {
    "Devanagari": re.compile(r"[\u0900-\u097F]"),
    "Bengali": re.compile(r"[\u0980-\u09FF]"),
    "Gurmukhi": re.compile(r"[\u0A00-\u0A7F]"),
    "Gujarati": re.compile(r"[\u0A80-\u0AFF]"),
    "Oriya": re.compile(r"[\u0B00-\u0B7F]"),
    "Tamil": re.compile(r"[\u0B80-\u0BFF]"),
    "Telugu": re.compile(r"[\u0C00-\u0C7F]"),
    "Kannada": re.compile(r"[\u0C80-\u0CFF]"),
    "Malayalam": re.compile(r"[\u0D00-\u0D7F]"),
}

# ISO 15924 codes, which tell the shaper how to join each script
SHAPING = {
    "Noto": "latn", "Devanagari": "deva", "Bengali": "beng", "Gurmukhi": "guru",
    "Gujarati": "gujr", "Oriya": "orya", "Tamil": "taml", "Telugu": "telu",
    "Kannada": "knda", "Malayalam": "mlym",
}

INK = (15, 27, 51)
MUTED = (85, 98, 124)
RULE = (223, 229, 240)
NAVY = (15, 35, 71)
GOLD = (201, 161, 59)
WHITE = (255, 255, 255)
# text colour, pale background
COLOURS = {
    RiskLevel.HIGH: ((190, 30, 45), (253, 236, 237)),
    RiskLevel.MEDIUM: ((150, 86, 0), (255, 244, 214)),
    RiskLevel.LOW: ((18, 112, 66), (228, 246, 235)),
}
IST = timezone(timedelta(hours=5, minutes=30))
MARGIN = 18
PAD = 5


class Report(FPDF):
    def __init__(self, labels: dict[str, str], all_text: str):
        super().__init__(format="A4")
        self.labels = labels
        self.set_margins(MARGIN, 18, MARGIN)
        self.set_auto_page_break(True, 20)
        for style, weight in (("", "Regular"), ("B", "Bold")):
            self.add_font("Noto", style, HERE / "fonts" / f"NotoSans-{weight}.ttf")
        # These fonts hold Latin letters too, so each block of text needs just one.
        for script, pattern in SCRIPTS.items():
            if pattern.search(all_text):
                for style, weight in (("", "Regular"), ("B", "Bold")):
                    self.add_font(script, style, HERE / "fonts" / f"NotoSans{script}-{weight}.ttf")
        self.c_margin = 0  # line text up with the edges of boxes
        self.str_alias_nb_pages = ""  # total is filled in by a second pass
        self.total_pages = 0

    def use_font(self, text: str, size: float, bold: bool = False):
        """Pick the font that covers most of this text."""
        hits = {script: len(p.findall(text)) for script, p in SCRIPTS.items()}
        script = max(hits, key=hits.get)
        if not hits[script]:
            script = "Noto"
        # Name the script, or a line starting with "LexAI" is shaped as English.
        self.set_text_shaping(True, script=SHAPING[script])
        self.set_font(script, "B" if bold else "", size)

    def footer(self):
        self.set_y(-14)
        self.set_font("Noto", "", 8)
        self.set_text_color(*MUTED)
        self.cell(0, 5, "LexAI")
        self.set_x(MARGIN)
        page = self.labels["report_page"].replace("{n}", str(self.page_no()))
        page = page.replace("{total}", str(self.total_pages))
        self.use_font(page, 8)
        self.cell(0, 5, page, align="R")

    def text_block(self, text, size, colour=INK, bold=False, width=0.0, x=MARGIN,
                   line=1.6, measure=False) -> float:
        """Draw wrapped text at x, or just measure it. Returns the height."""
        text = text.replace("½", " 1/2")  # the one common sign the fonts lack
        self.use_font(text, size, bold)
        self.set_text_color(*colour)
        self.set_x(x)
        return self.multi_cell(
            width or self.epw, size * 0.3528 * line, text, align="L",
            new_x=XPos.LMARGIN, new_y=YPos.NEXT, dry_run=measure, output="HEIGHT",
        )

    def space_left(self) -> float:
        return self.page_break_trigger - self.get_y()

    def heading(self, text: str, keep_with: float = 30):
        if self.space_left() < keep_with:
            self.add_page()
        self.ln(3)
        self.text_block(text, 14, bold=True)
        self.ln(2)

    def pill(self, text: str, level: RiskLevel, right: float, y: float):
        colour, pale = COLOURS[level]
        self.use_font(text, 8.5, bold=True)
        width = self.get_string_width(text) + 7
        self.set_fill_color(*pale)
        self.rect(right - width, y, width, 6.4, style="F", round_corners=True, corner_radius=3.2)
        self.set_text_color(*colour)
        self.set_xy(right - width, y)
        self.cell(width, 6.4, text, align="C")

    def clause_card(self, number: int, clause: Clause):
        labels, colour = self.labels, COLOURS[clause.risk_level][0]
        inner = self.epw - 2 * PAD
        self.use_font(labels[clause.risk_level.value], 8.5, bold=True)
        pill_width = self.get_string_width(labels[clause.risk_level.value]) + 12
        title = f"{number}. {clause.clause_type}"
        parts = (
            (labels["original"], clause.original_text, MUTED),
            (labels["meaning"], clause.plain_explanation, INK),
            (labels["action"], clause.recommendation, INK),
        )

        def height() -> float:
            h = PAD + self.text_block(title, 11.5, bold=True, width=inner - pill_width, measure=True)
            for label, body, _ in parts:
                h += 2.5 + self.text_block(label, 8.5, bold=True, width=inner, measure=True)
                h += self.text_block(body, 10, width=inner, measure=True)
            return h + PAD

        total = height()
        page_height = self.page_break_trigger - self.t_margin
        boxed = total <= page_height
        if boxed and self.space_left() < total:
            self.add_page()
        top, page = self.get_y(), self.page_no()
        if boxed:
            self.set_draw_color(*RULE)
            self.set_line_width(0.3)
            self.rect(MARGIN, top, self.epw, total, round_corners=True, corner_radius=2.5)

        x = MARGIN + PAD
        self.pill(labels[clause.risk_level.value], clause.risk_level,
                  MARGIN + self.epw - PAD, top + PAD)
        self.set_y(top + PAD)
        self.text_block(title, 11.5, bold=True, width=inner - pill_width, x=x)
        for label, body, body_colour in parts:
            self.ln(2.5)
            self.text_block(label, 8.5, colour, bold=True, width=inner, x=x)
            self.text_block(body, 10, body_colour, width=inner, x=x)
        if boxed and self.page_no() == page:
            self.set_y(top + total)
        self.ln(4)


def verdict(analysis: Analysis) -> str:
    for level in RiskLevel:
        if analysis.counts[level.value]:
            return f"verdict_{level.value}"
    return "verdict_none"


# Each language's name in its own script, shown on its section of the report.
NATIVE = {
    "en": "English", "hi": "हिन्दी", "bn": "বাংলা", "mr": "मराठी", "te": "తెలుగు",
    "ta": "தமிழ்", "gu": "ગુજરાતી", "kn": "ಕನ್ನಡ", "ml": "മലയാളം", "pa": "ਪੰਜਾਬੀ", "or": "ଓଡ଼ିଆ",
}


def section(pdf: Report, analysis: Analysis, language: str, filename: str, several: bool):
    labels = pdf.labels

    # Title band
    pdf.set_fill_color(*NAVY)
    pdf.rect(0, 0, pdf.w, 34, style="F")
    pdf.set_fill_color(*GOLD)
    pdf.rect(0, 34, pdf.w, 1.2, style="F")
    if several:
        name = NATIVE[language]
        pdf.use_font(name, 11, bold=True)
        pdf.set_text_color(*WHITE)
        pdf.set_xy(MARGIN, 9)
        pdf.cell(pdf.epw, 11 * 0.3528 * 1.6, name, align="R")
    pdf.set_y(9)
    pdf.text_block("LexAI", 11, WHITE, bold=True)
    pdf.text_block(labels["report_title"], 20, WHITE, bold=True, line=1.5)
    pdf.set_y(42)

    # Document facts
    facts = [(labels["report_type"], analysis.document_type)]
    if filename:
        short = filename if len(filename) <= 70 else filename[:67] + "..."
        facts.append((labels["report_file"], short))
    facts.append((labels["report_date"], datetime.now(IST).strftime("%d/%m/%Y")))
    for label, value in facts:
        y = pdf.get_y()
        pdf.text_block(label, 9.5, MUTED, width=42)
        after_label = pdf.get_y()
        pdf.set_y(y)
        pdf.text_block(value, 9.5, width=pdf.epw - 44, x=MARGIN + 44)
        pdf.set_y(max(after_label, pdf.get_y()) + 0.8)
    pdf.ln(4)

    # Verdict and counts
    pdf.text_block(labels[verdict(analysis)], 18, bold=True, line=1.45)
    pdf.ln(2.5)
    counts = [(level, analysis.counts[level.value]) for level in RiskLevel]
    if analysis.clauses:
        gap = 4
        box = (pdf.epw - 2 * gap) / 3
        top = pdf.get_y()
        for i, (level, count) in enumerate(counts):
            colour, pale = COLOURS[level]
            x = MARGIN + i * (box + gap)
            pdf.set_fill_color(*pale)
            pdf.rect(x, top, box, 23, style="F", round_corners=True, corner_radius=2.5)
            pdf.set_y(top + 2)
            pdf.text_block(str(count), 20, colour, bold=True, width=box - 8, x=x + 4, line=1.4)
            pdf.text_block(labels[level.value], 9.5, colour, bold=True, width=box - 8, x=x + 4)
        pdf.set_y(top + 26)

    pdf.heading(labels["report_summary"])
    pdf.text_block(analysis.summary, 10.5, line=1.7)

    ordered = sorted(analysis.clauses, key=lambda c: list(RiskLevel).index(c.risk_level))
    if ordered:
        pdf.heading(labels["report_glance"], keep_with=45)
        pdf.set_draw_color(*RULE)
        pdf.set_line_width(0.3)
        for number, clause in enumerate(ordered, 1):
            title = f"{number}. {clause.clause_type}"
            width = pdf.epw - 50
            row = pdf.text_block(title, 10, width=width, measure=True) + 4
            row = max(row, 9.5)
            if pdf.space_left() < row:
                pdf.add_page()
            top = pdf.get_y()
            pdf.pill(labels[clause.risk_level.value], clause.risk_level,
                     MARGIN + pdf.epw, top + (row - 6.4) / 2)
            pdf.set_y(top + 2)
            pdf.text_block(title, 10, width=width)
            pdf.set_y(top + row)
            pdf.line(MARGIN, top + row, MARGIN + pdf.epw, top + row)

        pdf.add_page()
        pdf.text_block(labels["report_clause"], 14, bold=True)
        pdf.ln(3)
        for number, clause in enumerate(ordered, 1):
            pdf.clause_card(number, clause)

    pdf.ln(2)
    if pdf.space_left() < 18:
        pdf.add_page()
    pdf.text_block(labels["disclaimer"], 9, MUTED)


def render(sections: list[tuple[Analysis, str]], filename: str, total_pages: int) -> Report:
    all_text = json.dumps(
        [filename] + [[LABELS[lang], a.model_dump(mode="json")] for a, lang in sections],
        ensure_ascii=False,
    )
    pdf = Report(LABELS[sections[0][1]], all_text)
    pdf.total_pages = total_pages
    pdf.set_title(f"LexAI - {pdf.labels['report_title']}")
    pdf.set_creator("LexAI")
    for analysis, language in sections:
        pdf.add_page()  # closes the previous page, so its footer keeps its own language
        pdf.labels = LABELS[language]
        section(pdf, analysis, language, filename, several=len(sections) > 1)
    return pdf


def build_report(sections: list[tuple[Analysis, str]], filename: str = "") -> bytes:
    """One PDF with a section for each (analysis, language) pair, in the order given."""
    filename = "".join(c for c in filename if c.isprintable()).strip()
    # First pass counts the pages, second pass prints "Page 1 of N".
    pages = render(sections, filename, 0).page_no()
    return bytes(render(sections, filename, pages).output())
