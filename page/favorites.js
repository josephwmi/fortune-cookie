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
const KEY_LARGE = 'fortune.large'
const KEY_FAV_SORT = 'fortune.favSort'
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
  removedHint: 'REMOVED. TAP TO UNDO.',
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

function measuredWidth(text, size) {
  let width = 0
  for (let i = 0; i < text.length; i++) {
    width += text.charCodeAt(i) >= 0x2e80 ? size : size * 0.58
  }
  return width
}

// Keeps the one-line header inside its pill on small round screens.
function fitTextSize(text, maxSize, maxWidth) {
  let size = maxSize
  while (size > 9 && measuredWidth(text, size) > maxWidth) size -= 1
  return size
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
    let undo = null
    let listWidget = null
    let emptyWidget = null
    let editWidget = null
    let headerWidget = null
    const zh = t('language') === 'zh'
    const largeText = !!storageGet(KEY_LARGE, false)
    const fontScale = largeText ? 1.18 : 1
    const textSize = (base) => Math.round(base * scale * fontScale)
    const sortMode = storageGet(KEY_FAV_SORT, 'recent') === 'az' ? 'az' : 'recent'

    const headerY = Math.round(24 * scale)
    const headerHeight = Math.round((largeText ? 30 : 26) * scale)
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
    const editX = areaX + buttonW + gap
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

    function orderedEntries() {
      const entries = favorites.map((quote, index) => ({ quote, index }))
      if (sortMode === 'az') entries.sort((a, b) => a.quote.localeCompare(b.quote))
      else entries.reverse()
      return entries
    }

    function itemsForEditing() {
      const ordered = orderedEntries()
      const list = []
      for (let i = 0; i < ordered.length; i++) {
        const quote = ordered[i].quote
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
      if (headerWidget) {
        const label = undo
          ? t('removedHint')
          : editing && favorites.length > 0
            ? t('editHint')
            : t('favoritesTitle') + ' (' + favorites.length + ')'
        headerWidget.setProperty(prop.MORE, {
          x: headerX,
          y: headerY,
          w: headerW,
          h: headerHeight,
          radius: Math.round(headerHeight / 2),
          text_size: fitTextSize(label, textSize(undo ? 16 : 18), headerW),
          text: label,
          color: undo ? ACCENT_TEXT_COLOR : ACCENT_COLOR,
          normal_color: undo ? ACCENT_COLOR : BACKGROUND_COLOR,
          press_color: undo ? ACCENT_PRESS_COLOR : BACKGROUND_COLOR,
        })
      }
      if (editWidget) {
        editWidget.setProperty(prop.MORE, {
          x: editX,
          y: buttonY,
          w: buttonW,
          h: buttonHeight,
          radius: Math.round(buttonHeight / 2),
          text_size: textSize(19),
          text: editing ? t('done') : t('edit'),
        })
      }
    }

    function toggleEdit() {
      if (favorites.length === 0 && !editing) return
      editing = !editing
      refresh()
    }

    function undoRemove() {
      if (!undo) return
      const entry = undo
      undo = null
      const index = Math.min(Math.max(0, entry.index), favorites.length)
      favorites.splice(index, 0, entry.quote)
      storageSet(KEY_FAVORITES, favorites)
      refresh()
    }

    function chooseFavorite(list, index) {
      const entry = orderedEntries()[index]
      if (!entry) return
      const quote = entry.quote
      if (editing) {
        const removed = favorites.splice(entry.index, 1)[0]
        if (typeof removed === 'string' && removed) undo = { quote: removed, index: entry.index }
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

    // One button holds the title, edit hint and undo action, so the undo text
    // can never cover a separate title widget.
    headerWidget = createWidget(widget.BUTTON, {
      x: headerX,
      y: headerY,
      w: headerW,
      h: headerHeight,
      radius: Math.round(headerHeight / 2),
      normal_color: BACKGROUND_COLOR,
      press_color: BACKGROUND_COLOR,
      color: ACCENT_COLOR,
      text_size: textSize(18),
      text: '',
      click_func: undoRemove,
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
              text_size: textSize(18),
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
      text_size: textSize(20),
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
      text_size: textSize(19),
      text: t('back'),
      click_func: () => back(),
    })

    editWidget = createWidget(widget.BUTTON, {
      x: editX,
      y: buttonY,
      w: buttonW,
      h: buttonHeight,
      radius: Math.round(buttonHeight / 2),
      normal_color: ACCENT_COLOR,
      press_color: ACCENT_PRESS_COLOR,
      color: ACCENT_TEXT_COLOR,
      text_size: textSize(19),
      text: editing ? t('done') : t('edit'),
      click_func: toggleEdit,
    })

    refresh()
  },

})
