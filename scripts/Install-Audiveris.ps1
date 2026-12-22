# Extract a verified administrative image into the ignored runtime directory.
$ErrorActionPreference = 'Stop'
$root = Join-Path (Split-Path $PSScriptRoot) '.local'
$target = Join-Path $root 'omr'
$msi = Join-Path $root 'Audiveris-5.11.0.msi'
New-Item -ItemType Directory -Path $root -Force | Out-Null
if (!(Test-Path -LiteralPath $msi)) {
    $uri = 'https://github.com/Audiveris/audiveris/releases/download/5.11.0/Audiveris-5.11.0-windowsConsole-x86_64.msi'
    Invoke-WebRequest -Uri $uri -OutFile $msi
}
if ((Get-FileHash -LiteralPath $msi -Algorithm SHA256).Hash -ne '5F1B4E96A12C53C7DA426814B76E599363C4181E291855996E0A6878DDA95F71') {
    throw 'Unexpected Audiveris checksum. Check the download before proceeding.'
}
$result = Start-Process msiexec.exe -ArgumentList "/a `"$msi`" /qn TARGETDIR=`"$target`"" -Wait -PassThru -WindowStyle Hidden
if ($result.ExitCode -ne 0 -or !(Test-Path -LiteralPath "$target/Audiveris/Audiveris.exe")) {
    throw "Audiveris extraction failed with exit code $($result.ExitCode)"
}
Write-Output "Audiveris ready in $target"
