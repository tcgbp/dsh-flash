// dsh-flash — HOST half of a dock feature plugin.
//
// This plugin is primarily client-side: the dock workbench runs in the
// browser and all UI interaction happens through ctx.workbench. The host
// half therefore only needs minimal plumbing.
//
// Host-side responsibilities:
// - Registers the 'dsh-flash' settings namespace so the client can
//   persist panel preferences (order, active skin, trigger position, etc.)
//   and alert thresholds via ctx.remote.settings.
// - Exposes HTTP routes for the client to query host-side alert queue,
//   profile inventory, the live plugin switch, and a health heartbeat.
//
// (The system proxy subsystem has been extracted into the `dsh-flash-proxy`
// plugin — proxy mode, NO_PROXY policy, testUrl, connection diagnostics,
// and the five `dsh-flash-proxy:*` QuickControl switches now live there.)
//
// This half is ESM (`"type": "module"`, and DSH's own entry is ESM too), so
// `require` does not exist here. Everything that used to be a lazy `require()`
// in a try/catch now imports statically.
import type { Context } from '@deepseek-ai/cordis'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type {} from '@deepseek-ai/dsh-settings'

import { execFileSync } from 'node:child_process'
import { platform, homedir } from 'node:os'
import { existsSync, readdirSync } from 'node:fs'
import { readFile, stat, writeFile, rename, unlink } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { format as utilFormat } from 'node:util'
import { fileURLToPath } from 'node:url'
import type { Volatile } from '@deepseek-ai/cordis'
// Default export only (`export default Schema`); there is no named `Schema`.
import Schema from '@deepseek-ai/schemastery'
// Static, per Critical Rule 11: this half is ESM, so a `require('yaml')` here
// would be a ReferenceError — and one swallowed by a try/catch would leave the
// patch validator never importing, exactly how the old `dock-flash` namespace
// stopped registering. `yaml` is declared in `package.json` dependencies.
import { parse as yamlParse } from 'yaml'

export const name = 'dsh-flash'

// No host-side service dependencies; all services are injected lazily.
export const inject: string[] = []

/** Resolved volatile config — each field is a live reference read with .get(). */
export interface FlashConfig {
  /**
   * The panel's group and switch order, as the client persists it.
   *
   * A user preference, not a browser preference: it survives a different
   * browser, a cleared cache and a second machine, because it lives in
   * settings.yaml rather than in localStorage. Shape mirrors
   * the client's `dsh-flash:panel-order` value exactly — `builtin` and `ext`
   * hold group keys, `switches` maps a scope-qualified group key to its unit
   * keys.
   */
  panelOrder: Volatile<PanelOrder>
  /** Selected skin id, or '' for none. */
  activeSkin: Volatile<string>
  /** ⚡ trigger slot for standalone mode; validated against the client's list. */
  triggerPosition: Volatile<string>
  /**
   * Where the draggable overlay trigger sits, as an OFFSET from the
   * conversation viewport's top-right corner rather than absolute screen
   * coordinates — so opening the right sidebar, dragging the sash or resizing
   * the window carries the button along with the corner instead of leaving it
   * behind. Both components measure inward, so a larger value moves it further
   * from that corner.
   *
   * Only meaningful while `triggerPosition` names the overlay entry, but never
   * cleared when it does not: switching away and back must not lose the place
   * the user chose.
   */
  triggerOverlayOffset: Volatile<TriggerOverlayOffset>
  /**
   * Absolute screen position of the `viewport.free` trigger, written only when
   * the user drags the button. Intentional ABSENCE (undefined) when nothing
   * was ever saved: the client then falls through to its own computed default
   * — the current window's top-right corner, 8px in — which no static host
   * value could reproduce, because it depends on the window width. So this
   * field is deliberately declared volatile WITHOUT a default: an unwritten
   * namespace must not force a fixed coordinate that unseats the intended
   * top-right placement on every fresh load.
   */
  triggerFreeOffset: Volatile<TriggerFreeOffset | undefined>
  /**
   * Edge length of the standalone trigger button, in px.
   *
   * Client-owned, like the three preferences above: the host stores it and
   * never interprets it, because the legal RANGE is the client's — it depends
   * on which trigger position is selected (a slot button must fit the input
   * row, the draggable overlay may be larger). Pinning it to a min/max here
   * would make a stored preference un-writable the moment the client's range
   * changes, which is the 1.1.0 lesson this namespace already records for
   * `activeSkin` and `triggerPosition`.
   */
  triggerSize: Volatile<number>
  /**
   * Stacking level for the standalone trigger button and its floating panel.
   *
   * Client-owned and deliberately just a number: the SENSIBLE range is a
   * property of the host UI it sits among, not of this plugin, so the client
   * offers presets and the host neither clamps nor interprets. See
   * `DEFAULT_TRIGGER_LAYER` in the client for why the default is not the
   * 9999x this used to hardcode.
   *
   * Only the standalone pair is affected. The workbench panel's own
   * `z-index: 10` is bounded on purpose (below dock-base's floating layer), and
   * raising it from here would invert dock-base's precedence.
   */
  triggerLayer: Volatile<number>
  /**
   * Opacity of the draggable overlay trigger at rest (1 = fully solid).
   *
   * The overlay floats over the conversation rather than in a toolbar, so it
   * starts faint and goes solid on approach; this is how faint. Stored rather
   * than fixed because how much it competes with the text behind it is a
   * reading preference.
   */
  overlayOpacity: Volatile<number>

  // ── Host-pushed alert queue (fixed) ──────────────────────────────────────
  // The queue's capacity and retention were user settings once; they are now
  // fixed constants, so this namespace owns no alert settings at all. See
  // DEFAULT_HOST_ALERT_QUEUE_CAP / DEFAULT_HOST_ALERT_MAX_AGE.
}

/** Offset of the draggable overlay trigger from the conversation's top-right corner. */
export interface TriggerOverlayOffset {
  dx: number
  dy: number
}

/** Absolute screen position of the `viewport.free` trigger, as the client drags it. */
export interface TriggerFreeOffset {
  x: number
  y: number
}

/** Ordered keys the client reorders groups and switches with. */
export interface PanelOrder {
  builtin: string[]
  ext: string[]
  switches: Record<string, string[]>
  /**
   * Unit keys the user has hidden, per scope-qualified group key — the same
   * addressing as `switches`, because a hidden thing is still an ORDERED thing
   * that merely is not drawn.
   *
   * Kept separate from the order on purpose: the two are independent user
   * intents, so the reorder reset must not restore visibility and the
   * visibility reset must not restore order. An empty list is the default, so
   * a newly installed plugin is visible without any action.
   */
  hidden: Record<string, string[]>
}

/** A cluster folded state is deliberately *not* here: it is a session toggle. */
const DEFAULT_PANEL_ORDER: PanelOrder = { builtin: [], ext: [], switches: {}, hidden: {} }
const DEFAULT_ACTIVE_SKIN = ''
const DEFAULT_TRIGGER_POSITION = 'input.right'
/** Matches the client's OVERLAY_EDGE: 8px inside the conversation's corner. */
const DEFAULT_TRIGGER_OVERLAY_OFFSET: TriggerOverlayOffset = { dx: 8, dy: 8 }
/**
 * Matches the client's TRIGGER_SIZE_MIN — which is also its default and the
 * size every release up to 1.3.x shipped. The minimum and the default being the
 * same number is deliberate: the control can only make the button LARGER, so an
 * upgrade changes nothing until the user asks, and there is no way to shrink
 * the entry point down to something hard to hit.
 */
const DEFAULT_TRIGGER_SIZE = 24
/**
 * Matches the client's DEFAULT_TRIGGER_LAYER.
 *
 * The client used to hardcode 99997-99999 for the standalone button and panel.
 * Measured against DSH's own client bundles, the HIGHEST z-index DSH uses
 * anywhere is 1100 (`dsh-client-ui-chat`, `dsh-client-ui-model-selection`), with
 * settings and attachment popovers at 1000 — so those values sat ~90x above the
 * host UI and covered every popover in it. 1150 clears DSH's ceiling while
 * staying in the same order of magnitude, which is the whole point.
 */
const DEFAULT_TRIGGER_LAYER = 1150
/** Matches the client's DEFAULT_OVERLAY_OPACITY — what 0.55 always was. */
const DEFAULT_OVERLAY_OPACITY = 0.55

// ── Alert threshold defaults ──────────────────────────────────────────────
// Per-monitor thresholds (memory/GC and context) have been extracted to their
// companion plugins — dsh-flash-mem-mon and dsh-flash-ctx-mon.

/** Host alert queue capacity (max entries). */
const DEFAULT_HOST_ALERT_QUEUE_CAP = 50
/** Host alert maximum retention time (hours). */
const DEFAULT_HOST_ALERT_MAX_AGE = 24

// ── ns migration: dock-flash → dsh-flash ─────────────────────────────────
// The plugin id (= the settings namespace the client writes through
// `settings.update(ns, …)`) is being renamed from `dock-flash` to `dsh-flash`
// to match the package name. Existing user preferences already live in
// settings.yaml under the OLD `dock-flash` namespace; MIGRATE_FIELDS is the
// field-by-field plan for copying them into the new namespace so no panel
// config is lost. Each entry names the Config field and a predicate for "this
// value is still the default", which the migration reads BOTH directions on:
// a field is copied only when the OLD ns holds a non-default value AND the NEW
// ns still reads as default/absent.

/** A `panelOrder` value that matches DEFAULT_PANEL_ORDER (all empty). */
function isDefaultPanelOrder(v: unknown): boolean {
  if (!v || typeof v !== 'object') {
    // Absent / null reads as "never touched" — treated as default.
    return true
  }
  const o = v as { builtin?: unknown; ext?: unknown; switches?: unknown; hidden?: unknown }
  const e = (a: unknown) => Array.isArray(a) && a.length === 0
  const oEm = (a: unknown) => !a || (typeof a === 'object' && Object.keys(a as object).length === 0)
  return e(o.builtin) && e(o.ext) && oEm(o.switches) && oEm(o.hidden)
}

/** A `triggerOverlayOffset` value that matches DEFAULT_TRIGGER_OVERLAY_OFFSET. */
function isDefaultOverlayOffset(v: unknown): boolean {
  if (!v || typeof v !== 'object') return true
  const o = v as { dx?: unknown; dy?: unknown }
  return o.dx === DEFAULT_TRIGGER_OVERLAY_OFFSET.dx && o.dy === DEFAULT_TRIGGER_OVERLAY_OFFSET.dy
}

