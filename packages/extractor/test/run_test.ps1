#!/usr/bin/env pwsh
# =============================================================================
# test/run_test.ps1
# =============================================================================
# One-shot test runner: verify a single token AND compare against main dataset.
#
# USAGE:
#   .\test\run_test.ps1 <mint_address>
#   .\test\run_test.ps1 <mint_address> -MainDataset "D:\pump-ml-outputs\snapshots_dataset_2026-05-27.jsonl"
#   .\test\run_test.ps1 <mint_address> -Files "D:\01.jsonl","D:\02.jsonl"
#
# EXAMPLES:
#   # Full run on all 23 D:\ files + comparison
#   .\test\run_test.ps1 HmqANGiqQdoSxabqzBMGkbmRxR3PaCzes5c2vTvapump
#
#   # Custom dataset path
#   .\test\run_test.ps1 i8Hf3LQ1KmHXZkDqwpBKG123 `
#       -MainDataset "D:\pump-ml-outputs\snapshots_dataset_2026-05-27.jsonl"
#
# =============================================================================

param(
    [Parameter(Mandatory=$true, Position=0)]
    [string]$Mint,

    [string]$MainDataset = "D:\pump-ml-outputs\snapshots_dataset_2026-05-27.jsonl",

    [string[]]$Files = @()
)

$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path -Parent $PSScriptRoot

Write-Host ""
Write-Host ("=" * 70) -ForegroundColor Cyan
Write-Host "  PUMP-ML TEST HARNESS" -ForegroundColor Cyan
Write-Host ("=" * 70) -ForegroundColor Cyan
Write-Host "  Mint:        $Mint"
Write-Host "  Main dataset: $MainDataset"
Write-Host ("=" * 70) -ForegroundColor Cyan

# ── Step 1: Run the isolated verifier ────────────────────────────────────────
Write-Host ""
Write-Host "  [1/2]  Running verify_token.ts ..." -ForegroundColor Yellow

$verifyArgs = @("ts-node", "test/verify_token.ts", $Mint)

if ($Files.Count -gt 0) {
    $verifyArgs += $Files
}

if (Test-Path $MainDataset) {
    $verifyArgs += "--main"
    $verifyArgs += $MainDataset
}

$verifyArgs = $verifyArgs -join " "
Write-Host "  npx $verifyArgs" -ForegroundColor DarkGray

Push-Location $ProjectRoot
try {
    Invoke-Expression "npx $verifyArgs"
    if ($LASTEXITCODE -ne 0) {
        Write-Host "  ❌  verify_token.ts failed (exit code $LASTEXITCODE)" -ForegroundColor Red
        exit 1
    }
} finally {
    Pop-Location
}

# ── Step 2: Compare against main dataset ─────────────────────────────────────
if (Test-Path $MainDataset) {
    Write-Host ""
    Write-Host "  [2/2]  Running compare.ts ..." -ForegroundColor Yellow

    Push-Location $ProjectRoot
    try {
        npx ts-node test/compare.ts $Mint $MainDataset
        if ($LASTEXITCODE -ne 0) {
            Write-Host "  ❌  compare.ts failed (exit code $LASTEXITCODE)" -ForegroundColor Red
            exit 1
        }
    } finally {
        Pop-Location
    }
} else {
    Write-Host ""
    Write-Host "  ⚠️  Main dataset not found at: $MainDataset" -ForegroundColor Yellow
    Write-Host "       Skipping comparison step." -ForegroundColor Yellow
    Write-Host "       Run: npx ts-node test/compare.ts $Mint <path_to_dataset>" -ForegroundColor DarkGray
}

Write-Host ""
Write-Host ("=" * 70) -ForegroundColor Green
Write-Host "  ✅  Test complete for: $Mint" -ForegroundColor Green
Write-Host ("=" * 70) -ForegroundColor Green
Write-Host "  Output files in: $PSScriptRoot\output\" -ForegroundColor Green
Write-Host ""
