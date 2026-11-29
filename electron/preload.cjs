const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("maVoixDesktopApp", {
  isDesktopApp: true,
  platform: process.platform,
  getPedalBindings: () => ipcRenderer.invoke("pedal:bindings"),
  setPedalKeys: keys => ipcRenderer.invoke("pedal:keys", keys),
  onPedalPress: callback => {
    const listener = (_event, key) => callback(key);
    ipcRenderer.on("pedal:press", listener);
    return () => ipcRenderer.removeListener("pedal:press", listener);
  },
});
