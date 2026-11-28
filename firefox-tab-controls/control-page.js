function controlPage(action) {
  const markerId = "current-tab-controls-heading-marker";
  switch (action) {
    case "top":
      window.scrollTo({ top: 0, behavior: "instant" });
      return "已移到頁首。";
    case "bottom":
      window.scrollTo({
        top: document.scrollingElement.scrollHeight,
        behavior: "instant"
      });
      return "已移到頁尾。";
    case "highlight": {
      const heading = [...document.querySelectorAll("h1, [role='heading'][aria-level='1']")]
        .find(element => element.getClientRects().length > 0);
      if (!heading) {
        return "這一頁沒有可見的主標題。";
      }

      document.getElementById(markerId)?.remove();
      const marker = document.createElement("span");
      marker.id = markerId;
      marker.textContent = "▶ ";
      marker.setAttribute("aria-hidden", "true");
      marker.style.color = "#c2410c";
      heading.prepend(marker);
      heading.scrollIntoView({ block: "center", behavior: "instant" });
      return "已標示主標題。";
    }
    case "clear":
      document.getElementById(markerId)?.remove();
      return "已清除標示。";
    default:
      throw new Error("Unknown action");
  }
}
