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
var TEXT_READ_BYTES = 32 * 1024;
var ENTRY_TYPE = "file-preview";

// src/networkPolicy.ts
function classifyConnection(connection2) {
  if (connection2 === void 0) return "unknown";
  if (connection2.saveData === true) return "metered";
  if (connection2.type === "wifi" || connection2.type === "ethernet" || connection2.type === "wimax") return "unmetered";
  if (connection2.type === "cellular" || connection2.type === "bluetooth") return "metered";
  if (connection2.effectiveType === "slow-2g" || connection2.effectiveType === "2g") return "metered";
  return "unknown";
}
var DEFAULT_SETTINGS = {
  unmetered: { images: "full", videos: "ready", audio: "ready", documents: "show", text: "show", autoLimitMB: 25 },
  metered: { images: "thumbnail", videos: "cover", audio: "tap", documents: "tap", text: "show", autoLimitMB: 1 },
  unknownAs: "auto"
};
function tierFor(network, settings, touchDevice2) {
  if (network !== "unknown") return network;
  if (settings.unknownAs !== "auto") return settings.unknownAs;
  return touchDevice2 ? "metered" : "unmetered";
}
function pick(value, allowed, fallback) {
  return typeof value === "string" && allowed.includes(value) ? value : fallback;
}
function tierOf(value, fallback) {
  const fields = typeof value === "object" && value !== null ? value : {};
  const limit = fields["autoLimitMB"];
  return {
    images: pick(fields["images"], ["full", "thumbnail", "tap"], fallback.images),
    videos: pick(fields["videos"], ["ready", "cover", "tap"], fallback.videos),
    audio: pick(fields["audio"], ["ready", "tap"], fallback.audio),
    documents: pick(fields["documents"], ["show", "tap"], fallback.documents),
    text: pick(fields["text"], ["show", "tap"], fallback.text),
    autoLimitMB: typeof limit === "number" && Number.isFinite(limit) && limit >= 0 && limit <= 1e4 ? limit : fallback.autoLimitMB
  };
}
function parseSettings(value) {
  const fields = typeof value === "object" && value !== null ? value : {};
  return {
    unmetered: tierOf(fields["unmetered"], DEFAULT_SETTINGS.unmetered),
    metered: tierOf(fields["metered"], DEFAULT_SETTINGS.metered),
    unknownAs: pick(fields["unknownAs"], ["auto", "metered", "unmetered"], DEFAULT_SETTINGS.unknownAs)
  };
}
var SMALL_BYTES = 100 * 1024;
function planFor(file, policy) {
  const withinLimit = file.size <= policy.autoLimitMB * 1024 * 1024;
  const stillOr = (fallback) => file.still ? { show: "still" } : fallback;
  switch (file.kind) {
    case "image":
      if (policy.images === "tap") return { show: "tap" };
      if (!file.inline) return stillOr({ show: "tap" });
      if (file.size <= SMALL_BYTES) return { show: "original" };
      if (policy.images === "full" && withinLimit) return { show: "original" };
      return stillOr({ show: "tap" });
    case "video":
      if (policy.videos === "tap") return { show: "tap" };
      if (!file.inline || policy.videos === "cover") return stillOr({ show: "tap" });
      return { show: "original", preload: "metadata" };
    case "audio":
      return { show: "original", preload: policy.audio === "ready" ? "metadata" : "none" };
    case "pdf":
    case "html":
      return policy.documents === "show" && withinLimit ? { show: "original" } : { show: "tap" };
    case "text":
      return { show: policy.text === "show" ? "original" : "tap" };
    case "other":
      return { show: "tap" };
  }
}

