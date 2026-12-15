"""把 PDF 與圖片變成一頁一頁的投影片。"""

from __future__ import annotations

import re
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

from engine.errors import AppError
from engine.fonts import find_font
from engine.store import Slide
from engine.textutil import safe_display_name

MAX_SLIDES = 80
ALLOWED_IMAGES = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".tif", ".tiff"}


def ingest_files(root: Path, saved: list[tuple[Path, str]], seconds: float) -> list[Slide]:
    items = sorted(saved, key=lambda item: _natural_key(item[1]))
    slides_dir = root / "slides"
    slides_dir.mkdir(parents=True, exist_ok=True)
    slides: list[Slide] = []
    for path, original_name in items:
        suffix = path.suffix.lower()
        display = safe_display_name(original_name)
        if suffix == ".pdf":
            slides.extend(_pdf_slides(path, display, slides_dir, slides, seconds))
        elif suffix in ALLOWED_IMAGES:
            _append_image(path, display, slides_dir, slides, seconds, "")
        else:
            raise AppError(f"不支援 {display}。")
        if len(slides) > MAX_SLIDES:
            raise AppError(f"一次最多 {MAX_SLIDES} 頁。請拆成較小的檔案。")
    if not slides:
        raise AppError("沒有讀到任何頁面。")
    return slides


def build_sample(root: Path, seconds: float) -> list[Slide]:
    slides_dir = root / "slides"
    slides_dir.mkdir(parents=True, exist_ok=True)
    image, extracted = _sample_image()
    slides: list[Slide] = []
    _append_pillow(image, "範例投影片", slides_dir, slides, seconds, extracted)
    return slides


def _pdf_slides(path: Path, display: str, slides_dir: Path, slides: list[Slide], seconds: float) -> list[Slide]:
    import pymupdf as fitz

    try:
        document = fitz.open(path)
    except Exception as exc:
        raise AppError(f"沒辦法打開 {display}：{exc}") from exc
    created: list[Slide] = []
    try:
        if document.needs_pass:
            raise AppError(f"{display} 有密碼，請先解除後再上傳。")
        if document.page_count <= 0:
            raise AppError(f"{display} 沒有頁面。")
        if len(slides) + document.page_count > MAX_SLIDES:
            raise AppError(f"一次最多 {MAX_SLIDES} 頁。{display} 有 {document.page_count} 頁。")
        for page_index, page in enumerate(document):
            name = f"{display} · 第 {page_index + 1} 頁"
            extracted = _normalize_extracted(page.get_text("text") or "")
            png = slides_dir / f"{len(slides) + len(created):03d}.png"
            preview = slides_dir / f"{len(slides) + len(created):03d}.jpg"
            try:
                _render_pdf_page(page, png, preview)
            except AppError:
                raise
            except Exception as exc:
                raise AppError(f"{name} 無法轉成圖片：{exc}") from exc
            slide = Slide(
                index=len(slides) + len(created),
                name=name,
                image_path=png,
                preview_path=preview,
                seconds=seconds,
                extracted_text=extracted,
            )
            created.append(slide)
    finally:
        document.close()
    return created


def _render_pdf_page(page, png: Path, preview: Path) -> None:
    import pymupdf as fitz

    zoom = 1920 / max(float(page.rect.width), 1.0)
    zoom = min(max(zoom, 1.0), 2.2)
    pixmap = page.get_pixmap(matrix=fitz.Matrix(zoom, zoom), alpha=False, colorspace=fitz.csRGB)
    png.parent.mkdir(parents=True, exist_ok=True)
    pixmap.save(str(png))
    with Image.open(png) as image:
        write_slide_files(image, png, preview)


def _append_image(
    path: Path,
    display: str,
    slides_dir: Path,
    slides: list[Slide],
    seconds: float,
    extracted: str,
) -> None:
    try:
        with Image.open(path) as image:
            image.seek(0)
            frame = image.convert("RGB")
            _append_pillow(frame, display, slides_dir, slides, seconds, extracted)
    except AppError:
        raise
    except Exception as exc:
        raise AppError(f"沒辦法讀取圖片 {display}：{exc}") from exc


def _append_pillow(
    image: Image.Image,
    display: str,
    slides_dir: Path,
    slides: list[Slide],
    seconds: float,
    extracted: str,
) -> None:
    index = len(slides)
    png = slides_dir / f"{index:03d}.png"
    preview = slides_dir / f"{index:03d}.jpg"
    write_slide_files(image, png, preview)
    slides.append(
        Slide(
            index=index,
            name=display,
            image_path=png,
            preview_path=preview,
            seconds=seconds,
            extracted_text=extracted,
        )
    )


def write_slide_files(image: Image.Image, png: Path, preview: Path) -> None:
    frame = image.convert("RGB")
    if max(frame.size) > 2560:
        frame.thumbnail((2560, 2560), Image.Resampling.LANCZOS)
    png.parent.mkdir(parents=True, exist_ok=True)
    frame.save(png, "PNG", optimize=True)
    thumb = frame.copy()
    thumb.thumbnail((960, 960), Image.Resampling.LANCZOS)
    thumb.save(preview, "JPEG", quality=80, optimize=True)


def _sample_image() -> tuple[Image.Image, str]:
    image = Image.new("RGB", (1920, 1080), "#f7f4ee")
    draw = ImageDraw.Draw(image)
    draw.rectangle((0, 0, 1920, 18), fill="#e24a28")
    title = "粒線體：細胞的發電廠"
    lines = [
        "雙層膜：外膜包住胞器，內膜向內摺成嵴",
        "功能：把養分轉換成細胞能使用的能量",
        "自己的 DNA：可以自行複製，獨立於細胞核",
    ]
    extracted = title + "\n" + "\n".join(lines)
    font_info = find_font()
    if font_info is None:
        draw.text((120, 200), "Mitochondria: the power plant of the cell", fill="#1a1714")
        return image, "Mitochondria: the power plant of the cell. It has a double membrane and its own DNA."
    title_font = _load_font(font_info[0], 72)
    body_font = _load_font(font_info[0], 42)
    draw.text((120, 180), title, font=title_font, fill="#1a1714")
    y = 360
    for line in lines:
        draw.text((120, y), line, font=body_font, fill="#3a332c")
        y += 110
    return image, extracted


def _load_font(path: Path, size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    try:
        return ImageFont.truetype(str(path), size, index=0)
    except Exception:
        return ImageFont.truetype(str(path), size)


def _normalize_extracted(text: str) -> str:
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    text = re.sub(r"[ \t]+\n", "\n", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()[:4000]


def _natural_key(name: str) -> list[int | str]:
    return [int(part) if part.isdigit() else part.lower() for part in re.split(r"(\d+)", name)]