const MIGRATE_FIELDS: ReadonlyArray<{ key: string; isDefault(v: unknown): boolean }> = [
  { key: 'panelOrder', isDefault: isDefaultPanelOrder },
  { key: 'activeSkin', isDefault: (v) => v == null || v === DEFAULT_ACTIVE_SKIN },
  { key: 'triggerPosition', isDefault: (v) => v == null || v === DEFAULT_TRIGGER_POSITION },
  { key: 'triggerOverlayOffset', isDefault: isDefaultOverlayOffset },
  { key: 'triggerSize', isDefault: (v) => v == null || v === DEFAULT_TRIGGER_SIZE },
  { key: 'triggerLayer', isDefault: (v) => v == null || v === DEFAULT_TRIGGER_LAYER },
  { key: 'overlayOpacity', isDefault: (v) => v == null || v === DEFAULT_OVERLAY_OPACITY },
  { key: 'compactPanel', isDefault: (v) => v == null || v === false },
]

/**
 * One-time, fail-open migration of persisted preferences from the legacy
 * `dock-flash` settings namespace to the new `dsh-flash` namespace (the
 * plugin id is being renamed to match the package name).
 *
 * Why this exists: prefs lived in settings.yaml under the OLD namespace; once
 * `name` flips to `dsh-flash`, the client reads and writes the NEW namespace,
 * so an untouched old section would be silently orphaned and the panel would
 * forget the user's layout, skin, trigger and alert preferences. This copies
 * them across so no config is lost.
 *
 * How it stays safe (a migration that breaks `apply()` is worse than none — a
 * synchronous throw ahead of any `.catch` would abort the rest of apply, and
 * the plugin would read as loaded with nothing on screen, Critical Rule 13):
 *   · FAIL-OPEN — every fallible step is guarded; any error is logged and the
 *     migration returns, leaving the old namespace intact for a later run.
 *   · IDEMPOTENT — a field is copied only while the NEW namespace still sits
 *     at a default AND the OLD namespace holds a non-default value. After a
 *     successful run each new field is no longer default, so a re-run copies
 *     nothing; a run that partially wrote is corrected by the next one.
 *   · NON-CLOBBERING — the guard is asserted on BOTH sides (the "localStorage
 *     disagrees with the host" lesson): a later deliberate choice in the new
 *     namespace is never overwritten by an older value from the old one.
 *
 * Safe to call on every apply(); it no-ops once the migration has landed.
 */
async function migratePrefsFromDockFlash(
  settings: { describe(): Array<{ ns?: string; namespace?: string; value?: unknown; user?: unknown; revision?: unknown }>; update(ns: string, patch: Record<string, unknown>, rev?: unknown): unknown },
  log: (msg: string) => void,
): Promise<void> {
  // The namespace-string address is what matters, not which plugin registers
  // it: settings.describe() surfaces every persisted section of settings.yaml,
  // so the legacy `dock-flash` entry is still returned even though `name` is
  // now `dsh-flash`.
  let described: Array<{ ns?: string; namespace?: string; value?: unknown; user?: unknown; revision?: unknown }>
  try {
    described = settings.describe()
  } catch (e) {
    log(`[dsh-flash] ns migration: describe() failed (${String(e)}) — leaving legacy dock-flash prefs in place`)
    return
  }
  const oldEntry = described.find((d) => (d.ns ?? d.namespace) === 'dock-flash')
  const newEntry = described.find((d) => (d.ns ?? d.namespace) === 'dsh-flash')
  if (!oldEntry) return // nothing persisted under the old name: nothing to migrate

  const oldValue = ((oldEntry.user ?? oldEntry.value) ?? {}) as Record<string, unknown>
  const newValue = ((newEntry?.user ?? newEntry?.value) ?? {}) as Record<string, unknown>

  const patch: Record<string, unknown> = {}
  for (const { key, isDefault } of MIGRATE_FIELDS) {
    const had = Object.prototype.hasOwnProperty.call(oldValue, key)
    const oldField = oldValue[key]
    const newField = newValue[key]
    // Copy only when the OLD ns holds a real (non-default) value and the NEW
    // ns still reads as default/absent — never clobber a deliberate choice.
    if (had && oldField !== undefined && !isDefault(oldField) && isDefault(newField)) {
      patch[key] = oldField
    }
  }

  const keys = Object.keys(patch)
  if (keys.length === 0) return

  try {
    const rev = newEntry && typeof newEntry.revision === 'number' ? newEntry.revision : undefined
    const result = settings.update('dsh-flash', patch, rev)
    // Never assume it returns a Promise (Critical Rule 13): await the resolved
    // value, but release the fiber even if it throws.
    await Promise.resolve(result)
    log(`[dsh-flash] ns migration: copied ${keys.join(', ')} from dock-flash → dsh-flash`)
  } catch (e) {
    // SETTINGS_CONFLICT means the revision moved under us — the new namespace
    // now has user input, which is a valid outcome; just log and stop.
    log(`[dsh-flash] ns migration: update failed (${String(e)}) — leaving legacy dock-flash prefs in place`)
  }
}

/**
 * `dict`'s arguments are (value, key) — value schema first, contrary to how
 * the call reads. Nested objects need `.default()` at every level: a
 * property whose schema resolves to `undefined` fails the whole thing with
 * `unsupported type "undefined"`, which surfaced while building this.
 */
const PanelOrderSchema = Schema.object({
  builtin: Schema.array(Schema.string()).default([]),
  ext: Schema.array(Schema.string()).default([]),
  switches: Schema.dict(
    Schema.array(Schema.string()),
    Schema.string(),
  ).default({}),
  hidden: Schema.dict(
    Schema.array(Schema.string()),
    Schema.string(),
  ).default({}),
}).default(DEFAULT_PANEL_ORDER)

/**
 * The plugin's `Config` schema — the host's composition defaults, exported so
 * the Cordis loader publishes it as `runtime.Config`.
 *
 * This is not a cosmetic nicety. dsh-settings resolves a namespace's editable
 * form from `entry.fiber.runtime.Config` (its `schema(entry)` reads exactly
 * that), so a plugin without an exported `Config` is NOT configurable by the
 * native configuration editor — and a client preference write through
 * `settings.update('dock-flash', …)` is refused with `No configurable plugin
 * entry "dock-flash"`.
 *
 * Every field is marked `.volatile()`: live-editable without plugin restart.
 * The settings configuration editor only shows volatile fields; ordinary
 * (non-volatile) config requires a Cordis configuration file edit and a
 * restart. Since all dock-flash settings are user preferences the client
 * writes through `ctx.remote.settings`, they must all be volatile.
 */
export const Config = Schema.object({
  // ── A · QuickControl panel / preference bridge ────────────────────────
  // Client-owned preferences. The host stores them and never interprets
  // them, so they are typed loosely on purpose: `activeSkin` names a skin
  // that may not be installed on this machine, and `triggerPosition` names
  // a slot the client validates against its own TRIGGER_POSITIONS list.
  // Pinning either to an enum here would make a stored preference
  // un-writable the moment the client's lists change.
  panelOrder: PanelOrderSchema.volatile(),
  activeSkin: Schema.string().default(DEFAULT_ACTIVE_SKIN).volatile(),
  triggerPosition: Schema.string().default(DEFAULT_TRIGGER_POSITION).volatile(),
  // Every level of a nested object needs `.default()`, or the whole resolve
  // fails with `unsupported type "undefined"` — both the object and each
  // number, which is the trap that cost a round in 1.1.0.
  triggerOverlayOffset: Schema.object({
    dx: Schema.number().default(DEFAULT_TRIGGER_OVERLAY_OFFSET.dx),
    dy: Schema.number().default(DEFAULT_TRIGGER_OVERLAY_OFFSET.dy),
  }).default(DEFAULT_TRIGGER_OVERLAY_OFFSET).volatile(),
  // The viewport.free position is absolute-screen coordinates that only exist
  // once the user drags the button. Deliberately volatile with NO object-level
  // `.default()`: the client computes the live default (current window's
  // top-right corner, 8px in) itself, and a static host default would be
  // adopted on every fresh load, unseating that placement. Each number still
  // carries a default so the nested-object resolve does not fail with
  // `unsupported type "undefined"` (the 1.1.0 trap recorded above); an
  // unwritten field resolves to undefined, which the client reads as "nothing
  // stored" and falls through past.
  triggerFreeOffset: Schema.object({
    x: Schema.number().default(0),
    y: Schema.number().default(0),
  }).volatile(),
  // No min/max on purpose — see the field's comment: the range belongs to
  // the client, and it moves with the selected trigger position.
  triggerSize: Schema.number().default(DEFAULT_TRIGGER_SIZE).volatile(),
  // Both are client-owned presets the host never interprets: the sensible
  // range depends on the host UI they sit among, and clamping them here
  // would make a stored value un-writable the moment the client's preset
  // list changes (the 1.1.0 lesson this namespace already records).
  triggerLayer: Schema.number().default(DEFAULT_TRIGGER_LAYER).volatile(),
  overlayOpacity: Schema.number().default(DEFAULT_OVERLAY_OPACITY).volatile(),
  // The standalone panel's header button shows a narrower, chrome-free panel: icons and the
  // controls themselves, nothing to read and nothing to reorder. A preference rather than a
  // per-session state because it is a way of working, and that button is its switch.
  compactPanel: Schema.boolean().default(false).volatile(),

  // ── D · System alerts ────────────────────────────────────────────────
  // Per-monitor thresholds are extracted to companion plugins
  // (dsh-flash-ctx-mon / dsh-flash-mem-mon), and the host alert queue's
  // capacity/retention are now fixed constants — this namespace owns no
  // alert settings.

  // ── E · Patch document editor (QuickControl "edit patch document") ─────
  // The editor's save-time validation lives in validatePatchText(); orphan
  // detection (a `name:` referencing a plugin not installed in this profile)
  // needs no switch — it is always-on and non-blocking. No host prefs here.
})

/**
 * The ctx service DSH publishes with the launch-environment snapshot it
 * resolved at boot time. That snapshot merges three layers
 * (`process` | `project-env` | `user-env`); `readLaunchEnv` reads it to find
 * DSH_PROFILE_DIR / DSH_HOME / DSH_PROFILE for profile detection.
 */
const LAUNCH_ENVIRONMENT_SERVICE = 'launchEnvironment'

