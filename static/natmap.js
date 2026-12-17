import { postForm, setManagerOnline } from "./requests.js";
import { bindConnection, updateProjectStatus } from "./project-status.js";
import { initFilters } from "./project-filters.js";
import { initProjectOrder } from "./project-order.js";
import { initProjectEditor, syncProxyOrigin, syncSharedEntryField } from "./project-editor.js";

const dashboard = document.querySelector("[data-project-dashboard]");
const createForm = dashboard.querySelector("[data-create-form]");
const createDialog = dashboard.querySelector("[data-create-dialog]");
const editorPanel = dashboard.querySelector("[data-editor-panel]");
const projectsBySlug = new Map();
let submittingProject = false;
let editNoticeTimer;

function bindProjectRow(row) {
  const panelId = row.querySelector("[data-manage-toggle]").getAttribute("aria-controls");
  const panel = document.getElementById(panelId);
  projectsBySlug.set(row.dataset.project, { row, panel });
  bindConnection(row, panel, showProjectNotice);
}

dashboard.querySelectorAll("[data-project]").forEach(bindProjectRow);
const filters = initFilters(dashboard, projectsBySlug);
const order = initProjectOrder(dashboard, projectsBySlug, showProjectNotice, filters);
initProjectEditor(dashboard, projectsBySlug, order, showProjectNotice);

function showProjectNotice(message, error = false) {
  const notice = dashboard.querySelector("[data-edit-notice]");
  notice.classList.toggle("error", error);
  notice.textContent = message;
  notice.hidden = false;
  window.clearTimeout(editNoticeTimer);
  editNoticeTimer = window.setTimeout(() => { notice.hidden = true; }, error ? 5000 : 2600);
}

async function submitMappingAction(event) {
  const form = event.target;
  const button = event.submitter;
  if (!form.matches(".project-actions, [data-batch-actions]") || !button) return;
  event.preventDefault();
  if (form.hasAttribute("data-submitting")) return;
  const action = button.getAttribute("formaction") || form.action;
  const body = new FormData(form, button);
  body.set("inline", "1");
  form.setAttribute("data-submitting", "");
  form.setAttribute("aria-busy", "true");
  button.disabled = true;
  let navigating = false;
  try {
    // Managers running the previous version return a redirect and a flash message.
    const response = await postForm(action, body, { redirect: "manual" });
    if (response.type === "opaqueredirect") {
      window.location.assign(dashboard.dataset.dashboardUrl);
      navigating = true;
      return;
    }
    const result = await response.json();
    if (result.message) showProjectNotice(result.message, !response.ok || result.error);
    await updateStatus();
  } catch {
    showProjectNotice("无法连接管理器，请检查项目状态。", true);
  } finally {
    if (!navigating) {
      form.removeAttribute("data-submitting");
      form.removeAttribute("aria-busy");
      button.disabled = false;
    }
  }
}

dashboard?.addEventListener("submit", submitMappingAction);

function setCreatePending(pending) {
  createForm.toggleAttribute("data-pending", pending);
  createForm.querySelector("[data-create-fields]").disabled = pending;
  const submit = createForm.querySelector("[data-create-submit]");
  submit.disabled = pending;
  submit.textContent = pending ? "创建中…" : "创建项目";
  const close = createForm.querySelector("[data-close-create]");
  if (close) close.textContent = pending ? "关闭" : "取消";
}

function clearCreateIssue() {
  for (const issue of createForm.querySelectorAll("[data-create-error]")) {
    issue.hidden = true;
    issue.textContent = "";
  }
  for (const field of createForm.querySelectorAll("[aria-invalid]")) field.removeAttribute("aria-invalid");
}

function showCreateIssue(field, message) {
  const error = document.getElementById(`create-error-${field}`) || document.getElementById("create-error-form");
  error.textContent = message;
  error.hidden = false;
  const input = createForm.elements.namedItem(field);
  if (input) {
    input.setAttribute("aria-invalid", "true");
    const details = input.closest("details");
    if (details) details.open = true;
    if (createDialog?.open) {
      input.focus({ preventScroll: true });
      input.closest("label")?.scrollIntoView({ block: "nearest" });
    }
  } else if (createDialog?.open) {
    error.scrollIntoView({ block: "nearest" });
  }
}

