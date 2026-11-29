const ROOT = "http://127.0.0.1:47653";
const ALARM = "local-bridge";
const TEST_PAGE = ROOT + "/test";
const PAGE_ACTIONS = ["top", "bottom", "highlight", "clear"];
const WAITING_CLICK_ACTIONS = ["click", "click-wait", "click-locator", "double-click", "click-download"];
const TARGETED_ACTIONS = [
  "read-page", "video-stats", "click", "fill", "reload", "context-menu",
  "right-click-test", "right-click", "click-wait", "upload", "locate", "click-locator",
  "screenshot", "download", "wait-popup", "press-key", "browser-shortcut", "click-download",
  "wait-for", "wait-all", "form-control", "scroll-to", "focus-element", "double-click", "type-text"
];
let timer;
let polling = false;
let pauseRequested = false;
let pauseRevision = 0;
let activeClick;
const PAUSED_RESULT = "Local control is paused. Turn it on in the Firefox toolbar and try again.";

function wasPaused(revision) {
  return pauseRequested || revision !== pauseRevision;
}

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

function httpUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error("INVALID_URL");
  }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
    throw new Error("INVALID_URL");
  }
  return url;
}

async function waitForTabChange(tab, mode, destination, existingTabs, timeout = 12000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const tabs = await browser.tabs.query(mode === "popup" ? {} : { windowId: tab.windowId });
    const arrived = tabs.filter(candidate =>
      !candidate.incognito && candidate.status === "complete" && candidate.url === destination &&
      (mode === "navigation" ? candidate.id === tab.id :
        !existingTabs.has(candidate.id) &&
        (candidate.openerTabId === undefined || candidate.openerTabId === tab.id)));
    if (arrived.length === 1) {
      return mode;
    }
    if (arrived.length > 1) {
      throw new Error("POPUP_AMBIGUOUS");
    }
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  throw new Error("TAB_WAIT_TIMEOUT");
}

async function screenshot(tab, options) {
  const mode = options.mode ?? "viewport";
  if (!["viewport", "element", "full"].includes(mode)) {
    throw new Error("SCREENSHOT_MODE");
  }
  let switched = false;
  const activated = event => {
    if (event.windowId === tab.windowId && event.tabId !== tab.id) {
      switched = true;
    }
  };
  browser.tabs.onActivated.addListener(activated);
  try {
    const details = { format: "png" };
    if (mode !== "viewport") {
      const [geometry] = await executeInTab(tab, "screenshot-geometry", { ...options, mode });
      if (!geometry?.result) {
        throw new Error(geometry?.error?.message ?? "NO_RESULT");
      }
      details.rect = geometry.result;
      details.scale = 1;
      const { width, height } = details.rect;
      if (width > 16384 || height > 16384 || width * height > 32_000_000) {
        throw new Error("SCREENSHOT_SIZE");
      }
    }
    const current = await browser.tabs.get(tab.id);
    if (switched || !current.active || current.url !== tab.url) {
      throw new Error("WRONG_PAGE");
    }
    let data;
    try {
      data = await browser.tabs.captureVisibleTab(tab.windowId, details);
    } catch {
      throw new Error("SCREENSHOT_PERMISSION");
    }
    const after = await browser.tabs.get(tab.id);
    if (switched || !after.active || after.url !== tab.url) {
      throw new Error("WRONG_PAGE");
    }
    const prefix = "data:image/png;base64,";
    if (!data.startsWith(prefix) || data.length > 8_000_000) {
      throw new Error("SCREENSHOT_SIZE");
    }
    return { performed: "screenshot", mode, png: data.slice(prefix.length) };
  } finally {
    browser.tabs.onActivated.removeListener(activated);
  }
}

