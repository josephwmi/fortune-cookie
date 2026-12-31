import { createWidget, widget, align, text_style, setStatusBarVisible } from '@zos/ui'
import { getDeviceInfo, SCREEN_SHAPE_SQUARE } from '@zos/device'
import { back } from '@zos/router'
import { localStorage } from '@zos/storage'
import { getText } from '@zos/i18n'

const KEY_LAST = 'fortune.last'
const BACKGROUND_COLOR = 0x101014
const ITEM_COLOR = 0x1c1c24
const ACCENT_COLOR = 0xe8a33d
const QUOTE_COLOR = 0xf4f0e6
const SOURCE_COLOR = 0x9a9484

const DEFAULT_TEXT = {
  shareTitle: 'SHARE SAYING',
  shareHint: 'SCAN WITH PHONE CAMERA',
  noShare: 'No saying to share yet. Open a saying first.',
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
    const headerY = Math.round(24 * scale)
    const headerHeight = Math.round(26 * scale)
    const buttonHeight = Math.round(52 * scale)
    const buttonY = height - Math.round(86 * scale)
    const side = round ? Math.round(width * 0.29) : Math.round(24 * scale)
    const areaW = width - side * 2

    createWidget(widget.FILL_RECT, {
      x: 0,
      y: 0,
      w: width,
      h: height,
      color: BACKGROUND_COLOR,
    })

    createWidget(widget.TEXT, {
      x: round ? Math.round(width * 0.1) : Math.round(16 * scale),
      y: headerY,
      w: round ? Math.round(width * 0.8) : areaW,
      h: headerHeight,
      color: ACCENT_COLOR,
      text_size: Math.round(18 * scale),
      align_h: align.CENTER_H,
      align_v: align.CENTER_V,
      text: t('shareTitle'),
    })

    const captionY = buttonY - Math.round(30 * scale)
    const qrTop = headerY + headerHeight + Math.round(10 * scale)
    const qrSize = round
      ? Math.round(width * 0.56)
      : Math.min(Math.round(width * 0.66), buttonY - qrTop - Math.round(12 * scale))
    const qrX = Math.round((width - qrSize) / 2)
    const qrY = Math.round(qrTop + Math.max(0, captionY - qrTop - qrSize) / 2)

    let qrShown = false
    if (saying) {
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
        text_size: Math.round(22 * scale),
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
        h: Math.round(24 * scale),
        color: SOURCE_COLOR,
        text_size: Math.round(14 * scale),
        align_h: align.CENTER_H,
        align_v: align.CENTER_V,
        text: t('shareHint'),
      })
    } else {
      createWidget(widget.TEXT, {
        x: side,
        y: qrTop,
        w: areaW,
        h: captionY - qrTop - Math.round(8 * scale),
        color: QUOTE_COLOR,
        text_size: Math.round(24 * scale),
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
      text_size: Math.round(20 * scale),
      text: t('back'),
      click_func: () => back(),
    })
  },

  onDestroy() {},
})
