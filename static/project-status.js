async function copyAddress(value) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return;
    }
  } catch {
    // Fall back to selection when the browser denies clipboard access.
  }

  const input = document.createElement("textarea");
  input.value = value;
  input.setAttribute("readonly", "");
  input.style.position = "fixed";
  input.style.opacity = "0";
  document.body.append(input);
  try {
    input.select();
    if (!document.execCommand("copy")) throw new Error("copy failed");
  } finally {
    input.remove();
  }
}

function bindCopyButton(button, notify) {
  let resetTimer;
  button.addEventListener("click", async () => {
    const address = button.dataset.copyAddress;
    let copied = false;
    try {
      await copyAddress(address);
      copied = true;
    } catch {
      // Keep the displayed address available for manual selection.
    }
    if (button.dataset.copyAddress !== address) return;

    button.dataset.feedback = copied ? "success" : "error";
    notify(copied ? `${button.dataset.addressLabel}已复制` : "复制失败，请手动选择地址复制。", !copied);
    window.clearTimeout(resetTimer);
    resetTimer = window.setTimeout(() => {
      delete button.dataset.feedback;
    }, 2000);
  });
}

function setCopyAddress(button, address, label = button.dataset.addressLabel) {
  if (button.dataset.copyAddress === address && button.dataset.addressLabel === label) return;
  button.dataset.copyAddress = address;
  button.dataset.addressLabel = label;
  delete button.dataset.feedback;
  button.title = `复制${label}`;
  button.setAttribute("aria-label", `复制${label}`);
}

export function bindConnection(row, panel, notify) {
  row.querySelectorAll("[data-copy-address]").forEach(button => bindCopyButton(button, notify));
  panel.querySelectorAll("[data-copy-address]").forEach(button => bindCopyButton(button, notify));
  renderAddress(row, panel, row.querySelector("[data-current-address]").dataset.currentAddress);
  const target = row.querySelector("[data-target-port]");
  target.toggleAttribute("data-network", target.textContent.includes(":"));
  updateIdentity(row);
}

function updateIdentity(row) {
  const scheme = row.querySelector("[data-scheme]");
  const isRdp = row.hasAttribute("data-rdp");
  const manager = row.hasAttribute("data-manager-target");
  const protocol = row.dataset.protocol;
  const label = protocol === "auto" ? scheme.title : protocol.toUpperCase();
  if (scheme.textContent !== label) scheme.textContent = label;
  const proxy = row.dataset.webMode === "proxy";
  let kind = "globe";
  let mode = proxy ? "反向代理" : "跳转直连";
  if (manager) kind = "settings";
  else if (isRdp) {
    kind = "desktop";
    mode = "远程桌面";
  } else if (protocol === "tcp") {
    kind = "server";
    mode = row.querySelector("[data-fixed-entry]").hidden ? "直连" : "连接页";
  } else if (protocol === "auto") {
    mode = "";
  } else if (protocol === "https") kind = "shield";
  else if (proxy) kind = "route";
  if (row.dataset.kind !== kind) {
    row.dataset.kind = kind;
    row.querySelector("[data-project-icon] use").setAttribute("href", "#ui-" + kind);
  }
  const modeLabel = row.querySelector("[data-mode-label]");
  if (modeLabel.textContent !== mode) modeLabel.textContent = mode;
}

