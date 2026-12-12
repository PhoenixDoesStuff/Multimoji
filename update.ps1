<#
.SYNOPSIS
  Updates Multimoji from GitHub. The browser extension reloads itself within a minute.

.DESCRIPTION
  If this folder is a git clone, runs "git pull". Otherwise it compares the
  version on GitHub with the one here, and if GitHub's is newer, downloads the
  main branch and copies it over this folder.

.EXAMPLE
  .\update.ps1              # update now
  .\update.ps1 -Schedule    # also check every 6 hours, automatically
  .\update.ps1 -Unschedule  # stop the automatic checks
#>
param(
  [switch]$Schedule,
  [switch]$Unschedule
)

$ErrorActionPreference = 'Stop'
$Repo = 'PhoenixDoesStuff/Multimoji'
$Root = $PSScriptRoot
$TaskName = 'Multimoji updater'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

if ($Unschedule) {
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
  Write-Host 'Automatic Multimoji updates are off.'
  return
}

if ($Schedule) {
  $action = New-ScheduledTaskAction -Execute 'powershell.exe' `
    -Argument "-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$PSCommandPath`""
  $trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Hours 6)
  $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
  Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings `
    -Description 'Keeps the Multimoji browser extension up to date from GitHub.' -Force | Out-Null
  Write-Host 'Multimoji will now check GitHub for updates every 6 hours.'
}

function Get-LocalVersion {
  (Get-Content (Join-Path $Root 'manifest.json') -Raw | ConvertFrom-Json).version
}

$before = Get-LocalVersion

if (Test-Path (Join-Path $Root '.git')) {
  git -C $Root pull --ff-only --quiet
  if ($LASTEXITCODE -ne 0) { throw 'git pull failed. Do you have local changes in this folder?' }
} else {
  $remote = (Invoke-RestMethod "https://raw.githubusercontent.com/$Repo/main/manifest.json" -UseBasicParsing).version
  if ([version]$remote -le [version]$before) {
    Write-Host "Multimoji $before is up to date."
    return
  }
  $tmp = Join-Path ([IO.Path]::GetTempPath()) ("multimoji-update-" + [guid]::NewGuid())
  New-Item -ItemType Directory -Path $tmp | Out-Null
  try {
    $zip = Join-Path $tmp 'multimoji.zip'
    Invoke-WebRequest "https://codeload.github.com/$Repo/zip/refs/heads/main" -OutFile $zip -UseBasicParsing
    Expand-Archive $zip -DestinationPath (Join-Path $tmp 'x')
    $src = Get-ChildItem (Join-Path $tmp 'x') -Directory | Select-Object -First 1
    # Copy manifest.json last: the extension reloads when it sees a new version there.
    Get-ChildItem $src.FullName -Force | Where-Object Name -ne 'manifest.json' |
      Copy-Item -Destination $Root -Recurse -Force
    Copy-Item (Join-Path $src.FullName 'manifest.json') $Root -Force
  } finally {
    Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
  }
}

$after = Get-LocalVersion
if ($after -ne $before) {
  Write-Host "Updated Multimoji $before -> $after. The extension reloads itself within a minute."
} else {
  Write-Host "Multimoji $after is up to date."
}
