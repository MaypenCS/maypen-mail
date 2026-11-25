# Maypen Mail: publish to GitHub (MaypenCS/maypen-mail) and create the v1.0.1 release.
# Needs: Git (git-scm.com) and GitHub CLI (cli.github.com). Run in PowerShell from this folder:
#   powershell -ExecutionPolicy Bypass -File .\push-to-github.ps1
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
$Installer = Join-Path $env:USERPROFILE "Downloads\Maypen Mail Setup 1.0.1.exe"

foreach ($tool in "git", "gh") {
  if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) { throw "$tool is not installed. Install it, reopen PowerShell, and run this again." }
}
gh auth status 2>$null; if ($LASTEXITCODE -ne 0) { gh auth login --web }

if (-not (Test-Path .git)) {
  git init -b main | Out-Null
  if (-not (git config user.name))  { git config user.name  "MaypenCS" }
  if (-not (git config user.email)) { git config user.email "admin@maypencs.net" }
  git add -A
  git commit -m "Maypen Mail v1.0.1: secure email client for Windows 11" | Out-Null
}

# Public repo (change --public to --private if you want to keep it to yourself for now)
gh repo create MaypenCS/maypen-mail --public --source . --push `
  --description "Secure email for Windows 11 that spots phishing before you click. Maypen Shield threat scanning, tracker blocking, IMAP/SMTP. By Maypen Cybersecurity."
gh repo edit MaypenCS/maypen-mail --add-topic cybersecurity --add-topic email-client --add-topic phishing-detection --add-topic electron --add-topic windows --add-topic infosec

if (Test-Path $Installer) {
  Copy-Item $Installer "$env:TEMP\MaypenMail-Setup-1.0.1.exe" -Force
  gh release create v1.0.1 "$env:TEMP\MaypenMail-Setup-1.0.1.exe" --repo MaypenCS/maypen-mail --title "Maypen Mail v1.0.1" --notes-file RELEASE_NOTES.md
} else {
  Write-Warning "Installer not found at $Installer. Repo pushed; add the release later with gh release create."
}
Write-Host "`nDone: https://github.com/MaypenCS/maypen-mail" -ForegroundColor Green
Write-Host "Download link for your post: https://github.com/MaypenCS/maypen-mail/releases/latest" -ForegroundColor Green
