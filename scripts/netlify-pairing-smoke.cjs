// Check the real published UI using an isolated fictional profile. All API calls
// are intercepted; only public static files are fetched from Netlify.
const { app, BrowserWindow, net } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const out = path.resolve(__dirname, '../artifacts/netlify-pairing-20260922-000238');
app.setPath('userData', path.join(out, 'ui-profile-' + Date.now()));
app.disableHardwareAcceleration();
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 1280, height: 1000,
    webPreferences: { contextIsolation: true, sandbox: true, offscreen: true, backgroundThrottling: false } });
  const js = code => win.webContents.executeJavaScript(code);
  const calls = [];
  let bootstrap = true;
  try {
    win.webContents.session.setPermissionRequestHandler((_w, _p, cb) => cb(false));
    win.webContents.session.webRequest.onBeforeRequest({ urls: ['http://*/*', 'ws://*/*', 'wss://*/*'] }, (_d, cb) => cb({ cancel: true }));
    await win.webContents.session.protocol.handle('https', async req => {
      const url = new URL(req.url);
      if (bootstrap && url.hostname === 'mavoix.netlify.app' && url.pathname === '/') {
        return new Response('<!doctype html><title>Isolated verification</title>', { headers: { 'Content-Type': 'text/html' } });
      }
      if (req.method === 'GET' && url.hostname === 'mavoix.netlify.app' &&
          (url.pathname === '/' || url.pathname.startsWith('/assets/') || /^\/(icon-\d+\.png|manifest\.json|sw\.js|.*\.mp3|picturetitle\.png)$/.test(url.pathname))) {
        return net.fetch(req.url, { bypassCustomProtocolHandlers: true });
      }
      let result = {};
      if (url.pathname === '/functions/v1/pedal-pairing' && req.method === 'POST') {
        const body = await req.json(); calls.push(body);
        result = body.action === 'code' ? { code: 'ABCDE23456', expiresIn: 600 } : { ok: true };
      }
      return new Response(JSON.stringify(result), { headers: { 'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' } });
    });
    await win.loadURL('https://mavoix.netlify.app/');
    const profile = { id: 'netlify-ui-test', name: 'Profil de test', caregiverAlertLinks: [
      { id: 'a', name: 'Alice fictive', channel: 'test-only', accessKey: 'a'.repeat(32), pedalKey: 1, enabled: true }
    ], caregiverPedalReservedKeys: [1] };
    await js(`localStorage.setItem('maVoixProfiles',${JSON.stringify(JSON.stringify([profile]))});localStorage.setItem('maVoixCurrentProfileId','netlify-ui-test');sessionStorage.setItem('maVoixCurrentPage',JSON.stringify('profil'));sessionStorage.setItem('maVoixConfigSection',JSON.stringify('securite'));`);
    bootstrap = false;
    await win.loadURL('https://mavoix.netlify.app/');
    async function until(expression) {
      for (let i = 0; i < 150; i++) { if (await js(expression)) return; await pause(100); }
      throw new Error('Published UI timeout: ' + expression);
    }
    await until(`Array.from(document.querySelectorAll('button')).some(b=>b.textContent==='Lier mon programmateur'&&!b.disabled)`);
    await js(`Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Lier mon programmateur').click()`);
    await until(`document.querySelector('#pedal-pairing-code')?.value==='ABCDE-23456'`);
    assert.equal(calls.find(c => c.action === 'publish').snapshot.profileId, 'netlify-ui-test');
    assert.equal(calls.find(c => c.action === 'publish').snapshot.entries[0].functionKey, 1);
    await js(`document.querySelector('#pedal-pairing-code').scrollIntoView({block:'center',behavior:'instant'})`);
    await pause(700);
    await fs.writeFile(path.join(out, 'live-ui.png'), (await win.webContents.capturePage()).toPNG());
    await fs.writeFile(path.join(out, 'live-ui-result.json'), JSON.stringify({ passed: true, site: 'https://mavoix.netlify.app', checks: ['published app loads', 'pairing button present', 'code displayed with mocked backend', 'correct profile and shortcut mapping'], realAlerts: 0 }, null, 2));
    console.log('PASS: 4 published UI checks; mocked APIs; 0 real alerts.');
    app.exit(0);
  } catch (error) { console.error(error.stack); app.exit(1); }
});
