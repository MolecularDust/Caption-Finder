import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  session,
  shell,
  protocol,
  nativeImage,
  net,
} from "electron";
import { stat } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join, dirname, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  constants,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
} from "node:fs";
import { WorkerClient } from "./worker-client.mjs";
import { AccountWindow } from "./account-window.mjs";
import { pathForFileManager } from "./shell-path.mjs";
import { commands, trustedSender, sessionSnapshot } from "./security.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
// Separate app identity/profile during migration: never open or import the Tauri WebView profile.
app.setName(process.platform === "win32" ? "Caption Finder" : "Caption Finder Electron");
const portableDirectory =
  process.platform === "win32"
    ? process.env.PORTABLE_EXECUTABLE_DIR ||
      (existsSync(join(dirname(app.getPath("exe")), "portable.marker"))
        ? dirname(app.getPath("exe"))
        : null)
    : null;
const profile =
  process.env.CAPTION_FINDER_ELECTRON_PROFILE ||
  (portableDirectory
    ? join(portableDirectory, "Data", "Electron")
    : join(app.getPath("appData"), "com.mike.captionfinder.electron"));
mkdirSync(profile, { recursive: true, mode: 0o700 });
app.setPath("userData", profile);
app.setPath("sessionData", join(profile, "Chromium"));
if (!app.requestSingleInstanceLock()) app.quit();
else
  void start().catch(() => {
    console.error("Electron initialization failed.");
    app.exit(1);
  });

