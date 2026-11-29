export type StorageArea = "local" | "session";

function getStorage(area: StorageArea) {
  return area === "local" ? window.localStorage : window.sessionStorage;
}

export function readStoredValue<T>(
  area: StorageArea, key: string, fallback: T, decode: (value: unknown) => T
): T {
  try {
    const raw = getStorage(area).getItem(key);
    return raw === null ? fallback : decode(JSON.parse(raw));
  } catch {
    return fallback;
  }
}

export function writeStoredValue(area: StorageArea, key: string, value: unknown): boolean {
  try {
    getStorage(area).setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function readBoolean(value: unknown) {
  return value === true;
}

export function readScrollPosition(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
}
