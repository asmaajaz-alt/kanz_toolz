[CmdletBinding()]
param(
    [string]$K6ExecutablePath
)
& (Join-Path $PSScriptRoot 'run-stage.ps1') -VUs 10 -K6ExecutablePath $K6ExecutablePath
