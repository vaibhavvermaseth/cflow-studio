# ==============================================================================
# CFlow Studio - One-Command Windows Setup Script
# Installs Git, Python 3.12, and Node.js LTS (if missing), updates User PATH,
# clones/updates the repo, installs packages, and starts the local app.
# Works safely in Windows PowerShell 5.1 and PowerShell 7 (including when the
# Microsoft Store "python.exe" stub exists).
# ==============================================================================

$ErrorActionPreference = "Continue"

Write-Host ""
Write-Host "=== CFlow Studio Automatic Windows Setup ===" -ForegroundColor Cyan
Write-Host "Installing any missing tools (Git, Python 3.12, Node.js LTS)," -ForegroundColor Gray
Write-Host "updating User PATH, cloning CFlow Studio, and starting the app." -ForegroundColor Gray
Write-Host ""

function Refresh-SessionPath {
    $machine = [System.Environment]::GetEnvironmentVariable("Path", "Machine")
    $user    = [System.Environment]::GetEnvironmentVariable("Path", "User")
    $env:Path = "$machine;$user"
}

function Add-ToUserPath {
    param([string]$Dir)
    if (-not $Dir -or -not (Test-Path $Dir)) { return }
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

function Get-CmdVersion {
    param([string]$Exe, [string[]]$ArgsList)
    try {
        if (-not (Has-Cmd $Exe)) { return "" }
        $cmd = Get-Command $Exe -ErrorAction SilentlyContinue
        # Skip the fake Microsoft Store WindowsApps alias for python/python3
        if ($cmd.Source -and ($cmd.Source -match "WindowsApps\\python")) { return "" }
        $out = & $Exe @ArgsList 2>&1 | Out-String
        if ($LASTEXITCODE -ne 0) { return "" }
        $first = ($out -split "`r?`n" | Where-Object { $_.Trim() -ne "" } | Select-Object -First 1)
        if ($first) { return $first.Trim() }
        return ""
    } catch {
        return ""
    }
}

function Install-WithWinget {
    param([string]$Id, [string]$Label, [string]$FallbackUrl)
    if (-not (Has-Cmd "winget")) {
        Write-Host "[!] winget is not available on this Windows PC." -ForegroundColor Yellow
        Write-Host "    Please install $Label from: $FallbackUrl" -ForegroundColor Yellow
        return $false
    }
    Write-Host "[*] Installing $Label ($Id)..." -ForegroundColor Cyan
    & winget install -e --id $Id --accept-source-agreements --accept-package-agreements
    Refresh-SessionPath
    return $true
}

# 1) Git
$gitVer = Get-CmdVersion "git" @("--version")
if ($gitVer) {
    Write-Host "[OK] Git found: $gitVer" -ForegroundColor Green
} else {
    Install-WithWinget "Git.Git" "Git for Windows" "https://git-scm.com/download/win" | Out-Null
    Add-ToUserPath "C:\Program Files\Git\cmd"
}

# 2) Python 3.12 (ignores the fake Microsoft Store WindowsApps stub!)
$pyVer = Get-CmdVersion "python" @("--version")
if (-not ($pyVer -match "Python 3\.")) {
    $pyVer = Get-CmdVersion "py" @("-3", "--version")
}
if ($pyVer -match "Python 3\.") {
    Write-Host "[OK] Python found: $pyVer" -ForegroundColor Green
} else {
    Install-WithWinget "Python.Python.3.12" "Python 3.12" "https://www.python.org/downloads/" | Out-Null
    $pyDirs = @(
        "$env:LOCALAPPDATA\Programs\Python\Python312",
        "$env:LOCALAPPDATA\Programs\Python\Python312\Scripts",
        "$env:LOCALAPPDATA\Programs\Python\Python313",
        "$env:LOCALAPPDATA\Programs\Python\Python313\Scripts",
        "$env:LOCALAPPDATA\Programs\Python\Python311",
        "$env:LOCALAPPDATA\Programs\Python\Python311\Scripts"
    )
    foreach ($d in $pyDirs) { Add-ToUserPath $d }
}

# 3) Node.js LTS (includes npm)
$nodeVer = Get-CmdVersion "node" @("-v")
$npmVer  = Get-CmdVersion "npm.cmd" @("-v")
if ($nodeVer -and $npmVer) {
    Write-Host "[OK] Node.js found: $nodeVer | npm: $npmVer" -ForegroundColor Green
} else {
    Install-WithWinget "OpenJS.NodeJS.LTS" "Node.js LTS (includes npm)" "https://nodejs.org/" | Out-Null
    Add-ToUserPath "C:\Program Files\nodejs"
}

# Final verification after PATH refresh
Refresh-SessionPath
$gitVer  = Get-CmdVersion "git" @("--version")
$pyVer   = Get-CmdVersion "python" @("--version")
if (-not $pyVer) { $pyVer = Get-CmdVersion "py" @("-3", "--version") }
$nodeVer = Get-CmdVersion "node" @("-v")
$npmVer  = Get-CmdVersion "npm.cmd" @("-v")

Write-Host ""
Write-Host "--- Verification Summary ---" -ForegroundColor Cyan
if ($gitVer)  { Write-Host "  git    : $gitVer"  -ForegroundColor Green } else { Write-Host "  git    : MISSING -> https://git-scm.com/download/win" -ForegroundColor Red }
if ($pyVer)   { Write-Host "  python : $pyVer"   -ForegroundColor Green } else { Write-Host "  python : MISSING -> https://www.python.org/downloads/ (check Add python.exe to PATH)" -ForegroundColor Red }
if ($nodeVer) { Write-Host "  node   : $nodeVer" -ForegroundColor Green } else { Write-Host "  node   : MISSING -> https://nodejs.org/" -ForegroundColor Red }
if ($npmVer)  { Write-Host "  npm    : $npmVer"  -ForegroundColor Green } else { Write-Host "  npm    : MISSING -> https://nodejs.org/" -ForegroundColor Red }

if (-not $gitVer -or -not $nodeVer -or -not $npmVer) {
    Write-Host ""
    Write-Host "[!] Close this window, open a NEW PowerShell window, and run this script again." -ForegroundColor Yellow
    Write-Host "    (New installs sometimes need a fresh PowerShell window to finish registering PATH.)" -ForegroundColor Gray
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
    & git pull --ff-only origin main
} else {
    Write-Host "[*] Cloning CFlow Studio into $repoDir..." -ForegroundColor Cyan
    & git clone https://github.com/vaibhavvermaseth/cflow-studio.git $repoDir
    if ($LASTEXITCODE -ne 0) {
        Write-Host "[!] git clone failed. Check your internet connection and retry." -ForegroundColor Red
        exit 1
    }
    Set-Location $repoDir
}

# 5) Install npm dependencies
Write-Host "[*] Installing project dependencies (npm.cmd install)..." -ForegroundColor Cyan
& npm.cmd install
if ($LASTEXITCODE -ne 0) {
    Write-Host "[!] npm install failed. Check the error above." -ForegroundColor Red
    exit 1
}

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
    Write-Host "[*] Once you see Local: http://localhost:5173/ open it in your browser." -ForegroundColor Cyan
    & npm.cmd start
}
