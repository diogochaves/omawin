#!/bin/bash
# Opens the RDP window to a Windows VM that is already running, for
# chaves.omawin, without going through `omarchy-windows-vm launch`.
#
# `launch -k` would get a window too, but it runs `priv up_wait` first: on a
# VM that is already up that is a pkexec dialog (without the polkit rule) for
# nothing but a reconnect. All a running VM needs is the RDP client, and that
# needs nothing more than the login the installer saved. So this does what
# launch_windows() in omarchy-windows-vm does after up_wait, with the same
# flags, and nothing else: no lock, no privilege, no docker.
#
# It runs inside the omawin-launch unit (helpers/launch.sh connect), like the
# launcher does for Start, so the card watches it the same way. Closing the
# window ends the unit and leaves the VM running, as `launch -k` does.
#
# What it reads and sends:
#   - ~/.config/windows/credentials, USERNAME and PASSWORD, split on the first
#     `=` as the helper's own read_credential does. No fallback to the image's
#     default docker/admin: a missing login fails with a message.
#   - the focused monitor's scale from `hyprctl monitors -j`, mapped to
#     /scale:140 or /scale:180 exactly as the launcher does.
#   - ~/.config/windows/krb5.conf, written as the launcher writes it when it
#     is missing (a realm-less config, so FreeRDP goes straight to NTLM
#     instead of hanging on MIT's KDC when offline).
# The arguments reach xfreerdp3 on a file descriptor (/args-from:fd:3), never
# on a command line: /proc/<pid>/cmdline is world-readable. printf is a
# builtin, so the password is in no process's argv on the way either.
#
# Exit status: 0 when the session ended (closed, logged off, replaced, or any
# end FreeRDP reports below 128), with "RDP session closed." as its last line.
# A failure to connect (FreeRDP's codes from 128 up) prints one line the card
# can show and exits with FreeRDP's code, so launch-result.sh reports it; a
# refused login is also caught there by its ERRCONNECT_ line.
#
# Environment, for the tests (the defaults are the real system):
#   CREDENTIALS_FILE  the VM's login     (default ~/.config/windows/credentials)
#   KRB5_FILE         the krb5 config    (default ~/.config/windows/krb5.conf)
#   HYPR_SCALE        stands in for hyprctl's scale of the focused monitor
#   CONNECT_DRY_RUN   when set, print the argument lines (password as ***)
#                     instead of starting xfreerdp3
# Nothing here selects a program to run: xfreerdp3 and hyprctl are constants.

set -uo pipefail
export LC_ALL=C

credentials=${CREDENTIALS_FILE:-$HOME/.config/windows/credentials}
krb5=${KRB5_FILE:-$HOME/.config/windows/krb5.conf}

# Both lines are read the helper's way; only the line asked for is assigned.
read_credential() {
  local want=$1 key value
  [[ -f $credentials ]] || return 1
  while IFS='=' read -r key value; do
    [[ $key == "$want" ]] && { printf '%s' "$value"; return 0; }
  done <"$credentials"
  return 1
}

user=$(read_credential USERNAME) || user=""
pass=$(read_credential PASSWORD) || pass=""
if [[ -z $user || -z $pass ]]; then
  echo "No saved Windows login in ~/.config/windows/credentials. Set it in Settings › Login."
  exit 1
fi
# One argument per line: a login with a line break in it cannot be passed.
if [[ $user == *$'\n'* || $pass == *$'\n'* || $user == *$'\r'* || $pass == *$'\r'* ]]; then
  echo "The saved Windows login is not one line each. Set it again in Settings › Login."
  exit 1
fi

if [[ ! -f $krb5 ]]; then
  /usr/bin/mkdir -p -- "${krb5%/*}" &&
    printf '[libdefaults]\n  dns_lookup_kdc = false\n  dns_lookup_realm = false\n' >"$krb5"
fi
export KRB5_CONFIG=$krb5

if [[ -v HYPR_SCALE ]]; then
  scale=$HYPR_SCALE
else
  scale=$(/usr/bin/hyprctl monitors -j 2>/dev/null |
    /usr/bin/jq -r '.[] | select(.focused == true) | .scale' 2>/dev/null | /usr/bin/head -n1)
fi
[[ $scale =~ ^[0-9]+(\.[0-9]+)?$ ]] || scale=1
pct=$(/usr/bin/awk -v s="$scale" 'BEGIN { print int(s * 100) }')
rdp_scale=""
if ((pct >= 170)); then rdp_scale=/scale:180
elif ((pct >= 130)); then rdp_scale=/scale:140
fi

# launch_windows()'s RDP_ARGS, in its order.
# shellcheck disable=SC2054 # /floatbar is one argument; its commas are FreeRDP's
args=(
  "/u:$user"
  "/p:$pass"
  /v:127.0.0.1:3389
  -grab-keyboard
  /sound
  /microphone
  /clipboard
  /cert:ignore
  "/title:Windows VM - Omarchy"
  /dynamic-resolution
  /gfx:AVC444
  /floatbar:sticky:off,default:visible,show:fullscreen
)
[[ -n $rdp_scale ]] && args+=("$rdp_scale")
# Plus FreeRDP's auto-reconnect, as helpers/shim/xfreerdp3 adds for Start:
# when Docker's port forward drops, the window reconnects instead of closing.
args+=(/auto-reconnect /auto-reconnect-max-retries:5)

if [[ -v CONNECT_DRY_RUN ]]; then
  for a in "${args[@]}"; do
    [[ $a == /p:* ]] && a="/p:***"
    printf '%s\n' "$a"
  done
  exit 0
fi

echo "Connecting to the running Windows VM"
/usr/bin/xfreerdp3 /args-from:fd:3 3< <(printf '%s\n' "${args[@]}")
rc=$?
unset pass args

if ((rc < 128)); then
  echo "RDP session closed."
  exit 0
fi
case $rc in
131 | 141) echo "Could not reach Windows on 127.0.0.1:3389. Is it still running, with Remote Desktop on?" ;;
132 | 134) echo "Windows rejected the username or password. Check Login, and Update login if you changed it in Windows." ;;
135) echo "Windows locked the account after too many failed logins. It unlocks itself after a while (10 minutes by default)." ;;
*) echo "The RDP connection failed (FreeRDP exit $rc). journalctl --user -u omawin-launch has the details." ;;
esac
exit "$rc"