function setDraftSlug(slug) {
  createForm.dataset.draft = slug;
  createForm.elements.namedItem("draft").value = slug;
}

function syncCreateProtocol() {
  const optionalEntry = createForm.querySelector("[data-tcp-entry-optional]");
  if (!optionalEntry) return;
  const manager = createForm.elements.namedItem("target_kind")?.value === "manager";
  const scheme = manager ? "http" : createForm.elements.namedItem("scheme").value;
  const tcp = scheme === "tcp";
  const slug = createForm.elements.namedItem("slug");
  const shared = Boolean(syncSharedEntryField(createForm, tcp));
  optionalEntry.hidden = !tcp;
  slug.required = !tcp;
  slug.disabled = shared;
  createForm.querySelector("[data-create-slug]").hidden = shared;
  const managerFields = createForm.querySelector("[data-manager-settings]");
  if (managerFields) {
    managerFields.hidden = !manager;
    managerFields.disabled = !manager;
    const managerHttps = createForm.querySelector("[data-manager-https]");
    managerHttps.hidden = !manager;
    managerHttps.disabled = !manager;
    const serviceFields = createForm.querySelector("[data-service-settings]");
    serviceFields.hidden = manager;
    serviceFields.disabled = manager;
    createForm.querySelector("[data-create-target-port]").hidden = manager;
    createForm.elements.namedItem("target_port").disabled = manager;
  }
  const webAccess = createForm.querySelector("[data-create-web-access]");
  if (webAccess) {
    webAccess.hidden = tcp || manager;
    webAccess.disabled = tcp || manager;
    syncProxyOrigin(createForm);
  }
  createForm.elements.namedItem("target_port").placeholder = tcp ? "3389" : "5000";
}

