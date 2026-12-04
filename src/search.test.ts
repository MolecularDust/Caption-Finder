import { describe, expect, it } from "vitest";
import { searchChannel, type SearchDeps, type SearchResult } from "./search";
import { matchLine } from "./subtitles";
import type { Video } from "./domain";

const video = (id: string): Video => ({
  id,
  url: `https://www.youtube.com/watch?v=${id}`,
  title: id,
  channel: "c",
  duration: 100,
  thumbnail: "",
  formats: [],
  subtitles: {},
});
const track = (text: string) => ({
  language: "en",
  kind: "supplied",
  cues: [{ start: 5, end: 8, text }],
});

function deps(
  ids: string[],
  texts: Record<string, string | Error>,
): SearchDeps {
  return {
    list: async (from, count) =>
      ids.slice(from - 1, from - 1 + count).map((id) => ({ id })),
    captions: async (id) => {
      const t = texts[id];
      if (t instanceof Error) throw t;
      return { video: video(id), track: track(t ?? "nothing here") };
    },
  };
}
const run = (d: SearchDeps, phrase: string, limit = 25, batch = 3) => {
  const results: SearchResult[] = [];
  const outcome = searchChannel(d, phrase, {
    limit,
    batch,
    cap: 30,
    concurrency: 2,
    backoffMs: 1,
    signal: new AbortController().signal,
    onResult: (r) => results.push(r),
    onProgress: () => {},
  });
  return { outcome, results };
};

describe("searchChannel", () => {
  const ids = ["a", "b", "c", "d", "e", "f", "g"];
  const texts = { b: "we will visit", d: "we will visit again", f: "we will visit" };

  it("returns matching videos newest first and notes when the channel runs out", async () => {
    const { outcome, results } = run(deps(ids, texts), "we will visit");
    expect(await outcome).toMatchObject({ found: 3, scanned: 7, reason: "exhausted" });
    expect(results.map((r) => r.video.id).sort()).toEqual(["b", "d", "f"]);
    expect(results.find((r) => r.video.id === "d")!.order).toBe(3);
  });

  it("stops at the limit", async () => {
    const { outcome, results } = run(deps(ids, texts), "we will visit", 2);
    expect((await outcome).reason).toBe("limit");
    expect(results).toHaveLength(2);
  });

  it("skips a video that fails and keeps going", async () => {
    const d = deps(ids, { ...texts, a: new Error("No supplied captions") });
    expect(await run(d, "we will visit").outcome).toMatchObject({ found: 3 });
  });

  it("keeps retrying a rate-limited video, then stops if it never clears", async () => {
    const limited = new Error("YouTube rate-limited this request.");
    const d = deps(ids, { ...texts, a: limited });
    const out = await run(d, "we will visit").outcome;
    expect(out.reason).toBe("blocked");
    expect(out.error).toMatch(/rate-limited/);
  });

  it("carries on when a rate limit clears after a pause", async () => {
    const base = deps(ids, texts);
    let failures = 2;
    const d: SearchDeps = {
      ...base,
      captions: async (id) => {
        if (id === "b" && failures-- > 0)
          throw new Error("YouTube rate-limited this request.");
        return base.captions(id);
      },
    };
    expect(await run(d, "we will visit").outcome).toMatchObject({ found: 3, reason: "exhausted" });
  });

  it("stops at once when the browser's cookies can't be read", async () => {
    const d = deps(ids, { ...texts, a: new Error("Browser cookies are unavailable. Check the browser.") });
    expect((await run(d, "we will visit").outcome).reason).toBe("blocked");
  });

  it("stops after several access denials in a row, not one", async () => {
    const denied = new Error("YouTube denied access.");
    expect((await run(deps(ids, { ...texts, c: denied }), "we will visit").outcome).reason).toBe("exhausted");
    const d = deps(ids, { a: denied, b: denied, c: denied });
    expect((await run(d, "we will visit").outcome).reason).toBe("blocked");
  });

  it("reports repeated caption request failures instead of claiming no matches", async () => {
    const failure = new Error(
      "Caption request: Media operation failed. Check connectivity, video availability, and media tool versions.",
    );
    const out = await run(
      deps(ids, Object.fromEntries(ids.map((id) => [id, failure]))),
      "the",
    ).outcome;
    expect(out).toMatchObject({
      found: 0,
      reason: "blocked",
      error: String(failure),
    });
    expect(out.scanned).toBeLessThan(ids.length);
  });

  it("reports a failed request even when a short preset ends before the failure threshold", async () => {
    const failure = new Error(
      "Caption request: The exact requested format is unavailable.",
    );
    expect(await run(deps(["a"], { a: failure }), "the").outcome).toMatchObject(
      {
        found: 0,
        reason: "blocked",
        error: String(failure),
      },
    );
  });

  it("still finds the after an isolated request failure", async () => {
    const d = deps(["a", "b"], {
      a: new Error("Caption request: Media operation failed."),
      b: "The most common word",
    });
    const { outcome, results } = run(d, "the");
    expect(await outcome).toMatchObject({ found: 1, reason: "exhausted" });
    expect(results[0].matches).toHaveLength(1);
  });

  it("skips videos with no suitable captions without treating them as request failures", async () => {
    const d = deps(
      ids,
      Object.fromEntries(
        ids.map((id) => [
          id,
          new Error(
            "No supplied or original automatic captions in this language. Translations are not used.",
          ),
        ]),
      ),
    );
    expect(await run(d, "the").outcome).toMatchObject({
      scanned: ids.length,
      found: 0,
      reason: "exhausted",
    });
  });

  it("stops when the selected app session is not signed in", async () => {
    const failure = new Error(
      "Connect YouTube in Account & Settings first, then select your channel. No signed-in YouTube cookies were found.",
    );
    expect(await run(deps(ids, { a: failure }), "the").outcome).toMatchObject({
      reason: "blocked",
      error: String(failure),
    });
  });

  it("separates searched captions, exclusions and request failures", async () => {
    const d = deps(["a", "b", "c", "d"], {
      a: "the example",
      b: new Error("No supplied or original automatic captions in this language. Translations are not used."),
      c: new Error("Caption request: Media operation failed."),
      d: "unrelated words",
    });
    const out = await run(d, "the").outcome;
    expect(out).toMatchObject({ scanned: 4, found: 1, breakdown: {
      searched: 2, skipped: 1, failed: 1, languages: { en: 2 },
    } });
  });

  it("counts successfully searched non-English tracks even when they have no English match", async () => {
    const d: SearchDeps = {
      list: async () => [{ id: "a" }, { id: "b" }],
      captions: async (id) => ({ video: video(id), track: {
        ...track(id === "a" ? "the example" : "مرحبا بالعالم"), language: id === "a" ? "en" : "ar",
      } }),
    };
    expect(await run(d, "the").outcome).toMatchObject({ scanned: 2, found: 1,
      breakdown: { searched: 2, skipped: 0, failed: 0, languages: { en: 1, ar: 1 } },
    });
  });

  it("does not claim to search an empty caption track", async () => {
    const d: SearchDeps = {
      list: async () => [{ id: "a" }],
      captions: async () => ({ video: video("a"), track: { ...track(""), cues: [] } }),
    };
    expect(await run(d, "the").outcome).toMatchObject({ scanned: 1, found: 0,
      breakdown: { searched: 0, skipped: 1, failed: 0, languages: {} },
    });
  });

  it("asks for a caption language when Auto cannot identify the original", async () => {
    const message = "Choose a caption language in Account & Settings; the original language could not be determined.";
    expect(await run(deps(["a"], { a: new Error(message) }), "the").outcome).toMatchObject({
      reason: "blocked", breakdown: { searched: 0, skipped: 0, failed: 1 },
    });
  });
});

