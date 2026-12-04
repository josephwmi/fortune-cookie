#!/usr/bin/env node
// Verify that the app icon inside a built .zab is a real PNG.
//
//   node scripts/check-icon.mjs            check the newest dist/*.zab
//   node scripts/check-icon.mjs <pkg.zab>  check one package
//
// zeus converts every PNG into a palettised TGA unless it is built with
// --png2vg false. The watch's app list and the simulator cannot decode that,
// so the app installs without an icon and the device log repeats
// "Resource load failed: .../assets/icon.png". Building through
// scripts/build.sh keeps the flag, and this check makes sure a renamed flag or
// a zeus update cannot quietly reintroduce the iconless package.
//
// The .zab holds per-device .zpk files, each with a device.zip, and the icon
// lives at the path app.json names (assets/<app.icon>) inside it. The source
// and packaged bytes must be PNGs, square, large enough for a launcher icon,
// and circular with a transparent area outside the circle. The archives
// are read here directly (stored/deflated entries only) so the check needs
// nothing but Node.
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { fileURLToPath } from 'node:url'

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

// The launcher reads the icon at app.json's app.icon inside the package's
// assets directory, so the check follows that path rather than a hardcoded one.
let iconPath = 'assets/icon.png'
let sourceIconPath = path.join(root, 'assets/watch/icon.png')
try {
  const app = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8'))
  const configured = app && app.app && app.app.icon
  if (typeof configured === 'string' && configured) {
    iconPath = 'assets/' + configured
    sourceIconPath = path.join(root, 'assets/watch', configured)
    if (!fs.existsSync(sourceIconPath)) sourceIconPath = path.join(root, 'assets', configured)
  }
} catch (error) {
  console.error('icon check FAILED: cannot read app.json for app.icon - ' + (error && error.message ? error.message : error))
  process.exit(1)
}

function fail(message) {
  console.error('icon check FAILED: ' + message)
  process.exit(1)
}

// Minimal ZIP reader: central directory -> local headers -> stored/inflated data.
function openZip(buf, label) {
  let eocd = -1
  const floor = Math.max(0, buf.length - 66000)
  for (let i = buf.length - 22; i >= floor; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new Error(label + ' is not a zip archive')

  const entries = new Map()
  const count = buf.readUInt16LE(eocd + 10)
  let offset = buf.readUInt32LE(eocd + 16)
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(offset) !== 0x02014b50) throw new Error(label + ' has a corrupt central directory')
    const method = buf.readUInt16LE(offset + 10)
    const compressedSize = buf.readUInt32LE(offset + 20)
    const nameLength = buf.readUInt16LE(offset + 28)
    const extraLength = buf.readUInt16LE(offset + 30)
    const commentLength = buf.readUInt16LE(offset + 32)
    const localOffset = buf.readUInt32LE(offset + 42)
    const name = buf.toString('utf8', offset + 46, offset + 46 + nameLength)
    entries.set(name, { method, compressedSize, localOffset })
    offset += 46 + nameLength + extraLength + commentLength
  }

  return {
    names: Array.from(entries.keys()),
    read(name) {
      const entry = entries.get(name)
      if (!entry) return null
      if (buf.readUInt32LE(entry.localOffset) !== 0x04034b50) {
        throw new Error(label + ' has a corrupt local header for ' + name)
      }
      const nameLength = buf.readUInt16LE(entry.localOffset + 26)
      const extraLength = buf.readUInt16LE(entry.localOffset + 28)
      const start = entry.localOffset + 30 + nameLength + extraLength
      const data = buf.subarray(start, start + entry.compressedSize)
      if (entry.method === 0) return Buffer.from(data)
      if (entry.method === 8) return zlib.inflateRawSync(data)
      throw new Error('unsupported compression method ' + entry.method + ' for ' + name + ' in ' + label)
    },
  }
}

function newestPackage() {
  const dist = path.join(root, 'dist')
  if (!fs.existsSync(dist)) fail('no dist/ directory - build the package first')
  const packages = fs
    .readdirSync(dist)
    .filter((name) => name.endsWith('.zab'))
    .map((name) => {
      const file = path.join(dist, name)
      return { file, mtime: fs.statSync(file).mtimeMs }
    })
    .sort((a, b) => b.mtime - a.mtime)
  if (packages.length === 0) fail('no dist/*.zab package - build the package first')
  return packages[0].file
}

