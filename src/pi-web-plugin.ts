import type { GlobalPanelContext, HtmlTemplateTag, MessageRendererViewModel, PiWebPlugin, PluginHostUi, PluginListGroup, PluginListModel, PluginListRow } from "@gang-of-beads/pi-web-plugin-api/plugin-api";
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

const NETWORK_WORDS = { unmetered: "Wi-Fi or wired", metered: "Cellular or data saver", unknown: "Not reported" } as const;

type Option = readonly [id: string, label: string, detail: string];
type TierField = keyof Omit<TierPolicy, "autoLimitMB">;

/** Short labels for the row's buttons; the detail line says what the chosen one does. */
const TIER_FIELDS: readonly { key: TierField; title: string; options: readonly Option[] }[] = [
  { key: "images", title: "Images", options: [
    ["full", "Full", "The image itself, up to the size limit."],
    ["thumbnail", "Preview", "A small preview; the image on tap."],
    ["tap", "Tap", "Nothing until tapped."],
  ] },
  { key: "videos", title: "Videos", options: [
    ["ready", "Ready", "Cover and player; the player reads only what it needs to start."],
    ["cover", "Cover", "The cover; the video on tap."],
    ["tap", "Tap", "Nothing until tapped."],
  ] },
  { key: "audio", title: "Audio", options: [
    ["ready", "Ready", "The player reads the length."],
    ["tap", "Tap", "The player reads nothing until played."],
  ] },
  { key: "documents", title: "PDFs and web pages", options: [
    ["show", "Show", "Open in place, up to the size limit."],
    ["tap", "Tap", "On tap."],
  ] },
  { key: "text", title: "Text and code", options: [
    ["show", "Show", `Shown in place; at most ${formatBytes(TEXT_READ_BYTES)} is read.`],
    ["tap", "Tap", `On tap; at most ${formatBytes(TEXT_READ_BYTES)} is read.`],
  ] },
];

const LIMITS_MB = [1, 5, 25, 100] as const;

const UNKNOWN_OPTIONS: readonly Option[] = [
  ["auto", "Auto", "Cellular on a phone or tablet, Wi-Fi elsewhere."],
  ["metered", "Cellular", "Counted as cellular."],
  ["unmetered", "Wi-Fi", "Counted as Wi-Fi."],
];

function choiceRow(id: string, title: string, options: readonly Option[], selected: string, onSelect: (id: string) => void, extra?: string): PluginListRow {
  const chosen = options.find(([optionId]) => optionId === selected);
  const detail = [chosen?.[2], extra].filter((part) => part !== undefined).join(" ");
  return {
    id,
    title,
    ...(chosen === undefined ? {} : { value: chosen[1] }),
    ...(detail === "" ? {} : { detail }),
    choice: { options: options.map(([optionId, label]) => ({ id: optionId, label })), selected, onSelect: (next) => { if (next !== selected) onSelect(next); } },
  };
}

/** The settings page as the host's list: a device group, then one group per network tier with a row per kind of file; each row shows the chosen option as its value and what it does as its detail. */
export function settingsListModel(settings: PreviewSettings, network: keyof typeof NETWORK_WORDS, tier: "unmetered" | "metered", save: (next: PreviewSettings) => void, reset: () => void): PluginListModel {
  const tierGroup = (key: "unmetered" | "metered", heading: string): PluginListGroup => {
    const policy = settings[key];
    const set = (patch: Partial<TierPolicy>): void => { save({ ...settings, [key]: { ...policy, ...patch } }); };
    const limits: readonly Option[] = LIMITS_MB.map((mb) => [String(mb), `${String(mb)} MB`, "Above it a photo, PDF or page waits for a tap; a preview or cover still loads."] as const);
    return {
      id: key,
      heading,
      rows: [
        ...TIER_FIELDS.map((field) => choiceRow(`${key}:${field.key}`, field.title, field.options, policy[field.key], (id) => { set({ [field.key]: id } as Partial<TierPolicy>); })),
        choiceRow(`${key}:limit`, "Size limit", limits, String(policy.autoLimitMB), (id) => { set({ autoLimitMB: Number(id) }); }),
      ],
    };
  };
  return {
    read: "ready",
    words: { empty: "", reading: "", failed: "", stale: "" },
    groups: [
      {
        id: "network",
        heading: "This device",
        rows: [
          { id: "network:now", title: "Network now", value: NETWORK_WORDS[network], detail: `Previews follow the ${tier === "metered" ? "cellular" : "Wi-Fi"} choices.` },
          choiceRow("network:unknown", "When the browser does not say", UNKNOWN_OPTIONS, settings.unknownAs, (id) => { save({ ...settings, unknownAs: id as PreviewSettings["unknownAs"] }); }, "Chrome on Android reports the network; Safari and Firefox do not. Data saver counts as cellular."),
        ],
      },
      tierGroup("unmetered", "On Wi-Fi or a wired network"),
      { ...tierGroup("metered", "On cellular, or with data saver on"), actions: [{ id: "reset", label: "Reset to defaults", run: reset }] },
    ],
    notes: ["Everything can always be loaded with a tap or downloaded. These choices stay in this browser."],
  };
}

function settingsPage(html: HtmlTemplateTag, ui: PluginHostUi | undefined, store: PreviewSettingsStore, context: GlobalPanelContext) {
  if (ui?.renderList === undefined) return html`<p class="muted">This page needs a newer PI WEB on this device.</p>`;
  const redraw = (): void => { context.host.requestRender(); };
  return ui.renderList(settingsListModel(store.settings, store.network(), store.tier(), (next) => { store.save(next); redraw(); }, () => { store.reset(); redraw(); }));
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
          render: (panel) => settingsPage(html, context.ui, store, panel),
        }],
      },
    };
  },
};

export default plugin;
