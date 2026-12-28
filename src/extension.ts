import { randomBytes } from "node:crypto";
import { stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, isAbsolute, resolve } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { Type, type Static } from "typebox";
import { CHANNELS, ENTRY_TYPE, fileKindOf, formatBytes, TOOL_NAME, type PreviewEntry, type ShowFileDetails, type ShownFile } from "./fileKinds.js";
import { Media, readTextHead } from "./media.js";

/**
 * show_file: the agent shows the reader a file, and PI WEB draws it natively (a photo, a video that
 * seeks, a PDF, a page, text) with a download, through the File preview plugin of this package.
 *
 * The extension is the one that knows which files were shown. It gives each an id in the tool's
 * `details` and answers the page on the extension bus by that id only: which file an id means
 * (`file-preview:file`, a resource channel PI WEB serves with byte ranges), its facts, and the start
 * of a text file. The page never names a path. Ids are rebuilt from the session's own tool results
 * when it starts again, so a transcript read tomorrow still previews.
 *
 * In the terminal the tool still answers the agent; there is just nothing that draws the file.
 */

const MAX_FILES = 12;
const MAX_SHOWN_PUBLISHED = 100;

const parameters = Type.Object({
  paths: Type.Array(Type.String({ description: "A file path, relative to the working directory or absolute" }), { minItems: 1, maxItems: MAX_FILES, description: "The files to show, in order" }),
  caption: Type.Optional(Type.String({ description: "One line for the reader about what they are looking at" })),
});
type Parameters = Static<typeof parameters>;

/** A path as the agent wrote it, as a path on this machine: a leading `@` dropped, `~` expanded. */
export function resolveAgentPath(cwd: string, raw: string): string {
  const path = raw.trim().replace(/^@/u, "");
  if (path === "~") return homedir();
  if (path.startsWith("~/")) return resolve(homedir(), path.slice(2));
  return isAbsolute(path) ? resolve(path) : resolve(cwd, path);
}

