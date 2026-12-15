"""Speak with a trained voice. The heavy model loads on the first sentence."""

from __future__ import annotations

import threading
from pathlib import Path

import numpy as np

from .audio import wav_bytes
from .store import reference_of

_lock = threading.Lock()
_engine = None
_engine_error = ""


def engine_status() -> dict:
    if _engine is not None:
        return {"ready": True, "device": getattr(_engine, "device", ""), "detail": "語音引擎已載入。"}
    if _engine_error:
        return {"ready": False, "device": "", "detail": _engine_error}
    try:
        import f5_tts  # noqa: F401
    except Exception:
        return {
            "ready": False,
            "device": "",
            "detail": "語音引擎還沒安裝。聲音資料可以先存，試聽前請執行 install-voice.bat。",
        }
    return {"ready": False, "device": "", "detail": "語音引擎已安裝，第一句話會載入模型。"}


def synthesize(meta: dict, text: str) -> bytes:
    spoken = " ".join((text or "").split()).strip()
    if len(spoken) < 1:
        raise ValueError("沒有要念的文字。")
    ref_path, ref_text = reference_of(meta)
    engine = _load()
    with _lock:
        wav, sample_rate, _spec = engine.infer(
            ref_file=str(ref_path),
            ref_text=ref_text,
            gen_text=spoken,
            nfe_step=32,
            speed=1.0,
            remove_silence=False,
        )
    samples = np.asarray(wav, dtype=np.float32).reshape(-1)
    if samples.size < int(sample_rate * 0.2):
        raise RuntimeError("模型沒有讀出聲音。請換一句較清楚的錄音後再訓練。")
    return wav_bytes(samples, int(sample_rate))


def _load():
    global _engine, _engine_error
    if _engine is not None:
        return _engine
    with _lock:
        if _engine is not None:
            return _engine
        try:
            import torch
            from f5_tts.api import F5TTS
        except Exception as error:
            _engine_error = "語音引擎還沒安裝。請執行 install-voice.bat 後重新開啟聲音訓練機。"
            raise RuntimeError(_engine_error) from error
        device = "cuda" if torch.cuda.is_available() else "cpu"
        cache = Path(__file__).resolve().parents[1] / ".cache" / "huggingface"
        cache.mkdir(parents=True, exist_ok=True)
        try:
            _engine = F5TTS(model="F5TTS_v1_Base", device=device, hf_cache_dir=str(cache))
            _engine_error = ""
        except Exception as error:
            _engine_error = f"語音引擎載入失敗：{error}"
            raise RuntimeError(_engine_error) from error
        return _engine
