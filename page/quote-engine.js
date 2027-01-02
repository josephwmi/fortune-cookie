import { statAssetsSync, openAssetsSync, readSync, closeSync, O_RDONLY } from '@zos/fs'
import { QUOTE_INDEX } from './quote-index.js'

// Shared quote loader for the app page and the daily widget. The quotes live in
// assets/raw/quotes.json and are read from the app's read-only /assets file
// system root, one small window at a time.
export const QUOTES_PATH = 'raw/quotes.json'
export const WINDOW_SIZE = 2048
export const MIN_QUOTE_BYTES = 1
export const MAX_QUOTE_BYTES = 1024

export const MODE_MIX = 'mix'
export const MODE_WISE = 'wise'
export const MODE_FUNNY = 'funny'
export const MODE_SHORT = 'short'
export const MODE_FAVORITES = 'favorites'
export const MODES = [MODE_MIX, MODE_WISE, MODE_FUNNY, MODE_SHORT, MODE_FAVORITES]
export const SHORT_MAX_CHARS = 90
export const MAX_FAVORITES = 50

export const FALLBACK_QUOTES = [
  'A pleasant surprise is waiting for you.',
  'Good things come to those who keep moving.',
  'Your hard work will soon pay off.',
  'The best view comes after the hardest climb.',
]

const READ_ATTEMPTS = 12
const SEQUENTIAL_CHUNKS = 4
const CODE_UNITS_PER_BATCH = 2048

export function todayString() {
  const now = new Date()
  const month = now.getMonth() + 1
  const day = now.getDate()
  return (
    now.getFullYear() + '-' + (month < 10 ? '0' : '') + month + '-' + (day < 10 ? '0' : '') + day
  )
}

function dateSeed(text) {
  let hash = 2166136261
  for (let i = 0; i < text.length; i++) {
    hash = (hash * 31 + text.charCodeAt(i)) % 4294967296
  }
  return hash >>> 0
}

function seededRandom(seed) {
  let state = seed >>> 0
  return function () {
    state = (state * 1664525 + 1013904223) % 4294967296
    return state / 4294967296
  }
}

function randomValue(rand) {
  const value = typeof rand === 'function' ? rand() : Math.random()
  if (!(value >= 0)) return 0
  return value >= 1 ? 0.999999 : value
}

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
export function decodeUtf8(bytes) {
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

function isValueStart(bytes, quoteIndex) {
  let before = quoteIndex - 1
  while (before >= 0 && isSpaceByte(bytes[before])) before -= 1
  if (before < 0) return false
  const open = bytes[before]
  return open === 0x5b || open === 0x2c || open === 0x3a
}

function isValueLiteral(bytes, length, quoteIndex, closeIndex) {
  let before = quoteIndex - 1
  while (before >= 0 && isSpaceByte(bytes[before])) before -= 1
  if (before < 0) return false
  const open = bytes[before]
  if (open !== 0x5b && open !== 0x2c && open !== 0x3a) return false

  let after = closeIndex + 1
  while (
    after < length &&
    (bytes[after] === 0x20 || bytes[after] === 0x09 || bytes[after] === 0x0a || bytes[after] === 0x0d)
  ) {
    after += 1
  }
  if (after >= length) return false
  return bytes[after] === 0x2c || bytes[after] === 0x5d || bytes[after] === 0x7d
}

// Collects the string literals that both start and end inside the window. A
// literal touching either edge may be cut in half, so it is ignored. A literal
// only starts where a JSON value can start, which resynchronises on the next
// real saying when a window begins inside another saying.
export function quotesInWindow(bytes, length) {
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

function isChineseLanguage(language) {
  return String(language || '').toLowerCase().indexOf('zh') === 0
}

// Byte ranges for the mood groups, built from quotes.json at build time.
// Chinese devices use the translated group for every mood.
function categoryRanges(modeName, language) {
  let key = ''
  if (isChineseLanguage(language)) {
    if (modeName === MODE_MIX || modeName === MODE_SHORT) key = 'zh'
    else if (modeName === MODE_WISE) key = 'zhwise'
    else if (modeName === MODE_FUNNY) key = 'zhfunny'
  } else if (modeName === MODE_WISE || modeName === MODE_FUNNY) {
    key = modeName
  }
  if (!key) return null
  const ranges = QUOTE_INDEX && QUOTE_INDEX[key]
  if (Array.isArray(ranges) && ranges.length > 0) return ranges
  return null
}

function acceptsQuote(text, modeName) {
  if (modeName === MODE_SHORT) return text.length < SHORT_MAX_CHARS
  return true
}

function shuffleInPlace(list, rand) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(randomValue(rand) * (i + 1))
    const swap = list[i]
    list[i] = list[j]
    list[j] = swap
  }
  return list
}

function pickFromPool(pool, rand) {
  if (pool.length === 0) return ''
  return pool[Math.floor(randomValue(rand) * pool.length)]
}

