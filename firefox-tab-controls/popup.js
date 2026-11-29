const status = document.querySelector("#status");
const pairForm = document.querySelector("#pair");
const paired = document.querySelector("#paired");
const enabled = document.querySelector("#enabled");
const connection = document.querySelector("#connection");
const switchState = document.querySelector("#switch-state");
const disconnect = document.querySelector("#disconnect");

const field = document.querySelector("#code");

async function updatePairingStatus() {
  const { bridgeCode, commandsEnabled } = await browser.storage.local.get(["bridgeCode", "commandsEnabled"]);
  paired.hidden = !bridgeCode;
  pairForm.hidden = Boolean(bridgeCode);
  enabled.checked = commandsEnabled !== false;
  switchState.textContent = enabled.checked ? "On" : "Off";
  connection.textContent = enabled.checked ? "Paired. Local commands are enabled." :
    "Paused. Your pairing is saved.";
}

enabled.addEventListener("change", async () => {
  enabled.disabled = true;
  disconnect.disabled = true;
  const next = enabled.checked;
  status.textContent = "";
  try {
    await browser.runtime.sendMessage({ type: "set-commands-enabled", enabled: next });
    await updatePairingStatus();
  } catch {
    enabled.checked = !next;
    status.textContent = "Could not change local control.";
  } finally {
    enabled.disabled = false;
    disconnect.disabled = false;
  }
});

pairForm.addEventListener("submit", async event => {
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
    status.textContent = "";
  } catch {
    status.textContent = "Pairing failed. Check the local service and pairing code.";
  }
});

disconnect.addEventListener("click", async () => {
  try {
    await browser.runtime.sendMessage({ type: "disconnect" });
    await browser.permissions.remove({ origins: ["http://*/*", "https://*/*"] });
    document.querySelector("#settings").open = false;
    await updatePairingStatus();
    status.textContent = "Disconnected. Website access was revoked.";
  } catch {
    status.textContent = "Could not complete disconnection.";
  }
});

updatePairingStatus().catch(() => {
  status.textContent = "Could not read the pairing status.";
});
