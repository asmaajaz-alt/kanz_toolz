[CmdletBinding()]
param(
    [string]$K6ExecutablePath
)
& (Join-Path $PSScriptRoot 'run-stage.ps1') -VUs 5 -K6ExecutablePath $K6ExecutablePath
