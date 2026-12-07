import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  rmSync,
  existsSync,
  readdirSync,
  mkdirSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { WorkerClient } from "./worker-client.mjs";
const executable = resolve(
  "src-tauri/target/debug",
  process.platform === "win32"
    ? "caption-finder-worker.exe"
    : "caption-finder-worker",
);
test(
  "real Rust worker handles concurrent RPC, validates requests and fresh session callbacks",
  { timeout: 60_000 },
  async () => {
    assert.ok(
      existsSync(executable),
      "Run npm run build:worker before npm run test:electron",
    );
    const data = mkdtempSync(join(tmpdir(), "caption-finder-worker-test-"));
    let snapshots = 0;
    const client = new WorkerClient(executable, {
      data,
      media: join(data, "media"),
      snapshot: async () => {
        snapshots++;
        throw new Error("fixture: signed out");
      },
      confirm: async () => "cancel",
    });
    try {
      const [settings, jobs, origin] = await Promise.all([
        client.call("get_settings"),
        client.call("jobs"),
        client.call("player_origin"),
      ]);
      assert.deepEqual(jobs, []);
      assert.equal(settings.browser, "");
      assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
      assert.equal(
        await client.call("normalize_url", {
          url: "https://youtu.be/I2xDZlpInik",
        }),
        "https://www.youtube.com/watch?v=I2xDZlpInik",
      );
      await assert.rejects(
        client.call("normalize_url", { url: "https://evil.test" }),
        /YouTube/,
      );
      await assert.rejects(client.call("unknown"), /Unsupported/);
      await assert.rejects(
        client.call("caption_track", {
          url: "https://youtu.be/I2xDZlpInik",
          language: "../",
        }),
        /language/,
      );
      assert.deepEqual(
        await client.call("list_presets", { kind: "videos" }),
        [],
      );
      const file = await client.call("save_preset", {
        kind: "channels",
        name: "Fixture",
        channels: [{ source: "@TED", name: "TED" }],
      });
      const presets = await client.call("list_presets", { kind: "channels" });
      assert.equal(presets.length, 1);
      assert.equal(presets[0].name, "Fixture");
      assert.equal(presets[0].file, file);
      assert.deepEqual(
        await client.call("list_presets", { kind: "videos" }),
        [],
      );
      await assert.rejects(
        client.call("preset_path", { file: "../settings.json" }),
      );
      const preview = join(
        data,
        "Cache",
        "previews",
        "I2xDZlpInik_1000_2000.mp4",
      );
      mkdirSync(join(data, "Cache", "previews"), { recursive: true });
      writeFileSync(preview, "cached fixture");
      assert.equal(
        await client.call("make_preview", {
          id: "I2xDZlpInik",
          start: 1,
          end: 2,
        }),
        preview,
      );
      await assert.rejects(
        client.call("make_preview", { id: "../invalid", start: 1, end: 2 }),
        /video id/,
      );
      await client.call("save_settings", {
        settings: { ...settings, browser: "app", destination: data },
      });
      for (let i = 0; i < 2; i++)
        await assert.rejects(
          client.call("analyze", { url: "https://youtu.be/I2xDZlpInik" }),
          /Connect YouTube/,
        );
      assert.equal(snapshots, 2);
      assert.deepEqual(readdirSync(join(data, "Cache/sessions")), []);
      assert.deepEqual(await client.call("jobs"), []);
      assert.equal((await client.call("get_settings")).browser, "app");
    } finally {
      await client.stop();
      rmSync(data, { recursive: true, force: true });
    }
  },
);