function pickDifferent(found, previous, modeName, rand, blocked) {
  const acceptable = modeName ? found.filter((quote) => acceptsQuote(quote, modeName)) : found
  if (acceptable.length === 0) return ''
  const avoid = blocked && blocked.length ? blocked : []
  const fresh = acceptable.filter((quote) => quote !== previous && avoid.indexOf(quote) < 0)
  if (fresh.length > 0) return pickFromPool(fresh, rand)
  const others = acceptable.filter((quote) => quote !== previous)
  if (others.length > 0) return pickFromPool(others, rand)
  return pickFromPool(acceptable, rand)
}

function fallbackQuote(previous, rand, blocked) {
  const others = FALLBACK_QUOTES.filter((quote) => quote !== previous)
  const pool = others.length > 0 ? others : FALLBACK_QUOTES
  const fresh = pool.filter((quote) => !blocked || blocked.indexOf(quote) < 0)
  return pickFromPool(fresh.length > 0 ? fresh : pool, rand)
}

// A "window slot" starts at a byte offset and is read as one 2 KB window. The
// overlap between neighbouring slots (window size minus the largest saying)
// means every saying is wholly inside at least one slot of a full cycle.
function makeWindowSlots(ranges, size) {
  const list = ranges || [[0, size]]
  const slots = []
  const step = WINDOW_SIZE - MAX_QUOTE_BYTES
  for (let i = 0; i < list.length; i++) {
    const range = list[i]
    const start = Math.max(0, range[0])
    const end = Math.min(size, range[1])
    if (end <= start) continue
    if (end - start <= WINDOW_SIZE) {
      slots.push(start)
      continue
    }
    let position = start
    while (position + WINDOW_SIZE < end) {
      slots.push(position)
      position += step
    }
    const last = end - WINDOW_SIZE
    if (slots.length === 0 || slots[slots.length - 1] !== last) slots.push(last)
  }
  return slots
}

function slotLength(position, ranges, size) {
  const list = ranges || [[0, size]]
  for (let i = 0; i < list.length; i++) {
    const start = Math.max(0, list[i][0])
    const end = Math.min(size, list[i][1])
    if (position >= start && position < end) {
      return Math.min(WINDOW_SIZE, end - position)
    }
  }
  return Math.min(WINDOW_SIZE, size - position)
}

function makeSpecForSlot(position, ranges, size) {
  const length = slotLength(position, ranges, size)
  if (length <= 0) return null
  return { position, length }
}

// Picks a random window: the whole file when it is small, a random window in
// the chosen category groups, or a random window over the whole database.
function randomWindowSpec(ranges, size, rand) {
  if (!ranges) {
    if (size <= WINDOW_SIZE) return { position: 0, length: size }
    return {
      position: Math.floor(randomValue(rand) * (size - WINDOW_SIZE)),
      length: WINDOW_SIZE,
    }
  }
  let total = 0
  for (let i = 0; i < ranges.length; i++) {
    const start = Math.max(0, ranges[i][0])
    const end = Math.min(size, ranges[i][1])
    if (end > start) total += end - start
  }
  if (total <= 0) return null
  let target = Math.floor(randomValue(rand) * total)
  for (let i = 0; i < ranges.length; i++) {
    const start = Math.max(0, ranges[i][0])
    const end = Math.min(size, ranges[i][1])
    const span = end - start
    if (span <= 0) continue
    if (target < span) {
      if (span <= WINDOW_SIZE) return { position: start, length: span }
      return {
        position: start + Math.floor(randomValue(rand) * (span - WINDOW_SIZE)),
        length: WINDOW_SIZE,
      }
    }
    target -= span
  }
  return null
}

