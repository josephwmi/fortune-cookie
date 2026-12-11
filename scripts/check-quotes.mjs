#!/usr/bin/env node
// Check the quote database against what the loader can actually show.
//
//   node scripts/check-quotes.mjs
//
// page/index.js reads a 2 KB window of the file and only keeps string literals
// between MIN_QUOTE_BYTES and MAX_QUOTE_BYTES long, so a saying outside that
// range can never be drawn and nothing at runtime would tell you. This also
// catches an unparsable file, an empty database, duplicate sayings, sayings
// that are one word apart and sayings with control characters the watch cannot
// draw. The last two would show as a second copy or as broken text.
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
// Backspace, bell and the other control characters come from old terminal text.
// The watch cannot draw them, so a saying that holds one shows broken text.
const withControlChars = sayings.filter((text) => /[\u0000-\u001f\u007f]/.test(text))
const seen = new Set()
const duplicates = []
for (const text of sayings) {
  if (seen.has(text)) duplicates.push(text)
  else seen.add(text)
}

// Two copies of one saying, or two sayings that differ only by a word, read as
// the same line to a user. The text is compared without its author, punctuation
// and case, in two ways: a 95% letter match, and a word match where at most one
// word differs, so "the thief of joy" and "the thief of happiness" are the same
// saying even though the letters differ a lot. Either one fails the build, so
// the database holds each saying once. Pairs are only compared when they share
// their first or last 24 characters, which keeps the check fast on a long file.
const NEAR_DUPLICATE_MATCH = 0.95
const MAX_WORD_CHANGES = 1

function comparableText(saying) {
  const cut = saying.lastIndexOf(' -- ')
  const base = cut > 0 ? saying.slice(0, cut) : saying
  return base
    .replace(/^["\u2018\u201c]+|["\u2019\u201d]+$/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

function editDistance(a, b) {
  if (Math.abs(a.length - b.length) > 40) return 999
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index)
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(previous[j] + 1, row[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    }
    previous = row
  }
  return previous[b.length]
}

function words(saying) {
  const text = comparableText(saying)
  return text ? text.split(' ') : []
}

// Word-level distance: how many words must be swapped, added or removed. Gives
// up once the count passes `limit`, so a long pair stays cheap.
function wordDistance(a, b, limit) {
  if (Math.abs(a.length - b.length) > limit) return limit + 1
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index)
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    let best = i
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(previous[j] + 1, row[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
      if (row[j] < best) best = row[j]
    }
    if (best > limit) return limit + 1
    previous = row
  }
  return previous[b.length]
}

// True when the two sayings read as the same one: 95% of the letters match, or
// at most one word differs.
function isNearDuplicate(one, other) {
  const left = comparableText(one)
  const right = comparableText(other)
  const longest = Math.max(left.length, right.length)
  if (longest === 0) return false
  if (1 - editDistance(left, right) / longest >= NEAR_DUPLICATE_MATCH) return true
  return wordDistance(words(one), words(other), MAX_WORD_CHANGES) <= MAX_WORD_CHANGES
}

function nearDuplicatePairs(list) {
  const items = list.map((saying) => ({ saying, text: comparableText(saying) }))
  const blocks = new Map()
  items.forEach((item, index) => {
    const head = item.text.slice(0, 24)
    const tail = item.text.slice(-24)
    for (const key of ['h:' + head, 't:' + tail]) {
      if (!blocks.has(key)) blocks.set(key, [])
      blocks.get(key).push(index)
    }
  })

  const pairs = []
  const checked = new Set()
  for (const indexes of blocks.values()) {
    for (let i = 0; i < indexes.length; i++) {
      for (let j = i + 1; j < indexes.length; j++) {
        const left = indexes[i]
        const right = indexes[j]
        const key = left + ':' + right
        if (checked.has(key)) continue
        checked.add(key)
        if (!isNearDuplicate(items[left].saying, items[right].saying)) continue
        pairs.push([items[left].saying, items[right].saying])
      }
    }
  }
  return pairs
}

const nearDuplicates = nearDuplicatePairs(sayings)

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
if (withControlChars.length > 0) {
  problems.push(
    withControlChars.length +
      ' saying(s) hold control characters the watch cannot draw, e.g. ' +
      JSON.stringify(withControlChars[0].slice(0, 60))
  )
}
if (duplicates.length > 0) {
  console.warn('  warning: ' + duplicates.length + ' duplicate saying(s), e.g. ' + JSON.stringify(duplicates[0]))
}
if (problems.length > 0) {
  for (const problem of problems) console.error('  ' + problem)
  fail(problems.length + ' problem(s) in assets/raw/quotes.json')
}

if (nearDuplicates.length > 0) {
  for (const [one, other] of nearDuplicates) {
    console.error('  near-duplicate: ' + JSON.stringify(one) + ' / ' + JSON.stringify(other))
  }
  fail(
    nearDuplicates.length +
      ' pair(s) of near-duplicate sayings (95% of the letters or one word apart) - merge each pair or remove the copy'
  )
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
