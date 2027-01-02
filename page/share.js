import { createWidget, widget, align, text_style, setStatusBarVisible } from '@zos/ui'
import { getDeviceInfo, SCREEN_SHAPE_SQUARE } from '@zos/device'
import { back } from '@zos/router'
import { localStorage } from '@zos/storage'
import { getText } from '@zos/i18n'

const KEY_LAST = 'fortune.last'
const KEY_LARGE = 'fortune.large'
// The watch QR widget allows at most 46 modules. QR version 7 has 45 modules
// and, with level L, holds up to 154 bytes. Longer sayings need version 8 or
// 9, which the widget cannot draw; on the simulator this crashes the watch.
// They show a message instead.
const MAX_QR_BYTES = 154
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

    const hintSize = textSize(14)
    // The hint can wrap to two lines in some languages and with Large text.
    const captionHeight = Math.round(hintSize * 1.4 * 2) + Math.round(2 * scale)
    const captionY = buttonY - Math.round(4 * scale) - captionHeight
    const qrTop = headerY + headerHeight + Math.round(8 * scale)
    // Keep the QR code and its white border above the caption on every screen
    // shape, so the code and its hint never overlap.
    const qrMargin = Math.round(8 * scale)
    const qrBottomLimit = captionY - Math.round(4 * scale)
    const qrSpace = Math.max(0, qrBottomLimit - qrTop)
    const qrSize = Math.min(
      Math.round(width * (round ? 0.54 : 0.62)),
      Math.max(0, qrSpace - qrMargin * 2)
    )
    const qrX = Math.round((width - qrSize) / 2)
    const qrBoxY = Math.round(qrTop + Math.max(0, qrSpace - qrSize - qrMargin * 2) / 2)
    const qrY = qrBoxY + qrMargin

    let qrShown = false
    if (saying && !tooLong) {
      try {
        createWidget(widget.QRCODE, {
          content: saying,
          x: qrX,
          y: qrY,
          w: qrSize,
          h: qrSize,
          bg_x: qrX - qrMargin,
          bg_y: qrBoxY,
          bg_w: qrSize + qrMargin * 2,
          bg_h: qrSize + qrMargin * 2,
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
        text_size: hintSize,
        align_h: align.CENTER_H,
        align_v: align.CENTER_V,
        text_style: text_style.WRAP,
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
