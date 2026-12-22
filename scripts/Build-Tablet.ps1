param(
    [Parameter(Mandatory)][ipaddress]$Address,
    [string]$AndroidJar = "$env:ANDROID_HOME/platforms/android-35/android.jar",
    [string]$BuildTools = "$env:ANDROID_HOME/build-tools/35.0.0",
    [string]$OpenSSL = 'openssl'
)
$ErrorActionPreference = 'Stop'
$ip = $Address.IPAddressToString
if ($ip -notmatch '^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)') { throw 'Provide the PC private IPv4 address.' }
$root = Split-Path $PSScriptRoot
$local = Join-Path $root '.local'
$src = Join-Path $root 'android'
$build = Join-Path $root ('build/' + [guid]::NewGuid().ToString('N'))
$AndroidJar = (Resolve-Path -LiteralPath $AndroidJar).Path
$BuildTools = (Resolve-Path -LiteralPath $BuildTools).Path
function Invoke-BuildStep {
    $tool, $params = $args
    & $tool @params
    if ($LASTEXITCODE -ne 0) { throw "$tool failed with code $LASTEXITCODE" }
}
New-Item -ItemType Directory -Force -Path $local, "$build/classes", "$build/dex" | Out-Null
Copy-Item -LiteralPath "$src/res" -Destination "$build/res" -Recurse
New-Item -ItemType Directory -Path "$build/res/raw" | Out-Null
Push-Location $local
try {
    if (!(Test-Path 'lan.key') -and !(Test-Path 'ivory.pem')) {
        Invoke-BuildStep $OpenSSL req -x509 -newkey rsa:3072 -nodes -keyout lan.key -out ivory.pem -days 730 -subj '/CN=Ivory Studio' -addext "subjectAltName=IP:$ip" -addext 'basicConstraints=critical,CA:TRUE'
    }
    if (!(Test-Path 'lan.key')) { throw 'Missing TLS private key.' }
    Invoke-BuildStep $OpenSSL verify -CAfile ivory.pem -verify_ip $ip ivory.pem
    Copy-Item ivory.pem "$build/res/raw/ivory.pem"
    if (!(Test-Path 'local.p12')) {
        [guid]::NewGuid().ToString('N') | Set-Content -Encoding ascii local.pass
        Invoke-BuildStep keytool -genkeypair -keystore local.p12 '-storepass:file' local.pass -alias ivory -keyalg RSA -keysize 3072 -validity 10000 -dname 'CN=Ivory Studio'
    }
} finally { Pop-Location }
Push-Location $build
try {
    "package studio.ivory.companion; final class HostConfig { static final String URL = `"https://${ip}:18766/`"; }" | Set-Content -Encoding ascii HostConfig.java
    Invoke-BuildStep javac -encoding UTF-8 -source 8 -target 8 -classpath $AndroidJar -d classes "$src/Main.java" HostConfig.java
    Invoke-BuildStep jar cf code.jar -C classes .
    Invoke-BuildStep java -cp "$BuildTools/lib/d8.jar" com.android.tools.r8.D8 --min-api 26 --lib $AndroidJar --output dex code.jar
    Invoke-BuildStep "$BuildTools/aapt.exe" package -f -M "$src/AndroidManifest.xml" -S res -I $AndroidJar -F unsigned.apk
    Push-Location dex
    try { Invoke-BuildStep "$BuildTools/aapt.exe" add ../unsigned.apk classes.dex } finally { Pop-Location }
    Invoke-BuildStep "$BuildTools/zipalign.exe" -f 4 unsigned.apk aligned.apk
    $apk = "$root/build/Ivory-Connect.apk"
    Invoke-BuildStep java -jar "$BuildTools/lib/apksigner.jar" sign --ks "$local/local.p12" --ks-pass "file:$local/local.pass" --out $apk aligned.apk
    Invoke-BuildStep java -jar "$BuildTools/lib/apksigner.jar" verify --verbose $apk
    Write-Output "Signed $apk"
} finally { Pop-Location }
