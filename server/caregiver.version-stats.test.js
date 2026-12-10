// Anonymous count of the links still on an old app (raw key) versus updated
// apps (proof): it tells when CAREGIVER_SEALED_WRITES can be turned on.
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { afterEach, describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const express = require("express");
const { registerCaregiverRoutes } = require("./caregiver/routes");
const {
  appKindOf,
  getCaregiverVersionStats,
  recordCaregiverAccess,
  resetCaregiverVersionStats,
} = require("./caregiver/versionStats");

const ACCESS_KEY = "caregiverAccessKey1234567890";
const proofFor = (channel, key) => createHash("sha256").update(`${channel}.${key}`).digest("base64url");

async function withServer(callback) {
  const app = express();
  app.use(express.json({ limit: "32kb" }));
  registerCaregiverRoutes(app);
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    return await callback(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

afterEach(() => {
  resetCaregiverVersionStats();
  vi.restoreAllMocks();
});

describe("caregiver version stats", () => {
  it("recognises each app from its User-Agent", () => {
    expect(appKindOf("Dalvik/2.1.0 (Linux; U; Android 14; SM-S921B Build/UP1A)")).toBe("aidantAndroid");
    expect(appKindOf("MaVoixAidant/12 CFNetwork/3826 Darwin/25.0.0")).toBe("aidantIphone");
    expect(appKindOf("Mozilla/5.0 (Linux; Android 14; SM-S921B; wv) AppleWebKit/537.36")).toBe("maVoixAndroid");
    expect(appKindOf("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131")).toBe("web");
    expect(appKindOf("")).toBe("windows");
    expect(appKindOf(undefined)).toBe("windows");
  });

  it("counts distinct links per version, never twice the same link", () => {
    const now = new Date("2026-12-10T12:00:00Z");
    recordCaregiverAccess({ channel: "linkOld_000001", mode: "oldVersion", userAgent: "Dalvik/2.1.0", now });
    recordCaregiverAccess({ channel: "linkOld_000001", mode: "oldVersion", userAgent: "Dalvik/2.1.0", now });
    recordCaregiverAccess({ channel: "linkOld_000002", mode: "oldVersion", userAgent: "", now });
    recordCaregiverAccess({ channel: "linkNew_000001", mode: "newVersion", userAgent: "Dalvik/2.1.0", now });
    recordCaregiverAccess({ channel: "linkBare_00001", mode: "noKey", userAgent: "Mozilla/5.0", now });
    const stats = getCaregiverVersionStats(now);
    expect(stats.total.oldVersion).toEqual({ links: 2, byApp: { aidantAndroid: 1, windows: 1 } });
    expect(stats.total.newVersion).toEqual({ links: 1, byApp: { aidantAndroid: 1 } });
    expect(stats.total.noKey).toEqual({ links: 1, byApp: { web: 1 } });
    expect(JSON.stringify(stats)).not.toMatch(/linkOld|linkNew|linkBare/);
  });

  it("keeps the last 7 days in the total and logs each finished day", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    recordCaregiverAccess({ channel: "linkOld_000001", mode: "oldVersion", userAgent: "", now: new Date("2026-12-01T10:00:00Z") });
    recordCaregiverAccess({ channel: "linkNew_000001", mode: "newVersion", userAgent: "", now: new Date("2026-12-09T10:00:00Z") });
    expect(log).toHaveBeenCalledWith("[chiffrement-versions] 2026-12-01 ancienne=1 (windows 1) nouvelle=0 sansCle=0");
    recordCaregiverAccess({ channel: "linkNew_000002", mode: "newVersion", userAgent: "", now: new Date("2026-12-10T10:00:00Z") });
    const stats = getCaregiverVersionStats(new Date("2026-12-10T18:00:00Z"));
    expect(stats.total.oldVersion.links).toBe(0);
    expect(stats.total.newVersion.links).toBe(2);
    expect(stats.days.map((day) => day.day)).toEqual(["2026-12-09", "2026-12-10"]);
  });

  it("is fed by every caregiver call and served as numbers only", async () => {
    await withServer(async (baseUrl) => {
      const channel = `statschannel${Date.now().toString(36)}`;
      await fetch(`${baseUrl}/api/caregiver-alert/latest?channel=${channel}&key=${ACCESS_KEY}`, {
        headers: { "User-Agent": "Dalvik/2.1.0" },
      });
      await fetch(`${baseUrl}/api/caregiver-alert/latest?channel=${channel}&proof=${proofFor(channel, ACCESS_KEY)}`, {
        headers: { "User-Agent": "MaVoixAidant/12 CFNetwork/3826 Darwin/25.0.0" },
      });
      await fetch(`${baseUrl}/api/caregiver-alert/latest?channel=${channel}&proof=abc`);
      const response = await fetch(`${baseUrl}/api/caregiver-crypto/versions`);
      expect(response.headers.get("cache-control")).toBe("no-store");
      const stats = await response.json();
      expect(stats.total.oldVersion).toEqual({ links: 1, byApp: { aidantAndroid: 1 } });
      expect(stats.total.newVersion).toEqual({ links: 1, byApp: { aidantIphone: 1 } });
      expect(JSON.stringify(stats)).not.toContain(channel);
      expect(JSON.stringify(stats)).not.toContain(ACCESS_KEY);
    });
  });
});
