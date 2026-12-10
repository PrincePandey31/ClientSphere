$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$db = 'clientsphere_p3_' + [guid]::NewGuid().ToString('N').Substring(0,12)
$previous = $env:DATABASE_URL
$created = $false
Push-Location $root
try {
    $line = Get-Content apps/backend/.env | Where-Object { $_ -match '^DATABASE_URL=' } | Select-Object -First 1
    if (!$line) { throw 'Missing local DATABASE_URL.' }
    $uri = [System.UriBuilder]::new(($line -replace '^DATABASE_URL=', '').Trim())
    if ($uri.Host -notin @('127.0.0.1','localhost') -or $uri.Port -ne 55440 -or $uri.Path -ne '/clientsphere') {
        throw 'Unexpected database URL. This script only supports the Phase 2 local Docker database.'
    }
    docker exec clientsphere-postgres psql -U clientsphere -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE $db;"
    if ($LASTEXITCODE -ne 0) { throw 'Could not create isolated test database.' }
    $created = $true
    $uri.Path = "/$db"
    $env:DATABASE_URL = $uri.Uri.AbsoluteUri
    npm run db:deploy -w @clientsphere/backend
    if ($LASTEXITCODE -ne 0) { throw 'Test database migration failed.' }
    npm run test:relational -w @clientsphere/backend
    if ($LASTEXITCODE -ne 0) { throw 'Relational integrity tests failed.' }
} finally {
    if ($null -eq $previous) { Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue } else { $env:DATABASE_URL = $previous }
    if ($created) {
        docker exec clientsphere-postgres psql -U clientsphere -d postgres -v ON_ERROR_STOP=1 -c "DROP DATABASE $db WITH (FORCE);"
        if ($LASTEXITCODE -ne 0) { Write-Warning "Could not remove isolated test database $db." }
    }
    Pop-Location
}
