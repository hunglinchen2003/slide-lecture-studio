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
echo 正在安裝 PyTorch 與 F5-TTS。模型權重是 CC-BY-NC，只適合個人非商業使用。
echo 下載約數 GB，請保留至少 10 GB 空間，並等待它跑完。
where nvidia-smi >nul 2>&1
if errorlevel 1 goto cpu
echo 偵測到 NVIDIA 顯卡，安裝 CUDA 12.4 版。
".venv\Scripts\python.exe" -m pip install --disable-pip-version-check torch torchaudio --index-url https://download.pytorch.org/whl/cu124
if errorlevel 1 goto fail
goto voice
:cpu
echo 沒有偵測到 NVIDIA 顯卡，安裝 CPU 版。配音仍然可用，只是比較慢。
".venv\Scripts\python.exe" -m pip install --disable-pip-version-check torch torchaudio --index-url https://download.pytorch.org/whl/cpu
if errorlevel 1 goto fail
:voice
".venv\Scripts\python.exe" -m pip install --disable-pip-version-check -r requirements-voice.txt
if errorlevel 1 goto fail
echo 安裝完成。請重新執行 start.bat。
pause
exit /b 0

:fail
echo 安裝失敗。請確認磁碟空間與網路後再試。
pause
exit /b 1
