# Fortune Cookie (Zepp OS / Amazfit)

A small Zepp OS mini program: it shows a random saying from a JSON quote database
and has a **NEW FORTUNE** button at the bottom for another one. The watch's
SELECT key does the same as pressing the button. A small **‹** button on the
left goes back to the saying shown before, up to the last 20 sayings.

Tap **OPTIONS** (or the **FORTUNE COOKIE** title) to open the **OPTIONS** menu.
The menu can pick a mood (**Mix**, **Wise**, **Funny**, **Short**, or
**Favorites**) and turn **Large text** on or off. **Wise** and **Funny** use
groups of the categories in `quotes.json`. **Short** shows sayings under 90
characters. Tap a saying to save it as a favorite, and tap it again to remove
it. The watch keeps up to 50 favorites. **Manage favorites** opens a list of
saved sayings: tap a saying to show it, or tap **EDIT** and then a saying to
remove it. The header shows **REMOVED. TAP TO UNDO.** after a removal; tap it to
restore the saying. **Sort favorites** switches the list between
recent first and A-Z. **Large text** enlarges the main saying, Options menu,
favorites list, share screen and daily widget. The menu also has **Share
saying**, which shows the saying as a QR code for a phone camera to scan. A
saying too long for a clear QR code shows a message instead.

A random pick never repeats one of the last 16 sayings in the same mood. Each
mood also walks through all its 2 KB reading windows before it starts a new
cycle; Favorites shows every favorite once before any favorite repeats. The
first open of a new day shows that day's saying, fixed by the date; later opens
show the last saying. A saying with more pages has a `>` hint next to its page
number (`<` appears after the first page). The mood, text size, favorites, last
saying and history are kept on the watch.

On a watch that supports Zepp OS Widgets, a **Fortune Cookie** widget (swipe
left from the watch face) shows the same daily saying for the current mood. Tap
the widget to open the app. Some newer watch models do not support this kind of
widget; the app still works on them.

When the watch language is Simplified Chinese, the menu and pages use Chinese
text and the sayings come from the Chinese packs in `quotes.json`. Spanish,
French and German translate the menus and controls; sayings stay in English
except in Chinese. Other languages use English.

## Compatibility

Requires Zepp OS **API_LEVEL 2.0 or newer**. Zepp OS 1.0 watches, including the
GTR 3, GTR 3 Pro, GTS 3, GTS 4 mini and Band 7, are not supported: 1.0 firmware
has no API_LEVEL, and a 2.0 mini program does not run there.

Zepp OS 2.0 has no public API that shares text to the phone's share sheet. The
Share screen therefore shows the saying as a QR code; a phone camera can scan
it. The daily widget is a SecondaryWidget, which only some watch models support.

The `watch` target in `app.json` lists 33 models and 87 device sources: every
Amazfit watch in the current builder device database whose `apiLevel` is 2.0 or
newer. Rome is left out on purpose, and source `250` is not in the builder data
at all:

- **Rome** (sources `9830656`, `9830657`, `9830659`) — an unreleased internal
  model with no public product name, so there is no watch to support yet.
- **GTR Mini source `250`** — no such source exists in the builder database;
  the GTR Mini appears there only as `251`.

`.github/workflows/release.yml` builds the package and then runs
`scripts/check-targets.mjs`, which fails if any source in `app.json` is missing
from the package's `manifest.json` (or if the package ships a source `app.json`
does not list).

## Download

Install the current package from the [v1.5.1 release][release]:

[**1139266-Fortune_Cookie-1.5.1-20270101201532.zab**][package] (7.3 MB)

