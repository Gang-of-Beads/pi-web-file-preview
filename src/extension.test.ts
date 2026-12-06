import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import filePreview, { resolveAgentPath, shownFilesInEntries } from "./extension.js";
import { CHANNELS, type ShowFileDetails } from "./fileKinds.js";
import { Media } from "./media.js";

type Handler = (data: unknown) => void;

interface FakePi {
  readonly api: ExtensionAPI;
  readonly emitted: { channel: string; data: unknown }[];
  readonly appended: { type: string; data: unknown }[];
  endTurn(): void;
  start(entries?: unknown[]): void;
  show(paths: string[], caption?: string): Promise<{ text: string; details: ShowFileDetails; isError?: boolean }>;
  ask(channel: string, input: unknown): Promise<{ result?: unknown; error?: unknown }>;
}

class FakeMedia extends Media {
  override still(path: string): Promise<string> { return Promise.resolve(`${path}.still.webp`); }
  override probe(): Promise<{ width: number; height: number; durationS: number }> { return Promise.resolve({ width: 640, height: 360, durationS: 0.04 }); }
}

function fakePi(cwd: string): FakePi {
  const listeners = new Map<string, Set<Handler>>();
  const lifecycle = new Map<string, (event: unknown, ctx: unknown) => void>();
  const emitted: { channel: string; data: unknown }[] = [];
  let tool: { execute: (...args: unknown[]) => Promise<{ content: { text: string }[]; details: ShowFileDetails; isError?: boolean }> } | undefined;
  let entries: unknown[] = [];
  const events = {
    emit: (channel: string, data: unknown) => { emitted.push({ channel, data }); for (const handler of listeners.get(channel) ?? []) handler(data); },
    on: (channel: string, handler: Handler) => { const set = listeners.get(channel) ?? new Set(); set.add(handler); listeners.set(channel, set); return () => { set.delete(handler); }; },
  };
  const appended: { type: string; data: unknown }[] = [];
  const api = {
    events,
    on: (name: string, handler: (event: unknown, ctx: unknown) => void) => { lifecycle.set(name, handler); },
    registerTool: (definition: typeof tool) => { tool = definition; },
    registerEntryRenderer: () => undefined,
    appendEntry: (type: string, data: unknown) => { appended.push({ type, data }); },
  } as unknown as ExtensionAPI;
  filePreview(api, { media: new FakeMedia() });
  const ctx = () => ({ cwd, sessionManager: { getEntries: () => entries } });
  return {
    api,
    emitted,
    appended,
    endTurn: () => { lifecycle.get("turn_end")?.({}, ctx()); },
    start: (next = []) => { entries = next; lifecycle.get("session_start")?.({}, ctx()); },
    show: async (paths, caption) => {
      const result = await tool!.execute("call-123456", { paths, ...(caption === undefined ? {} : { caption }) }, undefined, undefined, ctx());
      return { text: result.content[0]?.text ?? "", details: result.details, ...(result.isError === undefined ? {} : { isError: result.isError }) };
    },
    ask: (channel, input) => new Promise((resolve) => {
      const id = `q${String(emitted.length)}`;
      const stop = events.on(`${channel}:response`, (data) => {
        if (typeof data !== "object" || data === null || Reflect.get(data, "id") !== id) return;
        stop();
        resolve(data as { result?: unknown; error?: unknown });
      });
      events.emit(`${channel}:request`, { id, input });
    }),
  };
}

let folder: string;
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "file-preview-ext-"));
  await writeFile(join(folder, "clip.mp4"), "0123456789");
  await writeFile(join(folder, "notes.md"), "# Hi\n");
  await mkdir(join(folder, "out"));
});
afterEach(async () => { await rm(folder, { recursive: true, force: true }); });

describe("show_file", () => {
  it("shows the files it can, says which it cannot and why, and tells the agent in a line per file", async () => {
    const pi = fakePi(folder);
    pi.start();
    const shown = await pi.show(["clip.mp4", "@notes.md", "missing.png", "out"], "Run 3");

    expect(shown.details.files.map((file) => [file.name, file.kind, file.size, file.path, file.caption])).toEqual([
      ["clip.mp4", "video", 10, join(folder, "clip.mp4"), "Run 3"],
      ["notes.md", "text", 5, join(folder, "notes.md"), "Run 3"],
    ]);
    expect(shown.details.refused).toEqual([{ path: "missing.png", reason: "no such file" }, { path: "out", reason: "a folder, not a file" }]);
    expect(shown.text).toContain("- clip.mp4 (video, 10 B)");
    expect(shown.text).toContain("not shown: missing.png: no such file");
    expect(shown.isError).toBeUndefined();
    expect(new Set(shown.details.files.map((file) => file.id)).size).toBe(2);
  });

  it("is an error when it showed nothing", async () => {
    const pi = fakePi(folder);
    pi.start();
    expect((await pi.show(["missing.png"])).isError).toBe(true);
  });

  it("publishes what was shown without the paths", async () => {
    const pi = fakePi(folder);
    pi.start();
    await pi.show(["clip.mp4"]);
    const last = pi.emitted.filter((entry) => entry.channel === CHANNELS.shown).at(-1)?.data;
    expect(last).toEqual([expect.objectContaining({ name: "clip.mp4", kind: "video", size: 10 })]);
    expect(JSON.stringify(last)).not.toContain(folder);
  });
});

