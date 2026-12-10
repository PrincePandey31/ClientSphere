$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
Push-Location $root
try {
    if ($env:DATABASE_URL) { throw 'DATABASE_URL is already set in this terminal. Remove it before using the local migration script.' }
    if (!(Test-Path apps/backend/.env)) { throw 'Missing apps/backend/.env; complete Phase 2.' }
    npm run db:validate -w @clientsphere/backend
    if ($LASTEXITCODE -ne 0) { throw 'Prisma schema validation failed.' }
    $migrationRoot = 'apps/backend/prisma/migrations'
    $phase = @(Get-ChildItem $migrationRoot -Directory -Filter '*_crm_relational_model')
    if ($phase.Count -eq 0) {
        npm run db:migrate -w @clientsphere/backend -- --name crm_relational_model --create-only
        if ($LASTEXITCODE -ne 0) { throw 'Migration creation failed. Do not reset your database.' }
        $phase = @(Get-ChildItem $migrationRoot -Directory -Filter '*_crm_relational_model')
    }
    if ($phase.Count -ne 1) { throw 'Expected exactly one CRM relational migration.' }
    $sqlPath = Join-Path $phase[0].FullName 'migration.sql'
    $sql = Get-Content $sqlPath -Raw
    if ($sql -notmatch 'CLIENTSPHERE_PHASE03_CUSTOM_SQL') {
        $constraints = Get-Content apps/backend/prisma/phase03-constraints.sql -Raw
        $patched = "-- CLIENTSPHERE_PHASE03_CUSTOM_SQL`nCREATE EXTENSION IF NOT EXISTS vector;`n`n$sql`n`n$constraints"
        [System.IO.File]::WriteAllText($sqlPath, $patched, (New-Object System.Text.UTF8Encoding($false)))
    }
    npm run db:deploy -w @clientsphere/backend
    if ($LASTEXITCODE -ne 0) { throw 'Migration deployment failed. Inspect the error; do not reset the database.' }
    npm run db:generate -w @clientsphere/backend
    if ($LASTEXITCODE -ne 0) { throw 'Client generation failed.' }
    npm run db:status -w @clientsphere/backend
    if ($LASTEXITCODE -ne 0) { throw 'Migration status check failed.' }
} finally { Pop-Location }
