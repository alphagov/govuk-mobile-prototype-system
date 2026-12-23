// A look draws the phone rougher (viewer/look.js, viewer/looks.css), and
// changes nothing else: every press and field works in each as without one.
// Moved here from the schema repo's tests, with the app. In a browser, each
// test opens a shared link, as someone sent it does, to a prototype whose
// designer has chosen the look. Choosing one is in
// tests/prototype-look.test.js, and in tests/look-page.test.js, in a browser.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, statSync } from 'node:fs'
import { LOOKS, createLook, frameStyles, lookClass, lookNamed } from '../viewer/look.js'
import { CHROME, launch } from '../tools/chrome.js'
import { FIREFOX, launch as launchFirefox } from '../tools/firefox.js'
import { needs, shown } from './helpers/browsers.js'
import { startPrototype } from './helpers/prototypes.js'
import { ROOT, removeStore, signIn, startServer, testStore } from './helpers/run.js'

const store = testStore()
let running
// A link to the GOV.UK app in each look, by its name, '' for the app's own.
const links = {}

before(async () => {
  running = await startServer({ STORE: store, NOTIFY_API_KEY: '', NOTIFY_TEMPLATE_ID: '' })
  const headers = { Origin: running.base, Cookie: await signIn(running, 'ada@dsit.gov.uk'), 'Content-Type': 'application/json' }
  for (const look of ['', ...Object.keys(LOOKS)]) {
    const id = startPrototype(store, 'ada@dsit.gov.uk', readFileSync(`${ROOT}templates/app.json`, 'utf8'))
    const { url } = await (await fetch(`${running.base}/build/${id}/invitations`, { method: 'POST', headers })).json()
    if (look) assert.equal((await fetch(`${running.base}/build/${id}/look`, { method: 'POST', headers, body: JSON.stringify({ look }) })).status, 200)
    links[look] = url
  }
})

after(() => {
  running.stop()
  removeStore(store)
})

/** Just enough of a page for the adapter: its root's classes, `sent` the ones the server sent it with. */
function fakeDocument(...sent) {
  const classes = new Set(sent)
  return {
    documentElement: { classList: { contains: name => classes.has(name), toggle: (name, on) => on ? classes.add(name) : classes.delete(name) } },
    classes: () => [...classes],
  }
}

test('the look is the one the server sent the page with, and the app\'s own if it sent none', () => {
  assert.equal(createLook(fakeDocument()).look(), undefined)
  assert.equal(createLook(fakeDocument('viewer--build')).look(), undefined)
  for (const look of Object.keys(LOOKS)) assert.equal(createLook(fakeDocument(lookClass(look))).look(), look)
})

test('drawing a look takes the place of the last, and one it doesn\'t know is the app\'s own', () => {
  const document = fakeDocument('viewer--build', lookClass('grayscale'))
  const look = createLook(document)
  look.draw('crayon')
  assert.deepEqual(document.classes(), ['viewer--build', 'viewer--look-crayon'])
  assert.equal(look.look(), 'crayon')
  for (const unknown of [null, 'sepia', 'GRAYSCALE', '', 'constructor', '__proto__', 'toString']) {
    look.draw('crayon')
    look.draw(unknown)
    assert.deepEqual(document.classes(), ['viewer--build'], unknown)
    assert.equal(look.look(), undefined, unknown)
    assert.equal(lookNamed(unknown), undefined, unknown)
  }
})

