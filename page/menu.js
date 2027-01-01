import { createWidget, widget, prop, align, setStatusBarVisible } from '@zos/ui'
import { getDeviceInfo, SCREEN_SHAPE_SQUARE } from '@zos/device'
import { back, push, replace } from '@zos/router'
import { localStorage } from '@zos/storage'
import { getText } from '@zos/i18n'

const MODE_MIX = 'mix'
const MODE_WISE = 'wise'
const MODE_FUNNY = 'funny'
const MODE_SHORT = 'short'
const MODE_FAVORITES = 'favorites'
const MAX_FAVORITES = 50
const KEY_MODE = 'fortune.mode'
const KEY_LARGE = 'fortune.large'
const KEY_FAVORITES = 'fortune.favorites'
const KEY_FAV_SORT = 'fortune.favSort'

const BACKGROUND_COLOR = 0x101014
const ITEM_COLOR = 0x1c1c24
const ACCENT_COLOR = 0xe8a33d
const QUOTE_COLOR = 0xf4f0e6

const DEFAULT_TEXT = {
  options: 'OPTIONS',
  manageFavorites: 'Manage favorites',
  shareSaying: 'Share saying',
  modeMix: 'Mix',
  modeWise: 'Wise',
  modeFunny: 'Funny',
  modeShort: 'Short',
  modeFavorites: 'Favorites',
  largeTextOn: 'Large text: On',
  largeTextOff: 'Large text: Off',
  favSortRecent: 'Sort favorites: Recent',
  favSortAz: 'Sort favorites: A-Z',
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

function storageSet(key, value) {
  try {
    localStorage.setItem(key, value)
  } catch (error) {}
}

let listWidget = null
let menuItems = []

function readFavoriteCount() {
  const saved = storageGet(KEY_FAVORITES, [])
  if (!Array.isArray(saved)) return 0
  return saved.filter((item) => typeof item === 'string' && item).slice(0, MAX_FAVORITES).length
}

function readFavoriteSort() {
  return storageGet(KEY_FAV_SORT, 'recent') === 'az' ? 'az' : 'recent'
}

function makeMenuItems() {
  const savedMode = storageGet(KEY_MODE, MODE_MIX)
  const currentMode =
    [MODE_MIX, MODE_WISE, MODE_FUNNY, MODE_SHORT, MODE_FAVORITES].indexOf(savedMode) >= 0
      ? savedMode
      : MODE_MIX
  const largeText = !!storageGet(KEY_LARGE, false)
  const favoriteCount = readFavoriteCount()
  return [
    { id: 'mode', value: MODE_MIX, name: (currentMode === MODE_MIX ? '* ' : '') + t('modeMix') },
    { id: 'mode', value: MODE_WISE, name: (currentMode === MODE_WISE ? '* ' : '') + t('modeWise') },
    { id: 'mode', value: MODE_FUNNY, name: (currentMode === MODE_FUNNY ? '* ' : '') + t('modeFunny') },
    { id: 'mode', value: MODE_SHORT, name: (currentMode === MODE_SHORT ? '* ' : '') + t('modeShort') },
    {
      id: 'favorites',
      name:
        (currentMode === MODE_FAVORITES ? '* ' : '') +
        t('modeFavorites') +
        ' (' +
        favoriteCount +
        ')',
    },
    { id: 'manage', name: t('manageFavorites') + ' (' + favoriteCount + ')' },
    { id: 'sort', name: t(readFavoriteSort() === 'az' ? 'favSortAz' : 'favSortRecent') },
    { id: 'share', name: t('shareSaying') },
    { id: 'large', name: t(largeText ? 'largeTextOn' : 'largeTextOff') },
    { id: 'back', name: t('back') },
  ]
}

function refreshMenu() {
  menuItems = makeMenuItems()
  if (!listWidget) return
  try {
    listWidget.setProperty(prop.UPDATE_DATA, {
      data_array: menuItems,
      data_count: menuItems.length,
      on_page: 1,
    })
  } catch (error) {}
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

    const largeText = !!storageGet(KEY_LARGE, false)
    const headerY = Math.round(26 * scale)
    const headerHeight = Math.round((largeText ? 28 : 24) * scale)
    const side = round ? Math.round(width * 0.2) : Math.round(24 * scale)
    let headerX = 0
    let headerW = width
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
    const listX = side
    const listW = width - side * 2
    const listY = headerY + headerHeight + Math.round(12 * scale)
    const listH = height - listY - Math.round((round ? 58 : 28) * scale)
    const itemHeight = Math.round(54 * scale)
    const itemSpace = Math.round(8 * scale)
    const fontScale = largeText ? 1.18 : 1
    const textSize = (base) => Math.round(base * scale * fontScale)

    menuItems = makeMenuItems()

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
      text_size: textSize(19),
      align_h: align.CENTER_H,
      align_v: align.CENTER_V,
      text: t('options'),
    })

    listWidget = createWidget(widget.SCROLL_LIST, {
      x: listX,
      y: listY,
      w: listW,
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
              x: 0,
              y: 0,
              w: listW,
              h: itemHeight,
              key: 'name',
              color: QUOTE_COLOR,
              text_size: textSize(21),
              align_h: align.CENTER_H,
              align_v: align.CENTER_V,
            },
          ],
          text_view_count: 1,
          item_height: itemHeight,
        },
      ],
      item_config_count: 1,
      data_array: menuItems,
      data_count: menuItems.length,
      item_click_func: (list, index) => {
        const item = menuItems[index]
        if (!item) return
        if (item.id === 'back') {
          back()
          return
        }
        if (item.id === 'favorites') {
          // The main page shows an empty-state message when no favorites are
          // saved yet, so choosing Favorites always changes the mood.
          storageSet(KEY_MODE, MODE_FAVORITES)
          back()
          return
        }
        if (item.id === 'manage') {
          try {
            // Replace the options page so Back from the list returns to the
            // main page, not to the options page.
            replace({ url: 'page/favorites' })
          } catch (error) {}
          return
        }
        if (item.id === 'sort') {
          storageSet(KEY_FAV_SORT, readFavoriteSort() === 'az' ? 'recent' : 'az')
          refreshMenu()
          return
        }
        if (item.id === 'share') {
          try {
            push({ url: 'page/share' })
          } catch (error) {}
          return
        }
        if (item.id === 'large') {
          storageSet(KEY_LARGE, !storageGet(KEY_LARGE, false))
          back()
          return
        }
        if (item.id === 'mode') {
          storageSet(KEY_MODE, item.value)
          back()
        }
      },
    })
  },

  // Returning from the favorites page: show the current favorite counts.
  onShow() {
    refreshMenu()
  },

  onDestroy() {
    listWidget = null
  },
})
