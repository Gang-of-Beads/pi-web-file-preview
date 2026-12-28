# Changelog

## Unreleased

- Close or archive a session while previews are loading without sending late file details to the closed session. Reopening a conversation still restores its previews from the saved tool results.

## 0.1.1

- **Go to → File preview** is drawn as PI WEB's own list, like the Updates page: a group per network, each kind of file a row of short options with what the chosen one does under it, the size limit as 1, 5, 25 or 100 MB, and Reset under the last group.
- A card on a page that cannot load the files the agent shows now says to reload the page, or to update PI WEB on the machine whose address you opened, instead of "Update PI WEB on this machine": the usual cause is a page left open across an update, or one opened from another machine.

## 0.1.0

- First release. The agent shows files with `show_file`, and PI WEB draws them natively in the transcript: images (full screen on tap), video and audio in the browser's players with seeking, PDFs and web pages in place, Markdown, CSV, JSON and other text, and a download for every file. A HEIC photo or an AVI video gets a preview the agent's machine makes, with the original as a download.
- Nothing loads until a card is near the screen, and then only what **Go to → File preview** allows on this device's network: by default the full image and a ready player on Wi-Fi, thumbnails and covers on cellular or with data saver, the rest on tap.
- The files travel on PI WEB's extension bus: the page asks by id, the extension names the file, and PI WEB streams it with byte ranges under its own preview rules, also from a remote machine.