test('in a browser, each look is drawn on a shared link, with no control, whatever ?look= says, and pressing, typing and choosing work in it', needs('Chrome', CHROME), async () => {
  const { page, close } = await launch()
  // The screen's filter, the phone's around it, and the stage's, which fills
  // the window: a filter there is worked out over all of it, every frame.
  const filter = () => page.evaluate(`[document.getElementById('app'), document.getElementById('app').parentElement, document.querySelector('.viewer-stage')].map(element => getComputedStyle(element).filter).join(' / ')`)
  const shows = text => page.evaluate(`document.getElementById('app').textContent.includes(${JSON.stringify(text)})`)
  try {
    for (const [look, drawn] of [['', /^none \/ none \/ none$/], ['grayscale', /^grayscale\(1\) \/ none \/ none$/], ['crayon', /^none \/ saturate\(0\.8\) url\("?#viewer-crayon"?\) \/ none$/], ['sketch', /^none \/ grayscale\(1\) url\("?#viewer-crayon"?\) \/ none$/]]) {
      // A press goes to its screen.
      // Asked for another look, as links once could, it's no different.
      for (const asked of ['', '&look=grayscale', '&look=crayon']) {
        await shown(page, `${links[look]}${asked}`)
        assert.match(await filter(), drawn, `${look}${asked}`)
        assert.equal(await page.evaluate(`document.querySelector('.viewer-look, input[name="viewer-look"]')`), null)
      }
      await page.tap('Settings')
      assert.ok(await shows('Face ID'), `${look}: pressing Settings went nowhere`)

      // A field takes what's typed, and its screen's submit button goes on with it.
      await shown(page, `${links[look]}&screen=postcode`)
      await page.evaluate(`document.querySelector('#app input').focus()`)
      await page.send('Input.insertText', { text: 'RV1 2AB' })
      await page.tap('Confirm postcode')
      assert.ok(await shows('Your local council is'), `${look}: the postcode wasn't taken`)
    }
  } finally {
    await close()
  }
})

// The crayon look is handwritten, in a font from the viewer's own origin,
// with its licence beside it, as the Open Font License asks.
const FONT = `${ROOT}viewer/fonts/patrick-hand.woff2`

test('crayon\'s font is the viewer\'s own, with its licence beside it', () => {
  const css = readFileSync(`${ROOT}viewer/looks.css`, 'utf8')
  assert.match(css, /src: url\("fonts\/patrick-hand\.woff2"\) format\("woff2"\)/)
  assert.equal(readFileSync(FONT).subarray(0, 4).toString('latin1'), 'wOF2')
  assert.ok(statSync(FONT).size < 40 * 1024, 'the font has grown: cut it down to Latin')
  assert.match(readFileSync(`${ROOT}viewer/fonts/patrick-hand-OFL.txt`, 'utf8'), /SIL Open Font License, Version 1\.1/)
})

test('in a browser, crayon and sketch load their font and write in it, and no other look fetches it', needs('Chrome', CHROME), async () => {
  const { page, close } = await launch()
  const font = () => page.evaluate(`document.fonts.ready.then(() => ({
    status: [...document.fonts].find(face => face.family.replace(/"/g, '') === 'Patrick Hand')?.status,
    fetched: performance.getEntriesByType('resource').some(entry => entry.name.endsWith('/fonts/patrick-hand.woff2')),
    heading: getComputedStyle(document.querySelector('#app h1, #app h2')).fontFamily,
  }))`)
  try {
    for (const look of ['', 'grayscale']) {
      await shown(page, `${links[look]}&screen=postcode`)
      const { status, fetched, heading } = await font()
      assert.equal(status, 'unloaded', look)
      assert.equal(fetched, false, look)
      assert.doesNotMatch(heading, /Patrick Hand/, look)
    }
    for (const look of ['crayon', 'sketch']) {
      await shown(page, `${links[look]}&screen=postcode`)
      const { status, fetched, heading } = await font()
      assert.equal(status, 'loaded', look)
      assert.equal(fetched, true, look)
      assert.match(heading, /^"?Patrick Hand"?,/, look)
    }
  } finally {
    await close()
  }
})

/**
 * How colourful the middle of the element `selector` finds is, as drawn: the
 * mean of each pixel's chroma, its largest channel less its smallest, out of
 * 255. Grey is 0. Worked out by the browser, which can read a PNG.
 */
