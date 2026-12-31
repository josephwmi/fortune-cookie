#!/usr/bin/env node
// Exercise the menu, favorites manager, share screen and daily widget in Node
// with mocked Zepp OS modules. This catches broken navigation, stale favorite
// lists and widget layout errors without a watch.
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
const firstQuote = quoteData.wisdom[0]
const secondQuote = quoteData.wisdom[1]
const thirdQuote = quoteData.wisdom[2]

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
  return x >= 0 && y >= 0 && x + w <= width + 0.5 && y + h <= height + 0.5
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
let lists = byType(context, 'widget.SCROLL_LIST')
if (lists.length !== 1) fail('menu did not create one SCROLL_LIST')
let items = lists[0].props.data_array || []
if (!items.some((item) => item.id === 'manage')) fail('menu has no Manage favorites row')
if (!items.some((item) => item.id === 'share')) fail('menu has no Share saying row')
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
lists = byType(context, 'widget.SCROLL_LIST')
if (lists.length !== 1) fail('favorites page did not create a SCROLL_LIST')
if ((lists[0].props.data_array || []).length !== 3) fail('favorites page did not list all three favorites')
lists[0].props.item_click_func(lists[0], 1)
if (storageData.get('fortune.last') !== secondQuote) fail('tapping a favorite did not save it as the last saying')
if (storageData.get('fortune.lastMode') !== 'favorites') fail('tapping a favorite did not save its mode')
if (storageData.get('fortune.mode') !== 'favorites') fail('tapping a favorite did not switch to Favorites mode')
if (storageData.get('fortune.pick')) fail('tapping a favorite left a stored pick behind')
if (replaced.length !== 0) fail('tapping a favorite used replace instead of Back: ' + JSON.stringify(replaced))
if (backCount !== 1) fail('tapping a favorite did not return to the page below (the main page)')

// Open in edit mode, remove the first favorite, then remove all.
context = makeContext()
evaluate('page/favorites.js', context)
context.__page.build()
let edit = context.created.find((item) => item.type === 'widget.BUTTON' && item.props.text === 'EDIT')
if (!edit) fail('favorites page has no EDIT button')
edit.props.click_func()
lists = byType(context, 'widget.SCROLL_LIST')
if (!String(lists[0].props.data_array[0].name).startsWith('× ')) {
  fail('edit mode did not mark rows for removal')
}
lists[0].props.item_click_func(lists[0], 0)
let stored = storageData.get('fortune.favorites')
if (!Array.isArray(stored) || stored.length !== 2 || stored[0] !== secondQuote) {
  fail('removing a favorite in edit mode did not update storage')
}
if (lists[0].props.data_array.length !== 2) fail('removing a favorite did not refresh the list')
edit = context.created.find((item) => item.type === 'widget.BUTTON' && item.props.text === 'DONE')
if (!edit) fail('edit mode did not change EDIT to DONE')
edit.props.click_func()
if (storageData.get('fortune.favorites').length !== 2) fail('DONE changed the favorites list')

storageData.set('fortune.favorites', [])
context = makeContext()
evaluate('page/favorites.js', context)
context.__page.build()
const emptyText = context.created.find((item) => item.props && String(item.props.text || '').indexOf('No saved') >= 0)
if (!emptyText) fail('empty favorites page did not show the empty message')

// --- Share screen --------------------------------------------------------

storageData.clear()
pushed = []
replaced = []
backCount = 0
storageData.set('fortune.last', firstQuote)
context = makeContext()
evaluate('page/share.js', context)
context.__page.build()
const qr = byType(context, 'widget.QRCODE')
if (qr.length !== 1) fail('share page did not create one QR code')
if (qr[0].props.content !== firstQuote) fail('share QR code does not hold the current saying')
if (!within(PROFILE_WIDTH, PROFILE_HEIGHT, qr[0])) fail('share QR code is outside the screen')
const backButton = context.created.find((item) => item.type === 'widget.BUTTON' && item.props.text === 'Back')
if (!backButton) fail('share page has no Back button')
backButton.props.click_func()
if (backCount !== 1) fail('share Back did not go back')

// --- Daily widget --------------------------------------------------------

storageData.clear()
pushed = []
storageData.set('fortune.mode', 'mix')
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
const widgetTexts = context.created.filter((item) => item.type === 'widget.TEXT').map((item) => item.props.text)
if (!widgetTexts.some((text) => typeof text === 'string' && text.length > 0)) {
  fail('daily widget drew no text')
}
const widgetQuote = context.created.find(
  (item) => item.type === 'widget.TEXT' && String(item.props.text || '').length > 20
)
if (!widgetQuote) fail('daily widget did not show a saying')
for (const item of context.created) {
  if (!within(PROFILE_WIDTH, PROFILE_HEIGHT, item)) {
    fail('daily widget placed a ' + item.type + ' outside the screen: ' + JSON.stringify(item.props).slice(0, 120))
  }
}
const background = context.created.find((item) => item.type === 'widget.FILL_RECT')
if (!background || !background.listeners || !background.listeners['event.CLICK_DOWN']) {
  fail('daily widget background does not open the app on tap')
}
background.listeners['event.CLICK_DOWN'][0]()
if (pushed[pushed.length - 1] !== 'page/index') fail('daily widget tap did not open page/index')

console.log('pages check ok: menu, favorites manager, share screen and daily widget (' + PROFILE_WIDTH + 'x' + PROFILE_HEIGHT + ' ' + (PROFILE_SQUARE ? 'square' : 'round') + ')')
