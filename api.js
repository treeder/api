/**
This is a wrapper around fetch that deals with auth tokens, cookies and marshalling and parsing JSON.
*/
export class API {
  /**
   * @param {*} options
   * @param {string} options.apiURL - The base URL for the API
   * @param {Object} options.headers - Header fields that you want to add to every request, like Authorization
   * @param {RequestCredentials} options.credentials - Optional fetch credentials mode ('same-origin', 'include', 'omit')
   */
  constructor(options = {}) {
    this.options = options
    this.cache = {}
  }

  /**
   * fetch calls the API and returns the response.
   * It will automatically add the Authorization header if it's not already set.
   * It will also automatically add the Content-Type header if it's not already set.
   * And it will stringify and parse JSON.
   *
   * @param url - either a full URL or a path that will be appended to the apiURL option
   * @param options - request options (method, body, formData, headers, credentials, raw, sessionCookie)
   */
  async fetch(url, options = {}) {
    let {
      method = 'GET',
      body = {},
      formData = null,
      headers = {},
      sessionCookie = '',
      raw = false,
      credentials,
    } = options

    // console.log("options:", options)

    method = method.toUpperCase()

    const effectiveCredentials = credentials !== undefined ? credentials : this.options.credentials
    const hasExplicitAuth = hasHeader(headers, 'authorization')

    headers = mergeHeaders(this.options.headers, headers)

    if (!hasHeader(headers, 'content-type')) {
      setHeader(headers, 'Content-Type', 'application/json')
    }

    if (!hasExplicitAuth) {
      // Modern fetch() sends cookies automatically for same-origin requests (credentials: 'same-origin').
      // For cross-origin HttpOnly cookie auth, pass credentials: 'include' (and configure CORS on the server).
      // Auth precedence: explicit Authorization header -> sessionCookie -> getToken() -> legacy non-HttpOnly 'session' cookie.
      if (sessionCookie && sessionCookie !== '') {
        // deprecated, should just pass in headers
        setHeader(headers, 'Authorization', `Cookie ${sessionCookie}`)
      } else if (this.options.getToken) {
        // deprecated, use constructor headers
        let token = await this.options.getToken()
        if (token) setHeader(headers, 'Authorization', 'Bearer ' + token)
      } else if (
        !hasHeader(headers, 'authorization') &&
        effectiveCredentials !== 'omit' &&
        typeof document !== 'undefined'
      ) {
        // Legacy fallback for apps using non-HttpOnly 'session' cookies;
        // cleanly no-ops when 'session' is HttpOnly (not visible in document.cookie).
        let c = getCookie('session')
        if (c) {
          setHeader(headers, 'Authorization', `Cookie ${c}`)
        }
      }
    }

    let apiURL = this.options.apiURL || ''
    let data = {
      method: method,
      headers: headers,
    }
    if (effectiveCredentials) {
      data.credentials = effectiveCredentials
    }
    url = url.startsWith('http') ? url : apiURL + url
    // console.log("calling api:", url)
    if (formData) {
      data.body = formData
      deleteHeader(headers, 'content-type') // see https://github.com/github/fetch/issues/505#issuecomment-293064470
    } else if (body instanceof FormData) {
      data.body = body
      deleteHeader(headers, 'content-type')
    } else if (!(method === 'GET' || method === 'HEAD')) {
      if (body) {
        data.body = JSON.stringify(body)
      }
    }
    try {
      let response = await fetch(url, data)
      if (!response.ok) {
        // console.log("RESPONSE STATUS:", response.status)
        // console.log(response.headers.get('Content-Type'));
        let ct = response.headers.get('Content-Type')
        if (ct && ct.includes('application/json')) {
          let j = await response.json()
          // console.log("j:", j)
          if (j.error) {
            if (j.error.message) {
              throw new APIError(j.error.message, { status: response.status, data: j, cause: j.error })
            } else {
              // assume "error" is a string
              throw new APIError(j.error.toString(), { status: response.status, data: j, cause: j.error })
            }
          } else {
            throw new APIError(JSON.stringify(j), { status: response.status, data: j })
          }
        } else {
          throw new APIError(await response.text(), { status: response.status })
        }
      }
      if (raw === true) {
        return response
      }
      let ob = await response.json()
      return ob
    } catch (e) {
      // console.log("CAUGHT ERROR:", e)
      throw e
    }
  }

  async fetchAndCache(url, options) {
    if (options && options.method && options.method.toUpperCase() != 'GET') {
      // only cache GET requests
      return await this.fetch(url, options)
    }
    let key = url
    // console.log('fetchAndCache', key)
    if (Object.hasOwn(this.cache, key)) {
      let r = await this.cache[key]
      // console.log('in cache', key, r)
      if (r instanceof Error) {
        throw r
      }
      return r
    }
    try {
      let p = this.fetch(url, options)
      this.cache[key] = p
      let r = await p
      return r
    } catch (e) {
      // also going to cache exceptions too. They should hopefully be APIError's
      this.cache[key] = e
      throw e
    }
  }
}

// default Api instance
const defaultAPI = new API()
const api = defaultAPI.fetch.bind(defaultAPI)
let apiURL = defaultAPI.options.apiURL

/**
 * // options:
 * @param apiURL = '' // set an API prefix so you don't have to pass in the full URL each time
 * @param headers = {} // headers to add to every request
 * @param credentials = undefined // optional fetch credentials mode ('same-origin', 'include', 'omit')
 * @param getToken = null // you can set this and the it MUST have a getToken() function that returns a promise. This will be passed in as a Bearer token.
 */
export function apiInit(options = {}) {
  defaultAPI.options = options
  apiURL = options.apiURL
}

export function getCookie(name) {
  if (typeof document === 'undefined' || !document.cookie) {
    return undefined
  }
  const value = `; ${document.cookie}`
  const parts = value.split(`; ${name}=`)
  if (parts.length === 2) return parts.pop().split(';').shift()
}

function hasHeader(headers, name) {
  if (!headers) return false
  const lower = name.toLowerCase()
  return Object.keys(headers).some((k) => k.toLowerCase() === lower && Boolean(headers[k]))
}

function deleteHeader(headers, name) {
  if (!headers) return
  const lower = name.toLowerCase()
  for (const k of Object.keys(headers)) {
    if (k.toLowerCase() === lower) {
      delete headers[k]
    }
  }
}

function setHeader(headers, name, value) {
  deleteHeader(headers, name)
  headers[name] = value
}

function mergeHeaders(base, override) {
  const merged = {}
  for (const source of [base, override]) {
    if (!source) continue
    for (const [k, v] of Object.entries(source)) {
      deleteHeader(merged, k)
      merged[k] = v
    }
  }
  return merged
}

class APIError extends Error {
  constructor(message, options = {}) {
    // matches standard Error and Response
    super(message, options)
    // console.log("OPTIONS TYPE:", typeof options, options instanceof Object, options instanceof Number)
    if (Number.isInteger(options) || options instanceof Number) {
      this.options = { status: options }
    } else if (options instanceof Object) {
      this.options = options
    } else {
      // if it's anything else, it's probably bad
      throw new Error('Invalid options for APIError')
    }
  }

  get status() {
    return this.options.status
  }
  get data() {
    return this.options.data
  }

  toString() {
    return super.toString()
  }

  toJSON() {
    return {
      message: this.message,
      // todo: return status too?
    }
  }
}

export { api, APIError, apiURL }
export default api
