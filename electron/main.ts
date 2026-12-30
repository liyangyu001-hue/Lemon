import { app, BrowserWindow, clipboard, ipcMain, Menu, nativeImage, session, shell, Tray } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { LocalLanWorker, type WorkerStatusSnapshot } from './workerClient';

interface DesktopConfig {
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

const DEFAULT_CONFIG: DesktopConfig = {
  launchMode: 'host',
  port: 3000,
  autoLaunch: false,
  localWorkerEnabled: true,
  workerName: os.hostname() || 'Lemon-PC',
  workerSlots: 4,
  workerTags: [process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'macos' : 'linux', 'lan'],
  remoteMasterUrl: 'http://192.168.31.216:3000',
  remoteToken: '',
};

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;
let serverHandle: {
  port: number;
  networkInfo: { primaryUrl: string; lanUrls: string[] };
  getClusterToken: () => string;
  close: () => Promise<void>;
} | null = null;

const worker = new LocalLanWorker((snapshot: WorkerStatusSnapshot) => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('lemon:worker-status', snapshot);
  }
  refreshTrayMenu();
});

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });
}

function getConfigPath(): string {
  return path.join(app.getPath('userData'), 'desktop-config.json');
}

function getDataDir(): string {
  return path.join(app.getPath('userData'), 'data');
}

