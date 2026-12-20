#!/usr/bin/env bash
# One-time setup for the investor demo on a new Mac (Linux works too).
# Checks Node.js and Ollama, installs packages, builds the app and downloads a local model sized to this computer.
# Safe to run again: every step skips what is already done. It never touches a real books folder.
#
#   ./scripts/demo/setup.sh              pick the model from this computer's memory
#   ./scripts/demo/setup.sh qwen2.5:14b  use this model instead
set -euo pipefail

cd "$(dirname "$0")/../.."
MODEL="${1:-}"
NEED_NODE_MAJOR=24
NEED_NODE_MINOR=2

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
fail() { printf '\n\033[31m%s\033[0m\n' "$*" >&2; exit 1; }
has() { command -v "$1" >/dev/null 2>&1; }

ask_yes() {
  local answer
  read -r -p "$1 [y/N] " answer || true
  [[ "$answer" =~ ^[Yy] ]]
}

node_ok() {
  has node || return 1
  local v major minor
  v="$(node -p 'process.versions.node')"
  major="${v%%.*}"
  minor="$(echo "$v" | cut -d. -f2)"
  ((major > NEED_NODE_MAJOR || (major == NEED_NODE_MAJOR && minor >= NEED_NODE_MINOR)))
}

check_node() {
  say "1/4  Node.js"
  if node_ok; then
    echo "Node $(node -v) is fine."
    return
  fi
  if has brew && ask_yes "Node.js ${NEED_NODE_MAJOR}.${NEED_NODE_MINOR} or later is needed. Install it with Homebrew now?"; then
    brew install node
    node_ok || fail "Node is still older than ${NEED_NODE_MAJOR}.${NEED_NODE_MINOR}. Run 'brew upgrade node', then run this again."
  else
    fail "Install Node.js ${NEED_NODE_MAJOR}.${NEED_NODE_MINOR} or later from https://nodejs.org (the 'Current' download), then run this again."
  fi
}

build_app() {
  say "2/4  Packages and build (a few minutes the first time)"
  npm ci --no-audit --no-fund
  npm run build
}

# Rough guide: a model needs about its download size in free memory, plus room for everything else.
pick_model() {
  [[ -n "$MODEL" ]] && return
  local gb=8
  if [[ "$(uname)" == "Darwin" ]]; then
    gb=$(($(sysctl -n hw.memsize) / 1073741824))
  elif [[ -r /proc/meminfo ]]; then
    gb=$(($(awk '/MemTotal/ {print $2}' /proc/meminfo) / 1048576))
  fi
  if ((gb >= 32)); then MODEL="qwen2.5:14b"
  elif ((gb >= 16)); then MODEL="qwen2.5:7b"
  else MODEL="qwen2.5:3b"
  fi
  echo "This computer has ${gb} GB of memory, so the model is ${MODEL}."
}

ollama_up() { curl -fsS --max-time 2 http://127.0.0.1:11434/api/version >/dev/null 2>&1; }

start_ollama() {
  ollama_up && return
  echo "Starting Ollama..."
  if [[ "$(uname)" == "Darwin" ]] && open -a Ollama 2>/dev/null; then :; else
    nohup ollama serve >/dev/null 2>&1 &
  fi
  for _ in $(seq 1 30); do ollama_up && return; sleep 1; done
  fail "Ollama didn't start. Open the Ollama app, then run this again."
}

setup_ollama() {
  say "3/4  Ollama (the local AI)"
  if ! has ollama; then
    if has brew && ask_yes "Ollama isn't installed. Install it with Homebrew now?"; then
      brew install --cask ollama || brew install ollama
    else
      fail "Install Ollama from https://ollama.com/download, open it once, then run this again."
    fi
  fi
  start_ollama
  pick_model
  if ollama list | awk 'NR > 1 {print $1}' | grep -qx "$MODEL"; then
    echo "$MODEL is already downloaded."
  else
    ollama pull "$MODEL"
  fi
  mkdir -p "$HOME/maslow-demo-data"
  echo "$MODEL" >"$HOME/maslow-demo-data/model.txt"
}

check_node
build_app
setup_ollama
say "4/4  Done"
echo "Start the demo with:  ./scripts/demo/start.sh"
