# Desktop build workflow

The **Desktop packages** workflow builds native Windows x64 and ARM64, Linux x64 and ARM64, and macOS Apple Silicon and Intel packages. Pull requests affecting packaging run the matrix and retain downloadable Actions artifacts for 14 days. After the workflow is merged, maintainers can also use **Actions → Desktop packages → Run workflow** on a branch.

Each target includes a versioned package, SHA-256 checksums, and a JSON record of the source commit and bundled tools. Windows setup offers regular installation and portable mode. Linux archives contain the app and pinned media tools; GTK 3 and WebKitGTK 4.1 must be installed. macOS downloads provide only the guided installer, with the pinned yellow package icon. Installer filenames use `MacOS-Intel` and `MacOS-Apple-Silicon`; standalone app ZIPs are not staged. Intel Mac FFmpeg is built from pinned source; the corresponding source archives are included.

## Tags and release files

New version tags also run the matrix. The workflow uploads Actions artifacts only; it has read-only repository permission and cannot create or overwrite releases. Maintainers can inspect the artifacts and their source-commit records before attaching them to a GitHub release. Do not move an existing release tag to add packaging changes to an older release. Artifacts from the packaging PR are test builds until merged and released.

No signing-in, browser profiles, cookies, user preferences or downloaded media are used in CI. Windows and macOS packages retain the project's existing unsigned/ad-hoc signing status; this workflow does not provide notarization or a paid signing identity.

## Platform smoke checks

Every job executes its pinned media tools before bundling. Windows extracts setup into a disposable portable destination and checks the executable and marker. Linux starts the desktop app under Xvfb with disposable configuration/cache directories. macOS verifies signatures, signed runtimes and the disk image checksum. These checks do not replace manual account, playback or download testing on each operating system.

Local script checks: `npm run test:packaging`, `bash -n scripts/package-linux.sh`, and `bash -n tools/installer/make_installer.sh`. Existing frontend and Rust checks remain in **Shared frontend checks**.

Runner labels follow [GitHub’s hosted-runner reference](https://docs.github.com/en/actions/reference/runners/github-hosted-runners). Linux bundles use the runtime dependencies documented by [Tauri](https://v2.tauri.app/start/prerequisites/).
