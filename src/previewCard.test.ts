// @vitest-environment happy-dom

import type { PluginSessionBus } from "@gang-of-beads/pi-web-plugin-api/plugin-api";
import { html } from "lit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CHANNELS } from "./fileKinds.js";
import { DEFAULT_SETTINGS } from "./networkPolicy.js";
import { CARD_TAG, defineCard, parseDelimited, setCardHost, type FilePreviewCard, type PageFile } from "./previewCard.js";
import { PreviewSettingsStore } from "./settings.js";

const MB = 1024 * 1024;

function memoryStorage(): Pick<Storage, "getItem" | "setItem" | "removeItem"> {
  const values = new Map<string, string>();
  return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => { values.set(key, value); }, removeItem: (key) => { values.delete(key); } };
}

function fakeBus(answers: Record<string, unknown> = {}): PluginSessionBus & { asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    state: () => ({ known: false }),
    onState: () => () => undefined,
    on: () => () => undefined,
    request: (channel, input) => { asked.push(channel); return channel in answers ? Promise.resolve(answers[channel]) : Promise.reject(new Error(`no answer for ${JSON.stringify(input)}`)); },
    resourceUrl: (channel, input, options) => `/r/${channel}?${new URLSearchParams({ input: JSON.stringify(input), ...(options?.download === true ? { download: "1" } : {}) }).toString()}`,
  };
}

let store: PreviewSettingsStore;
beforeEach(() => {
  vi.stubGlobal("IntersectionObserver", undefined);
  store = new PreviewSettingsStore(memoryStorage());
  setCardHost({ store, html, ui: { renderMarkdownHtml: (markdown: string) => `<h1>${markdown.replace(/^# /u, "")}</h1>`, showDialog: () => ({ close: () => undefined }) } as never });
  defineCard();
});
afterEach(() => { document.body.replaceChildren(); vi.unstubAllGlobals(); });

async function card(file: Partial<PageFile> & { name: string }, bus: PluginSessionBus | undefined = fakeBus()): Promise<ShadowRoot> {
  const node = document.createElement(CARD_TAG) as FilePreviewCard;
  node.view = { file: { id: "f1", size: 1000, modifiedAt: "2026-12-02T00:00:00.000Z", ...file }, bus };
  document.body.append(node);
  await new Promise((resolve) => setTimeout(resolve, 0));
  return node.shadowRoot!;
}

const input = (src: string | null | undefined): unknown => JSON.parse(new URL(src ?? "", "http://x").searchParams.get("input") ?? "null");

