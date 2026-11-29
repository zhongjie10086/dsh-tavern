import { crc32, deflateRawSync } from 'node:zlib'

export function writeZip(entries, { maxBytes, oversize, compress = false }) {
  const local = [], central = []
  let offset = 0
  for (const entry of entries) {
    const name = Buffer.from(entry.path), data = Buffer.from(entry.content)
    const compressed = compress && data.length > 256 ? deflateRawSync(data,{level:3}) : null
    const stored = compressed && compressed.length < data.length ? compressed : data
    if (offset + stored.length > maxBytes) throw new Error(oversize)
    const crc = crc32(data)
    const header = Buffer.alloc(30)
    header.writeUInt32LE(0x04034b50); header.writeUInt16LE(20, 4); header.writeUInt16LE(0x800, 6)
    header.writeUInt16LE(0x21, 12) // Valid DOS date: 1980-01-01.
    header.writeUInt16LE(stored === data ? 0 : 8, 8); header.writeUInt32LE(crc, 14); header.writeUInt32LE(stored.length, 18); header.writeUInt32LE(data.length, 22); header.writeUInt16LE(name.length, 26)
    const directory = Buffer.alloc(46)
    directory.writeUInt32LE(0x02014b50); directory.writeUInt16LE(20, 4); header.copy(directory, 6, 4, 30); directory.writeUInt32LE(offset, 42)
    local.push(header, name, stored); central.push(directory, name)
    offset += header.length + name.length + stored.length
  }
  const directory = Buffer.concat(central), end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16)
  return Buffer.concat([...local, directory, end])
}
