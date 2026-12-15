"""台詞整理、字幕切句，以及跟網路位址有關的小工具。"""

from __future__ import annotations

import re
from engine.errors import AppError

_END_PUNCT = "。！？!?；;，、,：:…"
_THINK = re.compile(r"<think>[\s\S]*?</think>", re.IGNORECASE)


def strip_think(text: str) -> str:
    return _THINK.sub("", text or "").strip()


def is_cjk_text(text: str) -> bool:
    cjk = len(re.findall(r"[\u4e00-\u9fff]", text or ""))
    letters = len(re.findall(r"[A-Za-z]", text or ""))
    return cjk >= 8 and cjk >= letters


def clean_script(raw: str) -> str:
    text = strip_think(raw or "")
    text = text.replace("**", "").replace("__", "")
    if text.startswith("```"):
        text = re.sub(r"^```[^\n]*\n?", "", text)
        text = re.sub(r"\n?```$", "", text)
    text = text.strip()
    if len(text) >= 2 and (
        (text[0] == text[-1] and text[0] in "\"'")
        or (text.startswith("「") and text.endswith("」"))
    ):
        text = text[1:-1].strip()

    lines: list[str] = []
    for line in text.splitlines():
        line = line.strip()
        if not line:
            continue
        line = re.sub(r"^#{1,6}\s*", "", line)
        line = re.sub(r"^(\*|-|•|\d+[.)、])\s*", "", line)
        line = re.sub(r"^(台詞|講稿|解說|旁白|稿)\s*[:：]\s*", "", line)
        line = line.strip()
        if line:
            lines.append(line)
    if not lines:
        return ""

    cjk = is_cjk_text("".join(lines))
    output: list[str] = []
    for line in lines:
        if cjk and line[-1] not in _END_PUNCT and line[-1] not in "」\"'）)":
            line += "。"
        output.append(line)
    if cjk:
        return "".join(output).strip()
    return " ".join(output).strip()


def char_budget(seconds: float, language: str) -> tuple[int, int, str]:
    seconds = max(5.0, min(180.0, float(seconds)))
    if language == "en":
        mid = seconds * 2.3
        low = max(12, int(round(mid * 0.8)))
        high = max(low + 4, int(round(mid * 1.15)))
        return low, high, "個英文單字"
    mid = seconds * 4.0
    low = max(12, int(round(mid * 0.75)))
    high = max(low + 6, int(round(mid * 1.15)))
    return low, high, "個字"


def hold_seconds(target: float, audio_seconds: float) -> float:
    """畫面至少停留使用者設定的秒數；語音更長時跟著延長，不截斷。"""
    target = max(0.0, float(target))
    audio_seconds = max(0.0, float(audio_seconds))
    return max(target, audio_seconds + 0.35, 0.8)


def split_phrases(text: str, limit: int | None = None) -> list[str]:
    raw = (text or "").strip()
    if not raw:
        return []
    cjk = is_cjk_text(raw)
    if cjk:
        raw = re.sub(r"\s+", "", raw)
        limit = limit or 24
        pieces = re.split(r"(?<=[。！？!?；;])", raw)
    else:
        raw = re.sub(r"\s+", " ", raw)
        limit = limit or 48
        pieces = re.split(r"(?<=[.!?])\s+", raw)
    chunks: list[str] = []
    for piece in pieces:
        piece = piece.strip(" \n\t")
        if piece:
            chunks.extend(_pack(piece, limit, cjk))
    return chunks


def _pack(text: str, limit: int, cjk: bool) -> list[str]:
    if len(text) <= limit:
        return [text]
    if cjk:
        bits = [bit for bit in re.split(r"(?<=[，、,：:])", text) if bit]
        joiner = ""
    else:
        bits = [bit for bit in text.split(" ") if bit]
        joiner = " "
    if len(bits) <= 1:
        return _hard_wrap(text, limit)
    chunks: list[str] = []
    buf = ""
    for bit in bits:
        candidate = bit if not buf else buf + joiner + bit
        if buf and len(candidate) > limit:
            chunks.append(buf)
            buf = bit
        else:
            buf = candidate
    if buf:
        chunks.append(buf)
    flattened: list[str] = []
    for chunk in chunks:
        if len(chunk) > int(limit * 1.5):
            flattened.extend(_hard_wrap(chunk, limit))
        else:
            flattened.append(chunk)
    return [chunk.strip() for chunk in flattened if chunk.strip()]


