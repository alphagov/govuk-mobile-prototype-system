// People with roles, for tests: signed in to a server started without GOV.UK
// Notify, and given their roles as they are on the site, by the root admin.
import assert from 'node:assert/strict'
import { onStore } from './prototypes.js'
import { signIn } from './run.js'

export const ROOT = { email: 'root@dsit.gov.uk' }

/** What a test does on a server, `running()`, with the store `store`. */
export function onSite(running, store) {
  const get = (path, who) => fetch(`${running().base}${path}`, { redirect: 'manual', headers: who?.cookie ? { Cookie: who.cookie } : {} })
  const post = (path, fields, who, origin = running().base) => fetch(`${running().base}${path}`, {
    method: 'POST',
    redirect: 'manual',
    headers: { ...(origin ? { Origin: origin } : {}), ...(who?.cookie ? { Cookie: who.cookie } : {}) },
    body: new URLSearchParams(fields),
  })
  /** Uses the store as the server does, and closes it. */
  const withStore = use => onStore(store, ROOT.email, (root, ports) => use(ports.store))
  const page = async (path, who) => {
    const response = await get(path, who)
    assert.equal(response.status, 200, `${path} for ${who.email}`)
    return response.text()
  }
  /** Changes something about someone, as `by`, on the site. */
  const change = (by, who, what, value) => post(`/account/people/${who.id}/${what}`, { value }, by)
  /** Signs someone in, and has the root admin give them a role, if they've one. */
  const join = async (who, role) => {
    who.cookie = await signIn(running(), who.email)
    who.id = withStore(file => file.designerByEmail(who.email).id)
    if (role) assert.equal((await change(ROOT, who, 'role', role)).status, 303)
    return who
  }
  return { get, post, page, change, join, withStore }
}

/** The text of a piece of HTML, as it's read. */
export const textOf = html => html.replace(/<[^>]+>/g, ' ').replace(/&#39;/g, '\'').replace(/&amp;/g, '&').replace(/\s+/g, ' ').replace(/ ([.,:])/g, '$1').trim()

/** The rows of the table with this caption, each its cells' text, without its headings. */
export function rowsOf(html, caption) {
  const table = html.match(/<table[\s\S]*?<\/table>/g)?.find(each => textOf(each.match(/<caption[\s\S]*?<\/caption>/)[0]) === caption)
  if (!table) return undefined
  return [...table.matchAll(/<tr[\s\S]*?<\/tr>/g)].slice(1).map(([row]) => [...row.matchAll(/<t[hd][\s\S]*?<\/t[hd]>/g)].map(([cell]) => textOf(cell)))
}

/** What someone's page says of them, by the name of each row. */
export const summaryOf = html => Object.fromEntries([...html.matchAll(/<dt[^>]*>([\s\S]*?)<\/dt>\s*<dd[^>]*>([\s\S]*?)<\/dd>/g)].map(([, name, value]) => [textOf(name), textOf(value)]))
