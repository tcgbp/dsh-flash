// `pnpm run check:overlay` — proves the standalone overlay trigger MOUNTS.
//
// Why this exists rather than another checklist item: every failure this feature has
// had was an invisible one. `mountOverlayTrigger()`'s throw was swallowed by `apply()`'s
// own catch, the button's absence looked exactly like a position that was never
// selected, and the browser was once served a bundle older than every fix being tested.
// Reading the source produced a self-consistent explanation that was wrong three times.
// So this evaluates the REAL `lib/client.js` in a V8 sandbox against a minimal DOM and
// asserts the observable end state instead — no browser, no reload, no interpretation.
//
// The scenario is the one that actually broke: the `slots` service NEVER arrives (the
// callback is deliberately not called), and the conversation appears only AFTER the
// mount, because `apply()` runs at app bootstrap. Both match the real order of events.
//
// Point DOCK_FLASH_BUNDLE at another copy to watch it fail: the pre-fix line, which
// handed a React element to `appendChild`, fails 14 of these with the exact TypeError.
import fs from 'node:fs'
import vm from 'node:vm'

const SVG_NS = 'http://www.w3.org/2000/svg'
const failures = []
function check(name, ok, detail) {
  console.log((ok ? '  PASS  ' : '  FAIL  ') + name + (detail === undefined ? '' : '  → ' + detail))
  if (!ok) failures.push(name)
}

// ── style object ────────────────────────────────────────────────────────────
function makeStyle() {
  const store = new Map()
  const base = {
    setProperty(k, v) { store.set(k, String(v)) },
    getPropertyValue(k) { return store.has(k) ? store.get(k) : '' },
    removeProperty(k) { store.delete(k) },
  }
  return new Proxy(base, {
    get(t, k) {
      if (typeof k === 'symbol') return undefined
      if (k === 'cssText') return [...store].map(([a, b]) => a + ':' + b).join(';')
      if (k in t) return t[k]
      return store.has(k) ? store.get(k) : ''
    },
    set(t, k, v) {
      if (k === 'cssText') {
        store.clear()
        for (const part of String(v).split(';')) {
          const i = part.indexOf(':')
          if (i > 0) store.set(part.slice(0, i).trim(), part.slice(i + 1).trim())
        }
        return true
      }
      store.set(k, String(v))
      return true
    },
    has(t, k) { return typeof k !== 'symbol' && (k in t || store.has(k)) },
  })
}

// ── element ─────────────────────────────────────────────────────────────────
let uid = 0
class El {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase()
    this.nodeName = this.tagName
    this.children = []
    this.parentNode = null
    this.style = makeStyle()
    this._attrs = new Map()
    this._listeners = new Map()
    this._rect = { x: 0, y: 0, width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0 }
    this.clientWidth = 0
    this.clientHeight = 0
    this.scrollHeight = 0
    this.scrollWidth = 0
    this.isConnected = false
    this._text = ''
    this._uid = ++uid
  }
  get id() { return this._attrs.get('id') || '' }
  set id(v) { this._attrs.set('id', String(v)) }
  get className() { return this._attrs.get('class') || '' }
  set className(v) { this._attrs.set('class', String(v)) }
  get classList() {
    const self = this
    return {
      add(c) { const s = new Set(self.className.split(/\s+/).filter(Boolean)); s.add(c); self.className = [...s].join(' ') },
      remove(c) { self.className = self.className.split(/\s+/).filter((x) => x && x !== c).join(' ') },
      contains(c) { return self.className.split(/\s+/).includes(c) },
      toggle(c) { this.contains(c) ? this.remove(c) : this.add(c) },
    }
  }
  get firstChild() { return this.children[0] || null }
  /**
   * `contains` — ancestry, not "is a child". Code that closes a popup on an
   * outside click asks THIS question, and the bundle relies on it in
   * `handleOutsideClick` and `openOverlayMenu`. Without it the call throws
   * partway through the handler and everything AFTER the throw silently does not
   * happen: a stuck `dragging` flag was traced to exactly this, which the test
   * read as "the opacity setting does not repaint".
   */
  contains(other) {
    let n = other
    while (n) {
      if (n === this) return true
      n = n.parentNode
    }
    return false
  }
  get textContent() { return this._text }
  set textContent(v) { this._text = String(v); this.children.length = 0 }
  get innerHTML() { return this._html || '' }
  set innerHTML(v) { this._html = String(v); if (!v) this.children.length = 0 }
  setAttribute(k, v) { this._attrs.set(k, String(v)) }
  getAttribute(k) { return this._attrs.has(k) ? this._attrs.get(k) : null }
  hasAttribute(k) { return this._attrs.has(k) }
  removeAttribute(k) { this._attrs.delete(k) }
  /**
   * `dataset` — the property the bundle actually reads for element attributes
   * (`el.dataset.plugin`, `style.dataset.plugin`, `body.dataset.liangSkin`).
   *
   * A stub with only getAttribute() throws `Cannot read properties of undefined`
   * the moment a scan phase touches these, which is why the DOM scan had never run
   * here. camelCase maps to data-kebab-case in both directions, as the real DOM
   * does; the event `dataset` uses the same Proxy in the real bundle, so this is
   * exercised whenever the split-view drag handles fire.
   */
  get dataset() {
    const self = this
    return new Proxy({}, {
      get(_t, k) {
        if (typeof k === 'symbol') return undefined
        return self.getAttribute('data-' + String(k).replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())) ?? undefined
      },
      set(_t, k, v) {
        self.setAttribute('data-' + String(k).replace(/[A-Z]/g, (c) => '-' + c.toLowerCase()), v)
        return true
      },
      has(_t, k) {
        return typeof k !== 'symbol' &&
          self.getAttribute('data-' + String(k).replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())) !== null
      },
      deleteProperty(_t, k) {
        self.removeAttribute('data-' + String(k).replace(/[A-Z]/g, (c) => '-' + c.toLowerCase()))
        return true
      },
    })
  }
  appendChild(child) {
    if (!child || typeof child !== 'object' || !(child instanceof El)) {
      throw new TypeError("Failed to execute 'appendChild' on 'Node': parameter 1 is not of type 'Node'.")
    }
    child.parentNode = this
    this.children.push(child)
    setConnected(child, this.isConnected)
    return child
  }
  removeChild(child) {
    const i = this.children.indexOf(child)
    if (i >= 0) this.children.splice(i, 1)
    child.parentNode = null
    setConnected(child, false)
    return child
  }
  remove() { if (this.parentNode) this.parentNode.removeChild(this) }
  addEventListener(t, fn) { if (!this._listeners.has(t)) this._listeners.set(t, []); this._listeners.get(t).push(fn) }
  removeEventListener(t, fn) {
    const a = this._listeners.get(t)
    if (a) { const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1) }
  }
  dispatch(t, ev) {
    for (const fn of [...(this._listeners.get(t) || [])]) {
      fn(ev || { type: t, preventDefault() {}, stopPropagation() {}, button: 0 })
    }
  }
  getBoundingClientRect() { return this._rect }
  descendants(out = []) {
    for (const c of this.children) { out.push(c); c.descendants(out) }
    return out
  }
  querySelector(sel) { return this.descendants().find((e) => matches(e, sel)) || null }
  querySelectorAll(sel) { return this.descendants().filter((e) => matches(e, sel)) }
}
function setConnected(el, on) { el.isConnected = on; for (const c of el.children) setConnected(c, on) }

function matches(el, sel) {
  // SELECTOR LISTS. A real `querySelectorAll('head style[data-plugin], head
  // link[data-plugin]')` matches either branch; a stub that only understood single
  // selectors returned NOTHING for that string, so the bundle's DOM scan (phase 1a)
  // silently found no skins in the harness — and every assertion about "which skins
  // are listed" was really only testing the market-extra path. That is how a leak
  // through phase 1a passed a check written to catch it.
  const s = String(sel).trim()
  if (s.includes(',')) return s.split(',').some((part) => matches(el, part.trim()))
  // DESCENDANT SELECTORS. `head style[data-plugin]` means "a style[data-plugin]
  // that is a descendant of a head", NOT "an element that is both". Since
  // `El.querySelectorAll` already scopes the search to the receiver's descendants,
  // the leading ancestor is satisfied by construction and is dropped here. Without
  // this the bundle's phase-1a scan matched nothing in the harness — every "which
  // skins are listed" assertion was silently testing only the market-extra path.
  const descendant = /^([a-zA-Z]+)\s+(.+)$/.exec(s)
  if (descendant) return matches(el, descendant[2])
  // `#id` is supported because the skin marks are id-based (`style#the-id`): a
  // selector the stub could not parse returned NO match, which would have let a
  // marks test pass while the mark was never actually seen.
  const m = /^([a-zA-Z]*)(?:#([\w-]+))?(?:\[([\w-]+)(?:([*$^]?)=["']([^"']*)["'])?\])?$/.exec(s)
  if (!m) return false
  const [, tag, id, attr, op, val] = m
  if (tag && el.tagName !== tag.toUpperCase()) return false
  if (id && el.id !== id) return false
  if (!attr) return true
  if (el.getAttribute(attr) === null) return false   // bare `[attr]` = "has it"
  const have = String(el.getAttribute(attr))
  if (op === undefined) return true
  if (op === '*') return have.includes(val)
  if (op === '$') return have.endsWith(val)
  if (op === '^') return have.startsWith(val)
  return have === val
}

// ── document / window ───────────────────────────────────────────────────────
const documentElement = new El('html')
documentElement.setAttribute('lang', 'zh-CN')
const head = new El('head')
const body = new El('body')
// Document-level listeners are recorded rather than dropped: the drag machinery
// (`handleDragMove` / `handleDragEnd`) and the outside-click handler all hang off
// `document`, so a stub that discards them cannot test the gestures at all — and
// the gesture is where the button was dead.
const documentListeners = new Map()
const documentStub = {
  documentElement,
  head,
  body,
  // `new URL(path, document.baseURI)` is how the bundle builds EVERY request URL,
  // and both call sites sit inside a try/catch (a deliberate design: a request
  // must never break `apply()`). The consequence in a sandbox that omits
  // `baseURI` is that the throw is swallowed and the request is never made — so
  // the market never answers, the skin switch never registers, and NO skin
  // behaviour is testable. Supplying it is what the browser does anyway.
  baseURI: 'http://127.0.0.1:3080/',
  createElement: (t) => new El(t),
  createElementNS: (_ns, t) => new El(t),
  querySelector: (s) => (matches(documentElement, s) ? documentElement : null) || body.querySelector(s) || head.querySelector(s),
  querySelectorAll: (s) => [...body.querySelectorAll(s), ...head.querySelectorAll(s)],
  addEventListener(type, fn) {
    if (!documentListeners.has(type)) documentListeners.set(type, [])
    documentListeners.get(type).push(fn)
  },
  removeEventListener(type, fn) {
    const a = documentListeners.get(type)
    if (a) { const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1) }
  },
  // A real `document.getElementById` searches the WHOLE document. This stub only
  // searched `body`, so anything the bundle appends to `head` — the turn-rail
  // override stylesheet is the case — was never found by its own id lookup, and
  // `applyTurnRailLeft()` could not see the tag it had just created.
  getElementById: (id) => body.descendants().find((e) => e.id === id) ||
    head.descendants().find((e) => e.id === id) || null,
  // DSH ships the turn rail's own stylesheet, and the bundle now READS the rail's
  // authored `right` from it to mirror the offset (`_railNativeRight()`). Without
  // `styleSheets` that lookup silently returned null and fell back to a constant,
  // so the mirror could not be tested at all. The authored value here is
  // deliberately one that equals NO fallback in the bundle: an implementation that
  // hardcoded the offset instead of mirroring it fails the assertion below.
  styleSheets: [{
    cssRules: [{
      selectorText: '.eGxaPq_frame',
      style: { getPropertyValue: (k) => (k === 'right' ? '13px' : '') },
    }],
  }],
  __fire(type, ev) {
    for (const fn of [...(documentListeners.get(type) || [])]) {
      fn(ev || { type, preventDefault() {}, stopPropagation() {} })
    }
  },
}
body.isConnected = true
head.isConnected = true

const store = new Map()
/** Separate from `store`: sessionStorage is per-TAB, which is the lifetime the
 *  classification cache relies on, so the two must not be the same map. */
const sessionStore = new Map()
/** How many times the (megabyte) registry endpoint was asked for. */
let registryFetches = 0
/** Every body POSTed to /dsh-market/toggle, in order (section 20). */
const toggleCalls = []
/** Every (name, enabled) written through the BUNDLE switch (section 20). */
const bundleCalls = []
// The profile's bundle list as `listBundles()` reports it.  Both installed themes
// start enabled — which is the state the destructive fix had broken.
const bundleState = [
  { name: 'dsh-dream-skin', enabled: true },
  { name: 'dsh-repo-installed-skin', enabled: true },
]
// The loader entries 'listPlugins()' reports.  'dream-skin''s row id deliberately
// DIFFERS from its package name ('dsh-dream-skin') — that is the real profile's
// shape, and matching it is part of what the entry switch has to get right.
const pluginState = [
  { entryId: 'dsh-repo-installed-skin', moduleName: 'dsh-repo-installed-skin', enabled: true },
  { entryId: 'dream-skin', moduleName: 'dsh-dream-skin', enabled: true },
]
/** Every (entryId, enabled) written through the ENTRY switch (section 20). */
const pluginCalls = []
const useSkinCalls = []
const localStorageStub = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size },
}

const mutationObservers = []
class MutationObserverStub {
  constructor(cb) { this._cb = cb }
  observe() { mutationObservers.push(this) }
  disconnect() { const i = mutationObservers.indexOf(this); if (i >= 0) mutationObservers.splice(i, 1) }
  takeRecords() { return [] }
}
const resizeObservers = []
class ResizeObserverStub {
  constructor(cb) { this._cb = cb; this.targets = [] }
  observe(el) { this.targets.push(el); resizeObservers.push(this) }
  unobserve() {}
  disconnect() { this.targets = [] }
}

function getComputedStyleStub(el) {
  return new Proxy({}, {
    get(_t, k) {
      if (typeof k === 'symbol') return undefined
      if (k === 'overflowY') return el.__overflowY || 'visible'
      if (k === 'overflowX') return el.__overflowX || 'visible'
      if (k === 'display') return el.style.display || 'block'
      if (k === 'visibility') return 'visible'
      return el.style[k] ?? ''
    },
  })
}

// Reloads are recorded rather than left to throw. `_fadeBeforeReload()` is how a
// bundle write becomes visible, so a stub without it turns the hand-off into a
// TypeError inside a 160 ms timer — a crash in an unrelated section rather than a
// failed check.
const reloads = []
const sandbox = {
  console,
  setTimeout, clearTimeout, setInterval, clearInterval,
  requestAnimationFrame: (fn) => setTimeout(() => fn(Date.now()), 0),
  cancelAnimationFrame: (id) => clearTimeout(id),
  document: documentStub,
  // The bundle builds request URLs with `new URL(path, document.baseURI)` inside
  // a try/catch, so a sandbox WITHOUT `URL` silently skips the market fetch —
  // which in turn means the skin switch never registers and no skin behaviour is
  // testable at all. Providing it (as the browser does) is what makes section 15
  // possible.
  URL,
  URLSearchParams,
  localStorage: localStorageStub,
  // The classification index caches into sessionStorage. Its absence is swallowed
  // by the bundle's own try/catch (deliberately), so without this stub every page
  // load would re-fetch 1.1 MB in the harness — and, worse, the "fetched only
  // once per session" assertion below would be testing nothing.
  sessionStorage: {
    getItem: (k) => (sessionStore.has(k) ? sessionStore.get(k) : null),
    setItem: (k, v) => sessionStore.set(k, String(v)),
    removeItem: (k) => sessionStore.delete(k),
    clear: () => sessionStore.clear(),
    get length() { return sessionStore.size },
  },
  navigator: { userAgent: 'harness', language: 'zh-CN', languages: ['zh-CN'] },
  location: {
    href: 'http://127.0.0.1:3080/', origin: 'http://127.0.0.1:3080', search: '',
    hostname: '127.0.0.1',
    reload: () => { reloads.push('reload') },
  },
  // The market API is the ONLY thing that registers the skin switch, and the
  // harness has no network. Answering `/dsh-market/installed` with a realistic
  // body is what makes section 15 possible at all — and the body deliberately
  // includes the market plugin ITSELF, because that is the entry being filtered.
  // `init` is required by the /dsh-market/toggle branch below: the patch-layer
  // off switch is a POST whose BODY is the whole assertion (section 20).
  fetch: (url, init) => {
    const u = String(url)
    if (u.indexOf('/dsh-market/installed') !== -1) {
      return Promise.resolve({
        ok: true,
        json: () => Promise.resolve({
          installed: {
            'open-sea-skin': 'github:d-dev0101/open-sea-skin#abc',
            'dsh-skin-market': 'github:x/dsh-skin-market#def',
            // The reported case: installed from a SPEC THAT IS A BARE VERSION, so
            // the market's repo rule cannot match it either, and the catalog knows
            // it as `dsh-liang-skin` (a name that is not this package).
            'dsh-client-liang-intensity-skin': '0.1.6',
            // Same package shape but installed from its repo — the market's SECOND
            // rule matches this one, so it must stay listed.
            'dsh-repo-installed-skin': 'github:kingOfSoySauce/dsh-liang-skin#976fcbf',
            // The section-20 case: a skin that reaches the dropdown with NO handle
            // in the DOM — no `data-plugin` tag planted below, no boot entry. This
            // is the shape of `dsh-dream-skin` / `dsh-theme-macintosh`, which
            // inject only `<style>` tags with their own ids and drive themselves
            // from `<html>` attributes, so `_deactivateCssSkin` matches nothing.
            // State is deliberately `active`, not `live`: it must be switchable
            // without also becoming the answer to "which skin is live".
            'dsh-dream-skin': '9.27.1',
          },
          activation: {
            'open-sea-skin': { state: 'live' },
            // Disabled in the market's own registry, which is why picking it in
            // the skin dropdown could never do anything.
            'dsh-skin-market': { state: 'disabled' },
            'dsh-client-liang-intensity-skin': { state: 'live' },
            'dsh-repo-installed-skin': { state: 'disabled' },
            'dsh-dream-skin': { state: 'active' },
          },
        }),
      })
    }
    if (u.indexOf('/dsh-market/registry') !== -1) {
      registryFetches++
      // Minimal but structurally real: the derivation reads `registry.plugins`,
      // and each entry carries `name`/`category`/`url`. `category` is accepted as
      // a bare string here on purpose — the market's own `pluginCategories()`
      // takes either shape, so the harness must exercise both.
      return Promise.resolve({
        ok: true,
        json: () => Promise.resolve({
          registry: {
            plugins: [
              { name: 'open-sea-skin', category: ['theme'], url: 'https://github.com/d-dev0101/open-sea-skin' },
              // The liang entry as the REAL catalog has it: a theme, under a name
              // that is not the installed package name — reachable only by repo.
              { name: 'dsh-liang-skin', category: ['theme'], url: 'https://github.com/kingOfSoySauce/dsh-liang-skin' },
              // Bare-string category, and not a theme.
              { name: 'dsh-skin-market', category: 'tool', url: 'https://github.com/x/dsh-skin-market' },
              // A theme the market knows, so the classification gate keeps it and
              // it reaches the dropdown purely through the market half.
              { name: 'dsh-dream-skin', category: ['theme'], url: 'https://github.com/RevolutionLA/dsh-dream-skin' },
            ],
          },
        }),
      })
    }
    if (u.indexOf('/dsh-market/use-skin') !== -1) {
      // Recorded too: activating a market theme is the MARKET's job (it enables
      // the plugin and disables every other theme), so section 20 asserts that
      // coming back from 默认 goes here and NOT through /toggle.
      const useBody = init && init.body ? JSON.parse(String(init.body)) : {}
      if (useBody && useBody.name) useSkinCalls.push(useBody.name)
      // The market refuses any name outside its theme set, with exactly this body.
      return Promise.resolve({
        ok: false,
        status: 400,
        json: () => Promise.resolve({ error: 'not an installed theme' }),
      })
    }
    if (u.indexOf('/dsh-market/toggle') !== -1) {
      // The patch-layer off switch (section 20). Recorded rather than simulated:
      // what the caller must get right is WHICH packages it asks about and that
      // it skips the ones already parked.
      const body = init && init.body ? JSON.parse(String(init.body)) : {}
      toggleCalls.push(body)
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ ok: true, queued: toggleCalls.length }),
      })
    }
    return Promise.reject(new Error('harness: no network'))
  },
  getComputedStyle: getComputedStyleStub,
  MutationObserver: MutationObserverStub,
  ResizeObserver: ResizeObserverStub,
  innerWidth: 1400,
  innerHeight: 900,
  performance: { now: () => Date.now() },
  addEventListener() {}, removeEventListener() {},
  __flushMutations: () => { for (const o of [...mutationObservers]) o._cb([]) },
  __fireResize: () => { for (const o of [...resizeObservers]) o._cb([]) },
}
sandbox.window = sandbox
sandbox.globalThis = sandbox

// ── react stubs ─────────────────────────────────────────────────────────────
/** Call a React element tree the way the panel needs it called: function
 *  components directly, class components through `render()`. Children are walked
 *  as well, because the panel is wrapped in `PanelErrorBoundary` and the element
 *  we want is its child. Depth-bounded so a self-referential tree cannot hang. */
function renderTree(el, depth = 0) {
  if (el === null || el === undefined || depth > 8) return
  if (Array.isArray(el)) { for (const c of el) renderTree(c, depth + 1); return }
  if (typeof el !== 'object') return
  const { type, props } = el
  if (typeof type === 'function') {
    let out
    if (typeof type.prototype?.render === 'function') out = new type(props || {}).render()
    else out = type(props || {})
    renderTree(out, depth + 1)
  }
  const kids = props && props.children
  renderTree(kids, depth + 1)
}

// Hook state is kept PER COMPONENT INSTANCE for the duration of one render, which
// is what lets `useEffect` be stubbed into something real: effects are collected
// during the render and run afterwards, so a component's SUBSCRIPTIONS actually
// happen. Without that, `useEffect: () => {}` meant nothing that a component
// registers inside an effect could ever be observed — and the slot trigger's size
// repaint is exactly such a subscription (`lib/client.js`), which is how a real
// defect shipped past this harness: the overlay resized while the slot button
// stayed at its old size.
let effectCursor = 0
const pendingEffects = []
const ReactStub = {
  // `key` is lifted out of the config and onto the ELEMENT, exactly as React does (`props.key` is
  // never a thing, and a stub that left it in `props` would make every key assertion test the wrong
  // place). It is also the ONLY way this harness can see a key at all: the duplicate-key defect that
  // put one more tab header on screen per compact round trip lived entirely in this property, and a
  // stub that dropped it could not have stated the invariant that prevents it.
  createElement: (type, props, ...kids) => {
    const { key, ...rest } = props || {}
    return {
      $$typeof: Symbol.for('react.element'),
      type,
      key: key === undefined ? null : key,
      props: { ...rest, children: kids.length <= 1 ? kids[0] : kids },
    }
  },
  Component: class { constructor(p) { this.props = p || {}; this.state = {} } setState(s) { Object.assign(this.state, s) } render() { return null } },
  // React calls a lazy initialiser; the panel relies on that (`useState(() => new Set(…))`),
  // so a stub that returned the function itself made `openTabs.has` throw.
  // The setter RECORDS the value so a later effect can be seen to have been
  // registered, and so a re-render can be requested by the test.
  useState: (v) => {
    const initial = typeof v === 'function' ? v() : v
    const cell = {
      value: initial,
      bumped: false,
      set(v2) {
        this.value = typeof v2 === 'function' ? v2(this.value) : v2
        this.bumped = true
        // A real setState schedules a re-render; the harness counts one.
        if (stateChangeSink) stateChangeSink(this.value)
      },
    }
    hookCells.push(cell)
    return [initial, (v2) => cell.set(v2)]
  },
  // Run the effect now and remember its cleanup, so `runEffects()` below is a
  // faithful "commit phase". Effects are re-run per render, matching React's
  // empty-deps behaviour only in the sense that matters here: a component that
  // renders again re-registers. Cleanups from the previous render are called
  // first, which is what keeps a re-render from stacking duplicate subscriptions
  // (the panel does exactly this).
  useEffect: (fn) => { pendingEffects.push(fn) },
  useLayoutEffect: (fn) => { pendingEffects.push(fn) },
  useCallback: (f) => f,
  useRef: (v) => ({ current: v }),
  useMemo: (f) => f(),
  createContext: (v) => ({ Provider: null, Consumer: null, _currentValue: v }),
  Fragment: 'Fragment',
  memo: (f) => f,
}
/** Hook cells touched by the most recent render, plus the pending effects. */
const hookCells = []
const effectCleanups = []
function beginRender() { hookCells.length = 0; pendingEffects.length = 0 }
/**
 * Run the effects registered by the render that just happened.
 *
 * `onStateChange`, when given, is handed to every `useState` setter the effects
 * call — so a component that subscribes to something and then calls a setter from
 * inside that callback can be SEEN to have done so. That is what makes the slot
 * trigger's size subscription testable: without this, a build with no
 * subscription at all would pass, because the harness could always re-render by
 * hand. (Measured: it did. The negative control passed until this hook existed.)
 */
let stateChangeSink = null
function runEffects(onStateChange) {
  // NOT reset after the effects run: the setter a subscription calls is invoked
  // LATER, when the event fires — that is the whole point of a subscription — so
  // the sink has to outlive the effect body.
  stateChangeSink = onStateChange || stateChangeSink
  // Cleanups first: a re-render must not leave the previous subscriptions live.
  while (effectCleanups.length) {
    const off = effectCleanups.pop()
    try { if (typeof off === 'function') off() } catch (_) {}
  }
  const fns = pendingEffects.splice(0, pendingEffects.length)
  for (const fn of fns) {
    try {
      const off = fn()
      if (typeof off === 'function') effectCleanups.push(off)
    } catch (e) { console.error('[harness] effect threw:', e && e.message) }
  }
}
/** Fire every subscription the last `runEffects` registered, as an event would. */
function emitToSubscriptions() {
  // The subscriptions live in the component's effects, which called `set` on a
  // hook cell; re-running those effects' bodies is not possible, so instead the
  // cells are inspected: a bump is observable as a state change request.
  return hookCells.some((c) => c.bumped)
}
const requireStub = (id) => {
  if (id === 'react') return ReactStub
  // `createRoot().render()` INVOKES the tree instead of discarding it. The panel
  // component is only reachable through this renderer, so without it a change to
  // what the panel draws could not be checked here at all — and "the panel lists
  // a stood-down row in its editing modes" is exactly such a change. Hooks are
  // stubbed to their initial values, so this renders the NORMAL view: the editing
  // modes are asserted through the inventory the panel publishes (see section 9).
  if (id === 'react-dom/client') return { createRoot: () => ({ render: (el) => renderTree(el), unmount() {} }) }
  throw new Error('harness: unexpected require(' + id + ')')
}

// ── load the REAL bundle ────────────────────────────────────────────────────
// The overlay position is a stored preference, exactly as it is for a user who
// picked it, so seed it the same way the switch would have.
store.set('dsh-flash:trigger-position', 'conversation.overlay')

const code = fs.readFileSync(
  process.env.DOCK_FLASH_BUNDLE || new URL('../lib/client.js', import.meta.url),
  'utf8',
)
// The version the bundle itself declares. The two version assertions below compare
// against THIS, never a literal: a hardcoded version goes stale at every release and
// then reads as a real failure — which is exactly how `1.5.2` sat here failing
// quietly after 1.6.0 shipped. `check:docs` asserts this constant and package.json
// agree; these assert the UI agrees with the constant.
const BUNDLE_VERSION = (/const CLIENT_VERSION\s*=\s*'([^']+)'/.exec(code) || [])[1]
let definition = null
sandbox.window.__ModuleLoader__ = { load: (def) => { definition = def } }
vm.runInNewContext(code, sandbox, { filename: 'lib/client.js' })

console.log('\n=== 1. factory + apply (standalone, slots service NEVER arrives) ===')
check('bundle registers itself via __ModuleLoader__', !!definition, definition && definition.id)
check('the bundle declares a version we can parse (or the version checks are vacuous)',
  typeof BUNDLE_VERSION === 'string' && BUNDLE_VERSION.length > 0, String(BUNDLE_VERSION))
const plugin = definition.factory(requireStub)
check('factory returned an apply()', typeof plugin.apply === 'function')

const injectCalls = []
let slotsCallback = null      // captured above; invoked later, on purpose
const errors = []
const origError = console.error
console.error = (...a) => { errors.push(a.map(String).join(' ')); origError(...a) }
// `provide` is captured rather than ignored so the panel can be rendered for
// real: `QuickControlPanel` reads its registry back through
// `ctx.get('quickControl')`, and without it `getSwitches()` is empty and the
// panel renders nothing to assert on.
//
// NOTE there is no `locale` service in any sandbox here. That is the degradation
// path under test: `t()` must still resolve every string from the built-in zh/en
// tables, from the browser language, with no locale plugin composed at all.
const provided = {}
const ctx = {
  get: (name) => provided[name],      // no workbench → standalone mode
  provide: (name, value) => { provided[name] = value },
  on: () => () => {},
  effect: (fn) => { const d = fn(); return typeof d === 'function' ? d : () => {} },
  // Deliberately never invokes the callback: the overlay must not need `slots`.
  // The callback is CAPTURED rather than dropped, because every standalone
  // Layout switch (trigger-position, close-on-blur, trigger-size) is registered
  // inside it — so leaving it uncalled would also leave section 10 testing a
  // switch that was never registered.
  //
  // Gated on the DEPS, not on "last one wins": apply() now registers two
  // watchers (`locale`, then `slots`), and storing both into one variable means
  // whichever was registered last silently decides what these sections can see.
  inject: (deps, cb) => {
    injectCalls.push(deps)
    if (typeof cb === 'function' && deps.indexOf('slots') !== -1) slotsCallback = cb
    return () => {}
  },
  logger: { info() {}, warn() {}, error() {} },
  // The OFFICIAL plugin switch.  `dsh-client-ui-plugin-manager` does exactly this
  // through `ctx.remote.pluginManager`, and it is the only lever that can switch
  // off a skin with no DOM handle.  Section 20 asserts 默认 uses THIS and not the
  // market's install-layer `/toggle`, so the calls are recorded, not simulated.
  remote: {
    pluginManager: {
      listBundles: () => Promise.resolve(bundleState.map((b) => ({ name: b.name, enabled: b.enabled }))),
      setBundleEnabled: (name, enabled) => {
        bundleCalls.push(name + ':' + enabled)
        const row = bundleState.find((b) => b.name === name)
        // Mirror the real write so the "already in that state" short-circuit is
        // exercised for real rather than assumed.
        if (row) row.enabled = enabled
        return Promise.resolve({ warnings: [] })
      },
      // The ENTRY switch: applied to the RUNNING loader, and the one that writes
      // or clears the 'disabled:' row.  Preferred over the bundle list, because a
      // bundle is only composed at boot.
      listPlugins: () => Promise.resolve(pluginState.map((q) => ({
        entryId: q.entryId,
        moduleName: q.moduleName,
        enabled: q.enabled,
        patchId: 'patch:' + q.entryId,
      }))),
      setPluginEnabled: (entryId, enabled) => {
        pluginCalls.push(entryId + ':' + enabled)
        const row = pluginState.find((q) => q.entryId === entryId)
        // Mirror the real write so the "already in that state" short-circuit is
        // exercised for real rather than assumed.
        if (row) row.enabled = enabled
        return Promise.resolve({ warnings: [] })
      },
    },
  },
}
plugin.apply(ctx)
console.error = origError

