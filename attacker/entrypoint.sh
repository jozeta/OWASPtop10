#!/bin/sh
# Starts the tmux session, the keys service, the collector and the web terminal. The terminal and
# the keys service bind to ATTACKER_BIND (the attacker's address on the `front` network) so that
# nothing on `nordvik` can reach them. The collector binds to COLLECTOR_BIND (its address on
# `nordvik`), where the targets and the victim bot send stolen data, and never to `front`. When set,
# COLLECTOR_PUBLIC_BIND (its address on the stand-in `internet`) is a second collector listener, where
# the A10 fetch worker's out-of-band callbacks arrive. WIFI_BIND (its `nordvik` address, port 3128) is where
# the A02 hotel Wi-Fi proxy listens, for the victim's browser only. Without ATTACKER_BIND or COLLECTOR_BIND there
# is no safe default: fail instead of listening on every interface.
set -eu

bind="${ATTACKER_BIND:-}"
case "$bind" in
  "" | 0.0.0.0 | :: | "[::]" | "*")
    echo "attacker: ATTACKER_BIND must be set to the front-network address (got '${bind}'); refusing to listen on every interface" >&2
    exit 64
    ;;
esac

cbind="${COLLECTOR_BIND:-}"
case "$cbind" in
  "" | 0.0.0.0 | :: | "[::]" | "*")
    echo "attacker: COLLECTOR_BIND must be set to the nordvik-network address (got '${cbind}'); refusing to listen on every interface" >&2
    exit 64
    ;;
esac

pbind="${COLLECTOR_PUBLIC_BIND:-}"
case "$pbind" in
  0.0.0.0 | :: | "[::]" | "*")
    echo "attacker: COLLECTOR_PUBLIC_BIND must be a specific address (got '${pbind}'); refusing to listen on every interface" >&2
    exit 64
    ;;
esac

wbind="${WIFI_BIND:-}"
case "$wbind" in
  "" | 0.0.0.0 | :: | "[::]" | "*")
    echo "attacker: WIFI_BIND must be set to the nordvik-network address (got '${wbind}'); refusing to listen on every interface" >&2
    exit 64
    ;;
esac

# A UTF-8 locale for the shell in tmux (lesson commands may contain non-ASCII text).
export LANG=C.UTF-8 LC_ALL=C.UTF-8
# No Kali login banner in the shell (it names the image). Home is a tmpfs, so the image cannot ship the file.
touch "$HOME/.hushlogin"
# A08: the skimmer templates, with the collector's port as the presenter's browser reaches it, in ~/a08 (the lesson
# diffs and uploads them from there). Digits only, so the value can't change the files in any other way.
cport="${COLLECTOR_PORT:-8091}"
case "$cport" in
  "" | *[!0-9]*)
    echo "attacker: COLLECTOR_PORT must be a port number (got '${cport}')" >&2
    exit 64
    ;;
esac
mkdir -p "$HOME/a08"
for template in /opt/payloads/a08/*.js; do
  sed "s/{{collector_port}}/${cport}/g" "$template" > "$HOME/a08/$(basename "$template")"
done
tmux -u new-session -d -s attack -x 120 -y 30
ATTACKER_BIND="$bind" python3 /opt/keys.py &
# The hotel Wi-Fi proxy (A02): wifi.py checks WIFI_CLIENTS and the upstream itself and exits without them.
WIFI_BIND="$wbind" python3 /opt/wifi.py &
COLLECTOR_BIND="$cbind" COLLECTOR_PUBLIC_BIND="$pbind" python3 /opt/collector.py &

# -W: writable. -O: only accept a WebSocket from the page's own origin (the gateway checks too).
# -i takes an address or interface name. The theme follows the presenter's Birch palette.
# ttyd runs the command for each connection: `new-session -A` attaches to `attack`, or creates it
# again when the shell in it was ended (`exit`, Ctrl-D). The loop does that on the same connection,
# so the page never stops at "Press ⏎ to Reconnect". Five quick failures in a row (tmux can't start)
# end the loop, so a broken tmux closes the connection instead of spinning. The client options turn off the cols × rows
# overlay on every resize (it flickers) and the browser's "leave this page?" prompt.
exec ttyd -p 7681 -i "$bind" -W -O \
  -t 'theme={"background":"#1c1b19","foreground":"#e9e4d8","cursor":"#e9e4d8","selectionBackground":"#4a463c","black":"#1c1b19","red":"#d9776a","green":"#8fb573","yellow":"#d6b25e","blue":"#7fa6c9","magenta":"#b894c4","cyan":"#79b8b0","white":"#e9e4d8"}' \
  -t fontSize=15 \
  -t 'fontFamily=ui-monospace, Menlo, Consolas, monospace' \
  -t titleFixed="Attacker terminal" \
  -t disableResizeOverlay=true \
  -t disableLeaveAlert=true \
  sh -c 'fails=0; while :; do start=$(date +%s); tmux -u new-session -A -s attack -x 120 -y 30; if [ $(( $(date +%s) - start )) -lt 2 ]; then fails=$((fails + 1)); else fails=0; fi; [ "$fails" -ge 5 ] && exit 1; sleep 0.3; done'
