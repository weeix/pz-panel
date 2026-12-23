#!/usr/bin/env bash
# Install or update the player watcher on the game VM. It does not touch the game.
#   curl -fsSL https://YOUR-PANEL/watcher/install.sh | sudo bash -s -- https://YOUR-PANEL [game port]
set -euo pipefail

main() {
  local panel=${1:?"give the panel address, for example https://pz-panel.example.workers.dev"} port=${2:-16261} old="" token f
  # The token and the script that runs on this VM both travel over this address.
  [[ $panel == https://* ]] || { echo "The panel address must start with https://" >&2; exit 1; }
  [ "$(id -u)" = 0 ] || { echo "Run this with sudo." >&2; exit 1; }
  for f in systemctl python3 curl; do
    command -v "$f" >/dev/null || { echo "This needs $f, which is not installed." >&2; exit 1; }
  done

  # Asked for here, so the token never lands in the shell history or a process list.
  [ -f /etc/pz-watch.env ] && old=$(sed -n 's/^WATCH_TOKEN=//p' /etc/pz-watch.env)
  read -rsp "WATCH_TOKEN${old:+ (press Enter to keep the current one)}: " token </dev/tty
  echo
  token=${token:-$old}
  [ -n "$token" ] || { echo "No token given, nothing was changed." >&2; exit 1; }

  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT
  for f in pz-watch.py pz-watch.service pz-watch.timer; do curl -fsS "${panel%/}/watcher/$f" -o "$tmp/$f"; done
  printf 'PANEL_URL=%s\nWATCH_TOKEN=%s\nPZ_PORT=%s\n' "${panel%/}" "$token" "$port" | install -m 600 /dev/stdin /etc/pz-watch.env
  install -Dm 644 "$tmp/pz-watch.py" /usr/local/lib/pz-watch.py
  install -m 644 "$tmp/pz-watch.service" "$tmp/pz-watch.timer" /etc/systemd/system/
  systemctl daemon-reload
  systemctl enable --now pz-watch.timer

  if systemctl start pz-watch.service; then
    echo "Done. The panel accepted the first report."
  else
    echo "Installed, but the first report failed (401 means the token differs from WATCH_TOKEN in Cloudflare):" >&2
    journalctl -u pz-watch -n 5 --no-pager -o cat >&2
    exit 1
  fi
}

main "$@"
