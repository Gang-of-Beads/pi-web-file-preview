import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, open, readdir, rename, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extensionOf } from "./fileKinds.js";

/**
 * What the extension makes of a file besides the file itself: a WebP still (a photo's thumbnail, a
 * video's cover) and its facts (pixels, duration). Made with this machine's own ffmpeg and
 * ImageMagick when it has them; a machine without them shows the file without a still, never a
 * placeholder pretending to load.
 *
 * Every tool is told which decoder the file's extension names and may open local files only, so an
 * `.mp4` that is really a playlist never makes ffmpeg reach for other files or the network.
 */

export type Exec = (command: string, args: readonly string[], timeoutMs: number) => Promise<string>;

/** Runs a command and answers its stdout; rejects with its stderr's first line when it fails. */
export const runCommand: Exec = (command, args, timeoutMs) => new Promise((resolve, reject) => {
  execFile(command, [...args], { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, encoding: "utf8" }, (error, stdout, stderr) => {
    if (error === null) { resolve(stdout); return; }
    const said = stderr.split("\n").find((line) => line.trim() !== "")?.trim();
    reject(new Error(said ?? error.message));
  });
});

const STILL_SIDE = 640;
const TOOL_TIMEOUT_MS = 15_000;
const MAX_CACHED_STILLS = 400;

const VIDEO_DEMUXERS: Readonly<Record<string, string>> = {
  mp4: "mov", m4v: "mov", mov: "mov", "3gp": "mov",
  mkv: "matroska", webm: "matroska", ogv: "ogg", avi: "avi", flv: "flv", wmv: "asf", mpg: "mpeg", mpeg: "mpeg", ts: "mpegts",
};
const AUDIO_DEMUXERS: Readonly<Record<string, string>> = { mp3: "mp3", m4a: "mov", aac: "aac", flac: "flac", ogg: "ogg", oga: "ogg", wav: "wav" };
/** ImageMagick's coder for each photo type it is asked to read. */
const IMAGE_CODERS: Readonly<Record<string, string>> = {
  png: "PNG", jpg: "JPEG", jpeg: "JPEG", gif: "GIF", webp: "WEBP", avif: "AVIF", bmp: "BMP", heic: "HEIC", heif: "HEIC", tif: "TIFF", tiff: "TIFF",
};
const FFMPEG_IMAGE = ["-f", "image2", "-pattern_type", "none"];

export interface MediaFacts {
  readonly width?: number;
  readonly height?: number;
  readonly durationS?: number;
}

interface Tools {
  readonly ffmpeg: boolean;
  readonly ffprobe: boolean;
  /** `magick`, or `convert` on an ImageMagick 6 machine. */
  readonly magick?: string;
}

export class Media {
  private tools: Promise<Tools> | undefined;
  private readonly facts = new Map<string, Promise<MediaFacts>>();

  constructor(private readonly exec: Exec = runCommand, private readonly cacheDir: string = join(tmpdir(), "pi-web-file-preview")) {}

  private found(): Promise<Tools> {
    this.tools ??= (async () => {
      const has = (command: string, args: readonly string[]): Promise<boolean> => this.exec(command, args, 5_000).then(() => true, () => false);
      const [ffmpeg, ffprobe, magick, convert] = await Promise.all([has("ffmpeg", ["-version"]), has("ffprobe", ["-version"]), has("magick", ["-version"]), has("convert", ["-version"])]);
      return { ffmpeg, ffprobe, ...(magick ? { magick: "magick" } : convert ? { magick: "convert" } : {}) };
    })();
    return this.tools;
  }

  /**
   * A WebP still of the file, at most 640 pixels a side: the path of a cached copy made for this
   * version of the file. Rejects with why when this machine cannot make one.
   */
  async still(path: string, kind: "image" | "video"): Promise<string> {
    const stats = await stat(path);
    const out = join(this.cacheDir, `${createHash("sha256").update(`${path}\0${String(stats.size)}\0${String(stats.mtimeMs)}`).digest("hex").slice(0, 32)}.webp`);
    if (await exists(out)) return out;
    await mkdir(this.cacheDir, { recursive: true, mode: 0o700 });
    const partial = `${out}.${String(process.pid)}.${String(Date.now())}.part.webp`;
    try {
      await (kind === "video" ? this.videoStill(path, partial) : this.imageStill(path, partial));
      await rename(partial, out);
    } finally {
      await rm(partial, { force: true });
    }
    void this.trim();
    return out;
  }

  private async videoStill(path: string, out: string): Promise<void> {
    const tools = await this.found();
    if (!tools.ffmpeg) throw new Error("this machine has no ffmpeg to make a cover");
    const demuxer = VIDEO_DEMUXERS[extensionOf(path)];
    const input = [...(demuxer === undefined ? [] : ["-f", demuxer]), "-i", path];
    const encode = ["-frames:v", "1", "-vf", `scale='min(${String(STILL_SIDE)},iw)':'min(${String(STILL_SIDE)},ih)':force_original_aspect_ratio=decrease`, "-c:v", "libwebp", "-quality", "72", "-y", out];
    const base = ["-nostdin", "-hide_banner", "-loglevel", "error", "-protocol_whitelist", "file"];
    // A second in, past a black first frame; a clip shorter than that gets its first frame.
    try {
      await this.exec("ffmpeg", [...base, "-ss", "1", ...input, ...encode], TOOL_TIMEOUT_MS);
      if (await exists(out)) return;
    } catch { /* tried again from the start */ }
    await this.exec("ffmpeg", [...base, ...input, ...encode], TOOL_TIMEOUT_MS);
    if (!(await exists(out))) throw new Error("ffmpeg made no cover of this video");
  }