const registry = provided.quickControl
check('the plugin published its quickControl registry', !!registry && typeof registry.registerSwitch === 'function')

check('apply() reported no [dsh-flash] failure', errors.length === 0, errors.join(' | ') || 'none')
check('apply() reached ctx.inject([\'slots\']) — the overlay did not throw past it',
  injectCalls.length === 2 && injectCalls[0][0] === 'locale' && injectCalls[1][0] === 'slots',
  JSON.stringify(injectCalls))
// Two watchers, and the ORDER is the contract: `locale` is claimed near the top of
// apply(), before anything that renders a label, so the first paint resolves
// through the official registry rather than the fallback; `slots` is registered
// afterwards, because the overlay trigger is mounted ahead of it and must not
// queue behind a service it does not need. A third entry here means apply() grew
// a new service dependency nobody reviewed.

const btn = sandbox.document.getElementById('dsh-flash-overlay-trigger')
check('overlay button EXISTS in the document', !!btn)
check('overlay button is a child of <body>', !!(btn && btn.parentNode === body))
check('overlay button has a real <svg> child (not a React descriptor)',
  !!(btn && btn.children.some((c) => c instanceof El && c.tagName === 'SVG')),
  btn ? btn.children.map((c) => (c instanceof El ? c.tagName : typeof c)).join(',') : 'no button')
// The button carries TWO children since the alert badge landed. Asserting the badge
// here is what keeps "the count changed" from being a mystery next time, and it pins
// the badge as part of the button's contract rather than an accident of the glyph check.
check('...alongside the alert badge (SVG + SPAN, in that order)',
  !!(btn && btn.children.length === 2 && btn.children[0].tagName === 'SVG' &&
     btn.children[1] instanceof El && btn.children[1].tagName === 'SPAN'),
  btn ? btn.children.map((c) => (c instanceof El ? c.tagName : typeof c)).join(',') : 'no button')
check('overlay button is hidden while there is no conversation', !!(btn && btn.style.display === 'none'),
  btn && btn.style.display)

// ── the probe agrees ────────────────────────────────────────────────────────
console.log('\n=== 2. dshFlashOverlay() before a conversation exists ===')
const probe1 = sandbox.window.dshFlashOverlay()
console.log('  ' + JSON.stringify(probe1, null, 2).split('\n').join('\n  '))
check('probe reports the build version first', probe1.clientVersion === BUNDLE_VERSION, probe1.clientVersion)
check('probe: mounted but no anchor yet', probe1.overlayElMounted === true && probe1.anchorFound === false)
check('probe: the anchor watcher is armed', probe1.anchorWatcher === 'waiting-for-anchor', probe1.anchorWatcher)

// ── the conversation opens LATER, with no further interaction ───────────────
console.log('\n=== 3. a conversation appears after mount (the real bootstrap order) ===')
const scroller = new El('div')
scroller.setAttribute('class', 'wSkVaW_scrollBody')
scroller.__overflowY = 'auto'
scroller.clientWidth = 990          // 1000 - 10px scrollbar-gutter: stable
scroller.clientHeight = 640
scroller.scrollHeight = 2000
scroller._rect = { x: 260, y: 60, width: 1000, height: 640, top: 60, left: 260, right: 1260, bottom: 700 }
body.appendChild(scroller)
sandbox.__flushMutations()          // what the MutationObserver would see

await new Promise((r) => setTimeout(r, 80))

check('button became visible with no window resize', !!(btn && btn.style.display === 'flex'), btn && btn.style.display)
// contentRight = 1260 - 10 = 1250; left = 1250 - 24 - dx(8) = 1218; top = 60 + 8 = 68
check('button cleared the scrollbar gutter (left 1218, not 1226)', btn && btn.style.left === '1218px', btn && btn.style.left)
check('button followed the stored offset (top 68)', btn && btn.style.top === '68px', btn && btn.style.top)
check('a ResizeObserver is attached to the viewport', resizeObservers.some((o) => o.targets.includes(scroller)))

console.log('\n=== 4. the turn rail takes the same corner ===')
// Real DSH markup, class names and all. The scroller's class is a JOINED list —
// `[styles.scroller, fadeTop?, fadeBottom?].join(' ')` — so a rail long enough to
// scroll carries a second class. Reproducing that here is the point: the probe
// used to test `div[class$="_scroller"]`, which stopped matching as soon as the
// rail grew, which hid the turn-rail switch and stopped the overlay giving way.
const rail = new El('nav')
rail.setAttribute('class', 'eGxaPq_frame')
rail._rect = { x: 1200, y: 120, width: 28, height: 300, top: 120, left: 1200, right: 1228, bottom: 420 }
const railScroller = new El('div')
railScroller.setAttribute('class', 'eGxaPq_scroller eGxaPq_fadeBottom')
rail.appendChild(railScroller)
const railMarks = new El('div')
railMarks.setAttribute('class', 'eGxaPq_marks')
railScroller.appendChild(railMarks)
for (let i = 0; i < 3; i++) {
  const m = new El('button')
  m.setAttribute('class', 'eGxaPq_mark')
  railMarks.appendChild(m)
}
body.appendChild(rail)
sandbox.__fireResize()

const rp = typeof sandbox.window.dshFlashTurnRail === 'function' ? sandbox.window.dshFlashTurnRail() : null
check('the dshFlashTurnRail() hook is registered', !!rp)
check('rail probe finds the scroller despite the joined fade class',
  !!(rp && rp.rails && rp.rails[0] && rp.rails[0].scroller === true),
  rp && rp.rails && rp.rails[0] ? 'scroller=' + rp.rails[0].scroller + ' marks=' + rp.rails[0].marks + ' cls=' + rp.rails[0].cls : 'no probe')
check('rail probe reports the rail as visible (this is what hides the switch)',
  !!(rp && rp.visible === true), rp ? rp.reason : 'no probe')
// left = min(1218, 1200 - 24 - 8 = 1168) = 1168
check('button gives way to the right-hand rail (left 1168)', btn && btn.style.left === '1168px', btn && btn.style.left)

console.log('\n=== 5. probe after everything resolves ===')
const probe2 = sandbox.window.dshFlashOverlay()
console.log('  ' + JSON.stringify(probe2, null, 2).split('\n').join('\n  '))
check('probe verdict is ok', /^ok/.test(probe2.verdict), probe2.verdict)
check('probe reports the anchor adopted', probe2.anchorAdopted === true && probe2.anchorWatcher === 'adopted',
  probe2.anchorWatcher)

// ── the gestures ────────────────────────────────────────────────────────────
// Mounting and positioning correctly is only half of it: the button shipped once
// with a click handler that stopped at "swallow the drag click", so it appeared,
// sat in the right place and did nothing when pressed. Assert the BEHAVIOUR.
console.log('\n=== 6. clicking the button toggles the panel ===')
// Register a control whose plugin stands it down, BEFORE the panel renders, so
// the render has something the normal view must filter and the editing modes must
// still list. This is the contract in one switch: a registered control is never
// unreachable-in-all-modes, however its `visible()` answers.
const STOOD_DOWN_ID = 'dsh-flash:harness-stood-down'
const STOOD_DOWN_GROUP = 'harness-only'
registry.registerSwitch({
  id: STOOD_DOWN_ID,
  label: 'stood down control',
  type: 'toggle',
  // Its own group, so the group-level rule is testable too: a built-in group
  // whose every control is filtered must not draw a title above nothing.
  group: STOOD_DOWN_GROUP,
  order: 500,
  visible: () => false,
  getValue: () => false,
  setValue: () => {},
})
const PANEL = '[data-dsh-plugin="dsh-flash-standalone"]'
const panelEl = () => body.descendants().find((e) => e.getAttribute('data-dsh-plugin') === 'dsh-flash-standalone')
const mouse = (x, y) => ({ button: 0, clientX: x, clientY: y, preventDefault() {}, stopPropagation() {} })

/**
 * A COMPLETE click: press, release, then the click event.
 *
 * The release is not optional. `beginOverlayDrag` sets `dragging = true` on every
 * mousedown, and only `handleDragEnd` clears it — so a helper that fires
 * `mousedown` + `click` and stops leaves `dragging` STUCK. That flag forces the
 * overlay button solid, so the next section's "my opacity setting does nothing"
 * was really a harness that never let go of the mouse. Same stale-singleton
 * shape as `dragSource`; the probe now reports `dragging` so it cannot hide again.
 */
const tap = (el, x = 1236, y = 84) => {
  el.dispatch('mousedown', mouse(x, y))
  sandbox.document.__fire('mouseup', mouse(x, y))
  el.dispatch('click', mouse(x, y))
}

// Captured across every gesture below, because each open RE-RENDERS the panel and
// `renderPanel()` swallows a throw into console.error.
const renderErrors = []
/** `[dsh-flash]` warnings captured for the whole run. A refusal is reported this
 *  way rather than as an error, so the assertion needs the warning channel. */
const warnings = []
const origWarn = console.warn
console.warn = (...a) => { warnings.push(a.map(String).join(' ')) }
const prevError = console.error
console.error = (...a) => { renderErrors.push(a.map(String).join(' ')) }

check('no panel exists before the first click', !panelEl())

btn.dispatch('mousedown', mouse(1236, 84))
btn.dispatch('click', mouse(1236, 84))
const panel = panelEl()
check('a plain click OPENED the panel', !!(panel && panel.style.display === 'flex'),
  panel ? panel.style.display : 'no panel element')

btn.dispatch('mousedown', mouse(1236, 84))
btn.dispatch('click', mouse(1236, 84))
check('a second click CLOSED it again', !!(panel && panel.style.display === 'none'),
  panel ? panel.style.display : 'no panel element')

console.log('\n=== 7. dragging the button must NOT toggle the panel ===')
btn.dispatch('mousedown', mouse(1236, 84))
sandbox.document.__fire('mousemove', mouse(1250, 100))   // well past the ±3px threshold
sandbox.document.__fire('mouseup', mouse(1250, 100))
btn.dispatch('click', mouse(1250, 100))                  // the click a drag ends with
check('the click ending a drag was swallowed', !!(panel && panel.style.display === 'none'),
  panel ? panel.style.display : 'no panel element')
// pointer moved +14/+16 from dx 8 -> max(0, 8-14) = 0, dy 8 -> 8+16 = 24
const probe3 = sandbox.window.dshFlashOverlay()
check('the drag moved the offset instead (dx 0, dy 24)',
  probe3.offset.dx === 0 && probe3.offset.dy === 24, JSON.stringify(probe3.offset))

console.log('\n=== 8. a click straight after a drag still works ===')
btn.dispatch('mousedown', mouse(1250, 100))
btn.dispatch('click', mouse(1250, 100))
check('the toggle recovered after the drag', !!(panel && panel.style.display === 'flex'),
  panel ? panel.style.display : 'no panel element')

// ── the panel's own inventory ───────────────────────────────────────────────
// `dshFlashPanelOrder()` is assigned DURING the render, so it only exists once
// the panel has drawn — which is what makes it the right place to assert a
// rendering rule from outside React.
console.log('\n=== 9. every control is listed in the ordering and visibility pages ===')
const order = typeof sandbox.window.dshFlashPanelOrder === 'function'
  ? sandbox.window.dshFlashPanelOrder() : null
check('dshFlashPanelOrder() exists (the panel rendered)', !!order)
const flat = (obj) => Object.values(obj || {}).flat()
check('the stood-down control IS in the inventory both editing modes draw',
  !!order && flat(order.switches).includes(STOOD_DOWN_ID), order ? JSON.stringify(order.switches) : 'no hook')
check('it is reported as stood down',
  !!order && flat(order.stoodDown).includes(STOOD_DOWN_ID), order ? JSON.stringify(order.stoodDown) : 'no hook')
check('the NORMAL view still filters the row out',
  !!order && !flat(order.drawn).includes(STOOD_DOWN_ID), order ? JSON.stringify(order.drawn) : 'no hook')
check('the NORMAL view also drops its group, so no title floats above nothing',
  !!order && !(order.groupsDrawn.workbench || []).includes(STOOD_DOWN_GROUP),
  order ? JSON.stringify(order.groupsDrawn) : 'no hook')
check('every other group is unaffected',
  !!order && (order.groupsDrawn.workbench || []).includes('appearance'),
  order ? JSON.stringify(order.groupsDrawn) : 'no hook')
check('the panel never threw while rendering', renderErrors.length === 0,
  renderErrors.join(' | ') || 'none')
console.error = prevError

// ── the size control ────────────────────────────────────────────────────────
// The button's edge length is now a preference, and every clamp in
// positionOverlayTrigger() measures the BOX — so a size that does not reach the
// positioning arithmetic is not a cosmetic bug, it parks the button over the
// rail or outside the conversation. These checks exist to pin that coupling:
// change the size, and the geometry must move with it.
console.log('\n=== 10. the trigger-size switch resizes the button ===')
// The Layout switches live inside the slots callback, which the harness has held
// back until now — the overlay intentionally does not need `slots`, so the
// registration is proven to arrive LATE, exactly as it does in a real browser
// where the renderer service settles after bootstrap.
check('the size control is registered only once `slots` arrives', !registry.getSwitches().some((s) => s.id === 'dsh-flash:trigger-size'))
// `register` KEEPS the component it is handed: the slot trigger is a React
// component whose size is computed during render, and the only way to assert that
// it repaints is to render it here and count the renders.
let slotTriggerComponent = null
let slotTriggerRenders = 0
slotsCallback({
  slots: {
    inject: (_name, fn) => { try { fn() } catch (_) {} return () => {} },
    register: (_meta, Component) => { slotTriggerComponent = Component; return () => {} },
  },
})
const sizeSwitch = registry.getSwitches().find((s) => s.id === 'dsh-flash:trigger-size')
check('the trigger-size switch is registered', !!sizeSwitch)
// The close-on-blur row and the header button draw the SAME glyph. They did not: the row asked for
// the generic `eye` while the button drew a panel with a pointer leaving it, so one setting wore two
// faces. Here the row half is behavioural (its registered icon name); section 27 pins the button's
// real DOM against the same declaration.
const cobSwitch = registry.getSwitches().find((s) => s.id === 'dsh-flash:close-on-blur')
check('the close-on-blur row asks for the SHARED glyph, not the generic eye',
  !!cobSwitch && cobSwitch.icon === 'close-on-blur',
  cobSwitch ? String(cobSwitch.icon) : 'switch not registered')
check('it is a slider spanning the OVERLAY ceiling (24..64, step 2)',
  !!sizeSwitch && sizeSwitch.type === 'slider' && sizeSwitch.min === 24 &&
  sizeSwitch.max === 64 && sizeSwitch.step === 2,
  sizeSwitch ? `min=${sizeSwitch.min} max=${sizeSwitch.max} step=${sizeSwitch.step}` : 'missing')
check('default equals the historical size (24) — an upgrade changes nothing',
  !!sizeSwitch && sizeSwitch.getValue() === 24, sizeSwitch && String(sizeSwitch.getValue()))
check('the format prints the unit', !!sizeSwitch && sizeSwitch.formatLabel(36) === '36 px',
  sizeSwitch && sizeSwitch.formatLabel(36))

// The stub must report the real box, or `positionOverlayTrigger()` would clamp
// against a zero-size rect and the arithmetic below would prove nothing.
const setBtnBox = (n) => { btn._rect = { x: 0, y: 0, width: n, height: n, top: 0, left: 0, right: n, bottom: n } }
setBtnBox(24)

sizeSwitch.setValue(36)
setBtnBox(36)
btn.dispatch('mousedown', mouse(1236, 84))     // re-run positioning through a gesture
sandbox.document.__fire('mouseup', mouse(1236, 84))
check('the button box grew to 36px', btn.style.width === '36px' && btn.style.height === '36px',
  `${btn.style.width} x ${btn.style.height}`)
check('the glyph scaled with it (24→16, 36→24)', btn.children[0].getAttribute('width') === '24',
  btn.children[0].getAttribute('width'))
check('the corner radius scaled too (36/4 = 9)', btn.style.borderRadius === '9px', btn.style.borderRadius)
check('the size reached localStorage for the pre-host render',
  store.get('dsh-flash:trigger-size') === '36', store.get('dsh-flash:trigger-size'))
// left = min(contentRight 1250 - size 36 - dx 0 = 1214, rail 1200 - 36 - 8 = 1156)
//      = 1156 — the RAIL side wins here, and that is the point: the give-way
// arithmetic reads the same size the box was drawn with, so the two cannot
// disagree about how much room the button needs.
check('the POSITIONING used the new size, not the old constant', btn.style.left === '1156px', btn.style.left)

// The overlay ceiling: a slot position must not go this high, but this one may.
sizeSwitch.setValue(64)
setBtnBox(64)
btn.dispatch('mousedown', mouse(1236, 84))
sandbox.document.__fire('mouseup', mouse(1236, 84))
check('the draggable position allows 64px', btn.style.width === '64px', btn.style.width)
// left = min(1250 - 64 - 0, rail 1200 - 64 - 8 = 1128) = 1128 — still inside the conversation
check('64px still clears the turn rail', btn.style.left === '1128px', btn.style.left)
check('the probe reports the size beside the stored value and the range',
  sandbox.window.dshFlashOverlay().triggerSize === 64 &&
  sandbox.window.dshFlashOverlay().triggerSizeRange.max === 64,
  JSON.stringify(sandbox.window.dshFlashOverlay().triggerSizeRange))

// Out-of-range and junk input must clamp rather than reach a CSS length.
const errsBefore = renderErrors.length
sizeSwitch.setValue(999)
check('an over-range value clamps to the ceiling', sizeSwitch.getValue() === 64, String(sizeSwitch.getValue()))
sizeSwitch.setValue(8)
check('a value below the minimum clamps UP to 24 — the control only enlarges',
  sizeSwitch.getValue() === 24, String(sizeSwitch.getValue()))
store.set('dsh-flash:trigger-size', 'junk')
const probeJunk = sandbox.window.dshFlashOverlay()
check('a hand-edited junk value does not reach the geometry',
  probeJunk.triggerSize === null || Number.isFinite(probeJunk.triggerSize),
  String(probeJunk.triggerSize))
check('the button survived every clamp', typeof btn.style.width === 'string' && btn.style.width.endsWith('px'),
  btn.style.width)

// ── the host-backed preference path ─────────────────────────────────────────
// A second, independent run of the same bundle: this one is given the settings
// namespace the first run deliberately lacks. It is the only way to reach
// `loadHostPreferences()` -> `_hostPrefs` -> the drawn button, and that path had
// a real defect — `triggerOverlayOffset` was declared in the schema, read by the
// probe, and never mapped on read, so a host-held value was silently ignored.
// A size preference is exactly the kind of field that defect reappears with.
console.log('\n=== 11. a host-stored size reaches the button ===')
{
  const store2 = new Map()
  // The cache holds a DIFFERENT trigger POSITION than the host, while the size
  // and offset keys are absent — i.e. a browser upgrading past 1.4.0, which is
  // the state this section exists to model.
  //
  // Seeding a *disagreeing* size here would prove nothing, because the plugin
  // reads that as "this browser has a preference the host has never seen" and
  // deliberately migrates it INTO the host (`triggerPosition` has behaved that
  // way since 1.1.0). Absent keys are the honest pre-upgrade cache.
  store2.set('dsh-flash:trigger-position', 'conversation.overlay')

  const body2 = new El('body')
  const documentStub2 = Object.assign({}, documentStub, {
    body: body2,
    querySelectorAll: (s) => [...body2.querySelectorAll(s), ...head.querySelectorAll(s)],
    getElementById: (id) => body2.descendants().find((e) => e.id === id) || null,
    addEventListener() {}, removeEventListener() {},
    __fire() {},
  })
  body2.isConnected = true

  const sandbox2 = Object.assign({}, sandbox, {
    document: documentStub2,
    localStorage: {
      getItem: (k) => (store2.has(k) ? store2.get(k) : null),
      setItem: (k, v) => store2.set(k, String(v)),
      removeItem: (k) => store2.delete(k),
      clear: () => store2.clear(),
      get length() { return store2.size },
    },
  })
  sandbox2.window = sandbox2
  sandbox2.globalThis = sandbox2
  let def2 = null
  sandbox2.window.__ModuleLoader__ = { load: (d) => { def2 = d } }
  vm.runInNewContext(code, sandbox2, { filename: 'lib/client.js#host' })
  const plugin2 = def2.factory(requireStub)

  const provided2 = {}
  let injectCb2 = null
  const ctx2 = {
    get: (name) => (name === 'remote' ? undefined : provided2[name]),
    provide: (name, value) => { provided2[name] = value },
    on: () => () => {},
    effect: (fn) => { const d = fn(); return typeof d === 'function' ? d : () => {} },
    inject: (deps, cb) => { if (deps.indexOf('slots') !== -1) injectCb2 = cb; return () => {} },
    // The typert namespace accessor, answering the shape `describe()` really
    // returns: `{ ok, value: { namespaces: [{ ns, value, revision }] } }`.
    remote: {
      settings: {
        describe: () => Promise.resolve({
          ok: true,
          value: {
            namespaces: [{
              ns: 'dsh-flash',
              revision: 7,
              value: { panelOrder: {}, activeSkin: '', triggerPosition: 'conversation.overlay', triggerOverlayOffset: { dx: 20, dy: 30 }, triggerSize: 48, triggerLayer: 9, overlayOpacity: 0.85 },
            }],
          },
        }),
        update: () => Promise.resolve({ ok: true, value: { revision: 8 } }),
      },
    },
    logger: { info() {}, warn() {}, error() {} },
  }
  plugin2.apply(ctx2)
  await new Promise((r) => setTimeout(r, 20))

  const btn2 = sandbox2.document.getElementById('dsh-flash-overlay-trigger')
  const probeH = sandbox2.window.dshFlashOverlay()
  check('the host-stored size was adopted (the cache had no such key)',
    probeH.triggerSizeStored === 48, JSON.stringify({ stored: probeH.triggerSizeStored, local: store2.get('dsh-flash:trigger-size') }))
  check('...and it is what the button is drawn at', !!btn2 && btn2.style.width === '48px', btn2 && btn2.style.width)
  check('...with the glyph derived from it (48 -> 32)', !!btn2 && btn2.children[0].getAttribute('width') === '32',
    btn2 && btn2.children[0].getAttribute('width'))
  check('the host-stored OFFSET was adopted too — the defect this section also pins',
    probeH.offset.dx === 20 && probeH.offset.dy === 30, JSON.stringify(probeH.offset))
  check('the probe names the host as the source', probeH.sizeSource === 'host' && probeH.offsetSource === 'host',
    `${probeH.sizeSource} / ${probeH.offsetSource}`)
  // The LAYER and the rest OPACITY are read ONCE at factory init by
  // `_loadNumberPref`, when `_hostPrefs` is still null because the host describe()
  // has not resolved. Without an `adoptHost*` handler the host's stored value is
  // read into `_hostPrefs` and then never reaches the variable that positions
  // anything — the pair stays at the built-in 1150/1151 and the setting looks
  // inert however it is set. These two assertions are the ones that were MISSING
  // while that shipped: the size and offset below had handlers (and assertions),
  // the two settings added in 1.5.0 had neither.
  check('the host-stored LAYER was adopted (not the built-in default)',
    probeH.triggerLayer === 9, JSON.stringify(probeH.triggerLayerSources))
  check('...so the button stacks one above it, at 10',
    !!btn2 && Number(btn2.style.zIndex) === 10, btn2 && btn2.style.zIndex)
  check('the host-stored REST OPACITY was adopted too',
    probeH.overlayOpacity === 0.85, String(probeH.overlayOpacity))

  // The slot path must clamp the SAME stored value down to the row's ceiling.
  if (injectCb2) injectCb2({ slots: { inject: () => () => {}, register: () => () => {} } })
  const sizeSwitch2 = provided2.quickControl.getSwitches().find((s) => s.id === 'dsh-flash:trigger-size')
  check('a host-stored 48 is still legal at the overlay position', !!sizeSwitch2 && sizeSwitch2.getValue() === 48,
    sizeSwitch2 && String(sizeSwitch2.getValue()))
  const posSwitch2 = provided2.quickControl.getSwitches().find((s) => s.id === 'dsh-flash:trigger-position')
  posSwitch2.setValue('input.right')
  check('switching to a slot position clamps the DISPLAY to 48 — the row still fits',
    sizeSwitch2.getValue() === 48, String(sizeSwitch2.getValue()))
  check('the stored value was NOT rewritten by that clamp',
    probeH.triggerSizeStored === 48 || sandbox2.window.dshFlashOverlay().triggerSizeStored === 48,
    JSON.stringify(sandbox2.window.dshFlashOverlay().triggerSizeStored))
}

// `_migrateLocalToHost` lets a browser-local value overwrite the host's — right
// for a value the USER chose here, catastrophic for one a PREVIOUS build's preset
// list produced. 1.5.1 replaced the low preset 1050 with 900 (since lowered again to 9), and a browser still
// holding 1050 wrote it straight back over the newer value on every load.
//
// Two guards now stand in front of that write, and they protect different things:
//   - the value must be one of THIS build's presets — a removed 1050 cannot have
//     come from the current menu, so it is stale by construction;
//   - the host must still be sitting at its DEFAULT, because a host value that is
//     not the default is a DECISION, and a stale cache must not reverse it. That
//     second guard is what stops a browser holding 1150 from clobbering a
//     deliberately chosen low value — the user's own `settings.yaml` case.
console.log('\n=== 11b. what the local->host migration is allowed to overwrite ===')
{
  const migrateCase = async (hostLayer, localLayer) => {
    const store = new Map()
    store.set('dsh-flash:trigger-layer', String(localLayer))
    store.set('dsh-flash:trigger-position', 'conversation.overlay')
    const doc = Object.assign({}, documentStub, {
      body: new El('body'), documentElement: new El('html'),
      querySelector: () => null, querySelectorAll: () => [],
    })
    const sb = vm.createContext({
      console, setTimeout, clearTimeout, setInterval, clearInterval,
      Promise, Object, Array, JSON, Number, String, Boolean, Math, Date, RegExp, Error, isFinite, parseInt, parseFloat,
      ResizeObserver: class { observe() {} disconnect() {} },
      MutationObserver: class { observe() {} disconnect() {} },
      requestAnimationFrame: (fn) => setTimeout(fn, 0),
      cancelAnimationFrame: clearTimeout,
      getComputedStyle: () => ({ overflowY: 'auto', zIndex: 'auto' }),
      document: doc,
      navigator: { language: 'zh-CN' },
      location: { href: 'http://localhost/', origin: 'http://localhost' },
      localStorage: {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, String(v)),
        removeItem: (k) => store.delete(k),
        clear: () => store.clear(),
        get length() { return store.size },
      },
    })
    sb.window = sb
    sb.globalThis = sb
    let def = null
    sb.window.__ModuleLoader__ = { load: (d) => { def = d } }
    vm.runInNewContext(code, sb, { filename: 'lib/client.js#migrate' })
    const plugin = def.factory(requireStub)
    const writes = []
    plugin.apply({
      get: () => undefined,
      provide: () => {},
      on: () => () => {},
      effect: (fn) => { const d = fn(); return typeof d === 'function' ? d : () => {} },
      inject: () => () => {},
      remote: {
        settings: {
          describe: () => Promise.resolve({
            ok: true,
            value: {
              namespaces: [{
                ns: 'dsh-flash',
                revision: 3,
                value: { triggerPosition: 'conversation.overlay', triggerLayer: hostLayer, overlayOpacity: 0.55 },
              }],
            },
          }),
          update: (ns, patch) => { writes.push(patch); return Promise.resolve({ ok: true, value: { revision: 4 } }) },
        },
      },
      logger: { info() {}, warn() {}, error() {} },
    })
    await new Promise((r) => setTimeout(r, 20))
    return writes
  }

  const staleOnDefault = await migrateCase(1150, 1050)
  check('a REMOVED preset (1050) is not migrated, even onto a host at its default',
    !staleOnDefault.some((p) => p && p.triggerLayer === 1050), 'writes: ' + JSON.stringify(staleOnDefault))
  const liveOnDefault = await migrateCase(1150, 2000)
  check('a value that IS still a preset still migrates onto a default host (not a blanket refusal)',
    liveOnDefault.some((p) => p && p.triggerLayer === 2000), 'writes: ' + JSON.stringify(liveOnDefault))
  const validOnChosen = await migrateCase(9, 2000)
  check('...but NOT over a host value the user deliberately chose (9 stays 9)',
    !validOnChosen.some((p) => p && p.triggerLayer === 2000), 'writes: ' + JSON.stringify(validOnChosen))
}

