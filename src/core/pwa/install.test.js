import { describe, it, expect, vi, beforeEach } from 'vitest';

/** The module listens on window as soon as it loads, so each test gets a fresh one. */
async function fresh({ app = false, stored = null } = {}) {
  const on = {};
  const store = { 'daybook.installed': stored };
  vi.stubGlobal('window', {
    navigator: {}, matchMedia: () => ({ matches: app, addEventListener() {}, removeEventListener() {} }),
    addEventListener: (type, f) => { on[type] = f; },
  });
  vi.stubGlobal('localStorage', {
    getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; }, removeItem: (k) => { delete store[k]; },
  });
  vi.resetModules();
  return { on, ...(await import('./install')) };
}

describe('install', () => {
  beforeEach(() => vi.unstubAllGlobals());

  it('shows the steps until the browser offers, then Install', async () => {
    const { on, installState } = await fresh();
    expect(installState()).toBe('steps');
    const preventDefault = vi.fn();
    on.beforeinstallprompt({ preventDefault });
    expect(preventDefault).toHaveBeenCalled();
    expect(installState()).toBe('ready');
  });

  it('remembers it was installed, and offers again once it is removed', async () => {
    const { on, installState } = await fresh();
    on.appinstalled();
    expect(installState()).toBe('installed');
    on.beforeinstallprompt({ preventDefault() {} });
    expect(installState()).toBe('ready');
  });

  it('never offers inside the app', async () => {
    expect((await fresh({ app: true })).installState()).toBe('app');
  });

  it('names the right menu for each browser', async () => {
    const { installSteps } = await fresh();
    const chrome = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0.0.0 Safari/537.36';
    expect(installSteps(chrome, false)).toMatch(/Chrome/);
    expect(installSteps(`${chrome} Edg/140.0.0.0`, false)).toMatch(/Edge/);
    expect(installSteps('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', true)).toMatch(/Share/);
  });
});
