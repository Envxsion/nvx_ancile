#!/usr/bin/env bash
# ------------------------------------------------------------------
#  Title    |  Node disk guard
#  Ref      |  RC2 · infra/node/README.md · DESIGN.md §7.3
#  ID       |  infra/node
# ------------------------------------------------------------------
#  Purpose  |  A GPU node that runs out of disk fails in confusing
#           |  ways (a half-written weights file, a server that
#           |  cannot log). The guard watches free space and acts
#           |  in four steps, never touching the node's own agent:
#           |   - under 5 GB free: warn;
#           |   - under 2 GB: pause new writes (freeze the process
#           |     groups that are writing, SIGSTOP), and resume them
#           |     above 2.5 GB (SIGCONT);
#           |   - still under 2 GB after 30 seconds: stop the one
#           |     process group that wrote the most (SIGTERM, then
#           |     SIGKILL), and say what was stopped.
#  How      |  Sourced by bootstrap.sh, which runs dg_loop in the
#           |  background so the guard shares its log and heartbeat
#           |  functions. dg_step <free MB> <now s> is the whole
#           |  decision (no side effects; it sets DG_EVENTS to any of
#           |  warn pause resume stop). dg_tick acts on those events.
#           |  The inputs are small functions a test replaces with
#           |  fakes: dg_free_mb (free space), dg_scan (who wrote
#           |  how much), dg_agent_pids, dg_signal.
#           |  A process group that holds any agent process (this
#           |  script, bootstrap.sh, the watchdog and their parents)
#           |  is never frozen or stopped, so bootstrap.sh starts the
#           |  weights download and the model server in groups of
#           |  their own (setsid).
#           |  Nothing is scanned while space is above 5 GB: one
#           |  `df` every few seconds is all it does at rest.
#  Note     |  Tell the person: a stop is sent to the Controller as
#           |  an error heartbeat, which becomes a notice in the app
#           |  naming the process; a warning or a pause is a note on
#           |  the live operation. All of it is also in the node log.
# ------------------------------------------------------------------

DG_WARN_MB="${ANCILE_DISK_WARN_MB:-5120}"
DG_PAUSE_MB="${ANCILE_DISK_PAUSE_MB:-2048}"
DG_RESUME_MB="${ANCILE_DISK_RESUME_MB:-2560}"
DG_STOP_AFTER_S="${ANCILE_DISK_STOP_AFTER_S:-30}"
DG_INTERVAL_S="${ANCILE_DISK_INTERVAL_S:-5}"
# A group that wrote less than this since the last look is not what fills the disk.
DG_KILL_WAIT_S="${ANCILE_DISK_KILL_WAIT_S:-2}"
DG_WRITER_MIN_BYTES="${ANCILE_DISK_WRITER_MIN_BYTES:-1048576}"

DG_WARNED=0
DG_PAUSED=0
DG_SHORT_SINCE=""
DG_EVENTS=""
DG_FROZEN=""
DG_PREV=""

# --- the decision -------------------------------------------------------------

# dg_step <free MB> <now, seconds>: sets DG_EVENTS to any of: warn pause resume stop.
dg_step() {
  local free="$1" now="$2"
  DG_EVENTS=""
  if [ "$free" -lt "$DG_WARN_MB" ]; then
    if [ "$DG_WARNED" = 0 ]; then DG_WARNED=1; DG_EVENTS="$DG_EVENTS warn"; fi
  else
    DG_WARNED=0
  fi
  if [ "$DG_PAUSED" = 0 ]; then
    if [ "$free" -lt "$DG_PAUSE_MB" ]; then
      DG_PAUSED=1
      DG_SHORT_SINCE="$now"
      DG_EVENTS="$DG_EVENTS pause"
    fi
  elif [ "$free" -ge "$DG_RESUME_MB" ]; then
    DG_PAUSED=0
    DG_SHORT_SINCE=""
    DG_EVENTS="$DG_EVENTS resume"
  elif [ "$free" -ge "$DG_PAUSE_MB" ]; then
    # Recovering, not clear yet: stay paused, and the 30 seconds start over if it dips again.
    DG_SHORT_SINCE=""
  else
    [ -n "$DG_SHORT_SINCE" ] || DG_SHORT_SINCE="$now"
    if [ $((now - DG_SHORT_SINCE)) -ge "$DG_STOP_AFTER_S" ]; then
      DG_EVENTS="$DG_EVENTS stop"
      DG_SHORT_SINCE="$now" # still short after this: the next writer goes 30 seconds later
    fi
  fi
  DG_EVENTS="${DG_EVENTS# }"
}

