module.exports = {
  appId: "com.mike.captionfinder.electron",
  productName: process.platform === "win32" ? "Caption Finder" : "Caption Finder Electron",
  directories: { output: "dist-electron" },
  files: [
    "dist/**/*",
    "electron/**/*.mjs",
    "electron/preload.cjs",
    "!electron/*.test.mjs",
    "!electron/fixtures/**/*",
    "package.json",
  ],
  extraResources: [
    {
      from: "src-tauri/target/release",
      to: "worker",
      filter: [
        process.platform === "win32"
          ? "caption-finder-worker.exe"
          : "caption-finder-worker",
      ],
    },
    { from: ".tools/electron/media", to: "media" },
    { from: "src/assets/app-icon.png", to: "caption-icon.png" },
    { from: "LICENSES", to: "LICENSES" },
    { from: "LICENSE", to: "LICENSE" },
    { from: "docs/DEPENDENCIES.md", to: "DEPENDENCIES.md" },
    ...(process.platform === "win32"
      ? [{ from: ".tools/electron/media/bin", to: "worker", filter: ["*.dll"] }]
      : []),
  ],
  // Electron's own frameworks need JIT entitlements; the unpacked Python runtime retains its
  // upstream signatures. Developer-ID/notarized distribution remains a separate release gate.
  afterPack: "scripts/electron-after-pack.cjs",
  afterSign: "scripts/electron-after-sign.cjs",
  mac: {
    target: ["dmg"],
    icon: "src-tauri/icons/icon.icns",
    category: "public.app-category.video",
    identity: "-",
    // Ad-hoc Electron frameworks have no Team ID. Enabling library validation here prevents
    // launch. Production Developer-ID signing must enable hardened runtime before notarizing.
    hardenedRuntime: false,
    entitlements: "electron/entitlements.mac.plist",
    entitlementsInherit: "electron/entitlements.mac.plist",
    signIgnore: ["Contents/Resources/(media|worker)/"],
  },
  win: { target: ["nsis", "portable"], icon: "src-tauri/icons/icon.ico" },
  nsis: { oneClick: false, allowToChangeInstallationDirectory: true },
  linux: {
    target: ["AppImage"],
    icon: "src-tauri/icons/128x128.png",
    category: "AudioVideo",
  },
};
