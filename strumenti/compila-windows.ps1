# Compila l'installatore Windows di MedioPlayer (.exe) su questo PC.
# Usa Node.js se installato, altrimenti ne scarica una copia portatile nella cartella strumenti.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$tools = Join-Path $PSScriptRoot 'scaricati'
New-Item -ItemType Directory -Force -Path $tools | Out-Null
function Step($t) { Write-Host ""; Write-Host "== $t" -ForegroundColor Yellow }

Step 'Cerco Node.js'
$npm = (Get-Command npm.cmd -ErrorAction SilentlyContinue).Source
if (-not $npm) {
  $nodeDir = Join-Path $tools 'node-v20.18.1-win-x64'
  if (-not (Test-Path "$nodeDir\npm.cmd")) {
    Write-Host 'Node.js non installato: scarico una copia portatile (circa 30 MB)...'
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $zip = Join-Path $tools 'node.zip'
    Invoke-WebRequest -Uri 'https://nodejs.org/dist/v20.18.1/node-v20.18.1-win-x64.zip' -OutFile $zip -UseBasicParsing
    Expand-Archive -Path $zip -DestinationPath $tools -Force
    Remove-Item $zip
  }
  $env:Path = "$nodeDir;$env:Path"
  $npm = "$nodeDir\npm.cmd"
}
Write-Host "npm: $npm"

Step 'Preparo i file dell''app'
$d = Join-Path $root 'desktop'
Remove-Item -Recurse -Force "$d\app", "$d\service" -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force -Path "$d\app", "$d\service" | Out-Null
Copy-Item -Recurse "$root\tvplayer\*" "$d\app\"
Copy-Item "$root\service\nodecore.js", "$root\service\netlib.js" "$d\service\"
Copy-Item "$root\service\netlib.js" "$d\app\js\netlib.js" -Force
$ver = (Get-Content "$root\tvplayer\appinfo.json" -Raw | ConvertFrom-Json).version

Step 'Installo Electron (la prima volta: qualche minuto)'
Push-Location $d
& $npm install --no-audit --no-fund
if ($LASTEXITCODE -ne 0) { Pop-Location; throw 'Installazione di Electron non riuscita' }

Step 'Preparo gli strumenti di electron-builder'
# winCodeSign contiene link simbolici per macOS che Windows non lascia creare senza privilegi:
# lo estraggo io saltando la parte macOS, cosi' electron-builder lo trova gia' pronto.
$wcsDir = Join-Path $env:LOCALAPPDATA 'electron-builder\Cache\winCodeSign\winCodeSign-2.6.0'
if (-not (Test-Path (Join-Path $wcsDir 'rcedit-x64.exe'))) {
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  New-Item -ItemType Directory -Force -Path $wcsDir | Out-Null
  $wcs7z = Join-Path $tools 'winCodeSign-2.6.0.7z'
  Invoke-WebRequest -Uri 'https://github.com/electron-userland/electron-builder-binaries/releases/download/winCodeSign-2.6.0/winCodeSign-2.6.0.7z' -OutFile $wcs7z -UseBasicParsing
  & (Join-Path $d 'node_modules\7zip-bin\win\x64\7za.exe') x -y -bd $wcs7z "-o$wcsDir" '-xr!darwin' | Out-Null
  Remove-Item $wcs7z -ErrorAction SilentlyContinue
  if (-not (Test-Path (Join-Path $wcsDir 'rcedit-x64.exe'))) { Pop-Location; throw 'Preparazione di winCodeSign non riuscita' }
}
$env:CSC_IDENTITY_AUTO_DISCOVERY = 'false'

Step 'Creo l''installatore'
& (Join-Path $d 'node_modules\.bin\electron-builder.cmd') --win nsis --publish never "-c.extraMetadata.version=$ver"
$code = $LASTEXITCODE
Pop-Location
if ($code -ne 0) { throw "Creazione dell'installatore non riuscita (codice $code)" }

$out = Join-Path $root 'uscita'
New-Item -ItemType Directory -Force -Path $out | Out-Null
$exe = Get-ChildItem "$d\dist\MedioPlayer-Setup-*.exe" | Sort-Object LastWriteTime -Descending | Select-Object -First 1
$dest = Join-Path $out "MedioPlayer-Setup-$ver.exe"
Copy-Item $exe.FullName $dest -Force
Write-Host ""
Write-Host "FATTO: $dest" -ForegroundColor Green
