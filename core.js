import store, { _change, _signals } from "./store.js";



/** Symbol for disposal (using standard Symbol.dispose if available) */
export const _dispose = (Symbol.dispose ||= Symbol("dispose"))

/** Symbol for accessing element's reactive state */
export const _state = Symbol("state")

/** Symbol for enabling element effects */
export const _on = Symbol('on')

/** Symbol for disabling element effects */
export const _off = Symbol('off')

/** Symbol for adding child to element */
export const _add = Symbol('init')

/** Directive prefix (default: ':') */
export let prefix = ':';

/** Check if element is a custom element (has hyphen in tag name) */
export const isCE = (el) => el.localName?.includes('-')

/**
 * A reactive signal containing a value.
 * @template T
 * @typedef {Object} Signal
 * @property {T} value - Current value (reading subscribes, writing notifies)
 * @property {() => T} peek - Read without subscribing
 * @property {() => T} valueOf - Get value for coercion
 * @property {() => T} toJSON - Get value for JSON serialization
 * @property {() => string} toString - Get value as string
 */

/**
 * Internal effect function type.
 * @typedef {Object} EffectFn
 * @property {Set<Set<EffectFn>>} deps - Dependency sets
 * @property {() => void} fn - Original function
 */

/**
 * Creates a reactive signal.
 * @template T
 * @type {<T>(value: T) => Signal<T>}
 */
export let signal;

/**
 * Creates a reactive effect that re-runs when dependencies change.
 * @type {(fn: () => void | (() => void)) => () => void}
 */
export let effect;

/**
 * Creates a computed signal derived from other signals.
 * @template T
 * @type {<T>(fn: () => T) => Signal<T>}
 */
export let computed;

/**
 * Batches multiple signal updates into a single notification.
 * @template T
 * @type {<T>(fn: () => T) => T}
 */
export let batch = (fn) => fn();

/**
 * Runs a function without tracking signal dependencies.
 * @template T
 * @type {<T>(fn: () => T) => T}
 */
export let untracked = batch;

/**
 * Registry of directive handlers.
 * @type {Record<string, DirectiveHandler>}
 */
export let directive = {};

/**
 * Registry of modifier functions.
 * @type {Record<string, ModifierHandler>}
 */
export let modifier = {}


let currentDir = null;
let currentEl = null;

/**
 * Formats element for error message (minimal context).
 * @param {Element} [el] - Element to format
 * @returns {string} Element hint like "<div#id.class>"
 */
const elHint = (el) => {
  if (!el?.tagName) return ''
  let hint = el.tagName.toLowerCase()
  if (el.id) hint += '#' + el.id
  else if (el.className) hint += '.' + el.className.split(' ')[0]
  return `<${hint}>`
}

/**
 * Reports an error with context.
 * @param {Error|string} e - Error to report
 * @param {string} [expr] - Expression that caused error
 */
const err = (e, expr, el = currentEl) => {
  let msg = `∴ ${e}`
  if (el) msg += `\n  in ${elHint(el)}`
  if (expr) {
    const display = expr.length > 100 ? expr.slice(0, 80) + `… (${expr.length} chars)` : expr
    msg += currentDir ? `\n  ${currentDir}="${display}"` : `\n  ="${display}"`
  }
  console.error(msg)
}

/**
 * @callback DirectiveHandler
 * @param {Element} el - Target element
 * @param {Object} state - Reactive state object
 * @param {string} expr - Expression string
 * @param {string} [name] - Directive name with modifiers
 * @returns {((value: any) => void | (() => void)) | { [Symbol.dispose]: () => void } | void}
 */

/**
 * @callback ModifierHandler
 * @param {Function} fn - Function to modify
 * @param {...string} args - Modifier arguments (from dash-separated values)
 * @returns {Function}
 */

/**
 * @typedef {Object} SpraeState
 * @property {Record<string, Signal>} [_signals] - Internal signals map
 */

/** Symbol for the flat directive program on clone masters: [{p: childNodes-index path, w: walk steps, d: dirs}] in DFS order */
const _prog = Symbol('program')

/** Symbol for the element's directive tuple list (.st = eval state, .offs = active disposers) */
const _fx = Symbol('fx')

