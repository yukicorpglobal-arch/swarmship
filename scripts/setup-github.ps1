<#
.SYNOPSIS
  Interactive helper to configure local Git identity, verify no secrets are staged,
  create the initial commit, and push SwarmShip to your GitHub repository.
#>
param(
  [string]$GitUserName = "",
  [string]$GitUserEmail = "",
  [string]$RemoteUrl = ""
)

$ErrorActionPreference = "Stop"

Write-Host "=== SwarmShip GitHub Setup Helper ===" -ForegroundColor Cyan

if (-not (Test-Path ".git")) {
  git init -b main
  if ($LASTEXITCODE -ne 0) { throw "git init failed" }
}

if ([string]::IsNullOrWhiteSpace($GitUserName)) {
  $GitUserName = Read-Host "GitHub / Git user.name (es. swarmship-dev)"
}
if ([string]::IsNullOrWhiteSpace($GitUserEmail)) {
  $GitUserEmail = Read-Host "Email dedicata del progetto (es. swarmship.dev@gmail.com)"
}
if ([string]::IsNullOrWhiteSpace($RemoteUrl)) {
  $RemoteUrl = Read-Host "URL repository GitHub (es. https://github.com/USER/swarmship.git)"
}

if ([string]::IsNullOrWhiteSpace($GitUserName) -or [string]::IsNullOrWhiteSpace($GitUserEmail) -or [string]::IsNullOrWhiteSpace($RemoteUrl)) {
  throw "Tutti e tre i parametri (name, email, remote URL) sono obbligatori."
}

git config --local user.name $GitUserName
git config --local user.email $GitUserEmail

git add -A

# Security guard: refuse to commit .env, keypair files, or private key patterns
$stagedFiles = git diff --cached --name-only
foreach ($file in $stagedFiles) {
  if ($file -eq ".env" -or ($file -like ".env.*" -and $file -ne ".env.example") -or $file -like "*.key" -or $file -like "*.pem" -or $file -like "*keypair*.json") {
    git reset | Out-Null
    throw "BLOCCATO: file sensibile rilevato in staging: $file"
  }
}

$remotes = @(git remote)
if ($remotes -contains "origin") {
  git remote set-url origin $RemoteUrl
} else {
  git remote add origin $RemoteUrl
}

$hasCommit = Test-Path ".git/refs/heads/main"
if (-not $hasCommit) {
  $prevPref = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  $null = git rev-parse --verify HEAD 2>&1
  if ($LASTEXITCODE -eq 0) { $hasCommit = $true }
  $ErrorActionPreference = $prevPref
}

if (-not $hasCommit) {
  git commit -m "feat: initial SwarmShip 6-agent colony (70/30 fee share, dry-run safe)"
  if ($LASTEXITCODE -ne 0) { throw "git commit failed" }
} else {
  Write-Host "Commit iniziale gia presente; controllo modifiche da committare..." -ForegroundColor Yellow
  if (-not [string]::IsNullOrWhiteSpace($stagedFiles)) {
    git commit -m "chore: update SwarmShip repository"
    if ($LASTEXITCODE -ne 0) { throw "git commit failed" }
  }
}

Write-Host "Push su origin main..." -ForegroundColor Green
git push -u origin main
if ($LASTEXITCODE -ne 0) {
  Write-Host "Push fallito: verifica l'autenticazione GitHub (gh auth login o Personal Access Token) e rilancia 'git push -u origin main'." -ForegroundColor Yellow
  exit 1
}

Write-Host "Fatto! SwarmShip e online su $RemoteUrl" -ForegroundColor Cyan
