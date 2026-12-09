import type { DeviceContext } from '@entifix/business';
import { DEVICE_COOKIE } from '@entifix/core';
import { type NextRequest, type NextResponse, userAgent } from 'next/server';

/** Two years: long enough that a familiar browser stays familiar. */
const DID_MAX_AGE = 60 * 60 * 24 * 730;

/**
 * Mint an unguessable device id.
 *
 * `crypto.getRandomValues` rather than `node:crypto`, so this module also runs
 * on the edge runtime.
 */
const mintDeviceId = (): string => {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
};

/** The /24 of a dotted v4 address, or `undefined` when it is not one. */
const truncateV4 = (ip: string): string | undefined => {
  const octets = ip.split('.');
  return octets.length === 4 && octets.every(octet => /^\d{1,3}$/.test(octet))
    ? `${octets.slice(0, 3).join('.')}.0`
    : undefined;
};

/**
 * The first four groups of a v6 address, its /64, or `undefined` when it is
 * not one. A `::` is expanded first: `2001:db8::1` has its host in the second
 * half, and taking the first four groups as written would keep it.
 */
const truncateV6 = (ip: string): string | undefined => {
  const halves = ip.split('::');
  if (halves.length > 2) return undefined;
  const groupsOf = (half: string | undefined) =>
    half === undefined || half === '' ? [] : half.split(':');
  const head = groupsOf(halves[0]);
  const tail = groupsOf(halves[1]);
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return undefined;
  const groups = [...head, ...Array<string>(missing).fill('0'), ...tail];
  if (!groups.every(group => /^[\da-f]{1,4}$/i.test(group))) return undefined;
  return `${groups.slice(0, 4).join(':')}::`;
};

/**
 * Reduce a client IP to its /24 (or the v6 /64).
 *
 * Enough to notice "this sign-in came from somewhere else", without keeping a
 * precise location against every session. A v4 address written as v6
 * (`::ffff:203.0.113.42`, what a dual-stack socket reports) is a v4 address,
 * and is reduced as one: read as v6 it kept every octet.
 */
export const truncateIp = (ip: string | undefined): string | undefined => {
  if (ip === undefined || ip === '') return undefined;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped !== null) return truncateV4(mapped[1] as string);
  return ip.includes(':') ? truncateV6(ip) : truncateV4(ip);
};

/**
 * The client IP as the proxy reports it.
 *
 * `x-forwarded-for` is client-controlled unless a trusted proxy overwrites it,
 * which is why the value is only ever a label — see {@link DeviceContext}.
 */
const clientIp = (request: NextRequest): string | undefined => {
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded !== null) return forwarded.split(',')[0]?.trim();
  return request.headers.get('x-real-ip') ?? undefined;
};

/**
 * Read (or mint) the device context for a request.
 *
 * Parsing uses `userAgent()` from `next/server` — already bundled with Next, so
 * no dependency is added, and notably not `ua-parser-js`, whose v2 is
 * AGPL/dual-licensed.
 *
 * Returns `issued` when the id had to be minted, so the caller knows to write
 * the cookie onto its response.
 */
export const readDeviceContext = (
  request: NextRequest,
): { device: DeviceContext; issued: boolean } => {
  const existing = request.cookies.get(DEVICE_COOKIE)?.value;
  const deviceId = existing ?? mintDeviceId();
  const agent = userAgent(request);

  return {
    device: {
      deviceId,
      browser: agent.browser.name,
      os: agent.os.name,
      type: agent.device.type ?? 'desktop',
      ip: truncateIp(clientIp(request)),
    },
    issued: existing === undefined,
  };
};

/**
 * Persist the device id.
 *
 * `httpOnly` because nothing in the browser needs to read it, and `lax` so it
 * still arrives on the top-level navigation back from a sign-in.
 */
export const applyDeviceCookie = (
  response: NextResponse,
  deviceId: string,
): NextResponse => {
  response.cookies.set(DEVICE_COOKIE, deviceId, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: DID_MAX_AGE,
  });
  return response;
};