/** The one thing profile/launch-environment resolution needs from an environment. */
interface EnvLookup {
  get(name: string): { readonly value: string } | undefined
}

/**
 * The ctx service DSH's profile launcher publishes with the facts of the profile
 * it booted: `{ name, dir, patchPath, installAnchor, startedBundles, cwd, home }`
 * (`@deepseek-ai/dsh-app-boot` → `ProfileContext`). It is provided from the boot
 * callback in `dsh`'s `runProfile()` *before* any profile plugin is mounted, so a
 * host plugin sees it during `apply()` — DSH's own `dsh-app-boot`,
 * `dsh-shell-env`, `dsh-plugin-manager`, `dsh-settings` and `dsh-config-editor`
 * all read it. DSH Desktop ships the identical `runProfile()` and provides the
 * same service, so this is the one profile signal correct in BOTH environments.
 *
 * `dsh-shell-env` builds `DSH_PROFILE` / `DSH_PROFILE_DIR` from this context per
 * shell execution — which is why those variables reach a model shell call and
 * never this process, and why they cannot be used to find the profile from here.
 */
const PROFILE_CONTEXT_SERVICE = 'profileContext'

/** Send a JSON response with no-store cache control. */
function sendJson(res: ServerResponse, status: number, payload: any) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(payload))
}

/**
 * Read an optional JSON request body, bounded so a client cannot feed the
 * host an unbounded buffer. Returns null for an empty, oversized, or
 * unparseable body — callers treat that as "no override supplied".
 */
async function readJsonBody(req: IncomingMessage, limit = 4096): Promise<any> {
  try {
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of req as any) {
      size += (chunk as Buffer).length
      if (size > limit) return null
      chunks.push(chunk as Buffer)
    }
    if (chunks.length === 0) return null
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch (_) {
    return null
  }
}

// ───────────────────────────────────────────────────────────────────────────
// Memory trend collector — extracted to dsh-flash-mem-mon.
// ───────────────────────────────────────────────────────────────────────────