function errorWords(error: unknown): string {
  if (typeof error === "object" && error !== null) {
    const code: unknown = Reflect.get(error, "code");
    if (code === "ENOENT" || code === "ENOTDIR") return "no such file";
    if (code === "EACCES" || code === "EPERM") return "not readable";
  }
  return error instanceof Error ? error.message : String(error);
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

/** The files a tool result's details carry, read defensively: a session file is anyone's to edit. */
export function shownFilesOf(details: unknown): ShownFile[] {
  const files = record(details)?.["files"];
  if (!Array.isArray(files)) return [];
  return files.flatMap((value: unknown): ShownFile[] => {
    const file = record(value);
    if (file === undefined) return [];
    const { id, name, path, size, modifiedAt, caption } = file;
    if (typeof id !== "string" || typeof name !== "string" || typeof path !== "string" || !isAbsolute(path) || typeof size !== "number" || typeof modifiedAt !== "string") return [];
    // The kind is read from the name again, never taken from the file: it decides what the page draws.
    return [{ id, name, path, size, modifiedAt, kind: fileKindOf(name).kind, ...(typeof caption === "string" ? { caption } : {}) }];
  });
}

/** Every file this session's `show_file` calls showed, from its entries, oldest first. */
export function shownFilesInEntries(entries: readonly unknown[]): ShownFile[] {
  return entries.flatMap((entry) => {
    const message = record(record(entry)?.["message"]);
    if (record(entry)?.["type"] !== "message" || message?.["role"] !== "toolResult" || message["toolName"] !== TOOL_NAME) return [];
    return shownFilesOf(message["details"]);
  });
}

type Answer = (input: Record<string, unknown>) => Promise<unknown>;

export default function filePreview(pi: ExtensionAPI, options: { readonly media?: Media } = {}): void {
  const media = options.media ?? new Media();
  const shown = new Map<string, ShownFile>();
  let entries: (() => readonly unknown[]) | undefined;
  let session: Set<() => void> | undefined;
  let pending: PreviewEntry[] = [];

  const publish = (): void => {
    const recent = [...shown.values()].slice(-MAX_SHOWN_PUBLISHED).map(({ path: _path, ...rest }) => rest);
    pi.events.emit(CHANNELS.shown, recent);
  };

  const remember = (files: readonly ShownFile[]): void => {
    for (const file of files) shown.set(file.id, file);
  };

  const rebuild = (ctx: ExtensionContext): void => {
    const manager = ctx.sessionManager;
    entries = () => manager.getEntries();
    shown.clear();
    remember(shownFilesInEntries(entries()));
    publish();
  };

  pi.on("session_start", (_event, ctx) => {
    session = new Set();
    pending = [];
    rebuild(ctx);
  });
  pi.on("session_tree", (_event, ctx) => { if (session !== undefined) rebuild(ctx); });
  pi.on("session_shutdown", () => {
    const closing = session;
    session = undefined;
    entries = undefined;
    pending = [];
    shown.clear();
    closing?.forEach((cancel) => cancel());
    closing?.clear();
  });

  /** What this turn showed, written as the turn ends so the previews stand after its tool events. */
  const flush = (): void => {
    for (const entry of pending) pi.appendEntry(ENTRY_TYPE, entry);
    pending = [];
  };
  pi.on("turn_end", () => { flush(); });
  pi.on("agent_end", () => { flush(); });

  // In the terminal there is nothing to draw the files with; the row says what was shown.
  pi.registerEntryRenderer<PreviewEntry>(ENTRY_TYPE, (entry) => {
    const files = Array.isArray(entry.data?.files) ? entry.data.files : [];
    const caption = typeof entry.data?.caption === "string" ? ` · ${entry.data.caption}` : "";
    return new Text([`Shown in PI WEB${caption}:`, ...files.map((file) => `  ${file.name} (${formatBytes(file.size)})`)].join("\n"), 1, 0);
  });

  /** The file an id means, read again from the session when the extension did not see it shown. */
  const lookup = async (input: Record<string, unknown>): Promise<ShownFile & { mtimeMs: number }> => {
    const id = input["id"];
    if (typeof id !== "string") throw new Error("id is required");
    let file = shown.get(id);
    if (file === undefined && entries !== undefined) {
      remember(shownFilesInEntries(entries()));
      file = shown.get(id);
    }
    if (file === undefined) throw new Error("This file was not shown in this session");
    let stats;
    try {
      stats = await stat(file.path);
    } catch (error) {
      throw new Error(`${file.name}: ${errorWords(error)}`);
    }
    if (!stats.isFile()) throw new Error(`${file.name} is no longer a file`);
    return { ...file, size: stats.size, modifiedAt: stats.mtime.toISOString(), mtimeMs: stats.mtimeMs };
  };

  /** Answer `<channel>:request` on `<channel>:response`, as PI WEB's extension bus asks. */
  const answer = (channel: string, handle: Answer): void => {
    pi.events.on(`${channel}:request`, (data: unknown) => {
      const request = record(data);
      const owner = session;
      if (request === undefined || owner === undefined) return;
      const id = request["id"];
      const respond = (answer: { result: unknown } | { error: string }): void => {
        pi.events.emit(`${channel}:response`, { id, ...answer });
      };
      const cancel = () => respond({ error: "The preview session ended." });
      owner.add(cancel);
      const reply = (answer: { result: unknown } | { error: string }): void => {
        owner.delete(cancel);
        if (session === owner) respond(answer);
      };
      return handle(record(request["input"]) ?? {}).then(
        (result) => reply({ result }),
        (error: unknown) => reply({ error: errorWords(error) }),
      );
    });
  };

  answer(CHANNELS.file, async (input) => {
    const file = await lookup(input);
    if (input["rep"] !== "still") return { path: file.path };
    const kind = fileKindOf(file.name);
    if (!kind.still || (file.kind !== "image" && file.kind !== "video")) throw new Error(`${file.name} has no still`);
    return { path: await media.still(file.path, file.kind) };
  });

  answer(CHANNELS.info, async (input) => {
    const file = await lookup(input);
    const facts = file.kind === "image" || file.kind === "video" || file.kind === "audio" ? await media.probe(file.path, file.size, file.mtimeMs, file.kind) : {};
    // A photo's "duration" is one frame's to ffprobe.
    const { durationS: _frame, ...still } = facts;
    return { size: file.size, modifiedAt: file.modifiedAt, ...(file.kind === "image" ? still : facts) };
  });

  answer(CHANNELS.text, async (input) => {
    const file = await lookup(input);
    return { ...(await readTextHead(file.path)), size: file.size };
  });

  pi.registerTool({
    name: TOOL_NAME,
    label: "Show file",
    description: "Show the user files in PI WEB, drawn natively: images, video and audio that play and seek, PDFs, web pages, text and code; every file can be downloaded, and a type the browser cannot draw is offered as a download. Use it to put a file you made or found in front of the user instead of describing it or pasting its content.",
    promptSnippet: "Show the user image, video, audio, PDF, web page, text or any other files in PI WEB, with a download",
    promptGuidelines: [
      "Use show_file when the user should see a file you produced or found (a screenshot, chart, recording, video, PDF, generated page, log or archive); do not paste a file's content or base64 into the reply to show it.",
      "show_file takes paths relative to the working directory or absolute, up to 12 at once, and works for files outside the project too.",
    ],
    parameters,
    async execute(toolCallId: string, params: Parameters, _signal: AbortSignal | undefined, _onUpdate: unknown, ctx: ExtensionContext) {
      const owner = session;
      if (owner === undefined) throw new Error("No active session to show files in.");
      const cwd = ctx.cwd;
      const caption = params.caption?.trim();
      const files: ShownFile[] = [];
      const refused: { path: string; reason: string }[] = [];
      for (const raw of params.paths) {
        const path = resolveAgentPath(cwd, raw);
        try {
          const stats = await stat(path);
          if (!stats.isFile()) { refused.push({ path: raw, reason: stats.isDirectory() ? "a folder, not a file" : "not a regular file" }); continue; }
          const name = basename(path);
          files.push({
            id: `${toolCallId.slice(-6)}${randomBytes(6).toString("base64url")}`,
            name,
            path,
            size: stats.size,
            modifiedAt: stats.mtime.toISOString(),
            kind: fileKindOf(name).kind,
            ...(caption === undefined || caption === "" ? {} : { caption }),
          });
        } catch (error) {
          refused.push({ path: raw, reason: errorWords(error) });
        }
      }
      if (session !== owner) throw new Error("The session ended before the files could be shown.");
      remember(files);
      if (files.length > 0) {
        pending.push({ files: files.map(({ id, name, size, modifiedAt }) => ({ id, name, size, modifiedAt })), ...(caption === undefined || caption === "" ? {} : { caption }) });
        publish();
      }
      const lines = [
        ...(files.length === 0 ? [] : [`Shown to the user in PI WEB${caption === undefined || caption === "" ? "" : ` ("${caption}")`}:`]),
        ...files.map((file) => `- ${file.name} (${file.kind === "other" ? "download" : file.kind}, ${formatBytes(file.size)})`),
        ...refused.map((entry) => `- not shown: ${entry.path}: ${entry.reason}`),
      ];
      const details: ShowFileDetails = { files, ...(refused.length === 0 ? {} : { refused }) };
      return {
        content: [{ type: "text" as const, text: lines.join("\n") }],
        details,
        ...(files.length === 0 ? { isError: true } : {}),
      };
    },
  });
}
