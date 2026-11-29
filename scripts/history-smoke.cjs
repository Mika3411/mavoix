const {app,BrowserWindow,dialog}=require('electron');
app.disableHardwareAcceleration();
const http=require('node:http');
const fs=require('node:fs/promises');
const path=require('node:path');
const out=path.resolve(__dirname,'../artifacts/history-smoke');
app.on('browser-window-created',(_event,win)=>{win.hide();win.webContents.setBackgroundThrottling(false);});
const server=http.createServer((req,res)=>{let body='';req.on('data',chunk=>body+=chunk);req.on('end',()=>{const {offset,includeOverlaps}=JSON.parse(body);res.setHeader('Content-Type','application/json');const alert=includeOverlaps?{id:'night-1',createdAt:'2026-01-15T22:45:00.000Z',endedAt:'2026-01-15T23:15:00.000Z',profileName:'Profil de démonstration'}:{id:'test-1',createdAt:'2026-01-15T09:42:03.000Z',profileName:'Profil de démonstration'};res.end(JSON.stringify(offset===0?{alerts:[alert],nextOffset:1}:{alerts:[],nextOffset:null}));});});
server.listen(0,'127.0.0.1',()=>{
 const core=require('../history-windows/core.cjs');
 const load=core.loadHistory;core.loadHistory=(input)=>load(input);
 require('../history-windows/main.cjs');
 app.whenReady().then(async()=>{
  try {
   const win=BrowserWindow.getAllWindows()[0];
   await new Promise(resolve=>win.webContents.once('did-finish-load',resolve));
   await win.webContents.executeJavaScript(`document.getElementById('link').value='http://127.0.0.1:${server.address().port}/aidant?channel=testchannel1234';document.getElementById('start').value='2026-01-01';document.getElementById('end').value='2026-01-31';document.getElementById('search').requestSubmit();`);
   for(let i=0;i<60;i++){if(await win.webContents.executeJavaScript("document.getElementById('count').textContent==='1 appel'"))break;await new Promise(r=>setTimeout(r,100));}
   if(!(await win.webContents.executeJavaScript("document.getElementById('rows').textContent.includes('Profil de démonstration')")))throw new Error('Missing result row');
   await fs.mkdir(out,{recursive:true});
   const exportPath=path.join(out,`export-${Date.now()}.xlsx`);
   dialog.showSaveDialog=async()=>({canceled:false,filePath:exportPath});
   await win.webContents.executeJavaScript("document.getElementById('export').click()");
   for(let i=0;i<60;i++){if(await win.webContents.executeJavaScript("document.getElementById('status').textContent.includes('lignes colorées a été enregistré')"))break;await new Promise(r=>setTimeout(r,100));}
   const ExcelJS=require('../history-windows/node_modules/exceljs');
   const book=new ExcelJS.Workbook();await book.xlsx.readFile(exportPath);
   if(book.getWorksheet('Appels').getCell('D2').value!=='2026-01-15T09:42:03.000Z')throw new Error('Invalid export');
   for(let c=1;c<=4;c++)if(book.getWorksheet('Appels').getRow(2).getCell(c).fill.fgColor.argb!=='FFFFF2CC')throw new Error('Missing row color');
   await win.webContents.executeJavaScript("document.getElementById('color-rules').scrollIntoView()");
   await new Promise(r=>setTimeout(r,1200));
   await fs.writeFile(path.join(out,'preview.png'),(await win.webContents.capturePage()).toPNG());
   await win.webContents.executeJavaScript("document.getElementById('tab-night').click();document.getElementById('start').value='2026-01-15';document.getElementById('end').value='2026-01-15';document.getElementById('presence').checked=true;document.getElementById('search').requestSubmit();");
   for(let i=0;i<60;i++){if(await win.webContents.executeJavaScript("document.getElementById('count').textContent==='1 nuit'"))break;await new Promise(r=>setTimeout(r,100));}
   if(!(await win.webContents.executeJavaScript("document.getElementById('rows').textContent.includes('0 h 30 min') && document.getElementById('rows').textContent.includes('11 h 30 min')")))throw Error('Night totals incorrect');
   const nightPath=path.join(out,'night-export.xlsx');dialog.showSaveDialog=async()=>({canceled:false,filePath:nightPath});
   await win.webContents.executeJavaScript("document.getElementById('export').click()");
   for(let i=0;i<60;i++){if(await win.webContents.executeJavaScript("document.getElementById('status').textContent.includes('onglets Nuits')"))break;await new Promise(r=>setTimeout(r,100));}
   const nightBook=new ExcelJS.Workbook();await nightBook.xlsx.readFile(nightPath);
   const durationValue=nightBook.getWorksheet('Nuits').getCell('E2').value;
   const durationDays=durationValue instanceof Date?(durationValue.getTime()-Date.UTC(1899,11,30))/86400000:durationValue;
   if(Math.abs(durationDays-0.5/24)>1e-9)throw Error('Night XLSX invalid');
   await win.webContents.executeJavaScript("document.getElementById('night-options').scrollIntoView()");await new Promise(r=>setTimeout(r,500));
   await fs.writeFile(path.join(out,'night-preview.png'),(await win.webContents.capturePage()).toPNG());
   console.log('PASS: Electron search, colored XLSX, night UI and XLSX totals, screenshots');server.close();app.exit(0);
  }catch(error){console.error(error);server.close();app.exit(1);}
 });
});