function loadConfig(): DesktopConfig {
  try {
    const p = getConfigPath();
    if (!fs.existsSync(p)) return { ...DEFAULT_CONFIG };
    const parsed = JSON.parse(fs.readFileSync(p, 'utf8')) as Partial<DesktopConfig>;
    return { ...DEFAULT_CONFIG, ...parsed };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

function saveConfig(cfg: DesktopConfig): void {
  const p = getConfigPath();
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(cfg, null, 2), 'utf8');
}

let desktopConfig: DesktopConfig = { ...DEFAULT_CONFIG };

function getIconPath(): string {
  const candidates = [
    path.join(__dirname, 'icon.ico'),
    path.join(app.getAppPath(), 'build', 'icon.ico'),
    path.join(app.getAppPath(), 'public', 'favicon.ico'),
    path.join(app.getAppPath(), 'dist', 'favicon.ico'),
    path.join(__dirname, '..', 'build', 'icon.ico'),
    path.join(app.getAppPath(), 'public', 'pwa-512x512.png'),
    path.join(app.getAppPath(), 'dist', 'pwa-512x512.png'),
    path.join(__dirname, '..', 'public', 'pwa-512x512.png'),
  ];
  return candidates.find((p) => fs.existsSync(p)) || candidates[0];
}

function applyAutoLaunch(enabled: boolean): void {
  try {
    app.setLoginItemSettings({
      openAtLogin: enabled,
      args: desktopConfig.launchMode === 'worker' ? ['--worker'] : [],
    });
  } catch {
    // Non-fatal on unsupported environments
  }
}

function refreshTrayMenu(): void {
  if (!tray) return;
  const workerStatus = worker.getStatus();
  const lanUrl = serverHandle?.networkInfo.primaryUrl || `http://localhost:${desktopConfig.port}`;
  const isHost = desktopConfig.launchMode === 'host';

  const menu = Menu.buildFromTemplate([
    {
      label: isHost ? 'Lemon 主控台（运行中）' : `Lemon 工作机（${workerStatus.connected ? '在线' : '未连接'}）`,
      enabled: false,
    },
    { type: 'separator' },
    {
      label: '打开窗口',
      click: () => {
        if (mainWindow) {
          mainWindow.show();
          mainWindow.focus();
        }
      },
    },
    ...(isHost
      ? [
          {
            label: `复制手机访问地址 (${lanUrl})`,
            click: () => clipboard.writeText(lanUrl),
          },
        ]
      : []),
    {
      label: isHost ? '切换为算力工作机模式' : '切换为完整主控台模式',
      click: () => {
        void switchMode(isHost ? 'worker' : 'host');
      },
    },
    {
      label: '开机自动启动',
      type: 'checkbox',
      checked: desktopConfig.autoLaunch,
      click: (item) => {
        desktopConfig.autoLaunch = item.checked;
        saveConfig(desktopConfig);
        applyAutoLaunch(desktopConfig.autoLaunch);
      },
    },
    { type: 'separator' },
    {
      label: '完全退出 Lemon',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);
  tray.setContextMenu(menu);
}

function createTray(): void {
  const iconPath = getIconPath();
  const icon = nativeImage.createFromPath(iconPath);
  const trayIcon =
    icon.isEmpty() || iconPath.toLowerCase().endsWith('.ico')
      ? icon
      : icon.resize({ width: 32, height: 32 });
  tray = new Tray(trayIcon);
  tray.setToolTip('Lemon — 个人助手与多机协同工作台');
  tray.on('click', () => {
    if (mainWindow) {
      if (mainWindow.isVisible()) mainWindow.hide();
      else {
        mainWindow.show();
        mainWindow.focus();
      }
    }
  });
  refreshTrayMenu();
}

async function startEmbeddedHost(): Promise<void> {
  process.env.LEMON_EMBEDDED = '1';
  process.env.NODE_ENV = 'production';
  const dataDir = getDataDir();
  const distDir = path.join(app.getAppPath(), 'dist');
  process.env.LEMON_DATA_DIR = dataDir;
  process.env.LEMON_DIST_DIR = distDir;

  const serverModuleUrl = pathToFileURL(path.join(__dirname, 'server.mjs')).href;
  const mod = (await import(serverModuleUrl)) as {
    startLemonServer: (opts?: { port?: number; dataDir?: string; distDir?: string; host?: string }) => Promise<NonNullable<typeof serverHandle>>;
  };

  serverHandle = await mod.startLemonServer({
    port: desktopConfig.port,
    dataDir,
    distDir,
    host: '0.0.0.0',
  });

  if (desktopConfig.localWorkerEnabled) {
    await worker.start({
      controlPlaneUrl: `http://127.0.0.1:${serverHandle.port}`,
      token: serverHandle.getClusterToken(),
      machineName: desktopConfig.workerName,
      slots: desktopConfig.workerSlots,
      tags: desktopConfig.workerTags,
      appVersion: app.getVersion(),
    });
  }
  refreshTrayMenu();
}

async function createMainWindow(): Promise<void> {
  const isWorker = desktopConfig.launchMode === 'worker';
  const icon = nativeImage.createFromPath(getIconPath());

  mainWindow = new BrowserWindow({
    width: isWorker ? 460 : 1340,
    height: isWorker ? 640 : 860,
    minWidth: isWorker ? 420 : 960,
    minHeight: isWorker ? 520 : 620,
    title: isWorker ? 'Lemon 算力工作机' : 'Lemon · 个人助手与多机协同工作台',
    icon: icon.isEmpty() ? undefined : icon,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://') || url.startsWith('https://')) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault();
      mainWindow?.hide();
    }
  });

  if (isWorker) {
    await mainWindow.loadFile(path.join(__dirname, 'worker.html'));
    if (desktopConfig.remoteMasterUrl && desktopConfig.remoteToken) {
      void worker.start({
        controlPlaneUrl: desktopConfig.remoteMasterUrl,
        token: desktopConfig.remoteToken,
        machineName: desktopConfig.workerName,
        slots: desktopConfig.workerSlots,
        tags: desktopConfig.workerTags,
        appVersion: app.getVersion(),
      });
    }
  } else {
    const port = serverHandle?.port || desktopConfig.port;
    // Clear stale Service Workers & CacheStorage on boot while keeping user data / LocalStorage intact
    await session.defaultSession
      .clearStorageData({ storages: ['serviceworkers', 'cachestorage'] })
      .catch(() => {});
    await session.defaultSession.clearCache().catch(() => {});
    await mainWindow.loadURL(`http://127.0.0.1:${port}/?appv=${encodeURIComponent(app.getVersion())}`);
  }
}

async function switchMode(mode: 'host' | 'worker'): Promise<void> {
  desktopConfig.launchMode = mode;
  saveConfig(desktopConfig);
  applyAutoLaunch(desktopConfig.autoLaunch);
  isQuitting = true;
  await worker.stop();
  if (serverHandle) {
    await serverHandle.close();
    serverHandle = null;
  }
  app.relaunch({ args: mode === 'worker' ? ['--worker'] : [] });
  app.exit(0);
}

function registerIpcHandlers(): void {
  ipcMain.handle('lemon:get-config', () => desktopConfig);
  ipcMain.handle('lemon:save-config', async (_e, patch: Partial<DesktopConfig>) => {
    desktopConfig = { ...desktopConfig, ...patch };
    saveConfig(desktopConfig);
    applyAutoLaunch(desktopConfig.autoLaunch);

    if (desktopConfig.launchMode === 'host' && serverHandle) {
      if (desktopConfig.localWorkerEnabled) {
        await worker.start({
          controlPlaneUrl: `http://127.0.0.1:${serverHandle.port}`,
          token: serverHandle.getClusterToken(),
          machineName: desktopConfig.workerName,
          slots: desktopConfig.workerSlots,
          tags: desktopConfig.workerTags,
          appVersion: app.getVersion(),
        });
      } else {
        await worker.stop();
      }
    }
    refreshTrayMenu();
    return desktopConfig;
  });

  ipcMain.handle('lemon:set-auto-launch', (_e, enabled: boolean) => {
    desktopConfig.autoLaunch = Boolean(enabled);
    saveConfig(desktopConfig);
    applyAutoLaunch(desktopConfig.autoLaunch);
    refreshTrayMenu();
    return desktopConfig.autoLaunch;
  });

  ipcMain.handle('lemon:get-worker-status', () => worker.getStatus());

  ipcMain.handle('lemon:connect-worker', async (_e, cfg: Partial<DesktopConfig>) => {
    desktopConfig = { ...desktopConfig, ...cfg };
    saveConfig(desktopConfig);
    const status = await worker.start({
      controlPlaneUrl: desktopConfig.remoteMasterUrl,
      token: desktopConfig.remoteToken,
      machineName: desktopConfig.workerName,
      slots: desktopConfig.workerSlots,
      tags: desktopConfig.workerTags,
      appVersion: app.getVersion(),
    });
    refreshTrayMenu();
    return status;
  });

  ipcMain.handle('lemon:disconnect-worker', async () => {
    await worker.stop();
    refreshTrayMenu();
    return worker.getStatus();
  });

  ipcMain.handle('lemon:switch-mode', async (_e, mode: 'host' | 'worker') => {
    await switchMode(mode);
  });

  ipcMain.handle('lemon:get-app-info', () => ({
    version: app.getVersion(),
    dataDir: getDataDir(),
    mode: desktopConfig.launchMode,
    primaryUrl: serverHandle?.networkInfo.primaryUrl || `http://localhost:${desktopConfig.port}`,
  }));

  ipcMain.handle('lemon:open-path', async (_e, targetPath: string) => {
    if (targetPath) await shell.openPath(targetPath);
  });
}

app.whenReady().then(async () => {
  desktopConfig = loadConfig();
  if (process.argv.includes('--worker')) {
    desktopConfig.launchMode = 'worker';
  }
  registerIpcHandlers();
  createTray();
  if (desktopConfig.launchMode === 'host') {
    await startEmbeddedHost();
  }
  await createMainWindow();
});

app.on('before-quit', async () => {
  isQuitting = true;
  await worker.stop();
  if (serverHandle) {
    await serverHandle.close();
    serverHandle = null;
  }
});

app.on('window-all-closed', () => {
  // Keep running in system tray on desktop
});
