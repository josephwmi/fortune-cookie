// Minimal ZIP reader shared by the package checks: central directory -> local
// headers -> stored or deflated data. It reads the archives a zeus build writes
// and needs nothing but Node.
import zlib from 'node:zlib'

export function openZip(buf, label) {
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
