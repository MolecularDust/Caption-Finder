import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  unlinkSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { buildRelease, run, stagePayload } from "./windows-payload.mjs";
if (process.platform !== "win32" || !["x64", "arm64"].includes(process.arch))
  throw Error("Build on Windows x64 or ARM64.");
// Tauri downloads NSIS here the first time it builds an installer.
const makensis = join(
  process.env.LOCALAPPDATA ?? "",
  "tauri",
  "NSIS",
  "makensis.exe",
);
buildRelease();
// A clean hosted runner has no Tauri NSIS cache yet.
if (!existsSync(makensis)) {
  run(process.execPath, [
    "scripts/desktop.mjs",
    "build",
    "--bundles",
    "nsis",
    "--config",
    "src-tauri/tauri.windows.conf.json",
  ]);
}
if (!existsSync(makensis))
  throw Error("Tauri did not prepare the NSIS compiler");
const payload = resolve(".tools/installer/payload");
rmSync(payload, { recursive: true, force: true });
mkdirSync(payload, { recursive: true });
stagePayload(payload);
const version = JSON.parse(
  readFileSync("src-tauri/tauri.conf.json", "utf8"),
).version;
const outDir = resolve("dist-installer");
mkdirSync(outDir, { recursive: true });
const outFile = join(
  outDir,
  `Caption-Finder-Setup_${version}_Windows_${process.arch}.exe`,
);
if (existsSync(outFile)) unlinkSync(outFile);
run(makensis, [
  `/DPAYLOAD=${payload}`,
  `/DOUTFILE=${outFile}`,
  `/DICON=${resolve("src-tauri/icons/icon.ico")}`,
  `/DVERSION=${version}`,
  resolve("scripts/installer/CaptionFinderSetup.nsi"),
]);
console.log(`Created setup with install and portable options: ${outFile}`);