// shared element lifecycle methods — invoked as el[_on]() etc., `this` is the element
// on/off convention: everything defined before :else :if won't be disabled by :if
// imagine <x :onx="..." :if="..."/> - when :if is false, it disables directives after :if (calls _off) but ignores :onx
const elOn = function () {
  let fx = this[_fx], offs, el, d
  if (!fx) return
  if (offs = fx.offs) return offs
  fx.offs = offs = Array(fx.length >> 1)
  for (let i = 0, j = 0; i < fx.length; i += 2, j++) (
    el = fx[i], d = fx[i + 1],
    offs[j] = d[3] ? d[3](el, fx.st) : dir(el, d[1], d[2], fx.st)
  )
  return offs
}
// final=1: teardown for good (dispose), not a temporary :if-style disable — lets directives skip undo work
const elOff = function (final) {
  let fx = this[_fx], offs = fx?.offs
  if (!offs) return
  fx.offs = null
  for (let i = 0; i < offs.length; i++) offs[i]?.(final)
}
const elDispose = function () {
  if (!this[_fx]) return
  this[_off]?.(1)
  if (mo?._root === this) { mo.disconnect(); mo = null }
  this[_off] = this[_on] = this[_dispose] = this[_add] = this[_state] = this[_fx] = null
}

// the lifecycle protocol lives on Element.prototype under private symbols — spraeing an element
// costs one expando (_fx) instead of four; unspraed elements no-op via the _fx guard
const elProto = { [_on]: elOn, [_off]: elOff, [_dispose]: elDispose }
// per-realm: iframe/other-document elements have their own Element.prototype
const protoize = (root) => {
  let E = root.ownerDocument?.defaultView?.Element || (typeof Element !== 'undefined' && Element)
  if (E && !(_on in E.prototype)) Object.assign(E.prototype, elProto)
}

/** Is q a strict descendant path of p */
const inside = (p, q) => {
  if (q.length <= p.length) return false
  for (let i = 0; i < p.length; i++) if (p[i] !== q[i]) return false
  return true
}

// compile each entry's path into walk steps relative to the previous entry:
// w = [parent hops, sibling hops (-1 = descend from self), ...per-level child indices]
// firstChild/nextSibling hops resolve nodes cheaper than repeated childNodes[i] walks from the root
const compileWalk = (prog) => {
  let prev = []
  for (let e of prog) {
    let p = e.p, k = 0, w, j
    while (k < prev.length && k < p.length && prev[k] === p[k]) k++
    if (k < prev.length) w = [prev.length - k - 1, p[k] - prev[k]], j = k + 1 // climb to fork level, hop siblings
    else w = [0, -1], j = k // p extends prev — descend straight down
    for (; j < p.length; j++) w.push(p[j])
    e.w = w
    prev = p
  }
}

/**
 * Applies directives to an HTML element and manages its reactive state.
 *
 * @param {Element} [el=document.body] - The target HTML element to apply directives to.
 * @param {Object} [state] - Initial state values to populate the element's reactive state.
 * @param {Element} [master] - Internal: clone source (eg. :each template) — first clone records
 *   its directive scan on the master, later clones replay it without touching attributes.
 * @returns {SpraeState & Object} The reactive state object associated with the element.
 */
