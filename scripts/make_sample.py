"""Creates public/sample-agreement.pdf, a made-up agreement for trying LexAI."""
from pathlib import Path

from fpdf import FPDF

ROOT = Path(__file__).resolve().parent.parent
CLAUSES = [
    "The Tenant shall pay a monthly rent of Rs. 18,000 on or before the 5th day of each month. Late payment shall attract a penalty of Rs. 500 for every day of delay.",
    "The Tenant has paid an interest-free security deposit of Rs. 1,80,000, being ten months' rent. The Owner may deduct from it any amount the Owner considers appropriate for painting, cleaning or repairs, and shall refund the balance within 90 days of vacating.",
    "This Agreement is for a period of 11 months from 1 January 2027. The rent shall increase by 15 percent on each renewal.",
    "For the first 10 months the Tenant shall not terminate this Agreement. If the Tenant vacates during this lock-in period, the Tenant shall pay the rent for all remaining months and the security deposit shall be forfeited.",
    "The Owner may terminate this Agreement at any time, without giving any reason, by giving 7 days' notice.",
    "The Owner or the Owner's agent may enter and inspect the premises at any time without prior notice.",
    "The Tenant shall pay electricity and water charges according to the meter readings. Maintenance charges of Rs. 2,200 per month shall be paid by the Tenant to the society.",
    "Minor day-to-day repairs shall be carried out by the Tenant. Structural and major repairs shall be carried out by the Owner.",
    "The Tenant shall use the premises only for residential purposes and shall not sublet any part of it.",
    "Any dispute arising from this Agreement shall be subject to the jurisdiction of the courts at Pune.",
]

pdf = FPDF(format="A4")
pdf.set_margins(24, 24, 24)
pdf.set_auto_page_break(True, 22)
pdf.add_page()
pdf.set_font("Times", "I", 10)
pdf.cell(0, 6, "Sample document. All names and details are made up.", align="C", new_x="LMARGIN", new_y="NEXT")
pdf.ln(4)
pdf.set_font("Times", "B", 16)
pdf.cell(0, 10, "LEAVE AND LICENCE AGREEMENT", align="C", new_x="LMARGIN", new_y="NEXT")
pdf.ln(4)
pdf.set_font("Times", "", 12)
pdf.multi_cell(0, 6.5, "This Agreement is made at Pune on 20 December 2026 between A. Sample (the \"Owner\") and B. Example (the \"Tenant\") for Flat 4, Example Apartments, Pune, on the following terms:", new_x="LMARGIN", new_y="NEXT")
pdf.ln(3)
for i, clause in enumerate(CLAUSES, 1):
    pdf.multi_cell(0, 6.5, f"{i}. {clause}", new_x="LMARGIN", new_y="NEXT")
    pdf.ln(2.5)
pdf.ln(12)
pdf.cell(80, 6, "Owner")
pdf.cell(0, 6, "Tenant", align="R")
pdf.output(str(ROOT / "public" / "sample-agreement.pdf"))
