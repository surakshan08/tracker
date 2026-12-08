const {
  app,
  BrowserWindow,
  Tray,
  Menu,
  ipcMain,
  screen,
  nativeImage,
  shell,
  globalShortcut
} = require('electron');

const { autoUpdater } = require('electron-updater');

const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');

// ============================================================
// ELECTRON FULLSCREEN OVERLAY SETTINGS
// ============================================================

// Prevent Electron renderer throttling when ETS2 has focus
app.commandLine.appendSwitch('disable-renderer-backgrounding');

// Helps prevent Chromium from reducing timer priority
app.commandLine.appendSwitch('disable-background-timer-throttling');

// Helps Electron overlays behave better over fullscreen games
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');

// Disable GPU hardware acceleration.
// This is useful for transparent Electron overlays over DirectX
// fullscreen applications such as Euro Truck Simulator 2.
app.disableHardwareAcceleration();

// ============================================================
// SINGLE INSTANCE
// ============================================================

const gotTheLock = app.requestSingleInstanceLock();

if (!gotTheLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (lastGameStatus.running || mainWindow.isVisible()) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        if (!mainWindow.isVisible()) {
          mainWindow.show();
        }
        mainWindow.focus();
      } else if (tray && !tray.isDestroyed() && process.platform === 'win32') {
        try {
          tray.displayBalloon({
            title: 'Tracker — Waiting for Game',
            content: 'Running in system tray. Overlay will open automatically once ETS2 or ATS starts.'
          });
        } catch {}
      }
    }
  });
}

// ============================================================
// GLOBAL VARIABLES & PERSISTENT SETTINGS
// ============================================================

const { DiscordRPC, DEFAULT_CLIENT_ID } = require('./discord_rpc');

let mainWindow = null;
let tray = null;
let isQuitting = false;

let isLocked = false;
let isCompact = false;
let bridgeProcess = null;
let discordRpc = null;
let discordRpcEnabled = true;

let autoShowOnGameLaunch = true;
let autoHideOnGameExit = true;
let autoStartInitialized = false;

function getSettingsPath() {
  return path.join(app.getPath('userData'), 'tracker-settings.json');
}

function loadAppSettings() {
  try {
    const file = getSettingsPath();
    if (fs.existsSync(file)) {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (typeof parsed.autoShowOnGameLaunch === 'boolean') {
        autoShowOnGameLaunch = parsed.autoShowOnGameLaunch;
      }
      if (typeof parsed.autoHideOnGameExit === 'boolean') {
        autoHideOnGameExit = parsed.autoHideOnGameExit;
      }
      if (typeof parsed.autoStartInitialized === 'boolean') {
        autoStartInitialized = parsed.autoStartInitialized;
      }
    }
  } catch (err) {
    console.warn('[Settings] Failed to load settings:', err.message);
  }
}

function saveAppSettings() {
  try {
    const file = getSettingsPath();
    fs.writeFileSync(
      file,
      JSON.stringify(
        {
          autoShowOnGameLaunch,
          autoHideOnGameExit,
          autoStartInitialized
        },
        null,
        2
      ),
      'utf8'
    );
  } catch (err) {
    console.warn('[Settings] Failed to save settings:', err.message);
  }
}

// ============================================================
// AUTO UPDATER (GITHUB RELEASES & GIT AUTO-PULL)
// ============================================================

// Automatically download update as soon as detected on GitHub
autoUpdater.autoDownload = true;
autoUpdater.autoInstallOnAppQuit = true;
autoUpdater.allowPrerelease = false;

try {
  autoUpdater.setFeedURL({
    provider: 'github',
    owner: 'surakshan08',
    repo: 'tracker'
  });
} catch (e) {
  console.warn('[AutoUpdater] Feed URL config:', e.message);
}

// Custom logging for updates
autoUpdater.logger = {
  info: (msg) => console.log('[AutoUpdater]', msg),
  warn: (msg) => console.warn('[AutoUpdater]', msg),
  error: (msg) => console.error('[AutoUpdater]', msg)
};

let updateCheckInProgress = false;
let downloadedUpdateInfo = null;
let pendingUpdatePopup = null;

function sendToWindow(channel, data) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, data);
  }
}

function showWindowForUpdate() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  if (lastGameStatus.running) {
    // Show on top of fullscreen game without forcing a minimize/alt-tab
    mainWindow.showInactive();
  } else {
    mainWindow.show();
    mainWindow.focus();
  }
  mainWindow.setAlwaysOnTop(true, 'screen-saver', 1);
}

autoUpdater.on('checking-for-update', () => {
  updateCheckInProgress = true;
  console.log('[AutoUpdater] Checking for updates on GitHub Releases...');
  sendToWindow('update-status', { status: 'checking' });
});

autoUpdater.on('update-available', (info) => {
  updateCheckInProgress = false;
  console.log('[AutoUpdater] Update available on GitHub:', info.version);
  const payload = {
    version: info.version,
    releaseDate: info.releaseDate,
    releaseNotes: info.releaseNotes,
    currentVersion: app.getVersion()
  };
  pendingUpdatePopup = { channel: 'update-available', payload };
  sendToWindow('update-available', payload);
  showWindowForUpdate();
  if (tray && !tray.isDestroyed()) {
    tray.setToolTip(`Tracker (Downloading Update v${info.version}...)`);
  }
});

autoUpdater.on('update-not-available', (info) => {
  updateCheckInProgress = false;
  console.log('[AutoUpdater] Update not available. Running latest release.');
  sendToWindow('update-not-available', {
    version: info ? info.version : app.getVersion(),
    currentVersion: app.getVersion()
  });
});

