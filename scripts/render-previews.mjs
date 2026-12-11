#!/usr/bin/env node
// Draw the store preview screenshots in assets/screenshots/.
//
//   node scripts/render-previews.mjs
//
// Each preview is the app screen at 360x360: the widgets page/index.js draws,
// at the same positions and colours, with the same fitting rules (step the text
// size down by 2 until the saying fits, then split it into pages). Chrome
// renders the page at 2x so the text stays sharp, and sharp shrinks it back to
// 360 and masks the screen shape: a circle for the round watches, rounded
// corners for the square ones.
//
// The sayings are real ones from assets/raw/quotes.json, so a preview shows what
// the app can actually display. Chrome and sharp are needed; sharp comes with
// the zeus CLI, and Chrome is found in its usual place or in $CHROME_PATH.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(root, 'assets', 'screenshots')
const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'previews-'))

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ]
  const found = candidates.find((candidate) => candidate && fs.existsSync(candidate))
  if (!found) throw new Error('no Chrome found - set CHROME_PATH to the browser binary')
  return found
}

// One entry per preview, in the order they are numbered.
const SCENES = [
  { name: 'short saying, no author', saying: 'Do not use or store near heat or open flame.' },
  {
    name: 'saying with an author',
    saying: 'Have the courage to take your own thoughts seriously, for they will shape you. -- Albert Einstein',
  },
  {
    name: 'long saying with an author',
    saying:
      'A true artist will let his wife starve, his children go barefoot, his mother drudge for his living at seventy, sooner than work at anything but his art. -- Shaw',
  },
]

function html(shape, saying) {
  return `<!doctype html>
<html><head><meta charset="utf-8"><style>
  html, body { margin: 0; width: 360px; height: 360px; overflow: hidden; background: #101014; }
  body { font-family: Arial, "Helvetica Neue", sans-serif; color: #f4f0e6; }
  #screen { position: relative; width: 360px; height: 360px; }
  #header { position: absolute; color: #e8a33d; text-align: center; letter-spacing: .4px;
            display: flex; align-items: center; justify-content: center; }
  #counter { position: absolute; color: #9a9484; display: flex; align-items: center; }
  #quote { position: absolute; text-align: center; display: flex; align-items: center; justify-content: center; }
  #source { position: absolute; color: #9a9484; text-align: right;
            display: flex; align-items: flex-end; justify-content: flex-end; }
  #button { position: absolute; background: #e8a33d; color: #17130c; font-weight: 600;
            letter-spacing: .5px; display: flex; align-items: center; justify-content: center; }
  #measure { position: absolute; visibility: hidden; left: -1000px; top: 0; }
</style></head><body>
<div id="screen">
  <div id="header">FORTUNE COOKIE</div>
  <div id="counter"></div>
  <div id="quote"></div>
  <div id="source"></div>
  <div id="button"></div>
  <div id="measure"></div>
</div>
<script>
const ROUND = ${shape === 'round'}
const W = 360, H = 360, S = W / 480
const r = (v) => Math.round(v * S)

const margin = r(30)
const headerHeight = r(24)
const headerY = r(26)
const buttonHeight = r(72)
const quoteWidth = W - margin * 2
const buttonWidth = ROUND ? Math.round(quoteWidth * 0.72) : quoteWidth
const buttonX = ROUND ? Math.round((W - buttonWidth) / 2) : margin
let buttonY = H - r(24) - buttonHeight
if (ROUND) {
  const radius = W / 2
  const half = buttonWidth / 2
  const bottom = radius + Math.sqrt(radius * radius - half * half) - 3 * S
  buttonY = Math.round(bottom) - buttonHeight
}
const quoteY = headerY + headerHeight + r(12)
const quoteBottom = Math.round(buttonY - r(26))
const sourceSize = r(16)
const sourceGap = r(8)
const baseSize = r(34)
const minSize = r(28)
const sourceMaxHeight = Math.round((quoteBottom - quoteY) * 0.4)

const measureEl = document.getElementById('measure')
function height(text, size) {
  measureEl.style.width = quoteWidth + 'px'
  measureEl.style.fontSize = size + 'px'
  measureEl.style.lineHeight = Math.round(size * 1.4) + 'px'
  measureEl.textContent = text
  return measureEl.getBoundingClientRect().height
}
function fit(text, size, maxHeight) {
  while (size > minSize) {
    if (height(text, size) <= maxHeight) return size
    size -= 2
  }
  return minSize
}
function splitPages(text, size, maxHeight) {
  const words = text.split(' ')
  const pages = []
  let start = 0
  while (start < words.length) {
    let low = start + 1
    let high = words.length
    while (low < high) {
      const middle = Math.ceil((low + high) / 2)
      if (height(words.slice(start, middle).join(' '), size) <= maxHeight) low = middle
      else high = middle - 1
    }
    pages.push(words.slice(start, low).join(' '))
    start = low
  }
  return pages
}

const saying = ${JSON.stringify(saying)}
const separator = ' -- '
const cut = saying.lastIndexOf(separator)
let main = saying
let source = ''
let sourceHeight = 0
if (cut > 0) {
  const candidate = '-- ' + saying.slice(cut + separator.length).trim()
  const measured = height(candidate, sourceSize)
  if (measured <= sourceMaxHeight) {
    main = saying.slice(0, cut).trim()
    source = candidate
    sourceHeight = measured + sourceGap
  }
}
const area = quoteBottom - quoteY
const size = fit(main, baseSize, area - sourceHeight)
const pages = height(main, size) <= area - sourceHeight ? [main] : splitPages(main, size, area - sourceHeight)

const header = document.getElementById('header')
header.style.left = (ROUND ? 0 : margin) + 'px'
header.style.top = headerY + 'px'
header.style.width = (ROUND ? W : quoteWidth - r(96)) + 'px'
header.style.height = headerHeight + 'px'
header.style.fontSize = r(19) + 'px'

const counter = document.getElementById('counter')
counter.style.left = (ROUND ? 0 : W - margin - r(96)) + 'px'
counter.style.top = (ROUND ? H - r(46) : headerY) + 'px'
counter.style.width = (ROUND ? W : r(96)) + 'px'
counter.style.height = headerHeight + 'px'
counter.style.fontSize = r(15) + 'px'
counter.style.justifyContent = ROUND ? 'center' : 'flex-end'
counter.textContent = pages.length > 1 ? '1 / ' + pages.length : ''

const quote = document.getElementById('quote')
quote.style.left = margin + 'px'
quote.style.top = quoteY + 'px'
quote.style.width = quoteWidth + 'px'
quote.style.height = area + 'px'
quote.style.fontSize = size + 'px'
quote.style.lineHeight = Math.round(size * 1.4) + 'px'
quote.textContent = pages[0]

const sourceEl = document.getElementById('source')
sourceEl.style.left = margin + 'px'
sourceEl.style.top = (quoteBottom - sourceMaxHeight) + 'px'
sourceEl.style.width = quoteWidth + 'px'
sourceEl.style.height = sourceMaxHeight + 'px'
sourceEl.style.fontSize = sourceSize + 'px'
sourceEl.style.lineHeight = Math.round(sourceSize * 1.4) + 'px'
sourceEl.textContent = pages.length > 1 ? '' : source

const button = document.getElementById('button')
button.style.left = buttonX + 'px'
button.style.top = buttonY + 'px'
button.style.width = buttonWidth + 'px'
button.style.height = buttonHeight + 'px'
button.style.borderRadius = Math.round(buttonHeight / 2) + 'px'
button.style.fontSize = r(26) + 'px'
button.textContent = pages.length > 1 ? 'NEXT PAGE' : 'NEW FORTUNE'
</script>
</body></html>`
}

