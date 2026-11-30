import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCloudAdapter, onAuthChange } from './cloud';

// A tiny localStorage and fetch so the adapter runs in node.
const store = new Map();
// (Node 24 has a localStorage of its own that a plain assignment doesn't replace.)
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  },
});

const rec = (id, at) => ({ id, type: 'notes.note', updatedAt: at, data: {} });
const reply = (status, body) => Promise.resolve(new Response(JSON.stringify(body), { status }));

describe('cloud adapter outbox', () => {
  beforeEach(() => store.clear());
  afterEach(() => vi.restoreAllMocks());

  it('sends a write and leaves nothing queued', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(() => reply(200, { saved: 1 }));
    const a = createCloudAdapter('u1');
    await a.put(rec('r1', '2026-01-01T00:00:00.000Z'));
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).records[0].id).toBe('r1');
    expect(a.pending()).toBe(0);
  });

  it('keeps a write made offline and sends it on the next flush', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementationOnce(() => Promise.reject(new TypeError('offline')));
    const a = createCloudAdapter('u1');
    await a.put(rec('r1', '2026-01-01T00:00:00.000Z')); // no throw: it waits
    expect(a.pending()).toBe(1);
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => reply(200, { saved: 1 }));
    await a.flush();
    expect(a.pending()).toBe(0);
  });

  it('keeps a write made while signed out, and tells listeners', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => reply(401, { error: 'Signed out.' }));
    const heard = [];
    const stop = onAuthChange((u) => heard.push(u));
    const a = createCloudAdapter('u1');
    await a.put(rec('r1', '2026-01-01T00:00:00.000Z'));
    stop();
    expect(a.pending()).toBe(1);
    expect(heard).toEqual([null]);
  });

  it('drops a write the server refuses for good, instead of retrying forever', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => reply(400, { error: 'Record id missing.' }));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const a = createCloudAdapter('u1');
    await a.put(rec('r1', '2026-01-01T00:00:00.000Z'));
    expect(a.pending()).toBe(0);
  });

  it('pulls every page', async () => {
    const pages = [
      { records: [rec('a', '1'), rec('b', '2')], next: { at: '2', after: 'b' } },
      { records: [rec('c', '3')], next: null },
    ];
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(() => reply(200, pages.shift()));
    const got = await createCloudAdapter('u1').pullSince('0');
    expect(got.records.map((r) => r.id)).toEqual(['a', 'b', 'c']);
    expect(fetchMock.mock.calls[1][0]).toContain('at=2&after=b');
  });
});
