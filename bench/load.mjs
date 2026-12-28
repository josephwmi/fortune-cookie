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
    setProperty(name, value) {
      if (value && typeof value === 'object') Object.assign(this.props, value)
      else this.props[name] = value
    },
  }
  createdWidgets.push(widget)
  return widget
}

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
const stripped = source.replace(/^import\b.*$/gm, '')
if (stripped === source) console.warn('warning: no import lines were stripped; page source may have changed')

const instrumented =
  stripped +
  '\n;globalThis.__fortuneProbe = {' +
  '\n  current: () => currentQuote,' +
  '\n  loadError: () => lastLoadError,' +
  '\n  quoteBox: () => quoteBox,' +
  '\n  quoteProps: () => (quoteWidget ? quoteWidget.props : null),' +
  '\n  sourceProps: () => (sourceWidget ? sourceWidget.props : null),' +
  '\n  prepared: () => prepared,' +
  '\n  show: (text, last) => { currentQuote = text; prepared = prepareQuote(currentQuote); page = last ? prepared.pages.length - 1 : 0; applyQuote(); },' +
  '\n  textHeight: (text, size, width) => textHeight(text, size, width),' +
  '\n  page: () => page,' +
  '\n  pages: () => (prepared ? prepared.pages.length : 0),' +
  '\n  press: () => showQuote(),' +
  '\n  sample: (previous) => sampleQuote(previous || ""),' +
  '\n  decode: (bytes) => decodeUtf8(bytes),' +
  '\n  window: (bytes, length) => quotesInWindow(bytes, length),' +
  '\n  handleKey: (key, event) => handleKey(key, event),' +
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

const sandbox = {
  console,
  createWidget,
  widget: enumMock('widget'),
  prop: enumMock('prop'),
  align: enumMock('align'),
  text_style: enumMock('text_style'),
  Page,
  getDeviceInfo,
  openAssetsSync,
  readSync,
  closeSync,
  statAssetsSync,
  onKey,
  offKey,
  getTextLayout,
  getText: (key) => key,
  setStatusBarVisible: () => {},
  Vibrator,
  KEY_SELECT: 13,
  KEY_EVENT_CLICK: 1,
  O_RDONLY: 0,
  SCREEN_SHAPE_SQUARE: 0,
  SCREEN_SHAPE_ROUND: 1,
}

const rssBefore = process.memoryUsage().rss
try {
  vm.runInContext(instrumented, vm.createContext(sandbox), { filename: pagePath, timeout: 60000 })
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

console.log('  small databases  ' + smallResults.join(', '))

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
console.log('  faulty reads ok  ' + faultModes.map(([label]) => label).join(', '))
console.log('  diagnostics ok   ' + diagnostics.map(([label, , reason]) => label + ' -> ' + reason).join(', '))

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
console.log('  attribution ok   quote and source boxes do not overlap')

// --- Report --------------------------------------------------------------

const mb = (bytes) => (bytes / (1024 * 1024)).toFixed(2) + ' MB'
const trim = (text, max) => (text.length > max ? text.slice(0, max - 1) + '...' : text)

console.log('Fortune Cookie - page/index.js runtime benchmark')
console.log('  page source     ' + pagePath)
console.log('  screen          ' + PROFILE_WIDTH + 'x' + PROFILE_HEIGHT + ' ' + (PROFILE_SQUARE ? 'square' : 'round'))
console.log('  quotes file     ' + quotesPath + ' (' + quotesSize + ' bytes)')
console.log('  sayings in file ' + referenceQuotes.length + ' (reference JSON parse)')
console.log('  read calls      ' + readCalls + ' (' + positionReads + ' with an explicit position)')
console.log('  bytes read      ' + bytesRead + ' (never the whole file: ' + quotesSize + ')')
console.log('  per reading     ' + (readCalls / (SAMPLE_COUNT + 1)).toFixed(2) + ' x 2 KB windows')
console.log('  first saying    ' + trim(beforePress, 90))
console.log('  after button    ' + trim(probe.current(), 90))
console.log('  evaluate page   ' + initMs.toFixed(2) + ' ms for onInit')
console.log('  sample average  ' + sampleMs.toFixed(2) + ' ms per saying (Node, ' + SAMPLE_COUNT + ' samples)')
console.log('  build           ' + buildMs.toFixed(1) + ' ms (create widgets)')
if (typeof global.gc === 'function') {
  console.log('  sample live pk  ' + mb(samplePeak - sampleStartHeap) + ' over baseline (GC-sampled over ' + SAMPLE_COUNT + ' reads)')
} else {
  console.log('  sample live pk  n/a (run with --expose-gc to sample live memory)')
}
console.log('  rss before      ' + mb(rssBefore))
console.log('  rss after init  ' + mb(rssAfterInit))
console.log('  heap before     ' + mb(heapBeforeInit))
console.log('  heap peak       ' + mb(peakHeap) + ' (sampled per window read)')
console.log('  heap after init ' + mb(heapAfterInit) + ' (delta ' + mb(heapAfterInit - heapBeforeInit) + ')')
console.log('  rss after build ' + mb(rssAfterBuild))
console.log('  rss delta       ' + mb(rssAfterBuild - rssBefore))
console.log('  button press    ' + (changed ? 'changed the saying' : 'DID NOT change'))
console.log('  ' + presses + ' presses     ' + seen.size + ' distinct sayings')
console.log('  select key      ' + (keyHandled && keyChanged ? 'changed the saying' : 'DID NOT change'))
console.log('')
console.log(
  'Note: Node ' +
    process.version +
    ' V8 on a desktop CPU, reading from disk. The watch runs this code in its mini program JS engine with a slower CPU and a small heap, but the point of the window reader is that cost and memory no longer depend on the size of quotes.json.'
)

if (sampleBytesRead >= quotesSize) fail('the app read the whole file; it should only read windows')
if (readFailure !== 'none') fail('fault injection was not reset')
if (seen.size < 2) fail('pressing NEW FORTUNE always produced the same saying')
if (!keyHandled) fail('the SELECT key was not consumed by the page')

console.log('BENCH OK')
