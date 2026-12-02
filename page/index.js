import { createWidget, widget, prop, align, text_style } from '@zos/ui'
import { getDeviceInfo } from '@zos/device'
import { onKey, offKey, KEY_SELECT, KEY_EVENT_CLICK } from '@zos/interaction'
import { openAssetsSync, readSync, closeSync, statAssetsSync, O_RDONLY } from '@zos/fs'

// The quotes live in assets/raw/quotes.json and are read from the app's
// read-only /assets file system root. Replace that file to change the data.
const QUOTES_PATH = 'raw/quotes.json'

// quotes.json is over a megabyte, far more than the watch runtime can hold (and
// far more than it can scan at start up), so the file is never loaded, parsed or
// walked end to end. A window of a couple of kilobytes is read from a random
// offset and the sayings inside that window are collected, which keeps memory and
// work constant no matter how large the database grows.
const WINDOW_SIZE = 2048
const MIN_QUOTE_BYTES = 40
const MAX_QUOTE_BYTES = 1024

const BACKGROUND_COLOR = 0x101014
const ACCENT_COLOR = 0xe8a33d
const ACCENT_PRESS_COLOR = 0xc8862c
const ACCENT_TEXT_COLOR = 0x17130c
const QUOTE_COLOR = 0xf4f0e6

// Shown only when quotes.json is missing or cannot be parsed, so the button
// still works while you are setting up your own database.
const FALLBACK_QUOTES = [
  'A pleasant surprise is waiting for you.',
  'Good things come to those who keep moving.',
  'Your hard work will soon pay off.',
  'The best view comes after the hardest climb.',
]

const EMPTY_BYTES = new Uint8Array(0)

let currentQuote = ''
let quoteWidget = null
let quoteBox = null
let keyCallback = null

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

// True when the quote at `quoteIndex` is a value rather than an object key: the
// byte before the opening quote is '[', ',' or ':', and the byte after the
// closing quote is ',', ']' or '}'. A window that starts in the middle of a
// saying can pair up the wrong quotes, and this check throws those pairs away;
// it also drops keys, which are followed by ':' rather than by one of these.
function isValueLiteral(bytes, length, quoteIndex, closeIndex) {
  let before = quoteIndex - 1
  while (before >= 0 && (bytes[before] === 0x20 || bytes[before] === 0x09 || bytes[before] === 0x0a || bytes[before] === 0x0d)) before -= 1
  if (before < 0) return false
  const open = bytes[before]
  if (open !== 0x5b && open !== 0x2c && open !== 0x3a) return false

  let after = closeIndex + 1
  while (after < length && (bytes[after] === 0x20 || bytes[after] === 0x09 || bytes[after] === 0x0a || bytes[after] === 0x0d)) after += 1
  if (after >= length) return false
  return bytes[after] === 0x2c || bytes[after] === 0x5d || bytes[after] === 0x7d
}

