import { createWidget, widget, prop, align, text_style, event, setStatusBarVisible } from '@zos/ui'
import { getDeviceInfo, SCREEN_SHAPE_SQUARE } from '@zos/device'
import { push } from '@zos/router'
import { localStorage } from '@zos/storage'
import { getText } from '@zos/i18n'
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
} from '../page/quote-engine.js'

const BACKGROUND_COLOR = 0x101014
const ACCENT_COLOR = 0xe8a33d
const QUOTE_COLOR = 0xf4f0e6
const SOURCE_COLOR = 0x9a9484

const FALLBACK_TITLE = 'FORTUNE COOKIE'
const FALLBACK_HINT = 'TAP TO OPEN'
const FALLBACK_QUOTE = 'A pleasant surprise is waiting for you.'

function storageGet(key, fallback) {
  try {
    const value = localStorage.getItem(key, fallback)
    return value === undefined || value === null ? fallback : value
  } catch (error) {
    return fallback
  }
}

function t(key, fallback) {
  try {
    const value = getText(key)
    if (typeof value === 'string' && value && value !== key) return value
  } catch (error) {}
  return fallback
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

function fits(text, size, width, height) {
  return countLines(text, size, width) * Math.round(size * 1.4) <= height
}

// Shrinks the daily saying until it fits the widget; a very long custom saying
// is shortened with an ellipsis because the widget cannot scroll or page.
function fitQuote(text, width, height, baseSize, minSize) {
  let size = baseSize
  while (size > minSize && !fits(text, size, width, height)) size -= 2
  if (fits(text, size, width, height)) return { text, size }
  let low = 1
  let high = text.length
  let best = '…'
  while (low <= high) {
    const middle = Math.floor((low + high) / 2)
    const candidate = text.slice(0, middle).trim() + '…'
    if (fits(candidate, size, width, height)) {
      best = candidate
      low = middle + 1
    } else {
      high = middle - 1
    }
  }
  return { text: best, size }
}

function currentLanguage() {
  return t('language', 'en') === 'zh' ? 'zh' : 'en'
}

let quoteEngine = null
let widgetSettings = { mode: MODE_MIX, favorites: [], large: false }
let shownQuote = ''
let shownLarge = false
let quoteWidget = null
let quoteLayout = null

function readSettings() {
  const savedMode = storageGet('fortune.mode', MODE_MIX)
  const mode = MODES.indexOf(savedMode) >= 0 ? savedMode : MODE_MIX
  const savedFavorites = storageGet('fortune.favorites', [])
  const favorites = Array.isArray(savedFavorites)
    ? savedFavorites.filter((item) => typeof item === 'string' && item).slice(0, MAX_FAVORITES)
    : []
  const large = !!storageGet('fortune.large', false)
  return { mode, favorites, large }
}

function dailyForWidget() {
  widgetSettings = readSettings()
  if (!quoteEngine) {
    quoteEngine = createQuoteEngine({
      getMode: () => widgetSettings.mode,
      getFavorites: () => widgetSettings.favorites,
      getLanguage: () => currentLanguage(),
      getRecent: () => [],
    })
  }
  const day = todayString()
  let mode = widgetSettings.mode
  if (mode === MODE_FAVORITES && widgetSettings.favorites.length === 0) mode = MODE_MIX
  let quote = quoteEngine.dailyQuote(day, mode)
  if (!quote) quote = FALLBACK_QUOTE
  return quote
}

function openApp() {
  try {
    push({ url: 'page/index' })
  } catch (error) {}
}

function layoutQuote(quote, width, height, round, scale, largeText) {
  const headerY = Math.round(24 * scale)
  const headerHeight = Math.round(26 * scale)
  const hintY = height - Math.round(48 * scale)
  const hintHeight = Math.round(24 * scale)
  const top = headerY + headerHeight + Math.round(8 * scale)
  const bottom = hintY - Math.round(8 * scale)
  let boxX = Math.round(26 * scale)
  let boxWidth = width - boxX * 2
  if (round) {
    const radius = width / 2
    const centerY = height / 2
    const farthest = Math.max(Math.abs(top - centerY), Math.abs(bottom - centerY))
    const limit = radius - 2 * scale
    const half = farthest < limit ? Math.sqrt(limit * limit - farthest * farthest) : 0
    boxWidth = Math.floor(half * 2)
    boxX = Math.floor((width - boxWidth) / 2)
  }
  const boxHeight = bottom - top
  const fitted = fitQuote(
    quote,
    boxWidth,
    boxHeight,
    Math.round((largeText ? 40 : 34) * scale),
    Math.round((largeText ? 28 : 20) * scale)
  )
  return {
    x: boxX,
    y: top,
    w: boxWidth,
    h: boxHeight,
    text: fitted.text,
    size: fitted.size,
  }
}

SecondaryWidget({
  build() {
    try {
      const info = getDeviceInfo()
      const width = info.width
      const height = info.height
      const scale = width / 480
      const square =
        info.screenShape === SCREEN_SHAPE_SQUARE || info.screenShape === 'square'
      const round =
        info.screenShape === undefined || info.screenShape === null
          ? width === height
          : !square
      if (square) {
        try {
          setStatusBarVisible(false)
        } catch (error) {}
      }

      const headerY = Math.round(24 * scale)
      const headerHeight = Math.round(26 * scale)
      const hintY = height - Math.round(48 * scale)
      const hintHeight = Math.round(24 * scale)
      shownQuote = dailyForWidget()
      shownLarge = widgetSettings.large

      const safeSpan = (y, h) => {
        if (!round) return { x: Math.round(20 * scale), w: width - Math.round(40 * scale) }
        const radius = Math.min(width, height) / 2
        const limit = radius - 2 * scale
        const farthest = Math.max(Math.abs(y - height / 2), Math.abs(y + h - height / 2))
        const half = farthest < limit ? Math.sqrt(limit * limit - farthest * farthest) : 0
        const w = Math.floor(half * 2)
        return { x: Math.floor((width - w) / 2), w }
      }
      const titleSpan = safeSpan(headerY, headerHeight)
      const hintSpan = safeSpan(hintY, hintHeight)

      const background = createWidget(widget.FILL_RECT, {
        x: 0,
        y: 0,
        w: width,
        h: height,
        color: BACKGROUND_COLOR,
      })
      if (background && typeof background.addEventListener === 'function') {
        background.addEventListener(event.CLICK_DOWN, openApp)
      }

      const title = createWidget(widget.TEXT, {
        x: titleSpan.x,
        y: headerY,
        w: titleSpan.w,
        h: headerHeight,
        color: ACCENT_COLOR,
        text_size: Math.round(18 * scale),
        align_h: align.CENTER_H,
        align_v: align.CENTER_V,
        text: t('title', FALLBACK_TITLE),
      })
      if (title && typeof title.addEventListener === 'function') {
        title.addEventListener(event.CLICK_DOWN, openApp)
      }

      quoteLayout = layoutQuote(shownQuote, width, height, round, scale, shownLarge)
      quoteWidget = createWidget(widget.TEXT, {
        x: quoteLayout.x,
        y: quoteLayout.y,
        w: quoteLayout.w,
        h: quoteLayout.h,
        color: QUOTE_COLOR,
        text_size: quoteLayout.size,
        align_h: align.CENTER_H,
        align_v: align.CENTER_V,
        text_style: text_style.WRAP,
        text: quoteLayout.text,
      })
      if (quoteWidget && typeof quoteWidget.addEventListener === 'function') {
        quoteWidget.addEventListener(event.CLICK_DOWN, openApp)
      }

      const hint = createWidget(widget.TEXT, {
        x: hintSpan.x,
        y: hintY,
        w: hintSpan.w,
        h: hintHeight,
        color: SOURCE_COLOR,
        text_size: Math.round(14 * scale),
        align_h: align.CENTER_H,
        align_v: align.CENTER_V,
        text: t('widgetHint', FALLBACK_HINT),
      })
      if (hint && typeof hint.addEventListener === 'function') {
        hint.addEventListener(event.CLICK_DOWN, openApp)
      }
    } catch (error) {}
  },

  onResume() {
    try {
      if (!quoteWidget || !quoteLayout) return
      const nextQuote = dailyForWidget()
      if (nextQuote === shownQuote && widgetSettings.large === shownLarge) return
      shownQuote = nextQuote
      shownLarge = widgetSettings.large
      const info = getDeviceInfo()
      const width = info.width
      const height = info.height
      const scale = width / 480
      const square =
        info.screenShape === SCREEN_SHAPE_SQUARE || info.screenShape === 'square'
      const round =
        info.screenShape === undefined || info.screenShape === null
          ? width === height
          : !square
      quoteLayout = layoutQuote(shownQuote, width, height, round, scale, shownLarge)
      quoteWidget.setProperty(prop.MORE, {
        x: quoteLayout.x,
        y: quoteLayout.y,
        w: quoteLayout.w,
        h: quoteLayout.h,
        text: quoteLayout.text,
        text_size: quoteLayout.size,
      })
    } catch (error) {}
  },
})
