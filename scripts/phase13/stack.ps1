param([ValidateSet('build','up','status','logs','down','seed','smoke')][string]$Action='status')
$ErrorActionPreference='Stop'
$root=(Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
Push-Location $root
try {
 $argsC=@('--env-file','deploy/.env','-f','deploy/compose.yml')
 if(!(Test-Path deploy/.env)){throw 'Missing deploy/.env; run installer.'}
 function Dc { & docker compose @argsC @args; if($LASTEXITCODE -ne 0){throw "Docker Compose failed (exit $LASTEXITCODE)"} }
 switch($Action){
  'build' { Dc config --quiet; Dc --parallel 1 build }
  'up' { Dc up -d --no-build --wait --wait-timeout 240; Dc ps -a }
  'status' { Dc ps -a }
  'logs' { Dc logs --tail 100 migrate api worker gateway intelligence frontend }
  'down' { Dc down }
  'seed' {
   $secure=Read-Host 'Password for isolated synthetic demo accounts' -AsSecureString
   $ptr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
   try {$env:CLIENTSPHERE_DEMO_PASSWORD=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
    Dc run --rm --no-deps -e CLIENTSPHERE_STACK_DEMO=1 -e CLIENTSPHERE_DEMO_PASSWORD migrate npm exec -w @clientsphere/backend -- tsx prisma/seed-stack-auth.ts
    Dc run --rm --no-deps -e CLIENTSPHERE_STACK_DEMO=1 migrate npm exec -w @clientsphere/backend -- tsx prisma/seed-stack-crm.ts
   } finally {[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr); Remove-Item Env:CLIENTSPHERE_DEMO_PASSWORD -ErrorAction SilentlyContinue}
  }
  'smoke' { & node scripts/phase13/smoke.mjs; if($LASTEXITCODE -ne 0){throw 'Smoke test failed.'} }
 }
} finally {Pop-Location}
