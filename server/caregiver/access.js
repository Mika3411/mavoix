const { createHash } = require("crypto");
const { recordCaregiverAccess } = require("./versionStats");

function sanitizeText(value, maxLength = 140) {
  if (typeof value !== "string") return "";
  return value.trim().replace(/\s+/g, " ").slice(0, maxLength);
}

// End-to-end encrypted fields are sent as "mvc1:" + base64(linkCrypto seal).
// The server cannot read them and relays them untouched.
const SEALED_PREFIX = "mvc1:";
const SEALED_PATTERN = /^mvc1:[A-Za-z0-9+/]+={0,2}$/;

function isSealedText(value) {
  return typeof value === "string" && value.startsWith(SEALED_PREFIX);
}

/** Keeps a valid sealed value as is, otherwise cleans it as plain text. */
function sanitizeSealedOrText(value, maxPlainLength, maxSealedLength) {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (isSealedText(trimmed)) {
    return trimmed.length <= maxSealedLength && SEALED_PATTERN.test(trimmed)
      ? trimmed
      : "";
  }
  return sanitizeText(trimmed, maxPlainLength);
}

// Step "écrire chiffré" switch: the apps encrypt what they send only once the
// server says so, after every caregiver has an app that can read it. Set
// CAREGIVER_SEALED_WRITES=1 on the server to turn it on, without republishing.
function getCaregiverCryptoSettings() {
  const value = String(process.env.CAREGIVER_SEALED_WRITES || "").trim().toLowerCase();
  return {
    accessProof: true,
    sealedWrites: value === "1" || value === "true",
  };
}

function sanitizeAlertChannel(value) {
  if (typeof value !== "string") return "";
  const cleanValue = value.trim();
  return /^[a-zA-Z0-9_-]{12,80}$/.test(cleanValue) ? cleanValue : "";
}

function sanitizeCaregiverAccessKey(value) {
  if (typeof value !== "string") return "";
  const cleanValue = value.trim();
  return /^[a-zA-Z0-9_-]{22,160}$/.test(cleanValue) ? cleanValue : "";
}

// sha256(channel + "." + accessKey) in base64url: the same digest the server
// computes from a raw key, so old and new apps share the same room.
function sanitizeCaregiverAccessProof(value) {
  if (typeof value !== "string") return "";
  const cleanValue = value.trim();
  return /^[a-zA-Z0-9_-]{43}$/.test(cleanValue) ? cleanValue : "";
}

function getRawCaregiverAccessProof(req) {
  return (
    req.query?.proof ??
    req.body?.accessProof ??
    req.get("x-caregiver-proof") ??
    ""
  );
}

function getRawCaregiverAccessKey(req) {
  return (
    req.query?.key ??
    req.query?.accessKey ??
    req.body?.accessKey ??
    req.body?.key ??
    req.get("x-caregiver-key") ??
    ""
  );
}

function buildCaregiverRoomKey(channel, accessKey) {
  if (!accessKey) return channel;

  const digest = createHash("sha256")
    .update(`${channel}.${accessKey}`)
    .digest("base64url");
  return `${channel}:key:${digest}`;
}

function getPublicCaregiverChannel(channelOrRoomKey) {
  return String(channelOrRoomKey || "").split(":")[0];
}

function parseCaregiverAccess(req) {
  const channel = sanitizeAlertChannel(req.query?.channel || req.body?.channel);
  const rawAccessKey = getRawCaregiverAccessKey(req);
  const hasRawAccessKey =
    typeof rawAccessKey === "string" && rawAccessKey.trim().length > 0;
  const accessKey = sanitizeCaregiverAccessKey(rawAccessKey);
  const rawAccessProof = getRawCaregiverAccessProof(req);
  const hasRawAccessProof =
    typeof rawAccessProof === "string" && rawAccessProof.trim().length > 0;
  const accessProof = sanitizeCaregiverAccessProof(rawAccessProof);

  // A raw key keeps priority so behaviour is unchanged for every current app.
  if (accessKey || hasRawAccessKey || !hasRawAccessProof) {
    return {
      channel,
      accessKey,
      // Old apps send the raw key; a link without any key cannot tell its version.
      mode: hasRawAccessKey ? "oldVersion" : "noKey",
      invalidAccessKey: hasRawAccessKey && !accessKey,
      roomKey: buildCaregiverRoomKey(channel, accessKey),
    };
  }

  return {
    channel,
    accessKey: "",
    mode: "newVersion",
    invalidAccessKey: !accessProof,
    roomKey: accessProof ? `${channel}:key:${accessProof}` : channel,
  };
}

function requireCaregiverAccess(req, res, details) {
  const access = parseCaregiverAccess(req);

  if (!access.channel) {
    res.status(400).json({
      error: "Canal invalide",
      details,
    });
    return null;
  }

  if (access.invalidAccessKey) {
    res.status(400).json({
      error: "Clé aidant invalide",
      details: "Le lien aidant contient une clé invalide.",
    });
    return null;
  }

  try {
    recordCaregiverAccess({
      channel: access.channel,
      mode: access.mode,
      userAgent: typeof req.get === "function" ? req.get("user-agent") : "",
    });
  } catch {
    // Counting must never block a call.
  }
  return access;
}

module.exports = {
  SEALED_PREFIX,
  buildCaregiverRoomKey,
  getCaregiverCryptoSettings,
  isSealedText,
  sanitizeCaregiverAccessProof,
  sanitizeSealedOrText,
  getPublicCaregiverChannel,
  parseCaregiverAccess,
  requireCaregiverAccess,
  sanitizeAlertChannel,
  sanitizeCaregiverAccessKey,
  sanitizeText,
};