const ICON_SIZE = 240

// Minimal PNG reader for the 8-bit RGBA icons this project ships. The store
// rejects an icon with an opaque square behind the circle, so the check needs
// the alpha channel; keeping it here avoids adding an image library to the
// build. Everything below the signature is IHDR, IDAT and IEND only.
function decodePng(buf, label) {
  if (buf.length < 33) throw new Error(label + ' is too small to be a PNG')
  if (!buf.subarray(0, 8).equals(PNG_SIGNATURE)) throw new Error(label + ' is not a PNG')

  let offset = 8
  let width = 0
  let height = 0
  let bitDepth = 0
  let colorType = 0
  let interlace = 0
  const idat = []

  while (offset + 8 <= buf.length) {
    const length = buf.readUInt32BE(offset)
    if (offset + 12 + length > buf.length) throw new Error(label + ' has a truncated PNG chunk')
    const type = buf.toString('ascii', offset + 4, offset + 8)
    const data = buf.subarray(offset + 8, offset + 8 + length)
    if (type === 'IHDR') {
      if (length !== 13) throw new Error(label + ' has a bad PNG header')
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      bitDepth = data[8]
      colorType = data[9]
      interlace = data[12]
    } else if (type === 'IDAT') {
      idat.push(data)
    } else if (type === 'IEND') {
      break
    }
    offset += 12 + length
  }

  if (bitDepth !== 8 || colorType !== 6 || interlace !== 0) {
    throw new Error(
      label +
        ' is not an 8-bit RGBA PNG (bit depth ' +
        bitDepth +
        ', colour type ' +
        colorType +
        ', interlace ' +
        interlace +
        ')'
    )
  }
  if (width < 1 || height < 1 || idat.length === 0) throw new Error(label + ' has no pixels')

  const raw = zlib.inflateSync(Buffer.concat(idat))
  const stride = width * 4
  if (raw.length < (stride + 1) * height) throw new Error(label + ' has truncated pixel data')

  const pixels = Buffer.alloc(stride * height)
  const previous = Buffer.alloc(stride)
  let position = 0
  for (let y = 0; y < height; y++) {
    const filter = raw[position]
    const row = raw.subarray(position + 1, position + 1 + stride)
    position += stride + 1
    const out = pixels.subarray(y * stride, (y + 1) * stride)
    for (let x = 0; x < stride; x++) {
      const left = x >= 4 ? out[x - 4] : 0
      const above = previous[x]
      const aboveLeft = x >= 4 ? previous[x - 4] : 0
      let value = row[x]
      if (filter === 1) value = (value + left) & 0xff
      else if (filter === 2) value = (value + above) & 0xff
      else if (filter === 3) value = (value + Math.floor((left + above) / 2)) & 0xff
      else if (filter === 4) {
        const p = left + above - aboveLeft
        const pa = Math.abs(p - left)
        const pb = Math.abs(p - above)
        const pc = Math.abs(p - aboveLeft)
        value = (value + (pa <= pb && pa <= pc ? left : pb <= pc ? above : aboveLeft)) & 0xff
      } else if (filter !== 0) {
        throw new Error(label + ' uses unknown PNG filter ' + filter)
      }
      out[x] = value
    }
    out.copy(previous)
  }

  return {
    width,
    height,
    alphaAt(x, y) {
      return pixels[(y * width + x) * 4 + 3]
    },
  }
}