function renderAddress(row, panel, mapped) {
  const direct = row.querySelector("[data-direct-address]");
  const rdp = row.hasAttribute("data-rdp");
  if (direct.dataset.mapped === mapped && direct.dataset.rdp === String(rdp)) return;
  direct.dataset.mapped = mapped;
  direct.dataset.rdp = String(rdp);

  const manager = row.hasAttribute("data-manager-target");
  const address = manager ? mapped.replace(/^https:\/\//, "") : mapped;
  direct.hidden = !address;
  row.querySelector("[data-direct-empty]").hidden = Boolean(address);
  const link = direct.querySelector("[data-direct-link]");
  const web = /^https?:\/\//.test(address);
  const command = rdp && /^\d{1,3}(?:\.\d{1,3}){3}:\d{1,5}$/.test(address) ? `mstsc /v:${address}` : "";
  if (web) link.href = address;
  else link.removeAttribute("href");
  link.title = command || address;
  link.toggleAttribute("data-rdp-link", Boolean(command));
  if (web) {
    const prefix = document.createElement("span");
    prefix.className = "address-scheme";
    prefix.textContent = address.slice(0, address.indexOf("//") + 2);
    link.replaceChildren(prefix, address.slice(prefix.textContent.length));
  } else if (command) {
    const endpoint = document.createElement("span");
    endpoint.textContent = address;
    const prefix = document.createElement("span");
    prefix.className = "rdp-prefix";
    prefix.textContent = "mstsc /v:";
    link.replaceChildren(prefix, endpoint);
  } else link.textContent = address;
  setCopyAddress(direct.querySelector("[data-copy-address]"), command || address,
    command ? "远程桌面命令" : manager ? "公网映射地址" : "直连地址");
  const commandPanel = panel.querySelector("[data-rdp-command]");
  if (commandPanel) {
    commandPanel.hidden = !command;
    commandPanel.querySelector("[data-rdp-command-text]").textContent = command;
    setCopyAddress(commandPanel.querySelector("[data-copy-address]"), command);
  }
}

function showRemoteLink(panel, link) {
  const remote = panel.querySelector("[data-remote-link]");
  if (!remote) return;
  remote.hidden = !link;
  if (link) {
    remote.querySelector("a").href = link;
    setCopyAddress(remote.querySelector("[data-copy-address]"), link);
  }
}

function showMessage(element, message) {
  if (!element) return;
  const text = message || "";
  if (element.textContent !== text) element.textContent = text;
  element.hidden = !text;
}

export function updateProjectStatus({ row, panel }, project) {
  const state = row.querySelector("[data-state]");
  row.dataset.webMode = project.web_mode;
  row.dataset.group = project.status_group;
  row.dataset.protocol = project.effective_scheme;
  state.dataset.state = project.phase;
  if (state.textContent !== project.status_label) state.textContent = project.status_label;
  state.toggleAttribute("data-waiting", project.status_label !== project.phase);
  state.title = project.status_message;
  row.querySelector("[data-run]").hidden = project.busy;
  row.querySelector("[data-stop]").hidden = !project.can_stop;
  panel.querySelector("[data-delete]").disabled = project.busy;
  const targetPort = row.querySelector("[data-target-port]");
  const endpoint = String(project.display_target_endpoint);
  if (targetPort.textContent !== endpoint) targetPort.textContent = targetPort.title = endpoint;
  targetPort.toggleAttribute("data-network", endpoint.includes(":"));
  const port = row.querySelector("[data-local-port]");
  const portText = String(project.local_port ?? "自动分配");
  if (port.textContent !== portText) port.textContent = portText;
  const scheme = row.querySelector("[data-scheme]");
  if (scheme.title !== project.scheme_label) scheme.title = project.scheme_label;
  row.toggleAttribute("data-rdp", project.rdp);
  const webAccess = panel.querySelector("[data-web-access]");
  if (webAccess) webAccess.hidden = project.tcp;
  updateEntry(row, panel, project);
  updateIdentity(row);
  renderAddress(row, panel, project.direct_address);
  showMessage(panel.querySelector("[data-detail]"), project.status_message);
  const pending = panel.querySelector("[data-changes-pending]");
  pending.hidden = !project.changes_pending || project.phase === "正在重启";
  const log = panel.querySelector("[data-log]");
  const text = project.logs || "暂无日志。";
  if (log.textContent !== text) log.textContent = text;
}

function updateEntry(row, panel, project) {
  const remoteLink = project.remote_link;
  const fixedLink = project.fixed_link;
  const fixed = row.querySelector("[data-fixed-entry]");
  if (fixed) {
    const link = fixed.querySelector("a");
    const button = fixed.querySelector("[data-copy-address]");
    const pending = fixed.querySelector("[data-fixed-pending]");
    fixed.hidden = !project.entry;
    row.querySelector("[data-fixed-empty]").hidden = !fixed.hidden;
    const hostname = project.entry.replace(/^https:\/\//, "");
    if (link.textContent !== hostname) link.textContent = hostname;
    if (fixedLink) {
      link.href = fixedLink;
      link.title = fixedLink;
      setCopyAddress(button, fixedLink);
    } else if (pending) {
      link.removeAttribute("href");
      link.removeAttribute("title");
    }
    if (pending) {
      button.hidden = !fixedLink;
      showMessage(pending, project.remote_lookup_status);
    }
  }
  const lookup = panel.querySelector("[data-remote-lookup]");
  if (lookup) {
    lookup.hidden = !project.supports_remote_lookup;
    showRemoteLink(panel, remoteLink);
    showMessage(lookup.querySelector("[data-remote-link-status]"), project.remote_lookup_status);
    showMessage(lookup.querySelector("[data-remote-link-error]"), project.remote_lookup_error);
  }
}
