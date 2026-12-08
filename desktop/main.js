const {
  app,
  BrowserWindow,
  shell,
  Menu,
  nativeTheme,
  dialog,
  ipcMain,
  session,
} = require("electron");
const path = require("path");
const fs = require("fs");
const {
  setupAutoUpdater,
  checkForUpdates,
  pushStatusToWindow,
} = require("./updater");
const {
  registerStartupIpc,
  maybeAskStartupPreference,
} = require("./startup");

/** URL de production (app online). Surcharge : TUESDAY_APP_URL */
const APP_URL = (
  process.env.TUESDAY_APP_URL ||
  "https://project-management-communication.vercel.app"
).replace(/\/+$/, "");

const APP_ORIGIN = new URL(APP_URL).origin;

/**
 * Session = defaultSession (déjà persistante sous userData).
 * Ne pas basculer vers un autre `partition:` : cela casserait les cookies
 * / auth déjà stockés pour les installs existantes.
 */

/** Hosts d’auth / OAuth à garder dans la fenêtre (pas le navigateur système). */
const TRUSTED_HOST_SUFFIXES = [
  "vercel.app",
  "supabase.co",
  "login.microsoftonline.com",
  "login.live.com",
  "microsoftonline.com",
  "microsoft.com",
  "live.com",
  "accounts.google.com",
];

const WINDOW_STATE_FILE = "window-state.json";
const LAST_URL_FILE = "last-app-url.json";

/** @type {BrowserWindow | null} */
let mainWindow = null;

function iconPath() {
  const ico = path.join(__dirname, "icon.ico");
  if (fs.existsSync(ico)) return ico;
  const png = path.join(__dirname, "icon.png");
  if (fs.existsSync(png)) return png;
  return undefined;
}

function windowStatePath() {
  return path.join(app.getPath("userData"), WINDOW_STATE_FILE);
}

function lastUrlPath() {
  return path.join(app.getPath("userData"), LAST_URL_FILE);
}

function loadWindowState() {
  try {
    const raw = fs.readFileSync(windowStatePath(), "utf8");
    const state = JSON.parse(raw);
    if (
      typeof state.width === "number" &&
      typeof state.height === "number" &&
      state.width >= 800 &&
      state.height >= 600
    ) {
      return state;
    }
  } catch {
    /* first launch */
  }
  return { width: 1280, height: 840 };
}

function saveWindowState(win) {
  if (!win || win.isDestroyed()) return;
  const bounds = win.getBounds();
  const state = {
    width: bounds.width,
    height: bounds.height,
    x: bounds.x,
    y: bounds.y,
    isMaximized: win.isMaximized(),
  };
  try {
    fs.writeFileSync(windowStatePath(), JSON.stringify(state));
  } catch {
    /* ignore */
  }
}

/**
 * Dernière URL in-app (même origine) pour éviter la chaîne redirect root → app.
 * @returns {string | null}
 */
