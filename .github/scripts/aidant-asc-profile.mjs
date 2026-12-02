// Creates (or refreshes) the App ID and the App Store provisioning profile of
// "Ma Voix Aidant" with the App Store Connect API, so CI can sign without a
// Mac or a registered iPhone. Usage:
//   node aidant-asc-profile.mjs <bundleId> <certSerialHex> <entitlementsPlist...>
// Env: API_KEY_ID, API_ISSUER_ID, API_KEY_PATH. Writes the profile to
// $RUNNER_TEMP/aidant.mobileprovision and prints PROFILE_NAME=... for GITHUB_ENV.
import { createPrivateKey, sign } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

const [bundleId, certSerialRaw, ...entitlementFiles] = process.argv.slice(2);
const certSerial = String(certSerialRaw || "").replace(/^0+/, "").toUpperCase();
const { API_KEY_ID, API_ISSUER_ID, API_KEY_PATH, RUNNER_TEMP = "/tmp" } = process.env;
const PROFILE_NAME = "Ma Voix Aidant App Store CI";

function b64url(value) {
  return Buffer.from(value).toString("base64url");
}

function jwt() {
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ alg: "ES256", kid: API_KEY_ID, typ: "JWT" }));
  const body = b64url(JSON.stringify({ iss: API_ISSUER_ID, iat: now, exp: now + 1100, aud: "appstoreconnect-v1" }));
  const signature = sign("SHA256", Buffer.from(`${head}.${body}`), {
    key: createPrivateKey(readFileSync(API_KEY_PATH, "utf8")),
    dsaEncoding: "ieee-p1363",
  });
  return `${head}.${body}.${b64url(signature)}`;
}

async function api(method, path, body) {
  const response = await fetch(`https://api.appstoreconnect.apple.com${path}`, {
    method,
    headers: { Authorization: `Bearer ${jwt()}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  const json = text ? JSON.parse(text) : {};
  return { status: response.status, json };
}

function fail(message, detail) {
  console.error(message, detail ? JSON.stringify(detail).slice(0, 1500) : "");
  process.exit(1);
}

// 1. App ID
let found = await api("GET", `/v1/bundleIds?filter[identifier]=${encodeURIComponent(bundleId)}&limit=10`);
let bundle = (found.json.data || []).find((item) => item.attributes.identifier === bundleId);
if (!bundle) {
  const created = await api("POST", "/v1/bundleIds", {
    data: { type: "bundleIds", attributes: { identifier: bundleId, name: "Ma Voix Aidant", platform: "IOS" } },
  });
  if (created.status >= 300) fail("Cannot create App ID", created.json);
  bundle = created.json.data;
  console.error(`App ID created: ${bundleId}`);
} else {
  console.error(`App ID exists: ${bundleId}`);
}

// 2. Capabilities (an entitlement whose capability can't be enabled is removed,
//    so the build still signs; the log says which one).
const capabilityFor = {
  "aps-environment": "PUSH_NOTIFICATIONS",
  "com.apple.developer.associated-domains": "ASSOCIATED_DOMAINS",
  "com.apple.developer.usernotifications.time-sensitive": "USERNOTIFICATIONS_TIMESENSITIVE",
  "com.apple.developer.usernotifications.critical-alerts": "USERNOTIFICATIONS_CRITICALALERTS",
};
const existing = await api("GET", `/v1/bundleIds/${bundle.id}/bundleIdCapabilities`);
const enabled = new Set((existing.json.data || []).map((item) => item.attributes.capabilityType));
for (const [entitlement, capabilityType] of Object.entries(capabilityFor)) {
  const usedBy = entitlementFiles.filter((file) => {
    try {
      execFileSync("/usr/libexec/PlistBuddy", ["-c", `Print :${entitlement}`, file], { stdio: "pipe" });
      return true;
    } catch {
      return false;
    }
  });
  if (usedBy.length === 0 || enabled.has(capabilityType)) continue;
  const result = await api("POST", "/v1/bundleIdCapabilities", {
    data: {
      type: "bundleIdCapabilities",
      attributes: { capabilityType },
      relationships: { bundleId: { data: { type: "bundleIds", id: bundle.id } } },
    },
  });
  if (result.status < 300 || result.status === 409) {
    console.error(`Capability enabled: ${capabilityType}`);
  } else {
    console.error(`::warning::Capability ${capabilityType} refused (${result.status}); removing ${entitlement} from this build.`, JSON.stringify(result.json.errors || []).slice(0, 400));
    for (const file of usedBy) {
      execFileSync("/usr/libexec/PlistBuddy", ["-c", `Delete :${entitlement}`, file]);
    }
  }
}

// 3. Distribution certificate matching the one installed in the keychain
const certs = await api("GET", "/v1/certificates?limit=200");
const candidates = (certs.json.data || []).filter((item) =>
  ["DISTRIBUTION", "IOS_DISTRIBUTION"].includes(item.attributes.certificateType)
);
const cert =
  candidates.find((item) => String(item.attributes.serialNumber || "").replace(/^0+/, "").toUpperCase() === certSerial) ||
  null;
if (!cert) fail(`No distribution certificate with serial ${certSerial}`, candidates.map((c) => c.attributes.serialNumber));

// 4. Fresh App Store profile (deleted and recreated so it carries the capabilities)
const profiles = await api("GET", `/v1/profiles?filter[name]=${encodeURIComponent(PROFILE_NAME)}&limit=20`);
for (const profile of profiles.json.data || []) {
  await api("DELETE", `/v1/profiles/${profile.id}`);
}
const createdProfile = await api("POST", "/v1/profiles", {
  data: {
    type: "profiles",
    attributes: { name: PROFILE_NAME, profileType: "IOS_APP_STORE" },
    relationships: {
      bundleId: { data: { type: "bundleIds", id: bundle.id } },
      certificates: { data: [{ type: "certificates", id: cert.id }] },
    },
  },
});
if (createdProfile.status >= 300) fail("Cannot create provisioning profile", createdProfile.json);
const path = `${RUNNER_TEMP}/aidant.mobileprovision`;
writeFileSync(path, Buffer.from(createdProfile.json.data.attributes.profileContent, "base64"));
console.error(`Profile created: ${PROFILE_NAME}`);
console.log(`PROFILE_NAME=${PROFILE_NAME}`);
console.log(`PROFILE_PATH=${path}`);
