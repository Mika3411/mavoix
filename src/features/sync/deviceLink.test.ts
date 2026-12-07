import { describe, expect, it } from "vitest";
import { createHandler, hash } from "../../../supabase/functions/mavoix-sync/core.js";
import { DeviceLink, type SyncItem } from "./deviceLink";
import { deriveFromCode, open, seal } from "./linkCrypto";
import { mergeAbbreviations, mergeProfiles } from "./syncItems";

function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() { return data.size; },
    clear: () => data.clear(),
    getItem: (k) => (data.has(k) ? data.get(k)! : null),
    key: (i) => [...data.keys()][i] ?? null,
    removeItem: (k) => void data.delete(k),
    setItem: (k, v) => void data.set(k, String(v)),
  };
}

// In-memory copy of public.mavoix_sync_request, behind the real edge-function handler.
function fakeServer() {
  const groups = new Map<string, string>();
  const items = new Map<string, { rev: number; data: string }>();
  const invites = new Map<string, { group: string; box: string }>();
  const stored: string[] = [];
  const rpc = async (action: string, body: any) => {
    if (action === "join") {
      const invite = invites.get(body.lookupHash);
      if (!invite) return { error: "invalid_code" };
      return { box: invite.box };
    }
    if (action === "open" && !groups.has(body.id)) groups.set(body.id, body.tokenHash);
    if (!groups.has(body.id)) return { error: "not_linked" };
    if (groups.get(body.id) !== body.tokenHash) return { error: "forbidden" };
    const key = (n: string) => body.id + "/" + n;
    if (action === "open") return { ok: true };
    if (action === "invite") { invites.set(body.lookupHash, { group: body.id, box: body.box }); stored.push(body.box); return { expiresIn: 600 }; }
    if (action === "status") return { items: Object.fromEntries([...items].filter(([k]) => k.startsWith(body.id + "/")).map(([k, v]) => [k.split("/")[1], v.rev])) };
    if (action === "get") return { items: Object.fromEntries(body.items.filter((n: string) => items.has(key(n))).map((n: string) => [n, items.get(key(n))])) };
    if (action === "put") {
      const rev = items.get(key(body.item))?.rev || 0;
      if (rev !== body.baseRev) return { error: "conflict", rev };
      items.set(key(body.item), { rev: rev + 1, data: body.data }); stored.push(body.data);
      return { rev: rev + 1 };
    }
    if (action === "forget") { groups.delete(body.id); return { ok: true }; }
    return { error: "invalid_request" };
  };
  const handler = createHandler(rpc);
  const request = ((_url: string, init: RequestInit) => handler(new Request("https://test.local", init))) as unknown as typeof fetch;
  return { request, stored, groups };
}

function memoryItem<T>(name: string, initial: T | null, merge: (a: T, b: T) => T, onJoin: "remote" | "merge" = "merge") {
  const box = { value: initial };
  const item: SyncItem<T> = { name, onJoin, read: () => box.value, apply: (v) => { box.value = v; }, merge };
  return { box, item };
}

describe("linkCrypto", () => {
  it("round-trips and rejects tampering or a wrong key", async () => {
    const key = crypto.getRandomValues(new Uint8Array(32));
    const sealed = await seal(key, "Bonjour « é » 🙂");
    expect(await open(key, sealed)).toBe("Bonjour « é » 🙂");
    const bytes = Uint8Array.from(atob(sealed), (c) => c.charCodeAt(0));
    bytes[20] ^= 1;
    await expect(open(key, btoa(String.fromCharCode(...bytes)))).rejects.toThrow("integrity");
    await expect(open(crypto.getRandomValues(new Uint8Array(32)), sealed)).rejects.toThrow();
  });
  it("derives the same lookup with or without the dash and lowercase", async () => {
    const a = await deriveFromCode("ABCDE-23456");
    const b = await deriveFromCode("abcde23456");
    expect(a.lookup).toBe(b.lookup);
    expect(a.lookup).toMatch(/^[a-f0-9]{64}$/);
  });
});

