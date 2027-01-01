import { createWidget, widget, prop, align, text_style, event, getTextLayout, setStatusBarVisible } from '@zos/ui'
import { getDeviceInfo, SCREEN_SHAPE_SQUARE } from '@zos/device'
import { onKey, offKey, KEY_SELECT, KEY_EVENT_CLICK } from '@zos/interaction'
import { getText } from '@zos/i18n'
import { push } from '@zos/router'
import { localStorage } from '@zos/storage'
import { Vibrator } from '@zos/sensor'
import {
  createQuoteEngine,
  todayString,
  MODE_MIX,
  MODE_WISE,
  MODE_FUNNY,
  MODE_SHORT,
  MODE_FAVORITES,
  MODES,
  MAX_FAVORITES,
} from './quote-engine.js'

// The quotes live in assets/raw/quotes.json and are read from the app's
// read-only /assets file system root. Replace that file to change the data.

const BACKGROUND_COLOR = 0x101014
const ACCENT_COLOR = 0xe8a33d
const ACCENT_PRESS_COLOR = 0xc8862c
const ACCENT_TEXT_COLOR = 0x17130c
const QUOTE_COLOR = 0xf4f0e6
const SOURCE_COLOR = 0x9a9484
const ITEM_COLOR = 0x1c1c24
const ATTRIBUTION_SEPARATOR = ' -- '

const STANDARD_BASE_SIZE = 34
const STANDARD_MIN_SIZE = 28
const LARGE_BASE_SIZE = 40
const LARGE_MIN_SIZE = 34
const KEY_MODE = 'fortune.mode'
const KEY_LARGE = 'fortune.large'
const KEY_FAVORITES = 'fortune.favorites'
const KEY_DAY = 'fortune.day'
const KEY_LAST = 'fortune.last'
const KEY_LAST_MODE = 'fortune.lastMode'
const KEY_HISTORY = 'fortune.history'
const HISTORY_LIMIT = 20
const RECENT_LIMIT = 16

let currentQuote = ''
let prepared = null
let page = 0
let quoteWidget = null
let sourceWidget = null
let pageWidget = null
let buttonWidget = null
let prevButtonWidget = null
let buttonBox = null
let prevButtonBox = null
let quoteBox = null
let titleWidget = null
let keyCallback = null
let vibrator = null
let layoutWorks = true
let mode = MODE_MIX
let largeText = false
let favorites = []
let lastDay = ''
let lastQuote = ''
let lastMode = ''
let history = []
let notice = ''
let screenScale = 1

function storageGet(key, fallback) {
  try {
    const value = localStorage.getItem(key, fallback)
    return value === undefined || value === null ? fallback : value
  } catch (error) {
    return fallback
  }
}

function storageSet(key, value) {
  try {
    localStorage.setItem(key, value)
  } catch (error) {}
}

function loadSettings() {
  const savedMode = storageGet(KEY_MODE, MODE_MIX)
  mode = MODES.indexOf(savedMode) >= 0 ? savedMode : MODE_MIX
  largeText = !!storageGet(KEY_LARGE, false)
  const savedFavorites = storageGet(KEY_FAVORITES, [])
  favorites = Array.isArray(savedFavorites)
    ? savedFavorites.filter((item) => typeof item === 'string' && item).slice(0, MAX_FAVORITES)
    : []
  lastDay = String(storageGet(KEY_DAY, ''))
  lastQuote = String(storageGet(KEY_LAST, ''))
  lastMode = String(storageGet(KEY_LAST_MODE, ''))
}

function saveLast() {
  lastQuote = currentQuote
  lastMode = mode
  storageSet(KEY_LAST, currentQuote)
  storageSet(KEY_LAST_MODE, mode)
}

function isFavorite(text) {
  return !!text && favorites.indexOf(text) >= 0
}

function normalizeHistory(value) {
  if (!Array.isArray(value)) return []
  const list = []
  for (let i = 0; i < value.length; i++) {
    const entry = value[i]
    if (!entry || typeof entry.q !== 'string' || !entry.q) continue
    if (MODES.indexOf(entry.m) < 0) continue
    list.push({ q: entry.q, m: entry.m })
  }
  return list.slice(-HISTORY_LIMIT)
}

