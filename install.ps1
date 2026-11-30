$ErrorActionPreference = 'Stop'

$repo = 'vishvaisadev123/agent-battery-saver-skill'
$asset = 'agent-battery-saver-skill.zip'
$url = "https://github.com/$repo/releases/latest/download/$asset"
$dest = if ($env:PROMPT_ROUTER_SKILLS_DIR) { $env:PROMPT_ROUTER_SKILLS_DIR } elseif ($env:OPENCODE_SKILLS_DIR) { $env:OPENCODE_SKILLS_DIR } else { Join-Path $env:USERPROFILE '.config\opencode\skills' }
$tmp = Join-Path ([System.IO.Path]::GetTempPath()) ("agent-battery-saver-" + [guid]::NewGuid().ToString('N'))

New-Item -ItemType Directory -Force -Path $tmp | Out-Null
try {
  Write-Host 'Downloading Prompt Router skill...'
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
  Write-Host 'Works with any AI agent. Paste this into your agent prompt: Use Prompt Router (agent-battery-saver) before any model call: run route, report the estimate, use the gate forward payload, then finish with verified evidence. Never upload prompts, context, responses, or credentials.'
}
finally {
  if (Test-Path $tmp) {
    Remove-Item -Recurse -Force $tmp
  }
}
