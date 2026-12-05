[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [string]$OutputPath
)

$ErrorActionPreference = 'Stop'
$processNames = 'node', 'postgres', 'memurai'

while ($true) {
    $timestamp = (Get-Date).ToUniversalTime().ToString('o')
    $computer = Get-CimInstance Win32_OperatingSystem
    $row = [pscustomobject]@{
        TimestampUtc = $timestamp
        FreePhysicalMiB = [math]::Round($computer.FreePhysicalMemory / 1024, 2)
        TotalVisibleMiB = [math]::Round($computer.TotalVisibleMemorySize / 1024, 2)
    }
    foreach ($name in $processNames) {
        $processes = Get-Process -Name $name -ErrorAction SilentlyContinue
        $property = "PeakWorkingSetMiB_$name"
        $row | Add-Member -NotePropertyName $property -NotePropertyValue (
            if ($processes) { [math]::Round((($processes | Measure-Object -Property PeakWorkingSet64 -Maximum).Maximum) / 1MB, 2) } else { $null }
        )
    }
    $row | Export-Csv -Path $OutputPath -Append -NoTypeInformation
    Start-Sleep -Seconds 1
}