function loadHistory() {
  history = normalizeHistory(storageGet(KEY_HISTORY, []))
}

function saveHistory() {
  storageSet(KEY_HISTORY, history.slice(-HISTORY_LIMIT))
}

function pushHistory(quote, modeName) {
  if (!quote) return
  const top = history.length > 0 ? history[history.length - 1] : null
  if (top && top.q === quote && top.m === modeName) return
  history.push({ q: quote, m: modeName })
  if (history.length > HISTORY_LIMIT) history = history.slice(-HISTORY_LIMIT)
  saveHistory()
}

function recentForMode(modeName) {
  const recent = []
  for (let i = history.length - 1; i >= 0 && recent.length < RECENT_LIMIT; i--) {
    const entry = history[i]
    if (entry.m === modeName && recent.indexOf(entry.q) < 0) recent.push(entry.q)
  }
  return recent
}

function previousHistoryEntry() {
  for (let i = history.length - 2; i >= 0; i--) {
    const entry = history[i]
    if (!entry || entry.q === currentQuote) continue
    if (entry.m === MODE_FAVORITES && !isFavorite(entry.q)) continue
    return { entry, index: i }
  }
  return null
}

function applyTextSize() {
  if (!quoteBox) return
  quoteBox.baseSize = Math.round((largeText ? LARGE_BASE_SIZE : STANDARD_BASE_SIZE) * screenScale)
  quoteBox.minSize = Math.round((largeText ? LARGE_MIN_SIZE : STANDARD_MIN_SIZE) * screenScale)
}

// Shown when the watch has no translation file for its language. getText then
// returns the key itself, which must never reach the screen.
const DEFAULT_TEXT = {
  title: 'FORTUNE COOKIE',
  options: 'OPTIONS',
  newFortune: 'NEW FORTUNE',
  nextPage: 'NEXT PAGE',
  chooseMood: 'CHOOSE MOOD',
  saved: 'SAVED',
  favoritesFull: 'FAVORITES FULL',
  noFavorites: 'No saved sayings yet. Pick Mix, then tap a saying to save it.',
  language: 'en',
}

function t(key) {
  try {
    const value = getText(key)
    if (typeof value === 'string' && value && value !== key) return value
  } catch (error) {}
  return DEFAULT_TEXT[key] || key
}

function currentLanguage() {
  return t('language') === 'zh' ? 'zh' : 'en'
}

const quoteEngine = createQuoteEngine({
  getMode: () => mode,
  getFavorites: () => favorites,
  getLanguage: () => currentLanguage(),
  getRecent: (modeName) => recentForMode(modeName),
})

function sampleQuote(previous, modeName, rand) {
  return quoteEngine.sampleQuote(previous, modeName, rand)
}

function dailyQuote(dateText, modeName) {
  return quoteEngine.dailyQuote(dateText, modeName)
}

