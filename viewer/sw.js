// The viewer's service worker: lets it open with no network.
//
// It keeps FILES, and nothing else. FILES is everything the viewer loads,
// with the prototypes it comes with, and tests/files.test.js fails if it's
// anything else. So a prototype from anywhere else, such as one a server
// gives to the people it has invited, is never kept: once the server stops
// giving it, it can't be opened, with a connection or without.
//
// Network first, so a change to any file is seen as soon as there is a
// connection, and the cache is only the fallback.
//
// A cache belongs to the whole site, which this viewer may share with others,
// as it does on alphagov.github.io. Every cache of the viewer's is called
// OURS and a number, and it touches no others. The number goes up when what
// was kept before must be dropped: 9, as the viewer came with this site's
// templates, not the schema's examples; 8, as the app's own modules moved
// from ../src/adapters/ to beside the page, when the app moved from the
// schema's repository to this one, and 7 kept them where they were.
const OURS = 'viewer-'
const CACHE = `${OURS}9`

const LIBRARY = '../node_modules/govuk-mobile-prototype-components/'

// The tests read this list as text: write each file in quotes, and no quote
// or apostrophe in a comment inside it.
const FILES = [
  // The app: this page and what it loads.
  './',
  'index.html',
  'main.js',
  'load.js',
  'notes.js',
  'shake.js',
  'look.js',
  'build.js',
  'message.js',
  'add-images.js',
  'image.js',
  'share.js',
  'viewer.css',
  'looks.css',
  // GOV.UK Frontend, as the site builds it for this page, and its fonts, as
  // woff2, the format every browser the viewer runs in takes. From the
  // root of the site, as the page loads them, under /preview/ too.
  '/assets/viewer.css',
  '/assets/fonts/bold-b542beb274-v2.woff2',
  '/assets/fonts/light-94a07e06a1-v2.woff2',
  'fonts/patrick-hand.woff2',
  'manifest.webmanifest',
  'icon.svg',
  // The prototypes it comes with: the templates of this site.
  '../prototypes/app.json',
  '../prototypes/empty-screen.json',
  // The engine: ENGINE_FILES, from the schema package, in its order, which
  // tests/viewer-files.test.js holds this to.
  '../bank/councils.json',
  '../bank/dates.json',
  '../components/chat-remembered/chat-remembered.css',
  '../components/chat-remembered/chat-remembered.html',
  '../components/chat-remembered/chat-remembered.js',
  '../components/chat-saved-details/chat-saved-detail.html',
  '../components/chat-saved-details/chat-saved-details.css',
  '../components/chat-saved-details/chat-saved-details.html',
  '../components/chat-saved-details/chat-saved-details.js',
  `${LIBRARY}src/components/address/address.css`,
  `${LIBRARY}src/components/address/address.html`,
  `${LIBRARY}src/components/address/address.js`,
  `${LIBRARY}src/components/banner/banner.css`,
  `${LIBRARY}src/components/banner/banner.html`,
  `${LIBRARY}src/components/banner/banner.js`,
  `${LIBRARY}src/components/bulleted-list/bulleted-list-item.html`,
  `${LIBRARY}src/components/bulleted-list/bulleted-list.css`,
  `${LIBRARY}src/components/bulleted-list/bulleted-list.html`,
  `${LIBRARY}src/components/bulleted-list/bulleted-list.js`,
  `${LIBRARY}src/components/button-stack/button-stack.css`,
  `${LIBRARY}src/components/button-stack/button-stack.html`,
  `${LIBRARY}src/components/button-stack/button-stack.js`,
  `${LIBRARY}src/components/button/button.css`,
  `${LIBRARY}src/components/button/button.html`,
  `${LIBRARY}src/components/button/button.js`,
  `${LIBRARY}src/components/card-header/card-header.css`,
  `${LIBRARY}src/components/card-header/card-header.html`,
  `${LIBRARY}src/components/card-header/card-header.js`,
  `${LIBRARY}src/components/chat-answer/chat-answer.css`,
  `${LIBRARY}src/components/chat-answer/chat-answer.html`,
  `${LIBRARY}src/components/chat-answer/chat-answer.js`,
  `${LIBRARY}src/components/chat-answer/chat-source.html`,
  `${LIBRARY}src/components/chat-example-questions/chat-example-question.html`,
  `${LIBRARY}src/components/chat-example-questions/chat-example-questions.css`,
  `${LIBRARY}src/components/chat-example-questions/chat-example-questions.html`,
  `${LIBRARY}src/components/chat-example-questions/chat-example-questions.js`,
  `${LIBRARY}src/components/chat-input/chat-input.css`,
  `${LIBRARY}src/components/chat-input/chat-input.html`,
  `${LIBRARY}src/components/chat-input/chat-input.js`,
  `${LIBRARY}src/components/chat-loading/chat-loading.css`,
  `${LIBRARY}src/components/chat-loading/chat-loading.html`,
  `${LIBRARY}src/components/chat-loading/chat-loading.js`,
  `${LIBRARY}src/components/chat-question/chat-question.css`,
  `${LIBRARY}src/components/chat-question/chat-question.html`,
  `${LIBRARY}src/components/chat-question/chat-question.js`,
  `${LIBRARY}src/components/count/count.css`,
  `${LIBRARY}src/components/count/count.html`,
  `${LIBRARY}src/components/count/count.js`,
  `${LIBRARY}src/components/crown/crown.css`,
  `${LIBRARY}src/components/crown/crown.html`,
  `${LIBRARY}src/components/crown/crown.js`,
  `${LIBRARY}src/components/full-screen-cover/full-screen-cover.css`,
  `${LIBRARY}src/components/full-screen-cover/full-screen-cover.html`,
  `${LIBRARY}src/components/full-screen-cover/full-screen-cover.js`,
  `${LIBRARY}src/components/grouped-list/grouped-list-row.html`,
  `${LIBRARY}src/components/grouped-list/grouped-list.css`,
  `${LIBRARY}src/components/grouped-list/grouped-list.html`,
  `${LIBRARY}src/components/grouped-list/grouped-list.js`,
  `${LIBRARY}src/components/heading/heading.css`,
  `${LIBRARY}src/components/heading/heading.html`,
  `${LIBRARY}src/components/heading/heading.js`,
  `${LIBRARY}src/components/home-header/home-header.css`,
  `${LIBRARY}src/components/home-header/home-header.html`,
  `${LIBRARY}src/components/home-header/home-header.js`,
  `${LIBRARY}src/components/labelled-icon/labelled-icon.css`,
  `${LIBRARY}src/components/labelled-icon/labelled-icon.html`,
  `${LIBRARY}src/components/labelled-icon/labelled-icon.js`,
  `${LIBRARY}src/components/link-card/link-card.css`,
  `${LIBRARY}src/components/link-card/link-card.html`,
  `${LIBRARY}src/components/link-card/link-card.js`,
  `${LIBRARY}src/components/link/link.css`,
  `${LIBRARY}src/components/link/link.html`,
  `${LIBRARY}src/components/link/link.js`,
  `${LIBRARY}src/components/menu-button/menu-button-item.html`,
  `${LIBRARY}src/components/menu-button/menu-button.css`,
  `${LIBRARY}src/components/menu-button/menu-button.html`,
  `${LIBRARY}src/components/menu-button/menu-button.js`,
  `${LIBRARY}src/components/nav-bar/nav-bar-item.html`,
  `${LIBRARY}src/components/nav-bar/nav-bar.css`,
  `${LIBRARY}src/components/nav-bar/nav-bar.html`,
  `${LIBRARY}src/components/nav-bar/nav-bar.js`,
  `${LIBRARY}src/components/number-plate/DVLA-VRM.ttf`,
  `${LIBRARY}src/components/number-plate/dvla-vrm.css`,
  `${LIBRARY}src/components/number-plate/number-plate.css`,
  `${LIBRARY}src/components/number-plate/number-plate.html`,
  `${LIBRARY}src/components/number-plate/number-plate.js`,
  `${LIBRARY}src/components/screen/screen.css`,
  `${LIBRARY}src/components/screen/screen.html`,
  `${LIBRARY}src/components/screen/screen.js`,
  `${LIBRARY}src/components/search-box/search-box.css`,
  `${LIBRARY}src/components/search-box/search-box.html`,
  `${LIBRARY}src/components/search-box/search-box.js`,
  `${LIBRARY}src/components/search-field/search-field.css`,
  `${LIBRARY}src/components/search-field/search-field.html`,
  `${LIBRARY}src/components/search-field/search-field.js`,
  `${LIBRARY}src/components/section-heading/section-heading.css`,
  `${LIBRARY}src/components/section-heading/section-heading.html`,
  `${LIBRARY}src/components/section-heading/section-heading.js`,
  `${LIBRARY}src/components/section/section.css`,
  `${LIBRARY}src/components/section/section.html`,
  `${LIBRARY}src/components/section/section.js`,
  `${LIBRARY}src/components/segmented-control/segmented-control-item.html`,
  `${LIBRARY}src/components/segmented-control/segmented-control.css`,
  `${LIBRARY}src/components/segmented-control/segmented-control.html`,
  `${LIBRARY}src/components/segmented-control/segmented-control.js`,
  `${LIBRARY}src/components/sheet/sheet.css`,
  `${LIBRARY}src/components/sheet/sheet.html`,
  `${LIBRARY}src/components/sheet/sheet.js`,
  `${LIBRARY}src/components/stack/stack.css`,
  `${LIBRARY}src/components/stack/stack.html`,
  `${LIBRARY}src/components/stack/stack.js`,
  `${LIBRARY}src/components/status/status.css`,
  `${LIBRARY}src/components/status/status.html`,
  `${LIBRARY}src/components/status/status.js`,
  `${LIBRARY}src/components/strong/strong.css`,
  `${LIBRARY}src/components/strong/strong.html`,
  `${LIBRARY}src/components/strong/strong.js`,
  `${LIBRARY}src/components/summary-columns/summary-column.html`,
  `${LIBRARY}src/components/summary-columns/summary-columns.css`,
  `${LIBRARY}src/components/summary-columns/summary-columns.html`,
  `${LIBRARY}src/components/summary-columns/summary-columns.js`,
  `${LIBRARY}src/components/tab-bar/tab-bar-item.html`,
  `${LIBRARY}src/components/tab-bar/tab-bar.css`,
  `${LIBRARY}src/components/tab-bar/tab-bar.html`,
  `${LIBRARY}src/components/tab-bar/tab-bar.js`,
  `${LIBRARY}src/components/text-field/text-field.css`,
  `${LIBRARY}src/components/text-field/text-field.html`,
  `${LIBRARY}src/components/text-field/text-field.js`,
  `${LIBRARY}src/components/text/text.css`,
  `${LIBRARY}src/components/text/text.html`,
  `${LIBRARY}src/components/text/text.js`,
  `${LIBRARY}src/components/toggle/toggle.css`,
  `${LIBRARY}src/components/toggle/toggle.html`,
  `${LIBRARY}src/components/toggle/toggle.js`,
  `${LIBRARY}src/foundation/base.css`,
  `${LIBRARY}src/foundation/component.js`,
  `${LIBRARY}src/foundation/fonts/material-symbols-outlined.css`,
  `${LIBRARY}src/foundation/fonts/material-symbols-outlined.woff2`,
  `${LIBRARY}src/foundation/fonts/material-symbols-rounded.css`,
  `${LIBRARY}src/foundation/fonts/material-symbols-rounded.woff2`,
  `${LIBRARY}src/foundation/highlight-actions.js`,
  `${LIBRARY}src/foundation/tokens.css`,
  `${LIBRARY}src/frame/frame.css`,
  `${LIBRARY}src/frame/frame.js`,
  '../schema/0/common.schema.json',
  '../schema/0/components.schema.json',
  '../schema/0/councils.schema.json',
  '../schema/0/dates.schema.json',
  '../schema/0/prototype.schema.json',
  '../src/adapters/components.js',
  '../src/adapters/dom.js',
  '../src/adapters/sandbox.js',
  '../src/domain/check.js',
  '../src/domain/journey.js',
  '../src/domain/validate.js',
  '../src/use-cases/open-prototype.js',
  '../src/use-cases/run-journey.js',
  '../viewer/sandbox/runtime.js',
]

