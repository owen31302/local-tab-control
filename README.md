# Local Tab Control

Read and interact with pages in your existing Firefox session using a command-line client and a companion service on the same Linux computer. Control tabs, fill forms, wait for page conditions, and save screenshots or downloads.

## Installation

Download the Linux companion ZIP from [Releases](https://github.com/owen31302/local-tab-control/releases), extract it, and follow the [installation guide](firefox-tab-bridge/INSTALL.txt). It requires desktop Firefox 142 or later, Python 3.10 or later, and a systemd user session. Pair the add-on with the companion from its Firefox toolbar popup.

Use the v1.4.3 companion with the v1.4.3 add-on. For development, Firefox can load `firefox-tab-controls/manifest.json` through `about:debugging`. Use `firefox-tab-bridge --help` to list commands.

## Privacy

The companion listens on loopback at `127.0.0.1` and authenticates commands with a pairing code. Requested text, screenshots, and form and tab data can be shared with the paired local client. The project includes no telemetry or cloud service. Use the toolbar’s On/Off switch to pause or resume local commands while keeping the pairing. To remove the pairing and revoke website permissions, choose Disconnect under Settings.

## License

[MIT](LICENSE).
