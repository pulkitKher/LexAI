from enum import Enum
from typing import Literal

from pydantic import BaseModel, Field, computed_field, model_validator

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
# A chat question may cover several documents, within one request body.
MAX_CHAT_DOCS = 5
MAX_CHAT_CHARS = 300_000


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


class ChatDocument(BaseModel):
    name: str = Field(min_length=1, max_length=300)
    text: str = Field(min_length=1, max_length=MAX_TEXT_CHARS)


class ChatRequest(BaseModel):
    documents: list[ChatDocument] = Field(min_length=1, max_length=MAX_CHAT_DOCS)
    question: str = Field(min_length=1, max_length=1000)
    history: list[ChatTurn] = Field(default=[], max_length=12)
    language: Language = "en"

    @model_validator(mode="after")
    def total_size(self):
        if sum(len(d.text) for d in self.documents) > MAX_CHAT_CHARS:
            raise ValueError("documents too long together")
        return self


class ChatResponse(BaseModel):
    answer: str


class ReportSection(BaseModel):
    language: Language
    analysis: Analysis


class ReportRequest(BaseModel):
    sections: list[ReportSection] = Field(min_length=1, max_length=len(LANGUAGES))
    filename: str = Field(default="", max_length=300)

    @model_validator(mode="after")
    def one_section_per_language(self):
        if len({s.language for s in self.sections}) != len(self.sections):
            raise ValueError("each language may appear once")
        return self
