const title = document.querySelector("#title");
const status = document.querySelector("#status");
const buttons = [...document.querySelectorAll("button[data-action]")];

async function initialize() {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (!Number.isInteger(tab?.id)) {
    status.textContent = "No active tab found.";
    return;
  }

  title.textContent = tab.title || "Current tab";
  async function run(action) {
    try {
      const [result] = await browser.scripting.executeScript({
        target: { tabId: tab.id },
        func: controlPage,
        args: [action]
      });
      status.textContent = result?.result || "This action is unavailable in the current tab.";
    } catch {
      status.textContent = "This page cannot be controlled. Open the add-on on a regular website.";
    }
  }

  for (const button of buttons) {
    button.disabled = false;
    button.addEventListener("click", () => run(button.dataset.action));
  }

}

for (const button of buttons) {
  button.disabled = true;
}
initialize().catch(() => {
  status.textContent = "Could not read the current tab.";
});

const field = document.querySelector("#code");

async function updatePairingStatus() {
  const { bridgeCode } = await browser.storage.local.get("bridgeCode");
  status.textContent = bridgeCode ? "Paired. Commands apply to the active Firefox tab." : "";
}

document.querySelector("#pair").addEventListener("submit", async event => {
  event.preventDefault();
  const code = field.value;
  field.value = "";
  try {
    const granted = await browser.permissions.request({
      origins: ["http://*/*", "https://*/*"]
    });
    if (!granted) {
      status.textContent = "Website access was not granted.";
      return;
    }
    await browser.runtime.sendMessage({ type: "pair", code });
    await updatePairingStatus();
  } catch {
    status.textContent = "Pairing failed. Check the local service and pairing code.";
  }
});

document.querySelector("#disconnect").addEventListener("click", async () => {
  try {
    await browser.runtime.sendMessage({ type: "disconnect" });
    await browser.permissions.remove({ origins: ["http://*/*", "https://*/*"] });
    status.textContent = "Disconnected. Website access was revoked.";
  } catch {
    status.textContent = "Could not complete disconnection.";
  }
});

void updatePairingStatus();
