@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
set PYTHONUTF8=1
set PYTHONIOENCODING=utf-8
where python >nul 2>nul
if errorlevel 1 goto nopython
if not exist ".venv\Scripts\python.exe" (
  python -m venv .venv
  if errorlevel 1 goto venvfail
)
".venv\Scripts\python.exe" -m pip install --disable-pip-version-check -q -r requirements.txt
if errorlevel 1 goto pipfail
".venv\Scripts\python.exe" app.py
echo.
echo 程式已結束。
pause
exit /b 0

:nopython
echo 找不到 Python。請先安裝 Python 3.10 或更新的版本，並在安裝時勾選 Add python.exe to PATH。
pause
exit /b 1

:venvfail
echo 建立虛擬環境失敗。
pause
exit /b 1

:pipfail
echo 安裝套件失敗。請檢查網路後再執行一次。
pause
exit /b 1
