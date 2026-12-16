export function pathForFileManager(path, platform = process.platform) {
  if (platform !== "win32") return path;

  // Rust canonicalize returns extended-length paths on Windows. Explorer
  // expects ordinary drive-letter or UNC paths when selecting a file.
  return path
    .replace(/^\\\\\?\\UNC\\/i, "\\\\")
    .replace(/^\\\\\?\\(?=[a-z]:\\)/i, "");
}
