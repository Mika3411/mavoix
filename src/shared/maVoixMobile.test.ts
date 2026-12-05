import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { canProbeMaVoixMobileSilently, linkMaVoixMobile } from "./maVoixMobile";

const GROUP = "0123456789abcdef0123456789abcdef";
const groupHash = (id: string) => createHash("sha256").update(id).digest("hex");

type Route = (init: RequestInit) => { status: number; body: unknown } | Promise<{ status: number; body: unknown }>;

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => (data.has(k) ? data.get(k)! : null),
    setItem: (k: string, v: string) => void data.set(k, String(v)),
    removeItem: (k: string) => void data.delete(k),
    data,
  };
}

let storage: ReturnType<typeof memoryStorage>;
let calls: { path: string; method: string; token: string | null; body: unknown }[];

/** Simulated Ma Voix Mobile bridge: one handler per "METHOD /path". */
function bridge(routes: Record<string, Route>) {
  const fetchMock = vi.fn(async (url: string, init: RequestInit = {}) => {
    const path = url.replace("http://127.0.0.1:47917", "");
    const method = init.method || "GET";
    const headers = (init.headers || {}) as Record<string, string>;
    calls.push({ path, method, token: headers["X-MaVoix-Jeton"] || null, body: init.body ? JSON.parse(String(init.body)) : undefined });
    const route = routes[`${method} ${path}`];
    if (!route) throw new TypeError("Failed to fetch");
    const { status, body } = await route(init);
    return { status, json: async () => body } as Response;
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const etat = (maVoix: unknown) => ({ status: 200, body: { ok: true, data: { relie: false, telephone: null, maVoix } } });

beforeEach(() => {
  storage = memoryStorage();
  calls = [];
  vi.stubGlobal("window", { localStorage: storage, setTimeout, clearTimeout });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("linkMaVoixMobile", () => {
  it("is silent when Ma Voix Mobile is not running", async () => {
    bridge({});
    const createCode = vi.fn();
    expect(await linkMaVoixMobile({ groupId: GROUP, createCode })).toEqual({ status: "absent" });
    expect(createCode).not.toHaveBeenCalled();
  });

  it("does nothing when Mobile is already linked to the same group", async () => {
    storage.setItem("maVoixMobileJeton", "jeton-web");
    bridge({ "GET /etat": () => etat({ relie: true, groupe: groupHash(GROUP), delie: false }) });
    const createCode = vi.fn();
    expect(await linkMaVoixMobile({ groupId: GROUP, createCode })).toEqual({ status: "deja" });
    expect(createCode).not.toHaveBeenCalled();
    expect(calls).toHaveLength(1);
    expect(calls[0].token).toBe("jeton-web");
  });

  it("asks for authorization once, then creates a code and sends it", async () => {
    let authorized = false;
    bridge({
      "GET /etat": () => (authorized ? etat({ relie: false, groupe: null, delie: false }) : { status: 401, body: { ok: false } }),
      "POST /autoriser": () => {
        authorized = true;
        return { status: 200, body: { ok: true, data: { jeton: "nouveau-jeton" } } };
      },
      "POST /lien": () => ({ status: 200, body: { ok: true, data: { profileName: "Léa" } } }),
    });
    const createCode = vi.fn(async () => "ABCDE-23456");
    expect(await linkMaVoixMobile({ groupId: GROUP, createCode })).toEqual({ status: "relie", profileName: "Léa" });
    expect(createCode).toHaveBeenCalledTimes(1);
    expect(storage.getItem("maVoixMobileJeton")).toBe("nouveau-jeton");
    const lien = calls.find((c) => c.path === "/lien")!;
    expect(lien.body).toEqual({ code: "ABCDE-23456" });
    expect(lien.token).toBe("nouveau-jeton");
  });

  it("stops asking automatically after a refusal, but the button asks again", async () => {
    let asked = 0;
    bridge({
      "GET /etat": () => ({ status: 401, body: { ok: false } }),
      "POST /autoriser": () => {
        asked++;
        return { status: 403, body: { ok: false } };
      },
    });
    const createCode = vi.fn();
    expect((await linkMaVoixMobile({ groupId: GROUP, createCode })).status).toBe("refuse");
    expect((await linkMaVoixMobile({ groupId: GROUP, createCode })).status).toBe("refuse");
    expect(asked).toBe(1);
    expect((await linkMaVoixMobile({ groupId: GROUP, createCode, manual: true })).status).toBe("refuse");
    expect(asked).toBe(2);
    expect(createCode).not.toHaveBeenCalled();
  });

  it("never relinks on its own after « Délier », another profile, or with an old Mobile", async () => {
    storage.setItem("maVoixMobileJeton", "jeton-web");
    let state: unknown = { relie: false, groupe: null, delie: true };
    bridge({ "GET /etat": () => etat(state), "POST /lien": () => ({ status: 200, body: { ok: true, data: {} } }) });
    const createCode = vi.fn(async () => "ABCDE-23456");
    expect((await linkMaVoixMobile({ groupId: GROUP, createCode })).status).toBe("delie");
    state = { relie: true, groupe: groupHash("f".repeat(32)), delie: false };
    expect((await linkMaVoixMobile({ groupId: GROUP, createCode })).status).toBe("autre");
    state = undefined;
    expect((await linkMaVoixMobile({ groupId: GROUP, createCode })).status).toBe("ancien");
    expect(createCode).not.toHaveBeenCalled();

    // The button does it anyway.
    state = { relie: true, groupe: groupHash("f".repeat(32)), delie: false };
    expect((await linkMaVoixMobile({ groupId: GROUP, createCode, manual: true })).status).toBe("relie");
    expect(createCode).toHaveBeenCalledTimes(1);
  });

  it("reports the error sent back by Mobile", async () => {
    storage.setItem("maVoixMobileJeton", "jeton-web");
    bridge({
      "GET /etat": () => etat({ relie: false, groupe: null, delie: false }),
      "POST /lien": () => ({ status: 400, body: { ok: false, error: "Ce code n'existe pas" } }),
    });
    expect(await linkMaVoixMobile({ groupId: GROUP, createCode: async () => "ABCDE-23456" })).toEqual({
      status: "erreur",
      error: "Ce code n'existe pas",
    });
  });
});

describe("canProbeMaVoixMobileSilently", () => {
  it("only probes without a browser prompt", async () => {
    const query = vi.fn(async () => ({ state: "prompt" }));
    vi.stubGlobal("navigator", { permissions: { query } });
    expect(await canProbeMaVoixMobileSilently()).toBe(false);
    query.mockResolvedValue({ state: "granted" });
    expect(await canProbeMaVoixMobileSilently()).toBe(true);
    query.mockResolvedValue({ state: "prompt" });
    storage.setItem("maVoixMobileJeton", "jeton-web");
    expect(await canProbeMaVoixMobileSilently()).toBe(true);
  });
});
