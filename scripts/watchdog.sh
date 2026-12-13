#!/bin/bash
# ===== watchdog.sh — keeps SendRH.com answering (owner, 2026-12-03: "Build the watchdog and fix automatically no need for the
# alert", then "instead put all that info logs in the admin section") =====
# It runs every minute: launchd (com.justsendit.watchdog; `scripts/watchdog.sh install` sets that up, `uninstall` removes it)
# keeps scripts/stay.sh running, which runs this. Each run asks the server's /healthz on 127.0.0.1, 15 seconds at most. Three failed checks in a row restart the server
# (launchctl kickstart -k); while it stays down, each later restart waits 5 minutes longer than the one before (30 at most),
# so a Mac that is out of memory is not made worse by a restart every minute. A server that is not loaded in launchd was
# stopped on purpose: it is left alone and nothing is logged.
#   data/watchdog.json   every run: the last check, the Mac's load, swap and free memory, the server process's state
#                        (U = waiting on the disk, which is how the 2026-12-02 outage looked) and the heaviest processes
#   data/watchdog.log    one JSON line per failed check, restart and recovery (the last 1,000 to 2,000 kept)
# The admin page reads both (GET /api/admin/watchdog, adminwatch.js). It alerts no one.
# Tests point it elsewhere: LAUNCHCTL (the installer's and the restart's), WATCHDOG_URL, WATCHDOG_DIR, WATCHDOG_SERVICE, WATCHDOG_RESTART (a command run instead of the
# kickstart), WATCHDOG_FAILS, WATCHDOG_GAP, WATCHDOG_TIMEOUT.
set -u
export PATH=/usr/bin:/bin:/usr/sbin:/sbin
ROOT=$(cd "$(dirname "$0")/.." && pwd)
LABEL=com.justsendit.watchdog
UIDN=$(id -u)
LAUNCHCTL=${LAUNCHCTL:-/bin/launchctl}

case "${1:-}" in
  install)
    PL="$HOME/Library/LaunchAgents/$LABEL.plist"
    cat > "$PL" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Label</key>
	<string>$LABEL</string>
	<key>ProgramArguments</key>
	<array>
		<string>/bin/bash</string>
		<string>$ROOT/scripts/stay.sh</string>
		<string>60</string>
		<string>/bin/bash</string>
		<string>$ROOT/scripts/watchdog.sh</string>
	</array>
	<key>WorkingDirectory</key>
	<string>$ROOT</string>
	<key>StartInterval</key>
	<integer>60</integer>
	<key>KeepAlive</key>
	<true/>
	<key>RunAtLoad</key>
	<true/>
	<key>StandardOutPath</key>
	<string>$HOME/Library/Logs/justsendit-watchdog.log</string>
	<key>StandardErrorPath</key>
	<string>$HOME/Library/Logs/justsendit-watchdog.log</string>
</dict>
</plist>
EOF
    "$LAUNCHCTL" bootout "gui/$UIDN/$LABEL" 2>/dev/null
    for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do "$LAUNCHCTL" print "gui/$UIDN/$LABEL" >/dev/null 2>&1 || break; sleep 0.5; done   # the one that was running has ended
    # started by hand too: on 2026-12-13 launchd held back even the first start of a job set to run at load
    "$LAUNCHCTL" bootstrap "gui/$UIDN" "$PL" && "$LAUNCHCTL" kickstart "gui/$UIDN/$LABEL" && echo "watchdog on: $PL (every 60 s)"
    exit $?;;
  uninstall)
    "$LAUNCHCTL" bootout "gui/$UIDN/$LABEL" 2>/dev/null
    rm -f "$HOME/Library/LaunchAgents/$LABEL.plist"
    echo "watchdog off"; exit 0;;
esac