export function apply(ctx: Context, config: FlashConfig) {

  /**
   * The package names that mean "this plugin is installed in that profile". A
   * profile's `package.json` lists what was installed in it, so the profile
   * whose dependencies name us is the one we are running in — see
   * `readProfilePackages()`.
   *
   * TWO names, because the panel and its dock integration are two packages
   * after docs/refactor-plan-core-adapter-split.md: a user installs the ADAPTER
   * (`dock-flash`), which pulls the core in as an ordinary dependency, so the
   * profile's manifest may name `dock-flash` (the adapter) and NOT `dsh-flash`,
   * depending on which half is installed. Matching only our own package name
   * would decline to claim a profile we are plainly running in, and
   * `readProfilePackages()` would fall back to directory order — the measured
   * desktop/web bug the search order above exists to prevent. We deliberately
   * list BOTH names here, independent of `name` (which is the settings
   * namespace, now `dsh-flash`).
   */
  const PLUGIN_NAMES = ['dsh-flash', 'dock-flash']

  /**
   * DSH's own kernel namespace. Every core/engine runtime plugin ships under
   * `@deepseek-ai/dsh-*` and is provided BY THE ENGINE — the packages live under
   * the engine's npx-cache node_modules, not the profile's — so the profile's
   * `package.json` `dependencies` never lists them and `readProfilePackages()`
   * cannot see them. They load and run normally regardless. A patch row that
   * references one must NOT be treated as an orphan: the orphan check exists to
   * catch genuinely MISSING third-party packages, and these are never missing.
   * (A bogus official reference is extremely rare and, being engine-provided,
   * falls back to the same silent-skip-at-boot the warning describes anyway.)
   */
  const ENGINE_NAMESPACE = '@deepseek-ai/dsh-'

  // ── Host-side log buffer ─────────────────────────────────────────────
  // There is no host-side log surface on DSH Desktop: the host process's
  // console is not visible in the GUI, so this plugin's host half may do work
  // (patch writes, preference migration) the user can never see reported. This
  // in-memory ring buffer captures every line this plugin's host half emits
  // (the `[dsh-flash]` console), and the panel reads it back through
  // GET /plugins/dsh-flash/host-logs — the desktop user's only way to read its
  // host logs. Like the host alert queue it is in-memory (lost on restart),
  // capped, and never a file.
  const HOST_LOG_CAP = 400
  // One entry per emitted line; `level` mirrors the logger / console severity
  // ('error' | 'warn' | 'info' | 'debug'), `name` is the emitting logger's
  // scope (ours is 'dsh-flash', others appear when the exporter observes their
  // host log lines), `ts` is wall-clock ms, `text` is the single, newline-free
  // rendered line.
  const hostLogs: { ts: number; level: string; name: string; text: string }[] = []

  /** Fold CR/LF so a record never splits into two rows. */
  function _foldNewlines(s: string): string {
    return String(s).replace(/[\r\n]+/g, ' ')
  }

  /**
   * True for host-log lines that carry no diagnostic value and are deliberately
   * dropped from the panel buffer. DSH's own patch composer (`applyEntryPatches`)
   * warns `patch: entry "<id>" not found` whenever a patch row names an entry the
   * profile's inventory does not manage — which happens for legitimate, optional
   * ids such as a plugin-provided `ide-git`. That warn is noise on every boot, so
   * this catches the rendered line and keeps it out of the surface.
   */
  const _PATCH_ENTRY_NOT_FOUND = /^patch: entry\s+["']?[^"'\n]*["']?\s+not\s+found\b/

  /**
   * True for the dormant product-analytics telemetry client reporting as
   * `pending`. DSH's own module loader (`dsh-app-boot`) warns
   * `(…) : pending (waiting for service: <name>)` on every load for any plugin
   * whose inject names a service the profile does not provide. For
   * `product-analytics` the missing `productTelemetry` service is simply absent
   * from this profile — the optional client sits idle and reports nothing — so
   * the line is noise on every boot, like the patch warn above, and is kept out
   * of the surface. Other plugins with genuinely required services still show.
   */
  const _PENDING_PRODUCT_TELEMETRY = /\bpending\b[\s\S]*?\bwaiting\s+for\s+service\s*:?\s*productTelemetry\b/i

  /**
   * Append one rendered line to the in-memory host-log buffer. Pure capture —
   * the real console/`ctx.logger` emit stays exactly where it is (or, for the
   * exporter path, already happened), so this only adds a surface, never
   * re-routes or re-formats any real logger. `name` is the logger scope that
   * produced the line; default to this plugin's own.
   */
  function _captureHostLog(
    level: 'error' | 'warn' | 'info' | 'debug', text: string, name = 'dsh-flash',
  ): void {
    const folded = _foldNewlines(text)
    if (_PATCH_ENTRY_NOT_FOUND.test(folded)) return
    if (_PENDING_PRODUCT_TELEMETRY.test(folded)) return
    hostLogs.push({ ts: Date.now(), level, name, text: folded })
    if (hostLogs.length > HOST_LOG_CAP) hostLogs.splice(0, hostLogs.length - HOST_LOG_CAP)
  }

  // ── Host-wide logger export (the "all host logs" surface) ───────────────
  // Instead of only the explicit `_captureHostLog` points above, register a
  // cordis log exporter that observes EVERY record any plugin routes through
  // `ctx.logger` in this host process, feeding the SAME panel buffer. This is
  // observation only — a logger sink is never replaced, so host logging is
  // unchanged and this stays fail-open. Two cordis caveats drive the shape:
  //   * the built-in buffer exporter drops warn/debug (its exporters fall back
  //     to each logger's default level of info), so a seeded pre-mount history
  //     can only ever contain error+info; asking for `default: 3` (all levels)
  //     is what lets the exporter itself see warn/debug live.
  //   * cordis's exporter() disposer deletes the most recently registered
  //     exporter rather than its own, so a stale copy may survive a reload and
  //     would otherwise detach a sibling sink; the `active` flag makes a stale
  //     copy go inert instead. The disposer is therefore NOT invoked on teardown.
  let _hostLogActive = true
  let _lastHostLogSn = -1

  /** Render a cordis log record the way it reads as a single host line. */
  function _renderCordisLog(m: { args?: unknown[] }): string {
    try {
      const args = Array.isArray(m.args) ? [...m.args] : []
      // Cordis templates use %C and %c, which util.format leaves literal; map both.
      if (typeof args[0] === 'string') args[0] = args[0].replace(/%([Cc])/g, '%s')
      return _foldNewlines(utilFormat(...args))
    } catch {
      try { return _foldNewlines(String(m.args?.[0])) } catch { return '[unprintable]' }
    }
  }

  try {
    // Best effort: seed pre-mount history from the built-in buffer. Inside a
    // plugin fiber ctx.logger is a per-plugin Logger instance; the service
    // (which owns the buffer) is reachable as .service — try both.
    const buffer = ctx.logger.buffer ?? (ctx.logger as { service?: { buffer?: unknown } }).service?.buffer
    if (Array.isArray(buffer)) {
      for (const m of [...buffer].sort((a: { sn: number }, b: { sn: number }) => a.sn - b.sn)) {
        if (m && typeof m === 'object' && (m as { sn?: number }).sn !== undefined) {
          const rec = (m as { sn: number; name?: string; type?: string; args?: unknown[] })
          if (rec.sn > _lastHostLogSn) {
            _lastHostLogSn = rec.sn
            _captureHostLog(rec.type === 'error' ? 'error' : rec.type === 'warn' ? 'warn' : rec.type === 'debug' ? 'debug' : 'info',
              _renderCordisLog(rec), rec.name ?? 'dsh-flash')
          }
        }
      }
    }
  } catch { /* no buffer — start empty */ }

  ctx.effect(() => {
    // process.stderr fails asynchronously ('error' event, not a throw) when the
    // pipe closes, e.g. a dying tee; without a listener that kills the host.
    const swallow = (): void => {}
    process.stderr.on('error', swallow)
    return () => {
      _hostLogActive = false
      process.stderr.off('error', swallow)
    }
  }, 'dsh-flash: host log lifecycle')

  ctx.logger.exporter({
    levels: { default: 3 },
    export: (m: { sn?: number; name?: string; type?: string; args?: unknown[] }): void => {
      try {
        if (!_hostLogActive) return
        if (m.sn === undefined || m.sn <= _lastHostLogSn) return
        _lastHostLogSn = m.sn
        _captureHostLog(
          m.type === 'error' ? 'error' : m.type === 'warn' ? 'warn' : m.type === 'debug' ? 'debug' : 'info',
          _renderCordisLog(m), m.name ?? 'dsh-flash',
        )
      } catch { /* a log sink must never throw */ }
    },
  })

  // ── Memory trend collector — extracted to dsh-flash-mem-mon ──────────

  /**
   * The profile's PATCH document — the `disabled:` row DSH's own plugin manager
   * writes, and the LIVE switch. `@deepseek-ai/dsh-plugin-manager`'s patch module
   * sets `disabled: !enabled` on the matching item and writes the file atomically;
   * the loader watches that document, which is why its `setPluginEnabled()` can
   * answer `applied` instead of `restart-required`.
   *
   * A plugin cannot reach that call on DSH Desktop: the client remote answers
   * `unknown-plugin` for EVERY id, because its inventory does not manage this
   * reserved profile (`listPlugins()` is empty there). That left the bundle layer
   * as the only lever — and that one shapes the NEXT boot only, which is exactly
   * why every handle-less-skin switch demanded a DSH restart. The HOST half needs
   * no remote: it has the profile directory and the filesystem.
   *
   * Edits are textual and targeted rather than a YAML round trip, so the rest of
   * the document keeps its formatting, ordering and comments.
   */
  const PATCH_FILENAME = 'cordis.patch.yml'

  /** Same-directory temp + rename, so a reader never sees a partial document. */
  async function writePatchDocument(
    file: string, dir: string, text: string,
  ): Promise<{ error?: string }> {
    const temp = join(dir, '.' + PATCH_FILENAME + '.dsh-flash-' + String(process.pid) + '.tmp')
    try {
      await writeFile(temp, text, { mode: 0o600 })
      await rename(temp, file)
      return {}
    } catch (error) {
      try { await unlink(temp) } catch (_) { /* nothing to clean up */ }
      return { error: String((error as Error).message || error) }
    }
  }

  /**
   * One log line for a patch edit that actually CHANGED the document: which file,
   * what changed, and when. This is the host's `[dsh-flash]` console, which is
   * where a DSH plugin's host half can report at all — there is no log surface in
   * the panel for it (the panel's `log` switches are client-side).
   *
   * A no-op call is deliberately NOT logged: an entry that reports "I wrote this"
   * when the document is byte-identical turns a change history into a click
   * history, and the two are read for different questions.
   *
   * The stamp is local time with its UTC offset (`…+08:00`), because the reader is
   * a person looking at a clock, and the ISO form is what makes a pasted line
   * unambiguous. Nothing here may carry a newline: a path — or a diff summary —
   * with an embedded line break would split one record into two.
   */
  function logPatchWrite(
    file: string, id: string, disabled: boolean, summary: string[],
  ): void {
    const at = new Date()
    const pad = (n: number, w = 2) => String(n).padStart(w, '0')
    const local = at.getFullYear() + '-' + pad(at.getMonth() + 1) + '-' + pad(at.getDate()) +
      ' ' + pad(at.getHours()) + ':' + pad(at.getMinutes()) + ':' + pad(at.getSeconds())
    const offsetMin = -at.getTimezoneOffset()
    const sign = offsetMin < 0 ? '-' : '+'
    const abs = Math.abs(offsetMin)
    const zone = sign + pad(Math.floor(abs / 60)) + ':' + pad(abs % 60)
    const oneLine = (v: string) => v.replace(/[\r\n]+/g, ' ')
    const head = '[dsh-flash] patch ' + at.toISOString() + ' (' + local + ' ' + zone + ') ' +
      (disabled ? 'disable' : 'enable') + ' entry=' + id + ' file=' + oneLine(file)
    console.log(head)
    for (const line of summary) {
      const body = '[dsh-flash] patch   ' + oneLine(line)
      console.log(body)
      _captureHostLog('info', body)
    }
    _captureHostLog('info', head)
  }

  /**
   * Depth ceiling for the config structural scan. The editor is built around
   * shallow rows; a map nested deeper than this is flagged rather than silently
   * rewritten by the deep-merge that re-serialises the patch, which would
   * flatten a shape the panel never advertises. 16 matches util.inspect's own
   * default, so nothing the console would already show is hidden from this
   * check.
   */
  const CONFIG_MAX_DEPTH = 16

  /**
   * Recursively scan a patch entry's `config` value for shapes the editor
   * cannot edit honestly or that a YAML round-trip would corrupt. Pushes
   * non-blocking `warning`s only — the config is preserved as-is, never
   * repaired. `path` is the `.a.b[3]` breadcrumb into the value, `active` the
   * set of objects on the current descent path (a repeat is a cycle), and
   * `entryLine` the pre-formatted entry label that prefixes every warning.
   */
  function scanConfigValue(
    value: unknown,
    path: string,
    depth: number,
    warnings: string[],
    active: Set<unknown>,
    entryLine: string,
  ): void {
    const isObject = typeof value === 'object' && value !== null
    if (value === undefined || value === null) {
      // A present-but-undefined slot cannot round-trip; null is a legal "clear".
      if (value === undefined) {
        warnings.push(entryLine + ': `config' + path + '` is undefined and cannot be stored.')
      }
      return
    }
    if (isObject) {
      // Cycle guard: the same object reappearing on the current descent means
      // the document cannot be serialised at all.
      if (active.has(value)) {
        warnings.push(entryLine + ': `config' + path + '` is self-referential (a cycle).')
        return
      }
      active.add(value)
    } else if (typeof value === 'function') {
      warnings.push(entryLine + ': `config' + path + '` is a function, not a storable value.')
      return
    } else if (typeof value === 'number' && !Number.isFinite(value)) {
      warnings.push(entryLine + ': `config' + path + '` is ' + String(value) + ', which YAML cannot store losslessly.')
      return
    }
    if (depth >= CONFIG_MAX_DEPTH) {
      warnings.push(entryLine + ': `config' + path + '` nests deeper than ' + CONFIG_MAX_DEPTH + ' levels.')
    } else if (Array.isArray(value)) {
      value.forEach((el, idx) =>
        scanConfigValue(el, path + '[' + idx + ']', depth + 1, warnings, active, entryLine),
      )
    } else if (isObject) {
      for (const k of Object.keys(value as Record<string, unknown>)) {
        scanConfigValue((value as Record<string, unknown>)[k], path + '.' + k, depth + 1, warnings, active, entryLine)
      }
    }
    if (isObject) active.delete(value)
  }

  /**
   * The validation the panel's "edit patch document" flush runs before a save is
   * allowed. It begins with real syntax-level YAML parsing (yaml@^2, the same
   * parser used everywhere else), then runs structural checks over the parsed
   * document and — when a profile manifest resolves — orphan detection against
   * the profile's INSTALLED set.
   *
   * The parse layer is BLOCKING — a YAML type error means the document could not
   * be read at all, so a save that produced one is refused (the error is
   * presented, nothing is written). Everything the structure checks report as a
   * hard `error` also blocks the save; `warning`s never do — they are "double
   * check this" markers (an empty result, an unmapped entry, an orphaned
   * plugin reference), not "this is broken".
   *
   * What the structural checks enforce, each once:
   *   - The document must parse to a top-level LIST (a patch document is a list
   *     of entries; a bare mapping would never load as one).
   *   - Every list element should be a mapping; anything else is a `warning`
   *     (a scalar comment-like row is suspicious but the loader is lenient).
   *   - An entry needs a string `id`; a missing/blank one is a `warning` (the
   *     loader skips such rows but it is almost never what the user meant).
   *   - NO duplicate ids — two rows claiming the same entry is how the Dream
   *     double-row defect started, and it is a hard `error`.
   *   - `disabled`, when present, must be the boolean true/false — a string
   *     "true" silently fails to switch, so it is a hard `error`.
   *   - Unknown fields outside the known patch-entry set are `warning`s, not
   *     errors: a newer loader may add fields this validated set does not know.
   *   - A patch entry that names a plugin not in the profile's INSTALLED set is
   *     an orphan: DSH silently skips it at boot, so it is flagged as a
   *     `warning` (non-blocking) before the save, when the set is resolvable.
   *
   * Returns `{ ok, errors, warnings }`; `ok` is `errors.length === 0`. The raw
   * error text from the parser is preserved verbatim so a malformed document
   * shows the line the user must fix.
   */
  function validatePatchText(text: string, installed?: string[]): {
    ok: boolean
    errors: string[]
    warnings: string[]
  } {
    // The profile's INSTALLED set (`dependencies` keys) is the authority for
    // orphan detection: a patch entry that names a plugin which is not on disk
    // is silently skipped by DSH at boot, so flagging it here before the save
    // is the one genuinely useful alert this editor can raise. Omitted when no
    // profile manifest could be resolved (host route passes it only then).
    const installedSet = installed ? new Set(installed) : null
    const errors: string[] = []
    const warnings: string[] = []
    let root: unknown
    try {
      root = yamlParse(text)
    } catch (e) {
      const msg = (e as Error).message || String(e)
      // yaml@^2 error messages already carry the offending line/column.
      errors.push('YAML parse error: ' + String(msg).replace(/\s+/g, ' ').trim())
      return { ok: false, errors, warnings }
    }
    // Empty document — patch badly broken, do not persist it.
    if (root === null || root === undefined) {
      errors.push('The patch document is empty.')
      return { ok: false, errors, warnings }
    }
    if (!Array.isArray(root)) {
      errors.push('The patch document must be a top-level list of entries.')
      return { ok: false, errors, warnings }
    }
    // Fields a patch entry may legitimately carry. Anything else is suspicious
    // enough to warn about, but never blocking.
    const KNOWN_FIELDS = new Set(['id', 'name', 'disabled', 'config', 'active', 'inject'])
    const seenIds = new Set<string>()
    root.forEach((entry: unknown, i: number) => {
      const line = 'entry #' + (i + 1)
      if (entry === null || entry === undefined) {
        // The user's document had a bare `-` (empty list item); lenient but worth a note.
        warnings.push(line + ': an empty list item — the loader will skip it.')
        return
      }
      if (typeof entry !== 'object' || Array.isArray(entry)) {
        warnings.push(line + ': not a mapping — patch entries should be `- id: …` mappings.')
        return
      }
      const map = entry as Record<string, unknown>
      const id = map.id
      if (typeof id !== 'string' || id.trim() === '') {
        warnings.push(line + ': missing a string `id`.')
        return
      }
      if (seenIds.has(id)) errors.push('Duplicate entry id "' + id + '" (' + line + ')')
      seenIds.add(id)
      if (map.disabled !== undefined && typeof map.disabled !== 'boolean') {
        errors.push(
          line + ' (' + id + '): `disabled` must be true or false, got ' +
          JSON.stringify(map.disabled),
        )
      }
      if (map.name !== undefined && typeof map.name !== 'string') {
        warnings.push(line + ' (' + id + '): `name` should be a string.')
      }
      if (installedSet && typeof map.name === 'string' && map.name.trim() !== '') {
        // An explicit `name:` is a package reference the loader will obey; when
        // the named package is not installed, DSH silently skips the entry at
        // boot. Surface it as a non-blocking warning so the edit is saved but
        // the user can see the config references something this profile lacks.
        //
        // Exception: the official kernel namespace `@deepseek-ai/dsh-*` is
        // ENGINE-provided and lives outside the profile's manifest, so
        // `installedSet` (built from the profile's `dependencies`) can never
        // contain it. Exempting it here is what keeps healthy core/engine
        // plugins — and the engine-inherited config that legitimately patches
        // them — from being misreported as orphans. Every non-official name
        // still hits the strict check below, so a genuinely missing
        // third-party package is still flagged.
        const isEngineName = map.name.startsWith(ENGINE_NAMESPACE)
        if (!isEngineName && !installedSet.has(map.name)) {
          warnings.push(
            line + ' (' + id + '): references plugin "' + map.name +
            '" which is not installed in this profile — it will be silently skipped at boot.',
          )
        }
      }
      if (map.config !== undefined && map.config !== null) {
        // Config must be a MAPPING for the editor to edit it row-by-row and for
        // the deep-merge that re-serialises it to preserve program config. A
        // scalar or array is flagged, never silently rewritten into one.
        const cfg: unknown = map.config
        if (typeof cfg !== 'object' || Array.isArray(cfg)) {
          warnings.push(line + ' (' + id + '): `config` should be a mapping (object) to edit safely.')
        }
        // Recursively find shapes that cannot round-trip through YAML — NaN /
        // ±Infinity, a cycle, or a structure nested past the editor's depth
        // ceiling — each as a non-blocking warning. The value itself is left
        // untouched.
        scanConfigValue(cfg, '', 0, warnings, new Set<unknown>(), line + ' (' + id + ')')
      }
      for (const key of Object.keys(map)) {
        if (KNOWN_FIELDS.has(key)) continue
        warnings.push(line + ' (' + id + '): unknown field "' + key + '".')
      }
    })
    if (root.length === 0) {
      warnings.push('The patch document has no entries — saving an empty list.')
    }
    return { ok: errors.length === 0, errors, warnings }
  }

  /**
   * The LOADER ENTRY ID for a package — which is what a patch row must key on, and it is
   * NOT the package name. MEASURED, and it cost the whole feature: the profile's patch
   * carried `- id: dream-skin / disabled: false` (written by DSH's OWN plugin page) beside
   * my `- id: dsh-dream-skin / name: dsh-dream-skin / disabled: true`, and Dream kept
   * running — two different entries, and only the first is the loaded plugin. The remote
   * answered `unknown-plugin` for the package name for exactly the same reason.
   *
   * The package's OWN patch layer declares the id it inserts, so read
   * `node_modules/<pkg>/cordis.patch.yml` and take the `- id:` of the row whose
   * `name:` is this package (the indent matters: a plugin CONFIG may carry a
   * nested `name:` too). Falls back to the package name, which is only right when
   * a plugin's entry id happens to equal it.
   */
  async function entryIdFor(dir: string, pkg: string): Promise<string> {
    try {
      // The package's OWN patch layer declares the entry id it inserts, and that is the id
      // DSH's own plugin page switches. MEASURED on `dsh-dream-skin`: its cordis.patch.yml
      // carries `- insert: [ - id: dream-skin / name: 'dsh-dream-skin' ]`, which is also why
      // the plugin detail lists TWO rows — the package/bundle row and this loader entry — and
      // why addressing the PACKAGE name switched nothing. The profile's own layer is only a
      // fallback: the composed graph does not even carry a row for such a plugin.
      const text = await readFile(join(dir, 'node_modules', pkg, 'cordis.patch.yml'), 'utf8')
      const lines = text.split(/\r?\n/)
      const unquote = (v: string) => v.trim().replace(/^['"]|['"]$/g, '')
      let id: string | null = null
      for (let i = 0; i < lines.length; i++) {
        const mi = /^\s*-?\s*id:\s*(.*)$/.exec(lines[i])
        if (mi) { id = unquote(mi[1]); continue }
        const mn = /^\s*name:\s*(.*)$/.exec(lines[i])
        if (mn && id && unquote(mn[1]) === pkg) return id
      }
    } catch (_) { /* no graph on disk — the caller keeps the package name */ }
    return pkg
  }
  /**
   * Set or clear one plugin's `disabled:` row. Mirrors the plugin manager's own
   * behaviour, including its two short-circuits: an item already in the wanted
   * state is left alone, and clearing a row that does not exist changes nothing.
   */
  async function setPatchDisabled(
    dir: string, id: string, disabled: boolean,
  ): Promise<{ changed: boolean; error?: string }> {
    const file = join(dir, PATCH_FILENAME)
    let text: string
    try {
      text = await readFile(file, 'utf8')
    } catch (error) {
      return { changed: false, error: PATCH_FILENAME + ' unreadable: ' + String((error as Error).message || error) }
    }
    const eol = text.indexOf('\r\n') === -1 ? '\n' : '\r\n'
    const lines = text.split(/\r?\n/)
    const wanted = disabled ? 'true' : 'false'
    // Item boundaries: a top-level sequence entry begins at column 0 with `- `.
    const starts: number[] = []
    for (let i = 0; i < lines.length; i++) if (/^-(\s|$)/.test(lines[i])) starts.push(i)
    const unquote = (v: string) => v.trim().replace(/^['"]|['"]$/g, '')
    // `-?\s*` is REQUIRED: a top-level item's id sits on its own `- id: X` line, so
    // a pattern demanding leading whitespace before `id:` matches NOTHING and every
    // call treats the plugin as absent. MEASURED: three identical
    // `- id: dsh-dream-skin` rows accumulated that way, and the duplicate rows then
    // left the disable ineffectual.
    const idOf = (line: string): string | null => {
      const m = /^\s*-?\s*id:\s*(.*)$/.exec(line)
      return m ? unquote(m[1]) : null
    }
    const found = starts.find((start, k) => {
      const end = k + 1 < starts.length ? starts[k + 1] : lines.length
      for (let i = start; i < end; i++) {
        if (idOf(lines[i]) === id) return true
      }
      return false
    })
    if (found === undefined) {
      if (!disabled) return { changed: false }  // no row, and nothing to clear
      const body = lines.length > 0 && lines[lines.length - 1] === '' ? lines.slice(0, -1) : lines
      // NO `name:`. MEASURED against DSH's own writer (`dsh-plugin-manager`'s
      // `writePluginEnabled`): when it has to append a row it writes exactly
      // `{ id, disabled }`. `dsh-app-boot`'s `applyEntryPatches` — the one algorithm that
      // composes this layer, the live loader included — SKIPS a row whose `name` differs
      // from the target entry's own name:
      //   warn("patch: name mismatch for %C (expected %C, got %C), skipping")
      // An earlier version of this writer echoed the ENTRY ID into `name:`, which could
      // never switch a skin whose entry id differs from its package name: `dsh-dream-skin`
      // inserts `- id: dream-skin / name: 'dsh-dream-skin'`, so every row written as
      // `id: dream-skin / name: dream-skin` was a name mismatch and was ignored. The
      // opposite mistake is just as fatal: keying the row by the PACKAGE name
      // (`- id: dsh-dream-skin`) matches no entry at all and is dropped with
      // "patch: entry … not found" — which is how three duplicate rows accumulated in a
      // profile before this was understood. `name` is optional here; the id is not.
      const next = body.concat(['- id: ' + id, '  disabled: ' + wanted, '']).join(eol)
      const wrote = await writePatchDocument(file, dir, next)
      if (wrote.error) return { changed: false, error: wrote.error }
      logPatchWrite(file, id, disabled, [
        '  reason: no row for this entry — appended one',
        '  added: "- id: ' + id + '" / "disabled: ' + wanted + '"',
      ])
      return { changed: true }
    }
    const k = starts.indexOf(found)
    const end = k + 1 < starts.length ? starts[k + 1] : lines.length
    let at = -1
    let indent = '  '
    let before: string | null = null
    for (let i = found + 1; i < end; i++) {
      const m = /^(\s+)disabled:\s*(.*)$/.exec(lines[i])
      if (m) { at = i; indent = m[1]; before = m[2].trim(); break }
    }
    // The change records WHICH row was edited and WHAT changed, not only the wanted
    // value: a log that says "disabled: true" cannot tell an appended row from a
    // flipped one, and that is the first thing the reader of this log asks.
    let summary: string[]
    if (at >= 0) {
      if (lines[at] === indent + 'disabled: ' + wanted) return { changed: false }
      summary = [
        '  reason: existing row updated',
        '  line ' + (at + 1) + ': "disabled: ' + before + '" -> "disabled: ' + wanted + '"',
      ]
      lines[at] = indent + 'disabled: ' + wanted
    } else {
      if (!disabled) return { changed: false }
      summary = [
        '  reason: row had no disabled field — inserted one',
        '  line ' + (found + 2) + ': added "disabled: ' + wanted + '"',
      ]
      lines.splice(found + 1, 0, '  disabled: ' + wanted)
    }
    const wrote = await writePatchDocument(file, dir, lines.join(eol))
    if (wrote.error) return { changed: false, error: wrote.error }
    logPatchWrite(file, id, disabled, summary)
    return { changed: true }
  }

  /**
   * Reconcile a package's membership in the profile's `dsh.profile.bundles`
   * roster — the layer the running loader actually composes at boot. This is the
   * SECOND half of a skin switch, kept on the HOST so a press is self-sufficient.
   * DSH's own plugin page reaches both layers through its remote, but on DSH
   * Desktop that remote refuses this reserved profile (`listBundles()` is empty
   * there), so the bundle layer is only ever written from here. An OFF that only
   * flips the entry row is not durable: a package still listed in `bundles` is
   * recomposed at the next boot, and one dropped from `bundles` without its row
   * un-flipped can never come back. Write both and the two layers always agree.
   *
   * Read-modify-write is atomic (same-directory temp + rename, the same writer
   * as the patch document), so a reader never sees a half-written manifest. The
   * roster keeps its existing order and formatting; only membership changes.
   */
  async function setProfileBundle(
    dir: string, target: string, enabled: boolean,
  ): Promise<{ changed: boolean; error?: string }> {
    const file = join(dir, 'package.json')
    let pkg: any
    try {
      pkg = JSON.parse(await readFile(file, 'utf8'))
    } catch (error) {
      return {
        changed: false,
        error: 'profile package.json unreadable: ' + String((error as Error).message || error),
      }
    }
    const raw = pkg && pkg.dsh && pkg.dsh.profile && pkg.dsh.profile.bundles
    if (!Array.isArray(raw)) {
      return { changed: false, error: 'profile package.json carries no dsh.profile.bundles roster' }
    }
    const has = raw.indexOf(target) !== -1
    if (enabled === has) return { changed: false }
    const next = enabled ? raw.slice().concat(target) : raw.filter((n: unknown) => n !== target)
    pkg.dsh.profile.bundles = next
    const text = JSON.stringify(pkg, null, 2) + '\n'
    const wrote = await writePatchDocument(file, dir, text)
    if (wrote.error) return { changed: false, error: wrote.error }
    logPatchWrite(file, target, !enabled, [
      '  reason: bundle roster changed on the ' + (enabled ? 'ON' : 'OFF') + ' side',
      '  ' + (enabled ? 'added ' : 'removed ') + target +
        (enabled ? ' to dsh.profile.bundles' : ' from dsh.profile.bundles'),
    ])
    return { changed: true }
  }

  /** The launch-environment snapshot DSH resolved the boot-time policy from. */
  function launchEnvironment(): EnvLookup | null {
    try {
      const svc = ctx.get ? ctx.get(LAUNCH_ENVIRONMENT_SERVICE) : undefined
      return svc && typeof (svc as any).get === 'function' ? (svc as EnvLookup) : null
    } catch (_) {
      return null
    }
  }

  /**
   * Read a launch-environment variable the way the policy resolved it: the
   * launch snapshot first (it merges process / project-env / user-env),
   * process.env as fallback. The profile inventory reads DSH_PROFILE_DIR /
   * DSH_HOME through it too.
   */
  function readLaunchEnv(names: string[]): string | null {
    const snapshot = launchEnvironment()
    for (const name of names) {
      const fromSnapshot = snapshot ? snapshot.get(name) : undefined
      if (fromSnapshot && fromSnapshot.value) return fromSnapshot.value
      const raw = process.env[name]
      if (raw) return raw
    }
    return null
  }

  /**
   * The profile facts the launcher published for THIS process, when there are
   * any. This is the only signal that NAMES the running profile; everything else
   * in `profileDirCandidates()` is inference. Absent when DSH was booted without
   * a profile launcher (an explicit `--config`, a test harness).
   */
  function profileContext(): { name?: string; dir?: string; patchPath?: string } | null {
    try {
      const svc = ctx.get ? ctx.get(PROFILE_CONTEXT_SERVICE) : undefined
      return svc && typeof svc === 'object'
        ? (svc as { name?: string; dir?: string; patchPath?: string })
        : null
    } catch (_) {
      return null
    }
  }

  /** The config directory cordis booted from — the profile dir in a profile boot. */
  function bootBaseDir(): string | null {
    try {
      const base = (ctx as { baseUrl?: string }).baseUrl
      return typeof base === 'string' && base.startsWith('file:') ? dirname(fileURLToPath(base)) : null
    } catch (_) {
      return null
    }
  }

  /**
   * Candidate directories for the profile this host boots plugins for, best
   * first.
   *
   * **Do not assume `DSH_PROFILE_DIR` is set here.** MEASURED: the harness
   * exports `DSH_PROFILE` / `DSH_PROFILE_DIR` into every *model shell call* of a
   * profile-launched session and omits both when it was booted without a
   * profile — they are shell facts, not facts of the Electron host process, so a
   * host plugin sees neither. The first version of this function trusted them and
   * answered "the launch environment names no profile directory" from the
   * running Desktop app.
   *
   * The launcher does publish the answer, though: every profile boot provides
   * `profileContext` (`name`, `dir`, `patchPath`, …) before any plugin mounts, so
   * that is the first candidate, with `ctx.baseUrl` (the boot config's directory)
   * behind it as an independent second.
   *
   * The rest is a FOUND profile rather than a declared one, kept for a boot with
   * no profile launcher behind it. The old best signal — "a profile's
   * `package.json` lists the plugins installed in it, so the profile that lists
   * THIS plugin is the one we are running in" — is NOT sufficient:
   * MEASURED, `~/.dsh/profiles` held BOTH `desktop` and `web`, both installed
   * dock-flash, `readdirSync` returns `desktop` first, and a `dsh web` process
   * therefore resolved the DESKTOP profile: `/plugins/dsh-flash/profile-packages`
   * answered `dir: …\profiles\desktop` and every skin toggle wrote
   * `profiles/desktop/cordis.patch.yml` while the running loader watched
   * `profiles/web/cordis.patch.yml`. Each write honestly reported
   * `application: "applied"`, the page reloaded, and no skin ever came up —
   * because the document being edited was not the one being watched.
   */
  function profileDirCandidates(): string[] {
    const out: string[] = []
    const push = (dir: string | null | undefined) => {
      if (dir && out.indexOf(dir) === -1) out.push(dir)
    }
    const facts = profileContext()
    if (facts) {
      push(facts.dir)
      // `patchPath` is the document the running loader actually watches, so its
      // directory is the profile even if `dir` were missing or ever renamed.
      if (facts.patchPath) push(dirname(facts.patchPath))
    }
    push(bootBaseDir())
    push(readLaunchEnv(['DSH_PROFILE_DIR']))
    const home = readLaunchEnv(['DSH_HOME']) || join(homedir(), '.dsh')
    const named = readLaunchEnv(['DSH_PROFILE']) || (facts && facts.name)
    if (named) push(join(home, 'profiles', named))
    const argv = process.argv
    for (let i = 0; i < argv.length - 1; i++) {
      if (argv[i] === '--profile') push(join(home, 'profiles', argv[i + 1]))
      else if (argv[i] === '--profile-dir') push(argv[i + 1])
    }
    try {
      for (const entry of readdirSync(join(home, 'profiles'))) push(join(home, 'profiles', entry))
    } catch (_) { /* no profiles directory — the other candidates still stand */ }
    push(process.cwd())
    return out
  }

  /**
   * What the profile's OWN manifest says: `dependencies` is what is installed,
   * `dsh.profile.bundles` is what this DSH actually composes at boot. The gap
   * between the two is "installed but switched off" — and on DSH Desktop that
   * gap is the only place the fact exists at all: the plugin manager refuses
   * the reserved desktop profile (`manageDesktopProfile` / `rejectElectronProfile`),
   * so its `listPlugins()` / `listBundles()` answer nothing there, and a skin
   * that is switched off becomes invisible (listed nowhere, so it can never be
   * switched back on).
   *
   * Failures are returned as data, never thrown — this route cannot 500.
   */
  async function readProfilePackages(): Promise<{
    dir: string | null
    installed: string[]
    active: string[]
    tried: string[]
    error?: string
  }> {
    const candidates = profileDirCandidates()
    const tried: string[] = []
    let fallback: { dir: string; installed: string[]; active: string[] } | null = null
    for (const dir of candidates) {
      tried.push(dir)
      try {
        const pkg = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'))
        const raw = pkg && pkg.dsh && pkg.dsh.profile && pkg.dsh.profile.bundles
        if (!Array.isArray(raw)) continue  // not a profile manifest
        const installed = Object.keys((pkg && pkg.dependencies) || {}).sort()
        // A package can sit in `bundles` and still be switched OFF at the ENTRY level:
        // DSH's own switch writes `- id: <entry>` + `disabled: true` into the profile patch,
        // and that entry id comes from the PACKAGE's own patch layer (`dsh-dream-skin`
        // declares `dream-skin`). Reporting such a package as ACTIVE is what made it vanish
        // from the skin list: it is neither an active skin (no marks, not loaded) nor
        // "installed but off" (`installed - active` was empty), so no discovery phase could
        // see it. Excluding it here fixes BOTH readers at once — phase 6 lists it again, and
        // `_switchSkinBundle()` reads its state as off.
        const disabledByEntry = await (async (): Promise<Set<string>> => {
          const off = new Set<string>()
          const unquote = (v: string) => v.trim().replace(/^['"]|['"]$/g, '')
          try {
            const ids = new Set<string>()
            const patch = await readFile(join(dir, 'cordis.patch.yml'), 'utf8')
            let pending: string | null = null
            for (const line of patch.split(/\r?\n/)) {
              const mi = /^\s*-?\s*id:\s*(.*)$/.exec(line)
              if (mi) { pending = unquote(mi[1]); continue }
              if (pending && /^\s*disabled:\s*true\s*$/.test(line)) ids.add(pending)
            }
            for (const name of installed) {
              try {
                const own = await readFile(join(dir, 'node_modules', name, 'cordis.patch.yml'), 'utf8')
                for (const line of own.split(/\r?\n/)) {
                  const mi = /^\s*-?\s*id:\s*(.*)$/.exec(line)
                  if (mi && ids.has(unquote(mi[1]))) { off.add(name); break }
                }
              } catch (_) { /* this package ships no patch layer of its own */ }
            }
          } catch (_) { /* no profile patch — nothing is switched off there */ }
          return off
        })()
        let active = raw
          .filter((name: unknown): name is string => typeof name === 'string')
          .sort()
        active = active.filter((name: string) => !disabledByEntry.has(name))
        const claimsUs = installed.some(
          (pkg) => PLUGIN_NAMES.some((n) => pkg === n || pkg.endsWith('/' + n)),
        )
        // The profile that lists this plugin is the one we run in; a profile
        // that merely looks like one is only kept in case nothing claims us.
        if (claimsUs) return { dir, installed, active, tried }
        if (!fallback) fallback = { dir, installed, active }
      } catch (_) { /* not a readable profile manifest — try the next candidate */ }
    }
    if (fallback) return { ...fallback, tried }
    return {
      dir: null,
      installed: [],
      active: [],
      tried,
      error: 'no profile manifest found (none of these had a readable package.json ' +
        'with dsh.profile.bundles): ' + tried.join(', '),
    }
  }

  /**
   * Enumerate every patch DOCUMENT the editor can switch between: the active
   * profile's own `cordis.patch.yml` plus the HOME-level one and each profile
   * directory's, all under the DSH home (`$DSH_HOME` or `~/.dsh`).
   *
   * The active profile's document is FIRST and selected by default, so the
   * single-record behaviour that predates the dropdown is preserved exactly.
   * Every candidate is included even when it does not exist yet (`exists:
   * false`) — a HOME patch or a profile without a patch must still open as an
   * empty, savable document rather than vanish from the list.
   *
   * `stat` on a missing path throws ENOENT and is the cheap existence check, so
   * `exists`/`mtime` come from the same call and never disagree.
   */
  async function listPatchCandidates(): Promise<{
    files: { path: string; label: string; active: boolean; exists: boolean; mtime?: number }[]
    active: string | null
  }> {
    const home = readLaunchEnv(['DSH_HOME']) || join(homedir(), '.dsh')
    const rows: { path: string; label: string }[] = []
    const activeDir = (await readProfilePackages()).dir
    if (activeDir) rows.push({ path: join(activeDir, PATCH_FILENAME), label: 'active' })
    rows.push({ path: join(home, PATCH_FILENAME), label: 'HOME' })
    try {
      for (const entry of readdirSync(join(home, 'profiles'))) {
        rows.push({ path: join(home, 'profiles', entry, PATCH_FILENAME), label: entry })
      }
    } catch (_) { /* $DSH_HOME/profiles absent — nothing more to offer */ }

    const seen = new Set<string>()
    const files: { path: string; label: string; active: boolean; exists: boolean; mtime?: number }[] = []
    const ordered = [...rows]
    if (activeDir) {
      // Re-assert the active entry's label even if it was also discovered as a
      // profile, and re-list it FIRST.
      const activeIdx = ordered.findIndex((r) => r.path === join(activeDir, PATCH_FILENAME))
      if (activeIdx > 0) {
        const [activeRow] = ordered.splice(activeIdx, 1)
        ordered.unshift(activeRow)
      }
    }
    for (const { path, label } of ordered) {
      if (seen.has(path)) continue
      seen.add(path)
      let exists = false
      let mtime: number | undefined
      try { mtime = (await stat(path)).mtimeMs; exists = true } catch (_) { /* ENOENT — keep the entry */ }
      files.push({
        path,
        label,
        active: !!activeDir && path === join(activeDir, PATCH_FILENAME),
        exists,
        mtime,
      })
    }
    return { files, active: activeDir ? join(activeDir, PATCH_FILENAME) : null }
  }

  // When the settings service is available, register the dsh-flash
  // namespace's page policy. Volatile fields in the exported `Config` schema
  // are what make this plugin's settings editable without restart —
  // `settings.configure` tells the settings UI to show a form for this
  // instance; it does not register a schema (that is `Config`'s job).
  ctx.inject(['settings'], (settingsCtx) => {
    settingsCtx.effect(() => settingsCtx.settings.configure({ auto: false }, ctx.fiber))
    // One-time dock-flash → dsh-flash namespace migration (id = settings
    // namespace). Fail-open: any error is logged and never aborts apply().
    // No-op after the first successful run (see migratePrefsFromDockFlash).
    const target = settingsCtx.settings as any
    const migrationLog = (msg: string) => {
      // ctx.logger drives the host-wide exporter, so no separate capture needed.
      ctx.logger.warn(msg)
    }
    void migratePrefsFromDockFlash(target, migrationLog).then(
      () => {},
      (e: unknown) => migrationLog(`[dsh-flash] ns migration: unexpected error (${String(e)})`),
    )
  })

  // React to volatile config updates in-place. The loader's `_commitVolatile()`
  // updates the `Volatile<T>` references in `config` and then emits
  // `loader/volatile-update` with the paths that changed. Each subsystem
  // subscribes to ITS OWN paths only, so a change in one never walks another's
  // code path — proxy (B) has been extracted to `dsh-flash-proxy`, so
  // only alerts (D) remain here.


  // D · System alerts — no reconfigure needed. The alert routes read the fixed
  // queue constants (DEFAULT_HOST_ALERT_QUEUE_CAP / DEFAULT_HOST_ALERT_MAX_AGE)
  // directly, and the client-side alert providers read their own fixed
  // constants at poll time, so no config is involved on either path.


  // ── HTTP API routes for client-side features ──────────────────────────
  // The webServer type augmentation lives in @deepseek-ai/dsh-host-webserver
  // which is not a direct dependency; cast through `any` for the register calls.

  ctx.inject(['webServer'], (wsCtx: any) => {
    // D · System alerts ─────────────────────────────────────────────────
    // Host-side alert queue for server-push alerts. External tools or the host
    // process itself can push alerts that the client will pick up on the next
    // poll. The queue is in-memory only (lost on restart), capped and pruned
    // by fixed constants.
    const _alertQueue: any[] = []

    wsCtx.effect(() => wsCtx.webServer.register({
      kind: 'exact',
      path: '/plugins/dsh-flash/push-alert',
      handler: async (req: IncomingMessage, res: ServerResponse) => {
        if (req.method !== 'POST') {
          res.statusCode = 405
          res.setHeader('allow', 'POST')
          res.end()
          return
        }
        const body = await readJsonBody(req)
        if (!body || !body.id || !body.title) {
          sendJson(res, 400, { error: 'Missing required fields: id, title' })
          return
        }
        const cap = DEFAULT_HOST_ALERT_QUEUE_CAP
        const maxAgeHours = DEFAULT_HOST_ALERT_MAX_AGE
        const maxAgeMs = (maxAgeHours > 0 ? maxAgeHours : DEFAULT_HOST_ALERT_MAX_AGE) * 3600_000
        const cutoff = Date.now() - maxAgeMs
        // Prune expired entries first, then cap the queue
        for (let i = _alertQueue.length - 1; i >= 0; i--) {
          if (_alertQueue[i].timestamp && _alertQueue[i].timestamp < cutoff) {
            _alertQueue.splice(i, 1)
          }
        }
        const alert = {
          id: String(body.id),
          severity: body.severity || 'info',
          title: String(body.title),
          message: body.message ? String(body.message) : '',
          icon: body.icon || '🔔',
          timestamp: Date.now(),
          dismissible: body.dismissible !== false,
          source: 'host',
        }
        _alertQueue.push(alert)
        // Cap the queue — drop the oldest entries
        while (_alertQueue.length > cap) _alertQueue.shift()
        sendJson(res, 200, { ok: true, queued: _alertQueue.length })
      },
    }), 'dsh-flash: POST /plugins/dsh-flash/push-alert')

    wsCtx.effect(() => wsCtx.webServer.register({
      kind: 'exact',
      path: '/plugins/dsh-flash/host-alerts',
      handler: async (req: IncomingMessage, res: ServerResponse) => {
        if (req.method !== 'GET') {
          res.statusCode = 405
          res.setHeader('allow', 'GET')
          res.end()
          return
        }
        const maxAgeHours = DEFAULT_HOST_ALERT_MAX_AGE
        const maxAgeMs = (maxAgeHours > 0 ? maxAgeHours : DEFAULT_HOST_ALERT_MAX_AGE) * 3600_000
        const cutoff = Date.now() - maxAgeMs
        // Prune expired entries before draining
        for (let i = _alertQueue.length - 1; i >= 0; i--) {
          if (_alertQueue[i].timestamp && _alertQueue[i].timestamp < cutoff) {
            _alertQueue.splice(i, 1)
          }
        }
        // Drain the queue — splice out everything and return it
        const alerts = _alertQueue.splice(0, _alertQueue.length)
        sendJson(res, 200, { alerts })
      },
    }), 'dsh-flash: GET /plugins/dsh-flash/host-alerts')

    // Clear the host-side alert queue — called when the client's master
    // system-alerts toggle is switched OFF so no stale data survives.
    wsCtx.effect(() => wsCtx.webServer.register({
      kind: 'exact',
      path: '/plugins/dsh-flash/clear-alerts',
      handler: async (req: IncomingMessage, res: ServerResponse) => {
        if (req.method !== 'POST') {
          res.statusCode = 405
          res.setHeader('allow', 'POST')
          res.end()
          return
        }
        const count = _alertQueue.length
        _alertQueue.splice(0, _alertQueue.length)
        sendJson(res, 200, { ok: true, cleared: count })
      },
    }), 'dsh-flash: POST /plugins/dsh-flash/clear-alerts')

    // D · Host-side log viewer — the desktop user's only read surface for this
    // plugin's host logs. Unlike the draining alert queue, GET here returns the
    // whole ring buffer and leaves it intact (non-draining view), so the panel
    // can refresh in place; the ✕ routes to clear-host-logs below.
    wsCtx.effect(() => wsCtx.webServer.register({
      kind: 'exact',
      path: '/plugins/dsh-flash/host-logs',
      handler: async (req: IncomingMessage, res: ServerResponse) => {
        if (req.method !== 'GET') {
          res.statusCode = 405
          res.setHeader('allow', 'GET')
          res.end()
          return
        }
        sendJson(res, 200, { logs: hostLogs.slice() })
      },
    }), 'dsh-flash: GET /plugins/dsh-flash/host-logs')

    // Clear the host-side log buffer — called when the panel's host-log ✕ is
    // pressed, symmetric with clear-alerts above.
    wsCtx.effect(() => wsCtx.webServer.register({
      kind: 'exact',
      path: '/plugins/dsh-flash/clear-host-logs',
      handler: async (req: IncomingMessage, res: ServerResponse) => {
        if (req.method !== 'POST') {
          res.statusCode = 405
          res.setHeader('allow', 'POST')
          res.end()
          return
        }
        const count = hostLogs.length
        hostLogs.length = 0
        sendJson(res, 200, { ok: true, cleared: count })
      },
    }), 'dsh-flash: POST /plugins/dsh-flash/clear-host-logs')

    // D-owned connectivity heartbeat — the client's network-alert provider
    // polls THIS route to gauge latency (proxy status is in `dsh-flash-proxy`).
    // A probe that answers quickly regardless of proxy state is exactly what a
    // latency alarm wants: it isolates the local host reachability signal from
    // proxy configuration, so the two subsystems share no route.
    // Also returns Node.js process.memoryUsage() so the client's memory config
    // popup can display host-side memory metrics.
    wsCtx.effect(() => wsCtx.webServer.register({
      kind: 'exact',
      path: '/plugins/dsh-flash/health',
      handler: async (_req: IncomingMessage, res: ServerResponse) => {
        const mem = process.memoryUsage()
        sendJson(res, 200, {
          ok: true,
          ts: Date.now(),
          memory: {
            rss: mem.rss,
            heapTotal: mem.heapTotal,
            heapUsed: mem.heapUsed,
            external: mem.external,
            arrayBuffers: mem.arrayBuffers,
          },
        })
      },
    }), 'dsh-flash: GET /plugins/dsh-flash/health')

    // E · Profile inventory — the profile's own manifest, which on DSH Desktop
    // is the ONLY source that can see an INSTALLED-BUT-SWITCHED-OFF plugin: the
    // plugin manager refuses the reserved desktop profile, so the client's
    // `listPlugins()` / `listBundles()` answer nothing there. Without this the
    // skin switcher could turn such a skin OFF but never back ON, because a
    // switched-off handle-less skin has no DOM mark either — nothing could prove
    // it was installed, so it was listed nowhere.
    wsCtx.effect(() => wsCtx.webServer.register({
      kind: 'exact',
      path: '/plugins/dsh-flash/profile-packages',
      handler: async (req: IncomingMessage, res: ServerResponse) => {
        if (req.method !== 'GET') {
          res.statusCode = 405
          res.setHeader('allow', 'GET')
          res.end()
          return
        }
        sendJson(res, 200, await readProfilePackages())
      },
    }), 'dsh-flash: GET /plugins/dsh-flash/profile-packages')

    // F · The LIVE plugin switch. The client remote cannot address anything on DSH
    // Desktop — `unknown-plugin` for every id, because its inventory does not
    // manage this reserved profile. So this route performs the edit DSH's OWN
    // plugin manager performs, on both layers together: set/clear `disabled:` in
    // the profile's patch document (atomically — the loader watches that
    // document, which is what makes the change land on the RUNNING page at once)
    // AND reconcile the package's membership in `dsh.profile.bundles` (so the
    // next boot does not recompose it, and re-enabling a dropped bundle actually
    // restores it). Writing only the entry row used to leave a bundle-listed
    // plugin running across a restart, which is the case the official manager's
    // own switch handles and a row-only write does not.
    //
    // The reply deliberately mirrors the remote's `ChangeResult` shape
    // (`{ ok, value: { stage, target, enabled, changed, application, error } }`)
    // so the client can drive both levers through one code path.
    wsCtx.effect(() => wsCtx.webServer.register({
      kind: 'exact',
      path: '/plugins/dsh-flash/set-plugin-entry',
      handler: async (req: IncomingMessage, res: ServerResponse) => {
        if (req.method !== 'POST') {
          res.statusCode = 405
          res.setHeader('allow', 'POST')
          res.end()
          return
        }
        const body = await readJsonBody(req)
        const target = body && typeof body.name === 'string' ? body.name : ''
        const enabled = !!(body && body.enabled)
        const value: Record<string, unknown> = { stage: 'enable', target, enabled }
        const fail = (code: string, message: string) => {
          value.application = 'failed'
          value.error = { code, message }
          sendJson(res, 200, { ok: false, value })
        }
        if (!target) return fail('invalid-spec', 'name is required')
        if (!/^[@a-z0-9][\w@./-]*$/i.test(target)) return fail('invalid-spec', 'name is not a package id')
        const dir = (await readProfilePackages()).dir
        if (!dir) return fail('unaddressable', 'the profile directory could not be resolved')
        const entryId = await entryIdFor(dir, target)
        const outcome = await setPatchDisabled(dir, entryId, !enabled)
        if (outcome.error) return fail('operation-error', outcome.error)
        const roster = await setProfileBundle(dir, target, enabled)
        if (roster.error) return fail('operation-error', roster.error)
        value.changed = outcome.changed || roster.changed
        // `applied` — the two layers above are the SAME two DSH's own plugin page
        // writes on the web profile: the entry row (keyed by the ENTRY id, with
        // `name:` deliberately omitted — `applyEntryPatches` skips a row whose
        // `name` differs, and echoing the entry id into `name:` is exactly the
        // mismatch that made an earlier version of this route's rows inert) and the
        // `dsh.profile.bundles` roster that shapes the next boot. Meeting both is
        // what lets the running loader drop the plugin at once with no restart, and
        // is why the official manager's own switch succeeds where a row-only write
        // did not.
        value.application = 'applied'
        sendJson(res, 200, { ok: true, value })
      },
    }), 'dsh-flash: POST /plugins/dsh-flash/set-plugin-entry')

    // F2 · The patch DOCUMENT editor ("edit patch document" in the panel). The
    // client reads the whole profile patch here and writes it back, verbatim —
    // no YAML round trip, so comments, ordering and formatting survive. The
    // HOST owns this because, like the live switch above, a browser plugin has
    // no other way to address the reserved profile.
    //
    // Several patch documents can be switched between: the active profile's own
    // `cordis.patch.yml`, the HOME-level one, and every profile directory's.
    // `files` enumerates them all (active first, so the pre-dropdown default is
    // unchanged); an optional `path` selects which one to read/write, defaulting
    // to the active profile's when absent.
    //
    // GET  → `{ ok, files, active, dir, exists, text, mtime, error }` — the
    //        selected document's text and modification time, or `exists:false`
    //        when that file has no patch yet (the panel then starts fresh).
    // POST → `{ text, path? }`; validated with validatePatchText() and written
    //        atomically to the selected document iff it passes. `path` must name
    //        one of the enumerated `files` — writes never leave the set. Reply
    //        `{ ok, files, active, validation, dir, mtime }` where
    //        `validation = { ok, errors, warnings }`; `ok:false` means nothing
    //        was written and `errors` says why.
    wsCtx.effect(() => wsCtx.webServer.register({
      kind: 'exact',
      path: '/plugins/dsh-flash/patch-document',
      handler: async (req: IncomingMessage, res: ServerResponse) => {
        if (req.method === 'GET') {
          const { files, active } = await listPatchCandidates()
          // Honor an explicit `?path=` only when it names one of the resolvable
          // documents; otherwise fall back to the active profile's patch, and on
          // no active profile to the HOME-level one via `active`.
          const url = new URL(req.url || '/', 'http://dsh.local')
          const wanted = url.searchParams.get('path')
          let selected: string | null = active
          if (wanted && Array.isArray(files)) {
            for (const f of files) if (f.path === wanted) { selected = f.path; break }
          }
          if (!selected) {
            sendJson(res, 200, {
              ok: true, files: null, active: null, dir: null, exists: false, text: '',
              error: 'no patch document could be resolved',
            })
            return
          }
          let text = ''
          let exists = false
          let mtime: number | undefined
          let error: string | undefined
          try {
            const st = await stat(selected)
            mtime = st.mtimeMs
            text = await readFile(selected, 'utf8')
            exists = true
          } catch (e) {
            const code = (e as NodeJS.ErrnoException).code
            if (code === 'ENOENT') {
              // No patch document yet — a fresh start, not a fault.
            } else {
              error = String((e as Error).message || e)
            }
          }
          sendJson(res, 200, {
            ok: true, files, active: selected, dir: dirname(selected),
            exists, text, mtime, error,
          })
          return
        }
        if (req.method === 'POST') {
          const body = await readJsonBody(req, 256 * 1024)
          const text = body && typeof body.text === 'string' ? body.text : ''
          const fail = (code: string, message: string) => {
            sendJson(res, 200, { ok: false, error: { code, message } })
          }
          const { files, active } = await listPatchCandidates()
          const wanted = body && typeof body.path === 'string' && body.path ? body.path : (active as string | null)
          let target: string | null = null
          if (Array.isArray(files)) {
            for (const f of files) if (f.path === wanted) { target = f.path; break }
          }
          if (!target) return fail('unaddressable', 'target patch document is not among the resolvable ones')
          const dir = dirname(target)
          // Resolve the profile's installed set so save-time validation can flag
          // orphan references (a `name:` pointing at a plugin not on disk) as warnings.
          const profile = await readProfilePackages()
          const validation = validatePatchText(text, profile.installed)
          if (!validation.ok) {
            // Refused BEFORE any write — the caller's document is the problem,
            // and nothing on disk changes.
            sendJson(res, 200, { ok: false, validation, dir, files, active: target })
            return
          }
          const outcome = await writePatchDocument(target, dir, text)
          if (outcome.error) return fail('operation-error', outcome.error)
          logPatchWrite(target, 'whole-document', false,
            ['saved via patch document editor'])
          let mtime: number | undefined
          try { mtime = (await stat(target)).mtimeMs } catch (_) { /* best-effort */ }
          sendJson(res, 200, { ok: true, validation, dir, files, active: target, mtime })
          return
        }
        res.statusCode = 405
        res.setHeader('allow', 'GET, POST')
        res.end()
      },
    }), 'dsh-flash: GET+POST /plugins/dsh-flash/patch-document')

    // F3 · Patch DOCUMENT "validate preview". The panel checks each item of a
    // patch one-by-one on save and shows pass/fail per item BEFORE anything is
    // written. Structural checks — top-level must be an array, duplicate ids
    // are hard errors, unknown fields are warnings, `disabled` must be a
    // boolean — plus orphan detection (a `name:` for a plugin not installed in
    // this profile) live in validatePatchText() on the HOST, so a browser
    // plugin cannot run them itself. This route just runs that pure,
    // side-effect-free function over the supplied text and returns the
    // per-item `errors` / `warnings` arrays; it never writes.
    wsCtx.effect(() => wsCtx.webServer.register({
      kind: 'exact',
      path: '/plugins/dsh-flash/validate-patch',
      handler: async (req: IncomingMessage, res: ServerResponse) => {
        if (req.method !== 'POST') {
          res.statusCode = 405
          res.setHeader('allow', 'POST')
          res.end()
          return
        }
        const body = await readJsonBody(req, 256 * 1024)
        const text = body && typeof body.text === 'string' ? body.text : ''
        // Same orphan-aware validation as the save route: pass the profile's
        // installed set so `name:` references to missing plugins surface as
        // warnings in the pre-save checklist too.
        const profile = await readProfilePackages()
        const validation = validatePatchText(text, profile.installed)
        sendJson(res, 200, { ok: true, validation })
      },
    }), 'dsh-flash: POST /plugins/dsh-flash/validate-patch')

    // G · Memory trend — extracted to dsh-flash-mem-mon.
    //    Route: /plugins/dsh-flash-mem-mon/memory-trend
  })


}
