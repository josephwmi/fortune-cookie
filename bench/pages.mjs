#!/usr/bin/env node
// Exercise the menu, favorites manager, share screen and daily widget in Node
// with mocked Zepp OS modules. This catches broken navigation, stale favorite
// lists, missing undo/sort/large-text behavior and widget layout errors
// without a watch.
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const PROFILE_WIDTH = Number(process.env.FORTUNE_WIDTH) || 480
const PROFILE_HEIGHT = Number(process.env.FORTUNE_HEIGHT) || 480
const PROFILE_SQUARE = process.env.FORTUNE_SHAPE === 'square'

function fail(message) {
  console.error('PAGES FAILED: ' + message)
  process.exit(1)
}

const enumMock = (prefix) => new Proxy({}, { get: (_t, key) => prefix + '.' + String(key) })
const clone = (value) => (value === undefined ? value : JSON.parse(JSON.stringify(value)))

const storageData = new Map()
const localStorage = {
  getItem(key, fallback) {
    if (!storageData.has(key)) return clone(fallback)
    return clone(storageData.get(key))
  },
  setItem(key, value) {
    storageData.set(key, clone(value))
  },
  removeItem(key) {
    storageData.delete(key)
  },
  clear() {
    storageData.clear()
  },
}

const quoteData = JSON.parse(fs.readFileSync(path.join(root, 'assets', 'raw', 'quotes.json'), 'utf8'))
const shortSayings = quoteData.wisdom.filter(
  (value) => typeof value === 'string' && value.length >= 12 && value.length <= 32 && value.indexOf(' -- ') < 0
)
if (shortSayings.length < 3) fail('need three short sayings for the page checks')
const firstQuote = shortSayings[0]
const secondQuote = shortSayings[1]
const thirdQuote = shortSayings[2]
const longQuote = quoteData.wisdom.find((value) => Buffer.byteLength(value, 'utf8') > 260) || 'Long saying '.repeat(30).trim()

let pushed = []
let replaced = []
let backCount = 0
let mockLanguage = 'en'

function makeContext(extra = {}) {
  const created = []
  const context = {
    console,
    localStorage,
    getDeviceInfo: () => ({ width: PROFILE_WIDTH, height: PROFILE_HEIGHT, screenShape: PROFILE_SQUARE ? 0 : 1 }),
    setStatusBarVisible: () => {},
    getText: (key) => (key === 'language' ? mockLanguage : key),
    push: (option) => pushed.push(option && option.url),
    replace: (option) => replaced.push(option && option.url),
    back: () => {
      backCount += 1
    },
    Page: (config) => {
      context.__page = config
    },
    SecondaryWidget: (config) => {
      context.__widget = config
    },
    createWidget: (type, props) => {
      const widget = {
        type,
        props: { ...props },
        addEventListener(name, callback) {
          if (!this.listeners) this.listeners = {}
          if (!this.listeners[name]) this.listeners[name] = []
          this.listeners[name].push(callback)
        },
        setProperty(name, value) {
          if (value && typeof value === 'object') Object.assign(this.props, value)
          else this.props[name] = value
        },
      }
      created.push(widget)
      return widget
    },
    widget: enumMock('widget'),
    prop: enumMock('prop'),
    align: enumMock('align'),
    text_style: enumMock('text_style'),
    event: enumMock('event'),
    SCREEN_SHAPE_SQUARE: 0,
    openAssetsSync: (option) => fs.openSync(path.join(root, 'assets', String(option.path)), 'r'),
    readSync: ({ fd, buffer, options }) => {
      const view = new Uint8Array(buffer)
      const length = options && typeof options.length === 'number' ? options.length : view.length
      const position = options && typeof options.position === 'number' ? options.position : null
      return fs.readSync(fd, view, 0, length, position)
    },
    closeSync: (fd) => fs.closeSync(fd),
    statAssetsSync: ({ path: assetPath }) => fs.statSync(path.join(root, 'assets', String(assetPath))),
    O_RDONLY: 0,
    created,
    ...extra,
  }
  context.__context = context
  return context
}

