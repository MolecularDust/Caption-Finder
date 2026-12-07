# Caption Finder on Electron

Electron runs the existing React UI and starts the Rust media engine as a private worker. YouTube account windows share the Electron account session and run without the renderer preload.

## Develop and verify

- Run `npm ci`.
- On Windows or macOS, run `node scripts/install-tools.mjs` and `npm run prepare:sidecars` on the target architecture. Linux staging verifies and installs the pinned downloads when building the Electron payload.
- Run `npm run desktop` for Electron development. `npm run desktop:tauri` opens the Tauri fallback.
- Run `npm run build:worker`, `npm run test:electron`, `npm run build`, and `node scripts/smoke-electron.mjs` for the worker and startup checks. The smoke script uses a disposable profile.

## Package

Run `npm run package:electron` on the target OS and architecture. Output goes to `dist-electron`. The Electron build uses the official unpacked yt-dlp on Windows to avoid unpacking the downloader on every invocation. Windows setup uses Caption Finder’s existing NSIS wizard with regular and portable options. The other targets are macOS DMG and Linux AppImage. The existing release workflows still build Tauri installers. macOS test packages use ad hoc signatures.

On first launch the regular Electron app copies existing Tauri settings and presets into its own data folder if they are available there. Sign in again through Account & Settings to create the separate Electron YouTube session. Windows portable builds keep their data alongside the portable executable.

When investigating a long Preparing stage, record the time to first transfer and check the worker's `Backend/Diagnostics` directory under the Electron profile. The Rust worker records yt-dlp phase names and elapsed time. Compare runs of the same video and clip range using the same account mode.
