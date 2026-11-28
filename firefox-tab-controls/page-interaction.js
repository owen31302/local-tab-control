function interactWithPage(action, options) {
  const normalize = value => String(value ?? "").replace(/\s+/g, " ").trim();
  const page = `${location.origin}${location.pathname}`;
  if (options.page !== page) {
    throw new Error("The requested page changed");
  }
  const revision = performance.timeOrigin;
  const controls = [...document.querySelectorAll(
    "a[href], button, [role='button'], input, textarea"
  )].filter(element => element.checkVisibility({ visibilityProperty: true }) &&
    !element.matches(":disabled, [aria-disabled='true']") && !element.closest("[inert]"))
    .slice(0, 75);

  function describe(element, index) {
    const label = normalize(element.getAttribute("aria-label") ||
      [...(element.labels || [])].map(item => item.innerText).join(" ") ||
      element.innerText || element.getAttribute("placeholder")).slice(0, 120);
    const type = element.tagName === "INPUT" ? element.type : element.tagName.toLowerCase();
    return { index, label, type };
  }

  if (action === "read-page") {
    return {
      page,
      revision,
      title: document.title.slice(0, 200),
      text: (document.body?.innerText || "").slice(0, 3000),
      controls: controls.map(describe)
    };
  }

  const element = controls[options.index];
  if (options.revision !== revision || !element) {
    throw new Error("The page or control changed");
  }
  const control = describe(element, options.index);
  if (control.label !== options.label || control.type !== options.type) {
    throw new Error("The control changed");
  }

  if (action === "click" && element.matches("a[href], button[type='button'], [role='button']")) {
    if (element.matches("input, [download]") ||
        (element instanceof HTMLButtonElement && element.type !== "button") ||
        (element instanceof HTMLAnchorElement && !/^https?:/.test(element.href))) {
      throw new Error("Unsupported click");
    }
    element.click();
    return { performed: "click" };
  }

  if (action === "fill" && typeof options.value === "string" && options.value.length <= 1024 &&
      (element instanceof HTMLTextAreaElement ||
        (element instanceof HTMLInputElement && ["text", "search", "url"].includes(element.type))) &&
      !element.readOnly &&
      !/password|passcode|one-time|otp|secret|token|credit|card|cc-|verification/i.test(
        [element.autocomplete, element.name, control.label].join(" "))) {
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