describe("a shown file's card", () => {
  it("offers a download of every file, and nothing else for a type the browser cannot draw", async () => {
    const root = await card({ name: "build.zip", size: 3 * MB });
    const download = root.querySelector("a[download]");
    expect(download?.getAttribute("href")).toContain("download=1");
    expect(download?.getAttribute("download")).toBe("build.zip");
    expect(root.querySelector(".media")).toBeNull();
    expect(root.querySelector(".meta")?.textContent).toBe("3.0 MB · file");
  });

  it("on Wi-Fi draws the photo itself, which opens full screen", async () => {
    store.save({ ...DEFAULT_SETTINGS, unknownAs: "unmetered" });
    const root = await card({ name: "shot.png", size: 2 * MB });
    const image = root.querySelector("img");
    expect(input(image?.getAttribute("src"))).toEqual({ id: "f1", v: "2026-12-02T00:00:00.000Z" });
  });

  it("on cellular draws a thumbnail and loads the photo only when asked", async () => {
    store.save({ ...DEFAULT_SETTINGS, unknownAs: "metered" });
    const root = await card({ name: "shot.png", size: 2 * MB });
    expect(input(root.querySelector("img")?.getAttribute("src"))).toMatchObject({ rep: "still" });
    const full = [...root.querySelectorAll("button")].find((button) => button.textContent?.startsWith("Full size"));
    expect(full?.textContent).toBe("Full size · 2.0 MB");
    full?.click();
    expect(input(root.querySelector("img")?.getAttribute("src"))).toEqual({ id: "f1", v: "2026-12-02T00:00:00.000Z" });
  });

  it("on cellular shows a video's cover and starts it only on tap; on Wi-Fi the player is ready", async () => {
    store.save({ ...DEFAULT_SETTINGS, unknownAs: "metered" });
    const metered = await card({ name: "demo.mp4", size: 80 * MB });
    expect(metered.querySelector("video")).toBeNull();
    expect(input(metered.querySelector("img")?.getAttribute("src"))).toMatchObject({ rep: "still" });
    metered.querySelector<HTMLButtonElement>("button.play")?.click();
    expect(metered.querySelector("video")?.getAttribute("preload")).toBe("auto");

    store.save({ ...DEFAULT_SETTINGS, unknownAs: "unmetered" });
    const wifi = await card({ name: "demo.mp4", size: 80 * MB });
    const video = wifi.querySelector("video");
    expect(video?.getAttribute("preload")).toBe("metadata");
    expect(input(video?.getAttribute("poster"))).toMatchObject({ rep: "still" });
  });

  it("asks the extension for a video's facts and writes them on its line", async () => {
    const bus = fakeBus({ [CHANNELS.info]: { size: 80 * MB, width: 1920, height: 1080, durationS: 83 } });
    const root = await card({ name: "demo.mp4", size: 80 * MB }, bus);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(root.querySelector(".meta")?.textContent).toBe("80 MB · video · 1:23 · 1920×1080");
  });

  it("draws text from the bus: markdown rendered, CSV as a table, and says when it is only the start", async () => {
    const markdown = await card({ name: "notes.md" }, fakeBus({ [CHANNELS.text]: { text: "# Plan", truncated: false } }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(markdown.querySelector(".markdown h1")?.textContent).toBe("Plan");

    const csv = await card({ name: "rows.csv" }, fakeBus({ [CHANNELS.text]: { text: "a,b\n1,\"x,y\"\n", truncated: true } }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect([...csv.querySelectorAll("td")].map((cell) => cell.textContent)).toEqual(["1", "x,y"]);
    expect(csv.querySelector(".note")?.textContent).toContain("The start of the file");
  });

  it("opens a PDF in place on Wi-Fi and on tap on cellular, with a link to open it on its own", async () => {
    store.save({ ...DEFAULT_SETTINGS, unknownAs: "metered" });
    const root = await card({ name: "spec.pdf", size: 2 * MB });
    expect(root.querySelector("iframe")).toBeNull();
    expect(root.querySelector("a[target=_blank]")).not.toBeNull();
    root.querySelector<HTMLButtonElement>("button.tap")?.click();
    expect(root.querySelector("iframe")).not.toBeNull();
  });

  it("says to update PI WEB where the host serves no resources, and loads nothing", async () => {
    const bus = fakeBus();
    const root = await card({ name: "shot.png" }, { ...bus, resourceUrl: undefined } as unknown as PluginSessionBus);
    expect(root.querySelector(".note")?.textContent).toContain("Reload it, or update PI WEB");
    expect(root.querySelector("img, a[download]")).toBeNull();
    expect(bus.asked).toEqual([]);
  });

  it("keeps what it loaded when the row is drawn again for the same file", async () => {
    store.save({ ...DEFAULT_SETTINGS, unknownAs: "unmetered" });
    const root = await card({ name: "shot.png", size: 2 * MB });
    const image = root.querySelector("img");
    const node = root.host as FilePreviewCard;
    node.view = { file: { id: "f1", name: "shot.png", size: 2 * MB, modifiedAt: "2026-12-02T00:00:00.000Z" }, bus: fakeBus() };
    expect(root.querySelector("img")).toBe(image);
  });
});

describe("delimited text", () => {
  it("honours quotes, doubled quotes and both line ends, up to a row limit", () => {
    expect(parseDelimited("a,\"b,\"\"c\"\"\"\r\nd,e", ",")).toEqual([["a", "b,\"c\""], ["d", "e"]]);
    expect(parseDelimited("x\ty\n1\t2\n3\t4\n", "\t", 2)).toEqual([["x", "y"], ["1", "2"]]);
  });
});
