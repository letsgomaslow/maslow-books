#!/usr/bin/env bash
# End-to-end test of the export against the local mock API. Usage: bash scripts/mercury-books-export/test/run.sh
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
EXPORT="$HERE/../export.ts"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/books-export-test.XXXXXX")"
fail=0
pass() { echo "  ✔ $1"; }
bad() { echo "  ✘ $1"; fail=1; }

start_mock() { # $1 = extra env assignment or empty
  rm -f "$WORK/port"
  env ${1:-} node "$HERE/mock-server.ts" "$WORK/port" & MOCK_PID=$!
  for _ in $(seq 50); do [ -s "$WORK/port" ] && break; sleep 0.1; done
  BASE="http://127.0.0.1:$(cat "$WORK/port")/api/v1"
}
stop_mock() { kill "$MOCK_PID" 2>/dev/null; wait "$MOCK_PID" 2>/dev/null; }
run_export() { MERCURY_API_TOKEN=test-token MERCURY_API_BASE="$BASE" node "$EXPORT" "$@" > "$WORK/log" 2>&1; }
json() { node -e "const m=JSON.parse(require('fs').readFileSync('$1','utf8')); console.log(JSON.stringify($2))"; }

echo "1. Full export"
start_mock
run_export --out "$WORK/a" && pass "exit 0" || { bad "exit $?"; cat "$WORK/log"; }
grep -q 'Checks: PASSED' "$WORK/log" && pass "checks passed" || bad "checks not passed"
[ "$(json "$WORK/a/manifest.json" 'm.counts["journal-entries"]')" = 8 ] && pass "8 journal entries across pages" || bad "journal entry count"
[ "$(json "$WORK/a/manifest.json" 'm.counts.ledgers')" = 7 ] && pass "7 ledgers across pages" || bad "ledger count"
[ "$(json "$WORK/a/manifest.json" 'm.range.start')" = '"2026-09-01"' ] && pass "start date auto-detected" || bad "start date"
grep -q 'retry 1/' "$WORK/log" && pass "429 retried" || bad "no retry seen"
grep -q 'Transfers Between Accounts: 100' "$WORK/a/verify-report.md" && grep -q 'Uncategorized Cash Outflow: 7' "$WORK/a/verify-report.md" && pass "quality findings list clearing + uncategorized" || bad "quality findings"
[ "$(wc -l < "$WORK/a/labels.jsonl" | tr -d ' ')" = 2 ] && pass "labels written with placeholder policy (2 reviewed)" || bad "labels count"
grep -q '| Every posted bank transaction has its journal entry in the export | ✅ pass' "$WORK/a/verify-report.md" && pass "transaction-link check ran and passed" || bad "transaction-link check skipped or failed"
REQ1=$(json "$WORK/a/manifest.json" 'm.requests')

echo "1b. Verify catches a missing month"
cp -R "$WORK/a" "$WORK/broken" && rm "$WORK/broken/journal-entries/2026-10.jsonl"
node "$HERE/../verify.ts" "$WORK/broken" > "$WORK/vlog" 2>&1; code=$?
[ "$code" = 2 ] && pass "verify exits 2" || bad "verify exit $code"
grep -q '✘ Ledger tie-out' "$WORK/vlog" && pass "tie-out flags missing activity" || bad "tie-out did not fail"
grep -q '✘ Every posted bank transaction' "$WORK/vlog" && pass "orphan transactions flagged" || bad "orphans not flagged"

echo "2. Resume without --force"
run_export --out "$WORK/a" --start 2026-09-01 && pass "exit 0" || bad "exit $?"
REQ2=$(json "$WORK/a/manifest.json" 'm.requests')
[ "$REQ2" -lt "$REQ1" ] && pass "fewer requests on resume ($REQ2 < $REQ1)" || bad "resume refetched ($REQ2 vs $REQ1)"
[ "$(json "$WORK/a/manifest.json" 'm.counts["journal-entries"]')" = 8 ] && pass "counts preserved" || bad "counts on resume"
NONGET=$(curl -s "http://127.0.0.1:$(cat "$WORK/port")/__stats" | node -e "process.stdin.on('data',d=>console.log(JSON.parse(d).nonGet))")
[ "$NONGET" = 0 ] && pass "no non-GET requests" || bad "non-GET requests: $NONGET"
stop_mock

echo "3. Expand fallback"
start_mock MOCK_REJECT_FULL_EXPAND=1
run_export --out "$WORK/b" && pass "exit 0" || { bad "exit $?"; cat "$WORK/log"; }
json "$WORK/b/manifest.json" 'm.notes.journalEntryExpand' | grep -qv transfer && pass "fell back to a smaller expand set" || bad "fallback not recorded"
stop_mock

echo "4. Guards"
MERCURY_API_TOKEN=x MERCURY_API_BASE=https://evil.example.com/api/v1 node "$EXPORT" --out "$WORK/c" > "$WORK/log" 2>&1
grep -q 'Refusing to send the token' "$WORK/log" && pass "refuses non-Mercury base URL" || bad "base URL guard"
env -u MERCURY_API_TOKEN node "$EXPORT" --out "$WORK/c" > "$WORK/log" 2>&1
grep -q 'MERCURY_API_TOKEN is not set' "$WORK/log" && pass "explains missing token" || bad "missing-token message"

rm -rf "$WORK"
[ "$fail" = 0 ] && echo "ALL PASSED" || { echo "FAILURES"; exit 1; }
