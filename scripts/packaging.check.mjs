import { test } from "node:test";
import assert from "node:assert/strict";
import { artifactName } from "./release-platform.mjs";
test("six desktop targets produce distinct versioned, OS-labelled package names", () => {
  const names = ["win32", "darwin", "linux"].flatMap((os) =>
    ["x64", "arm64"].map((arch) => artifactName(os, arch, "0.1.1")),
  );
  assert.equal(new Set(names).size, 6);
  assert.ok(
    names.every(
      (name) => name.includes("0.1.1") && /Windows|MacOS|Linux/.test(name),
    ),
  );
  assert.equal(
    artifactName("linux", "aarch64", "0.1.1"),
    artifactName("linux", "arm64", "0.1.1"),
  );
  assert.equal(
    artifactName("darwin", "x64", "0.1.2"),
    "Caption-Finder-Installer_0.1.2_MacOS-Intel.dmg",
  );
  assert.equal(
    artifactName("darwin", "arm64", "0.1.2"),
    "Caption-Finder-Installer_0.1.2_MacOS-Apple-Silicon.dmg",
  );
});
test("unsupported architectures and invalid versions are rejected", () => {
  assert.throws(() => artifactName("win32", "ia32", "0.1.1"));
  assert.throws(() => artifactName("linux", "x64", "../release"));
});
