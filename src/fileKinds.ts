/**
 * What kind of preview a file gets, by its extension. Shared by the Pi extension (which tells the
 * agent what was shown and makes stills) and the page (which picks the native element).
 *
 * `inline` mirrors PI WEB's own preview allowlist: those types are served for the browser to draw,
 * under PI WEB's sandbox for the type. Everything else is served only as a download; a type a
 * still can be made of (a HEIC photo, an AVI) still gets one, drawn from a WebP the extension makes.
 */

export type PreviewKind = "image" | "video" | "audio" | "pdf" | "html" | "text" | "other";

export interface FileKind {
  readonly kind: PreviewKind;
  /** Whether PI WEB serves the file itself for the browser to draw; false means download only. */
  readonly inline: boolean;
  /** Whether the extension can make a still (a thumbnail or a video's cover) of it. */
  readonly still: boolean;
}

const IMAGE_INLINE = ["avif", "bmp", "gif", "ico", "jpeg", "jpg", "png", "svg", "webp"];
const IMAGE_STILL_ONLY = ["heic", "heif", "tif", "tiff"];
const VIDEO_INLINE = ["m4v", "mkv", "mov", "mp4", "ogv", "webm"];
// .ts is left out: it is treated as TypeScript (text), not MPEG-TS.
const VIDEO_STILL_ONLY = ["avi", "flv", "wmv", "mpg", "mpeg", "3gp"];
const AUDIO_INLINE = ["aac", "flac", "m4a", "mp3", "oga", "ogg", "wav"];
const TEXT = [
  "txt", "log", "md", "markdown", "csv", "tsv", "json", "jsonl", "ndjson", "yaml", "yml", "toml", "xml", "ini", "conf", "cfg", "env",
  "ts", "tsx", "js", "jsx", "mjs", "cjs", "py", "go", "rs", "java", "kt", "swift", "c", "h", "cc", "cpp", "hpp", "cs", "rb", "php",
  "sh", "bash", "zsh", "fish", "sql", "css", "scss", "less", "lua", "r", "dart", "vue", "svelte", "nix", "diff", "patch", "graphql", "proto",
];

const TABLE: ReadonlyMap<string, FileKind> = new Map<string, FileKind>([
  // SVG and ICO are drawn as they are; a still would cost more than the file.
  ...IMAGE_INLINE.map((extension): [string, FileKind] => [extension, { kind: "image", inline: true, still: extension !== "svg" && extension !== "ico" }]),
  ...IMAGE_STILL_ONLY.map((extension): [string, FileKind] => [extension, { kind: "image", inline: false, still: true }]),
  ...VIDEO_INLINE.map((extension): [string, FileKind] => [extension, { kind: "video", inline: true, still: true }]),
  ...VIDEO_STILL_ONLY.map((extension): [string, FileKind] => [extension, { kind: "video", inline: false, still: true }]),
  ...AUDIO_INLINE.map((extension): [string, FileKind] => [extension, { kind: "audio", inline: true, still: false }]),
  ["pdf", { kind: "pdf", inline: true, still: false }],
  ["htm", { kind: "html", inline: true, still: false }],
  ["html", { kind: "html", inline: true, still: false }],
  ...TEXT.map((extension): [string, FileKind] => [extension, { kind: "text", inline: false, still: false }]),
]);

const OTHER: FileKind = { kind: "other", inline: false, still: false };

/** The lower-case extension of a file name, without the dot; "" when it has none. */
export function extensionOf(name: string): string {
  const leaf = name.slice(Math.max(name.lastIndexOf("/"), name.lastIndexOf("\\")) + 1);
  const dot = leaf.lastIndexOf(".");
  return dot <= 0 ? "" : leaf.slice(dot + 1).toLowerCase();
}

export function fileKindOf(name: string): FileKind {
  return TABLE.get(extensionOf(name)) ?? OTHER;
}

/** A size the way a person reads it: "812 B", "4.2 KB", "13 MB". */
export function formatBytes(bytes: number): string {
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

/** The bus channels the package declares (package.json `piWeb.bus`). */
export const CHANNELS = {
  /** resource: `{ id, rep? }` names the file (`original`) or a WebP still of it (`still`). */
  file: "file-preview:file",
  /** request: `{ id }` answers the file's facts now. */
  info: "file-preview:info",
  /** request: `{ id }` answers the start of a text file. */
  text: "file-preview:text",
  /** state: the files shown in this session, newest last, without their paths. */
  shown: "file-preview:shown",
} as const;

export const TOOL_NAME = "show_file";

/** At most this many bytes of a text file are read: what is sent must stay under the bus's 64 KiB a value. */
export const TEXT_READ_BYTES = 32 * 1024;

/**
 * The custom session entry the extension appends once a turn's files were shown: the row PI WEB
 * draws the previews in, standing on its own in the transcript rather than inside the turn's
 * folded tool events. It carries no paths and never reaches the model.
 */
export const ENTRY_TYPE = "file-preview";

/** One shown file as the page addresses it: by id, never by path. */
export interface EntryFile {
  readonly id: string;
  readonly name: string;
  readonly size: number;
  readonly modifiedAt: string;
}

export interface PreviewEntry {
  readonly files: readonly EntryFile[];
  readonly caption?: string;
}

/** One file as the tool's `details` carry it; `path` is for the extension, the page never uses it. */
export interface ShownFile {
  readonly id: string;
  readonly name: string;
  readonly path: string;
  readonly size: number;
  readonly modifiedAt: string;
  readonly kind: PreviewKind;
  readonly caption?: string;
}

export interface ShowFileDetails {
  readonly files: readonly ShownFile[];
  /** Paths the agent named that could not be shown, with why. */
  readonly refused?: readonly { readonly path: string; readonly reason: string }[];
}
