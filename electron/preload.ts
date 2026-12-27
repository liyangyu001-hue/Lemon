import { contextBridge, ipcRenderer } from 'electron';

export interface DesktopConfig {
  launchMode: 'host' | 'worker';
  port: number;
  autoLaunch: boolean;
  localWorkerEnabled: boolean;
  workerName: string;
  workerSlots: number;
  workerTags: string[];
  remoteMasterUrl: string;
  remoteToken: string;
}

contextBridge.exposeInMainWorld('lemonDesktop', {
  isElectron: true,
  getConfig: () => ipcRenderer.invoke('lemon:get-config'),
  saveConfig: (patch: Partial<DesktopConfig>) => ipcRenderer.invoke('lemon:save-config', patch),
  setAutoLaunch: (enabled: boolean) => ipcRenderer.invoke('lemon:set-auto-launch', enabled),
  getWorkerStatus: () => ipcRenderer.invoke('lemon:get-worker-status'),
  connectWorker: (cfg: Partial<DesktopConfig>) => ipcRenderer.invoke('lemon:connect-worker', cfg),
  disconnectWorker: () => ipcRenderer.invoke('lemon:disconnect-worker'),
  switchMode: (mode: 'host' | 'worker') => ipcRenderer.invoke('lemon:switch-mode', mode),
  getAppInfo: () => ipcRenderer.invoke('lemon:get-app-info'),
  openPath: (targetPath: string) => ipcRenderer.invoke('lemon:open-path', targetPath),
  onWorkerStatus: (callback: (status: unknown) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, data: unknown) => callback(data);
    ipcRenderer.on('lemon:worker-status', listener);
    return () => ipcRenderer.removeListener('lemon:worker-status', listener);
  },
});