function stripModules(source, keepExports = false) {
  let out = source.replace(/^import[\s\S]*?from\s+['"][^'"]+['"]\s*$/gm, '')
  if (!keepExports) out = out.replace(/^export\s+/gm, '')
  return out
}

function evaluate(file, context) {
  const source = stripModules(fs.readFileSync(path.join(root, file), 'utf8'))
  try {
    vm.runInContext(source, vm.createContext(context), { filename: file, timeout: 10000 })
  } catch (error) {
    fail('cannot evaluate ' + file + ' - ' + (error && error.message ? error.message : error))
  }
}

function byType(context, type) {
  return context.created.filter((item) => item.type === type)
}

function byText(context, text) {
  return context.created.find((item) => item.props && item.props.text === text)
}

function within(width, height, item) {
  const { x, y, w, h } = item.props
  if ([x, y, w, h].some((value) => typeof value !== 'number')) return true
  if (x < 0 || y < 0 || x + w > width + 0.5 || y + h > height + 0.5) return false
  if (PROFILE_SQUARE || item.type === 'widget.FILL_RECT') return true
  // Round screens clip anything outside the circle, so every visible control,
  // list and text box must keep all four corners inside it.
  const centerX = width / 2
  const centerY = height / 2
  const radius = Math.min(width, height) / 2
  return [
    [x, y],
    [x + w, y],
    [x, y + h],
    [x + w, y + h],
  ].every(([cornerX, cornerY]) => Math.hypot(cornerX - centerX, cornerY - centerY) <= radius + 0.5)
}

function checkBounds(context, label) {
  for (const item of context.created) {
    if (!within(PROFILE_WIDTH, PROFILE_HEIGHT, item)) {
      fail(
        label +
          ' placed a ' +
          item.type +
          ' outside the ' +
          PROFILE_WIDTH +
          'x' +
          PROFILE_HEIGHT +
          ' ' +
          (PROFILE_SQUARE ? 'screen' : 'round screen') +
          ': ' +
          JSON.stringify(item.props).slice(0, 140)
      )
    }
    const { x, y, w, h } = item.props
    if ([x, y, w, h].every((value) => typeof value === 'number') && (w < 0 || h < 0)) {
      fail(label + ' created a widget with a negative size: ' + JSON.stringify(item.props).slice(0, 140))
    }
  }
}

function button(context, text) {
  return context.created.find((item) => item.type === 'widget.BUTTON' && item.props.text === text)
}

function checkShareLayout(context, label) {
  const qrItem = byType(context, 'widget.QRCODE')[0]
  const caption = context.created.find(
    (item) => item.type === 'widget.TEXT' && String(item.props.text || '').indexOf('SCAN') >= 0
  )
  const back = button(context, 'Back')
  if (!qrItem || !caption || !back) fail(label + ' is missing the QR code, hint or Back button')
  const qr = qrItem.props
  const hint = caption.props
  const backProps = back.props
  const bg = { x: qr.bg_x, y: qr.bg_y, w: qr.bg_w, h: qr.bg_h }
  if (![bg.x, bg.y, bg.w, bg.h].every((value) => typeof value === 'number')) {
    fail(label + ' QR code has no white background')
  }
  if (bg.w <= qr.w || bg.h <= qr.h) fail(label + ' QR background has no margin')
  if (bg.x > qr.x || bg.y > qr.y || bg.x + bg.w < qr.x + qr.w || bg.y + bg.h < qr.y + qr.h) {
    fail(label + ' QR code is not inside its white background')
  }
  if (!within(PROFILE_WIDTH, PROFILE_HEIGHT, { type: 'widget.QRCODE', props: bg })) {
    fail(label + ' QR background is outside the screen')
  }
  if (qr.y + qr.h > hint.y + 0.5) fail(label + ' QR code overlaps its hint')
  if (bg.y + bg.h > hint.y + 0.5) fail(label + ' QR background overlaps its hint')
  if (hint.text_style !== 'text_style.WRAP') fail(label + ' share hint does not wrap')
  if (hint.y + hint.h > backProps.y + 0.5) fail(label + ' share hint overlaps the Back button')
  if (hint.h + 0.5 < hint.text_size * 1.4 * 2) {
    fail(label + ' share hint box is too short for two lines')
  }
  return { qr: qrItem, caption, back }
}