autoUpdater.on('download-progress', (progressObj) => {
  sendToWindow('update-download-progress', {
    percent: Math.round(progressObj.percent || 0),
    bytesPerSecond: progressObj.bytesPerSecond || 0,
    transferred: progressObj.transferred || 0,
    total: progressObj.total || 0
  });
});

autoUpdater.on('update-downloaded', (info) => {
  downloadedUpdateInfo = info;
  console.log('[AutoUpdater] Update downloaded successfully:', info.version);
  const payload = {
    version: info.version,
    releaseNotes: info.releaseNotes,
    currentVersion: app.getVersion()
  };
  pendingUpdatePopup = { channel: 'update-downloaded', payload };
  sendToWindow('update-downloaded', payload);
  showWindowForUpdate();
  if (tray && !tray.isDestroyed()) {
    tray.setToolTip(`Tracker (Update v${info.version} Ready to Install)`);
    updateTrayMenu();
  }
});

autoUpdater.on('error', (err) => {
  updateCheckInProgress = false;
  console.warn('[AutoUpdater] Notice/Error:', err.message);
  sendToWindow('update-error', {
    message: err.message
  });
});

/**
 * Checks for updates:
 * 1. If in Git repo (dev / source mode): fetches and pulls latest changes automatically from GitHub main branch
 * 2. If packaged app: triggers electron-updater to fetch from GitHub releases and download
 */
async function triggerAutoUpdateCheck() {
  if (updateCheckInProgress) return;
  updateCheckInProgress = true;

  sendToWindow('update-status', { status: 'checking' });

  // If running from source / git repo, check git remote
  const gitDir = path.join(__dirname, '.git');
  if (!app.isPackaged && fs.existsSync(gitDir)) {
    const { exec } = require('child_process');
    console.log('[AutoUpdater] In source mode: Fetching latest changes from GitHub (git origin/main)...');
    
    exec('git fetch origin main', { cwd: __dirname }, (fetchErr) => {
      if (fetchErr) {
        console.warn('[AutoUpdater] Git fetch failed, falling back to electron-updater:', fetchErr.message);
        checkPackagedUpdater();
        return;
      }

      exec('git rev-parse HEAD && git rev-parse origin/main', { cwd: __dirname }, (revErr, stdout) => {
        if (revErr || !stdout) {
          checkPackagedUpdater();
          return;
        }

        const lines = stdout.trim().split(/\r?\n/).filter(Boolean);
        const localHead = lines[0]?.trim();
        const remoteHead = lines[1]?.trim();

        if (localHead && remoteHead && localHead !== remoteHead) {
          // New commits found on GitHub! Automatically pull!
          console.log(`[AutoUpdater] New commit found on GitHub (${remoteHead.substring(0, 7)}). Pulling changes...`);
          
          exec('git log -1 --pretty=format:"%s" origin/main', { cwd: __dirname }, (logErr, commitMsg) => {
            const notes = commitMsg ? commitMsg.trim() : 'Latest updates from GitHub repository';

            exec('git pull origin main', { cwd: __dirname }, (pullErr, pullOut) => {
              updateCheckInProgress = false;
              if (pullErr) {
                console.error('[AutoUpdater] Git pull error:', pullErr.message);
                sendToWindow('update-error', { message: `Git pull failed: ${pullErr.message}` });
                return;
              }

              console.log('[AutoUpdater] Successfully pulled latest updates from GitHub!');
              const payload = {
                commit: remoteHead.substring(0, 7),
                message: notes,
                version: app.getVersion()
              };
              pendingUpdatePopup = { channel: 'git-update-applied', payload };
              sendToWindow('git-update-applied', payload);
              showWindowForUpdate();
            });
          });
        } else {
          updateCheckInProgress = false;
          console.log('[AutoUpdater] Local branch is up to date with GitHub main branch.');
          sendToWindow('update-not-available', {
            version: app.getVersion(),
            isGit: true,
            commit: localHead ? localHead.substring(0, 7) : ''
          });
        }
      });
    });
    return;
  }

  checkPackagedUpdater();
}

function checkPackagedUpdater() {
  autoUpdater.checkForUpdates().then((result) => {
    updateCheckInProgress = false;
  }).catch((err) => {
    updateCheckInProgress = false;
    console.warn('[AutoUpdater] Updater error:', err.message);
    sendToWindow('update-error', { message: err.message });
  });
}

// ============================================================
// AUTO-START ON BOOT (WINDOWS STARTUP)
// ============================================================

function setAutoStart(enable) {
  try {
    if (app.isPackaged) {
      app.setLoginItemSettings({
        openAtLogin: !!enable,
        path: process.execPath,
        args: ['--hidden', '--autostart']
      });
    } else {
      app.setLoginItemSettings({
        openAtLogin: !!enable,
        args: ['--hidden', '--autostart']
      });
    }

    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('autostart-state', !!enable);
    }
  } catch (err) {
    console.error('Failed to set login item settings:', err);
  }
}

function isAutoStartEnabled() {
  try {
    return app.getLoginItemSettings().openAtLogin;
  } catch {
    return false;
  }
}

// ============================================================
// DISCORD RICH PRESENCE (RPC)
// ============================================================

function initDiscordRPC() {
  if (discordRpc) return;

  try {
    discordRpc = new DiscordRPC(DEFAULT_CLIENT_ID);

    discordRpc.on('ready', (data) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('discord-status', {
          connected: true,
          user: data.user,
          clientId: discordRpc.clientId
        });
      }
    });

    discordRpc.on('disconnected', (reason) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('discord-status', {
          connected: false,
          reason,
          clientId: discordRpc ? discordRpc.clientId : DEFAULT_CLIENT_ID
        });
      }
    });

    discordRpc.on('rpc-error', (err) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('discord-error', err);
      }
    });

    discordRpc.connect();
  } catch (err) {
    console.error('Failed to init Discord RPC:', err);
  }
}

