const { execFile } = require("node:child_process");
const fs = require("node:fs/promises");
const path = require("node:path");

const validKey = key => Number.isInteger(key) && key >= 1 && key <= 24 && key !== 12;
function parseBindings(result) {
  if (result?.status === "absent") return { status: "absent", targets: [] };
  if (result?.status !== "present" || !Array.isArray(result.entries) || result.entries.length > 23) throw Error("Invalid pedal associations");
  const keys = new Set(), channels = new Set();
  const targets = result.entries.map(entry => {
    const url = new URL(entry.link);
    const web = url.protocol === "https:" && url.host === "mavoix.onrender.com" && url.pathname === "/aidant-alerte";
    const native = url.protocol === "mavoix-aidant:" && url.host === "open" && url.searchParams.get("apiBase")?.replace(/\/$/, "") === "https://mavoix.onrender.com";
    const channel = url.searchParams.get("channel"), accessKey = url.searchParams.get("key");
    if ((!web && !native) || url.username || url.password || url.searchParams.getAll("channel").length !== 1 || url.searchParams.getAll("key").length !== 1 ||
        !/^[a-zA-Z0-9_-]{1,160}$/.test(channel || "") || !/^[a-zA-Z0-9_-]{22,160}$/.test(accessKey || "") ||
        !validKey(entry.pedalKey) || keys.has(entry.pedalKey) || channels.has(channel) || typeof entry.id !== "string" || typeof entry.name !== "string") throw Error("Invalid pedal association");
    keys.add(entry.pedalKey); channels.add(channel);
    return { id: entry.id, name: entry.name.slice(0,80), channel, accessKey, pedalKey: entry.pedalKey, enabled: true };
  });
  if (result.profileId != null && (typeof result.profileId !== 'string' || !result.profileId || result.profileId.length > 160)) throw Error('Invalid linked profile');
  return { status: "present", targets, ...(result.profileId ? {profileId:result.profileId} : {}) };
}

function createBindingReader() {
  let stamp = "", cached, pending;
  return async () => {
    if (process.platform !== "win32") return { status: "absent", targets: [] };
    try {
      const file = path.join(process.env.LOCALAPPDATA, "PedaleGERUI", "programmation-boutons", "auxiliaires.protected");
      const info = await fs.stat(file).catch(error => { if (error.code === "ENOENT") return null; throw error; });
      if (!info) { stamp = ""; cached = null; return { status: "absent", targets: [] }; }
      const nextStamp = `${info.mtimeMs}:${info.size}`;
      if (cached && stamp === nextStamp) return cached;
      if (!pending) pending = new Promise((resolve, reject) => {
        execFile(path.join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
          ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", path.join(__dirname,"read-pedal-bindings.ps1").replace(/app\.asar([\\/])/, "app.asar.unpacked$1")],
          { windowsHide: true, timeout: 10000, maxBuffer: 100000, encoding: "utf8" },
          (error, stdout) => {
            if (error) return reject(Error("Pedal associations unavailable"));
            try { const value = parseBindings(JSON.parse(stdout.replace(/^\uFEFF/, "").trim())); cached = value; stamp = nextStamp; resolve(value); }
            catch { reject(Error("Pedal associations unavailable")); }
          });
      }).finally(() => { pending = null; });
      return await pending;
    } catch { cached = null; return { status: "error", targets: [] }; }
  };
}

function createShortcutRegistry(globalShortcut, onPress, now = Date.now) {
  const registered = new Map();
  const lastEvent = new Map();
  return {
    update(keys) {
      const desired = new Set(Array.isArray(keys) ? keys.filter(validKey) : []);
      for (const [key, accelerator] of registered) if (!desired.has(key)) { globalShortcut.unregister(accelerator); registered.delete(key); lastEvent.delete(key); }
      const failed = [];
      for (const key of desired) {
        if (registered.has(key)) continue;
        const accelerator = `Control+Alt+Shift+F${key}`;
        if (globalShortcut.register(accelerator, () => {
          // globalShortcut may deliver OS auto-repeat without a repeat flag.
          // Update on every event so a held pedal cannot alternate start/finish.
          const time = now(), previous = lastEvent.get(key) ?? -Infinity;
          lastEvent.set(key, time);
          if (time - previous >= 1100) onPress(key);
        })) registered.set(key, accelerator); else failed.push(key);
      }
      return { failed };
    },
    clear() { for (const accelerator of registered.values()) globalShortcut.unregister(accelerator); registered.clear(); lastEvent.clear(); },
  };
}
module.exports = { parseBindings, createBindingReader, createShortcutRegistry };
