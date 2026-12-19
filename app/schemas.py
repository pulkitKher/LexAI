from enum import Enum
from typing import Literal

from pydantic import BaseModel, Field, computed_field

# Languages the interface, analysis, chat and report all support.
LANGUAGES = {
    "en": "English",
    "hi": "Hindi",
    "bn": "Bengali",
    "mr": "Marathi",
    "te": "Telugu",
    "ta": "Tamil",
    "gu": "Gujarati",
    "kn": "Kannada",
    "ml": "Malayalam",
    "pa": "Punjabi (Gurmukhi script)",
    "or": "Odia",
}
Language = Literal["en", "hi", "bn", "mr", "te", "ta", "gu", "kn", "ml", "pa", "or"]

MAX_TEXT_CHARS = 100_000


class RiskLevel(str, Enum):
    HIGH = "high"
    MEDIUM = "medium"
    LOW = "low"


class Clause(BaseModel):
    clause_type: str = Field(max_length=400)
    original_text: str = Field(max_length=4000)
    plain_explanation: str = Field(max_length=6000)
    risk_level: RiskLevel
    recommendation: str = Field(max_length=6000)


class Analysis(BaseModel):
    document_type: str = Field(max_length=400)
    summary: str = Field(max_length=8000)
    clauses: list[Clause] = Field(max_length=40)

    # Counted from the clauses we actually have, never taken from the model.
    @computed_field
    @property
    def counts(self) -> dict[str, int]:
        return {
            level.value: sum(c.risk_level == level for c in self.clauses)
            for level in RiskLevel
        }


class AnalyzeResponse(BaseModel):
    language: Language
    analysis: Analysis
    text: str
    truncated: bool


class TranslateRequest(BaseModel):
    analysis: Analysis
    language: Language


class ChatTurn(BaseModel):
    role: Literal["user", "assistant"]
    text: str = Field(max_length=8000)


class ChatRequest(BaseModel):
    text: str = Field(min_length=1, max_length=MAX_TEXT_CHARS)
    question: str = Field(min_length=1, max_length=1000)
    history: list[ChatTurn] = Field(default=[], max_length=12)
    language: Language = "en"


class ChatResponse(BaseModel):
    answer: str


class ReportRequest(BaseModel):
    analysis: Analysis
    language: Language = "en"
    filename: str = Field(default="", max_length=300)
