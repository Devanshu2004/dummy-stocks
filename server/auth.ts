import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'

export const hashKey = (key: string) => createHash('sha256').update(key).digest('hex')
export const makeKey = () => `ds_live_${randomBytes(24).toString('base64url')}`

const same = (a: Buffer, b: Buffer) => a.length === b.length && timingSafeEqual(a, b)

/** `stored` is "salt:hash" in hex, made by `npm run owner:passcode`. */
export function passcodeMatches(passcode: string, stored: string): boolean {
  const [salt, hash] = stored.split(':')
  if (!salt || !hash) return false
  return same(scryptSync(passcode, Buffer.from(salt, 'hex'), 32), Buffer.from(hash, 'hex'))
}

const DAYS = 30
export const COOKIE = 'ds_owner'
const sign = (value: string, secret: string) => createHmac('sha256', secret).update(value).digest('base64url')

export function sessionCookie(secret: string, now: number, secure: boolean): string {
  const until = String(now + DAYS * 86_400_000)
  return `${COOKIE}=${until}.${sign(until, secret)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${DAYS * 86_400}${secure ? '; Secure' : ''}`
}
export const clearCookie = `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`

export function hasSession(req: Request, secret: string, now: number): boolean {
  const raw = (req.headers.get('cookie') ?? '').split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1)
  const [until, mac] = raw?.split('.') ?? []
  if (!until || !mac || !(Number(until) > now)) return false
  return same(Buffer.from(mac), Buffer.from(sign(until, secret)))
}