  private async imageStill(path: string, out: string): Promise<void> {
    const tools = await this.found();
    const coder = IMAGE_CODERS[extensionOf(path)];
    if (tools.magick !== undefined && coder !== undefined) {
      await this.exec(tools.magick, [`${coder}:${path}[0]`, "-auto-orient", "-thumbnail", `${String(STILL_SIDE)}x${String(STILL_SIDE)}>`, "-quality", "72", `WEBP:${out}`], TOOL_TIMEOUT_MS);
      return;
    }
    if (!tools.ffmpeg) throw new Error("this machine has neither ImageMagick nor ffmpeg to make a thumbnail");
    await this.exec("ffmpeg", ["-nostdin", "-hide_banner", "-loglevel", "error", "-protocol_whitelist", "file", ...FFMPEG_IMAGE, "-i", path, "-frames:v", "1", "-vf", `scale='min(${String(STILL_SIDE)},iw)':'min(${String(STILL_SIDE)},ih)':force_original_aspect_ratio=decrease`, "-c:v", "libwebp", "-quality", "72", "-y", out], TOOL_TIMEOUT_MS);
  }

  /** Pixels and duration where ffprobe can read them; nothing where it cannot, which is no error. */
  probe(path: string, size: number, mtimeMs: number, kind: "image" | "video" | "audio"): Promise<MediaFacts> {
    const key = `${path}\0${String(size)}\0${String(mtimeMs)}`;
    let facts = this.facts.get(key);
    if (facts === undefined) {
      facts = this.readFacts(path, kind).catch(() => ({}));
      this.facts.set(key, facts);
      if (this.facts.size > 500) this.facts.delete(this.facts.keys().next().value ?? key);
    }
    return facts;
  }

  private async readFacts(path: string, kind: "image" | "video" | "audio"): Promise<MediaFacts> {
    if (!(await this.found()).ffprobe) return {};
    const extension = extensionOf(path);
    const demuxer = kind === "image" ? FFMPEG_IMAGE : (() => { const name = (kind === "video" ? VIDEO_DEMUXERS : AUDIO_DEMUXERS)[extension]; return name === undefined ? [] : ["-f", name]; })();
    const json = await this.exec("ffprobe", ["-v", "error", "-protocol_whitelist", "file", ...demuxer, "-show_entries", "format=duration:stream=width,height,codec_type", "-of", "json", path], TOOL_TIMEOUT_MS);
    return parseProbe(json);
  }

  /** Keep the cache bounded: the oldest stills go first. */
  private async trim(): Promise<void> {
    try {
      const names = (await readdir(this.cacheDir)).filter((name) => name.endsWith(".webp") && !name.includes(".part."));
      if (names.length <= MAX_CACHED_STILLS) return;
      const aged = await Promise.all(names.map(async (name) => ({ name, at: (await stat(join(this.cacheDir, name))).mtimeMs })));
      aged.sort((left, right) => left.at - right.at);
      await Promise.all(aged.slice(0, aged.length - MAX_CACHED_STILLS).map(({ name }) => rm(join(this.cacheDir, name), { force: true })));
    } catch { /* a cache that cannot be trimmed now is trimmed on the next still */ }
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    return (await stat(path)).size > 0;
  } catch {
    return false;
  }
}

/** ffprobe's JSON as facts: the first video stream's pixels, the container's duration. */
export function parseProbe(json: string): MediaFacts {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return {};
  }
  if (typeof value !== "object" || value === null) return {};
  const streams: unknown = Reflect.get(value, "streams");
  const format: unknown = Reflect.get(value, "format");
  const visual = Array.isArray(streams)
    ? streams.find((stream: unknown) => typeof stream === "object" && stream !== null && Reflect.get(stream, "codec_type") === "video")
    : undefined;
  const number = (owner: unknown, key: string): number | undefined => {
    if (typeof owner !== "object" || owner === null) return undefined;
    const field: unknown = Reflect.get(owner, key);
    const parsed = typeof field === "string" ? Number(field) : field;
    return typeof parsed === "number" && Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
  };
  const width = number(visual, "width");
  const height = number(visual, "height");
  const durationS = number(format, "duration");
  return {
    ...(width === undefined || height === undefined ? {} : { width, height }),
    ...(durationS === undefined ? {} : { durationS }),
  };
}

/** At most this many bytes of text are read: what is sent must stay under the bus's 64 KiB a value. */
export const TEXT_READ_BYTES = 32 * 1024;
const MAX_TEXT_JSON_BYTES = 60 * 1024;

export interface TextHead {
  readonly text: string;
  /** The file goes on past what was read. */
  readonly truncated: boolean;
}

/** The start of a text file, cut at a whole character; rejects a file that looks binary. */
export async function readTextHead(path: string, bytes: number = TEXT_READ_BYTES): Promise<TextHead> {
  const file = await open(path, "r");
  try {
    const size = (await file.stat()).size;
    const buffer = Buffer.alloc(Math.min(bytes, size));
    const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
    const read = buffer.subarray(0, bytesRead);
    if (read.subarray(0, 8192).includes(0)) throw new Error("the file is not text");
    let truncated = size > bytesRead;
    let text = new TextDecoder("utf-8").decode(read);
    // A character cut by the byte limit decodes as U+FFFD at the very end.
    if (truncated) text = text.replace(/\uFFFD+$/u, "");
    // Escaping can grow the JSON past the bus's limit (a file of quotes, of control characters).
    while (Buffer.byteLength(JSON.stringify(text)) > MAX_TEXT_JSON_BYTES) {
      text = text.slice(0, Math.floor(text.length * 0.8));
      truncated = true;
    }
    return { text, truncated };
  } finally {
    await file.close();
  }
}
