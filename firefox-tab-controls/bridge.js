const ROOT = "http://127.0.0.1:47653";
const ALARM = "local-bridge";
const PAGE_ACTIONS = ["top", "bottom", "highlight", "clear"];
const INTERACTIONS = ["read-page", "click", "fill"];
let timer;
let polling = false;

async function request(path, code, payload) {
  const response = await fetch(ROOT + path, {
    method: "POST",
    headers: { Authorization: `Bearer ${code}` },
    body: payload,
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(2000)
  });
  if (!response.ok) {
    throw new Error("Bridge unavailable");
  }
  return response;
}

async function controlActiveTab(action, options = {}) {
  const [tab] = await browser.tabs.query({ active: true, lastFocusedWindow: true });
  if (!Number.isInteger(tab?.id) || tab.incognito) {
    throw new Error("NO_TAB");
  }

  if (action === "next-tab" || action === "previous-tab") {
    const tabs = await browser.tabs.query({ windowId: tab.windowId, hidden: false });
    const offset = action === "next-tab" ? 1 : -1;
    const index = tabs.findIndex(item => item.id === tab.id);
    if (index < 0) {
      throw new Error("No available tab");
    }
    await browser.tabs.update(tabs[(index + offset + tabs.length) % tabs.length].id, {
      active: true
    });
    return "Switched tabs.";
  }
  const interaction = INTERACTIONS.includes(action);
  if ((!PAGE_ACTIONS.includes(action) && !interaction) || !/^https?:/.test(tab.url || "")) {
    throw new Error("UNAVAILABLE_PAGE");
  }

  if (interaction && (typeof options.page !== "string" ||
      tab.url.split(/[?#]/, 1)[0] !== options.page)) {
    throw new Error("WRONG_PAGE");
  }

  const [result] = await browser.scripting.executeScript({
    target: { tabId: tab.id },
    func: interaction ? interactWithPage : controlPage,
    args: interaction ? [action, options] : [action]
  });
  if (!result?.result) {
    throw new Error("NO_RESULT");
  }
  return result.result;
}

async function poll() {
  if (polling) {
    return;
  }
  polling = true;
  try {
    const { bridgeCode } = await browser.storage.local.get("bridgeCode");
    if (!bridgeCode) {
      return;
    }
    const response = await request("/poll", bridgeCode);
    const { action, id, options } = await response.json();
    if (!action) {
      return;
    }
    const current = await browser.storage.local.get("bridgeCode");
    if (current.bridgeCode !== bridgeCode) {
      return;
    }

    let result;
    try {
      result = await controlActiveTab(action, options);
    } catch (error) {
      const messages = {
        NO_TAB: "No eligible active tab was found.",
        UNAVAILABLE_PAGE: "Firefox did not expose the active tab's address, or the tab is not a regular website.",
        WRONG_PAGE: "The active tab does not match the requested page. The action was canceled.",
        NO_RESULT: "Firefox received the action, but the page returned no result."
      };
      result = Object.hasOwn(messages, error.message)
        ? messages[error.message] : "Firefox could not perform this action on the current page.";
    }
    await request(id ? `/result/${id}` : "/result", bridgeCode,
      id ? JSON.stringify(result) : result);
  } catch {
    // The local service can be stopped independently of Firefox.
  } finally {
    polling = false;
  }
}

function startPolling() {
  clearInterval(timer);
  timer = setInterval(poll, 1500);
  browser.alarms.create(ALARM, { periodInMinutes: 0.5 });
  void poll();
}

async function restorePairing() {
  const { bridgeCode } = await browser.storage.local.get("bridgeCode");
  if (bridgeCode) {
    startPolling();
  }
}

browser.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === ALARM) {
    void restorePairing();
  }
});
browser.runtime.onStartup.addListener(restorePairing);
browser.runtime.onMessage.addListener((message, sender) => {
  if (sender.url !== browser.runtime.getURL("popup.html")) {
    return undefined;
  }
  if (message?.type === "pair" && /^[a-f0-9]{32}$/.test(message.code)) {
    return request("/check", message.code).then(async () => {
      await browser.storage.local.set({ bridgeCode: message.code });
      startPolling();
    });
  }
  if (message?.type === "disconnect") {
    clearInterval(timer);
    return Promise.all([
      browser.storage.local.remove("bridgeCode"),
      browser.alarms.clear(ALARM)
    ]);
  }
  return undefined;
});

void restorePairing();