// Collects the string literals that both start and end inside the window. A
// literal touching either edge may be cut in half, so it is ignored. Very short
// literals are skipped as well: category names are short, sayings are not.
function quotesInWindow(bytes, length) {
  const found = []
  let start = -1
  let escaped = false

  for (let i = 0; i < length; i++) {
    const b = bytes[i]
    if (start < 0) {
      if (b === 0x22) {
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

// Reads a window of the file from a random offset and returns one of the sayings
// inside it. `previous` is avoided so pressing the button changes the saying.
function sampleQuote(previous) {
  let fd = -1
  try {
    const stat = statAssetsSync({ path: QUOTES_PATH })
    const size = stat && typeof stat.size === 'number' ? stat.size : 0
    if (size <= WINDOW_SIZE) return fallbackQuote(previous)

    fd = openAssetsSync({ path: QUOTES_PATH, flag: O_RDONLY })
    if (typeof fd !== 'number' || fd < 0) return fallbackQuote(previous)

    const buffer = new ArrayBuffer(WINDOW_SIZE)
    const bytes = new Uint8Array(buffer)
    let lastSeen = ''

    for (let attempt = 0; attempt < 8; attempt++) {
      const position = Math.floor(Math.random() * (size - WINDOW_SIZE))
      const bytesRead = readSync({ fd, buffer, options: { position, length: WINDOW_SIZE } })
      if (typeof bytesRead !== 'number' || bytesRead <= 0) continue

      const found = quotesInWindow(bytes, bytesRead)
      if (found.length === 0) continue

      const pick = found[Math.floor(Math.random() * found.length)]
      lastSeen = pick
      if (pick !== previous) {
        closeSync(fd)
        return pick
      }
    }

    closeSync(fd)
    fd = -1
    return lastSeen || fallbackQuote(previous)
  } catch (error) {
    if (fd >= 0) {
      try {
        closeSync(fd)
      } catch (closeError) {}
    }
    console.log('fortune: cannot read ' + QUOTES_PATH + ' - ' + error)
    return fallbackQuote(previous)
  }
}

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

function fitTextSize(text, maxWidth, maxHeight, baseSize, minSize) {
  let size = baseSize
  while (size > minSize) {
    const lineHeight = Math.round(size * 1.4)
    if (countLines(text, size, maxWidth) * lineHeight <= maxHeight) break
    size -= 2
  }
  return size > minSize ? size : minSize
}

// The watch's SELECT key does the same as tapping NEW FORTUNE, so the saying can
// be changed without reaching for the screen.
function handleKey(key, event) {
  if (key === KEY_SELECT && event === KEY_EVENT_CLICK) {
    showQuote()
    return true
  }
  return false
}

function showQuote() {
  if (!quoteWidget || !quoteBox) return
  currentQuote = sampleQuote(currentQuote)
  const textSize = fitTextSize(
    currentQuote,
    quoteBox.width,
    quoteBox.height,
    quoteBox.baseSize,
    quoteBox.minSize
  )
  quoteWidget.setProperty(prop.MORE, { text: currentQuote, text_size: textSize })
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

    const margin = Math.round(30 * scale)
    const buttonHeight = Math.round(72 * scale)
    const buttonY = height - Math.round(24 * scale) - buttonHeight
    const headerHeight = Math.round(24 * scale)
    const quoteY = Math.round(26 * scale) + headerHeight + Math.round(12 * scale)
    const quoteWidth = width - margin * 2
    const quoteHeight = buttonY - quoteY - Math.round(18 * scale)

    createWidget(widget.FILL_RECT, {
      x: 0,
      y: 0,
      w: width,
      h: height,
      color: BACKGROUND_COLOR,
    })

    createWidget(widget.TEXT, {
      x: margin,
      y: Math.round(26 * scale),
      w: quoteWidth,
      h: headerHeight,
      color: ACCENT_COLOR,
      text_size: Math.round(19 * scale),
      align_h: align.CENTER_H,
      align_v: align.CENTER_V,
      text: 'FORTUNE COOKIE',
    })

    quoteBox = {
      width: quoteWidth,
      height: quoteHeight,
      baseSize: Math.round(34 * scale),
      minSize: Math.round(15 * scale),
    }

    if (!currentQuote) currentQuote = sampleQuote('')
    quoteWidget = createWidget(widget.TEXT, {
      x: margin,
      y: quoteY,
      w: quoteWidth,
      h: quoteHeight,
      color: QUOTE_COLOR,
      text_size: fitTextSize(
        currentQuote,
        quoteBox.width,
        quoteBox.height,
        quoteBox.baseSize,
        quoteBox.minSize
      ),
      align_h: align.CENTER_H,
      align_v: align.CENTER_V,
      text_style: text_style.WRAP,
      text: currentQuote,
    })

    if (!keyCallback) {
      keyCallback = handleKey
      onKey({ callback: keyCallback })
    }

    createWidget(widget.BUTTON, {
      x: margin,
      y: buttonY,
      w: quoteWidth,
      h: buttonHeight,
      radius: Math.round(buttonHeight / 2),
      normal_color: ACCENT_COLOR,
      press_color: ACCENT_PRESS_COLOR,
      color: ACCENT_TEXT_COLOR,
      text_size: Math.round(26 * scale),
      text: 'NEW FORTUNE',
      click_func: showQuote,
    })
  },

  onDestroy() {
    if (keyCallback) {
      offKey({ callback: keyCallback })
      keyCallback = null
    }
    quoteWidget = null
    quoteBox = null
  },
})