async function start() {
  if (process.env.CAPTION_FINDER_ELECTRON_SMOKE)
    setTimeout(() => {
      console.error("Electron smoke test timed out");
      app.exit(1);
    }, 70_000).unref();
  let main,
    helper,
    worker,
    closing = false,
    quitReady = false;
  const previews = new Map();
  const appURL = "caption-app://ui/index.html";
  const helperURL = appURL + "?helper=grant";
  // Register before ready so the packaged renderer has a secure origin, never file:// privileges.
  protocol.registerSchemesAsPrivileged([
    {
      scheme: "caption-app",
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        stream: true,
      },
    },
  ]);
  await app.whenReady();
  const browserSession = session.fromPartition("persist:caption-finder");
  for (const ses of [session.defaultSession, browserSession]) {
    ses.setPermissionRequestHandler((_contents, _permission, callback) =>
      callback(false),
    );
    ses.setPermissionCheckHandler(() => false);
  }
  browserSession.protocol.handle("caption-app", (request) => {
    const u = new URL(request.url);
    if (u.hostname === "ui" && u.pathname.startsWith("/preview/")) {
      const file = previews.get(u.pathname.slice("/preview/".length));
      return file
        ? net.fetch(pathToFileURL(file).href, { headers: request.headers })
        : new Response("Not found", { status: 404 });
    }
    const path = resolve(root, "dist", "." + decodeURIComponent(u.pathname));
    if (u.hostname !== "ui" || !path.startsWith(resolve(root, "dist") + sep))
      return new Response("Not found", { status: 404 });
    return net.fetch(pathToFileURL(path).href);
  });
  browserSession.webRequest.onHeadersReceived((details, callback) => {
    if (!details.url.startsWith("caption-app://"))
      return callback({ responseHeaders: details.responseHeaders });
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        "Content-Security-Policy": [
          "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://i.ytimg.com; frame-src http://127.0.0.1:*; connect-src 'self'; object-src 'none'; base-uri 'none'",
        ],
      },
    });
  });
  const media = app.isPackaged
    ? join(process.resourcesPath, "media")
    : join(root, ".tools/electron/media");
  const executable = app.isPackaged
    ? join(
        process.resourcesPath,
        "worker",
        process.platform === "win32"
          ? "caption-finder-worker.exe"
          : "caption-finder-worker",
      )
    : join(
        root,
        "src-tauri/target/debug",
        process.platform === "win32"
          ? "caption-finder-worker.exe"
          : "caption-finder-worker",
      );
  const workerEnv = { ...process.env };
  const data = join(profile, "Backend");
  mkdirSync(data, { recursive: true, mode: 0o700 });
  if (!process.env.CAPTION_FINDER_ELECTRON_PROFILE && !portableDirectory) {
    const previousSettings = join(
      app.getPath("appData"),
      "com.mike.captionfinder",
      "settings.json",
    );
    const settings = join(data, "settings.json");
    if (!existsSync(settings) && existsSync(previousSettings)) {
      copyFileSync(previousSettings, settings, constants.COPYFILE_EXCL);
    }
    const previousPresets = join(
      app.getPath("appData"),
      "Caption Finder",
      "Presets",
    );
    const presets = join(data, "Caption Finder", "Presets");
    if (!existsSync(presets) && existsSync(previousPresets)) {
      cpSync(previousPresets, presets, {
        recursive: true,
        force: false,
        errorOnExist: true,
      });
    }
  }
  if (portableDirectory) {
    const temp = join(profile, "Temp");
    mkdirSync(temp, { recursive: true });
    Object.assign(workerEnv, {
      TEMP: temp,
      TMP: temp,
      DENO_DIR: join(profile, "Deno"),
    });
  }
  worker = new WorkerClient(executable, {
    env: workerEnv,
    data,
    media,
    snapshot: async () => sessionSnapshot(await browserSession.cookies.get({})),
    confirm: async (name) => {
      if (closing || !main || main.isDestroyed()) return "cancel";
      const { response } = await dialog.showMessageBox(main, {
        type: "warning",
        title: "File already exists",
        message: `“${name}” already exists in this folder.`,
        detail:
          "Replace the existing file, keep both files, or discard the new clip.",
        buttons: ["Replace", "Keep both", "Cancel"],
        defaultId: 2,
        cancelId: 2,
      });
      return ["replace", "keep", "cancel"][response] || "cancel";
    },
  });
  worker.on("job", (job) => {
    if (main && !main.isDestroyed()) main.webContents.send("desktop:job", job);
  });
  const account = new AccountWindow({
    createWindow: (options) => new BrowserWindow(options),
    session: browserSession,
  });
  const sessionWindow = (url) => account.open(url);
  const webPreferences = {
    session: browserSession,
    preload: join(root, "electron/preload.cjs"),
    nodeIntegration: false,
    contextIsolation: true,
    sandbox: true,
  };
  const bundle =
    app.isPackaged && process.platform === "darwin"
      ? resolve(app.getPath("exe"), "../../..")
      : null;
  function restrictNavigation(window, url) {
    window.webContents.on("will-navigate", (event, target) => {
      if (target !== url) event.preventDefault();
    });
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  }
  ipcMain.handle("desktop:invoke", async (event, command, args = {}) => {
    if (
      helper &&
      !helper.isDestroyed() &&
      trustedSender(event, helper.webContents, helperURL)
    ) {
      if (command === "app_bundle_path") return bundle;
      if (command === "close_grant_helper") {
        helper.close();
        return;
      }
      if (command === "drag_app_bundle" && bundle) {
        const icon = nativeImage.createFromPath(
          join(process.resourcesPath, "caption-icon.png"),
        );
        event.sender.startDrag({ file: bundle, icon });
        return;
      }
      throw new Error("Unsupported helper request");
    }
    if (
      !main ||
      !trustedSender(event, main.webContents, appURL) ||
      !commands.has(command) ||
      closing
    )
      throw new Error("Unsupported desktop request");
    if (!args || typeof args !== "object" || Array.isArray(args))
      throw new Error("Invalid desktop arguments");
    switch (command) {
      case "pick_folder": {
        const { destination } = args;
        const folder = typeof destination === "string" && destination
          ? await stat(destination).catch(() => null)
          : null;
        const r = await dialog.showOpenDialog(main, {
          properties: ["openDirectory"],
          ...(folder?.isDirectory() ? { defaultPath: destination } : {}),
        });
        return r.canceled ? null : r.filePaths[0];
      }
      case "pick_cookies": {
        const r = await dialog.showOpenDialog(main, {
          properties: ["openFile"],
          filters: [{ name: "Netscape cookies", extensions: ["txt"] }],
        });
        return r.canceled ? null : r.filePaths[0];
      }
      case "read_clipboard": {
        const text = clipboard.readText().trim();
        if (!text)
          throw new Error(
            "The clipboard contains no text. Copy a video link first.",
          );
        return text;
      }
      case "copy_youtube_link":
        clipboard.writeText(await worker.call("normalize_url", args));
        return;
      case "open_youtube":
        return shell.openExternal(await worker.call("normalize_url", args));
      case "reveal":
        shell.showItemInFolder(
          pathForFileManager(await worker.call("completed_path", args)),
        );
        return;
      case "youtube_sign_in_window":
        sessionWindow("https://accounts.google.com/");
        return;
      case "youtube_connect_window":
        sessionWindow("https://www.youtube.com/signin");
        return;
      case "youtube_playback_test":
        sessionWindow("https://www.youtube.com/watch?v=I2xDZlpInik&t=1034s");
        return;
      case "make_preview": {
        const path = await worker.call(command, args);
        const token = randomUUID();
        if (previews.size >= 64) previews.delete(previews.keys().next().value);
        previews.set(token, path);
        return new URL("preview/" + token, appURL).href;
      }
      case "show_presets_folder": {
        const error = await shell.openPath(
          await worker.call("preset_directory", args),
        );
        if (error) throw new Error("Could not open the presets folder");
        return;
      }
      case "reveal_preset":
        shell.showItemInFolder(
          pathForFileManager(await worker.call("preset_path", args)),
        );
        return;
      case "import_preset": {
        const result = await dialog.showOpenDialog(main, {
          defaultPath: await worker.call("preset_directory", args),
          properties: ["openFile"],
          filters: [{ name: "Preset", extensions: ["json"] }],
        });
        if (result.canceled) return null;
        return worker.call(command, {
          kind: args.kind,
          selectedFile: result.filePaths[0],
        });
      }
      case "open_privacy_settings":
        if (process.platform !== "darwin")
          throw new Error("Full Disk Access is only available on macOS");
        await shell.openExternal(
          "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles",
        );
        if (helper && !helper.isDestroyed()) {
          helper.focus();
          return;
        }
        helper = new BrowserWindow({
          width: 260,
          height: 340,
          frame: false,
          resizable: false,
          alwaysOnTop: true,
          parent: main,
          webPreferences,
        });
        restrictNavigation(helper, helperURL);
        await helper.loadURL(helperURL);
        return;
      default:
        return worker.call(command, args);
    }
  });
  async function createWindow() {
    main = new BrowserWindow({
      title: "Caption Finder — Electron",
      width: 1080,
      height: 900,
      minWidth: 760,
      minHeight: 650,
      show: !process.env.CAPTION_FINDER_ELECTRON_SMOKE,
      webPreferences,
    });
    restrictNavigation(main, appURL);
    await main.loadURL(appURL);
    if (process.env.CAPTION_FINDER_ELECTRON_SMOKE) {
      const { smoke } = await import("./smoke.mjs");
      await smoke(main);
      app.quit();
    }
  }
  app.on("second-instance", () => {
    if (main && !main.isDestroyed()) {
      main.show();
      main.focus();
    }
  });
  app.on("activate", () => {
    if (main && !main.isDestroyed()) {
      main.show();
      main.focus();
    }
  });
  app.on("window-all-closed", () => app.quit());
  app.on("before-quit", (event) => {
    if (quitReady) return;
    event.preventDefault();
    if (closing) return;
    closing = true;
    void worker.stop().finally(() => {
      quitReady = true;
      app.quit();
    });
  });
  try {
    await createWindow();
  } catch {
    console.error(
      "Desktop startup failed. Rebuild the Electron app and media worker.",
    );
    process.exitCode = 1;
    app.exit(1);
  }
}
