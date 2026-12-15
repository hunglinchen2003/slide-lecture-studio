"""尋找可以顯示中文的系統字型，只在這台電腦上使用，不打包進專案。"""

from __future__ import annotations

from pathlib import Path

FONT_CANDIDATES: list[tuple[Path, str]] = [
    (Path(r"C:\Windows\Fonts\msjh.ttc"), "Microsoft JhengHei"),
    (Path(r"C:\Windows\Fonts\msjh.ttf"), "Microsoft JhengHei"),
    (Path(r"C:\Windows\Fonts\msjhl.ttc"), "Microsoft JhengHei"),
    (Path("/System/Library/Fonts/PingFang.ttc"), "PingFang TC"),
    (Path("/System/Library/Fonts/STHeiti Medium.ttc"), "STHeiti"),
    (Path("/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc"), "Noto Sans CJK TC"),
    (Path("/usr/share/fonts/noto-cjk/NotoSansCJK-Regular.ttc"), "Noto Sans CJK TC"),
    (Path("/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc"), "Noto Sans CJK TC"),
]


def find_font() -> tuple[Path, str] | None:
    for path, name in FONT_CANDIDATES:
        if path.is_file():
            return path, name
    return None
