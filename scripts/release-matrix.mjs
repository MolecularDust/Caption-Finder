import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export function releaseTargets(platform = "all") {
  const targets = [
    { os: "windows-2025", platform: "windows-x64", "node-arch": "x64" },
    { os: "windows-11-arm", platform: "windows-arm64", "node-arch": "arm64" },
    { os: "ubuntu-24.04", platform: "linux-x64", "node-arch": "x64" },
    { os: "ubuntu-24.04-arm", platform: "linux-arm64", "node-arch": "arm64" },
    { os: "macos-15-intel", platform: "macos-x64", "node-arch": "x64" },
    { os: "macos-15", platform: "macos-arm64", "node-arch": "arm64" },
  ];
  const selected = targets.filter((target) => platform === "all" || target.platform === platform);
  if (!selected.length) throw Error(`Unsupported release platform: ${platform}`);
  return selected;
}

if (resolve(process.argv[1] || "") === fileURLToPath(import.meta.url))
  console.log(`include=${JSON.stringify(releaseTargets(process.env.RELEASE_PLATFORM || "all"))}`);
