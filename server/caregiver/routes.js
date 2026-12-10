const { registerCaregiverAlertRoutes } = require("./alerts");
const { registerCaregiverMessageRoutes } = require("./messages");
const { registerCaregiverPushRoutes } = require("./push");
const { getCaregiverCryptoSettings } = require("./access");
const { getCaregiverVersionStats } = require("./versionStats");

function registerCaregiverRoutes(app) {
  app.get("/api/caregiver-crypto", (_req, res) => {
    res.set("Cache-Control", "no-store");
    res.json(getCaregiverCryptoSettings());
  });
  // Anonymous numbers only: how many links still use an old app (see versionStats.js).
  app.get("/api/caregiver-crypto/versions", (_req, res) => {
    res.set("Cache-Control", "no-store");
    res.json(getCaregiverVersionStats());
  });
  require('./interventions').registerInterventionRoutes(app);
  registerCaregiverAlertRoutes(app);
  registerCaregiverMessageRoutes(app);
  registerCaregiverPushRoutes(app);
}

module.exports = {
  registerCaregiverRoutes,
};
