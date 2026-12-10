// A look draws the phone rougher (src/adapters/look.js, viewer/looks.css),
// and changes nothing else: only when it's asked for, and never one it
// doesn't know, and every press and field works in each as without one.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { LOOKS, createLook, frameStyles, lookNamed } from '../src/adapters/look.js'
import { CHROME, launch } from '../tools/chrome.js'
import { FIREFOX, launch as launchFirefox } from '../tools/firefox.js'
import { viewerServer } from '../tools/serve.js'

/** Just enough of a page for the adapter: its root's classes, and the elements it makes. */
function fakeDocument() {
  const classes = new Set()
  const element = () => {
    const listeners = {}
    return {
      children: [],
      append(...nodes) { this.children.push(...nodes) },
      setAttribute() {},
      addEventListener: (type, listener) => { listeners[type] = listener },
      fire: type => listeners[type]?.(),
    }
  }
  const body = element()
  return {
    documentElement: { classList: { toggle: (name, on) => on ? classes.add(name) : classes.delete(name) } },
    body,
    createElement: element,
    classes: () => [...classes],
    inputs: () => body.children[0].children.slice(1).map(label => label.children[0]),
  }
}

test('with no look asked for, the phone is drawn as it is', () => {
  const document = fakeDocument()
  createLook(document, { look: undefined })
  assert.deepEqual(document.classes(), [])
  assert.deepEqual(document.inputs().map(input => input.checked), [true, false, false, false])
})

test('a look asked for is drawn', () => {
  for (const look of Object.keys(LOOKS)) {
    const document = fakeDocument()
    assert.equal(createLook(document, { look }).look(), look)
    assert.deepEqual(document.classes(), [`viewer--look-${look}`])
  }
})

test('a look it doesn\'t know is no look', () => {
  for (const look of ['sepia', 'GRAYSCALE', '', 'constructor', '__proto__', 'toString']) {
    const document = fakeDocument()
    assert.equal(createLook(document, { look }).look(), undefined, look)
    assert.deepEqual(document.classes(), [], look)
    assert.equal(lookNamed(look), undefined, look)
  }
})

test('choosing a look draws it, and remembers it, so a link can share it', () => {
  const document = fakeDocument()
  const remembered = []
  createLook(document, { look: 'grayscale', remember: look => remembered.push(look) })
  const [app, , crayon] = document.inputs()
  crayon.checked = true
  crayon.fire('change')
  assert.deepEqual(document.classes(), ['viewer--look-crayon'])
  app.checked = true
  app.fire('change')
  assert.deepEqual(document.classes(), [])
  assert.deepEqual(remembered, ['crayon', undefined])
})

test('in a browser, each look is drawn only when asked for, and pressing, typing and choosing work in it', { skip: !existsSync(CHROME) && 'Chrome isn\'t installed' }, async () => {
  const server = viewerServer()
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const viewer = `http://127.0.0.1:${server.address().port}/viewer/`
  const { page, close } = await launch()
  // The screen's filter, the phone's around it, and the stage's, which fills
  // the window: a filter there is worked out over all of it, every frame.
  const filter = () => page.evaluate(`[document.getElementById('app'), document.getElementById('app').parentElement, document.querySelector('.viewer-stage')].map(element => getComputedStyle(element).filter).join(' / ')`)
  const shows = text => page.evaluate(`document.getElementById('app').textContent.includes(${JSON.stringify(text)})`)
  try {
    for (const [look, drawn] of [['', /^none \/ none \/ none$/], ['sepia', /^none \/ none \/ none$/], ['grayscale', /^grayscale\(1\) \/ none \/ none$/], ['crayon', /^none \/ saturate\(0\.8\) url\("?#viewer-crayon"?\) \/ none$/], ['sketch', /^none \/ grayscale\(1\) url\("?#viewer-crayon"?\) \/ none$/]]) {
      // A press goes to its screen.
      await page.open(`${viewer}?prototype=app${look ? `&look=${look}` : ''}`)
      assert.match(await filter(), drawn, look)
      await page.tap('Settings')
      assert.ok(await shows('Face ID'), `${look}: pressing Settings went nowhere`)

      // A field takes what's typed, and its screen's submit button goes on with it.
      await page.open(`${viewer}?prototype=app&screen=postcode${look ? `&look=${look}` : ''}`)
      await page.evaluate(`document.querySelector('#app input').focus()`)
      await page.send('Input.insertText', { text: 'RV1 2AB' })
      await page.tap('Confirm postcode')
      assert.ok(await shows('Your local council is'), `${look}: the postcode wasn't taken`)
    }

    // Chosen in the viewer, a look is drawn at once, without drawing the screen again.
    await page.open(`${viewer}?prototype=app&screen=postcode`)
    await page.evaluate(`document.querySelector('#app input').focus()`)
    await page.send('Input.insertText', { text: 'RV1' })
    // Clicked, as a person would, on its label.
    const box = await page.evaluate(`(() => {
      const label = [...document.querySelectorAll('.viewer-look__option')].find(label => label.textContent === 'Crayon')
      const { x, y, width, height } = label.getBoundingClientRect()
      return { x: x + width / 2, y: y + height / 2 }
    })()`)
    for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, ...box, button: 'left', clickCount: 1 })
    await page.settle()
    assert.match(await filter(), /url/)
    assert.equal(await page.evaluate(`document.querySelector('#app input').value`), 'RV1')
    assert.match(await page.evaluate('location.search'), /[?&]look=crayon(&|$)/)
  } finally {
    await close()
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections() })
  }
})

