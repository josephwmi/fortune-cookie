# Fortune Cookie (Zepp OS / Amazfit)

A small Zepp OS mini program: it shows a random saying from a JSON quote database
and has a **NEW FORTUNE** button at the bottom for another one.

## Quote database

Quotes are bundled as `assets/raw/quotes.json` and read at runtime from the app's
read-only `/assets/raw` directory. You can replace that file with your own
database and rebuild. Three formats are accepted:

```json
["First saying.", "Second saying."]
```

```json
[{ "text": "First saying." }, { "text": "Second saying." }]
```

```json
{ "quotes": ["First saying.", "Second saying."] }
```

```json
{ "wisdom": ["First saying."], "humor": ["Second saying."] }
```

An object may also be a category map like the classic fortune files: every
property that holds an array of sayings is read and all of them are mixed
together. Sayings may use `text`, `quote`, `saying` or `fortune` as the field
name. The file
is read in 16 KB chunks and decoded as it is read, so there is no fixed size
limit. The whole file, its decoded text and the parsed list all live in the mini
program's memory at once, so keep it to a few hundred kilobytes at most. If the
file is missing or cannot be parsed, the app falls back to a few built-in sayings
so the button still works.

## Build

```bash
npm install -g @zeppos/zeus-cli
zeus build
```

The build output goes to `dist/`. Copy the resulting `.zab` file to your phone and
open it with the Zepp app to install, or use:

```bash
zeus dev       # build and run in the simulator
zeus preview   # show a QR code to install on a real watch
```

Before publishing to the Zepp store, replace the placeholder `appId`
(`1000000`) in `app.json` with the app ID assigned in the developer console.

## Layout

- `app.json` — manifest; one `watch` target covering the common Amazfit devices.
- `app.js` — app entry point.
- `page/index.js` — the page: reads the quotes, draws the text and the button.
- `assets/raw/quotes.json` — the quote database.
- `assets/watch/icon.png` — app icon.
