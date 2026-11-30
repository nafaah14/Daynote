import { describe, expect, it } from 'vitest';
import { clearCookie, hashPassword, readCookie, sessionCookie, verifyPassword } from './session.js';

describe('passwords', () => {
  it('verifies the right password and refuses others', async () => {
    const stored = await hashPassword('correct horse');
    expect(stored.startsWith('pbkdf2$100000$')).toBe(true);
    expect(await verifyPassword('correct horse', stored)).toBe(true);
    expect(await verifyPassword('correct hors', stored)).toBe(false);
  });

  it('salts every hash', async () => {
    expect(await hashPassword('same')).not.toBe(await hashPassword('same'));
  });

  it('refuses a missing or malformed hash (account moved from Firebase, not signed in yet)', async () => {
    expect(await verifyPassword('x', null)).toBe(false);
    expect(await verifyPassword('x', 'sha1$abc')).toBe(false);
  });
});

describe('cookies', () => {
  const req = (url, cookie) => new Request(url, { headers: cookie ? { cookie } : {} });

  it('reads the session cookie among others', () => {
    expect(readCookie(req('https://a.dev/', 'x=1; daybook_session=abc%2B; y=2'))).toBe('abc+');
    expect(readCookie(req('https://a.dev/'))).toBe(null);
  });

  it('is Secure everywhere but localhost', () => {
    expect(sessionCookie(req('https://daynote-bvc.pages.dev/api'), 't')).toContain('; Secure');
    expect(sessionCookie(req('http://127.0.0.1:8788/api'), 't')).not.toContain('Secure');
    expect(sessionCookie(req('https://x.dev/'), 't')).toContain('HttpOnly');
    expect(clearCookie(req('https://x.dev/'))).toContain('Max-Age=0');
  });
});
