#!/usr/bin/env node
// Run the mocked page and page-stack checks on several watch screen shapes.
// The app supports small round, large round and square watches, so a layout
// that only fits one shape must not pass the checks.
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const profiles = [
  { width: '480', height: '480', shape: 'round' },
  { width: '360', height: '360', shape: 'round' },
  { width: '480', height: '480', shape: 'square' },
  { width: '360', height: '360', shape: 'square' },
]
const scripts = ['bench/pages.mjs', 'bench/page-stack.mjs']

for (const profile of profiles) {
  for (const script of scripts) {
    const result = spawnSync(process.execPath, [script], {
      cwd: root,
      env: {
        ...process.env,
        FORTUNE_WIDTH: profile.width,
        FORTUNE_HEIGHT: profile.height,
        FORTUNE_SHAPE: profile.shape,
      },
      stdio: 'inherit',
    })
    if (result.error) {
      console.error('page layout check FAILED: ' + result.error.message)
      process.exit(1)
    }
    if (result.status !== 0) process.exit(result.status || 1)
  }
}

console.log(
  'page layout check ok: ' +
    profiles.map((profile) => profile.width + 'x' + profile.height + ' ' + profile.shape).join(', ')
)
