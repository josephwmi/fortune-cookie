#!/usr/bin/env node
// Point the README download link at a release asset.
//
//   node scripts/update-readme.mjs --tag v1.2.0 --name <asset> --size <bytes>
//   node scripts/update-readme.mjs --from-release [--tag v1.2.0]
//   node scripts/update-readme.mjs --check --tag v1.2.0 --name <asset> --size <bytes>
//
// Every publish builds a package with a new timestamp in its name, so the link
// and the size in README.md go stale on every release. --from-release reads the
// single .zab asset of the release (needs GITHUB_TOKEN or GH_TOKEN), while
// publish-release.sh passes the name, size and tag it just verified.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const readmePath = path.join(root, 'README.md')
const DEFAULT_REPO = 'josephwmi/fortune-cookie'

function fail(message) {
  console.error('readme check FAILED: ' + message)
  process.exit(1)
}

const args = process.argv.slice(2)
let tag = ''
let name = ''
let size = 0
let repo = DEFAULT_REPO
let fromRelease = false
let checkOnly = false

for (let i = 0; i < args.length; i++) {
  const arg = args[i]
  if (arg === '--tag') tag = args[++i] || ''
  else if (arg === '--name') name = args[++i] || ''
  else if (arg === '--size') size = Number(args[++i] || 0)
  else if (arg === '--repo') repo = args[++i] || ''
  else if (arg === '--from-release') fromRelease = true
  else if (arg === '--check') checkOnly = true
  else if (arg === '-h' || arg === '--help') {
    console.log('usage: node scripts/update-readme.mjs [--tag t] [--name n] [--size bytes] [--repo owner/repo] [--from-release] [--check]')
    process.exit(0)
  } else {
    fail('unknown option: ' + arg)
  }
}

const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || ''

async function releaseAsset() {
  if (!token) fail('--from-release needs GITHUB_TOKEN or GH_TOKEN')
  const base = 'https://api.github.com/repos/' + repo + '/releases/'
  const releaseUrl = tag ? base + 'tags/' + tag : base + 'latest'
  const response = await fetch(releaseUrl, {
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: 'Bearer ' + token,
      'X-GitHub-Api-Version': '2022-11-28',
    },
  })
  if (!response.ok) fail('reading the release failed (HTTP ' + response.status + ')')
  const release = await response.json()
  if (!tag) tag = release.tag_name
  const zab = (release.assets || []).filter((asset) => /\.zab$/i.test(asset.name))
  if (zab.length !== 1) fail('release ' + tag + ' has ' + zab.length + ' .zab assets, expected 1')
  return zab[0]
}

async function main() {
  if (fromRelease || !name) {
    const asset = await releaseAsset()
    name = asset.name
    size = asset.size
  }
  if (!tag) fail('no tag given and the release has none')
  if (!name) fail('no asset name given')
  if (!size) fail('no asset size given')

  const links = {
    release: 'https://github.com/' + repo + '/releases/tag/' + tag,
    package: 'https://github.com/' + repo + '/releases/download/' + tag + '/' + name,
  }
  const megabytes = (size / (1024 * 1024)).toFixed(1) + ' MB'

  const text = fs.readFileSync(readmePath, 'utf8')
  let updated = text
  updated = updated.replace(/\[release\]: https:\/\/github\.com\/[^\s]+/, '[release]: ' + links.release)
  updated = updated.replace(/\[v\d+(?:\.\d+)* release\]\[release\]/, '[' + tag + ' release][release]')
  updated = updated.replace(/\[package\]: https:\/\/github\.com\/[^\s]+/, '[package]: ' + links.package)
  updated = updated.replace(/\[[^\]]+\]\[package\]/, '[**' + name + '**][package]')
  updated = updated.replace(/\(\d+(?:\.\d+)? MB\)/, '(' + megabytes + ')')

  if (checkOnly) {
    if (updated !== text) {
      const line = updated
        .split('\n')
        .find((candidate, index) => candidate !== text.split('\n')[index]) || ''
      fail('README.md does not point at ' + tag + '/' + name + ' - update: ' + line.trim())
    }
    console.log('readme check ok: ' + tag + '/' + name + ' (' + megabytes + ')')
    return
  }

  if (updated === text) {
    console.log('readme ok: already points at ' + tag + '/' + name + ' (' + megabytes + ')')
    return
  }

  fs.writeFileSync(readmePath, updated)
  console.log('readme updated: ' + links.package + ' (' + megabytes + ')')
}

main().catch((error) => fail(error && error.message ? error.message : String(error)))
