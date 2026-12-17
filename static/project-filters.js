function searchText(row) {
  const selectors = ["[data-project-name]", "[data-scheme]", "[data-mode-label]", "[data-fixed-entry] a",
    "[data-direct-link]", "[data-target-port]", "[data-local-port]"];
  return [row.dataset.project, ...selectors.map(selector => row.querySelector(selector).textContent)]
    .join(" ").toLowerCase();
}

export function initFilters(dashboard, projects) {
  const search = dashboard.querySelector("[data-search]");
  const buttons = dashboard.querySelectorAll("[data-filter]");
  const empty = dashboard.querySelector("[data-no-results]");
  const table = dashboard.querySelector(".project-table");
  let filter = "all";
  let ordering = false;

  function refresh() {
    const words = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const counts = { all: projects.size, online: 0, pending: 0, idle: 0, error: 0 };
    let matches = 0;
    for (const { row } of projects.values()) {
      const group = row.dataset.group;
      counts[group]++;
      const content = words.length ? searchText(row) : "";
      const visible = ordering || ((filter === "all" || filter === group) && words.every(word => content.includes(word)));
      row.closest("tbody").hidden = !visible;
      if (visible) matches++;
    }
    for (const button of buttons) {
      const group = button.dataset.filter;
      button.setAttribute("aria-pressed", String(group === (ordering ? "all" : filter)));
      button.hidden = group === "error" && !counts.error && filter !== group;
      const counter = button.querySelector("[data-count]");
      if (counter.textContent !== String(counts[group])) counter.textContent = counts[group];
    }
    table.hidden = !matches;
    empty.hidden = Boolean(matches);
  }

  function clear() {
    search.value = "";
    filter = "all";
    refresh();
  }

  function setOrdering(value) {
    ordering = value;
    dashboard.toggleAttribute("data-ordering", ordering);
    search.disabled = ordering;
    for (const button of buttons) button.disabled = ordering;
    refresh();
  }

  for (const button of buttons) {
    button.addEventListener("click", () => {
      filter = button.dataset.filter;
      refresh();
    });
  }
  search.addEventListener("input", refresh);
  dashboard.querySelector("[data-clear-filter]").addEventListener("click", () => {
    clear();
    search.focus();
  });
  refresh();
  return { clear, refresh, setOrdering };
}
