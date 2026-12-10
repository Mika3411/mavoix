// Apple Push Notification service (APNs) for the iPhone "Ma Voix Aidant" app.
// iOS does not allow a permanent listening connection like the Android app,
// so each caregiver alert is pushed by the server through APNs.
//
// Environment (Render):
//   APNS_KEY_ID        10-char key id of the .p8 key (Apple Developer > Keys)
//   APNS_TEAM_ID       10-char Apple team id
//   APNS_KEY_BASE64    base64 of the .p8 file (or APNS_KEY_P8 with the raw PEM)
//   APNS_BUNDLE_ID     default topic, "fr.thorez.mavoix.aidant"
//   APNS_CRITICAL      "1" once Apple granted the Critical Alerts entitlement
const http2 = require("http2");
const { createPrivateKey, sign } = require("crypto");
const { supabaseRestRequest } = require("./supabase-rest");
const { isSealedText } = require("./caregiver/access");

const DEFAULT_BUNDLE_ID = "fr.thorez.mavoix.aidant";
const APNS_HOSTS = {
  production: "https://api.push.apple.com",
  sandbox: "https://api.sandbox.push.apple.com",
};
const JWT_TTL_MS = 40 * 60 * 1000;
const ALERT_SOUND = "aidant-alarm.caf";
const MESSAGE_SOUND = "aidant-message.caf";

// Repeated alert pushes until a caregiver answers "J'arrive".
const REPEAT_INTERVAL_MS = 30 * 1000;
const REPEAT_MAX = 9;

const memoryTokens = new Map();
const repeatTimers = new Map();
let cachedJwt = null;
let cachedJwtAt = 0;

function sanitizeText(value, maxLength = 140) {
  if (typeof value !== "string") return "";
  return value.trim().replace(/\s+/g, " ").slice(0, maxLength);
}

function sanitizeApnsToken(value) {
  if (typeof value !== "string") return "";
  const cleanValue = value.trim().toLowerCase();
  return /^[0-9a-f]{64,200}$/.test(cleanValue) ? cleanValue : "";
}

function sanitizeApnsEnvironment(value) {
  return value === "sandbox" ? "sandbox" : "production";
}

function sanitizeBundleId(value) {
  if (typeof value !== "string") return getDefaultBundleId();
  const cleanValue = value.trim();
  return /^[A-Za-z0-9.-]{3,155}$/.test(cleanValue) ? cleanValue : getDefaultBundleId();
}

function getDefaultBundleId() {
  return String(process.env.APNS_BUNDLE_ID || DEFAULT_BUNDLE_ID).trim();
}

function getApnsPrivateKeyText() {
  const base64Value = String(process.env.APNS_KEY_BASE64 || "").trim();
  if (base64Value) {
    return Buffer.from(base64Value, "base64").toString("utf8").trim();
  }
  return String(process.env.APNS_KEY_P8 || "").replace(/\\n/g, "\n").trim();
}

function isApnsConfigured() {
  return Boolean(
    String(process.env.APNS_KEY_ID || "").trim() &&
      String(process.env.APNS_TEAM_ID || "").trim() &&
      getApnsPrivateKeyText()
  );
}

function isCriticalEnabled() {
  return String(process.env.APNS_CRITICAL || "").trim() === "1";
}

