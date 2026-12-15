"""Local voice trainer. Record a voice, build a model, and serve it to the lecture site."""

from __future__ import annotations

import os
from pathlib import Path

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
from engine.speech import engine_status, synthesize
from engine.store import add_clip, create_voice, delete_clip, get_voice, list_voices, resolve, train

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


@app.post("/api/voices/{voice_id}/train")
def train_voice(voice_id: str):
    try:
        return train(voice_id)
    except ValueError as error:
        raise fail(400, str(error)) from error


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
