[CmdletBinding()]
param(
    [switch]$AllowHighLoad,
    [string]$K6ExecutablePath
)
if (-not $AllowHighLoad) {
    throw 'Run 50 VUs only after review: .\scripts\load-tests\run-stage-50.ps1 -AllowHighLoad'
}
& (Join-Path $PSScriptRoot 'run-stage.ps1') -VUs 50 -AllowHighLoad -K6ExecutablePath $K6ExecutablePath
