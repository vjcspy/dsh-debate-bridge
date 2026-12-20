/**
 * The bridge routes' admission rule, without a server: exactly which request
 * fields decide "local" (`src/host/route-auth.ts`). A tunnel forwards internet
 * traffic from a loopback source, so the rule reads the headers the request
 * arrived with, and every field it reads is pinned here.
 */
import { expect, test } from 'vitest'

import { isLocalBridgeRequest } from '../../src/host/route-auth.ts'

const LOOPBACK = '127.0.0.1:3080'

test('a loopback Host with no forwarding header is admitted', () => {
  expect(isLocalBridgeRequest({ host: LOOPBACK })).toBe(true)
})

test.each<[string, Record<string, string>]>([
  ['the public Host', { host: 'dsh.bluestone.systems' }],
  ['a missing Host', {}],
  ['cf-connecting-ip', { host: LOOPBACK, 'cf-connecting-ip': '203.0.113.7' }],
  ['cf-ray', { host: LOOPBACK, 'cf-ray': '8f00c0ffee000000-SIN' }],
  ['cf-visitor', { host: LOOPBACK, 'cf-visitor': '{"scheme":"https"}' }],
  ['cdn-loop', { host: LOOPBACK, 'cdn-loop': 'cloudflare' }],
  ['x-forwarded-for', { host: LOOPBACK, 'x-forwarded-for': '203.0.113.7' }],
  ['x-forwarded-host', { host: LOOPBACK, 'x-forwarded-host': 'dsh.bluestone.systems' }],
  ['x-forwarded-proto', { host: LOOPBACK, 'x-forwarded-proto': 'https' }],
  ['x-real-ip', { host: LOOPBACK, 'x-real-ip': '203.0.113.7' }],
  ['forwarded', { host: LOOPBACK, forwarded: 'for=203.0.113.7;proto=https' }],
  ['true-client-ip', { host: LOOPBACK, 'true-client-ip': '203.0.113.7' }],
  ['via', { host: LOOPBACK, via: '1.1 cloudflare' }],
  ['a cross-site sec-fetch-site', { host: LOOPBACK, 'sec-fetch-site': 'cross-site' }],
  ['a foreign Origin', { host: LOOPBACK, origin: 'https://dsh.bluestone.systems' }],
])('%s is refused', (_shape, headers) => {
  expect(isLocalBridgeRequest(headers)).toBe(false)
})
