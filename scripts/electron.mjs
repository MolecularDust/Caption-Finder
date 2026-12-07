import { spawn, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  copyFileSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { resolve, join, delimiter } from "node:path";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { stageCrt } from "./windows-payload.mjs";
const root = fileURLToPath(new URL("../", import.meta.url));
process.chdir(root);
const action = process.argv[2] || "dev";
const release = ["build", "package"].includes(action);
const env = {
  ...process.env,
  PATH: [
    resolve(".tools/cargo/bin"),
    join(homedir(), ".cargo/bin"),
    process.env.PATH,
  ].join(delimiter),
};
if (existsSync(".tools/cargo/bin/cargo")) {
  env.CARGO_HOME ||= resolve(".tools/cargo");
  env.RUSTUP_HOME ||= resolve(".tools/rustup");
}
function run(cmd, args, commandEnv = env) {
  const result = spawnSync(cmd, args, { stdio: "inherit", env: commandEnv });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${cmd} failed (${result.status})`);
}
function node(script, ...args) {
  run(process.execPath, [script, ...args]);
}
function stageMedia() {
  if (process.platform === "linux") {
    run("bash", ["scripts/package-linux.sh", "--electron-media"]);
    return;
  }
  const suffix = process.platform === "win32" ? ".exe" : "";
  const manifestName =
    process.platform === "win32"
      ? "tool-manifest-windows.json"
      : "tool-manifest.json";
  if (!["darwin", "win32"].includes(process.platform))
    throw new Error("Unsupported platform for Electron media packaging");
  const prepared = root;
  const manifest = JSON.parse(
    readFileSync(join(prepared, "docs", manifestName), "utf8"),
  );
  const target =
    process.platform === "darwin"
      ? `${process.arch === "arm64" ? "aarch64" : "x86_64"}-apple-darwin`
      : `${process.arch === "arm64" ? "aarch64" : "x86_64"}-pc-windows-msvc`;
  const media = resolve(".tools/electron/media");
  const staged = [];
  for (const name of ["yt-dlp", "ffmpeg", "ffprobe", "deno"]) {
    if (process.platform === "win32" && name === "yt-dlp") continue;
    const source =
      process.platform === "darwin" && name === "yt-dlp"
        ? join(prepared, "src-tauri/yt-dlp-macos/yt-dlp_macos")
        : join(prepared, "src-tauri/binaries", `${name}-${target}${suffix}`);
    if (!existsSync(source))
      throw new Error(
        `Missing pinned ${name}. Run node scripts/install-tools.mjs and npm run prepare:sidecars first.`,
      );
    const pin = manifest.find((entry) => entry.name === name);
    const hash = createHash("sha256")
      .update(readFileSync(source))
      .digest("hex");
    if (!pin || pin.target !== target || pin.sha256 !== hash)
      throw new Error(
        `Pinned ${name} does not match ${manifestName}. Run the existing tool preparation workflow for this architecture.`,
      );
    staged.push({ name, source });
  }
  rmSync(media, { recursive: true, force: true });
  mkdirSync(join(media, "bin"), { recursive: true });
  for (const { name, source } of staged) {
    if (process.platform === "darwin" && name === "yt-dlp")
      cpSync(join(prepared, "src-tauri/yt-dlp-macos"), join(media, "yt-dlp"), {
        recursive: true,
        verbatimSymlinks: true,
      });
    else copyFileSync(source, join(media, "bin", name + suffix));
  }
  copyFileSync("src-tauri/resources/cacert.pem", join(media, "cacert.pem"));
  if (process.platform === "win32") {
    node("scripts/install-tools-windows.mjs", join(media, "yt-dlp"));
    stageCrt(join(media, "bin"));
  }
}
if (!["dev", "worker", "build", "package"].includes(action))
  throw new Error("Use dev, worker, build or package");
run("cargo", [
  "build",
  "--locked",
  "--manifest-path",
  "src-tauri/Cargo.toml",
  "--no-default-features",
  "--features",
  "electron-worker",
  "--bin",
  "caption-finder-worker",
  ...(release ? ["--release"] : []),
]);
if (action === "worker") process.exit(0);
stageMedia();
node("node_modules/typescript/bin/tsc", "-b");
node("node_modules/vite/bin/vite.js", "build");
if (action === "package") {
  const builderArgs = process.argv.slice(3);
  const windowsSetup = process.platform === "win32" && builderArgs.length === 0;
  node(
    "node_modules/electron-builder/cli.js",
    "--config",
    "electron-builder.cjs",
    ...(windowsSetup ? ["--dir"] : builderArgs),
  );
  if (windowsSetup) {
    const require = createRequire(import.meta.url);
    const {
      getMakeNsisPath,
    } = require("app-builder-lib/out/toolsets/windows.js");
    const { path: makensis, env: nsisEnv } = await getMakeNsisPath();
    const { version } = JSON.parse(readFileSync("package.json", "utf8"));
    const payload = resolve(
      "dist-electron",
      process.arch === "arm64" ? "win-arm64-unpacked" : "win-unpacked",
    );
    if (!existsSync(join(payload, "Caption Finder Electron.exe")))
      throw new Error("Missing packaged Electron payload");
    run(
      makensis,
      [
        "/DELECTRON_APP",
        "/DPAYLOAD=" + payload,
        "/DOUTFILE=" +
          resolve(
            "dist-electron",
            "Caption-Finder-Electron-Setup_" +
              version +
              "_Windows_" +
              process.arch +
              ".exe",
          ),
        "/DICON=" + resolve("src-tauri/icons/icon.ico"),
        "/DVERSION=" + version,
        resolve("scripts/installer/CaptionFinderSetup.nsi"),
      ],
      { ...env, ...nsisEnv },
    );
  }
} else if (action === "dev") {
  const child = spawn(process.execPath, ["node_modules/electron/cli.js", "."], {
    stdio: "inherit",
    env,
  });
  child.on("exit", (code) => {
    process.exitCode = code ?? 1;
  });
}
