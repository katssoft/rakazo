export const CANOPY_APP_LATEST = "1.0.3";
export const CANOPY_APP_DOWNLOADS = {
  windows:
    "https://github.com/katssoft/rakazo/releases/download/amd-bot-desktop-1.0.3/AMD-Bot-Setup-1.0.3.exe",
  mac: "https://github.com/katssoft/rakazo/releases/download/amd-bot-desktop-1.0.3/AMD-Bot-Mac-1.0.3.zip",
} as const;

const DISMISS_KEY = "canopy:app-update-dismissed";
const DISMISS_MS = 3 * 24 * 60 * 60_000;

function newer(latest: string, current: string): boolean {
  const a = latest.split(".").map(Number);
  const b = current.split(".").map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (x !== y) return x > y;
  }
  return false;
}

export function installedCanopyApp(agent: string): string | null {
  const reported = /CanopyBotsApp\/([\d.]+)/.exec(agent);
  if (reported?.[1]) return reported[1];
  return agent.includes("Electron/") ? "old" : null;
}

export function installCanopyAppUpdateBanner(win: Window = window): void {
  const doc = win.document;
  const agent = win.navigator.userAgent ?? "";
  const installed = installedCanopyApp(agent);
  if (!installed) return;
  if (installed !== "old" && !newer(CANOPY_APP_LATEST, installed)) return;
  try {
    const dismissed = Number(win.localStorage.getItem(DISMISS_KEY) ?? 0);
    if (Date.now() - dismissed < DISMISS_MS) return;
  } catch {}
  const isMac = /Macintosh|Mac OS X/.test(agent);
  const href = isMac ? CANOPY_APP_DOWNLOADS.mac : CANOPY_APP_DOWNLOADS.windows;

  const show = () => {
    if (doc.getElementById("canopy-app-update")) return;
    const bar = doc.createElement("div");
    bar.id = "canopy-app-update";
    bar.setAttribute("role", "status");
    bar.style.cssText = [
      "position:fixed",
      "left:50%",
      "bottom:20px",
      "transform:translateX(-50%)",
      "z-index:2147483000",
      "display:flex",
      "align-items:center",
      "gap:14px",
      "padding:10px 10px 10px 18px",
      "border-radius:999px",
      "background:linear-gradient(135deg,#2A8FDA,#1656A8)",
      "color:#fff",
      "font:500 15px/1.3 system-ui,-apple-system,'Segoe UI',sans-serif",
      "box-shadow:0 10px 30px rgba(6,38,79,.35)",
      "max-width:calc(100vw - 32px)",
    ].join(";");
    const text = doc.createElement("span");
    text.textContent = "A new AMD Bot app is ready. Update to get the new look.";
    const download = doc.createElement("a");
    download.href = href;
    download.target = "_blank";
    download.rel = "noopener";
    download.textContent = isMac ? "Download for Mac" : "Download update";
    download.style.cssText =
      "background:#FFB020;color:#111;text-decoration:none;font-weight:600;padding:8px 16px;border-radius:999px;white-space:nowrap";
    const later = doc.createElement("button");
    later.type = "button";
    later.textContent = "Later";
    later.style.cssText =
      "background:transparent;border:0;color:#fff;opacity:.85;font:inherit;cursor:pointer;padding:8px 10px";
    later.addEventListener("click", () => {
      try {
        win.localStorage.setItem(DISMISS_KEY, String(Date.now()));
      } catch {}
      bar.remove();
    });
    bar.append(text, download, later);
    doc.body.append(bar);
  };
  win.setTimeout(show, 4000);
}
