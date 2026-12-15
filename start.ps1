$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
$env:PYTHONUTF8 = "1"
$env:PYTHONIOENCODING = "utf-8"
if (-not (Get-Command python -ErrorAction SilentlyContinue)) {
  Write-Host "找不到 Python。請安裝 Python 3.10 或以上，並加入 PATH。"
  exit 1
}
if (-not (Test-Path ".venv\Scripts\python.exe")) {
  python -m venv .venv
}
& .\.venv\Scripts\python.exe -m pip install --disable-pip-version-check -q -r requirements.txt
& .\.venv\Scripts\python.exe app.py