async function waitForDownload(id, performed) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const [item] = await browser.downloads.search({ id });
    if (item?.state === "complete") {
      return { performed, filename: item.filename, size: item.fileSize };
    }
    if (item?.state === "interrupted") {
      throw new Error("DOWNLOAD_INTERRUPTED");
    }
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw new Error("DOWNLOAD_WAIT_TIMEOUT");
}

function executeInTab(tab, action, options, click) {
  const pageAction = PAGE_ACTIONS.includes(action);
  if (click) {
    if (wasPaused(click.revision)) throw new Error("CONTROL_PAUSED");
    click.tabId = tab.id;
  }
  const execution = browser.scripting.executeScript({
    target: { tabId: tab.id },
    func: pageAction ? controlPage : interactWithPage,
    args: pageAction ? [action] : [action, options, click?.id ?? null]
  });
  if (click) click.executing = execution;
  return execution;
}

async function clickAndTrackDownload(tab, options, click) {
  const expected = httpUrl(options.url).href;
  const source = new URL(tab.url);
  const matches = new Set();
  const created = item => {
    if (item.incognito || item.url !== expected) {
      return;
    }
    if (item.referrer) {
      const referrer = new URL(item.referrer);
      if (referrer.origin !== source.origin ||
          (referrer.pathname !== source.pathname && referrer.pathname !== "/")) {
        return;
      }
    }
    matches.add(item.id);
  };
  browser.downloads.onCreated.addListener(created);
  try {
    const [result] = await executeInTab(tab, "click-locator", {
      page: options.page,
      locator: options.locator
    }, click);
    if (result?.result?.performed !== "click") {
      throw new Error(result?.error?.message ?? "NO_RESULT");
    }
    const deadline = Date.now() + 12000;
    while (!matches.size && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 150));
    }
    if (!matches.size) {
      throw new Error("DOWNLOAD_NOT_STARTED");
    }
    if (matches.size !== 1) {
      throw new Error("DOWNLOAD_AMBIGUOUS");
    }
    const resultItem = await waitForDownload(matches.values().next().value, "click-download");
    if (matches.size !== 1) {
      throw new Error("DOWNLOAD_AMBIGUOUS");
    }
    return resultItem;
  } finally {
    browser.downloads.onCreated.removeListener(created);
  }
}