// src/previewCard.ts
var host;
function setCardHost(next) {
  host = next;
}
var CARD_TAG = "pi-file-preview-card";
var STYLES = `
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
var KIND_WORDS = { image: "image", video: "video", audio: "audio", pdf: "PDF", html: "web page", text: "text", other: "file" };
function element(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) if (value !== void 0) node.setAttribute(name, value);
  node.append(...children);
  return node;
}
function duration(seconds) {
  const whole = Math.round(seconds);
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor(whole % 3600 / 60);
  const rest = String(whole % 60).padStart(2, "0");
  return hours > 0 ? `${String(hours)}:${String(minutes).padStart(2, "0")}:${rest}` : `${String(minutes)}:${rest}`;
}
function parseDelimited(text, separator, limit = 200) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < text.length && rows.length < limit; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"' && cell === "") quoted = true;
    else if (char === separator) {
      row.push(cell);
      cell = "";
    } else if (char === "\n" || char === "\r") {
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
var FilePreviewCard = class extends HTMLElement {
  constructor() {
    super();
    this.activated = false;
    this.facts = {};
    this.root = this.attachShadow({ mode: "open" });
  }
  /** Set on every draw of the row; a card already drawn for this file keeps what it loaded. */
  set view(view) {
    const same = this.file?.id === view.file.id && this.bus !== void 0 === (view.bus !== void 0);
    this.bus = view.bus;
    if (same) return;
    this.file = view.file;
    this.activated = false;
    this.build();
  }
  connectedCallback() {
    if (this.file !== void 0 && this.observer === void 0) this.watch();
  }
  disconnectedCallback() {
    this.observer?.disconnect();
    this.observer = void 0;
  }
  url(input, download = false) {
    const file = this.file;
    const resourceUrl = this.bus?.resourceUrl;
    if (file === void 0 || resourceUrl === void 0) return void 0;
    return resourceUrl(CHANNELS.file, { id: file.id, v: file.modifiedAt, ...input }, { download });
  }
  kind() {
    return fileKindOf(this.file?.name ?? "");
  }
  build() {
    const file = this.file;
    if (file === void 0) return;
    const kind = this.kind();
    this.root.replaceChildren();
    if (host?.ui?.adoptSheets !== void 0 && kind.kind === "text") host.ui.adoptSheets(this.root, [host.ui.textStyles]);
    this.root.append(element("style", {}, STYLES));
    this.media = element("div", { class: `media${kind.kind === "image" || kind.kind === "video" ? " sized" : ""}` });
    if (kind.kind === "video") this.media.style.setProperty("--ratio", "16 / 9");
    if (kind.kind === "image") this.media.style.setProperty("--ratio", "4 / 3");
    this.meta = element("span", { class: "meta" });
    this.note = element("p", { class: "note", role: "status" });
    const download = this.url({}, true);
    const bar = element(
      "figcaption",
      { class: "bar" },
      element("span", { class: "name", title: file.name }, file.name),
      this.meta,
      ...download === void 0 ? [] : [element("a", { href: download, download: file.name, "aria-label": `Download ${file.name}` }, "Download")]
    );
    const card = element("figure", { class: `card kind-${kind.kind}` }, ...kind.kind === "other" ? [] : [this.media], bar, this.note);
    this.root.append(card);
    this.writeMeta();
    if (download === void 0) {
      this.media.remove();
      this.note.textContent = "Update PI WEB on this machine to preview and download files shown by the agent.";
      return;
    }
    if (!kind.inline && kind.kind !== "text" && kind.kind !== "other" && !kind.still) this.note.textContent = `This browser cannot show .${extensionOf(file.name)} files; download it to open it.`;
    if (this.isConnected) this.watch();
  }
  writeMeta() {
    const file = this.file;
    if (file === void 0) return;
    const parts = [formatBytes(file.size), KIND_WORDS[this.kind().kind]];
    const kind = this.kind().kind;
    if (this.facts.durationS !== void 0 && (kind === "video" || kind === "audio")) parts.push(duration(this.facts.durationS));
    if (this.facts.width !== void 0 && this.facts.height !== void 0) parts.push(`${String(this.facts.width)}\xD7${String(this.facts.height)}`);
    this.meta.textContent = parts.join(" \xB7 ");
  }
  /** Nothing is asked for until the card is near the screen. */
  watch() {
    if (this.activated || this.url({}) === void 0) return;
    if (typeof IntersectionObserver !== "function") {
      this.activate();
      return;
    }
    this.observer?.disconnect();
    this.observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      this.observer?.disconnect();
      this.observer = void 0;
      this.activate();
    }, { rootMargin: "400px 0px" });
    this.observer.observe(this);
  }
  activate() {
    const file = this.file;
    if (this.activated || file === void 0 || host === void 0) return;
    this.activated = true;
    const kind = this.kind();
    const plan = planFor({ size: file.size, ...kind }, host.store.policy());
    if (kind.kind === "image" || kind.kind === "video" || kind.kind === "audio") void this.readFacts();
    switch (kind.kind) {
      case "image":
        this.drawImage(plan, kind);
        break;
      case "video":
        this.drawVideo(plan, kind);
        break;
      case "audio":
        this.drawAudio(plan);
        break;
      case "pdf":
      case "html":
        this.drawDocument(plan);
        break;
      case "text":
        this.drawText(plan);
        break;
      case "other":
        break;
    }
  }
  /** The file's facts (pixels, duration), a few hundred bytes on the bus, for its shape and its line. */
  async readFacts() {
    const file = this.file;
    if (file === void 0 || this.bus === void 0) return;
    try {
      const answer = await this.bus.request(CHANNELS.info, { id: file.id });
      if (typeof answer !== "object" || answer === null) return;
      const number = (key) => {
        const value = Reflect.get(answer, key);
        return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : void 0;
      };
      const width = number("width");
      const height = number("height");
      const durationS = number("durationS");
      this.facts = { ...width === void 0 ? {} : { width }, ...height === void 0 ? {} : { height }, ...durationS === void 0 ? {} : { durationS } };
      if (width !== void 0 && height !== void 0) this.media.style.setProperty("--ratio", `${String(width)} / ${String(height)}`);
      this.writeMeta();
    } catch {
    }
  }
  tapKey(words, onTap, className = "tap") {
    const button = element("button", { type: "button", class: className }, words);
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      onTap();
    });
    return button;
  }
  sizeWords() {
    return formatBytes(this.file?.size ?? 0);
  }
  drawImage(plan, kind) {
    const showOriginal = () => {
      const src = this.url({});
      if (src === void 0) return;
      const image = element("img", { src, alt: this.file?.name ?? "", decoding: "async", class: "zoom" });
      this.note.textContent = "Loading\u2026";
      image.addEventListener("load", () => {
        this.note.textContent = "";
      }, { once: true });
      image.addEventListener("error", () => {
        this.note.textContent = "The image could not be loaded.";
      }, { once: true });
      image.addEventListener("click", () => {
        this.zoom(src);
      });
      this.media.replaceChildren(image);
    };
    const showStill = () => {
      const src = this.url({ rep: "still" });
      if (src === void 0) return;
      const image = element("img", { src, alt: this.file?.name ?? "", decoding: "async" });
      image.addEventListener("error", () => {
        this.media.replaceChildren(kind.inline ? this.tapKey(`Show image \xB7 ${this.sizeWords()}`, showOriginal) : element("span", { class: "note" }, "The preview could not be loaded; download the file to see it."));
      }, { once: true });
      this.media.replaceChildren(image, ...kind.inline ? [this.tapKey(`Full size \xB7 ${this.sizeWords()}`, showOriginal, "tap over")] : []);
      if (!kind.inline) this.note.textContent = `A preview; download the .${extensionOf(this.file?.name ?? "")} file for the original.`;
    };
    if (plan.show === "original") showOriginal();
    else if (plan.show === "still") showStill();
    else this.media.replaceChildren(this.tapKey(kind.inline ? `Show image \xB7 ${this.sizeWords()}` : "Show preview", kind.inline ? showOriginal : showStill));
  }
  drawVideo(plan, kind) {
    const poster = kind.still ? this.url({ rep: "still" }) : void 0;
    const play = (autoplay) => {
      const src = this.url({});
      if (src === void 0) return;
      const video = element("video", { src, controls: "", playsinline: "", preload: autoplay ? "auto" : plan.preload ?? "metadata", ...poster === void 0 ? {} : { poster } });
      video.addEventListener("error", () => {
        this.note.textContent = `This browser cannot play this .${extensionOf(this.file?.name ?? "")} video; download it to watch it.`;
      }, { once: true });
      this.media.replaceChildren(video);
      if (autoplay) void video.play().catch(() => void 0);
    };
    const cover = () => {
      if (poster === void 0) {
        this.media.replaceChildren(this.tapKey(`\u25B6 Play \xB7 ${this.sizeWords()}`, () => {
          play(true);
        }, "tap play"));
        return;
      }
      const image = element("img", { src: poster, alt: this.file?.name ?? "", decoding: "async" });
      image.addEventListener("error", () => {
        image.remove();
      }, { once: true });
      this.media.replaceChildren(image, ...kind.inline ? [this.tapKey(`\u25B6 Play \xB7 ${this.sizeWords()}`, () => {
        play(true);
      }, "tap play")] : []);
    };
    if (!kind.inline) {
      if (plan.show === "tap") this.media.replaceChildren(this.tapKey("Show cover", cover));
      else cover();
      this.note.textContent = `This browser cannot play .${extensionOf(this.file?.name ?? "")} videos; download it to watch it.`;
      return;
    }
    if (plan.show === "original") play(false);
    else if (plan.show === "still") cover();
    else this.media.replaceChildren(this.tapKey(`\u25B6 Load video \xB7 ${this.sizeWords()}`, () => {
      play(true);
    }, "tap play"));
  }
  drawAudio(plan) {
    const src = this.url({});
    if (src === void 0) return;
    const audio = element("audio", { src, controls: "", preload: plan.preload ?? "none" });
    audio.addEventListener("error", () => {
      this.note.textContent = "This browser cannot play this audio; download it to listen.";
    }, { once: true });
    this.media.replaceChildren(audio);
  }
  drawDocument(plan) {
    const src = this.url({});
    const file = this.file;
    if (src === void 0 || file === void 0) return;
    const open = () => {
      this.media.replaceChildren(element("iframe", { src, title: file.name, loading: "lazy", referrerpolicy: "no-referrer" }));
    };
    const tab = element("a", { href: src, target: "_blank", rel: "noopener" }, "Open");
    this.root.querySelector(".bar a")?.before(tab);
    if (plan.show === "original") open();
    else this.media.replaceChildren(this.tapKey(`Show ${KIND_WORDS[this.kind().kind]} \xB7 ${this.sizeWords()}`, open));
  }
  drawText(plan) {
    const show = async () => {
      const file = this.file;
      if (file === void 0 || this.bus === void 0) return;
      this.media.replaceChildren(element("span", { class: "note" }, "Loading\u2026"));
      try {
        const answer = await this.bus.request(CHANNELS.text, { id: file.id });
        const text = typeof answer === "object" && answer !== null ? Reflect.get(answer, "text") : void 0;
        const truncated = typeof answer === "object" && answer !== null && Reflect.get(answer, "truncated") === true;
        if (typeof text !== "string") throw new Error("The extension answered without text.");
        this.media.replaceChildren(this.textView(file.name, text, truncated));
        this.note.textContent = truncated ? "The start of the file; download it for the rest." : "";
      } catch (error) {
        this.media.replaceChildren(element("span", { class: "note" }, `The text could not be read: ${error instanceof Error ? error.message : String(error)}`));
      }
    };
    if (plan.show === "original") void show();
    else this.media.replaceChildren(this.tapKey(`Show text \xB7 ${this.sizeWords()}`, () => {
      void show();
    }));
  }
  textView(name, text, truncated) {
    const extension = extensionOf(name);
    if ((extension === "md" || extension === "markdown") && host?.ui?.renderMarkdownHtml !== void 0) {
      const view = element("div", { class: "markdown formatted-text" });
      view.innerHTML = host.ui.renderMarkdownHtml(text);
      return view;
    }
    if ((extension === "csv" || extension === "tsv") && text.trim() !== "") {
      const rows = parseDelimited(text, extension === "csv" ? "," : "	");
      const [head, ...body] = rows;
      if (head !== void 0) {
        const table = element(
          "table",
          {},
          element("thead", {}, element("tr", {}, ...head.map((cell) => element("th", {}, cell)))),
          element("tbody", {}, ...body.map((row) => element("tr", {}, ...row.map((cell) => element("td", {}, cell)))))
        );
        return element("div", { class: "table" }, table);
      }
    }
    if (extension === "json" && !truncated) {
      try {
        return element("pre", {}, JSON.stringify(JSON.parse(text), null, 2));
      } catch {
      }
    }
    return element("pre", {}, text);
  }
  zoom(src) {
    const ui = host?.ui;
    const name = this.file?.name ?? "";
    if (ui === void 0 || host === void 0) {
      window.open(src, "_blank", "noopener");
      return;
    }
    const html = host.html;
    let handle;
    handle = ui.showDialog({
      label: name,
      presentation: "fullscreen",
      content: html`<div style="position:relative;display:grid;place-items:center;width:100%;height:100%;background:#000">
        <img src=${src} alt=${name} style="max-width:100%;max-height:100%;object-fit:contain" @click=${() => handle?.close()} />
        <button type="button" style="position:absolute;top:12px;right:12px;padding:8px 14px;border-radius:999px;border:0;background:#fffd;font:inherit;cursor:pointer" @click=${() => handle?.close()}>Close</button>
      </div>`
    });
  }
};
function defineCard() {
  if (customElements.get(CARD_TAG) === void 0) customElements.define(CARD_TAG, FilePreviewCard);
}

// src/settings.ts
var STORAGE_KEY = "pi-web-file-preview.settings";
function connection() {
  const value = typeof navigator === "undefined" ? void 0 : Reflect.get(navigator, "connection");
  return typeof value === "object" && value !== null ? value : void 0;
}
function touchDevice() {
  return typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
}
var PreviewSettingsStore = class {
  constructor(storage = typeof localStorage === "undefined" ? void 0 : localStorage) {
    this.storage = storage;
    this.listeners = /* @__PURE__ */ new Set();
    this.current = this.read();
    connection()?.addEventListener?.("change", () => {
      this.tell();
    });
    if (typeof window !== "undefined") {
      window.addEventListener("storage", (event) => {
        if (event.key !== STORAGE_KEY && event.key !== null) return;
        this.current = this.read();
        this.tell();
      });
    }
  }
  read() {
    try {
      const raw = this.storage?.getItem(STORAGE_KEY);
      return parseSettings(raw === null || raw === void 0 ? void 0 : JSON.parse(raw));
    } catch {
      return parseSettings(void 0);
    }
  }
  get settings() {
    return this.current;
  }
  /** What the browser says about the network now. */
  network() {
    return classifyConnection(connection());
  }
  /** The tier this device is on now, by the reader's choice for an unknown network. */
  tier() {
    return tierFor(this.network(), this.current, touchDevice());
  }
  policy() {
    return this.current[this.tier()];
  }
  save(settings) {
    this.current = parseSettings(settings);
    try {
      this.storage?.setItem(STORAGE_KEY, JSON.stringify(this.current));
    } catch {
    }
    this.tell();
  }
  reset() {
    try {
      this.storage?.removeItem(STORAGE_KEY);
    } catch {
    }
    this.current = parseSettings(void 0);
    this.tell();
  }
  subscribe(listener) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
  tell() {
    for (const listener of [...this.listeners]) {
      try {
        listener();
      } catch (error) {
        console.error("[file-preview] a settings listener threw", error);
      }
    }
  }
};

// src/pi-web-plugin.ts
function previewEntryOf(payload) {
  if (typeof payload !== "object" || payload === null) return void 0;
  const files = Reflect.get(payload, "files");
  if (!Array.isArray(files)) return void 0;
  const text = (value, key) => {
    const field = typeof value === "object" && value !== null ? Reflect.get(value, key) : void 0;
    return typeof field === "string" ? field : void 0;
  };
  const caption = text(payload, "caption");
  return {
    files: files.flatMap((value) => {
      const id = text(value, "id");
      const name = text(value, "name");
      const modifiedAt = text(value, "modifiedAt");
      const size = typeof value === "object" && value !== null ? Reflect.get(value, "size") : void 0;
      if (id === void 0 || name === void 0 || modifiedAt === void 0 || typeof size !== "number") return [];
      return [{ id, name, size, modifiedAt }];
    }),
    ...caption === void 0 || caption === "" ? {} : { caption }
  };
}
var NETWORK_WORDS = { unmetered: "Wi-Fi or wired", metered: "cellular or data saver", unknown: "not reported by this browser" };
var TIER_FIELDS = [
  { key: "images", label: "Images", options: [["full", "The image, up to the size limit"], ["thumbnail", "A small preview; the image on tap"], ["tap", "Nothing until tapped"]] },
  { key: "videos", label: "Videos", options: [["ready", "Cover and player, ready to play"], ["cover", "Cover only; the video on tap"], ["tap", "Nothing until tapped"]] },
  { key: "audio", label: "Audio", options: [["ready", "Player reads the length"], ["tap", "Player reads nothing until played"]] },
  { key: "documents", label: "PDFs and web pages", options: [["show", "Open in place, up to the size limit"], ["tap", "On tap"]] },
  { key: "text", label: `Text and code (${formatBytes(TEXT_READ_BYTES)} at most)`, options: [["show", "Show"], ["tap", "On tap"]] }
];
function settingsPage(html, store, context) {
  const settings = store.settings;
  const save = (next) => {
    store.save(next);
    context.host.requestRender();
  };
  const tierSection = (tier, title) => {
    const policy = settings[tier];
    const set = (patch) => {
      save({ ...settings, [tier]: { ...policy, ...patch } });
    };
    return html`<fieldset style="border:1px solid var(--pi-border);border-radius:var(--pi-radius-lg,10px);padding:var(--pi-space-3,12px);margin:0 0 var(--pi-space-4,16px);min-inline-size:0">
      <legend style="font-weight:600;padding:0 6px">${title}</legend>
      ${TIER_FIELDS.map((field) => html`<label style="display:flex;flex-wrap:wrap;gap:4px 8px;align-items:center;margin:8px 0">
        <span style="flex:1 1 9rem">${field.label}</span>
        <select style="flex:1 1 14rem;min-width:0;max-width:100%" .value=${policy[field.key]} @change=${(event) => {
      set({ [field.key]: event.target.value });
    }}>
          ${field.options.map(([value, words]) => html`<option value=${value} ?selected=${policy[field.key] === value}>${words}</option>`)}
        </select>
      </label>`)}
      <label style="display:flex;flex-wrap:wrap;gap:4px 8px;align-items:center;margin:8px 0">
        <span style="flex:1 1 9rem">Size limit (MB)</span>
        <input style="flex:1 1 14rem;min-width:0;max-width:100%" type="number" min="0" step="1" .value=${String(policy.autoLimitMB)} @change=${(event) => {
      const value = Number(event.target.value);
      if (Number.isFinite(value) && value >= 0) set({ autoLimitMB: value });
    }} />
      </label>
    </fieldset>`;
  };
  const network = store.network();
  return html`<div style="padding:var(--pi-space-4,16px);max-width:760px;box-sizing:border-box">
    <p style="margin-top:0">What a file the agent shows loads by itself on this device. Everything can always be loaded with a tap or downloaded; these choices stay in this browser.</p>
    <p>Network now: <strong>${NETWORK_WORDS[network]}</strong>. Previews follow the <strong>${store.tier() === "metered" ? "cellular" : "Wi-Fi"}</strong> choices.</p>
    ${tierSection("unmetered", "On Wi-Fi or a wired network")}
    ${tierSection("metered", "On cellular, or with data saver on")}
    <label style="display:flex;flex-wrap:wrap;gap:4px 8px;align-items:center;margin:8px 0 var(--pi-space-4,16px)">
      <span style="flex:1 1 9rem">When the browser does not say</span>
      <select style="flex:1 1 14rem;min-width:0;max-width:100%" @change=${(event) => {
    save({ ...settings, unknownAs: event.target.value });
  }}>
        <option value="auto" ?selected=${settings.unknownAs === "auto"}>Cellular on a phone or tablet, Wi-Fi elsewhere</option>
        <option value="metered" ?selected=${settings.unknownAs === "metered"}>Treat it as cellular</option>
        <option value="unmetered" ?selected=${settings.unknownAs === "unmetered"}>Treat it as Wi-Fi</option>
      </select>
    </label>
    <p style="color:var(--pi-muted)">Safari and Firefox do not report Wi-Fi or cellular; Chrome on Android does. Turning on the system's data saver counts as cellular everywhere it is reported.</p>
    <button type="button" @click=${() => {
    store.reset();
    context.host.requestRender();
  }}>Reset to defaults</button>
  </div>`;
}
var plugin = {
  apiVersion: 2,
  name: "File preview",
  activate: (context) => {
    const store = new PreviewSettingsStore();
    setCardHost({ store, html: context.html, ui: context.ui });
    defineCard();
    const html = context.html;
    return {
      contributions: {
        // The previews stand on their own row, after the turn's tool events: the extension writes an
        // entry once the turn showed its files. The tool's own row stays the host's card.
        messageRenderers: [{
          id: "previews",
          tag: ENTRY_TYPE,
          render: (view) => {
            const entry = previewEntryOf(view.payload);
            if (entry === void 0 || entry.files.length === 0) return html`<small>This preview could not be read.</small>`;
            const bus = view.session?.bus;
            return html`<div style="display:grid;grid-template-columns:minmax(0,1fr);gap:var(--pi-space-2,8px);min-width:0">
              ${entry.caption === void 0 ? "" : html`<div style="font-weight:600">${entry.caption}</div>`}
              ${entry.files.map((file) => html`<pi-file-preview-card .view=${{ file, bus }}></pi-file-preview-card>`)}
            </div>`;
          }
        }],
        globalPanels: [{
          id: "settings",
          title: "File preview",
          icon: context.svg`<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="4" width="18" height="16" rx="2"></rect><path d="m3 16 5-5 4 4 3-3 6 6"></path><circle cx="15.5" cy="9" r="1.5"></circle></svg>`,
          render: (panel) => settingsPage(html, store, panel)
        }]
      }
    };
  }
};
var pi_web_plugin_default = plugin;
export {
  pi_web_plugin_default as default,
  previewEntryOf
};
