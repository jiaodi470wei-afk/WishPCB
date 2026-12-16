import { crc32 } from 'node:zlib'

// Small UTF-8 ZIP archives, stored without compression. No shell or platform tool needed.
export function archive(files) {
  const chunks = [], entries = []
  let offset = 0, size = 0
  for (const [path, data] of Object.entries(files)) {
    const name = Buffer.from(path)
    const hdr = Buffer.alloc(30)
    hdr.writeUInt32LE(0x04034b50)
    hdr.writeUInt16LE(20, 4)
    hdr.writeUInt16LE(0x800, 6)
    hdr.writeUInt16LE(33, 12) // DOS epoch
    hdr.writeUInt32LE(crc32(data), 14)
    hdr.writeUInt32LE(data.length, 18)
    hdr.writeUInt32LE(data.length, 22)
    hdr.writeUInt16LE(name.length, 26)
    const entry = Buffer.alloc(46)
    entry.writeUInt32LE(0x02014b50)
    entry.writeUInt16LE(20, 4)
    hdr.copy(entry, 6, 4)
    entry.writeUInt32LE(offset, 42)
    chunks.push(hdr, name, data)
    entries.push(entry, name)
    size += entry.length + name.length
    offset += hdr.length + name.length + data.length
  }
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50)
  end.writeUInt16LE(entries.length/2, 8)
  end.writeUInt16LE(entries.length/2, 10)
  end.writeUInt32LE(size, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...chunks, ...entries, end])
}
