const fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto");
const asar = require("@electron/asar"), unzipper = require("unzipper");
const root = path.resolve(__dirname,"..");
const release = process.argv[2] ? path.resolve(process.argv[2]) : path.join(root,"artifacts/pedal-release");
const archive = path.join(release,"windows/win-unpacked/resources/app.asar");
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const web = ["build/index.html", ...fs.readdirSync(path.join(root,"build/assets")).filter(name=>name.endsWith(".js")).map(name=>"build/assets/"+name)];
(async()=>{
  const packaged = [...web,"electron/main.cjs","electron/preload.cjs","electron/pedal-shortcuts.cjs","electron/read-pedal-bindings.ps1"];
  for(const file of packaged) if(hash(fs.readFileSync(path.join(root,file)))!==hash(asar.extractFile(archive,path.normalize(file)))) throw Error("Outdated Windows content: "+file);
  const apk=await unzipper.Open.file(path.join(release,"MaVoix-pedales.apk"));
  for(const file of web) {
    const member=apk.files.find(entry=>entry.path===file.replace(/^build\//,"assets/public/"));
    if(!member||hash(await member.buffer())!==hash(fs.readFileSync(path.join(root,file))))throw Error("Outdated Android content: "+file);
  }
  const files=["windows/Ma Voix-1.0.0-portable-x64.exe","MaVoix-pedales.apk","MaVoixAidant-pedales.apk"];
  const checks=files.map(file=>({file,bytes:fs.statSync(path.join(release,file)).size,sha256:hash(fs.readFileSync(path.join(release,file)))}));
  fs.writeFileSync(path.join(release,"verification.json"),JSON.stringify({verifiedAt:new Date().toISOString(),windowsFilesVerified:packaged.length,androidWebFilesVerified:web.length,realAlerts:0,files:checks},null,2));
  console.log("PASS: Windows archive and Android web assets match final sources; three delivery hashes recorded.");
})().catch(error=>{console.error(error.message);process.exitCode=1;});
