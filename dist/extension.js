// src/extension.ts
import { randomBytes } from "node:crypto";
import { stat as stat2 } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, isAbsolute, resolve } from "node:path";
import { Text } from "@earendil-works/pi-tui";
import { Type } from "typebox";

// src/fileKinds.ts
var IMAGE_INLINE = ["avif", "bmp", "gif", "ico", "jpeg", "jpg", "png", "svg", "webp"];
var IMAGE_STILL_ONLY = ["heic", "heif", "tif", "tiff"];
var VIDEO_INLINE = ["m4v", "mkv", "mov", "mp4", "ogv", "webm"];
var VIDEO_STILL_ONLY = ["avi", "flv", "wmv", "mpg", "mpeg", "3gp"];
var AUDIO_INLINE = ["aac", "flac", "m4a", "mp3", "oga", "ogg", "wav"];
var TEXT = [
  "txt",
  "log",
  "md",
  "markdown",
  "csv",
  "tsv",
  "json",
  "jsonl",
  "ndjson",
  "yaml",
  "yml",
  "toml",
  "xml",
  "ini",
  "conf",
  "cfg",
  "env",
  "ts",
  "tsx",
  "js",
  "jsx",
  "mjs",
  "cjs",
  "py",
  "go",
  "rs",
  "java",
  "kt",
  "swift",
  "c",
  "h",
  "cc",
  "cpp",
  "hpp",
  "cs",
  "rb",
  "php",
  "sh",
  "bash",
  "zsh",
  "fish",
  "sql",
  "css",
  "scss",
  "less",
  "lua",
  "r",
  "dart",
  "vue",
  "svelte",
  "nix",
  "diff",
  "patch",
  "graphql",
  "proto"
];
var TABLE = new Map([
  // SVG and ICO are drawn as they are; a still would cost more than the file.
  ...IMAGE_INLINE.map((extension) => [extension, { kind: "image", inline: true, still: extension !== "svg" && extension !== "ico" }]),
  ...IMAGE_STILL_ONLY.map((extension) => [extension, { kind: "image", inline: false, still: true }]),
  ...VIDEO_INLINE.map((extension) => [extension, { kind: "video", inline: true, still: true }]),
  ...VIDEO_STILL_ONLY.map((extension) => [extension, { kind: "video", inline: false, still: true }]),
  ...AUDIO_INLINE.map((extension) => [extension, { kind: "audio", inline: true, still: false }]),
  ["pdf", { kind: "pdf", inline: true, still: false }],
  ["htm", { kind: "html", inline: true, still: false }],
  ["html", { kind: "html", inline: true, still: false }],
  ...TEXT.map((extension) => [extension, { kind: "text", inline: false, still: false }])
]);
var OTHER = { kind: "other", inline: false, still: false };
function extensionOf(name) {
  const leaf = name.slice(Math.max(name.lastIndexOf("/"), name.lastIndexOf("\\")) + 1);
  const dot = leaf.lastIndexOf(".");
  return dot <= 0 ? "" : leaf.slice(dot + 1).toLowerCase();
}
function fileKindOf(name) {
  return TABLE.get(extensionOf(name)) ?? OTHER;
}
function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return "?";
  if (bytes < 1024) return `${String(bytes)} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value < 10 ? value.toFixed(1) : String(Math.round(value))} ${units[unit] ?? "TB"}`;
}
var CHANNELS = {
  /** resource: `{ id, rep? }` names the file (`original`) or a WebP still of it (`still`). */
  file: "file-preview:file",
  /** request: `{ id }` answers the file's facts now. */
  info: "file-preview:info",
  /** request: `{ id }` answers the start of a text file. */
  text: "file-preview:text",
  /** state: the files shown in this session, newest last, without their paths. */
  shown: "file-preview:shown"
};
var TOOL_NAME = "show_file";
var TEXT_READ_BYTES = 32 * 1024;
var ENTRY_TYPE = "file-preview";

