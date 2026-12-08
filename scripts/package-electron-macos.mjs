import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";

if (process.platform !== "darwin" || !["arm64", "x64"].includes(process.arch))
  throw Error("Build the Mac installer on a native Intel or Apple Silicon Mac.");
function run(command, args) {
  const result = spawnSync(command, args, { stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) throw Error(`${command} failed (${result.status})`);
}
run(process.execPath, ["scripts/prepare-sidecars.mjs"]);
run(process.execPath, ["scripts/electron.mjs", "package", "--dir", "--mac", `--${process.arch}`]);
const app = resolve("dist-electron", process.arch === "arm64" ? "mac-arm64" : "mac", "Caption Finder Electron.app");
if (!existsSync(app)) throw Error("The packaged Electron Mac app is missing.");
run("codesign", ["--verify", "--deep", "--strict", app]);
run(process.execPath, ["scripts/smoke-electron.mjs", resolve(app, "Contents/MacOS/Caption Finder Electron")]);
run("bash", ["tools/installer/make_installer.sh", app]);
console.log(`Verified Electron Mac installer for ${process.arch}; no installation performed.`);