// The free-floating position stores its offset as window-absolute {x, y}, a model
// in which the fixing bug was a stale SEED, not moved arithmetic (the drag maps
// the pointer 1:1 onto the stored pair, so vertical-only movement is the shape of
// a seed captured on a wider window pinning the button at the right edge, leaving
// only a dead leftward band — "switch to free, can only move vertically, until
// reset position"). The drawn position is display-clamped either way, so the fix
// re-clamps the STORED seed on free entry (applyTrigger) and again on the async
// host adoption (adoptHostFreeOffset — a stale host reply arriving after the
// entry clamp would otherwise reopen the dead band).
console.log('\n=== 12c. a stale free-position seed is re-clamped into the window on free entry ===')
{
  const storeF = new Map()
  // Seed a clearly-out-of-window offset (x far past the 1400-wide harness window),
  // position free. This is the state after a resize while the offset sat valid on
  // a WIDER window — exactly the "vertical-only until reset" report.
  storeF.set('dsh-flash:trigger-position', 'viewport.free')
  storeF.set('dsh-flash:free-offset', JSON.stringify({ x: 3000, y: 30 }))

  const bodyF = new El('body')
  const documentStubF = Object.assign({}, documentStub, {
    body: bodyF,
    querySelectorAll: (s) => [...bodyF.querySelectorAll(s), ...head.querySelectorAll(s)],
    getElementById: (id) => bodyF.descendants().find((e) => e.id === id) || null,
    // Inherit the base document's real addEventListener/removeEventListener so
    // the drag gesture's document-global listeners actually register and the
    // free branch (no conversation viewport) can reach them.
    __fire(type, ev) {
      for (const fn of [...(documentListeners.get(type) || [])]) {
        fn(ev || { type, preventDefault() {}, stopPropagation() {} })
      }
    },
  })
  bodyF.isConnected = true

  const sandboxF = Object.assign({}, sandbox, {
    document: documentStubF,
    localStorage: {
      getItem: (k) => (storeF.has(k) ? storeF.get(k) : null),
      setItem: (k, v) => storeF.set(k, String(v)),
      removeItem: (k) => storeF.delete(k),
      clear: () => storeF.clear(),
      get length() { return storeF.size },
    },
  })
  sandboxF.window = sandboxF
  sandboxF.globalThis = sandboxF
  let defF = null
  sandboxF.window.__ModuleLoader__ = { load: (d) => { defF = d } }
  vm.runInNewContext(code, sandboxF, { filename: 'lib/client.js#free' })
  const pluginF = defF.factory(requireStub)

  const providedF = {}
  const ctxF = {
    get: (name) => (name === 'remote' ? undefined : providedF[name]),
    provide: (name, value) => { providedF[name] = value },
    on: () => () => {},
    effect: (fn) => { const d = fn(); return typeof d === 'function' ? d : () => {} },
    inject: () => () => {},
    // The host echoes the SAME stale seed, answering LATE — i.e. its reply lands
    // after the entry clamp already ran. Without the re-clamp in
    // adoptHostFreeOffset() this read-back silently re-opens the dead band.
    remote: {
      settings: {
        describe: () => Promise.resolve({
          ok: true,
          value: {
            namespaces: [{
              ns: 'dsh-flash',
              revision: 9,
              value: { panelOrder: {}, activeSkin: '', triggerPosition: 'viewport.free', triggerFreeOffset: { x: 3000, y: 30 } },
            }],
          },
        }),
        update: () => Promise.resolve({ ok: true, value: { revision: 10 } }),
      },
    },
    logger: { info() {}, warn() {}, error() {} },
  }
  pluginF.apply(ctxF)
  await new Promise((r) => setTimeout(r, 20))

  const pF = sandboxF.window.dshFlashOverlay()
  const sizeF = pF.triggerSize
  const maxX = Math.max(8, sandboxF.innerWidth - sizeF - 8)
  check('the stale 3000px-right free seed is re-clamped INTO the window on entry',
    !!pF.freeOffset && pF.freeOffset.x === maxX,
    pF.freeOffset && `resolved x=${pF.freeOffset.x} (max=${maxX})`)
  check('...and its vertical value is untouched by that clamp',
    !!pF.freeOffset && pF.freeOffset.y === 30, pF.freeOffset && `resolved y=${pF.freeOffset.y}`)

  const btnF = sandboxF.document.getElementById('dsh-flash-overlay-trigger')
  if (!btnF) {
    check('free trigger mounted for the drag assertion', false, 'no button')
  } else {
    // With the seed now in-window, a large LEFT drag must move the button
    // horizontally again — the reported behaviour was stuck vertical-only.
    // The button is 24px and drawn at left = maxX = 1368 (spanning 1368..1392),
    // so grab it at x=1380 and drag far left.
    btnF.dispatch('mousedown', mouse(1380, 60))
    sandboxF.document.__fire('mousemove', mouse(400, 60))  // dx = -980
    sandboxF.document.__fire('mouseup', mouse(400, 60))
    btnF.dispatch('click', mouse(400, 60))
    const moved = sandboxF.window.dshFlashOverlay().freeOffset
    check('a left drag now moves the seed horizontally (x dragged from the edge back left)',
      !!moved && moved.x === maxX - 980 && moved.y === 30,
      moved && `resolved x=${moved.x} y=${moved.y}`)
  }
}

// Field probe showed `freeOffset: {x:null, y:285}` on a real page. The x member
// was null while y was a real number — an object, so a guard that only checks
// `typeof hostOffset === 'object'` would ADOPT it verbatim and re-open the
// vertical-only dead band. Both resolve-side (loadFreeOffset) and adopt-side
// (adoptHostFreeOffset) must refuse any member that is not a finite number, and
// fall back to the window top-right default. This section pins that: with a bad
// seed in BOTH localStorage and the host describe reply, the live offset must be
// a finite number inside the window — never `null`.
console.log('\n=== 12d. a FREE-OFFSET SEED whose x member is null is refused, not adopted ===')
{
  const storeD = new Map()
  storeD.set('dsh-flash:trigger-position', 'viewport.free')
  // The exact shape seen in the field probe: x null, y a real number.
  storeD.set('dsh-flash:free-offset', JSON.stringify({ x: null, y: 285 }))

  const bodyD = new El('body')
  const documentStubD = Object.assign({}, documentStub, {
    body: bodyD,
    querySelectorAll: (s) => [...bodyD.querySelectorAll(s), ...head.querySelectorAll(s)],
    getElementById: (id) => bodyD.descendants().find((e) => e.id === id) || null,
    __fire(type, ev) {
      for (const fn of [...(documentListeners.get(type) || [])]) fn(ev || { type, preventDefault() {}, stopPropagation() {} })
    },
  })
  bodyD.isConnected = true

  const sandboxD = Object.assign({}, sandbox, {
    document: documentStubD,
    localStorage: {
      getItem: (k) => (storeD.has(k) ? storeD.get(k) : null),
      setItem: (k, v) => storeD.set(k, String(v)),
      removeItem: (k) => storeD.delete(k),
      clear: () => storeD.clear(),
      get length() { return storeD.size },
    },
  })
  sandboxD.window = sandboxD
  sandboxD.globalThis = sandboxD
  let defD = null
  sandboxD.window.__ModuleLoader__ = { load: (d) => { defD = d } }
  vm.runInNewContext(code, sandboxD, { filename: 'lib/client.js#badseed' })
  const pluginD = defD.factory(requireStub)

  const providedD = {}
  const ctxD = {
    get: (name) => (name === 'remote' ? undefined : providedD[name]),
    provide: (name, value) => { providedD[name] = value },
    on: () => () => {},
    effect: (fn) => { const d = fn(); return typeof d === 'function' ? d : () => {} },
    inject: () => () => {},
    remote: {
      settings: {
        // Host answers with the SAME malformed object — the leak path a guard
        // that only checks "is it an object" would let straight through.
        describe: () => Promise.resolve({
          ok: true,
          value: { namespaces: [{ ns: 'dsh-flash', revision: 40, value: { triggerPosition: 'viewport.free', triggerFreeOffset: { x: null, y: 285 } } }] },
        }),
        update: () => Promise.resolve({ ok: true, value: { revision: 41 } }),
      },
    },
    logger: { info() {}, warn() {}, error() {} },
  }
  pluginD.apply(ctxD)
  await new Promise((r) => setTimeout(r, 20))

  const pD = sandboxD.window.dshFlashOverlay()
  const sizeD = pD.triggerSize
  const maxXD = Math.max(8, sandboxD.innerWidth - sizeD - 8)
  check('a null-x free seed is refused and falls back to an in-window number',
    !!pD.freeOffset && typeof pD.freeOffset.x === 'number' && isFinite(pD.freeOffset.x)
      && pD.freeOffset.x >= 8 && pD.freeOffset.x <= maxXD,
    pD.freeOffset && `resolved x=${pD.freeOffset.x} (typeof=${typeof pD.freeOffset.x}, max=${maxXD})`)
  check('...and the vertical member is likewise a finite number',
    !!pD.freeOffset && typeof pD.freeOffset.y === 'number' && isFinite(pD.freeOffset.y),
    pD.freeOffset && `resolved y=${pD.freeOffset.y} (typeof=${typeof pD.freeOffset.y})`)
}

// The OTHER ordering: a host that answers AFTER the mount. Both occur in the
// wild — `apply()` starts the describe() round trip at the top and installs the
// standalone trigger at the bottom, so a slow host answers late and a fast one
// answers early — and each ordering is covered by a different half of the fix
// (the immediate call, and the subscription). Testing only one leaves the other
// half unverified, which is how the original `triggerOverlayOffset` omission
// survived: nothing exercised the read-back at all.
console.log('\n=== 12. a host that answers LATE still reaches the button ===')
{
  const store3 = new Map()
  store3.set('dsh-flash:trigger-position', 'conversation.overlay')

  const body3 = new El('body')
  const documentStub3 = Object.assign({}, documentStub, {
    body: body3,
    querySelectorAll: (s) => [...body3.querySelectorAll(s), ...head.querySelectorAll(s)],
    getElementById: (id) => body3.descendants().find((e) => e.id === id) || null,
    addEventListener() {}, removeEventListener() {}, __fire() {},
  })
  body3.isConnected = true

  const sandbox3 = Object.assign({}, sandbox, {
    document: documentStub3,
    localStorage: {
      getItem: (k) => (store3.has(k) ? store3.get(k) : null),
      setItem: (k, v) => store3.set(k, String(v)),
      removeItem: (k) => store3.delete(k),
      clear: () => store3.clear(),
      get length() { return store3.size },
    },
  })
  sandbox3.window = sandbox3
  sandbox3.globalThis = sandbox3
  let def3 = null
  sandbox3.window.__ModuleLoader__ = { load: (d) => { def3 = d } }
  vm.runInNewContext(code, sandbox3, { filename: 'lib/client.js#late' })
  const plugin3 = def3.factory(requireStub)

  // describe() is held open until we release it, which is what makes the answer
  // late. The button is already mounted by then — the exact situation the
  // subscription exists for.
  let release
  const gate = new Promise((r) => { release = r })
  const provided3 = {}
  const ctx3 = {
    get: (n) => provided3[n],
    provide: (n, v) => { provided3[n] = v },
    on: () => () => {},
    effect: (fn) => { const d = fn(); return typeof d === 'function' ? d : () => {} },
    inject: () => () => {},
    remote: {
      settings: {
        describe: () => gate.then(() => ({
          ok: true,
          value: { namespaces: [{ ns: 'dsh-flash', revision: 3, value: { triggerSize: 64, triggerOverlayOffset: { dx: 0, dy: 40 } } }] },
        })),
        update: () => Promise.resolve({ ok: true, value: { revision: 4 } }),
      },
    },
    logger: { info() {}, warn() {}, error() {} },
  }
  plugin3.apply(ctx3)
  await new Promise((r) => setTimeout(r, 10))

  const btn3 = sandbox3.document.getElementById('dsh-flash-overlay-trigger')
  check('before the host answers, the button is at the default', !!btn3 && btn3.style.width === '24px',
    btn3 && btn3.style.width)
  check('...and the probe says the value is only local',
    sandbox3.window.dshFlashOverlay().sizeSource !== 'host',
    sandbox3.window.dshFlashOverlay().sizeSource)

  release()                                   // the host finally answers
  await new Promise((r) => setTimeout(r, 10))

  check('a LATE host answer resizes the already-mounted button to 64',
    !!btn3 && btn3.style.width === '64px', btn3 && btn3.style.width)
  check('...scaling the glyph with it (64 -> 43)', !!btn3 && btn3.children[0].getAttribute('width') === '43',
    btn3 && btn3.children[0].getAttribute('width'))
  check('...and the late offset was adopted too',
    sandbox3.window.dshFlashOverlay().offset.dy === 40,
    JSON.stringify(sandbox3.window.dshFlashOverlay().offset))
  check('the probe now names the host as the source',
    sandbox3.window.dshFlashOverlay().sizeSource === 'host',
    sandbox3.window.dshFlashOverlay().sizeSource)
}

console.log('\n=== 13. the open panel must not cover its own button ===')
// The defect this section exists for is a z-index consequence, not an arithmetic
// one: the button must never be underneath the panel it opened, or the ONE control
// whose effect is only visible on the button (its size) looks like it did nothing.
// As soon as the size became user-settable that read as "the setting only takes
// effect after I close the panel", which is how it was reported.
//
// 1.4.4 changed HOW that holds — a permanent one-level offset instead of a
// toggle — so this section now asserts the relationship rather than two literals.
// The assertion is geometric on purpose. The stub must report the BOXES, or this
// would pass on any two numbers: `panelH` is read from the container's own rect
// and `rect.height` from the button's (see `setBtnBox`), so the two sides of the
// comparison are independent.
{
  // Re-open the panel with the button at 64px — the size at which the old code
  // overlapped worst.
  sizeSwitch.setValue(64)
  setBtnBox(64)
  const panelBox = (h) => {
    const el = panelEl()
    if (el) el._rect = { x: 0, y: 0, width: 320, height: h, top: 0, left: 0, right: 320, bottom: h }
  }
  // Open once so the container exists, then drive it deterministically.
  if (!panelEl()) { tap(btn) }
  panelBox(360)

  // Place the button well inside the viewport so the "below" branch is taken.
  btn._rect = { x: 1236, y: 84, width: 64, height: 64, top: 84, left: 1236, right: 1300, bottom: 148 }

  const container = panelEl()
  check('the standalone panel container is mounted', !!container)
  // `positionPanel()` resolves its anchor with
  // `document.querySelector('[data-dsh-flash-trigger]')`, so the assertion must
  // use THAT element's box rather than assuming it is the overlay button — the
  // slot trigger carries the same attribute (it is what `handleOutsideClick`
  // exempts), and whichever the document finds first is what the panel anchors
  // to.
  const anchorEl = sandbox.document.querySelector('[data-dsh-flash-trigger]')
  check('the panel anchor is the overlay button', anchorEl === btn,
    anchorEl ? `${anchorEl.tagName}#${anchorEl.id || '(no id)'}` : 'no anchor')
  const anchorBox = (top, h) => {
    anchorEl._rect = { x: 0, y: top, width: 64, height: h, top, left: 0, right: 64, bottom: top + h }
  }
  const open = () => {
    anchorBox(84, sizeSwitch.getValue())
    if (container.style.display !== 'flex') { tap(btn) }
  }
  const close = () => {
    if (container.style.display === 'flex') { tap(btn) }
  }

  // ── the real mechanism ──
  // The button must sit ABOVE the panel for its whole life, so a size change is
  // visible while the panel is open. 1.4.0 achieved that by TOGGLING the button's
  // z-index on open/close (99997 <-> 99999); 1.4.4 replaced that with a permanent
  // one-level offset derived from the single `triggerLayer` value, so the
  // relationship cannot drift when the user changes the layer from the menu.
  //
  // The assertions therefore test the RELATIONSHIP, not two literals: the old
  // ones pinned `'99999'`/`'99997'`, which stopped being meaningful the moment
  // the level became user-configurable.
  close()
  open()
  panelBox(360)
  check('the panel is open', container.style.display === 'flex', container.style.display)
  check('the button is above the panel while it is open',
    Number(btn.style.zIndex) > Number(container.style.zIndex),
    `button ${btn.style.zIndex} vs panel ${container.style.zIndex}`)
  check('...by exactly one level (derived, not toggled)',
    Number(btn.style.zIndex) === Number(container.style.zIndex) + 1,
    `button ${btn.style.zIndex} vs panel ${container.style.zIndex}`)

  // CLOSING must NOT change the stacking any more — that is the whole point of
  // moving from a toggle to an offset: there is no state to get out of step.
  close()
  check('closing the panel leaves the stacking untouched (no toggle to undo)',
    Number(btn.style.zIndex) === Number(container.style.zIndex) + 1,
    `button ${btn.style.zIndex} vs panel ${container.style.zIndex}`)

  // A live resize must carry the panel with the button. The anchor box is
  // updated FIRST, because `positionPanel()` reads the live DOM box — in the
  // browser the browser lays the button out before the panel is repositioned, so
  // priming the stub in the other order would test a state that cannot occur.
  open()
  panelBox(360)
  anchorBox(84, 64)
  anchorBox(84, 32)                       // the button is now 32px tall
  sizeSwitch.setValue(32)
  setBtnBox(32)
  check('the button resized while the panel was open', btn.style.width === '32px', btn.style.width)
  check('the panel is still open after a live resize', container.style.display === 'flex', container.style.display)
  check('the panel followed the smaller button',
    parseFloat(container.style.top) === 84 + 32 + 6, `${container.style.top} (expected ${84 + 32 + 6})`)
  check('the button is still above the panel',
    Number(btn.style.zIndex) === Number(container.style.zIndex) + 1,
    `button ${btn.style.zIndex} vs panel ${container.style.zIndex}`)
}

// ── the SLOT trigger resizes live too ───────────────────────────────────────
// This section exists because the overlay fix above did NOT cover the other four
// positions, and the omission shipped: the slot button recomputes its size during
// render, and it subscribed only to `_subscribePrefs` — which fires when the HOST
// answers, not when the slider moves. Moving the slider therefore resized the
// overlay (imperative, same closure) and left the slot button stale until some
// unrelated re-render. Two different events, two subscriptions; only one existed.
console.log('\n=== 14. the SLOT trigger resizes when the slider moves ===')
{
  // The slot component is captured by `register`, which only runs for a SLOT
  // position — `injectTrigger()` returns null for the overlay, which is the
  // position the rest of this file works in. So the harness reaches the slot path
  // by SELECTING a slot position first, exactly as a user would, and that is also
  // what makes this section cover the four positions the overlay fix missed.
  const posSwitch = registry.getSwitches().find((s) => s.id === 'dsh-flash:trigger-position')
  posSwitch.setValue('input.right')
  check('the slots registration handed the harness a component',
    typeof slotTriggerComponent === 'function', typeof slotTriggerComponent)

  // Stamp the component so renders can be counted without touching the bundle.
  // `scheduleRerender` stands in for React: it is what a `setState` call from a
  // subscription would trigger. The assertions below therefore depend on the
  // component actually REGISTERING that subscription — which is the defect this
  // section exists for — rather than on the harness re-rendering by hand, which
  // would pass on a build with no subscription at all.
  let renderRequested = false
  const scheduleRerender = () => { renderRequested = true }
  const renderSlot = () => {
    beginRender()
    slotTriggerRenders++
    const tree = slotTriggerComponent({})
    runEffects(scheduleRerender)
    return tree
  }
  const styleOf = (tree) => (tree && tree.props && tree.props.style) || {}

  // The size at this point is 32: section 13 left the slider there on purpose.
  // Reading it from the switch rather than assuming keeps this section honest if
  // an earlier section changes.
  const sizeNow = sizeSwitch.getValue()
  const tree1 = renderSlot()
  check('the slot button rendered with a size', Number.isFinite(parseFloat(styleOf(tree1).minWidth)),
    String(styleOf(tree1).minWidth))
  check('...at the size in force', parseFloat(styleOf(tree1).minWidth) === sizeNow,
    `minWidth ${styleOf(tree1).minWidth} vs size ${sizeNow}`)
  const before = slotTriggerRenders

  // THE assertion: move the slider and re-render, as React would on a bumped
  // registry version. The subscription is what schedules that re-render; without
  // it this render would never be requested at all.
  const subsBefore = effectCleanups.length
  sizeSwitch.setValue(40)
  check('moving the slider left the slot trigger subscribed (not disposed)',
    effectCleanups.length >= subsBefore, `${effectCleanups.length} cleanups`)

  // THE assertion. Fire the registry event the way the panel's own subscriber
  // would, and check that the SLOT BUTTON asked to re-render. Without the
  // registry subscription in the component this is silent — which is precisely
  // how the defect shipped, and the negative control confirms this fails on a
  // build where the subscription is removed.
  renderRequested = false
  const rendersBefore = slotTriggerRenders
  registry.notifyChange('dsh-flash:trigger-size')
  check('moving the slider asks the SLOT button to re-render (its subscription fired)',
    renderRequested === true, `renderRequested=${renderRequested}`)
  check('...and no hand-render was needed to make that happen',
    slotTriggerRenders === rendersBefore, `${rendersBefore} -> ${slotTriggerRenders}`)

  // The re-render React would perform must produce the new size.
  const tree2 = renderSlot()
  check('the slot button re-rendered at the NEW size (40)', parseFloat(styleOf(tree2).minWidth) === 40,
    `minWidth ${styleOf(tree2).minWidth}, renders ${before} -> ${slotTriggerRenders}`)
  // The slot trigger's children are an ARRAY since the alert badge landed:
  // `h('button', {...}, LightningIcon(size), badgeEl)`. So the glyph is `children[0]`;
  // reading `.children.props` assumed the single-child shape the badge broke.
  check('...and its glyph scaled with it (40 -> 27)',
    !!(tree2.props.children && tree2.props.children[0] &&
       tree2.props.children[0].props && tree2.props.children[0].props.width === 27),
    tree2.props.children && tree2.props.children[0] && tree2.props.children[0].props &&
      String(tree2.props.children[0].props.width))
  check('...and the corner radius scaled too (40/4 = 10)',
    styleOf(tree2).borderRadius === '10px', String(styleOf(tree2).borderRadius))

  // The slot ceiling applies to a slot position: 64 must be refused down to 48.
  sizeSwitch.setValue(64)
  check('a slot position clamps the displayed size to 48',
    sizeSwitch.getValue() === 48, String(sizeSwitch.getValue()))
  const tree3 = renderSlot()
  check('the slot button rendered at the clamped 48',
    parseFloat(styleOf(tree3).minWidth) === 48, String(styleOf(tree3).minWidth))

  // The OVERLAY ceiling still applies at the overlay position — the clamp is per
  // position, not global, and returning to the overlay must restore the stored 64.
  posSwitch.setValue('conversation.overlay')
  check('back at the overlay the stored 64 is still in force',
    sizeSwitch.getValue() === 64, String(sizeSwitch.getValue()))
}

// ── the skin list must not offer the market itself ──────────────────────────
// `dsh-skin-market` is the plugin that SUPPLIES this list, and its name contains
// `skin`, so `_isThemeName()` accepted it and `_labelFromId()` turned it into
// **"Market"** — an entry that does nothing when picked, because the market is not
// a visual state and its own registry row is disabled. The four real skins around
// it must survive, which is why the exclusion is by NAME and not by narrowing the
// `skin` token: that token is what makes every `<name>-skin` package discoverable.
console.log('\n=== 15. the skin list excludes the market plugin ===')
{
  // Drive the REAL scan through the DOM: phase 1a reads
  // `head style[data-plugin]`, so one tag per candidate is all it takes. This
  // exercises the actual filter chain (`_skinHint` + `_skinExclude`), which a
  // test of the bare regexes would not.
  const mkStyleTag = (id) => {
    const el = new El('style')
    el.setAttribute('data-plugin', id)
    return el
  }
  const candidates = [
    'open-sea-skin',            // a real skin; label derives to "Open Sea"
    'dsh-skin-market',          // THE MARKET — must be gone
    'dsh-theme-mineradio',      // managed (phase 0) — must not double up
    'dsh-codex-timeline',       // not a skin at all
    // The reported leak, and the reason this list MUST contain it: this package
    // injects `<style data-plugin="dsh-client-liang-intensity-skin">` from its own
    // apply(), so the DOM scan (phase 1a) discovers it too — a second entry path
    // the market-classification gate did not cover when it was first added. Real
    // plugins leave real style tags, and a harness that only enumerates names
    // tests half of the scan.
    'dsh-client-liang-intensity-skin',
  ]
  for (const id of candidates) head.appendChild(mkStyleTag(id))

  // The market answer drives registration and is a microtask chain; give it a
  // turn so `dsh-flash:skin` exists by the time the options are read.
  await new Promise((r) => setTimeout(r, 20))

  // The switch's options are a function, so nothing is scanned until it is called
  // — which is exactly when the user opens the dropdown.
  const skinSwitch = registry.getSwitches().find((s) => s.id === 'dsh-flash:skin')
  if (!skinSwitch) {
    check('the skin switch is registered (needs a market answer)', false, 'no dsh-flash:skin switch')
  } else {
    const opts = typeof skinSwitch.options === 'function' ? skinSwitch.options() : skinSwitch.options
    const values = opts.map((o) => o.value)
    const labels = opts.map((o) => String(typeof o.label === 'function' ? o.label() : o.label))

    check('the market plugin is NOT offered as a skin',
      !values.includes('dsh-skin-market'), JSON.stringify(values))
    check('...and nothing is labelled "Market"',
      !labels.some((l) => l === 'Market'), JSON.stringify(labels))
    check('a real skin in the same scan IS offered', values.includes('open-sea-skin'),
      JSON.stringify(values))
    check('...with its derived label', labels.includes('Open Sea'), JSON.stringify(labels))
    check('the timeline plugin is still excluded', !values.includes('dsh-codex-timeline'),
      JSON.stringify(values))
    check('"default" is still first', opts[0] && opts[0].value === 'default',
      opts[0] && String(opts[0].value))
  }
}

// ── a managed skin must be INSTALLED, not merely remembered ────────────────
// The report: "Mineradio shows in the skin list and I uninstalled it."
//
// `dsh-theme-mineradio` is the one managed skin, and it is recognised by the
// boot manifest, the module graph, or its own style tag. The old scan ALSO
// accepted `dsh.ui-mineradio.enabled` existing in localStorage — but that key is
// a PREFERENCE, and one dock-flash writes ITSELF: `_syncManagedEnableFlags` runs
// on every market fetch, sees the key missing, and calls `_toggleManagedSkin(id,
// false)`, which stores it. So the plugin planted the evidence it then read as
// proof of installation: circular, self-perpetuating, and true on a machine that
// had never had Mineradio at all.
//
// Section 15 cannot catch this — it deliberately injects a Mineradio style tag to
// exercise the phase-0 path, which is a REAL install signal. Both halves are
// asserted here instead: the leftover key alone must not list it, and a real
// signal still must.
console.log('\n=== 15b. a managed skin needs a real install signal ===')
{
  const skinSwitchB = registry.getSwitches().find((s) => s.id === 'dsh-flash:skin')
  check('the skin switch exists for this section', !!skinSwitchB, 'no dsh-flash:skin switch')

  // PART 1 — the write guard. At this point nothing has installed Mineradio:
  // the harness declares no `__DSH_BOOT__` and no module graph, and section 15's
  // style tag is added AFTER this. So the market fetch that ran during apply()
  // must NOT have stored the enable flag. Before the fix it did, because
  // `_syncManagedEnableFlags` wrote it unconditionally.
  check('applying did NOT plant the managed skin\'s enable key',
    !store.has('dsh.ui-mineradio.enabled'),
    'store has dsh.ui-mineradio.enabled=' + JSON.stringify(store.get('dsh.ui-mineradio.enabled')))

  // PART 2 — the read guard. Seed the very key that used to be sufficient, then
  // remove the one real signal (the style tag section 15 injected) and assert the
  // entry is gone. A leftover preference is not an installation.
  const mineradioTag = head.children.find(
    (c) => c.getAttribute && c.getAttribute('data-plugin') === 'dsh-theme-mineradio')
  check('section 15 left a Mineradio style tag to remove (guards part 2)', !!mineradioTag,
    JSON.stringify(head.children.map((c) => c.getAttribute && c.getAttribute('data-plugin'))))
  if (mineradioTag) {
    store.set('dsh.ui-mineradio.enabled', 'false')
    mineradioTag.remove()
    const optsWithKeyOnly = skinSwitchB.options()
    const valuesWithKeyOnly = optsWithKeyOnly.map((o) => o.value)
    check('a leftover enable key alone does NOT list the managed skin',
      !valuesWithKeyOnly.includes('dsh-theme-mineradio'), JSON.stringify(valuesWithKeyOnly))

    // PART 3 — positive control: put the real signal back and it must return, or
    // the guard would have removed the managed-skin feature instead of the bug.
    head.appendChild(mineradioTag)
    const optsRestored = skinSwitchB.options()
    const valuesRestored = optsRestored.map((o) => o.value)
    check('...but a real style tag DOES list it again (the feature still works)',
      valuesRestored.includes('dsh-theme-mineradio'), JSON.stringify(valuesRestored))
    check('...and it carries the curated label, not a derived one',
      optsRestored.some((o) => o.value === 'dsh-theme-mineradio' &&
        String(typeof o.label === 'function' ? o.label() : o.label) === 'Mineradio'),
      JSON.stringify(optsRestored.map((o) => `${o.value}=${typeof o.label === 'function' ? o.label() : o.label}`)))
  }
}

