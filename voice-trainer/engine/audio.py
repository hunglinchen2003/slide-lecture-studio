"""Turn uploaded audio into a clean 24 kHz clip."""

from __future__ import annotations

import io
from pathlib import Path

import numpy as np
import soundfile as sf

TARGET_RATE = 24000


def read_audio(raw: bytes, suffix: str) -> tuple[np.ndarray, int]:
    suffix = suffix.lower()
    if suffix in {".wav", ".flac", ".ogg", ".aiff", ".aif"}:
        try:
            return _read_soundfile(raw)
        except Exception:
            return _read_miniaudio(raw)
    return _read_miniaudio(raw)


def _read_soundfile(raw: bytes) -> tuple[np.ndarray, int]:
    data, sample_rate = sf.read(io.BytesIO(raw), dtype="float32", always_2d=True)
    mono = data.mean(axis=1).astype(np.float32)
    return mono, int(sample_rate)


def _read_miniaudio(raw: bytes) -> tuple[np.ndarray, int]:
    import miniaudio

    sound = miniaudio.decode(
        raw,
        nchannels=1,
        sample_rate=TARGET_RATE,
        output_format=miniaudio.SampleFormat.FLOAT32,
    )
    samples = np.array(sound.samples, dtype=np.float32)
    return samples, TARGET_RATE


def prepare_clip(samples: np.ndarray, sample_rate: int) -> np.ndarray:
    samples = np.asarray(samples, dtype=np.float32).reshape(-1)
    samples = _resample(samples, sample_rate, TARGET_RATE)
    samples = _trim_silence(samples, TARGET_RATE)
    peak = float(np.max(np.abs(samples))) if samples.size else 0.0
    if peak < 0.01:
        raise ValueError("這段幾乎沒有聲音。請靠近麥克風，或換一段較清楚的錄音。")
    if peak > 0.98:
        clipped = float(np.mean(np.abs(samples) > 0.98))
        if clipped > 0.01:
            raise ValueError("這段聲音爆掉了。請把麥克風拉遠一點再錄。")
    samples = samples * (0.89 / peak)
    duration = samples.size / TARGET_RATE
    if duration < 1.2:
        raise ValueError("這句太短。請至少說滿大約兩秒。")
    if duration > 40:
        raise ValueError("單句請不要超過 40 秒。可以分成幾句加入。")
    return samples


def write_wav(path: Path, samples: np.ndarray, sample_rate: int = TARGET_RATE) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    sf.write(path, samples, sample_rate, subtype="PCM_16")


def wav_bytes(samples: np.ndarray, sample_rate: int = TARGET_RATE) -> bytes:
    buffer = io.BytesIO()
    sf.write(buffer, samples, sample_rate, format="WAV", subtype="PCM_16")
    return buffer.getvalue()


def read_wav(path: Path) -> np.ndarray:
    data, sample_rate = sf.read(path, dtype="float32", always_2d=False)
    samples = np.asarray(data, dtype=np.float32).reshape(-1)
    if int(sample_rate) != TARGET_RATE:
        samples = _resample(samples, int(sample_rate), TARGET_RATE)
    return samples


def build_reference(clips: list[tuple[np.ndarray, str]], limit_seconds: float = 11.5) -> tuple[np.ndarray, str]:
    gap = np.zeros(int(TARGET_RATE * 0.12), dtype=np.float32)
    pieces: list[np.ndarray] = []
    texts: list[str] = []
    total = 0.0
    for samples, text in clips:
        duration = samples.size / TARGET_RATE
        if pieces and total + duration > limit_seconds:
            break
        if pieces:
            pieces.append(gap)
            total += gap.size / TARGET_RATE
        pieces.append(samples)
        texts.append(_ensure_stop(text))
        total += duration
        if total >= limit_seconds:
            break
    if not pieces:
        raise ValueError("沒有可用的錄音。")
    audio = np.concatenate(pieces)
    max_samples = int(TARGET_RATE * 12)
    return audio[:max_samples], "".join(texts)


def _ensure_stop(text: str) -> str:
    cleaned = " ".join(text.split()).strip()
    if not cleaned:
        return ""
    if cleaned[-1] not in "。！？!?.":
        cleaned += "。"
    return cleaned


def _trim_silence(samples: np.ndarray, sample_rate: int) -> np.ndarray:
    if samples.size < sample_rate:
        return samples
    level = np.abs(samples)
    peak = float(np.max(level))
    threshold = max(0.012, peak * 0.06)
    active = np.flatnonzero(level > threshold)
    if active.size == 0:
        return samples
    pad = int(sample_rate * 0.08)
    start = max(0, int(active[0]) - pad)
    end = min(samples.size, int(active[-1]) + pad)
    return samples[start:end]


def _resample(samples: np.ndarray, from_rate: int, to_rate: int) -> np.ndarray:
    if from_rate == to_rate or samples.size == 0:
        return samples
    duration = samples.size / from_rate
    out_length = max(1, int(round(duration * to_rate)))
    position = np.linspace(0, samples.size - 1, out_length)
    left = np.floor(position).astype(np.int64)
    right = np.minimum(left + 1, samples.size - 1)
    mix = (position - left).astype(np.float32)
    return samples[left] * (1 - mix) + samples[right] * mix
