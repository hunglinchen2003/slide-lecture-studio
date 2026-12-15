@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
set PYTHONUTF8=1
set PYTHONIOENCODING=utf-8
set HF_HOME=%~dp0.cache\huggingface
set HUGGINGFACE_HUB_CACHE=%~dp0.cache\huggingface
set TORCH_HOME=%~dp0.cache\torch
set HF_HUB_DISABLE_SYMLINKS_WARNING=1
where python >nul 2>nul
if errorlevel 1 goto nopython
if not exist ".venv\Scripts\python.exe" (
  python -m venv .venv
  if errorlevel 1 goto venvfail
)
".venv\Scripts\python.exe" -m pip install --disable-pip-version-check -q -r requirements.txt
if errorlevel 1 goto pipfail
echo 聲音訓練機：http://127.0.0.1:8788
start "" cmd /c "ping -n 3 127.0.0.1 >nul & start http://127.0.0.1:8788"
".venv\Scripts\python.exe" app.py
echo.
echo 程式已結束。
pause
exit /b 0

:nopython
echo 找不到 Python。請先安裝 Python 3.10 或更新的版本，並勾選 Add python.exe to PATH。
pause
exit /b 1

:venvfail
echo 建立虛擬環境失敗。
pause
exit /b 1

:pipfail
echo 安裝網頁套件失敗。請檢查網路後再執行一次。
pause
exit /b 1
