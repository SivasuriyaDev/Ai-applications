const { app, BrowserWindow, dialog, session, shell } = require('electron');
const { spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const net = require('net');
const path = require('path');

let mainWindow = null;
let serverProcess = null;
let isQuitting = false;

// Ensure smooth hardware video decoding & desktop media playback (HEVC/H.265, VAAPI, DXVA2, D3D11)
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch(
  'enable-features',
  'PlatformHEVCDecoderSupport,VaapiVideoDecoder,VaapiVideoEncoder,HardwareAccelerationMode'
);
app.commandLine.appendSwitch('enable-accelerated-video-decode');
app.commandLine.appendSwitch('enable-accelerated-mjpeg-decode');
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('ignore-gpu-blocklist');

function canBindPort(port, host) {
  return new Promise((resolve) => {
    const tester = net.createServer();
    tester.once('error', () => resolve(false));
    tester.once('listening', () => {
      tester.close(() => resolve(true));
    });
    tester.listen(port, host);
  });
}

function getEphemeralPort(host) {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, host, () => {
      const addr = srv.address();
      const chosen = typeof addr === 'object' && addr ? addr.port : 3000;
      srv.close(() => resolve(chosen));
    });
  });
}

async function resolveDesktopPort(host) {
  if (await canBindPort(3000, host)) {
    return 3000;
  }
  return getEphemeralPort(host);
}

function waitForServerReady(url, timeoutMs = 20000) {
  const startedAt = Date.now();
  return new Promise((resolve, reject) => {
    const poll = () => {
      if (isQuitting) {
        reject(new Error('Application is shutting down'));
        return;
      }
      const req = http.get(url, (res) => {
        res.resume();
        if (res.statusCode && res.statusCode < 500) {
          resolve();
        } else if (Date.now() - startedAt > timeoutMs) {
          reject(new Error(`Server responded with HTTP ${res.statusCode}`));
        } else {
          setTimeout(poll, 200);
        }
      });
      req.on('error', () => {
        if (Date.now() - startedAt > timeoutMs) {
          reject(new Error('Timed out waiting for MX Studio local server to start'));
        } else {
          setTimeout(poll, 200);
        }
      });
      req.setTimeout(1500, () => {
        req.destroy();
      });
    };
    poll();
  });
}

function stopBackendServer() {
  if (!serverProcess) return;
  const proc = serverProcess;
  serverProcess = null;
  try {
    proc.kill('SIGTERM');
    setTimeout(() => {
      if (!proc.killed) {
        try {
          proc.kill('SIGKILL');
        } catch {
          // ignore
        }
      }
    }, 1500);
  } catch {
    // ignore
  }
}

async function startBackendServer() {
  const host = '127.0.0.1';
  const port = await resolveDesktopPort(host);

  const appRoot = app.getAppPath();
  const unpackedRoot = app.isPackaged
    ? path.join(process.resourcesPath, 'app.asar.unpacked')
    : appRoot;
  const distDir = path.join(appRoot, 'dist');
  const serverEntry = path.join(appRoot, 'dist-server', 'server.mjs');
  const dataDir = path.join(app.getPath('userData'), 'data');
  const scraperConfigPath = path.join(appRoot, 'scraperConfig.json');

  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }

  if (!fs.existsSync(serverEntry)) {
    throw new Error(`Missing compiled desktop server bundle: ${serverEntry}`);
  }

  const childEnv = {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1',
    NODE_ENV: 'production',
    PORT: String(port),
    HOST: host,
    MX_DATA_DIR: dataDir,
    MX_DIST_DIR: distDir,
    MX_APP_ROOT: appRoot,
    MX_UNPACKED_ROOT: unpackedRoot,
    ...(fs.existsSync(scraperConfigPath)
      ? { MX_SCRAPER_CONFIG_PATH: scraperConfigPath }
      : {}),
  };

  let stderrTail = '';
  const child = spawn(process.execPath, [serverEntry], {
    cwd: app.getPath('userData'),
    env: childEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });

  serverProcess = child;

  child.stderr.on('data', (chunk) => {
    stderrTail = (stderrTail + chunk.toString()).slice(-2000);
  });

  child.once('exit', (code) => {
    if (!isQuitting && serverProcess === child) {
      serverProcess = null;
      if (code && code !== 0) {
        dialog.showErrorBox(
          'MX Studio Backend Stopped',
          `The local media engine exited unexpectedly (code ${code}).\n\n${stderrTail}`
        );
      }
    }
  });

  const baseUrl = `http://localhost:${port}`;
  await waitForServerReady(`${baseUrl}/`);
  return baseUrl;
}

function createMainWindow(targetUrl) {
  const iconPath = path.join(app.getAppPath(), 'electron', 'resources', 'icon.png');
  const win = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 1024,
    minHeight: 680,
    title: 'MX Studio',
    backgroundColor: '#050608',
    autoHideMenuBar: true,
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: false,
    },
  });

  const allowedOrigin = new URL(targetUrl).origin;
  win.webContents.on('will-navigate', (event, navigationUrl) => {
    try {
      const parsed = new URL(navigationUrl);
      if (parsed.origin === allowedOrigin) {
        return;
      }
      event.preventDefault();
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        void shell.openExternal(navigationUrl);
      }
    } catch {
      event.preventDefault();
    }
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        if (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') {
          return { action: 'allow' };
        }
        void shell.openExternal(url);
      }
    } catch {
      // ignore invalid URLs
    }
    return { action: 'deny' };
  });

  win.on('closed', () => {
    if (mainWindow === win) {
      mainWindow = null;
    }
  });

  mainWindow = win;
  void win.loadURL(targetUrl);
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    try {
      session.defaultSession.webRequest.onBeforeSendHeaders(
        {
          urls: [
            'https://www.youtube.com/*',
            'https://www.youtube-nocookie.com/*',
            'https://youtube.com/*',
          ],
        },
        (details, callback) => {
          const headers = { ...details.requestHeaders };
          const ref = headers.Referer || headers.referer || '';
          if (!ref || /^https?:\/\/(localhost|127\.0\.0\.1)/i.test(ref) || ref.startsWith('file://')) {
            headers.Referer = 'https://www.youtube.com/';
            delete headers.referer;
          }
          callback({ requestHeaders: headers });
        }
      );
      const serverUrl = await startBackendServer();
      createMainWindow(serverUrl);
    } catch (err) {
      dialog.showErrorBox(
        'MX Studio Startup Error',
        err instanceof Error ? err.message : String(err)
      );
      stopBackendServer();
      app.quit();
    }
  });

  app.on('activate', async () => {
    if (BrowserWindow.getAllWindows().length === 0 && !isQuitting) {
      try {
        const serverUrl = await startBackendServer();
        createMainWindow(serverUrl);
      } catch (err) {
        dialog.showErrorBox(
          'MX Studio Startup Error',
          err instanceof Error ? err.message : String(err)
        );
      }
    }
  });

  app.on('before-quit', () => {
    isQuitting = true;
    stopBackendServer();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      isQuitting = true;
      stopBackendServer();
      app.quit();
    }
  });
}