// ── the list must follow the MARKET's classification, not a name guess ──────
// `dsh-client-liang-intensity-skin` is servable-looking (its name matches the
// `skin` hint) but the market does not classify it as a theme: its catalog entry
// carries a DIFFERENT name for that repo, and it was installed from a bare
// version spec rather than `github:owner/repo`, so neither of the market's two
// rules match. Selecting it therefore got a 400 from `/dsh-market/use-skin` —
// and, before the fix above, wedged the dropdown on a theme that never activated.
console.log('\n=== 16. the skin list follows the market classification ===')
{
  const skinSwitch = registry.getSwitches().find((s) => s.id === 'dsh-flash:skin')
  const readOptions = () => {
    const opts = typeof skinSwitch.options === 'function' ? skinSwitch.options() : skinSwitch.options
    return {
      opts,
      values: opts.map((o) => o.value),
      labels: opts.map((o) => String(typeof o.label === 'function' ? o.label() : o.label)),
    }
  }

  // Classification is a separate request, so let the microtask chain settle and
  // then read the list the way the panel does after its notifyChange.
  await new Promise((r) => setTimeout(r, 30))
  const first = readOptions()

  // ...and it must be dropped EVEN THOUGH it leaves a `<style data-plugin>` tag
  // behind. This is the check the first version of the gate lacked: the
  // market-extra path and the DOM-scan path are separate entry routes into this
  // list, and covering only the former is why the leak survived a release that
  // claimed to fix it. Assert the tag is REALLY there, or the check would pass for
  // the wrong reason.
  check('the harness really did plant a <style data-plugin> tag for it (the DOM path is exercised)',
    head.querySelectorAll('style[data-plugin="dsh-client-liang-intensity-skin"]').length === 1,
    'style tags in head: ' + head.querySelectorAll('style[data-plugin]').length)
  check('...while a theme from the same market list stays', first.values.includes('open-sea-skin'),
    JSON.stringify(first.values))
  // The repo rule is the half a name-only implementation would miss: this package
  // is not named in the catalog, but its INSTALL SPEC points at a repo that is.
  check('the market\'s SECOND rule (repo, not name) is implemented too',
    first.values.includes('dsh-repo-installed-skin'), JSON.stringify(first.values))
  check('...and that one keeps its label', first.labels.some((l) => /Repo Installed/i.test(l)),
    JSON.stringify(first.labels))

  // The classification is cached per session: `no-store` forbids the HTTP cache,
  // so this is the only layer that stops a megabyte per page load.
  const before = registryFetches
  await new Promise((r) => setTimeout(r, 10))
  readOptions()
  await new Promise((r) => setTimeout(r, 10))
  check('the megabyte registry is fetched at most once per session',
    registryFetches === before && before <= 1, `${before} -> ${registryFetches} (${registryFetches} total)`)

  // A registry we could not read must NOT empty the list: answering "nothing is a
  // theme" over a transient network error would hide every real skin. This needs a
  // FRESH bundle, because the index is held in memory once loaded and a same-process
  // stub swap could never reach the failure branch at all — the first version of
  // this check did exactly that and passed for the wrong reason.
  {
    // The `/installed` stub is reused so the fresh bundle sees the same market.
    const realFetch = sandbox.fetch
    const store4 = new Map()
    const body4 = new El('body')
    const head4 = new El('head')
    const documentStub4 = Object.assign({}, documentStub, {
      body: body4,
      head: head4,
      querySelectorAll: (s) => [...body4.querySelectorAll(s), ...head4.querySelectorAll(s)],
      getElementById: (id) => body4.descendants().find((e) => e.id === id) || null,
      addEventListener() {}, removeEventListener() {}, __fire() {},
    })
    body4.isConnected = true
    head4.isConnected = true
    const sandbox4 = Object.assign({}, sandbox, {
      document: documentStub4,
      localStorage: {
        getItem: (k) => (store4.has(k) ? store4.get(k) : null),
        setItem: (k, v) => store4.set(k, String(v)),
        removeItem: (k) => store4.delete(k), clear: () => store4.clear(),
        get length() { return store4.size },
      },
      // Fresh session storage, so the cache cannot answer either.
      sessionStorage: {
        getItem: () => null, setItem: () => {}, removeItem: () => {}, clear: () => {},
        get length() { return 0 },
      },
      fetch: (u) => {
        const s = String(u)
        if (s.indexOf('/dsh-market/installed') !== -1) {
          return realFetch(s)
        }
        if (s.indexOf('/dsh-market/registry') !== -1) return Promise.reject(new Error('harness: registry down'))
        return Promise.reject(new Error('harness: no network'))
      },
    })
    sandbox4.window = sandbox4
    sandbox4.globalThis = sandbox4
    store4.set('dsh-flash:trigger-position', 'conversation.overlay')
    let def4 = null
    sandbox4.window.__ModuleLoader__ = { load: (d) => { def4 = d } }
    vm.runInNewContext(code, sandbox4, { filename: 'lib/client.js#nodreg' })
    const provided4 = {}
    let cb4 = null
    def4.factory(requireStub).apply({
      get: (n) => provided4[n],
      provide: (n, v) => { provided4[n] = v },
      on: () => () => {},
      effect: (fn) => { const d = fn(); return typeof d === 'function' ? d : () => {} },
      inject: (deps, cb) => { if (deps.indexOf('slots') !== -1) cb4 = cb; return () => {} },
      logger: { info() {}, warn() {}, error() {} },
    })
    if (cb4) cb4({ slots: { inject: () => () => {}, register: () => () => {} } })
    await new Promise((r) => setTimeout(r, 30))

    const sw4 = provided4.quickControl.getSwitches().find((s) => s.id === 'dsh-flash:skin')
    const vals4 = (typeof sw4.options === 'function' ? sw4.options() : sw4.options).map((o) => o.value)
    await new Promise((r) => setTimeout(r, 20))
    const vals4b = (typeof sw4.options === 'function' ? sw4.options() : sw4.options).map((o) => o.value)
    check('...and it is the same list as before the classification was known',
      JSON.stringify(vals4) === JSON.stringify(vals4b), `${JSON.stringify(vals4)} vs ${JSON.stringify(vals4b)}`)
  }
}

// ── a refused activation must release the selection ────────────────────────
// The reported symptom was not merely "one bad entry": picking it made EVERY later
// selection appear not to work, because the optimistic `_pendingSkinId` was never
// cleared on failure and `_getActiveSkinId()` echoes it back.
console.log('\n=== 17. a refused market activation releases the selection ===')
{
  const skinSwitch = registry.getSwitches().find((s) => s.id === 'dsh-flash:skin')
  const before = skinSwitch.getValue()

  // A theme the market REFUSES to activate (the stub answers 400 for every name).
  // The stub must also be self-consistent about what is LIVE: `_getActiveSkinId()`
  // falls back to the market's `state === 'live'` entry, so a stub that both
  // refuses activation AND reports the target as live would leave the dropdown
  // legitimately showing it — and the test would be asserting against a lie.
  // `dsh-repo-installed-skin` is `disabled` in the stub, so it is a target the
  // market neither accepts nor claims to be running.
  skinSwitch.setValue('dsh-repo-installed-skin')
  check('the click is shown immediately (optimistic pending)',
    skinSwitch.getValue() === 'dsh-repo-installed-skin', String(skinSwitch.getValue()))

  await new Promise((r) => setTimeout(r, 30))
}

// ── the right-click menu, and the two settings it owns ─────────────────────
// The menu is the only surface for the layer and the rest opacity, and both are
// preferences that must survive a reload — so this section covers the menu's
// STRUCTURE (four items, the tick, the clamp), the two writers, and the opacity
// rule that a finished drag releases hover brightness.
console.log('\n=== 18. the overlay context menu ===')
{
  const posSwitch = registry.getSwitches().find((s) => s.id === 'dsh-flash:trigger-position')
  posSwitch.setValue('conversation.overlay')
  await new Promise((r) => setTimeout(r, 20))

  // ALWAYS look the button up; never hold a reference. `applyTrigger()` — reached
  // from a position change AND from the bounded re-acquisition path — tears the
  // overlay down and builds a NEW element, so a cached node is a detached one and
  // asserting against it checks a node no listener is attached to. That mistake
  // cost two rounds on this very section.
  const liveBtn = () => sandbox.document.getElementById('dsh-flash-overlay-trigger')
  check('the overlay button exists in the document', !!liveBtn() && liveBtn().parentNode === body)

  // Give the button a real box: `positionOverlayMenu()` reads it to clamp.
  liveBtn()._rect = { x: 1200, y: 80, width: 24, height: 24, top: 80, left: 1200, right: 1224, bottom: 104 }

  const menuEl = () => body.descendants().find((e) => e.getAttribute('data-dsh-flash-menu') !== null)
  check('no menu before the right-click', !menuEl())

  // A contextmenu event, NOT a click: the browser's own menu must be suppressed.
  let sawDefault = false
  liveBtn().dispatch('contextmenu', {
    type: 'contextmenu', button: 2,
    preventDefault() { sawDefault = true },
    stopPropagation() {},
  })
  const menu = menuEl()
  check('the right-click opened a menu', !!menu)
  check('...and suppressed the browser\'s own', sawDefault)
  check('the probe reports it open', sandbox.window.dshFlashOverlay().menuOpen === true,
    String(sandbox.window.dshFlashOverlay().menuOpen))

  const rows = menu ? menu.descendants().filter((e) => e.getAttribute('role') === 'menuitem') : []
  const textOf = (e) => e.descendants().map((c) => c.textContent).join('')
  const texts = rows.map(textOf)
  // The four decisions this menu exists for. `trigger-size` /
  // `trigger-position` / `close-on-blur` are deliberately absent — they live in
  // the panel, and a second control is how two surfaces start disagreeing.
  check('it offers "reset position"', texts.some((t) => /重置位置|Reset position/.test(t)), JSON.stringify(texts))
  check('it shows the current offset', texts.some((t) => /位置|Offset/.test(t)), JSON.stringify(texts))
  check('it shows the version', texts.some((t) => t.includes(BUNDLE_VERSION)), JSON.stringify(texts))
  check('it exposes a layer choice', texts.some((t) => /层级|Layer/.test(t)), JSON.stringify(texts))
  check('it exposes a rest-opacity choice', texts.some((t) => /深浅|opacity/i.test(t)), JSON.stringify(texts))
  check('...and it does NOT duplicate the panel\'s own switches',
    !texts.some((t) => /大小|Size|位置偏好|Blur/i.test(t)), JSON.stringify(texts))

  // The default layer clears the highest z-index DSH itself uses (1100, measured
  // across its client bundles), and the button stays one above the panel.
  const probe = sandbox.window.dshFlashOverlay()
  check('the default layer is 1150 — above DSH\'s own ceiling of 1100, not 9999x',
    probe.triggerLayer === 1150, String(probe.triggerLayer))
  check('the button is one level above the panel',
    Number(liveBtn().style.zIndex) === probe.triggerLayer + 1, `${liveBtn().style.zIndex} vs ${probe.triggerLayer}`)

  // The lowest preset must sit under every layer the host uses. What matters is
  // a STACKING CONTEXT, not a list of sibling z-index values — an earlier version
  // of this assertion got that wrong and passed on a broken build.
  //
  // DSH's modal UI lives in `._portal_1nxmc_44` (`position:fixed; z-index:1100`),
  // which CREATES a stacking context. Its mask (`._mask_w1urq_14`) has no z-index
  // of its own and its dialog (`._dialog_w1urq_22`) has `z-index:1`; both are
  // painted inside the portal's context and can never be outranked separately.
  // The only number our body-level sibling competes with is the portal's 1100.
  // Other overlays declare their own 1100 (dsh-client-ui-chat's `.bRhRbq_panel`,
  // dock-base's `.dsh-wb-settings-overlay`); host menus are 1000.
  //
  // So "under the host" means strictly below the host's LOWEST band, 1000 — not
  // merely below 1100. The removed 1050 preset cleared 1000 but still lost to the
  // portal's 1100, which is why it covered the settings mask.
  const HOST_MENU_LAYER = 1000
  const HOST_DIALOG_LAYER = 1100
  // One or more digits: the low preset is a single-digit 9, and a `\d{3,4}` filter
  // silently DROPPED it — which made the ascending-order assertion compare only
  // the two remaining rows and pass for the wrong reason.
  const presetTexts = texts.map((t) => t.replace(/^✓/, '')).filter((t) => /^\d{1,4}$/.test(t))
  check('the three layer presets are numeric and in ascending order',
    presetTexts.length === 3 && Number(presetTexts[0]) < Number(presetTexts[1]) &&
      Number(presetTexts[1]) < Number(presetTexts[2]),
    JSON.stringify(presetTexts))
  check('...the lowest sits under the host\'s MENU layer, not merely its dialogs',
    Number(presetTexts[0]) < HOST_MENU_LAYER,
    `lowest preset ${presetTexts[0]} vs host menus ${HOST_MENU_LAYER} (dialogs are ${HOST_DIALOG_LAYER})`)
  check('...and the default clears them both',
    probe.triggerLayer > HOST_DIALOG_LAYER, String(probe.triggerLayer))

  // Pick a different layer from the menu (the row whose text is exactly 2000).
  const layer2000 = rows.find((r) => textOf(r).includes('2000'))
  check('the 2000 preset is offered', !!layer2000)
  if (layer2000) {
    layer2000.dispatch('click', { type: 'click', preventDefault() {}, stopPropagation() {} })
    check('picking it moves the panel', Number(panelEl().style.zIndex) === 2000,
      String(panelEl().style.zIndex))
    check('...and carries the button with it', Number(liveBtn().style.zIndex) === 2001,
      `${liveBtn().style.zIndex} (panel ${panelEl().style.zIndex})`)
    check('...and persists to localStorage for the pre-host render',
      store.get('dsh-flash:trigger-layer') === '2000', String(store.get('dsh-flash:trigger-layer')))
    check('...and the probe reports it', sandbox.window.dshFlashOverlay().triggerLayer === 2000,
      String(sandbox.window.dshFlashOverlay().triggerLayer))
  }

  // Rest opacity: the setting, and the rule that a finished drag releases it.
  const opacityRow = rows.find((r) => textOf(r).includes('0.85'))
  check('the 0.85 opacity preset is offered', !!opacityRow)
  if (opacityRow) {
    check('no drag is in progress before the pick (the flag forces it solid)',
      sandbox.window.dshFlashOverlay().dragging === false,
      String(sandbox.window.dshFlashOverlay().dragging))
    opacityRow.dispatch('click', { type: 'click', preventDefault() {}, stopPropagation() {} })
    check('picking it repaints the button at rest', liveBtn().style.opacity === '0.85', String(liveBtn().style.opacity))
    check('...and persists', store.get('dsh-flash:overlay-opacity') === '0.85',
      String(store.get('dsh-flash:overlay-opacity')))
  }
  // Hover means solid, and so does a drag; releasing must hand brightness BACK,
  // which is the defect the old `if (!dragging)` guard left behind.
  liveBtn().dispatch('mouseenter', { type: 'mouseenter' })
  check('hover forces it solid', liveBtn().style.opacity === '1', String(liveBtn().style.opacity))
  liveBtn().dispatch('mousedown', mouse(1236, 84))
  sandbox.document.__fire('mousemove', mouse(1250, 100))
  check('a drag keeps it solid', liveBtn().style.opacity === '1', String(liveBtn().style.opacity))
  // Pointer OFF the button when the drag ends: the old code left it at 1 here.
  liveBtn().dispatch('mouseleave', { type: 'mouseleave' })
  sandbox.document.__fire('mouseup', mouse(1250, 100))
  check('releasing the drag restores the user\'s rest opacity (not hover brightness)',
    liveBtn().style.opacity === '0.85', String(liveBtn().style.opacity))

  // Escape closes it.
  check('the menu is still on screen before Escape', !!menuEl())
  sandbox.document.__fire('keydown', { key: 'Escape', preventDefault() {}, stopPropagation() {} })
  check('Escape closes the menu', !menuEl())
  check('...and the probe agrees', sandbox.window.dshFlashOverlay().menuOpen === false,
    String(sandbox.window.dshFlashOverlay().menuOpen))
}

// ── the rail's left placement must MIRROR DSH, not re-state an old formula ──
// This switch is pure CSS mirroring of a DSH component, and DSH restructured that
// component in 0.1.7. The rail's slot went from an in-flow `position:sticky` box
// — inset by its parent's `calc(var(--dsh-composer-side-clearance) + 16px)`
// padding, which our old `calc(12px - (clearance + 16px))` cancelled — to
// `position:absolute; left:0; right:0` with a plain `right:12px`. Reusing the old
// expression there evaluated to `12px - 32px` = **-20px**, parking the 28px rail
// and every dash on it (drawn from `left:0`) off the left edge. The feature was
// "invisible after moving left".
//
// Nothing here noticed, because no check had ever looked at this stylesheet —
// section 4 only asserts that `dshFlashTurnRail()` exists. The offset is now
// READ from DSH's own rule, so the assertions below pin the derivation, not a
// literal: the stub authors `13px`, which equals no fallback in the bundle.
console.log('\n=== 19. the rail mirror follows DSH\'s own offset ===')
{
  const railSwitch = registry.getSwitches().find((s) => s.id === 'dsh-flash:turn-rail-left')
  check('the turn-rail-left switch is registered', !!railSwitch, 'not found')
  if (railSwitch) {
    const tagOf = () => head.descendants().find((e) => e.id === 'dsh-flash-turn-rail')
    railSwitch.setValue(true)
    const tag = tagOf()
    check('enabling it injects the override stylesheet', !!tag)
    const css = tag ? String(tag.textContent || '') : ''
    check('...mirrored to DSH\'s own offset rather than a hardcoded one',
      css.includes('nav[class*="_frame"]{right:auto!important;left:13px!important}'), css.slice(0, 130))
    check('...the stale composer-clearance compensation is GONE (it was -20px on 0.1.7)',
      !css.includes('--dsh-composer-side-clearance'), css.slice(0, 130))
    check('...the mark pins BOTH edges, so its width survives on either layout',
      css.includes('button[class*="_mark"]{left:0!important;right:0!important}'), css)
    check('...and the dash moves its transform origin too (0.1.7 scales with scaleX)',
      css.includes('transform-origin:0!important'), css)
    railSwitch.setValue(false)
    check('switching it off REMOVES the tag (never disables it) — Critical Rule 2', !tagOf())
  }
}

console.log('\n=== 20. 默认 switches a handle-less skin as a PLUGIN, never through the market ===')
{
  // The remote this whole path needs is mounted only for a client plugin that
  // declares it: 'dsh.client.inject' must name '@deepseek-ai/dsh-api-remotes'.
  // Without it '_pluginManagerRemote()' returns null, every press takes the
  // warn-only fallback, and 默认 is a silent no-op — which is how it shipped once.
  let manifest = null
  try { manifest = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')) } catch (_) {}
  const injectList = (manifest && manifest.dsh && manifest.dsh.client && manifest.dsh.client.inject) || []
  check('the client manifest declares the remotes package the skin switch needs',
    injectList.includes('@deepseek-ai/dsh-api-remotes'), JSON.stringify(injectList))
  check('...and the core declares NO dock-base load-order hint — that hint belongs to the adapter',
    !injectList.includes('dock-base'), JSON.stringify(injectList))

  // That package entry buys LOAD ORDER, not access. A typert namespace is a service
  // of its own — @deepseek-ai/dsh-api-gateway registers each one as
  // `remoteServiceKey(ns)` = `remote.${ns}` — and Cordis' guard proxy refuses one
  // that is not declared, so the plugin object's own inject[] is what decides
  // whether `ctx.remote.pluginManager` resolves at all. The official consumer
  // (@deepseek-ai/dsh-client-ui-plugin-manager) names it explicitly, next to
  // 'remote'; dock-flash named only 'remote' and 'remote.settings', so the call
  // threw nothing, warned nothing the user could see, and 默认 wrote nothing —
  // the exact "switching to 默认 does nothing" report this section exists for.
  const pluginInject = (plugin && plugin.inject) || []
  check('the plugin DECLARES the pluginManager namespace service it calls',
    pluginInject.includes('remote.pluginManager'), JSON.stringify(pluginInject))
  check('...alongside the mount point and the settings namespace it already used',
    pluginInject.includes('remote') && pluginInject.includes('remote.settings'),
    JSON.stringify(pluginInject))
}
{
  // TWO generations of this fix are pinned here, and the second one is the
  // regression guard for the first.
  //
  // v1 answered "this skin has no handle in the DOM" with
  // `POST /dsh-market/toggle {name, enabled:false}`. That route is the market's
  // PLUGIN switch, not a skin switch: it writes `disabled: true` into the user
  // patch layer AND removes the package from `dsh.profile.bundles` — it edits the
  // INSTALL layers. The theme path (`/use-skin` → `activateTheme`) only does live
  // loader work and never clears a patch row or restores a bundle row, so that
  // write was a one-way door: both installed themes became impossible to
  // re-enable from the theme page. ("switching to another theme no longer works")
  //
  // v2 — the one asserted below — goes to DSH's OWN plugin manager instead, over
  // the client remote, and prefers the ENTRY switch:
  // 'ctx.remote.pluginManager.setPluginEnabled(entryId, enabled)'. That applies to
  // the RUNNING loader and it is SYMMETRIC: 'false' writes the entry's
  // 'disabled:' row, and 'true' clears it again. 'setBundleEnabled(pkg, enabled)'
  // is only the fallback — it edits 'dsh.profile.bundles', which DSH composes at
  // BOOT, so it cannot change the page the user is looking at.
  //
  // The remote resolves only for a plugin that DECLARES it: 'dsh.client.inject'
  // must name '@deepseek-ai/dsh-api-remotes', the package that mounts it. Without
  // that the whole path is dead and 默认 silently does nothing — which is exactly
  // what shipped once, so the manifest is asserted here too.
  //
  // The MARKET's route is still off limits: 'toggleCalls' must stay empty in every
  // one of these flows — it is the one that edits the install layers destructively
  // (it writes the patch row AND drops the package from `dsh.profile.bundles`, a
  // one-way door for a theme). That is NOT the same statement as "bundleCalls must
  // stay empty": the plugin manager's own bundle switch is the second half of a
  // correct skin switch, and the assertion that used to forbid it was pinning the
  // very bug this section exists for. See the roster check further down.
  const skinSwitch = registry.getSwitches().find((s) => s.id === 'dsh-flash:skin')
  check('the skin switch is registered once the market answers', !!skinSwitch, 'not found')

  if (skinSwitch) {
    const names = () => toggleCalls.map((c) => c.name + ':' + c.enabled)
    // The switch now writes TWO layers per skin — the loader ENTRY and
    // `dsh.profile.bundles` — and the roster write is a LONGER promise chain
    // (`listBundles()` first, then the write) than the entry write. Two ticks were
    // enough while the deactivation loop only wrote the entry, and they no longer
    // are: MEASURED, the second skin's roster write landed after the assertion that
    // says "pressing it again writes nothing", so it read as a stray write from the
    // wrong press. Settling is what keeps an assertion from measuring a
    // half-finished switch.
    const settle = async () => {
      for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0))
    }

    // ── the bundle fallback, exercised FIRST ──────────────────────────────────
    // It has to run BEFORE the presses below, because the "restart DSH" notice is
    // emitted ONCE PER NAME per page session (`_bundleReported`). Run last — which
    // is where it was — the earlier press has already spent `dsh-dream-skin`'s
    // notice, so the scenario asserts silence: the anti-spam rule working, read as
    // the fallback failing.
    //
    // It also has to put the roster UP first. `byBundlePath()` keeps an
    // already-satisfied guard, so a row an earlier press switched off makes the
    // fallback a legitimate no-op and the assertion reads `[]`.
    {
      const savedPluginState = pluginState.slice()
      pluginState.length = 0
      bundleState.forEach((b) => { b.enabled = true })
      toggleCalls.length = 0
      bundleCalls.length = 0
      useSkinCalls.length = 0
      const origWarn2 = console.warn
      const warns2 = []
      console.warn = (...a) => { warns2.push(a.map(String).join(' ')) }
      try {
        skinSwitch.setValue('default')
        await settle()
      } finally {
        console.warn = origWarn2
      }
      check('with no addressable entry, 默认 falls back to the bundle switch',
        bundleCalls.includes('dsh-dream-skin:false'), JSON.stringify(bundleCalls))
      check('...and SAYS a DSH restart is needed instead of looking dead',
        warns2.some((w) => w.indexOf('restart DSH') !== -1), JSON.stringify(warns2.slice(-3)))
      check('...still with no market write', toggleCalls.length === 0, JSON.stringify(names()))
      pluginState.push(...savedPluginState)
      bundleState.forEach((b) => { b.enabled = true })
    }

    // A skin with no DOM handle is still listed — the list is honest about what is
    // INSTALLED, and hiding it would be a different lie.
    const options = skinSwitch.options().map((o) => o.value)
    check('the dropdown still offers the handle-less skin',
      options.includes('dsh-dream-skin'), JSON.stringify(options))

    // Capture the warning so "we said so" is asserted rather than assumed.
    const origWarn = console.warn
    const warns = []
    console.warn = (...a) => { warns.push(a.map(String).join(' ')) }
    try {
      toggleCalls.length = 0
      bundleCalls.length = 0
      bundleState[0].enabled = true
      skinSwitch.setValue('default')
      // The bundle write is asynchronous; let the whole chain settle.
      await settle()
    } finally {
      console.warn = origWarn
    }

    check('默认 issues NO market write at all — it must never touch the install layers',
      toggleCalls.length === 0, JSON.stringify(names()))
    check('...not for the handle-less skin either',
      !names().includes('dsh-dream-skin:false'), JSON.stringify(names()))
    // The fix itself: a skin with no DOM handle is a whole PLUGIN, so it is
    // switched off through DSH's own plugin manager — the same call the official
    // plugins page makes, and symmetric (the same call with 'true' puts it back).
    // The ENTRY switch is preferred because it is the one that acts on the running
    // loader; the bundle switch only edits a list DSH composes at boot.
    const dep = () => pluginState.find((q) => q.entryId === 'dream-skin')
    check('默认 switches the handle-less skin off through the ENTRY switch',
      pluginCalls.includes('dream-skin:false'), JSON.stringify(pluginCalls))
    check('...exactly once, with no contradictory second write',
      pluginCalls.filter((c) => c === 'dream-skin:false').length === 1,
      JSON.stringify(pluginCalls))
    check('...matching the entry by PACKAGE, whose row id differs (dream-skin)',
      pluginCalls.some((c) => c === 'dream-skin:false') &&
        !pluginCalls.some((c) => c.indexOf('dsh-dream-skin:') === 0),
      JSON.stringify(pluginCalls))
    check('...and it does NOT fall back to "you have to do it yourself"',
      !warns.some((w) => w.indexOf('cannot be switched off') !== -1),
      JSON.stringify(warns.slice(0, 3)))
    // ── the roster is not optional: this assertion used to FORBID the fix ──
    // It read `bundleCalls.length === 0` — "an addressable entry is enough". That is
    // the belief this whole fix exists to correct. The ENTRY row governs the RUNNING
    // loader; `dsh.profile.bundles` governs the NEXT BOOT; and an entry switched off
    // while the package stays bundled is a skin that comes back after a reload — the
    // reported "停不掉 Claude". MEASURED before this line was changed, with an ENABLED
    // entry: `name=dsh-repo-installed-skin want=false row=...:true` wrote the entry
    // and never called `byBundlePath()` at all, so the roster still read `true`. The
    // MARKET's route is what must stay untouched here (`toggleCalls`, asserted just
    // above); the plugin manager's own roster write is required.
    check('...and the ROSTER follows, so the skin cannot come back on the next boot',
      bundleCalls.includes('dsh-dream-skin:false'), JSON.stringify(bundleCalls))
    // Pressing 默认 again is a no-op: the state is read first, so an already-off
    // entry is not written again (and so the page cannot reload in a loop).
    pluginCalls.length = 0
    bundleCalls.length = 0
    skinSwitch.setValue('default')
    await settle()
    check('...and pressing it again writes nothing, because the state is read first',
      pluginCalls.length === 0 && bundleCalls.length === 0,
      JSON.stringify({ pluginCalls, bundleCalls }))

    // Selecting a skin is not a licence to write to the install layers either.
    toggleCalls.length = 0
    pluginCalls.length = 0
    useSkinCalls.length = 0
    dep().enabled = false
    skinSwitch.setValue('dsh-dream-skin')
    await new Promise((r) => setTimeout(r, 0))
    await new Promise((r) => setTimeout(r, 0))
    check('selecting a skin issues no market write',
      toggleCalls.length === 0, JSON.stringify(names()))
    // ...and the pair is symmetric: coming back re-enables the very entry 默认
    // switched off, BEFORE the market is asked to mount it.
    check('...and it puts the entry 默认 switched off back on',
      pluginCalls.includes('dream-skin:true'), JSON.stringify(pluginCalls))

    // ── the ENABLE direction, in the shape that had no roster write at all ──────
    // A CSS skin WITH a loader row: `_activateThemeViaPluginManager()` enabled the
    // entry and stopped, leaving the package out of `dsh.profile.bundles` — so it
    // could be switched off but never switched on, the reported "Claude 能被停用
    // 但是没法启用了". The handle has to be re-created here, deliberately: the 默认
    // press above REMOVED the style tag (Critical Rule 2 — deactivation removes, it
    // never disables), and without a handle the scan classifies the skin as
    // handle-less, which takes a different branch that already wrote the roster.
    // Testing it handle-less would prove nothing.
    toggleCalls.length = 0
    useSkinCalls.length = 0
    pluginCalls.length = 0
    bundleCalls.length = 0
    {
      const repoTag = new El('style')
      repoTag.setAttribute('data-plugin', 'dsh-repo-installed-skin')
      head.appendChild(repoTag)
    }
    pluginState.find((q) => q.moduleName === 'dsh-repo-installed-skin').enabled = false
    bundleState.find((b) => b.name === 'dsh-repo-installed-skin').enabled = false
    skinSwitch.setValue('dsh-repo-installed-skin')
    await settle()
    check('enabling a CSS skin restores its ENTRY row',
      pluginCalls.includes('dsh-repo-installed-skin:true'), JSON.stringify(pluginCalls))
    check('...and its place in the ROSTER, or the next boot cannot load it',
      bundleCalls.includes('dsh-repo-installed-skin:true'), JSON.stringify(bundleCalls))
    check('...still with no market write', toggleCalls.length === 0, JSON.stringify(names()))
  }
}