// --- Menu ---------------------------------------------------------------

storageData.clear()
pushed = []
replaced = []
backCount = 0
storageData.set('fortune.favorites', [firstQuote, secondQuote])
let context = makeContext()
evaluate('page/menu.js', context)
if (!context.__page) fail('menu did not register a Page')
context.__page.build()
checkBounds(context, 'menu')
let lists = byType(context, 'widget.SCROLL_LIST')
if (lists.length !== 1) fail('menu did not create one SCROLL_LIST')
let items = lists[0].props.data_array || []
if (!items.some((item) => item.id === 'manage')) fail('menu has no Manage favorites row')
if (!items.some((item) => item.id === 'share')) fail('menu has no Share saying row')
if (!items.some((item) => item.id === 'sort')) fail('menu has no favorite sort row')
let sortRow = items.find((item) => item.id === 'sort')
if (sortRow.name.indexOf('Recent') < 0) fail('menu favorite sort did not default to Recent: ' + sortRow.name)

const standardMenuTextSize = lists[0].props.item_config[0].text_view[0].text_size
const sortIndex = items.findIndex((item) => item.id === 'sort')
lists[0].props.item_click_func(lists[0], sortIndex)
if (storageData.get('fortune.favSort') !== 'az') fail('sort row did not switch to A-Z')
items = lists[0].props.data_array || []
sortRow = items.find((item) => item.id === 'sort')
if (!sortRow || String(sortRow.name).indexOf('A-Z') < 0) fail('sort row did not update after tapping it')
if (pushed.length !== 0 || replaced.length !== 0) fail('sort row left the options menu')
lists[0].props.item_click_func(lists[0], sortIndex)
if (storageData.get('fortune.favSort') !== 'recent') fail('sort row did not switch back to Recent')

const manageIndex = items.findIndex((item) => item.id === 'manage')
lists[0].props.item_click_func(lists[0], manageIndex)
if (replaced[replaced.length - 1] !== 'page/favorites') {
  fail('Manage favorites did not replace the options page with page/favorites')
}
const shareIndex = items.findIndex((item) => item.id === 'share')
lists[0].props.item_click_func(lists[0], shareIndex)
if (pushed[pushed.length - 1] !== 'page/share') fail('Share saying did not open page/share')

// Returning from the favorites manager must refresh both favorite counts.
storageData.set('fortune.favorites', [firstQuote])
context.__page.onShow()
items = lists[0].props.data_array || []
const favoritesRow = items.find((item) => item.id === 'favorites')
const manageRow = items.find((item) => item.id === 'manage')
if (!favoritesRow || favoritesRow.name.indexOf('(1)') < 0) {
  fail('Favorites count was not refreshed after favorites changed: ' + JSON.stringify(favoritesRow && favoritesRow.name))
}
if (!manageRow || manageRow.name.indexOf('(1)') < 0) {
  fail('Manage favorites count was not refreshed after favorites changed: ' + JSON.stringify(manageRow && manageRow.name))
}

// Choosing Favorites with no saved sayings still changes the mood, so the
// main page can show its empty-state message instead of staying in Mix.
storageData.clear()
backCount = 0
context = makeContext()
evaluate('page/menu.js', context)
context.__page.build()
lists = byType(context, 'widget.SCROLL_LIST')
items = lists[0].props.data_array || []
const emptyFavoritesIndex = items.findIndex((item) => item.id === 'favorites')
lists[0].props.item_click_func(lists[0], emptyFavoritesIndex)
if (storageData.get('fortune.mode') !== 'favorites') {
  fail('choosing Favorites with no saved sayings did not change the mood')
}
if (backCount !== 1) fail('choosing Favorites did not return to the main page')

