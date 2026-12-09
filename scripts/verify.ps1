# Rom Unified Verification Script
# Runs TypeScript strict check, automated regression/invariant suite, and Rust unit tests.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Push-Location $root

try {
    Write-Host "[1/3] TypeScript typecheck (tsc --noEmit)..."
    & node ./node_modules/typescript/bin/tsc --noEmit
    if ($LASTEXITCODE -ne 0) {
        Write-Error "TypeScript check failed with exit code $LASTEXITCODE"
        exit $LASTEXITCODE
    }
    Write-Host "      PASS (tsc exit=0)"

    Write-Host "[2/3] Automated regression & invariant suite..."
    & node ./scripts/regression-check.mjs
    if ($LASTEXITCODE -ne 0) {
        Write-Error "Regression suite failed with exit code $LASTEXITCODE"
        exit $LASTEXITCODE
    }

    Write-Host "[3/3] Rust library unit tests (cargo test --offline --lib)..."
    $createdDist = $false
    if (-not (Test-Path (Join-Path $root 'dist'))) {
        New-Item -ItemType Directory -Path (Join-Path $root 'dist') | Out-Null
        $createdDist = $true
    }
    try {
        & cargo test --offline --manifest-path (Join-Path $root 'src-tauri\Cargo.toml') --lib
        $cargoExit = $LASTEXITCODE
    } finally {
        if ($createdDist -and (Test-Path (Join-Path $root 'dist'))) {
            Remove-Item -Recurse -Force (Join-Path $root 'dist')
        }
    }
    if ($cargoExit -ne 0) {
        Write-Error "Rust unit tests failed with exit code $cargoExit"
        exit $cargoExit
    }

    Write-Host "`nALL VERIFICATION CHECKS PASSED (exit=0)."
    exit 0
} finally {
    Pop-Location
}
