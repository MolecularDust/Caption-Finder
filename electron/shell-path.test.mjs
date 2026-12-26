import assert from "node:assert/strict";
import test from "node:test";
import { pathForFileManager } from "./shell-path.mjs";

test("Explorer receives ordinary paths from completed downloads", () => {
  const clip = "G:\\My Drive\\Clips\\Sentence..mp4";
  assert.equal(pathForFileManager("\\\\?\\" + clip, "win32"), clip);
  assert.equal(
    pathForFileManager("\\\\?\\UNC\\server\\share\\clip.mp4", "win32"),
    "\\\\server\\share\\clip.mp4",
  );
  assert.equal(pathForFileManager(clip, "win32"), clip);
  assert.equal(pathForFileManager("/tmp/clip.mp4", "linux"), "/tmp/clip.mp4");
});
