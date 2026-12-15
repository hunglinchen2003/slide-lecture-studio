"""免費 Edge 語音，或使用者自己的 Piper 模型 / OpenAI 相容語音服務。"""

from __future__ import annotations

import asyncio
import logging
import re
import shutil
import subprocess
import time
from pathlib import Path

import httpx

from engine.errors import AppError
from engine.schemas import VoiceBody
from engine.textutil import is_local_url, sniff_audio_ext, speech_url

_VOICE_NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9._:-]{1,80}")
_CACHE: dict[str, object] = {"at": 0.0, "voices": []}

LABELS = {
    "zh-TW-HsiaoChenNeural": "曉臻（台灣女聲）",
    "zh-TW-HsiaoYuNeural": "曉雨（台灣女聲）",
    "zh-TW-YunJheNeural": "雲哲（台灣男聲）",
    "zh-HK-HiuMaanNeural": "曉曼（香港女聲）",
    "zh-HK-HiuGaaiNeural": "曉佳（香港女聲）",
    "zh-HK-WanLungNeural": "雲龍（香港男聲）",
    "zh-CN-XiaoxiaoNeural": "曉曉（大陸女聲）",
    "zh-CN-XiaoyiNeural": "曉伊（大陸女聲）",
    "zh-CN-YunjianNeural": "雲健（大陸男聲）",
    "zh-CN-YunxiNeural": "雲希（大陸男聲）",
    "zh-CN-YunyangNeural": "雲揚（大陸男聲）",
    "en-US-JennyNeural": "Jenny（美國女聲）",
    "en-US-GuyNeural": "Guy（美國男聲）",
    "en-US-AriaNeural": "Aria（美國女聲）",
    "ja-JP-NanamiNeural": "七海（日文女聲）",
    "ja-JP-KeitaNeural": "圭太（日文男聲）",
}

LOCALE_RANK = {"zh-TW": 0, "zh-HK": 1, "zh-CN": 2, "en-US": 3, "en-GB": 4, "ja-JP": 5}

FALLBACK = [
    {"shortName": name, "locale": "-".join(name.split("-")[:2]), "gender": "", "label": label}
    for name, label in LABELS.items()
]


def voice_signature(body: VoiceBody) -> str:
    if body.engine == "edge":
        voice = body.voice_override or body.voice
        return f"edge|{voice}|{body.rate}|{body.pitch}"
    if body.model_path:
        return f"piper|{body.model_path}|{body.speaker}"
    return f"openai|{body.base_url}|{body.service_model}|{body.tts_voice}"


async def list_edge_voices(refresh: bool = False) -> tuple[list[dict], str]:
    now = time.time()
    cached = _CACHE.get("voices") or []
    if not refresh and cached and now - float(_CACHE["at"]) < 6 * 3600:
        return list(cached), "live"
    try:
        import edge_tts

        raw = await edge_tts.list_voices()
    except Exception:
        logging.exception("edge voice list failed")
        return FALLBACK, "fallback"
    voices = []
    for item in raw:
        short = item.get("ShortName") or ""
        if not short:
            continue
        gender = {"Female": "女聲", "Male": "男聲"}.get(item.get("Gender") or "", "")
        label = LABELS.get(short) or f"{short} {gender}".strip()
        voices.append(
            {
                "shortName": short,
                "locale": item.get("Locale") or "",
                "gender": item.get("Gender") or "",
                "label": label,
            }
        )
    voices.sort(key=lambda voice: (LOCALE_RANK.get(voice["locale"], 50), voice["label"]))
    if not voices:
        return FALLBACK, "fallback"
    _CACHE["at"] = now
    _CACHE["voices"] = voices
    return voices, "live"


