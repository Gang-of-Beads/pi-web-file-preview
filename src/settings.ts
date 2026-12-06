import { classifyConnection, parseSettings, tierFor, type ConnectionFacts, type NetworkClass, type PreviewSettings, type Tier, type TierPolicy } from "./networkPolicy.js";

/**
 * The reader's loading choices, kept in this browser: the network is this device's, so a phone and a
 * desktop showing the same session choose apart. Every preview reads the same store and hears its
 * changes, and hears the network change too (Wi-Fi lost on the way out of the house).
 */

const STORAGE_KEY = "pi-web-file-preview.settings";

type Listener = () => void;

interface NetworkInformationLike extends ConnectionFacts {
  addEventListener?(type: "change", listener: () => void): void;
}

function connection(): NetworkInformationLike | undefined {
  const value: unknown = typeof navigator === "undefined" ? undefined : Reflect.get(navigator, "connection");
  return typeof value === "object" && value !== null ? (value as NetworkInformationLike) : undefined;
}

function touchDevice(): boolean {
  return typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
}

export class PreviewSettingsStore {
  private current: PreviewSettings;
  private readonly listeners = new Set<Listener>();

  constructor(private readonly storage: Pick<Storage, "getItem" | "setItem" | "removeItem"> | undefined = typeof localStorage === "undefined" ? undefined : localStorage) {
    this.current = this.read();
    connection()?.addEventListener?.("change", () => { this.tell(); });
    // Another tab of this browser saved: previews here follow it too.
    if (typeof window !== "undefined") {
      window.addEventListener("storage", (event) => {
        if (event.key !== STORAGE_KEY && event.key !== null) return;
        this.current = this.read();
        this.tell();
      });
    }
  }

  private read(): PreviewSettings {
    try {
      const raw = this.storage?.getItem(STORAGE_KEY);
      return parseSettings(raw === null || raw === undefined ? undefined : JSON.parse(raw));
    } catch {
      return parseSettings(undefined);
    }
  }

  get settings(): PreviewSettings {
    return this.current;
  }

  /** What the browser says about the network now. */
  network(): NetworkClass {
    return classifyConnection(connection());
  }

  /** The tier this device is on now, by the reader's choice for an unknown network. */
  tier(): Tier {
    return tierFor(this.network(), this.current, touchDevice());
  }

  policy(): TierPolicy {
    return this.current[this.tier()];
  }

  save(settings: PreviewSettings): void {
    this.current = parseSettings(settings);
    try {
      this.storage?.setItem(STORAGE_KEY, JSON.stringify(this.current));
    } catch { /* a browser that stores nothing keeps the choice for this page */ }
    this.tell();
  }

  reset(): void {
    try {
      this.storage?.removeItem(STORAGE_KEY);
    } catch { /* as above */ }
    this.current = parseSettings(undefined);
    this.tell();
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  private tell(): void {
    for (const listener of [...this.listeners]) {
      try {
        listener();
      } catch (error) {
        console.error("[file-preview] a settings listener threw", error);
      }
    }
  }
}