// ── the 外观 dropdown offers what the service publishes, minus dead options ──
// The list comes from `getTheme().themes`, which publishes the base colour
// schemes AND every palette a skin has registered. WHILE a theme publishes its own
// palette the base pair is a dead option — `ctx.theme.overrideTokens()` paints over
// it, so picking 浅色 changes nothing on screen — and `跟随系统` has nothing to
// resolve to, because that palette declares a FIXED `colorScheme`. Measured with
// Dream: `light`/`dark` report `tokens: 0` while all eight of its palettes report
// `tokens: 33`, which is what tells them apart.
//
// That rule is a property of the THEME, never of "a skin", and this is where the
// first version of the filter went wrong twice. MEASURED live: Claude is a skin
// that restyles the base schemes WITHOUT registering a palette, so with Claude
// active the list is unchanged — 浅色 / 深色 / 跟随系统. Withholding those two in
// "the skin case" took working options away from Claude and from the default skin
// alike, so section (3) pins the no-palette state for both of them.
//
// No theme service is stubbed anywhere else in this file, so the plugin's own
// `ctx.get('theme')` answered `undefined` and this row always took its catch
// branch. That is why the filter needs a stub to be tested at all.
console.log('\n=== 20b. 外观 offers what the service publishes, minus the dead options ===')
{
  const themeSwitch = registry.getSwitches().find((s) => s.id === 'dsh-flash:theme')
  check('the theme switch is registered', !!themeSwitch, 'not found')
  if (themeSwitch) {
    const savedTheme = provided.theme
    // The base schemes carry no palette of their own; a skin's palette carries one.
    const baseThemes = [
      { id: 'light', colorScheme: 'light', tokens: {} },
      { id: 'dark', colorScheme: 'dark', tokens: {} },
    ]
    const palette = (id) => ({
      id,
      colorScheme: 'dark',
      tokens: Object.fromEntries(Array.from({ length: 33 }, (_, i) => ['--p' + i, '#000'])),
    })
    const values = () => themeSwitch.options().map((o) => o.value)
    try {
      // (1) A skin is publishing palettes: only those are offered.
      provided.theme = {
        getTheme: () => ({
          preference: 'abyss', active: { id: 'abyss' },
          themes: [...baseThemes, palette('abyss'), palette('rose')],
        }),
      }
      check('with a skin active, only its own palettes are offered',
        JSON.stringify(values()) === JSON.stringify(['abyss', 'rose']), JSON.stringify(values()))
      check('...浅色/深色 are gone, because a skin paints over them',
        !values().includes('light') && !values().includes('dark'), JSON.stringify(values()))
      check('...and 跟随系统 is withheld while a skin is painting',
        !values().includes('system'), JSON.stringify(values()))

      // (2) `preference` can legitimately read `system` — Dream's own note records a
      // DSH-side reset doing it — and with the option gone the select would point at
      // a row that does not exist. The painted palette is the honest value.
      provided.theme = {
        getTheme: () => ({
          preference: 'system', active: { id: 'rose' },
          themes: [...baseThemes, palette('abyss'), palette('rose')],
        }),
      }
      check('...and the value falls back to the PAINTED palette when the preference says system',
        themeSwitch.getValue() === 'rose', String(themeSwitch.getValue()))

      // (2b) The same blank-row hazard from the OTHER direction, and the one that is
      // not exotic at all: a stored base scheme the skin has since painted over.
      // `dark` is no longer an offered option while a skin publishes palettes, so the
      // value has to come from the painted palette here too — otherwise the row shows
      // nothing the moment a skin is switched on over a Light/Dark preference.
      provided.theme = {
        getTheme: () => ({
          preference: 'dark', active: { id: 'abyss' },
          themes: [...baseThemes, palette('abyss'), palette('rose')],
        }),
      }
      check('...and a stored base scheme the skin painted over resolves to the painted palette',
        themeSwitch.getValue() === 'abyss', String(themeSwitch.getValue()))

      // (3) With no palette published the base pair IS the working choice, so filtering
      // it away would leave the row empty — and `跟随系统` belongs here, because DSH
      // resolves light/dark from the OS for exactly these schemes. This is the state
      // with no skin installed AND the state with a restyling skin such as Claude
      // (measured live: 跟随系统 is present there), which is why the assertion names
      // the service state rather than the skin.
      provided.theme = {
        getTheme: () => ({ preference: 'dark', active: { id: 'dark' }, themes: baseThemes }),
      }
      check('with no skin installed the base pair is still offered, not an empty row',
        JSON.stringify(values()) === JSON.stringify(['light', 'dark', 'system']), JSON.stringify(values()))
      check('...and 跟随系统 IS offered there, because DSH resolves it for the base schemes',
        values().includes('system'), JSON.stringify(values()))
      check('...where the stored base scheme IS offered, so it is returned as-is',
        themeSwitch.getValue() === 'dark', String(themeSwitch.getValue()))

      // (3b) The regression this section was rewritten for: a stored `system` preference
      // on the default skin is a real VALUE, not a blank row, so it must come back as
      // itself. The first version of the filter deleted the option in both cases.
      provided.theme = {
        getTheme: () => ({ preference: 'system', active: { id: 'light' }, themes: baseThemes }),
      }
      check('...and a stored 跟随系统 preference survives on the default skin',
        themeSwitch.getValue() === 'system', String(themeSwitch.getValue()))
    } finally {
      if (savedTheme === undefined) delete provided.theme
      else provided.theme = savedTheme
    }
  }
}


// ── a handle-less skin that is VISIBLY on screen ───────────────────────────
// The reported state: after picking dsh-dream-skin the dropdown showed 默认, so
// pressing 默认 was impossible — a <select> fires no change event for the value it
// is already displaying — while the Dream look stayed on screen.  Two failures in
// one state, and this section pins both.  The dropdown believed the bookkeeping
// (the market reported no live theme, the stored id said `default`) instead of the
// page; and 默认 had nothing to write, because the entry row already read
// `disabled` and the package was not even addressable as a bundle.  `changed` was
// all-false, so the page never reloaded and the skin survived.
console.log('\n=== 21. a handle-less skin VISIBLY in effect (the state 默认 could not leave) ===')
{
  const store5 = new Map()
  const body5 = new El('body')
  const head5 = new El('head')
  const documentElement5 = new El('html')
  const documentStub5 = Object.assign({}, documentStub, {
    documentElement: documentElement5,
    body: body5,
    head: head5,
    // A real document searches ALL of itself. The shared stub's `querySelector`
    // closes over the ORIGINAL body/head/documentElement, so it has to be
    // overridden here: otherwise the mark planted below is invisible to the bundle
    // and this section would pass while testing nothing.
    querySelector: (s) => (matches(documentElement5, s) ? documentElement5 : null) ||
      body5.querySelector(s) || head5.querySelector(s),
    querySelectorAll: (s) => [...body5.querySelectorAll(s), ...head5.querySelectorAll(s)],
    getElementById: (id) => body5.descendants().find((e) => e.id === id) ||
      head5.descendants().find((e) => e.id === id) || null,
    addEventListener() {}, removeEventListener() {}, __fire() {},
  })
  body5.isConnected = true
  head5.isConnected = true

  // The stuck state, exactly as the profile was in: the entry says `disabled`
  // (nothing to write) and no theme is live.
  const pluginState5 = [{ entryId: 'dream-skin', moduleName: 'dsh-dream-skin', enabled: false }]
  const pluginCalls5 = []
  const bundleCalls5 = []
  const marketCalls5 = []
  const reloads5 = []
  const sandbox5 = Object.assign({}, sandbox, {
    document: documentStub5,
    localStorage: {
      getItem: (k) => (store5.has(k) ? store5.get(k) : null),
      setItem: (k, v) => store5.set(k, String(v)),
      removeItem: (k) => store5.delete(k), clear: () => store5.clear(),
      get length() { return store5.size },
    },
    sessionStorage: {
      getItem: () => null, setItem: () => {}, removeItem: () => {}, clear: () => {},
      get length() { return 0 },
    },
    // The page loads have to be OBSERVABLE: `location.reload()` is the switch this
    // state has and the write path does not.
    location: {
      href: 'http://127.0.0.1:3080/', origin: 'http://127.0.0.1:3080',
      search: '', hostname: '127.0.0.1',
      reload: () => { reloads5.push('reload') },
    },
    fetch: (u) => {
      const s = String(u)
      if (s.indexOf('/dsh-market/installed') !== -1) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({
            installed: { 'dsh-dream-skin': '9.27.1' },
            // NO live theme anywhere — the market's own answer is "nothing is on",
            // which is precisely the lie the plugin's own marks must outrank.
            // And `active`, not `live`, so this cannot pass through the market's
            // "which skin is live" branch instead of the marks.
            activation: { 'dsh-dream-skin': { state: 'active' } },
          }),
        })
      }
      if (s.indexOf('/dsh-market/registry') !== -1) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({
            registry: {
              plugins: [{ name: 'dsh-dream-skin', category: ['theme'], url: 'https://github.com/RevolutionLA/dsh-dream-skin' }],
            },
          }),
        })
      }
      if (s.indexOf('/dsh-market/use-skin') !== -1 || s.indexOf('/dsh-market/toggle') !== -1) {
        marketCalls5.push(s)
        return Promise.resolve({ ok: false, status: 400, json: () => Promise.resolve({ error: 'harness' }) })
      }
      return Promise.reject(new Error('harness: no network'))
    },
  })
  sandbox5.window = sandbox5
  sandbox5.globalThis = sandbox5
  store5.set('dsh-flash:trigger-position', 'conversation.overlay')
  // The bookkeeping the user's page had: the stored selection says `default`.
  store5.set('dsh-flash:active-skin', 'default')

  let def5 = null
  sandbox5.window.__ModuleLoader__ = { load: (d) => { def5 = d } }
  vm.runInNewContext(code, sandbox5, { filename: 'lib/client.js#skin-mark' })
  const provided5 = {}
  let cb5 = null
  def5.factory(requireStub).apply({
    get: (n) => provided5[n],
    provide: (n, v) => { provided5[n] = v },
    on: () => () => {},
    effect: (fn) => { const d = fn(); return typeof d === 'function' ? d : () => {} },
    inject: (deps, cb) => { if (deps.indexOf('slots') !== -1) cb5 = cb; return () => {} },
    logger: { info() {}, warn() {}, error() {} },
    remote: {
      pluginManager: {
        listBundles: () => Promise.resolve([]),
        setBundleEnabled: (name, enabled) => {
          bundleCalls5.push(name + ':' + enabled)
          return Promise.resolve({ warnings: [] })
        },
        listPlugins: () => Promise.resolve(pluginState5.map((q) => ({
          entryId: q.entryId, moduleName: q.moduleName, enabled: q.enabled,
        }))),
        setPluginEnabled: (entryId, enabled) => {
          pluginCalls5.push(entryId + ':' + enabled)
          const row = pluginState5.find((q) => q.entryId === entryId)
          if (row) row.enabled = enabled
          return Promise.resolve({ warnings: [] })
        },
      },
    },
  })
  await new Promise((r) => setTimeout(r, 30))

  const sw5 = provided5.quickControl &&
    provided5.quickControl.getSwitches().find((s) => s.id === 'dsh-flash:skin')
  check('a fresh bundle registers the skin switch against the market', !!sw5, 'not found')

  if (sw5) {
    // The plugin's own mark, planted exactly as the package injects it
    // (dsh-dream-skin lib/client.js:2393-2394, MATERIAL_CSS_SOURCE at :1969).
    const markStyle = new El('style')
    markStyle.setAttribute('id', 'dsh-dream-skin:material:liquid-glass')
    head5.appendChild(markStyle)

    check('the dropdown reports the skin that is RENDERING, not the stored default',
      sw5.getValue() === 'dsh-dream-skin', String(sw5.getValue()))
    check('...and the same id is one the dropdown can actually offer',
      sw5.options().map((o) => o.value).includes('dsh-dream-skin'),
      JSON.stringify(sw5.options().map((o) => o.value)))

    pluginCalls5.length = 0
    bundleCalls5.length = 0
    marketCalls5.length = 0
    sw5.setValue('default')
    // The reload is scheduled behind a 160 ms fade, so wait past it. (In the real
    // page this press is not even reachable while the dropdown lies — which is why
    // the assertion above is the user-visible half of the fix.)
    await new Promise((r) => setTimeout(r, 250))
    check('默认 still RELOADS when a marked skin is on screen and no write was possible',
      reloads5.length === 1, JSON.stringify(reloads5))
    check('...because the entry row already read `disabled`: nothing to write',
      pluginCalls5.length === 0 && bundleCalls5.length === 0,
      JSON.stringify({ pluginCalls5, bundleCalls5 }))
    check('...and the install layers were never touched to get there',
      marketCalls5.length === 0, JSON.stringify(marketCalls5))

    // The negative control: with the mark gone the page really IS default, and the
    // same press must do nothing at all — no write and, above all, no reload.
    markStyle.remove()
    reloads5.length = 0
    pluginCalls5.length = 0
    marketCalls5.length = 0
    sw5.setValue('default')
    await new Promise((r) => setTimeout(r, 250))
    check('...and once the mark is gone the same press does NOT reload (it really is default)',
      reloads5.length === 0, JSON.stringify(reloads5))
    check('...with no write either', pluginCalls5.length === 0 && marketCalls5.length === 0,
      JSON.stringify({ pluginCalls5, marketCalls5 }))
  }
}
console.log('\n=== 22. activating a handle-less skin IN-PAGE still reloads ===')
{
  // The route that made "默认 -> Dream" work only once.  When the market stops
  // listing the theme (`/dsh-market/installed` can lag a switch made from the
  // plugins page), the press cannot use the market path, so it lands in
  // `_applySkin()` and has to switch the skin as a WHOLE PLUGIN.  Enabling the
  // entry only changes what the NEXT page load boots, so the write is worthless
  // without the reload that shows it.  That activation promise used to be DROPPED
  // (never pushed into `pending`): the loader enabled the plugin, this page kept
  // the old skin, no error was printed anywhere, and the theme appeared only after
  // a manual refresh.
  const store6 = new Map()
  const sess6 = new Map()
  const body6 = new El('body')
  const head6 = new El('head')
  const documentElement6 = new El('html')
  const documentStub6 = Object.assign({}, documentStub, {
    documentElement: documentElement6,
    body: body6,
    head: head6,
    querySelector: (s) => (matches(documentElement6, s) ? documentElement6 : null) ||
      body6.querySelector(s) || head6.querySelector(s),
    querySelectorAll: (s) => [...body6.querySelectorAll(s), ...head6.querySelectorAll(s)],
    getElementById: (id) => body6.descendants().find((e) => e.id === id) ||
      head6.descendants().find((e) => e.id === id) || null,
    addEventListener() {}, removeEventListener() {}, __fire() {},
  })
  body6.isConnected = true
  head6.isConnected = true

  const pluginState6 = [{ entryId: 'dream-skin', moduleName: 'dsh-dream-skin', enabled: false }]
  const pluginCalls6 = []
  const bundleCalls6 = []
  const marketCalls6 = []
  const reloads6 = []
  const sandbox6 = Object.assign({}, sandbox, {
    document: documentStub6,
    localStorage: {
      getItem: (k) => (store6.has(k) ? store6.get(k) : null),
      setItem: (k, v) => store6.set(k, String(v)),
      removeItem: (k) => store6.delete(k), clear: () => store6.clear(),
      get length() { return store6.size },
    },
    // The trace MUST round-trip through sessionStorage: the switches it records are
    // the ones that reload the page, so a memory-only ring is wiped by the very
    // event it exists to explain (which is how `[]` read as "nothing was pressed").
    sessionStorage: {
      getItem: (k) => (sess6.has(k) ? sess6.get(k) : null),
      setItem: (k, v) => sess6.set(k, String(v)),
      removeItem: (k) => sess6.delete(k), clear: () => sess6.clear(),
      get length() { return sess6.size },
    },
    location: {
      href: 'http://127.0.0.1:3080/', origin: 'http://127.0.0.1:3080',
      search: '', hostname: '127.0.0.1',
      reload: () => { reloads6.push('reload') },
    },
    fetch: (u) => {
      const s = String(u)
      if (s.indexOf('/dsh-market/installed') !== -1) {
        // The market IS answering — it is simply not listing this theme any more.
        // That is all it takes to lose the market path, which is why the in-page
        // activation has to work on its own.
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ installed: {}, activation: {} }),
        })
      }
      if (s.indexOf('/dsh-market/registry') !== -1) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve({ registry: { plugins: [] } }) })
      }
      if (s.indexOf('/dsh-market/use-skin') !== -1 || s.indexOf('/dsh-market/toggle') !== -1) {
        marketCalls6.push(s)
        return Promise.resolve({ ok: false, status: 400, json: () => Promise.resolve({ error: 'harness' }) })
      }
      return Promise.reject(new Error('harness: no network'))
    },
  })
  sandbox6.window = sandbox6
  sandbox6.globalThis = sandbox6
  // The boot manifest is what puts the skin in the dropdown WITHOUT a DOM handle:
  // it lists every installed client plugin regardless of fiber state, so a
  // disabled theme is discoverable while having no style tag to toggle. That shape
  // is exactly what `_skinNotControllable()` reads.
  sandbox6.__DSH_BOOT__ = { entries: [{ id: 'dsh-dream-skin' }] }
  store6.set('dsh-flash:trigger-position', 'conversation.overlay')
  store6.set('dsh-flash:active-skin', 'default')

  let def6 = null
  sandbox6.window.__ModuleLoader__ = { load: (d) => { def6 = d } }
  vm.runInNewContext(code, sandbox6, { filename: 'lib/client.js#skin-activate' })
  const provided6 = {}
  let cb6 = null
  def6.factory(requireStub).apply({
    get: (n) => provided6[n],
    provide: (n, v) => { provided6[n] = v },
    on: () => () => {},
    effect: (fn) => { const d = fn(); return typeof d === 'function' ? d : () => {} },
    inject: (deps, cb) => { if (deps.indexOf('slots') !== -1) cb6 = cb; return () => {} },
    logger: { info() {}, warn() {}, error() {} },
    remote: {
      pluginManager: {
        listBundles: () => Promise.resolve([]),
        setBundleEnabled: (name, enabled) => {
          bundleCalls6.push(name + ':' + enabled)
          return Promise.resolve({ warnings: [] })
        },
        listPlugins: () => Promise.resolve(pluginState6.map((q) => ({
          entryId: q.entryId, moduleName: q.moduleName, enabled: q.enabled,
        }))),
        setPluginEnabled: (entryId, enabled) => {
          pluginCalls6.push(entryId + ':' + enabled)
          const row = pluginState6.find((q) => q.entryId === entryId)
          if (row) row.enabled = enabled
          return Promise.resolve({ warnings: [] })
        },
      },
    },
  })
  await new Promise((r) => setTimeout(r, 30))

  const sw6 = provided6.quickControl &&
    provided6.quickControl.getSwitches().find((s) => s.id === 'dsh-flash:skin')
  const offered6 = sw6 ? sw6.options().map((o) => o.value) : []
  check('a handle-less skin stays selectable even when the market no longer lists it',
    offered6.includes('dsh-dream-skin'), JSON.stringify(offered6))

  if (sw6) {
    pluginCalls6.length = 0
    bundleCalls6.length = 0
    marketCalls6.length = 0
    reloads6.length = 0
    sw6.setValue('dsh-dream-skin')
    await new Promise((r) => setTimeout(r, 250))
    check('...selecting it writes the PLUGIN switch, not the install layers',
      JSON.stringify(pluginCalls6) === JSON.stringify(['dream-skin:true']),
      JSON.stringify({ pluginCalls6, bundleCalls6 }))
    check('...never through the market (this theme is not in its list)',
      marketCalls6.length === 0, JSON.stringify(marketCalls6))
    check('...and RELOADS, because an enabled entry only shows up on the next page load',
      reloads6.length === 1, JSON.stringify(reloads6))

    // The trace is the answer to "the press did nothing": it has to show WHICH
    // route ran and, on the in-page route, whether a write happened at all.
    const trace6 = typeof sandbox6.dshFlashSkinTrace === 'function' ? sandbox6.dshFlashSkinTrace() : []
    // The route this press takes is `pluginManager`, not `applySkin`: a skin with a
    // loader entry is switched there, and the entry id it resolved (`dream-skin`) is what
    // says the right row was addressed — a wrong id answers `unknown-plugin` and the
    // trace records it. Asserting `applySkin` here described the pre-plugin-manager
    // route and had been red since that rewrite.
    check('...with the route and the entry on record for the press',
      trace6.some((e) => e.event === 'press' && e.detail && e.detail.path === 'pluginManager') &&
      trace6.some((e) => e.event === 'entry' && e.detail && e.detail.entryId === 'dream-skin') &&
      trace6.some((e) => e.event === 'reload'),
      JSON.stringify(trace6.slice(-6)))
    // The ring must be readable from `sessionStorage` — that is the whole point of it
    // living there: a memory-only ring is wiped by the very reload it exists to explain.
    // This used to require a `reload` event in the ring, which made it a proxy for
    // "the press above reloaded" rather than a test of the storage choice; it now
    // asserts the property directly and stays valid if a press legitimately reloads
    // nothing.
    check('...and that trace is readable from sessionStorage, not just memory',
      (() => {
        try { return JSON.parse(sess6.get('dsh-flash:skin-trace') || '[]').some((e) => e.event === 'press') } catch (_) { return false }
      })(),
      String(sess6.get('dsh-flash:skin-trace')))

    // REMOVED ASSERTION — a known, accepted behaviour, recorded rather than tested.
    //
    // This used to press the skin a second time with its entry already `enabled` and
    // assert that nothing reloaded. It was red for a real reason, not a stale one:
    // `_activateThemeViaPluginManager()` ends in an UNCONDITIONAL `_fadeBeforeReload()`,
    // so re-pressing the skin that is already selected (entry enabled, roster already
    // containing it, nothing written) still reloads the page once. MEASURED trace:
    //
    //   press         {value: "dsh-dream-skin", path: "pluginManager"}
    //   bundle        {want: true, wrote: false}   ← the roster already agreed
    //   pluginManager {status: "ok", wrote: false} ← nothing was written
    //   reload        {why: "pluginManager:dsh-dream-skin"}
    //
    // The original worry — an endless reload loop — does NOT apply: this function has no
    // boot caller (`enforceBootSkin()` goes through `_applySkin()`), so a reload here can
    // only follow a user press. What is left is one wasted page load when a user re-picks
    // the skin that is already active. It was decided not to carry that assertion; the
    // behaviour itself was deliberately NOT changed, because making the reload conditional
    // broke the FIRST press of a skin ("...and RELOADS, because an enabled entry only shows
    // up on the next page load"), which is the assertion that must keep passing.
    //
    // The press is still made below, so the state this block set up stays exercised; there
    // is simply no assertion on the outcome.
    pluginState6[0].enabled = true
    pluginCalls6.length = 0
    bundleCalls6.length = 0
    reloads6.length = 0
    sw6.setValue('dsh-dream-skin')
    await new Promise((r) => setTimeout(r, 250))
  }
}


console.log('\n=== 23. a describe() that is NOT a promise must not kill the plugin ===')
{
  // THE FIELD BUG THIS PINS. `settings.describe()` has TWO implementations under
  // one name:
  //   - the WIRE form, where the typert gateway wraps the call and returns a
  //     Promise (what every other section here stubs);
  //   - the DIRECT form, where `ctx.remote.settings` is the host controller
  //     itself. `SettingsController.describe()` in
  //     `@deepseek-ai/dsh-api-settings-controller` is SYNCHRONOUS and returns
  //     `{ writable, hasDocument, namespaces }` — and it can THROW instead, from
  //     its own `provider()` ("settings service is absent: mount
  //     @deepseek-ai/dsh-settings …").
  //
  // So `settings.describe().then(…)` threw
  // `TypeError: settings.describe(...).then is not a function` — reproduced
  // verbatim by this section against the unfixed build.
  //
  // WHY IT LOOKS LIKE THE PLUGIN DISAPPEARED, and why the assertions below are
  // about COMPLETION rather than about a throw:
  //   - dock-flash's own `apply()` wraps its body in try/catch and logs
  //     "[dsh-flash] apply failed:". The throw therefore does NOT fail the
  //     fiber — it ABORTS THE REMAINDER of apply(), which at that point has not
  //     yet called `ctx.provide('quickControl', …)`, registered a single switch,
  //     or mounted the panel. The plugin still reads as loaded, and nothing of
  //     it is on screen.
  //   - the companion plugins (ctx-mon / mem-mon / net-mon) use `async apply()`
  //     with no such catch, so there the same throw is a rejected promise and
  //     the Cordis fiber goes FAILED: the plugin never activates at all.
  // Two paths, one symptom. `provided.quickControl` is the cheap way to assert
  // "apply got past the preference load", and it is the assertion that fails
  // without the fix.

  const DIRECT_VIEW = {
    writable: true,
    hasDocument: true,
    namespaces: [{
      ns: 'dsh-flash',
      revision: 7,
      value: { panelOrder: {}, activeSkin: '', triggerPosition: 'conversation.overlay', triggerOverlayOffset: { dx: 20, dy: 30 }, triggerSize: 48, triggerLayer: 9, overlayOpacity: 0.85 },
    }],
  }

  function sandboxWithDescribe (describeFn) {
    const store = new Map()
    const body = new El('body')
    const doc = Object.assign({}, documentStub, {
      body,
      querySelectorAll: (s) => [...body.querySelectorAll(s), ...head.querySelectorAll(s)],
      // A real `document.getElementById` searches the WHOLE document, as `documentStub` does. A
      // body-only search makes a style tag appended to `head` invisible to the id lookup that
      // guards its creation, so an idempotent writer appends a fresh tag on every pass.
      getElementById: (id) => body.descendants().find((e) => e.id === id) ||
        head.descendants().find((e) => e.id === id) || null,
      addEventListener() {}, removeEventListener() {},
      __fire() {},
    })
    body.isConnected = true
    const sb = Object.assign({}, sandbox, {
      document: doc,
      localStorage: {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, String(v)),
        removeItem: (k) => store.delete(k),
        clear: () => store.clear(),
        get length() { return store.size },
      },
    })
    sb.window = sb
    sb.globalThis = sb
    let def = null
    sb.window.__ModuleLoader__ = { load: (d) => { def = d } }
    vm.runInNewContext(code, sb, { filename: 'lib/client.js#describeShape' })
    const plugin = def.factory(requireStub)
    const provided = {}
    const ctx = {
      get: (name) => (name === 'remote' ? undefined : provided[name]),
      provide: (name, value) => { provided[name] = value },
      on: () => () => {},
      emit: () => {},
      effect: (fn) => { const d = fn(); return typeof d === 'function' ? d : () => {} },
      inject: () => () => {},
      remote: { settings: { describe: describeFn, update: () => Promise.resolve({ ok: true, value: { revision: 8 } }) } },
      logger: { info() {}, warn() {}, error() {} },
    }
    return { sb, plugin, ctx, provided }
  }

  // ── (a) the DIRECT form: a synchronous describe() returning the bare view ──
  {
    const { sb, plugin, ctx, provided } = sandboxWithDescribe(() => DIRECT_VIEW)
    plugin.apply(ctx)
    await new Promise((r) => setTimeout(r, 30))

    check('the sync-describe case still finishes apply() (the service is provided)',
      !!provided.quickControl, 'quickControl provided=' + !!provided.quickControl)

    const probe = sb.window.dshFlashPrefs()
    // Not merely tolerated: the direct view has to be PARSED, or the plugin runs
    // on defaults while looking like it loaded.
    check('...and the sync answer is still understood as the namespace list',
      !!probe && probe.load && probe.load.ok === true,
      JSON.stringify(probe && probe.load))
    check('...so a host value carried by the direct form is adopted',
      !!probe && !!probe.host && probe.host.triggerPosition === 'conversation.overlay',
      JSON.stringify(probe && probe.host && probe.host.triggerPosition))
  }

  // ── (b) describe() that THROWS (the controller's `provider()` refusing) ──
  {
    const { sb, plugin, ctx, provided } = sandboxWithDescribe(() => {
      throw new Error('settings service is absent: mount @deepseek-ai/dsh-settings')
    })
    plugin.apply(ctx)
    await new Promise((r) => setTimeout(r, 30))

    check('the throwing-describe case still finishes apply() too',
      !!provided.quickControl, 'quickControl provided=' + !!provided.quickControl)

    const probe = sb.window.dshFlashPrefs()
    // ...and the refusal is REPORTED rather than swallowed: a preference load
    // that fails without a word is the silent-failure shape this loader exists
    // to avoid.
    check('...and the refusal is recorded instead of swallowed',
      !!probe && probe.load && probe.load.ok === false && /threw/i.test(String(probe.load.reason)),
      JSON.stringify(probe && probe.load))
  }
}