// The store wants a circle with a transparent square around it. Every opaque
// pixel therefore has to lie inside the inscribed circle, and the four corners
// (the usual place a square background shows through) have to be transparent.
function inspectCircularIcon(icon, label, exactSize) {
  const problems = []
  if (icon.width !== icon.height) problems.push(label + ' is ' + icon.width + 'x' + icon.height + ' (expected a square icon)')
  if (exactSize && icon.width !== exactSize) {
    problems.push(label + ' is ' + icon.width + 'x' + icon.height + ' (expected ' + exactSize + 'x' + exactSize + ')')
  }
  if (!exactSize && (icon.width < 80 || icon.width > 512)) {
    problems.push(label + ' is ' + icon.width + 'x' + icon.height + ' (expected a square launcher icon)')
  }
  if (problems.length > 0) return problems

  const radius2 = (icon.width / 2) ** 2
  let opaqueOutside = 0
  for (let y = 0; y < icon.height; y++) {
    for (let x = 0; x < icon.width; x++) {
      if (icon.alphaAt(x, y) <= 8) continue
      const dx = x + 0.5 - icon.width / 2
      const dy = y + 0.5 - icon.height / 2
      if (dx * dx + dy * dy > radius2) opaqueOutside += 1
    }
  }
  if (opaqueOutside > 0) problems.push(label + ' has ' + opaqueOutside + ' opaque pixel(s) outside the circle')

  const corners = [
    [0, 0],
    [icon.width - 1, 0],
    [0, icon.height - 1],
    [icon.width - 1, icon.height - 1],
  ]
  if (corners.some(([x, y]) => icon.alphaAt(x, y) > 8)) {
    problems.push(label + ' has an opaque corner (expected transparent corners)')
  }
  if (icon.alphaAt(Math.floor(icon.width / 2), Math.floor(icon.height / 2)) < 240) {
    problems.push(label + ' is transparent in the centre')
  }
  return problems
}

const sourceLabel = path.relative(root, sourceIconPath)
if (!fs.existsSync(sourceIconPath)) fail('source icon is missing: ' + sourceLabel)
let sourceIcon
let sourceProblems
let sourceError = null
try {
  sourceIcon = decodePng(fs.readFileSync(sourceIconPath), sourceLabel)
  sourceProblems = inspectCircularIcon(sourceIcon, sourceLabel, ICON_SIZE)
} catch (error) {
  sourceError = error && error.message ? error.message : String(error)
}
if (sourceError) fail(sourceError)
if (sourceProblems.length > 0) {
  fail(sourceProblems.join('\n  ') + '\n  rebuild the source icon as a ' + ICON_SIZE + 'x' + ICON_SIZE + ' circle with transparent corners')
}

const packagePath = process.argv[2] ? path.resolve(process.argv[2]) : newestPackage()
if (!fs.existsSync(packagePath)) fail('no such package: ' + packagePath)

const zab = openZip(fs.readFileSync(packagePath), path.basename(packagePath))
const zpks = zab.names.filter((name) => name.endsWith('.zpk'))
if (zpks.length === 0) fail(path.basename(packagePath) + ' contains no .zpk packages')

let checked = 0
const problems = []
for (const zpkName of zpks) {
  const zpk = openZip(zab.read(zpkName), zpkName)
  const deviceZipName = zpk.names.find((name) => name === 'device.zip')
  if (!deviceZipName) {
    problems.push(zpkName + ': no device.zip')
    continue
  }
  const device = openZip(zpk.read(deviceZipName), zpkName + '/device.zip')
  const icon = device.read(iconPath)
  if (!icon) {
    problems.push(zpkName + ': ' + iconPath + ' is missing')
    continue
  }
  let packagedIcon
  try {
    packagedIcon = decodePng(icon, zpkName + ': ' + iconPath)
  } catch (error) {
    problems.push(error.message)
    continue
  }
  // The build scales the source icon per device: 80x80 on the small screens
  // and 124x124 on the large ones. The circle and its transparent corners
  // have to survive that scaling in every package.
  const shapeProblems = inspectCircularIcon(packagedIcon, zpkName + ': ' + iconPath, null)
  if (shapeProblems.length > 0) {
    problems.push(...shapeProblems)
    continue
  }
  checked += 1
}

if (problems.length > 0) {
  for (const problem of problems.slice(0, 5)) console.error('  ' + problem)
  if (problems.length > 5) console.error('  ... and ' + (problems.length - 5) + ' more')
  fail(
    path.basename(packagePath) +
      ' ships ' +
      problems.length +
      ' package(s) without a usable PNG icon. Rebuild with scripts/build.sh, which runs zeus build --png2vg false.'
  )
}

console.log(
  'icon check ok: ' +
    checked +
    '/' +
    zpks.length +
    ' device packages in ' +
    path.basename(packagePath) +
    ' carry a circular PNG icon with transparent corners'
)
