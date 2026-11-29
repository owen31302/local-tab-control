<img src="firefox-tab-controls/icons/icon-128.png" alt="Local Tab Control logo" width="80" height="80">

[![Regression tests](https://github.com/owen31302/local-tab-control/actions/workflows/regression-tests.yml/badge.svg?branch=main&event=push)](https://github.com/owen31302/local-tab-control/actions/workflows/regression-tests.yml?query=branch%3Amain)

# Local Tab Control

Read and interact with pages in your existing Firefox session using a command-line client and a companion service on the same Linux computer. Control tabs, fill forms, wait for page conditions, and save screenshots or downloads.

## Requirements

Desktop Firefox 142 or later on Linux, Python 3.10 or later, and a systemd user session. The Firefox extension and its companion must run on the same computer. Use the v1.4.4 companion with the v1.4.4 extension.

## Quick setup with Codex

1. Install [Local Tab Control for Firefox](https://addons.mozilla.org/en-US/firefox/addon/local-tab-control/) when it is available on Mozilla Add-ons.
2. Paste the prompt below into Codex or an AI agent that can run terminal commands on the same Linux computer.
3. When the agent finishes installing the companion, display the pairing code in your local terminal. Enter it in the Firefox toolbar popup and select **Pair and allow website access**. Keep the code out of chat.
4. Tell the agent when you are paired so it can verify the connection.

```text
Set up Local Tab Control on this Linux computer.

Download the Linux companion ZIP from
https://github.com/owen31302/local-tab-control/releases/tag/v1.4.4
and follow the installation guide at
https://github.com/owen31302/local-tab-control/blob/main/firefox-tab-bridge/INSTALL.md.
Run the installer as my regular user and check that the local service is running.

Tell me how to display the pairing code in my local terminal. Wait
for me to enter it in the Firefox extension and approve website access.

After I confirm pairing, ask me to open http://127.0.0.1:47653/test in
Firefox and leave it active. Then use the companion CLI to read the
test page and tell me whether the connection works.
```

### Interface previews

<img src="docs/screenshots/local-tab-control-pair.jpg" alt="Pairing setup with an empty pairing code field in the Firefox toolbar popup" width="850">

<img src="docs/screenshots/local-tab-control-on.jpg" alt="Local Tab Control switched On with local commands enabled" width="850">

<img src="docs/screenshots/local-tab-control-off.jpg" alt="Local Tab Control switched Off with the pairing saved" width="850">

## Manual installation

Download the [Linux companion ZIP](https://github.com/owen31302/local-tab-control/releases/download/v1.4.4/local-tab-control-linux-1.4.4.zip), extract it, and follow the [installation guide](firefox-tab-bridge/INSTALL.md).

For development, Firefox can load `firefox-tab-controls/manifest.json` through `about:debugging`. Run `firefox-tab-bridge --help` to list commands.

## Tested environment

Local Tab Control was tested on an older desktop with this configuration:

| Component | Test machine |
| --- | --- |
| Operating system | Linux Mint 22.3 (Zena), 64-bit |
| Browser | Firefox 161.0 |
| CPU | Intel Core i5-650 at 3.20 GHz (2 cores, 4 threads) |
| Memory | 7.4 GiB usable RAM |
| Graphics | Intel integrated graphics |

This is a tested configuration. See [Requirements](#requirements) for the software needed to run the project. The setup was built to reuse an already-open Firefox session on older hardware, keeping signed-in tabs available without launching a separate automation browser.

## Privacy

The companion listens on loopback at `127.0.0.1` and authenticates commands with a pairing code. Requested text, screenshots, and form and tab data can be shared with the paired local client. The project includes no telemetry or cloud service. Use the toolbar’s On/Off switch to pause or resume local commands while keeping the pairing. To remove the pairing and revoke website permissions, choose Disconnect under Settings.

## License

[MIT](LICENSE).
