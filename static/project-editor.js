import { postForm } from "./requests.js";

export function syncProxyOrigin(form) {
  const field = form.querySelector("[data-proxy-origin]");
  if (field) field.hidden = form.elements.namedItem("web_mode").value !== "proxy";
}

export function syncSharedEntryField(form, tcp) {
  const field = form.querySelector("[data-shared-entry-field]");
  if (!field) return "";
  field.hidden = !tcp;
  const select = field.querySelector("select");
  select.disabled = !tcp;
  return tcp ? select.value : "";
}

export function initProjectEditor(dashboard, projectsBySlug, order, showProjectNotice) {
  const createDialog = dashboard.querySelector("[data-create-dialog]");
  const projectEditor = dashboard.querySelector("[data-project-editor]");
  const editorPanel = projectEditor.querySelector("[data-editor-panel]");
  const editorMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const overlay = window.matchMedia("(max-width: 1360px)");
  const backdrop = dashboard.querySelector("[data-editor-backdrop]");
  const background = document.querySelectorAll(".masthead, .project-toolbar, .project-list-pane");
  let editorToggle = null;
  let editorPosition = 0;
  let editorVelocity = 0;
  let editorFrame = 0;

  function syncOverlay() {
    const modal = Boolean(overlay.matches && editorToggle);
    for (const element of background) element.inert = modal;
    if (modal) {
      projectEditor.setAttribute("role", "dialog");
      projectEditor.setAttribute("aria-modal", "true");
    } else {
      projectEditor.removeAttribute("role");
      projectEditor.removeAttribute("aria-modal");
    }
  }

  function moveEditor(target) {
    window.cancelAnimationFrame(editorFrame);
    let previousTime = performance.now();
    const damping = 13;
    const frequency = 12;
    const width = target || editorWidth();

    function render() {
      dashboard.style.setProperty("--editor-space", `${Math.max(0, editorPosition)}px`);
      dashboard.style.setProperty("--editor-return-offset", `${Math.max(0, -editorPosition) * .45}px`);
      dashboard.style.setProperty("--editor-reveal", Math.min(1, Math.max(0, editorPosition / width)));
    }

    function settle() {
      editorPosition = target;
      editorVelocity = 0;
      render();
      if (target === 0) {
        projectEditor.hidden = true;
        dashboard.removeAttribute("data-editor-open");
      }
    }

    function advance(time) {
      const elapsed = Math.max(0, (time - previousTime) / 1000);
      previousTime = time;
      // Analytic damped spring step. Retargeting keeps both position and velocity.
      const offset = editorPosition - target;
      const amplitude = (editorVelocity + damping * offset) / frequency;
      const cosine = Math.cos(frequency * elapsed);
      const sine = Math.sin(frequency * elapsed);
      const motion = offset * cosine + amplitude * sine;
      const decay = Math.exp(-damping * elapsed);
      editorPosition = target + decay * motion;
      editorVelocity = decay * (frequency * (amplitude * cosine - offset * sine) - damping * motion);

      if (Math.abs(editorPosition - target) < .25 && Math.abs(editorVelocity) < 4) {
        settle();
      } else {
        render();
        editorFrame = window.requestAnimationFrame(advance);
      }
    }

    if (editorMotion.matches) settle();
    else {
      render();
      editorFrame = window.requestAnimationFrame(advance);
    }
  }

  function editorWidth() {
    return editorPanel.getBoundingClientRect().width + parseFloat(getComputedStyle(editorPanel).marginInlineStart);
  }

  function setEditorSelected(toggle, selected) {
    toggle.setAttribute("aria-expanded", String(selected));
    toggle.querySelector("span").textContent = selected ? "收起" : "管理";
    const row = toggle.closest("[data-project]");
    row.querySelector("[data-project-name]").setAttribute("aria-expanded", String(selected));
    row.toggleAttribute("data-editing", selected);
  }

  function openProjectEditor(toggle) {
    const panel = document.getElementById(toggle.getAttribute("aria-controls"));
    const first = !editorToggle;
    if (editorToggle) setEditorSelected(editorToggle, false);
    const previous = editorPanel.querySelector("[data-project-panel]:not([hidden])");
    if (previous) previous.hidden = true;
    editorToggle = toggle;
    setEditorSelected(toggle, true);
    panel.hidden = false;
    projectEditor.hidden = false;
    projectEditor.inert = false;
    dashboard.setAttribute("data-editor-open", "");
    syncOverlay();
    editorPanel.scrollTop = 0;
    if (first) moveEditor(editorWidth());
    else if (!editorMotion.matches) {
      panel.animate(
        [{ opacity: 0, transform: "translateY(8px)" }, { opacity: 1, transform: "translateY(0)" }],
        { duration: 240, easing: "cubic-bezier(.2, .75, .25, 1)" },
      );
    }
    const firstControl = overlay.matches ? "[data-close-editor]" : 'input[name="name"]';
    panel.querySelector(firstControl).focus({ preventScroll: true });
  }

  function closeProjectEditor() {
    const toggle = editorToggle;
    if (!toggle) return;
    editorToggle = null;
    setEditorSelected(toggle, false);
    syncOverlay();
    toggle.focus({ preventScroll: true });
    projectEditor.inert = true;
    moveEditor(0);
  }

  async function saveProjectEditor(event) {
    const form = event.target;
    if (!form.matches("[data-edit-form], [data-note-form]")) return;
    const submit = form.querySelector('button[type="submit"]');
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled = true;
    const error = form.querySelector("[data-edit-error]");
    error.hidden = true;
    const body = new FormData(form);
    const origin = form.elements.namedItem("manager_origin");
    const updatingEntry = origin && origin.value.trim() !== origin.defaultValue.trim();
    const submitLabel = submit.textContent;
    if (updatingEntry) submit.textContent = "正在更新固定入口…";
    try {
      const response = await postForm(form.action, body);
      const result = await response.json();
      if (!response.ok) {
        error.textContent = result.message || "配置未保存，请重试。";
        error.hidden = false;
        error.scrollIntoView({ block: "nearest" });
        return;
      }
      const note = form.elements.namedItem("note");
      if (note) {
        if (note.value === body.get("note")) note.value = result.note;
        showProjectNotice(result.message);
        return;
      }
      if (updatingEntry) {
        window.location.reload();
        return;
      }
      const project = projectsBySlug.get(form.elements.namedItem("slug").value);
      const name = project.row.querySelector("[data-project-name]");
      name.textContent = result.name;
      name.title = result.name;
      project.panel.querySelector("[data-editor-project]").textContent = result.name;
      const managerUsername = form.elements.namedItem("manager_username");
      if (managerUsername) managerUsername.value = managerUsername.value.trim();
      const managerPassword = form.elements.namedItem("manager_password");
      if (managerPassword) managerPassword.value = "";
      order.display();
      showProjectNotice(result.message);
    } catch {
      error.textContent = "保存失败，请重试。";
      error.hidden = false;
    } finally {
      submit.disabled = false;
      submit.textContent = submitLabel;
    }
  }

  async function saveWebAccess(event) {
    const form = event.target;
    if (!form.matches("[data-web-access-form]")) return;
    event.preventDefault();
    const fields = form.querySelector("fieldset");
    if (fields.disabled) return;
    const body = new FormData(form);
    const button = form.querySelector('button[type="submit"]');
    const error = form.querySelector("[data-web-access-error]");
    fields.disabled = true;
    button.textContent = "正在更新 Pages…";
    error.hidden = true;
    try {
      const response = await postForm(form.action, body);
      const result = await response.json();
      if (!response.ok) throw new Error(result.message);
      showProjectNotice(result.message);
    } catch (failure) {
      error.textContent = failure.message || "固定入口更新失败，请重试。";
      error.hidden = false;
    } finally {
      fields.disabled = false;
      button.textContent = "应用入口方式";
    }
  }

  dashboard.addEventListener("click", event => {
    const name = event.target.closest("[data-project-name]");
    const toggle = name ? name.closest("[data-project]").querySelector("[data-manage-toggle]")
      : event.target.closest("[data-manage-toggle]");
    if (!toggle) return;
    if (editorToggle === toggle) closeProjectEditor();
    else openProjectEditor(toggle);
  });
  backdrop.addEventListener("click", closeProjectEditor);
  projectEditor.addEventListener("click", event => {
    if (event.target.closest("[data-close-editor]")) closeProjectEditor();
  });
  projectEditor.addEventListener("submit", saveProjectEditor);
  projectEditor.addEventListener("submit", saveWebAccess);
  projectEditor.addEventListener("change", event => {
    if (event.target.name === "web_mode") syncProxyOrigin(event.target.form);
    if (event.target.name === "scheme") syncSharedEntryField(event.target.form, event.target.value === "tcp");
  });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && editorToggle && !createDialog?.open) {
      event.preventDefault();
      closeProjectEditor();
    }
  });
  window.addEventListener("resize", () => {
    syncOverlay();
    if (editorToggle) moveEditor(editorWidth());
  });
  const initialToggle = document.querySelector("[data-show-editor]");
  if (initialToggle) openProjectEditor(initialToggle);
}
