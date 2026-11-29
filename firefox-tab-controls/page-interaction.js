async function interactWithPage(action, options, clickId) {
  const normalize = value => String(value ?? "").replace(/\s+/g, " ").trim();
  const page = `${location.origin}${location.pathname}`;
  if (options.page !== page) {
    throw new Error("WRONG_PAGE");
  }
  if (action === "press-key") {
    const { key, modifiers } = options;
    const namedKeys = ["Enter", "Escape", "Tab", "Backspace", "Delete", "Home", "End",
      "PageUp", "PageDown", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"];
    const supportedKey = typeof key === "string" && (
      [...key].length === 1 || namedKeys.includes(key) || /^F(?:[1-9]|1[0-2])$/.test(key)
    );
    if (document.visibilityState !== "visible" || !supportedKey || !Array.isArray(modifiers) ||
        modifiers.some(value => !["Control", "Alt", "Shift", "Meta"].includes(value))) {
      throw new Error("INVALID_SHORTCUT");
    }
    const code = /^[a-z]$/i.test(key) ? "Key" + key.toUpperCase() :
      /^[0-9]$/.test(key) ? "Digit" + key : key === " " ? "Space" : key;
    const target = document.activeElement || document.body;
    const keyboard = {
      key, code, view: window, bubbles: true, cancelable: true, composed: true,
      ctrlKey: modifiers.includes("Control"), altKey: modifiers.includes("Alt"),
      shiftKey: modifiers.includes("Shift"), metaKey: modifiers.includes("Meta")
    };
    const handled = !target.dispatchEvent(new KeyboardEvent("keydown", keyboard));
    target.dispatchEvent(new KeyboardEvent("keyup", keyboard));
    return { performed: "press-key", defaultPrevented: handled };
  }
  if (action === "video-stats") {
    const videos = [...document.querySelectorAll("video")].filter(video =>
      video.readyState >= 2 && video.videoWidth > 0 &&
      video.checkVisibility({ visibilityProperty: true }));
    const video = videos.find(item => !item.paused && !item.ended) ||
      (videos.length === 1 ? videos[0] : null);
    if (!video) {
      throw new Error("NO_VIDEO");
    }
    const quality = video.getVideoPlaybackQuality();
    return {
      page,
      width: video.videoWidth,
      height: video.videoHeight,
      paused: video.paused,
      ended: video.ended,
      currentTime: video.currentTime,
      totalFrames: quality.totalVideoFrames,
      droppedFrames: quality.droppedVideoFrames
    };
  }
  function visiblePoint(target) {
    if (!target) {
      throw new Error("RIGHT_CLICK_TARGET_HIDDEN");
    }
    const rect = target.getBoundingClientRect();
    const x = (Math.max(0, rect.left) + Math.min(innerWidth, rect.right)) / 2;
    const y = (Math.max(0, rect.top) + Math.min(innerHeight, rect.bottom)) / 2;
    if (!target.contains(document.elementFromPoint(x, y))) {
      throw new Error("RIGHT_CLICK_TARGET_HIDDEN");
    }
    return { x, y };
  }

  function nativePosition(target) {
    if (!document.hasFocus() || document.visibilityState !== "visible") {
      throw new Error("NATIVE_NOT_FOCUSED");
    }
    if (devicePixelRatio !== 1) {
      throw new Error("NATIVE_SCALE");
    }
    if (!document.title.trim()) {
      throw new Error("RIGHT_CLICK_TARGET_HIDDEN");
    }
    const { x, y } = visiblePoint(target);
    const screenX = Math.round(window.mozInnerScreenX + x);
    const screenY = Math.round(window.mozInnerScreenY + y);
    if (!Number.isSafeInteger(screenX) || !Number.isSafeInteger(screenY)) {
      throw new Error("RIGHT_CLICK_TARGET_HIDDEN");
    }
    const previous = globalThis.localTabControlNativeClick;
    previous?.observer.abort();
    const observer = new AbortController();
    const observation = { observer, received: false };
    globalThis.localTabControlNativeClick = observation;
    target.addEventListener("contextmenu", event => {
      if (event.isTrusted && event.button === 2) {
        observation.received = true;
        observer.abort();
      }
    }, { capture: true, signal: observer.signal });
    setTimeout(() => observer.abort(), 5000);
    return { nativePoint: [screenX, screenY], title: document.title };
  }
  if (action === "right-click-test") {
    return nativePosition(document.getElementById("native-right-click-target"));
  }
  const revision = performance.timeOrigin;
  const controlSelector = "a[href], button, [role='button'], input, textarea";
  function visibleTargets(selector) {
    return [...document.querySelectorAll(selector)].filter(element =>
      element.checkVisibility({ visibilityProperty: true }) &&
      !element.matches(":disabled, [aria-disabled='true']") && !element.closest("[inert]"))
      .slice(0, 75);
  }
  const rightClickSelector = controlSelector + ", img, h1, h2, h3";

  function referencedLabel(element) {
    return (element.getAttribute("aria-labelledby") || "").split(/\s+/)
      .map(id => element.getRootNode().getElementById(id)?.textContent).filter(Boolean).join(" ");
  }

  function describe(element, index) {
    const label = normalize(referencedLabel(element) || element.getAttribute("aria-label") ||
      [...(element.labels || [])].map(item => item.innerText).join(" ") ||
      element.innerText || element.getAttribute("alt") ||
      element.getAttribute("placeholder")).slice(0, 120);
    const type = element.tagName === "INPUT" ? element.type : element.tagName.toLowerCase();
    return { index, label, type };
  }

  function acceptsClick(element) {
    return element.matches("a[href], button, [role='button']") &&
      !element.matches("input, [download]") &&
      (element.tagName !== "BUTTON" || element.type === "button" || !element.form) &&
      (element.tagName !== "A" || /^https?:/.test(element.href));
  }

  function roleOf(element) {
    if (element.hasAttribute("role")) {
      return element.getAttribute("role").trim().split(/\s+/)[0];
    }
    if (element.matches("a[href]")) return "link";
    if (element.matches("button, input[type='button'], input[type='submit']")) return "button";
    if (element.matches("h1, h2, h3, h4, h5, h6")) return "heading";
    if (element.matches("select")) return element.multiple || element.size > 1 ? "listbox" : "combobox";
    if (element.matches("input[type='radio']")) return "radio";
    if (element.matches("textarea, input[type='text'], input:not([type])")) return "textbox";
    if (element.matches("input[type='search']")) return "searchbox";
    if (element.matches("input[type='checkbox']")) return "checkbox";
    if (element.matches("img")) return "img";
    if (element.isContentEditable && element.hasAttribute("contenteditable")) return "textbox";
    return "";
  }

  function locatorMatches(locator = options.locator) {
    const { kind, value, name, frame, scope, hasText } = locator ?? {};
    if (typeof value !== "string" || !value.trim() ||
        (hasText != null && (typeof hasText !== "string" || !normalize(hasText))) ||
        (kind === "role" && (typeof name !== "string" || !name.trim()))) {
      throw new Error("LOCATOR_INVALID");
    }
    function query(root, selector) {
      const matches = [...root.querySelectorAll(selector)];
      const hosts = [root, ...root.querySelectorAll("*")];
      for (const host of hosts) {
        if (host.shadowRoot) matches.push(...query(host.shadowRoot, selector));
      }
      return matches;
    }
    function renderedText(element) {
      return normalize(element.innerText || element.shadowRoot?.textContent);
    }
    let root = document;
    try {
      if (frame) {
        const frames = query(root, frame);
        if (frames.length !== 1 || frames[0].tagName !== "IFRAME" || !frames[0].contentDocument) {
          throw new Error("FRAME_UNAVAILABLE");
        }
        root = frames[0].contentDocument;
      }
      if (scope) {
        const scopes = query(root, scope);
        if (!scopes.length) return [];
        if (scopes.length > 1) throw new Error("SCOPE_AMBIGUOUS");
        root = scopes[0];
      }
      let matches;
      switch (kind) {
        case "css": matches = query(root, value); break;
        case "testid": matches = query(root, "[data-testid]")
          .filter(item => item.getAttribute("data-testid") === value); break;
        case "label": matches = query(root, "input, textarea, select, button, output, meter, progress")
          .filter(item => [...(item.labels || [])].some(label => renderedText(label) === normalize(value)) ||
            normalize(item.getAttribute("aria-label")) === normalize(value) ||
            normalize(referencedLabel(item)) === normalize(value)); break;
        case "text":
        case "role": {
          const candidates = query(root,
            "a[href], button, input, textarea, select, [role], [contenteditable], h1, h2, h3, h4, h5, h6, img, label, p, span");
          if (kind === "role") {
            matches = candidates.filter(item => roleOf(item) === value && describe(item).label === normalize(name));
          } else {
            const exact = candidates.filter(item => renderedText(item) === normalize(value));
            matches = exact.filter(item => !exact.some(other => item !== other && item.contains(other)));
          }
          break;
        }
        default: throw new Error("LOCATOR_INVALID");
      }
      return hasText == null ? matches : matches.filter(item => renderedText(item).includes(normalize(hasText)));
    } catch (error) {
      if (["FRAME_UNAVAILABLE", "SCOPE_AMBIGUOUS"].includes(error.message)) throw error;
    }
    throw new Error("LOCATOR_INVALID");
  }

  const isVisible = element =>
    element.checkVisibility({ visibilityProperty: true, opacityProperty: true });

  function isEnabled(element) {
    for (let current = element; current; current = current.assignedSlot ||
        current.parentElement || current.getRootNode().host) {
      if (current.matches(":disabled, [inert], [aria-disabled='true']")) return false;
    }
    return true;
  }

  function hitTest(root, x, y) {
    let hit = root.elementFromPoint(x, y);
    while (hit?.shadowRoot) {
      const inner = hit.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === hit || inner.getRootNode() !== hit.shadowRoot) break;
      hit = inner;
    }
    return hit;
  }

  function receivesPoint(element, hit) {
    for (let current = hit; current; current = current.assignedSlot ||
        current.parentElement || current.getRootNode().host) {
      if (current === element) return true;
    }
    return false;
  }

  function isSensitiveField(element) {
    return element.matches("input[type='password'], input[type='file'], input[type='hidden']") ||
      /password|passcode|one-time|otp|secret|token|credit|card|cc-|verification/i.test(
        [element.autocomplete, element.name, describe(element).label].join(" "));
  }

  if (["scroll-to", "focus-element", "type-text"].includes(action)) {
    const matches = locatorMatches();
    if (matches.length > 1) throw new Error("LOCATOR_AMBIGUOUS");
    const [element] = matches;
    if (!element || !isVisible(element) || document.visibilityState !== "visible") {
      throw new Error("ELEMENT_UNAVAILABLE");
    }
    if (action === "scroll-to") {
      element.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
      const { left, top, right, bottom } = element.getBoundingClientRect();
      const view = element.ownerDocument.defaultView;
      if (right <= 0 || bottom <= 0 || left >= view.innerWidth || top >= view.innerHeight) {
        throw new Error("ELEMENT_UNAVAILABLE");
      }
      return { performed: action };
    }
    const text = typeof options.text === "string" ? [...options.text] : [];
    const canType = () => element.matches("textarea, input:is([type='text' i], [type='search' i], [type='tel' i], [type='url' i], :not([type]))") &&
      !element.readOnly && !isSensitiveField(element);
    if (action === "type-text" && (!text.length || text.length > 200 ||
        /[\x00-\x1f\x7f-\x9f]/.test(options.text) || !canType())) {
      throw new Error("TYPE_TEXT_INVALID");
    }
    if (!isEnabled(element) || typeof element.focus !== "function") {
      throw new Error("ELEMENT_UNAVAILABLE");
    }
    const focused = () => {
      if (!element.isConnected || element.getRootNode().activeElement !== element) return false;
      const frame = element.ownerDocument.defaultView.frameElement;
      if (frame && frame.getRootNode().activeElement !== frame) return false;
      return document.visibilityState === "visible";
    };
    element.focus();
    if (!focused()) throw new Error("ELEMENT_NOT_FOCUSED");
    if (action === "focus-element") return { performed: action, focused: true };

    const view = element.ownerDocument.defaultView;
    const checkTarget = () => {
      if (!focused() || !canType() || !isEnabled(element) || !isVisible(element)) {
        throw new Error("TARGET_CHANGED");
      }
    };
    let inserted = 0;
    for (const key of text) {
      checkTarget();
      const sendKey = type => element.dispatchEvent(new view.KeyboardEvent(type, {
        key, bubbles: true, cancelable: true, composed: true
      }));
      const sendInput = type => element.dispatchEvent(new view.InputEvent(type, {
        data: key, inputType: "insertText", bubbles: true, composed: true,
        cancelable: type === "beforeinput"
      }));
      if (sendKey("keydown") && sendKey("keypress") && sendInput("beforeinput")) {
        checkTarget();
        const { selectionStart, selectionEnd, maxLength } = element;
        if (maxLength < 0 || element.value.length - (selectionEnd - selectionStart) + key.length <= maxLength) {
          element.setRangeText(key, selectionStart, selectionEnd, "end");
          inserted++;
          sendInput("input");
        }
      }
      if (element.isConnected) sendKey("keyup");
    }
    return { performed: action, inserted };
  }

  if (action === "wait-for" || action === "wait-all") {
    const { timeoutMs } = options;
    const conditions = action === "wait-all" ? options.conditions : [options];
    function validCondition(item) {
      if (!item || typeof item !== "object") return false;
      const { condition, expected, locator } = item;
      return ["text", "visible", "hidden", "value", "checked", "selected"].includes(condition) &&
        (locator || condition === "text") &&
        (condition !== "checked" || typeof expected === "boolean") &&
        (!["text", "value", "selected"].includes(condition) ||
          (typeof expected === "string" && (condition !== "text" || Boolean(normalize(expected)))));
    }
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30000 ||
        !Array.isArray(conditions) || !conditions.length || conditions.length > 20 ||
        !conditions.every(validCondition)) {
      throw new Error("WAIT_INVALID");
    }

    function observe({ condition, expected, locator }) {
      const matches = locator ? locatorMatches(locator) : [document.body].filter(Boolean);
      if (matches.length > 1) {
        return { matched: false, lastObservation: `Locator matched ${matches.length} elements; one is required.` };
      }
      const [element] = matches;
      if (!element) {
        return { matched: condition === "hidden", lastObservation: "No element matched the locator." };
      }
      if (condition === "visible" || condition === "hidden") {
        const visible = isVisible(element);
        return { matched: visible === (condition === "visible"),
          lastObservation: visible ? "The element is still visible." : "The element is hidden." };
      }
      if (condition === "text") {
        const matched = isVisible(element) && normalize(element.innerText).includes(normalize(expected));
        return { matched, lastObservation: matched ? "The expected text is visible." :
          "The expected visible text has not appeared." };
      }
      if (condition === "checked") {
        if (!element.matches("input[type='checkbox'], input[type='radio']")) {
          throw new Error("WAIT_VALUE_UNSUPPORTED");
        }
        return { matched: element.checked === expected,
          lastObservation: element.checked ? "The control is checked." : "The control is unchecked." };
      }
      if (condition === "selected" && !element.matches("select")) {
        throw new Error("WAIT_VALUE_UNSUPPORTED");
      }
      const editable = element.isContentEditable && element.hasAttribute("contenteditable");
      if ((!element.matches("input, textarea, select") && !editable) || isSensitiveField(element)) {
        throw new Error("WAIT_VALUE_UNSUPPORTED");
      }
      if (condition === "selected") {
        const matched = [...element.selectedOptions].some(option => option.value === expected);
        return { matched, lastObservation: matched ? "The expected option is selected." :
          "The expected option has not been selected." };
      }
      const current = editable ? element.textContent : element.matches("input[type='checkbox'], input[type='radio']")
        ? String(element.checked) : element.value;
      const matched = current === expected;
      return { matched, lastObservation: matched ? "The form field matches the expected value." :
        "The form field does not match the expected value." };
    }

    const start = performance.now();
    while (true) {
      if (page !== location.origin + location.pathname) {
        throw new Error("TARGET_CHANGED");
      }
      const results = conditions.map((entry, index) => ({
        condition: entry.condition,
        label: typeof entry.label === "string" && entry.label.trim() ? entry.label.slice(0, 100) :
          `Condition ${index + 1}`,
        ...observe(entry)
      }));
      const matched = results.every(result => result.matched);
      const elapsed = performance.now() - start;
      if (matched || elapsed >= timeoutMs) {
        const summary = action === "wait-all" ? { matched, results } : {
          condition: results[0].condition, matched, lastObservation: results[0].lastObservation
        };
        return { performed: action, ...summary, waitedMs: Math.round(elapsed) };
      }
      await new Promise(resolve => setTimeout(resolve, Math.min(100, timeoutMs - elapsed)));
    }
  }

  if (action === "form-control") {
    const { operation, expected } = options;
    const matches = locatorMatches();
    if (matches.length !== 1) {
      throw new Error(matches.length ? "LOCATOR_AMBIGUOUS" : "FORM_CONTROL_UNAVAILABLE");
    }
    const [element] = matches;
    if (document.visibilityState !== "visible" || !isVisible(element) ||
        !isEnabled(element) ||
        isSensitiveField(element)) {
      throw new Error("FORM_CONTROL_UNAVAILABLE");
    }
    if (operation === "checked" && typeof expected === "boolean" &&
        (element.matches("input[type='checkbox']") ||
         (expected && element.matches("input[type='radio']")))) {
      if (element.checked !== expected) element.click();
      if (element.checked !== expected) throw new Error("FORM_CONTROL_UNAVAILABLE");
      return { performed: "set-checked", checked: element.checked };
    }
    const view = element.ownerDocument.defaultView;
    if (operation === "select" && typeof expected === "string" && element.matches("select")) {
      const option = [...element.options].find(item => item.value === expected && !item.matches(":disabled"));
      if (!option) throw new Error("FORM_OPTION_UNAVAILABLE");
      if (!option.selected) {
        option.selected = true;
        element.dispatchEvent(new view.Event("input", { bubbles: true }));
        element.dispatchEvent(new view.Event("change", { bubbles: true }));
      }
      if (!option.selected) throw new Error("FORM_CONTROL_UNAVAILABLE");
      return { performed: "select-option" };
    }
    if (operation === "editable" && typeof expected === "string" && expected.length <= 4096 &&
        element.isContentEditable && element.hasAttribute("contenteditable") &&
        !element.querySelector("[contenteditable], input, textarea, select, button")) {
      element.focus();
      element.textContent = expected;
      element.dispatchEvent(new view.InputEvent("input", {
        bubbles: true, composed: true, inputType: "insertReplacementText", data: expected
      }));
      if (element.textContent !== expected) throw new Error("FORM_CONTROL_UNAVAILABLE");
      return { performed: "fill-editable" };
    }
    throw new Error("FORM_CONTROL_UNAVAILABLE");
  }

  if (action === "locate") {
    const matches = locatorMatches();
    return {
      count: matches.length,
      matches: matches.slice(0, 20).map((item, index) => ({
        ...describe(item, index),
        role: roleOf(item),
        visible: isVisible(item),
        enabled: isEnabled(item)
      }))
    };
  }

  if (["click", "click-wait", "click-locator", "double-click"].includes(action)) {
    async function checkClickAllowed(commit = false) {
      if (await browser.runtime.sendMessage({ type: "check-waiting-click", id: clickId, commit }) !== true) {
        throw new Error("CONTROL_PAUSED");
      }
    }
    const usesLocator = ["click-locator", "double-click"].includes(action);
    if (!usesLocator && ((action === "click" && options.revision !== revision) ||
        typeof options.label !== "string" || (action === "click-wait" && !options.label.trim()))) {
      throw new Error("TARGET_CHANGED");
    }
    const initial = action === "click" ? visibleTargets(controlSelector)[options.index] : null;
    if (initial && (describe(initial).label !== options.label || describe(initial).type !== options.type)) {
      throw new Error("TARGET_CHANGED");
    }
    const started = performance.now();
    let previous;
    while (performance.now() - started < 8000) {
      await checkClickAllowed();
      if (page !== location.origin + location.pathname || document.visibilityState !== "visible") {
        throw new Error("TARGET_CHANGED");
      }
      const candidates = usesLocator ? locatorMatches() :
        [...document.querySelectorAll(controlSelector)].filter(item => {
        const { label, type } = describe(item);
        return label === options.label && (action === "click-wait" || type === options.type);
      });
      if (usesLocator && candidates.length > 1) {
        throw new Error("LOCATOR_AMBIGUOUS");
      }
      const element = initial
        ? (initial.isConnected && candidates.includes(initial) ? initial : null)
        : (candidates.length === 1 ? candidates[0] : null);
      const canDoubleClick = action === "double-click" && element &&
        !element.closest("a[href], input, textarea, select, label, [contenteditable], [download]") &&
        (!element.closest("button") || acceptsClick(element.closest("button")));
      if (element && (action === "double-click" ? canDoubleClick : acceptsClick(element)) &&
          isVisible(element) && isEnabled(element)) {
        const owner = element.ownerDocument;
        const { innerWidth: width, innerHeight: height, frameElement } = owner.defaultView;
        const { left, top, right, bottom } = element.getBoundingClientRect();
        const x = (Math.max(0, left) + Math.min(width, right)) / 2;
        const y = (Math.max(0, top) + Math.min(height, bottom)) / 2;
        if (right <= 0 || bottom <= 0 || left >= width || top >= height) {
          element.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
        } else if (receivesPoint(element, hitTest(owner, x, y))) {
          if (frameElement) {
            const rect = frameElement.getBoundingClientRect();
            const hit = hitTest(document, rect.left + frameElement.clientLeft + x,
                                rect.top + frameElement.clientTop + y);
            if (!hit) frameElement.scrollIntoView({ block: "center", inline: "nearest" });
            if (hit !== frameElement) {
              previous = undefined;
              await new Promise(resolve => setTimeout(resolve, 100));
              continue;
            }
          }
          const bounds = [left, top, right, bottom];
          if (previous?.element === element &&
              bounds.every((point, i) => Math.abs(point - previous.bounds[i]) < 0.5)) {
            await checkClickAllowed(true);
            if (!element.isConnected || page !== location.origin + location.pathname ||
                document.visibilityState !== "visible" || !isVisible(element) || !isEnabled(element) ||
                !receivesPoint(element, hitTest(owner, x, y))) {
              throw new Error("TARGET_CHANGED");
            }
            if (action === "double-click") {
              const view = owner.defaultView;
              const send = (type, detail, buttons = 0) => element.dispatchEvent(new view.MouseEvent(type, {
                bubbles: true, cancelable: true, composed: true, view, detail,
                button: 0, buttons, clientX: x, clientY: y
              }));
              const checkTarget = () => {
                if (!element.isConnected || document.visibilityState !== "visible" ||
                    !isEnabled(element) || !receivesPoint(element, hitTest(owner, x, y))) {
                  throw new Error("TARGET_CHANGED");
                }
              };
              for (const detail of [1, 2]) {
                checkTarget();
                send("mousedown", detail, 1);
                checkTarget();
                send("mouseup", detail);
                checkTarget();
                send("click", detail);
              }
              checkTarget();
              send("dblclick", 2);
              return { performed: action };
            }
            if (action === "click-locator" && options.wait === "popup" &&
                element.tagName === "A" && element.target.toLowerCase() === "_blank") {
              return { openInNewTab: element.href };
            }
            element.click();
            return { performed: "click", waitedMs: Math.round(performance.now() - started) };
          }
          previous = { element, bounds };
          await new Promise(resolve => setTimeout(resolve, 100));
          continue;
        }
      }
      previous = undefined;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error("CLICK_TIMEOUT");
  }

  if (action === "screenshot-geometry") {
    const root = document.scrollingElement || document.documentElement;
    const width = Math.max(root.scrollWidth, root.clientWidth);
    const height = Math.max(root.scrollHeight, root.clientHeight);
    if (options.mode === "full") {
      return { x: 0, y: 0, width, height };
    }

    if (options.locator?.frame) {
      throw new Error("FRAME_UNAVAILABLE");
    }
    const matches = locatorMatches();
    if (matches.length > 1) {
      throw new Error("LOCATOR_AMBIGUOUS");
    }
    const [element] = matches;
    if (!element?.checkVisibility({ visibilityProperty: true, opacityProperty: true })) {
      throw new Error("SCREENSHOT_ELEMENT");
    }
    const rect = element.getBoundingClientRect();
    const x = Math.max(0, Math.floor(rect.left + scrollX));
    const y = Math.max(0, Math.floor(rect.top + scrollY));
    const right = Math.min(width, Math.ceil(rect.right + scrollX));
    const bottom = Math.min(height, Math.ceil(rect.bottom + scrollY));
    if (rect.width <= 0 || rect.height <= 0 || right <= x || bottom <= y) {
      throw new Error("SCREENSHOT_ELEMENT");
    }
    return { x, y, width: right - x, height: bottom - y };
  }

  if (action === "read-page") {
    return {
      page,
      revision,
      scroll: { x: scrollX, y: scrollY },
      title: document.title.slice(0, 200),
      text: (document.body?.innerText || "").slice(0, 3000),
      controls: visibleTargets(controlSelector).map(describe),
      rightClickTargets: visibleTargets(rightClickSelector).map(describe),
      nativeRightClickReceived: globalThis.localTabControlNativeClick?.received === true
    };
  }

  const selector = action === "right-click" || action === "context-menu"
    ? rightClickSelector : controlSelector;
  const element = visibleTargets(selector)[options.index];
  if (options.revision !== revision || !element) {
    throw new Error("TARGET_CHANGED");
  }
  const control = describe(element, options.index);
  if (control.label !== options.label || control.type !== options.type) {
    throw new Error("TARGET_CHANGED");
  }

  if (action === "right-click") {
    return nativePosition(element);
  }

  if (action === "context-menu") {
    const { x, y } = visiblePoint(element);
    const event = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      button: 2,
      clientX: x,
      clientY: y
    });
    element.dispatchEvent(event);
    return { performed: "context-menu", defaultPrevented: event.defaultPrevented };
  }

  if (action === "upload") {
    const { name, data, mime } = options.file ?? {};
    if (!(element instanceof HTMLInputElement) || element.type !== "file" ||
        typeof name !== "string" || !name || name.length > 255 || /[\/\\\x00-\x1f]/.test(name) ||
        typeof data !== "string" || data.length > 1398104 ||
        typeof mime !== "string" || mime.length > 100) {
      throw new Error("UPLOAD_INVALID");
    }
    const bytes = Uint8Array.from(atob(data), character => character.charCodeAt(0));
    if (bytes.length > 1048576) {
      throw new Error("UPLOAD_INVALID");
    }
    const selection = new DataTransfer();
    selection.items.add(new File([bytes], name, { type: mime }));
    element.files = selection.files;
    element.dispatchEvent(new Event("input", { bubbles: true }));
    element.dispatchEvent(new Event("change", { bubbles: true }));
    return { performed: "select-file", size: bytes.length };
  }

  if (action === "fill" && typeof options.value === "string" && options.value.length <= 1024 &&
      (element instanceof HTMLTextAreaElement ||
        (element instanceof HTMLInputElement && ["text", "search", "url"].includes(element.type))) &&
      !element.readOnly && !isSensitiveField(element)) {
    const prototype = element instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    element.focus();
    Object.getOwnPropertyDescriptor(prototype, "value").set.call(element, options.value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
    element.dispatchEvent(new Event("change", { bubbles: true }));
    return { performed: "fill" };
  }

  throw new Error("Unsupported control");
}