SERVICE=${WATCHDOG_SERVICE:-gui/$UIDN/com.justsendit.server}
PORT_=$(sed -n 's/^PORT=\([0-9][0-9]*\)[[:space:]]*$/\1/p' "$ROOT/.env" 2>/dev/null | tail -n 1)
URL=${WATCHDOG_URL:-http://127.0.0.1:${PORT_:-8642}/healthz}
DIR=${WATCHDOG_DIR:-$ROOT/data}
FAILS_TO_RESTART=${WATCHDOG_FAILS:-3}
GAP=${WATCHDOG_GAP:-300}
GAP_MAX=1800
TIMEOUT=${WATCHDOG_TIMEOUT:-15}
J="$DIR/watchdog.json" LOG="$DIR/watchdog.log" ST="$DIR/.watchdog-state"
num() { case "${1:-}" in ''|*[!0-9]*) echo 0;; *) echo "$1";; esac; }
jnum() { case "${1:-}" in ''|*[!0-9.]*|*.*.*) echo null;; *) echo "$1";; esac; }
mkdir -p "$DIR" || exit 1
NOW=$(date +%s)

# stopped on purpose (not loaded in launchd): leave it be
LOADED=true
if [ -z "${WATCHDOG_RESTART:-}" ] && ! "$LAUNCHCTL" print "$SERVICE" >/dev/null 2>&1; then LOADED=false; fi

OUT=$(curl -s -o /dev/null -m "$TIMEOUT" -w '%{http_code} %{time_total}' "$URL" 2>/dev/null)
CODE=$((10#$(num "${OUT%% *}")))   # curl says 000 for no answer
MS=$(awk -v s="${OUT#* }" 'BEGIN { printf "%d", (s + 0) * 1000 }')

FAILS=0 SINCE=0 RESTARTS=0 LAST=0
[ -f "$ST" ] && read -r FAILS SINCE RESTARTS LAST < "$ST"
FAILS=$(num "$FAILS") SINCE=$(num "$SINCE") RESTARTS=$(num "$RESTARTS") LAST=$(num "$LAST")

# the Mac: load, swap, free memory; the server process; the heaviest processes (named by program and, for node and the
# like, by the script and the folder under the home directory it runs from)
LOAD=$(sysctl -n vm.loadavg 2>/dev/null | awk '{ print $2 "," $3 "," $4 }')
case "$LOAD" in *[0-9]*) case "$LOAD" in *[!0-9.,]*) LOAD=null;; *) LOAD="[$LOAD]";; esac;; *) LOAD=null;; esac
SWAP=$(sysctl -n vm.swapusage 2>/dev/null | awk '{ for (i = 1; i <= NF; i++) { if ($i == "total") t = $(i + 2); if ($i == "used") u = $(i + 2) } sub(/M/, "", t); sub(/M/, "", u); printf "%d %d", t, u }')
FREE=$(memory_pressure -Q 2>/dev/null | awk -F': ' '/free percentage/ { sub(/%/, "", $2); print $2 + 0 }')
PID=$("$LAUNCHCTL" print "$SERVICE" 2>/dev/null | awk '$1 == "pid" && $2 == "=" { print $3; exit }')
SERVER=null
if [ -n "$PID" ] && [ "$(num "$PID")" != 0 ]; then
  read -r PSTAT PRSS <<< "$(ps -o stat=,rss= -p "$PID" 2>/dev/null)"
  [ -n "${PSTAT:-}" ] && SERVER="{\"pid\":$PID,\"stat\":\"$(printf '%s' "$PSTAT" | tr -cd 'A-Za-z+<>')\",\"rssKB\":$(num "$PRSS")}"
