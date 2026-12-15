"""製作工作階段。檔案放在系統暫存目錄，金鑰不會寫入磁碟。"""

from __future__ import annotations

import asyncio
import hashlib
import json
import re
import shutil
import tempfile
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path

from engine.errors import AppError

ROOT = Path(tempfile.gettempdir()) / "slide-lecture-studio"
MAX_AGE_SECONDS = 48 * 3600
ID_RE_TEXT = r"^[a-f0-9]{32}$"

SESSIONS: dict[str, "Session"] = {}


@dataclass
class Slide:
    index: int
    name: str
    image_path: Path
    preview_path: Path
    text: str = ""
    seconds: float = 20.0
    extracted_text: str = ""
    audio_path: Path | None = None
    audio_seconds: float | None = None
    audio_source: str = ""
    audio_signature: str = ""
    error: str = ""
    notice: str = ""
    text_source: str = ""


@dataclass
class Session:
    id: str
    root: Path
    slides: list[Slide]
    created: float
    video_path: Path | None = None
    srt_path: Path | None = None
    script_path: Path | None = None
    subtitle_warning: str = ""
    rendered_token: str = ""
    rendering: bool = False
    lock: asyncio.Lock | None = field(default=None, repr=False)
    render_lock: asyncio.Lock | None = field(default=None, repr=False)

    def ensure_locks(self) -> None:
        if self.lock is None:
            self.lock = asyncio.Lock()
        if self.render_lock is None:
            self.render_lock = asyncio.Lock()

    def fingerprint(self) -> str:
        payload = [
            {
                "text": slide.text,
                "seconds": slide.seconds,
                "audio": slide.audio_signature,
                "source": slide.audio_source,
            }
            for slide in self.slides
        ]
        raw = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
        return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:16]

    def public(self) -> dict:
        video_ready = self.video_path is not None and self.video_path.exists()
        return {
            "id": self.id,
            "videoReady": video_ready,
            "videoFresh": video_ready and self.rendered_token == self.fingerprint(),
            "subtitleWarning": self.subtitle_warning,
            "slides": [
                {
                    "index": slide.index,
                    "name": slide.name,
                    "seconds": slide.seconds,
                    "text": slide.text,
                    "audioReady": bool(slide.audio_path and slide.audio_path.exists()),
                    "audioSeconds": slide.audio_seconds,
                    "audioSignature": slide.audio_signature,
                    "stale": bool(slide.audio_path and slide.audio_source != slide.text),
                    "error": slide.error,
                    "notice": slide.notice,
                    "textSource": slide.text_source,
                }
                for slide in self.slides
            ],
        }


def new_session_dir() -> tuple[str, Path]:
    ROOT.mkdir(parents=True, exist_ok=True)
    session_id = uuid.uuid4().hex
    root = ROOT / session_id
    root.mkdir()
    return session_id, root


def get_session(session_id: str) -> Session:
    if not re.fullmatch(ID_RE_TEXT, session_id or ""):
        raise AppError("找不到這次製作。", 404)
    session = SESSIONS.get(session_id)
    if session is None:
        raise AppError("找不到這次製作，可能已經過期。請重新上傳。", 404)
    session.ensure_locks()
    return session


def remember(session: Session) -> None:
    session.ensure_locks()
    SESSIONS[session.id] = session
    save_meta(session)


def discard(session_id: str) -> None:
    session = SESSIONS.pop(session_id, None)
    if session is not None:
        shutil.rmtree(session.root, ignore_errors=True)


