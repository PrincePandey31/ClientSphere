$ErrorActionPreference='Stop'
$root=(Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$keys=@('LEAD_PROCESSOR_TOKEN','AI_PROVIDER','AI_BASE_URL','AI_MODEL','AI_API_KEY')
$previous=@{}
foreach($k in $keys){$previous[$k]=[Environment]::GetEnvironmentVariable($k,'Process');$line=Get-Content (Join-Path $root 'apps/backend/.env')|Where-Object {$_ -match "^$k="}|Select-Object -First 1;if($line){[Environment]::SetEnvironmentVariable($k,($line -replace "^$k=",'').Trim(),'Process')}}
Push-Location (Join-Path $root 'services/sales-intelligence')
try{if(!$env:LEAD_PROCESSOR_TOKEN -or $env:LEAD_PROCESSOR_TOKEN.Length -lt 32){throw 'Missing internal service token.'};& (Join-Path $root '.venv/Scripts/python.exe') -m uvicorn app.main:app --host 127.0.0.1 --port 8010;if($LASTEXITCODE -ne 0){throw 'Python service failed.'}}finally{Pop-Location;foreach($k in $keys){[Environment]::SetEnvironmentVariable($k,$previous[$k],'Process')}}
