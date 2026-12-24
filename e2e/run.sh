#!/bin/bash
# Robot run of the real Spokeshelf on a simulated iPhone (App Pipeline/PLAYBOOK-qa.md).
#   e2e/run.sh <path to the built .app> [output folder]
# Needs: Xcode, Maestro on PATH, python3 with Pillow.
set -uo pipefail
RUN_STARTED="$(date '+%Y-%m-%d %H:%M:%S')"  # the app log is read from here, however long the run takes
APP="$1"
OUT="${2:-e2e-out}"
HERE="$(cd "$(dirname "$0")" && pwd)"
BUNDLE=app.spokeshelf
BOOK="Harbour Lights"
# Nothing from an earlier run may be measured as if it were this one's.
rm -rf "$OUT"
mkdir -p "$OUT"
OUT="$(cd "$OUT" && pwd)"
touch "$OUT/.started"
export MAESTRO_CLI_NO_ANALYTICS=1
export MAESTRO_DISABLE_UPDATE_CHECK=true
export MAESTRO_CLI_ANALYSIS_NOTIFICATION_DISABLED=true
export MAESTRO_DRIVER_STARTUP_TIMEOUT=240000

# The newest iOS the Mac has, on a large ordinary iPhone.
UDID=$(xcrun simctl list devices available -j | python3 -c '
import json, re, sys
d = json.load(sys.stdin)["devices"]
best = None
for runtime, devs in d.items():
    m = re.search(r"iOS-(\d+)-(\d+)", runtime)
    if not m:
        continue
    ver = (int(m.group(1)), int(m.group(2)))
    for x in devs:
        n = x["name"]
        if not n.startswith("iPhone"):
            continue
        rank = (ver, "Pro Max" in n, "Pro" in n, n)
        if best is None or rank > best[0]:
            best = (rank, x["udid"], n, runtime)
if not best:
    sys.exit("no iPhone simulator on this Mac")
print(best[1])
print(best[2], best[3], file=sys.stderr)
')
test -n "$UDID" || exit 1
echo "Simulator: $UDID"
xcrun simctl shutdown "$UDID" 2>/dev/null || true
# A second try after the simulator itself died starts from a wiped phone, so flow 01 again meets a first run.
if [ "${E2E_ERASE:-0}" = 1 ]; then
  xcrun simctl erase "$UDID" || exit $?
  echo "Simulator wiped for the second try"
fi
PREFS="$HOME/Library/Developer/CoreSimulator/Devices/$UDID/data/Library/Preferences/com.apple.Preferences"
for K in KeyboardAutocorrection KeyboardCheckSpelling KeyboardPrediction KeyboardShowPredictionBar KeyboardInlinePredictions; do
  defaults write "$PREFS" "$K" -bool NO
done
xcrun simctl boot "$UDID" 2>/dev/null || true
xcrun simctl bootstatus "$UDID" -b | tail -2
# Upgrade run (APP-CHECKLIST 43ez, 43gp; added by App Pipeline tools/add_upgrade_run.py): with E2E_OLD_APP set, the
# version live on the store runs the flows before E2E_SWITCH_BEFORE, then the app under test is installed over it with
# its data kept, as an App Store update does; after the first flow on the new build every row the old version saved
# must be unchanged (check_kept_rows.py), and the rest of the flows run on the carried-over data.
OLD_APP="${E2E_OLD_APP:-}"
SWITCH_BEFORE="${E2E_SWITCH_BEFORE:-05-place-after-restart}"
KEPT_IGNORE="${E2E_KEPT_IGNORE:-}"
UPDATED=0; KEPT_CHECKED=0  # never taken from the caller's environment
plistof() { /usr/libexec/PlistBuddy -c "Print :$2" "$1/Info.plist" 2>/dev/null; }
# Copies every SQLite database of the app (with its journal, then folded in) into $1; fails when there is none.
app_dbs() {
  local DATA F X
  DATA="$(xcrun simctl get_app_container "$UDID" "$BUNDLE" data 2>/dev/null)" || return 1
  rm -rf "$1"; mkdir -p "$1"
  while read -r F; do
    [ -n "$F" ] || continue
    cp "$F" "$1/" || return 1
    for X in -wal -shm; do [ -f "$F$X" ] && cp "$F$X" "$1/"; done
  done < <(find "$DATA" \( -name '*.db' -o -name '*.sqlite' \) -type f 2>/dev/null)
  for F in "$1"/*.db "$1"/*.sqlite; do [ -f "$F" ] && sqlite3 "$F" "pragma wal_checkpoint(TRUNCATE);" >/dev/null 2>&1; done
  find "$1" -maxdepth 1 -type f \( -name '*.db' -o -name '*.sqlite' \) | grep -q .
}
kept_rows() {
  xcrun simctl terminate "$UDID" "$BUNDLE" >/dev/null 2>&1 || true
  sleep 2
  app_dbs "$OUT/db-after-update" || { echo "FAILED: the new build's database could not be copied"; return 1; }
  python3 "$HERE/check_kept_rows.py" "$OUT/db-before-update" "$OUT/db-after-update" --ignore "$KEPT_IGNORE"
}
if [ -n "$OLD_APP" ]; then
  test -d "$OLD_APP" || { echo "ROBOT RUN FAILED: no old app at $OLD_APP"; exit 1; }
  OLD_V="$(plistof "$OLD_APP" CFBundleShortVersionString)"; NEW_V="$(plistof "$APP" CFBundleShortVersionString)"
  for A in "$OLD_APP" "$APP"; do
    [ "$(plistof "$A" CFBundleIdentifier)" = "$BUNDLE" ] || { echo "ROBOT RUN FAILED: $A is not $BUNDLE"; exit 1; }
  done
  [ -n "$OLD_V" ] && [ -n "$NEW_V" ] && [ "$OLD_V" != "$NEW_V" ] ||
    { echo "ROBOT RUN FAILED: old app version '$OLD_V' and new '$NEW_V' must both be set and differ"; exit 1; }
  # The workflow names the live build's commit: the old app must have been built from exactly that.
  if [ -n "${E2E_OLD_COMMIT:-}" ] && [ "$(head -1 "$(dirname "$OLD_APP")/BUILT-FROM.txt" 2>/dev/null)" != "commit $E2E_OLD_COMMIT" ]; then
    echo "ROBOT RUN FAILED: the old app was not built from the live commit $E2E_OLD_COMMIT"; exit 1
  fi
  echo "UPGRADE RUN: old app $OLD_V ($(head -1 "$(dirname "$OLD_APP")/BUILT-FROM.txt" 2>/dev/null)) runs the flows before $SWITCH_BEFORE, then $NEW_V is installed over it"
  python3 "$HERE/check_kept_rows.py" --selftest || { echo "ROBOT RUN FAILED: check_kept_rows.py misjudged its samples"; exit 1; }
fi
xcrun simctl install "$UDID" "${OLD_APP:-$APP}" || exit 1
if [ -n "$OLD_APP" ]; then
  [ "$(plistof "$(xcrun simctl get_app_container "$UDID" "$BUNDLE" app)" CFBundleShortVersionString)" = "$OLD_V" ] ||
    { echo "ROBOT RUN FAILED: the old version is not the one installed"; exit 1; }
fi
NAME="$(basename "$APP" .app)"

container() { xcrun simctl get_app_container "$UDID" "$BUNDLE" data 2>/dev/null; }
# The app's own database, read directly: the screen saying something is not proof that anything was stored.
db() { local DATA; DATA="$(container)" || return 1; find "$DATA" -name spokeshelf.db -type f 2>/dev/null | head -1; }
sql() { local FILE; FILE="$(db)"; [ -n "$FILE" ] && sqlite3 -readonly "$FILE" "$1" 2>&1 | tr '\n' ';'; }
# check_rows <what> <expected output> <sql>
check_rows() {
  local GOT=""
  for _ in $(seq 1 10); do
    GOT="$(sql "$3")"
    if [ "$GOT" = "$2" ]; then echo "Database: $1 (ok: $GOT)"; return 0; fi
    sleep 2
  done
  echo "FAILED: the app's database $1: got '${GOT:-no database file}', needed '$2'."
  return 1
}
# The saved place in the one book, in seconds (empty if none).
place() { sql "select json_extract(json, '\$.at') from progress" | tr -d ';'; }

# A book as a person would copy it in: one folder, one 25-minute audio file (a quiet tone, so the player has real
# sound to play), straight into Spokeshelf's folder (On My iPhone > Spokeshelf). The app finds it at the next launch.
make_book() {
  local DATA DIR
  DATA="$(container)" || { echo "FAILED: no app container to copy the book into"; return 1; }
  DIR="$DATA/Documents/$BOOK"
  mkdir -p "$DIR"
  python3 - "$DIR/$BOOK.wav" <<'PY'
import math, struct, sys, wave
rate, secs = 8000, 1500  # 25 min: on a slow Mac the timer was set 296 s in; it runs 5 min, and flow 05b hears 5.5 more
with wave.open(sys.argv[1], "wb") as w:
    w.setnchannels(1); w.setsampwidth(2); w.setframerate(rate)
    one = b"".join(struct.pack("<h", int(1500 * math.sin(2 * math.pi * 220 * i / rate))) for i in range(rate))
    for _ in range(secs):
        w.writeframes(one)
PY
  ls -l "$DIR"
}

# The audiobook the robot chooses in Apple's Files window (flow 09), and the same as place() for that one book.
PICKED="Lantern Tide.m4b"
picked_place() { sql "select json_extract(json, '\$.at') from progress where json_extract(json, '\$.part') = (select id from track where file = '$PICKED')" | tr -d ';'; }
# What the Files app shows as "On My iPhone": the shared folder of its own storage provider. It is there once Files has run.
on_my_iphone() {
  local P G T
  for T in 1 2; do
    for P in "$HOME/Library/Developer/CoreSimulator/Devices/$UDID/data/Containers/Shared/AppGroup"/*/.com.apple.mobile_container_manager.metadata.plist; do
      G="$(/usr/libexec/PlistBuddy -c 'Print :MCMMetadataIdentifier' "$P" 2>/dev/null)"
      if [ "$G" = group.com.apple.FileProvider.LocalStorage ]; then
        mkdir -p "$(dirname "$P")/File Provider Storage" && echo "$(dirname "$P")/File Provider Storage"; return
      fi
    done
    [ $T = 1 ] && { xcrun simctl launch "$UDID" com.apple.DocumentsApp >/dev/null 2>&1; sleep 10; xcrun simctl terminate "$UDID" com.apple.DocumentsApp >/dev/null 2>&1; }
  done
  return 1
}

# The checkers judge hand-made samples first, including ones that must fail (APP-CHECKLIST 43ad).
python3 "$HERE/check_sleep.py" --selftest || { echo "ROBOT RUN FAILED: check_sleep.py misjudged its samples"; exit 1; }

# The flows, in order (APP-CHECKLIST 43ag): every one must exist and run, and a flow file not in this list fails.
FLOWS="01-first-run 02-book-found-and-play 03-sleep-timer-set 04-stopped-by-timer 05-place-after-restart 05b-rating-when-paused 06-pro-locked 07-delete-book 08-story 09-import-picker"
FAILED=0
# Every kind of file the app plays must be free to choose in the Files window. iOS itself is asked, with the lists read from the
# code (pickers.test.ts checks that they can be).
code_list() { sed -n "s/^export const $2 = \[\(.*\)\].*;\$/\1/p" "$HERE/../src/lib/$1" | tr -d "' "; }
PROBE="$(mktemp -d)/picker_types"
if xcrun --sdk iphonesimulator swiftc -target "$(uname -m)-apple-ios17.0-simulator" "$HERE/picker_types.swift" -o "$PROBE" 2> "$OUT/picker-types-build.txt"; then
  echo "==== what the Files window lets people choose ===="
  xcrun simctl spawn "$UDID" "$PROBE" "$(code_list importer.native.ts PICK_TYPES)" "$(code_list formats.ts PLAYABLE)" "$(code_list formats.ts UNPLAYABLE),$(code_list formats.ts PROTECTED)" \
    "$(python3 -c "import json, sys; print(','.join(json.load(open(sys.argv[1]))['expo']['ios']['infoPlist']['CFBundleDocumentTypes'][0]['LSItemContentTypes']))" "$HERE/../app.json")" 2>&1 ||
    { echo "FAILED: the Files window greys out audiobooks the app can play"; FAILED=1; }
else echo "FAILED: the check of the Files window could not be built"; head -5 "$OUT/picker-types-build.txt"; FAILED=1; fi
STOPPED_AT=""
for X in "$HERE"/flows/*.yaml; do
  case " $FLOWS " in *" $(basename "$X" .yaml) "*) ;; *) echo "FAILED: flow $(basename "$X") is not in the list in run.sh"; FAILED=1 ;; esac
done
for F in $FLOWS; do
  # Upgrade run: the first flow on the new build has run; everything the old version saved must still be there.
  if [ "${UPDATED:-0}" = 1 ] && [ "${KEPT_CHECKED:-0}" = 0 ]; then
    kept_rows || { FAILED=1; break; }
    KEPT_CHECKED=1
  fi
  if [ -n "$OLD_APP" ] && [ "$F" = "$SWITCH_BEFORE" ]; then
    echo "==== update: $NEW_V installed over $OLD_V, data kept ===="
    xcrun simctl terminate "$UDID" "$BUNDLE" >/dev/null 2>&1 || true
    sleep 2
    app_dbs "$OUT/db-before-update" || { echo "FAILED: the old version left no database"; FAILED=1; break; }
    xcrun simctl install "$UDID" "$APP" || { echo "FAILED: installing the new build over the old one"; FAILED=1; break; }
    NOW_V="$(plistof "$(xcrun simctl get_app_container "$UDID" "$BUNDLE" app)" CFBundleShortVersionString)"
    [ "$NOW_V" = "$NEW_V" ] || { echo "FAILED: the installed version is '$NOW_V', not the new $NEW_V"; FAILED=1; break; }
    echo "Installed now: $NOW_V"
    UPDATED=1
  fi
  FLOW="$HERE/flows/$F.yaml"
  echo "==== $F ===="
  if [ ! -f "$FLOW" ]; then echo "FAILED: flow $F.yaml is missing"; FAILED=1; continue; fi
  case "$F" in
    09-*)
      FILES="$(on_my_iphone)" && cp "$HERE/files/$PICKED" "$FILES/" ||
        { echo "FAILED: no On My iPhone folder in this simulator, so the Files window has nothing to show"; FAILED=1; continue; } ;;
  esac
  # The phone closes the app, not the robot: in run 51526080488 the robot's own "stop the app" at the start of 07 brought down
  # its helper on the phone, with the app fine on the screen (Cratebox saw the same). 03 and 04 need the app as it is.
  close_app() { case "$F" in 01-*|03-*|04-*) ;; *) xcrun simctl terminate "$UDID" "$BUNDLE" >/dev/null 2>&1; sleep 3 ;; esac; }
  close_app
  for TRY in 1 2 3; do
    maestro --device "$UDID" test "$FLOW" \
      --test-output-dir="$OUT/$F" --debug-output="$OUT/$F/debug" --flatten-debug-output \
      --format=JUNIT --output="$OUT/$F.xml" 2>&1 | tee "$OUT/$F.console"
    CODE=${PIPESTATUS[0]}  # the console is kept: a driver that never starts leaves its words only there
    # Maestro's own helper on the phone dying (the phone still up, "Device became unreachable") is the robot's fault,
    # not the app's: that one flow runs again, twice at most, and its last result counts (run 46105339373: flow 07 never started).
    if [ $CODE -ne 0 ] && [ $TRY -lt 3 ] && { grep -rqs -e "DeviceUnreachableException" -e "Device became unreachable" -e "IOSDriverTimeoutException" -e "iOS driver not ready in time" "$OUT/$F" "$OUT/$F.console" || python3 "$HERE/blank_view.py" "$OUT/$F"; } \
       && xcrun simctl list devices | grep "$UDID" | grep -q "(Booted)"; then
      echo "ROBOT DRIVER DIED during $F (the phone is still up): running $F once more; try $TRY kept in $F-driver-died-$TRY"
      mv "$OUT/$F" "$OUT/$F-driver-died-$TRY"; mv "$OUT/$F.xml" "$OUT/$F-driver-died-$TRY.xml" 2>/dev/null
      close_app; sleep 10
      continue
    fi
    break
  done
  if [ $CODE -ne 0 ]; then
    FAILED=1
    echo "FAILED: $F (exit $CODE)."
    # The simulated phone shutting itself down, or the robot's driver on it dying (connection refused), mid-flow is
    # the Mac's fault, not the app's (APP-CHECKLIST 43fl): exit 75 so the workflow may start once more from a
    # wiped phone. Every other failure stays a failure.
    if ! xcrun simctl list devices | grep "$UDID" | grep -q "(Booted)" ||
       { grep -rqs -e "DeviceUnreachableException" -e "Device became unreachable" -e "IOSDriverTimeoutException" -e "iOS driver not ready in time" "$OUT/$F" "$OUT/$F.console" || python3 "$HERE/blank_view.py" "$OUT/$F"; }; then
      echo "SIMULATOR DIED during $F: the phone or the robot's driver on it stopped answering, so this run proves nothing either way."
      exit 75
    fi
    xcrun simctl io "$UDID" screenshot "$OUT/$F-at-failure.png" >/dev/null 2>&1 || true
    python3 "$HERE/failure_report.py" "$OUT/$F" "$UDID" || true
    PID="$(pgrep -f "\.app/$NAME\$" | head -1)"
    if [ -n "$PID" ]; then
      sample "$PID" 3 -file "$OUT/$F-where-the-app-stood.txt" 2>&1 | tail -2 || true
    else
      echo "The app was not running when the flow failed."
    fi
    # Every later flow needs the book playing from 02 and the timer from 03.
    case "$F" in 01-*|02-*|03-*) break ;; esac
    continue
  fi
  # What the app really stored after each flow.
  case "$F" in
    01-*)
      check_rows "holds no books yet" "0|0;" "select (select count(*) from track), (select count(*) from progress)" || { FAILED=1; break; }
      make_book || { FAILED=1; break; } ;;
    02-*)
      check_rows "found the copied book's one file" "1|$BOOK/$BOOK.wav;" "select count(*), max(file) from track" || { FAILED=1; break; }
      # Playing: the saved place moves on its own (the app saves it every few seconds while playing).
      A="$(place)"; sleep 12; B="$(place)"
      echo "Saved place while playing: ${A:-none} s, then ${B:-none} s 12 s later"
      if python3 -c "import sys; a, b = (float(x or -1) for x in sys.argv[1:]); sys.exit(0 if b > a + 3 else 1)" "$A" "$B"; then
        echo "Playing: the saved place moves (ok)"
      else
        echo "FAILED: the saved place did not move while playing"; FAILED=1; break
      fi ;;
    03-*)
      # The proof the listing leans on: watched from outside the app for nearly 8 minutes while it is in the background.
      echo "Watching the saved place for nearly 8 minutes with the app in the background..."
      # The clock starts when the screen first said "5 min left" (the screenshot is taken right then), not when the
      # flow finished: the first run measured from the flow's end and its stop landed at 282 s, near the window's edge.
      SHOT="$(find "$OUT/03-sleep-timer-set" -name '05-sleep-timer-set.png' | head -1)"
      if [ -n "$SHOT" ]; then
        T0=$(python3 -c "import os, sys; print(os.path.getmtime(sys.argv[1]))" "$SHOT")
      else
        T0=$(python3 -c "import time; print(time.time())"); echo "No 5-minute screenshot: the clock starts late, at the flow's end"
      fi
      echo "Timer set $(python3 -c "import time, sys; print(round(time.time() - float(sys.argv[1]), 1))" "$T0") s before the first sample"
      : > "$OUT/sleep-samples.txt"
      # 46 samples: at least 2 min 20 s pass after the stop, so flow 04 comes back after the rating moment (2 min) is over.
      for _ in $(seq 1 46); do
        # The clock is read on both sides of the place: on a busy Mac one read has taken 20-40 s, and a time taken only
        # before it made an on-time stop look 30 s early (run 46173138341).
        T=$(python3 -c "import time, sys; print(round(time.time() - float(sys.argv[1]), 1))" "$T0")
        AT="$(place)"
        T2=$(python3 -c "import time, sys; print(round(time.time() - float(sys.argv[1]), 1))" "$T0")
        echo "$T $AT $T2" >> "$OUT/sleep-samples.txt"
        sleep 10
      done
      cat "$OUT/sleep-samples.txt" | tr '\n' ' '; echo
      # In an update run the old store version plays this part; its timer is not what the run judges (the new build's
      # own robot run does), so its verdict is shown, not counted (APP-CHECKLIST 43gw).
      python3 "$HERE/check_sleep.py" "$OUT/sleep-samples.txt" || { if [ -n "$OLD_APP" ] && [ "$UPDATED" = 0 ]; then
        echo "(old store version: shown only; the new build's own robot run judges the timer)"; else FAILED=1; fi; }
      if ! pgrep -f "\.app/$NAME\$" >/dev/null; then echo "FAILED: the app is no longer running after the sleep wait"; FAILED=1; fi ;;
    04-*)
      STOPPED_AT="$(place)"; echo "Place kept when the timer stopped play: $STOPPED_AT s"
      [ -n "$STOPPED_AT" ] || { echo "FAILED: no saved place after the timer"; FAILED=1; } ;;
    05-*)
      # The very place kept when play stopped, after the app was closed and opened again.
      check_rows "kept the place across a restart" "$STOPPED_AT;" "select json_extract(json, '\$.at') from progress" || FAILED=1
      check_rows "shows no rating asked for on opening" "0;" "select value from setting where key = 'rateAsked'" || FAILED=1 ;;
    05b-*)
      check_rows "shows one rating asked for, on the pause" "1;" "select value from setting where key = 'rateAsked'" || FAILED=1 ;;
    06-*)
      # Looking at Pro changes nothing: the theme is still the free one.
      check_rows "did not switch to a Pro theme" "0;" "select count(*) from setting where key = 'theme' and value like '%night%'" || FAILED=1 ;;
    07-*)
      check_rows "holds no book after Delete" "0;" "select count(*) from track" || FAILED=1
      LEFT="$(find "$(container)/Documents" -name '*.wav' -type f 2>/dev/null)"
      if [ -n "$LEFT" ]; then echo "FAILED: the book's file survived Delete: $LEFT"; FAILED=1
      else echo "Files: the book's audio file is gone from Spokeshelf's folder (ok)"; fi ;;
    08-*)
      check_rows "holds the story, once" "1|The Open Window.m4a|3775239;" "select count(*), max(file), max(size) from track" || { FAILED=1; continue; }
      SIZE="$(wc -c < "$(container)/Documents/The Open Window.m4a" 2>/dev/null | tr -d ' ')"
      if [ "$SIZE" = 3775239 ]; then echo "Files: the whole story is in Spokeshelf's folder (ok)"
      else echo "FAILED: the story's file is '${SIZE:-missing}' bytes, not 3775239"; FAILED=1; fi
      A="$(place)"; sleep 12; B="$(place)"
      echo "The story's saved place while playing: ${A:-none} s, then ${B:-none} s 12 s later"
      if python3 -c "import sys; a, b = (float(x or -1) for x in sys.argv[1:]); sys.exit(0 if b > a + 3 else 1)" "$A" "$B"; then
        echo "The story plays: its saved place moves (ok)"
      else echo "FAILED: the story's saved place did not move"; FAILED=1; fi ;;
    09-*)
      check_rows "holds the book chosen in Files, with what is written inside it" "Lantern Tide|Orla Fenn|1|360|3;" \
        "select title, artist, playable, cast(round(duration) as int), json_array_length(chapters) from track where file = '$PICKED'" || { FAILED=1; continue; }
      if cmp -s "$HERE/files/$PICKED" "$(container)/Documents/$PICKED"; then echo "Files: the whole book is in Spokeshelf's folder (ok)"
      else echo "FAILED: the copy in Spokeshelf's folder is missing or not the same file"; FAILED=1; fi
      if cmp -s "$HERE/files/$PICKED" "$FILES/$PICKED"; then echo "Files: the original is still where it was (ok)"
      else echo "FAILED: the original in Files is gone or changed"; FAILED=1; fi
      A="$(picked_place)"; sleep 12; B="$(picked_place)"
      echo "That book's saved place while playing: ${A:-none} s, then ${B:-none} s 12 s later"
      if python3 -c "import sys; a, b = (float(x or -1) for x in sys.argv[1:]); sys.exit(0 if b > a + 3 else 1)" "$A" "$B"; then
        echo "The book chosen in Files plays: its saved place moves (ok)"
      else echo "FAILED: the saved place of the book chosen in Files did not move"; FAILED=1; fi ;;
  esac
done

# Upgrade run: the switch flow was the last one, or the check never ran.
if [ -n "$OLD_APP" ] && [ "${FAILED:-0}" = 0 ]; then
  if [ "${UPDATED:-0}" = 1 ] && [ "${KEPT_CHECKED:-0}" = 0 ]; then kept_rows && KEPT_CHECKED=1 || FAILED=1; fi
  [ "${KEPT_CHECKED:-0}" = 1 ] || { echo "FAILED: the upgrade step never ran or was never checked"; FAILED=1; }
fi
if ! xcrun simctl spawn "$UDID" log show --start "$RUN_STARTED" --style compact \
  --predicate "processImagePath CONTAINS \"$NAME\"" > "$OUT/app.log" 2> "$OUT/app-log-errors.txt"; then
  echo "FAILED: collecting the app's log failed: $(head -c 300 "$OUT/app-log-errors.txt")"; FAILED=1
fi
grep -n -i -E "fatal|exception|crash|sleep|audio" "$OUT/app.log" | tail -40 || true
sleep 5
CRASHES="$(find "$HOME/Library/Logs/DiagnosticReports" -type f -newer "$OUT/.started" -iname "*$NAME*" 2>/dev/null)"
if [ -n "$CRASHES" ]; then
  echo "The app CRASHED during the run:"; echo "$CRASHES"
  FAILED=1
  echo "$CRASHES" | while read -r C; do cp "$C" "$OUT"/ 2>/dev/null || true; done
fi

echo "==== screenshots ===="
python3 "$HERE/check_shots.py" "$OUT" || FAILED=1
xcrun simctl shutdown "$UDID" >/dev/null 2>&1 || true
if [ $FAILED -ne 0 ]; then echo "ROBOT RUN FAILED"; exit 1; fi
echo "ROBOT RUN PASSED"
