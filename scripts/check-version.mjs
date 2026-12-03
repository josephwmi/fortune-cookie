#!/usr/bin/env node
// Check that the release tag, app.json and package.json agree on one version.
//
//   node scripts/check-version.mjs            check app.json against package.json
//   node scripts/check-version.mjs v1.2.0     also require the tag to match
//
// app.json's version name is what the package is labelled with; a tag or a
// package.json bumped apart from it publishes a release under the wrong version.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function fail(message) {
  console.error('version check FAILED: ' + message)
  process.exit(1)
}

const tag = process.argv[2] || process.env.GITHUB_REF_NAME || ''

let app
try {
  app = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8'))
} catch (error) {
  fail('cannot read app.json - ' + (error && error.message ? error.message : error))
}

const version = app && app.app && app.app.version && app.app.version.name
const code = app && app.app && app.app.version && app.app.version.code
if (typeof version !== 'string' || !version) fail('app.json has no app.version.name')
if (typeof code !== 'number' || !code) fail('app.json has no app.version.code')

let pkg = null
try {
  pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
} catch (error) {
  fail('cannot read package.json - ' + (error && error.message ? error.message : error))
}
if (pkg.version !== version) {
  fail('package.json version ' + JSON.stringify(pkg.version) + ' does not match app.json ' + JSON.stringify(version))
}

if (tag) {
  const expected = 'v' + version
  if (tag !== expected) {
    fail('tag ' + JSON.stringify(tag) + ' does not match app.json version ' + JSON.stringify(expected))
  }
}

console.log(
  'version check ok: ' + version + ' (code ' + code + ')' + (tag ? ', tag ' + tag : '')
)
