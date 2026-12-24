// The Build page in a browser, Chrome and Firefox, as a designer uses it:
// signed in, with their prototype open, while their agent edits its draft,
// saves it as a new version, and shows them something on it, and they
// talk. And as an admin
// watches it, without talking.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { CHROME, launch as chrome } from '../tools/chrome.js'
import { FIREFOX, launch as firefox } from '../tools/firefox.js'
import { needs, shown } from './helpers/browsers.js'
import { startPrototype } from './helpers/prototypes.js'
import { askForLink, removeStore, runToken, startServer, testStore } from './helpers/run.js'

const PROTOTYPE = {
  version: '0', id: 'details', title: 'Your details', start: 'home',
  screens: {
    home: {
      components: [
        { type: 'text', text: 'Home' },
        { type: 'button', text: 'Your details', action: { go: 'details' } },
      ],
    },
    details: {
      components: [
        { type: 'nav-bar', attributes: { back: true } },
        { type: 'heading', attributes: { level: '1' }, text: 'Your details' },
        { type: 'text-field', attributes: { label: 'Full name' }, name: 'name' },
      ],
    },
  },
}


const store = testStore()
let running
let token
let id

before(async () => {
  token = (await runToken({ STORE: store }, 'ada@dsit.gov.uk')).token
  running = await startServer({ STORE: store, ADMINS: 'admin@dsit.gov.uk', NOTIFY_API_KEY: '', NOTIFY_TEMPLATE_ID: '' })
})

after(async () => {
  running.stop()
  await running.exited
  removeStore(store)
})