// First open of a day shows that day's saying; later opens show the last one.
// The history keeps earlier sayings so the Previous button can step back.
function startQuote() {
  loadSettings()
  loadHistory()
  const today = todayString()
  if (lastDay !== today) {
    currentQuote = dailyQuote(today, mode)
    lastDay = today
    storageSet(KEY_DAY, today)
    saveLast()
    pushHistory(currentQuote, mode)
    return
  }
  if (lastQuote && lastMode === mode) {
    if (mode === MODE_FAVORITES && !isFavorite(lastQuote)) {
      currentQuote = sampleQuote('', mode)
      saveLast()
      pushHistory(currentQuote, mode)
    } else {
      currentQuote = lastQuote
      pushHistory(currentQuote, mode)
    }
    return
  }
  currentQuote = sampleQuote('', mode)
  saveLast()
  pushHistory(currentQuote, mode)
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
  // Chinese text has no spaces, so each character is a break unit there.
  const spaced = text.indexOf(' ') >= 0
  const units = spaced ? text.split(' ') : text.split('')
  const joiner = spaced ? ' ' : ''
  const pages = []
  let start = 0

  while (start < units.length) {
    let low = start + 1
    let high = units.length
    while (low < high) {
      const middle = Math.ceil((low + high) / 2)
      const candidate = units.slice(start, middle).join(joiner)
      if (textHeight(candidate, size, width) <= height) low = middle
      else high = middle - 1
    }
    pages.push(units.slice(start, low).join(joiner))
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
  if (!quote) {
    const message = t('noFavorites')
    const size = fitQuote(message, quoteBox.width, quoteBox.height, quoteBox.baseSize, quoteBox.minSize)
    return { attribution: '', pages: [message], sourceHeight: 0, size }
  }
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

function openMenu() {
  notice = ''
  try {
    push({ url: 'page/menu' })
  } catch (error) {}
}

// Tap the quote to save it, or to remove it again.
function toggleFavorite() {
  if (!currentQuote) return
  notice = ''
  const index = favorites.indexOf(currentQuote)
  if (index >= 0) {
    favorites.splice(index, 1)
    storageSet(KEY_FAVORITES, favorites)
    if (mode === MODE_FAVORITES) {
      currentQuote = sampleQuote('', MODE_FAVORITES)
      prepared = prepareQuote(currentQuote)
      page = 0
      saveLast()
      pushHistory(currentQuote, mode)
    }
    applyQuote()
    buzz()
    return
  }
  if (favorites.length >= MAX_FAVORITES) {
    notice = t('favoritesFull')
    applyQuote()
    buzz()
    return
  }
  favorites.push(currentQuote)
  storageSet(KEY_FAVORITES, favorites)
  applyQuote()
  buzz()
}

function applyQuote() {
  if (!prepared || !quoteWidget) return
  const position = Math.min(page, prepared.pages.length - 1)
  const lastPage = position === prepared.pages.length - 1
  const empty = !currentQuote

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
    let label = notice
    if (!label && !empty && prepared.pages.length > 1) {
      label =
        (position > 0 ? '< ' : '') +
        (position + 1) +
        '/' +
        prepared.pages.length +
        (!lastPage ? ' >' : '')
    }
    if (currentQuote && isFavorite(currentQuote)) {
      label = label ? t('saved') + ' ' + label : t('saved')
    }
    pageWidget.setProperty(prop.MORE, { text: label })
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
      text: empty ? t('chooseMood') : lastPage ? t('newFortune') : t('nextPage'),
    })
  }
  if (prevButtonWidget && prevButtonBox) {
    const available = previousHistoryEntry() !== null
    // A BUTTON update must repeat its geometry (x, y, w, h).
    prevButtonWidget.setProperty(prop.MORE, {
      x: prevButtonBox.x,
      y: prevButtonBox.y,
      w: prevButtonBox.w,
      h: prevButtonBox.h,
      radius: prevButtonBox.radius,
      normal_color: available ? ITEM_COLOR : BACKGROUND_COLOR,
      press_color: available ? 0x2a2a33 : BACKGROUND_COLOR,
      color: available ? ACCENT_COLOR : 0x3a3a44,
      text_size: prevButtonBox.textSize,
      text: '\u2039',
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
  notice = ''
  if (!prepared) return
  if (!currentQuote) {
    openMenu()
    return
  }
  if (page < prepared.pages.length - 1) {
    page += 1
    applyQuote()
    buzz()
    return
  }
  currentQuote = sampleQuote(currentQuote, mode)
  prepared = prepareQuote(currentQuote)
  page = 0
  saveLast()
  pushHistory(currentQuote, mode)
  applyQuote()
  buzz()
}

// Step back to the saying shown before this one. The mood of that saying is
// restored too, so a saying from Wise stays a Wise saying.
function goPrevious() {
  notice = ''
  const found = previousHistoryEntry()
  if (!found) return
  history = history.slice(0, found.index + 1)
  saveHistory()
  const entry = found.entry
  mode = entry.m
  storageSet(KEY_MODE, mode)
  currentQuote = entry.q
  prepared = prepareQuote(currentQuote)
  page = 0
  saveLast()
  applyQuote()
  buzz()
}

Page({
  onInit() {
    startQuote()
  },

  build() {
    const info = getDeviceInfo()
    const width = info.width
    const height = info.height
    const scale = width / 480
    screenScale = scale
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
    // The Previous and New Fortune buttons share one row. On a round screen
    // both must fit inside the circle at the row's bottom edge, so the row is
    // centred and its full width sets the bottom position.
    const prevGap = Math.round(4 * scale)
    let buttonWidth = quoteWidth
    let buttonX = margin
    let buttonY = height - Math.round(24 * scale) - buttonHeight
    let prevSize = Math.round(64 * scale)
    let prevX = margin
    let prevY = buttonY
    if (round) {
      prevSize = Math.round(48 * scale)
      buttonWidth = Math.round(quoteWidth * 0.6)
      const rowWidth = prevSize + prevGap + buttonWidth
      const rowX = Math.round((width - rowWidth) / 2)
      const radius = width / 2
      const half = rowWidth / 2
      const bottom = radius + Math.sqrt(Math.max(0, radius * radius - half * half)) - 3 * scale
      const rowBottom = Math.round(bottom)
      buttonY = rowBottom - buttonHeight
      prevX = rowX
      prevY = buttonY + Math.round((buttonHeight - prevSize) / 2)
      buttonX = rowX + prevSize + prevGap
    } else {
      prevSize = Math.round(64 * scale)
      prevX = margin
      prevY = buttonY
      buttonX = margin + prevSize + Math.round(8 * scale)
      buttonWidth = quoteWidth - prevSize - Math.round(8 * scale)
    }
    const headerHeight = Math.round(24 * scale)
    const headerY = Math.round(30 * scale)
    const quoteY = headerY + headerHeight + Math.round(12 * scale)
    // Put the visible Options button in the header. On a round screen the
    // header row must stay inside the circle, so split its safe width between
    // the title and the button.
    const optionsGap = Math.round(4 * scale)
    const optionsW = Math.round(66 * scale)
    const pageCounterW = Math.round(96 * scale)
    let titleX = margin
    let titleW = quoteWidth
    let optionsX = margin
    if (round) {
      const radius = Math.min(width, height) / 2
      const limit = radius - 2 * scale
      const farthest = Math.max(
        Math.abs(headerY - height / 2),
        Math.abs(headerY + headerHeight - height / 2)
      )
      const half = farthest < limit ? Math.sqrt(limit * limit - farthest * farthest) : 0
      const safeW = Math.floor(half * 2)
      const safeX = Math.floor((width - safeW) / 2)
      optionsX = safeX + safeW - optionsW
      titleX = safeX
      titleW = Math.max(1, optionsX - optionsGap - titleX)
    } else {
      optionsX = margin
      titleX = margin + optionsW + optionsGap
      titleW = Math.max(1, width - margin - pageCounterW - optionsGap - titleX)
    }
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

    titleWidget = createWidget(widget.TEXT, {
      x: titleX,
      y: headerY,
      w: titleW,
      h: headerHeight,
      color: ACCENT_COLOR,
      text_size: Math.round(19 * scale),
      align_h: align.CENTER_H,
      align_v: align.CENTER_V,
      text: t('title'),
    })
    if (titleWidget && typeof titleWidget.addEventListener === 'function') {
      titleWidget.addEventListener(event.CLICK_DOWN, openMenu)
    }

    createWidget(widget.BUTTON, {
      x: optionsX,
      y: headerY,
      w: optionsW,
      h: headerHeight,
      radius: Math.round(headerHeight / 2),
      normal_color: ITEM_COLOR,
      press_color: 0x2a2a33,
      color: ACCENT_COLOR,
      text_size: Math.round(13 * scale),
      text: t('options'),
      click_func: openMenu,
    })

    // The top-right corner is outside the circle on round screens, so the page
    // counter moves to the bottom centre, in the gap left under the button.
    const pageY = round ? height - Math.round(46 * scale) : headerY
    let pageX = width - margin - pageCounterW
    let pageW = pageCounterW
    if (round) {
      const radius = Math.min(width, height) / 2
      const limit = radius - 2 * scale
      const farthest = Math.max(
        Math.abs(pageY - height / 2),
        Math.abs(pageY + headerHeight - height / 2)
      )
      const half = farthest < limit ? Math.sqrt(limit * limit - farthest * farthest) : 0
      pageW = Math.floor(half * 2)
      pageX = Math.floor((width - pageW) / 2)
    }
    pageWidget = createWidget(widget.TEXT, {
      x: pageX,
      y: pageY,
      w: pageW,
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
      baseSize: Math.round((largeText ? LARGE_BASE_SIZE : STANDARD_BASE_SIZE) * scale),
      // The text never shrinks past this size; a saying that still does not
      // fit is split into pages instead, so it stays readable on a small watch.
      minSize: Math.round((largeText ? LARGE_MIN_SIZE : STANDARD_MIN_SIZE) * scale),
      sourceSize: sourceSize,
      sourceGap: Math.round(8 * scale),
      sourceMaxHeight: Math.round((quoteBottom - quoteY) * 0.4),
    }

    if (!currentQuote && !(mode === MODE_FAVORITES && favorites.length === 0)) {
      currentQuote = sampleQuote('', mode)
      saveLast()
      pushHistory(currentQuote, mode)
    }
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
    if (quoteWidget && typeof quoteWidget.addEventListener === 'function') {
      quoteWidget.addEventListener(event.CLICK_DOWN, toggleFavorite)
    }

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
    prevButtonBox = {
      x: prevX,
      y: prevY,
      w: prevSize,
      h: prevSize,
      radius: Math.round(prevSize / 2),
      textSize: Math.round((round ? 30 : 32) * scale),
    }
    prevButtonWidget = createWidget(widget.BUTTON, {
      x: prevButtonBox.x,
      y: prevButtonBox.y,
      w: prevButtonBox.w,
      h: prevButtonBox.h,
      radius: prevButtonBox.radius,
      normal_color: ITEM_COLOR,
      press_color: 0x2a2a33,
      color: ACCENT_COLOR,
      text_size: prevButtonBox.textSize,
      text: '\u2039',
      click_func: goPrevious,
    })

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

  // Returning from the menu: apply a new mood or text size.
  onShow() {
    if (!quoteWidget) return
    const previousMode = mode
    const previousLarge = largeText
    loadSettings()
    if (largeText !== previousLarge) applyTextSize()
    // A favorite chosen on the favorites page is already saved as the last
    // favorite. Show it if it differs from the saying on screen now.
    const chosen =
      mode === MODE_FAVORITES && lastMode === mode && lastQuote && isFavorite(lastQuote)
        ? lastQuote
        : ''
    if (chosen && chosen !== currentQuote) {
      currentQuote = chosen
      prepared = prepareQuote(currentQuote)
      page = 0
      notice = ''
      saveLast()
      pushHistory(currentQuote, mode)
      applyQuote()
      return
    }
    if (mode === MODE_FAVORITES && currentQuote && !isFavorite(currentQuote)) {
      currentQuote = sampleQuote('', MODE_FAVORITES)
      prepared = prepareQuote(currentQuote)
      page = 0
      notice = ''
      saveLast()
      pushHistory(currentQuote, mode)
      applyQuote()
      return
    }
    if (mode !== previousMode || largeText !== previousLarge) {
      if (mode !== previousMode) {
        currentQuote = sampleQuote('', mode)
        pushHistory(currentQuote, mode)
      }
      prepared = prepareQuote(currentQuote)
      page = 0
      notice = ''
      saveLast()
      applyQuote()
    }
  },

  onDestroy() {
    if (keyCallback) {
      offKey({ callback: keyCallback })
      keyCallback = null
    }
    titleWidget = null
    quoteWidget = null
    sourceWidget = null
    pageWidget = null
    buttonWidget = null
    prevButtonWidget = null
    buttonBox = null
    prevButtonBox = null
    quoteBox = null
    prepared = null
    vibrator = null
  },
})