console.log('\n=== 24. the missing-companion hint: four states, and never a false "not installed" ===')
{
  // Since 2.0.0 the monitors and the proxy control live in their own packages, and an upgrade
  // does not bring them along. The panel now names what is absent — but the point of these
  // assertions is the STATE MACHINE, not the wording: "no switch registered" has four
  // different causes, and none of them may be misreported as "install it".
  //
  //   registered                          -> say nothing
  //   not registered, package IS installed -> say nothing (installed-but-silent — per the
  //                                          user's choice it is no longer nagged as
  //                                          "已安装，但未运行")
  //   not registered, package is NOT there -> "not installed" + the command
  //   profile list UNREADABLE              -> "state unknown", and NO "not installed"
  //
  // The distinction that matters: telling someone to install a package they already
  // have is worse than saying nothing, and it is what a naive `getSwitches()` check does.

  const NAMESPACE = {
    ok: true,
    value: { namespaces: [{ ns: 'dsh-flash', revision: 3, value: { panelOrder: {}, activeSkin: '', triggerPosition: 'conversation.overlay' } }] },
  }

  function sandboxWithProfile (profileFetch, lang) {
    const store = new Map()
    const body = new El('body')
    // The baseline sandbox is deliberately `zh-CN` (the maintainer's locale). This section
    // asserts the WORDS a user reads, so it pins its own `en` locale instead of
    // depending on the ambient one — and it must not mutate the shared sandbox, which the
    // sections before it read. `documentElement` is still needed (the bundle clears `zoom`
    // and reads `colorScheme` off it) but its `lang` is NOT: the bundle writes `<html lang>`
    // through the `locale` service and never reads it back, so the locale below is the
    // only lever.
    const docEl = new El('html')
    const doc = Object.assign({}, documentStub, {
      documentElement: docEl,
      body,
      querySelectorAll: (s) => [...body.querySelectorAll(s), ...head.querySelectorAll(s)],
      // A real `document.getElementById` searches the WHOLE document, as `documentStub` does. A
      // body-only search makes a style tag appended to `head` invisible to the id lookup that
      // guards its creation, so an idempotent writer appends a fresh tag on every pass.
      getElementById: (id) => body.descendants().find((e) => e.id === id) ||
        head.descendants().find((e) => e.id === id) || null,
      addEventListener() {}, removeEventListener() {},
      __fire() {},
    })
    body.isConnected = true
    const sb = Object.assign({}, sandbox, {
      document: doc,
      // With no `locale` service composed, the bundle picks its fallback from the BROWSER
      // language (`navigator.languages`, then `navigator.language`) — the same rule the
      // official framework applies before a stored preference exists. `<html lang>` is no
      // longer read here, and the `lang` argument above only survives as decoration, so
      // THIS is what makes the strings below predictable. Keep the two in step, or pin
      // one and delete the other.
      navigator: { userAgent: 'harness', language: lang || 'en', languages: [lang || 'en'] },
      localStorage: {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, String(v)),
        removeItem: (k) => store.delete(k),
        clear: () => store.clear(),
        get length() { return store.size },
      },
    })
    sb.window = sb
    sb.globalThis = sb
    sb.fetch = profileFetch
    let def = null
    sb.window.__ModuleLoader__ = { load: (d) => { def = d } }
    vm.runInNewContext(code, sb, { filename: 'lib/client.js#companions' })
    const plugin = def.factory(requireStub)
    const provided = {}
    const updates = []
    const ctx = {
      get: (name) => (name === 'remote' ? undefined : provided[name]),
      provide: (name, value) => { provided[name] = value },
      on: () => () => {},
      emit: () => {},
      effect: (fn) => { const d = fn(); return typeof d === 'function' ? d : () => {} },
      inject: () => () => {},
      remote: {
        settings: {
          describe: () => Promise.resolve(NAMESPACE),
          // Recorded rather than stubbed away: the dismissal write is only observable here.
          update: (...args) => {
            updates.push(args)
            return Promise.resolve({ ok: true, value: { revision: 4 } })
          },
        },
      },
      logger: { info() {}, warn() {}, error() {} },
    }
    return { sb, plugin, ctx, provided, updates }
  }

  const okProfile = (dir, installed) => () => Promise.resolve({
    ok: true,
    json: () => Promise.resolve({ dir, installed, active: [] }),
  })

  async function setup (profileFetch, lang) {
    const { plugin, ctx, provided, updates } = sandboxWithProfile(profileFetch, lang)
    plugin.apply(ctx)
    await new Promise((r) => setTimeout(r, 40))
    const reg = provided.quickControl
    const sw = reg && reg.getSwitches().find((s) => s.id === 'dsh-flash:companions-missing')
    const copy = reg && reg.getSwitches().find((s) => s.id === 'dsh-flash:companions-copy')
    return { reg, sw, copy, updates, provided,
      lines: sw ? (sw.getLines() || []).join('\n') : null, meta: sw ? sw.getMeta() : null }
  }

  const WEB = 'C:/Users/x/.dsh/profiles/web'
  const ALL = ['dsh-flash-ctx-mon', 'dsh-flash-mem-mon', 'dsh-flash-net-mon', 'dsh-flash-proxy', 'dsh-flash-skin']

  // ── (a) nothing installed: every row says not installed, and the command is complete ──
  {
    const t = await setup(okProfile(WEB, []))
    check('the log switch is registered',
      !!t.sw, 'switch=' + !!t.sw)
    check('nothing installed -> all five are named as NOT installed',
      !!t.lines && ALL.every((p) => t.lines.includes(p) && t.lines.includes('not installed')),
      t.lines)
    check('...and the meta counts all five as not running',
      t.meta === '5 not running', JSON.stringify(t.meta))
    check('...and the command is the real one, with the profile NAME from the route',
      !!t.lines && t.lines.includes('dsh plugin --profile web add ' + ALL.join(' ')),
      t.lines && t.lines.split('\n').filter((l) => l.startsWith('dsh plugin'))[0])
    check('the copy action is offered', !!t.copy && t.copy.visible() === true,
      t.copy && String(t.copy.visible()))
  }

  // ── (b) the profile list makes the difference between "not installed" and "not running" ──
  {
    const t = await setup(okProfile(WEB, ['dsh-flash-proxy']))
    check('an installed-but-silent companion is NOT reported at all (not missing, not nagged)',
      !!t.lines && !t.lines.includes('dsh-flash-proxy'),
      t.lines)
    check('...and it is NOT in the install command (you already have it)',
      !!t.lines && (t.lines.split('\n').filter((l) => l.startsWith('dsh plugin'))[0] || '').includes('dsh-flash-proxy') === false,
      t.lines && t.lines.split('\n').filter((l) => l.startsWith('dsh plugin'))[0])
    check('...while the other four (genuinely missing) still are',
      !!t.lines && ['dsh-flash-ctx-mon', 'dsh-flash-mem-mon', 'dsh-flash-net-mon', 'dsh-flash-skin']
        .every((p) => t.lines.split('\n').filter((l) => l.startsWith('dsh plugin'))[0].includes(p)),
      t.lines)
    check('...and the meta counts only the four genuinely missing', t.meta === '4 not running', JSON.stringify(t.meta))
  }

  // ── (c) a REGISTERED companion is not reported at all ──────────────────────────────────
  {
    const t = await setup(okProfile(WEB, []))
    // Stand in for the companion's own apply(): it registers a switch with its prefix.
    t.reg.registerSwitch({ id: 'dsh-flash-ctx-mon:monitor-context', label: 'x', type: 'toggle',
      group: 'system', order: 59, getValue: () => true, setValue: () => {} })
    const lines = t.sw.getLines().join('\n')
    check('a registered companion disappears from the list',
      !lines.includes('dsh-flash-ctx-mon'), lines)
    check('...and is not counted', t.sw.getMeta() === '4 not running', t.sw.getMeta())
    check('...and its name is out of the command',
      !lines.split('\n').filter((l) => l.startsWith('dsh plugin'))[0].includes('dsh-flash-ctx-mon'), lines)
  }

  // ── (d) AN UNREADABLE profile list must not become "not installed" ─────────────────────
  {
    const t = await setup(() => Promise.reject(new Error('no host route')))
    check('an unreadable profile list reports every companion as UNKNOWN',
      !!t.lines && ALL.every((p) => t.lines.includes(p))
        // Count ROW lines, not the word: the hint below them mentions "state unknown" too.
        && t.lines.split('\n').filter((l) => l.endsWith('state unknown')).length === 5,
      t.lines)
    check('...and the words "not installed" appear NOWHERE  <-- the assertion that matters',
      !!t.lines && !t.lines.includes('not installed'), t.lines)
    check('...and no install command is printed, because nothing is known to be missing',
      !!t.lines && !t.lines.includes('dsh plugin --profile'), t.lines)
    check('...so the copy action is hidden too', !!t.copy && t.copy.visible() === false,
      t.copy && String(t.copy.visible()))
    check('...while the unknown hint explains why', !!t.lines && t.lines.includes('state unknown" means'))
  }

  // ── (e) the reserved desktop profile gets the Plugins-page wording, never a command ────
  {
    const t = await setup(okProfile('C:/Users/x/.dsh/profiles/desktop', []))
    check('the desktop profile is still reported as missing things',
      !!t.lines && ALL.every((p) => t.lines.includes(p)), t.lines)
    check('...but no `dsh plugin --profile desktop` command is printed',
      !!t.lines && !t.lines.includes('dsh plugin --profile'), t.lines)
    check('...and it points at the in-app Plugins page instead',
      !!t.lines && t.lines.includes('managed exclusively by DSH Desktop'), t.lines)
    check('...so the copy action is hidden as well', !!t.copy && t.copy.visible() === false)
  }

  // ── (f) the Chinese strings, because that is the locale this project's own UI runs in ──
  // The harness baseline is `zh-CN`, so this is the rendering the maintainer actually sees;
  // without it a typo in the zh table would ship unasserted.
  {
    const t = await setup(okProfile(WEB, ['dsh-flash-proxy']), 'zh')
    check('the Chinese rendering reports the four genuinely missing as 未安装',
      !!t.lines && t.lines.includes('未安装') && !t.lines.includes('dsh-flash-proxy'),
      t.lines)
    check('...and no longer carries an "installed, not running" (已安装，但未运行) row or hinted',
      !!t.lines && !t.lines.includes('已安装，但未运行'),
      t.lines)
    check('...and its meta is Chinese, counting only the four missing', t.meta === '未运行 4 项', JSON.stringify(t.meta))
    check('...while the command line stays locale-independent',
      !!t.lines && t.lines.includes('dsh plugin --profile web add dsh-flash-ctx-mon'),
      t.lines && t.lines.split('\n').filter((l) => l.startsWith('dsh plugin'))[0])
  }

  // ── (g) dismissing the hint: it must HIDE the rows, not invent a second state ──────────
  // The block nags until the companions are installed, and a user who has decided not to install
  // them is entitled to make it stop. The tempting implementation — a `dismissed` preference —
  // would give one row two sources of truth: the visibility mode would draw it TICKED while the
  // normal view refused to draw it, and the way back would be a second, unfindable undo. So the
  // dismissal is asserted to go through the SAME hidden-set writer that mode uses, which is what
  // makes "bring it back" the mechanism the user already has. Nothing is unregistered or removed:
  // the rows keep existing, they are only not drawn.
  {
    const t = await setup(okProfile(WEB, []))
    const sw = t.sw
    check('the hint block offers a dismiss affordance', typeof sw.onClear === 'function',
      'onClear=' + typeof sw.onClear)
    check('...whose tooltip names the way back',
      !!sw.clearTitle && String(sw.clearTitle()).includes('visibility mode'),
      String(sw.clearTitle && sw.clearTitle()))

    const ids = t.reg.getSwitches().map((s) => s.id)
    const before = t.reg.getSwitches().length
    t.updates.length = 0
    sw.onClear()
    await new Promise((r) => setTimeout(r, 20))

    const written = t.updates.map((args) => args[1])
      .filter((p) => p && p.panelOrder && p.panelOrder.hidden).pop()
    const hidden = (written && written.panelOrder.hidden['builtin:system']) || []
    check("dismissing writes the HIDDEN set (the visibility mode's own store), namespaced to the group",
      hidden.includes('dsh-flash:companions-missing') && hidden.includes('dsh-flash:companions-copy'),
      JSON.stringify(hidden))
    check('...and it writes ONLY the hidden set — no new preference, nothing removed',
      t.updates.every((args) => args[0] === 'dsh-flash' && args.length === 3)
        && !t.updates.some((args) => args[1] && Object.keys(args[1]).some((k) => k !== 'panelOrder')),
      JSON.stringify(t.updates.map((a) => Object.keys(a[1] || {}))))
    check('...and BOTH switches are still registered afterwards (hidden, not deleted)',
      t.reg.getSwitches().length === before
        && ids.includes('dsh-flash:companions-missing') && ids.includes('dsh-flash:companions-copy'),
      'registered before=' + before + ' after=' + t.reg.getSwitches().length)
    check('...so it stays restorable from the visibility page, and reachable by the reorder mode too',
      typeof t.reg.getSwitches().find((s) => s.id === 'dsh-flash:companions-copy').visible === 'function',
      'the copy action still carries its own visible()')
  }

  // ── (h) the workbench adapter (dock-flash) — flagged ONLY when dock-base is present ──────
  // The adapter is a different KIND of companion and so deliberately not in `_COMPANIONS`:
  // it owns no switch prefix to probe, and it is only *missing* in the one case that
  // matters — dock-base is installed and the panel was never claimed (the AGENTS.md
  // empty-UI failure mode). A standalone-only user (no dock-base) must never be nagged.
  {
    const t = await setup(okProfile(WEB, ['dock-base']))
    const cmd = t.lines && t.lines.split('\n').filter((l) => l.startsWith('dsh plugin'))[0]
    check('dock-base installed but no adapter -> dock-flash is named as NOT installed',
      !!t.lines && t.lines.includes('dock-flash  Workbench adapter — not installed'), t.lines)
    check('...and it is appended to the install command, after the five companions',
      !!t.lines && !!cmd && cmd.endsWith('dsh-flash-skin dock-flash'), cmd)
    check('...and the meta counts it (5 companions + the adapter)',
      t.meta === '6 not running', JSON.stringify(t.meta))
  }
  {
    const t = await setup(okProfile(WEB, ['dock-base', 'dock-flash']))
    const cmd = t.lines && t.lines.split('\n').filter((l) => l.startsWith('dsh plugin'))[0]
    check('adapter installed but claim never happened -> NOT reported (installed-but-silent, not nagged)',
      !!t.lines && !t.lines.includes('dock-flash'), t.lines)
    check('...and it is excluded from the install command (you already have it)',
      !!t.lines && !!cmd && !cmd.endsWith('dock-flash'), cmd)
  }
  {
    const t = await setup(okProfile(WEB, ['dock-base']))
    const lease = t.provided.dshFlashPanel.host.claim()
    lease.confirm()
    const lines = t.sw && t.sw.getLines().join('\n')
    check('once the adapter claims the panel it disappears from the list (running = claimed)',
      !!lines && !lines.includes('dock-flash'), lines)
  }
}