function mask(shape) {
  return Buffer.from(
    shape === 'round'
      ? '<svg width="360" height="360"><circle cx="180" cy="180" r="180" fill="#fff"/></svg>'
      : '<svg width="360" height="360"><rect width="360" height="360" rx="8" ry="8" fill="#fff"/></svg>'
  )
}

const chrome = findChrome()
const previews = []

for (const shape of ['round', 'square']) {
  SCENES.forEach((scene, index) => {
    const page = path.join(workDir, shape + '-' + (index + 1) + '.html')
    const shot = path.join(workDir, shape + '-' + (index + 1) + '.png')
    fs.writeFileSync(page, html(shape, scene.saying))
    execFileSync(chrome, [
      '--headless=new',
      '--disable-gpu',
      '--hide-scrollbars',
      '--force-device-scale-factor=2',
      '--window-size=360,360',
      '--virtual-time-budget=2000',
      '--screenshot=' + shot,
      'file:///' + page.replace(/\\/g, '/'),
    ], { stdio: 'ignore' })
    previews.push({ shape, index, shot, name: scene.name })
  })
}

async function write() {
  for (const preview of previews) {
    const out = path.join(outDir, preview.shape + '-' + (preview.index + 1) + '.png')
    await sharp(preview.shot)
      .resize(360, 360)
      .composite([{ input: mask(preview.shape), blend: 'dest-in' }])
      .png()
      .toFile(out)
    console.log(path.basename(out) + ' <- ' + preview.name)
  }
  fs.rmSync(workDir, { recursive: true, force: true })
}

write().catch((error) => {
  fs.rmSync(workDir, { recursive: true, force: true })
  console.error(error)
  process.exit(1)
})
