"""使用者看得到的錯誤。"""

from __future__ import annotations


class AppError(Exception):
    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.message = message
        self.status = status
