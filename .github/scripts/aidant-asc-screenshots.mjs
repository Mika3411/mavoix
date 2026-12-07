// Uploads the App Store screenshots of "Ma Voix Aidant" (version in preparation,
// Run: push a commit containing "[asc-screenshots]" that touches this file or ios-aidant/.
// French) with the App Store Connect API, replacing the ones already there.
// Usage: node aidant-asc-screenshots.mjs <bundleId> <dir>
// <dir> holds one folder per display type (e.g. APP_IPHONE_67, APP_IPHONE_61)
// with PNG files uploaded in name order.
// Env: API_KEY_ID, API_ISSUER_ID, API_KEY_PATH.
import { createHash, createPrivateKey, sign } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const [bundleId, dir] = process.argv.slice(2);
const { API_KEY_ID, API_ISSUER_ID, API_KEY_PATH } = process.env;
const LOCALE = "fr-FR";

const b64url = (value) => Buffer.from(value).toString("base64url");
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
  if (response.status >= 300) {
    console.error(method, path, response.status, text.slice(0, 1500));
    process.exit(1);
  }
  return json;
}

const apps = await api("GET", `/v1/apps?filter[bundleId]=${encodeURIComponent(bundleId)}`);
const app = apps.data.find((item) => item.attributes.bundleId === bundleId);
if (!app) throw new Error(`No app for ${bundleId}`);
const versions = await api(
  "GET",
  `/v1/apps/${app.id}/appStoreVersions?filter[platform]=IOS&filter[appStoreState]=PREPARE_FOR_SUBMISSION,DEVELOPER_REJECTED,REJECTED,METADATA_REJECTED&limit=5`
);
const version = versions.data[0];
if (!version) throw new Error("No editable App Store version");
console.log(`Version ${version.attributes.versionString} (${version.attributes.appStoreState})`);

const locs = await api("GET", `/v1/appStoreVersions/${version.id}/appStoreVersionLocalizations?limit=50`);
let loc = locs.data.find((item) => item.attributes.locale === LOCALE) || locs.data[0];
console.log(`Localization ${loc.attributes.locale}`);

const sets = await api("GET", `/v1/appStoreVersionLocalizations/${loc.id}/appScreenshotSets?limit=50`);
for (const type of readdirSync(dir).sort()) {
  const files = readdirSync(join(dir, type)).filter((name) => name.endsWith(".png")).sort();
  if (!files.length) continue;
  let set = sets.data.find((item) => item.attributes.screenshotDisplayType === type);
  if (set) {
    const old = await api("GET", `/v1/appScreenshotSets/${set.id}/appScreenshots?limit=50`);
    for (const shot of old.data) await api("DELETE", `/v1/appScreenshots/${shot.id}`);
  } else {
    set = (
      await api("POST", "/v1/appScreenshotSets", {
        data: {
          type: "appScreenshotSets",
          attributes: { screenshotDisplayType: type },
          relationships: { appStoreVersionLocalization: { data: { type: "appStoreVersionLocalizations", id: loc.id } } },
        },
      })
    ).data;
  }
  for (const name of files) {
    const path = join(dir, type, name);
    const bytes = readFileSync(path);
    const reserved = (
      await api("POST", "/v1/appScreenshots", {
        data: {
          type: "appScreenshots",
          attributes: { fileName: name, fileSize: statSync(path).size },
          relationships: { appScreenshotSet: { data: { type: "appScreenshotSets", id: set.id } } },
        },
      })
    ).data;
    for (const op of reserved.attributes.uploadOperations) {
      const headers = Object.fromEntries((op.requestHeaders || []).map((h) => [h.name, h.value]));
      const part = bytes.subarray(op.offset, op.offset + op.length);
      const put = await fetch(op.url, { method: op.method, headers, body: part });
      if (put.status >= 300) throw new Error(`Upload part failed ${put.status}`);
    }
    await api("PATCH", `/v1/appScreenshots/${reserved.id}`, {
      data: {
        type: "appScreenshots",
        id: reserved.id,
        attributes: { uploaded: true, sourceFileChecksum: createHash("md5").update(bytes).digest("hex") },
      },
    });
    console.log(`Uploaded ${type}/${name}`);
  }
}

// Report what App Store Connect now holds, with the processing state of each file.
await new Promise((resolve) => setTimeout(resolve, 45000));
const finalSets = await api("GET", `/v1/appStoreVersionLocalizations/${loc.id}/appScreenshotSets?limit=50`);
for (const set of finalSets.data) {
  const shots = await api("GET", `/v1/appScreenshotSets/${set.id}/appScreenshots?limit=50`);
  const states = shots.data.map((s) => `${s.attributes.fileName}:${s.attributes.assetDeliveryState?.state}${(s.attributes.assetDeliveryState?.errors || []).map((e) => " " + e.code + " " + e.description).join("")}`);
  console.log(`${set.attributes.screenshotDisplayType}: ${shots.data.length} -> ${states.join(", ")}`);
}
