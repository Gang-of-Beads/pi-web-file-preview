import type { HtmlTemplateTag, PluginHostUi, PluginSessionBus } from "@gang-of-beads/pi-web-plugin-api/plugin-api";
import { CHANNELS, extensionOf, fileKindOf, formatBytes, type EntryFile as PageFile, type FileKind } from "./fileKinds.js";
import { planFor, type Plan } from "./networkPolicy.js";
import type { PreviewSettingsStore } from "./settings.js";

/**
 * One shown file in the transcript, drawn with the browser's own elements: `<img>`, `<video>`,
 * `<audio>`, a PDF or page in a frame, text. Nothing loads until the card is near the screen, and
 * then only what the reader's choice for this network allows; the rest waits for a tap. Every card
 * offers a download, and a type the browser cannot draw is a download only.
 *
 * A plain custom element rather than a lit one: the page already runs PI WEB's lit, and a second copy
 * bundled here could not take its templates. The bytes come from the extension's resource channel,
 * which the page addresses by the file's id only.
 */

export type { EntryFile as PageFile } from "./fileKinds.js";

export interface CardHost {
  readonly store: PreviewSettingsStore;
  readonly html: HtmlTemplateTag;
  readonly ui?: PluginHostUi | undefined;
}

let host: CardHost | undefined;

export function setCardHost(next: CardHost): void {
  host = next;
}

export const CARD_TAG = "pi-file-preview-card";

const STYLES = `
:host { display: block; min-width: 0; }
.card { margin: 0; border: 1px solid var(--pi-border, #3334); border-radius: var(--pi-radius-lg, 10px); overflow: hidden; background: var(--pi-surface, transparent); color: var(--pi-text, inherit); }
.media { position: relative; display: grid; place-items: center; background: var(--pi-selection-bg, #8881); min-height: 3.5rem; }
.media.sized { aspect-ratio: var(--ratio, 16 / 9); max-height: 60vh; }
.media img, .media video { display: block; max-width: 100%; max-height: 60vh; width: auto; height: auto; object-fit: contain; }
.media video { width: 100%; background: #000; }
.media img.zoom { cursor: zoom-in; }
.media audio { width: 100%; margin: var(--pi-space-3, 12px); }
.media iframe { display: block; width: 100%; height: min(70vh, 560px); border: 0; background: #fff; }
.media pre { margin: 0; padding: var(--pi-space-3, 12px); width: 100%; box-sizing: border-box; max-height: 50vh; overflow: auto; font: 12px/1.5 var(--pi-font-mono, ui-monospace, monospace); white-space: pre; }
.media .markdown { padding: var(--pi-space-3, 12px); width: 100%; box-sizing: border-box; max-height: 60vh; overflow: auto; }
.media table { border-collapse: collapse; font: 12px/1.4 var(--pi-font-mono, ui-monospace, monospace); }
.media .table { max-height: 50vh; overflow: auto; width: 100%; }
.media td, .media th { border: 1px solid var(--pi-border, #3334); padding: 2px 6px; white-space: nowrap; text-align: left; }
.media th { position: sticky; top: 0; background: var(--pi-surface, #fff); }
.tap { appearance: none; border: 1px solid var(--pi-accent-border, var(--pi-border, #3336)); background: var(--pi-surface, #fff8); color: var(--pi-text, inherit); border-radius: 999px; padding: 8px 16px; font: inherit; cursor: pointer; }
.over { position: absolute; inset: auto var(--pi-space-3, 12px) var(--pi-space-3, 12px) auto; }
.play { position: absolute; inset: 0; margin: auto; width: max-content; height: max-content; }
.bar { display: flex; flex-wrap: wrap; align-items: center; gap: 2px var(--pi-space-2, 8px); padding: var(--pi-space-2, 8px) var(--pi-space-3, 12px); font-size: 13px; }
.name { flex: 1 1 8rem; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
/* Its own line under the name, so a phone keeps the name and the keys on one. */
.meta { order: 3; flex: 1 1 100%; min-width: 0; color: var(--pi-muted, #888); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.bar a { color: var(--pi-text, inherit); text-decoration: none; border: 1px solid var(--pi-border, #3334); border-radius: 6px; padding: 2px 8px; white-space: nowrap; }
.note { margin: 0; padding: 0 var(--pi-space-3, 12px) var(--pi-space-2, 8px); font-size: 13px; }
.note { color: var(--pi-muted, #888); }
.note:empty { display: none; }
`;

