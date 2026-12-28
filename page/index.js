import { createWidget, widget, prop, align, text_style, getTextLayout, setStatusBarVisible } from '@zos/ui'
import { getDeviceInfo, SCREEN_SHAPE_SQUARE } from '@zos/device'
import { onKey, offKey, KEY_SELECT, KEY_EVENT_CLICK } from '@zos/interaction'
import { openAssetsSync, readSync, closeSync, statAssetsSync, O_RDONLY } from '@zos/fs'
import { getText } from '@zos/i18n'
import { Vibrator } from '@zos/sensor'

// The quotes live in assets/raw/quotes.json and are read from the app's
// read-only /assets file system root. Replace that file to change the data.
const QUOTES_PATH = 'raw/quotes.json'

// quotes.json is over a megabyte, far more than the watch runtime can hold (and
// far more than it can scan at start up), so the file is never loaded, parsed or
// walked end to end. A window of a couple of kilobytes is read from a random
// offset and the sayings inside that window are collected, which keeps memory and
// work constant no matter how large the database grows.
const WINDOW_SIZE = 2048

// A saying that falls outside this size range can never be shown, so
// scripts/check-quotes.mjs fails the build if any saying does. The database
// holds sayings from 1 byte ("%") to 300 bytes, so the window is wide enough
// for all of them. Keep the two in step.
const MIN_QUOTE_BYTES = 1
const MAX_QUOTE_BYTES = 1024

const BACKGROUND_COLOR = 0x101014
const ACCENT_COLOR = 0xe8a33d
const ACCENT_PRESS_COLOR = 0xc8862c
const ACCENT_TEXT_COLOR = 0x17130c
const QUOTE_COLOR = 0xf4f0e6
const SOURCE_COLOR = 0x9a9484

// Shown only when quotes.json is missing or cannot be parsed, so the button
// still works while you are setting up your own database.
const FALLBACK_QUOTES = [
  'A pleasant surprise is waiting for you.',
  'Good things come to those who keep moving.',
  'Your hard work will soon pay off.',
  'The best view comes after the hardest climb.',
]

const EMPTY_BYTES = new Uint8Array(0)
const ATTRIBUTION_SEPARATOR = ' -- '

let currentQuote = ''
let prepared = null
let page = 0
let quoteWidget = null
let sourceWidget = null
let pageWidget = null
let buttonWidget = null
let buttonBox = null
let quoteBox = null
let keyCallback = null
let vibrator = null
let layoutWorks = true

// Decoding one character at a time leaves the runtime holding a string node per
// character, which costs tens of megabytes on a file this size. Collecting the
// code units and converting them in batches keeps the live set close to the
// decoded text itself.
const CODE_UNITS_PER_BATCH = 2048

function codeUnitsToString(units, length) {
  if (length === 0) return ''
  let text = ''
  for (let start = 0; start < length; start += CODE_UNITS_PER_BATCH) {
    const end = start + CODE_UNITS_PER_BATCH < length ? start + CODE_UNITS_PER_BATCH : length
    text += String.fromCharCode.apply(null, units.slice(start, end))
  }
  return text
}

// Decodes a complete run of UTF-8 bytes. The scanner never cuts a saying in the
// middle of a character, so no carry is needed here.
function decodeUtf8(bytes) {
  const units = []
  let i = 0
  while (i < bytes.length) {
    const b = bytes[i]
    if (b < 0x80) {
      units.push(b)
      i += 1
      continue
    }

    const extra = b >= 0xf0 ? 3 : b >= 0xe0 ? 2 : b >= 0xc0 ? 1 : 0
    if (extra === 0 || i + extra >= bytes.length) {
      i += 1
      continue
    }

    let point = b & (0x3f >> extra)
    for (let j = 1; j <= extra; j++) point = (point << 6) | (bytes[i + j] & 0x3f)
    i += extra + 1

    if (point < 0x80 || point > 0x10ffff) continue
    if (point >= 0xd800 && point <= 0xdfff) continue

    if (point < 0x10000) {
      units.push(point)
    } else {
      point -= 0x10000
      units.push(0xd800 + (point >> 10), 0xdc00 + (point & 0x3ff))
    }
  }
  return codeUnitsToString(units, units.length)
}

function unescapeJson(raw) {
  if (raw.indexOf('\\') < 0) return raw
  try {
    const value = JSON.parse('"' + raw + '"')
    if (typeof value === 'string') return value
  } catch (error) {}
  return raw
}

