"""Local voice trainer. Record a voice, build a model, and serve it to the lecture site."""

from __future__ import annotations

import base64
import json
import os
import threading
from pathlib import Path
from urllib.parse import quote

ROOT = Path(__file__).resolve().parent
CACHE = ROOT / ".cache"
os.environ.setdefault("HF_HOME", str(CACHE / "huggingface"))
os.environ.setdefault("HUGGINGFACE_HUB_CACHE", str(CACHE / "huggingface"))
os.environ.setdefault("TORCH_HOME", str(CACHE / "torch"))
os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")
CACHE.mkdir(parents=True, exist_ok=True)

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from engine.audio import prepare_clip, read_audio
from engine.speech import engine_status, synthesize, synthesize_reference
from engine.store import add_clip, create_voice, delete_clip, delete_voice, export_model, get_voice, list_voices, resolve, train

PORT = 8788
STATIC = ROOT / "static"
ALLOWED_ORIGINS = [
    "https://hunglinchen2003.github.io",
    "http://127.0.0.1:8788",
    "http://localhost:8788",
    "http://127.0.0.1:8894",
    "http://localhost:8894",
]

app = FastAPI(title="聲音訓練機")
app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_origin_regex=r"https://hunglinchen2003\.github\.io|http://(127\.0\.0\.1|localhost)(:\d+)?",
    allow_methods=["GET", "POST", "DELETE", "OPTIONS"],
    allow_headers=["*"],
    allow_private_network=True,
)


class VoiceName(BaseModel):
    name: str


class PreviewText(BaseModel):
    text: str


class SpeechBody(BaseModel):
    model: str = "tts-1"
    voice: str = "default"
    input: str
    response_format: str = "wav"
    speed: float = 1.0
    ref_text: str = ""
    reference_wav_base64: str = ""


def fail(status: int, message: str) -> HTTPException:
    return HTTPException(status_code=status, detail=message)


@app.get("/api/status")
def status():
    return {"port": PORT, "service": f"http://127.0.0.1:{PORT}/v1", **engine_status()}


@app.get("/api/voices")
def voices():
    return list_voices()


@app.post("/api/voices")
def new_voice(body: VoiceName):
    try:
        return create_voice(body.name)
    except ValueError as error:
        raise fail(400, str(error)) from error


@app.delete("/api/voices/{voice_id}")
def remove_voice(voice_id: str):
    current = _job(voice_id)
    if current and current.get("state") == "training":
        raise fail(409, "這個聲音正在訓練，請等訓練結束再刪除。")
    try:
        delete_voice(voice_id)
    except ValueError as error:
        raise fail(404, str(error)) from error
    with _jobs_lock:
        _jobs.pop(voice_id, None)
    return {"ok": True}


@app.post("/api/voices/{voice_id}/clips")
async def upload_clip(voice_id: str, text: str = Form(...), file: UploadFile = File(...)):
    raw = await file.read()
    if not raw:
        raise fail(400, "沒有收到聲音檔。")
    if len(raw) > 20 * 1024 * 1024:
        raise fail(400, "單一檔案請小於 20 MB。")
    suffix = Path(file.filename or "clip.wav").suffix or ".wav"
    try:
        samples, sample_rate = read_audio(raw, suffix)
        prepared = prepare_clip(samples, sample_rate)
        return add_clip(voice_id, prepared, text)
    except ValueError as error:
        raise fail(400, str(error)) from error
    except Exception as error:
        raise fail(400, f"沒辦法讀取這個聲音檔：{error}") from error


@app.delete("/api/voices/{voice_id}/clips/{clip_id}")
def remove_clip(voice_id: str, clip_id: str):
    try:
        return delete_clip(voice_id, clip_id)
    except ValueError as error:
        raise fail(404, str(error)) from error


_jobs: dict[str, dict] = {}
_jobs_lock = threading.Lock()


def _job(voice_id: str) -> dict | None:
    with _jobs_lock:
        job = _jobs.get(voice_id)
        return dict(job) if job else None


def _put_job(voice_id: str, **fields) -> dict:
    with _jobs_lock:
        job = _jobs.setdefault(voice_id, {})
        job.update(fields)
        return dict(job)


