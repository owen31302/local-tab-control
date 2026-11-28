const title = document.querySelector("#title");
const status = document.querySelector("#status");
const buttons = [...document.querySelectorAll("button[data-action]")];

async function initialize() {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (!Number.isInteger(tab?.id)) {
    status.textContent = "找不到目前分頁。";
    return;
  }

  title.textContent = tab.title || "目前分頁";
  async function run(action) {
    try {
      const [result] = await browser.scripting.executeScript({
        target: { tabId: tab.id },
        func: controlPage,
        args: [action]
      });
      status.textContent = result?.result || "這個分頁無法執行操作。";
    } catch {
      status.textContent = "無法操作這個頁面。請在一般網頁重新開啟擴充功能。";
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
  status.textContent = "無法讀取目前分頁。";
});

const field = document.querySelector("#code");

async function updatePairingStatus() {
  const { bridgeCode } = await browser.storage.local.get("bridgeCode");
  status.textContent = bridgeCode ? "已配對。遠端操作適用於目前使用的 Firefox 分頁。" : "";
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
      status.textContent = "尚未授權網站存取。";
      return;
    }
    await browser.runtime.sendMessage({ type: "pair", code });
    await updatePairingStatus();
  } catch {
    status.textContent = "配對失敗。請確認本機服務與連線碼。";
  }
});

document.querySelector("#disconnect").addEventListener("click", async () => {
  try {
    await browser.runtime.sendMessage({ type: "disconnect" });
    await browser.permissions.remove({ origins: ["http://*/*", "https://*/*"] });
    status.textContent = "已中斷連線並移除網站授權。";
  } catch {
    status.textContent = "無法完成中斷操作。";
  }
});

void updatePairingStatus();
