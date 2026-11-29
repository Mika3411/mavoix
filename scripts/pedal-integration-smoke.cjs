// Isolated renderer integration: all HTTPS is intercepted in this session.
// No production profile, native hotkey registration or real alert is used.
const { app, BrowserWindow, ipcMain } = require("electron");
const fs = require("node:fs/promises"), path = require("node:path"), assert = require("node:assert/strict");
const out = path.resolve(__dirname, "../artifacts/pedal-integration", String(Date.now()));
app.setPath("userData", path.join(out,"profile")); app.disableHardwareAcceleration();
const targets = [
  { id: "A", name: "Auxiliaire A", channel: "test-channel-A", accessKey: "abcdefghijklmnopqrstuv", enabled: true, pedalKey: 2 },
  { id: "B", name: "Auxiliaire B", channel: "test-channel-B", accessKey: "abcdefghijklmnopqrstuv", enabled: true, pedalKey: 1 },
];
let bindings = { status: "present", targets }, registered = [], requests = [];
const pause = ms => new Promise(r => setTimeout(r, ms));
async function until(check) { for (let i=0;i<100;i++) { if (await check()) return; await pause(100); } throw Error("Integration timeout"); }
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { preload: path.resolve(__dirname,"../electron/preload.cjs"), contextIsolation: true, sandbox: true, backgroundThrottling: false } });
  try {
    win.webContents.session.setPermissionRequestHandler((_web, _permission, callback) => callback(false));
    win.webContents.session.webRequest.onBeforeRequest({ urls:["http://*/*","ws://*/*","wss://*/*"] },(_details,callback)=>callback({cancel:true}));
    await win.webContents.session.protocol.handle("https", async request => {
      const url = new URL(request.url);
      let data = {};
      if (url.pathname === "/api/caregiver-alert" && request.method === "POST") {
        const body = await request.json(); requests.push({ action:"start",...body });
        data = { deliveredTo: 1, alert:{ id:`test-${body.channel}` } };
      } else if (url.pathname === "/api/caregiver-alert/finish" && request.method === "POST") {
        const body = await request.json(); requests.push({ action:"finish",...body });
        data = { alert:{ id:body.id,endedAt:new Date().toISOString() } };
      }
      return new Response(JSON.stringify(data), { status:200,headers:{"Content-Type":"application/json","Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"Content-Type"} });
    });
    ipcMain.handle("pedal:bindings",()=>bindings);
    ipcMain.handle("pedal:keys",(_event,keys)=>{registered=keys;return {failed:[]};});
    await win.loadFile(path.resolve(__dirname,"../build/index.html"));
    await until(()=>registered.includes(1)&&registered.includes(2));
    const press = (key, extra = {}) => win.webContents.executeJavaScript(`window.dispatchEvent(new KeyboardEvent('keydown',${JSON.stringify({key,ctrlKey:true,altKey:true,shiftKey:true,bubbles:true,cancelable:true,...extra})}));window.dispatchEvent(new KeyboardEvent('keyup',${JSON.stringify({key})}));`);
    await press("F2"); await until(()=>requests.length===1);
    assert.equal(requests[0].channel,"test-channel-A");
    await pause(1100);
    // The production preload receives this while the window is hidden.
    win.webContents.send("pedal:press",1); await until(()=>requests.length===2);
    assert.equal(requests[1].channel,"test-channel-B");
    win.webContents.send("pedal:press",1); await press("F1",{repeat:true}); await pause(200);
    assert.equal(requests.length,2);
    await pause(1000); await press("F12"); await press("F3"); await pause(200); assert.equal(requests.length,2);
    bindings = { status:"present",targets:[] }; await pause(1100); await press("F2"); await pause(250); assert.equal(requests.length,2);
    bindings = { status:"error",targets:[] }; await pause(1100); await press("F1"); await pause(250); assert.equal(requests.length,2);
    await fs.mkdir(out,{recursive:true});
    await fs.writeFile(path.join(out,"result.json"),JSON.stringify({passed:true,tests:["F2 routes A despite display order","native IPC routes B with window hidden","repeat suppressed","unknown and F12 ignored","deleted mapping does not fall back","unreadable mapping does not fall back"],simulatedRequests:requests.length,realAlerts:0},null,2));
    console.log("PASS: 6 renderer integration checks; 2 intercepted requests; 0 real alerts."); app.exit(0);
  } catch(error) { console.error(error.message); app.exit(1); }
});