function cleanupDiscordRPC() {
  if (discordRpc) {
    try {
      discordRpc.disconnect();
    } catch {}
    discordRpc = null;
  }
}

// ============================================================
// BRIDGE PROCESS
// ============================================================

function startBridge() {
  const os = require('os');

  const logFile = path.join(
    os.tmpdir(),
    'bridge_debug.log'
  );

  function log(msg) {
    try {
      fs.appendFileSync(
        logFile,
        msg + '\n'
      );
    } catch {}
  }

  log(
    `startBridge called at ${new Date().toISOString()}`
  );

  log(
    `process.resourcesPath: ${process.resourcesPath}`
  );

  log(
    `app.getAppPath(): ${app.getAppPath()}`
  );

  log(
    `process.execPath: ${process.execPath}`
  );

  // Already running
  if (
    bridgeProcess &&
    !bridgeProcess.killed
  ) {
    log('Bridge is already running');
    return;
  }

  const possiblePaths = [
    path.join(
      process.resourcesPath || '',
      'app.asar.unpacked',
      'bridge',
      'scs_bridge.exe'
    ),

    path.join(
      process.resourcesPath || '',
      'bridge',
      'scs_bridge.exe'
    ),

    path.join(
      process.resourcesPath || '',
      'scs_bridge.exe'
    ),

    path.join(
      path.dirname(process.execPath || ''),
      'resources',
      'app.asar.unpacked',
      'bridge',
      'scs_bridge.exe'
    ),

    path.join(
      path.dirname(process.execPath || ''),
      'resources',
      'bridge',
      'scs_bridge.exe'
    ),

    path.join(
      path.dirname(process.execPath || ''),
      'bridge',
      'scs_bridge.exe'
    ),

    path.join(
      __dirname,
      'bridge',
      'scs_bridge.exe'
    )
  ];

  for (const p of possiblePaths) {

    // Don't try to execute files directly from app.asar
    if (
      p.includes('app.asar\\') ||
      p.includes('app.asar/')
    ) {
      continue;
    }

    const exists = fs.existsSync(p);

    log(
      `Checking path: ${p} | exists: ${exists}`
    );

    if (!exists) {
      continue;
    }

    try {

      log(
        `Attempting spawn: ${p} with cwd: ${path.dirname(p)}`
      );

      bridgeProcess = spawn(
        p,
        ['--parent-pid', String(process.pid)],
        {
          cwd: path.dirname(p),
          windowsHide: true,
          stdio: 'ignore',
          detached: false
        }
      );

      bridgeProcess.on(
        'error',
        (err) => {
          log(
            `Bridge spawn error: ${err.message}`
          );
        }
      );

      bridgeProcess.on(
        'exit',
        (code) => {
          log(
            `Bridge exited with code: ${code}`
          );

          bridgeProcess = null;
        }
      );

      log(
        `Spawned bridge successfully with PID: ${bridgeProcess.pid}`
      );

      break;

    } catch (e) {

      log(
        `Failed to start bridge: ${e.message}`
      );
    }
  }
}

// ============================================================
// STOP BRIDGE
// ============================================================

function stopBridge() {

  if (bridgeProcess) {

    try {
      bridgeProcess.kill();
    } catch {}

    bridgeProcess = null;
  }
}

// ============================================================
// CREATE OVERLAY WINDOW
// ============================================================

function createWindow() {

  const {
    width: screenW,
    height: screenH
  } = screen.getPrimaryDisplay().workAreaSize;

  const winW = 450;
  const winH = 720;

  const initialX = Math.max(
    10,
    screenW - winW - 20
  );

  const initialY = Math.max(
    10,
    Math.min(20, screenH - winH)
  );

  mainWindow = new BrowserWindow({

    // --------------------------------------------------------
    // WINDOW SIZE & VISIBILITY
    // --------------------------------------------------------

    // Always start hidden in the system tray; only show once ETS2 / ATS is open
    show: false,

    width: winW,
    height: winH,

    x: initialX,
    y: initialY,

    // --------------------------------------------------------
    // OVERLAY APPEARANCE
    // --------------------------------------------------------

    frame: false,

    transparent: true,

    resizable: true,

    useContentSize: true,

    minWidth: 320,

    minHeight: 180,

    maxWidth: 3840,

    maxHeight: 2160,

    hasShadow: false,

    // Prevent being pushed into a native fullscreen space
    fullscreenable: false,

    // --------------------------------------------------------
    // FULLSCREEN OVERLAY
    // --------------------------------------------------------

    title: 'Tracker — TruckersMP Job Tracker',

    alwaysOnTop: true,

    // Show overlay in Windows taskbar and Alt+Tab so users can easily interact with it
    skipTaskbar: false,

    // --------------------------------------------------------
    // ICON
    // --------------------------------------------------------

    icon: path.join(
      __dirname,
      'icon.png'
    ),

    // --------------------------------------------------------
    // WEB SETTINGS
    // --------------------------------------------------------

    webPreferences: {

      nodeIntegration: true,

      contextIsolation: false,

      webSecurity: false,

      // IMPORTANT:
      // Prevent Chromium renderer throttling when
      // ETS2 is the focused application.
      backgroundThrottling: false
    }
  });

  // ==========================================================
  // LOAD OVERLAY
  // ==========================================================

  mainWindow.loadFile(
    path.join(
      __dirname,
      'overlay.html'
    )
  );

  // ==========================================================
  // FULLSCREEN Z-ORDER
  // ==========================================================

  // 'screen-saver' level keeps the overlay above fullscreen
  // DirectX applications such as ETS2, even when it is not
  // the focused window (e.g. after Alt+Tab).
  mainWindow.setAlwaysOnTop(
    true,
    'screen-saver',
    1
  );

  // Make the overlay visible on fullscreen workspaces
  mainWindow.setVisibleOnAllWorkspaces(
    true,
    {
      visibleOnFullScreen: true
    }
  );

  // Lock visual zoom to 1.0 to prevent scaling/expansion on Ctrl + scroll
  mainWindow.webContents.setVisualZoomLevelLimits(1, 1);
  mainWindow.webContents.setZoomFactor(1.0);
  mainWindow.webContents.on('zoom-changed', (e) => {
    e.preventDefault();
  });

  // Re-assert z-order whenever the user focuses the overlay if not already set
  mainWindow.on('focus', () => {
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isAlwaysOnTop()) {
      mainWindow.setAlwaysOnTop(true, 'screen-saver', 1);
    }
  });

  // ==========================================================
  // EXTERNAL LINKS
  // ==========================================================

  mainWindow.webContents.setWindowOpenHandler(
    ({ url }) => {

      shell.openExternal(url);

      return {
        action: 'deny'
      };
    }
  );

  mainWindow.webContents.on(
    'will-navigate',
    (event, url) => {

      if (
        url !==
        mainWindow.webContents.getURL()
      ) {

        event.preventDefault();

        shell.openExternal(url);
      }
    }
  );

  // Sync current game status and any pending update popup once renderer finishes loading
  mainWindow.webContents.on('did-finish-load', () => {
    if (lastGameStatus.running) {
      sendToWindow('game-status-changed', {
        ...lastGameStatus,
        justLaunched: false
      });
    }
    if (pendingUpdatePopup) {
      sendToWindow(pendingUpdatePopup.channel, pendingUpdatePopup.payload);
      showWindowForUpdate();
    }
  });

  // Hide to system tray instead of exiting when user closes window
  mainWindow.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault();
      mainWindow.hide();
    }
  });

  // ==========================================================
  // WINDOW CLOSED
  // ==========================================================

  mainWindow.on(
    'closed',
    () => {

      mainWindow = null;
    }
  );
}

