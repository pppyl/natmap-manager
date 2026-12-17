let csrfRefresh = null;

export function setManagerOnline(online) {
  const health = document.querySelector("[data-health]");
  if (!health) return;
  const label = online ? "管理器在线" : "连接中断";
  health.toggleAttribute("data-offline", !online);
  if (health.textContent !== label) health.textContent = label;
  health.title = online ? "上次同步 " + new Date().toLocaleTimeString("zh-CN") : "正在尝试重新连接管理器";
}

export async function postForm(url, body, { redirect = "follow" } = {}) {
  const options = { method: "POST", headers: { Accept: "application/json" }, body, redirect };
  const response = await fetch(url, options);
  if (response.status !== 403 || response.headers.get("X-NATMap-CSRF") !== "expired") return response;

  if (!csrfRefresh) {
    csrfRefresh = fetch("/csrf", { cache: "no-store", credentials: "same-origin" }).then(async result => {
      if (!result.ok) throw new Error("无法更新页面会话，请刷新后重试。");
      const { csrf } = await result.json();
      if (typeof csrf !== "string" || !csrf) throw new Error("无法更新页面会话，请刷新后重试。");
      for (const field of document.querySelectorAll('input[type="hidden"][name="csrf"]')) field.value = csrf;
      return csrf;
    }).finally(() => { csrfRefresh = null; });
  }
  body.set("csrf", await csrfRefresh);
  return fetch(url, options);
}
