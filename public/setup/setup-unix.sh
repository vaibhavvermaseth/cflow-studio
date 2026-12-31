#!/usr/bin/env bash
# ==============================================================================
# CFlow Studio — One-Command macOS & Linux Setup Script
# Installs Git, Python 3, Node.js/npm, and C/C++ compilers (if missing),
# clones/updates CFlow Studio, installs packages, and starts the local app.
# ==============================================================================
set -euo pipefail

REPO_URL="https://github.com/vaibhavvermaseth/cflow-studio.git"
REPO_DIR="${HOME}/Documents/cflow-studio"

echo ""
echo "=== CFlow Studio Automatic Setup (macOS / Linux) ==="
echo ""

OS="$(uname -s)"
has_cmd() { command -v "$1" >/dev/null 2>&1; }

if [[ "$OS" == "Darwin" ]]; then
  if ! has_cmd brew; then
    echo "[!] Homebrew is required on macOS. Install it from https://brew.sh/ and re-run this script."
    exit 1
  fi
  echo "[*] Ensuring git, python, node, and gcc are installed via Homebrew..."
  has_cmd git || brew install git
  has_cmd python3 || brew install python
  has_cmd node || brew install node
  has_cmd gcc || brew install gcc
elif [[ "$OS" == "Linux" ]]; then
  if has_cmd apt; then
    echo "[*] Installing missing packages via APT..."
    sudo apt update
    sudo apt install -y git python3 gcc g++ gdb nodejs npm
  elif has_cmd dnf; then
    echo "[*] Installing missing packages via DNF..."
    sudo dnf install -y git python3 gcc gcc-c++ gdb nodejs npm
  elif has_cmd pacman; then
    echo "[*] Installing missing packages via pacman..."
    sudo pacman -S --needed git python gcc gdb nodejs npm
  else
    echo "[!] Unsupported package manager. Please install git, python3, gcc, g++, gdb, nodejs, and npm manually."
  fi
fi

echo ""
echo "--- Verifying Installed Tools ---"
has_cmd git     && echo "  git    : $(git --version)"     || echo "  git    : MISSING"
has_cmd python3 && echo "  python3: $(python3 --version)" || echo "  python3: MISSING"
has_cmd node    && echo "  node   : $(node -v)"           || echo "  node   : MISSING"
has_cmd npm     && echo "  npm    : $(npm -v)"            || echo "  npm    : MISSING"
has_cmd gcc     && echo "  gcc    : $(gcc --version | head -n 1)" || echo "  gcc    : optional (not found)"

mkdir -p "$(dirname "$REPO_DIR")"
echo ""
if [[ -f "$REPO_DIR/package.json" ]]; then
  echo "[*] Updating existing CFlow Studio in $REPO_DIR..."
  cd "$REPO_DIR"
  git pull --ff-only origin main
else
  echo "[*] Cloning CFlow Studio into $REPO_DIR..."
  git clone "$REPO_URL" "$REPO_DIR"
  cd "$REPO_DIR"
fi

echo "[*] Installing project dependencies (npm install)..."
npm install

echo ""
echo "====================================================="
echo " CFlow Studio is ready!"
echo " Folder : $REPO_DIR"
echo " Open   : http://localhost:5173"
echo "====================================================="
echo ""

read -r -p "Start CFlow Studio now? [Y/n] " LAUNCH || LAUNCH="Y"
if [[ -z "${LAUNCH}" || "${LAUNCH}" =~ ^[Yy]$ ]]; then
  exec npm start
fi