function isSpaceByte(b) {
  return b === 0x20 || b === 0x09 || b === 0x0a || b === 0x0d
}

// A value literal can only begin after '[', ',' or ':' (whitespace aside): a
// key begins after '{' and ends before ':' instead.
function isValueStart(bytes, quoteIndex) {
  let before = quoteIndex - 1
  while (before >= 0 && isSpaceByte(bytes[before])) before -= 1
  if (before < 0) return false
  const open = bytes[before]
  return open === 0x5b || open === 0x2c || open === 0x3a
}

// True when the quote at `quoteIndex` is a value rather than an object key: the
// byte before the opening quote is '[', ',' or ':', and the byte after the
// closing quote is ',', ']' or '}'.
function isValueLiteral(bytes, length, quoteIndex, closeIndex) {
  let before = quoteIndex - 1
  while (before >= 0 && isSpaceByte(bytes[before])) before -= 1
  if (before < 0) return false
  const open = bytes[before]
  if (open !== 0x5b && open !== 0x2c && open !== 0x3a) return false

  let after = closeIndex + 1
  while (after < length && (bytes[after] === 0x20 || bytes[after] === 0x09 || bytes[after] === 0x0a || bytes[after] === 0x0d)) after += 1
  if (after >= length) return false
  return bytes[after] === 0x2c || bytes[after] === 0x5d || bytes[after] === 0x7d
}

// Collects the string literals that both start and end inside the window. A
// literal touching either edge may be cut in half, so it is ignored.
//
// A window can begin in the middle of a saying. Starting a literal at every
// quote would pair that saying's closing quote with the next saying's opening
// quote, and every pair after that would stay off by one, so a window that
// began inside a saying yielded nothing. A literal only starts where a JSON
// value can start, which resynchronises on the next real saying.
function quotesInWindow(bytes, length) {
  const found = []
  let start = -1
  let escaped = false

  for (let i = 0; i < length; i++) {
    const b = bytes[i]
    if (start < 0) {
      if (b === 0x22 && isValueStart(bytes, i)) {
        start = i + 1
        escaped = false
      }
      continue
    }
    if (escaped) {
      escaped = false
      continue
    }
    if (b === 0x5c) {
      escaped = true
      continue
    }
    if (b === 0x22) {
      const size = i - start
      if (
        start > 1 &&
        size >= MIN_QUOTE_BYTES &&
        size <= MAX_QUOTE_BYTES &&
        isValueLiteral(bytes, length, start - 1, i)
      ) {
        const value = unescapeJson(decodeUtf8(bytes.subarray(start, i))).trim()
        if (value) found.push(value)
      }
      start = -1
    }
  }

  return found
}

function fallbackQuote(previous) {
  const others = FALLBACK_QUOTES.filter((quote) => quote !== previous)
  const pool = others.length > 0 ? others : FALLBACK_QUOTES
  return pool[Math.floor(Math.random() * pool.length)]
}

function pickDifferent(found, previous) {
  if (found.length === 0) return ''
  const others = found.filter((quote) => quote !== previous)
  const pool = others.length > 0 ? others : found
  return pool[Math.floor(Math.random() * pool.length)]
}

const READ_ATTEMPTS = 8
const SEQUENTIAL_CHUNKS = 4

// Why the last attempt to read quotes.json failed, kept for diagnostics and
// written to the watch log when the reason changes.
let lastLoadError = ''

function noteLoadError(reason) {
  if (lastLoadError === reason) return
  lastLoadError = reason
  console.log('fortune: ' + QUOTES_PATH + ' not loaded - ' + reason)
}

function isValidHandle(handle) {
  if (typeof handle === 'number') return handle >= 0
  return handle !== null && handle !== undefined && typeof handle === 'object'
}

function safeClose(handle) {
  if (!isValidHandle(handle)) return
  try {
    closeSync(handle)
  } catch (error) {}
}

// Some firmware versions report 0 (or nothing) after a read that still filled
// the buffer. Treat the buffer as valid whenever it holds sayings, not only
// when the return value looks positive.
function pickFromBuffer(bytes, bytesRead, length, previous) {
  let used = length
  if (typeof bytesRead === 'number' && bytesRead > 0) {
    const read = Math.floor(bytesRead)
    used = read < length ? read : length
  }
  if (used <= 0) return ''
  const found = quotesInWindow(bytes, used)
  if (found.length === 0) return ''
  return pickDifferent(found, previous)
}