Download the `.zab`, copy it to your phone and open it with the Zepp app, or build
the same package from source — see [Build](#build).

[release]: https://github.com/josephwmi/fortune-cookie/releases/tag/v1.5.1
[package]: https://github.com/josephwmi/fortune-cookie/releases/download/v1.5.1/1139266-Fortune_Cookie-1.5.1-20270101201532.zab

## Quote database

Quotes are bundled as `assets/raw/quotes.json` and read at runtime from the app's
read-only `/assets/raw` directory. You can replace that file with your own
database and rebuild. Four formats are accepted:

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
name.

The file is never loaded or parsed as a whole. Each new saying reads a 2 KB
window at an offset and takes one of the sayings inside that window, so the
watch never holds the whole database in memory, and the file can be as large as
you like. For a full shuffle cycle the app keeps a deck with one byte offset per
2 KB window (about 1,100 numbers for the bundled file); this deck grows slowly
with the file size. If the file is missing or cannot be parsed, the app falls
back to a few built-in sayings so the button still works.

A database no larger than one 2 KB window is read whole in a single read, so a
small custom file (a few hundred bytes) works the same as the full one rather
than falling back to the built-in sayings.

A saying is only shown when it is between 1 and 1024 bytes long, so anything
shorter or longer could sit in the file unseen. `scripts/check-quotes.mjs`
(run by `scripts/build.sh`) parses the file and fails on such a saying, on a
duplicate, on two sayings that are 95% or more the same, on two sayings that are
one word apart and share at least two words (such as "the thief of joy" and
"the thief of happiness"; two-word sayings that share only one word, such as
"Keep cool" and "Keep refrigerated", are not near-duplicates), on a saying with
control characters (such as a backspace from old terminal text), and on invalid
JSON. Each saying must therefore be in the file once, and it must be plain text.

A saying with a trailing ` -- Author` (or `-- Seen on ...`) is drawn on two
lines: the saying itself, and the attribution in a smaller grey line under it.
When the attribution would not fit, it stays at the end of the saying instead.
The text shrinks only down to 28 px on a 480-wide screen (about 21 px on a 360
screen); a saying that still does not fit is split into pages. **NEW FORTUNE** then shows **NEXT PAGE** until the last
page, and the header shows the page number. Standard text uses a 34 px base
and a 28 px minimum on a 480-wide screen; Large text uses 40/34 px and splits
the saying into more pages when needed.

## Build

```bash
scripts/build.sh
```

The script runs `zeus build --png2vg false`. That flag is required: the default
image conversion rewrites every PNG, the app icon included, into a palettised
TGA that the watch's app list and the simulator cannot decode, so the app shows
up without an icon. Build through the script rather than calling `zeus build` or
`zeus dev` directly — both use the default conversion and produce that iconless
package.

After the build, `scripts/build.sh` opens every device package in the new `.zab`
and fails if `assets/icon.png` is not a PNG, so an updated zeus or a renamed flag
cannot quietly bring the iconless package back. The publish script runs the same
check on the package it is about to upload.

The build output goes to `dist/`. Copy the resulting `.zab` file to your phone and
open it with the Zepp app to install, or use:

```bash
zeus preview   # show a QR code to install on a real watch
```

To try the app in the simulator, build with `scripts/build.sh` and install the
resulting `.zab` (or the per-device `device.zip` inside it); `zeus dev` would
rebuild it with the icon-breaking conversion.

Before a release, run the manual check in [docs/watch-test.md](docs/watch-test.md)
on a watch or in the Zepp Simulator. The Node checks use mocks and cannot prove
how the watch runtime draws text or handles system Back.

The app ID (`1139266`) is set in `app.json` under `app.appId`.

The zeus CLI is pinned in `package.json` and `package-lock.json`:

```bash
npm ci
scripts/build.sh
```

`.github/workflows/release.yml` runs the same steps on a tag push (the version
check, the quotes check, the i18n check, the build, the icon check, the loader
benchmark and the page/widget/layout checks) and keeps the resulting `.zab` as
a workflow artifact.

## Releases

A release is tagged `v<version>`, and that tag, `app.json`'s
`app.version.name` and `package.json`'s `version` must all agree;
`scripts/check-version.mjs` fails on a mismatch in both the workflow and the
publish script.

`scripts/publish-release.sh` builds through `scripts/build.sh`, replaces the
single `.zab` asset of the release, downloads it back and compares sha256. It
then points the [Download](#download) link at the new asset with
`scripts/update-readme.mjs`, commits and pushes that change (pass
`--no-readme` to skip it).

## Layout

- `app.json` — manifest; one `watch` target covering every Amazfit Zepp OS 2.0+ watch in the current device database.
- `app.js` — app entry point.
- `page/index.js` — the page: draws the saying, the Previous button and the New Fortune button.
- `page/quote-engine.js` — shared quote loader, shuffle cycles, recent-repeat guard, moods and Chinese groups.
- `page/menu.js` — the options page for moods, favorites, sharing and text size.
- `page/favorites.js` — the favorites list and edit/remove screen.
- `page/share.js` — the share screen with a QR code for the saying.
- `secondary-widget/index.js` — the daily saying widget (SecondaryWidget).
- `page/quote-index.js` — generated byte ranges for the Wise, Funny and Chinese groups; `scripts/build-quote-index.mjs` rebuilds it from `quotes.json`.
- `assets/raw/quotes.json` — the quote database, including the modernWise, modernFunny, zhWise, zhFunny, CC0 proverbs, Project Gutenberg, World English Bible, sundial and other public-domain packs.
- `page/i18n/*.po` — the pages' fixed strings in English, Simplified Chinese, Spanish, French and German.
- `assets/watch/icon.png` — app icon (240×240 PNG; the build scales it to each device's icon size).
- `bench/load.mjs` — runs the real page and quote engine against the real quotes file in Node, including mood groups, favorites, large text, the daily saying, Previous, the recent-repeat guard, Chinese groups and the 360 round long-attributed layout via `scripts/check-small-round.mjs`.
- `bench/pages.mjs` — runs the menu, favorites manager, share screen and daily widget with mocked Zepp OS modules, including undo, sort, Large text, long-saying sharing and screen bounds.
- `bench/page-stack.mjs` — runs the real main, menu, favorites and share pages on a mock watch page stack, to verify favorite return, Back behavior and menu counts.
- `scripts/check-page-layouts.mjs` — runs the page and page-stack checks on 480 round, 360 round, 480 square and 360 square screens.
- `scripts/category-groups.mjs` — the category lists for the Wise and Funny moods, shared by the index builder and the loader bench.
- `docs/watch-test.md` — manual test steps for a real watch or the Zepp Simulator.
- `scripts/check-*.mjs`, `scripts/update-readme.mjs` — the build and release guards (quotes, i18n, version, icon, targets and README links).

[corpora]: https://github.com/dariusk/corpora/blob/master/data/words/proverbs.json
[cc0]: https://creativecommons.org/publicdomain/zero/1.0/
[preston]: https://www.gutenberg.org/ebooks/39281
[aesop]: https://www.gutenberg.org/ebooks/21
[dhammapada]: https://www.gutenberg.org/ebooks/2017
[web]: https://ebible.org/details.php?id=eng-web
[sundials]: https://raw.githubusercontent.com/dariusk/corpora/master/data/words/book_of_sundial_mottoes.json
[clouston]: https://www.gutenberg.org/ebooks/21130
[epictetus]: https://www.gutenberg.org/ebooks/871
[confucius]: https://www.gutenberg.org/ebooks/24055
[rochefoucauld]: https://www.gutenberg.org/ebooks/9105
[franklin]: https://www.gutenberg.org/ebooks/43855
[bierce]: https://www.gutenberg.org/ebooks/972

## Quote source

The sayings in `assets/raw/quotes.json` come from the classic Unix `fortune`
database (Debian's fortunes, including the `debian`, `computers`, `linux` and
`miscellaneous` files). That database is distributed under its own copyright
terms; see the Debian `fortune-mod` package for the exact notices. Replace
`assets/raw/quotes.json` with your own sayings if you redistribute this app.

A further 413 proverbs come from the [Corpora project][corpora] by Darius
Kazemi, released under [CC0 1.0][cc0]. They are in the `proverbs` category and
join the Wise and Mix moods.

Public-domain collections from Project Gutenberg and other sources are in their
own categories. They join the Wise and Mix moods, except `devilsDictionary`,
which joins the Funny and Mix moods:

- `prestonProverbs` — 552 English proverbs from Thomas Preston's *A
  Dictionary of English Proverbs and Proverbial Phrases* ([Project Gutenberg
  ebook 39281][preston]).
- `aesopMorals` — 54 short morals from *Three Hundred Aesop's Fables*,
  translated by George Fyler Townsend ([Project Gutenberg ebook 21][aesop]). Each
  one ends with ` -- Aesop`.
- `dhammapada` — 38 verses from the *Dhammapada*, translated by F. Max Müller
  ([Project Gutenberg ebook 2017][dhammapada]). Each one ends with ` --
  Dhammapada`.
- `bibleProverbs` — 489 verses from the book of Proverbs in the [World English
  Bible][web]. Each one ends with ` -- Proverbs chapter:verse`. The text is
  public domain; "World English Bible" is a trademark.
- `sundialMottoes` — 131 English mottoes and literal translations from *A Book
  of Sundial Mottoes* in the [Corpora project][sundials], released under [CC0
  1.0][cc0]. Each one ends with ` -- Sundial motto`.
- `bookOfWiseSayings` — 191 sayings from W. A. Clouston's *Book of Wise
  Sayings* ([Project Gutenberg ebook 21130][clouston]). Each one ends with its
  source author as given in the book.
- `epictetus` — 20 sayings from *The Golden Sayings of Epictetus*, translated by
  Hastings Crossley ([Project Gutenberg ebook 871][epictetus]). Each one ends
  with ` -- Epictetus`.
- `confucius` — 44 sayings from *The Sayings of Confucius*, translated by
  Leonard Arthur Lyall ([Project Gutenberg ebook 24055][confucius]). Each one
  ends with ` -- The Analects`.
- `laRochefoucauld` — 332 maxims from *Reflections; or Sentences and Moral
  Maxims*, translated by J. Hain Friswell ([Project Gutenberg ebook
  9105][rochefoucauld]). Each one ends with ` -- La Rochefoucauld`.
- `poorRichard` — 15 maxims from Benjamin Franklin's *Franklin's Way to Wealth;
  or, "Poor Richard Improved"* ([Project Gutenberg ebook 43855][franklin]). Each
  one ends with ` -- Poor Richard`.
- `devilsDictionary` — 312 short definitions from Ambrose Bierce's *The Devil's
  Dictionary* ([Project Gutenberg ebook 972][bierce]). Each one ends with ` --
  Ambrose Bierce`.

The Project Gutenberg editions are marked public domain in the USA, and the
sundial mottoes are CC0. The selector dropped footnotes, text over 300 bytes
and near copies of existing sayings. A quality review then removed archaic,
awkward, obscure, offensive and off-topic entries.

The file was cleaned for a wide audience: sayings that were rude, sexual or
abusive, IRC and mailing-list transcripts, and old computer jargon were removed,
together with the whole `debian`, `linux`, `linuxcookie`, `perl` and `computers`
categories. 83 general sayings were added to the `wisdom` category, and near
copies of the same saying were merged down to the cleaner text. Four curated
packs were added in v1.4.0: 17 modern wise sayings, 13 modern funny sayings, 48
Chinese wise sayings and 25 Chinese folk sayings (歇后语). These curated sayings
include an author or source after ` -- `. 13,328 sayings remain, each 1-300
bytes long.
