function controlPage(action) {
  const markerId = "current-tab-controls-heading-marker";
  switch (action) {
    case "top":
      window.scrollTo({ top: 0, behavior: "instant" });
      return "Scrolled to the top.";
    case "bottom":
      window.scrollTo({
        top: document.scrollingElement.scrollHeight,
        behavior: "instant"
      });
      return "Scrolled to the bottom.";
    case "highlight": {
      const heading = [...document.querySelectorAll("h1, [role='heading'][aria-level='1']")]
        .find(element => element.getClientRects().length > 0);
      if (!heading) {
        return "No visible main heading found.";
      }

      document.getElementById(markerId)?.remove();
      const marker = document.createElement("span");
      marker.id = markerId;
      marker.textContent = "▶ ";
      marker.setAttribute("aria-hidden", "true");
      marker.style.color = "#c2410c";
      heading.prepend(marker);
      heading.scrollIntoView({ block: "center", behavior: "instant" });
      return "Marked the main heading.";
    }
    case "clear":
      document.getElementById(markerId)?.remove();
      return "Cleared the heading mark.";
    default:
      throw new Error("Unknown action");
  }
}