# dg_rank <previous scan file> <current scan file> <agent pids>: "pgid bytes name" for each process
# group that holds no agent process, the one that wrote most first. Bytes are written since the
# previous scan, or in all when there is none.
dg_rank() {
  local noprev=0
  [ -s "$1" ] || noprev=1
  awk -v agents="$3" -v noprev="$noprev" '
    BEGIN { n = split(agents, a, " "); for (i = 1; i <= n; i++) ag[a[i]] = 1 }
    FILENAME == ARGV[1] { prev[$1] = $3; next }
    {
      pid = $1; pg = $2; wb = $3
      if (pid in ag) bad[pg] = 1
      d = noprev ? wb : ((pid in prev) ? wb - prev[pid] : 0)
      if (d < 0) d = 0
      delta[pg] += d
      if (!(pg in best) || d >= best[pg]) { best[pg] = d; name[pg] = $4 }
      seen[pg] = 1
    }
    END { for (pg in seen) if (!(pg in bad) && pg > 1) printf "%s %d %s\n", pg, delta[pg], name[pg] }
  ' "$1" "$2" | sort -k2,2nr
}

# --- what it looks at (a test replaces these) -----------------------------------

# Free space in MB: the least free of the places the node writes to.
dg_free_mb() {
  local least="" p mb
  for p in "${ANCILE_VOLUME:-/workspace}" "${LOG_DIR:-/var/log}" /; do
    [ -d "$p" ] || continue
    mb="$(df -Pm "$p" 2>/dev/null | awk 'NR == 2 { print $4 }')"
    [ -n "$mb" ] || continue
    if [ -z "$least" ] || [ "$mb" -lt "$least" ]; then least="$mb"; fi
  done
  echo "${least:-999999}"
}

# One line per process: "pid pgid bytes-written name".
dg_scan() {
  local d pid stat comm rest wb
  for d in /proc/[0-9]*; do
    pid="${d#/proc/}"
    stat="$(cat "$d/stat" 2>/dev/null)" || continue
    comm="${stat#*(}"
    comm="${comm%)*}"
    rest="${stat##*) }" # state ppid pgrp ...
    # shellcheck disable=SC2086
    set -- $rest
    wb="$(awk '/^write_bytes/ { print $2 }' "$d/io" 2>/dev/null)" || continue
    [ -n "$wb" ] && echo "$pid $3 $wb ${comm// /_}"
  done
}

# This guard, bootstrap.sh (ANCILE_AGENT_PIDS) and the parents of both: never stopped.
dg_agent_pids() {
  local pids="${BASHPID:-$$} $$ ${ANCILE_AGENT_PIDS:-} 1" p="${PPID:-1}" hops=0
  while [ "$p" -gt 1 ] && [ "$hops" -lt 8 ]; do
    pids="$pids $p"
    p="$(awk '/^PPid:/ { print $2 }' "/proc/$p/status" 2>/dev/null)"
    [ -n "$p" ] || break
    hops=$((hops + 1))
  done
  echo "$pids"
}

# dg_signal <signal name> <process group>
dg_signal() { kill "-$1" -- "-$2" 2>/dev/null; }

# --- telling the person -----------------------------------------------------------

# dg_say <level> <heartbeat state> <message>
dg_say() {
  if declare -F log >/dev/null 2>&1; then
    log "$1" "$3"
  else
    printf '{"ts":"%s","level":"%s","service":"diskguard","msg":"%s"}\n' "$(date -u +%FT%TZ)" "$1" "$3"
  fi
  if declare -F heartbeat >/dev/null 2>&1; then heartbeat "$2" "$3"; fi
}

