import { createWidget, widget, prop, align, text_style } from '@zos/ui'
import { getDeviceInfo } from '@zos/device'
import { openAssetsSync, readSync, closeSync, O_RDONLY } from '@zos/fs'

// The quotes live in assets/raw/quotes.json and are read from the app's
// read-only /assets file system root. Replace that file to change the data.
const QUOTES_PATH = 'raw/quotes.json'

// The file is read in fixed-size chunks and decoded as it goes, so its length
// is not tied to a single buffer. The only real ceiling is the mini program's
// memory, which holds the whole file, its decoded text and the parsed list.
const CHUNK_SIZE = 16 * 1024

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

let quotes = FALLBACK_QUOTES.slice()
let currentQuote = ''
let quoteWidget = null
let quoteBox = null

function concatBytes(first, second) {
  if (!first || first.length === 0) return second
  const data = new Uint8Array(first.length + second.length)
  for (let i = 0; i < first.length; i++) data[i] = first[i]
  for (let i = 0; i < second.length; i++) data[first.length + i] = second[i]
  return data
}

function copyBytes(bytes, start) {
  const copy = new Uint8Array(bytes.length - start)
  for (let i = start; i < bytes.length; i++) copy[i - start] = bytes[i]
  return copy
}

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

// Decodes one chunk of UTF-8. `carry` holds the bytes of a multibyte character
// that was cut off at the end of the previous chunk, so a character split
// across two chunks still decodes correctly. Returns the decoded text plus the
// bytes that must be carried into the next chunk.
function decodeUtf8Chunk(bytes, carry) {
  const data = carry && carry.length > 0 ? concatBytes(carry, bytes) : bytes
  const units = []

  let i = 0
  while (i < data.length) {
    const b = data[i]
    if (b < 0x80) {
      units.push(b)
      i += 1
      continue
    }

    const extra = b >= 0xf0 ? 3 : b >= 0xe0 ? 2 : b >= 0xc0 ? 1 : 0
    if (extra === 0) {
      // Stray continuation byte: skip it instead of decoding garbage.
      i += 1
      continue
    }
    if (i + extra >= data.length) break // the character continues in the next chunk

    let point = b & (0x3f >> extra)
    for (let j = 1; j <= extra; j++) point = (point << 6) | (data[i + j] & 0x3f)
    i += extra + 1

    if (point < 0x80 || point > 0x10ffff) continue // overlong or out of range
    if (point >= 0xd800 && point <= 0xdfff) continue // not a valid code point

    if (point < 0x10000) {
      units.push(point)
    } else {
      point -= 0x10000
      units.push(0xd800 + (point >> 10), 0xdc00 + (point & 0x3ff))
    }
  }

  return { text: codeUnitsToString(units, units.length), carry: i < data.length ? copyBytes(data, i) : EMPTY_BYTES }
}

// Accepts an array of sayings (strings, or objects with a text/quote/saying
// field), or an object whose properties are arrays of sayings: either a single
// { "quotes": [...] } wrapper or a category map such as the classic fortune
// file layout { "wisdom": [...], "humor": [...] }.
function extractQuotes(data) {
  let list = []
  if (Array.isArray(data)) {
    list = data
  } else if (data && typeof data === 'object') {
    const keys = Object.keys(data)
    for (let i = 0; i < keys.length; i++) {
      const value = data[keys[i]]
      if (!Array.isArray(value)) continue
      for (let j = 0; j < value.length; j++) list.push(value[j])
    }
  }

  const result = []
  for (let i = 0; i < list.length; i++) {
    const item = list[i]
    if (typeof item === 'string') {
      const text = item.trim()
      if (text) result.push(text)
    } else if (item && typeof item === 'object') {
      const text = item.text || item.quote || item.saying || item.fortune
      if (typeof text === 'string' && text.trim()) result.push(text.trim())
    }
  }
  return result
}

function loadQuotes() {
  let fd = -1
  try {
    fd = openAssetsSync({ path: QUOTES_PATH, flag: O_RDONLY })
    if (typeof fd !== 'number' || fd < 0) return FALLBACK_QUOTES.slice()

    // Read until the file reports EOF, decoding each chunk on the way. A short
    // read is not treated as the end, so runtimes that return fewer bytes than
    // requested still deliver the whole file.
    const buffer = new ArrayBuffer(CHUNK_SIZE)
    let text = ''
    let carry = EMPTY_BYTES

    for (;;) {
      const bytesRead = readSync({ fd, buffer })
      if (typeof bytesRead !== 'number' || bytesRead <= 0) break
      if (bytesRead > CHUNK_SIZE) break

      const piece = decodeUtf8Chunk(new Uint8Array(buffer, 0, bytesRead), carry)
      text += piece.text
      carry = piece.carry
    }

    closeSync(fd)
    fd = -1

    if (carry.length > 0) {
      console.log('fortune: ' + QUOTES_PATH + ' ends inside a UTF-8 character')
    }
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1)

    const parsed = extractQuotes(JSON.parse(text))
    return parsed.length > 0 ? parsed : FALLBACK_QUOTES.slice()
  } catch (error) {
    if (fd >= 0) {
      try {
        closeSync(fd)
      } catch (closeError) {}
    }
    console.log('fortune: cannot read ' + QUOTES_PATH + ' - ' + error)
    return FALLBACK_QUOTES.slice()
  }
}

function pickQuote(previous) {
  if (quotes.length === 0) return ''
  if (quotes.length === 1) return quotes[0]
  let next = previous
  for (let attempt = 0; attempt < 12 && next === previous; attempt++) {
    next = quotes[Math.floor(Math.random() * quotes.length)]
  }
  return next
}

function glyphWidth(ch, size) {
  const code = ch.charCodeAt(0)
  if (code >= 0x2e80) return size
  if (ch === ' ') return size * 0.3
  if ('iljI.,:;!\'"|`()[]'.indexOf(ch) >= 0) return size * 0.3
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

function showQuote() {
  if (!quoteWidget || !quoteBox) return
  currentQuote = pickQuote(currentQuote)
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
    quotes = loadQuotes()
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

    currentQuote = pickQuote('')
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
    quoteWidget = null
    quoteBox = null
  },
})