fi
heaviest() {
  ps -Ao pid=,rss=,comm= 2>/dev/null | sort -k2,2nr | head -n 6 | while read -r p r c; do   # sort, not ps -m: on Linux -m lists threads
    local n=${c##*/} a d= w
    a=$(ps -o args= -p "$p" 2>/dev/null)
    case "$n" in
      node|python*|ruby|bash|sh|zsh|java)
        w=$(printf '%s\n' "$a" | awk '{ for (i = 2; i <= NF; i++) if (substr($i, 1, 1) != "-") { print $i; exit } }')
        n="$n ${w##*/}"
        case "$w" in "$HOME"/*) d=${w#"$HOME"/}; d=${d%%/*};; esac;;
    esac
    case "$a" in *--headless*) n="$n (headless)";; esac
    printf '{"pid":%d,"rssKB":%d,"name":"%s","dir":"%s"},' "$(num "$p")" "$(num "$r")" "$(printf '%s' "$n" | tr -cd 'A-Za-z0-9 ._()@:+-' | cut -c1-60)" "$(printf '%s' "$d" | tr -cd 'A-Za-z0-9 ._@:+-' | cut -c1-40)"
  done
}
TOP=$(heaviest)
TOP="[${TOP%,}]"
SNAP="\"load\":$LOAD,\"cpus\":$(jnum "$(sysctl -n hw.ncpu 2>/dev/null)"),\"memBytes\":$(jnum "$(sysctl -n hw.memsize 2>/dev/null)"),\"swapUsedMB\":$(jnum "${SWAP#* }"),\"swapTotalMB\":$(jnum "${SWAP% *}"),\"freePct\":$(jnum "$FREE"),\"server\":$SERVER,\"top\":$TOP"
event() { printf '{"t":%s000,"kind":"%s","code":%d,"ms":%d,"fails":%d,"restarts":%d,"downS":%s,"note":"%s",%s}\n' "$NOW" "$1" "$CODE" "$MS" "$FAILS" "$RESTARTS" "$2" "$3" "$SNAP" >> "$LOG"; }

if [ "$LOADED" = false ]; then
  FAILS=0 SINCE=0 RESTARTS=0
elif [ "$CODE" = 200 ]; then
  [ "$FAILS" -gt 0 ] && event recovered $((NOW - SINCE)) "answering again"
  FAILS=0 SINCE=0 RESTARTS=0
else
  [ "$FAILS" = 0 ] && SINCE=$NOW
  FAILS=$((FAILS + 1))
  WAIT=$((GAP * RESTARTS)); [ "$WAIT" -gt "$GAP_MAX" ] && WAIT=$GAP_MAX
  event fail $((NOW - SINCE)) "$([ "$CODE" = 0 ] && echo "no answer in ${TIMEOUT} s" || echo "answered $CODE")"
  if [ "$FAILS" -ge "$FAILS_TO_RESTART" ] && [ $((NOW - LAST)) -ge "$WAIT" ]; then
    if [ -n "${WATCHDOG_RESTART:-}" ]; then sh -c "$WATCHDOG_RESTART"; RC=$?
    else "$LAUNCHCTL" kickstart -k "$SERVICE"; RC=$?; fi
    RESTARTS=$((RESTARTS + 1)) LAST=$NOW
    event restart $((NOW - SINCE)) "$([ "$RC" = 0 ] && echo "restarted after $FAILS failed checks" || echo "the restart failed (exit $RC)")"
  fi
fi
echo "$FAILS $SINCE $RESTARTS $LAST" > "$ST"
DOWN=null; [ "$SINCE" -gt 0 ] && DOWN="${SINCE}000"
LASTR=null; [ "$LAST" -gt 0 ] && LASTR="${LAST}000"
printf '{"at":%s000,"ok":%s,"stopped":%s,"code":%d,"ms":%d,"fails":%d,"failsToRestart":%d,"downSince":%s,"restarts":%d,"lastRestart":%s,"interval":60,%s}\n' \
  "$NOW" "$([ "$CODE" = 200 ] && echo true || echo false)" "$([ "$LOADED" = false ] && echo true || echo false)" "$CODE" "$MS" "$FAILS" "$FAILS_TO_RESTART" "$DOWN" "$RESTARTS" "$LASTR" "$SNAP" > "$J.tmp" && mv "$J.tmp" "$J"
if [ -f "$LOG" ] && [ "$(wc -l < "$LOG")" -gt 2000 ]; then tail -n 1000 "$LOG" > "$LOG.tmp" && mv "$LOG.tmp" "$LOG"; fi
exit 0