// src/media.ts
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, open, readdir, rename, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
var runCommand = (command, args, timeoutMs) => new Promise((resolve2, reject) => {
  execFile(command, [...args], { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, encoding: "utf8" }, (error, stdout, stderr) => {
    if (error === null) {
      resolve2(stdout);
      return;
    }
    const said = stderr.split("\n").find((line) => line.trim() !== "")?.trim();
    reject(new Error(said ?? error.message));
  });
});
var STILL_SIDE = 640;
var TOOL_TIMEOUT_MS = 15e3;
var MAX_CACHED_STILLS = 400;
var VIDEO_DEMUXERS = {
  mp4: "mov",
  m4v: "mov",
  mov: "mov",
  "3gp": "mov",
  mkv: "matroska",
  webm: "matroska",
  ogv: "ogg",
  avi: "avi",
  flv: "flv",
  wmv: "asf",
  mpg: "mpeg",
  mpeg: "mpeg"
};
var AUDIO_DEMUXERS = { mp3: "mp3", m4a: "mov", aac: "aac", flac: "flac", ogg: "ogg", oga: "ogg", wav: "wav" };
var IMAGE_CODERS = {
  png: "PNG",
  jpg: "JPEG",
  jpeg: "JPEG",
  gif: "GIF",
  webp: "WEBP",
  avif: "AVIF",
  bmp: "BMP",
  heic: "HEIC",
  heif: "HEIC",
  tif: "TIFF",
  tiff: "TIFF"
};
var FFMPEG_IMAGE = ["-f", "image2", "-pattern_type", "none"];
var Media = class {
  constructor(exec = runCommand, cacheDir = join(tmpdir(), "pi-web-file-preview")) {
    this.exec = exec;
    this.cacheDir = cacheDir;
    this.facts = /* @__PURE__ */ new Map();
  }
  found() {
    this.tools ??= (async () => {
      const has = (command, args) => this.exec(command, args, 5e3).then(() => true, () => false);
      const [ffmpeg, ffprobe, magick, convert] = await Promise.all([has("ffmpeg", ["-version"]), has("ffprobe", ["-version"]), has("magick", ["-version"]), has("convert", ["-version"])]);
      return { ffmpeg, ffprobe, ...magick ? { magick: "magick" } : convert ? { magick: "convert" } : {} };
    })();
    return this.tools;
  }
  /**
   * A WebP still of the file, at most 640 pixels a side: the path of a cached copy made for this
   * version of the file. Rejects with why when this machine cannot make one.
   */
  async still(path, kind) {
    const stats = await stat(path);
    const out = join(this.cacheDir, `${createHash("sha256").update(`${path}\0${String(stats.size)}\0${String(stats.mtimeMs)}`).digest("hex").slice(0, 32)}.webp`);
    if (await exists(out)) return out;
    await mkdir(this.cacheDir, { recursive: true, mode: 448 });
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
  async videoStill(path, out) {
    const tools = await this.found();
    if (!tools.ffmpeg) throw new Error("this machine has no ffmpeg to make a cover");
    const demuxer = VIDEO_DEMUXERS[extensionOf(path)];
    const input = [...demuxer === void 0 ? [] : ["-f", demuxer], "-i", path];
    const encode = ["-frames:v", "1", "-vf", `scale='min(${String(STILL_SIDE)},iw)':'min(${String(STILL_SIDE)},ih)':force_original_aspect_ratio=decrease`, "-c:v", "libwebp", "-quality", "72", "-y", out];
    const base = ["-nostdin", "-hide_banner", "-loglevel", "error", "-protocol_whitelist", "file"];
    try {
      await this.exec("ffmpeg", [...base, "-ss", "1", ...input, ...encode], TOOL_TIMEOUT_MS);
      if (await exists(out)) return;
    } catch {
    }
    await this.exec("ffmpeg", [...base, ...input, ...encode], TOOL_TIMEOUT_MS);
    if (!await exists(out)) throw new Error("ffmpeg made no cover of this video");
  }
  async imageStill(path, out) {
    const tools = await this.found();
    const coder = IMAGE_CODERS[extensionOf(path)];
    if (tools.magick !== void 0 && coder !== void 0) {
      await this.exec(tools.magick, [`${coder}:${path}[0]`, "-auto-orient", "-thumbnail", `${String(STILL_SIDE)}x${String(STILL_SIDE)}>`, "-quality", "72", `WEBP:${out}`], TOOL_TIMEOUT_MS);
      return;
    }
    if (!tools.ffmpeg) throw new Error(tools.magick === void 0 ? "this machine has neither ImageMagick nor ffmpeg to make a thumbnail" : `this machine has no ffmpeg, and ImageMagick is not asked to read .${extensionOf(path)} files`);
    await this.exec("ffmpeg", ["-nostdin", "-hide_banner", "-loglevel", "error", "-protocol_whitelist", "file", ...FFMPEG_IMAGE, "-i", path, "-frames:v", "1", "-vf", `scale='min(${String(STILL_SIDE)},iw)':'min(${String(STILL_SIDE)},ih)':force_original_aspect_ratio=decrease`, "-c:v", "libwebp", "-quality", "72", "-y", out], TOOL_TIMEOUT_MS);
  }
  /** Pixels and duration where ffprobe can read them; nothing where it cannot, which is no error. */
  probe(path, size, mtimeMs, kind) {
    const key = `${path}\0${String(size)}\0${String(mtimeMs)}`;
    let facts = this.facts.get(key);
    if (facts === void 0) {
      facts = this.readFacts(path, kind).catch(() => ({}));
      this.facts.set(key, facts);
      if (this.facts.size > 500) this.facts.delete(this.facts.keys().next().value ?? key);
    }
    return facts;
  }
  async readFacts(path, kind) {
    if (!(await this.found()).ffprobe) return {};
    const extension = extensionOf(path);
    const demuxer = kind === "image" ? FFMPEG_IMAGE : (() => {
      const name = (kind === "video" ? VIDEO_DEMUXERS : AUDIO_DEMUXERS)[extension];
      return name === void 0 ? [] : ["-f", name];
    })();
    const json = await this.exec("ffprobe", ["-v", "error", "-protocol_whitelist", "file", ...demuxer, "-show_entries", "format=duration:stream=width,height,codec_type", "-of", "json", path], TOOL_TIMEOUT_MS);
    return parseProbe(json);
  }
  /** Keep the cache bounded: the oldest stills go first. */
  async trim() {
    try {
      const names = (await readdir(this.cacheDir)).filter((name) => name.endsWith(".webp") && !name.includes(".part."));
      if (names.length <= MAX_CACHED_STILLS) return;
      const aged = await Promise.all(names.map(async (name) => ({ name, at: (await stat(join(this.cacheDir, name))).mtimeMs })));
      aged.sort((left, right) => left.at - right.at);
      await Promise.all(aged.slice(0, aged.length - MAX_CACHED_STILLS).map(({ name }) => rm(join(this.cacheDir, name), { force: true })));
    } catch {
    }
  }
};
async function exists(path) {
  try {
    return (await stat(path)).size > 0;
  } catch {
    return false;
  }
}
function parseProbe(json) {
  let value;
  try {
    value = JSON.parse(json);
  } catch {
    return {};
  }
  if (typeof value !== "object" || value === null) return {};
  const streams = Reflect.get(value, "streams");
  const format = Reflect.get(value, "format");
  const visual = Array.isArray(streams) ? streams.find((stream) => typeof stream === "object" && stream !== null && Reflect.get(stream, "codec_type") === "video") : void 0;
  const number = (owner, key) => {
    if (typeof owner !== "object" || owner === null) return void 0;
    const field = Reflect.get(owner, key);
    const parsed = typeof field === "string" ? Number(field) : field;
    return typeof parsed === "number" && Number.isFinite(parsed) && parsed > 0 ? parsed : void 0;
  };
  const width = number(visual, "width");
  const height = number(visual, "height");
  const durationS = number(format, "duration");
  return {
    ...width === void 0 || height === void 0 ? {} : { width, height },
    ...durationS === void 0 ? {} : { durationS }
  };
}
var MAX_TEXT_JSON_BYTES = 60 * 1024;
async function readTextHead(path, bytes = TEXT_READ_BYTES) {
  const file = await open(path, "r");
  try {
    const size = (await file.stat()).size;
    const buffer = Buffer.alloc(Math.min(bytes, size));
    const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
    const read = buffer.subarray(0, bytesRead);
    if (read.subarray(0, 8192).includes(0)) throw new Error("the file is not text");
    let truncated = size > bytesRead;
    let text = new TextDecoder("utf-8").decode(read);
    if (truncated) text = text.replace(/\uFFFD+$/u, "");
    while (Buffer.byteLength(JSON.stringify(text)) > MAX_TEXT_JSON_BYTES) {
      text = text.slice(0, Math.floor(text.length * 0.8));
      truncated = true;
    }
    return { text, truncated };
  } finally {
    await file.close();
  }
}

// src/extension.ts
var MAX_FILES = 12;
var MAX_SHOWN_PUBLISHED = 100;
var parameters = Type.Object({
  paths: Type.Array(Type.String({ description: "A file path, relative to the working directory or absolute" }), { minItems: 1, maxItems: MAX_FILES, description: "The files to show, in order" }),
  caption: Type.Optional(Type.String({ description: "One line for the reader about what they are looking at" }))
});
function resolveAgentPath(cwd, raw) {
  const path = raw.trim().replace(/^@/u, "");
  if (path === "~") return homedir();
  if (path.startsWith("~/")) return resolve(homedir(), path.slice(2));
  return isAbsolute(path) ? resolve(path) : resolve(cwd, path);
}
function errorWords(error) {
  if (typeof error === "object" && error !== null) {
    const code = Reflect.get(error, "code");
    if (code === "ENOENT" || code === "ENOTDIR") return "no such file";
    if (code === "EACCES" || code === "EPERM") return "not readable";
  }
  return error instanceof Error ? error.message : String(error);
}
function record(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value : void 0;
}
function shownFilesOf(details) {
  const files = record(details)?.["files"];
  if (!Array.isArray(files)) return [];
  return files.flatMap((value) => {
    const file = record(value);
    if (file === void 0) return [];
    const { id, name, path, size, modifiedAt, caption } = file;
    if (typeof id !== "string" || typeof name !== "string" || typeof path !== "string" || !isAbsolute(path) || typeof size !== "number" || typeof modifiedAt !== "string") return [];
    return [{ id, name, path, size, modifiedAt, kind: fileKindOf(name).kind, ...typeof caption === "string" ? { caption } : {} }];
  });
}
function shownFilesInEntries(entries) {
  return entries.flatMap((entry) => {
    const message = record(record(entry)?.["message"]);
    if (record(entry)?.["type"] !== "message" || message?.["role"] !== "toolResult" || message["toolName"] !== TOOL_NAME) return [];
    return shownFilesOf(message["details"]);
  });
}
function filePreview(pi, options = {}) {
  const media = options.media ?? new Media();
  const shown = /* @__PURE__ */ new Map();
  let entries;
  let session;
  let pending = [];
  const publish = () => {
    const recent = [...shown.values()].slice(-MAX_SHOWN_PUBLISHED).map(({ path: _path, ...rest }) => rest);
    pi.events.emit(CHANNELS.shown, recent);
  };
  const remember = (files) => {
    for (const file of files) shown.set(file.id, file);
  };
  const rebuild = (ctx) => {
    const manager = ctx.sessionManager;
    entries = () => manager.getEntries();
    shown.clear();
    remember(shownFilesInEntries(entries()));
    publish();
  };
  pi.on("session_start", (_event, ctx) => {
    session = /* @__PURE__ */ new Set();
    pending = [];
    rebuild(ctx);
  });
  pi.on("session_tree", (_event, ctx) => {
    if (session !== void 0) rebuild(ctx);
  });
  pi.on("session_shutdown", () => {
    const closing = session;
    session = void 0;
    entries = void 0;
    pending = [];
    shown.clear();
    closing?.forEach((cancel) => cancel());
    closing?.clear();
  });
  const flush = () => {
    for (const entry of pending) pi.appendEntry(ENTRY_TYPE, entry);
    pending = [];
  };
  pi.on("turn_end", () => {
    flush();
  });
  pi.on("agent_end", () => {
    flush();
  });
  pi.registerEntryRenderer(ENTRY_TYPE, (entry) => {
    const files = Array.isArray(entry.data?.files) ? entry.data.files : [];
    const caption = typeof entry.data?.caption === "string" ? ` \xB7 ${entry.data.caption}` : "";
    return new Text([`Shown in PI WEB${caption}:`, ...files.map((file) => `  ${file.name} (${formatBytes(file.size)})`)].join("\n"), 1, 0);
  });
  const lookup = async (input) => {
    const id = input["id"];
    if (typeof id !== "string") throw new Error("id is required");
    let file = shown.get(id);
    if (file === void 0 && entries !== void 0) {
      remember(shownFilesInEntries(entries()));
      file = shown.get(id);
    }
    if (file === void 0) throw new Error("This file was not shown in this session");
    let stats;
    try {
      stats = await stat2(file.path);
    } catch (error) {
      throw new Error(`${file.name}: ${errorWords(error)}`);
    }
    if (!stats.isFile()) throw new Error(`${file.name} is no longer a file`);
    return { ...file, size: stats.size, modifiedAt: stats.mtime.toISOString(), mtimeMs: stats.mtimeMs };
  };
  const answer = (channel, handle) => {
    pi.events.on(`${channel}:request`, (data) => {
      const request = record(data);
      const owner = session;
      if (request === void 0 || owner === void 0) return;
      const id = request["id"];
      const respond = (answer2) => {
        pi.events.emit(`${channel}:response`, { id, ...answer2 });
      };
      const cancel = () => respond({ error: "The preview session ended." });
      owner.add(cancel);
      const reply = (answer2) => {
        owner.delete(cancel);
        if (session === owner) respond(answer2);
      };
      return handle(record(request["input"]) ?? {}).then(
        (result) => reply({ result }),
        (error) => reply({ error: errorWords(error) })
      );
    });
  };
  answer(CHANNELS.file, async (input) => {
    const file = await lookup(input);
    if (input["rep"] !== "still") return { path: file.path };
    const kind = fileKindOf(file.name);
    if (!kind.still || file.kind !== "image" && file.kind !== "video") throw new Error(`${file.name} has no still`);
    return { path: await media.still(file.path, file.kind) };
  });
  answer(CHANNELS.info, async (input) => {
    const file = await lookup(input);
    const facts = file.kind === "image" || file.kind === "video" || file.kind === "audio" ? await media.probe(file.path, file.size, file.mtimeMs, file.kind) : {};
    const { durationS: _frame, ...still } = facts;
    return { size: file.size, modifiedAt: file.modifiedAt, ...file.kind === "image" ? still : facts };
  });
  answer(CHANNELS.text, async (input) => {
    const file = await lookup(input);
    return { ...await readTextHead(file.path), size: file.size };
  });
  pi.registerTool({
    name: TOOL_NAME,
    label: "Show file",
    description: "Show the user files in PI WEB, drawn natively: images, video and audio that play and seek, PDFs, web pages, text and code; every file can be downloaded, and a type the browser cannot draw is offered as a download. Use it to put a file you made or found in front of the user instead of describing it or pasting its content.",
    promptSnippet: "Show the user image, video, audio, PDF, web page, text or any other files in PI WEB, with a download",
    promptGuidelines: [
      "Use show_file when the user should see a file you produced or found (a screenshot, chart, recording, video, PDF, generated page, log or archive); do not paste a file's content or base64 into the reply to show it.",
      "show_file takes paths relative to the working directory or absolute, up to 12 at once, and works for files outside the project too."
    ],
    parameters,
    async execute(toolCallId, params, _signal, _onUpdate, ctx) {
      const owner = session;
      if (owner === void 0) throw new Error("No active session to show files in.");
      const cwd = ctx.cwd;
      const caption = params.caption?.trim();
      const files = [];
      const refused = [];
      for (const raw of params.paths) {
        const path = resolveAgentPath(cwd, raw);
        try {
          const stats = await stat2(path);
          if (!stats.isFile()) {
            refused.push({ path: raw, reason: stats.isDirectory() ? "a folder, not a file" : "not a regular file" });
            continue;
          }
          const name = basename(path);
          files.push({
            id: `${toolCallId.slice(-6)}${randomBytes(6).toString("base64url")}`,
            name,
            path,
            size: stats.size,
            modifiedAt: stats.mtime.toISOString(),
            kind: fileKindOf(name).kind,
            ...caption === void 0 || caption === "" ? {} : { caption }
          });
        } catch (error) {
          refused.push({ path: raw, reason: errorWords(error) });
        }
      }
      if (session !== owner) throw new Error("The session ended before the files could be shown.");
      remember(files);
      if (files.length > 0) {
        pending.push({ files: files.map(({ id, name, size, modifiedAt }) => ({ id, name, size, modifiedAt })), ...caption === void 0 || caption === "" ? {} : { caption } });
        publish();
      }
      const lines = [
        ...files.length === 0 ? [] : [`Shown to the user in PI WEB${caption === void 0 || caption === "" ? "" : ` ("${caption}")`}:`],
        ...files.map((file) => `- ${file.name} (${file.kind === "other" ? "download" : file.kind}, ${formatBytes(file.size)})`),
        ...refused.map((entry) => `- not shown: ${entry.path}: ${entry.reason}`)
      ];
      const details = { files, ...refused.length === 0 ? {} : { refused } };
      return {
        content: [{ type: "text", text: lines.join("\n") }],
        details,
        ...files.length === 0 ? { isError: true } : {}
      };
    }
  });
}
export {
  filePreview as default,
  resolveAgentPath,
  shownFilesInEntries,
  shownFilesOf
};
