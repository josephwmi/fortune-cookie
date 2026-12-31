#!/usr/bin/env node
// bench/load.mjs - runs the REAL page/index.js in a Node vm with mocked
// Zepp OS modules and measures what the app now does at runtime: one random
// 2 KB window read per saying, scanned as bytes and decoded one saying at a
// time.
//
// Usage: node bench/load.mjs [--expose-gc]
// Exit code 1 if the page source cannot run, a sampled saying is not in the
// real quote database, the decoder disagrees with a reference decode, or the
// button press does not replace the saying.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { performance } from 'node:perf_hooks'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const pagePath = path.join(root, 'page', 'index.js')
const quotesPath = path.join(root, 'assets', 'raw', 'quotes.json')

const SAMPLE_COUNT = 300
const QUIET = process.argv.includes('--quiet')
const say = (...args) => {
  if (!QUIET) console.log(...args)
}

// The layout runs against the screen the watch reports. These defaults can be
// overridden to run the same checks on a square screen or a smaller watch.
const PROFILE_WIDTH = Number(process.env.FORTUNE_WIDTH) || 480
const PROFILE_HEIGHT = Number(process.env.FORTUNE_HEIGHT) || 480
const PROFILE_SQUARE = process.env.FORTUNE_SHAPE === 'square'

function fail(message) {
  console.error('BENCH FAILED: ' + message)
  process.exit(1)
}

if (!fs.existsSync(pagePath)) fail('missing ' + pagePath)
if (!fs.existsSync(quotesPath)) fail('missing ' + quotesPath)

const quotesSize = fs.statSync(quotesPath).size
const fileBytes = fs.readFileSync(quotesPath)

// --- Reference data, straight from the file ------------------------------

const referenceText = new TextDecoder('utf-8').decode(fileBytes)
const referenceJson = JSON.parse(referenceText)
const referenceQuotes = []
for (const value of Object.values(
  Array.isArray(referenceJson) ? { quotes: referenceJson } : referenceJson
)) {
  if (!Array.isArray(value)) continue
  for (const item of value) {
    if (typeof item === 'string' && item.trim()) referenceQuotes.push(item.trim())
    else if (item && typeof item === 'object') {
      const text = item.text || item.quote || item.saying || item.fortune
      if (typeof text === 'string' && text.trim()) referenceQuotes.push(text.trim())
    }
  }
}
if (referenceQuotes.length === 0) fail('no quotes found in the reference file')
const referenceSet = new Set(referenceQuotes)

const WISE_CATEGORIES = [
  'modernWise',
  'wisdom',
  'platitudes',
  'tao',
  'fortunes',
  'love',
  'education',
  'science',
  'work',
  'law',
  'medicine',
]
const FUNNY_CATEGORIES = [
  'modernFunny',
  'humorists',
  'kids',
  'zippy',
  'riddles',
  'definitions',
  'food',
  'pets',
  'sports',
  'pratchett',
  'knghtbrd',
]
function categorySet(names) {
  const set = new Set()
  if (!referenceJson || Array.isArray(referenceJson)) return set
  for (const name of names) {
    const list = referenceJson[name]
    if (!Array.isArray(list)) continue
    for (const item of list) {
      const text = typeof item === 'string' ? item.trim() : item && item.text
      if (typeof text === 'string' && text.trim()) set.add(text.trim())
    }
  }
  return set
}
const wiseSet = categorySet(WISE_CATEGORIES)
const funnySet = categorySet(FUNNY_CATEGORIES)
const zhWiseSet = categorySet(['zhWise'])
const zhFunnySet = categorySet(['zhFunny'])
const zhSet = new Set([...zhWiseSet, ...zhFunnySet])

// --- Zepp OS mocks -------------------------------------------------------

let readCalls = 0
let bytesRead = 0
let positionReads = 0
let peakHeap = 0

const enumMock = (prefix) => new Proxy({}, { get: (_t, key) => prefix + '.' + String(key) })

const createdWidgets = []

const createWidget = (type, props) => {
  const widget = {
    type,
    props: { ...props },
    listeners: {},
    addEventListener(name, callback) {
      if (!this.listeners[name]) this.listeners[name] = []
      this.listeners[name].push(callback)
    },
    setProperty(name, value) {
      if (value && typeof value === 'object') Object.assign(this.props, value)
      else this.props[name] = value
    },
  }
  createdWidgets.push(widget)
  return widget
}

const storageData = new Map()
const cloneValue = (value) => (value === undefined ? value : JSON.parse(JSON.stringify(value)))
const localStorageMock = {
  getItem(key, fallback) {
    if (!storageData.has(key)) return cloneValue(fallback)
    return cloneValue(storageData.get(key))
  },
  setItem(key, value) {
    storageData.set(key, cloneValue(value))
  },
  removeItem(key) {
    storageData.delete(key)
  },
  clear() {
    storageData.clear()
  },
}
const pushedPages = []

let assetRoot = path.join(root, 'assets')
let readFailure = 'none'

const openAssetsSync = (option) => {
  if (readFailure === 'openFails') throw new Error('open failed')
  const assetPath = option && option.path
  const flag = option && option.flag
  if (readFailure === 'openNeedsDefaultFlag' && flag !== undefined) {
    throw new Error('open with explicit flag failed')
  }
  return fs.openSync(path.join(assetRoot, String(assetPath)), 'r')
}

