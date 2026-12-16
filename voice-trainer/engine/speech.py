"""Speak with a trained voice. The heavy model loads on the first sentence."""

from __future__ import annotations

import tempfile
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
    ref_path, ref_text = reference_of(meta)
    return _speak(ref_path, ref_text, text)


def synthesize_reference(ref_wav: bytes, ref_text: str, text: str) -> bytes:
    if len(ref_wav) < 1000 or len(ref_wav) > 3_000_000:
        raise ValueError("聲音模型的錄音大小不對。請重新下載模型檔。")
    handle = tempfile.NamedTemporaryFile(suffix=".wav", delete=False)
    path = Path(handle.name)
    try:
        handle.write(ref_wav)
        handle.close()
        return _speak(path, ref_text, text)
    finally:
        path.unlink(missing_ok=True)


def _speak(ref_path: Path, ref_text: str, text: str) -> bytes:
    spoken = " ".join((text or "").split()).strip()
    transcript = " ".join((ref_text or "").split()).strip()
    if len(spoken) < 1:
        raise ValueError("沒有要念的文字。")
    if len(transcript) < 2:
        raise ValueError("聲音模型缺少對應的逐字稿。")
    engine = _load()
    with _lock:
        wav, sample_rate, _spec = engine.infer(
            ref_file=str(ref_path),
            ref_text=transcript,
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
