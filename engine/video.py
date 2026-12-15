"""把每一頁的圖和語音合成一支影片。投影片會完整保留，不裁切。"""

from __future__ import annotations

import os
import shutil
import subprocess
from dataclasses import dataclass
from pathlib import Path

from engine.errors import AppError
from engine.fonts import find_font
from engine.textutil import ass_escape, ass_time, hold_seconds, phrase_cues, split_phrases, srt_time


@dataclass
class ClipPlan:
    image: Path
    audio: Path
    text: str
    seconds: float
    index: int


def render_movie(plans: list[ClipPlan], work: Path, out_dir: Path, burn: bool) -> tuple[Path, Path, Path, str]:
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg or not shutil.which("ffprobe"):
        raise AppError("找不到 FFmpeg 或 ffprobe。請先安裝完整的 FFmpeg，再重新開啟終端機。")
    if work.exists():
        shutil.rmtree(work)
    work.mkdir(parents=True)
    out_dir.mkdir(parents=True, exist_ok=True)

    font = find_font()
    warning = ""
    use_subs = burn and font is not None
    if burn and font is None:
        warning = "這台電腦找不到中文字型，已輸出無字幕影片，仍可下載 SRT。"
        use_subs = False

    offset = 0.0
    global_cues: list[tuple[float, float, str]] = []
    try:
        for plan in plans:
            audio_seconds = media_duration(plan.audio)
            hold = hold_seconds(plan.seconds, audio_seconds)
            phrases = split_phrases(plan.text) or [plan.text.strip()]
            cues = phrase_cues(phrases, audio_seconds)
            for start, end, phrase in cues:
                global_cues.append((offset + start, offset + end, phrase))
            try:
                _encode_clip(ffmpeg, plan, work, hold, cues, font if use_subs else None)
            except AppError:
                if not use_subs:
                    raise
                use_subs = False
                warning = "字幕燒錄失敗，已改輸出無字幕影片，仍可下載 SRT。"
                _encode_clip(ffmpeg, plan, work, hold, cues, None)
            offset += hold
        video_path = out_dir / "lecture.mp4"
        _concat(ffmpeg, work, plans, video_path)
    finally:
        shutil.rmtree(work, ignore_errors=True)

    srt_path = out_dir / "subtitles.srt"
    script_path = out_dir / "script.txt"
    _write_srt(global_cues, srt_path)
    script_path.write_text(_script_document(plans), encoding="utf-8-sig")
    return video_path, srt_path, script_path, warning


def media_duration(path: Path) -> float:
    ffprobe = shutil.which("ffprobe")
    if not ffprobe:
        raise AppError("找不到 ffprobe，請安裝完整的 FFmpeg。")
    try:
        proc = subprocess.run(
            [
                ffprobe,
                "-v",
                "error",
                "-show_entries",
                "format=duration",
                "-of",
                "default=noprint_wrappers=1:nokey=1",
                str(path),
            ],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=30,
            check=False,
        )
    except subprocess.TimeoutExpired as exc:
        raise AppError("讀取語音長度逾時。") from exc
    if proc.returncode != 0 or not (proc.stdout or "").strip():
        raise AppError("讀不到語音長度。")
    try:
        return max(0.1, float(proc.stdout.strip()))
    except ValueError as exc:
        raise AppError("讀不到語音長度。") from exc


def _encode_clip(
    ffmpeg: str,
    plan: ClipPlan,
    work: Path,
    hold: float,
    cues: list[tuple[float, float, str]],
    font: tuple[Path, str] | None,
) -> None:
    clip_dir = work / f"{plan.index:03d}"
    if clip_dir.exists():
        shutil.rmtree(clip_dir)
    clip_dir.mkdir(parents=True)
    shutil.copy(plan.image, clip_dir / "slide.png")
    audio_name = "speech" + plan.audio.suffix.lower()
    shutil.copy(plan.audio, clip_dir / audio_name)
    video_filter = (
        "scale=1920:1080:force_original_aspect_ratio=decrease:flags=lanczos,"
        "pad=1920:1080:(ow-iw)/2:(oh-ih)/2:color=0x141210,"
        "setsar=1,format=yuv420p"
    )
    if font is not None:
        _stage_font(font[0], clip_dir / "fonts")
        _write_ass(cues, font[1], clip_dir / "subs.ass")
        video_filter += ",ass=subs.ass:fontsdir=fonts"
    command = [
        ffmpeg,
        "-y",
        "-nostdin",
        "-loop",
        "1",
        "-framerate",
        "25",
        "-i",
        "slide.png",
        "-i",
        audio_name,
        "-map",
        "0:v:0",
        "-map",
        "1:a:0",
        "-vf",
        video_filter,
        "-af",
        "afade=t=in:st=0:d=0.03,apad",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-tune",
        "stillimage",
        "-crf",
        "20",
        "-r",
        "25",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-b:a",
        "160k",
        "-ar",
        "44100",
        "-ac",
        "2",
        "-t",
        f"{hold:.3f}",
        "-movflags",
        "+faststart",
        "clip.mp4",
    ]
    _run(command, clip_dir)


