#!/bin/bash
# Lets a waiting Omarchy launcher stop the VM itself, for chaves.omawin's Stop.
#
# Omarchy's launcher entry runs `omarchy-windows-vm launch` with no -k: that
# launcher waits on its RDP window and, once it closes, runs `priv down` to
# stop the VM. Stop running `omarchy-windows-vm stop` underneath it meant two
# password prompts without the polkit rule: Stop's own, then the launcher's
# `down` for a VM that was already going. So when such a launcher is waiting,
# this closes its RDP window and leaves the stop to it: one prompt, the
# launcher's. (The idea is jonspinks/omarchy-winvm's bin/winvm-stop.)
#
# A waiting launcher, all of it read from /proc as this user:
#   - a process of this user whose argv is `bash …/omarchy-windows-vm launch`,
#     with no -k / --keep-alive after it (omawin's own Start is `launch -k`,
#     and a -k launcher stops nothing when its window closes)
#   - with an xfreerdp3 child: one still at its dialog or booting the VM has
#     no window yet, and would not stop it now
# Only that child is signalled, with SIGTERM, and only if its start time
# (field 22 of /proc/<pid>/stat) is still the one read when it was found, so
# a pid reused since then is left alone.
#
# Prints one line, exit 0:
#   handed-over PID   the window of launcher PID was closed; it stops the VM
#   none              no launcher is waiting: run `omarchy-windows-vm stop`
#
# Environment, for the tests: PROC_ROOT (default /proc), HANDOVER_UID (default
# this user's), HANDOVER_DRY_RUN (print `would-signal PID` instead of killing).

set -uo pipefail
export LC_ALL=C

proc=${PROC_ROOT:-/proc}
uid=${HANDOVER_UID:-$(id -u)}

# Field N of /proc/<pid>/stat, counted after the command name (which is in
# parentheses and may hold spaces): ppid is 4, starttime 22.
stat_field() {
  local stat
  { stat=$(<"$proc/$1/stat"); } 2>/dev/null || return 1
  read -ra stat <<<"${stat##*) }"
  printf '%s' "${stat[$2 - 3]:-}"
}

owned() {
  local line
  while read -r line; do
    [[ $line == Uid:* ]] || continue
    read -r _ real _ <<<"$line"
    [[ $real == "$uid" ]]
    return
  done 2>/dev/null <"$proc/$1/status"
  return 1
}

launchers=()
clients=()
for dir in "$proc"/[0-9]*; do
  pid=${dir##*/}
  [[ $pid =~ ^[0-9]+$ ]] || continue
  owned "$pid" || continue
  mapfile -d '' -t argv 2>/dev/null <"$dir/cmdline" || continue
  if [[ ${argv[1]:-} == */omarchy-windows-vm && ${argv[2]:-} == launch &&
    ${argv[3]:-} != -k && ${argv[3]:-} != --keep-alive ]]; then
    launchers+=("$pid")
  fi
  { comm=$(<"$dir/comm"); } 2>/dev/null || continue
  [[ $comm == xfreerdp3 ]] && clients+=("$pid")
done

for launcher in "${launchers[@]}"; do
  for client in "${clients[@]}"; do
    [[ $(stat_field "$client" 4) == "$launcher" ]] || continue
    start=$(stat_field "$client" 22) || continue
    [[ -n $start ]] || continue
    # Read again right before the signal: still the same process?
    [[ $(stat_field "$client" 22) == "$start" ]] || continue
    if [[ -v HANDOVER_DRY_RUN ]]; then
      echo "would-signal $client"
    else
      kill -TERM "$client" 2>/dev/null || continue
    fi
    echo "handed-over $launcher"
    exit 0
  done
done

echo none