const sprae = (root = document.body, state, master) => {
  // repeated call can be caused by eg. :each with new objects with old keys; the element's own state again (an :if
  // re-enabled) is nothing new: copying it onto itself would read every getter and write it back
  if (root[_state]) return root[_state] === state ? state : Object.assign(root[_state], state)

  // console.group('sprae', root)

  // take over existing state instead of creating a clone (:each row scopes arrive pre-chained to a store)
  if (!master) state = store(state || {})

  // fx holds (el, descriptor) binding pairs — _on re-activates them via binder/`dir`, no per-directive closures;
  // it doubles as the element's lifecycle record (.st = eval state, .offs = active disposers),
  // letting _on/_off/_dispose live on Element.prototype instead of three expandos per element (hot: :each rows)
  // clone rows share the master's realm — already protoized when the master's root was spraed
  if (!master) protoize(root)
  // a disposed element carries own null shadows — clear them so the protocol resolves again
  if (root[_dispose] === null) delete root[_dispose], delete root[_on], delete root[_off], delete root[_add], delete root[_state]

  let el = root, fx = el[_fx] = []
  fx.st = state, fx.offs = []

  // apply one directive descriptor [name, short, expr, binder] to el;
  // true = stop (subsprae directives like :each/:if/:scope change state identity)
  const apply = (el, d, prev = el[_state]) => (
    currentDir = d[0], currentEl = el,
    fx.push(el, d), fx.offs.push(d[3] ? d[3](el, fx.st) : dir(el, d[1], d[2], fx.st)),
    el[_state] !== prev
  )

  // recording state: prog collects (path, dirs) per directive-bearing element while the first clone is scanned
  let prog = master ? master[_prog] : undefined, path = prog === undefined && master ? [] : null

  // scan machinery is cold-path only: replay rows never allocate it
  const add = prog === undefined && (el[_add] = (el, mel) => {
    let _attrs = el.attributes, rec = mel && []

    if (_attrs) for (let i = 0; i < _attrs.length;) {
      let { name, value } = _attrs[i]

      if (name.startsWith(prefix)) {
        el.removeAttribute(name)
        // strip master too: later clones come out clean; unprocessed tail (after a stop) stays for subsprae
        mel?.removeAttribute(name)
        let d = [name, name.slice(prefix.length), value, 0]
        rec?.push(d)

        if (apply(el, d)) return rec?.length && record(rec, mel), undefined
        // the directive just ran and may have dropped a plain attribute before this place (:hidden taking a static
        // `hidden` off), which shifts the live list under the index: look again from the start, where only plain ones lie
        i = 0
      } else i++
    }
    if (rec?.length) record(rec, mel)

    // custom elements own their children — don't descend
    if (el !== root && isCE(el)) return

    // :if and :each replace element with text node, which tweaks .children length, but .childNodes length persists
    // real DOM: firstChild/nextSibling avoids array copy; frag.childNodes is already snapshot array
    if (el.firstChild !== undefined) {
      // master is never mutated structurally, so its pointers stay aligned with pre-captured clone pointers
      let child = el.firstChild, mchild = mel?.firstChild, next, idx = 0
      while (child) (
        next = child.nextSibling,
        child.nodeType == 1 && (path?.push(idx), add(child, mchild), path?.pop()),
        mchild &&= mchild.nextSibling, child = next, idx++
      )
    }
    else for (let child of el.childNodes) child.nodeType == 1 && add(child)
  })

  // compile per-directive binders once per master: replay activates them directly,
  // skipping the name-parse / registry-dispatch chain per row
  const record = path && ((rec, mel) => {
    if (bind) for (let d of rec) d[3] = bind(mel, d[1], d[2]) || 0
    prog.push({ p: path.slice(), d: rec })
  })

  // replay master's flat program — no attribute scans (clones come from the stripped master),
  // no childNodes walks, dir-less elements never visited; scratch nodes array reused across rows
  const replay = prog => {
    let m = prog.length, nodes = prog.s ||= Array(m), node = el, w, d, e, i, j
    // resolve all nodes upfront: applying a directive may move nodes (:portal) and shift later paths
    for (e = 0; e < m; e++) {
      w = prog[e].w
      for (i = w[0]; i > 0; i--) node = node.parentNode
      for (i = w[1]; i > 0; i--) node = node.nextSibling
      for (j = 2; j < w.length; j++) { node = node.firstChild; for (i = w[j]; i > 0; i--) node = node.nextSibling }
      nodes[e] = node
    }
    for (e = 0; e < m; e++) {
      d = prog[e].d, node = nodes[e]
      for (i = 0; i < d.length; i++) {
        if (apply(node, d[i])) {
          // stop: skip this element's recorded descendants (subsprae owns them)
          while (e + 1 < m && inside(prog[e].p, prog[e + 1].p)) e++
          break
        }
      }
    }
  }

  if (prog !== undefined) replay(prog)
  else {
    if (path) prog = master[_prog] = []
    add(el, master)
    if (path) compileWalk(prog)
    path = null // MO-added nodes reuse `add` later — no recording for those
  }

  currentDir = currentEl = null;

  // if element was spraed by inline :with/:if/:each/etc instruction (meaning it has state placeholder) - skip, otherwise save _state
  // CE roots: don't claim _state — CE manages its own via connectedCallback (parent processes attrs, CE processes children)
  if (el[_state] === undefined && !isCE(root)) el[_state] = state

  // console.groupEnd()

  return state;
}

/** Package version (injected by bundler) */
sprae.version = typeof __VERSION__ !== 'undefined' ? __VERSION__ : 'dev'


// directive initializer
/** @type {(el: Element, name: string, expr: string, state: Object) => () => (() => void) | void} */
export let dir

// optional directive pre-binder: (masterEl, name, expr) => (el, state) => off — compiled once per
// clone-master directive, activated per row without re-parsing the name or consulting the registry
/** @type {(mel: Element, name: string, expr: string) => ((el: Element, state: Object) => (() => void) | void) | 0} */
export let bind

/**
 * Compiles an expression string into an evaluator function.
 * @type {(expr: string) => (state: Object) => any}
 */
export let compile