// ============================================================
// TRAY MENU BUILDER
// ============================================================

function buildTrayMenu() {
  const isUpdateReady = !!downloadedUpdateInfo;
  const gameStatusLabel = lastGameStatus.running
    ? `🎮 ${lastGameStatus.gameName} (Active)`
    : '⏳ Standby (Waiting for ETS2 / ATS)';

  return Menu.buildFromTemplate([
    {
      label: `🚚 Tracker (v${app.getVersion()})`,
      enabled: false
    },
    {
      label: gameStatusLabel,
      enabled: false
    },
    {
      type: 'separator'
    },
    ...(isUpdateReady ? [
      {
        label: `⚡ Restart to Install Update (v${downloadedUpdateInfo.version})`,
        click: () => {
          isQuitting = true;
          autoUpdater.quitAndInstall(false, true);
        }
      },
      {
        type: 'separator'
      }
    ] : []),
    {
      label: 'Show / Hide',
      click: () => {
        if (!mainWindow || mainWindow.isDestroyed()) return;
        if (mainWindow.isVisible()) {
          mainWindow.hide();
        } else {
          if (mainWindow.isMinimized()) mainWindow.restore();
          mainWindow.show();
          mainWindow.focus();
        }
      }
    },
    {
      label: 'Lock Position',
      type: 'checkbox',
      checked: isLocked,
      click: (item) => {
        if (!mainWindow || mainWindow.isDestroyed()) return;
        isLocked = item.checked;
        mainWindow.webContents.send('lock-toggle', isLocked);
        if (isLocked) {
          mainWindow.setIgnoreMouseEvents(true, { forward: true });
        } else {
          mainWindow.setIgnoreMouseEvents(false);
        }
      }
    },
    {
      label: 'Compact Mode',
      type: 'checkbox',
      checked: isCompact,
      click: (item) => {
        if (!mainWindow || mainWindow.isDestroyed()) return;
        isCompact = item.checked;
        mainWindow.webContents.send('compact-toggle', isCompact);
        if (isCompact) {
          mainWindow.setSize(450, 190);
        } else {
          mainWindow.setSize(450, 720);
        }
      }
    },
    {
      label: 'Discord Rich Presence',
      type: 'checkbox',
      checked: discordRpcEnabled,
      click: (item) => {
        discordRpcEnabled = item.checked;
        if (discordRpc) {
          discordRpc.setEnabled(discordRpcEnabled);
        }
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('discord-toggle-state', discordRpcEnabled);
        }
      }
    },
    {
      label: 'Start with Windows',
      type: 'checkbox',
      checked: isAutoStartEnabled(),
      click: (item) => {
        autoStartInitialized = true;
        saveAppSettings();
        setAutoStart(item.checked);
        updateTrayMenu();
      }
    },
    {
      label: 'Check for Updates...',
      click: () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          if (!mainWindow.isVisible()) mainWindow.show();
          mainWindow.focus();
        }
        triggerAutoUpdateCheck();
      }
    },
    {
      label: 'Reset Position',
      click: () => {
        if (!mainWindow || mainWindow.isDestroyed()) return;
        const { width: sw } = screen.getPrimaryDisplay().workAreaSize;
        mainWindow.setPosition(sw - 470, 20);
      }
    },
    {
      type: 'separator'
    },
    {
      label: 'Opacity',
      submenu: [
        { label: '100%', click: () => mainWindow && !mainWindow.isDestroyed() && mainWindow.setOpacity(1.0) },
        { label: '90%', click: () => mainWindow && !mainWindow.isDestroyed() && mainWindow.setOpacity(0.9) },
        { label: '80%', click: () => mainWindow && !mainWindow.isDestroyed() && mainWindow.setOpacity(0.8) },
        { label: '70%', click: () => mainWindow && !mainWindow.isDestroyed() && mainWindow.setOpacity(0.7) },
        { label: '50%', click: () => mainWindow && !mainWindow.isDestroyed() && mainWindow.setOpacity(0.5) }
      ]
    },
    {
      type: 'separator'
    },
    {
      label: 'Quit',
      click: () => {
        isQuitting = true;
        app.quit();
      }
    }
  ]);
}

