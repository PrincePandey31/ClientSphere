param([switch]$IncludeBrowser)
$ErrorActionPreference='Stop'
$root=(Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$evidence=Join-Path $root 'docs/evidence/phase12'
New-Item -ItemType Directory -Force $evidence | Out-Null
$results=New-Object 'System.Collections.Generic.List[object]'
function Run-Check([string]$Name,[string]$Directory,[string]$Exe,[string[]]$Arguments){
    $start=[DateTime]::UtcNow
    $code=-1
    $old=$ErrorActionPreference
    Push-Location $Directory
    try {
        $ErrorActionPreference='Continue'
        & $Exe @Arguments 2>&1 | Tee-Object -FilePath (Join-Path $evidence "$Name.txt") | Out-Host
        $code=$LASTEXITCODE
    } catch { $_ | Out-String | Add-Content (Join-Path $evidence "$Name.txt") }
    finally { $ErrorActionPreference=$old; Pop-Location }
    $results.Add([pscustomobject]@{suite=$Name;status=$(if($code -eq 0){'PASS'}else{'FAIL'});exitCode=$code;seconds=[Math]::Round(([DateTime]::UtcNow-$start).TotalSeconds,2)})
}
Run-Check 'prisma-generate' $root 'npm.cmd' @('run','db:generate','-w','@clientsphere/backend')
Run-Check 'backend-typecheck' $root 'npm.cmd' @('run','typecheck','-w','@clientsphere/backend')
Run-Check 'frontend-typecheck' $root 'npm.cmd' @('run','typecheck','-w','@clientsphere/frontend')
Run-Check 'node-unit' $root 'npm.cmd' @('test','-w','@clientsphere/backend')
Run-Check 'frontend-unit' $root 'npm.cmd' @('test','-w','@clientsphere/frontend')
Run-Check 'python-tests' (Join-Path $root 'services/sales-intelligence') (Join-Path $root '.venv/Scripts/python.exe') @('-m','pytest','-v')
Run-Check 'analytics-benchmark' (Join-Path $root 'services/sales-intelligence') (Join-Path $root '.venv/Scripts/python.exe') @('-m','samples.benchmark_analytics')
Run-Check 'infrastructure' $root 'npm.cmd' @('run','test:infra','-w','@clientsphere/backend')
foreach($phase in @(3,4,5,6,7,8,10,11,12)){
    $number='{0:00}' -f $phase
    Run-Check "phase$number-integration" $root 'powershell.exe' @('-NoProfile','-ExecutionPolicy','Bypass','-File',(Join-Path $root "scripts/phase$number/test-isolated.ps1"))
}
if($IncludeBrowser){Run-Check 'browser-smoke' $root 'npm.cmd' @('run','test:e2e')}
else{$results.Add([pscustomobject]@{suite='browser-smoke';status='SKIPPED';exitCode=$null;seconds=0})}
$results | Export-Csv (Join-Path $evidence 'summary.csv') -NoTypeInformation
$results | Format-Table -AutoSize | Out-Host
if(@($results | Where-Object {$_.status -eq 'FAIL'}).Count -gt 0){exit 1}