/**
 * Parses an expression into an evaluator function, caching the result for reuse.
 *
 * @param {string} expr - The expression to parse and compile into a function.
 * @returns {(state: Object, cb?: (value: any) => any) => any} The compiled evaluator function for the expression.
 */
export const parse = (expr) => {
  let fn = cache[expr] || cache[expr = expr.trim()]
  if (fn) return fn

  // static time errors
  try {
    fn = compile(expr || 'undefined')
    // Object.defineProperty(fn, "name", { value: `∴ ${expr}` })
  } catch (e) { err(e, expr) }

  // run time errors
  return cache[expr] = function (state, cb, _out) {
    try {
      let result = fn?.call(this, state)
      // if cb is given (to handle async/await exprs, usually directive update) - call it with result and return a cleanup function
      if (cb) return result?.then
        ? (result.then(v => _out = cb(v)).catch(e => err(e, expr, this)), () => typeof _out === 'function' && _out())
        : cb(result)
      else return result
    } catch (e) {
      err(e, expr, this)
    }
  }
}
const cache = {};


/**
 * @typedef {Object} SpraeConfig
 * @property {(expr: string) => (state: Object) => any} [compile] - Custom expression compiler
 * @property {string} [prefix] - Directive prefix (default: ':')
 * @property {<T>(value: T) => Signal<T>} [signal] - Signal factory
 * @property {(fn: () => void | (() => void)) => () => void} [effect] - Effect factory
 * @property {<T>(fn: () => T) => Signal<T>} [computed] - Computed factory
 * @property {<T>(fn: () => T) => T} [batch] - Batch function
 * @property {<T>(fn: () => T) => T} [untracked] - Untracked function
 * @property {(el: Element, name: string, expr: string, state: Object) => () => (() => void) | void} [dir] - Directive initializer
 * @property {(mel: Element, name: string, expr: string) => ((el: Element, state: Object) => (() => void) | void) | 0} [bind] - Directive pre-binder for clone masters
 */

/**
 * Configure sprae with custom signals, compiler, or prefix.
 * @param {SpraeConfig} config - Configuration options
 * @returns {void}
 */
export const use = (config) => (
  config.compile && (compile = config.compile),
  config.prefix && (prefix = config.prefix),
  config.signal && (signal = config.signal),
  config.effect && (effect = config.effect),
  config.computed && (computed = config.computed),
  config.batch && (batch = config.batch),
  config.untracked && (untracked = config.untracked),
  config.dir && (dir = config.dir),
  config.bind && (bind = config.bind)
)

/**
 * Applies modifiers to a function.
 * @param {Function & { target?: Element }} fn - Function to decorate
 * @param {string[]} mods - Modifier names with arguments (e.g., ['throttle-500', 'prevent'])
 * @returns {Function} Decorated function
 */
export const decorate = (fn, mods) => {
  while (mods.length) {
    let [name, ...params] = mods.pop().split('-'), mod = modifier[name], wrapFn
    if (mod) {
      if ((wrapFn = mod(fn, ...params)) !== fn) {
        for (let k in fn) wrapFn[k] ??= fn[k];
        fn = wrapFn
      }
    }
  }
  return fn
}


/** MutationObserver reference, set by sprae.start() */
export let mo = null
/** Pauses MO during DOM mutations to prevent disposing managed elements */
export const mutate = (fn) => { mo?.disconnect(); fn(); mo?.observe(mo._root, { childList: true, subtree: true }) }

/**
 * Auto-initializes sprae on dynamically added elements.
 * Uses MutationObserver to detect new DOM nodes and apply directives.
 *
 * @param {Element} [root=document.body] - Root element to observe
 * @param {Object} [values] - Initial state values
 * @returns {Object} The reactive state object
 *
 * @example
 * ```js
 * // Auto-init on page load
 * sprae.start(document.body, { count: 0 })
 * ```
 */
export const start = (root = document.body, values) => {
  const state = store(values)
  sprae(root, state);
  mo = new MutationObserver(mutations => {
    for (const m of mutations) {
      for (const el of m.addedNodes) {
        // el can be spraed or removed by subsprae (like within :each/:if)
        if (el.nodeType === 1 && el[_state] === undefined && root.contains(el)) {
          // even if element has no spraeable attrs, some of its children can have
          root[_add](el)
        }
      }
      for (const el of m.removedNodes) {
        // Only dispose if element is truly removed from document
        if (el.nodeType === 1 && !root.contains(el)) el[_dispose]?.()
      }
    }
  });
  mo._root = root
  mo.observe(root, { childList: true, subtree: true });
  return state
}