function readAtPosition(fd, buffer, bytes, position, length, previous) {
  let bytesRead
  try {
    bytesRead = readSync({ fd, buffer, options: { position, length } })
  } catch (error) {
    return { threw: true, pick: '' }
  }
  return { threw: false, pick: pickFromBuffer(bytes, bytesRead, length, previous) }
}

function quoteFileSize() {
  try {
    const stat = statAssetsSync({ path: QUOTES_PATH })
    if (!stat || typeof stat.size !== 'number' || !(stat.size > 0)) {
      noteLoadError(stat ? 'bad file size' : 'missing file')
      return 0
    }
    return stat.size
  } catch (error) {
    noteLoadError('stat failed')
    return 0
  }
}

function openQuoteFile() {
  let handle = null
  try {
    handle = openAssetsSync({ path: QUOTES_PATH, flag: O_RDONLY })
  } catch (error) {}
  if (isValidHandle(handle)) return handle
  try {
    // The flag is optional, and older firmware may reject an explicit flag.
    handle = openAssetsSync({ path: QUOTES_PATH })
  } catch (error) {
    return null
  }
  return isValidHandle(handle) ? handle : null
}

// Reads a few windows from the start of the file with plain sequential reads,
// without any seek or position. Used when positioned reads are not supported.
function sequentialPick(previous) {
  const fd = openQuoteFile()
  if (!isValidHandle(fd)) {
    noteLoadError('open failed')
    return ''
  }
  let lastSeen = ''
  let readError = false
  try {
    const buffer = new ArrayBuffer(WINDOW_SIZE)
    const bytes = new Uint8Array(buffer)
    for (let chunk = 0; chunk < SEQUENTIAL_CHUNKS; chunk++) {
      let bytesRead
      try {
        bytesRead = readSync({ fd, buffer })
      } catch (error) {
        readError = true
        break
      }
      const pick = pickFromBuffer(bytes, bytesRead, WINDOW_SIZE, previous)
      if (pick) {
        if (pick !== previous) return pick
        lastSeen = pick
      }
      if (typeof bytesRead === 'number' && bytesRead > 0 && bytesRead < WINDOW_SIZE) break
    }
  } finally {
    safeClose(fd)
  }
  if (!lastSeen) noteLoadError(readError ? 'read failed' : 'no sayings found')
  return lastSeen
}

// Reads a window of the file from a random offset and returns one of the sayings
// inside it. `previous` is avoided so pressing the button changes the saying.
function sampleQuote(previous) {
  try {
    const size = quoteFileSize()
    if (size <= 0) return fallbackQuote(previous)

    const fd = openQuoteFile()
    if (!isValidHandle(fd)) {
      noteLoadError('open failed')
      return fallbackQuote(previous)
    }

    try {
      const buffer = new ArrayBuffer(WINDOW_SIZE)
      const bytes = new Uint8Array(buffer)

      // A database no larger than one window is read whole: there is no random
      // offset to pick, and an offset inside a saying would only yield fragments.
      if (size <= WINDOW_SIZE) {
        const result = readAtPosition(fd, buffer, bytes, 0, size, previous)
        if (!result.threw && result.pick) {
          lastLoadError = ''
          return result.pick
        }
      } else {
        let lastSeen = ''
        for (let attempt = 0; attempt < READ_ATTEMPTS; attempt++) {
          const position = Math.floor(Math.random() * (size - WINDOW_SIZE))
          const result = readAtPosition(fd, buffer, bytes, position, WINDOW_SIZE, previous)
          if (result.threw) break
          if (!result.pick) continue
          if (result.pick !== previous) {
            lastLoadError = ''
            return result.pick
          }
          lastSeen = result.pick
        }
        if (lastSeen) {
          lastLoadError = ''
          return lastSeen
        }
      }
    } finally {
      // A close failure must never discard a saying that was already read.
      safeClose(fd)
    }

    const pick = sequentialPick(previous)
    if (pick) {
      lastLoadError = ''
      return pick
    }
    if (!lastLoadError) noteLoadError('no sayings found')
  } catch (error) {
    noteLoadError('error: ' + error)
  }
  return fallbackQuote(previous)
}

// Shown when the watch has no translation file for its language. getText then
// returns the key itself, which must never reach the screen.
const DEFAULT_TEXT = {
  title: 'FORTUNE COOKIE',
  newFortune: 'NEW FORTUNE',
  nextPage: 'NEXT PAGE',
}

function t(key) {
  try {
    const value = getText(key)
    if (typeof value === 'string' && value && value !== key) return value
  } catch (error) {}
  return DEFAULT_TEXT[key] || key
}