def _run_train(voice_id: str) -> None:
    def on_progress(percent: int, message: str) -> None:
        _put_job(voice_id, state="training", title="訓練中", percent=percent, message=message)

    try:
        voice = train(voice_id, on_progress)
    except ValueError as error:
        _put_job(voice_id, state="error", title="訓練失敗", percent=0, message=str(error), voice=None)
        return
    except Exception as error:
        _put_job(voice_id, state="error", title="訓練失敗", percent=0, message=f"訓練失敗：{error}", voice=None)
        return
    _put_job(voice_id, state="done", title="訓練結束", percent=100, message="訓練結束", voice=voice)


@app.post("/api/voices/{voice_id}/train")
def train_voice(voice_id: str):
    try:
        meta = get_voice(voice_id)
    except ValueError as error:
        raise fail(404, str(error)) from error
    if meta.get("duration", 0) < 6:
        raise fail(400, "聲音還不夠。請再加入錄音，合計至少 6 秒，建議 20 秒以上。")
    current = _job(voice_id)
    if current and current.get("state") == "training":
        return current
    job = _put_job(voice_id, state="training", title="訓練中", percent=0, message="準備錄音", voice=None)
    threading.Thread(target=_run_train, args=(voice_id,), daemon=True).start()
    return job


@app.get("/api/voices/{voice_id}/train")
def train_status(voice_id: str):
    job = _job(voice_id)
    if job:
        return job
    try:
        meta = get_voice(voice_id)
    except ValueError as error:
        raise fail(404, str(error)) from error
    if meta.get("status") == "ready":
        return {"state": "done", "title": "訓練結束", "percent": 100, "message": "訓練結束", "voice": None}
    return {"state": "idle", "title": "尚未訓練", "percent": 0, "message": "尚未訓練", "voice": None}


@app.get("/api/voices/{voice_id}/model")
def download_model(voice_id: str):
    try:
        pack = export_model(voice_id)
    except ValueError as error:
        raise fail(400, str(error)) from error
    filename = _download_name(pack["name"])
    return Response(
        json.dumps(pack, ensure_ascii=False).encode("utf-8"),
        media_type="application/json",
        headers={
            "Content-Disposition": f"attachment; filename=\"voice.slidevoice.json\"; filename*=UTF-8''{quote(filename)}",
        },
    )


def _download_name(name: str) -> str:
    cleaned = "".join(ch for ch in name if ch not in '\\/:*?"<>|').strip() or "voice"
    return f"{cleaned}.slidevoice.json"


@app.post("/api/voices/{voice_id}/preview")
def preview(voice_id: str, body: PreviewText):
    try:
        meta = get_voice(voice_id)
        if meta.get("status") != "ready":
            raise ValueError("請先訓練這個聲音，再試聽。")
        audio = synthesize(meta, body.text)
    except ValueError as error:
        raise fail(400, str(error)) from error
    except RuntimeError as error:
        raise fail(503, str(error)) from error
    return Response(audio, media_type="audio/wav")


@app.get("/v1/models")
def models():
    data = []
    for voice in list_voices():
        if voice["status"] == "ready":
            data.append({"id": voice["name"], "object": "model", "owned_by": "voice-trainer"})
    return {"object": "list", "data": data}


@app.post("/v1/audio/speech")
def speech(body: SpeechBody):
    try:
        if body.reference_wav_base64:
            if len(body.reference_wav_base64) > 4_000_000:
                raise ValueError("聲音模型檔太大。")
            raw = base64.b64decode(body.reference_wav_base64, validate=False)
            audio = synthesize_reference(raw, body.ref_text, body.input)
        else:
            meta = resolve(body.model, body.voice)
            audio = synthesize(meta, body.input)
    except ValueError as error:
        raise fail(400, str(error)) from error
    except RuntimeError as error:
        raise fail(503, str(error)) from error
    return Response(audio, media_type="audio/wav")


@app.get("/")
def home():
    return FileResponse(STATIC / "index.html")


app.mount("/assets", StaticFiles(directory=STATIC), name="assets")


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="127.0.0.1", port=PORT)
