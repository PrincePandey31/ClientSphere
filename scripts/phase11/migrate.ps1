$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
Push-Location $root
try {
    if ($env:DATABASE_URL) { throw 'Remove the terminal DATABASE_URL override before migrating.' }
    $line = Get-Content apps/backend/.env | Where-Object { $_ -match '^DATABASE_URL=' } | Select-Object -First 1
    if (!$line) { throw 'Missing local DATABASE_URL.' }
    $uri = [System.Uri]::new(($line -replace '^DATABASE_URL=', '').Trim())
    if ($uri.Host -notin @('127.0.0.1','localhost') -or $uri.Port -ne 55440 -or $uri.AbsolutePath -ne '/clientsphere') { throw 'Unexpected database URL; this migration script is local only.' }
    npm run db:validate -w @clientsphere/backend
    if ($LASTEXITCODE -ne 0) { throw 'Schema validation failed.' }
    $phase = @(Get-ChildItem apps/backend/prisma/migrations -Directory -Filter '*_integrations_assistant')
    if ($phase.Count -gt 1) { throw 'Multiple Phase 11 migrations found; inspect manually.' }
    if ($phase.Count -eq 0) {
        npm run db:status -w @clientsphere/backend
        if ($LASTEXITCODE -ne 0) { throw 'Existing migrations are not up to date. Resolve before creating Phase 11 migration.' }
        npm run db:migrate -w @clientsphere/backend -- --name integrations_assistant --create-only
        if ($LASTEXITCODE -ne 0) { throw 'Migration creation failed. Do not reset the database.' }
    }
    npm run db:deploy -w @clientsphere/backend
    if ($LASTEXITCODE -ne 0) { throw 'Migration deployment failed.' }
    npm run db:generate -w @clientsphere/backend
    if ($LASTEXITCODE -ne 0) { throw 'Client generation failed.' }
} finally { Pop-Location }
