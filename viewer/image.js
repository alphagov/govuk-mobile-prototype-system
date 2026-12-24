/**
 * What an image in the chat on the Build page may be: which kinds, how many,
 * how many bytes, and how many pixels, and what one that size costs the model
 * to look at, in tokens.
 *
 * One copy, for both sides: the page makes an image to fit
 * (add-images.js), and the server refuses one that doesn't
 * (src/domain/image.js).
 *
 * The numbers are Anthropic's, for the models that see most, which Claude
 * Sonnet 5.5 is one of. A bigger image is made this size before the model
 * looks at it, so more pixels would only be slower:
 * https://platform.claude.com/docs/en/build-with-claude/vision
 *
 * Pure.
 */

/** The kinds of image there may be. */
export const IMAGE_TYPES = ['image/png', 'image/jpeg']

/** The most images in one message. */
export const MAX_IMAGES = 3

/** The most an image may be, in bytes. Bedrock takes up to 3.75MB, but only 20MB in a request, which has every image in the conversation so far. */
export const MAX_IMAGE_BYTES = 1_000_000

/** The longest either side may be, in pixels. */
export const MAX_EDGE = 2576

/** The shortest either side may be: one of the squares the model looks at, below. */
export const MIN_EDGE = 28

/** The most tokens an image may cost: one for each square of 28 pixels, or part of one. */
export const MAX_IMAGE_TOKENS = 4784
const SQUARE = 28

/** How many tokens an image this size costs the model to look at. */
export function visualTokens(width, height) {
  return Math.ceil(width / SQUARE) * Math.ceil(height / SQUARE)
}

/** Whether an image this size is no bigger than the model uses. */
export function fits(width, height) {
  return Math.max(width, height) <= MAX_EDGE && visualTokens(width, height) <= MAX_IMAGE_TOKENS
}

/** The size to make an image this size: the same shape, no bigger than it is, or than the model uses. */
export function fitted(width, height) {
  let scale = Math.min(1, MAX_EDGE / Math.max(width, height), Math.sqrt(MAX_IMAGE_TOKENS * SQUARE ** 2 / (width * height)))
  for (;;) {
    const size = { width: Math.max(1, Math.floor(width * scale)), height: Math.max(1, Math.floor(height * scale)) }
    if (fits(size.width, size.height)) return size
    // Parts of a square count as whole ones, so it can take a little less.
    scale *= 0.99
  }
}
