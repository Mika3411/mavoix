// Run after the web build so compatibility routes never point at removed hashes.
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const configPath = path.join(root, 'netlify.toml');
let config = fs.readFileSync(configPath, 'utf8');
const files = fs.readdirSync(path.join(root, 'build/assets'));
const previousTargets = new Set([...config.matchAll(/to = "(\/assets\/(?:index|web)-[^"/]+\.js)"/g)].map(m => m[1]));
const targets = Object.fromEntries(['index', 'web'].map(kind => {
  const matches = files.filter(name => name.startsWith(kind + '-') && name.endsWith('.js'));
  if (matches.length !== 1) throw Error('Ambiguous build asset: ' + kind);
  return [kind, '/assets/' + matches[0]];
}));
config = config.replace(/to = "\/assets\/(index|web)-[^"/]+\.js"/g, (_all, kind) => `to = "${targets[kind]}"`);
const routes = new Map();
for (const old of previousTargets) {
  const kind = old.includes('/index-') ? 'index' : 'web';
  if (old !== targets[kind]) routes.set(old, targets[kind]);
  routes.set('/android' + old, targets[kind]);
}
for (const target of Object.values(targets)) routes.set('/android' + target, target);
let additions = '';
for (const [from,to] of routes) {
  if (!config.includes(`from = "${from}"`)) additions += `[[redirects]]\n  from = "${from}"\n  to = "${to}"\n  status = 200\n  force = true\n\n`;
}
const marker = config.indexOf('[[redirects]]');
if (marker < 0) throw Error('Missing redirect section');
config = config.slice(0, marker) + additions + config.slice(marker);
fs.writeFileSync(configPath, config);
for (const [,target] of config.matchAll(/to = "(\/assets\/[^"/]+\.js)"/g)) {
  if (!fs.existsSync(path.join(root,'build',target))) throw Error('Missing redirect target: '+target);
}
console.log('Netlify compatibility routes verified:', Object.values(targets).join(', '));
