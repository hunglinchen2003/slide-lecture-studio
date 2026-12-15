"""API 請求的欄位。"""

from __future__ import annotations

import re
from typing import Literal

from pydantic import BaseModel, Field, field_validator


class ScriptBody(BaseModel):
    provider: Literal["ollama", "gemini"]
    ollama_url: str = "http://127.0.0.1:11434"
    ollama_model: str = ""
    gemini_api_key: str = ""
    gemini_model: str = "gemini-2.5-flash"
    style: Literal["science", "popular", "kids", "interactive", "custom"]
    custom_prompt: str = Field(default="", max_length=4000)
    language: Literal["zh-Hant", "zh-Hans", "en", "auto"] = "zh-Hant"
    seconds: float = Field(ge=5, le=180)
    previous_slide_text: str = Field(default="", max_length=4000)
    current_text: str = Field(default="", max_length=8000)
    regenerate: bool = False
    instruction: str = Field(default="", max_length=1000)
    model_vision: bool | None = None

    @field_validator(
        "ollama_url",
        "ollama_model",
        "gemini_api_key",
        "gemini_model",
        "custom_prompt",
        "previous_slide_text",
        "current_text",
        "instruction",
    )
    @classmethod
    def strip_text(cls, value: str) -> str:
        return value.strip()


class VoiceBody(BaseModel):
    engine: Literal["edge", "custom"] = "edge"
    voice: str = "zh-TW-HsiaoChenNeural"
    voice_override: str = ""
    rate: str = "+0%"
    pitch: str = "+0Hz"
    model_path: str = ""
    speaker: str = ""
    base_url: str = ""
    service_model: str = ""
    tts_voice: str = ""
    api_key: str = ""

    @field_validator(
        "voice",
        "voice_override",
        "model_path",
        "speaker",
        "base_url",
        "service_model",
        "tts_voice",
        "api_key",
        "rate",
        "pitch",
    )
    @classmethod
    def strip_text(cls, value: str) -> str:
        return value.strip()

    @field_validator("rate")
    @classmethod
    def check_rate(cls, value: str) -> str:
        if not re.fullmatch(r"[+-]\d{1,3}%", value):
            raise ValueError("語速格式要像 +0% 或 -10%。")
        number = int(value[:-1])
        if number < -50 or number > 50:
            raise ValueError("語速請介於 -50% 到 +50%。")
        return value

    @field_validator("pitch")
    @classmethod
    def check_pitch(cls, value: str) -> str:
        if not re.fullmatch(r"[+-]\d{1,3}Hz", value):
            raise ValueError("音高格式要像 +0Hz。")
        number = int(value[:-2])
        if abs(number) > 50:
            raise ValueError("音高請介於 -50Hz 到 +50Hz。")
        return value


class AudioBody(VoiceBody):
    text: str | None = None
    seconds: float | None = None

    @field_validator("seconds")
    @classmethod
    def check_seconds(cls, value: float | None) -> float | None:
        if value is None:
            return None
        if value < 5 or value > 180:
            raise ValueError("每一頁的秒數要介於 5 到 180。")
        return value


class SlideUpdate(BaseModel):
    text: str = Field(default="", max_length=8000)
    seconds: float = Field(ge=5, le=180)


class SecondsUpdate(BaseModel):
    seconds: float = Field(ge=5, le=180)


class RenderBody(BaseModel):
    burn_subtitles: bool = True


class OllamaPing(BaseModel):
    url: str = "http://127.0.0.1:11434"
    model: str = ""

    @field_validator("url", "model")
    @classmethod
    def strip_text(cls, value: str) -> str:
        return value.strip()


class GeminiPing(BaseModel):
    api_key: str = ""
    model: str = "gemini-2.5-flash"

    @field_validator("api_key", "model")
    @classmethod
    def strip_text(cls, value: str) -> str:
        return value.strip()


class SampleBody(BaseModel):
    seconds: float = Field(default=20, ge=5, le=180)
