# pi-web-file-preview

A Pi package that lets the agent show you files in [PI WEB](https://github.com/Gang-of-Beads/pi-web), drawn the way your browser draws them: photos, videos and audio that play and seek, PDFs, web pages, text and code. Every file can be downloaded, and a type the browser cannot draw is offered as a download.

```sh
pi install npm:@gang-of-beads/pi-web-file-preview
```

It needs PI WEB `2.202612.3` or later, which has extension-bus resource channels (plugin API `0.1.0-alpha.11`). On an older PI WEB the cards say so and load nothing.

## What the agent gets

One tool, `show_file`:

```json
{ "paths": ["out/demo.mp4", "/tmp/chart.png"], "caption": "Run 3" }
```

Paths are relative to the session's folder or absolute, anywhere the agent can read (an output in `/tmp` too), up to 12 at once. The agent hears one line per file shown and the reason for each it could not show. In the terminal the tool still answers; nothing draws the file there.

## What you see

| Type | Drawn as | Before you tap |
|---|---|---|
| Images: PNG, JPEG, GIF, WebP, AVIF, BMP, ICO, SVG | the image, full screen on tap | the image, or a 640-pixel WebP thumbnail |
| Images the browser cannot show: HEIC, TIFF | a WebP preview, the original as a download | the preview |
| Video: MP4, MOV, M4V, WebM, OGV, MKV | the browser's player, seeking with byte ranges | the cover, or the cover and a player ready to play |
| Video the browser cannot play: AVI, WMV, FLV, MPEG, TS, 3GP | the cover, the video as a download | the cover |
| Audio: MP3, M4A, AAC, FLAC, OGG, WAV | the browser's player | the player, reading nothing or only the length |
| PDF and HTML | in place, and on its own in a tab; HTML runs no scripts | the document, or a key to open it |
| Text and code: Markdown, CSV/TSV, JSON, logs, source files | Markdown rendered, CSV as a table, JSON indented, the rest as text; the first 32 KB | the text, or a key |
| Anything else | a download | nothing |

Covers and thumbnails are made on the agent's machine with its own ffmpeg and ImageMagick, cached by the file's version; a machine without them shows the file without one. Codecs are the browser's: a `.mov` in HEVC plays in Safari, and elsewhere the card says it cannot and offers the download.

## What loads by itself

Nothing loads until a card is near the screen. Then what loads depends on the network this device is on and on your choice, in **Go to → File preview**:

| | On Wi-Fi or wired (default) | On cellular or data saver (default) |
|---|---|---|
| Images | the image, up to 25 MB | a thumbnail; the image on tap |
| Videos | cover and a player that reads only the start | the cover; the video on tap |
| Audio | the player reads the length | the player reads nothing until played |
| PDFs and web pages | open in place, up to 25 MB | on tap |
| Text and code | shown (32 KB at most) | shown (32 KB at most) |

An image smaller than 100 KB loads as it is, since that costs less than its thumbnail. The choices are kept in this browser only, so a phone and a desktop choose apart.

Browsers say little about the network: Chrome on Android reports Wi-Fi or cellular; Safari and Firefox report nothing. For a network the browser does not report, you choose what it counts as; by default a phone or tablet counts as cellular and anything else as Wi-Fi. The system's data saver always counts as cellular.

## How it works

The package is a Pi extension and a PI WEB plugin. The extension gives each shown file an id in the tool's result and answers the page on PI WEB's [extension bus](https://github.com/Gang-of-Beads/pi-web/blob/main/docs/design/extension-bus.md) by that id only:

| Channel | Kind | Answers |
|---|---|---|
| `file-preview:file` | resource | which file an id means (`{ id }`), or its WebP still (`{ id, rep: "still" }`); PI WEB streams it with byte ranges |
| `file-preview:info` | request | the file's size, pixels and duration now |
| `file-preview:text` | request | the start of a text file |
| `file-preview:shown` | state | the files shown in this session, without their paths |

The page never names a path, and PI WEB decides how a file may be shown, by the same type rules and sandbox as a workspace file preview. A remote machine's files stream through the gateway the same way. Ids are rebuilt from the session's own tool results when it starts again, so an old transcript still previews while its files exist.

## Develop

```sh
npm install
npm run check   # typecheck, tests, build, and the committed dist/ is fresh
```

## License

MIT
