import { writeFileSync } from "node:fs";
export async function smoke(main) {
  const result = await main.webContents.executeJavaScript(
    `(async () => ({ bridge: !!window.captionDesktop, nodeExposed: typeof process !== 'undefined', origin: await window.captionDesktop.invoke('player_origin'), settings: await window.captionDesktop.invoke('get_settings'), jobs: await window.captionDesktop.invoke('jobs'), presets: await window.captionDesktop.invoke('list_presets'), text: document.body.innerText.includes('Caption Finder'), denied: await window.captionDesktop.invoke('session_snapshot').then(() => false, () => true) }))()`,
  );
  if (
    !result.bridge ||
    result.nodeExposed ||
    !result.text ||
    !result.denied ||
    !/^http:\/\/127\.0\.0\.1:\d+$/.test(result.origin) ||
    result.jobs.length ||
    result.presets.length
  )
    throw new Error("Desktop smoke check failed");
  console.log(
    "ELECTRON_SMOKE_OK: isolated renderer, preload bridge, settings, player origin, queue, IPC allowlist",
  );
  if (process.env.CAPTION_FINDER_ELECTRON_SCREENSHOT)
    writeFileSync(
      process.env.CAPTION_FINDER_ELECTRON_SCREENSHOT,
      (await main.webContents.capturePage()).toPNG(),
    );
}
