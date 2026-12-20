/**
 * Admission for the five loopback verbs: a LOCAL request is anonymous, anything
 * else is refused.
 *
 * Why the routes need their own rule. Since `dsh-v0.3.0-rc.4` a raw
 * `webServer` route defaults to `auth: 'required'`
 * (`packages/host/webserver/src/index.ts:780-782`), i.e. an owner cookie. The
 * only caller of these verbs is the Aweave debate server, a credential-less
 * process on the same machine, so the default would break `aw debate`. Plain
 * `'anonymous'` is no answer either: a local tunnel (`cloudflared` connecting to
 * `127.0.0.1:3080`) delivers internet traffic from a loopback SOURCE, so a
 * loopback bind alone proved nothing, and the verbs were measured answering the
 * public internet on 2026-12-19.
 *
 * `WebAuthRequest` carries headers but no peer address, so the rule reads the
 * request the way it ARRIVED, through its headers only:
 *
 * - the `Host` names a loopback authority (one value, no path, userinfo, query
 *   or fragment characters), tested exactly as the connection package's own
 *   `isLoopbackHostname` (`packages/client/connection/src/loopback-hostname.ts:11-15`);
 * - no proxy, CDN or tunnel forwarding header is present
 *   ({@link FORWARDING_HEADERS}); a tunnel that keeps the public Host is already
 *   refused by the first rule, and one that rewrites Host to loopback still
 *   carries these;
 * - `sec-fetch-site`, when a browser sends it, is `same-origin` or `none`;
 * - `Origin`, when present, has the same authority as the `Host`.
 *
 * Residual: every input is a header. An ingress that rewrites `Host` to
 * loopback AND strips every forwarding header would pass. A shared-secret
 * header would close that, but it needs a caller change in another repository.
 *
 * @module dsh-debate-bridge/host/route-auth
 */

import type { WebAuthPolicy, WebAuthRequest } from '@deepseek-ai/dsh-host-webserver'

/** The header shapes a route policy and a raw handler receive. */
export type BridgeRequestHeaders = WebAuthRequest['headers']

/**
 * Headers a proxy, CDN or tunnel adds on the way in. Any one of them means the
 * request did not originate on this machine, whatever its `Host` says.
 */
export const FORWARDING_HEADERS: readonly string[] = [
  'cf-connecting-ip',
  'cf-ray',
  'cf-visitor',
  'cdn-loop',
  'x-forwarded-for',
  'x-forwarded-host',
  'x-forwarded-proto',
  'x-real-ip',
  'forwarded',
  'true-client-ip',
  'via',
]

/** `sec-fetch-site` values a same-origin or user-initiated browser request carries. */
const LOCAL_FETCH_SITES: ReadonlySet<string> = new Set(['same-origin', 'none'])

/** Characters a bare `host[:port]` authority never contains. */
const NON_AUTHORITY_CHARACTERS = /[\s/\\@?#]/u

/**
 * Whether a normalized URL hostname names the local loopback authority.
 *
 * The same test as the connection package's package-internal predicate, which
 * this plugin cannot import.
 * @param hostname - WHATWG URL hostname (IPv6 literals retain brackets).
 * @returns true for localhost, IPv6 loopback, or any IPv4 address in 127/8.
 */
export function isLoopbackHostname(hostname: string): boolean {
  if (hostname === 'localhost' || hostname === '[::1]') return true
  const parts = hostname.split('.')
  return parts.length === 4
    && parts[0] === '127'
    && parts.every(part => /^\d{1,3}$/u.test(part) && Number(part) <= 255)
}

/** Whether the headers are a Fetch `Headers` object rather than a plain record. */
function isFetchHeaders(headers: BridgeRequestHeaders): headers is Headers {
  return typeof (headers as Partial<Headers>).get === 'function'
    && typeof (headers as Partial<Headers>).has === 'function'
}

/**
 * Every value of one header, case-insensitively.
 * @param headers - a Fetch `Headers` object or a Node header record.
 * @param name - lower-case header name.
 * @returns the values, or `undefined` when the header is absent.
 */
function readHeader(headers: BridgeRequestHeaders, name: string): readonly string[] | undefined {
  if (isFetchHeaders(headers)) {
    const value = headers.get(name)
    return value === null ? undefined : [value]
  }
  let values: string[] | undefined
  for (const [key, value] of Object.entries(headers)) {
    if (value === undefined || key.toLowerCase() !== name) continue
    values ??= []
    if (typeof value === 'string') values.push(value)
    else values.push(...value)
  }
  return values
}

/**
 * The normalized authority of a loopback `Host`.
 * @param values - the request's `Host` values.
 * @returns `host[:port]` as a URL normalizes it, or `undefined` when the Host is
 *   missing, repeated, malformed or not loopback.
 */
function loopbackAuthority(values: readonly string[] | undefined): string | undefined {
  if (values?.length !== 1) return undefined
  const raw = values[0]?.trim().toLowerCase() ?? ''
  if (raw === '' || NON_AUTHORITY_CHARACTERS.test(raw)) return undefined
  let url: URL
  try {
    url = new URL(`http://${raw}`)
  } catch {
    return undefined
  }
  return isLoopbackHostname(url.hostname) ? url.host : undefined
}

/**
 * Whether one request is a local, direct call to the bridge.
 * @param headers - the request headers, as a policy or a handler receives them.
 * @returns true only when every rule in the module comment holds.
 */
export function isLocalBridgeRequest(headers: BridgeRequestHeaders): boolean {
  const authority = loopbackAuthority(readHeader(headers, 'host'))
  if (authority === undefined) return false
  if (FORWARDING_HEADERS.some(name => readHeader(headers, name) !== undefined)) return false

  const site = readHeader(headers, 'sec-fetch-site')
  if (site !== undefined && (site.length !== 1 || !LOCAL_FETCH_SITES.has(site[0]?.trim().toLowerCase() ?? ''))) {
    return false
  }

  const origin = readHeader(headers, 'origin')
  if (origin !== undefined) {
    if (origin.length !== 1) return false
    try {
      if (new URL(origin[0] ?? '').host !== authority) return false
    } catch {
      // `Origin: null` (an opaque origin) and any other unparsable value.
      return false
    }
  }
  return true
}

/**
 * The `auth` rule of every bridge route: anonymous for a local request, `deny`
 * (403) for anything else. The handlers apply {@link isLocalBridgeRequest} again
 * at entry, so the rule holds even on a host that ignores `auth`.
 * @param request - the host's authentication inputs.
 * @returns the route policy.
 */
export function bridgeRouteAuth(request: WebAuthRequest): WebAuthPolicy {
  return isLocalBridgeRequest(request.headers) ? 'anonymous' : 'deny'
}
