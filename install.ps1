$ErrorActionPreference = 'Stop'

$repo = 'vishvaisadev123/agent-battery-saver-skill'
$asset = 'agent-battery-saver-skill.zip'
$url = "https://github.com/$repo/releases/latest/download/$asset"
$dest = Join-Path $env:USERPROFILE '.config\opencode\skills'
$tmp = Join-Path ([System.IO.Path]::GetTempPath()) ("agent-battery-saver-" + [guid]::NewGuid().ToString('N'))

New-Item -ItemType Directory -Force -Path $tmp | Out-Null
try {
  Write-Host 'Downloading Agent Battery Saver skill...'
  $archive = Join-Path $tmp $asset
  Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $archive
  Expand-Archive -Force -LiteralPath $archive -DestinationPath $tmp

  $source = Join-Path $tmp 'agent-battery-saver'
  if (-not (Test-Path $source)) {
    throw 'Download did not contain agent-battery-saver/'
  }

  New-Item -ItemType Directory -Force -Path $dest | Out-Null
  $target = Join-Path $dest 'agent-battery-saver'
  if (Test-Path $target) {
    Remove-Item -Recurse -Force $target
  }
  Move-Item -Force $source $target

  Write-Host "Installed to $target"
  Write-Host 'Ask OpenCode: Use agent-battery-saver to route and gate this task before calling the model.'
}
finally {
  if (Test-Path $tmp) {
    Remove-Item -Recurse -Force $tmp
  }
}
