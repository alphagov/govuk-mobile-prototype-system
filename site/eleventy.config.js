import { readFileSync, readdirSync } from 'node:fs'
import { RenderPlugin } from '@11ty/eleventy'
import { govukEleventyPlugin } from '@x-govuk/govuk-eleventy-plugin'

// Builds the site from site/ into _site/, which the server serves, with the
// GOV.UK Eleventy plugin, as the component library and the schema build
// theirs, so the three look alike.
//
// The templates are this site's own, in templates/, which the server serves
// at /prototypes/<name>.json.
export default async function (eleventyConfig) {
  await eleventyConfig.addPlugin(govukEleventyPlugin, {
    header: {
      productName: 'App prototyping system',
      phaseBanner: {
        tag: { text: 'Alpha' },
        text: 'This is a new service for prototyping the GOV.UK app. Things will change as it grows.',
      },
    },
    serviceNavigation: {
      navigation: [
        { text: 'Get started', href: '/get-started/' },
        { text: 'Prototypes', href: '/account/prototypes/' },
        { text: 'Your account', href: '/account/' },
      ],
    },
    titleSuffix: 'GOV.UK app prototyping system',
    footer: {
      meta: {
        items: [
          { href: '/agents/', text: 'For agents' },
          { href: '/home-screen/', text: 'On a phone' },
          { href: 'https://github.com/alphagov/govuk-mobile-prototype-system', text: 'GitHub repository' },
          { href: 'https://alphagov.github.io/govuk-mobile-prototype-schema/', text: 'Prototype schema' },
          { href: 'https://alphagov.github.io/govuk-mobile-prototype-components/', text: 'Component library' },
        ],
      },
    },
  })
  await eleventyConfig.addPlugin(RenderPlugin)
  // The navigation marks the one place a page is in: the item with the
  // longest address the page's starts with. The plugin's own rule, its
  // `currentPage` filter, marks every such item, so a designer's prototypes,
  // under /account/prototypes/, would be marked as Your account too. This
  // replaces it: a plugin, so it's added after the GOV.UK plugin's filters.
  // tests/site.test.js checks what each page marks.
  eleventyConfig.addPlugin(config => config.addFilter('currentPage', (items, url) => {
    const within = href => url === href || url.startsWith(href)
    const current = items.filter(({ href }) => within(href)).sort((a, b) => b.href.length - a.href.length)[0]
    return items.map(item => ({ ...item, active: item === current }))
  }))

  // The instructions for agents: rendered as a page at /agents/, and served
  // as they're written at /agents.md, for an agent to read.
  eleventyConfig.ignores.add('site/agents.md')
  eleventyConfig.addPassthroughCopy({ 'site/agents.md': 'agents.md' })
  eleventyConfig.addPassthroughCopy({ 'site/robots.txt': 'robots.txt' })
  // The buttons to copy a link, for an agent or to a prototype, on the pages
  // that show them. A file, as the site's policy allows no script inline.
  eleventyConfig.addPassthroughCopy({ 'site/assets/copy-link.js': 'assets/copy-link.js' })
  // What says the page that shows it is waiting for the agent to connect,
  // and goes to the Build page when it does.
  eleventyConfig.addPassthroughCopy({ 'site/assets/wait-for-agent.js': 'assets/wait-for-agent.js', 'site/assets/wait-for-agent.css': 'assets/wait-for-agent.css' })
  // What fits a designer's list of their prototypes, with its links, to a phone, and wider pages.
  eleventyConfig.addPassthroughCopy({ 'site/assets/prototype-list.css': 'assets/prototype-list.css' })
  // What joins each invitation's link to its row, on a prototype's page.
  eleventyConfig.addPassthroughCopy({ 'site/assets/invitations.css': 'assets/invitations.css' })
  // The skills agents build prototypes with, as written, at /skills/.
  eleventyConfig.addPassthroughCopy({ skills: 'skills' })
  // The home screen icons, which tools/icons.js draws.
  eleventyConfig.addPassthroughCopy({ 'site/apple-touch-icon.png': 'apple-touch-icon.png', 'site/icons': 'icons' })
  // The file starts with its own title, for an agent reading it on its own.
  // On the page, the page's is the title.
  eleventyConfig.addGlobalData('instructions', () => readFileSync(new URL('agents.md', import.meta.url), 'utf8').replace(/^# .*\n/, ''))

  eleventyConfig.addGlobalData('templates', () => templatesIn(new URL('../templates/', import.meta.url)))

  return {
    dir: { input: 'site', output: '_site' },
    markdownTemplateEngine: 'njk',
  }
}

/** The prototypes in a directory, as the site lists them. */
function templatesIn(directory) {
  return readdirSync(directory).filter(file => file.endsWith('.json')).sort().map(file => {
    const prototype = JSON.parse(readFileSync(new URL(file, directory), 'utf8'))
    const name = file.replace(/\.json$/, '')
    return {
      name,
      title: prototype.title,
      screens: Object.keys(prototype.screens).length,
      json: `/prototypes/${name}.json`,
      viewer: `/preview/viewer/?prototype=${name}`,
    }
  })
}