/** The address of each of FILES, which is what it's kept under. */
const KEPT = new Set(FILES.map(file => new URL(file, self.location).href))

/**
 * The address a request is kept under, if it's for one of FILES: its own,
 * without its query, which says which prototype to open and is no part of
 * the file. So nothing in a query, such as an invitation's key, is kept.
 */
function keptAs(request) {
  const url = new URL(request.url)
  url.search = ''
  url.hash = ''
  return request.method === 'GET' && KEPT.has(url.href) ? url.href : undefined
}

/** Whether the server says a response mustn't be kept, as it does one it made for one person. */
function mustNotBeKept(response) {
  return /(^|,)\s*no-store\s*(,|$)/i.test(response.headers.get('Cache-Control') ?? '')
}

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(FILES)).then(() => self.skipWaiting()))
})

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(names => Promise.all(names.filter(name => name.startsWith(OURS) && name !== CACHE).map(name => caches.delete(name))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', event => {
  // Anything that isn't one of FILES is the browser's to fetch, as if this
  // weren't here: never kept, and never answered from what is.
  const address = keptAs(event.request)
  if (address === undefined) return

  event.respondWith(
    fetch(event.request)
      .then(response => {
        if (response.ok && !mustNotBeKept(response)) {
          const copy = response.clone()
          event.waitUntil(caches.open(CACHE).then(cache => cache.put(address, copy)))
        }
        return response
      })
      .catch(() => caches.open(CACHE).then(cache => cache.match(address)))
      .then(response => response ?? new Response('Offline', { status: 503 })),
  )
})
