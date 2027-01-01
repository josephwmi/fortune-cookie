import { createWidget, widget, align, text_style, setStatusBarVisible } from '@zos/ui'
import { getDeviceInfo, SCREEN_SHAPE_SQUARE } from '@zos/device'
import { back } from '@zos/router'
import { localStorage } from '@zos/storage'
import { getText } from '@zos/i18n'

const KEY_LAST = 'fortune.last'
const KEY_LARGE = 'fortune.large'
// A QR code with more data gets too dense for a watch screen and a phone
// camera. Longer sayings stay readable as text on this screen instead.
const MAX_QR_BYTES = 220
const BACKGROUND_COLOR = 0x101014
const ITEM_COLOR = 0x1c1c24
const ACCENT_COLOR = 0xe8a33d
const QUOTE_COLOR = 0xf4f0e6
const SOURCE_COLOR = 0x9a9484

const DEFAULT_TEXT = {
  shareTitle: 'SHARE SAYING',
  shareHint: 'SCAN WITH PHONE CAMERA',
  noShare: 'No saying to share yet. Open a saying first.',
  shareTooLong: 'This saying is too long for a QR code. Pick a shorter saying to share.',
  back: 'Back',
}

function t(key) {
  try {
    const value = getText(key)
    if (typeof value === 'string' && value && value !== key) return value
  } catch (error) {}
  return DEFAULT_TEXT[key] || key
}

function storageGet(key, fallback) {
  try {
    const value = localStorage.getItem(key, fallback)
    return value === undefined || value === null ? fallback : value
  } catch (error) {
    return fallback
  }
}

function utf8ByteLength(text) {
  let bytes = 0
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code < 0x80) bytes += 1
    else if (code < 0x800) bytes += 2
    else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1)
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4
        i += 1
      } else {
        bytes += 3
      }
    } else {
      bytes += 3
    }
  }
  return bytes
}

Page({
  build() {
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

    const saying = String(storageGet(KEY_LAST, ''))
    const largeText = !!storageGet(KEY_LARGE, false)
    const fontScale = largeText ? 1.18 : 1
    const textSize = (base) => Math.round(base * scale * fontScale)
    const tooLong = !!saying && utf8ByteLength(saying) > MAX_QR_BYTES
    const headerY = Math.round(24 * scale)
    const headerHeight = Math.round((largeText ? 30 : 26) * scale)
    const buttonHeight = Math.round(52 * scale)
    const buttonY = height - Math.round(86 * scale)
    const side = round ? Math.round(width * 0.29) : Math.round(24 * scale)
    const areaW = width - side * 2
    let headerX = side
    let headerW = areaW
    if (round) {
      const radius = Math.min(width, height) / 2
      const limit = radius - 2 * scale
      const farthest = Math.max(
        Math.abs(headerY - height / 2),
        Math.abs(headerY + headerHeight - height / 2)
      )
      const half = farthest < limit ? Math.sqrt(limit * limit - farthest * farthest) : 0
      headerW = Math.floor(half * 2)
      headerX = Math.floor((width - headerW) / 2)
    }

    createWidget(widget.FILL_RECT, {
      x: 0,
      y: 0,
      w: width,
      h: height,
      color: BACKGROUND_COLOR,
    })

    createWidget(widget.TEXT, {
      x: headerX,
      y: headerY,
      w: headerW,
      h: headerHeight,
      color: ACCENT_COLOR,
      text_size: textSize(18),
      align_h: align.CENTER_H,
      align_v: align.CENTER_V,
      text: t('shareTitle'),
    })

    const captionY = buttonY - Math.round(30 * scale)
    const captionHeight = Math.round(24 * scale * fontScale)
    const qrTop = headerY + headerHeight + Math.round(10 * scale)
    // Keep the QR code above the caption on every screen shape, so the code
    // and its hint never overlap.
    const qrSpace = Math.max(0, captionY - Math.round(8 * scale) - qrTop)
    const qrSize = Math.min(Math.round(width * (round ? 0.56 : 0.66)), qrSpace)
    const qrX = Math.round((width - qrSize) / 2)
    const qrY = Math.round(qrTop + Math.max(0, qrSpace - qrSize) / 2)

    let qrShown = false
    if (saying && !tooLong) {
      try {
        createWidget(widget.QRCODE, {
          content: saying,
          x: qrX,
          y: qrY,
          w: qrSize,
          h: qrSize,
        })
        qrShown = true
      } catch (error) {}
    }

    if (!saying) {
      createWidget(widget.TEXT, {
        x: side,
        y: qrTop,
        w: areaW,
        h: captionY - qrTop,
        color: SOURCE_COLOR,
        text_size: textSize(22),
        align_h: align.CENTER_H,
        align_v: align.CENTER_V,
        text_style: text_style.WRAP,
        text: t('noShare'),
      })
    } else if (qrShown) {
      createWidget(widget.TEXT, {
        x: side,
        y: captionY,
        w: areaW,
        h: captionHeight,
        color: SOURCE_COLOR,
        text_size: textSize(14),
        align_h: align.CENTER_H,
        align_v: align.CENTER_V,
        text: t('shareHint'),
      })
    } else if (tooLong) {
      createWidget(widget.TEXT, {
        x: side,
        y: qrTop,
        w: areaW,
        h: captionY - qrTop,
        color: QUOTE_COLOR,
        text_size: textSize(22),
        align_h: align.CENTER_H,
        align_v: align.CENTER_V,
        text_style: text_style.WRAP,
        text: t('shareTooLong'),
      })
    } else {
      createWidget(widget.TEXT, {
        x: side,
        y: qrTop,
        w: areaW,
        h: captionY - qrTop - Math.round(8 * scale),
        color: QUOTE_COLOR,
        text_size: textSize(22),
        text_style: text_style.WRAP,
        align_h: align.CENTER_H,
        align_v: align.CENTER_V,
        text: saying,
      })
    }

    createWidget(widget.BUTTON, {
      x: side,
      y: buttonY,
      w: areaW,
      h: buttonHeight,
      radius: Math.round(buttonHeight / 2),
      normal_color: ITEM_COLOR,
      press_color: 0x2a2a33,
      color: QUOTE_COLOR,
      text_size: textSize(20),
      text: t('back'),
      click_func: () => back(),
    })
  },
})
