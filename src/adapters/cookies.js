/**
 * Reading cookies from a request, and the one that holds a designer's
 * session: `__Host-session`, which src/adapters/account.js sets when they
 * sign in. The account pages, the Admin section, the viewer's gate, a
 * designer's own prototype and the Build page all find who's signed in by it.
 */

export const SESSION_COOKIE = '__Host-session'

/** A cookie's value from a request, or undefined. */
export function cookie(request, name) {
  for (const part of (request.headers?.cookie ?? '').split(';')) {
    const [key, ...value] = part.trim().split('=')
    if (key === name) {
      try {
        return decodeURIComponent(value.join('='))
      } catch {
        return undefined
      }
    }
  }
  return undefined
}

/** The session's secret a request carries, if it carries one. */
export const sessionOf = request => cookie(request, SESSION_COOKIE)