// The page reads windows at explicit positions; the mock must honour the
// position the same way the watch file API does.
const readSync = ({ fd, buffer, options }) => {
  if (readFailure === 'readThrows') throw new Error('read failed')
  if (readFailure === 'throwWithPosition' && options && typeof options.position === 'number') {
    throw new Error('position read failed')
  }
  const view = new Uint8Array(buffer)
  const length = options && typeof options.length === 'number' ? options.length : view.length
  const position = options && typeof options.position === 'number' ? options.position : null
  const count = fs.readSync(fd, view, 0, length, position)
  readCalls += 1
  bytesRead += count
  if (position !== null) positionReads += 1
  const used = process.memoryUsage().heapUsed
  if (used > peakHeap) peakHeap = used
  if (readFailure === 'returnsZero') return 0
  return count
}

const closeSync = (fd) => {
  if (readFailure === 'closeThrows') {
    fs.closeSync(fd)
    throw new Error('close failed')
  }
  fs.closeSync(fd)
}
const statAssetsSync = ({ path: assetPath }) => {
  if (readFailure === 'noStat') return undefined
  return fs.statSync(path.join(assetRoot, String(assetPath)))
}
const getDeviceInfo = () => ({
  width: PROFILE_WIDTH,
  height: PROFILE_HEIGHT,
  screenShape: PROFILE_SQUARE ? 0 : 1,
})
const onKey = () => {}
const offKey = () => {}

let pageConfig = null
const Page = (config) => {
  pageConfig = config
}

// --- Evaluate the real page source --------------------------------------

const source = fs.readFileSync(pagePath, 'utf8')
const stripped = source.replace(/^import[\s\S]*?from\s+['"][^'"]+['"]\s*$/gm, '')
if (stripped === source) console.warn('warning: no import lines were stripped; page source may have changed')
const enginePath = path.join(root, 'page', 'quote-engine.js')
const engineSource = fs.readFileSync(enginePath, 'utf8')
const engineStripped = engineSource
  .replace(/^import[\s\S]*?from\s+['"][^'"]+['"]\s*$/gm, '')
  .replace(/^export\s+/gm, '')

const indexPath = path.join(root, 'page', 'quote-index.js')
if (!fs.existsSync(indexPath)) fail('missing ' + indexPath + ' - run node scripts/build-quote-index.mjs')
const indexMatch = fs.readFileSync(indexPath, 'utf8').match(/QUOTE_INDEX\s*=\s*(\{[\s\S]*\})/)
if (!indexMatch) fail('page/quote-index.js does not hold QUOTE_INDEX')
let quoteIndex
 try {
  quoteIndex = JSON.parse(indexMatch[1])
} catch (error) {
  fail('page/quote-index.js is not valid JSON: ' + error.message)
}

const instrumented =
  stripped +
  '\n;globalThis.__fortuneProbe = {' +
  '\n  current: () => currentQuote,' +
  '\n  loadError: () => quoteEngine.getLoadError(),' +
  '\n  quoteBox: () => quoteBox,' +
  '\n  quoteProps: () => (quoteWidget ? quoteWidget.props : null),' +
  '\n  sourceProps: () => (sourceWidget ? sourceWidget.props : null),' +
  '\n  pageProps: () => (pageWidget ? pageWidget.props : null),' +
  '\n  buttonProps: () => (buttonWidget ? buttonWidget.props : null),' +
  '\n  prepared: () => prepared,' +
  '\n  show: (text, last) => { currentQuote = text; prepared = prepareQuote(currentQuote); page = last ? prepared.pages.length - 1 : 0; applyQuote(); },' +
  '\n  textHeight: (text, size, width) => textHeight(text, size, width),' +
  '\n  page: () => page,' +
  '\n  pages: () => (prepared ? prepared.pages.length : 0),' +
  '\n  press: () => showQuote(),' +
  '\n  sample: (previous) => sampleQuote(previous || ""),' +
  '\n  sampleMode: (modeName, previous) => sampleQuote(previous || "", modeName, Math.random),' +
  '\n  dailyFor: (dateText, modeName) => dailyQuote(dateText, modeName || "mix"),' +
  '\n  today: () => todayString(),' +
  '\n  mode: () => mode,' +
  '\n  large: () => largeText,' +
  '\n  favorites: () => favorites.slice(),' +
  '\n  toggleFavorite: () => toggleFavorite(),' +
  '\n  decode: (bytes) => decodeUtf8(bytes),' +
  '\n  window: (bytes, length) => quotesInWindow(bytes, length),' +
  '\n  handleKey: (key, event) => handleKey(key, event),' +
  '\n  previous: () => goPrevious(),' +
  '\n  history: () => history.slice(),' +
  '\n  setLanguage: (lang) => setMockLanguage(lang),' +
  '\n};'

// The runtime measures text itself; the bench estimates the height the same way
// the page's fallback does, so fitting and pagination still run here.
function getTextLayout(text, options) {
  const perLine = Math.max(1, Math.floor(options.text_width / (options.text_size * 0.55)))
  const rows = Math.max(1, Math.ceil(text.length / perLine))
  return { height: rows * Math.round(options.text_size * 1.4), width: options.text_width, rows, result: 0 }
}

class Vibrator {
  start() {}
}

let mockLanguage = 'en'
const setMockLanguage = (lang) => { mockLanguage = lang === 'zh' ? 'zh' : 'en' }

