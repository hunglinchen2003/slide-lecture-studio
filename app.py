"""投影片講解機：上傳 PDF 或圖片，產生台詞、配音，並合成影片。"""

from __future__ import annotations

import asyncio
import logging
import os
import shutil
import subprocess
import threading
import time
import uuid
import webbrowser
from pathlib import Path

from fastapi import FastAPI, File, Form, Request, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from starlette.exceptions import HTTPException

from engine.errors import AppError
from engine.ingest import ALLOWED_IMAGES, build_sample, ingest_files
from engine.llm import gemini_ping, generate_script, ollama_models
from engine.schemas import (
    AudioBody,
    GeminiPing,
    OllamaPing,
    RenderBody,
    SampleBody,
    ScriptBody,
    SecondsUpdate,
    SlideUpdate,
    VoiceBody,
)
from engine.store import ROOT, Session, cleanup_old, discard, get_session, load_sessions, new_session_dir, remember, save_meta
from engine.textutil import model_matches, safe_display_name
from engine.tts import list_edge_voices, synthesize, voice_signature
from engine.video import ClipPlan, media_duration, render_movie

logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
log = logging.getLogger("slide-lecture")

BASE_DIR = Path(__file__).resolve().parent
STATIC = BASE_DIR / "static"
MAX_FILE = 150 * 1024 * 1024
ALLOWED = ALLOWED_IMAGES | {".pdf"}

app = FastAPI(title="投影片講解機")
app.mount("/static", StaticFiles(directory=STATIC), name="static")


@app.on_event("startup")
def startup() -> None:
    cleanup_old()
    load_sessions()


def _validation_detail(exc: RequestValidationError) -> str:
    parts = []
    for item in exc.errors():
        loc = ".".join(str(part) for part in item.get("loc", []) if part not in {"body", "query"})
        message = item.get("msg", "")
        parts.append(f"{loc}: {message}" if loc else message)
    return "；".join(parts) or "欄位不正確。"


@app.exception_handler(RequestValidationError)
async def handle_validation(_: Request, exc: RequestValidationError):
    return JSONResponse({"detail": _validation_detail(exc)}, status_code=422)


@app.exception_handler(Exception)
async def handle_exception(_: Request, exc: Exception):
    if isinstance(exc, AppError):
        return JSONResponse({"detail": exc.message}, status_code=exc.status)
    if isinstance(exc, HTTPException):
        detail = exc.detail if isinstance(exc.detail, str) else "請求失敗"
        return JSONResponse({"detail": detail}, status_code=exc.status_code)
    log.exception("unhandled error")
    return JSONResponse({"detail": f"發生未預期的錯誤：{exc}"}, status_code=500)


@app.get("/")
def index() -> FileResponse:
    return FileResponse(STATIC / "index.html")


@app.get("/favicon.ico")
def favicon():
    return Response(status_code=204)