const KIND_WORDS: Readonly<Record<FileKind["kind"], string>> = { image: "image", video: "video", audio: "audio", pdf: "PDF", html: "web page", text: "text", other: "file" };

function element<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<Record<string, string>> = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) if (value !== undefined) node.setAttribute(name, value);
  node.append(...children);
  return node;
}

function duration(seconds: number): string {
  const whole = Math.round(seconds);
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const rest = String(whole % 60).padStart(2, "0");
  return hours > 0 ? `${String(hours)}:${String(minutes).padStart(2, "0")}:${rest}` : `${String(minutes)}:${rest}`;
}

/** CSV or TSV rows, quotes honoured; at most `limit` rows are read. */
export function parseDelimited(text: string, separator: "," | "\t", limit = 200): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < text.length && rows.length < limit; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === "\"" && text[index + 1] === "\"") { cell += "\""; index += 1; } else if (char === "\"") quoted = false; else cell += char;
    } else if (char === "\"" && cell === "") quoted = true;
    else if (char === separator) { row.push(cell); cell = ""; } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[index + 1] === "\n") index += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += char;
  }
  if ((cell !== "" || row.length > 0) && rows.length < limit) rows.push([...row, cell]);
  return rows;
}

export class FilePreviewCard extends HTMLElement {
  private file: PageFile | undefined;
  private bus: PluginSessionBus | undefined;
  private readonly root: ShadowRoot;
  private observer: IntersectionObserver | undefined;
  private activated = false;
  private media!: HTMLDivElement;
  private meta!: HTMLSpanElement;
  private note!: HTMLParagraphElement;
  private facts: { width?: number; height?: number; durationS?: number } = {};

  constructor() {
    super();
    this.root = this.attachShadow({ mode: "open" });
  }

  /** Set on every draw of the row; a card already drawn for this file keeps what it loaded. */
  set view(view: { readonly file: PageFile; readonly bus: PluginSessionBus | undefined }) {
    const same = this.file?.id === view.file.id && (this.bus !== undefined) === (view.bus !== undefined);
    this.bus = view.bus;
    if (same) return;
    this.file = view.file;
    this.activated = false;
    this.build();
  }

  connectedCallback(): void {
    if (this.file !== undefined && this.observer === undefined) this.watch();
  }

  disconnectedCallback(): void {
    this.observer?.disconnect();
    this.observer = undefined;
  }

  private url(input: Record<string, unknown>, download = false): string | undefined {
    const file = this.file;
    const resourceUrl = this.bus?.resourceUrl;
    if (file === undefined || resourceUrl === undefined) return undefined;
    // The version keeps a browser from answering a changed file from what it kept of the old one.
    return resourceUrl(CHANNELS.file, { id: file.id, v: file.modifiedAt, ...input }, { download });
  }

  private kind(): FileKind {
    return fileKindOf(this.file?.name ?? "");
  }