const sandbox = {
  console,
  setMockLanguage,
  createWidget,
  widget: enumMock('widget'),
  prop: enumMock('prop'),
  align: enumMock('align'),
  text_style: enumMock('text_style'),
  event: enumMock('event'),
  Page,
  getDeviceInfo,
  openAssetsSync,
  readSync,
  closeSync,
  statAssetsSync,
  onKey,
  offKey,
  getTextLayout,
  getText: (key) => (key === 'language' && mockLanguage === 'zh' ? 'zh' : key),
  setStatusBarVisible: () => {},
  push: (options) => { pushedPages.push(options) },
  localStorage: localStorageMock,
  QUOTE_INDEX: quoteIndex,
  Vibrator,
  KEY_SELECT: 13,
  KEY_EVENT_CLICK: 1,
  O_RDONLY: 0,
  SCREEN_SHAPE_SQUARE: 0,
  SCREEN_SHAPE_ROUND: 1,
}

const rssBefore = process.memoryUsage().rss
try {
  const combined = engineStripped + '\n' + instrumented
  vm.runInContext(combined, vm.createContext(sandbox), { filename: pagePath, timeout: 60000 })
} catch (error) {
  fail('cannot evaluate page/index.js - ' + (error && error.message ? error.message : error))
}
const probe = sandbox.__fortuneProbe
if (!probe) fail('probe was not attached to the vm context')
if (!pageConfig || typeof pageConfig.onInit !== 'function' || typeof pageConfig.build !== 'function') {
  fail('page/index.js did not register a Page with onInit/build')
}

// --- Start up ------------------------------------------------------------

peakHeap = process.memoryUsage().heapUsed
const heapBeforeInit = peakHeap
const initStart = performance.now()
try {
  pageConfig.onInit()
} catch (error) {
  fail('onInit threw - ' + (error && error.message ? error.message : error))
}
const initMs = performance.now() - initStart
const heapAfterInit = process.memoryUsage().heapUsed
const rssAfterInit = process.memoryUsage().rss

const buildStart = performance.now()
try {
  pageConfig.build()
} catch (error) {
  fail('build threw - ' + (error && error.message ? error.message : error))
}
const buildMs = performance.now() - buildStart
const rssAfterBuild = process.memoryUsage().rss

// Every widget the page creates must stay inside the screen it reported.
for (const item of createdWidgets) {
  const { x, y, w, h } = item.props
  if ([x, y, w, h].some((value) => typeof value !== 'number')) continue
  if (x < 0 || y < 0 || x + w > PROFILE_WIDTH + 0.5 || y + h > PROFILE_HEIGHT + 0.5) {
    fail(
      'widget ' + String(item.type) + ' is outside the ' + PROFILE_WIDTH + 'x' + PROFILE_HEIGHT +
      ' screen: x=' + x + ' y=' + y + ' w=' + w + ' h=' + h,
    )
  }
}

// On a round screen, the whole quote box must stay inside the circle for its
// vertical position, so no line can be clipped at the curved edge.
const initialQuoteBox = probe.quoteBox()
if (!initialQuoteBox) fail('the page did not record its quote box')
const boxNumbers = [initialQuoteBox.x, initialQuoteBox.y, initialQuoteBox.width, initialQuoteBox.height]
if (boxNumbers.some((value) => typeof value !== 'number' || !Number.isFinite(value))) {
  fail('the quote box has a missing or non-numeric field: ' + JSON.stringify(initialQuoteBox))
}
if (!(initialQuoteBox.y > 0)) fail('the quote box starts at the top of the screen: ' + JSON.stringify(initialQuoteBox))
const quotePropsAtStart = probe.quoteProps()
if (!quotePropsAtStart) fail('the quote widget was not created')
if (quotePropsAtStart.y !== initialQuoteBox.y) {
  fail(
    'the quote widget y (' + quotePropsAtStart.y + ') does not match the quote box y (' +
    initialQuoteBox.y + ')',
  )
}
// Long text fills the box from its top, so the box must start below the title.
const titleWidget = createdWidgets.find((item) => item.props.text === 'FORTUNE COOKIE')
if (!titleWidget) fail('the title widget was not created')
if (quotePropsAtStart.y < titleWidget.props.y + titleWidget.props.h) {
  fail(
    'the quote widget starts at y=' + quotePropsAtStart.y +
    ', inside the title header that ends at ' + (titleWidget.props.y + titleWidget.props.h),
  )
}
if (!PROFILE_SQUARE) {
  const centerX = PROFILE_WIDTH / 2
  const centerY = PROFILE_HEIGHT / 2
  const radius = Math.min(PROFILE_WIDTH, PROFILE_HEIGHT) / 2
  const corners = [
    [initialQuoteBox.x, initialQuoteBox.y],
    [initialQuoteBox.x + initialQuoteBox.width, initialQuoteBox.y],
    [initialQuoteBox.x, initialQuoteBox.y + initialQuoteBox.height],
    [initialQuoteBox.x + initialQuoteBox.width, initialQuoteBox.y + initialQuoteBox.height],
  ]
  for (const [x, y] of corners) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      fail('quote box corner is not numeric: ' + JSON.stringify(initialQuoteBox))
    }
    if (Math.hypot(x - centerX, y - centerY) > radius + 0.5) {
      fail(
        'quote box corner (' + x + ', ' + y + ') is outside the round screen circle: ' +
        JSON.stringify(initialQuoteBox),
      )
    }
  }
}