dg_gb() { awk -v m="$1" 'BEGIN { printf "%.1f", m / 1024 }'; }

# --- acting on the events ------------------------------------------------------------

dg_tick() {
  local free now scan ev top pg name n bytes
  free="$(dg_free_mb)"
  now="${DG_NOW:-$(date +%s)}"
  dg_step "$free" "$now"
  # Nothing is read from /proc while there is plenty of space.
  if [ "$free" -lt "$DG_WARN_MB" ]; then
    scan="$(dg_scan)"
    printf '%s\n' "$scan" >"${DG_CUR:=${TMPDIR:-/tmp}/dg-cur.$$}"
    [ -n "$DG_PREV" ] || DG_PREV="${TMPDIR:-/tmp}/dg-prev.$$"
    [ -e "$DG_PREV" ] || : >"$DG_PREV"
    DG_RANKED="$(dg_rank "$DG_PREV" "$DG_CUR" "$(dg_agent_pids)")"
    cp "$DG_CUR" "$DG_PREV"
  fi
  for ev in $DG_EVENTS; do
    case "$ev" in
      warn)
        dg_say warn running "Disk space is getting low: $(dg_gb "$free") GB free on the node."
        ;;
      pause)
        DG_FROZEN=""
        n=0
        while read -r pg bytes name; do
          [ -n "$pg" ] || continue
          [ "$bytes" -ge "$DG_WRITER_MIN_BYTES" ] || continue
          dg_signal STOP "$pg" && DG_FROZEN="$DG_FROZEN $pg:$name" && n=$((n + 1))
        done <<<"$DG_RANKED"
        dg_say warn running "Under 2 GB free ($(dg_gb "$free") GB). Paused $n process group(s) that were writing; they carry on above 2.5 GB."
        ;;
      resume)
        for top in $DG_FROZEN; do dg_signal CONT "${top%%:*}"; done
        DG_FROZEN=""
        dg_say info running "Disk space is back to $(dg_gb "$free") GB free. Paused work has carried on."
        ;;
      stop)
        # The biggest writer that was frozen, else the biggest writing now. Never an agent process:
        # dg_rank has left out every group that holds one.
        top="$(printf '%s\n' $DG_FROZEN | head -n 1)"
        if [ -n "$top" ]; then
          pg="${top%%:*}"
          name="${top#*:}"
        else
          read -r pg bytes name <<<"$(printf '%s\n' "$DG_RANKED" | head -n 1)"
          [ -n "${bytes:-}" ] && [ "$bytes" -ge "$DG_WRITER_MIN_BYTES" ] || pg=""
        fi
        if [ -n "$pg" ]; then
          dg_signal TERM "$pg"
          dg_signal CONT "$pg"
          sleep "${DG_KILL_WAIT_S:-2}"
          dg_signal KILL "$pg"
          DG_FROZEN="$(printf '%s\n' $DG_FROZEN | grep -v "^$pg:" | tr '\n' ' ')"
          dg_say error error "Disk space stayed under 2 GB for ${DG_STOP_AFTER_S} seconds ($(dg_gb "$free") GB free). Stopped $name (process group $pg) because it wrote the most. The node's own agent was left running."
        else
          dg_say error error "Disk space stayed under 2 GB for ${DG_STOP_AFTER_S} seconds ($(dg_gb "$free") GB free) and nothing was writing, so nothing was stopped. Free space on the node's volume."
        fi
        ;;
    esac
  done
}

dg_loop() {
  # bootstrap.sh runs with -e and -u; a guard that dies on the first odd line guards nothing.
  set +e +u
  dg_say info running "Disk guard on: warns under $(dg_gb "$DG_WARN_MB") GB, pauses writes under $(dg_gb "$DG_PAUSE_MB") GB."
  while sleep "$DG_INTERVAL_S"; do dg_tick; done
}
