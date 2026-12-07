import {
  createLinkCode,
  deriveFromCode,
  formatLinkCode,
  fromBase64,
  isLinkCode,
  open,
  randomBytes,
  seal,
  sha256Hex,
  toBase64,
  toHex,
} from "./linkCrypto";

export const DEVICE_LINK_ENDPOINT = "https://kahpboskcxwzcrviqwix.supabase.co/functions/v1/mavoix-sync";
const STORAGE_KEY = "maVoixLienAppareils-v1";

export type LinkCredential = {
  id: string;
  token: string;
  key: string;
  profileId: string;
  profileName: string;
};

type ItemState = { rev: number; hash: string; adopt?: boolean };
type SavedLink = LinkCredential & { items: Record<string, ItemState> };

/**
 * One piece of shared data (profile, abbreviations…). `read` returns undefined
 * while local data is not ready yet (never synced), and null when this device
 * has nothing of that kind (it will then simply receive it).
 */
export type SyncItem<T = unknown> = {
  name: string;
  read: () => T | null | undefined;
  apply: (value: T) => void;
  merge: (local: T, remote: T) => T;
  /** What a device that just joined does with data it already had. */
  onJoin: "remote" | "merge";
};

export type SyncReport = { received: string[]; sent: string[] };

type Envelope = { v: 1; at: string; value: unknown };

export class DeviceLinkError extends Error {
  constructor(message: string, public code = "") {
    super(message);
  }
}

export class DeviceLink {
  private saved: SavedLink | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  /** How long the last created code works, as the server said (expiresIn); 30 minutes if it did not say. */
  codeLifetimeMs = 30 * 60 * 1000;

  // The browser's fetch throws "Illegal invocation" when called as a method of another
  // object (this.request(...)), so the default calls the global fetch directly.
  constructor(private storage: Storage, private request: typeof fetch = (input, init) => fetch(input, init)) {
    try {
      const parsed = JSON.parse(storage.getItem(STORAGE_KEY) || "null");
      if (parsed && /^[a-f0-9]{32}$/.test(parsed.id) && /^[a-f0-9]{64}$/.test(parsed.token) && typeof parsed.key === "string") {
        this.saved = { ...parsed, items: parsed.items || {} };
      }
    } catch {
      this.saved = null;
    }
  }

  get credential(): LinkCredential | null {
    if (!this.saved) return null;
    const { id, token, key, profileId, profileName } = this.saved;
    return { id, token, key, profileId, profileName };
  }

  private persist() {
    if (this.saved) this.storage.setItem(STORAGE_KEY, JSON.stringify(this.saved));
    else this.storage.removeItem(STORAGE_KEY);
  }