if (!probe.current()) fail('onInit left the saying empty')

// getText is mocked to return each key unchanged, like a watch with no
// translation file for its language. The screen must still show the real
// strings, never "title" or "newFortune".
const renderedTexts = createdWidgets.map((item) => item.props.text)
if (!renderedTexts.includes('FORTUNE COOKIE')) {
  fail('the title fell back to a raw i18n key, widgets: ' + JSON.stringify(renderedTexts))
}
if (!renderedTexts.includes('NEW FORTUNE') && !renderedTexts.includes('NEXT PAGE')) {
  fail('the button fell back to a raw i18n key, widgets: ' + JSON.stringify(renderedTexts))
}

// --- Byte decoder must agree with a reference UTF-8 decode ---------------
// The scanner only ever hands the decoder complete literals, so decoding the
// whole file exercises the same code path across every multibyte sequence.

const decodedWhole = probe.decode(new Uint8Array(fileBytes))
if (decodedWhole.length !== referenceText.length) {
  fail('decoded ' + decodedWhole.length + ' chars, reference has ' + referenceText.length)
}
if (decodedWhole !== referenceText) fail('decoded text differs from the reference UTF-8 decode')

// --- A sample must be a real saying --------------------------------------

if (typeof global.gc === 'function') global.gc()
const sampleStartHeap = process.memoryUsage().heapUsed
const sampleStart = performance.now()
const samples = []
let samplePeak = 0
for (let i = 0; i < SAMPLE_COUNT; i++) {
  const value = probe.sample(samples.length ? samples[samples.length - 1] : '')
  if (typeof value !== 'string' || !value) fail('sampleQuote returned ' + JSON.stringify(value))
  if (!referenceSet.has(value)) fail('sampled text is not a saying in the file: ' + JSON.stringify(value))
  if (samples.length && samples[samples.length - 1] === value) fail('sampleQuote repeated the previous saying: ' + value)
  samples.push(value)
  if (typeof global.gc === 'function') global.gc()
  const live = process.memoryUsage().heapUsed
  if (live > samplePeak) samplePeak = live
}
const sampleMs = (performance.now() - sampleStart) / SAMPLE_COUNT

// The window scanner must also find sayings directly, and never a category
// key or other object key from the file.
const windowChecks = 40
for (let i = 0; i < windowChecks; i++) {
  const position = Math.floor(Math.random() * (fileBytes.length - 2048))
  const slice = new Uint8Array(fileBytes.buffer, fileBytes.byteOffset + position, 2048)
  for (const value of probe.window(slice, slice.length)) {
    if (!referenceSet.has(value)) fail('quotesInWindow returned a non-saying: ' + JSON.stringify(value))
  }
}

// --- The button press must change the saying -----------------------------

// A saying may be split over several pages, so the button can take a few
// presses (one per remaining page) before it draws a new saying.
function pressForNewSaying() {
  const before = probe.current()
  for (let attempt = 0; attempt < 24; attempt++) {
    try {
      probe.press()
    } catch (error) {
      fail('showQuote threw - ' + (error && error.message ? error.message : error))
    }
    if (probe.current() !== before) return true
  }
  return false
}

const beforePress = probe.current()
const changed = pressForNewSaying()
if (!changed) fail('the NEW FORTUNE button did not change the saying')
if (!referenceSet.has(probe.current())) fail('after the press the saying is not in the file')

const presses = 20
const seen = new Set()
for (let i = 0; i < presses; i++) {
  if (!pressForNewSaying()) fail('pressing NEW FORTUNE stopped changing the saying')
  seen.add(probe.current())
}

// The SELECT key must take the same path as the button.
const keyCurrentBefore = probe.current()
const keyPageBefore = probe.page()
const keyHandled = probe.handleKey(13, 1)
const keyChanged = probe.page() !== keyPageBefore || probe.current() !== keyCurrentBefore

// Bytes read by the normal app path on the full database, before the custom
// small databases and fault-injection checks below add to the counter.
const sampleBytesRead = bytesRead

// --- Small databases -------------------------------------------------------
// A custom database can be smaller than one read window. It must yield its own
// sayings, not the built-in fallback list, and a window that begins inside a
// saying must still find the sayings after it.

const FALLBACK_SET = new Set([
  'A pleasant surprise is waiting for you.',
  'Good things come to those who keep moving.',
  'Your hard work will soon pay off.',
  'The best view comes after the hardest climb.',
])

const smallResults = []
function smallDatabase(label, contents) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fortune-db-'))
  fs.mkdirSync(path.join(dir, 'raw'), { recursive: true })
  const file = path.join(dir, 'raw', 'quotes.json')
  fs.writeFileSync(file, contents)
  const size = fs.statSync(file).size
  const expected = new Set(JSON.parse(contents))
  assetRoot = dir
  try {
    for (let i = 0; i < 40; i++) {
      const value = probe.sample('')
      if (FALLBACK_SET.has(value)) fail(label + ': showed the built-in fallback saying')
      if (!expected.has(value)) {
        fail(label + ': sampled ' + JSON.stringify(String(value).slice(0, 40)) + ', which is not in the database')
      }
    }
  } finally {
    assetRoot = path.join(root, 'assets')
    fs.rmSync(dir, { recursive: true, force: true })
  }
  smallResults.push(label + ' (' + size + ' bytes)')
}

