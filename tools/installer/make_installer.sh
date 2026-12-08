#!/bin/bash
# Makes the installer disk image for Caption Finder:
#
#     tools/installer/make_installer.sh [path/to/Caption Finder.app]
#
# Output: src-tauri/target/release/bundle/installer/Caption-Finder-Installer.dmg
#
# The app is signed ad hoc and not notarized (that takes a paid Apple Developer ID), so macOS blocks an app that was
# downloaded. An app put in place by Installer is not marked "downloaded from the internet", so the way round is an
# installer package that puts the app in /Applications and opens it. The package itself is unsigned and is blocked
# once; the disk image around it shows how to let it through: its window has the steps, the package, and a blue tile
# that opens the Privacy & Security page of System Settings, where "Open Anyway" is.
#
# The window's picture comes from tools/installer/render_dmg_background.swift and its text from
# tools/installer/pkg/text/en.json (the d_* keys; the installer's own pages come from the same file). The Finder layout and Settings alias are generated directly without UI automation, including on CI.
set -euo pipefail
cd "$(dirname "$0")/../.."

APP="${1:-src-tauri/target/release/bundle/macos/Caption Finder.app}"
BOX=tools/installer/assets/classic-package.png
[ -f "$BOX" ] || { echo "Missing pinned classic yellow package icon: $BOX" >&2; exit 1; }
[ -d "$APP" ] || { echo "No app at $APP. Build it first (npm run package:app)." >&2; exit 1; }
codesign --verify --deep --strict "$APP" || { echo "The app's signature is not valid." >&2; exit 1; }
EXECUTABLE="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$APP/Contents/Info.plist")"
ARCHITECTURES="$(lipo -archs "$APP/Contents/MacOS/$EXECUTABLE")"
case "$ARCHITECTURES" in
    arm64) ARCH_NAME="Apple silicon" ;;
    x86_64) ARCH_NAME="Intel" ;;
    *) echo "Expected a native Apple silicon or Intel app, got: $ARCHITECTURES" >&2; exit 1 ;;
esac
MIN_OS="$(/usr/libexec/PlistBuddy -c 'Print :LSMinimumSystemVersion' "$APP/Contents/Info.plist")"
[[ "$MIN_OS" =~ ^[0-9]+\.[0-9]+(\.[0-9]+)?$ ]] || { echo "Invalid minimum macOS version" >&2; exit 1; }
VERSION="$(python3 -c 'import json; print(json.load(open("package.json"))["version"])')"
HERE=tools/installer
OUT=src-tauri/target/release/bundle/installer
VOLUME="Install Caption Finder"
PKG="$VOLUME.pkg"
SHORTCUT="Open System Settings"

if [ -e "/Volumes/$VOLUME" ]; then
    echo "Eject the disk named \"$VOLUME\" first (Finder sidebar), then run this again." >&2
    exit 1
fi

WORK="$(mktemp -d)"
MOUNT=""
cleanup() {
    [ -n "$MOUNT" ] && hdiutil detach "$MOUNT" -quiet -force 2>/dev/null || true
    rm -rf "$WORK"
}
trap cleanup EXIT

# --- The installer package -------------------------------------------------------------------------------------------
mkdir "$WORK/root"
# ditto keeps the app's signature and attributes intact (cp -R can break the signature).
ditto "$APP" "$WORK/root/Caption Finder.app"
# Not relocatable: otherwise Installer would update a copy of the app it finds somewhere else (a build folder, say)
# instead of the one in /Applications.
pkgbuild --analyze --root "$WORK/root" "$WORK/components.plist" >/dev/null
python3 - "$WORK/components.plist" <<'PY'
import plistlib, sys
p = sys.argv[1]
components = plistlib.load(open(p, "rb"))
for c in components:
    c["BundleIsRelocatable"] = False
    c["BundleOverwriteAction"] = "upgrade"
    if c.get("RootRelativeBundlePath") == "Caption Finder.app":
        # Tauri -> Electron changes the identifier. Without this, PackageKit installs
        # another copy in a .localized folder and leaves the old app at our launch path.
        # preinstall accepts only our two known identities at this exact destination.
        c["BundleHasStrictIdentifier"] = False
plistlib.dump(components, open(p, "wb"))
PY
pkgbuild --root "$WORK/root" --component-plist "$WORK/components.plist" --install-location /Applications \
         --identifier local.mike.CaptionFinder --version "$VERSION" --ownership recommended \
         --scripts "$HERE/pkg/scripts" "$WORK/Caption-Finder-component.pkg" >/dev/null
mkdir "$WORK/resources"
python3 "$HERE/pkg/make_pages.py" "$WORK/resources" "$MIN_OS" "$ARCH_NAME"
sed -e "s/@VERSION@/$VERSION/" -e "s/@ARCHITECTURES@/$ARCHITECTURES/" -e "s/@MIN_OS@/$MIN_OS/" \
    "$HERE/pkg/distribution.xml" > "$WORK/distribution.xml"
productbuild --distribution "$WORK/distribution.xml" --resources "$WORK/resources" \
             --package-path "$WORK" "$WORK/Caption-Finder.pkg" >/dev/null

# --- The guided disk image, including on runners without Finder automation permission ---
PYTHON=.tools/installer-python/bin/python
if [ ! -x "$PYTHON" ]; then python3 -m venv .tools/installer-python; fi
"$PYTHON" -m pip install --disable-pip-version-check -r "$HERE/requirements.txt"
swiftc -O "$HERE/render_dmg_background.swift" -o "$WORK/render_bg"
swiftc -O "$HERE/render_dmg_icons.swift" -o "$WORK/render_icons"
swiftc -O "$HERE/create_settings_alias.swift" -o "$WORK/create_alias"
ICON_SIZE=112
JSON="$HERE/pkg/text/en.json"
TILE="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["d_tile"])' "$JSON")"
mkdir -p "$WORK/stage/.background"
"$WORK/render_bg" "$WORK/bg.png" 1 "$JSON" "$WORK/layout.sh" 0
"$WORK/render_bg" "$WORK/bg@2x.png" 2 "$JSON" "$WORK/layout.sh" 0
tiffutil -cathidpicheck "$WORK/bg.png" "$WORK/bg@2x.png" -out "$WORK/stage/.background/steps.tiff" 2>/dev/null
. "$WORK/layout.sh"
cp "$WORK/Caption-Finder.pkg" "$WORK/stage/$PKG"
"$WORK/create_alias" "$WORK/stage/$SHORTCUT"
"$WORK/render_icons" "$WORK/stage/$SHORTCUT" "$ICON_SIZE" "$TILE"
"$WORK/render_icons" "$WORK/stage/$PKG" --from "$BOX"
mkdir -p "$OUT"
DMG="$OUT/Caption-Finder-Installer.dmg"
rm -f "$DMG"
"$PYTHON" "$HERE/build_dmg.py" "$DMG" "$VOLUME" "$WORK/stage/$PKG" "$WORK/stage/$SHORTCUT" \
  "$WORK/stage/.background/steps.tiff" "$H" "$PKG_X" "$PKG_Y" "$TILE_X" "$TILE_Y"
hdiutil verify "$DMG" >/dev/null
echo "Ready to share: $(pwd)/$DMG ($(du -h "$DMG" | cut -f1))"
