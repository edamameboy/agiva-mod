$ErrorActionPreference = 'Stop'
$modSrc = Split-Path -Parent $MyInvocation.MyCommand.Path
$gameDir = 'C:\Users\PC\Downloads\Quadrillion.Carrots'

Push-Location $modSrc
try {
    cargo build --release --offline
    if ($LASTEXITCODE -ne 0) { throw "cargo build failed" }

    $dll = Join-Path $modSrc 'target\release\agiva_quadrillion_mod.dll'
    $dest = Join-Path $gameDir 'version.dll'
    $bak = Join-Path $gameDir 'version.dll.bak'

    if ((Test-Path $dest) -and -not (Test-Path $bak)) {
        Copy-Item $dest $bak
    }
    Copy-Item $dll $dest -Force
    Write-Host "Deployed version.dll to $dest"
} finally {
    Pop-Location
}
