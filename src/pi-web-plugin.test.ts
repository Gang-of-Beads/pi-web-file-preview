// @vitest-environment happy-dom

import { html, svg } from "lit";
import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, type PreviewSettings } from "./networkPolicy.js";
import plugin, { previewEntryOf, settingsListModel } from "./pi-web-plugin.js";

describe("the previews row", () => {
  const activated = plugin.activate({ apiVersion: 2, pluginId: "file-preview", runtimePluginId: "file-preview", html, svg });
  const renderer = activated.contributions.messageRenderers?.[0];

  it("claims the extension's entries, and the Go to page is there for the settings", () => {
    expect(renderer?.tag).toBe("file-preview");
    expect(activated.contributions.toolRenderers).toBeUndefined();
    expect(activated.contributions.globalPanels?.map((panel) => panel.title)).toEqual(["File preview"]);
  });

  it("reads each file by id, without anything else a session file might carry", () => {
    expect(previewEntryOf({ caption: "Run 3", files: [{ id: "a", name: "x.png", path: "/secret/x.png", size: 3, modifiedAt: "t" }, { id: 1 }, "junk"] })).toEqual({
      caption: "Run 3",
      files: [{ id: "a", name: "x.png", size: 3, modifiedAt: "t" }],
    });
    expect(previewEntryOf({ files: "nope" })).toBeUndefined();
    expect(previewEntryOf(null)).toBeUndefined();
  });
});

describe("the settings page", () => {
  const model = (settings = DEFAULT_SETTINGS, saved: PreviewSettings[] = [], resets: number[] = []) =>
    settingsListModel(settings, "unknown", "metered", (next) => { saved.push(next); }, () => { resets.push(1); });

  it("is the host's list: the device, then each network, every kind of file a choice of short options", () => {
    const groups = model().groups;
    expect(groups.map((group) => group.heading)).toEqual(["This device", "On Wi-Fi or a wired network", "On cellular, or with data saver on"]);
    expect(groups[1]?.rows.map((row) => row.title)).toEqual(["Images", "Videos", "Audio", "PDFs and web pages", "Text and code", "Size limit"]);
    expect(groups[0]?.rows[0]).toMatchObject({ title: "Network now", value: "Not reported", detail: "Previews follow the cellular choices." });
    const images = groups[2]?.rows[0];
    expect(images).toMatchObject({ value: "Preview", detail: "A small preview; the image on tap." });
    expect(images?.choice?.options.map((option) => option.label)).toEqual(["Full", "Preview", "Tap"]);
    for (const group of groups.slice(1)) for (const row of group.rows.slice(0, 5)) expect(row.choice?.options.length).toBeGreaterThan(0);
    expect(groups[1]?.rows[5]).toMatchObject({ value: "25 MB" });
  });

  it("saves only a different choice, in the tier it belongs to, and resets from the last group", () => {
    const saved: PreviewSettings[] = [];
    const resets: number[] = [];
    const groups = model(DEFAULT_SETTINGS, saved, resets).groups;
    groups[2]?.rows[0]?.choice?.onSelect("thumbnail");
    groups[2]?.rows[1]?.choice?.onSelect("ready");
    groups[1]?.rows[5]?.choice?.onSelect("5");
    groups[0]?.rows[1]?.choice?.onSelect("unmetered");
    expect(saved.map((next) => [next.metered.videos, next.unmetered.autoLimitMB, next.unknownAs])).toEqual([["ready", 25, "auto"], ["cover", 5, "auto"], ["cover", 25, "unmetered"]]);
    groups[2]?.actions?.[0]?.run();
    expect(resets).toEqual([1]);
  });

  it("chooses no size button for a limit saved before the buttons, and still names none falsely", () => {
    const row = model({ ...DEFAULT_SETTINGS, unmetered: { ...DEFAULT_SETTINGS.unmetered, autoLimitMB: 40 } }).groups[1]?.rows[5];
    expect(row?.choice?.selected).toBe("40");
    expect(row?.value).toBeUndefined();
  });
});
