import { createServer } from "node:http";
import { createRequire } from "node:module";
import { generateKeyPairSync, verify } from "node:crypto";
import http2 from "node:http2";
import { afterEach, describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const express = require("express");
const apns = require("./caregiver-apns");
const { registerCaregiverRoutes } = require("./caregiver/routes");
const { buildAppleAppSiteAssociation } = require("./assetlinks");

const ENV_KEYS = [
  "APNS_KEY_ID",
  "APNS_TEAM_ID",
  "APNS_KEY_BASE64",
  "APNS_KEY_P8",
  "APNS_CRITICAL",
  "APNS_BUNDLE_ID",
  "APPLE_TEAM_ID",
  "APNS_HOST_OVERRIDE",
];

afterEach(() => {
  for (const key of ENV_KEYS) delete process.env[key];
});

function base64UrlDecode(value) {
  return Buffer.from(value.replace(/-/g, "+").replace(/_/g, "/"), "base64");
}

async function withTestServer(callback) {
  const app = express();
  app.use(express.json({ limit: "32kb" }));
  registerCaregiverRoutes(app);
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    return await callback(baseUrl);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

describe("APNs for Ma Voix Aidant iPhone", () => {
  it("signs an ES256 JWT that Apple can verify", () => {
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    process.env.APNS_KEY_ID = "ABC123DEFG";
    process.env.APNS_TEAM_ID = "TEAM123456";
    process.env.APNS_KEY_BASE64 = Buffer.from(
      privateKey.export({ type: "pkcs8", format: "pem" })
    ).toString("base64");

    expect(apns.isApnsConfigured()).toBe(true);
    const jwt = apns.createApnsJwt(Date.now() + 99 * 60 * 60 * 1000);
    const [header, claims, signature] = jwt.split(".");
    expect(JSON.parse(base64UrlDecode(header))).toEqual({ alg: "ES256", kid: "ABC123DEFG" });
    expect(JSON.parse(base64UrlDecode(claims)).iss).toBe("TEAM123456");
    expect(base64UrlDecode(signature)).toHaveLength(64);
    expect(
      verify(
        "SHA256",
        Buffer.from(`${header}.${claims}`),
        { key: publicKey, dsaEncoding: "ieee-p1363" },
        base64UrlDecode(signature)
      )
    ).toBe(true);
  });

  it("builds a time-sensitive alarm push, critical once Apple approved", () => {
    const alert = { id: "a1", profileName: "Mika", message: "J'ai besoin de mon aidant." };
    const normal = apns.buildAlertPayload("chan123456789:key:x", alert);
    expect(normal.aps["interruption-level"]).toBe("time-sensitive");
    expect(normal.aps.sound).toBe(apns.ALERT_SOUND);
    expect(normal.aps.category).toBe("CAREGIVER_ALERT");
    expect(normal.aps.alert.title).toBe("Mika vous appelle");
    expect(normal.channel).toBe("chan123456789");
    expect(normal.alertId).toBe("a1");

    process.env.APNS_CRITICAL = "1";
    const critical = apns.buildAlertPayload("chan123456789", alert, 2);
    expect(critical.aps["interruption-level"]).toBe("critical");
    expect(critical.aps.sound).toEqual({ critical: 1, name: apns.ALERT_SOUND, volume: 1 });
    expect(critical.aps.alert.body).toContain("rappel 2");
  });

  it("does not push caregiver's own messages", () => {
    const payload = apns.buildMessagePayload("chan123456789", {
      senderName: "Mika",
      message: "Bonjour",
      messageType: "text",
    });
    expect(payload.aps.alert).toEqual({ title: "Message de Mika", body: "Bonjour" });
  });

  it("validates APNs device tokens", () => {
    expect(apns.sanitizeApnsToken("A".repeat(64))).toBe("a".repeat(64));
    expect(apns.sanitizeApnsToken("not-a-token")).toBe("");
    expect(apns.sanitizeApnsEnvironment("sandbox")).toBe("sandbox");
    expect(apns.sanitizeApnsEnvironment("other")).toBe("production");
  });

  it("registers an iPhone token and acknowledges alerts", async () => {
    await withTestServer(async (baseUrl) => {
      const channel = `ioschannel${Date.now().toString(36)}`;
      const register = await fetch(`${baseUrl}/api/caregiver-device-token`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          channel,
          platform: "ios",
          token: "ab".repeat(32),
          environment: "sandbox",
          bundleId: "fr.thorez.mavoix.aidant",
        }),
      });
      expect(register.status).toBe(200);
      expect(await register.json()).toMatchObject({
        success: true,
        platform: "ios",
        pushEnabled: false,
        tokenCount: 1,
      });

      const bad = await fetch(`${baseUrl}/api/caregiver-device-token`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channel, platform: "ios", token: "xyz" }),
      });
      expect(bad.status).toBe(400);

      const ack = await fetch(`${baseUrl}/api/caregiver-alert/ack`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channel, id: "alert-1" }),
      });
      expect(ack.status).toBe(200);
      expect(await ack.json()).toEqual({ success: true, stopped: false });

      const remove = await fetch(`${baseUrl}/api/caregiver-device-token/remove`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channel, platform: "ios", token: "ab".repeat(32) }),
      });
      expect(await remove.json()).toMatchObject({ success: true, tokenCount: 0 });
    });
  });

  it("publishes the iPhone universal link file", () => {
    expect(buildAppleAppSiteAssociation().applinks.details[0].appIDs).toEqual([]);
    process.env.APPLE_TEAM_ID = "TEAM123456";
    expect(buildAppleAppSiteAssociation().applinks.details[0]).toEqual({
      appIDs: ["TEAM123456.fr.thorez.mavoix.aidant"],
      components: [{ "/": "/aidant-alerte*" }],
    });
  });

  it("sends alert pushes over HTTP/2, repeats them, and stops on ack", async () => {
    const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    process.env.APNS_KEY_ID = "ABC123DEFG";
    process.env.APNS_TEAM_ID = "TEAM123456";
    process.env.APNS_KEY_P8 = privateKey.export({ type: "pkcs8", format: "pem" });

    const received = [];
    const server = http2.createServer();
    server.on("stream", (stream, headers) => {
      let body = "";
      stream.setEncoding("utf8");
      stream.on("data", (chunk) => (body += chunk));
      stream.on("end", () => {
        received.push({ headers, body: JSON.parse(body) });
        stream.respond({ ":status": 200 });
        stream.end();
      });
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    process.env.APNS_HOST_OVERRIDE = `http://127.0.0.1:${server.address().port}`;

    const roomKey = `apnsroom${Date.now().toString(36)}`;
    const token = "cd".repeat(32);
    try {
      await apns.saveCaregiverApnsToken(roomKey, token, "sandbox", "fr.thorez.mavoix.aidant");
      const result = await apns.sendCaregiverAlertApnsPushes(
        roomKey,
        { id: "alert42", profileName: "Mika", message: "Aide" },
        { intervalMs: 20 }
      );
      expect(result).toEqual({ deliveredTo: 1, tokenCount: 1, configured: true });
      expect(received[0].headers[":path"]).toBe(`/3/device/${token}`);
      expect(received[0].headers["apns-topic"]).toBe("fr.thorez.mavoix.aidant");
      expect(received[0].headers["apns-push-type"]).toBe("alert");
      expect(received[0].headers.authorization).toMatch(/^bearer /);
      expect(received[0].body.alertId).toBe("alert42");

      await new Promise((resolve) => setTimeout(resolve, 70));
      expect(received.length).toBeGreaterThan(1);
      expect(apns.stopCaregiverAlertRepeats(roomKey, "alert42")).toBe(true);
      const countAfterAck = received.length;
      await new Promise((resolve) => setTimeout(resolve, 70));
      expect(received.length).toBeLessThanOrEqual(countAfterAck + 1);
    } finally {
      apns.stopCaregiverAlertRepeats(roomKey);
      await apns.removeCaregiverApnsToken(roomKey, token);
      await new Promise((resolve) => server.close(resolve));
    }
  });
});

describe("Apple notifications and encrypted texts", () => {
  const sealed = "mvc1:AQABAgMEBQYHCAkKCwwNDg9HS23YkHItMH37qKA5N9uZ";

  it("never shows an encrypted alert on the lock screen", () => {
    const payload = apns.buildAlertPayload("canal:key:x", {
      profileName: sealed,
      message: sealed,
      lastUnreadMessage: sealed,
    });
    const text = JSON.stringify(payload);
    expect(text).not.toContain("mvc1:");
    expect(payload.aps.alert.title).toBe("Appel Ma Voix");
    expect(payload.aps.alert.body).toBe("J'ai besoin de mon aidant.");
  });

  it("never shows an encrypted message on the lock screen", () => {
    const payload = apns.buildMessagePayload("canal:key:x", {
      senderName: sealed,
      message: sealed,
    });
    expect(JSON.stringify(payload)).not.toContain("mvc1:");
    expect(payload.aps.alert.title).toBe("Message de Patient");
    expect(payload.aps.alert.body).toBe("Nouveau message");
  });
});
