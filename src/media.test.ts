import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Media, parseProbe, readTextHead, type Exec } from "./media.js";

let folder: string;
beforeEach(async () => { folder = await mkdtemp(join(tmpdir(), "file-preview-media-")); });
afterEach(async () => { await rm(folder, { recursive: true, force: true }); });

/** A machine with the named tools; ffmpeg and ImageMagick write their output file. */
function machine(tools: readonly string[]): { exec: Exec; calls: string[][] } {
  const calls: string[][] = [];
  const exec: Exec = async (command, args) => {
    calls.push([command, ...args]);
    if (!tools.includes(command)) throw new Error(`${command}: not found`);
    if (args[0] === "-version") return "";
    const out = args.at(-1) ?? "";
    await writeFile(out.replace(/^WEBP:/u, ""), "webp");
    return "";
  };
  return { exec, calls };
}

describe("stills", () => {
  it("make a video's cover with ffmpeg, naming the demuxer and allowing local files only, and keep it for that version", async () => {
    const clip = join(folder, "clip.mp4");
    await writeFile(clip, "video");
    const { exec, calls } = machine(["ffmpeg", "ffprobe"]);
    const media = new Media(exec, join(folder, "cache"));

    const first = await media.still(clip, "video");
    const second = await media.still(clip, "video");

    expect(second).toBe(first);
    const made = calls.filter((call) => call[0] === "ffmpeg" && call[1] !== "-version");
    expect(made).toHaveLength(1);
    expect(made[0]).toEqual(expect.arrayContaining(["-protocol_whitelist", "file", "-f", "mov", "-i", clip, "libwebp"]));
  });

  it("make a photo's thumbnail with ImageMagick naming its coder, or say why this machine cannot", async () => {
    const photo = join(folder, "shot.heic");
    await writeFile(photo, "heic");
    const withMagick = machine(["magick"]);
    await new Media(withMagick.exec, join(folder, "a")).still(photo, "image");
    expect(withMagick.calls.find((call) => call[0] === "magick" && call[1] !== "-version")?.[1]).toBe(`HEIC:${photo}[0]`);

    await expect(new Media(machine([]).exec, join(folder, "b")).still(photo, "image")).rejects.toThrow(/neither ImageMagick nor ffmpeg/u);
    await expect(new Media(machine([]).exec, join(folder, "c")).still(join(folder, "missing.mp4"), "video")).rejects.toThrow();
  });
});

describe("facts", () => {
  it("are read from ffprobe's JSON, and nothing is made up where it says nothing", () => {
    expect(parseProbe(JSON.stringify({ streams: [{ codec_type: "audio" }, { codec_type: "video", width: 1920, height: 1080 }], format: { duration: "83.4" } }))).toEqual({ width: 1920, height: 1080, durationS: 83.4 });
    expect(parseProbe(JSON.stringify({ format: { duration: "N/A" } }))).toEqual({});
    expect(parseProbe("not json")).toEqual({});
  });
});

describe("the start of a text file", () => {
  it("is the whole file when it is short, and says so", async () => {
    const path = join(folder, "a.txt");
    await writeFile(path, "héllo\n");
    expect(await readTextHead(path)).toEqual({ text: "héllo\n", truncated: false });
  });

  it("is cut at a whole character and marked as the start", async () => {
    const path = join(folder, "b.txt");
    await writeFile(path, "ab€cd");
    expect(await readTextHead(path, 3)).toEqual({ text: "ab", truncated: true });
  });

  it("stays under the bus's limit even when escaping doubles it, and refuses a binary file", async () => {
    const quotes = join(folder, "q.txt");
    await writeFile(quotes, "\"".repeat(32 * 1024));
    const head = await readTextHead(quotes);
    expect(Buffer.byteLength(JSON.stringify(head.text))).toBeLessThanOrEqual(60 * 1024);
    expect(head.truncated).toBe(true);

    const binary = join(folder, "c.bin");
    await writeFile(binary, Buffer.from([0x50, 0x4b, 0x00, 0x01]));
    await expect(readTextHead(binary)).rejects.toThrow(/not text/u);
  });
});