// Large text enlarges the menu text and shows the on state.
storageData.clear()
storageData.set('fortune.large', true)
context = makeContext()
evaluate('page/menu.js', context)
context.__page.build()
checkBounds(context, 'large menu')
lists = byType(context, 'widget.SCROLL_LIST')
const largeMenuTextSize = lists[0].props.item_config[0].text_view[0].text_size
if (!(largeMenuTextSize > standardMenuTextSize)) {
  fail('Large text did not enlarge menu rows: ' + standardMenuTextSize + ' -> ' + largeMenuTextSize)
}
const largeRow = (lists[0].props.data_array || []).find((item) => item.id === 'large')
if (!largeRow || largeRow.name.indexOf('On') < 0) fail('Large text row did not show On: ' + JSON.stringify(largeRow && largeRow.name))

// --- Favorites manager ---------------------------------------------------

storageData.clear()
pushed = []
replaced = []
backCount = 0
storageData.set('fortune.favorites', [firstQuote, secondQuote, thirdQuote])
storageData.set('fortune.mode', 'mix')
context = makeContext()
evaluate('page/favorites.js', context)
context.__page.build()
checkBounds(context, 'favorites page')
lists = byType(context, 'widget.SCROLL_LIST')
if (lists.length !== 1) fail('favorites page did not create a SCROLL_LIST')
let favRows = lists[0].props.data_array || []
if (favRows.length !== 3) fail('favorites page did not list all three favorites')
if (favRows[0].name !== thirdQuote) fail('recent sort did not show the newest favorite first: ' + favRows[0].name)
const favHeader = byText(context, 'FAVORITES (3)')
if (!favHeader || favHeader.type !== 'widget.BUTTON') {
  fail('favorites header is not one button that holds the title, hint and undo')
}
// Recent order is [third, second, first]; index 1 is the second favorite.
lists[0].props.item_click_func(lists[0], 1)
if (storageData.get('fortune.last') !== secondQuote) fail('tapping a favorite did not save it as the last saying')
if (storageData.get('fortune.lastMode') !== 'favorites') fail('tapping a favorite did not save its mode')
if (storageData.get('fortune.mode') !== 'favorites') fail('tapping a favorite did not switch to Favorites mode')
if (storageData.get('fortune.pick')) fail('tapping a favorite left a stored pick behind')
if (replaced.length !== 0) fail('tapping a favorite used replace instead of Back: ' + JSON.stringify(replaced))
if (backCount !== 1) fail('tapping a favorite did not return to the page below (the main page)')

// A-Z sort changes only the list order.
storageData.set('fortune.favSort', 'az')
context = makeContext()
evaluate('page/favorites.js', context)
context.__page.build()
checkBounds(context, 'A-Z favorites page')
lists = byType(context, 'widget.SCROLL_LIST')
favRows = lists[0].props.data_array || []
if (favRows[0].name !== firstQuote || favRows[1].name !== secondQuote || favRows[2].name !== thirdQuote) {
  fail('A-Z sort did not order the favorites: ' + JSON.stringify(favRows.map((item) => item.name)))
}

// Open in edit mode, remove the newest favorite, undo it, remove it again.
storageData.delete('fortune.favSort')
context = makeContext()
evaluate('page/favorites.js', context)
context.__page.build()
checkBounds(context, 'edit favorites page')
let edit = button(context, 'EDIT')
if (!edit) fail('favorites page has no EDIT button')
edit.props.click_func()
lists = byType(context, 'widget.SCROLL_LIST')
favRows = lists[0].props.data_array || []
if (!String(favRows[0].name).startsWith('× ')) {
  fail('edit mode did not mark rows for removal')
}
lists[0].props.item_click_func(lists[0], 0)
let stored = storageData.get('fortune.favorites')
if (!Array.isArray(stored) || stored.length !== 2 || stored[0] !== firstQuote || stored[1] !== secondQuote) {
  fail('removing a favorite in edit mode did not update storage: ' + JSON.stringify(stored))
}
if (lists[0].props.data_array.length !== 2) fail('removing a favorite did not refresh the list')
const undo = context.created.find(
  (item) => item.type === 'widget.BUTTON' && String(item.props.text || '').indexOf('UNDO') >= 0
)
if (!undo) fail('undo button did not appear after removing a favorite')
if (!context.created.some((item) => String(item.props.text || '').indexOf('REMOVED') >= 0)) {
  fail('remove hint was not shown after removing a favorite')
}
if (context.created.some((item) => item !== undo && String(item.props.text || '').indexOf('FAVORITES') >= 0)) {
  fail('a separate favorites title is still shown under the undo button')
}
checkBounds(context, 'favorites undo header')
undo.props.click_func()
stored = storageData.get('fortune.favorites')
if (!Array.isArray(stored) || stored.length !== 3 || stored[0] !== firstQuote || stored[2] !== thirdQuote) {
  fail('undo did not restore the removed favorite: ' + JSON.stringify(stored))
}
if (lists[0].props.data_array.length !== 3) fail('undo did not refresh the list')
if (context.created.some((item) => item.type === 'widget.BUTTON' && String(item.props.text || '').indexOf('UNDO') >= 0)) {
  fail('undo button stayed visible after restoring the favorite')
}

