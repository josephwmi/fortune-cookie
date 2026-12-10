#!/usr/bin/env node
// Verify that every device source in app.json is in the built package manifest.
//
//   node scripts/check-targets.mjs            check the newest dist/*.zab
//   node scripts/check-targets.mjs <pkg.zab>  check one package
//
// app.json's `watch` target lists the watches the app claims to support, and
// zeus copies that list into the .zab's manifest.json. A source that is
// configured but absent from the manifest means the package does not install on
// a watch the README claims to support; a source in the manifest that app.json
// does not list means the package ships a watch nobody declared. Either way the
// compatibility claim is wrong.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { openZip } from './zip.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function fail(message) {
  console.error('target check FAILED: ' + message)
  process.exit(1)
}

function reason(error) {
  return error && error.message ? error.message : String(error)
}

function parseJson(text, label) {
  try {
    return JSON.parse(text)
  } catch (error) {
    fail(label + ' is not valid JSON - ' + reason(error))
  }
}

function newestPackage() {
  const dist = path.join(root, 'dist')
  const names = fs.existsSync(dist) ? fs.readdirSync(dist).filter((name) => name.endsWith('.zab')) : []
  if (names.length === 0) fail('no dist/*.zab package - build the package first')
  return names
    .map((name) => path.join(dist, name))
    .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0]
}

let appText
try {
  appText = fs.readFileSync(path.join(root, 'app.json'), 'utf8')
} catch (error) {
  fail('cannot read app.json - ' + reason(error))
}
const app = parseJson(appText, 'app.json')

// app.json: targets.<name>.platforms[].deviceSource
const configured = new Map()
for (const target of Object.values(app.targets || {})) {
  for (const platform of target.platforms || []) {
    const source = Number(platform.deviceSource)
    if (!Number.isInteger(source)) {
      fail('app.json has a platform without a numeric deviceSource: ' + JSON.stringify(platform))
    }
    if (!configured.has(source)) configured.set(source, platform.name || '(no name)')
  }
}
if (configured.size === 0) fail('app.json lists no device sources in its targets')

const packagePath = process.argv[2] ? path.resolve(process.argv[2]) : newestPackage()
if (!fs.existsSync(packagePath)) fail('no such package: ' + packagePath)
const packageName = path.basename(packagePath)

const zab = openZip(fs.readFileSync(packagePath), packageName)
const manifestBytes = zab.read('manifest.json')
if (!manifestBytes) fail(packageName + ' has no manifest.json')
const manifest = parseJson(manifestBytes.toString('utf8'), packageName + ' manifest.json')

// manifest.json: zpks[].platforms[].deviceSource
const packaged = new Set()
for (const zpk of manifest.zpks || []) {
  for (const platform of zpk.platforms || []) {
    const source = Number(platform.deviceSource)
    if (Number.isInteger(source)) packaged.add(source)
  }
}
if (packaged.size === 0) fail(packageName + ' manifest.json lists no device sources')

const sources = [...configured.keys()]
const missing = sources.filter((source) => !packaged.has(source))
const extra = [...packaged].filter((source) => !configured.has(source))

if (missing.length > 0) {
  for (const source of missing) console.error('  missing: ' + source + ' (' + configured.get(source) + ')')
  fail(packageName + ' is missing ' + missing.length + ' of ' + sources.length + ' device source(s) from app.json')
}
if (extra.length > 0) {
  for (const source of extra) console.error('  unexpected: ' + source)
  fail(packageName + ' ships ' + extra.length + ' device source(s) that app.json does not list')
}

console.log(
  'target check ok: ' +
    sources.length +
    ' device sources (' +
    new Set(configured.values()).size +
    ' models) in app.json are all in ' +
    packageName
)
