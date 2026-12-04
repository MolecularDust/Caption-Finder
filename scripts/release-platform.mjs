export function releasePlatform(platform, arch) {
  const os = { win32: "Windows", darwin: "MacOS", linux: "Linux" }[platform];
  const cpu = { x64: "x64", x86_64: "x64", arm64: "arm64", aarch64: "arm64" }[
    arch
  ];
  if (!os || !cpu)
    throw Error(`Unsupported desktop platform: ${platform}/${arch}`);
  if (platform === "darwin")
    return `${os}-${cpu === "x64" ? "Intel" : "Apple-Silicon"}`;
  return `${os}_${cpu}`;
}
export function artifactName(platform, arch, version) {
  if (!/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(version))
    throw Error("Invalid release version");
  const label = releasePlatform(platform, arch);
  if (platform === "win32")
    return `Caption-Finder-Setup_${version}_${label}.exe`;
  if (platform === "darwin")
    return `Caption-Finder-Installer_${version}_${label}.dmg`;
  return `Caption-Finder_${version}_${label}.tar.gz`;
}
