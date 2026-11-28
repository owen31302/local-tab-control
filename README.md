# Firefox Tab Controls

Read visible page content, click supported controls, and fill standard text fields in your existing Firefox session. The companion service runs on the same Linux computer.

## Installation

Download the Linux companion ZIP from [Releases](https://github.com/owen31302/firefox-tab-controls/releases), extract it, and follow the [installation guide](firefox-tab-bridge/INSTALL.txt). The package includes the installer, command-line client, and a local test page. It requires desktop Firefox 142 or later, Python 3.10 or later, and a systemd user session.

The Firefox add-on is pending Mozilla signing. Add-on version 1.4.1 has an English toolbar interface and works with the v1.4.0 Linux companion.

## Privacy

The companion listens on `127.0.0.1`. Commands require a pairing code. Requested page content can be returned to an authorized local client. You can disconnect from the Firefox toolbar.

## License

[MIT](LICENSE).