def _concat(ffmpeg: str, work: Path, plans: list[ClipPlan], dest: Path) -> None:
    lines = ["ffconcat version 1.0"]
    for plan in plans:
        lines.append(f"file '{plan.index:03d}/clip.mp4'")
    list_path = work / "list.txt"
    list_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    copy_cmd = [
        ffmpeg,
        "-y",
        "-nostdin",
        "-f",
        "concat",
        "-safe",
        "0",
        "-i",
        "list.txt",
        "-c",
        "copy",
        "-movflags",
        "+faststart",
        str(dest),
    ]
    try:
        _run(copy_cmd, work)
        return
    except AppError:
        pass
    _run(
        [
            ffmpeg,
            "-y",
            "-nostdin",
            "-f",
            "concat",
            "-safe",
            "0",
            "-i",
            "list.txt",
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-crf",
            "20",
            "-c:a",
            "aac",
            "-b:a",
            "160k",
            "-movflags",
            "+faststart",
            str(dest),
        ],
        work,
    )


def _stage_font(src: Path, font_dir: Path) -> None:
    font_dir.mkdir(parents=True, exist_ok=True)
    dest = font_dir / src.name
    if dest.exists():
        return
    try:
        os.link(src, dest)
    except OSError:
        shutil.copy2(src, dest)


def _write_ass(cues: list[tuple[float, float, str]], font_name: str, path: Path) -> None:
    lines = [
        "[Script Info]",
        "ScriptType: v4.00+",
        "PlayResX: 1920",
        "PlayResY: 1080",
        "WrapStyle: 0",
        "ScaledBorderAndShadow: yes",
        "",
        "[V4+ Styles]",
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, "
        "Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, "
        "Alignment, MarginL, MarginR, MarginV, Encoding",
        f"Style: Default,{font_name},42,&H00FFFFFF,&H000000FF,&H00101010,&H80000000,"
        "-1,0,0,0,100,100,0,0,1,3,0,2,80,80,64,1",
        "",
        "[Events]",
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ]
    for start, end, text in cues:
        if end < start + 0.2:
            end = start + 0.2
        lines.append(f"Dialogue: 0,{ass_time(start)},{ass_time(end)},Default,,0,0,0,,{ass_escape(text)}")
    path.write_text("\n".join(lines) + "\n", encoding="utf-8-sig")


def _write_srt(cues: list[tuple[float, float, str]], path: Path) -> None:
    blocks = []
    for index, (start, end, text) in enumerate(cues, start=1):
        if end < start + 0.2:
            end = start + 0.2
        blocks.append(f"{index}\n{srt_time(start)} --> {srt_time(end)}\n{text}\n")
    path.write_text("\n".join(blocks), encoding="utf-8-sig")


def _script_document(plans: list[ClipPlan]) -> str:
    blocks = [f"第 {plan.index + 1} 頁（{plan.seconds:g} 秒）\n{plan.text.strip()}" for plan in plans]
    return "\n\n".join(blocks) + "\n"


def _run(command: list[str], cwd: Path) -> None:
    try:
        proc = subprocess.run(
            command,
            cwd=cwd,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=300,
            check=False,
        )
    except subprocess.TimeoutExpired as exc:
        raise AppError("影片合成超過 5 分鐘，已停止。") from exc
    if proc.returncode != 0:
        tail = (proc.stderr or proc.stdout or "ffmpeg 失敗").strip()[-1200:]
        raise AppError("影片合成失敗。\n" + tail)