// Fallback estimate used only when getTextLayout is unavailable or fails: the
// width of a character is approximated from its code point and shape.
function glyphWidth(ch, size) {
  const code = ch.charCodeAt(0)
  if (code >= 0x2e80) return size
  if (ch === ' ') return size * 0.3
  if ('iljI.,:;! \'"|`()[]'.indexOf(ch) >= 0) return size * 0.3
  if ('mwMW@%&'.indexOf(ch) >= 0) return size * 0.9
  if (code >= 0x41 && code <= 0x5a) return size * 0.62
  return size * 0.55
}

function countLines(text, size, maxWidth) {
  const words = text.split(' ')
  let lines = 1
  let lineWidth = 0

  for (let i = 0; i < words.length; i++) {
    const word = words[i]
    if (word === '') continue

    let wordWidth = 0
    for (let j = 0; j < word.length; j++) wordWidth += glyphWidth(word[j], size)

    if (wordWidth > maxWidth) {
      if (lineWidth > 0) {
        lines += 1
        lineWidth = 0
      }
      let chunk = 0
      for (let j = 0; j < word.length; j++) {
        const width = glyphWidth(word[j], size)
        if (chunk + width > maxWidth && chunk > 0) {
          lines += 1
          chunk = 0
        }
        chunk += width
      }
      lineWidth = chunk
      continue
    }

    const spaceWidth = size * 0.3
    if (lineWidth === 0) lineWidth = wordWidth
    else if (lineWidth + spaceWidth + wordWidth <= maxWidth) lineWidth += spaceWidth + wordWidth
    else {
      lines += 1
      lineWidth = wordWidth
    }
  }

  return lines
}

// The height the runtime itself will use for `text` at `size` in a box `width`
// wide. The runtime's own layout is used when it is available, because the
// approximation above is only close: a long word or a narrow device can still
// overflow a height it said would fit.
function textHeight(text, size, width) {
  if (layoutWorks) {
    try {
      const layout = getTextLayout(text, { text_size: size, text_width: width, wrapped: 1 })
      if (layout && layout.result >= 0 && typeof layout.height === 'number' && layout.height > 0) {
        return layout.height
      }
    } catch (error) {
      layoutWorks = false
    }
  }
  return countLines(text, size, width) * Math.round(size * 1.4)
}

function fitQuote(text, width, height, baseSize, minSize) {
  let size = baseSize
  while (size > minSize) {
    if (textHeight(text, size, width) <= height) return size
    size -= 2
  }
  return minSize
}

// Splits a saying into the words that still fit the height. The longest prefix
// that fits is found by bisection, so a long saying costs a handful of layout
// measurements rather than one per word.
function splitIntoPages(text, size, width, height) {
  const words = text.split(' ')
  const pages = []
  let start = 0

  while (start < words.length) {
    let low = start + 1
    let high = words.length
    while (low < high) {
      const middle = Math.ceil((low + high) / 2)
      const candidate = words.slice(start, middle).join(' ')
      if (textHeight(candidate, size, width) <= height) low = middle
      else high = middle - 1
    }
    pages.push(words.slice(start, low).join(' '))
    start = low
  }

  return pages
}

// Splits "-- Author" off the end of a saying so it can be shown in a smaller
// line under the quote. When the attribution is too tall for the space it gets,
// it stays part of the saying instead, so nothing is ever clipped away.
function splitAttribution(text) {
  const index = text.lastIndexOf(ATTRIBUTION_SEPARATOR)
  if (index <= 0) return { text, attribution: '' }
  const main = text.slice(0, index).trim()
  const attribution = text.slice(index + ATTRIBUTION_SEPARATOR.length).trim()
  if (!main || !attribution) return { text, attribution: '' }
  return { text: main, attribution: '-- ' + attribution }
}

function prepareQuote(quote) {
  const split = splitAttribution(quote)
  let main = split.text
  let attribution = ''
  let sourceHeight = 0

  if (split.attribution) {
    const measured = textHeight(split.attribution, quoteBox.sourceSize, quoteBox.width)
    if (measured <= quoteBox.sourceMaxHeight) {
      attribution = split.attribution
      sourceHeight = measured + quoteBox.sourceGap
    } else {
      main = quote
    }
  }

  const height = quoteBox.height - sourceHeight
  const size = fitQuote(main, quoteBox.width, height, quoteBox.baseSize, quoteBox.minSize)
  const pages =
    textHeight(main, size, quoteBox.width) <= height
      ? [main]
      : splitIntoPages(main, size, quoteBox.width, height)

  return { attribution, pages, sourceHeight, size }
}