function loadLastAppUrl() {
  try {
    const raw = fs.readFileSync(lastUrlPath(), "utf8");
    const data = JSON.parse(raw);
    if (typeof data.url !== "string" || !data.url) return null;
    const parsed = new URL(data.url);
    if (parsed.origin !== APP_ORIGIN) return null;
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    // Évite de restaurer des pages d’erreur / auth intermédiaires trop fragiles
    const pathLower = parsed.pathname.toLowerCase();
    if (pathLower.includes("/auth/callback") || pathLower.includes("/api/")) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function saveLastAppUrl(urlString) {
  try {
    const parsed = new URL(urlString);
    if (parsed.origin !== APP_ORIGIN) return;
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return;
    fs.writeFileSync(lastUrlPath(), JSON.stringify({ url: parsed.toString() }));
  } catch {
    /* ignore */
  }
}

function isTrustedHost(hostname) {
  const host = hostname.toLowerCase();
  try {
    if (host === new URL(APP_ORIGIN).hostname) return true;
  } catch {
    /* ignore */
  }
  return TRUSTED_HOST_SUFFIXES.some(
    (suffix) => host === suffix || host.endsWith(`.${suffix}`),
  );
}

function shouldOpenExternally(urlString) {
  let parsed;
  try {
    parsed = new URL(urlString);
  } catch {
    return true;
  }
  if (parsed.protocol === "mailto:" || parsed.protocol === "tel:") return true;
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return true;
  return !isTrustedHost(parsed.hostname);
}

function splashPageUrl() {
  return `file://${path.join(__dirname, "splash.html").replace(/\\/g, "/")}`;
}

function offlinePageUrl() {
  const base = `file://${path.join(__dirname, "offline.html").replace(/\\/g, "/")}`;
  return `${base}?app=${encodeURIComponent(APP_URL)}`;
}

function isLocalShellUrl(urlString) {
  if (!urlString || !urlString.startsWith("file:")) return false;
  return (
    urlString.includes("splash.html") || urlString.includes("offline.html")
  );
}

function windowBackgroundColor() {
  return nativeTheme.shouldUseDarkColors ? "#141310" : "#F4F1EA";
}

function chromeCss() {
  try {
    return fs.readFileSync(path.join(__dirname, "chrome.css"), "utf8");
  } catch {
    return "";
  }
}

function windowControlsScript() {
  try {
    return fs.readFileSync(path.join(__dirname, "window-controls.js"), "utf8");
  } catch {
    return "";
  }
}

function desktopWebPreferences() {
  return {
    preload: path.join(__dirname, "preload.js"),
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
    spellcheck: true,
    // Pas de throttling pendant le boot (réactivé après did-finish-load app)
    backgroundThrottling: false,
  };
}

/**
 * Conserve le cache HTTP disque de la session par défaut (pas de clearCache au boot).
 * Les assets Next/CDN restent chauds entre lancements.
 */
function configurePersistentSession() {
  const ses = session.defaultSession;
  try {
    // Indice Chromium : taille max cache (~256 Mo). No-op si non supporté.
    if (typeof ses.setCacheMaxSize === "function") {
      ses.setCacheMaxSize(256 * 1024 * 1024);
    }
  } catch {
    /* ignore */
  }
  return ses;
}

function registerWindowControlIpc() {
  ipcMain.removeHandler("tuesday:window-minimize");
  ipcMain.removeHandler("tuesday:window-toggle-maximize");
  ipcMain.removeHandler("tuesday:window-close");
  ipcMain.removeHandler("tuesday:window-is-maximized");

  ipcMain.handle("tuesday:window-minimize", (event) => {
    BrowserWindow.fromWebContents(event.sender)?.minimize();
  });

  ipcMain.handle("tuesday:window-toggle-maximize", (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return false;
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
    return win.isMaximized();
  });

  ipcMain.handle("tuesday:window-close", (event) => {
    BrowserWindow.fromWebContents(event.sender)?.close();
  });

  ipcMain.handle("tuesday:window-is-maximized", (event) => {
    return Boolean(BrowserWindow.fromWebContents(event.sender)?.isMaximized());
  });
}

function wireWindowMaximizeEvents(win) {
  const emit = () => {
    if (win.isDestroyed()) return;
    try {
      win.webContents.send("tuesday:window-maximized", win.isMaximized());
    } catch {
      /* ignore */
    }
  };
  win.on("maximize", emit);
  win.on("unmaximize", emit);
}

async function applyDesktopChrome(win) {
  if (!win || win.isDestroyed()) return;
  // Pas de chrome custom sur splash / offline locaux
  const url = win.webContents.getURL();
  if (isLocalShellUrl(url)) return;

  if (!win.__tuesdayChromeCss) {
    const css = chromeCss();
    if (css) {
      try {
        win.__tuesdayChromeCss = await win.webContents.insertCSS(css);
      } catch {
        /* ignore */
      }
    }
  }
  try {
    await win.webContents.executeJavaScript(
      `document.documentElement.classList.add("tuesday-desktop");`,
      true,
    );
  } catch {
    /* ignore */
  }
  const controlsJs = windowControlsScript();
  if (controlsJs) {
    try {
      await win.webContents.executeJavaScript(controlsJs, true);
    } catch {
      /* ignore */
    }
  }
}

/**
 * URL de démarrage : dernière page in-app si valide, sinon racine APP_URL.
 */
function resolveStartupUrl() {
  return loadLastAppUrl() || APP_URL;
}

/**
 * Soft reload : réutilise le cache HTTP + état SPA quand on est déjà sur l’app.
 * Sur splash/offline → recharge APP_URL.
 */
function softReloadMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const current = mainWindow.webContents.getURL();
  if (isLocalShellUrl(current) || !current) {
    void mainWindow.loadURL(resolveStartupUrl());
    return;
  }
  mainWindow.webContents.reload();
}

function hardReloadMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  void mainWindow.loadURL(APP_URL);
}

