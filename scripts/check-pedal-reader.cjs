const path = require("node:path");
const source = process.argv[2] || path.resolve(__dirname,"../electron/pedal-shortcuts.cjs");
require(source).createBindingReader()().then(result => {
  console.log(JSON.stringify({ status: result.status, associations: result.targets.length, assignedKeys: result.targets.map(t=>t.pedalKey) }));
  process.exit(result.status === "error" ? 1 : 0);
});
