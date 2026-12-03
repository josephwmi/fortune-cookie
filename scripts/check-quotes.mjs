#!/usr/bin/env node
// Check the quote database against what the loader can actually show.
//
//   node scripts/check-quotes.mjs
//
// page/index.js reads a 2 KB window of the file and only keeps string literals
// between MIN_QUOTE_BYTES and MAX_QUOTE_BYTES long, so a saying outside that
// range can never be drawn and nothing at runtime would tell you. This also
// catches an unparsable file, an empty database and duplicate sayings.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// Keep these in step with page/index.js.
const MIN_QUOTE_BYTES = 1
const MAX_QUOTE_BYTES = 1024

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const quotesPath = path.join(root, 'assets', 'raw', 'quotes.json')

function fail(message) {
  console.error('quote check FAILED: ' + message)
  process.exit(1)
}

if (!fs.existsSync(quotesPath)) fail('missing ' + quotesPath)

let json
try {
  json = JSON.parse(fs.readFileSync(quotesPath, 'utf8'))
} catch (error) {
  fail('assets/raw/quotes.json is not valid JSON - ' + (error && error.message ? error.message : error))
}

const sayings = []
function collect(value) {
  if (typeof value === 'string') {
    const text = value.trim()
    if (text) sayings.push(text)
    return
  }
  if (Array.isArray(value)) {
    for (const item of value) collect(item)
    return
  }
  if (value && typeof value === 'object') {
    for (const key of ['text', 'quote', 'saying', 'fortune']) {
      if (typeof value[key] === 'string') {
        const text = value[key].trim()
        if (text) sayings.push(text)
        return
      }
    }
    for (const key of Object.keys(value)) collect(value[key])
  }
}
collect(json)

if (sayings.length === 0) fail('no sayings found in assets/raw/quotes.json')

const bytes = (text) => Buffer.byteLength(text, 'utf8')
const shortest = Math.min(...sayings.map(bytes))
const longest = Math.max(...sayings.map(bytes))
const tooShort = sayings.filter((text) => bytes(text) < MIN_QUOTE_BYTES)
const tooLong = sayings.filter((text) => bytes(text) > MAX_QUOTE_BYTES)
const seen = new Set()
const duplicates = []
for (const text of sayings) {
  if (seen.has(text)) duplicates.push(text)
  else seen.add(text)
}

const problems = []
if (tooShort.length > 0) {
  problems.push(
    tooShort.length +
      ' saying(s) under ' +
      MIN_QUOTE_BYTES +
      ' bytes can never be shown, e.g. ' +
      JSON.stringify(tooShort[0])
  )
}
if (tooLong.length > 0) {
  problems.push(
    tooLong.length +
      ' saying(s) over ' +
      MAX_QUOTE_BYTES +
      ' bytes can never be shown, e.g. ' +
      JSON.stringify(tooLong[0].slice(0, 60)) +
      '...'
  )
}
if (duplicates.length > 0) {
  console.warn('  warning: ' + duplicates.length + ' duplicate saying(s), e.g. ' + JSON.stringify(duplicates[0]))
}

if (problems.length > 0) {
  for (const problem of problems) console.error('  ' + problem)
  fail(problems.length + ' problem(s) in assets/raw/quotes.json')
}

console.log(
  'quote check ok: ' +
    sayings.length +
    ' sayings, ' +
    shortest +
    '-' +
    longest +
    ' bytes (loader window ' +
    MIN_QUOTE_BYTES +
    '-' +
    MAX_QUOTE_BYTES +
    ')'
)
