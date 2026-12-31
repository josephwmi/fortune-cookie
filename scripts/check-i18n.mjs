#!/usr/bin/env node
// Check that every page translation file holds the same keys, with no empty
// string. The app falls back to English if a key is missing, but a half
// translated menu is still a bug, so the build fails on it.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const dir = path.join(root, 'page', 'i18n')

function fail(message) {
  console.error('i18n check FAILED: ' + message)
  process.exit(1)
}

if (!fs.existsSync(dir)) fail('missing ' + dir)
const files = fs.readdirSync(dir).filter((name) => name.endsWith('.po')).sort()
if (files.length === 0) fail('no .po files in ' + dir)
if (!files.includes('en-US.po')) fail('missing page/i18n/en-US.po')

function parsePo(text, name) {
  const entries = new Map()
  const lines = text.split(/\r?\n/)
  let key = null
  let value = null
  const flush = () => {
    if (key === null) return
    if (value === null || value === '') fail(name + ': empty msgstr for "' + key + '"')
    if (entries.has(key)) fail(name + ': duplicate msgid "' + key + '"')
    entries.set(key, value)
    key = null
    value = null
  }
  for (const raw of lines) {
    const line = raw.trim()
    if (!line) continue
    if (line.startsWith('msgid ')) {
      flush()
      key = JSON.parse(line.slice(6))
    } else if (line.startsWith('msgstr ')) {
      value = JSON.parse(line.slice(7))
    } else {
      fail(name + ': unexpected line "' + line.slice(0, 40) + '"')
    }
  }
  flush()
  return entries
}

const baseText = fs.readFileSync(path.join(dir, 'en-US.po'), 'utf8')
const base = parsePo(baseText, 'en-US.po')
if (base.size === 0) fail('en-US.po has no strings')
if (base.get('language') !== 'en') fail('en-US.po language must be "en"')

for (const name of files) {
  const entries = parsePo(fs.readFileSync(path.join(dir, name), 'utf8'), name)
  const missing = [...base.keys()].filter((key) => !entries.has(key))
  const extra = [...entries.keys()].filter((key) => !base.has(key))
  if (missing.length > 0) fail(name + ' is missing: ' + missing.join(', '))
  if (extra.length > 0) fail(name + ' has keys that en-US.po does not: ' + extra.join(', '))
  if (name === 'zh-CN.po' && entries.get('language') !== 'zh') {
    fail('zh-CN.po language must be "zh"')
  }
}

console.log('i18n check ok: ' + files.length + ' languages, ' + base.size + ' strings each')
