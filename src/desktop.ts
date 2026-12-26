import {
  convertFileSrc,
  invoke as tauriInvoke,
  isTauri,
} from "@tauri-apps/api/core";
import { listen as tauriListen } from "@tauri-apps/api/event";
interface DesktopBridge {
  invoke<T>(command: string, args?: Record<string, unknown>): Promise<T>;
  onJob(callback: (payload: unknown) => void): () => void;
}
declare global {
  interface Window {
    captionDesktop?: DesktopBridge;
  }
}
export const isDesktop = () => Boolean(window.captionDesktop) || isTauri();
export function previewURL(path: string): string {
  return window.captionDesktop ? path : convertFileSrc(path);
}
export function invoke<T = unknown>(
  command: string,
  args?: Record<string, unknown>,
): Promise<T> {
  return window.captionDesktop
    ? window.captionDesktop.invoke<T>(command, args)
    : tauriInvoke<T>(command, args);
}
export function listen<T>(
  event: string,
  callback: (event: { payload: T }) => void,
): Promise<() => void> {
  if (!window.captionDesktop) return tauriListen<T>(event, callback);
  if (event !== "job")
    return Promise.reject(new Error("Unsupported desktop event"));
  return Promise.resolve(
    window.captionDesktop.onJob((payload) =>
      callback({ payload: payload as T }),
    ),
  );
}
