#!/usr/bin/env node
// Mock watch page stack test. Runs the real main, options, favorites and share
// pages with one shared localStorage and a router stack that mimics push,
// replace, back and page lifecycle calls. This verifies the v1.4.1 favorites
// return, Back behavior and menu count refresh without a watch or simulator.
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const PROFILE_WIDTH = Number(process.env.FORTUNE_WIDTH) || 480
const PROFILE_HEIGHT = Number(process.env.FORTUNE_HEIGHT) || 480
const PROFILE_SQUARE = process.env.FORTUNE_SHAPE === 'square'

function fail(message) {
  console.error('PAGE STACK FAILED: ' + message)
  process.exit(1)
}

const enumMock = (prefix) => new Proxy({}, { get: (_t, key) => prefix + '.' + String(key) })
const clone = (value) => (value === undefined ? value : JSON.parse(JSON.stringify(value)))
const stripModules = (source) =>
  source
    .replace(/^import[\s\S]*?from\s+['"][^'"]+['"]\s*$/gm, '')
    .replace(/^export\s+/gm, '')

const quoteData = JSON.parse(fs.readFileSync(path.join(root, 'assets', 'raw', 'quotes.json'), 'utf8'))
const shortSayings = quoteData.wisdom.filter(
  (value) => typeof value === 'string' && value.length >= 12 && value.length <= 32 && value.indexOf(' -- ') < 0
)
if (shortSayings.length < 3) fail('need three short sayings for the page stack test')
const firstQuote = shortSayings[0]
const secondQuote = shortSayings[1]
const thirdQuote = shortSayings[2]

const indexSource = stripModules(fs.readFileSync(path.join(root, 'page', 'index.js'), 'utf8'))
const engineSource = stripModules(fs.readFileSync(path.join(root, 'page', 'quote-engine.js'), 'utf8'))
const indexMatch = fs
  .readFileSync(path.join(root, 'page', 'quote-index.js'), 'utf8')
  .match(/QUOTE_INDEX\s*=\s*(\{[\s\S]*\})/)
if (!indexMatch) fail('page/quote-index.js does not hold QUOTE_INDEX')
const quoteIndex = JSON.parse(indexMatch[1])

const pageSources = {
  'page/index': indexSource,
  'page/menu': stripModules(fs.readFileSync(path.join(root, 'page', 'menu.js'), 'utf8')),
  'page/favorites': stripModules(fs.readFileSync(path.join(root, 'page', 'favorites.js'), 'utf8')),
  'page/share': stripModules(fs.readFileSync(path.join(root, 'page', 'share.js'), 'utf8')),
}

function todayText() {
  const now = new Date()
  const month = now.getMonth() + 1
  const day = now.getDate()
  return now.getFullYear() + '-' + (month < 10 ? '0' : '') + month + '-' + (day < 10 ? '0' : '') + day
}

function getTextLayout(text, options) {
  const perLine = Math.max(1, Math.floor(options.text_width / (options.text_size * 0.55)))
  const rows = Math.max(1, Math.ceil(text.length / perLine))
  return { height: rows * Math.round(options.text_size * 1.4), width: options.text_width, rows, result: 0 }
}

