# Local Windows build. The generated PRG contains an address, never an access code.
[CmdletBinding(DefaultParameterSetName='Device')]
param(
    [Parameter(Mandatory)][string]$SigningKey,
    [Parameter(Mandatory, ParameterSetName='Device')][string]$Relay,
    [Parameter(Mandatory, ParameterSetName='Simulator')][switch]$Simulator,
    [Parameter(ParameterSetName='Simulator')][switch]$Tests
)
$ErrorActionPreference = 'Stop'
$keyPath = (Resolve-Path -LiteralPath $SigningKey).Path
$sdk = (Get-Content "$env:APPDATA\Garmin\ConnectIQ\current-sdk.cfg" -Raw).Trim()
if ($Simulator) {
    $Relay = 'http://127.0.0.1:8032'
} elseif ($Relay -cnotmatch '^https://[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/?$' -or
          ![uri]::IsWellFormedUriString($Relay, [UriKind]::Absolute)) {
    throw 'Supply only the HTTPS origin of your private relay.'
}
$Relay = $Relay.TrimEnd('/')
Push-Location $PSScriptRoot
try {
    New-Item -ItemType Directory -Force bin/config | Out-Null
    Set-Content -Encoding ASCII -LiteralPath bin/config/Relay.mc -Value ('const RELAY = "' + $Relay + '";')
    $out = if ($Tests) { 'TEST' } elseif ($Simulator) { 'SIM' } else { 'MYSPLIT' }
    $flags = @('-f','monkey.jungle','-d','fenix847mm','-o',"bin/$out.PRG",'-y',$keyPath,'-l','2','-w')
    if ($Tests) { $flags += '-t' } elseif (!$Simulator) { $flags += '-r' }
    & "$sdk\bin\monkeyc.bat" @flags
    if ($LASTEXITCODE) { throw 'Connect IQ build failed.' }
    Get-Item -LiteralPath "bin/$out.PRG" | Select-Object Name, Length
    if ($Tests) {
        # The SDK runner can exit with status 0 even after a failed assertion.
        $report = & "$sdk\bin\monkeydo.bat" bin\TEST.PRG fenix847mm /t
        $report | Write-Output
        if ($LASTEXITCODE -or !($report -match 'PASSED .*failed=0, errors=0')) {
            throw 'Connect IQ tests failed. Check that the simulator is running.'
        }
    }
} finally {
    Pop-Location
}