const shortSayings = []
for (let n = 1; n <= 8; n++) shortSayings.push('Small database saying number ' + n + ', short but real.')
smallDatabase('under one window', JSON.stringify(shortSayings, null, 2) + '\n')

const exact = JSON.stringify(shortSayings, null, 2) + '\n'
const atWindow = exact + ' '.repeat(2048 - Buffer.byteLength(exact))
smallDatabase('exactly one window', atWindow)

// 40 copies of a 105-byte saying: almost every 2 KB window begins inside a
// saying, which used to leave the quote scanner off by one and find nothing.
const repeated = []
for (let n = 0; n < 40; n++) {
  repeated.push('A short fortune. -- Ada Lovelace, notes on the Analytical Engine, Turin, 1843, translated from the French')
}
smallDatabase('windows starting inside a saying', JSON.stringify(repeated, null, 2) + '\n')

say('  small databases  ' + smallResults.join(', '))

// --- Faulty firmware reads -----------------------------------------------
// Some watch firmware versions differ in small ways: readSync may report 0
// after a successful read, reject an explicit position, closeSync may throw,
// or openAssetsSync may reject the flag. None of these may push the app back
// to the built-in fallback sayings. Hard failures must fall back and record a
// short diagnostic reason.

const faultModes = [
  ['read returns 0', 'returnsZero'],
  ['read throws on position', 'throwWithPosition'],
  ['close throws', 'closeThrows'],
  ['open needs default flag', 'openNeedsDefaultFlag'],
]
for (const [label, mode] of faultModes) {
  readFailure = mode
  try {
    for (let i = 0; i < 20; i++) {
      const value = probe.sample('')
      if (FALLBACK_SET.has(value)) fail(label + ': showed the built-in fallback saying')
      if (!referenceSet.has(value)) {
        fail(label + ': sampled ' + JSON.stringify(String(value).slice(0, 40)) + ', which is not in the database')
      }
    }
  } finally {
    readFailure = 'none'
  }
}

const diagnostics = [
  ['stat missing', 'noStat', 'missing file'],
  ['open fails', 'openFails', 'open failed'],
  ['all reads throw', 'readThrows', 'read failed'],
]
for (const [label, mode, expected] of diagnostics) {
  readFailure = mode
  try {
    const value = probe.sample('')
    if (!FALLBACK_SET.has(value)) fail(label + ': expected the built-in fallback saying')
    if (probe.loadError() !== expected) {
      fail(label + ': recorded diagnostic ' + JSON.stringify(probe.loadError()) + ', expected ' + JSON.stringify(expected))
    }
  } finally {
    readFailure = 'none'
  }
}
const recovered = probe.sample('')
if (!referenceSet.has(recovered)) fail('the loader did not recover after the diagnostic checks')
if (probe.loadError()) fail('the diagnostic was not cleared after a good load: ' + probe.loadError())
say('  faulty reads ok  ' + faultModes.map(([label]) => label).join(', '))
say('  diagnostics ok   ' + diagnostics.map(([label, , reason]) => label + ' -> ' + reason).join(', '))

// --- Quote and attribution layout ---------------------------------------
// The quote widget must shrink by the reserved source height so its text
// cannot run into the attribution on the last page.

const attributed = referenceQuotes.find((value) => {
  const index = value.lastIndexOf(' -- ')
  return index > 0 && value.slice(0, index).trim() && value.length - index - 4 < 40
})
if (!attributed) fail('no attributed saying found in the database')
probe.show(attributed, true)
const attributedPrepared = probe.prepared()
const quoteProps = probe.quoteProps()
const sourceProps = probe.sourceProps()
if (!attributedPrepared || !attributedPrepared.attribution) {
  fail('the attributed saying was not split into a quote and an attribution')
}
if (!quoteProps || !sourceProps) fail('the quote or source widget is missing')
if (!sourceProps.text) fail('the attribution was not shown on the last page')
const sourceHeight = probe.textHeight(sourceProps.text, sourceProps.text_size, sourceProps.w)
const sourceTop = sourceProps.y + sourceProps.h - sourceHeight
const quoteBottom = quoteProps.y + quoteProps.h
if (quoteBottom > sourceTop + 0.5) {
  fail(
    'the quote widget overlaps the attribution: quote bottom ' + quoteBottom +
    ', attribution top ' + sourceTop,
  )
}
if (quoteProps.x !== initialQuoteBox.x || quoteProps.w !== initialQuoteBox.width) {
  fail('the quote widget does not use the measured quote box width')
}
say('  attribution ok   quote and source boxes do not overlap')

// --- Mood groups ---------------------------------------------------------

if (wiseSet.size === 0 || funnySet.size === 0) {
  fail('the quote database has no wise or funny categories')
}
const shortPredicate = (value) => value.length < 90
const modeChecks = [
  ['wise', (value) => wiseSet.has(value)],
  ['funny', (value) => funnySet.has(value)],
  ['short', shortPredicate],
]
for (const [modeName, allowed] of modeChecks) {
  let distinct = new Set()
  for (let i = 0; i < 40; i++) {
    const value = probe.sampleMode(modeName, '')
    if (typeof value !== 'string' || !value) fail(modeName + ' mode returned no saying')
    if (!referenceSet.has(value)) fail(modeName + ' mode returned a saying not in the file: ' + JSON.stringify(value.slice(0, 50)))
    if (!allowed(value)) fail(modeName + ' mode returned a saying outside its group: ' + JSON.stringify(value.slice(0, 70)))
    distinct.add(value)
  }
  if (distinct.size < 2) fail(modeName + ' mode always returned the same saying')
}
say('  mood groups ok   wise, funny and short return sayings from their group')

