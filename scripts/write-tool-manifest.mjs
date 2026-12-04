import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
const [directory, output] = process.argv.slice(2);
if (!directory || !output)
  throw Error("Pass the media-tool folder and manifest output");
const manifest = ["yt-dlp", "deno", "ffmpeg", "ffprobe"].map((name) => {
  const file = join(directory, name);
  return {
    name,
    version: execFileSync(
      file,
      [name.startsWith("ff") ? "-version" : "--version"],
      { encoding: "utf8" },
    ).split("\n")[0],
    sha256: createHash("sha256").update(readFileSync(file)).digest("hex"),
    platform: process.platform,
    architecture: process.arch,
  };
});
writeFileSync(output, JSON.stringify(manifest, null, 2) + "\n");
