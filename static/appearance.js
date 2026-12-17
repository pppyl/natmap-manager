// Restore display preferences before the first paint, including on the settings page.
(() => {
  const root = document.documentElement;

  function preference(key, value, enable, disable) {
    const storedKey = "natmap-" + key;
    try {
      if (localStorage.getItem(storedKey) === value) root.dataset[key] = value;
    } catch {
      // Private browsing can disable storage. The controls still work for this page.
    }

    document.addEventListener("DOMContentLoaded", () => {
      const button = document.querySelector(`[data-${key}-toggle]`);
      function updateLabel() {
        const selected = root.dataset[key] === value;
        button.title = selected ? disable : enable;
        button.setAttribute("aria-label", button.title);
        button.setAttribute("aria-pressed", String(selected));
      }
      updateLabel();
      button.addEventListener("click", () => {
        if (root.dataset[key] === value) delete root.dataset[key];
        else root.dataset[key] = value;
        updateLabel();
        try { localStorage.setItem(storedKey, root.dataset[key] || ""); } catch { /* Optional preference. */ }
      });
    });
  }

  preference("theme", "dark", "切换深色模式", "切换浅色模式");
  preference("size", "large", "放大字号", "恢复标准字号");
})();
