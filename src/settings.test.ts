// @vitest-environment happy-dom

import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "./networkPolicy.js";
import { PreviewSettingsStore } from "./settings.js";

function memoryStorage(): Pick<Storage, "getItem" | "setItem" | "removeItem"> {
  const values = new Map<string, string>();
  return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => { values.set(key, value); }, removeItem: (key) => { values.delete(key); } };
}

describe("the loading choices", () => {
  it("are saved for this browser and read back by the next page", () => {
    const storage = memoryStorage();
    new PreviewSettingsStore(storage).save({ ...DEFAULT_SETTINGS, unknownAs: "metered" });
    expect(new PreviewSettingsStore(storage).settings.unknownAs).toBe("metered");
  });

  it("follow a choice another tab saved, and tell the previews", () => {
    const storage = memoryStorage();
    const here = new PreviewSettingsStore(storage);
    let told = 0;
    here.subscribe(() => { told += 1; });
    new PreviewSettingsStore(storage).save({ ...DEFAULT_SETTINGS, unknownAs: "unmetered" });
    window.dispatchEvent(new StorageEvent("storage", { key: "pi-web-file-preview.settings" }));
    expect(here.settings.unknownAs).toBe("unmetered");
    expect(told).toBe(1);
    window.dispatchEvent(new StorageEvent("storage", { key: "something-else" }));
    expect(told).toBe(1);
    storage.removeItem("pi-web-file-preview.settings");
    window.dispatchEvent(new StorageEvent("storage", { key: null }));
    expect(here.settings).toEqual(DEFAULT_SETTINGS);
    expect(told).toBe(2);
  });

  it("go back to the defaults on reset", () => {
    const storage = memoryStorage();
    const store = new PreviewSettingsStore(storage);
    store.save({ ...DEFAULT_SETTINGS, unknownAs: "metered" });
    store.reset();
    expect(store.settings).toEqual(DEFAULT_SETTINGS);
    expect(new PreviewSettingsStore(storage).settings).toEqual(DEFAULT_SETTINGS);
  });
});
