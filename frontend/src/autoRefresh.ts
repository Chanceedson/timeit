import type { QueryClient } from "@tanstack/react-query";
import { hasUnsavedChanges } from "./Autosave";

// FastAPI serves built files; Vite's development server already handles live updates.
export function watchLocalBuild(client: QueryClient) {
  if (!["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)) return;
  const assets = (doc: Document) => Array.from(doc.querySelectorAll('script[type="module"][src], link[rel="stylesheet"][href^="/assets/"]'),
    el => el.getAttribute("src") ?? el.getAttribute("href"));
  const current = assets(document);
  if (!current.some(path => path?.startsWith("/assets/") && path.endsWith(".js"))) return;

  const snapshot = "timetable.reload.schedule";
  try {
    const saved = sessionStorage.getItem(snapshot);
    sessionStorage.removeItem(snapshot);
    if (saved) client.setQueryData(["schedule"], JSON.parse(saved));
  } catch { /* Storage may be unavailable. */ }

  function busy() {
    return document.hidden || client.isMutating() || hasUnsavedChanges() ||
      document.activeElement?.matches('input, textarea, select, [contenteditable="true"]') ||
      document.querySelector('dialog[open]') || document.querySelector<HTMLInputElement>('input[type="file"]')?.files?.length;
  }

  async function check() {
    if (busy()) return;
    try {
      const response = await fetch("/index.html", { cache: "no-store" });
      if (!response.ok) return;
      const next = assets(new DOMParser().parseFromString(await response.text(), "text/html"));
      if (!next.some(path => path?.startsWith("/assets/") && path.endsWith(".js")) ||
          JSON.stringify(current) === JSON.stringify(next) || busy()) return;
      const schedule = client.getQueryData(["schedule"]);
      if (schedule) sessionStorage.setItem(snapshot, JSON.stringify(schedule));
      location.reload();
    } catch { /* A build or server restart can briefly interrupt the request. */ }
  }
  window.setInterval(check, 3000);
  document.addEventListener("visibilitychange", check);
}
