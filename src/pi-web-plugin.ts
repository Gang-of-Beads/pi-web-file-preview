import type { GlobalPanelContext, HtmlTemplateTag, MessageRendererViewModel, PiWebPlugin } from "@gang-of-beads/pi-web-plugin-api/plugin-api";
import { ENTRY_TYPE, formatBytes, TEXT_READ_BYTES } from "./fileKinds.js";
import type { PreviewSettings, TierPolicy } from "./networkPolicy.js";
import { defineCard, setCardHost, type PageFile } from "./previewCard.js";
import { PreviewSettingsStore } from "./settings.js";

/**
 * File preview: the files the agent shows with `show_file`, drawn natively in the transcript, and a
 * page in Go to where this device chooses what loads by itself on Wi-Fi and on cellular.
 */

/** The files a preview entry carries; read defensively, since a session file is anyone's to edit. */
export function previewEntryOf(payload: unknown): { files: PageFile[]; caption?: string } | undefined {
  if (typeof payload !== "object" || payload === null) return undefined;
  const files: unknown = Reflect.get(payload, "files");
  if (!Array.isArray(files)) return undefined;
  const text = (value: unknown, key: string): string | undefined => {
    const field: unknown = typeof value === "object" && value !== null ? Reflect.get(value, key) : undefined;
    return typeof field === "string" ? field : undefined;
  };
  const caption = text(payload, "caption");
  return {
    files: files.flatMap((value: unknown): PageFile[] => {
      const id = text(value, "id");
      const name = text(value, "name");
      const modifiedAt = text(value, "modifiedAt");
      const size: unknown = typeof value === "object" && value !== null ? Reflect.get(value, "size") : undefined;
      if (id === undefined || name === undefined || modifiedAt === undefined || typeof size !== "number") return [];
      return [{ id, name, size, modifiedAt }];
    }),
    ...(caption === undefined || caption === "" ? {} : { caption }),
  };
}

const NETWORK_WORDS = { unmetered: "Wi-Fi or wired", metered: "cellular or data saver", unknown: "not reported by this browser" } as const;

const TIER_FIELDS: readonly { key: keyof Omit<TierPolicy, "autoLimitMB">; label: string; options: readonly (readonly [string, string])[] }[] = [
  { key: "images", label: "Images", options: [["full", "The image, up to the size limit"], ["thumbnail", "A small preview; the image on tap"], ["tap", "Nothing until tapped"]] },
  { key: "videos", label: "Videos", options: [["ready", "Cover and player, ready to play"], ["cover", "Cover only; the video on tap"], ["tap", "Nothing until tapped"]] },
  { key: "audio", label: "Audio", options: [["ready", "Player reads the length"], ["tap", "Player reads nothing until played"]] },
  { key: "documents", label: "PDFs and web pages", options: [["show", "Open in place, up to the size limit"], ["tap", "On tap"]] },
  { key: "text", label: `Text and code (${formatBytes(TEXT_READ_BYTES)} at most)`, options: [["show", "Show"], ["tap", "On tap"]] },
];

function settingsPage(html: HtmlTemplateTag, store: PreviewSettingsStore, context: GlobalPanelContext) {
  const settings = store.settings;
  const save = (next: PreviewSettings): void => {
    store.save(next);
    context.host.requestRender();
  };
  const tierSection = (tier: "unmetered" | "metered", title: string) => {
    const policy = settings[tier];
    const set = (patch: Partial<TierPolicy>): void => { save({ ...settings, [tier]: { ...policy, ...patch } }); };
    return html`<fieldset style="border:1px solid var(--pi-border);border-radius:var(--pi-radius-lg,10px);padding:var(--pi-space-3,12px);margin:0 0 var(--pi-space-4,16px);min-inline-size:0">
      <legend style="font-weight:600;padding:0 6px">${title}</legend>
      ${TIER_FIELDS.map((field) => html`<label style="display:flex;flex-wrap:wrap;gap:4px 8px;align-items:center;margin:8px 0">
        <span style="flex:1 1 9rem">${field.label}</span>
        <select style="flex:1 1 14rem;min-width:0;max-width:100%" .value=${policy[field.key]} @change=${(event: Event) => { set({ [field.key]: (event.target as HTMLSelectElement).value } as Partial<TierPolicy>); }}>
          ${field.options.map(([value, words]) => html`<option value=${value} ?selected=${policy[field.key] === value}>${words}</option>`)}
        </select>
      </label>`)}
      <label style="display:flex;flex-wrap:wrap;gap:4px 8px;align-items:center;margin:8px 0">
        <span style="flex:1 1 9rem">Size limit (MB)</span>
        <input style="flex:1 1 14rem;min-width:0;max-width:100%" type="number" min="0" step="1" .value=${String(policy.autoLimitMB)} @change=${(event: Event) => { const value = Number((event.target as HTMLInputElement).value); if (Number.isFinite(value) && value >= 0) set({ autoLimitMB: value }); }} />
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
      <select style="flex:1 1 14rem;min-width:0;max-width:100%" @change=${(event: Event) => { save({ ...settings, unknownAs: (event.target as HTMLSelectElement).value as PreviewSettings["unknownAs"] }); }}>
        <option value="auto" ?selected=${settings.unknownAs === "auto"}>Cellular on a phone or tablet, Wi-Fi elsewhere</option>
        <option value="metered" ?selected=${settings.unknownAs === "metered"}>Treat it as cellular</option>
        <option value="unmetered" ?selected=${settings.unknownAs === "unmetered"}>Treat it as Wi-Fi</option>
      </select>
    </label>
    <p style="color:var(--pi-muted)">Safari and Firefox do not report Wi-Fi or cellular; Chrome on Android does. Turning on the system's data saver counts as cellular everywhere it is reported.</p>
    <button type="button" @click=${() => { store.reset(); context.host.requestRender(); }}>Reset to defaults</button>
  </div>`;
}

const plugin: PiWebPlugin = {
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
          render: (view: MessageRendererViewModel) => {
            const entry = previewEntryOf(view.payload);
            if (entry === undefined || entry.files.length === 0) return html`<small>This preview could not be read.</small>`;
            const bus = view.session?.bus;
            return html`<div style="display:grid;grid-template-columns:minmax(0,1fr);gap:var(--pi-space-2,8px);min-width:0">
              ${entry.caption === undefined ? "" : html`<div style="font-weight:600">${entry.caption}</div>`}
              ${entry.files.map((file) => html`<pi-file-preview-card .view=${{ file, bus }}></pi-file-preview-card>`)}
            </div>`;
          },
        }],
        globalPanels: [{
          id: "settings",
          title: "File preview",
          icon: context.svg`<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="4" width="18" height="16" rx="2"></rect><path d="m3 16 5-5 4 4 3-3 6 6"></path><circle cx="15.5" cy="9" r="1.5"></circle></svg>`,
          render: (panel) => settingsPage(html, store, panel),
        }],
      },
    };
  },
};

export default plugin;
