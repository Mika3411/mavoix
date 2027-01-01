// Upload key (APK builds) + Google Play app signing key (Play installs).
const DEFAULT_AIDANT_SHA256_CERT_FINGERPRINTS = [
  "79:4A:FC:47:98:71:BE:86:6F:EE:4E:C1:EA:2A:13:D2:A4:40:64:B6:1E:4A:17:B9:40:45:03:9E:70:34:15:55",
  "CC:6F:16:89:CF:A8:42:F6:14:31:09:12:77:29:49:73:A6:CC:02:4A:F8:58:EF:DF:C9:9F:BE:E8:21:9C:CE:4A",
];

function parseFingerprintList(value) {
  if (!value) return [];

  return value
    .split(/[,\n;]/)
    .map((fingerprint) => fingerprint.trim().toUpperCase())
    .filter(Boolean);
}

function unique(values) {
  return Array.from(new Set(values));
}

function getAidantSha256CertFingerprints() {
  return unique([
    ...DEFAULT_AIDANT_SHA256_CERT_FINGERPRINTS,
    ...parseFingerprintList(process.env.ANDROID_AIDANT_SHA256_CERT_FINGERPRINTS),
  ]);
}

function buildAssetLinks() {
  return [
    {
      relation: ["delegate_permission/common.handle_all_urls"],
      target: {
        namespace: "android_app",
        package_name: "com.ma.voix.aidant",
        sha256_cert_fingerprints: getAidantSha256CertFingerprints(),
      },
    },
  ];
}

// iPhone universal links: opening https://<server>/aidant-alerte?... opens
// Ma Voix Aidant on iPhone when installed (same link as Android).
function buildAppleAppSiteAssociation() {
  const teamId = String(
    process.env.APPLE_TEAM_ID || process.env.APNS_TEAM_ID || ""
  ).trim();
  const bundleId = String(
    process.env.APNS_BUNDLE_ID || "fr.thorez.mavoix.aidant"
  ).trim();
  const appIDs = teamId ? [`${teamId}.${bundleId}`] : [];
  return {
    applinks: {
      details: [
        {
          appIDs,
          components: [{ "/": "/aidant-alerte*" }],
        },
      ],
    },
  };
}

function registerAssetLinksRoute(app) {
  app.get("/.well-known/assetlinks.json", (_req, res) => {
    res.type("application/json").send(buildAssetLinks());
  });
  app.get(
    ["/.well-known/apple-app-site-association", "/apple-app-site-association"],
    (_req, res) => {
      res.type("application/json").send(buildAppleAppSiteAssociation());
    }
  );
}

module.exports = {
  buildAppleAppSiteAssociation,
  buildAssetLinks,
  getAidantSha256CertFingerprints,
  registerAssetLinksRoute,
};
