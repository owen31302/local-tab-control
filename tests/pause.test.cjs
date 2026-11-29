const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const { createContext, runInContext } = require("node:vm");

const extension = join(__dirname, "..", "firefox-tab-controls");
const bridgeSource = readFileSync(join(extension, "bridge.js"), "utf8");
const pageSource = readFileSync(join(extension, "page-interaction.js"), "utf8");
const page = "http://127.0.0.1:47653/test";

function makeHarness() {
  const storage = { bridgeCode: "test-pairing" };
  const replies = new Map();
  const timers = [];
  let queued;
  let listener;
  let clicks = 0;
  let targetEnabled = false;

  const document = {
    visibilityState: "visible",
    defaultView: { innerWidth: 100, innerHeight: 100 },
    querySelectorAll: selector => selector === "#target" || selector === "*" ? [target] : [],
    elementFromPoint: () => target,
  };
  const target = {
    ownerDocument: document,
    isConnected: true,
    tagName: "BUTTON",
    type: "button",
    matches: selector => selector.startsWith(":disabled") ? !targetEnabled : selector.startsWith("a[href]"),
    getRootNode: () => document,
    checkVisibility: () => true,
    getBoundingClientRect: () => ({ left: 10, top: 10, right: 30, bottom: 30 }),
    click: () => { clicks++; },
  };
  const content = createContext({
    document,
    location: new URL(page),
    performance: { now: () => 0, timeOrigin: 1 },
    setTimeout: callback => timers.push(callback),
    browser: {
      runtime: { sendMessage: message => listener(message, { tab: { id: 5 }, frameId: 0 }) },
    },
  });
  runInContext(pageSource, content);

  const background = createContext({
    AbortSignal,
    interactWithPage: content.interactWithPage,
    setInterval() {},
    clearInterval() {},
    fetch: async (url, request) => {
      const path = new URL(url).pathname;
      if (path === "/poll") {
        const command = queued ?? {};
        queued = undefined;
        return { ok: true, json: async () => command };
      }
      replies.set(path, JSON.parse(request.body));
      return { ok: true };
    },
    browser: {
      alarms: { create() {}, onAlarm: { addListener() {} } },
      runtime: {
        getURL: path => "moz-extension://extension/" + path,
        onStartup: { addListener() {} },
        onMessage: { addListener: handler => { listener = handler; } },
      },
      scripting: {
        executeScript: async ({ args }) => {
          try {
            return [{ result: await content.interactWithPage(...args) }];
          } catch (error) {
            return [{ error: { message: error.message } }];
          }
        },
      },
      storage: { local: {
        get: async keys => Object.fromEntries([keys].flat().map(key => [key, storage[key]])),
        set: async values => Object.assign(storage, values),
      } },
      tabs: { query: async () => [{ id: 5, url: page }] },
    },
  });
  runInContext(bridgeSource, background);

  return {
    storage,
    reply: id => replies.get("/result/" + id),
    clickCount: () => clicks,
    enableTarget: () => { targetEnabled = true; },
    queueClick: id => { queued = { action: "click-locator", id, options: {
      page, locator: { kind: "css", value: "#target" },
    } }; },
    poll: () => runInContext("poll()", background),
    toggle: enabled => listener(
      { type: "set-commands-enabled", enabled }, { url: "moz-extension://extension/popup.html" }),
    async waitForClickRetry() {
      await new Promise(setImmediate);
      assert.equal(timers.length, 1, "the click must be awaiting its next check");
    },
    async finishClick(action) {
      let finished = false;
      void action.then(() => { finished = true; });
      for (let retry = 0; !finished && retry < 3; retry++) {
        timers.shift()?.();
        await new Promise(setImmediate);
      }
      assert.ok(finished, "the click must finish after the target is enabled");
      await action;
    },
  };
}

async function pauseWaitingClick(harness) {
  await new Promise(setImmediate); // Let the background finish its startup poll.
  harness.queueClick("waiting");
  const action = harness.poll();
  // The simulated timer records a retry only once the injected code is waiting.
  await harness.waitForClickRetry();
  const off = harness.toggle(false);
  harness.enableTarget();
  await Promise.all([off, harness.finishClick(action)]);
  assert.equal(harness.clickCount(), 0);
  assert.match(harness.reply("waiting"), /local control is paused/i);
}

test("Off cancels an in-flight click even when the target becomes enabled", { timeout: 3000 }, async () => {
  await pauseWaitingClick(makeHarness());
});

test("On keeps pairing, discards clicks from Off, and lets a fresh click proceed", { timeout: 3000 }, async () => {
  const harness = makeHarness();
  await new Promise(setImmediate);
  await harness.toggle(false);
  harness.enableTarget();
  harness.queueClick("queued-while-off");
  await harness.toggle(true);
  await new Promise(setImmediate);
  assert.equal(harness.storage.bridgeCode, "test-pairing");
  assert.match(harness.reply("queued-while-off"), /local control is paused/i);
  assert.equal(harness.clickCount(), 0);

  harness.queueClick("fresh");
  const action = harness.poll();
  await harness.finishClick(action);
  assert.equal(harness.reply("fresh").performed, "click");
  assert.equal(harness.clickCount(), 1);
});