describe("result ordering", () => {
  it("reports a result as settled only once every earlier video is done", async () => {
    const base = deps(["a", "b", "c"], { b: "we will visit" });
    const events: string[] = [];
    const slow: SearchDeps = {
      ...base,
      captions: async (id) => {
        if (id === "a") await new Promise((r) => setTimeout(r, 30));
        return base.captions(id);
      },
    };
    await searchChannel(slow, "we will visit", {
      limit: 25,
      batch: 3,
      cap: 30,
      concurrency: 3,
      backoffMs: 1,
      signal: new AbortController().signal,
      onResult: (r) => events.push(`result:${r.video.id}`),
      onProgress: () => {},
      onSettled: (n) => events.push(`settled:${n}`),
    });
    // b arrives while a is still running, so it cannot yet be treated as the top result.
    const resultAt = events.indexOf("result:b");
    expect(events.slice(0, resultAt + 1).some((e) => e === "settled:2" || e === "settled:3")).toBe(false);
    expect(events[events.length - 1]).toBe("settled:3");
    const numbers = events.filter((e) => e.startsWith("settled:")).map((e) => Number(e.slice(8)));
    expect(numbers).toEqual([...numbers].sort((a, b) => a - b));
  });
});

describe("matchLine", () => {
  it("joins the cues spoken during the match", () => {
    const cues = [
      { start: 0, end: 2, text: "before" },
      { start: 2, end: 4, text: "we will\nvisit" },
      { start: 4, end: 6, text: "after" },
    ];
    expect(matchLine(cues, { start: 2, end: 4, text: "" })).toBe("we will visit");
  });
});

describe("scan size", () => {
  it("never scans more videos than the cap, even when it isn't a multiple of the batch", async () => {
    const ids = Array.from({ length: 40 }, (_, i) => `v${i}`);
    const base = deps(ids, {});
    const asked: number[] = [];
    const outcome = await searchChannel(
      {
        ...base,
        list: async (from, count) => {
          asked.push(count);
          return base.list(from, count);
        },
      },
      "zzz",
      {
        limit: 25,
        batch: 30,
        cap: 50,
        concurrency: 2,
        backoffMs: 1,
        signal: new AbortController().signal,
        onResult: () => {},
        onProgress: () => {},
      },
    );
    expect(asked).toEqual([30, 20]);
    expect(outcome.scanned).toBe(40);
  });
});