function buzz() {
  if (!vibrator) return
  try {
    vibrator.start()
  } catch (error) {}
}

function applyQuote() {
  if (!prepared || !quoteWidget) return
  const position = Math.min(page, prepared.pages.length - 1)
  const lastPage = position === prepared.pages.length - 1

  // Reserve the attribution space on every page so the quote is centred in
  // the area that prepareQuote measured, and the last page cannot overlap it.
  quoteWidget.setProperty(prop.MORE, {
    x: quoteBox.x,
    y: quoteBox.y,
    w: quoteBox.width,
    h: quoteBox.height - prepared.sourceHeight,
    text: prepared.pages[position],
    text_size: prepared.size,
  })
  if (sourceWidget) {
    sourceWidget.setProperty(prop.MORE, { text: lastPage ? prepared.attribution : '' })
  }
  if (pageWidget) {
    pageWidget.setProperty(prop.MORE, {
      text: prepared.pages.length > 1 ? position + 1 + ' / ' + prepared.pages.length : '',
    })
  }
  if (buttonWidget && buttonBox) {
    // A BUTTON update must repeat its geometry (x, y, w, h), or the runtime
    // redraws the text with the defaults.
    buttonWidget.setProperty(prop.MORE, {
      x: buttonBox.x,
      y: buttonBox.y,
      w: buttonBox.w,
      h: buttonBox.h,
      radius: buttonBox.radius,
      text_size: buttonBox.textSize,
      text: lastPage ? t('newFortune') : t('nextPage'),
    })
  }
}

// The watch's SELECT key does the same as pressing the button, so the saying can
// be changed without reaching for the screen.
function handleKey(key, event) {
  if (key === KEY_SELECT && event === KEY_EVENT_CLICK) {
    showQuote()
    return true
  }
  return false
}

// A saying that does not fit is split into pages; the button shows the next page
// first and only draws a new saying from the last page.
function showQuote() {
  if (!prepared) return
  if (page < prepared.pages.length - 1) {
    page += 1
    applyQuote()
    buzz()
    return
  }
  currentQuote = sampleQuote(currentQuote)
  prepared = prepareQuote(currentQuote)
  page = 0
  applyQuote()
  buzz()
}

