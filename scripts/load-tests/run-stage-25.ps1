[CmdletBinding()]
param(
    [switch]$AllowHighLoad,
    [string]$K6ExecutablePath
)
if (-not $AllowHighLoad) {
    throw 'Run 25 VUs only after review: .\scripts\load-tests\run-stage-25.ps1 -AllowHighLoad'
}
& (Join-Path $PSScriptRoot 'run-stage.ps1') -VUs 25 -AllowHighLoad -K6ExecutablePath $K6ExecutablePath
