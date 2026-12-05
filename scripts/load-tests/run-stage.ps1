[CmdletBinding()]
param(
    [ValidateSet(5,10,25,50)]
    [int]$VUs = 5,
    [switch]$AllowHighLoad,
    [string]$K6ExecutablePath
)

$ErrorActionPreference = 'Stop'
$root = Resolve-Path (Join-Path $PSScriptRoot '..\..')
$databaseName = $env:DATABASE_NAME
$baseUrl = if ($env:BASE_URL) { $env:BASE_URL } else { 'http://127.0.0.1:3001' }

if ($databaseName -ne 'kanz_load_test_test') {
    throw 'Refusing load test: DATABASE_NAME must be exactly kanz_load_test_test.'
}
if ($env:DATABASE_HOST -notin @('localhost', '127.0.0.1', '::1')) {
    throw 'Refusing load test: DATABASE_HOST must be loopback.'
}
if ($baseUrl -notmatch '^https?://(127\.0\.0\.1|localhost)(:\d+)?/?$') {
    throw 'Refusing load test: BASE_URL must use loopback.'
}
if ([string]::IsNullOrWhiteSpace($env:LOAD_TEST_PASSWORD)) {
    throw 'LOA' + 'D_TEST_PASSWORD is required.'
}
if ($VUs -ge 25 -and -not $AllowHighLoad) {
    throw '25- and 50-VU runs require -AllowHighLoad after committee review.'
}

if ($K6ExecutablePath) {
    if (-not (Test-Path -LiteralPath $K6ExecutablePath -PathType Leaf)) {
        throw "The specified k6 executable does not exist: $K6ExecutablePath"
    }
    $k6Path = (Resolve-Path -LiteralPath $K6ExecutablePath).Path
} else {
    $k6Command = Get-Command k6.exe, k6 -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $k6Command) {
        throw 'k6 was not found. Pass -K6ExecutablePath with the portable k6 executable path.'
    }
    $k6Path = $k6Command.Source
}

$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$resultsDir = Join-Path $root 'load-test-results'
New-Item -ItemType Directory -Path $resultsDir -Force | Out-Null
$summary = Join-Path $resultsDir "stage-$VUs-$stamp-summary.json"
$resourceCsv = Join-Path $resultsDir "stage-$VUs-$stamp-resources.csv"

$sampler = Start-Process -PassThru -WindowStyle Hidden -FilePath 'powershell.exe' -ArgumentList @(
    '-NoProfile', '-ExecutionPolicy', 'Bypass',
    '-File', (Join-Path $PSScriptRoot 'collect-resources.ps1'),
    '-OutputPath', $resourceCsv
)

try {
    $env:DATABASE_NAME = 'kanz_load_test_test'
    $env:STAGE_VUS = "$VUs"
    $env:BASE_URL = $baseUrl
    & $k6Path run --summary-export $summary (Join-Path $PSScriptRoot 'load-test.js')
    if ($LASTEXITCODE -ne 0) { throw "k6 exited with code $LASTEXITCODE." }
}
finally {
    Stop-Process -Id $sampler.Id -ErrorAction SilentlyContinue
}

Write-Host "Summary: $summary"
Write-Host "Resources: $resourceCsv"
