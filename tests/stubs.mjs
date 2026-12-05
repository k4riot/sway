// Just enough browser for Sway's UI modules to load under Node's test runner.
// Logic is tested here; how things look is checked in a real browser (see tests/README.md).

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
};
globalThis.sessionStorage = globalThis.localStorage;

// Any DOM call returns a harmless object that accepts further calls.
const inert = () => new Proxy(function () {}, {
  get: (_t, k) => (k === Symbol.toPrimitive ? () => '' : k === 'then' ? undefined : inert()),
  apply: () => inert(),
  construct: () => inert(),
  set: () => true,
});
globalThis.document = inert();
globalThis.window = globalThis.window || {
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({ matches: false, addEventListener() {} }),
  __TAURI__: { core: { invoke: async () => null }, event: { listen: async () => () => {} } },
};
globalThis.matchMedia = globalThis.window.matchMedia;
globalThis.navigator ??= { userAgent: 'node', platform: 'Win32', clipboard: { writeText: async () => {} } };
globalThis.requestAnimationFrame ??= (f) => setTimeout(f, 16);
globalThis.HTMLElement ??= class {};
globalThis.Element ??= class {};
globalThis.Node ??= class {};
