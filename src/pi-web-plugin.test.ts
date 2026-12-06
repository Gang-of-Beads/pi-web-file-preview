// @vitest-environment happy-dom

import { html, svg } from "lit";
import { describe, expect, it } from "vitest";
import plugin, { previewEntryOf } from "./pi-web-plugin.js";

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