// --- Daily saying and remembering the last saying -----------------------

const today = probe.today()
const dailyOne = probe.dailyFor('2026-12-30', 'mix')
const dailyTwo = probe.dailyFor('2026-12-30', 'mix')
if (!referenceSet.has(dailyOne)) fail('daily saying is not in the file: ' + JSON.stringify(dailyOne))
if (dailyOne !== dailyTwo) fail('daily saying changed for the same date')
const dailyOther = probe.dailyFor('2026-12-31', 'mix')
if (dailyOther === dailyOne) fail('daily saying did not change for another date')
const dailyWise = probe.dailyFor('2026-12-30', 'wise')
if (!wiseSet.has(dailyWise)) fail('daily saying in Wise mode is outside the Wise group')
say('  daily saying ok  same date gives the same saying, another date changes it')

probe.press()
const rememberedQuote = probe.current()
if (storageData.get('fortune.last') !== rememberedQuote) {
  fail('the last saying was not saved to local storage')
}
if (storageData.get('fortune.lastMode') !== probe.mode()) {
  fail('the last saying did not save its mood')
}
pageConfig.onInit()
if (probe.current() !== rememberedQuote) fail('onInit did not restore the last saying')

storageData.set('fortune.day', '2000-01-01')
pageConfig.onInit()
const expectedDaily = probe.dailyFor(today, probe.mode())
if (probe.current() !== expectedDaily) fail('first open of a new day did not show the daily saying')
if (storageData.get('fortune.day') !== today) fail('the daily saying did not save today as its date')
say('  remember ok      last saying and first open of a new day work')

// --- Favorites -----------------------------------------------------------

const favoriteQuote = referenceQuotes[0]
probe.show(favoriteQuote, true)
probe.toggleFavorite()
if (probe.favorites().length !== 1 || probe.favorites()[0] !== favoriteQuote) {
  fail('tapping the quote did not save it as a favorite')
}
const storedFavorites = storageData.get('fortune.favorites')
if (!Array.isArray(storedFavorites) || storedFavorites[0] !== favoriteQuote) {
  fail('the favorite was not saved to local storage')
}
if (String(probe.pageProps().text).indexOf('SAVED') < 0) {
  fail('the SAVED label was not shown for a favorite')
}
storageData.set('fortune.mode', 'favorites')
pageConfig.onShow()
if (probe.mode() !== 'favorites') fail('Favorites mode was not applied')
if (probe.current() !== favoriteQuote) fail('Favorites mode did not show the saved saying')
probe.toggleFavorite()
if (probe.favorites().length !== 0) fail('tapping the quote again did not remove the favorite')
if (probe.current() !== '') fail('Favorites mode did not show the empty state after the last favorite was removed')
if (String(probe.buttonProps().text) !== 'CHOOSE MOOD') {
  fail('the empty Favorites screen did not offer CHOOSE MOOD, got ' + JSON.stringify(probe.buttonProps().text))
}
storageData.set('fortune.mode', 'mix')
pageConfig.onShow()
if (probe.mode() !== 'mix' || !probe.current()) fail('Mix mode did not return after Favorites')

const favoriteFill = referenceQuotes.slice(0, 51)
for (let i = 0; i < 50; i++) {
  probe.show(favoriteFill[i], true)
  probe.toggleFavorite()
}
if (probe.favorites().length !== 50) fail('favorites did not stop at 50 sayings')
probe.show(favoriteFill[50], true)
probe.toggleFavorite()
if (probe.favorites().length !== 50) fail('a 51st favorite was saved')
if (probe.pageProps().text !== 'FAVORITES FULL') {
  fail('the full favorites notice was not shown, got ' + JSON.stringify(probe.pageProps().text))
}
storageData.set('fortune.favorites', [])
storageData.set('fortune.mode', 'favorites')
pageConfig.onShow()
storageData.set('fortune.mode', 'mix')
pageConfig.onShow()
if (probe.mode() !== 'mix') fail('could not return to Mix mode after the favorites check')
say('  favorites ok     tap to save, tap to remove, Favorites view, 50 limit')

// --- Selected favorite without a stored pick ----------------------------

const pickOne = referenceQuotes[10]
const pickTwo = referenceQuotes[11]
storageData.set('fortune.favorites', [pickOne, pickTwo])
storageData.set('fortune.last', pickTwo)
storageData.set('fortune.lastMode', 'favorites')
storageData.set('fortune.mode', 'favorites')
storageData.set('fortune.day', today)
storageData.delete('fortune.pick')
pageConfig.onInit()
if (probe.current() !== pickTwo) {
  fail('a direct rebuild did not show the chosen favorite, got ' + JSON.stringify(probe.current().slice(0, 50)))
}
storageData.set('fortune.mode', 'mix')
pageConfig.onShow()
if (probe.mode() !== 'mix') {
  fail('returning from the options menu switched the mood back to Favorites')
}
// Returning to an existing main page also shows a newly chosen favorite.
storageData.set('fortune.mode', 'favorites')
storageData.set('fortune.last', pickOne)
storageData.set('fortune.lastMode', 'favorites')
storageData.set('fortune.day', today)
pageConfig.onShow()
if (probe.current() !== pickOne || probe.mode() !== 'favorites') {
  fail('onShow did not show the chosen favorite: ' + JSON.stringify(probe.current().slice(0, 50)))
}
if (storageData.get('fortune.pick')) fail('a stored pick was left behind')
// Leave the page in Mix mode for the later sampling checks.
storageData.delete('fortune.favorites')
storageData.set('fortune.mode', 'mix')
storageData.set('fortune.lastMode', 'mix')
pageConfig.onShow()
say('  chosen favorite ok rebuild and onShow show it, and no pick is stored')