// Creates an independent quote engine. The app page and the daily widget each
// keep their own state: recent sayings, shuffle cycles and favorites.
export function createQuoteEngine(hooks = {}) {
  let lastLoadError = ''
  const windowDecks = {}
  let favoriteDeck = []
  let favoriteDeckKey = null

  function currentLanguage() {
    return hooks.getLanguage ? hooks.getLanguage() : 'en'
  }

  function currentMode(modeName) {
    if (MODES.indexOf(modeName) >= 0) return modeName
    const mode = hooks.getMode ? hooks.getMode() : MODE_MIX
    return MODES.indexOf(mode) >= 0 ? mode : MODE_MIX
  }

  function currentFavorites() {
    const list = hooks.getFavorites ? hooks.getFavorites() : []
    return Array.isArray(list) ? list : []
  }

  function recentFor(modeName) {
    if (!hooks.getRecent) return []
    const list = hooks.getRecent(modeName)
    return Array.isArray(list) ? list : []
  }

  function noteLoadError(reason) {
    if (lastLoadError === reason) return
    lastLoadError = reason
    console.log('fortune: ' + QUOTES_PATH + ' not loaded - ' + reason)
  }

  function pickFromBuffer(bytes, bytesRead, length, previous, modeName, rand, blocked) {
    let used = length
    if (typeof bytesRead === 'number' && bytesRead > 0) {
      const read = Math.floor(bytesRead)
      used = read < length ? read : length
    }
    if (used <= 0) return ''
    const found = quotesInWindow(bytes, used)
    if (found.length === 0) return ''
    return pickDifferent(found, previous, modeName, rand, blocked)
  }

  function readAtPosition(fd, buffer, bytes, position, length, previous, modeName, rand, blocked) {
    let bytesRead
    try {
      bytesRead = readSync({ fd, buffer, options: { position, length } })
    } catch (error) {
      return { threw: true, pick: '' }
    }
    return {
      threw: false,
      pick: pickFromBuffer(bytes, bytesRead, length, previous, modeName, rand, blocked),
    }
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
  function sequentialPick(previous, modeName, rand, blocked) {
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
        const pick = pickFromBuffer(bytes, bytesRead, WINDOW_SIZE, previous, modeName, rand, blocked)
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

  function shuffleDeckKey(samplingMode, size, ranges) {
    return (
      samplingMode +
      '|' +
      (isChineseLanguage(currentLanguage()) ? 'zh' : 'en') +
      '|' +
      size +
      '|' +
      JSON.stringify(ranges || null)
    )
  }

  function nextWindowSpec(key, ranges, size) {
    let deck = windowDecks[key]
    if (!deck || deck.length === 0) {
      deck = shuffleInPlace(makeWindowSlots(ranges, size), Math.random)
      windowDecks[key] = deck
    }
    const position = deck.pop()
    if (typeof position !== 'number') return null
    return makeSpecForSlot(position, ranges, size)
  }

  function pickFavorite(previous, rand, useDeck) {
    const list = currentFavorites()
    if (list.length === 0) return ''
    if (!useDeck) {
      const others = list.filter((quote) => quote !== previous)
      return pickFromPool(others.length > 0 ? others : list, rand)
    }
    const key = list.length + '|' + list.join('\u0001')
    if (key !== favoriteDeckKey || favoriteDeck.length === 0) {
      if (key !== favoriteDeckKey) {
        favoriteDeck = shuffleInPlace(list.slice(), Math.random)
        favoriteDeckKey = key
      } else {
        favoriteDeck = shuffleInPlace(list.slice(), Math.random)
      }
      if (favoriteDeck.length > 1 && favoriteDeck[favoriteDeck.length - 1] === previous) {
        const first = favoriteDeck[0]
        favoriteDeck[0] = favoriteDeck[favoriteDeck.length - 1]
        favoriteDeck[favoriteDeck.length - 1] = first
      }
    }
    const pick = favoriteDeck.pop()
    return typeof pick === 'string' ? pick : ''
  }

  function sampleQuote(previous, modeName, rand) {
    const samplingMode = currentMode(modeName)
    const useDeck = typeof rand !== 'function'
    if (samplingMode === MODE_FAVORITES) {
      lastLoadError = ''
      return pickFavorite(previous, rand, useDeck)
    }
    const blocked = useDeck ? recentFor(samplingMode) : []
    try {
      const size = quoteFileSize()
      if (size <= 0) return fallbackQuote(previous, rand, blocked)

      const fd = openQuoteFile()
      if (!isValidHandle(fd)) {
        noteLoadError('open failed')
        return fallbackQuote(previous, rand, blocked)
      }

      const ranges = categoryRanges(samplingMode, currentLanguage())
      const deckKey = useDeck ? shuffleDeckKey(samplingMode, size, ranges) : ''
      try {
        const buffer = new ArrayBuffer(WINDOW_SIZE)
        const bytes = new Uint8Array(buffer)
        let lastSeen = ''
        for (let attempt = 0; attempt < READ_ATTEMPTS; attempt++) {
          const spec = useDeck
            ? nextWindowSpec(deckKey, ranges, size)
            : randomWindowSpec(ranges, size, rand)
          if (!spec || spec.length <= 0) break
          const result = readAtPosition(
            fd,
            buffer,
            bytes,
            spec.position,
            spec.length,
            previous,
            samplingMode,
            useDeck ? Math.random : rand,
            blocked
          )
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
      } finally {
        // A close failure must never discard a saying that was already read.
        safeClose(fd)
      }

      // Sequential reads have no position, so category ranges cannot be used.
      // Short sayings still filter by length; wise and funny fall back to Mix.
      const fallbackMode =
        samplingMode === MODE_SHORT ? MODE_SHORT : samplingMode === MODE_WISE || samplingMode === MODE_FUNNY ? MODE_MIX : samplingMode
      const pick = sequentialPick(previous, fallbackMode, useDeck ? Math.random : rand, blocked)
      if (pick) {
        lastLoadError = ''
        return pick
      }
      if (!lastLoadError) noteLoadError('no sayings found')
    } catch (error) {
      noteLoadError('error: ' + error)
    }
    return fallbackQuote(previous, rand, blocked)
  }

  function dailyQuote(dateText, modeName) {
    const rand = seededRandom(dateSeed('fortune:' + dateText))
    return sampleQuote('', modeName, rand)
  }

  return {
    sampleQuote,
    dailyQuote,
    getLoadError: () => lastLoadError,
    decode: decodeUtf8,
    window: quotesInWindow,
  }
}
