@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
set PYTHONUTF8=1
set PIP_CACHE_DIR=%~dp0.cache\pip
set TEMP=%~dp0.cache\tmp
set TMP=%~dp0.cache\tmp
set HF_HOME=%~dp0.cache\huggingface
set HUGGINGFACE_HUB_CACHE=%~dp0.cache\huggingface
set TORCH_HOME=%~dp0.cache\torch
set HF_HUB_DISABLE_SYMLINKS_WARNING=1
if not exist ".cache\tmp" mkdir ".cache\tmp"
if not exist ".venv\Scripts\python.exe" (
  echo 請先執行 start.bat 一次，讓它建立虛擬環境。
  pause
  exit /b 1
)
echo 正在安裝 GPU 版 PyTorch 與 F5-TTS。模型權重是 CC-BY-NC，只適合個人非商業使用。
".venv\Scripts\python.exe" -m pip install --disable-pip-version-check torch torchaudio --index-url https://download.pytorch.org/whl/cu124
if errorlevel 1 goto fail
".venv\Scripts\python.exe" -m pip install --disable-pip-version-check -r requirements-voice.txt
if errorlevel 1 goto fail
echo 安裝完成。請重新執行 start.bat。
pause
exit /b 0

:fail
echo 安裝失敗。請確認磁碟空間與網路後再試。
pause
exit /b 1
