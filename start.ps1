# Start the ClaimDesk backend, customer app and ops app together on Windows.
# Usage: powershell -ExecutionPolicy Bypass -File .\start.ps1
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$python = Join-Path $root "backend\venv\Scripts\python.exe"
if (-not (Test-Path $python)) { $python = "python" }

Start-Process powershell -ArgumentList @(
    "-NoExit", "-Command",
    "Set-Location '$root\backend'; & '$python' -m uvicorn main:app --port 8000 --reload"
)
Start-Process powershell -ArgumentList @(
    "-NoExit", "-Command",
    "Set-Location '$root\customer'; npm run dev"
)
Start-Process powershell -ArgumentList @(
    "-NoExit", "-Command",
    "Set-Location '$root\ops'; npm run dev"
)

Write-Host "Backend :8000, customer :3000 and ops :3001 are starting in separate windows."
