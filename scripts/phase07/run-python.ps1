$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$line = Get-Content (Join-Path $root 'apps/backend/.env') | Where-Object { $_ -match '^LEAD_PROCESSOR_TOKEN=' } | Select-Object -First 1
if (!$line) { throw 'Missing lead processor token. Run Phase 7 installer.' }
$previous = $env:LEAD_PROCESSOR_TOKEN
$env:LEAD_PROCESSOR_TOKEN = ($line -replace '^LEAD_PROCESSOR_TOKEN=', '').Trim()
if ($env:LEAD_PROCESSOR_TOKEN.Length -lt 32) { throw 'Invalid lead processor token.' }
Push-Location (Join-Path $root 'services/sales-intelligence')
try {
    & (Join-Path $root '.venv/Scripts/python.exe') -m uvicorn app.main:app --host 127.0.0.1 --port 8010
    if ($LASTEXITCODE -ne 0) { throw 'Python service exited unsuccessfully.' }
} finally {
    Pop-Location
    if ($null -eq $previous) { Remove-Item Env:LEAD_PROCESSOR_TOKEN -ErrorAction SilentlyContinue } else { $env:LEAD_PROCESSOR_TOKEN = $previous }
}
