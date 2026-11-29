# Install the Local Tab Control companion on Linux

Use companion version 1.4.4 with Local Tab Control 1.4.4. The companion and Firefox must run on the same computer.

## Requirements

- Desktop Firefox 142 or later on Linux
- Python 3.10 or later
- A Linux desktop session with systemd user services

## 1. Install the companion

Download and extract the [Linux companion ZIP](https://github.com/owen31302/local-tab-control/releases/download/v1.4.4/local-tab-control-linux-1.4.4.zip). Open a terminal in the extracted folder and run the installer as your regular desktop user, without `sudo`.

```sh
sh ./install-linux.sh
```

The service starts with your Linux user session.

## 2. Pair with Firefox

1. Install [Local Tab Control from Mozilla Add-ons](https://addons.mozilla.org/en-US/firefox/addon/local-tab-control/) when available. For development or review, open `about:debugging#/runtime/this-firefox` in Firefox and load [the extension manifest](../firefox-tab-controls/manifest.json) as a temporary add-on.
2. Display your pairing code in your local terminal.

   ```sh
   "$HOME/.local/bin/firefox-tab-bridge" pair
   ```

3. Open **Local Tab Control** in the Firefox toolbar, paste the code into **Pairing code**, select **Pair and allow website access**, and approve Firefox's permissions prompt.

Keep the code private. A permanently installed add-on keeps its pairing after Firefox restarts. Use **On / Off** to pause or resume local commands, or **Settings → Disconnect** to remove the pairing and revoke website access.

## 3. Test the connection

Open [the local test page](http://127.0.0.1:47653/test) in Firefox and leave the tab active. In your terminal, run:

```sh
ctl="$HOME/.local/bin/firefox-tab-bridge"
"$ctl" status
snapshot="$(mktemp)"
"$ctl" read http://127.0.0.1:47653/test > "$snapshot"
cat "$snapshot"
printf '%s' 'Firefox bridge test' | "$ctl" fill "$snapshot" 0
"$ctl" click "$snapshot" 1
"$ctl" read http://127.0.0.1:47653/test
rm -f "$snapshot"
```

The final response should contain **Click and form fill succeeded.** On other pages, take a fresh read snapshot before choosing a control index. For commands such as `read`, use the page URL without its query string or fragment. Saved snapshots can contain page data.

## More commands

Run `"$HOME/.local/bin/firefox-tab-bridge" --help` to list commands. Add `--help` after a command name to see its arguments.

- **Screenshots** — Open and dismiss the toolbar popup on the target tab before running a screenshot command.
- **Element interactions** — Use the [local element actions test page](http://127.0.0.1:47653/test/element-actions) to try locators, scrolling, focus, double-clicks, typing, and Shadow DOM.
- **Right-click** — Use `context-menu` for a site's own menu handler. Optional native right-click requires an X11 session, `xprop`, libX11, libXtst, and Firefox in the foreground at 1× scale. Use `arm-right-click` to allow one click on the expected page. The grant expires after five minutes.

## Stop or troubleshoot the service

```sh
systemctl --user status codex-firefox-bridge.service
```

To stop the companion and disable startup at login:

```sh
systemctl --user disable --now codex-firefox-bridge.service
```

Only one service can listen on `127.0.0.1:47653`. The installer stops if a different service with the same name already exists. You can keep using an existing development service if it supports the current protocol. Firefox restricts extension access to internal pages and some Mozilla sites.

## License

[MIT](LICENSE).