function createWindow() {
  const state = loadWindowState();
  const win = new BrowserWindow({
    width: state.width,
    height: state.height,
    x: state.x,
    y: state.y,
    minWidth: 960,
    minHeight: 640,
    show: false,
    title: "Tuesday",
    backgroundColor: windowBackgroundColor(),
    icon: iconPath(),
    autoHideMenuBar: true,
    // Barre de titre masquée : contrôles custom injectés (style Tuesday)
    titleBarStyle: "hidden",
    webPreferences: desktopWebPreferences(),
  });

  if (state.isMaximized) win.maximize();

  /** @type {'splash' | 'app' | 'offline'} */
  win.__tuesdayBootPhase = "splash";
  let shown = false;
  const showOnce = () => {
    if (shown || win.isDestroyed()) return;
    shown = true;
    win.show();
  };

  // Affiche dès le splash local (pas d’attente réseau remote)
  win.once("ready-to-show", showOnce);
  // Filet de sécurité si ready-to-show ne part pas
  setTimeout(showOnce, 1200);
  // Si le splash bloque, enchaîne quand même vers l’app
  setTimeout(() => {
    if (win.isDestroyed()) return;
    if (win.__tuesdayBootPhase !== "splash") return;
    win.__tuesdayBootPhase = "app";
    void win.loadURL(resolveStartupUrl());
  }, 2500);

  const persist = () => saveWindowState(win);
  win.on("resize", persist);
  win.on("move", persist);
  win.on("close", persist);
  wireWindowMaximizeEvents(win);

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (shouldOpenExternally(url)) {
      shell.openExternal(url);
      return { action: "deny" };
    }
    return {
      action: "allow",
      overrideBrowserWindowOptions: {
        autoHideMenuBar: true,
        titleBarStyle: "hidden",
        backgroundColor: windowBackgroundColor(),
        icon: iconPath(),
        webPreferences: desktopWebPreferences(),
      },
    };
  });

  win.webContents.on("will-navigate", (event, url) => {
    if (shouldOpenExternally(url)) {
      event.preventDefault();
      shell.openExternal(url);
    }
  });

  win.webContents.on("did-navigate", (_event, url) => {
    if (url && url.startsWith(APP_ORIGIN)) {
      win.__tuesdayBootPhase = "app";
      saveLastAppUrl(url);
    }
  });

  win.webContents.on("did-navigate-in-page", (_event, url) => {
    if (url && url.startsWith(APP_ORIGIN)) {
      saveLastAppUrl(url);
    }
  });

  win.webContents.on("did-finish-load", () => {
    const url = win.webContents.getURL();

    if (win.__tuesdayBootPhase === "splash" && url.includes("splash.html")) {
      // Splash affiché → enchaîne sur l’app (cache session pour assets)
      win.__tuesdayBootPhase = "app";
      void win.loadURL(resolveStartupUrl());
      return;
    }

    if (url && url.includes("offline.html")) {
      win.__tuesdayBootPhase = "offline";
    } else if (url && url.startsWith(APP_ORIGIN)) {
      win.__tuesdayBootPhase = "app";
      // Réactive le throttling fond une fois l’app peinte
      try {
        win.webContents.setBackgroundThrottling(true);
      } catch {
        /* ignore */
      }
    }

    void applyDesktopChrome(win);
    // Ré-émet l’état MAJ après chaque navigation (SPA / reload)
    pushStatusToWindow(win);
  });

  win.webContents.on("did-fail-load", (_event, errorCode, _errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame) return;
    // -3 = aborted (souvent une navigation suivante)
    if (errorCode === -3) return;
    if (validatedURL && validatedURL.startsWith("file:")) return;
    win.__tuesdayBootPhase = "offline";
    win.loadURL(offlinePageUrl());
  });

  // Cold start : splash local immédiat, puis APP_URL (ou dernière URL)
  win.loadURL(splashPageUrl());
  mainWindow = win;
  return win;
}

function buildMenu() {
  const template = [
    {
      label: "Tuesday",
      submenu: [
        {
          label: "Recharger",
          accelerator: "CmdOrCtrl+R",
          click: () => softReloadMainWindow(),
        },
        {
          label: "Recharger depuis le serveur",
          accelerator: "CmdOrCtrl+Shift+R",
          click: () => hardReloadMainWindow(),
        },
        {
          label: "Ouvrir dans le navigateur",
          click: () => shell.openExternal(APP_URL),
        },
        {
          label: "Vérifier les mises à jour…",
          click: () => {
            void checkForUpdates({ manual: true });
          },
        },
        { type: "separator" },
        {
          label: "À propos",
          click: () => {
            dialog.showMessageBox({
              type: "info",
              title: "Tuesday",
              message: "Tuesday",
              detail: `Application bureau pour le service Communication.\n\n${APP_URL}\n\nVersion ${app.getVersion()}`,
            });
          },
        },
        { type: "separator" },
        { role: "quit", label: "Quitter" },
      ],
    },
    {
      label: "Édition",
      submenu: [
        { role: "undo", label: "Annuler" },
        { role: "redo", label: "Rétablir" },
        { type: "separator" },
        { role: "cut", label: "Couper" },
        { role: "copy", label: "Copier" },
        { role: "paste", label: "Coller" },
        { role: "selectAll", label: "Tout sélectionner" },
      ],
    },
    {
      label: "Affichage",
      submenu: [
        { role: "togglefullscreen", label: "Plein écran" },
        { role: "zoomIn", label: "Zoom +" },
        { role: "zoomOut", label: "Zoom −" },
        { role: "resetZoom", label: "Zoom normal" },
        { type: "separator" },
        { role: "toggleDevTools", label: "Outils de développement" },
      ],
    },
    {
      label: "Fenêtre",
      submenu: [
        { role: "minimize", label: "Réduire" },
        { role: "close", label: "Fermer" },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.whenReady().then(() => {
    app.setAppUserModelId("fr.idena.tuesday");
    configurePersistentSession();
    registerWindowControlIpc();
    registerStartupIpc();
    buildMenu();
    createWindow();
    setupAutoUpdater(() => mainWindow);

    // Proposition « lancer au démarrage » au premier lancement de cette version
    setTimeout(() => {
      void maybeAskStartupPreference(() => mainWindow);
    }, 1800);

    nativeTheme.on("updated", () => {
      for (const win of BrowserWindow.getAllWindows()) {
        try {
          win.setBackgroundColor(windowBackgroundColor());
        } catch {
          /* ignore */
        }
      }
    });

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}
