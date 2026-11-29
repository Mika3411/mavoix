// Isolated app profile; intercept every network request. No real messages/alerts.
const {app,BrowserWindow,ipcMain}=require('electron');
const fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict');
const out=path.resolve(__dirname,'../artifacts/pairing-ui');
app.setPath('userData',path.join(out,'profile-'+Date.now()));app.disableHardwareAcceleration();
const calls=[];const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function until(test){for(let i=0;i<120;i++){if(await test())return;await pause(100);}throw Error('UI timeout');}
app.whenReady().then(async()=>{
 const win=new BrowserWindow({show:false,width:1280,height:1000,webPreferences:{preload:path.resolve(__dirname,'../electron/preload.cjs'),contextIsolation:true,sandbox:true,backgroundThrottling:false,offscreen:true}});
 win.webContents.on('console-message',event=>{if(event.level==='error')console.error(event.message);});
 const js=code=>win.webContents.executeJavaScript(code);
 try {
  ipcMain.handle('pedal:bindings',()=>({status:'absent',targets:[]}));ipcMain.handle('pedal:keys',()=>({failed:[]}));
  win.webContents.session.setPermissionRequestHandler((_w,_p,cb)=>cb(false));
  win.webContents.session.webRequest.onBeforeRequest({urls:['http://*/*','ws://*/*','wss://*/*']},(_d,cb)=>cb({cancel:true}));
  await win.webContents.session.protocol.handle('https',async req=>{
    let result={};
    if(new URL(req.url).pathname==='/functions/v1/pedal-pairing' && req.method==='POST'){
      const body=await req.json();calls.push(body);result=body.action==='code'?{code:'ABCDE23456',expiresIn:600}:{ok:true};
    }
    return new Response(JSON.stringify(result),{headers:{'Content-Type':'application/json','Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'content-type','Access-Control-Allow-Methods':'POST, OPTIONS'}});
  });
  const file=path.resolve(__dirname,'../build/index.html');await win.webContents.session.protocol.handle('file',()=>new Response('<!doctype html><html><body>Test initialization</body></html>',{headers:{'Content-Type':'text/html'}}));await win.loadFile(file);
  const profile={id:'pairing-ui',name:'Profil de test',caregiverAlertLinks:[{id:'a',name:'Alice fictive',channel:'test-alice',accessKey:'a'.repeat(32),pedalKey:1,enabled:true},{id:'b',name:'Bob fictif',channel:'test-bob',accessKey:'b'.repeat(32),pedalKey:3,enabled:true}],caregiverPedalReservedKeys:[1,3]};
  await js(`localStorage.clear();sessionStorage.clear();localStorage.setItem('maVoixProfiles',${JSON.stringify(JSON.stringify([profile]))});localStorage.setItem('maVoixCurrentProfileId','pairing-ui');sessionStorage.setItem('maVoixCurrentPage',JSON.stringify('profil'));sessionStorage.setItem('maVoixConfigSection',JSON.stringify('securite'));`);
  await win.webContents.session.protocol.unhandle('file');await win.loadFile(file);
  await until(()=>js(`!!Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Lier mon programmateur'&&!b.disabled)`));
  await js(`Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Lier mon programmateur').click()`);
  await until(()=>js(`document.querySelector('#pedal-pairing-code')?.value==='ABCDE-23456'`));
  assert.equal(calls[0].action,'publish');assert.equal(calls[0].snapshot.profileId,'pairing-ui');assert.deepEqual(calls[0].snapshot.entries.map(e=>e.functionKey),[1,3]);
  const id=calls[0].id;
  await js(`document.querySelector('#pedal-pairing-code').closest('div').parentElement.scrollIntoView({block:'center',behavior:'instant'})`);await pause(800);
  await fs.mkdir(out,{recursive:true});await fs.writeFile(path.join(out,'desktop.png'),(await win.webContents.capturePage()).toPNG());
  await js(`(()=>{const el=Array.from(document.querySelectorAll('input')).find(e=>e.value==='Alice fictive');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'Alice renommée');el.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await until(()=>calls.some(c=>c.action==='publish'&&c.snapshot.entries[0].name==='Alice renommée'));
  await win.loadFile(file);
  await until(()=>calls.filter(c=>c.action==='publish').length>=3);
  assert.equal(calls.filter(c=>c.action==='publish').slice(-1)[0].id,id);
  win.setSize(430,932);await pause(300);
  await js(`Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Lier mon programmateur').click()`);
  await until(()=>js(`!!document.querySelector('#pedal-pairing-code')`));
  await js(`document.querySelector('#pedal-pairing-code').scrollIntoView({block:'center',behavior:'instant'})`);await pause(800);
  console.log('Code rectangle',await js(`JSON.stringify(document.querySelector('#pedal-pairing-code').getBoundingClientRect().toJSON())`));
  await fs.writeFile(path.join(out,'mobile.png'),(await win.webContents.capturePage()).toPNG());
  assert.equal(await js(`(()=>{const r=document.querySelector('#pedal-pairing-code').getBoundingClientRect();return r.left>=0&&r.right<=innerWidth;})()`),true);
  await js(`Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Déconnecter les programmateurs').click()`);
  await until(()=>calls.some(c=>c.action==='revoke'));
  await until(()=>js(`!document.querySelector('#pedal-pairing-code')`));
  await fs.writeFile(path.join(out,'result.json'),JSON.stringify({passed:true,checks:['code displayed','exact profile and slots published','rename auto-synced','connection persisted across reload','mobile code fits','revoke removes code'],realAlerts:0},null,2));
  console.log('PASS: 6 pairing UI checks; desktop and mobile screenshots; 0 real alerts.');app.exit(0);
 }catch(error){console.error(error.stack);console.error('Actions:',calls.map(c=>c.action).join(','));console.error(await js(`Array.from(document.querySelectorAll('[role=status]')).map(e=>e.textContent).join(' | ')`));await fs.mkdir(out,{recursive:true});await fs.writeFile(path.join(out,'error.png'),(await win.webContents.capturePage()).toPNG());app.exit(1);}
});
