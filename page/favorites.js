import { createWidget, widget, prop, align, text_style, setStatusBarVisible } from '@zos/ui'
import { getDeviceInfo, SCREEN_SHAPE_SQUARE } from '@zos/device'
import { back } from '@zos/router'
import { localStorage } from '@zos/storage'
import { getText } from '@zos/i18n'

const KEY_MODE = 'fortune.mode'
const KEY_FAVORITES = 'fortune.favorites'
const KEY_LAST = 'fortune.last'
const KEY_LAST_MODE = 'fortune.lastMode'
const KEY_DAY = 'fortune.day'
const MODE_FAVORITES = 'favorites'
const MAX_FAVORITES = 50

const BACKGROUND_COLOR = 0x101014
const ITEM_COLOR = 0x1c1c24
const ACCENT_COLOR = 0xe8a33d
const ACCENT_PRESS_COLOR = 0xc8862c
const ACCENT_TEXT_COLOR = 0x17130c
const QUOTE_COLOR = 0xf4f0e6
const SOURCE_COLOR = 0x9a9484

const DEFAULT_TEXT = {
  favoritesTitle: 'FAVORITES',
  editHint: 'TAP A SAYING TO REMOVE IT',
  edit: 'EDIT',
  done: 'DONE',
  back: 'Back',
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

function todayString() {
  const now = new Date()
  const month = now.getMonth() + 1
  const day = now.getDate()
  return (
    now.getFullYear() + '-' + (month < 10 ? '0' : '') + month + '-' + (day < 10 ? '0' : '') + day
  )
}

function loadFavorites() {
  const saved = storageGet(KEY_FAVORITES, [])
  return Array.isArray(saved)
    ? saved.filter((item) => typeof item === 'string' && item).slice(0, MAX_FAVORITES)
    : []
}

function shortLabel(text, zh) {
  const limit = zh ? 22 : 68
  if (text.length <= limit) return text
  return text.slice(0, limit - 1) + '…'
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

    let favorites = loadFavorites()
    let editing = false
    let listWidget = null
    let emptyWidget = null
    let titleWidget = null
    let editWidget = null
    const zh = t('language') === 'zh'

    const headerY = Math.round(24 * scale)
    const headerHeight = Math.round(26 * scale)
    const buttonHeight = Math.round(52 * scale)
    const buttonY = height - Math.round(86 * scale)
    const side = round ? Math.round(width * 0.29) : Math.round(24 * scale)
    const areaX = side
    const areaW = width - side * 2
    const listY = headerY + headerHeight + Math.round(10 * scale)
    const listH = buttonY - listY - Math.round(8 * scale)
    const itemHeight = Math.round(52 * scale)
    const itemSpace = Math.round(8 * scale)
    const gap = Math.round(8 * scale)
    const buttonW = Math.floor((areaW - gap) / 2)

    function itemsForEditing() {
      const list = []
      for (let i = 0; i < favorites.length; i++) {
        const quote = favorites[i]
        list.push({ name: (editing ? '× ' : '') + shortLabel(quote, zh) })
      }
      return list
    }

    function refresh() {
      const items = itemsForEditing()
      if (listWidget) {
        try {
          listWidget.setProperty(prop.UPDATE_DATA, {
            data_array: items,
            data_count: items.length,
            on_page: 1,
          })
        } catch (error) {}
      }
      if (emptyWidget) {
        emptyWidget.setProperty(prop.MORE, {
          text: favorites.length === 0 ? t('noFavorites') : '',
        })
      }
      if (titleWidget) {
        titleWidget.setProperty(prop.MORE, {
          text:
            editing && favorites.length > 0
              ? t('editHint')
              : t('favoritesTitle') + ' (' + favorites.length + ')',
        })
      }
      if (editWidget) {
        editWidget.setProperty(prop.MORE, {
          x: areaX + buttonW + gap,
          y: buttonY,
          w: buttonW,
          h: buttonHeight,
          radius: Math.round(buttonHeight / 2),
          text_size: Math.round(19 * scale),
          text: editing ? t('done') : t('edit'),
        })
      }
    }

    function toggleEdit() {
      if (favorites.length === 0 && !editing) return
      editing = !editing
      refresh()
    }

    function chooseFavorite(list, index) {
      const quote = favorites[index]
      if (!quote) return
      if (editing) {
        favorites.splice(index, 1)
        storageSet(KEY_FAVORITES, favorites)
        refresh()
        return
      }
      storageSet(KEY_MODE, MODE_FAVORITES)
      storageSet(KEY_LAST, quote)
      storageSet(KEY_LAST_MODE, MODE_FAVORITES)
      // Treat this as today's last saying, so a fresh main page shows it even
      // after midnight instead of replacing it with the daily saying.
      storageSet(KEY_DAY, todayString())
      back()
    }

    createWidget(widget.FILL_RECT, {
      x: 0,
      y: 0,
      w: width,
      h: height,
      color: BACKGROUND_COLOR,
    })

    titleWidget = createWidget(widget.TEXT, {
      x: round ? Math.round(width * 0.1) : Math.round(16 * scale),
      y: headerY,
      w: round ? Math.round(width * 0.8) : areaW,
      h: headerHeight,
      color: ACCENT_COLOR,
      text_size: Math.round(18 * scale),
      align_h: align.CENTER_H,
      align_v: align.CENTER_V,
      text: t('favoritesTitle') + ' (' + favorites.length + ')',
    })

    const items = itemsForEditing()
    listWidget = createWidget(widget.SCROLL_LIST, {
      x: areaX,
      y: listY,
      w: areaW,
      h: listH,
      item_height: itemHeight,
      item_space: itemSpace,
      item_bg_color: ITEM_COLOR,
      item_bg_radius: Math.round(12 * scale),
      item_config: [
        {
          type_id: 1,
          item_bg_color: ITEM_COLOR,
          item_bg_radius: Math.round(12 * scale),
          text_view: [
            {
              x: Math.round(12 * scale),
              y: 0,
              w: areaW - Math.round(24 * scale),
              h: itemHeight,
              key: 'name',
              color: QUOTE_COLOR,
              text_size: Math.round(18 * scale),
              align_h: align.LEFT,
              align_v: align.CENTER_V,
            },
          ],
          text_view_count: 1,
          item_height: itemHeight,
        },
      ],
      item_config_count: 1,
      data_array: items,
      data_count: items.length,
      item_click_func: chooseFavorite,
    })

    emptyWidget = createWidget(widget.TEXT, {
      x: areaX,
      y: listY,
      w: areaW,
      h: listH,
      color: SOURCE_COLOR,
      text_size: Math.round(20 * scale),
      align_h: align.CENTER_H,
      align_v: align.CENTER_V,
      text_style: text_style.WRAP,
      text: favorites.length === 0 ? t('noFavorites') : '',
    })

    createWidget(widget.BUTTON, {
      x: areaX,
      y: buttonY,
      w: buttonW,
      h: buttonHeight,
      radius: Math.round(buttonHeight / 2),
      normal_color: ITEM_COLOR,
      press_color: 0x2a2a33,
      color: QUOTE_COLOR,
      text_size: Math.round(19 * scale),
      text: t('back'),
      click_func: () => back(),
    })

    editWidget = createWidget(widget.BUTTON, {
      x: areaX + buttonW + gap,
      y: buttonY,
      w: buttonW,
      h: buttonHeight,
      radius: Math.round(buttonHeight / 2),
      normal_color: ACCENT_COLOR,
      press_color: ACCENT_PRESS_COLOR,
      color: ACCENT_TEXT_COLOR,
      text_size: Math.round(19 * scale),
      text: editing ? t('done') : t('edit'),
      click_func: toggleEdit,
    })

    refresh()
  },

  onShow() {},

  onDestroy() {},
})