// The crayon look is handwritten, in a font from the viewer's own origin,
// with its licence beside it, as the Open Font License asks.
const FONT = 'viewer/fonts/patrick-hand.woff2'

test('crayon\'s font is the viewer\'s own, with its licence beside it', () => {
  const css = readFileSync('viewer/looks.css', 'utf8')
  assert.match(css, /src: url\("fonts\/patrick-hand\.woff2"\) format\("woff2"\)/)
  assert.equal(readFileSync(FONT).subarray(0, 4).toString('latin1'), 'wOF2')
  assert.ok(statSync(FONT).size < 40 * 1024, 'the font has grown: cut it down to Latin')
  assert.match(readFileSync('viewer/fonts/patrick-hand-OFL.txt', 'utf8'), /SIL Open Font License, Version 1\.1/)
})

test('in a browser, crayon and sketch load their font and write in it, and no other look fetches it', { skip: !existsSync(CHROME) && 'Chrome isn\'t installed' }, async () => {
  const server = viewerServer()
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const viewer = `http://127.0.0.1:${server.address().port}/viewer/`
  const { page, close } = await launch()
  const font = () => page.evaluate(`document.fonts.ready.then(() => ({
    status: [...document.fonts].find(face => face.family.replace(/"/g, '') === 'Patrick Hand')?.status,
    fetched: performance.getEntriesByType('resource').some(entry => entry.name.endsWith('/fonts/patrick-hand.woff2')),
    heading: getComputedStyle(document.querySelector('#app h1, #app h2')).fontFamily,
  }))`)
  try {
    for (const look of ['', 'grayscale']) {
      await page.open(`${viewer}?prototype=app&screen=postcode${look ? `&look=${look}` : ''}`)
      const { status, fetched, heading } = await font()
      assert.equal(status, 'unloaded', look)
      assert.equal(fetched, false, look)
      assert.doesNotMatch(heading, /Patrick Hand/, look)
    }
    for (const look of ['crayon', 'sketch']) {
      await page.open(`${viewer}?prototype=app&screen=postcode&look=${look}`)
      const { status, fetched, heading } = await font()
      assert.equal(status, 'loaded', look)
      assert.equal(fetched, true, look)
      assert.match(heading, /^"?Patrick Hand"?,/, look)
    }
  } finally {
    await close()
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections() })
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
test('in a browser, crayon keeps the app\'s colours, and grayscale and sketch have none', { skip: !existsSync(CHROME) && 'Chrome isn\'t installed' }, async () => {
  const server = viewerServer()
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const viewer = `http://127.0.0.1:${server.address().port}/viewer/`
  const { page, close } = await launch()
  try {
    const button = async look => {
      await page.open(`${viewer}?prototype=app&screen=postcode${look ? `&look=${look}` : ''}`)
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
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections() })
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
  test(`in ${browser}, in every look and both colour schemes, the screen stays inside the phone`, { skip: !existsSync(path) && `${browser} isn't installed` }, async () => {
    const server = viewerServer()
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const viewer = `http://127.0.0.1:${server.address().port}/viewer/`
    try {
      for (const [width, height] of [[1472, 835], [1000, 1000], [470, 830]]) {
        for (const scheme of ['light', 'dark']) {
          const { page, close } = await start({ width, height, scheme })
          try {
            for (const look of ['', ...Object.keys(LOOKS)]) {
              const where = `${look || 'no look'}, ${scheme}, ${width}×${height}`
              await page.open(`${viewer}?prototype=app${look ? `&look=${look}` : ''}`)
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
    } finally {
      await new Promise(resolve => { server.close(resolve); server.closeAllConnections() })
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
// screen's paragraph, in each.
test('in a browser, crayon\'s text is as big as the app\'s', { skip: !existsSync(CHROME) && 'Chrome isn\'t installed' }, async () => {
  const server = viewerServer()
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const viewer = `http://127.0.0.1:${server.address().port}/viewer/`
  const { page, close } = await launch()
  try {
    const measure = async look => {
      await page.open(`${viewer}?prototype=app&screen=postcode${look ? `&look=${look}` : ''}`)
      return page.evaluate(`document.fonts.ready.then(() => {
        const paragraph = [...document.querySelectorAll('#app p')].find(p => p.textContent.includes('We only use'))
        const context = new OffscreenCanvas(1, 1).getContext('2d')
        context.font = getComputedStyle(paragraph).font
        return { x: context.measureText('x').actualBoundingBoxAscent, H: context.measureText('H').actualBoundingBoxAscent }
      })`)
    }
    const app = await measure('')
    const crayon = await measure('crayon')
    assert.ok(app.x > 8, `the app's x is only ${app.x}px tall`)
    assert.ok(Math.abs(crayon.x - app.x) < 0.5, `crayon's x is ${crayon.x}px tall, against the app's ${app.x}px`)
    assert.ok(Math.abs(crayon.H - app.H) < 1, `crayon's H is ${crayon.H}px tall, against the app's ${app.H}px`)
  } finally {
    await close()
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections() })
  }
})
