import { postForm } from "./requests.js";

export function initProjectOrder(dashboard, projectsBySlug, showProjectNotice, filters) {
  const projectTable = dashboard.querySelector(".project-table");
  const sortForm = dashboard.querySelector("[data-project-sort]");
  const sortSelect = sortForm.elements.namedItem("mode");
  const projectNames = new Intl.Collator("zh-CN", { numeric: true, sensitivity: "base" });
  let customProjectOrder = [...projectsBySlug.keys()];
  let projectSortMode = sortSelect.value;
  let editingProjectOrder = false;
  let savingProjectOrder = false;

  function displayProjectOrder() {
    if (editingProjectOrder) return;
    const rows = customProjectOrder.map(slug => projectsBySlug.get(slug).row);
    const heading = projectTable.querySelector("[data-name-heading]");
    if (projectSortMode === "custom") {
      heading.removeAttribute("aria-sort");
    } else {
      const ascending = projectSortMode === "name-asc";
      heading.setAttribute("aria-sort", ascending ? "ascending" : "descending");
      rows.sort((first, second) => {
        const firstName = first.querySelector("[data-project-name]").textContent;
        const secondName = second.querySelector("[data-project-name]").textContent;
        return projectNames.compare(firstName, secondName) * (ascending ? 1 : -1);
      });
    }
    const groups = rows.map(row => row.closest("tbody"));
    if (groups.some((group, index) => projectTable.tBodies[index] !== group)) {
      projectTable.append(...groups);
    }
  }

  function updateProjectOrderControls() {
    const groups = Array.from(projectTable.tBodies);
    sortForm.hidden = groups.length < 2;
    sortSelect.disabled = editingProjectOrder || savingProjectOrder;
    const edit = sortForm.querySelector("[data-edit-order]");
    edit.hidden = projectSortMode !== "custom" || editingProjectOrder;
    edit.disabled = savingProjectOrder;
    for (const name of ["save", "cancel"]) {
      const button = sortForm.querySelector(`[data-${name}-order]`);
      button.hidden = !editingProjectOrder;
      button.disabled = savingProjectOrder;
    }
    groups.forEach((group, index) => {
      const controls = group.querySelector("[data-order-controls]");
      controls.hidden = !editingProjectOrder;
      controls.querySelector('[data-move-project="up"]').disabled = savingProjectOrder || index === 0;
      controls.querySelector('[data-move-project="down"]').disabled = savingProjectOrder || index === groups.length - 1;
    });
  }

  function editProjectOrder(editing) {
    editingProjectOrder = editing;
    filters.setOrdering(editing);
    dashboard.querySelector("[data-sort-error]").hidden = true;
    displayProjectOrder();
    updateProjectOrderControls();
    const focus = editing
      ? projectTable.querySelector("[data-move-project]:enabled")
      : sortForm.querySelector("[data-edit-order]");
    focus?.focus({ preventScroll: true });
  }

  async function saveProjectOrder(mode, order) {
    if (savingProjectOrder) return;
    savingProjectOrder = true;
    const error = dashboard.querySelector("[data-sort-error]");
    error.hidden = true;
    updateProjectOrderControls();
    const body = new URLSearchParams({ csrf: sortForm.elements.namedItem("csrf").value, mode });
    order?.forEach(slug => body.append("order", slug));
    try {
      const response = await postForm(sortForm.action, body);
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || "无法保存排序，请重试。");
      projectSortMode = result.mode;
      if (order) {
        customProjectOrder = [...order, ...customProjectOrder.filter(slug => !order.includes(slug))];
        editingProjectOrder = false;
        filters.setOrdering(false);
        showProjectNotice("项目顺序已保存。");
      }
      displayProjectOrder();
    } catch (failure) {
      error.textContent = failure.message || "无法保存排序，请重试。";
      error.hidden = false;
    } finally {
      savingProjectOrder = false;
      sortSelect.value = projectSortMode;
      updateProjectOrderControls();
      if (order && !editingProjectOrder) sortForm.querySelector("[data-edit-order]").focus({ preventScroll: true });
    }
  }

  displayProjectOrder();
  updateProjectOrderControls();
  sortSelect.addEventListener("change", () => saveProjectOrder(sortSelect.value));
  sortForm.querySelector("[data-edit-order]").addEventListener("click", () => editProjectOrder(true));
  sortForm.querySelector("[data-cancel-order]").addEventListener("click", () => editProjectOrder(false));
  sortForm.addEventListener("submit", event => {
    event.preventDefault();
    if (!editingProjectOrder) return;
    const order = Array.from(projectTable.tBodies, group => group.rows[0].dataset.project);
    saveProjectOrder("custom", order);
  });
  projectTable.addEventListener("click", event => {
    const button = event.target.closest("[data-move-project]");
    if (!button || button.disabled || !editingProjectOrder || savingProjectOrder) return;
    const group = button.closest("tbody");
    if (button.dataset.moveProject === "up") projectTable.insertBefore(group, group.previousElementSibling);
    else projectTable.insertBefore(group.nextElementSibling, group);
    updateProjectOrderControls();
    const focus = button.disabled ? group.querySelector("[data-move-project]:enabled") : button;
    focus?.focus({ preventScroll: true });
  });

  function add(slug) {
    customProjectOrder.push(slug);
    displayProjectOrder();
    updateProjectOrderControls();
  }

  return { add, display: displayProjectOrder };
}
