#!/usr/bin/env bash
# What: Start/stop the local Next dev server for CI steps, and prove which server is answering.
# Why: A dev server left over from an earlier step kept port 3000, so later steps silently tested
#      the wrong configuration (flags on instead of off; real catalog instead of synthetic).
# Usage: scripts/ci/server.sh stop
#        scripts/ci/server.sh start <log-file> <jq-like grep pattern expected in /api/health or /api/flags>
set -euo pipefail
stop() {
  pkill -f "next dev" 2>/dev/null || true
  pkill -f "next-server" 2>/dev/null || true
  pkill -f "next-run.mjs" 2>/dev/null || true
  for _ in $(seq 1 30); do
    curl -sf http://localhost:3000/api/health > /dev/null 2>&1 || return 0
    sleep 1
  done
  echo "A server is still answering on :3000 after stop" >&2
  exit 1
}
case "${1:-}" in
  stop) stop ;;
  start)
    stop
    log="${2:?log file}"; expect_health="${3:-}"; expect_flags="${4:-}"
    nohup npm run dev > "$log" 2>&1 &
    for _ in $(seq 1 90); do curl -sf http://localhost:3000/api/health > /dev/null 2>&1 && break; sleep 1; done
    health=$(curl -sf http://localhost:3000/api/health); flags=$(curl -sf http://localhost:3000/api/flags)
    echo "health: $health"; echo "flags:  $flags"
    if [ -n "$expect_health" ] && ! grep -q -- "$expect_health" <<<"$health"; then echo "Unexpected server (health lacks $expect_health)" >&2; exit 1; fi
    if [ -n "$expect_flags" ] && ! grep -q -- "$expect_flags" <<<"$flags"; then echo "Unexpected server (flags lack $expect_flags)" >&2; exit 1; fi
    ;;
  *) echo "usage: $0 start|stop" >&2; exit 2 ;;
esac
