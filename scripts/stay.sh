#!/bin/bash
# ===== stay.sh <seconds> <command…> — runs a command, waits, and runs it again, for as long as the Mac is up =====
# The two safety checks (scripts/watchdog.sh, scripts/edgecheck.mjs) used to be started afresh by launchd for each run. On a
# Mac short of memory launchd holds such timed starts back ("pended nondemand spawn = interval" in `launchctl print`): on the
# night of 2026-12-12 both stopped, and nothing would have restarted a server that hung. A job that is already running needs
# no start, so launchd now starts this once, and again only if it ends. Each run is the script as it is on disk at that
# moment, so an update needs no reinstall. A run that fails or is slow never ends the loop: the next one comes a second
# after a slow one, and on the beat after any other.
set -u
case "${1:-}" in ''|0|*[!0-9]*) echo "usage: stay.sh <seconds> <command…>" >&2; exit 64;; esac
EVERY=$1; shift
[ $# -gt 0 ] || { echo "usage: stay.sh <seconds> <command…>" >&2; exit 64; }
while :; do
  T0=$SECONDS
  "$@"
  LEFT=$((EVERY - (SECONDS - T0)))
  [ "$LEFT" -gt 0 ] || LEFT=1
  sleep "$LEFT"
done
