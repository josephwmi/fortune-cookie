#!/usr/bin/env node
// bench/load.mjs - runs the REAL page/index.js in a Node vm with mocked
// Zepp OS modules, streaming assets/raw/quotes.json through the app's own
// 16 KB chunked reader, and reports load/parse, build and RSS numbers.
//
// Usage: node bench/load.mjs
// Exit code 1 if the page source cannot run, no quotes load, or the
// button press does not replace the saying.

import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { performance } from 'node:perf_hooks'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const pagePath = path.join(root, 'page', 'index.js')
const quotesPath = path.join(root, 'assets', 'raw', 'quotes.json')

function fail(message) {
  console.error('BENCH FAILED: ' + message)
  process.exit(1)
}

if (!fs.existsSync(pagePath)) fail('missing ' + pagePath)
if (!fs.existsSync(quotesPath)) fail('missing ' + quotesPath)

const quotesSize = fs.statSync(quotesPath).size

// --- Zepp OS mocks -------------------------------------------------------

let bytesRead = 0
let readCalls = 0
const widgets = []

const enumMock = (prefix) =>
  new Proxy(
    {},
    {
      get: (_target, key) => prefix + '.' + String(key),
    }
  )

const createWidget = (type, props) => {
  const node = {
    type,
    props: { ...props },
    setProperty(name, value) {
      this.props[name] = value
    },
  }
  widgets.push(node)
  return node
}

const openAssetsSync = ({ path: assetPath }) => {
  // page/index.js asks for 'raw/quotes.json', relative to /assets.
  const absolute = path.join(root, 'assets', String(assetPath))
  return fs.openSync(absolute, 'r')
}

const readSync = ({ fd, buffer }) => {
  const view = new Uint8Array(buffer)
  const count = fs.readSync(fd, view, 0, view.length, null)
  bytesRead += count
  readCalls += 1
  return count
}

const closeSync = (fd) => {
  fs.closeSync(fd)
}

const getDeviceInfo = () => ({ width: 480, height: 480 })

let pageConfig = null
const Page = (config) => {
  pageConfig = config
}

// --- Evaluate the real page source --------------------------------------

const source = fs.readFileSync(pagePath, 'utf8')
const stripped = source.replace(/^import\b.*$/gm, '')
if (stripped === source) {
  console.warn('warning: no import lines were stripped; page source may have changed')
}

// Expose the module's own lexical bindings for inspection, so we read the
// real `quotes`/`currentQuote`/`showQuote` rather than a copy.
const instrumented =
  stripped +
  '\n;globalThis.__fortuneProbe = {' +
  '\n  count: () => quotes.length,' +
  '\n  samples: () => quotes.slice(0, 3),' +
  '\n  current: () => currentQuote,' +
  '\n  press: () => showQuote(),' +
  '\n};'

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
  O_RDONLY: 0,
}

const rssBefore = process.memoryUsage().rss
const evaluateStart = performance.now()
try {
  vm.runInContext(instrumented, vm.createContext(sandbox), {
    filename: pagePath,
    timeout: 60000,
  })
} catch (error) {
  fail('cannot evaluate page/index.js - ' + (error && error.message ? error.message : error))
}
const evaluateMs = performance.now() - evaluateStart

if (!pageConfig || typeof pageConfig.onInit !== 'function' || typeof pageConfig.build !== 'function') {
  fail('page/index.js did not register a Page with onInit/build')
}

// --- Measure onInit (load + decode + JSON parse) and build ----------------

const initStart = performance.now()
try {
  pageConfig.onInit()
} catch (error) {
  fail('onInit threw - ' + (error && error.message ? error.message : error))
}
const initMs = performance.now() - initStart
const rssAfterInit = process.memoryUsage().rss

const buildStart = performance.now()
try {
  pageConfig.build()
} catch (error) {
  fail('build threw - ' + (error && error.message ? error.message : error))
}
const buildMs = performance.now() - buildStart
const rssAfterBuild = process.memoryUsage().rss

const probe = sandbox.__fortuneProbe
if (!probe) fail('probe was not attached to the vm context')

const count = probe.count()
const samples = probe.samples()
const beforePress = probe.current()

let changed = false
try {
  probe.press()
  changed = probe.current() !== beforePress && probe.current().length > 0
} catch (error) {
  fail('showQuote threw - ' + (error && error.message ? error.message : error))
}

// --- Report --------------------------------------------------------------

const mb = (bytes) => (bytes / (1024 * 1024)).toFixed(2) + ' MB'
const trim = (text, max) => (text.length > max ? text.slice(0, max - 1) + '...' : text)

console.log('Fortune Cookie - page/index.js load benchmark')
console.log('  page source     ' + pagePath)
console.log('  quotes file     ' + quotesPath + ' (' + quotesSize + ' bytes)')
console.log('  chunks read     ' + readCalls + ' x 16 KB via the app readSync')
console.log('  bytes read      ' + bytesRead + ' (file ' + quotesSize + ')')
console.log('  quotes loaded   ' + count)
console.log('  samples:')
for (const sample of samples) console.log('    - ' + trim(sample, 90))
console.log('  evaluate page   ' + evaluateMs.toFixed(1) + ' ms (strip imports + vm compile)')
console.log('  onInit          ' + initMs.toFixed(1) + ' ms (read + decode + JSON.parse + extract)')
console.log('  build           ' + buildMs.toFixed(1) + ' ms (create widgets)')
console.log('  rss before      ' + mb(rssBefore))
console.log('  rss after init  ' + mb(rssAfterInit))
console.log('  rss after build ' + mb(rssAfterBuild))
console.log('  rss delta       ' + mb(rssAfterBuild - rssBefore))
console.log('  new fortune     ' + (changed ? 'changed the saying' : 'DID NOT change'))
console.log('')
console.log(
  'Note: Node ' +
    process.version +
    ' V8 on a desktop CPU. The watch runs this code in the mini program JS engine with a much slower CPU and a small heap, and reads from flash rather than disk, so treat these numbers as the cost of the code, not device latency.'
)

if (bytesRead !== quotesSize) fail('read ' + bytesRead + ' of ' + quotesSize + ' bytes')
if (count === 0) fail('no quotes were loaded from the real file (fallback list may have been used)')
if (!changed) fail('the NEW FORTUNE button did not change the saying')

console.log('BENCH OK')