function updateTrayMenu() {
  if (tray && !tray.isDestroyed()) {
    tray.setContextMenu(buildTrayMenu());
  }
}

// ============================================================
// CREATE SYSTEM TRAY
// ============================================================

function createTray() {

  const iconPath = path.join(
    __dirname,
    'icon.png'
  );

  let trayIcon;

  try {

    trayIcon =
      nativeImage.createFromPath(
        iconPath
      );

    if (
      trayIcon.isEmpty()
    ) {
      throw new Error('Empty icon');
    }

  } catch {

    // --------------------------------------------------------
    // FALLBACK ICON
    // --------------------------------------------------------

    const size = 32;

    const buf = Buffer.alloc(
      size * size * 4
    );

    for (
      let i = 0;
      i < size * size;
      i++
    ) {

      // Amber #C4873B

      buf[i * 4] = 0xC4;
      buf[i * 4 + 1] = 0x87;
      buf[i * 4 + 2] = 0x3B;
      buf[i * 4 + 3] = 0xFF;
    }

    trayIcon =
      nativeImage.createFromBuffer(
        buf,
        {
          width: size,
          height: size
        }
      );
  }

  tray = new Tray(
    trayIcon.resize({
      width: 16,
      height: 16
    })
  );

  tray.setToolTip(
    'Tracker — Standby (Waiting for ETS2 / ATS)'
  );

  tray.setContextMenu(
    buildTrayMenu()
  );

  tray.on(
    'click',
    () => {

      if (!mainWindow || mainWindow.isDestroyed()) {
        return;
      }

      if (
        mainWindow.isVisible()
      ) {

        mainWindow.hide();

      } else {

        if (mainWindow.isMinimized()) {
          mainWindow.restore();
        }
        mainWindow.show();
        mainWindow.focus();
      }
    }
  );
}

// ============================================================
// IPC — WINDOW DRAG
// ============================================================

ipcMain.on(
  'window-drag',
  (event, { deltaX, deltaY }) => {

    if (
      isLocked ||
      !mainWindow
    ) {
      return;
    }

    const [
      x,
      y
    ] =
      mainWindow.getPosition();

    mainWindow.setPosition(
      x + deltaX,
      y + deltaY
    );
  }
);

// ============================================================
// IPC — WINDOW RESIZE
// ============================================================

ipcMain.on(
  'window-resize',
  (event, payload) => {

    if (
      isLocked ||
      !mainWindow
    ) {
      return;
    }

    const { width, height, x, y } = payload || {};
    const clampedW = Math.min(3840, Math.max(300, Math.round(width || 450)));
    const clampedH = Math.min(2160, Math.max(160, Math.round(height || 720)));

    if (typeof x === 'number' && typeof y === 'number') {
      mainWindow.setBounds({
        x: Math.round(x),
        y: Math.round(y),
        width: clampedW,
        height: clampedH
      });
    } else {
      mainWindow.setSize(clampedW, clampedH);
    }
  }
);

// ============================================================
// IPC — MINIMIZE (HIDE TO TRAY)
// ============================================================

ipcMain.on(
  'window-minimize',
  () => {

    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.hide();
    }
  }
);

// ============================================================
// IPC — CLOSE (HIDE TO TRAY SO GAME WATCHER STAYS ACTIVE)
// ============================================================

ipcMain.on(
  'window-close',
  () => {

    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.hide();
    }
  }
);

ipcMain.on(
  'app-quit',
  () => {

    isQuitting = true;
    app.quit();
  }
);

// ============================================================
// IPC — RESTART BRIDGE
// ============================================================

ipcMain.on(
  'restart-bridge',
  () => {

    stopBridge();

    startBridge();
  }
);

// ============================================================
// IPC — COMPACT MODE
// ============================================================

ipcMain.on(
  'toggle-compact',
  () => {

    if (!mainWindow) {
      return;
    }

    isCompact =
      !isCompact;

    if (isCompact) {

      mainWindow.setSize(
        450,
        190
      );

    } else {

      mainWindow.setSize(
        450,
        720
      );
    }

    mainWindow.webContents.send(
      'compact-toggle',
      isCompact
    );
  }
);

// ============================================================
// TRUCKERSMP API
// ============================================================

ipcMain.handle(
  'fetch-tmp-api',
  async (event, endpoint) => {

    try {

      const url =
        endpoint.startsWith('http')
          ? endpoint
          : `https://api.truckersmp.com/v2/${endpoint.replace(
              /^\//,
              ''
            )}`;

      const res =
        await fetch(
          url,
          {
            headers: {
              'User-Agent':
                `Tracker/${app.getVersion()} (Developer: Sukku; TruckersMP Overlay)`
            }
          }
        );

      if (!res.ok) {

        return {
          success: false,
          status: res.status,
          error:
            `HTTP ${res.status} ${res.statusText}`
        };
      }

      const data =
        await res.json();

      return {
        success: true,
        data
      };

    } catch (err) {

      return {
        success: false,
        error: err.message
      };
    }
  }
);

// ============================================================
// MULTI-NETWORK SERVERS API (TRUCKERSMP, TRUCKLINEMP, HAULMP)
// ============================================================