lists[0].props.item_click_func(lists[0], 0)
stored = storageData.get('fortune.favorites')
if (!Array.isArray(stored) || stored.length !== 2) fail('second removal in edit mode did not update storage')
edit = button(context, 'DONE')
if (!edit) fail('edit mode did not change EDIT to DONE')
edit.props.click_func()
if (storageData.get('fortune.favorites').length !== 2) fail('DONE changed the favorites list')

storageData.set('fortune.favorites', [])
context = makeContext()
evaluate('page/favorites.js', context)
context.__page.build()
checkBounds(context, 'empty favorites page')
const emptyText = context.created.find((item) => item.props && String(item.props.text || '').indexOf('No saved') >= 0)
if (!emptyText) fail('empty favorites page did not show the empty message')

// Large text enlarges the favorites controls and list.
storageData.clear()
storageData.set('fortune.favorites', [firstQuote, secondQuote])
context = makeContext()
evaluate('page/favorites.js', context)
context.__page.build()
const standardFavTitle = byText(context, 'FAVORITES (2)')
if (!standardFavTitle) fail('favorites page has no title')
const standardFavSize = standardFavTitle.props.text_size
storageData.set('fortune.large', true)
context = makeContext()
evaluate('page/favorites.js', context)
context.__page.build()
checkBounds(context, 'large favorites page')
const largeFavTitle = byText(context, 'FAVORITES (2)')
if (!largeFavTitle || !(largeFavTitle.props.text_size > standardFavSize)) {
  fail('Large text did not enlarge the favorites page: ' + standardFavSize + ' -> ' + (largeFavTitle && largeFavTitle.props.text_size))
}

// --- Share screen --------------------------------------------------------

storageData.clear()
pushed = []
replaced = []
backCount = 0
storageData.set('fortune.last', firstQuote)
context = makeContext()
evaluate('page/share.js', context)
context.__page.build()
checkBounds(context, 'share page')
const shareLayout = checkShareLayout(context, 'share page')
const qr = [shareLayout.qr]
if (qr.length !== 1) fail('share page did not create one QR code')
if (qr[0].props.content !== firstQuote) fail('share QR code does not hold the current saying')
if (!within(PROFILE_WIDTH, PROFILE_HEIGHT, qr[0])) fail('share QR code is outside the screen')
const backButton = shareLayout.back
const standardShareSize = backButton.props.text_size
backButton.props.click_func()
if (backCount !== 1) fail('share Back did not go back')

// A long saying must not make a dense QR code; it shows a clear message.
storageData.set('fortune.last', longQuote)
context = makeContext()
evaluate('page/share.js', context)
context.__page.build()
checkBounds(context, 'long share page')
if (byType(context, 'widget.QRCODE').length !== 0) fail('share page created a QR code for a long saying')
if (!context.created.some((item) => String(item.props.text || '').indexOf('too long') >= 0)) {
  fail('share page did not explain that the long saying is too long for a QR code')
}

// Large text enlarges the share controls too.
storageData.set('fortune.last', firstQuote)
storageData.set('fortune.large', true)
context = makeContext()
evaluate('page/share.js', context)
context.__page.build()
checkBounds(context, 'large share page')
const largeShare = checkShareLayout(context, 'large share page')
const largeBackButton = largeShare.back
if (!largeBackButton || !(largeBackButton.props.text_size > standardShareSize)) {
  fail('Large text did not enlarge the share page: ' + standardShareSize + ' -> ' + (largeBackButton && largeBackButton.props.text_size))
}