async function controlActiveTab(action, options = {}, click) {
  if (action === "list-tabs") {
    const tabs = await browser.tabs.query({ hidden: false });
    return { tabs: tabs.filter(item => !item.incognito && /^https?:/.test(item.url || ""))
      .map(item => ({
        id: item.id, windowId: item.windowId, active: item.active,
        title: (item.title || "").slice(0, 120), page: item.url.split(/[?#]/, 1)[0].slice(0, 300)
      })) };
  }
  if (action === "switch-tab" || action === "close-tab") {
    if (!Number.isSafeInteger(options.tabId)) {
      throw new Error("NO_TAB");
    }
    const target = await browser.tabs.get(options.tabId).catch(() => null);
    if (!target || target.incognito || target.hidden || !/^https?:/.test(target.url || "")) {
      throw new Error("NO_TAB");
    }
    if (action === "close-tab") {
      if (target.url !== httpUrl(options.page).href) {
        throw new Error("CLOSE_WRONG_PAGE");
      }
      await browser.tabs.remove(target.id);
      const remaining = await browser.tabs.get(target.id).catch(() => null);
      if (remaining) {
        throw new Error("TAB_NOT_CLOSED");
      }
      return { performed: "close-tab", tabId: target.id };
    }
    await browser.tabs.update(target.id, { active: true });
    await browser.windows.update(target.windowId, { focused: true });
    const selected = await browser.tabs.get(target.id);
    if (!selected.active) {
      throw new Error("NO_TAB");
    }
    return { performed: "switch-tab", tabId: selected.id };
  }
  const [tab] = await browser.tabs.query({ active: true, lastFocusedWindow: true });
  if (!Number.isInteger(tab?.id) || tab.incognito) {
    throw new Error("NO_TAB");
  }

  if (action === "open-url") {
    const url = httpUrl(options.page);
    const opened = await browser.tabs.create({ windowId: tab.windowId, url: url.href, active: true });
    return { performed: "open-url", tabId: opened.id };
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
  const targeted = TARGETED_ACTIONS.includes(action);
  if ((!PAGE_ACTIONS.includes(action) && !targeted) || !/^https?:/.test(tab.url || "")) {
    throw new Error("UNAVAILABLE_PAGE");
  }

  if (targeted && (typeof options.page !== "string" ||
      tab.url.split(/[?#]/, 1)[0] !== options.page)) {
    throw new Error("WRONG_PAGE");
  }

  if ((action === "right-click" || action === "right-click-test") &&
      (!(await browser.windows.get(tab.windowId)).focused ||
       (action === "right-click-test" && tab.url !== TEST_PAGE))) {
    throw new Error("NATIVE_NOT_FOCUSED");
  }
  if (action === "reload") {
    await browser.tabs.reload(tab.id);
    return { performed: "reload" };
  }
  if (action === "screenshot") {
    return screenshot(tab, options);
  }
  if (action === "download") {
    const url = httpUrl(options.url);
    const id = await browser.downloads.download({ url: url.href, conflictAction: "uniquify", saveAs: false });
    return waitForDownload(id, "download");
  }
  if (action === "click-download") {
    return clickAndTrackDownload(tab, options, click);
  }
  if (action === "browser-shortcut") {
    switch (options.shortcut) {
      case "Control+r": await browser.tabs.reload(tab.id); break;
      case "Alt+ArrowLeft": await browser.tabs.goBack(tab.id); break;
      case "Alt+ArrowRight": await browser.tabs.goForward(tab.id); break;
      default: throw new Error("INVALID_SHORTCUT");
    }
    return { performed: "browser-shortcut", shortcut: options.shortcut };
  }
  if (action === "wait-popup") {
    const destination = httpUrl(options.destination).href;
    const existingTabs = new Set((await browser.tabs.query({})).map(item => item.id));
    const completed = await waitForTabChange(tab, "popup", destination, existingTabs, 30000);
    return { performed: "wait-popup", completed };
  }

  const wait = action === "click-locator" && options.wait;
  const destination = wait ? httpUrl(options.destination).href : null;
  if (wait && (!["navigation", "popup"].includes(wait) ||
      (wait === "navigation" && destination === tab.url))) {
    throw new Error("INVALID_WAIT");
  }
  const existingTabs = wait === "popup"
    ? new Set((await browser.tabs.query({})).map(item => item.id))
    : new Set();
  const clickResult = async () => ({
    performed: "click",
    completed: await waitForTabChange(tab, wait, destination, existingTabs)
  });

  let result;
  try {
    [result] = await executeInTab(tab, action, options, click);
  } catch (error) {
    // A click that navigates can end the old document before its reply arrives.
    if (wait !== "navigation" || !/abort|destroy|unload|removed|closed/i.test(error.message)) {
      throw error;
    }
    return clickResult();
  }
  if (!result?.result) {
    if (result?.error?.message) {
      throw new Error(result.error.message);
    }
    if (wait === "navigation") {
      return clickResult();
    }
    throw new Error("NO_RESULT");
  }
  if (wait === "popup" && result.result.openInNewTab) {
    const linkUrl = httpUrl(result.result.openInNewTab).href;
    const current = await browser.tabs.get(tab.id);
    if (linkUrl !== destination || !current.active || current.url !== tab.url) {
      throw new Error("POPUP_LINK_CHANGED");
    }
    if (wasPaused(click.revision)) throw new Error("CONTROL_PAUSED");
    const opened = await browser.tabs.create({ windowId: tab.windowId, url: linkUrl, active: true });
    const deadline = Date.now() + 12000;
    while (Date.now() < deadline) {
      const candidate = await browser.tabs.get(opened.id);
      if (candidate.url === destination && candidate.status === "complete") {
        return { performed: "open-popup-link", completed: "popup" };
      }
      await new Promise(resolve => setTimeout(resolve, 150));
    }
    throw new Error("TAB_WAIT_TIMEOUT");
  }
  return wait ? clickResult() : result.result;
}

async function poll() {
  if (polling) {
    return;
  }
  polling = true;
  try {
    const revision = pauseRevision;
    const { bridgeCode, commandsEnabled } = await browser.storage.local.get(["bridgeCode", "commandsEnabled"]);
    if (!bridgeCode) {
      return;
    }
    const response = await request("/poll", bridgeCode);
    const { action, id, options } = await response.json();
    if (!action) {
      return;
    }
    const current = await browser.storage.local.get(["bridgeCode", "commandsEnabled"]);
    if (current.bridgeCode !== bridgeCode) {
      return;
    }
    if (commandsEnabled === false || current.commandsEnabled === false ||
        wasPaused(revision)) {
      await reportPaused(bridgeCode, id);
      return;
    }

    let result;
    activeClick = WAITING_CLICK_ACTIONS.includes(action) ? { id, revision } : undefined;
    try {
      result = await controlActiveTab(action, options, activeClick);
    } catch (error) {
      const messages = {
        CONTROL_PAUSED: PAUSED_RESULT,
        NO_TAB: "No eligible active tab was found.",
        UNAVAILABLE_PAGE: "Firefox did not expose the active tab's address, or the tab is not a regular website.",
        WRONG_PAGE: "The active tab does not match the requested page. The action was canceled.",
        CLOSE_WRONG_PAGE: "The tab ID has a different URL. No tab was closed.",
        TAB_NOT_CLOSED: "Firefox kept the requested tab open.",
        INVALID_URL: "Enter an HTTP or HTTPS URL without embedded credentials.",
        NO_RESULT: "Firefox received the action, but the page returned no result.",
        CLICK_TIMEOUT: "The target did not become safe to click before the timeout.",
        TARGET_CHANGED: "The page or control changed. Read the page again before acting.",
        UPLOAD_INVALID: "Choose a visible, enabled file input, and supply a file no larger than 1 MiB.",
        LOCATOR_INVALID: "Use CSS, exact text, a role and name, a form label, or a test ID.",
        WAIT_INVALID: "Use 1 to 20 supported conditions, valid locators, and a timeout between 1 and 30000 ms.",
        WAIT_VALUE_UNSUPPORTED: "Value checks require a supported form field and exclude sensitive fields.",
        LOCATOR_AMBIGUOUS: "More than one element matched. Use a more specific locator.",
        SCOPE_AMBIGUOUS: "More than one section matched. Specify one scope.",
        FORM_CONTROL_UNAVAILABLE: "The form control is missing, unavailable, or does not support that operation.",
        FORM_OPTION_UNAVAILABLE: "The requested option is missing or disabled.",
        ELEMENT_UNAVAILABLE: "The target element is missing, hidden, disabled, or outside the viewport.",
        ELEMENT_NOT_FOCUSED: "Firefox could not focus the requested element.",
        TYPE_TEXT_INVALID: "Type 1 to 200 printable characters into a supported, editable, non-sensitive text field.",
        FRAME_UNAVAILABLE: "The requested iframe is unavailable or belongs to a different origin.",
        INVALID_WAIT: "Choose navigation or popup and provide a different expected URL for navigation.",
        TAB_WAIT_TIMEOUT: "The expected page or popup did not finish loading in time.",
        POPUP_AMBIGUOUS: "More than one new tab matched the expected popup URL.",
        POPUP_LINK_CHANGED: "The popup link no longer matches the expected URL or active tab.",
        SCREENSHOT_PERMISSION: "Open the Local Tab Control toolbar button in the target tab first, then try the screenshot again.",
        SCREENSHOT_SIZE: "The screenshot exceeds the local bridge's image limits.",
        SCREENSHOT_MODE: "Choose viewport, full-page, or element screenshot mode.",
        SCREENSHOT_ELEMENT: "The target element is missing, hidden, or has no area on the page.",
        DOWNLOAD_INTERRUPTED: "Firefox reported that the download was interrupted.",
        DOWNLOAD_NOT_STARTED: "Firefox did not start a download from the expected URL.",
        DOWNLOAD_AMBIGUOUS: "More than one download matched the requested URL.",
        DOWNLOAD_WAIT_TIMEOUT: "The download did not finish within 15 seconds. Check Firefox Downloads.",
        INVALID_SHORTCUT: "The requested keyboard shortcut is unsupported.",
        NATIVE_NOT_FOCUSED: "The target Firefox tab must be in the foreground.",
        NATIVE_SCALE: "Native right-click requires Firefox to report 1× display scale.",
        RIGHT_CLICK_TARGET_HIDDEN: "The right-click target is offscreen or covered.",
        NO_VIDEO: "No active video was found in the current page."
      };
      result = Object.hasOwn(messages, error.message)
        ? messages[error.message] : "Firefox could not perform this action on the current page.";
    }
    // Return completed click results even if Off was pressed during follow-up.
    if (wasPaused(revision) && !activeClick?.authorized) {
      await reportPaused(bridgeCode, id);
    } else {
      await request(id ? `/result/${id}` : "/result", bridgeCode,
        id ? JSON.stringify(result) : result);
    }
  } catch {
    // The local service can be stopped independently of Firefox.
  } finally {
    activeClick = undefined;
    polling = false;
  }
}

function reportPaused(bridgeCode, id) {
  return id ? request(`/result/${id}`, bridgeCode, JSON.stringify(PAUSED_RESULT)) : undefined;
}

async function setCommandsEnabled(enabled) {
  if (!enabled) {
    pauseRequested = true;
    pauseRevision++;
    try {
      await browser.storage.local.set({ commandsEnabled: false });
    } catch (error) {
      pauseRequested = false;
      throw error;
    }
    await activeClick?.executing?.catch(() => {});
    return;
  }

  const { bridgeCode } = await browser.storage.local.get("bridgeCode");
  if (!bridgeCode) throw new Error("Pairing is required");
  // Reject any request still queued before resuming browser actions.
  try {
    const response = await request("/poll", bridgeCode);
    const { id } = await response.json();
    await reportPaused(bridgeCode, id);
  } catch {
    // Users can still enable the extension while the companion is offline.
  }
  await browser.storage.local.set({ commandsEnabled: true });
  pauseRequested = false;
  void poll();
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
  if (message?.type === "check-waiting-click") {
    const click = activeClick;
    const allowed = Boolean(click?.id && click.id === message.id && sender.tab?.id === click.tabId &&
      sender.frameId === 0 && !wasPaused(click.revision));
    if (allowed && message.commit === true) click.authorized = true;
    return Promise.resolve(allowed);
  }
  if (sender.url !== browser.runtime.getURL("popup.html")) {
    return undefined;
  }
  if (message?.type === "pair" && /^[a-f0-9]{32}$/.test(message.code)) {
    return request("/check", message.code).then(async () => {
      await browser.storage.local.set({ bridgeCode: message.code, commandsEnabled: true });
      pauseRequested = false;
      startPolling();
    });
  }
  if (message?.type === "set-commands-enabled" && typeof message.enabled === "boolean") {
    return setCommandsEnabled(message.enabled);
  }
  if (message?.type === "disconnect") {
    pauseRequested = true;
    pauseRevision++;
    clearInterval(timer);
    return Promise.all([
      browser.storage.local.remove(["bridgeCode", "commandsEnabled"]),
      browser.alarms.clear(ALARM)
    ]);
  }
  return undefined;
});

void restorePairing();