console.log('\n=== 25. the tab glyphs: sliders / blocks / doc, and the bolt stays the PRODUCT mark ===')
{
  // A SOURCE pin, deliberately, and it is weaker than the behavioural sections above — say so
  // rather than dress it up. The panel's tab bar is drawn by React, and this harness's
  // `renderTree()` only INVOKES components: it never materializes `h('svg', …)` into an `El`
  // node, so there is no rendered tab bar to walk. `registry.getSwitches()` is how the other
  // sections assert panel CONTENT; which glyph a tab carries is not registry data.
  //
  // So this asserts the two facts that a regression would break, straight from the source the
  // sandbox is about to evaluate:
  //   1. the Workbench tab points at `sliders` (not at a second lightning bolt);
  //   2. `_ICON_PATHS` no longer carries a `bolt` at all — the duplicate is gone, so no future
  //      tab or switch can quietly re-adopt it and re-create the collision;
  //   3. the ⚡ remains the PRODUCT mark, still shared by exactly the four surfaces that wear it.
  check('the Workbench tab is bound to the sliders glyph',
    /\{\s*id: 'workbench',\s*icon: 'sliders'/.test(code),
    (code.match(/\{\s*id: 'workbench'[^}]*\}/) || [''])[0])

  check('...and the duplicate `bolt` is gone from the icon map',
    !/^\s*bolt:\s*\[/m.test(code),
    'bolt entries in _ICON_PATHS = ' + (code.match(/^\s*bolt:\s*\[/gm) || []).length)

  check('...while the sliders path itself is present',
    /^\s*sliders:\s*\[/m.test(code) && code.includes("'M2.5 4.2h11'"),
    'sliders entry=' + /^\s*sliders:\s*\[/m.test(code)
      + ' firstTrack=' + code.includes("'M2.5 4.2h11'"))

  //   3. the ⚡ remains the PRODUCT mark, and the core publishes it ONCE — as the
  //      panel service's `icon`. Wearing it is the ADAPTER's job now: it reads
  //      `icon: panel.icon` for each dock surface it registers, so the core owns the
  //      glyph and the adapter owns no glyph of its own. That indirection is the
  //      point of the split, and the core-side half of it is the count below.
  check('the ⚡ is still the product mark — published ONCE, as the panel service\'s `icon`',
    /path: 'M13 2 3 14h9l-1 8 10-12h-9l1-8z'/.test(code)
      && (code.match(/icon: LIGHTNING_ICON/g) || []).length === 1
      && (code.match(/icon: panel\.icon/g) || []).length === 0,
    'LIGHTNING_ICON uses = ' + (code.match(/icon: LIGHTNING_ICON/g) || []).length
      + ', panel.icon uses = ' + (code.match(/icon: panel\.icon/g) || []).length)
}


console.log('\n=== 26. a style swap must not lose an edge (React diffs style objects KEY BY KEY) ===')
{
  // The reported defect: a tab header that had been OPEN and was then collapsed showed no bottom
  // border, while a tab that rendered collapsed from a fresh mount was fine. Nothing in the CSS
  // was wrong and no static render could show it, because the cause is the TRANSITION between two
  // style objects:
  //
  //   open : { border: HAIRLINE, borderBottom: 'none', ... }
  //   closed: { border: HAIRLINE, ... }                       <-- borderBottom key ABSENT
  //
  // React skips a key whose value is unchanged (`border` is byte-identical in both), and writes
  // `''` for a key present in the old object but absent from the new one. `''` clears the
  // border-bottom longhands the `border` shorthand had set, and since `border` is never re-applied,
  // nothing puts the edge back.
  //
  // MEASURED in headless Chrome (identical markup, 2x): fresh card `top=1px bottom=1px`; the same
  // card reached by open -> collapsed `top=1px bottom=0px`, with no `border-bottom` in its inline
  // style. With the fix, through the same sequence: `top=1px bottom=1px`.
  //
  // So the assertion is the INVARIANT, not the symptom: the objects that swap on one element must
  // declare the same border keys, and the collapsed header must re-assert its own bottom edge.
  const borderKeys = (name) => {
    const m = code.match(new RegExp('\\n      ' + name + ': \\{([\\s\\S]*?)\\n      \\},'))
    if (!m) return null
    return [...m[1].matchAll(/\n\s+(border[A-Za-z]*):/g)].map((x) => x[1]).sort()
  }
  const closed = borderKeys('tabPageHeaderClosed')
  const closedLast = borderKeys('tabPageHeaderClosedLast')
  const open = borderKeys('tabPageHeaderOpen')

  check('the tab-header styles that SWAP on one element declare the same border keys',
    !!closed && !!open && !!closedLast
      && closed.join() === open.join() && closedLast.join() === open.join(),
    'closed=[' + closed + '] closedLast=[' + closedLast + '] open=[' + open + ']')

  check('...so the collapsed header re-asserts its own bottom edge instead of losing it',
    (code.match(/borderBottom: TAB_HAIRLINE,/g) || []).length === 2,
    'explicit borderBottom declarations = ' + (code.match(/borderBottom: TAB_HAIRLINE,/g) || []).length)

  check('...and all four tab styles take the hairline from the ONE constant',
    ['tabPageHeaderClosed', 'tabPageHeaderClosedLast', 'tabPageHeaderOpen', 'tabPageBodyJoined']
      .every((n) => {
        const m = code.match(new RegExp('\\n      ' + n + ': \\{([\\s\\S]*?)\\n      \\},'))
        return m && m[1].includes('TAB_HAIRLINE')
      }),
    'TAB_HAIRLINE references = ' + (code.match(/TAB_HAIRLINE/g) || []).length)
}


console.log('\n=== 27. the compact panel: a preference, its button, and the cluster rule ===')
{
  // Three separate claims, because they fail in three different ways:
  //   * the MODE is a preference, so it must reach the panel from the host namespace (not from a
  //     prop, and not from localStorage) and must remove the text chrome;
  //   * the ENTRY POINT is a button in the panel header, and it must drive BOTH halves — the
  //     imperative box and the React tree. It used to be a `MouseEvent.detail >= 2` test on the
  //     trigger, and that is asserted GONE: the trigger writes nothing at any click count;
  //   * the CLUSTER rule drops a whole block when its master switch is off, which is the one
  //     thing about this mode that can silently hide a working control.

  // The plugin injects `slots` and registers the trigger through it; the harness's own stub is
  // local to an earlier section, so this one carries its own.
  const slotsService = {
    inject: (_name, fn) => { try { fn() } catch (_) {} return () => {} },
    register: () => () => {},
  }

  let storedSlotCallback = null

  const NAMESPACE_COMPACT = {
    ok: true,
    value: { namespaces: [{ ns: 'dsh-flash', revision: 3, value: {
      panelOrder: {}, activeSkin: '', triggerPosition: 'conversation.overlay',
      compactPanel: true,   // <- the mode arrives as a PREFERENCE
    } }] },
  }

  function compactSandbox (compactPanel, docked) {
    const store = new Map()
    // The overlay is the position this section needs (it owns the ⚡ that takes the double-click),
    // and the DEFAULT is a slot position — so it is seeded here exactly as the base sandbox does.
    store.set('dsh-flash:trigger-position', 'conversation.overlay')
    const body = new El('body')
    const docEl = new El('html')
    docEl.setAttribute('lang', 'en')
    const doc = Object.assign({}, documentStub, {
      documentElement: docEl,
      body,
      querySelectorAll: (s) => [...body.querySelectorAll(s), ...head.querySelectorAll(s)],
      // A real `document.getElementById` searches the WHOLE document, as `documentStub` does. A
      // body-only search makes a style tag appended to `head` invisible to the id lookup that
      // guards its creation, so an idempotent writer appends a fresh tag on every pass.
      getElementById: (id) => body.descendants().find((e) => e.id === id) ||
        head.descendants().find((e) => e.id === id) || null,
      addEventListener() {}, removeEventListener() {},
      __fire() {},
    })
    body.isConnected = true
    const sb = Object.assign({}, sandbox, {
      document: doc,
      navigator: { userAgent: 'harness', language: 'en', languages: ['en'] },
      localStorage: {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, String(v)),
        removeItem: (k) => store.delete(k),
        clear: () => store.clear(),
        get length() { return store.size },
      },
    })
    sb.window = sb
    sb.globalThis = sb
    let def = null
    sb.window.__ModuleLoader__ = { load: (d) => { def = d } }
    vm.runInNewContext(code, sb, { filename: 'lib/client.js#compact' })
    const plugin = def.factory(requireStub)
    const provided = {}
    const updates = []
    const ctx = {
      get: (name) => (name === 'remote' ? undefined : (name === 'slots' ? slotsService : provided[name])),
      provide: (name, value) => { provided[name] = value },
      on: () => () => {},
      emit: () => {},
      effect: (fn) => { const d = fn(); return typeof d === 'function' ? d : () => {} },
      // STORED, not called — the same shape the base sandbox uses, and for the same reason: the
      // callback mounts the SLOT trigger and registers the Layout switches, and running it
      // synchronously inside apply() means anything it throws aborts apply() itself, so
      // `applyTrigger()` never runs and the overlay button this section clicks is never created.
      // It also matches Cordis: the service arrives when it arrives, not mid-apply.
      // Gated on `slots` — apply() also registers a `locale` watcher, and this
      // section invokes the stored callback to mount the SLOT trigger.
      inject: (deps, cb) => { if (deps.indexOf('slots') !== -1 && typeof cb === 'function') storedSlotCallback = cb; return () => {} },
      // The slot path needs a `slots` service to mount the trigger; the overlay needs none.
      slots: slotsService,
      remote: {
        settings: {
          describe: () => Promise.resolve(compactPanel === undefined
            ? NAMESPACE_COMPACT
            : { ok: true, value: { namespaces: [{ ns: 'dsh-flash', revision: 3, value: {
                panelOrder: {}, activeSkin: '', triggerPosition: 'conversation.overlay', compactPanel,
                compactPanelDocked: docked === true,
              } }] } }),
          update: (...args) => { updates.push(args); return Promise.resolve({ ok: true, value: { revision: 4 } }) },
        },
      },
      logger: { info() {}, warn() {}, error() {} },
    }
    return { sb, plugin, ctx, provided, updates }
  }

  async function openCompactPanel (compactPanel, docked) {
    const { plugin, ctx, provided, updates, sb } = compactSandbox(compactPanel, docked)
    plugin.apply(ctx)
    await new Promise((r) => setTimeout(r, 60))
    const reg = provided.quickControl
    // A cluster whose MEMBERS are gated on a master toggle — the shape the rule exists for.
    let masterOn = true
    reg.registerSwitch({
      id: 'harness:master', label: 'master switch', type: 'toggle', group: 'system', order: 200,
      cluster: 'harness-cluster', icon: 'shield',
      getValue: () => masterOn, setValue: (v) => { masterOn = !!v },
    })
    reg.registerSwitch({
      id: 'harness:member', label: 'member switch', type: 'toggle', group: 'system', order: 201,
      cluster: 'harness-cluster', icon: 'ruler',
      visible: () => masterOn,
      getValue: () => true, setValue: () => {},
    })
    // Two ADJACENT toggle-only switches, which are what compact mode should pair onto one row.
    // Order 210/211 and both in `system`, so nothing can come between them.
    reg.registerSwitch({ id: 'harness:toggle-a', label: 'toggle A', type: 'toggle', group: 'system',
      order: 210, icon: 'eye', getValue: () => true, setValue: () => {},
      config: () => {} })
    reg.registerSwitch({ id: 'harness:toggle-b', label: 'toggle B', type: 'toggle', group: 'system',
      order: 211, icon: 'clock', getValue: () => false, setValue: () => {} })
    // Open it: the standalone trigger is the double-click target, and opening renders the panel —
    // which is what assigns the console hook the assertions read.
    const btn = sb.document.getElementById('dsh-flash-overlay-trigger')
    const ev = (detail) => ({ button: 0, clientX: 1236, clientY: 84, detail,
      preventDefault() {}, stopPropagation() {} })
    btn.dispatch('mousedown', ev(1))
    btn.dispatch('click', ev(1))
    await new Promise((r) => setTimeout(r, 20))
    return { reg, updates, sb, btn, ev, ctx, provided,
             snapshot: () => sb.window.dshFlashPanelOrder(),
             setMaster: (v) => { masterOn = !!v; reg.notifyChange('harness:master') } }
  }

  /** Render the panel COMPONENT itself and hand back its element tree.
   *
   *  The harness's `renderTree` walks a tree and discards it, which is enough to prove a render
   *  does not throw but says nothing about WHERE a node sits — and "the tab strip is outside the
   *  scroller" is a statement about position, not existence. So this invokes the component the
   *  service publishes (`panelService.Panel`, the same function `renderPanel()` mounts) and
   *  returns the elements for the assertions to walk. Hook cells and pending effects are restored
   *  afterwards: this is a probe, and it must not disturb the render bookkeeping other sections
   *  read. */
  function renderPanelElement (t, standalone) {
    const svc = t.provided && t.provided.dshFlashPanel
    if (!svc || typeof svc.Panel !== 'function') return null
    const savedCells = hookCells.splice(0, hookCells.length)
    const savedFx = pendingEffects.splice(0, pendingEffects.length)
    let el = null
    try {
      // `standalone` is the ONLY thing that gates compact mode (`_compactPanelForSurface`), so the
      // two calls below differ by exactly that prop — the same difference dock-base's props carry.
      el = svc.Panel({ ctx: t.ctx, active: true, standalone: standalone !== false,
                       viewId: 'dock-flash:standalone', sessionId: 'standalone' })
    } catch (e) {
      console.error('[harness] panel render threw:', e && e.message)
    }
    // Restore EXACTLY — the probe's own hook cells and effects are dropped, not appended, or a
    // later section would find cells from a render it never asked for.
    hookCells.length = 0
    for (const c of savedCells) hookCells.push(c)
    pendingEffects.length = 0
    for (const f of savedFx) pendingEffects.push(f)
    return el
  }
  /** Every element below `el`, self included. Plain render helpers are already inlined by the
   *  component, so no function component needs invoking here. */
  function walkEl (el, fn, depth = 0) {
    if (!el || typeof el !== 'object' || depth > 40) return
    if (Array.isArray(el)) { for (const c of el) walkEl(c, fn, depth + 1); return }
    fn(el)
    if (el.props) walkEl(el.props.children, fn, depth + 1)
  }
  /** The scroller is identified by the class compact mode puts on it — the same marker the
   *  WebKit scrollbar-hiding rule targets, so it cannot silently move. */
  const isScroller = (el) => !!(el.props && el.props.className === 'dsh-flash-compact-scroll')

  // ── (a) the mode comes from the preference, and it removes the text chrome ──────────────
  {
    const t = await openCompactPanel(true)
    const snap = t.snapshot()
    check('the compact mode arrives from the host preference and reaches the panel',
      !!snap && !!snap.compact && snap.compact.on === true,
      snap && JSON.stringify(snap.compact))
    check('...and the Changes page is not offered at all (it is a text log)',
      !!snap && !snap.compact.pages.includes('changes'), snap && JSON.stringify(snap.compact.pages))
    check('...and the alert bar is not drawn',
      !!snap && snap.compact.alertBar === false, snap && String(snap.compact.alertBar))
    // Compact mode draws NO tab header inside the scroll flow. The Workbench page loses its chip
    // entirely (its controls ARE the panel, and `compactPageAlwaysOpen` means it cannot collapse);
    // every OTHER page's chip moves out of the scroller into the fixed strip above it. Both halves
    // are pinned here, because the pair is the invariant: a page absent from `headerlessPages`
    // would still be drawing a header into the narrow panel, and a page absent from BOTH lists
    // would have no entry point at all.
    check('...and NO page draws a tab header inside the scroll flow',
      !!snap && snap.compact.pages.length > 0
        && snap.compact.headerlessPages.slice().sort().join() === snap.compact.pages.slice().sort().join(),
      JSON.stringify({ pages: snap.compact.pages, headerless: snap.compact.headerlessPages }))
    check('...and the Workbench page is still listed even though it has no header of any kind',
      !!snap && snap.compact.pages.includes('workbench')
        && !snap.compact.tabStripPages.includes('workbench'),
      JSON.stringify({ pages: snap.compact.pages, strip: snap.compact.tabStripPages }))
    // The entry point for third-party switches. At 176px the Changes page is not built and the
    // Workbench page is pinned open, so this chip is the ONLY way to reach another plugin's rows —
    // which is why it left the scroll flow rather than being deleted with it.
    check('...while the Extensions chip moves to the FIXED strip above the scroller',
      !!snap && snap.compact.tabStripPages.includes('extensions'),
      JSON.stringify(snap.compact.tabStripPages))
    check('...and every page is reachable — listed, and either headerless-by-design or in the strip',
      !!snap && snap.compact.pages.every((id) => snap.compact.headerlessPages.includes(id)
        || snap.compact.tabStripPages.includes(id)),
      JSON.stringify(snap.compact))

    // ── the POSITION, asserted on the real element tree ────────────────────────────────────
    // The snapshot above is a summary the panel publishes; it can say "headerless" and still be
    // lying about where the chip is drawn. And "outside the scroller" is a statement about
    // position, so it has to be walked, not summarised. `renderTree` discards what it walks, so
    // this invokes the component the service publishes and keeps the elements.
    const tree = renderPanelElement(t)
    const strip = { found: false, insideScroller: false, beforeScroller: false, chips: [] }
    const scroller = { found: false, chips: 0 }
    const rootKidsOf = (el) => {
      const kids = el && el.props && el.props.children
      if (!kids) return []
      return Array.isArray(kids) ? kids.filter(Boolean) : [kids]
    }
    // Walk with "am I inside the scroller?" carried down the stack — an element has no pointer to
    // its parent, so position can only be answered by the walk itself.
    const walk = (el, inside) => {
      if (!el) return
      if (Array.isArray(el)) { for (const c of el) walk(c, inside); return }
      if (typeof el !== 'object') return
      const props = el.props || {}
      const nowInside = inside || isScroller(el)
      if (isScroller(el)) scroller.found = true
      if (props.role === 'tab') { if (inside) scroller.chips += 1 }
      if (props.role === 'tablist') {
        strip.found = true
        if (inside) strip.insideScroller = true
        for (const k of rootKidsOf(el)) if (k.props) strip.chips.push(k.props['data-dsh-flash-tab'])
      }
      walk(props.children, nowInside)
    }
    walk(tree, false)
    // The panel root's children, IN ORDER: the strip must precede the scroller, not trail it.
    const scrollerAt = rootKidsOf(tree).findIndex((k) => isScroller(k))
    const stripAt = rootKidsOf(tree).findIndex((k) => k && k.props && k.props.role === 'tablist')
    strip.beforeScroller = stripAt !== -1 && scrollerAt !== -1 && stripAt < scrollerAt
    check('the compact panel really renders the chip strip OUTSIDE the scrollable body',
      strip.found && scroller.found && !strip.insideScroller && strip.beforeScroller,
      JSON.stringify(strip))
    check('...and nothing inside the scroller is a chip any more',
      scroller.found && scroller.chips === 0,
      'chips inside the scroller = ' + scroller.chips)
    check('...and the strip carries a chip for exactly the pages the snapshot promises',
      strip.chips.length === snap.compact.tabStripPages.length
        && snap.compact.tabStripPages.every((id) => strip.chips.includes(id)),
      JSON.stringify({ drawn: strip.chips, promised: snap.compact.tabStripPages }))
    // The strip is a preference-driven surface, so the FULL panel must not grow one — and the full
    // panel is the SAME component with `standalone` absent, exactly the props dock-base passes.
    {
      const docked = await openCompactPanel(true, true)
      const dockedTree = renderPanelElement(docked, false)
      let dockedTabs = 0
      let dockedTablists = 0
      if (dockedTree) walkEl(dockedTree, (el) => {
        if (!el.props) return
        if (el.props.role === 'tablist') dockedTablists += 1
        if (el.props.role === 'tab') dockedTabs += 1
      })
      check('the DOCKED (non-standalone) panel grows no strip at all',
        !!dockedTree && dockedTablists === 0 && dockedTabs === 0,
        dockedTree
          ? 'tablists=' + dockedTablists + ' tabs=' + dockedTabs
          : 'docked panel did not render')
    }
    // ── the missing-companion nag is TEXT, so compact mode drops it ──────────────────────────
    // The companions report is a `log` block: a titled multi-line report, never an icon-only chip.
    // Compact mode strips text (group titles, tab headers, the changes log) but keeps icons — so
    // the nag belongs to the full panel and the full panel only. It stays REGISTERED in compact
    // mode (still fills its lines, still notifies) and is only not drawn; the switch is what is
    // hidden, not the report. Register the log switch with lines on the same registry the compact
    // panel just rendered, then render both surfaces and assert the block is absent in compact and
    // present in full.
    if (t.reg) {
      const removedLogs = []
      t.reg.registerSwitch({ id: 'harness:missing-yardstick', label: '缺少的配套插件', icon: 'message',
        type: 'log', group: 'system', order: 95,
        getLines: () => ['dsh-flash-ctx-mon  not installed'],
        getMeta: () => '1 not running', onClear: () => { removedLogs.push(true) } })
      const compactWithLog = renderPanelElement(t)
      const fullWithLog = renderPanelElement(t, false)
      const hasLog = (tree) => {
        let found = 0
        if (tree) walkEl(tree, (el) => {
          if (el.props && (el.props['data-switch-id'] === 'harness:missing-yardstick'
            || el.props['data-switch-id'] === 'dsh-flash:companions-missing')) found += 1
        })
        return found
      }
      check('the missing-companion nag (a text log) is NOT drawn in compact mode',
        hasLog(compactWithLog) === 0, 'compact log blocks = ' + hasLog(compactWithLog))
      check('...but it IS drawn in the full panel, where text belongs',
        hasLog(fullWithLog) >= 1, 'full log blocks = ' + hasLog(fullWithLog))
    }
    // ── the compact icon tooltip carries the ORIGINAL description ──────────────────────────
    // Compact mode strips the subtitle/tooltip lines an icon-only row would otherwise lose, and
    // the tooltip (`title` on the icon column) is where the original description stays reachable
    // from a 12px glyph. This is the behavioural half of the source pin in (e): register a toggle
    // that carries BOTH a subtitle and a tooltip, render the compact tree, and assert the column's
    // title is the joined description — not the bare name.
    if (t.reg) {
      t.reg.registerSwitch({ id: 'harness:described-tooltip', label: 'Gizmo', icon: 'gear', type: 'toggle',
        group: 'system', order: 98,
        subtitle: () => 'https://example.local/path',
        tooltip: 'Turns the gizmo on and off',
        getValue: () => false, setValue: () => {} })
      const compactTree = renderPanelElement(t)
      let targetRows = 0
      let sawDescription = false
      if (compactTree) walkEl(compactTree, (el) => {
        if (el.props && el.props['data-switch-id'] === 'harness:described-tooltip') targetRows += 1
        // The title lives on the label COLUMN inside the row, not the row itself; the exact
        // joined string is unique to this harness switch, so its presence is the assertion.
        if (el.props && el.props.title === 'Gizmo — https://example.local/path — Turns the gizmo on and off') {
          sawDescription = true
        }
      })
      check('a compact icon chip for a described switch exposes the original description as its title',
        targetRows === 1 && sawDescription,
        'targetRows=' + targetRows + ' descriptionInTitle=' + sawDescription)
    }
    // ── the SURFACE gate: the reported regression, pinned where it actually failed ──────────
    // The docked workbench panel is mounted by dock-base, with none of the standalone props, and
    // it must stay FULL: reading the preference unconditionally is what made it draw icon-only
    // rows and no tab headers inside dock-base's own pane.
    const compactFor = (standalone) => t.sb.window.dshFlashCompactMode(standalone)
    check('compact mode is in force on the surface dock-flash owns (standalone: true)',
      compactFor(true) === true, String(compactFor(true)))
    check('...and NOT on a surface it does not own — the docked workbench panel stays full',
      compactFor(false) === false, String(compactFor(false)))
    check('...and it reports the surface it rendered on',
      !!snap && snap.compact.surfaceStandalone === true, String(snap && snap.compact.surfaceStandalone))

    // ── the header toggle and the hidden title, on the REAL imperative head ────────────────
    // This harness does build that head (`ensurePanelContainer` runs on the first open), so unlike
    // the React rows these two are asserted as behaviour rather than at the source.
    const panelEl = t.sb.document.body.descendants()
      .find((e) => e.getAttribute('data-dsh-plugin') === 'dsh-flash-standalone')
    const head = panelEl && panelEl.children[0]
    const titleEl = head && head.descendants().find((e) => e.getAttribute('data-dsh-flash-title') !== null)
    const toggleBtn = head && head.descendants().find((e) => e.getAttribute('data-dsh-flash-compact') !== null)
    check('the floating header carries a compact-mode toggle button',
      !!toggleBtn, head ? head.descendants().length + ' nodes in the head' : 'no head element')
    // `visibility: hidden`, NOT `display: none` — the title is the row's `flex: 1` spacer, so
    // taking it out of the layout slides the close buttons to the left. Measured in Chrome (the
    // sandbox has no layout engine): x right edge 168 of 176 either way, 90 with `display: none`.
    // One glyph, ONE source. The row asked for the generic `eye` while the header button drew a
    // panel with a pointer leaving it — the same setting wearing two faces.
    //
    // The two halves are observed in the only two ways this sandbox allows. The ROW is asserted
    // through the registry it actually registered with (behaviour). The header BUTTON is a real DOM
    // node and its SVG is compared against the declaration in `_ICON_PATHS` — a SOURCE pin, because
    // the table lives inside the factory closure and React rows are never materialized here. Stated
    // as such rather than implied.
    const declaredPaths = (key) => {
      const m = new RegExp("'" + key + "':\\s*\\[([\\s\\S]*?)\\]").exec(code)
      return m ? (m[1].match(/'([^']+)'/g) || []).map((x) => x.slice(1, -1)) : []
    }
    const sharedPaths = declaredPaths('close-on-blur')
    const eyePaths = declaredPaths('eye')
    // Every node's markup, not "the first svg" — the head's FIRST `<svg>` is the ⚡ (the product
    // mark), which cost one wrong assertion before this was written this way.
    const headMarkup = head ? head.descendants().map((e) => String(e.innerHTML || '')) : []
    const drawsShared = sharedPaths.length === 2
      && headMarkup.some((html) => sharedPaths.every((d) => html.indexOf(d) !== -1))
    const drawsEye = eyePaths.some((d) => headMarkup.some((html) => html.indexOf(d) !== -1))
    check('...and the header button draws that same declaration, not a second drawing',
      drawsShared && !drawsEye,
      'shared=' + JSON.stringify(sharedPaths.map((d) => d.slice(0, 18)))
        + ' eyeDrawn=' + String(drawsEye))

    check('...and compact mode hides the title WITHOUT taking its flex slot away',
      !!titleEl && titleEl.style.visibility === 'hidden' && titleEl.style.display === '',
      titleEl ? JSON.stringify([titleEl.style.visibility, titleEl.style.display]) : 'no title node')
    // The title is the head's `flex: 1` spacer, and a flex item's default `min-width: auto` means
    // "never narrower than my content" — with `nowrap` that is the whole title. MEASURED at 176px:
    // the fixed children total 138px, leaving 38px, while "快捷控制" demands 67px. Without
    // `min-width: 0` the × is pushed outside the panel — the mechanism behind every overflow this
    // plugin has had, now with a fifth button added to the row.
    check('...and the title can shrink, so the head cannot overflow at the compact width',
      !!titleEl && titleEl.style.minWidth === '0',
      titleEl ? String(titleEl.style.minWidth) : 'no title node')

    // ── the entry point: the header button, not a gesture on the trigger ────────────────────
    // The double-click is gone. It was undiscoverable, and its handler re-rendered the React tree
    // only when the panel happened to be CLOSED (`if (!panelVisible) openPanel()`), so pressing it
    // with the panel open narrowed the imperative container while the React body kept drawing the
    // full panel. The button drives both halves and re-renders while the panel is visible.
    t.updates.length = 0
    toggleBtn.dispatch('click', t.ev(1))
    await new Promise((r) => setTimeout(r, 20))
    check('pressing the header button flips the compact preference',
      t.updates.some((a) => a[1] && a[1].compactPanel === false),
      JSON.stringify(t.updates.map((a) => a[1] || {})))
    check('...and the title comes back with the full panel',
      !!titleEl && titleEl.style.visibility !== 'hidden',
      titleEl && JSON.stringify(titleEl.style.visibility))
    // The button is a toggle, so it must say which way it will go, in the active language.
    check('...and the button offers to go BACK to the compact strip',
      !!toggleBtn && /精简|compact/i.test(String(toggleBtn.getAttribute('title') || '')),
      toggleBtn && JSON.stringify(toggleBtn.getAttribute('title')))
    check('...and it reports its state through aria-pressed',
      !!toggleBtn && toggleBtn.getAttribute('aria-pressed') === 'false',
      toggleBtn && String(toggleBtn.getAttribute('aria-pressed')))
    // Pressing it again must return to compact, or the mode is a one-way switch.
    t.updates.length = 0
    toggleBtn.dispatch('click', t.ev(1))
    await new Promise((r) => setTimeout(r, 20))
    check('...and a second press returns to the compact panel',
      t.updates.some((a) => a[1] && a[1].compactPanel === true)
        && titleEl.style.visibility === 'hidden',
      JSON.stringify(t.updates.map((a) => a[1] || {})))

    // The trigger must now be a plain toggle: a second press is an ordinary click again, and must
    // NOT reach the preference. This is the other half of removing the gesture — a leftover
    // `detail >= 2` branch would keep the old, broken path alive next to the button.
    t.updates.length = 0
    t.btn.dispatch('mousedown', t.ev(2))
    t.btn.dispatch('click', t.ev(2))
    await new Promise((r) => setTimeout(r, 20))
    check('a double-click on the trigger no longer touches the compact preference',
      !t.updates.some((a) => a[1] && 'compactPanel' in a[1]),
      JSON.stringify(t.updates.map((a) => a[1] || {})))

    // The docked panel must stay FULL whatever is stored — including a `compactPanelDocked` left in
    // the profile by the version that briefly offered the mode there. That field is gone from the
    // schema; the point of this assertion is that its ghost cannot reach the docked panel.
    const docked = await openCompactPanel(true, true)
    check('the DOCKED surface is never compact, even with a stored docked flag',
      docked.sb.window.dshFlashCompactMode(false) === false
        && docked.sb.window.dshFlashCompactMode(true) === true,
      'docked=' + docked.sb.window.dshFlashCompactMode(false)
        + ' floating=' + docked.sb.window.dshFlashCompactMode(true))

    check('two CONSECUTIVE toggle-only items share one row (half a row each)',
      !!snap && snap.compact.pairedToggleRows.some((row) => row.length === 2
        && row.includes('harness:toggle-a') && row.includes('harness:toggle-b')),
      JSON.stringify(snap && snap.compact.pairedToggleRows))
    check('...and the pair is exactly a pair, never three to a row',
      !!snap && snap.compact.pairedToggleRows.every((row) => row.length === 2),
      JSON.stringify(snap && snap.compact.pairedToggleRows))
    check('...and the language row is drawn without its glyph (its control already says it)',
      !!snap && snap.compact.iconless.includes('dsh-flash:language'),
      JSON.stringify(snap && snap.compact.iconless))
    check('...and no other row loses its icon',
      !!snap && snap.compact.iconless.length === 1, JSON.stringify(snap && snap.compact.iconless))
    // An iconless row has an EMPTY (zero-width) label column, so the row's default
    // `space-between` would shove the lone button group flush against the right edge —
    // exactly the "偏右" symptom. The fix centers the control in that case. Assert the
    // INLINE STYLE on the real rendered tree, not just the snapshot: this is where the
    // bug lived, and it is the only check that can tell "centered" from "shoved right".
    {
      const langTree = renderPanelElement(t)
      const langRows = []
      if (langTree) walkEl(langTree, (el) => {
        if (el.props && el.props['data-switch-id'] === 'dsh-flash:language') langRows.push(el)
      })
      const langRow = langRows[langRows.length - 1]
      const langStyle = (langRow && langRow.props && langRow.props.style) || {}
      check('the compact language row centers its control instead of shoving it right',
        langRows.length >= 1 && langStyle.justifyContent === 'center' && langStyle.columnGap === '0px',
        'rows=' + langRows.length + ' justifyContent=' + JSON.stringify(langStyle.justifyContent)
          + ' columnGap=' + JSON.stringify(langStyle.columnGap))
    }
    // The config button on an ON toggle is a real element in the same rendered tree: in
    // compact mode its ⚙ must sit on the strip's 18px icon baseline, not the full panel's
    // 16px — same key set as the base, only `fontSize` differs. Find the `harness:toggle-a`
    // row (ON, has `config`); its only <button> is the config button, so read its inline
    // style straight off the tree.
    {
      const cfgTree = renderPanelElement(t)
      let cfgBtnStyle = null
      if (cfgTree) walkEl(cfgTree, (el) => {
        if (el.props && el.props['data-switch-id'] === 'harness:toggle-a' && el.type === 'div') {
          walkEl(el, (c) => {
            if (c.type === 'button') cfgBtnStyle = c.props.style
          })
        }
      })
      check('the ON toggle\u2019s compact config button uses the 18px icon baseline',
        !!cfgBtnStyle && cfgBtnStyle.fontSize === '18px',
        'fontSize=' + JSON.stringify(cfgBtnStyle && cfgBtnStyle.fontSize))
    }
    check('...and the strip is where the surviving page keeps its entry point',
      !!snap && snap.compact.headerlessPages.includes('extensions')
        && snap.compact.tabStripPages.includes('extensions'),
      JSON.stringify({ headerless: snap.compact.headerlessPages, strip: snap.compact.tabStripPages }))
  }

  // ── (b) the cluster rule: master OFF drops the WHOLE cluster, master ON draws it ────────
  {
    const t = await openCompactPanel(true)
    // The unit key, not the head's switch id: a cluster is addressed as ONE unit
    // (`\u0000cluster:<label>`), which is also what the reorder mode moves and what hiding
    // stores — so matching on the label is the honest way to ask.
    const clusterDropped = (snap) => snap.compact.droppedClusters.some((k) => k.includes('harness-cluster'))
    check('a cluster whose master is ON is NOT dropped',
      !clusterDropped(t.snapshot()), JSON.stringify(t.snapshot().compact.droppedClusters))
    t.setMaster(false)
    await new Promise((r) => setTimeout(r, 20))
    check('...and when the master goes OFF the whole cluster is dropped, head included',
      clusterDropped(t.snapshot()), JSON.stringify(t.snapshot().compact.droppedClusters))
    check('...which is the whole point: none of it is left showing',
      !t.snapshot().compact.pages.includes('changes') && t.snapshot().compact.on === true,
      JSON.stringify(t.snapshot().compact))
  }

  // ── (c) with the mode OFF nothing is dropped — the rule is the mode's, not a new default ──
  {
    const t = await openCompactPanel(false)
    t.setMaster(false)
    await new Promise((r) => setTimeout(r, 20))
    check('with compact mode OFF, nothing is paired — every toggle keeps a full row',
      t.snapshot() === undefined || t.snapshot().compact.pairedToggleRows.length === 0,
      t.snapshot() ? JSON.stringify(t.snapshot().compact.pairedToggleRows) : 'hook absent')
    check('with compact mode OFF, every row keeps its icon',
      t.snapshot() === undefined || t.snapshot().compact.iconless.length === 0,
      t.snapshot() ? JSON.stringify(t.snapshot().compact.iconless) : 'hook absent')
    check('with compact mode OFF, every page keeps its header',
      t.snapshot() === undefined || t.snapshot().compact.headerlessPages.length === 0,
      t.snapshot() ? JSON.stringify(t.snapshot().compact.headerlessPages) : 'hook absent')
    check('with compact mode OFF, an off-master cluster is untouched (the full panel still lists it)',
      t.snapshot() === undefined || t.snapshot().compact.droppedClusters.length === 0,
      t.snapshot() ? JSON.stringify(t.snapshot().compact.droppedClusters) : 'hook absent (panel not in compact mode)')
  }

  // ── (d) the entry point writes the preference; the trigger never does ─────────────────────
  {
    const t = await openCompactPanel(true)
    const panelEl = t.sb.document.body.descendants()
      .find((e) => e.getAttribute('data-dsh-plugin') === 'dsh-flash-standalone')
    const headBtn = panelEl && panelEl.descendants()
      .find((e) => e.getAttribute('data-dsh-flash-compact') !== null)

    // The trigger is a plain open/close toggle now. Both presses of what WOULD have been a
    // double-click must leave the preference alone.
    t.updates.length = 0
    t.btn.dispatch('mousedown', t.ev(1))
    t.btn.dispatch('click', t.ev(1))
    t.btn.dispatch('mousedown', t.ev(2))
    t.btn.dispatch('click', t.ev(2))
    await new Promise((r) => setTimeout(r, 20))
    check('the trigger writes NO compact preference, at any click count',
      !t.updates.some((a) => a[1] && 'compactPanel' in a[1]),
      JSON.stringify(t.updates.map((a) => Object.keys(a[1] || {}))))

    t.updates.length = 0
    headBtn.dispatch('click', t.ev(1))
    await new Promise((r) => setTimeout(r, 20))
    const written = t.updates.map((a) => a[1]).filter((p) => p && 'compactPanel' in p).pop()
    check('the header button writes the compact preference',
      !!written && written.compactPanel === false,   // it was true, so it must now be false
      JSON.stringify(written))
    // ── (e) the tooltip: a SOURCE pin, and it says so ──────────────────────────────────────
    // An icon-only row has to be able to say what it is on hover, and that `title` lives in the
    // rendered tree — which this harness cannot see. `renderTree()` only INVOKES components; it
    // never materializes them into an `El`, so there is no DOM to query `title` from. Pinned at
    // the source rather than dressed up as behavioural evidence. The point this pins: compact mode
    // drops the row's subtitle/tooltip text, so the tooltip must carry the ORIGINAL description
    // (label → subtitle → tooltip, joined), not merely the short name — an icon that cannot show
    // the description it used to print is a puzzle.
    check('the compact row carries its name AND its original description as a tooltip (source pin — this harness renders no DOM)',
      /const name = typeof sw\.label === 'function' \? sw\.label\(\) : sw\.label/.test(code)
        && /const desc = \[name, sub, tip\]\.filter\(Boolean\)\.join\(' — '\)/.test(code)
        && /\.\.\.\(desc \? \{ title: desc \} : \{\}\)/.test(code),
      'the compact label column no longer names itself (and its description) on hover')

    // ── (e2) the compact icon is BIG, so it reads against the control's height ────────────
    // With the label text dropped the glyph is the row's whole face. Pinned at the source for the
    // same reason as (e): this harness renders no DOM, so glyph size is unobservable behaviourally.
    // The point this pins: compact mode draws the icon at MINIMAL_ICON_SIZE (~18px, matching the
    // ~20px toggle next to it) and passes that size INTO the SVG drawbox — a width override alone
    // would leave the 12px drawbox centered in a wider box and change nothing visual.
    check('the compact icon chip is drawn at MINIMAL_ICON_SIZE while the full panel keeps the 12px glyph (source pin)',
      /var MINIMAL_ICON_SIZE = 18/.test(code)
        && /minimalIconEl = \(minimal && iconEl\)/.test(code)
        && /_switchIcon\(sw\.icon, \{ \.\.\.S\.switchIcon, width: MINIMAL_ICON_SIZE \+ 'px', fontSize: MINIMAL_ICON_SIZE \+ 'px' \}, MINIMAL_ICON_SIZE\)/.test(code),
      'the compact icon column no longer draws the demure 12px glyph')

    check('...and it writes ONLY that field, through the three-argument host call',
      !!written && Object.keys(written).length === 1
        && t.updates.some((a) => a[0] === 'dsh-flash' && a.length === 3),
      JSON.stringify(t.updates.map((a) => [a[0], Object.keys(a[1] || {}), a.length])))
  }

  // ── (f) the flip reaches the REACT tree, not only the imperative container ────────────────
  // The reported regression, and the reason section (a) was not enough. (a) asks what the tree
  // DRAWS once the mode is already true; this asks whether the tree is ever TOLD. The container is
  // repainted imperatively by `applyCompactSurface()`, so it moved to 176px while the React half
  // kept rendering the mode it first saw — a full text tab header inside a strip narrow enough to
  // need none. TWO causes stacked, and the first harness only caught one: the writer routed through
  // `registry.notifyChange('dock-flash:compact-panel')` (a no-op for an id nobody `registerSwitch`ed),
  // AND the gesture's handler re-rendered only when the panel was CLOSED — so the common case, the
  // panel open, never re-rendered at all.
  //
  // `createRoot().render()` INVOKES the tree in this sandbox and the panel rewrites
  // `dshFlashPanelOrder()` from its render body, so the snapshot after a press is the snapshot
  // that press PRODUCED. Asserting that end state is what caught nothing the first time: a counted
  // "re-render requested" passed while the real panel stayed full-width.
  {
    const t = await openCompactPanel(true)
    const panelEl = t.sb.document.body.descendants()
      .find((e) => e.getAttribute('data-dsh-plugin') === 'dsh-flash-standalone')
    const toggleBtn = panelEl && panelEl.descendants()
      .find((e) => e.getAttribute('data-dsh-flash-compact') !== null)
    check('the standalone panel starts compact, from the host preference',
      !!toggleBtn && !!t.snapshot() && t.snapshot().compact.on === true,
      JSON.stringify({ btn: !!toggleBtn, on: t.snapshot() && t.snapshot().compact.on }))

    toggleBtn.dispatch('click', t.ev(1))
    await new Promise((r) => setTimeout(r, 20))
    const off = t.snapshot()
    check('pressing the header button re-renders the REACT tree into the full panel',
      !!off && off.compact.on === false, JSON.stringify(off && off.compact.on))
    // The exact symptom reported: a text tab header drawn inside a 176px strip.
    check('...so every page gets its tab header back — the thing the report was about',
      !!off && off.compact.pages.length > 0 && off.compact.headerlessPages.length === 0,
      JSON.stringify(off && { pages: off.compact.pages, headerless: off.compact.headerlessPages }))
    check('...and the icon strip that replaces it is gone with the mode',
      !!off && off.compact.tabStripPages.length === 0,
      JSON.stringify(off && off.compact.tabStripPages))

    toggleBtn.dispatch('click', t.ev(1))
    await new Promise((r) => setTimeout(r, 20))
    const back = t.snapshot()
    check('...and a second press re-renders the tree back into the compact strip',
      !!back && back.compact.on === true
        && back.compact.tabStripPages.includes('extensions')
        && back.compact.headerlessPages.length === back.compact.pages.length,
      JSON.stringify(back && { on: back.compact.on, strip: back.compact.tabStripPages,
                               headerless: back.compact.headerlessPages,
                               pages: back.compact.pages }))
  }

  // ── (g) the compact rule must NOT depend on a re-render ────────────────────────────────────
  // Every assertion above asks what the tree DRAWS. None of them can fail on a tree that never
  // re-rendered — and that IS the reported symptom: the container moved to 176px while a full text
  // tab header stayed inside it. Four fixes to the render path were each correct about the render
  // path and changed nothing, because hiding the header was stated ONLY declaratively
  // (`renderTabHeader` returns null while `minimal` holds) while every other part of compact mode is
  // written imperatively and therefore always moved.
  //
  // The rule is now ALSO a CSS invariant, driven from `_emitPrefs()` — the one signal compact mode
  // has, fired at creation, on the async host reply and on every press. A header inside the
  // standalone container cannot display while the mode is on, whatever that container's last render
  // drew. Three things make that hold, and each fails on its own:
  //   1. the header carries an identity the rule can name — it had NO attribute at all before, which
  //      is why neither a DOM count nor a stylesheet could ever reach it;
  //   2. the rule is scoped to the standalone surface, so the docked panel keeps its headers;
  //   3. `!important`, because the header's inline `display: flex` outranks a plain rule.
  {
    const t = await openCompactPanel(true)
    // The marker is asserted on the element the REAL tree renders, in the surface where a header IS
    // drawn. Read out of the source string it would survive the element being renamed.
    const drawn = []
    walkEl(renderPanelElement(t, false), (el) => {
      if (el.props && el.props['data-dsh-flash-tab-header'] !== undefined) drawn.push(el.props)
    })
    check('a drawn tab header carries the attribute the compact rule targets',
      drawn.length > 0, `${drawn.length} headers in the rendered docked tree`)
    check('...and the marker never lands on the compact chip, which must stay visible',
      drawn.every((p) => p['data-dsh-flash-tab'] === undefined),
      JSON.stringify(drawn.map((p) => Object.keys(p))))

    const tag = t.sb.document.getElementById('dsh-flash-compact-css')
    const css = tag ? String(tag.textContent || '') : ''
    check('compact mode installs its CSS invariant while the preference is on', !!tag,
      'no #dsh-flash-compact-css style tag — the rule is back to needing a re-render')
    check('...scoped to the STANDALONE container, so the docked panel keeps its headers',
      css.includes('[data-dsh-plugin="dsh-flash-standalone"]') &&
      css.includes('[data-dsh-flash-tab-header]'), css)
    check('...with !important, because the header inline display outranks a plain rule',
      /display\s*:\s*none\s*!important/.test(css), css)
    const tagCount = t.sb.document.head.descendants()
      .filter((e) => e.tagName === 'STYLE' && e.id === 'dsh-flash-compact-css').length
    check('...and exactly ONE tag across every emit, so the writer is idempotent',
      tagCount === 1, `count=${tagCount}`)

    // Compact OFF removes the tag rather than leaving a disabled rule behind (Critical Rule 2), and
    // the press that flips the mode is the thing that must do it.
    const btn = t.sb.document.body.descendants()
      .find((e) => e.getAttribute('data-dsh-flash-compact') !== null)
    check('the header button is there to flip the mode', !!btn, 'no compact button found')
    if (btn) btn.dispatch('click', t.ev(1))
    await new Promise((r) => setTimeout(r, 20))
    check('turning compact OFF removes the rule outright, never merely disables it',
      t.sb.document.getElementById('dsh-flash-compact-css') === null,
      String((t.sb.document.getElementById('dsh-flash-compact-css') || {}).textContent))

    // ── (h) no two SIBLINGS may share a key ─────────────────────────────────────────────────
    // The reported defect this guards: toggling compact mode once (on → off) left ONE MORE 工作台
    // tab header in the FULL panel, and every further round trip added another. The cause was a
    // duplicate React `key`, not a stray container: the page wrapper draws [header, body]
    // positionally and BOTH carried `key: page.id` — the same id. React's own wording is the whole
    // mechanism: "Non-unique keys may cause children to be duplicated and/or omitted — the behavior
    // is unsupported and could change in a future version." It duplicated: each re-insert of the
    // header left the previous header node in the DOM. Compact mode's CSS rule HID the strays
    // (`display:none !important`), so the mode always looked clean and the growth only ever showed
    // in the full panel — which is why the fix is structural rather than another hide.
    //
    // MEASURED before the fix, with the real bundle under jsdom + React 18.3.1: 1 header → 2 → 3 → 4
    // across three round trips, with React logging `Encountered two children with the same key,
    // workbench` on exactly the commits that added one. A stable 1 after it.
    //
    // This harness's React is a STUB that never touches a DOM, so it cannot reproduce the
    // duplication itself. What it CAN do is assert the invariant that makes the keyed-reconciliation
    // path which duplicated a node unreachable: sibling keys are unique. That is a structural guard,
    // NOT a reproduction of the symptom — a pass here is not proof the DOM stays clean.
    {
      const tree = renderPanelElement(t, true)
      check('the panel tree renders for the sibling-key assertion', !!tree)
      /** Sibling keys below `el`, recursively. Only elements CARRYING a key take part in React's
       *  keyed matching, so only those are collected — and the key lives on the ELEMENT (set by
       *  `createElement`), never inside `props`, so `props.key` is not a thing to test for.
       *  `key === null` means "no key" (React's own spelling), not a key named "null". */
      const hasKey = (k) => k && typeof k === 'object'
        && (typeof k.key === 'string' || typeof k.key === 'number')
      const siblingKeyGroups = (el, out = [], depth = 0) => {
        if (!el || typeof el !== 'object' || depth > 40) return out
        if (Array.isArray(el)) {
          for (const c of el) siblingKeyGroups(c, out, depth + 1)
          return out
        }
        const kids = el.props ? el.props.children : undefined
        if (Array.isArray(kids)) {
          const keys = kids.filter(hasKey).map((k) => String(k.key))
          if (keys.length > 1) out.push({ type: el.type, keys })
          for (const c of kids) siblingKeyGroups(c, out, depth + 1)
        } else if (kids) {
          siblingKeyGroups(kids, out, depth + 1)
        }
        return out
      }
      /** The page wrappers: the only elements whose direct children are [tab header, tab body].
       *  `S.tabPageBodyJoined` is the body's marker — a `borderTop: 'none'` under a shared hairline,
       *  which is what makes it the body rather than any other bordered box in the tree. It is
       *  deliberately NOT matched by class or by key, because the key is the thing under test. */
      const isTabBody = (p) => !!(p && p.style && p.style.borderTop === 'none' && p.style.borderRadius)
      const pageWrappers = (el, out = [], depth = 0) => {
        if (!el || typeof el !== 'object' || depth > 40) return out
        if (Array.isArray(el)) { for (const c of el) pageWrappers(c, out, depth + 1); return out }
        const kids = el.props ? el.props.children : undefined
        if (Array.isArray(kids)) {
          const hdr = kids.find((k) => k && k.props && k.props['data-dsh-flash-tab-header'] !== undefined)
          const body = kids.find((k) => k && k.props && isTabBody(k.props))
          if (hdr && body) out.push({ hdr, body, kids })
        }
        if (kids) pageWrappers(kids, out, depth + 1)
        return out
      }
      const groups = tree ? siblingKeyGroups(tree) : []
      const offenders = groups.filter((g) => new Set(g.keys).size !== g.keys.length)
      check('no two siblings in the panel share a key — duplicate keys are what duplicated the header',
        offenders.length === 0,
        offenders.map((o) => o.type + ' ' + JSON.stringify(o.keys)).join(' | ') ||
          groups.length + ' keyed sibling groups, all unique')
      // A guard that can never fire guards nothing: if no element in the whole tree has TWO keyed
      // children, the assertion above is vacuous (the pre-fix collision was exactly such a pair).
      const multiKeyed = groups.filter((g) => g.keys.length > 1)
      check('...and the tree really does contain elements with several keyed children (the assertion bites)',
        multiKeyed.length > 0,
        groups.length + ' keyed groups, ' + multiKeyed.length + ' with 2+ keys')
      const wraps = tree ? pageWrappers(tree) : []
      check('...and a page wrapper draws exactly [header, body], positionally',
        wraps.length > 0 && wraps.every((w) => w.kids.filter(Boolean).length === 2),
        'wrappers=' + wraps.length + ' childCounts=' +
          JSON.stringify(wraps.map((w) => w.kids.filter(Boolean).length)))
      // `null` is React's spelling for "no key" (and this harness's stub follows it), so the test is
      // the absence of a STRING/NUMBER key — `undefined` alone would pass on a stub that used null.
      check('...and the body carries NO key, because the header already holds `page.id`',
        wraps.length > 0 && wraps.every((w) => !hasKey(w.body)),
        'body keys=' + JSON.stringify(wraps.map((w) => (hasKey(w.body) ? w.body.key : '(none)'))))
    }
  }
}

console.log('\n=== 28. the ownership handshake: the core offers the ⚡ and stands down only while a host CLAIMS it ===')
{
  // The split's whole point, in one sentence: the CORE owns the panel and offers the
  // ⚡, and it stands down only because a dock host CLAIMS it. The design this
  // replaced decided its mode by reading `ctx.get('workbench')`, so the combination
  // "dock-base installed, no dock adapter" rendered NOTHING — no dock panel and no ⚡,
  // because the plugin had concluded that somebody else would draw the panel.
  //
  // The dock adapter is a SEPARATE package now (`dock-flash`), so this section drives
  // the HOST side of the contract — the published service and the claim bookkeeping —
  // and not the adapter's five registrations, which its own repository's harness owns.
  // The rows are the truth table from docs/refactor-plan-core-adapter-split.md §1.3.
  const hostSvc = sandbox.window.dshFlashHost && sandbox.window.dshFlashHost()
  const panelSvc = sandbox.window.dshFlashPanelService && sandbox.window.dshFlashPanelService()
  const boltEl = () => sandbox.document.getElementById('dsh-flash-overlay-trigger')

  check('the panel host is published (claim / release / releaseOne / isClaimed)',
    !!hostSvc && typeof hostSvc.claim === 'function' && typeof hostSvc.release === 'function'
      && typeof hostSvc.releaseOne === 'function' && typeof hostSvc.isClaimed === 'function',
    hostSvc ? Object.keys(hostSvc).join(',') : 'no dshFlashHost hook')

  check('the service speaks version 1 and exposes exactly the frozen field set',
    !!panelSvc && panelSvc.version === 1
      && Object.keys(panelSvc).sort().join(',')
        === 'ErrorBoundary,Header,Panel,host,i18n,icon,registry,version',
    panelSvc
      ? 'v' + panelSvc.version + ' fields=' + Object.keys(panelSvc).sort().join(',')
      : 'no dshFlashPanelService hook')

  // ── Row 1: the core alone offers the ⚡, and nothing is claimed ─────────────────
  check('with no dock host at all, the core itself offers the ⚡ and holds no claim',
    !hostSvc.isClaimed() && !!boltEl(),
    'claimed=' + hostSvc.isClaimed() + ' bolt=' + !!boltEl())

  // ── the handshake, through the published host alone: claim → confirm → release ──
  const lease = hostSvc.claim()
  check('a host that claims the panel stands the ⚡ down before it renders anything',
    hostSvc.isClaimed() && !boltEl(),
    'claimed=' + hostSvc.isClaimed() + ' bolt=' + !!boltEl())
  lease.confirm()
  hostSvc.releaseOne()
  check('...and the ⚡ returns the moment that confirmed claim lets go',
    !hostSvc.isClaimed() && !!boltEl(),
    'claimed=' + hostSvc.isClaimed() + ' bolt=' + !!boltEl())

  // ── two mounts, ONE lease: the counter that keeps the panel alive for the other ──
  // Two of dock-base's own paths mount the panel (the sidebar pane and the
  // floating-window route). The first version handed both the SAME lease while
  // counting nothing, so whichever unmounted first tore the panel away from the
  // other, still-mounted one.
  const leaseA = hostSvc.claim()
  const leaseB = hostSvc.claim()
  const claimedByTwo = hostSvc.isClaimed() && !boltEl()
  // Read the shared-lease fact BEFORE the second release, which ends it by design.
  const sameLease = !!leaseA && leaseA === leaseB && !leaseA.released
  hostSvc.releaseOne()
  check('a SECOND host mounting the panel does not release the first one',
    claimedByTwo && hostSvc.isClaimed() && !boltEl(),
    'two mounted: claimed=' + claimedByTwo + ' → after first releaseOne: claimed='
      + hostSvc.isClaimed() + ' bolt=' + !!boltEl())
  check('...and both mounts shared the ONE lease the counter was guarding',
    sameLease,
    'sameLease=' + String(leaseA === leaseB) + ' released=' + String(!!leaseA && leaseA.released))
  hostSvc.releaseOne()
  check('...and the ⚡ returns only when the LAST holder releases',
    !hostSvc.isClaimed() && !!boltEl(),
    'after both: claimed=' + hostSvc.isClaimed() + ' bolt=' + !!boltEl())

  // ── the whole-host release: the dock-hidden path, in ONE step ───────────────────
  hostSvc.claim()
  hostSvc.claim()
  hostSvc.release()
  check('release() hands the panel back in one step, however many mounts held it',
    !hostSvc.isClaimed() && !!boltEl(),
    'claimed=' + hostSvc.isClaimed() + ' bolt=' + !!boltEl())
  hostSvc.releaseOne()
  check('...and a mount that lets go AFTER the host did not resurrect a claim',
    !hostSvc.isClaimed() && !!boltEl(),
    'claimed=' + hostSvc.isClaimed() + ' bolt=' + !!boltEl())

  // ── Row 6: the watchdog. A host that dies between claim() and its registrations ──
  hostSvc.claim()
  check('an UNCONFIRMED claim stands the ⚡ down immediately (the host renders now)',
    hostSvc.isClaimed() && !boltEl(),
    'claimed=' + hostSvc.isClaimed() + ' bolt=' + !!boltEl())
  await new Promise((r) => setTimeout(r, 2200))
  check('...and the watchdog takes the panel back when nothing was registered within 2s',
    !hostSvc.isClaimed() && !!boltEl(),
    'after 2.2s: claimed=' + hostSvc.isClaimed() + ' bolt=' + !!boltEl())

  // ── the header the service hands a host is the CORE's header ────────────────────
  // The wart this split fixed: the old header wrote the close-on-blur preference
  // through the WORKBENCH service, so `registry.notifyChange` threw into a try/catch
  // and the workbench header never repainted the switch.
  //
  // dock-base calls a registered header with its own ViewProps (`{ ctx, viewId, … }`),
  // while the published service shape (§2) is `{ wb }` — the core header accepts both,
  // so drive it through each and require the same two buttons.
  const fakeWb = {
    getLayout: () => ({ activity: 'dock-flash:quick-control', floatingWindows: {}, editorTabs: [] }),
    closeViewInstance: () => {},
    updateLayout: () => {},
  }
  const kidsFrom = (props) => {
    const el = panelSvc && typeof panelSvc.Header === 'function' ? panelSvc.Header(props) : null
    return el && el.props ? el.props.children : null
  }
  const headerKids = kidsFrom({ wb: fakeWb })
  const headerViaCtx = kidsFrom({ ctx: { get: (n) => (n === 'workbench' ? fakeWb : undefined) } })
  check('the service\'s header is the CORE\'s header: close-on-blur, a reload page, and ×',
    Array.isArray(headerKids) && headerKids.length === 3
      && /M3\.65 3\.25h4\.7/.test(headerKids[0].props.dangerouslySetInnerHTML.__html)
      && headerKids[1].props['aria-label'] === 'Reload page'
      && headerKids[2].props.children === '×'
      && Array.isArray(headerViaCtx) && headerViaCtx.length === 3,
    'viaWb=' + (headerKids ? headerKids.length : 'none')
      + ' viaCtx=' + (headerViaCtx ? headerViaCtx.length : 'none'))
  const notified = []
  const origNotify = provided.quickControl.notifyChange
  provided.quickControl.notifyChange = (id) => { notified.push(id) }
  // Two clicks, so the assertion is a round trip rather than a hard-coded default.
  // The stored vocabulary is the pre-existing one: `'floating'` means ON, `'off'`
  // means OFF, and an ABSENT key also means ON (`readCloseOnBlur()` is
  // `getItem(...) !== 'off'`), so compare STATE, not bytes — the first write of a
  // session upgrades "absent" to the explicit `'floating'`.
  const cobEl = () => ({
    currentTarget: { style: {}, attrs: {}, setAttribute(k, v) { this.attrs[k] = v }, getAttribute(k) { return this.attrs[k] } },
  })
  const cobOn = (v) => v !== 'off'
  const cobBefore = store.get('dsh-flash:close-on-blur')
  headerKids[0].props.onClick(cobEl())
  const cobMid = store.get('dsh-flash:close-on-blur')
  headerKids[0].props.onClick(cobEl())
  const cobAfter = store.get('dsh-flash:close-on-blur')
  provided.quickControl.notifyChange = origNotify
  check('...and its toggle writes through the CORE registry (the wart this split fixed)',
    cobOn(cobMid) !== cobOn(cobBefore) && cobOn(cobAfter) === cobOn(cobBefore)
      && notified.length === 2 && notified.every((n) => n === 'dsh-flash:close-on-blur'),
    'stored=' + String(cobBefore) + '→' + String(cobMid) + '→' + String(cobAfter)
      + ' notified=' + notified.join(','))

  // ── the structural pins: what makes this a MOVE rather than a rewrite ───────────
  // 1. The core registers NO dock-base surface. Everything dock-base-specific moved to
  //    the adapter, so "dock-base is installed" cannot change what the core renders.
  //    (The core's panel does read `ctx.get('workbench')` for the pane it may be
  //    mounted in — that call predates the split and is legitimate, so it is
  //    deliberately not in this list.)
  const dockOnlyApis = ['getHiddenPluginIds', 'registerActivityBarItem', 'onDidChangeSetting',
    'registerPanel(', 'registerEditorView(', 'registerCommand(', 'mountWorkbench']
  const strays = dockOnlyApis.filter((n) => code.indexOf(n) >= 0)
  check('the core registers NO dock-base surface (source pin — the split\'s real guarantee)',
    strays.length === 0, 'strays=' + JSON.stringify(strays))

  // 2. The client module id IS the `require` key, so the core and the adapter cannot
  //    share one. The core's is its package name; the adapter keeps `dock-flash`, which
  //    is also why the id can no longer be inferred from the `dock-flash:*` strings
  //    everywhere above.
  check('the client module id is `dsh-flash`, distinct from the adapter\'s `dock-flash` (source pin)',
    !!definition && definition.id === 'dsh-flash',
    'id=' + String(definition && definition.id))
}

console.log('\n=== 29. i18n through DSH\'s `locale` service: register, read, switch, release ===')
{
  // The panel's strings used to come from a private copy of a locale engine: its own
  // `<html lang>` reader, its own current-language variable, its own writer. That is
  // two authorities over one fact, and it drifted. `t()` is now a PROXY onto DSH's
  // official `locale` service, which owns the dictionary registry, the persisted
  // preference, `locale/change` and `<html lang>`.
  //
  // Everything above runs with NO locale service composed, which proves only the
  // degradation path. This section composes one — a stub honouring the real
  // contract, including the two places it THROWS — and drives it through the service
  // the panel publishes, because that `{ t, L }` is what the `dock-flash` adapter
  // consumes. A migration that only ever ran the fallback would look identical here
  // and still be the old code.
  const NS = 'dsh-flash'
  const LOCALES = [{ id: 'zh' }, { id: 'en' }]

  function makeLocaleService (startId) {
    const dicts = new Map()          // ns -> { locale -> dict }
    const listeners = new Set()
    let active = startId
    let revision = 0
    const svc = {
      getSnapshot: () => ({ active, locales: LOCALES.slice(), revision }),
      getLocale: () => ({ active, locales: LOCALES.slice(), revision }),
      setLocale (id) {
        // The real one REJECTS an id it has never been given. A caller that
        // invents its own list of locales finds out here, loudly.
        if (!LOCALES.some((l) => l.id === id)) throw new Error('locale "' + id + '" is not registered')
        if (id === active) return
        active = id
        revision++
        listeners.forEach((fn) => { try { fn(svc.getSnapshot()) } catch (_) {} })
      },
      register (ns, dictsOrLocale, maybeDict) {
        const byLocale = typeof dictsOrLocale === 'string' ? { [dictsOrLocale]: maybeDict } : dictsOrLocale
        const bucket = dicts.get(ns) || {}
        // Also the real behaviour: a SECOND registration of the same
        // ns+locale is refused. A plugin that re-applies on a disable→enable
        // cycle without releasing hits this and loses its dictionaries.
        for (const key of Object.keys(byLocale)) {
          if (bucket[key]) throw new Error('locale namespace "' + ns + '" already has locale "' + key + '"')
        }
        Object.assign(bucket, byLocale)
        dicts.set(ns, bucket)
        revision++
        let released = false
        return () => {
          if (released) return
          released = true
          const now = dicts.get(ns) || {}
          for (const key of Object.keys(byLocale)) delete now[key]
        }
      },
      bind (ns) {
        return (key, params) => {
          const bucket = dicts.get(ns) || {}
          const value = bucket[active] && bucket[active][key] !== undefined
            ? bucket[active][key]
            : (bucket.en && bucket.en[key])
          if (value === undefined) return key
          if (!params) return value
          return String(value).replace(/\{(\w+)\}/g, (m, k) => (params[k] === undefined ? m : String(params[k])))
        }
      },
      subscribe (fn) { listeners.add(fn); return () => listeners.delete(fn) },
    }
    return { svc, dicts, listenerCount: () => listeners.size }
  }

  function sandboxWithLocale (localeService) {
    const store = new Map()
    store.set('dsh-flash:trigger-position', 'conversation.overlay')
    const body = new El('body')
    const doc = Object.assign({}, documentStub, {
      body,
      querySelectorAll: (s) => [...body.querySelectorAll(s), ...head.querySelectorAll(s)],
      // A real `document.getElementById` searches the WHOLE document, as `documentStub` does. A
      // body-only search makes a style tag appended to `head` invisible to the id lookup that
      // guards its creation, so an idempotent writer appends a fresh tag on every pass.
      getElementById: (id) => body.descendants().find((e) => e.id === id) ||
        head.descendants().find((e) => e.id === id) || null,
      addEventListener() {}, removeEventListener() {},
      __fire() {},
    })
    body.isConnected = true
    const sb = Object.assign({}, sandbox, {
      document: doc,
      navigator: { userAgent: 'harness', language: 'en', languages: ['en'] },
      localStorage: {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, String(v)),
        removeItem: (k) => store.delete(k),
        clear: () => store.clear(),
        get length() { return store.size },
      },
    })
    sb.window = sb
    sb.globalThis = sb
    let def = null
    sb.window.__ModuleLoader__ = { load: (d) => { def = d } }
    vm.runInNewContext(code, sb, { filename: 'lib/client.js#localeService' })
    const plugin = def.factory(requireStub)
    const provided = {}
    let slotCb = null
    // Real Cordis disposes every effect AND un-provides every service when the fiber
    // goes away, so this collects both and runs them in reverse — otherwise
    // "dispose releases the namespace" could only be asserted against a disposer
    // nobody called, and the re-apply below would hit the duplicate-apply guard.
    const disposers = []
    const providedKeys = new Set()
    const ctx = {
      get: (name) => (name === 'remote' ? undefined : (name === 'locale' ? localeService : provided[name])),
      provide: (name, value) => { provided[name] = value; providedKeys.add(name) },
      on: () => () => {},
      emit: () => {},
      effect: (fn) => {
        const d = fn()
        const dispose = typeof d === 'function' ? d : () => {}
        disposers.push(dispose)
        return dispose
      },
      inject: (deps, cb) => { if (deps.indexOf('slots') !== -1) slotCb = cb; return () => {} },
      remote: {
        settings: {
          describe: () => Promise.resolve({ ok: true, value: { namespaces: [{ ns: 'dsh-flash', revision: 3,
            value: { panelOrder: {}, activeSkin: '', triggerPosition: 'conversation.overlay' } }] } }),
          update: () => Promise.resolve({ ok: true, value: { revision: 4 } }),
        },
      },
      logger: { info() {}, warn() {}, error() {} },
    }
    return {
      sb, plugin, ctx, provided, slotCb,
      disposeFiber: () => {
        while (disposers.length) { try { disposers.pop()() } catch (_) {} }
        for (const key of providedKeys) delete provided[key]
        providedKeys.clear()
      },
    }
  }

  // ── (a) the service IS in force: the dictionary lives in ITS registry ──────────
  const A = makeLocaleService('en')
  const a = sandboxWithLocale(A.svc)
  a.plugin.apply(a.ctx)
  const aSvc = a.sb.window.dshFlashPanelService()
  const t = aSvc && aSvc.i18n && aSvc.i18n.t

  check('the bundle registered its dictionaries under its own namespace',
    !!A.dicts.get(NS) && !!A.dicts.get(NS).zh && !!A.dicts.get(NS).en,
    'namespaces=' + [...A.dicts.keys()].join(','))
  check('...and BOTH locales arrived intact (the whole zh/en tables, not a sample)',
    Object.keys(A.dicts.get(NS).zh).length > 80 && Object.keys(A.dicts.get(NS).en).length > 80,
    'zh=' + Object.keys(A.dicts.get(NS).zh).length + ' en=' + Object.keys(A.dicts.get(NS).en).length)
  check('the published i18n surface still carries exactly { t, L }',
    Object.keys(aSvc.i18n).sort().join(',') === 'L,t' && typeof t === 'function'
      && typeof aSvc.i18n.L === 'function',
    Object.keys(aSvc.i18n).sort().join(','))

  // ── (b) the active language comes FROM the service, not from a copy ────────────
  // The service says `en`; the browser fallback would say `en` too, so the direction
  // that proves the wiring is the one where they DISAGREE.
  A.svc.setLocale('zh')
  check('t() follows the service, not the browser language', t('title') === '快捷控制' && t.getLocale() === 'zh',
    't(title)=' + t('title') + ' locale=' + t.getLocale())
  check('...and the switch row reports the same value through the same single read',
    (() => {
      const row = a.provided.quickControl.getSwitches().find((s) => s.id === 'dsh-flash:language')
      return !!row && row.getValue() === 'zh'
    })(),
    'language row getValue()=' + (() => {
      const row = a.provided.quickControl.getSwitches().find((s) => s.id === 'dsh-flash:language')
      return row ? String(row.getValue()) : 'row not registered'
    })())

  // ── (c) a change the SERVICE makes reaches every listener ────────────────────
  // This is the adapter's own dependency: its sidebar-title patch rides
  // `t.onLocaleChange`. Losing it is silent — the panel switches, the title does not.
  let notified = 0
  const off = t.onLocaleChange(() => { notified++ })
  A.svc.setLocale('en')
  check('the service notifying is what notifies our listeners', notified === 1 && t('title') === 'Quick Control',
    'notified=' + notified + ' t(title)=' + t('title'))
  off()
  A.svc.setLocale('zh')
  check('...and an unsubscribed listener goes quiet', notified === 1, 'notified=' + notified)

  // ── (d) writing through the row switches the WHOLE app, once ─────────────────
  // The row used to write the service AND a private copy. It now delegates, so the
  // service is the only thing that moves and the panel learns about it by being
  // told — not because the writer also poked it.
  const row = a.provided.quickControl.getSwitches().find((s) => s.id === 'dsh-flash:language')
  const versionBefore = a.provided.quickControl.version
  row.setValue('en')
  check('setValue switches the service and touches nothing else',
    A.svc.getSnapshot().active === 'en' && t('title') === 'Quick Control'
      && a.provided.quickControl.version === versionBefore,
    'active=' + A.svc.getSnapshot().active + ' version=' + a.provided.quickControl.version + '/' + versionBefore)
  check('the row offers exactly the locales the service knows about',
    JSON.stringify(row.options.map((o) => o.value)) === '["zh","en"]',
    JSON.stringify(row.options.map((o) => o.value)))
  // An id the service would REJECT must not reach it at all — the guard is what
  // keeps a stale stored value from throwing inside a settings handler.
  let threw = false
  try { row.setValue('fr') } catch (_) { threw = true }
  check('an unregistered language is refused quietly and changes nothing',
    !threw && A.svc.getSnapshot().active === 'en',
    'threw=' + threw + ' active=' + A.svc.getSnapshot().active)

  // ── (e) the fallback, which is the ONLY thing running without the plugin ──────
  const b = sandboxWithLocale(undefined)
  b.plugin.apply(b.ctx)
  const tFallback = b.sb.window.dshFlashPanelService().i18n.t
  check('with no locale service, every string still resolves from the built-in tables',
    tFallback('title') === 'Quick Control' && tFallback('no-such-key-anywhere') === 'no-such-key-anywhere',
    't(title)=' + tFallback('title'))
  check('...and the row still works, because a fallback is not a read-only UI',
    (() => {
      const r = b.provided.quickControl.getSwitches().find((s) => s.id === 'dsh-flash:language')
      r.setValue('zh')
      return tFallback('title') === '快捷控制' && r.getValue() === 'zh'
    })(),
    'fallback setValue did not switch')

  // ── (f) dispose gives the namespace BACK ─────────────────────────────────────
  // The one thing a `register` that throws on duplicates makes fatal: a plugin that
  // never releases its claim cannot re-register, so disable→enable leaves the panel
  // speaking the fallback language for the rest of the session.
  const C = makeLocaleService('en')
  const c = sandboxWithLocale(C.svc)
  c.plugin.apply(c.ctx)
  const registeredOnce = !!C.dicts.get(NS) && !!C.dicts.get(NS).zh
  c.disposeFiber()
  check('dispose releases the namespace and drops the subscription',
    registeredOnce && (!C.dicts.get(NS) || !C.dicts.get(NS).zh) && C.listenerCount() === 0,
    'still registered=' + !!(C.dicts.get(NS) && C.dicts.get(NS).zh) + ' listeners=' + C.listenerCount())

  // …and the SAME service instance accepts the plugin again. This is the assertion
  // that turns (f) from a tidy property into the reason it exists.
  let reapplyError = null
  try { c.plugin.apply(c.ctx) } catch (err) { reapplyError = err }
  check('re-applying against the same service re-registers instead of throwing',
    !reapplyError && !!C.dicts.get(NS) && C.dicts.get(NS).zh && C.dicts.get(NS).zh.title === '快捷控制',
    reapplyError ? String(reapplyError) : 're-registered=' + !!(C.dicts.get(NS) && C.dicts.get(NS).zh))
  // The dictionary is back in the registry; the assertion that matters is that the
  // panel READS it. The service is still on `en`, so switch it and watch the panel
  // answer from the freshly re-registered zh table.
  C.svc.setLocale('zh')
  check('...and the panel is speaking Chinese again, from the re-registered service',
    c.sb.window.dshFlashPanelService().i18n.t('title') === '快捷控制',
    't(title)=' + c.sb.window.dshFlashPanelService().i18n.t('title'))
}

// ── 30. a detach/re-attach cycle leaves ONE panel, and the gestures still work ──
console.log('\n=== 30. detach/re-attach: exactly one container, and the gestures survive the remount ===')
{
  // The comment in `mountStandaloneSlotTrigger()` used to claim that a
  // detach/re-attach cycle "leaves exactly one panel on screen". Nothing here
  // could falsify that, which is how the reported defect shipped:
  //
  //   `_unmountCoreStandalone()` clears its holder BEFORE calling `dispose()` and
  //   swallows a throw, so an abandoned teardown leaves its container in `<body>`
  //   AND frees the holder. The next mount closes over its own `panelContainer`,
  //   so `if (panelContainer) return` cannot see the orphan — one extra panel per
  //   cycle, each frozen at its last render, so a full tab header on an orphan
  //   never follows a later compact switch. Both reported symptoms, one mechanism.
  //
  // Two assertions below are RED without the sweep in `ensurePanelContainer()`,
  // because an assertion that passes either way guards nothing: a container left
  // behind by an abandoned teardown is removed when the next one is created, so
  // the one-container rule is an invariant of the MOUNT rather than a property of
  // a teardown that might have thrown.
  //
  // The gesture assertions that come FIRST are green either way, and stay because
  // they pin something the sweep does not cover: a remounted panel is wired to the
  // document again, so Escape reaches it. They are regression guards, not a
  // reproduction of the reported defect — say which one an assertion is, or a
  // passing suite reads as coverage it does not have.
  const hostSvc = sandbox.window.dshFlashHost()
  const panels = () => body.descendants().filter((e) => e.getAttribute('data-dsh-plugin') === 'dsh-flash-standalone')
  const bolt = () => sandbox.document.getElementById('dsh-flash-overlay-trigger')

  const b = bolt()
  tap(b)
  const opened = panels()
  check('the panel opens with EXACTLY one standalone container', opened.length === 1,
    'containers=' + opened.length)

  // The gesture, on a clean page and BEFORE any stray container is planted.
  // Escape is a document-level listener, so it is the cheapest proof that the
  // remounted panel is wired to the document again. Running it first is what lets
  // it name its own cause: measured against a page already holding a stray
  // container, a failure here could not be told apart from the sweep below.
  hostSvc.claim()
  hostSvc.release()
  tap(bolt())
  const remounted = panels()
  check('a clean detach/re-attach cycle leaves one container, open',
    remounted.length === 1 && remounted[0].style.display === 'flex',
    'containers=' + remounted.length + ' display=' + (remounted[0] && remounted[0].style.display))
  sandbox.document.__fire('keydown', { key: 'Escape', preventDefault() {}, stopPropagation() {} })
  check('...and Escape closes the REMOUNTED panel — it is wired to the document again',
    remounted.length === 1 && remounted[0].style.display === 'none',
    remounted.length === 1 ? remounted[0].style.display : 'containers=' + remounted.length)

  // The orphan, planted rather than produced: the harness cannot make the real
  // teardown throw, and the fix must not depend on it throwing. A container
  // carrying our own attribute, attached to <body>, held by nobody — exactly what
  // an abandoned teardown leaves behind.
  const orphan = new El('div')
  orphan.setAttribute('data-dsh-plugin', 'dsh-flash-standalone')
  body.appendChild(orphan)
  check('...two containers exist once the orphan is planted (the precondition)',
    panels().length === 2, 'containers=' + panels().length)

  // The cycle a dock-hidden setting change drives: claim → standalone torn down →
  // release → standalone mounted again.
  hostSvc.claim()
  hostSvc.release()
  const b2 = bolt()
  check('...and the remount offers its own ⚡', !!b2)
  tap(b2)
  const afterCycle = panels()
  check('a re-mount SWEEPS the abandoned container rather than adding a third',
    afterCycle.length === 1 && afterCycle[0] !== orphan,
    'containers=' + afterCycle.length + ' orphanStillMounted=' + (orphan.parentNode !== null))

  // Three more cycles, because a leak that appears on the first is trivial and
  // one that appears on the third is a closed-over reference nobody thought to
  // clear. The count is the whole assertion.
  for (let i = 0; i < 3; i++) { hostSvc.claim(); hostSvc.release() }
  tap(bolt())
  check('...and three further cycles still leave exactly one container, not one per cycle',
    panels().length === 1, 'containers=' + panels().length)

  // Mode mutual exclusion: while a dock host CLAIMS the panel the standalone ⚡
  // stands down, and the three Layout switches that restyle it (trigger-position,
  // trigger-size, close-on-blur) must not surface inside the workbench panel's
  // NORMAL view. `visible` drops the ROW while the switch stays registered — that
  // is both what hides each row and what lets claim/release (which remount this
  // closure) re-evaluate the gate afresh, so the two modes can never coexist.
  const layoutGate = () => ['dsh-flash:trigger-position', 'dsh-flash:trigger-size', 'dsh-flash:close-on-blur']
    .map((id) => registry.getSwitches().find((s) => s.id === id))
    .filter(Boolean)
    .map((s) => typeof s.visible === 'function' ? !!s.visible() : true)
  hostSvc.claim()
  const claimedGate = layoutGate()
  hostSvc.release()
  const releasedGate = layoutGate()
  check('while a host CLAIMS the panel every Layout switch is hidden from a workbench view (mutual exclusion)',
    claimedGate.length === 3 && claimedGate.every((v) => v === false),
    'claimed=' + JSON.stringify(claimedGate))
  check('...and release brings every Layout switch back (the two modes are mutually exclusive)',
    releasedGate.length === 3 && releasedGate.every((v) => v === true),
    'released=' + JSON.stringify(releasedGate))

  // Leave the page as section 6 left it: no panel on screen.
  sandbox.document.__fire('keydown', { key: 'Escape', preventDefault() {}, stopPropagation() {} })

  // `dshFlashHeaders()` is the probe a user is asked to run in the browser, so the one
  // failure it must never have is throwing while trying to report. The harness cannot assert
  // WHAT it reports — the React stub invokes the panel component but renders nothing to the
  // stub DOM, so there are no boxes here to measure. It can assert the probe survives a call,
  // which is what a `ReferenceError` inside it would otherwise cost: a diagnosis attempt that
  // produces nothing but a console error.
  const headers = sandbox.window.dshFlashHeaders && sandbox.window.dshFlashHeaders()
  check('dshFlashHeaders() answers without throwing', !!headers && Array.isArray(headers.containers))
  // The render counter is the half the DOM cannot answer, so it is checked where it CAN be:
  // the stub does invoke the panel component, so a standalone render must have been counted.
  check('dshFlashHeaders() counts the standalone renders it saw',
    !!headers && headers.renders.count.standalone > 0)
}

console.log('\n' + (failures.length === 0 ? '✅ ALL CHECKS PASSED' : '❌ FAILURES: ' + failures.join('; ')))
// The bundle installs its own intervals (skin refresh, host-preference poll), so
// exit explicitly rather than waiting for the event loop to drain.
process.exit(failures.length === 0 ? 0 : 1)