// --- Large text ----------------------------------------------------------

const baseBefore = probe.quoteBox().baseSize
const minBefore = probe.quoteBox().minSize
storageData.set('fortune.large', true)
pageConfig.onShow()
if (!probe.large()) fail('Large text did not switch on')
if (!(probe.quoteBox().baseSize > baseBefore)) fail('Large text did not increase the base text size')
if (!(probe.quoteBox().minSize > minBefore)) fail('Large text did not increase the minimum text size')
const largeProps = probe.quoteProps()
if (largeProps.text_size < probe.quoteBox().minSize || largeProps.text_size > probe.quoteBox().baseSize) {
  fail('the quote text size is outside the Large text range: ' + largeProps.text_size)
}
storageData.set('fortune.large', false)
pageConfig.onShow()
if (probe.large()) fail('Large text did not switch off')
if (probe.quoteBox().baseSize !== baseBefore) fail('the base text size did not return after Large text was turned off')
say('  large text ok    size increases and returns; quote stays in range')

// --- Page hint -----------------------------------------------------------

let longQuote = ''
const longestFirst = referenceQuotes.slice().sort((a, b) => b.length - a.length).slice(0, 40)
for (const candidate of longestFirst) {
  probe.show(candidate, false)
  const candidatePrepared = probe.prepared()
  if (candidatePrepared && candidatePrepared.pages.length >= 2) {
    longQuote = candidate
    break
  }
}
if (!longQuote) fail('no saying was split into pages on the ' + PROFILE_WIDTH + 'x' + PROFILE_HEIGHT + ' screen')
const firstPageLabel = String(probe.pageProps().text)
if (!firstPageLabel.endsWith('>')) {
  fail('the first page has no next-page arrow, label: ' + JSON.stringify(firstPageLabel))
}
probe.show(longQuote, true)
const lastPageLabel = String(probe.pageProps().text)
if (lastPageLabel.indexOf('>') >= 0) {
  fail('the last page still shows a next-page arrow, label: ' + JSON.stringify(lastPageLabel))
}
say('  page hint ok     next-page arrow shows only when another page follows')

// --- Long saying with an attribution on this screen ---------------------

const longAttributed = referenceQuotes
  .filter((value) => {
    const cut = value.lastIndexOf(' -- ')
    return cut > 0 && value.slice(0, cut).trim() && value.length - cut - 4 <= 45
  })
  .sort((a, b) => b.length - a.length)[0]
if (!longAttributed) fail('no long attributed saying found in the database')
probe.show(longAttributed, true)
const longAttributedPrepared = probe.prepared()
if (!longAttributedPrepared || !longAttributedPrepared.attribution) {
  fail('the long attributed saying was not split into a quote and an attribution')
}
if (longAttributedPrepared.pages.length < 2) {
  fail('the longest attributed saying did not split into pages on the ' + PROFILE_WIDTH + 'x' + PROFILE_HEIGHT + ' screen')
}
const longQuoteProps = probe.quoteProps()
const longSourceProps = probe.sourceProps()
const longButtonProps = probe.buttonProps()
if (!longQuoteProps || !longSourceProps || !longButtonProps) fail('a long attributed widget is missing')
if (!longSourceProps.text) fail('the long saying attribution was not shown on the last page')
const longSourceHeight = probe.textHeight(longSourceProps.text, longSourceProps.text_size, longSourceProps.w)
const longSourceTop = longSourceProps.y + longSourceProps.h - longSourceHeight
if (longQuoteProps.y + longQuoteProps.h > longSourceTop + 0.5) {
  fail(
    'the long quote overlaps its attribution: quote bottom ' + (longQuoteProps.y + longQuoteProps.h) +
    ', attribution top ' + longSourceTop
  )
}
if (longSourceProps.y + longSourceProps.h > longButtonProps.y + 0.5) {
  fail('the attribution box runs into the button on the ' + PROFILE_WIDTH + 'x' + PROFILE_HEIGHT + ' screen')
}
if (!PROFILE_SQUARE) {
  const centerX = PROFILE_WIDTH / 2
  const centerY = PROFILE_HEIGHT / 2
  const radius = Math.min(PROFILE_WIDTH, PROFILE_HEIGHT) / 2
  for (const [x, y] of [
    [longSourceProps.x, longSourceProps.y],
    [longSourceProps.x + longSourceProps.w, longSourceProps.y],
    [longSourceProps.x, longSourceProps.y + longSourceProps.h],
    [longSourceProps.x + longSourceProps.w, longSourceProps.y + longSourceProps.h],
  ]) {
    if (Math.hypot(x - centerX, y - centerY) > radius + 0.5) {
      fail('the long saying attribution box is outside the round screen circle')
    }
  }
}
probe.press()
say(
  '  long attribution ok  ' + longAttributedPrepared.pages.length +
  ' pages, split attribution, inside ' + PROFILE_WIDTH + 'x' + PROFILE_HEIGHT + ' bounds'
)

