#!/usr/bin/env node
// Tests for scripts/check-imports.mjs.
//
//   node --test scripts/check-imports.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const scriptsDir = path.dirname(fileURLToPath(import.meta.url))
const checker = path.join(scriptsDir, 'check-imports.mjs')

function checkFixture(source) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fortune-check-imports-'))
  try {
    fs.mkdirSync(path.join(dir, 'scripts'))
    fs.copyFileSync(checker, path.join(dir, 'scripts', 'check-imports.mjs'))
    fs.writeFileSync(path.join(dir, 'app.js'), source + '\n')
    return spawnSync(process.execPath, [path.join(dir, 'scripts', 'check-imports.mjs')], {
      encoding: 'utf8',
    })
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

test('current app imports pass', () => {
  const result = spawnSync(process.execPath, [checker], { encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr || result.stdout)
  assert.match(
    result.stdout,
    /^imports check ok: \d+ files, every @zos\/\* API use is imported$/m
  )
})

test('valid aliased and namespace imports pass', () => {
  const result = checkFixture(
    [
      "import { back as routerBack } from '@zos/router'",
      "import * as ui from '@zos/ui'",
      'const label = ui.BUTTON',
      'routerBack()',
    ].join('\n')
  )
  assert.equal(result.status, 0, result.stderr || result.stdout)
  assert.match(result.stdout, /^imports check ok: 1 files/m)
})

test('local module imports with API names pass', () => {
  const result = checkFixture(
    [
      "import { back as restore } from './helper.js'",
      "import * as helper from './helper.js'",
      'restore()',
      'helper.back()',
    ].join('\n')
  )
  assert.equal(result.status, 0, result.stderr || result.stdout)
})

test('namespace destructuring and catch shadowing pass', () => {
  const result = checkFixture(
    [
      "import * as ui from '@zos/ui'",
      'const { BUTTON, createWidget: make } = ui',
      'try {} catch (ui) { ui.back() }',
      'BUTTON',
      'make()',
    ].join('\n')
  )
  assert.equal(result.status, 0, result.stderr || result.stdout)
})

test('wrong-module aliased import fails', () => {
  const result = checkFixture(
    ["import { back as routerBack } from '@zos/ui'", 'routerBack()'].join('\n')
  )
  assert.notEqual(result.status, 0)
  assert.match(
    result.stderr,
    /app\.js:1 imports back from @zos\/ui but back belongs to @zos\/router/
  )
})

test('wrong-module dot namespace member fails', () => {
  const result = checkFixture(
    ["import * as ui from '@zos/ui'", 'ui.back()'].join('\n')
  )
  assert.notEqual(result.status, 0)
  assert.match(
    result.stderr,
    /app\.js:2 uses ui\.back but ui is imported from @zos\/ui and back belongs to @zos\/router/
  )
})

test('wrong-module optional-chained namespace member fails', () => {
  const result = checkFixture(
    ["import * as router from '@zos/router'", 'router?.BUTTON'].join('\n')
  )
  assert.notEqual(result.status, 0)
  assert.match(
    result.stderr,
    /app\.js:2 uses router\.BUTTON but router is imported from @zos\/router and BUTTON belongs to @zos\/ui/
  )
})

test('wrong-module bracket namespace member fails', () => {
  for (const access of ["ui['back']()", 'ui[`back`]()', "ui?.['back']()"]) {
    const result = checkFixture(
      ["import * as ui from '@zos/ui'", access].join('\n')
    )
    assert.notEqual(result.status, 0, access)
    assert.match(
      result.stderr,
      /app\.js:2 uses ui\.back but ui is imported from @zos\/ui and back belongs to @zos\/router/,
      access
    )
  }
})

test('wrong-module namespace destructuring fails', () => {
  const result = checkFixture(
    ["import * as ui from '@zos/ui'", 'const { back } = ui'].join('\n')
  )
  assert.notEqual(result.status, 0)
  assert.match(
    result.stderr,
    /app\.js:2 uses ui\.back but ui is imported from @zos\/ui and back belongs to @zos\/router/
  )
})
