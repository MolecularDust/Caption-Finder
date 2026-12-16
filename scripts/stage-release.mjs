import {
  existsSync,
  mkdirSync,
  copyFileSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { artifactName, releasePlatform } from "./release-platform.mjs";
const { version } = JSON.parse(readFileSync("package.json", "utf8"));
const label = releasePlatform(process.platform, process.arch);
const out = "dist-release";
// Staging owns this generated directory; keep previous app ZIPs and versions out.
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
let input;
if (process.platform === "win32")
  input = join(
    "dist-electron",
    artifactName(process.platform, process.arch, version).replace("-Setup_", "-Electron-Setup_"),
  );
else if (process.platform === "darwin")
  input =
    "src-tauri/target/release/bundle/installer/Caption-Finder-Installer.dmg";
else {
  const files = readdirSync("dist-linux").filter((f) => f.endsWith(".tar.gz"));
  if (files.length !== 1) throw Error("Expected exactly one Linux package");
  input = join("dist-linux", files[0]);
}
copyFileSync(
  input,
  join(out, artifactName(process.platform, process.arch, version)),
);
if (process.platform === "darwin") {
  const sources = ".tools/ffmpeg-macos-intel/sources";
  if (process.arch === "x64" && existsSync(sources))
    for (const file of readdirSync(sources).filter((f) =>
      f.endsWith(".tar.gz"),
    ))
      copyFileSync(join(sources, file), join(out, file));
}
const manifestFile =
  process.platform === "win32"
    ? "docs/tool-manifest-windows.json"
    : "docs/tool-manifest.json";
const build = {
  schema: 1,
  version,
  platform: process.platform,
  architecture: process.arch,
  commit: execFileSync("git", ["rev-parse", "HEAD"], {
    encoding: "utf8",
  }).trim(),
  tools: JSON.parse(readFileSync(manifestFile, "utf8")),
  ...(process.platform === "win32" && {
    ytDlpArchive: JSON.parse(readFileSync(
      process.arch === "arm64" ? "docs/tool-downloads-windows-arm64.json" : "docs/tool-downloads-windows.json",
      "utf8",
    )).find((tool) => tool.name === "yt-dlp").electronArchive,
  }),
};
writeFileSync(
  join(out, `Caption-Finder-Build_${version}_${label}.json`),
  JSON.stringify(build, null, 2) + "\n",
);
const sums = readdirSync(out)
  .sort()
  .filter((f) => !f.startsWith("SHA256SUMS"))
  .map(
    (file) =>
      `${createHash("sha256")
        .update(readFileSync(join(out, file)))
        .digest("hex")}  ${file}\n`,
  )
  .join("");
writeFileSync(join(out, `SHA256SUMS-${label}.txt`), sums);
console.log(
  `Staged ${label} release artifacts with checksums and source provenance`,
);
