const { registerCaregiverAlertRoutes } = require("./alerts");
const { registerCaregiverMessageRoutes } = require("./messages");
const { registerCaregiverPushRoutes } = require("./push");
const { getCaregiverCryptoSettings } = require("./access");

function registerCaregiverRoutes(app) {
  app.get("/api/caregiver-crypto", (_req, res) => {
    res.set("Cache-Control", "no-store");
    res.json(getCaregiverCryptoSettings());
  });
  require('./interventions').registerInterventionRoutes(app);
  registerCaregiverAlertRoutes(app);
  registerCaregiverMessageRoutes(app);
  registerCaregiverPushRoutes(app);
}

module.exports = {
  registerCaregiverRoutes,
};