def _hard_wrap(text: str, limit: int) -> list[str]:
    if " " in text and not is_cjk_text(text):
        words = text.split(" ")
        chunks: list[str] = []
        buf = ""
        for word in words:
            candidate = word if not buf else f"{buf} {word}"
            if buf and len(candidate) > limit:
                chunks.append(buf)
                buf = word
            else:
                buf = candidate
        if buf:
            chunks.append(buf)
        return chunks or [text]
    return [text[i : i + limit].strip() for i in range(0, len(text), limit) if text[i : i + limit].strip()]


def phrase_cues(phrases: list[str], audio_seconds: float) -> list[tuple[float, float, str]]:
    phrases = [phrase.strip() for phrase in phrases if phrase and phrase.strip()]
    if not phrases or audio_seconds <= 0:
        return []
    weights = [max(1, len(phrase)) for phrase in phrases]
    total = sum(weights)
    cues: list[tuple[float, float, str]] = []
    start = 0.0
    for index, (phrase, weight) in enumerate(zip(phrases, weights)):
        if index == len(phrases) - 1:
            end = float(audio_seconds)
        else:
            end = start + audio_seconds * weight / total
        if end < start:
            end = start
        cues.append((start, end, phrase))
        start = end
    return cues


def ass_escape(text: str) -> str:
    return (
        text.replace("\\", "\\\\")
        .replace("{", "\\{")
        .replace("}", "\\}")
        .replace("\n", "\\N")
    )


def ass_time(seconds: float) -> str:
    seconds = max(0.0, float(seconds))
    total_cs = int(round(seconds * 100))
    cs = total_cs % 100
    total_s = total_cs // 100
    second = total_s % 60
    total_m = total_s // 60
    minute = total_m % 60
    hour = total_m // 60
    return f"{hour}:{minute:02d}:{second:02d}.{cs:02d}"


def srt_time(seconds: float) -> str:
    seconds = max(0.0, float(seconds))
    total_ms = int(round(seconds * 1000))
    milli = total_ms % 1000
    total_s = total_ms // 1000
    second = total_s % 60
    total_m = total_s // 60
    minute = total_m % 60
    hour = total_m // 60
    return f"{hour:02d}:{minute:02d}:{second:02d},{milli:03d}"


def model_matches(requested: str, available: list[str]) -> bool:
    name = requested.strip()
    if not name:
        return False
    for item in available:
        if item == name or item.split(":")[0] == name:
            return True
    return False


def normalize_http_url(url: str, default: str = "http://127.0.0.1:11434") -> str:
    value = (url or "").strip().rstrip("/")
    if not value:
        value = default
    if not value.startswith(("http://", "https://")):
        raise AppError("位址需要以 http:// 或 https:// 開頭。")
    return value


def speech_url(base: str) -> str:
    value = (base or "").strip().rstrip("/")
    if not value.startswith(("http://", "https://")):
        raise AppError("語音服務位址需要以 http:// 或 https:// 開頭。")
    if value.endswith("/audio/speech"):
        return value
    if value.endswith("/v1"):
        return value + "/audio/speech"
    return value + "/v1/audio/speech"


def is_local_url(url: str) -> bool:
    host = url.split("://", 1)[-1].split("/", 1)[0].split("@")[-1]
    host = host.split(":")[0].strip("[]").lower()
    return host in {"localhost", "127.0.0.1", "::1", "0.0.0.0"}


def safe_display_name(name: str) -> str:
    base = (name or "").replace("\\", "/").split("/")[-1]
    base = re.sub(r"[\x00-\x1f]", "", base).strip()
    return base[:180] or "未命名"


def sniff_audio_ext(data: bytes) -> str:
    if data[:3] == b"ID3" or data[:2] in {b"\xff\xfb", b"\xff\xf3", b"\xff\xf2"}:
        return ".mp3"
    if data[:4] == b"RIFF":
        return ".wav"
    if data[:4] == b"OggS":
        return ".ogg"
    if len(data) > 8 and data[4:8] == b"ftyp":
        return ".m4a"
    return ".mp3"