  private build(): void {
    const file = this.file;
    if (file === undefined) return;
    const kind = this.kind();
    this.root.replaceChildren();
    if (host?.ui?.adoptSheets !== undefined && kind.kind === "text") host.ui.adoptSheets(this.root, [host.ui.textStyles]);
    this.root.append(element("style", {}, STYLES));
    this.media = element("div", { class: `media${kind.kind === "image" || kind.kind === "video" ? " sized" : ""}` });
    if (kind.kind === "video") this.media.style.setProperty("--ratio", "16 / 9");
    if (kind.kind === "image") this.media.style.setProperty("--ratio", "4 / 3");
    this.meta = element("span", { class: "meta" });
    this.note = element("p", { class: "note", role: "status" });
    const download = this.url({}, true);
    const bar = element("figcaption", { class: "bar" },
      element("span", { class: "name", title: file.name }, file.name),
      this.meta,
      ...(download === undefined ? [] : [element("a", { href: download, download: file.name, "aria-label": `Download ${file.name}` }, "Download")]),
    );
    const card = element("figure", { class: `card kind-${kind.kind}` }, ...(kind.kind === "other" ? [] : [this.media]), bar, this.note);
    this.root.append(card);
    this.writeMeta();
    if (download === undefined) {
      this.media.remove();
      this.note.textContent = "This page cannot load files the agent shows. Reload it, or update PI WEB on the machine whose address you opened (2.202612.3 or later).";
      return;
    }
    if (!kind.inline && kind.kind !== "text" && kind.kind !== "other" && !kind.still) this.note.textContent = `This browser cannot show .${extensionOf(file.name)} files; download it to open it.`;
    if (this.isConnected) this.watch();
  }

  private writeMeta(): void {
    const file = this.file;
    if (file === undefined) return;
    const parts = [formatBytes(file.size), KIND_WORDS[this.kind().kind]];
    const kind = this.kind().kind;
    // A still has a duration of a frame to ffprobe; only what plays has a length worth saying.
    if (this.facts.durationS !== undefined && (kind === "video" || kind === "audio")) parts.push(duration(this.facts.durationS));
    if (this.facts.width !== undefined && this.facts.height !== undefined) parts.push(`${String(this.facts.width)}×${String(this.facts.height)}`);
    this.meta.textContent = parts.join(" · ");
  }