function makeWatch() {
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

  const stack = []
  const routerLog = []
  let exitCount = 0
  let pageSerial = 0

  const top = () => stack[stack.length - 1]
  const urls = () => stack.map((page) => page.url)

  function destroyPage(page) {
    if (!page || page.destroyed) return
    if (typeof page.config.onDestroy === 'function') {
      page.config.onDestroy()
    }
    page.destroyed = true
  }

  function checkBounds(page) {
    for (const item of page.widgets) {
      const { x, y, w, h } = item.props
      if ([x, y, w, h].some((value) => typeof value !== 'number')) continue
      if (w < 0 || h < 0 || x < 0 || y < 0 || x + w > PROFILE_WIDTH + 0.5 || y + h > PROFILE_HEIGHT + 0.5) {
        fail(
          page.url +
            ' placed a ' +
            item.type +
            ' outside the ' +
            PROFILE_WIDTH +
            'x' +
            PROFILE_HEIGHT +
            ' screen: ' +
            JSON.stringify(item.props).slice(0, 140)
        )
      }
      if (PROFILE_SQUARE || item.type === 'widget.FILL_RECT') continue
      const centerX = PROFILE_WIDTH / 2
      const centerY = PROFILE_HEIGHT / 2
      const radius = Math.min(PROFILE_WIDTH, PROFILE_HEIGHT) / 2
      const corners = [
        [x, y],
        [x + w, y],
        [x, y + h],
        [x + w, y + h],
      ]
      if (corners.some(([cornerX, cornerY]) => Math.hypot(cornerX - centerX, cornerY - centerY) > radius + 0.5)) {
        fail(
          page.url +
            ' placed a ' +
            item.type +
            ' outside the round screen circle: ' +
            JSON.stringify(item.props).slice(0, 140)
        )
      }
    }
  }

  function showPage(page) {
    if (typeof page.config.onShow === 'function') page.config.onShow()
    checkBounds(page)
  }

  function openPage(url) {
    const source = pageSources[url]
    if (!source) fail('router opened an unknown page: ' + url)
    const created = []
    const context = {
      console,
      localStorage,
      getDeviceInfo: () => ({ width: PROFILE_WIDTH, height: PROFILE_HEIGHT, screenShape: PROFILE_SQUARE ? 0 : 1 }),
      setStatusBarVisible: () => {},
      getText: (key) => key,
      getTextLayout,
      onKey: () => {},
      offKey: () => {},
      push: (option) => pushPage(option && option.url),
      replace: (option) => replacePage(option && option.url),
      back: () => goBack(),
      Page: (config) => {
        context.__page = config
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
      Vibrator: class Vibrator {
        start() {}
      },
      KEY_SELECT: 13,
      KEY_EVENT_CLICK: 1,
      O_RDONLY: 0,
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
      QUOTE_INDEX: quoteIndex,
      created,
    }
    context.__context = context

    const script = url === 'page/index' ? engineSource + '\n' + indexSource : source
    try {
      vm.runInContext(script, vm.createContext(context), { filename: url + '.js', timeout: 15000 })
    } catch (error) {
      fail('cannot evaluate ' + url + ' - ' + (error && error.message ? error.message : error))
    }

    const config = context.__page
    if (!config) fail(url + ' did not register a Page')
    const page = {
      id: ++pageSerial,
      url,
      config,
      context,
      widgets: created,
      destroyed: false,
      calls: {},
    }
    for (const hook of ['onInit', 'build', 'onShow', 'onHide', 'onDestroy']) {
      if (typeof config[hook] !== 'function') continue
      const original = config[hook]
      config[hook] = function (...args) {
        page.calls[hook] = (page.calls[hook] || 0) + 1
        return original.apply(config, args)
      }
    }

    stack.push(page)
    try {
      if (typeof config.onInit === 'function') config.onInit()
      if (typeof config.build === 'function') config.build()
      showPage(page)
      checkBounds(page)
    } catch (error) {
      fail(url + ' failed during its lifecycle - ' + (error && error.message ? error.message : error))
    }
    return page
  }

  function pushPage(url) {
    if (!url) fail('push called without a page URL')
    routerLog.push(['push', url])
    const previous = top()
    if (previous && typeof previous.config.onHide === 'function') previous.config.onHide()
    openPage(url)
  }

  function replacePage(url) {
    if (!url) fail('replace called without a page URL')
    routerLog.push(['replace', url])
    const previous = stack.pop()
    destroyPage(previous)
    openPage(url)
  }

  function goBack() {
    routerLog.push(['back'])
    const leaving = stack.pop()
    if (!leaving) {
      exitCount += 1
      return
    }
    destroyPage(leaving)
    const next = top()
    if (next) showPage(next)
    else exitCount += 1
  }

  return {
    launch: (url) => openPage(url),
    back: () => goBack(),
    top,
    urls,
    stack,
    routerLog,
    exited: () => exitCount,
    storage: {
      get: (key) => storageData.get(key),
      set: (key, value) => storageData.set(key, clone(value)),
      has: (key) => storageData.has(key),
      delete: (key) => storageData.delete(key),
      clear: () => storageData.clear(),
    },
  }
}

function seed(watch, favorites, mode = 'mix') {
  watch.storage.clear()
  watch.storage.set('fortune.mode', mode)
  watch.storage.set('fortune.favorites', favorites)
  watch.storage.set('fortune.last', favorites[0] || firstQuote)
  watch.storage.set('fortune.lastMode', mode)
  watch.storage.set('fortune.day', todayText())
  watch.storage.delete('fortune.pick')
}

function requireTop(watch, url) {
  const page = watch.top()
  if (!page || page.url !== url) {
    fail('expected top page ' + url + ', got stack ' + JSON.stringify(watch.urls()))
  }
  return page
}

function titleWidget(page) {
  return page.widgets.find((item) => item.type === 'widget.TEXT' && item.props.text === 'FORTUNE COOKIE')
}

function quoteWidget(page) {
  return page.widgets.find(
    (item) =>
      item.type === 'widget.TEXT' &&
      item.listeners &&
      item.listeners['event.CLICK_DOWN'] &&
      item.props.text !== 'FORTUNE COOKIE'
  )
}

function quoteText(page) {
  const widget = quoteWidget(page)
  return widget ? String(widget.props.text) : ''
}

function optionsButton(page) {
  return page.widgets.find((item) => item.type === 'widget.BUTTON' && item.props.text === 'OPTIONS')
}

function openMenu(watch) {
  const index = requireTop(watch, 'page/index')
  const title = titleWidget(index)
  if (!title || !title.listeners || !title.listeners['event.CLICK_DOWN']) {
    fail('main page title does not open the options menu')
  }
  const options = optionsButton(index)
  if (!options || typeof options.props.click_func !== 'function') {
    fail('main page has no visible Options button')
  }
  options.props.click_func()
  return requireTop(watch, 'page/menu')
}

function tapFavorite(page, quote) {
  const list = listWidget(page)
  const index = rows(page).findIndex((item) => String(item.name).replace(/^× /, '') === quote)
  if (index < 0) fail('favorites page has no row for ' + JSON.stringify(quote))
  list.props.item_click_func(list, index)
}

function listWidget(page) {
  const lists = page.widgets.filter((item) => item.type === 'widget.SCROLL_LIST')
  if (lists.length !== 1) fail(page.url + ' did not create one SCROLL_LIST')
  return lists[0]
}

function rows(page) {
  return listWidget(page).props.data_array || []
}

function rowIndex(page, id) {
  const index = rows(page).findIndex((item) => item.id === id)
  if (index < 0) fail(page.url + ' has no row with id ' + id)
  return index
}

function tapMenuRow(page, id) {
  const list = listWidget(page)
  list.props.item_click_func(list, rowIndex(page, id))
}

function pressButton(page, text) {
  const button = page.widgets.find((item) => item.type === 'widget.BUTTON' && item.props.text === text)
  if (!button) fail(page.url + ' has no ' + text + ' button')
  button.props.click_func()
}

function checkMenuCount(page, expected) {
  const items = rows(page)
  const favoritesRow = items.find((item) => item.id === 'favorites')
  const manageRow = items.find((item) => item.id === 'manage')
  const suffix = '(' + expected + ')'
  if (!favoritesRow || !String(favoritesRow.name).endsWith(suffix)) {
    fail('Favorites row count is wrong: ' + JSON.stringify(favoritesRow && favoritesRow.name))
  }
  if (!manageRow || !String(manageRow.name).endsWith(suffix)) {
    fail('Manage favorites row count is wrong: ' + JSON.stringify(manageRow && manageRow.name))
  }
}

function hasText(page, needle) {
  return page.widgets.some((item) => item.props && String(item.props.text || '').indexOf(needle) >= 0)
}

// --- Favorites return: choose a favorite and return to the main page -------

{
  const watch = makeWatch()
  seed(watch, [firstQuote, secondQuote])
  watch.launch('page/index')
  const indexPage = requireTop(watch, 'page/index')
  if (quoteText(indexPage) !== firstQuote) {
    fail('main page did not start with the saved last saying: ' + JSON.stringify(quoteText(indexPage)))
  }

  const menu = openMenu(watch)
  if (JSON.stringify(watch.urls()) !== JSON.stringify(['page/index', 'page/menu'])) {
    fail('options menu did not push on the main page: ' + JSON.stringify(watch.urls()))
  }
  checkMenuCount(menu, 2)
  if (!optionsButton(indexPage)) fail('main page did not draw the Options button')

  tapMenuRow(menu, 'manage')
  if (JSON.stringify(watch.urls()) !== JSON.stringify(['page/index', 'page/favorites'])) {
    fail('Manage favorites did not replace the options page: ' + JSON.stringify(watch.urls()))
  }
  if (!menu.destroyed) fail('options page is still alive below the favorites page')
  const favoritesPage = requireTop(watch, 'page/favorites')
  if (rows(favoritesPage).length !== 2) fail('favorites page did not list both saved sayings')

  const showsBefore = indexPage.calls.onShow || 0
  tapFavorite(favoritesPage, secondQuote)

  if (JSON.stringify(watch.urls()) !== JSON.stringify(['page/index'])) {
    fail('choosing a favorite did not return to the main page: ' + JSON.stringify(watch.urls()))
  }
  if (!favoritesPage.destroyed) fail('favorites page was not destroyed after Back')
  if (requireTop(watch, 'page/index') !== indexPage) fail('returned to a new main page instead of the existing one')
  if ((indexPage.calls.onShow || 0) <= showsBefore) fail('main page onShow did not run after choosing a favorite')
  if (watch.storage.get('fortune.last') !== secondQuote) fail('chosen favorite was not saved as the last saying')
  if (watch.storage.get('fortune.lastMode') !== 'favorites') fail('chosen favorite did not save its mode')
  if (watch.storage.get('fortune.mode') !== 'favorites') fail('chosen favorite did not switch to Favorites mode')
  if (watch.storage.has('fortune.pick')) fail('a fortune.pick key was left in storage')
  if (quoteText(indexPage) !== secondQuote) {
    fail('main page did not show the chosen favorite: ' + JSON.stringify(quoteText(indexPage)))
  }
  if (!hasText(indexPage, 'SAVED')) fail('main page did not show the SAVED label for the chosen favorite')
}

// --- Back behavior: Back from favorites lands on the main page ------------

{
  const watch = makeWatch()
  seed(watch, [firstQuote, secondQuote, thirdQuote], 'favorites')
  watch.launch('page/index')
  const indexPage = requireTop(watch, 'page/index')
  if (quoteText(indexPage) !== firstQuote) fail('main page did not open on the first favorite')

  const menu = openMenu(watch)
  checkMenuCount(menu, 3)
  tapMenuRow(menu, 'manage')
  requireTop(watch, 'page/favorites')

  pressButton(watch.top(), 'Back')
  if (JSON.stringify(watch.urls()) !== JSON.stringify(['page/index'])) {
    fail('favorites Back button returned to ' + JSON.stringify(watch.urls()) + ' instead of the main page')
  }
  if (watch.stack.some((page) => page.url === 'page/menu')) {
    fail('options page is still in the stack after Back from favorites')
  }
  if (requireTop(watch, 'page/index') !== indexPage) fail('Back from favorites did not restore the main page')
  if (quoteText(indexPage) !== firstQuote) fail('Back from favorites changed the showing saying')
  if (watch.storage.get('fortune.mode') !== 'favorites') fail('Back from favorites changed the mood')

  // Hardware or system Back takes the same route.
  const menu2 = openMenu(watch)
  tapMenuRow(menu2, 'manage')
  requireTop(watch, 'page/favorites')
  watch.back()
  if (JSON.stringify(watch.urls()) !== JSON.stringify(['page/index'])) {
    fail('system Back returned to ' + JSON.stringify(watch.urls()) + ' instead of the main page')
  }
  if (quoteText(indexPage) !== firstQuote) fail('system Back from favorites changed the showing saying')

  // The options page Back row returns to the main page too.
  const menu3 = openMenu(watch)
  tapMenuRow(menu3, 'back')
  if (JSON.stringify(watch.urls()) !== JSON.stringify(['page/index'])) {
    fail('options Back row did not return to the main page: ' + JSON.stringify(watch.urls()))
  }
}

// --- Menu counts: fresh on rebuild and refreshed on onShow ----------------

{
  const watch = makeWatch()
  seed(watch, [firstQuote, secondQuote, thirdQuote])
  watch.launch('page/index')
  let menu = openMenu(watch)
  checkMenuCount(menu, 3)
  const sortRow = rows(menu).find((item) => item.id === 'sort')
  if (!sortRow || String(sortRow.name).indexOf('Recent') < 0) {
    fail('options menu has no favorite sort row set to Recent: ' + JSON.stringify(sortRow && sortRow.name))
  }
  tapMenuRow(menu, 'sort')
  if (watch.storage.get('fortune.favSort') !== 'az') fail('favorite sort row did not switch to A-Z')
  if (JSON.stringify(watch.urls()) !== JSON.stringify(['page/index', 'page/menu'])) {
    fail('favorite sort row left the options page: ' + JSON.stringify(watch.urls()))
  }
  if (!String(rows(menu).find((item) => item.id === 'sort').name).includes('A-Z')) {
    fail('favorite sort row did not refresh its label')
  }
  tapMenuRow(menu, 'sort')
  if (watch.storage.get('fortune.favSort') !== 'recent') fail('favorite sort row did not switch back to Recent')

  tapMenuRow(menu, 'manage')
  const favoritesPage = requireTop(watch, 'page/favorites')
  pressButton(favoritesPage, 'EDIT')
  let favoritesList = listWidget(favoritesPage)
  if (!String(rows(favoritesPage)[0].name).startsWith('× ')) {
    fail('EDIT did not mark the favorite rows for removal')
  }
  favoritesList.props.item_click_func(favoritesList, 0)
  let reduced = watch.storage.get('fortune.favorites')
  if (!Array.isArray(reduced) || reduced.length !== 2 || reduced[0] !== firstQuote || reduced[1] !== secondQuote) {
    fail('removing a favorite in edit mode did not update storage: ' + JSON.stringify(reduced))
  }
  const undoButton = favoritesPage.widgets.find(
    (item) => item.type === 'widget.BUTTON' && String(item.props.text || '').indexOf('UNDO') >= 0
  )
  if (!undoButton) fail('favorites page has no undo button after a removal')
  undoButton.props.click_func()
  reduced = watch.storage.get('fortune.favorites')
  if (!Array.isArray(reduced) || reduced.length !== 3) {
    fail('undo did not restore the removed favorite: ' + JSON.stringify(reduced))
  }
  favoritesList = listWidget(favoritesPage)
  favoritesList.props.item_click_func(favoritesList, 0)
  reduced = watch.storage.get('fortune.favorites')
  if (!Array.isArray(reduced) || reduced.length !== 2 || reduced[0] !== firstQuote || reduced[1] !== secondQuote) {
    fail('second removal in edit mode did not update storage: ' + JSON.stringify(reduced))
  }
  pressButton(favoritesPage, 'Back')
  if (JSON.stringify(watch.urls()) !== JSON.stringify(['page/index'])) {
    fail('Back after editing favorites did not return to the main page')
  }

  // Reopening the menu must build fresh counts from storage.
  menu = openMenu(watch)
  checkMenuCount(menu, 2)

  // Returning to an existing menu page must refresh its counts in onShow.
  watch.storage.set('fortune.favorites', [firstQuote, secondQuote, thirdQuote])
  tapMenuRow(menu, 'share')
  if (JSON.stringify(watch.urls()) !== JSON.stringify(['page/index', 'page/menu', 'page/share'])) {
    fail('Share saying did not push on the options page: ' + JSON.stringify(watch.urls()))
  }
  pressButton(requireTop(watch, 'page/share'), 'Back')
  if (JSON.stringify(watch.urls()) !== JSON.stringify(['page/index', 'page/menu'])) {
    fail('Share Back did not return to the options page: ' + JSON.stringify(watch.urls()))
  }
  if (requireTop(watch, 'page/menu') !== menu) fail('Share Back did not restore the existing options page')
  checkMenuCount(menu, 3)
}

console.log(
  'page stack check ok: favorites return, Back behavior and menu counts (' +
    PROFILE_WIDTH +
    'x' +
    PROFILE_HEIGHT +
    ' ' +
    (PROFILE_SQUARE ? 'square' : 'round') +
    ')'
)