  private enqueue<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.catch(() => {}).then(work);
    this.queue = next;
    return next;
  }

  private async call(action: string, extra: Record<string, unknown> = {}, withCredential = true) {
    const body = withCredential && this.saved ? { action, id: this.saved.id, token: this.saved.token, ...extra } : { action, ...extra };
    let response: Response;
    const request = this.request;
    try {
      response = await request(DEVICE_LINK_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(60000),
      });
    } catch {
      throw new DeviceLinkError("Pas de connexion Internet. Nouvel essai automatique.", "offline");
    }
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      const code = String(result.error || "");
      if (code === "conflict") return { conflict: true, rev: Number(result.rev) || 0 };
      if (code === "rate_limit") throw new DeviceLinkError("Trop d'essais. Réessaie dans dix minutes.", code);
      if (code === "invalid_code") throw new DeviceLinkError("Ce code n'existe pas ou a expiré. Crée un nouveau code sur l'autre appareil.", code);
      if (code === "not_linked" || code === "forbidden") throw new DeviceLinkError("Cet appareil n'est plus relié. Entre un nouveau code.", "unlinked");
      if (code === "too_large") throw new DeviceLinkError("Ce profil est trop lourd pour être partagé (trop d'enregistrements ou de photos).", code);
      throw new DeviceLinkError("Liaison indisponible. Nouvel essai automatique.", code || "unavailable");
    }
    return result;
  }

  /** Starts a new link group from this device for the given profile. */
  create(profileId: string, profileName: string) {
    return this.enqueue(async () => {
      if (this.saved) return this.credential!;
      const candidate: SavedLink = {
        id: toHex(randomBytes(16)),
        token: toHex(randomBytes(32)),
        key: toBase64(randomBytes(32)),
        profileId,
        profileName: profileName.trim().slice(0, 80) || "Mon profil",
        items: {},
      };
      this.saved = candidate;
      try {
        await this.call("open");
      } catch (error) {
        this.saved = null;
        throw error;
      }
      this.persist();
      return this.credential!;
    });
  }

  /** Makes a one-time 10-minute code that lets another device or product join. */
  createCode() {
    return this.enqueue(async () => {
      if (!this.saved) throw new DeviceLinkError("Aucune liaison sur cet appareil.");
      const code = createLinkCode();
      const { lookup, wrapKey } = await deriveFromCode(code);
      const { id, token, key, profileId, profileName } = this.saved;
      const box = await seal(wrapKey, JSON.stringify({ v: 1, id, token, key, profileId, profileName }));
      const invited = await this.call("invite", { lookup, box });
      const seconds = Number((invited as { expiresIn?: unknown } | undefined)?.expiresIn);
      this.codeLifetimeMs = seconds > 0 ? seconds * 1000 : 30 * 60 * 1000;
      return formatLinkCode(code);
    });
  }

  /** Joins the group behind a code typed on this device. */
  join(code: string) {
    return this.enqueue(async () => {
      if (!isLinkCode(code)) throw new DeviceLinkError("Le code fait 10 caractères, par exemple ABCDE-23456.", "invalid_code");
      const { lookup, wrapKey } = await deriveFromCode(code);
      const result = await this.call("join", { lookup }, false);
      let joined: LinkCredential;
      try {
        joined = JSON.parse(await open(wrapKey, result.box));
      } catch {
        throw new DeviceLinkError("Code illisible. Crée un nouveau code sur l'autre appareil.", "invalid_code");
      }
      if (!/^[a-f0-9]{32}$/.test(joined.id) || !/^[a-f0-9]{64}$/.test(joined.token) || fromBase64(joined.key).length !== 32) {
        throw new DeviceLinkError("Code illisible. Crée un nouveau code sur l'autre appareil.", "invalid_code");
      }
      this.saved = {
        id: joined.id,
        token: joined.token,
        key: joined.key,
        profileId: String(joined.profileId || ""),
        profileName: String(joined.profileName || "Mon profil"),
        items: {},
      };
      this.persist();
      return this.credential!;
    });
  }

  /** Forgets the link on this device only. */
  leave() {
    return this.enqueue(async () => {
      this.saved = null;
      this.persist();
    });
  }

  /** Unlinks every device and deletes the shared data on the server. */
  forgetEverywhere() {
    return this.enqueue(async () => {
      if (!this.saved) return;
      await this.call("forget");
      this.saved = null;
      this.persist();
    });
  }

  private async decode(data: string) {
    const envelope = JSON.parse(await open(fromBase64(this.saved!.key), data)) as Envelope;
    return envelope.value;
  }

  private async encode(value: unknown) {
    const envelope: Envelope = { v: 1, at: new Date().toISOString(), value };
    return seal(fromBase64(this.saved!.key), JSON.stringify(envelope));
  }

  /** Reads one item straight from the server (used for the pedal relay credentials). */
  readItem(name: string) {
    return this.enqueue(async () => {
      if (!this.saved) return undefined;
      const result = await this.call("get", { items: [name] });
      const entry = result.items?.[name];
      return entry ? await this.decode(entry.data) : undefined;
    });
  }

  /** Two-way sync. Remote changes win when this device changed nothing; otherwise both are merged. */
  sync(items: SyncItem<any>[]) {
    return this.enqueue(async (): Promise<SyncReport> => {
      const report: SyncReport = { received: [], sent: [] };
      if (!this.saved) return report;
      const link = this.saved;
      const status = await this.call("status");
      const remoteRevs: Record<string, number> = status.items || {};
      const ready = items.map((item) => ({ item, local: item.read() })).filter((entry) => entry.local !== undefined);
      const toFetch = ready.filter(({ item }) => (remoteRevs[item.name] || 0) > (link.items[item.name]?.rev || 0)).map(({ item }) => item.name);
      const fetched: Record<string, { rev: number; data: string }> = toFetch.length ? (await this.call("get", { items: toFetch })).items || {} : {};

      for (const { item, local } of ready) {
        const known = link.items[item.name];
        const json = JSON.stringify(local);
        const localHash = await sha256Hex(json);
        const remote = fetched[item.name];
        const remoteRev = remoteRevs[item.name] || 0;

        if (remote && remote.rev > (known?.rev || 0)) {
          const remoteValue = await this.decode(remote.data);
          const untouched = local === null || (known ? known.hash === localHash : item.onJoin === "remote");
          if (untouched || known?.adopt) {
            item.apply(remoteValue);
            link.items[item.name] = { rev: remote.rev, hash: localHash, adopt: true };
            report.received.push(item.name);
            continue;
          }
          const merged = item.merge(local as never, remoteValue as never);
          item.apply(merged);
          const put = await this.call("put", { item: item.name, baseRev: remote.rev, data: await this.encode(merged) });
          if (put.conflict) continue;
          link.items[item.name] = { rev: put.rev, hash: "", adopt: true };
          report.received.push(item.name);
          report.sent.push(item.name);
          continue;
        }

        if (known?.adopt && known.rev === remoteRev) {
          // First look after applying remote data: whatever is on screen now is the synced state.
          link.items[item.name] = { rev: known.rev, hash: localHash };
          continue;
        }
        if (local === null || (known && known.hash === localHash && known.rev === remoteRev)) continue;
        const baseRev = remoteRev > (known?.rev || 0) ? remoteRev : known?.rev || 0;
        const put = await this.call("put", { item: item.name, baseRev, data: await this.encode(local) });
        if (put.conflict) continue;
        link.items[item.name] = { rev: put.rev, hash: localHash };
        report.sent.push(item.name);
      }
      if (this.saved === link) this.persist();
      return report;
    });
  }
}

export function mergeById<T extends { id?: string }>(local: T[] = [], remote: T[] = []) {
  const ids = new Set(local.map((entry) => entry.id));
  return [...local, ...remote.filter((entry) => !ids.has(entry.id))];
}