@app.get("/api/health")
def health() -> dict:
    ffmpeg = shutil.which("ffmpeg")
    ffprobe = shutil.which("ffprobe")
    version = ""
    if ffmpeg:
        proc = subprocess.run(
            [ffmpeg, "-version"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=10,
            check=False,
        )
        version = (proc.stdout or "").splitlines()[0] if proc.stdout else ""
    return {"ffmpeg": bool(ffmpeg and ffprobe), "ffmpegVersion": version}


@app.get("/api/voices")
async def voices(refresh: int = 0) -> dict:
    items, source = await list_edge_voices(refresh=bool(refresh))
    return {"voices": items, "source": source}


@app.get("/api/ollama/models")
async def ollama_model_list(url: str = "http://127.0.0.1:11434") -> dict:
    return {"models": await ollama_models(url)}


@app.post("/api/ollama/ping")
async def ollama_ping(body: OllamaPing) -> dict:
    models = await ollama_models(body.url or "http://127.0.0.1:11434")
    names = [item["name"] for item in models]
    if body.model and not model_matches(body.model, names):
        shown = "、".join(names[:12]) or "（沒有模型）"
        raise AppError(f"Ollama 有連上，但找不到模型「{body.model}」。目前有：{shown}")
    return {"ok": True, "models": models}


@app.post("/api/gemini/ping")
async def gemini_check(body: GeminiPing) -> dict:
    await gemini_ping(body.model, body.api_key)
    return {"ok": True}


@app.post("/api/sessions")
async def create_session(files: list[UploadFile] = File(...), seconds: float = Form(20)) -> dict:
    if seconds < 5 or seconds > 180:
        raise AppError("每頁秒數要介於 5 到 180。")
    if not files:
        raise AppError("請選擇 PDF 或圖片。")
    session_id, root = new_session_dir()
    try:
        saved = await _save_uploads(files, root)
        slides = await asyncio.to_thread(ingest_files, root, saved, seconds)
        session = Session(id=session_id, root=root, slides=slides, created=time.time())
        remember(session)
        log.info("session %s slides %s", session_id, len(slides))
        return session.public()
    except Exception:
        shutil.rmtree(root, ignore_errors=True)
        raise


@app.post("/api/sample-session")
async def sample_session(body: SampleBody) -> dict:
    session_id, root = new_session_dir()
    try:
        slides = await asyncio.to_thread(build_sample, root, body.seconds)
        session = Session(id=session_id, root=root, slides=slides, created=time.time())
        remember(session)
        return session.public()
    except Exception:
        shutil.rmtree(root, ignore_errors=True)
        raise


@app.get("/api/sessions/{session_id}")
def read_session(session_id: str) -> dict:
    return get_session(session_id).public()


@app.delete("/api/sessions/{session_id}")
def delete_session(session_id: str) -> dict:
    session = get_session(session_id)
    discard(session.id)
    return {"deleted": True, "id": None, "slides": [], "videoReady": False, "videoFresh": False, "subtitleWarning": ""}


@app.put("/api/sessions/{session_id}/seconds")
async def update_all_seconds(session_id: str, body: SecondsUpdate) -> dict:
    session = get_session(session_id)
    async with session.lock:
        _reject_if_rendering(session)
        for slide in session.slides:
            slide.seconds = body.seconds
        save_meta(session)
        return session.public()


@app.put("/api/sessions/{session_id}/slides/{index}")
async def update_slide(session_id: str, index: int, body: SlideUpdate) -> dict:
    session = get_session(session_id)
    async with session.lock:
        _reject_if_rendering(session)
        slide = _slide(session, index)
        slide.text = body.text.strip()
        slide.seconds = body.seconds
        slide.error = ""
        save_meta(session)
        return session.public()


@app.delete("/api/sessions/{session_id}/slides/{index}")
async def delete_slide(session_id: str, index: int) -> dict:
    session = get_session(session_id)
    async with session.lock:
        _reject_if_rendering(session)
        slide = _slide(session, index)
        session.slides.pop(index)
        for path in (slide.image_path, slide.preview_path, slide.audio_path):
            if path and path.exists():
                path.unlink(missing_ok=True)
        if not session.slides:
            discard(session.id)
            return {
                "deleted": True,
                "id": None,
                "slides": [],
                "videoReady": False,
                "videoFresh": False,
                "subtitleWarning": "",
            }
        for position, item in enumerate(session.slides):
            item.index = position
        save_meta(session)
        return session.public()


@app.post("/api/sessions/{session_id}/slides/{index}/script")
async def write_script(session_id: str, index: int, body: ScriptBody) -> dict:
    session = get_session(session_id)
    async with session.lock:
        _reject_if_rendering(session)
        slide = _slide(session, index)
        image_path = slide.image_path
        extracted = slide.extracted_text
        total = len(session.slides)
    script, source = await generate_script(
        provider=body.provider,
        ollama_url=body.ollama_url,
        ollama_model=body.ollama_model,
        gemini_api_key=body.gemini_api_key,
        gemini_model=body.gemini_model,
        style=body.style,
        custom_prompt=body.custom_prompt,
        language=body.language,
        seconds=body.seconds,
        previous_slide_text=body.previous_slide_text,
        current_text=body.current_text,
        regenerate=body.regenerate,
        instruction=body.instruction,
        extracted=extracted,
        model_vision=body.model_vision,
        index=index + 1,
        total=total,
        image_path=image_path,
    )
    async with session.lock:
        slide = _slide(session, index)
        slide.text = script
        slide.seconds = body.seconds
        slide.error = ""
        slide.text_source = source
        slide.notice = (
            "這個模型不能看圖，台詞是依 PDF 文字層寫的，請對著投影片檢查。"
            if source == "pdf-text"
            else ""
        )
        save_meta(session)
        log.info("script session %s slide %s source %s chars %s", session_id, index, source, len(script))
        return session.public()


@app.post("/api/sessions/{session_id}/slides/{index}/audio")
async def write_audio(session_id: str, index: int, body: AudioBody) -> dict:
    session = get_session(session_id)
    async with session.lock:
        _reject_if_rendering(session)
        slide = _slide(session, index)
        if body.text is not None:
            slide.text = body.text.replace("\x00", "").strip()
        if body.seconds is not None:
            slide.seconds = body.seconds
        spoken = slide.text
        if not spoken:
            raise AppError("這一頁還沒有台詞。")
        if len(spoken) > 8000:
            raise AppError("台詞超過 8000 字，請縮短這一頁。")
        dest = session.root / "audio" / f"{index:03d}.mp3"
    path = await synthesize(spoken, body, dest)
    duration = await asyncio.to_thread(media_duration, path)
    async with session.lock:
        audio_dir = session.root / "audio"
        for old in audio_dir.glob(f"{index:03d}.*"):
            if old.resolve() != path.resolve():
                old.unlink(missing_ok=True)
        slide = _slide(session, index)
        slide.audio_path = path
        slide.audio_seconds = round(duration, 2)
        slide.audio_source = spoken
        slide.audio_signature = voice_signature(body)
        slide.error = ""
        save_meta(session)
        log.info("audio session %s slide %s seconds %.2f", session_id, index, duration)
        return session.public()


@app.post("/api/voice-preview")
async def voice_preview(body: VoiceBody) -> FileResponse:
    folder = ROOT / "previews"
    folder.mkdir(parents=True, exist_ok=True)
    dest = folder / f"{uuid.uuid4().hex}.mp3"
    text = "大家好，這是投影片講解的聲音試聽。我們會一頁一頁把內容說清楚。"
    path = await synthesize(text, body, dest)
    return FileResponse(path, media_type=_audio_type(path), headers={"Cache-Control": "no-store"})


@app.get("/api/sessions/{session_id}/slides/{index}/preview")
def slide_preview(session_id: str, index: int) -> FileResponse:
    slide = _slide(get_session(session_id), index)
    return FileResponse(slide.preview_path, media_type="image/jpeg", headers={"Cache-Control": "no-store"})


@app.get("/api/sessions/{session_id}/slides/{index}/audio")
def slide_audio(session_id: str, index: int) -> FileResponse:
    slide = _slide(get_session(session_id), index)
    if not slide.audio_path or not slide.audio_path.exists():
        raise AppError("這一頁還沒有語音。", 404)
    return FileResponse(
        slide.audio_path,
        media_type=_audio_type(slide.audio_path),
        headers={"Cache-Control": "no-store"},
    )


@app.post("/api/sessions/{session_id}/render")
async def render(session_id: str, body: RenderBody) -> dict:
    session = get_session(session_id)
    async with session.render_lock:
        async with session.lock:
            _reject_if_rendering(session)
            plans = []
            for slide in session.slides:
                if not slide.text.strip():
                    raise AppError(f"第 {slide.index + 1} 頁還沒有台詞。")
                if not slide.audio_path or not slide.audio_path.exists():
                    raise AppError(f"第 {slide.index + 1} 頁還沒有語音。")
                if slide.audio_source != slide.text:
                    raise AppError(f"第 {slide.index + 1} 頁的台詞已改過，請先重新配音。")
                plans.append(
                    ClipPlan(
                        image=slide.image_path,
                        audio=slide.audio_path,
                        text=slide.text,
                        seconds=slide.seconds,
                        index=slide.index,
                    )
                )
            session.rendering = True
        try:
            video, srt, script, warning = await asyncio.to_thread(
                render_movie,
                plans,
                session.root / "work",
                session.root / "out",
                body.burn_subtitles,
            )
        finally:
            async with session.lock:
                session.rendering = False
        async with session.lock:
            session.video_path = video
            session.srt_path = srt
            session.script_path = script
            session.subtitle_warning = warning
            session.rendered_token = session.fingerprint()
            save_meta(session)
            log.info("rendered session %s", session_id)
            return session.public()


@app.get("/api/sessions/{session_id}/video")
def video(session_id: str) -> FileResponse:
    session = get_session(session_id)
    if not session.video_path or not session.video_path.exists():
        raise AppError("影片還沒有合成。", 404)
    return FileResponse(
        session.video_path,
        media_type="video/mp4",
        headers={"Cache-Control": "no-store", "Content-Disposition": "inline"},
    )


@app.get("/api/sessions/{session_id}/download")
def download(session_id: str, kind: str = "video") -> FileResponse:
    session = get_session(session_id)
    table = {
        "video": (session.video_path, "lecture.mp4", "video/mp4"),
        "srt": (session.srt_path, "subtitles.srt", "application/x-subrip"),
        "script": (session.script_path, "script.txt", "text/plain; charset=utf-8"),
    }
    if kind not in table:
        raise AppError("沒有這個下載項目。")
    path, filename, media_type = table[kind]
    if path is None or not path.exists():
        raise AppError("這個檔案還沒有產生。", 404)
    return FileResponse(path, media_type=media_type, filename=filename, headers={"Cache-Control": "no-store"})


async def _save_uploads(files: list[UploadFile], root: Path) -> list[tuple[Path, str]]:
    folder = root / "uploads"
    folder.mkdir(parents=True, exist_ok=True)
    saved: list[tuple[Path, str]] = []
    for upload in files:
        display = safe_display_name(upload.filename or "未命名")
        suffix = Path(display).suffix.lower()
        if suffix not in ALLOWED:
            raise AppError(f"不支援 {display}。請上傳 PDF、PNG、JPG、WEBP、GIF、BMP 或 TIFF。")
        dest = folder / f"{len(saved):02d}{suffix}"
        size = 0
        with dest.open("wb") as handle:
            while True:
                chunk = await upload.read(1024 * 1024)
                if not chunk:
                    break
                size += len(chunk)
                if size > MAX_FILE:
                    raise AppError(f"{display} 超過 150 MB。")
                handle.write(chunk)
        if size <= 0:
            raise AppError(f"{display} 是空檔。")
        saved.append((dest, display))
    return saved


def _slide(session: Session, index: int):
    if index < 0 or index >= len(session.slides):
        raise AppError("沒有這一頁。", 404)
    return session.slides[index]


def _reject_if_rendering(session: Session) -> None:
    if session.rendering:
        raise AppError("正在合成影片，請等它完成再修改。")


def _audio_type(path: Path) -> str:
    return {
        ".mp3": "audio/mpeg",
        ".wav": "audio/wav",
        ".ogg": "audio/ogg",
        ".m4a": "audio/mp4",
    }.get(path.suffix.lower(), "application/octet-stream")


def _port_busy(port: int) -> bool:
    import socket

    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.settimeout(0.3)
        return sock.connect_ex(("127.0.0.1", port)) == 0


def main() -> None:
    import uvicorn

    preferred = int(os.environ.get("PORT", "8765"))
    if os.environ.get("PORT"):
        port = preferred
    else:
        port = next((item for item in range(preferred, preferred + 10) if not _port_busy(item)), None)
        if port is None:
            raise SystemExit("8765 到 8774 都被占用了。請關掉舊的程式，或設定 PORT。")
    url = f"http://127.0.0.1:{port}"
    print(f"投影片講解機：{url}")
    print("按 Ctrl+C 可結束。")
    if os.environ.get("NO_BROWSER") != "1":
        threading.Timer(1.0, lambda: webbrowser.open(url)).start()
    uvicorn.run(app, host="127.0.0.1", port=port, log_level="info")


if __name__ == "__main__":
    main()