async def synthesize(text: str, body: VoiceBody, dest: Path) -> Path:
    spoken = text.replace("\x00", "").strip()
    if not spoken:
        raise AppError("沒有可以朗讀的台詞。")
    if len(spoken) > 8000:
        raise AppError("台詞超過 8000 字，請縮短這一頁。")
    dest.parent.mkdir(parents=True, exist_ok=True)
    if body.engine == "edge":
        voice = body.voice_override or body.voice or "zh-TW-HsiaoChenNeural"
        if not _VOICE_NAME.fullmatch(voice):
            raise AppError("語音名稱只能包含英文、數字、點、底線、冒號和減號。")
        return await _edge(spoken, voice, body.rate, body.pitch, dest.with_suffix(".mp3"))
    if body.model_path and body.base_url:
        raise AppError("模型檔和語音服務請只填一種。")
    if body.model_path:
        return await asyncio.to_thread(_piper, spoken, body, dest.with_suffix(".wav"))
    if body.base_url:
        return await _openai(spoken, body, dest.with_suffix(".mp3"))
    raise AppError("請選擇 Edge 語音，或填上自己的模型檔、語音服務位址。")


async def _edge(text: str, voice: str, rate: str, pitch: str, dest: Path) -> Path:
    import edge_tts

    communicate = edge_tts.Communicate(text, voice, rate=rate, pitch=pitch)
    try:
        await communicate.save(str(dest))
    except Exception as exc:
        raise AppError(
            f"Edge 語音失敗：{exc}。這是免費語音，不需要金鑰，但這台電腦要能連上網際網路。"
        ) from exc
    if not dest.exists() or dest.stat().st_size < 200:
        raise AppError("沒有產生語音。請改寫台詞或換一個聲音。")
    return dest


def _piper(text: str, body: VoiceBody, dest: Path) -> Path:
    model = Path(body.model_path)
    if model.is_dir():
        raise AppError("請指向 .onnx 模型檔，不是資料夾。")
    if not model.is_file():
        raise AppError("找不到這個模型檔。")
    if model.suffix.lower() != ".onnx":
        raise AppError("目前模型檔只支援 Piper 的 .onnx。其他聲音模型請改填語音服務位址。")
    exe = shutil.which("piper")
    if not exe:
        raise AppError("這是 Piper 的 .onnx 模型，但系統找不到 piper 指令。請先安裝 Piper，或改用語音服務位址。")
    command = [exe, "--model", str(model), "--output_file", str(dest)]
    if body.speaker:
        if not re.fullmatch(r"\d{1,3}", body.speaker):
            raise AppError("說話者編號請填數字。")
        command.extend(["--speaker", body.speaker])
    try:
        proc = subprocess.run(
            command,
            input=text,
            text=True,
            encoding="utf-8",
            capture_output=True,
            timeout=180,
            check=False,
        )
    except subprocess.TimeoutExpired as exc:
        raise AppError("自己的語音模型超過 3 分鐘還沒有產出聲音。") from exc
    if proc.returncode != 0 or not dest.exists() or dest.stat().st_size < 200:
        tail = (proc.stderr or proc.stdout or "piper 失敗")[-800:]
        raise AppError(f"Piper 沒有產出語音。{tail}")
    return dest


async def _openai(text: str, body: VoiceBody, dest: Path) -> Path:
    endpoint = speech_url(body.base_url)
    headers = {"Content-Type": "application/json"}
    if body.api_key:
        headers["Authorization"] = f"Bearer {body.api_key}"
    payload = {
        "model": body.service_model or "tts-1",
        "voice": body.tts_voice or "alloy",
        "input": text,
        "response_format": "mp3",
    }
    try:
        async with httpx.AsyncClient(
            timeout=httpx.Timeout(180.0, connect=5.0),
            trust_env=not is_local_url(endpoint),
        ) as client:
            response = await client.post(endpoint, headers=headers, json=payload)
    except httpx.ConnectError as exc:
        raise AppError("連不到語音服務。請確認位址，以及你的聲音模型程式已經啟動。") from exc
    except httpx.TimeoutException as exc:
        raise AppError("語音服務逾時。") from exc
    if response.status_code >= 400:
        raise AppError(f"語音服務回應錯誤（{response.status_code}）：{response.text[:400]}")
    data = response.content
    if len(data) < 200:
        raise AppError("語音服務回傳的內容不是音檔。")
    final = dest.with_suffix(sniff_audio_ext(data))
    final.write_bytes(data)
    return final
