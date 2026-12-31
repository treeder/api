import { assert } from 'testkit'
import { api, API, apiInit, getCookie } from '../api.js'

export async function credentialsAndCookies() {
  const originalFetch = globalThis.fetch
  const hasOriginalDocument = Object.hasOwn(globalThis, 'document')
  const originalDocument = globalThis.document

  let calls = []
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init })
    return {
      ok: true,
      status: 200,
      headers: new Headers({ 'Content-Type': 'application/json' }),
      json: async () => ({ ok: true }),
    }
  }

  const lastCall = () => calls[calls.length - 1]
  const setDocumentCookie = (cookie) => {
    globalThis.document = { cookie }
  }
  const clearDocument = () => {
    delete globalThis.document
  }

  try {
    // 1. Default behavior: credentials omitted so browser uses standard 'same-origin' default
    clearDocument()
    const defaultClient = new API()
    await defaultClient.fetch('https://example.com/default')
    assert(lastCall().url === 'https://example.com/default', 'should pass URL through')
    assert(!Object.hasOwn(lastCall().init, 'credentials'), 'should omit credentials when unset')
    assert(lastCall().init.headers['Authorization'] === undefined, 'should not add Authorization without document')
    assert(getCookie('session') === undefined, 'getCookie should return undefined when document is unavailable')

    // 2. Constructor credentials forwarding
    const includeClient = new API({ apiURL: 'https://api.example.com', credentials: 'include' })
    await includeClient.fetch('/me')
    assert(lastCall().url === 'https://api.example.com/me', 'should prepend apiURL')
    assert(lastCall().init.credentials === 'include', 'should forward instance credentials: include')

    const sameOriginClient = new API({ credentials: 'same-origin' })
    await sameOriginClient.fetch('https://example.com/same')
    assert(lastCall().init.credentials === 'same-origin', 'should forward instance credentials: same-origin')

    // 3. Per-request credentials override
    await includeClient.fetch('/public', { credentials: 'omit' })
    assert(lastCall().init.credentials === 'omit', 'per-request credentials should override instance default')

    await includeClient.fetch('/local', { credentials: 'same-origin' })
    assert(lastCall().init.credentials === 'same-origin', 'per-request same-origin should override include')

    await defaultClient.fetch('https://example.com/cross', { credentials: 'include' })
    assert(lastCall().init.credentials === 'include', 'per-request credentials should work when instance has none')

    // 4. apiInit credentials forwarding & per-call override on default api()
    apiInit({ apiURL: 'https://api.example.com', credentials: 'include' })
    await api('/profile')
    assert(lastCall().url === 'https://api.example.com/profile', 'apiInit apiURL should apply')
    assert(lastCall().init.credentials === 'include', 'apiInit credentials should apply')

    await api('/health', { credentials: 'omit' })
    assert(lastCall().init.credentials === 'omit', 'api() per-call credentials should override apiInit default')

    // Reset default apiInit
    apiInit({})
    await api('https://example.com/reset')
    assert(!Object.hasOwn(lastCall().init, 'credentials'), 'reset apiInit should omit credentials')

    // 5. HttpOnly session cookie case: document.cookie does not contain 'session'
    setDocumentCookie('')
    await defaultClient.fetch('https://example.com/httponly-empty')
    assert(
      lastCall().init.headers['Authorization'] === undefined,
      'should not add Authorization header when document.cookie is empty',
    )
    assert(!Object.hasOwn(lastCall().init, 'credentials'), 'same-origin HttpOnly relies on browser default')

    setDocumentCookie('theme=dark; locale=en-US')
    await includeClient.fetch('/httponly-cross')
    assert(
      lastCall().init.headers['Authorization'] === undefined,
      'should not add Authorization header when session cookie is HttpOnly (not in document.cookie)',
    )
    assert(lastCall().init.credentials === 'include', 'cross-origin HttpOnly forwards credentials: include')

    // 6. Legacy non-HttpOnly document.cookie fallback
    setDocumentCookie('other=1; session=legacy-sess-123; trailing=ok')
    assert(getCookie('session') === 'legacy-sess-123', 'getCookie should parse session cookie')

    await defaultClient.fetch('https://example.com/legacy')
    assert(
      lastCall().init.headers['Authorization'] === 'Cookie legacy-sess-123',
      'should add Authorization: Cookie <session> for legacy non-HttpOnly cookies',
    )

    await includeClient.fetch('/legacy-include')
    assert(
      lastCall().init.headers['Authorization'] === 'Cookie legacy-sess-123',
      'should still support legacy cookie fallback when credentials is include',
    )

    // credentials: 'omit' must suppress legacy cookie fallback (both instance and per-call)
    const omitClient = new API({ credentials: 'omit' })
    await omitClient.fetch('https://example.com/omit-instance')
    assert(lastCall().init.credentials === 'omit', 'should pass credentials: omit')
    assert(
      lastCall().init.headers['Authorization'] === undefined,
      'should not send legacy session cookie when instance credentials is omit',
    )

    await includeClient.fetch('/omit-per-call', { credentials: 'omit' })
    assert(lastCall().init.credentials === 'omit', 'should pass per-call credentials: omit')
    assert(
      lastCall().init.headers['Authorization'] === undefined,
      'should not send legacy session cookie when per-call credentials is omit',
    )

    // 7. Backwards compatibility for headers, getToken, and sessionCookie (with document.cookie still set)
    const headerClient = new API({
      headers: { Authorization: 'apiKey secret-1', 'X-App': 'demo' },
    })
    await headerClient.fetch('https://example.com/instance-headers')
    assert(
      lastCall().init.headers['Authorization'] === 'apiKey secret-1',
      'instance Authorization header should not be overwritten by document.cookie',
    )
    assert(lastCall().init.headers['X-App'] === 'demo', 'instance custom headers should be preserved')

    const perCallHeaders = { Authorization: 'Bearer req-token' }
    await headerClient.fetch('https://example.com/override-headers', { headers: perCallHeaders })
    assert(
      lastCall().init.headers['Authorization'] === 'Bearer req-token',
      'per-call Authorization should override instance header',
    )
    assert(lastCall().init.headers['X-App'] === 'demo', 'instance non-auth headers should still merge on per-call auth')
    assert(perCallHeaders['Content-Type'] === undefined, 'should not mutate caller headers object')

    const tokenClient = new API({
      getToken: async () => 'jwt-token-42',
    })
    await tokenClient.fetch('https://example.com/token')
    assert(
      lastCall().init.headers['Authorization'] === 'Bearer jwt-token-42',
      'getToken should set Bearer Authorization header',
    )

    const emptyTokenClient = new API({
      getToken: async () => null,
    })
    await emptyTokenClient.fetch('https://example.com/empty-token')
    assert(
      lastCall().init.headers['Authorization'] === undefined,
      'getToken returning null should not fall back to document.cookie',
    )

    await tokenClient.fetch('https://example.com/session-cookie-opt', { sessionCookie: 'explicit-sess' })
    assert(
      lastCall().init.headers['Authorization'] === 'Cookie explicit-sess',
      'sessionCookie option should take precedence over getToken and document.cookie',
    )
  } finally {
    globalThis.fetch = originalFetch
    if (hasOriginalDocument) {
      globalThis.document = originalDocument
    } else {
      delete globalThis.document
    }
    apiInit({})
  }
}