  /** Nothing is asked for until the card is near the screen. */
  private watch(): void {
    if (this.activated || this.url({}) === undefined) return;
    if (typeof IntersectionObserver !== "function") { this.activate(); return; }
    this.observer?.disconnect();
    this.observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      this.observer?.disconnect();
      this.observer = undefined;
      this.activate();
    }, { rootMargin: "400px 0px" });
    this.observer.observe(this);
  }

  private activate(): void {
    const file = this.file;
    if (this.activated || file === undefined || host === undefined) return;
    this.activated = true;
    const kind = this.kind();
    const plan = planFor({ size: file.size, ...kind }, host.store.policy());
    if (kind.kind === "image" || kind.kind === "video" || kind.kind === "audio") void this.readFacts();
    switch (kind.kind) {
      case "image": this.drawImage(plan, kind); break;
      case "video": this.drawVideo(plan, kind); break;
      case "audio": this.drawAudio(plan); break;
      case "pdf":
      case "html": this.drawDocument(plan); break;
      case "text": this.drawText(plan); break;
      case "other": break;
    }
  }

  /** The file's facts (pixels, duration), a few hundred bytes on the bus, for its shape and its line. */
  private async readFacts(): Promise<void> {
    const file = this.file;
    if (file === undefined || this.bus === undefined) return;
    try {
      const answer: unknown = await this.bus.request(CHANNELS.info, { id: file.id });
      if (typeof answer !== "object" || answer === null) return;
      const number = (key: string): number | undefined => { const value: unknown = Reflect.get(answer, key); return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined; };
      const width = number("width");
      const height = number("height");
      const durationS = number("durationS");
      this.facts = { ...(width === undefined ? {} : { width }), ...(height === undefined ? {} : { height }), ...(durationS === undefined ? {} : { durationS }) };
      if (width !== undefined && height !== undefined) this.media.style.setProperty("--ratio", `${String(width)} / ${String(height)}`);
      this.writeMeta();
    } catch { /* facts are a nicety: the preview stands without them */ }
  }

  private tapKey(words: string, onTap: () => void, className = "tap"): HTMLButtonElement {
    const button = element("button", { type: "button", class: className }, words);
    button.addEventListener("click", (event) => { event.stopPropagation(); onTap(); });
    return button;
  }

  private sizeWords(): string {
    return formatBytes(this.file?.size ?? 0);
  }

  private drawImage(plan: Plan, kind: FileKind): void {
    const showOriginal = (): void => {
      const src = this.url({});
      if (src === undefined) return;
      const image = element("img", { src, alt: this.file?.name ?? "", decoding: "async", class: "zoom" });
      this.note.textContent = "Loading…";
      image.addEventListener("load", () => { this.note.textContent = ""; }, { once: true });
      image.addEventListener("error", () => { this.note.textContent = "The image could not be loaded."; }, { once: true });
      image.addEventListener("click", () => { this.zoom(src); });
      this.media.replaceChildren(image);
    };
    const showStill = (): void => {
      const src = this.url({ rep: "still" });
      if (src === undefined) return;
      const image = element("img", { src, alt: this.file?.name ?? "", decoding: "async" });
      image.addEventListener("error", () => {
        // No still came (none can be made here, or it did not load): the reader can still ask for the photo.
        this.media.replaceChildren(kind.inline ? this.tapKey(`Show image · ${this.sizeWords()}`, showOriginal) : element("span", { class: "note" }, "The preview could not be loaded; download the file to see it."));
      }, { once: true });
      this.media.replaceChildren(image, ...(kind.inline ? [this.tapKey(`Full size · ${this.sizeWords()}`, showOriginal, "tap over")] : []));
      if (!kind.inline) this.note.textContent = `A preview; download the .${extensionOf(this.file?.name ?? "")} file for the original.`;
    };
    if (plan.show === "original") showOriginal();
    else if (plan.show === "still") showStill();
    else this.media.replaceChildren(this.tapKey(kind.inline ? `Show image · ${this.sizeWords()}` : "Show preview", kind.inline ? showOriginal : showStill));
  }

  private drawVideo(plan: Plan, kind: FileKind): void {
    const poster = kind.still ? this.url({ rep: "still" }) : undefined;
    const play = (autoplay: boolean): void => {
      const src = this.url({});
      if (src === undefined) return;
      const video = element("video", { src, controls: "", playsinline: "", preload: autoplay ? "auto" : (plan.preload ?? "metadata"), ...(poster === undefined ? {} : { poster }) });
      video.addEventListener("error", () => {
        this.note.textContent = `This browser cannot play this .${extensionOf(this.file?.name ?? "")} video; download it to watch it.`;
      }, { once: true });
      this.media.replaceChildren(video);
      if (autoplay) void video.play().catch(() => undefined);
    };
    const cover = (): void => {
      if (poster === undefined) { this.media.replaceChildren(this.tapKey(`▶ Play · ${this.sizeWords()}`, () => { play(true); }, "tap play")); return; }
      const image = element("img", { src: poster, alt: this.file?.name ?? "", decoding: "async" });
      image.addEventListener("error", () => { image.remove(); }, { once: true });
      this.media.replaceChildren(image, ...(kind.inline ? [this.tapKey(`▶ Play · ${this.sizeWords()}`, () => { play(true); }, "tap play")] : []));
    };
    if (!kind.inline) {
      if (plan.show === "tap") this.media.replaceChildren(this.tapKey("Show cover", cover));
      else cover();
      this.note.textContent = `This browser cannot play .${extensionOf(this.file?.name ?? "")} videos; download it to watch it.`;
      return;
    }
    if (plan.show === "original") play(false);
    else if (plan.show === "still") cover();
    else this.media.replaceChildren(this.tapKey(`▶ Load video · ${this.sizeWords()}`, () => { play(true); }, "tap play"));
  }

  private drawAudio(plan: Plan): void {
    const src = this.url({});
    if (src === undefined) return;
    const audio = element("audio", { src, controls: "", preload: plan.preload ?? "none" });
    audio.addEventListener("error", () => { this.note.textContent = "This browser cannot play this audio; download it to listen."; }, { once: true });
    this.media.replaceChildren(audio);
  }

  private drawDocument(plan: Plan): void {
    const src = this.url({});
    const file = this.file;
    if (src === undefined || file === undefined) return;
    const open = (): void => {
      this.media.replaceChildren(element("iframe", { src, title: file.name, loading: "lazy", referrerpolicy: "no-referrer" }));
    };
    const tab = element("a", { href: src, target: "_blank", rel: "noopener" }, "Open");
    this.root.querySelector(".bar a")?.before(tab);
    if (plan.show === "original") open();
    else this.media.replaceChildren(this.tapKey(`Show ${KIND_WORDS[this.kind().kind]} · ${this.sizeWords()}`, open));
  }

  private drawText(plan: Plan): void {
    const show = async (): Promise<void> => {
      const file = this.file;
      if (file === undefined || this.bus === undefined) return;
      this.media.replaceChildren(element("span", { class: "note" }, "Loading…"));
      try {
        const answer: unknown = await this.bus.request(CHANNELS.text, { id: file.id });
        const text: unknown = typeof answer === "object" && answer !== null ? Reflect.get(answer, "text") : undefined;
        const truncated = typeof answer === "object" && answer !== null && Reflect.get(answer, "truncated") === true;
        if (typeof text !== "string") throw new Error("The extension answered without text.");
        this.media.replaceChildren(this.textView(file.name, text, truncated));
        this.note.textContent = truncated ? "The start of the file; download it for the rest." : "";
      } catch (error) {
        this.media.replaceChildren(element("span", { class: "note" }, `The text could not be read: ${error instanceof Error ? error.message : String(error)}`));
      }
    };
    if (plan.show === "original") void show();
    else this.media.replaceChildren(this.tapKey(`Show text · ${this.sizeWords()}`, () => { void show(); }));
  }

  private textView(name: string, text: string, truncated: boolean): HTMLElement {
    const extension = extensionOf(name);
    if ((extension === "md" || extension === "markdown") && host?.ui?.renderMarkdownHtml !== undefined) {
      const view = element("div", { class: "markdown formatted-text" });
      // Sanitized by PI WEB, the same rendering the transcript trusts.
      view.innerHTML = host.ui.renderMarkdownHtml(text);
      return view;
    }
    if ((extension === "csv" || extension === "tsv") && text.trim() !== "") {
      const rows = parseDelimited(text, extension === "csv" ? "," : "\t");
      const [head, ...body] = rows;
      if (head !== undefined) {
        const table = element("table", {},
          element("thead", {}, element("tr", {}, ...head.map((cell) => element("th", {}, cell)))),
          element("tbody", {}, ...body.map((row) => element("tr", {}, ...row.map((cell) => element("td", {}, cell))))),
        );
        return element("div", { class: "table" }, table);
      }
    }
    if (extension === "json" && !truncated) {
      try {
        return element("pre", {}, JSON.stringify(JSON.parse(text), null, 2));
      } catch { /* shown as it is */ }
    }
    return element("pre", {}, text);
  }

  private zoom(src: string): void {
    const ui = host?.ui;
    const name = this.file?.name ?? "";
    if (ui === undefined || host === undefined) { window.open(src, "_blank", "noopener"); return; }
    const html = host.html;
    let handle: { close(): void } | undefined;
    handle = ui.showDialog({
      label: name,
      presentation: "fullscreen",
      content: html`<div style="position:relative;display:grid;place-items:center;width:100%;height:100%;background:#000">
        <img src=${src} alt=${name} style="max-width:100%;max-height:100%;object-fit:contain" @click=${() => handle?.close()} />
        <button type="button" style="position:absolute;top:12px;right:12px;padding:8px 14px;border-radius:999px;border:0;background:#fffd;font:inherit;cursor:pointer" @click=${() => handle?.close()}>Close</button>
      </div>`,
    });
  }
}

export function defineCard(): void {
  if (customElements.get(CARD_TAG) === undefined) customElements.define(CARD_TAG, FilePreviewCard);
}
