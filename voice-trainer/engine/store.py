"""Save the recordings that become one voice model."""

from __future__ import annotations

import base64
import json
import re
import secrets
import shutil
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

from .audio import TARGET_RATE, build_reference, read_wav, write_wav

ROOT = Path(__file__).resolve().parents[1]
VOICES = ROOT / "voices"


def now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def list_voices() -> list[dict]:
    if not VOICES.exists():
        return []
    voices = []
    for path in VOICES.iterdir():
        meta = _read_meta(path)
        if meta:
            voices.append(public_voice(meta))
    return sorted(voices, key=lambda item: item["updated"], reverse=True)


def create_voice(name: str) -> dict:
    cleaned = _clean_name(name)
    voice_id = _new_id(cleaned)
    folder = VOICES / voice_id
    folder.mkdir(parents=True, exist_ok=False)
    meta = {
        "id": voice_id,
        "name": cleaned,
        "created": now_iso(),
        "updated": now_iso(),
        "status": "collecting",
        "sample_rate": TARGET_RATE,
        "duration": 0,
        "ref_text": "",
        "clips": [],
    }
    _write_meta(folder, meta)
    return public_voice(meta)


def add_clip(voice_id: str, samples: np.ndarray, text: str) -> dict:
    folder = _folder(voice_id)
    meta = _require(folder)
    transcript = " ".join(text.split()).strip()
    if len(transcript) < 2:
        raise ValueError("請填上這句話的逐字稿。")
    if len(meta["clips"]) >= 40:
        raise ValueError("一個聲音最多 40 句。")
    clip_id = secrets.token_hex(4)
    write_wav(folder / "clips" / f"{clip_id}.wav", samples)
    meta["clips"].append({
        "id": clip_id,
        "text": transcript,
        "duration": round(samples.size / TARGET_RATE, 2),
    })
    meta["duration"] = round(sum(clip["duration"] for clip in meta["clips"]), 2)
    meta["status"] = "collecting"
    meta["updated"] = now_iso()
    _write_meta(folder, meta)
    return public_voice(meta)


def delete_voice(voice_id: str) -> None:
    folder = _folder(voice_id)
    if not (folder / "voice.json").exists():
        raise ValueError("找不到這個聲音。")
    shutil.rmtree(folder)


def delete_clip(voice_id: str, clip_id: str) -> dict:
    folder = _folder(voice_id)
    meta = _require(folder)
    kept = [clip for clip in meta["clips"] if clip["id"] != clip_id]
    if len(kept) == len(meta["clips"]):
        raise ValueError("找不到這一句。")
    wav = folder / "clips" / f"{clip_id}.wav"
    if wav.exists():
        wav.unlink()
    meta["clips"] = kept
    meta["duration"] = round(sum(clip["duration"] for clip in kept), 2)
    meta["status"] = "collecting"
    meta["updated"] = now_iso()
    _write_meta(folder, meta)
    return public_voice(meta)


def train(voice_id: str, on_progress=None) -> dict:
    def report(percent: int, message: str) -> None:
        if on_progress:
            on_progress(percent, message)

    folder = _folder(voice_id)
    meta = _require(folder)
    report(8, "檢查錄音長度")
    if meta["duration"] < 6:
        raise ValueError("聲音還不夠。請再加入錄音，合計至少 6 秒，建議 20 秒以上。")
    clips = []
    total = max(1, len(meta["clips"]))
    for index, clip in enumerate(meta["clips"], start=1):
        samples = read_wav(folder / "clips" / f"{clip['id']}.wav")
        clips.append((samples, clip["text"]))
        report(10 + int(55 * index / total), f"整理第 {index} / {total} 句")
    report(72, "做成聲音模型")
    reference, ref_text = build_reference(clips)
    report(90, "儲存模型")
    write_wav(folder / "reference.wav", reference)
    meta["ref_text"] = ref_text
    meta["status"] = "ready"
    meta["updated"] = now_iso()
    meta["reference_seconds"] = round(reference.size / TARGET_RATE, 2)
    _write_meta(folder, meta)
    report(100, "訓練結束")
    return public_voice(meta)


def get_voice(voice_id: str) -> dict:
    return _require(_folder(voice_id))


def export_model(voice_id: str) -> dict:
    meta = get_voice(voice_id)
    if meta.get("status") != "ready":
        raise ValueError("請先訓練這個聲音，再下載模型。")
    path, ref_text = reference_of(meta)
    raw = path.read_bytes()
    if len(raw) < 1000:
        raise ValueError("聲音模型的錄音不完整，請再訓練一次。")
    return {
        "format": "slide-lecture-voice",
        "version": 1,
        "name": meta["name"],
        "ref_text": ref_text,
        "sample_rate": TARGET_RATE,
        "reference_wav_base64": base64.b64encode(raw).decode("ascii"),
    }


def resolve(model: str, voice: str) -> dict:
    if not VOICES.exists():
        raise ValueError("還沒有訓練好的聲音。請先在聲音訓練機加入錄音並訓練。")
    voices = []
    for path in VOICES.iterdir():
        item = _read_meta(path)
        if item and item.get("status") == "ready":
            voices.append(item)
    if not voices:
        raise ValueError("還沒有訓練好的聲音。請先在聲音訓練機加入錄音並訓練。")
    wanted = (model or "").strip() or (voice or "").strip()
    generic = {"", "tts-1", "tts-1-hd", "alloy", "default"}
    if wanted.lower() not in generic:
        for item in voices:
            if item["id"] == wanted or item["name"] == wanted:
                return item
        raise ValueError(f"找不到聲音「{wanted}」。請填訓練時的聲音名稱。")
    return max(voices, key=lambda item: item["updated"])


def reference_of(meta: dict) -> tuple[Path, str]:
    folder = _folder(meta["id"])
    path = folder / "reference.wav"
    if not path.exists() or not meta.get("ref_text"):
        raise ValueError("這個聲音還沒訓練完成。")
    return path, meta["ref_text"]


def public_voice(meta: dict) -> dict:
    return {
        "id": meta["id"],
        "name": meta["name"],
        "status": meta["status"],
        "duration": meta.get("duration", 0),
        "reference_seconds": meta.get("reference_seconds", 0),
        "updated": meta["updated"],
        "clips": meta.get("clips", []),
    }


def _folder(voice_id: str) -> Path:
    if not re.fullmatch(r"[a-z0-9-]{4,80}", voice_id or ""):
        raise ValueError("聲音編號不正確。")
    return VOICES / voice_id


def _require(folder: Path) -> dict:
    meta = _read_meta(folder)
    if not meta:
        raise ValueError("找不到這個聲音。")
    return meta


def _read_meta(folder: Path) -> dict | None:
    path = folder / "voice.json"
    if not path.exists():
        return None
    return json.loads(path.read_text(encoding="utf-8"))


def _write_meta(folder: Path, meta: dict) -> None:
    (folder / "voice.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")


def _clean_name(name: str) -> str:
    cleaned = " ".join((name or "").split()).strip()
    if not cleaned or len(cleaned) > 40:
        raise ValueError("請填 1 到 40 個字的聲音名稱。")
    return cleaned


def _new_id(name: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
    slug = slug[:24] or "voice"
    return f"{slug}-{secrets.token_hex(3)}"