const api = (method, path, body) => fetch(`${running.base}/api/prototypes${path}`, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

/** Waits until `expression` is true in the page, for up to 10 seconds. */
async function until(page, expression, what) {
  const found = await page.evaluate(`new Promise(resolve => {
    const started = Date.now()
    const check = () => (${expression}) ? resolve(true) : Date.now() - started > 10000 ? resolve(false) : setTimeout(check, 50)
    check()
  })`)
  assert.ok(found, `${what} didn't happen`)
}

/** In a page: whether the Share button and the look's control don't overlap. */
const apart = `(() => {
  const share = document.querySelector('.viewer-share-toggle').getBoundingClientRect()
  const look = document.querySelector('.viewer-look').getBoundingClientRect()
  return share.right <= look.left || look.right <= share.left || share.bottom <= look.top || look.bottom <= share.top
})()`

/** Presses the button in the app that says `text`, as a tap would. */
const press = (page, text) => page.evaluate(`[...document.querySelectorAll('#app button')].find(button => button.textContent.includes(${JSON.stringify(text)})).click()`)

for (const [browser, path, launch] of [['Chrome', CHROME, chrome], ['Firefox', FIREFOX, firefox]]) {
  test(`in ${browser}, a new version appears in place, and what the agent shows is opened and said`, needs(browser, path), async () => {
    id = startPrototype(store, 'ada@dsit.gov.uk', PROTOTYPE)
    const { page, close } = await launch()
    try {
      // Signed in, as a designer does, from the link's page.
      await page.open(await askForLink(running, 'ada@dsit.gov.uk'))
      assert.equal(await page.evaluate(`fetch(location.href, { method: 'POST' }).then(response => new URL(response.url).pathname)`), '/account/prototypes/')
      await shown(page, `${running.base}/build/${id}`)
      await until(page, `document.querySelector('.viewer-build__version')?.textContent.startsWith('Latest version: 1, saved at ')`, 'the panel knowing version 1')
      assert.equal(await page.evaluate(`document.querySelector('h2.viewer-build__title').textContent`), 'Your details')

      // A link goes back to their prototypes.
      assert.deepEqual(await page.evaluate(`[document.querySelector('.viewer-build__back').textContent, document.querySelector('.viewer-build__back').getAttribute('href')]`), ['Your prototypes', '/account/prototypes/'])
      assert.equal(await page.evaluate(`fetch(document.querySelector('.viewer-build__back').href).then(response => response.status)`), 200)

      // No agent has asked for anything yet: it's not connected.
      await until(page, `document.querySelector('.viewer-build__status').dataset.agent === 'not-connected'`, 'the panel saying the agent isn\'t connected')
      assert.equal(await page.evaluate(`document.querySelector('.viewer-build__status').textContent`), 'Your agent is not connected')
      // This server has no model for Claude, so it says so, and what to do
      // instead, rather than leave the designer waiting for an answer.
      const noClaude = `document.querySelector('.viewer-build__no-claude')`
      assert.equal(await page.evaluate(`${noClaude}.checkVisibility()`), true)
      assert.equal(await page.evaluate(`${noClaude}.textContent`), 'Claude is not set up on this site, so nothing will answer you here until you connect an agent of your own: make a link for it (opens in new tab), and tell it this prototype’s title.')
      assert.equal(await page.evaluate(`${noClaude}.querySelector('a').getAttribute('href')`), '/account/agents')

      // The panel is mostly the conversation: the title and what the agent
      // is doing above it, and the box to write in below.
      const { conversation, panel } = await page.evaluate(`({
        conversation: document.querySelector('.viewer-build__messages').getBoundingClientRect().height,
        panel: document.querySelector('.viewer-build').getBoundingClientRect().height,
      })`)
      assert.ok(conversation > panel * 0.7, `the conversation is ${conversation}px of the panel's ${panel}px`)
      assert.equal(await page.evaluate(`document.querySelector('.viewer-build__about').open`), false, 'what\'s useful only now and then folded away')

      // The designer goes to a screen, and types.
      await press(page, 'Your details')
      await until(page, `document.querySelector('#app input')`, 'the details screen')
      await page.evaluate(`(() => {
        const input = document.querySelector('#app input')
        input.value = 'Ada Lovelace'
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })()`)

      // The agent edits the draft: each change is drawn in place, on the
      // same screen, with what was typed, before it's saved.
      const edit = async (old, replacement) => assert.equal((await api('POST', `/${id}/draft/replace`, { old, new: replacement })).status, 200)
      await edit('"level":"1"},"text":"Your details"', '"level":"1"},"text":"Tell us who you are"')
      await until(page, `document.getElementById('app').textContent.includes('Tell us who you are')`, 'the change being drawn')
      assert.equal(await page.evaluate(`document.querySelector('#app input').value`), 'Ada Lovelace')
      await until(page, `document.querySelector('.viewer-build__draft').textContent === 'Not saved as a version yet'`, 'the panel saying it isn\'t saved')
      assert.match(await page.evaluate(`document.querySelector('.viewer-build__version').textContent`), /^Latest version: 1, saved at /)

      // Part-way through a change, the draft doesn't pass the checks: the
      // panel says so, and the phone keeps the last change that did.
      await edit('"name":"name"}', '"name":"name"},{"type":"txet","text":"We use your name on your licence"}')
      await until(page, `document.querySelector('.viewer-build__draft').textContent === 'Part-way through a change'`, 'the panel saying the agent is part-way through')
      assert.ok(await page.evaluate(`document.getElementById('app').textContent.includes('Tell us who you are') && !document.getElementById('app').textContent.includes('licence')`))
      assert.equal(await page.evaluate(`document.getElementById('notice').hidden`), true, 'no notice that it can\'t be shown')
      await edit('"type":"txet"', '"type":"text"')
      await until(page, `document.getElementById('app').textContent.includes('We use your name on your licence')`, 'the finished change being drawn')
      assert.equal(await page.evaluate(`document.querySelector('#app input').value`), 'Ada Lovelace')

      // Saved, it's a new version, and the conversation says so.
      assert.equal((await api('POST', `/${id}/draft/save`)).status, 200)
      await until(page, `document.querySelector('.viewer-build__draft').hidden`, 'the panel no longer saying it isn\'t saved')
      assert.deepEqual(await page.evaluate(`[...document.querySelectorAll('.viewer-build__notice')].map(notice => notice.textContent)`), ['Saved as version 2'])
      assert.match(await page.evaluate(`document.querySelector('.viewer-build__version').textContent`), /^Latest version: 2, saved at .+\.$/)

      // The agent shows the new sentence, from the home screen.
      await page.evaluate(`document.querySelector('#app govuk-app-nav-bar button[name="back"]').click()`)
      await until(page, `!document.querySelector('#app input')`, 'going back home')
      const answer = await (await api('POST', `/${id}/show`, { component: '/screens/details/components/3', caption: 'I added this line' })).json()
      assert.deepEqual(answer, { watching: 1 })
      await until(page, `document.querySelector('.viewer-build__caption')?.textContent === 'I added this line'`, 'the caption')
      await until(page, `document.querySelector('#app input')?.value === 'Ada Lovelace'`, 'opening the details screen, with what was typed')
      await page.settle()
      // The component is scrolled to where it can be seen.
      const { screen, component } = await page.evaluate(`(() => {
        const box = element => { const { top, bottom } = element.getBoundingClientRect(); return { top, bottom } }
        const range = document.createRange()
        range.selectNodeContents([...document.querySelectorAll('#app govuk-app-text')].find(text => text.textContent.includes('licence')))
        return { screen: box(document.getElementById('app')), component: box(range) }
      })()`)
      assert.ok(component.top >= screen.top && component.bottom <= screen.bottom, `the component is at ${component.top} to ${component.bottom}, the screen ${screen.top} to ${screen.bottom}`)
      // Nothing is drawn over it, so there's nothing to dismiss: an outline
      // that stayed until dismissed looked broken.
      assert.equal(await page.evaluate(`document.querySelector('.viewer-build-outline, .viewer-build__dismiss')`), null)

      // The agent has been working, saving and showing: the conversation
      // ends with it working, with dots, where its reply will be, until it
      // replies.
      const lastIsWorking = `document.querySelector('.viewer-build__messages').lastElementChild?.matches('.viewer-build__working')`
      await until(page, lastIsWorking, 'the agent working, last in the conversation')
      assert.deepEqual(await page.evaluate(`[
        document.querySelector('.viewer-build__working').textContent,
        document.querySelector('.viewer-build__working .viewer-build__dots').getAttribute('aria-hidden'),
        document.querySelector('.viewer-build__status').textContent,
        document.querySelector('.viewer-build__status').dataset.agent,
        document.querySelector('.viewer-build__light').getAttribute('aria-hidden'),
      ]`), ['Your agent is working', 'true', 'Your agent is connected', 'connected', 'true'])
      assert.equal(await page.evaluate(`${noClaude} === null`), true, 'it says nothing will answer, with an agent connected')
      assert.equal((await api('POST', `/${id}/messages`, { text: 'I made the details screen' })).status, 201)
      await until(page, `!document.querySelector('.viewer-build__working')`, 'the agent working going when it replies')
      assert.equal(await page.evaluate(`getComputedStyle(document.querySelector('.viewer-build__say')).display`), 'grid', 'the box to talk to the agent hidden')

      // The box grows as the designer writes, line by line, to two-fifths
      // of the window, then scrolls.
      const empty = await page.evaluate(`document.querySelector('.viewer-build__box').getBoundingClientRect().height`)
      const heightWith = lines => page.evaluate(`(() => {
        const box = document.querySelector('.viewer-build__box')
        box.value = Array.from({ length: ${lines} }, (_, line) => 'Line ' + line).join('\\n')
        box.dispatchEvent(new Event('input', { bubbles: true }))
        return box.getBoundingClientRect().height
      })()`)
      const six = await heightWith(6)
      assert.ok(six > empty + 60, `six lines are ${six}px, empty ${empty}px`)
      assert.ok(await heightWith(100) <= await page.evaluate('innerHeight * 0.4') + 1, 'the box no taller than two-fifths of the window')

      // The designer writes, on two lines, and presses Enter, with no agent
      // waiting: it waits to be read. The browser says it comes from this
      // site, or the server would refuse it.
      await page.evaluate(`(() => {
        const box = document.querySelector('.viewer-build__box')
        box.value = 'Make the heading shorter\\nPlease'
        box.dispatchEvent(new Event('input', { bubbles: true }))
        box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
      })()`)
      await until(page, `document.querySelector('.viewer-build__box').value === '' && document.querySelectorAll('.viewer-build__message').length === 2`, 'the message appearing')
      // Sent, it's as small as it was empty.
      assert.equal(await page.evaluate(`document.querySelector('.viewer-build__box').getBoundingClientRect().height`), empty)
      assert.deepEqual(await page.evaluate(`[...document.querySelectorAll('.viewer-build__message')].map(item => [item.className, item.querySelector('.viewer-build__text').textContent, item.querySelector('.viewer-build__state')?.textContent ?? 'none'])`), [
        ['viewer-build__message viewer-build__message--agent', 'I made the details screen', 'none'],
        ['viewer-build__message viewer-build__message--designer', 'Make the heading shorter\nPlease', 'Not read yet'],
      ])

      // The agent reads it: it's read, and the agent is working on it.
      const { messages, next } = await (await fetch(`${running.base}/api/prototypes/${id}/messages?wait=20`, { headers: { Authorization: `Bearer ${token}` } })).json()
      assert.deepEqual(messages.filter(({ from }) => from === 'designer').map(({ text }) => text), ['Make the heading shorter\nPlease'])
      await until(page, `document.querySelector('.viewer-build__message--designer .viewer-build__state').textContent === 'Read' && ${lastIsWorking} && document.querySelector('.viewer-build__working').previousElementSibling.matches('.viewer-build__message--designer')`, 'the message read, and the agent working beneath it')

      // The agent's reply takes the place of it working, beneath the
      // designer's message. It's drawn in paragraphs, with its address as a
      // link, and everything else as text, whatever it says.
      assert.equal((await api('POST', `/${id}/messages`, { text: 'Done. <b>Have a look</b>\nIt\'s shorter.\n\nIt\'s at https://www.gov.uk/example.' })).status, 201)
      await until(page, `document.querySelectorAll('.viewer-build__message').length === 3 && !document.querySelector('.viewer-build__working')`, 'the reply')
      assert.deepEqual(await page.evaluate(`(() => {
        const item = document.querySelectorAll('.viewer-build__message')[2]
        const link = item.querySelector('a')
        return {
          last: item === document.querySelector('.viewer-build__messages').lastElementChild,
          className: item.className,
          who: item.querySelector('.viewer-build__who').textContent,
          paragraphs: [...item.querySelectorAll('.viewer-build__text > p')].map(paragraph => paragraph.textContent),
          bold: item.querySelector('b') !== null,
          link: [link.getAttribute('href'), link.target, link.rel, link.firstChild.textContent],
        }
      })()`), {
        last: true,
        className: 'viewer-build__message viewer-build__message--agent',
        who: 'Your agent',
        paragraphs: ['Done. <b>Have a look</b>\nIt\'s shorter.', 'It\'s at https://www.gov.uk/example (opens in new tab).'],
        bold: false,
        link: ['https://www.gov.uk/example', '_blank', 'noopener noreferrer', 'https://www.gov.uk/example'],
      })
      assert.ok(next > 0)

      // Waiting for the next message, it's listening, and not working: still connected.
      const waiting = fetch(`${running.base}/api/prototypes/${id}/messages?after=${next}&wait=2`, { headers: { Authorization: `Bearer ${token}` } })
      await until(page, `document.querySelector('.viewer-build__status').textContent === 'Your agent is connected' && !document.querySelector('.viewer-build__working')`, 'the page saying the agent is connected while it listens')
      await waiting

      // An empty message isn't sent: the page says so.
      await page.evaluate(`document.querySelector('.viewer-build__send').click()`)
      await until(page, `document.querySelector('.viewer-build__error').textContent === 'Error: Write a message' && document.querySelector('.viewer-build__box').getAttribute('aria-invalid') === 'true'`, 'the error for an empty message')
    } finally {
      await close()
    }
  })

  test(`in ${browser}, an admin watches the designer's Build page, and reads what's said, but has no box to talk to their agent`, needs(browser, path), async () => {
    id = startPrototype(store, 'ada@dsit.gov.uk', PROTOTYPE)
    assert.equal((await api('POST', `/${id}/messages`, { text: 'I made the details screen' })).status, 201)
    const { page, close } = await launch()
    try {
      await page.open(await askForLink(running, 'admin@dsit.gov.uk'))
      assert.equal(await page.evaluate(`fetch(location.href, { method: 'POST' }).then(response => new URL(response.url).pathname)`), '/account/prototypes/')
      await shown(page, `${running.base}/build/${id}`)
      await until(page, `document.querySelectorAll('.viewer-build__message').length === 1`, 'the agent\'s message')
      assert.deepEqual(await page.evaluate(`[
        getComputedStyle(document.querySelector('.viewer-build__say')).display,
        document.getElementById('viewer-build-chat').textContent,
        document.querySelector('.viewer-build__who').textContent,
        getComputedStyle(document.querySelector('.viewer-build__watching')).display,
        document.querySelector('.viewer-build__back').textContent,
        document.querySelector('.viewer-build__back').getAttribute('href'),
        document.querySelector('.viewer-build__no-claude') !== null,
      ]`), ['none', 'The designer and their agent', 'Their agent', 'block', 'All prototypes', '/account/all-prototypes/', false])
    } finally {
      await close()
    }
  })

  test(`in ${browser}, Share, beside Notes, gives the prototype's link, an invitation, the same each time, which opens it without Share`, needs(browser, path), async () => {
    id = startPrototype(store, 'ada@dsit.gov.uk', PROTOTYPE)
    const { page, close } = await launch()
    try {
      await page.open(await askForLink(running, 'ada@dsit.gov.uk'))
      assert.equal(await page.evaluate(`fetch(location.href, { method: 'POST' }).then(response => new URL(response.url).pathname)`), '/account/prototypes/')
      await shown(page, `${running.base}/build/${id}`)
      await until(page, `document.querySelector('.viewer-share-toggle')`, 'the Share button')

      // Beside Notes, never under the look's control, and the pop-up closed until it's pressed.
      assert.deepEqual(await page.evaluate(`[...document.querySelectorAll('.viewer-actions button')].map(button => button.textContent)`), ['Share', 'Notes'])
      assert.equal(await page.evaluate(apart), true, 'Share is under the look\'s control')
      assert.equal(await page.evaluate(`document.querySelector('.viewer-share').matches(':popover-open')`), false)
      assert.equal(await page.evaluate(`getComputedStyle(document.querySelector('.viewer-share')).display`), 'none')
      await page.evaluate(`document.querySelector('.viewer-share-toggle').click()`)
      await until(page, `document.querySelector('.viewer-share').matches(':popover-open')`, 'the pop-up opening')
      assert.equal(await page.evaluate(`document.getElementById('viewer-share-title').textContent`), 'Share this prototype')
      assert.equal(await page.evaluate(`document.querySelector('.viewer-share__manage').getAttribute('href')`), `/account/prototypes/${id}`)

      // Pressing Get link makes an invitation, as there's none, and shows its link.
      assert.equal(await page.evaluate(`document.querySelector('.viewer-share__button').textContent`), 'Get link')
      await page.evaluate(`document.querySelector('.viewer-share__button').click()`)
      await until(page, `document.querySelector('.viewer-share__link').value !== ''`, 'the link')
      const url = await page.evaluate(`document.querySelector('.viewer-share__link').value`)
      assert.match(url, new RegExp(`^${running.base}/viewer/\\?prototype=`))
      assert.equal((await (await api('GET', `/${id}/invitations`)).json()).length, 1)

      // On the page opened again, it gives the same link, and makes no other.
      await shown(page, `${running.base}/build/${id}`)
      await until(page, `document.querySelector('.viewer-share-toggle')`, 'the Share button')
      await page.evaluate(`document.querySelector('.viewer-share-toggle').click()`)
      await until(page, `document.querySelector('.viewer-share').matches(':popover-open')`, 'the pop-up opening again')
      await page.evaluate(`document.querySelector('.viewer-share__button').click()`)
      await until(page, `document.querySelector('.viewer-share__link').value !== ''`, 'the link again')
      assert.equal(await page.evaluate(`document.querySelector('.viewer-share__link').value`), url)
      assert.equal((await (await api('GET', `/${id}/invitations`)).json()).length, 1)

      // Copying it says whether it worked: a headless browser may not let it.
      await page.evaluate(`[...document.querySelectorAll('.viewer-share__button')].find(button => button.textContent === 'Copy link')?.click()`)
      await until(page, `document.querySelector('.viewer-share__said').textContent !== ''`, 'saying whether it copied')
      assert.ok(['Link copied', 'The link could not be copied. Select it, then copy it.'].includes(await page.evaluate(`document.querySelector('.viewer-share__said').textContent`)))

      // With the notes open, Share is beside them, not under them.
      // One expression each: Firefox's tool evaluates each in parentheses.
      await page.evaluate(`document.querySelector('.viewer-share').hidePopover()`)
      await page.evaluate(`document.querySelector('.viewer-notes-toggle').click()`)
      await until(page, `document.documentElement.classList.contains('viewer--notes')`, 'the notes opening')
      assert.ok(await page.evaluate(`document.querySelector('.viewer-share-toggle').getBoundingClientRect().right <= document.querySelector('.viewer-notes').getBoundingClientRect().left`))
      assert.equal(await page.evaluate(apart), true, 'Share is under the look\'s control, with the notes open')

      // The link opens the prototype, to anyone, with Notes, and no Share.
      await shown(page, url)
      await until(page, `document.querySelector('.viewer-notes-toggle')`, 'the Notes button')
      assert.equal(await page.evaluate(`document.querySelector('.viewer-share-toggle')`), null)
    } finally {
      await close()
    }
  })
}