function base64Url(value) {
  return Buffer.from(value)
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

function createApnsJwt(now = Date.now()) {
  if (cachedJwt && now - cachedJwtAt < JWT_TTL_MS) return cachedJwt;

  const header = { alg: "ES256", kid: String(process.env.APNS_KEY_ID).trim() };
  const claims = {
    iss: String(process.env.APNS_TEAM_ID).trim(),
    iat: Math.floor(now / 1000),
  };
  const signingInput = `${base64Url(JSON.stringify(header))}.${base64Url(
    JSON.stringify(claims)
  )}`;
  const signature = sign("SHA256", Buffer.from(signingInput), {
    key: createPrivateKey(getApnsPrivateKeyText()),
    dsaEncoding: "ieee-p1363",
  });
  cachedJwt = `${signingInput}.${base64Url(signature)}`;
  cachedJwtAt = now;
  return cachedJwt;
}

// ---------- token storage (same table as Android: caregiver_push_tokens) ----------

function tokenQuery(channel, token) {
  const filters = [
    `channel=eq.${encodeURIComponent(channel)}`,
    "platform=eq.ios",
  ];
  if (token) filters.push(`token=eq.${encodeURIComponent(token)}`);
  return filters.join("&");
}

function memoryFor(channel) {
  if (!memoryTokens.has(channel)) memoryTokens.set(channel, new Map());
  return memoryTokens.get(channel);
}

async function saveCaregiverApnsToken(channel, token, environment, bundleId) {
  const record = {
    token,
    environment: sanitizeApnsEnvironment(environment),
    bundleId: sanitizeBundleId(bundleId),
  };
  memoryFor(channel).set(token, record);
  const response = await supabaseRestRequest(
    "POST",
    "caregiver_push_tokens?on_conflict=channel,platform,token",
    [
      {
        channel,
        platform: "ios",
        token,
        package_name: null,
        environment: record.environment,
        bundle_id: record.bundleId,
        updated_at: new Date().toISOString(),
      },
    ],
    { Prefer: "resolution=merge-duplicates,return=minimal" }
  );
  if (!response.ok && !response.notConfigured) {
    console.warn("Supabase APNs token upsert failed", response.statusCode || 0);
  }
  return (await getCaregiverApnsTokens(channel)).length;
}

async function removeCaregiverApnsToken(channel, token) {
  const tokens = memoryTokens.get(channel);
  if (tokens) {
    tokens.delete(token);
    if (tokens.size === 0) memoryTokens.delete(channel);
  }
  await supabaseRestRequest("DELETE", `caregiver_push_tokens?${tokenQuery(channel, token)}`, undefined, {
    Prefer: "return=minimal",
  });
  return (await getCaregiverApnsTokens(channel)).length;
}

async function getCaregiverApnsTokens(channel) {
  const byToken = new Map();
  for (const record of (memoryTokens.get(channel) || new Map()).values()) {
    byToken.set(record.token, record);
  }
  const response = await supabaseRestRequest(
    "GET",
    `caregiver_push_tokens?${tokenQuery(channel)}&select=token,environment,bundle_id`
  );
  if (response.ok && Array.isArray(response.data)) {
    for (const row of response.data) {
      const token = sanitizeApnsToken(row?.token);
      if (!token) continue;
      byToken.set(token, {
        token,
        environment: sanitizeApnsEnvironment(row?.environment),
        bundleId: sanitizeBundleId(row?.bundle_id),
      });
    }
  }
  return Array.from(byToken.values());
}

// ---------- payloads ----------

// Apple affiche la notification tel quel : un texte chiffré (mvc1:) ne doit
// jamais y apparaître, on met alors le texte par défaut.
function readableText(value, maxLength) {
  return isSealedText(value) ? "" : sanitizeText(value, maxLength);
}

function getPublicChannel(roomKey) {
  return String(roomKey || "").split(":")[0];
}

function buildAlertPayload(roomKey, payload, attempt = 0) {
  const profileName = readableText(payload?.profileName, 80);
  const message = readableText(payload?.message, 180) || "J'ai besoin de mon aidant.";
  const lastUnreadMessage = readableText(payload?.lastUnreadMessage, 240);
  const critical = isCriticalEnabled();
  const title = profileName ? `${profileName} vous appelle` : "Appel Ma Voix";
  const body = attempt > 0 ? `${message} (rappel ${attempt})` : message;

  return {
    aps: {
      alert: {
        title,
        body: lastUnreadMessage ? `${body}\n${lastUnreadMessage}` : body,
      },
      sound: critical
        ? { critical: 1, name: ALERT_SOUND, volume: 1.0 }
        : ALERT_SOUND,
      "interruption-level": critical ? "critical" : "time-sensitive",
      "relevance-score": 1.0,
      category: "CAREGIVER_ALERT",
      "thread-id": `alert-${getPublicChannel(roomKey)}`,
    },
    type: "caregiver-alert",
    channel: getPublicChannel(roomKey),
    alertId: payload?.id || "",
    profileName,
    createdAt: payload?.createdAt || "",
  };
}

function buildMessagePayload(roomKey, message) {
  const senderName = readableText(message?.senderName, 80) || "Patient";
  const text =
    message?.messageType === "audio"
      ? "Message audio"
      : readableText(message?.message, 220) || "Nouveau message";
  return {
    aps: {
      alert: { title: `Message de ${senderName}`, body: text },
      sound: MESSAGE_SOUND,
      "interruption-level": "active",
      "thread-id": `messages-${getPublicChannel(roomKey)}`,
    },
    type: "caregiver-message",
    channel: getPublicChannel(roomKey),
    messageId: message?.id || "",
  };
}

// ---------- sending ----------

function http2Post(host, path, headers, body) {
  return new Promise((resolve) => {
    let client;
    try {
      client = http2.connect(host);
    } catch (error) {
      resolve({ statusCode: 0, body: "", error: error.message });
      return;
    }
    client.on("error", (error) => {
      resolve({ statusCode: 0, body: "", error: error.message });
    });
    const request = client.request({ ":method": "POST", ":path": path, ...headers });
    let statusCode = 0;
    let responseBody = "";
    request.setEncoding("utf8");
    request.setTimeout(10000, () => request.close(http2.constants.NGHTTP2_CANCEL));
    request.on("response", (responseHeaders) => {
      statusCode = Number(responseHeaders[":status"] || 0);
    });
    request.on("data", (chunk) => {
      responseBody += chunk;
    });
    request.on("close", () => {
      client.close();
      resolve({ statusCode, body: responseBody });
    });
    request.on("error", (error) => {
      client.close();
      resolve({ statusCode: 0, body: "", error: error.message });
    });
    request.end(body);
  });
}

function getApnsReason(responseBody) {
  try {
    return JSON.parse(responseBody || "{}").reason || "";
  } catch {
    return "";
  }
}

async function sendApns(record, payload, { pushType = "alert", priority = 10, collapseId, expirationSeconds = 600 } = {}) {
  if (!isApnsConfigured()) return { sent: false, reason: "not_configured" };
  let jwt;
  try {
    jwt = createApnsJwt();
  } catch (error) {
    return { sent: false, reason: `jwt_error: ${error.message}` };
  }
  const headers = {
    authorization: `bearer ${jwt}`,
    "apns-topic": record.bundleId || getDefaultBundleId(),
    "apns-push-type": pushType,
    "apns-priority": String(priority),
    "apns-expiration": String(Math.floor(Date.now() / 1000) + expirationSeconds),
    "content-type": "application/json",
  };
  if (collapseId) headers["apns-collapse-id"] = collapseId.slice(0, 64);

  const host =
    String(process.env.APNS_HOST_OVERRIDE || "").trim() ||
    APNS_HOSTS[record.environment] ||
    APNS_HOSTS.production;
  const response = await http2Post(host, `/3/device/${record.token}`, headers, JSON.stringify(payload));
  if (response.statusCode === 200) return { sent: true };
  return {
    sent: false,
    statusCode: response.statusCode,
    reason: getApnsReason(response.body) || response.error || "apns_error",
  };
}

function shouldRemoveToken(result) {
  return (
    result.statusCode === 410 ||
    result.reason === "BadDeviceToken" ||
    result.reason === "Unregistered" ||
    result.reason === "DeviceTokenNotForTopic"
  );
}

async function sendToAll(roomKey, payload, options) {
  const records = await getCaregiverApnsTokens(roomKey);
  if (records.length === 0) {
    return { deliveredTo: 0, tokenCount: 0, configured: isApnsConfigured() };
  }
  const results = await Promise.all(
    records.map(async (record) => {
      const result = await sendApns(record, payload, options);
      if (shouldRemoveToken(result)) {
        await removeCaregiverApnsToken(roomKey, record.token);
      } else if (!result.sent && result.reason !== "not_configured") {
        console.warn("APNs send failed", result.statusCode || 0, result.reason);
      }
      return result;
    })
  );
  return {
    deliveredTo: results.filter((result) => result.sent).length,
    tokenCount: records.length,
    configured: isApnsConfigured(),
  };
}

function repeatKey(roomKey, alertId) {
  return `${roomKey}|${alertId}`;
}

function stopCaregiverAlertRepeats(roomKey, alertId) {
  if (alertId) {
    const key = repeatKey(roomKey, alertId);
    const timer = repeatTimers.get(key);
    if (timer) clearTimeout(timer);
    return repeatTimers.delete(key);
  }
  let stopped = false;
  for (const [key, timer] of repeatTimers) {
    if (key.startsWith(`${roomKey}|`)) {
      clearTimeout(timer);
      repeatTimers.delete(key);
      stopped = true;
    }
  }
  return stopped;
}

function scheduleRepeat(roomKey, payload, attempt, options) {
  if (attempt > REPEAT_MAX) return;
  const key = repeatKey(roomKey, payload.id);
  const timer = setTimeout(async () => {
    if (!repeatTimers.has(key)) return;
    const result = await sendToAll(roomKey, buildAlertPayload(roomKey, payload, attempt), {
      collapseId: `alert-${payload.id}`,
    });
    if (result.tokenCount === 0 || !repeatTimers.has(key)) {
      repeatTimers.delete(key);
      return;
    }
    scheduleRepeat(roomKey, payload, attempt + 1, options);
  }, options.intervalMs);
  if (typeof timer.unref === "function") timer.unref();
  repeatTimers.set(key, timer);
}

async function sendCaregiverAlertApnsPushes(roomKey, payload, options = {}) {
  const result = await sendToAll(roomKey, buildAlertPayload(roomKey, payload, 0), {
    collapseId: `alert-${payload.id}`,
  });
  if (result.deliveredTo > 0 && payload?.id && options.repeat !== false) {
    scheduleRepeat(roomKey, payload, 1, {
      intervalMs: options.intervalMs || REPEAT_INTERVAL_MS,
    });
  }
  return result;
}

async function sendCaregiverMessageApnsPushes(roomKey, message) {
  if (!message || message.senderRole === "caregiver") {
    return { deliveredTo: 0, tokenCount: 0, configured: isApnsConfigured() };
  }
  return sendToAll(roomKey, buildMessagePayload(roomKey, message), { priority: 10 });
}

module.exports = {
  ALERT_SOUND,
  REPEAT_MAX,
  buildAlertPayload,
  buildMessagePayload,
  createApnsJwt,
  isApnsConfigured,
  removeCaregiverApnsToken,
  sanitizeApnsEnvironment,
  sanitizeApnsToken,
  sanitizeBundleId,
  saveCaregiverApnsToken,
  sendCaregiverAlertApnsPushes,
  sendCaregiverMessageApnsPushes,
  stopCaregiverAlertRepeats,
  _repeatTimers: repeatTimers,
};