describe("DeviceLink", () => {
  it("links a second device with one code and keeps both in sync, without the server seeing clear data", async () => {
    const server = fakeServer();
    const phone = new DeviceLink(memoryStorage(), server.request);
    const pc = new DeviceLink(memoryStorage(), server.request);
    const phoneAbbr = memoryItem("abreviations", { custom: { bjr: "bonjour" }, disabled: [], plurals: {} }, mergeAbbreviations);
    const pcAbbr = memoryItem("abreviations", { custom: { stp: "s'il te plaît" }, disabled: [], plurals: {} }, mergeAbbreviations);
    const phoneProfile = memoryItem<any>("profil", { id: "P", name: "Marie", phrases: [{ id: "1", text: "J'ai soif" }], medicalInfo: { allergies: "pénicilline" } }, mergeProfiles, "remote");
    const pcProfile = memoryItem<any>("profil", null, mergeProfiles, "remote");

    await phone.create("P", "Marie");
    await phone.sync([phoneProfile.item, phoneAbbr.item]);
    const code = await phone.createCode();
    expect(code).toMatch(/^[2-9A-HJ-NP-Z]{5}-[2-9A-HJ-NP-Z]{5}$/);

    const joined = await pc.join(code.toLowerCase());
    expect(joined.profileId).toBe("P");
    // The same code also links a third product during its 30 minutes.
    expect((await new DeviceLink(memoryStorage(), server.request).join(code)).profileId).toBe("P");
    await expect(new DeviceLink(memoryStorage(), server.request).join("ZZZZZ-ZZZZZ")).rejects.toThrow("expiré");

    await pc.sync([pcProfile.item, pcAbbr.item]);
    expect(pcProfile.box.value.medicalInfo.allergies).toBe("pénicilline");
    expect(pcAbbr.box.value!.custom).toEqual({ bjr: "bonjour", stp: "s'il te plaît" });

    await phone.sync([phoneProfile.item, phoneAbbr.item]);
    expect(phoneAbbr.box.value!.custom.stp).toBe("s'il te plaît");

    // Edit on the PC, then the phone receives it.
    await pc.sync([pcProfile.item, pcAbbr.item]); // adopt step
    pcProfile.box.value = { ...pcProfile.box.value, phrases: [...pcProfile.box.value.phrases, { id: "2", text: "J'ai froid" }] };
    const sent = await pc.sync([pcProfile.item, pcAbbr.item]);
    expect(sent.sent).toEqual(["profil"]);
    await phone.sync([phoneProfile.item, phoneAbbr.item]);
    expect(phoneProfile.box.value.phrases.map((p: any) => p.id)).toEqual(["1", "2"]);

    // Nothing readable on the server.
    for (const blob of server.stored) {
      expect(blob).not.toContain("pénicilline");
      expect(atob(blob)).not.toContain("bonjour");
    }
  });

  it("merges when both devices changed the same thing at the same time", async () => {
    const server = fakeServer();
    const a = new DeviceLink(memoryStorage(), server.request);
    const b = new DeviceLink(memoryStorage(), server.request);
    const pa = memoryItem<any>("profil", { id: "P", phrases: [{ id: "1" }] }, mergeProfiles, "remote");
    const pb = memoryItem<any>("profil", null, mergeProfiles, "remote");
    await a.create("P", "P");
    await a.sync([pa.item]);
    await b.join(await a.createCode());
    await b.sync([pb.item]);
    await b.sync([pb.item]);
    await a.sync([pa.item]);
    pa.box.value = { ...pa.box.value, phrases: [...pa.box.value.phrases, { id: "A" }] };
    pb.box.value = { ...pb.box.value, phrases: [...pb.box.value.phrases, { id: "B" }] };
    await a.sync([pa.item]);
    await b.sync([pb.item]);
    await a.sync([pa.item]);
    await b.sync([pb.item]);
    await a.sync([pa.item]);
    const ids = (v: any) => v.phrases.map((p: any) => p.id).sort();
    expect(ids(pa.box.value)).toEqual(["1", "A", "B"]);
    expect(ids(pb.box.value)).toEqual(["1", "A", "B"]);
  });

  it("forgetting everywhere unlinks the other devices", async () => {
    const server = fakeServer();
    const a = new DeviceLink(memoryStorage(), server.request);
    const b = new DeviceLink(memoryStorage(), server.request);
    await a.create("P", "P");
    await b.join(await a.createCode());
    await a.forgetEverywhere();
    expect(a.credential).toBeNull();
    await expect(b.sync([memoryItem("x", 1, (l) => l).item])).rejects.toThrow("plus relié");
  });

  it("calls the global fetch without binding it to the DeviceLink (no Illegal invocation)", async () => {
    const server = fakeServer();
    const realFetch = globalThis.fetch;
    // Like the browser: fetch refuses any receiver other than the global object.
    globalThis.fetch = function (this: unknown, input: any, init?: any) {
      if (this !== undefined && this !== globalThis) throw new TypeError("Illegal invocation");
      return server.request(input, init);
    } as typeof fetch;
    try {
      const link = new DeviceLink(memoryStorage());
      await link.create("P", "P");
      expect(await link.createCode()).toMatch(/^[2-9A-HJ-NP-Z]{5}-[2-9A-HJ-NP-Z]{5}$/);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

describe("mavoix-sync edge function", () => {
  it("hashes the device token and lookup before they reach the database", async () => {
    const calls: any[] = [];
    const handler = createHandler(async (action: string, body: any) => { calls.push([action, body]); return { ok: true }; });
    const post = (data: object) => handler(new Request("https://t", { method: "POST", body: JSON.stringify(data) }));
    await post({ action: "open", id: "a".repeat(32), token: "b".repeat(64), extra: "x" });
    expect(calls[0][1]).toEqual({ id: "a".repeat(32), tokenHash: await hash("b".repeat(64)) });
    await post({ action: "join", lookup: "c".repeat(64) });
    expect(calls[1][1]).toEqual({ lookupHash: await hash("c".repeat(64)) });
    expect((await post({ action: "put", id: "a".repeat(32), token: "b".repeat(64), item: "Bad Name", baseRev: 0, data: "x" })).status).toBe(400);
    expect((await post({ action: "status", id: "short", token: "b".repeat(64) })).status).toBe(400);
    const failing = createHandler(async () => { throw Error("db secret"); });
    const response = await failing(new Request("https://t", { method: "POST", body: JSON.stringify({ action: "status", id: "a".repeat(32), token: "b".repeat(64) }) }));
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "unavailable" });
  });
});