// --- Previous saying and recent-repeat guard ------------------------------

const previousBase = probe.current()
if (!pressForNewSaying()) fail('could not sample a saying before the Previous check')
const previousNew = probe.current()
if (previousNew === previousBase) fail('the new saying repeated the current saying')
probe.previous()
if (probe.current() !== previousBase) {
  fail('Previous did not restore the saying shown before, got ' + JSON.stringify(probe.current().slice(0, 40)))
}
say('  previous ok      Previous restores the saying shown before')

// A short run must not repeat any of the last 16 sayings in one mood.
const recentRun = []
const recentSeen = new Set()
for (let i = 0; i < 24; i++) {
  if (!pressForNewSaying()) fail('could not sample a saying during the repeat check')
  const value = probe.current()
  if (recentRun.indexOf(value) >= 0) fail('a saying repeated within the recent-repeat window: ' + value.slice(0, 50))
  recentRun.push(value)
  recentSeen.add(value)
}
if (recentSeen.size < 20) fail('recent sayings repeated too often: ' + recentSeen.size + ' distinct in 24')
say('  repeat guard ok  no recent saying repeated in 24 presses')

// --- Chinese language group ----------------------------------------------

if (zhSet.size === 0 || zhWiseSet.size === 0 || zhFunnySet.size === 0) {
  fail('the quote database has no translated Chinese sayings')
}
probe.setLanguage('zh')
try {
  for (const [modeName, allowed] of [
    ['mix', (value) => zhSet.has(value)],
    ['wise', (value) => zhWiseSet.has(value)],
    ['funny', (value) => zhFunnySet.has(value)],
  ]) {
    for (let i = 0; i < 12; i++) {
      const value = probe.sampleMode(modeName, '')
      if (!value || !allowed(value)) {
        fail('Chinese ' + modeName + ' mode returned a saying outside its group: ' + JSON.stringify(String(value).slice(0, 50)))
      }
    }
  }
  const dailyZh = probe.dailyFor('2026-12-30', 'wise')
  if (!zhWiseSet.has(dailyZh)) fail('Chinese daily saying in Wise mode is outside the Wise group')
} finally {
  probe.setLanguage('en')
}
say('  Chinese pack ok  mix, wise and funny return translated sayings')

// --- Report --------------------------------------------------------------

const mb = (bytes) => (bytes / (1024 * 1024)).toFixed(2) + ' MB'
const trim = (text, max) => (text.length > max ? text.slice(0, max - 1) + '...' : text)

say('Fortune Cookie - page/index.js runtime benchmark')
say('  page source     ' + pagePath)
say('  screen          ' + PROFILE_WIDTH + 'x' + PROFILE_HEIGHT + ' ' + (PROFILE_SQUARE ? 'square' : 'round'))
say('  quotes file     ' + quotesPath + ' (' + quotesSize + ' bytes)')
say('  sayings in file ' + referenceQuotes.length + ' (reference JSON parse)')
say('  read calls      ' + readCalls + ' (' + positionReads + ' with an explicit position)')
say('  bytes read      ' + bytesRead + ' (never the whole file: ' + quotesSize + ')')
say('  per reading     ' + (readCalls / (SAMPLE_COUNT + 1)).toFixed(2) + ' x 2 KB windows')
say('  first saying    ' + trim(beforePress, 90))
say('  after button    ' + trim(probe.current(), 90))
say('  evaluate page   ' + initMs.toFixed(2) + ' ms for onInit')
say('  sample average  ' + sampleMs.toFixed(2) + ' ms per saying (Node, ' + SAMPLE_COUNT + ' samples)')
say('  build           ' + buildMs.toFixed(1) + ' ms (create widgets)')
if (typeof global.gc === 'function') {
  say('  sample live pk  ' + mb(samplePeak - sampleStartHeap) + ' over baseline (GC-sampled over ' + SAMPLE_COUNT + ' reads)')
} else {
  say('  sample live pk  n/a (run with --expose-gc to sample live memory)')
}
say('  rss before      ' + mb(rssBefore))
say('  rss after init  ' + mb(rssAfterInit))
say('  heap before     ' + mb(heapBeforeInit))
say('  heap peak       ' + mb(peakHeap) + ' (sampled per window read)')
say('  heap after init ' + mb(heapAfterInit) + ' (delta ' + mb(heapAfterInit - heapBeforeInit) + ')')
say('  rss after build ' + mb(rssAfterBuild))
say('  rss delta       ' + mb(rssAfterBuild - rssBefore))
say('  button press    ' + (changed ? 'changed the saying' : 'DID NOT change'))
say('  ' + presses + ' presses     ' + seen.size + ' distinct sayings')
say('  select key      ' + (keyHandled && keyChanged ? 'changed the saying' : 'DID NOT change'))
say('')
say(
  'Note: Node ' +
    process.version +
    ' V8 on a desktop CPU, reading from disk. The watch runs this code in its mini program JS engine with a slower CPU and a small heap, but the point of the window reader is that cost and memory no longer depend on the size of quotes.json.'
)

if (sampleBytesRead >= quotesSize) fail('the app read the whole file; it should only read windows')
if (readFailure !== 'none') fail('fault injection was not reset')
if (seen.size < 2) fail('pressing NEW FORTUNE always produced the same saying')
if (!keyHandled) fail('the SELECT key was not consumed by the page')

console.log('BENCH OK')