async function colourfulness(page, selector) {
  const { x, y, width, height } = await page.evaluate(`(() => {
    const { x, y, width, height } = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect()
    return { x: x + width / 4, y: y + height / 4, width: width / 2, height: height / 2 }
  })()`)
  const data = await page.capture({ x, y, width, height })
  return page.evaluate(`(async () => {
    const image = new Image()
    image.src = 'data:image/png;base64,${data}'
    await image.decode()
    const canvas = new OffscreenCanvas(image.width, image.height)
    const context = canvas.getContext('2d')
    context.drawImage(image, 0, 0)
    const pixels = context.getImageData(0, 0, image.width, image.height).data
    let chroma = 0
    for (let i = 0; i < pixels.length; i += 4) chroma += Math.max(pixels[i], pixels[i + 1], pixels[i + 2]) - Math.min(pixels[i], pixels[i + 1], pixels[i + 2])
    return chroma / (pixels.length / 4)
  })()`)
}

// Crayon is coloured pencil: the app's colours, a little softer, so GOV.UK
// is still recognisable. Grayscale and sketch have none. The postcode screen's green
// Confirm postcode button, as drawn in each, once it's enabled.
test('in a browser, crayon keeps the app\'s colours, and grayscale and sketch have none', needs('Chrome', CHROME), async () => {
  const { page, close } = await launch()
  try {
    const button = async look => {
      await shown(page, `${links[look]}&screen=postcode`)
      // Green once there's a postcode to confirm, and grey till then.
      await page.evaluate(`document.querySelector('#app input').focus()`)
      await page.send('Input.insertText', { text: 'RV1 2AB' })
      await page.settle()
      await page.evaluate(`document.activeElement.blur()`)
      return colourfulness(page, '#app button[type="submit"]')
    }
    const app = await button('')
    const crayon = await button('crayon')
    const grayscale = await button('grayscale')
    const sketch = await button('sketch')
    assert.ok(app > 60, `the app's own button has a chroma of only ${app}`)
    assert.ok(crayon > app * 0.6, `crayon's button has a chroma of ${crayon}, against the app's ${app}`)
    assert.ok(grayscale < 3, `grayscale's button has a chroma of ${grayscale}`)
    assert.ok(sketch < 3, `sketch's button has a chroma of ${sketch}`)
  } finally {
    await close()
  }
})

/**
 * The sharpest step in colour between neighbouring pixels in a band of the
 * page, as drawn: a plain background, or a soft shadow, steps by a few;
 * text, or the edge of anything drawn there, by far more. The page's own
 * coordinates, in CSS pixels.
 */
async function sharpest(page, { x, y, width, height }) {
  const data = await page.capture({ x, y, width, height })
  return page.evaluate(`(async () => {
    const image = new Image()
    image.src = 'data:image/png;base64,${data}'
    await image.decode()
    const canvas = new OffscreenCanvas(image.width, image.height)
    const context = canvas.getContext('2d')
    context.drawImage(image, 0, 0)
    const pixels = context.getImageData(0, 0, image.width, image.height).data
    let most = 0
    for (let row = 0; row < image.height; row++) {
      for (let column = 1; column < image.width; column++) {
        const here = (row * image.width + column) * 4
        for (let channel = 0; channel < 3; channel++) most = Math.max(most, Math.abs(pixels[here + channel] - pixels[here - 4 + channel]))
      }
    }
    return most
  })()`)
}

