import type { FileKind } from "./fileKinds.js";

/**
 * What loads by itself, on which network. The reader chooses per tier (Wi-Fi or wired, and
 * cellular or data saver); this module only reads the network and applies the choice, so the rules
 * can be enumerated without a browser.
 *
 * Browsers say little about the network. `navigator.connection.type` (wifi, cellular) exists only in
 * Chrome on Android and ChromeOS; Safari and Firefox say nothing, which is `unknown`, and the reader
 * picks what unknown counts as. The data saver switch (`saveData`) always counts as cellular.
 */

export type NetworkClass = "unmetered" | "metered" | "unknown";
export type Tier = "unmetered" | "metered";

export interface ConnectionFacts {
  readonly type?: string | undefined;
  readonly saveData?: boolean | undefined;
  readonly effectiveType?: string | undefined;
}

export function classifyConnection(connection: ConnectionFacts | undefined): NetworkClass {
  if (connection === undefined) return "unknown";
  if (connection.saveData === true) return "metered";
  if (connection.type === "wifi" || connection.type === "ethernet" || connection.type === "wimax") return "unmetered";
  if (connection.type === "cellular" || connection.type === "bluetooth") return "metered";
  // A link this slow is treated as one that costs, whatever carries it.
  if (connection.effectiveType === "slow-2g" || connection.effectiveType === "2g") return "metered";
  return "unknown";
}

export interface TierPolicy {
  /** `full`: the photo itself up to the limit; `thumbnail`: a small WebP, the photo on tap; `tap`: nothing until tapped. */
  readonly images: "full" | "thumbnail" | "tap";
  /** `ready`: cover and the player, which reads only what it needs to start; `cover`: the cover, the video on tap; `tap`: nothing until tapped. */
  readonly videos: "ready" | "cover" | "tap";
  /** `ready`: the player reads the length and start; `tap`: the player reads nothing until played. */
  readonly audio: "ready" | "tap";
  /** PDFs and web pages: `show` opens them in place up to the limit; `tap`: on tap. */
  readonly documents: "show" | "tap";
  /** Text and code, at most `TEXT_READ_BYTES` of it: `show` or `tap`. */
  readonly text: "show" | "tap";
  /** Above this a photo, PDF or page does not load by itself; a thumbnail or cover still may. */
  readonly autoLimitMB: number;
}

export interface PreviewSettings {
  readonly unmetered: TierPolicy;
  readonly metered: TierPolicy;
  /** What a network the browser says nothing about counts as; `auto`: cellular on a touch device, Wi-Fi elsewhere. */
  readonly unknownAs: "auto" | "metered" | "unmetered";
}

export const DEFAULT_SETTINGS: PreviewSettings = {
  unmetered: { images: "full", videos: "ready", audio: "ready", documents: "show", text: "show", autoLimitMB: 25 },
  metered: { images: "thumbnail", videos: "cover", audio: "tap", documents: "tap", text: "show", autoLimitMB: 1 },
  unknownAs: "auto",
};

export function tierFor(network: NetworkClass, settings: PreviewSettings, touchDevice: boolean): Tier {
  if (network !== "unknown") return network;
  if (settings.unknownAs !== "auto") return settings.unknownAs;
  return touchDevice ? "metered" : "unmetered";
}

function pick<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === "string" && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

function tierOf(value: unknown, fallback: TierPolicy): TierPolicy {
  const fields = typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
  const limit = fields["autoLimitMB"];
  return {
    images: pick(fields["images"], ["full", "thumbnail", "tap"], fallback.images),
    videos: pick(fields["videos"], ["ready", "cover", "tap"], fallback.videos),
    audio: pick(fields["audio"], ["ready", "tap"], fallback.audio),
    documents: pick(fields["documents"], ["show", "tap"], fallback.documents),
    text: pick(fields["text"], ["show", "tap"], fallback.text),
    autoLimitMB: typeof limit === "number" && Number.isFinite(limit) && limit >= 0 && limit <= 10_000 ? limit : fallback.autoLimitMB,
  };
}

/** Stored settings read field by field: a field that is missing or wrong keeps its default, the rest stand. */
export function parseSettings(value: unknown): PreviewSettings {
  const fields = typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
  return {
    unmetered: tierOf(fields["unmetered"], DEFAULT_SETTINGS.unmetered),
    metered: tierOf(fields["metered"], DEFAULT_SETTINGS.metered),
    unknownAs: pick(fields["unknownAs"], ["auto", "metered", "unmetered"], DEFAULT_SETTINGS.unknownAs),
  };
}

/**
 * What a preview shows before the reader asks: the file itself (`original`), only its still
 * (`still`; the file on tap), or a key to tap (`tap`). `preload` is the media element's.
 */
export interface Plan {
  readonly show: "original" | "still" | "tap";
  readonly preload?: "metadata" | "none";
}

/** A photo this small costs less than making a thumbnail of it. */
export const SMALL_BYTES = 100 * 1024;

export function planFor(file: { readonly size: number } & FileKind, policy: TierPolicy): Plan {
  const withinLimit = file.size <= policy.autoLimitMB * 1024 * 1024;
  const stillOr = (fallback: Plan): Plan => (file.still ? { show: "still" } : fallback);
  switch (file.kind) {
    case "image":
      if (policy.images === "tap") return { show: "tap" };
      if (!file.inline) return stillOr({ show: "tap" });
      if (file.size <= SMALL_BYTES) return { show: "original" };
      if (policy.images === "full" && withinLimit) return { show: "original" };
      return stillOr({ show: "tap" });
    case "video":
      if (policy.videos === "tap") return { show: "tap" };
      // The player reads only the start and the index with `metadata`, so no size limit applies.
      if (!file.inline || policy.videos === "cover") return stillOr({ show: "tap" });
      return { show: "original", preload: "metadata" };
    case "audio":
      // The native player is drawn either way; `none` reads nothing until it is played.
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
