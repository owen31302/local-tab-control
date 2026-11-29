#!/bin/sh
set -eu

source_dir=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
install_dir="$HOME/.local/share/codex-firefox-bridge"
bin_dir="$HOME/.local/bin"
service_dir="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
service=codex-firefox-bridge.service

if [ "$(id -u)" -eq 0 ]; then
  printf '%s\n' 'Run this as your regular Linux desktop user, without sudo.' >&2
  exit 1
fi

if ! /usr/bin/python3 -c 'import sys; sys.exit(sys.version_info < (3, 10))'; then
  printf '%s\n' 'Python 3.10 or later is required at /usr/bin/python3.' >&2
  exit 1
fi

if ! command -v systemctl >/dev/null || ! systemctl --user show-environment >/dev/null; then
  printf '%s\n' 'This installer needs a running systemd user session. Run it from your Linux desktop terminal.' >&2
  exit 1
fi

if [ -e "$service_dir/$service" ] && ! cmp -s "$source_dir/public.service" "$service_dir/$service"; then
  printf '%s\n' 'A different Codex Firefox bridge service is already installed. The installer left it in place.' >&2
  exit 1
fi

mkdir -p "$install_dir" "$bin_dir" "$service_dir"
install -m 0644 "$source_dir/bridge.py" "$source_dir/native_click.py" "$source_dir/test-page.html" \
  "$source_dir/test-element-actions.html" "$install_dir/"
install -m 0755 "$source_dir/bridge-cli.py" "$bin_dir/firefox-tab-bridge"
install -m 0644 "$source_dir/public.service" "$service_dir/$service"

systemctl --user daemon-reload
systemctl --user enable "$service"
systemctl --user restart "$service"
"$bin_dir/firefox-tab-bridge" status --wait 8
printf 'To display the pairing code, run:\n  "%s" pair\n' "$bin_dir/firefox-tab-bridge"
