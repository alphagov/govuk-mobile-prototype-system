// Draws the home screen icons as PNGs, from the same shapes as the viewer's
// icon.svg: a phone, outlined in white, on GOV.UK blue. A phone uses a PNG,
// as an iPhone won't put an SVG on its home screen.
//
//   npm run icons
//
// writes site/apple-touch-icon.png, which an iPhone asks for by that name,
// and site/icons/icon-192.png and icon-512.png, which a prototype's own
// manifest lists. tests/icons.test.js fails if they're not what this draws:
// their pixels, as each platform's zlib may compress them differently.
//
// Drawn with node:zlib alone: each pixel is sampled 4 by 4 times, to smooth
// the edges, and written as a PNG with no transparency. The background fills
// the square, and the phone sits inside the middle 80%, as a phone masks the
// corners to its own shape.
import { crc32, deflateSync } from 'node:zlib'
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const BLUE = [0x1d, 0x70, 0xb8]
const WHITE = [0xff, 0xff, 0xff]

/** Whether a point, in the SVG's 64 units, is inside a rounded rectangle. */
function inside(x, y, left, top, width, height, radius) {
  if (x < left || y < top || x > left + width || y > top + height) return false
  const dx = Math.max(left + radius - x, 0, x - (left + width - radius))
  const dy = Math.max(top + radius - y, 0, y - (top + height - radius))
  return dx * dx + dy * dy <= radius * radius
}

/** Whether a point, in the SVG's 64 units, is white. */
function white(x, y) {
  // The phone: a 4 wide outline, centred on 21, 10, 22 by 44, corners 5.
  const outline = inside(x, y, 19, 8, 26, 48, 7) && !inside(x, y, 23, 12, 18, 40, 3)
  // Its home bar: 28, 46, 8 by 3, corners 1.5.
  return outline || inside(x, y, 28, 46, 8, 3, 1.5)
}

/**
 * The icon's pixels, `size` square: each row a filter byte, 0, then red,
 * green and blue for each pixel, as a PNG holds them before compression.
 */
export function pixels(size) {
  const samples = 4
  const rows = []
  for (let row = 0; row < size; row++) {
    const line = Buffer.alloc(1 + size * 3)
    for (let column = 0; column < size; column++) {
      let covered = 0
      for (let sy = 0; sy < samples; sy++) {
        for (let sx = 0; sx < samples; sx++) {
          const x = ((column + (sx + 0.5) / samples) / size) * 64
          const y = ((row + (sy + 0.5) / samples) / size) * 64
          if (white(x, y)) covered++
        }
      }
      const share = covered / (samples * samples)
      for (let channel = 0; channel < 3; channel++) {
        line[1 + column * 3 + channel] = Math.round(BLUE[channel] + (WHITE[channel] - BLUE[channel]) * share)
      }
    }
    rows.push(line)
  }
  return Buffer.concat(rows)
}

/** The icon, `size` pixels square, as a PNG. */
export function icon(size) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0)
  header.writeUInt32BE(size, 4)
  header.set([8, 2, 0, 0, 0], 8) // 8 bits a channel, RGB, no interlacing
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels(size), { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

function chunk(type, data) {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const typed = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const check = Buffer.alloc(4)
  check.writeUInt32BE(crc32(typed))
  return Buffer.concat([length, typed, check])
}

/** Each icon, by where it's written, and its size. */
export const ICONS = {
  'site/apple-touch-icon.png': 180,
  'site/icons/icon-192.png': 192,
  'site/icons/icon-512.png': 512,
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = new URL('../', import.meta.url)
  for (const [file, size] of Object.entries(ICONS)) writeFileSync(new URL(file, root), icon(size))
}