if (createDialog) {
  syncCreateProtocol();
  createForm.elements.namedItem("scheme").addEventListener("change", syncCreateProtocol);
  createForm.elements.namedItem("shared_entry")?.addEventListener("change", syncCreateProtocol);
  createForm.elements.namedItem("target_kind")?.addEventListener("change", syncCreateProtocol);
  createForm.elements.namedItem("web_mode")?.addEventListener("change", () => syncProxyOrigin(createForm));
  const open = document.querySelector("[data-open-create]");
  open.addEventListener("click", event => {
    if (event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    createDialog.showModal();
  });
  createDialog.querySelector("[data-close-create]").addEventListener("click", () => createDialog.close());
  createDialog.querySelector("[data-dismiss-create]").addEventListener("click", () => createDialog.close());
  if (createDialog.hasAttribute("data-open")) {
    createDialog.showModal();
    createDialog.addEventListener("close", () => {
      window.history.replaceState(null, "", createForm.dataset.dashboardUrl);
    }, { once: true });
  }
  createForm.addEventListener("submit", async event => {
    event.preventDefault();
    if (createForm.hasAttribute("data-pending")) return;
    const body = new FormData(createForm);
    clearCreateIssue();
    submittingProject = true;
    setCreatePending(true);
    try {
      const response = await postForm(createForm.action, body);
      const result = await response.json();
      if (response.ok && result.draft) {
        setDraftSlug(result.draft);
      } else {
        setCreatePending(false);
        showCreateIssue(result.field || "form", result.message || "创建未完成，请重试。");
      }
    } catch {
      setCreatePending(false);
      showCreateIssue("form", "无法提交项目，请刷新页面后重试。");
    } finally {
      submittingProject = false;
    }
  });
}

async function refreshProjectList(slug) {
  const response = await fetch(createForm.dataset.dashboardUrl, { cache: "no-store" });
  if (!response.ok) throw new Error("Unable to refresh project list");
  const latest = new DOMParser().parseFromString(await response.text(), "text/html");
  const drafts = document.querySelector("[data-project-drafts]");
  const latestDrafts = latest.querySelector("[data-project-drafts]");
  drafts.replaceChildren(...latestDrafts.children);
  drafts.hidden = latestDrafts.hidden;

  if (!slug || projectsBySlug.has(slug)) return;
  const row = latest.getElementById(`project-${slug}`);
  const panel = latest.getElementById(`manage-${slug}`);
  if (!row || !panel) throw new Error("Created project is missing from the list");
  const list = document.querySelector("[data-project-list]");
  list.querySelector("table").append(row.closest("tbody"));
  editorPanel.append(panel);
  list.hidden = false;
  document.querySelector("[data-empty-projects]").hidden = true;
  const batchActions = dashboard.querySelector("[data-batch-actions]");
  if (batchActions) batchActions.hidden = false;
  bindProjectRow(row);
  order.add(slug);
  filters.clear();
}

async function updateCreateForm(projects) {
  if (submittingProject || !createForm?.hasAttribute("data-pending")) return;
  const draft = projects.find(project => project.slug === createForm.dataset.draft);
  if (!draft || draft.busy) return;
  if (draft.ready ?? Boolean(draft.entry)) {
    if (!createDialog) {
      if (createForm.dataset.returnUrl) window.location.replace(createForm.dataset.returnUrl);
      else window.location.reload();
      return;
    }
    await refreshProjectList(draft.slug);
    setDraftSlug("");
    for (const name of ["name", "slug", "target_port", "bind_port"]) createForm.elements.namedItem(name).value = "";
    createForm.elements.namedItem("scheme").value = "auto";
    createForm.elements.namedItem("shared_entry").value = "";
    const targetKind = createForm.elements.namedItem("target_kind");
    if (targetKind) {
      targetKind.value = "service";
      const managerUsername = createForm.elements.namedItem("manager_username");
      managerUsername.value = managerUsername.dataset.defaultValue;
      createForm.elements.namedItem("manager_password").value = "";
      for (const field of createForm.querySelectorAll("[data-manager-https] input")) field.value = "";
    }
    const webMode = createForm.elements.namedItem("web_mode");
    if (webMode) {
      webMode.value = "redirect";
      createForm.elements.namedItem("proxy_origin").value = "";
    }
    syncCreateProtocol();
    const host = createForm.elements.namedItem("target_host");
    if (host) host.value = "127.0.0.1";
    createForm.querySelector(".advanced-settings").open = false;
    setCreatePending(false);
    if (createDialog.open) {
      createDialog.close();
      projectsBySlug.get(draft.slug).row.querySelector("[data-run]").focus();
    }
    showProjectNotice("项目已创建。");
    return;
  }
  setCreatePending(false);
  showCreateIssue(draft.error_field || "form", draft.detail || "创建未完成，请重新提交。");
  if (createDialog) await refreshProjectList();
}

let sharedEntryOptions = "";
function updateSharedEntryOptions(projects) {
  const entries = projects.filter(project => project.can_share_entry);
  const signature = JSON.stringify(entries.map(({ slug, name, entry }) => [slug, name, entry]));
  if (signature === sharedEntryOptions) return;
  sharedEntryOptions = signature;
  for (const select of document.querySelectorAll('select[name="shared_entry"]')) {
    const saved = select.value;
    const options = entries
      .filter(project => project.slug !== select.dataset.exclude)
      .map(project => new Option(`${project.name} · ${project.entry.replace(/^https:\/\//, "")}`, project.slug));
    select.replaceChildren(select.options[0].cloneNode(), ...options);
    if (options.some(option => option.value === saved)) select.value = saved;
  }
  if (createForm) syncCreateProtocol();
}

let statusTag = "";
let statusTimer;
let loadingStatus = false;
let refreshQueued = false;

async function updateStatus() {
  window.clearTimeout(statusTimer);
  if (loadingStatus) {
    refreshQueued = true;
    return;
  }
  loadingStatus = true;
  try {
    const headers = {};
    if (statusTag && !createForm.hasAttribute("data-pending")) headers["If-None-Match"] = statusTag;
    const response = await fetch("/status", { cache: "no-store", headers });
    setManagerOnline(response.ok || response.status === 304);
    if (!response.ok) return;
    const projects = await response.json();
    updateSharedEntryOptions(projects);
    await updateCreateForm(projects);
    for (const project of projects) {
      const elements = projectsBySlug.get(project.slug);
      if (elements) updateProjectStatus(elements, project);
    }
    filters.refresh();
    // Only acknowledge snapshots rendered successfully, including any newly created row.
    statusTag = response.headers.get("ETag") || "";
  } catch {
    setManagerOnline(false);
  } finally {
    loadingStatus = false;
    statusTimer = window.setTimeout(updateStatus, refreshQueued ? 0 : 2000);
    refreshQueued = false;
  }
}

statusTimer = window.setTimeout(updateStatus, 2000);
