// Synthetic images for tests, made here, of nothing. No image of anyone, or
// of anything real, is ever used.
import { crc32, deflateSync } from 'node:zlib'
import { randomBytes } from 'node:crypto'

const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
  const [length, check] = [Buffer.alloc(4), Buffer.alloc(4)]
  length.writeUInt32BE(data.length)
  check.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, check])
}

/** A PNG, one flat grey, which any program can open. `noise` is how many random bytes to put in it, in a chunk that programs ignore, to make it bigger. */
export function png(width = 280, height = 560, { noise = 0 } = {}) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  // Eight bits a pixel, grey.
  header.set([8, 0, 0, 0, 0], 8)
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    ...(noise > 0 ? [chunk('teSt', randomBytes(noise))] : []),
    chunk('IDAT', deflateSync(Buffer.alloc((width + 1) * height, 0x7f).map((byte, index) => index % (width + 1) === 0 ? 0 : byte))),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

/** The parts of a JPEG that say what it is and how big, around nothing: enough for what reads those, though no picture. */
export function jpeg(width = 280, height = 560) {
  const size = [height >> 8, height & 255, width >> 8, width & 255]
  return Buffer.from([
    0xff, 0xd8,
    0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0,
    0xff, 0xc0, 0, 11, 8, ...size, 1, 1, 0x11, 0,
    0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0, 0x55,
    0xff, 0xd9,
  ])
}