async function fetchJsonWithTimeout(url, timeoutMs = 7000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': `Tracker/${app.getVersion()} (Developer: Sukku; Multi-Network Overlay)`,
        'Accept': 'application/json'
      }
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} ${res.statusText}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

ipcMain.handle('fetch-all-servers', async () => {
  const [tmpRes, tlmpRes, hmpServersRes, hmpStatusRes] = await Promise.allSettled([
    fetchJsonWithTimeout('https://api.truckersmp.com/v2/servers', 7000),
    fetchJsonWithTimeout('https://api.trucklinemp.com/game/servers', 7000),
    fetchJsonWithTimeout('https://map.haulmp.com/api/servers', 7000),
    fetchJsonWithTimeout('https://haulmp.com/api/status', 5000)
  ]);

  const servers = [];
  const sources = {
    truckersmp: { ok: false, count: 0, error: null },
    trucklinemp: { ok: false, count: 0, error: null },
    haulmp: { ok: false, count: 0, error: null }
  };

  // 1. TruckersMP
  if (tmpRes.status === 'fulfilled' && tmpRes.value && Array.isArray(tmpRes.value.response)) {
    const list = tmpRes.value.response;
    for (const sv of list) {
      servers.push({
        id: `tmp_${sv.id}`,
        network: 'truckersmp',
        networkLabel: 'TruckersMP',
        networkShort: 'TMP',
        game: (sv.game || 'ETS2').toUpperCase(),
        name: sv.name || sv.shortname || 'Server',
        online: Boolean(sv.online),
        players: Number(sv.players || 0),
        maxplayers: Number(sv.maxplayers || 0),
        queue: Number(sv.queue || 0),
        speedlimiter: sv.speedlimiter,
        collisions: typeof sv.collisions === 'boolean' ? sv.collisions : null,
        promods: Boolean(sv.promods),
        carsforplayers: Boolean(sv.carsforplayers),
        afkenabled: Boolean(sv.afkenabled),
        traffic: false,
        event: Boolean(sv.event),
        syncEnvironment: false,
        tickRate: null,
        region: '',
        protocol: null
      });
    }
    sources.truckersmp = { ok: true, count: list.length, error: null };
  } else {
    sources.truckersmp.error = tmpRes.status === 'rejected' ? tmpRes.reason?.message : 'Invalid response';
  }

  // 2. TrucklineMP
  if (tlmpRes.status === 'fulfilled' && tlmpRes.value) {
    const raw = Array.isArray(tlmpRes.value)
      ? tlmpRes.value
      : (Array.isArray(tlmpRes.value.servers) ? tlmpRes.value.servers : (Array.isArray(tlmpRes.value.items) ? tlmpRes.value.items : []));
    const visible = raw.filter(sv => !sv.hidden && !sv.staff_only);
    for (const sv of visible) {
      const playersObj = sv.players && typeof sv.players === 'object' ? sv.players : null;
      const currentPlayers = playersObj ? Number(playersObj.current || 0) : Number(sv.players || 0);
      const maxPlayers = playersObj ? Number(playersObj.limit || 0) : Number(sv.maxPlayers || sv.limit || 0);
      const isOnline = typeof sv.online === 'boolean'
        ? sv.online
        : String(sv.status || '').toLowerCase() === 'online';
      const settings = sv.settings || {};
      const svName = sv.name || 'TrucklineMP Server';

      servers.push({
        id: `tlmp_${sv.id || svName}`,
        network: 'trucklinemp',
        networkLabel: 'TrucklineMP',
        networkShort: 'TLMP',
        game: (sv.game || 'ETS2').toUpperCase(),
        name: svName,
        online: isOnline,
        players: currentPlayers,
        maxplayers: maxPlayers,
        queue: Number(sv.queue || 0),
        speedlimiter: null,
        collisions: typeof settings.collisions === 'boolean' ? settings.collisions : null,
        promods: Boolean(sv.promods || /promods/i.test(svName)),
        carsforplayers: false,
        afkenabled: false,
        traffic: /traffic/i.test(svName),
        event: Boolean(sv.event),
        syncEnvironment: Boolean(settings.sync_environment),
        tickRate: settings.tick_rate ? Number(settings.tick_rate) : null,
        region: sv.country ? `${sv.region || ''} (${sv.country})`.trim() : (sv.region || ''),
        protocol: null
      });
    }
    sources.trucklinemp = { ok: true, count: visible.length, error: null };
  } else {
    sources.trucklinemp.error = tlmpRes.status === 'rejected' ? tlmpRes.reason?.message : 'Invalid response';
  }

  // 3. HaulMP
  const hmpStatus = hmpStatusRes.status === 'fulfilled' ? hmpStatusRes.value : null;
  const hmpDefaultMax = Number(hmpStatus?.maxPlayers || 4000);
  const hmpProtocol = hmpStatus?.protocol ? Number(hmpStatus.protocol) : null;

  if (hmpServersRes.status === 'fulfilled' && Array.isArray(hmpServersRes.value)) {
    const list = hmpServersRes.value;
    for (const sv of list) {
      const svId = String(sv.id || '');
      const svName = sv.name || svId || 'HaulMP Server';
      const isTraffic = /traffic/i.test(`${svId} ${svName}`);
      const isEvent = /event/i.test(`${svId} ${svName}`);
      const isAts = /ats|america/i.test(`${svId} ${svName}`);

      servers.push({
        id: `hmp_${svId || svName}`,
        network: 'haulmp',
        networkLabel: 'HaulMP',
        networkShort: 'HMP',
        game: isAts ? 'ATS' : 'ETS2',
        name: svName,
        online: Boolean(sv.online),
        players: Number(sv.players || 0),
        maxplayers: Number(sv.maxPlayers || sv.maxplayers || hmpDefaultMax),
        queue: Number(sv.queue || 0),
        speedlimiter: null,
        collisions: null,
        promods: /promods/i.test(svName),
        carsforplayers: false,
        afkenabled: false,
        traffic: isTraffic,
        event: isEvent,
        syncEnvironment: false,
        tickRate: null,
        region: '',
        protocol: hmpProtocol
      });
    }
    sources.haulmp = { ok: true, count: list.length, error: null };
  } else if (hmpStatus && typeof hmpStatus.online === 'boolean') {
    // Fallback to main HaulMP status endpoint if map server list is unavailable
    servers.push({
      id: 'hmp_main',
      network: 'haulmp',
      networkLabel: 'HaulMP',
      networkShort: 'HMP',
      game: 'ETS2',
      name: 'Europe 1',
      online: Boolean(hmpStatus.online),
      players: Number(hmpStatus.players || 0),
      maxplayers: hmpDefaultMax,
      queue: 0,
      speedlimiter: null,
      collisions: null,
      promods: false,
      carsforplayers: false,
      afkenabled: false,
      traffic: false,
      event: false,
      syncEnvironment: false,
      tickRate: null,
      region: '',
      protocol: hmpProtocol
    });
    sources.haulmp = { ok: true, count: 1, error: null };
  } else {
    sources.haulmp.error = hmpServersRes.status === 'rejected' ? hmpServersRes.reason?.message : 'Invalid response';
  }

  return {
    success: sources.truckersmp.ok || sources.trucklinemp.ok || sources.haulmp.ok,
    servers,
    sources
  };
});