// The QR widget crashes the watch for sayings that need QR version 8 or 9.
// 154 bytes fits version 7; 155 bytes and a 209-byte saying must show the
// message instead of reaching the QR widget.
storageData.delete('fortune.large')
const qrLimitQuote = 'a'.repeat(154)
storageData.set('fortune.last', qrLimitQuote)
context = makeContext()
evaluate('page/share.js', context)
context.__page.build()
checkBounds(context, 'share page at QR limit')
checkShareLayout(context, 'share page at QR limit')
const limitQr = byType(context, 'widget.QRCODE')
if (limitQr.length !== 1 || limitQr[0].props.content !== qrLimitQuote) {
  fail('share page did not create a QR code for a 154-byte saying')
}
for (const bytes of [155, 209]) {
  storageData.set('fortune.last', 'a'.repeat(bytes))
  context = makeContext()
  evaluate('page/share.js', context)
  context.__page.build()
  checkBounds(context, bytes + '-byte share page')
  if (byType(context, 'widget.QRCODE').length !== 0) {
    fail('share page created a QR code for a ' + bytes + '-byte saying')
  }
  if (!context.created.some((item) => String(item.props.text || '').indexOf('too long') >= 0)) {
    fail('share page did not show the too-long message for a ' + bytes + '-byte saying')
  }
}

// --- Daily widget --------------------------------------------------------

storageData.clear()
pushed = []
storageData.set('fortune.mode', 'favorites')
storageData.set('fortune.favorites', [firstQuote])
context = makeContext()
const engineSource = stripModules(fs.readFileSync(path.join(root, 'page', 'quote-engine.js'), 'utf8'))
const widgetSource = stripModules(fs.readFileSync(path.join(root, 'secondary-widget', 'index.js'), 'utf8'))
const indexSource = fs
  .readFileSync(path.join(root, 'page', 'quote-index.js'), 'utf8')
  .replace(/^export\s+/gm, '')
try {
  vm.runInContext(indexSource + '\n' + engineSource + '\n' + widgetSource, vm.createContext(context), {
    filename: 'secondary-widget/index.js',
    timeout: 10000,
  })
} catch (error) {
  fail('cannot evaluate the daily widget - ' + (error && error.message ? error.message : error))
}
if (!context.__widget) fail('daily widget did not register a SecondaryWidget')
context.__widget.build()
checkBounds(context, 'daily widget')
const widgetTexts = context.created.filter((item) => item.type === 'widget.TEXT').map((item) => item.props.text)
if (!widgetTexts.some((text) => typeof text === 'string' && text.length > 0)) {
  fail('daily widget drew no text')
}
const widgetQuote = context.created.find(
  (item) => item.type === 'widget.TEXT' && String(item.props.text || '').length > 20
)
if (!widgetQuote) fail('daily widget did not show a saying')
const standardWidgetSize = widgetQuote.props.text_size
const background = context.created.find((item) => item.type === 'widget.FILL_RECT')
if (!background || !background.listeners || !background.listeners['event.CLICK_DOWN']) {
  fail('daily widget background does not open the app on tap')
}
background.listeners['event.CLICK_DOWN'][0]()
if (pushed[pushed.length - 1] !== 'page/index') fail('daily widget tap did not open page/index')

// Large text enlarges the widget saying when the widget resumes.
storageData.set('fortune.large', true)
context.__widget.onResume()
checkBounds(context, 'large daily widget')
if (!(widgetQuote.props.text_size > standardWidgetSize)) {
  fail('Large text did not enlarge the daily widget saying: ' + standardWidgetSize + ' -> ' + widgetQuote.props.text_size)
}

console.log(
  'pages check ok: menu, favorites manager, share screen and daily widget (' +
    PROFILE_WIDTH +
    'x' +
    PROFILE_HEIGHT +
    ' ' +
    (PROFILE_SQUARE ? 'square' : 'round') +
    ')'
)