// The screen is the phone's, in every look: scrolled inside it, clipped to
// it, with the tab bar along its bottom. A filter around the phone, as
// crayon's is, mustn't let what's scrolled out of sight, such as Home's Give
// feedback, be drawn below it, as Firefox did with crayon's wobble in
// v0.5.0 and v0.5.1, at 1472×835, the window it was seen in. In each
// browser that's installed: they draw filters their own ways.
for (const [browser, path, start] of [['Chrome', CHROME, launch], ['Firefox', FIREFOX, launchFirefox]]) {
  test(`in ${browser}, in every look and both colour schemes, the screen stays inside the phone`, needs(browser, path), async () => {
    for (const [width, height] of [[1472, 835], [1000, 1000], [470, 830]]) {
      for (const scheme of ['light', 'dark']) {
        const { page, close } = await start({ width, height, scheme })
        try {
          for (const look of ['', ...Object.keys(LOOKS)]) {
            const where = `${look || 'no look'}, ${scheme}, ${width}×${height}`
            await shown(page, links[look])
            const { phone, tabs, clips } = await page.evaluate(`(() => {
              const box = element => { const { left, top, right, bottom } = element.getBoundingClientRect(); return { left, top, right, bottom } }
              const app = document.getElementById('app')
              return {
                phone: box(app),
                tabs: box(document.querySelector('govuk-app-tab-bar').firstElementChild),
                clips: [app, app.parentElement].map(element => getComputedStyle(element).clipPath),
              }
            })()`)
            // Wobbled, the screen is clipped by the viewer, as Firefox
            // clips nothing else inside an SVG filter. Headless Firefox
            // draws the filter as it should, so the pixels below can't
            // show that it's needed: this does.
            if (look === 'crayon' || look === 'sketch') {
              assert.match(clips[0], /^inset\(0(px)? round 48px\)$/, `${where}: the screen isn't clipped to the phone`)
            }
            assert.ok(phone.bottom <= height, `${where}: the screen runs past the window`)
            assert.ok(tabs.bottom <= phone.bottom && tabs.bottom > phone.bottom - 120, `${where}: the tab bar isn't along the bottom of the screen`)
            // Below the phone, past its bezel and wobble, is only the window.
            const below = { x: phone.left + 24, y: phone.bottom + 24, width: phone.right - phone.left - 48, height: Math.min(40, height - phone.bottom - 24) }
            if (below.height >= 8) assert.ok(await sharpest(page, below) < 40, `${where}: something is drawn below the phone`)
          }
        } finally {
          await close()
        }
      }
    }
  })
}

test('a custom component\'s frame is made grey in sketch, as no filter around it reaches it', () => {
  assert.deepEqual(frameStyles(undefined), [])
  assert.deepEqual(frameStyles('grayscale'), [])
  assert.deepEqual(frameStyles('crayon'), [])
  assert.deepEqual(frameStyles('sketch'), [':root { filter: grayscale(1) }'])
})

// Patrick Hand is drawn smaller than the app's font at the same size: its
// small letters are 89% as tall. Its @font-face draws it bigger, so crayon's
// text is the app's size. The height of an x, and of an H, in the postcode
// screen's paragraph's font, measured at 100px, so a browser that rounds to
// whole pixels can't hide the difference.
//
// The app's font is the phone's own, system-ui, which on Apple's devices is
// San Francisco: these are its heights, measured in Chrome on a Mac on 10
// December 2026. Where there's no San Francisco, as in CI, system-ui is
// another font, of other heights, so crayon is held to San Francisco's, which
// are what its size was set for, and Patrick Hand, the viewer's own font, is
// drawn the same everywhere. On a Mac, the test also checks the heights are
// still San Francisco's.
const APPLE = { x: 50.8, H: 70.5 }

test('in a browser, crayon\'s text is as big as the app\'s', needs('Chrome', CHROME), async () => {
  const { page, close } = await launch()
  try {
    const measure = async look => {
      await shown(page, `${links[look]}&screen=postcode`)
      return page.evaluate(`document.fonts.ready.then(() => {
        const paragraph = [...document.querySelectorAll('#app p')].find(p => p.textContent.includes('We only use'))
        const context = new OffscreenCanvas(1, 1).getContext('2d')
        context.font = '100px ' + getComputedStyle(paragraph).fontFamily
        return { x: context.measureText('x').actualBoundingBoxAscent, H: context.measureText('H').actualBoundingBoxAscent }
      })`)
    }
    if (process.platform === 'darwin') {
      const app = await measure('')
      assert.ok(Math.abs(app.x - APPLE.x) < 1 && Math.abs(app.H - APPLE.H) < 1, `the app's font, San Francisco, has an x ${app.x} and an H ${app.H} tall at 100px: change APPLE, and check crayon's size-adjust`)
    }
    const crayon = await measure('crayon')
    // Within half a pixel, and a pixel, at the paragraph's 17px.
    assert.ok(Math.abs(crayon.x - APPLE.x) < 3, `crayon's x is ${crayon.x}px tall at 100px, against the app's ${APPLE.x}px`)
    assert.ok(Math.abs(crayon.H - APPLE.H) < 6, `crayon's H is ${crayon.H}px tall at 100px, against the app's ${APPLE.H}px`)
  } finally {
    await close()
  }
})