// ============================================================
// IPC — DISCORD RICH PRESENCE
// ============================================================

ipcMain.on('discord-set-activity', (event, activity) => {
  if (discordRpc && discordRpcEnabled) {
    discordRpc.setActivity(activity);
  }
});

ipcMain.on('discord-clear-activity', () => {
  if (discordRpc) {
    discordRpc.clearActivity();
  }
});

ipcMain.on('discord-toggle', (event, enabled) => {
  discordRpcEnabled = !!enabled;
  if (discordRpc) {
    discordRpc.setEnabled(discordRpcEnabled);
  }
});



ipcMain.handle('discord-get-status', () => {
  return {
    connected: discordRpc ? discordRpc.isConnected : false,
    enabled: discordRpcEnabled,
    user: discordRpc ? discordRpc.user : null,
    clientId: discordRpc ? discordRpc.clientId : DEFAULT_CLIENT_ID
  };
});

// ============================================================
// IPC & WATCHER — GAME PROCESS DETECTION (ETS2 & ATS)
// ============================================================

let cachedGameCheck = { timestamp: 0, result: { running: false, game: null, gameName: null, exe: null, pid: null } };
let lastGameStatus = { running: false, game: null, gameName: null, exe: null, pid: null };
let shownForGameSessionKey = null;
let consecutiveGameMisses = 0;
let gameCheckInFlight = false;
let gameWatcherInterval = null;

function checkGameProcessDirect() {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      const res = { running: false, game: null, gameName: null, exe: null, pid: null };
      cachedGameCheck = { timestamp: Date.now(), result: res };
      return resolve(res);
    }

    const { exec } = require('child_process');
    // Note: tasklist ANDs multiple /FI filters, so list all processes in CSV and match exact image names.
    exec('tasklist /FO CSV /NH', { windowsHide: true, timeout: 4000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
      if (err || !stdout) {
        return resolve({ error: true });
      }

      let foundETS2 = null;
      let foundATS = null;
      const lines = stdout.split(/\r?\n/);

      for (const line of lines) {
        const match = line.match(/^"([^"]+)","(\d+)"/);
        if (!match) continue;
        const img = match[1].toLowerCase();
        const pid = match[2];

        if (img === 'amtrucks.exe' && !foundATS) {
          foundATS = {
            running: true,
            game: 'ATS',
            gameName: 'American Truck Simulator',
            exe: 'amtrucks.exe',
            pid
          };
        } else if (img === 'eurotrucks2.exe' && !foundETS2) {
          foundETS2 = {
            running: true,
            game: 'ETS2',
            gameName: 'Euro Truck Simulator 2',
            exe: 'eurotrucks2.exe',
            pid
          };
        }

        if (foundATS && foundETS2) break;
      }

      const res = foundATS || foundETS2 || {
        running: false,
        game: null,
        gameName: null,
        exe: null,
        pid: null
      };

      cachedGameCheck = { timestamp: Date.now(), result: res };
      resolve(res);
    });
  });
}

function showOverlayOnceForGame(sessionKey) {
  if (!autoShowOnGameLaunch) return;
  if (!sessionKey || shownForGameSessionKey === sessionKey) return;
  if (!mainWindow || mainWindow.isDestroyed()) return;

  shownForGameSessionKey = sessionKey;

  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  if (!mainWindow.isVisible()) {
    // showInactive avoids kicking DirectX fullscreen ETS2/ATS out of focus
    mainWindow.showInactive();
  }
  mainWindow.setAlwaysOnTop(true, 'screen-saver', 1);
}