Page({
  onInit() {
    currentQuote = sampleQuote('')
  },

  build() {
    const info = getDeviceInfo()
    const width = info.width
    const height = info.height
    const scale = width / 480
    // Round screens clip a rectangle near the corners, so the title is centred
    // on the whole screen (instead of the space left of the page indicator) and
    // the button is narrower and higher, keeping its ends inside the circle.
    // Zepp OS reports screenShape as the numeric SCREEN_SHAPE_SQUARE constant;
    // a couple of runtimes expose it as a string instead, and older devices can
    // omit it entirely, so all three forms are handled here.
    const square =
      info.screenShape === SCREEN_SHAPE_SQUARE || info.screenShape === 'square'
    const round =
      info.screenShape === undefined || info.screenShape === null
        ? width === height
        : !square

    // Square screens have a system status bar over the top of the page. Hide
    // it so the title and page counter are visible and the text gets the full
    // screen height.
    if (square) {
      try {
        setStatusBarVisible(false)
      } catch (error) {}
    }

    const margin = Math.round(30 * scale)
    const buttonHeight = Math.round(72 * scale)
    const quoteWidth = width - margin * 2
    const buttonWidth = round ? Math.round(quoteWidth * 0.72) : quoteWidth
    const buttonX = round ? Math.round((width - buttonWidth) / 2) : margin
    let buttonY = height - Math.round(24 * scale) - buttonHeight
    if (round) {
      const radius = width / 2
      const half = buttonWidth / 2
      const bottom = radius + Math.sqrt(radius * radius - half * half) - 3 * scale
      buttonY = Math.round(bottom) - buttonHeight
    }
    const headerHeight = Math.round(24 * scale)
    const headerY = Math.round(26 * scale)
    const quoteY = headerY + headerHeight + Math.round(12 * scale)
    // Leave room between the attribution's last line and the button, so a
    // two-line source cannot touch the button's edge.
    const quoteBottom = buttonY - Math.round(26 * scale)
    // On a round screen, keep the whole quote box inside the circle for its
    // vertical position. The point farthest from the screen centre sets the
    // widest safe rectangle, and the text is measured and paginated with it.
    let boxX = margin
    let boxWidth = quoteWidth
    if (round) {
      const radius = width / 2
      const centerY = height / 2
      const farthest = Math.max(
        Math.abs(quoteY - centerY),
        Math.abs(quoteBottom - centerY)
      )
      const limit = radius - 2 * scale
      const half = farthest < limit ? Math.sqrt(limit * limit - farthest * farthest) : 0
      boxWidth = Math.floor(half * 2)
      boxX = Math.floor((width - boxWidth) / 2)
    }
    const sourceSize = Math.round(16 * scale)

    try {
      vibrator = new Vibrator()
    } catch (error) {
      vibrator = null
    }

    createWidget(widget.FILL_RECT, {
      x: 0,
      y: 0,
      w: width,
      h: height,
      color: BACKGROUND_COLOR,
    })

    createWidget(widget.TEXT, {
      x: round ? 0 : margin,
      y: headerY,
      w: round ? width : quoteWidth - Math.round(96 * scale),
      h: headerHeight,
      color: ACCENT_COLOR,
      text_size: Math.round(19 * scale),
      align_h: align.CENTER_H,
      align_v: align.CENTER_V,
      text: t('title'),
    })

    // The top-right corner is outside the circle on round screens, so the page
    // counter moves to the bottom centre, in the gap left under the button.
    pageWidget = createWidget(widget.TEXT, {
      x: round ? 0 : width - margin - Math.round(96 * scale),
      y: round ? height - Math.round(46 * scale) : headerY,
      w: round ? width : Math.round(96 * scale),
      h: headerHeight,
      color: SOURCE_COLOR,
      text_size: Math.round(15 * scale),
      align_h: round ? align.CENTER_H : align.RIGHT,
      align_v: align.CENTER_V,
      text: '',
    })

    quoteBox = {
      x: boxX,
      y: quoteY,
      width: boxWidth,
      height: quoteBottom - quoteY,
      baseSize: Math.round(34 * scale),
      // The text never shrinks past this size; a saying that still does not
      // fit is split into pages instead, so it stays readable on a small watch.
      minSize: Math.round(28 * scale),
      sourceSize: sourceSize,
      sourceGap: Math.round(8 * scale),
      sourceMaxHeight: Math.round((quoteBottom - quoteY) * 0.4),
    }

    if (!currentQuote) currentQuote = sampleQuote('')
    prepared = prepareQuote(currentQuote)
    page = 0

    quoteWidget = createWidget(widget.TEXT, {
      x: quoteBox.x,
      y: quoteBox.y,
      w: quoteBox.width,
      h: quoteBox.height,
      color: QUOTE_COLOR,
      text_size: prepared.size,
      align_h: align.CENTER_H,
      align_v: align.CENTER_V,
      text_style: text_style.WRAP,
      text: '',
    })

    // The attribution may wrap to two lines, so it gets the whole reserved
    // area (bottom-aligned) instead of a single line's height.
    sourceWidget = createWidget(widget.TEXT, {
      x: quoteBox.x,
      y: quoteBottom - quoteBox.sourceMaxHeight,
      w: quoteBox.width,
      h: quoteBox.sourceMaxHeight,
      color: SOURCE_COLOR,
      text_size: sourceSize,
      align_h: align.RIGHT,
      align_v: align.BOTTOM,
      text_style: text_style.WRAP,
      text: '',
    })

    if (!keyCallback) {
      keyCallback = handleKey
      onKey({ callback: keyCallback })
    }

    buttonBox = {
      x: buttonX,
      y: buttonY,
      w: buttonWidth,
      h: buttonHeight,
      radius: Math.round(buttonHeight / 2),
      textSize: Math.round(26 * scale),
    }
    buttonWidget = createWidget(widget.BUTTON, {
      x: buttonBox.x,
      y: buttonBox.y,
      w: buttonBox.w,
      h: buttonBox.h,
      radius: buttonBox.radius,
      normal_color: ACCENT_COLOR,
      press_color: ACCENT_PRESS_COLOR,
      color: ACCENT_TEXT_COLOR,
      text_size: buttonBox.textSize,
      text: '',
      click_func: showQuote,
    })

    applyQuote()
  },

  onDestroy() {
    if (keyCallback) {
      offKey({ callback: keyCallback })
      keyCallback = null
    }
    quoteWidget = null
    sourceWidget = null
    pageWidget = null
    buttonWidget = null
    buttonBox = null
    quoteBox = null
    prepared = null
    vibrator = null
  },
})
