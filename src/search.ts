import type { Video } from "./domain";
import {
  findSubtitleMatches,
  matchLine,
  type CaptionTrack,
  type Match,
} from "./subtitles";

export type ChannelEntry = {
  id: string;
  title?: string;
  duration?: number;
  /** which of the searched channels the video came from */
  source?: string;
};
export type SearchResult = {
  /** position in the channel's newest-first list */
  order: number;
  video: Video;
  /** the channel (as it was entered) this result came from */
  source?: string;
  track: CaptionTrack;
  matches: Match[];
  /** caption text around the first match */
  line: string;
};
export type SearchEnd = "limit" | "exhausted" | "cap" | "cancelled" | "blocked";
export type SearchDeps = {
  list(from: number, count: number): Promise<ChannelEntry[]>;
  captions(id: string): Promise<{ video: Video; track: CaptionTrack }>;
};
export type SearchOptions = {
  limit: number;
  batch: number;
  cap: number;
  concurrency: number;
  signal: AbortSignal;
  onResult(result: SearchResult): void;
  onProgress(scanned: number, found: number): void;
  /** how many leading videos, in channel order, are fully processed: no earlier result can still appear */
  onSettled?(upTo: number): void;
  /** base pause after YouTube rate-limits a request; grows with each retry */
  backoffMs?: number;
};
export type SearchOutcome = {
  scanned: number;
  found: number;
  reason: SearchEnd;
  error?: string;
};

// Messages from the backend's safe_error. Rate limiting is retried after a pause;
// unreadable cookies stop the search; other request failures stop it when repeated.
const rateLimited = /rate-limited/i;
const cookieProblem =
  /cookies are unavailable|cookie database|imported cookies file|app session|no signed-in youtube cookies|could not read the app's youtube session|macOS is blocking/i;
// These are expected exclusions, rather than a failure to search a video's captions.
const unusableVideo =
  /^(?:No (?:uploaded|original automatic|supplied or original automatic) captions in this language\.|Choose a finished video with a finite duration\.|That video is unavailable\.)/i;
const FAILURES_IN_A_ROW = 3;
const RATE_LIMIT_ATTEMPTS = 4;

/**
 * Walks a channel newest-first and collects videos whose captions contain the
 * phrase, stopping at the limit. One unusable video never ends the search;
 * rate limiting, unreadable cookies, or repeated request failures do.
 */
export async function searchChannel(
  deps: SearchDeps,
  phrase: string,
  options: SearchOptions,
): Promise<SearchOutcome> {
  const { limit, batch, cap, concurrency, signal } = options;
  const backoff = options.backoffMs ?? 15000;
  let pausedUntil = 0;
  const sleep = (ms: number) =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, ms);
      signal.addEventListener(
        "abort",
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true },
      );
    });
  // One shared pause, so every worker backs off together when YouTube says slow down.
  const captions = async (id: string) => {
    for (let attempt = 1; ; attempt++) {
      const wait = pausedUntil - Date.now();
      if (wait > 0) await sleep(wait);
      try {
        return await deps.captions(id);
      } catch (e) {
        if (!rateLimited.test(String(e)) || attempt >= RATE_LIMIT_ATTEMPTS)
          throw e;
        pausedUntil = Date.now() + backoff * attempt;
      }
    }
  };
  const finished = new Set<number>();
  let settled = 0;
  let scanned = 0,
    found = 0,
    failureRun = 0,
    readable = 0,
    lastFailure: string | undefined,
    error: string | undefined,
    reason: SearchEnd = "cap";
  for (let from = 1; from <= cap; from += batch) {
    if (signal.aborted) return { scanned, found, reason: "cancelled" };
    const entries = await deps.list(from, Math.min(batch, cap - from + 1));
    if (signal.aborted) return { scanned, found, reason: "cancelled" };
    if (!entries.length) {
      reason = "exhausted";
      break;
    }
    let next = 0;
    const worker = async () => {
      while (!signal.aborted && !error && found < limit) {
        const index = next++;
        if (index >= entries.length) return;
        try {
          const { video, track } = await captions(entries[index].id);
          if (signal.aborted) return;
          failureRun = 0;
          readable++;
          const matches = findSubtitleMatches(track.cues, phrase);
          if (matches.length && found < limit) {
            found++;
            options.onResult({
              order: from - 1 + index,
              video,
              source: entries[index].source,
              track,
              matches,
              line: matchLine(track.cues, matches[0]),
            });
          }
        } catch (e) {
          if (signal.aborted) return;
          const message = String(e);
          if (rateLimited.test(message) || cookieProblem.test(message))
            error = message;
          else if (unusableVideo.test(message.replace(/^Error:\s*/, "")))
            failureRun = 0;
          else {
            lastFailure = message;
            if (++failureRun >= FAILURES_IN_A_ROW) error = message;
          }
        }
        scanned++;
        finished.add(from - 1 + index);
        while (finished.has(settled)) settled++;
        options.onSettled?.(settled);
        options.onProgress(scanned, found);
      }
    };
    await Promise.all(Array.from({ length: concurrency }, worker));
    if (error) return { scanned, found, reason: "blocked", error };
    if (signal.aborted) return { scanned, found, reason: "cancelled" };
    if (found >= limit) {
      reason = "limit";
      break;
    }
    if (entries.length < batch) {
      reason = "exhausted";
      break;
    }
  }
  // Even a short preset must not report "no matches" when no captions could be read
  // because of a request failure. Videos without a suitable track remain skippable.
  if (!readable && lastFailure)
    return { scanned, found, reason: "blocked", error: lastFailure };
  return { scanned, found, reason };
}
