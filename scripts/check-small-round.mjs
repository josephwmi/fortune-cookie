#!/usr/bin/env node
// Run the loader and layout benchmark on the smallest round screen (360x360).
// The bench accepts screen size from the environment, so this wrapper works on
// Windows and Linux without a shell-specific inline env prefix.
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const result = spawnSync(process.execPath, ['--expose-gc', 'bench/load.mjs', '--quiet'], {
  cwd: root,
  env: { ...process.env, FORTUNE_WIDTH: '360', FORTUNE_HEIGHT: '360' },
  stdio: 'inherit',
})
if (result.error) {
  console.error('small round check FAILED: ' + result.error.message)
  process.exit(1)
}
if (result.status !== 0) process.exit(result.status || 1)
console.log('small round check ok: 360x360 round')
