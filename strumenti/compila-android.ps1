# Compila l'app Android di MedioPlayer (APK) su questo PC.
# Usa Java e Android SDK gia' installati; se mancano li scarica (insieme a Gradle 8.9) nella cartella strumenti\scaricati.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$tools = Join-Path $PSScriptRoot 'scaricati'
New-Item -ItemType Directory -Force -Path $tools | Out-Null
function Step($t) { Write-Host ""; Write-Host "== $t" -ForegroundColor Yellow }

Step 'Cerco Java 17 o superiore'
$javaCandidates = @($env:JAVA_HOME, "$env:ProgramFiles\Android\Android Studio\jbr", "$env:LOCALAPPDATA\Programs\Android Studio\jbr",
  "$env:ProgramFiles\Android\Android Studio Preview\jbr", "$env:ProgramFiles\Eclipse Adoptium\jdk-17*", "$env:ProgramFiles\Java\jdk-17*", "$env:ProgramFiles\Java\jdk-21*")
$javaHome = $null
foreach ($c in $javaCandidates) { if ($c) { foreach ($p in (Get-Item $c -ErrorAction SilentlyContinue)) { if (Test-Path (Join-Path $p.FullName 'bin\java.exe')) { $javaHome = $p.FullName; break } } } ; if ($javaHome) { break } }
if (-not $javaHome) {
  $jdkRoot = Join-Path $tools 'jdk17'
  $found = Get-ChildItem $jdkRoot -Directory -ErrorAction SilentlyContinue | Where-Object { Test-Path (Join-Path $_.FullName 'bin\java.exe') } | Select-Object -First 1
  if (-not $found) {
    Write-Host 'Java non installato: scarico Java 17 portatile (Eclipse Temurin, circa 190 MB)...'
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $zip = Join-Path $tools 'jdk17.zip'
    Invoke-WebRequest -Uri 'https://api.adoptium.net/v3/binary/latest/17/ga/windows/x64/jdk/hotspot/normal/eclipse?project=jdk' -OutFile $zip -UseBasicParsing
    New-Item -ItemType Directory -Force -Path $jdkRoot | Out-Null
    tar.exe -xf $zip -C $jdkRoot
    Remove-Item $zip
    $found = Get-ChildItem $jdkRoot -Directory | Where-Object { Test-Path (Join-Path $_.FullName 'bin\java.exe') } | Select-Object -First 1
  }
  if (-not $found) { throw 'Preparazione di Java non riuscita.' }
  $javaHome = $found.FullName
}
$env:JAVA_HOME = $javaHome
Write-Host "Java: $javaHome"

Step 'Cerco Android SDK'
$sdk = @($env:ANDROID_HOME, $env:ANDROID_SDK_ROOT, "$env:LOCALAPPDATA\Android\Sdk") | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
if (-not $sdk) { $sdk = Join-Path $tools 'android-sdk' }
$sdkm = Join-Path $sdk 'cmdline-tools\latest\bin\sdkmanager.bat'
$needPkgs = -not (Test-Path (Join-Path $sdk 'platforms\android-34')) -or -not (Test-Path (Join-Path $sdk 'build-tools\34.0.0'))
if ($needPkgs) {
  if (-not (Test-Path $sdkm)) {
    Write-Host 'Scarico gli strumenti Android SDK (circa 150 MB)...'
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $zip = Join-Path $tools 'cmdline-tools.zip'
    Invoke-WebRequest -Uri 'https://dl.google.com/android/repository/commandlinetools-win-11076708_latest.zip' -OutFile $zip -UseBasicParsing
    $tmp = Join-Path $tools 'cmdline-tmp'
    Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
    New-Item -ItemType Directory -Force -Path $tmp, (Join-Path $sdk 'cmdline-tools') | Out-Null
    tar.exe -xf $zip -C $tmp
    Remove-Item -Recurse -Force (Join-Path $sdk 'cmdline-tools\latest') -ErrorAction SilentlyContinue
    Move-Item (Join-Path $tmp 'cmdline-tools') (Join-Path $sdk 'cmdline-tools\latest')
    Remove-Item -Recurse -Force $tmp, $zip -ErrorAction SilentlyContinue
  }
  Write-Host 'Accetto le licenze Android SDK e installo piattaforma 34 e build-tools...'
  $yes = ("y`r`n" * 30)
  $yes | & $sdkm "--sdk_root=$sdk" --licenses | Out-Null
  & $sdkm "--sdk_root=$sdk" 'platforms;android-34' 'build-tools;34.0.0' 'platform-tools'
  if ($LASTEXITCODE -ne 0) { throw 'Installazione dei componenti Android SDK non riuscita.' }
}
Write-Host "SDK: $sdk"
Set-Content -Path (Join-Path $root 'android\local.properties') -Value ("sdk.dir=" + ($sdk -replace '\\', '\\')) -Encoding ASCII

Step 'Preparo Gradle 8.9'
$gradleHome = Join-Path $tools 'gradle-8.9'
if (-not (Test-Path "$gradleHome\bin\gradle.bat")) {
  $zip = Join-Path $tools 'gradle-8.9-bin.zip'
  Write-Host 'Scarico Gradle 8.9 (circa 130 MB)...'
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  Invoke-WebRequest -Uri 'https://services.gradle.org/distributions/gradle-8.9-bin.zip' -OutFile $zip -UseBasicParsing
  Expand-Archive -Path $zip -DestinationPath $tools -Force
  Remove-Item $zip
}

Step 'Compilo l''APK (la prima volta scarica libVLC e le librerie: alcuni minuti)'
& "$gradleHome\bin\gradle.bat" -p (Join-Path $root 'android') assembleRelease --no-daemon
if ($LASTEXITCODE -ne 0) { throw "Compilazione Android non riuscita (codice $LASTEXITCODE)" }

$ver = (Get-Content (Join-Path $root 'tvplayer\appinfo.json') -Raw | ConvertFrom-Json).version
$out = Join-Path $root 'uscita'
New-Item -ItemType Directory -Force -Path $out | Out-Null
$apk = Join-Path $out "MedioPlayer-$ver.apk"
Copy-Item (Join-Path $root 'android\app\build\outputs\apk\release\app-release.apk') $apk -Force
Write-Host ""
Write-Host "FATTO: $apk" -ForegroundColor Green
