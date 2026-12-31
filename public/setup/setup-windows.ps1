# ==============================================================================
# CFlow Studio — One-Command Windows Setup Script
# Installs Git, Python 3.12, and Node.js LTS (if missing), fixes PATH
# automatically, clones/updates the repo, installs packages, and starts the app.
# Run in PowerShell:
#   powershell -ExecutionPolicy Bypass -File .\setup-windows.ps1
# ==============================================================================

$ErrorActionPreference = "Stop"

Write-Host ""
Write-Host "=== CFlow Studio Automatic Windows Setup ===" -ForegroundColor Cyan
Write-Host "This script installs missing tools (Git, Python 3.12, Node.js LTS)," -ForegroundColor Gray
Write-Host "updates your User PATH, clones CFlow Studio, and starts the local app." -ForegroundColor Gray
Write-Host ""

function Refresh-SessionPath {
    $machine = [System.Environment]::GetEnvironmentVariable("Path", "Machine")
    $user    = [System.Environment]::GetEnvironmentVariable("Path", "User")
    $env:Path = "$machine;$user"
}

function Add-ToUserPath {
    param([string]$Dir)
    if (-not (Test-Path $Dir)) { return }
    $current = [System.Environment]::GetEnvironmentVariable("Path", "User")
    if (-not $current) { $current = "" }
    $parts = $current -split ";" | Where-Object { $_ -ne "" }
    if ($parts -notcontains $Dir) {
        $newPath = ($parts + $Dir) -join ";"
        [System.Environment]::SetEnvironmentVariable("Path", $newPath, "User")
        Write-Host "  [+] Added to User PATH: $Dir" -ForegroundColor Green
    }
    Refresh-SessionPath
}

function Has-Cmd {
    param([string]$Name)
    return [bool](Get-Command $Name -ErrorAction SilentlyContinue)
}

function Install-WithWinget {
    param([string]$Id, [string]$Label)
    if (-not (Has-Cmd "winget")) {
        Write-Host "[!] winget is not available on this Windows version." -ForegroundColor Yellow
        Write-Host "    Install $Label manually from its official website, then re-run this script." -ForegroundColor Yellow
        throw "winget missing"
    }
    Write-Host "[*] Installing $Label ($Id)..." -ForegroundColor Cyan
    winget install -e --id $Id --accept-source-agreements --accept-package-agreements
    Refresh-SessionPath
}

# 1) Git
if (Has-Cmd "git") {
    Write-Host "[OK] Git found: $(git --version)" -ForegroundColor Green
} else {
    Install-WithWinget "Git.Git" "Git for Windows"
    Add-ToUserPath "C:\Program Files\Git\cmd"
}

# 2) Python 3.12
if ((Has-Cmd "python") -and ((python --version 2>&1) -match "Python 3\.")) {
    Write-Host "[OK] Python found: $(python --version)" -ForegroundColor Green
} else {
    Install-WithWinget "Python.Python.3.12" "Python 3.12"
    $pyDirs = @(
        "$env:LOCALAPPDATA\Programs\Python\Python312",
        "$env:LOCALAPPDATA\Programs\Python\Python312\Scripts",
        "$env:LOCALAPPDATA\Programs\Python\Python313",
        "$env:LOCALAPPDATA\Programs\Python\Python313\Scripts"
    )
    foreach ($d in $pyDirs) { Add-ToUserPath $d }
}

# 3) Node.js LTS (includes npm)
if ((Has-Cmd "node") -and (Has-Cmd "npm.cmd")) {
    Write-Host "[OK] Node.js found: $(node -v) | npm: $(npm.cmd -v)" -ForegroundColor Green
} else {
    Install-WithWinget "OpenJS.NodeJS.LTS" "Node.js LTS (includes npm)"
    Add-ToUserPath "C:\Program Files\nodejs"
}

# Re-check tools after PATH refresh
Refresh-SessionPath
Write-Host ""
Write-Host "--- Verifying Installed Tools ---" -ForegroundColor Cyan
if (Has-Cmd "git")       { Write-Host "  git    : $(git --version)" -ForegroundColor Green }       else { Write-Host "  git    : MISSING" -ForegroundColor Red }
if (Has-Cmd "python")    { Write-Host "  python : $(python --version)" -ForegroundColor Green }    else { Write-Host "  python : MISSING (reopen PowerShell after install)" -ForegroundColor Red }
if (Has-Cmd "node")      { Write-Host "  node   : $(node -v)" -ForegroundColor Green }             else { Write-Host "  node   : MISSING (reopen PowerShell after install)" -ForegroundColor Red }
if (Has-Cmd "npm.cmd")   { Write-Host "  npm    : $(npm.cmd -v)" -ForegroundColor Green }          else { Write-Host "  npm    : MISSING (reopen PowerShell after install)" -ForegroundColor Red }

if (-not (Has-Cmd "git") -or -not (Has-Cmd "node") -or -not (Has-Cmd "npm.cmd")) {
    Write-Host ""
    Write-Host "[!] Please close this window, open a NEW PowerShell window, and run this script again." -ForegroundColor Yellow
    exit 1
}

# 4) Clone or update CFlow Studio
$docsDir = [Environment]::GetFolderPath("MyDocuments")
if (-not $docsDir) { $docsDir = "$env:USERPROFILE\Documents" }
$repoDir = Join-Path $docsDir "cflow-studio"

Write-Host ""
if (Test-Path (Join-Path $repoDir "package.json")) {
    Write-Host "[*] Updating existing CFlow Studio in $repoDir..." -ForegroundColor Cyan
    Set-Location $repoDir
    git pull --ff-only origin main
} else {
    Write-Host "[*] Cloning CFlow Studio into $repoDir..." -ForegroundColor Cyan
    git clone https://github.com/vaibhavvermaseth/cflow-studio.git $repoDir
    Set-Location $repoDir
}

# 5) Install npm dependencies
Write-Host "[*] Installing project dependencies (npm.cmd install)..." -ForegroundColor Cyan
npm.cmd install

Write-Host ""
Write-Host "=====================================================" -ForegroundColor Green
Write-Host " CFlow Studio is ready!" -ForegroundColor Green
Write-Host " Folder : $repoDir" -ForegroundColor Gray
Write-Host " Open   : http://localhost:5173" -ForegroundColor Cyan
Write-Host "=====================================================" -ForegroundColor Green
Write-Host ""
Write-Host "Tip: For native GCC/G++/GDB on Windows, optionally run: wsl --install" -ForegroundColor Gray
Write-Host ""

$launch = Read-Host "Start CFlow Studio now? (Y/n)"
if ($launch -eq "" -or $launch -match "^[Yy]") {
    Write-Host "[*] Starting bridge + dev server (keep this window open)..." -ForegroundColor Cyan
    Start-Process "http://localhost:5173"
    npm.cmd start
}