describe("the previews row", () => {
  it("is written once the turn ends, one per call, without paths, and never before", async () => {
    const pi = fakePi(folder);
    pi.start();
    await pi.show(["clip.mp4", "missing.png"], "Run 3");
    await pi.show(["notes.md"]);
    expect(pi.appended).toEqual([]);

    pi.endTurn();
    expect(pi.appended.map((entry) => entry.type)).toEqual(["file-preview", "file-preview"]);
    expect(pi.appended[0]?.data).toEqual({ caption: "Run 3", files: [{ id: expect.any(String), name: "clip.mp4", size: 10, modifiedAt: expect.any(String) }] });
    expect(JSON.stringify(pi.appended)).not.toContain(folder);

    pi.endTurn();
    expect(pi.appended).toHaveLength(2);
  });
});

describe("answering the page on the bus", () => {
  it("names the file an id means, or its still, and nothing for an id it did not give out", async () => {
    const pi = fakePi(folder);
    pi.start();
    const [clip] = (await pi.show(["clip.mp4"])).details.files;

    expect(await pi.ask(CHANNELS.file, { id: clip!.id })).toMatchObject({ result: { path: join(folder, "clip.mp4") } });
    expect(await pi.ask(CHANNELS.file, { id: clip!.id, rep: "still" })).toMatchObject({ result: { path: `${join(folder, "clip.mp4")}.still.webp` } });
    expect(await pi.ask(CHANNELS.file, { id: "made-up" })).toMatchObject({ error: "This file was not shown in this session" });
    expect(await pi.ask(CHANNELS.file, { path: "/etc/passwd" })).toMatchObject({ error: "id is required" });
  });

  it("leaves a photo's frame-long duration out of its facts", async () => {
    await writeFile(join(folder, "shot.png"), "png");
    const pi = fakePi(folder);
    pi.start();
    const [shot] = (await pi.show(["shot.png"])).details.files;
    const answer = await pi.ask(CHANNELS.info, { id: shot!.id });
    expect(answer).toMatchObject({ result: { width: 640, height: 360 } });
    expect(answer.result).not.toHaveProperty("durationS");
  });

  it("answers facts and the start of a text file, and says when the file is gone", async () => {
    const pi = fakePi(folder);
    pi.start();
    const [clip, notes] = (await pi.show(["clip.mp4", "notes.md"])).details.files;

    expect(await pi.ask(CHANNELS.info, { id: clip!.id })).toMatchObject({ result: { size: 10, width: 640, height: 360, durationS: 0.04 } });
    expect(await pi.ask(CHANNELS.text, { id: notes!.id })).toMatchObject({ result: { text: "# Hi\n", truncated: false, size: 5 } });
    expect(await pi.ask(CHANNELS.file, { id: notes!.id, rep: "still" })).toMatchObject({ error: "notes.md has no still" });
    await rm(join(folder, "clip.mp4"));
    expect(await pi.ask(CHANNELS.file, { id: clip!.id })).toMatchObject({ error: "clip.mp4: no such file" });
  });

  it("still knows the files a session showed before it started again, from the session's own tool results", async () => {
    const earlier = fakePi(folder);
    earlier.start();
    const { details } = await earlier.show(["clip.mp4"]);
    const entries = [{ type: "message", message: { role: "toolResult", toolName: "show_file", details } }];

    const later = fakePi(folder);
    later.start(entries);
    expect(await later.ask(CHANNELS.file, { id: details.files[0]!.id })).toMatchObject({ result: { path: join(folder, "clip.mp4") } });
  });
});

describe("what a session file says was shown", () => {
  it("is read defensively: a relative path, a wrong shape or another tool's result shows nothing", () => {
    const file = { id: "a", name: "x.png", path: "/tmp/x.png", size: 1, modifiedAt: "2026-01-01T00:00:00.000Z", kind: "video" };
    const entries = [
      { type: "message", message: { role: "toolResult", toolName: "show_file", details: { files: [file, { ...file, id: "b", path: "x.png" }, "junk"] } } },
      { type: "message", message: { role: "toolResult", toolName: "bash", details: { files: [file] } } },
      { type: "custom", data: {} },
    ];
    // The kind is read from the name again.
    expect(shownFilesInEntries(entries)).toEqual([{ ...file, kind: "image" }]);
  });

  it("resolves the agent's paths the way the built-in tools do", () => {
    expect(resolveAgentPath("/repo", "@src/a.ts")).toBe("/repo/src/a.ts");
    expect(resolveAgentPath("/repo", "~/x.png")).toBe(join(homedir(), "x.png"));
    expect(resolveAgentPath("/repo", "/tmp/../tmp/y.mp4")).toBe("/tmp/y.mp4");
  });
});
