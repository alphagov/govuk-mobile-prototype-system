/**
 * Serves the files in one directory, and nothing outside it.
 *
 * A request's path is treated as untrusted. It's refused, as not found, if it
 * can't be decoded, has a NUL in it, climbs out of the directory, names a file
 * or directory beginning with a dot, is of a kind not in `TYPES`, or leads by a
 * link to somewhere outside the directory.
 */
import { readFile, realpath, stat } from 'node:fs/promises'
import { extname, join, sep } from 'node:path'

/** The kinds of file served, by extension. Anything else isn't. */
export const TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.jpg': 'image/jpeg',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.xml': 'application/xml; charset=utf-8',
}

const NOT_FOUND = { status: 404, headers: { 'Content-Type': TYPES['.txt'] }, body: 'Not found\n' }

/** A handler that answers a request with a file from `root`. */
export async function staticFiles(root) {
  const base = await realpath(root)

  return async function handle(request) {
    if (request.method !== 'GET' && request.method !== 'HEAD') return { status: 405, headers: { Allow: 'GET, HEAD' } }
    const { pathname } = new URL(request.url, 'http://localhost')
    const parts = segments(pathname)
    if (!parts) return NOT_FOUND

    const path = join(base, ...parts)
    const found = await kind(path)
    if (found === 'directory') {
      if (!pathname.endsWith('/')) return { status: 301, headers: { Location: `${pathname}/` } }
      return file(base, join(path, 'index.html'))
    }
    if (found === 'file') return file(base, path)
    return NOT_FOUND
  }
}

/** A path's decoded segments, or undefined if it's one we refuse. */
function segments(pathname) {
  let parts
  try {
    parts = pathname.split('/').filter(part => part !== '').map(decodeURIComponent)
  } catch {
    return undefined
  }
  const refused = part => part.startsWith('.') || part.includes('\0') || part.includes('/') || part.includes('\\')
  return parts.some(refused) ? undefined : parts
}

async function kind(path) {
  try {
    const found = await stat(path)
    return found.isDirectory() ? 'directory' : found.isFile() ? 'file' : undefined
  } catch {
    return undefined
  }
}

/** The file at `path`, if it's of a kind served and really inside `base`. */
async function file(base, path) {
  const type = TYPES[extname(path)]
  if (!type) return NOT_FOUND
  let real
  try {
    real = await realpath(path)
  } catch {
    return NOT_FOUND
  }
  if (!real.startsWith(base + sep)) return NOT_FOUND
  return { status: 200, headers: { 'Content-Type': type }, body: await readFile(real) }
}