/**
 * @typedef {Object} FragmentLike
 * @property {Document} ownerDocument - The owner document
 * @property {Node[]} childNodes - Child nodes of the fragment
 * @property {DocumentFragment} content - The document fragment content
 * @property {() => void} remove - Remove the fragment from DOM
 * @property {(el: Node) => void} replaceWith - Replace the fragment with an element
 * @property {Attr[]} attributes - Attributes from the original template
 * @property {(name: string) => void} removeAttribute - Remove an attribute
 */

/**
 * Creates a fragment holder from a template element with minimal API surface.
 * @param {HTMLTemplateElement | FragmentLike} tpl - Template element or existing fragment
 * @returns {FragmentLike} Fragment-like object
 */
export const frag = (tpl) => {
  if (!tpl.nodeType) return tpl // existing tpl

  let doc = tpl.ownerDocument,
    content = tpl.content.cloneNode(true), // document fragment holder of content
    attributes = [...tpl.attributes],
    ref = doc.createTextNode(''),
    // ensure at least one node
    childNodes = (content.append(ref), [...content.childNodes])

  return {
    ownerDocument: doc,
    childNodes,
    content,
    remove: () => content.append(...childNodes),
    replaceWith(el) {
      if (el === ref) return
      ref.before(el)
      content.append(...childNodes)
    },
    attributes,
    removeAttribute(name) { attributes.splice(attributes.findIndex(a => a.name === name), 1) },
    // plain object misses Element.prototype — carry the lifecycle protocol along
    ...elProto,
  }
}

/**
 * Converts camelCase to kebab-case.
 * @param {string} str - String to convert
 * @returns {string} Kebab-case string
 */
export const dashcase = (str) => str.replace(/[A-Z\u00C0-\u00D6\u00D8-\u00DE]/g, (match, i) => (i ? '-' : '') + match.toLowerCase());

/**
 * Sets or removes an attribute on an element.
 * @param {Element} el - Target element
 * @param {string} name - Attribute name
 * @param {string | boolean | null | undefined} v - Attribute value (null/false removes, true sets empty)
 * @returns {void}
 */
const camelcase = (str) => str.replace(/-([a-z])/g, (_, c) => c.toUpperCase());

export const attr = (el, name, v) => (v == null || v === false) ? el.removeAttribute(name) :
  isCE(el) ? (el[camelcase(name)] = v) :
  el.setAttribute(name, v === true ? "" : v);

/**
 * Converts class input to className string (like clsx/classnames).
 * @param {string | string[] | Record<string, boolean> | null | undefined} c - Class input
 * @returns {string} Space-separated class string
 */
export const clsx = (c) => !c ? '' : typeof c === 'string' ? c : (
  Array.isArray(c) ? c.map(clsx) :
    Object.entries(c).reduce((s, [k, v]) => (v && s.push(k), s), [])
).join(' ')

/**
 * Throttles a function to run at most once per tick (or custom scheduler).
 * Fires on leading edge, then on trailing edge if called during throttle.
 * @template {Function} T
 * @param {T} fn - Function to throttle
 * @param {number|Function} [ms] - Delay in ms or scheduler function (default: microtask)
 * @returns {T} Throttled function
 */
/** Makes a scheduler from ms delay, custom scheduler fn, or default microtask */
const sched = (ms) => typeof ms === 'function' ? ms : ms ? (fn) => setTimeout(fn, ms) : queueMicrotask

export const throttle = (fn, ms) => {
  let _planned = 0, _depth = 0, arg, schedule = sched(ms);
  const throttled = (e) => {
    arg = e
    if (!_planned++) fn(arg), schedule(() => {
      let dirty = _planned > 1
      _planned = 0
      if (dirty) {
        if (++_depth > 50) { _depth = 0; console.error('∴ Reactive loop detected'); return }
        throttled(arg)
      } else _depth = 0
    });
  }
  return throttled;
}

/**
 * Debounces a function to run after a delay since the last call.
 * @template {Function} T
 * @param {T} fn - Function to debounce
 * @param {number|Function} [ms] - Delay in ms or scheduler function (default: microtask)
 * @param {boolean} [immediate=false] - Fire on leading edge instead of trailing
 * @returns {T} Debounced function
 */
export const debounce = (fn, ms, immediate) => {
  let schedule = sched(ms);
  return immediate
    ? ((_blocked) => (arg) => !_blocked && (fn(arg), _blocked = 1, schedule(() => _blocked = 0)))()
    : ((_count = 0) => (arg, _c = ++_count) => schedule(() => _c == _count && fn(arg)))()
}

export * from './store.js';

export default sprae