def save_meta(session: Session) -> None:
    payload = {
        "id": session.id,
        "created": session.created,
        "subtitleWarning": session.subtitle_warning,
        "renderedToken": session.rendered_token,
        "video": _rel(session.root, session.video_path),
        "srt": _rel(session.root, session.srt_path),
        "script": _rel(session.root, session.script_path),
        "slides": [
            {
                "index": slide.index,
                "name": slide.name,
                "seconds": slide.seconds,
                "text": slide.text,
                "extracted": slide.extracted_text,
                "image": _rel(session.root, slide.image_path),
                "preview": _rel(session.root, slide.preview_path),
                "audio": _rel(session.root, slide.audio_path),
                "audioSeconds": slide.audio_seconds,
                "audioSource": slide.audio_source,
                "audioSignature": slide.audio_signature,
                "error": slide.error,
                "notice": slide.notice,
                "textSource": slide.text_source,
            }
            for slide in session.slides
        ],
    }
    target = session.root / "meta.json"
    temporary = session.root / "meta.json.tmp"
    temporary.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    temporary.replace(target)


def load_sessions() -> None:
    if not ROOT.exists():
        return
    for child in ROOT.iterdir():
        if not child.is_dir() or not re.fullmatch(ID_RE_TEXT, child.name):
            continue
        if not (child / "meta.json").exists():
            continue
        try:
            session = _read_session(child)
        except Exception:
            continue
        session.ensure_locks()
        SESSIONS[session.id] = session


def cleanup_old() -> None:
    if not ROOT.exists():
        return
    now = time.time()
    for child in list(ROOT.iterdir()):
        if child.name == "previews" and child.is_dir():
            for item in child.iterdir():
                try:
                    if now - item.stat().st_mtime > 24 * 3600:
                        item.unlink(missing_ok=True)
                except OSError:
                    continue
            continue
        try:
            created = child.stat().st_mtime
            meta = child / "meta.json"
            if meta.exists():
                created = float(json.loads(meta.read_text(encoding="utf-8")).get("created", created))
        except (OSError, ValueError, json.JSONDecodeError):
            continue
        if now - created > MAX_AGE_SECONDS:
            shutil.rmtree(child, ignore_errors=True)
            SESSIONS.pop(child.name, None)


def _read_session(root: Path) -> Session:
    payload = json.loads((root / "meta.json").read_text(encoding="utf-8"))
    slides: list[Slide] = []
    for item in payload.get("slides") or []:
        image = _abs(root, item.get("image"))
        preview = _abs(root, item.get("preview"))
        if image is None or preview is None or not image.exists() or not preview.exists():
            raise ValueError("slide image missing")
        audio = _abs(root, item.get("audio"))
        if audio is not None and not audio.exists():
            audio = None
        slides.append(
            Slide(
                index=int(item["index"]),
                name=str(item.get("name") or "未命名"),
                image_path=image,
                preview_path=preview,
                text=str(item.get("text") or ""),
                seconds=float(item.get("seconds") or 20),
                extracted_text=str(item.get("extracted") or ""),
                audio_path=audio,
                audio_seconds=item.get("audioSeconds"),
                audio_source=str(item.get("audioSource") or ""),
                audio_signature=str(item.get("audioSignature") or ""),
                error=str(item.get("error") or ""),
                notice=str(item.get("notice") or ""),
                text_source=str(item.get("textSource") or ""),
            )
        )
    if not slides:
        raise ValueError("no slides")
    for index, slide in enumerate(slides):
        slide.index = index
    video = _abs(root, payload.get("video"))
    srt = _abs(root, payload.get("srt"))
    script = _abs(root, payload.get("script"))
    return Session(
        id=str(payload["id"]),
        root=root,
        slides=slides,
        created=float(payload.get("created") or time.time()),
        video_path=video if video and video.exists() else None,
        srt_path=srt if srt and srt.exists() else None,
        script_path=script if script and script.exists() else None,
        subtitle_warning=str(payload.get("subtitleWarning") or ""),
        rendered_token=str(payload.get("renderedToken") or ""),
    )


def _rel(root: Path, path: Path | None) -> str | None:
    if path is None:
        return None
    try:
        return path.resolve().relative_to(root.resolve()).as_posix()
    except ValueError:
        return None


def _abs(root: Path, relative: str | None) -> Path | None:
    if not relative:
        return None
    path = (root / relative).resolve()
    root_resolved = root.resolve()
    if path != root_resolved and root_resolved not in path.parents:
        return None
    return path