function startGameWatcher() {
  if (gameWatcherInterval) return;

  async function check() {
    if (gameCheckInFlight) return;
    gameCheckInFlight = true;

    try {
      const current = await checkGameProcessDirect();
      if (!current || current.error) {
        return;
      }

      const wasRunning = lastGameStatus.running;
      const isRunning = current.running;

      if (isRunning) {
        consecutiveGameMisses = 0;
        const sessionKey = `${current.game}:${current.pid || 'active'}`;
        const gameChanged = lastGameStatus.game !== current.game;
        const pidChanged = lastGameStatus.pid !== current.pid;

        if (!wasRunning || gameChanged || pidChanged) {
          console.log(`[GameWatcher] Game detected: ${current.gameName} (${current.game}, PID ${current.pid})`);
          startBridge();
          lastGameStatus = current;

          if (tray && !tray.isDestroyed()) {
            tray.setToolTip(`Tracker — ${current.gameName} Playing`);
            updateTrayMenu();
          }
          sendToWindow('game-status-changed', {
            ...current,
            justLaunched: true
          });
        } else {
          lastGameStatus = current;
        }

        // Open overlay ONCE per game launch (will not re-open if user hides/minimizes during the same session)
        showOverlayOnceForGame(sessionKey);
      } else if (wasRunning) {
        consecutiveGameMisses += 1;
        // Require 2 consecutive negative checks (~4s) to ignore transient OS hiccups
        if (consecutiveGameMisses < 2) {
          return;
        }

        consecutiveGameMisses = 0;
        shownForGameSessionKey = null;
        lastGameStatus = current;

        console.log('[GameWatcher] Game closed. Tracker hiding to Standby.');
        stopBridge();

        if (discordRpc) {
          discordRpc.clearActivity();
        }
        if (tray && !tray.isDestroyed()) {
          tray.setToolTip('Tracker — Standby (Waiting for ETS2 / ATS)');
          updateTrayMenu();
        }
        sendToWindow('game-status-changed', {
          running: false,
          game: null,
          gameName: null,
          exe: null,
          pid: null,
          justClosed: true
        });
        if (autoHideOnGameExit && mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()) {
          mainWindow.hide();
        }
      } else {
        consecutiveGameMisses = 0;
        lastGameStatus = current;
      }
    } finally {
      gameCheckInFlight = false;
    }
  }

  // Initial check
  check();
  // Poll every 2 seconds in background
  gameWatcherInterval = setInterval(check, 2000);
}

ipcMain.handle('detect-game-process', async () => {
  const now = Date.now();
  if (now - cachedGameCheck.timestamp < 1500) {
    return cachedGameCheck.result;
  }
  const res = await checkGameProcessDirect();
  return res && !res.error ? res : lastGameStatus;
});

ipcMain.on('set-auto-show-game', (event, enable) => {
  autoShowOnGameLaunch = !!enable;
  saveAppSettings();
});

ipcMain.on('set-auto-hide-game', (event, enable) => {
  autoHideOnGameExit = !!enable;
  saveAppSettings();
});

ipcMain.handle('get-game-settings', () => {
  return {
    autoShowOnGameLaunch,
    autoHideOnGameExit
  };
});

ipcMain.handle('get-autostart', () => {
  return isAutoStartEnabled();
});

ipcMain.on('set-autostart', (event, enable) => {
  autoStartInitialized = true;
  saveAppSettings();
  setAutoStart(!!enable);
  updateTrayMenu();
});

// ============================================================
// IPC — AUTO UPDATER
// ============================================================

ipcMain.handle('get-app-version', () => {
  return app.getVersion();
});

ipcMain.handle('check-for-updates', async () => {
  try {
    await triggerAutoUpdateCheck();
    return { success: true };
  } catch (err) {
    console.warn('[AutoUpdater] Check handler error:', err.message);
    return { success: false, error: err.message };
  }
});

ipcMain.on('start-download-update', () => {
  console.log('[AutoUpdater] User requested download of update...');
  autoUpdater.downloadUpdate().catch((err) => {
    console.warn('[AutoUpdater] Download error:', err.message);
    sendToWindow('update-error', { message: err.message });
  });
});

ipcMain.on('quit-and-install-update', () => {
  console.log('[AutoUpdater] Quitting and installing update...');
  isQuitting = true;
  autoUpdater.quitAndInstall(false, true);
});

// ============================================================
// ELECTRON READY
// ============================================================

app.whenReady().then(() => {

  app.setAppUserModelId(
    'com.tracker.overlay'
  );

  // Load persisted game visibility & startup settings
  loadAppSettings();

  // Initialize Discord Rich Presence
  initDiscordRPC();

  // Register Start with Windows on first launch only (respects user toggle thereafter)
  if (!autoStartInitialized) {
    if (!isAutoStartEnabled()) {
      setAutoStart(true);
    }
    autoStartInitialized = true;
    saveAppSettings();
  }

  // Create overlay (always starts hidden in system tray until ETS2 / ATS is detected)
  createWindow();

  // Create tray
  createTray();

  // Start background game process watcher (starts bridge & opens overlay once ETS2 / ATS runs)
  startGameWatcher();

  // Schedule auto-update checks for users
  // Check automatically 8 seconds after app launch (ensures smooth UI startup)
  setTimeout(() => {
    triggerAutoUpdateCheck().catch((err) => {
      console.log('[AutoUpdater] Initial check notice:', err.message);
    });
  }, 8000);

  // Automatically check every 30 minutes while the app is running
  setInterval(() => {
    triggerAutoUpdateCheck().catch((err) => {
      console.log('[AutoUpdater] Periodic check notice:', err.message);
    });
  }, 30 * 60 * 1000);
});

// ============================================================
// APPLICATION EXIT
// ============================================================

app.on('before-quit', () => {
  isQuitting = true;
});

app.on(
  'will-quit',
  () => {

    if (gameWatcherInterval) {
      clearInterval(gameWatcherInterval);
      gameWatcherInterval = null;
    }
    stopBridge();
    cleanupDiscordRPC();
  }
);

// ============================================================
// ALL WINDOWS CLOSED
// ============================================================

app.on(
  'window-all-closed',
  () => {
    if (isQuitting) {
      stopBridge();
      cleanupDiscordRPC();
      app.quit();
    }
  }
);