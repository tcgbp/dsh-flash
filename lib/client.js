// dsh-flash — BROWSER half: a dock feature plugin that opens a quick-control
// floating window when the activity-bar icon is clicked.
//
// ═══════════════════════════════════════════════════════════════════════════════
// === FILE STRUCTURE / 文件结构 ===
// ═══════════════════════════════════════════════════════════════════════════════
//  #region Module Entry        — window.__ModuleLoader__.load() + imports
//  #region ErrorBoundary       — PanelErrorBoundary class
//  #region i18n                — t() proxy over DSH's `locale` service (zh/en)
//  #region Styles              — S object (design-token-based inline styles)
//  #region StaticAssets        — LIGHTNING_ICON, CSS keyframes
//  #region Registry            — QuickControlRegistry (pub/sub switch registry)
//  #region AlertRegistry       — AlertRegistry (pub/sub alert service + providers)
//  #region AlertProviders      — HostAlertProvider (monitor providers live in companion plugins)
//  #region AlertDisplayModes   — Toast, Dropdown display modes
//  #region SwitchRenderers     — Toggle / Slider / Select / ButtonGroup / Action
//  #region PanelComponent      — QuickControlPanel (main React panel)
//  #region StandaloneMode      — mountStandaloneSlotTrigger (slots + floating panel)
//  #region PluginEntry         — exports.apply(ctx) — switch registrations + workbench
// ═══════════════════════════════════════════════════════════════════════════════
//
// === Dynamic Discovery Architecture / 动态发现架构 ===
//
// This plugin publishes a `quickControl` service on the WorkbenchContext.
// Other plugins can register their own quick switches via:
//
//   const registry = ctx.get('quickControl')
//   const dispose = registry.registerSwitch({
//     id: 'other-plugin:my-toggle',
//     label: 'My Feature',
//     icon: '🔔',
//     type: 'toggle',            // 'toggle' | 'slider' | 'select' | 'action'
//     order: 100,                // sort order (ascending); built-in items use 10-50
//     getValue: () => ...,       // read current value
//     setValue: (v) => ...,      // write new value
//     // for type='select':
//     options: [{ label: 'A', value: 'a' }, ...],
//     // for type='slider':
//     min: 0, max: 100, step: 1,
//     // for type='action':
//     run: () => ...,
//   })
//   // call dispose() to unregister (or wrap in ctx.effect for auto-cleanup)
//
// The quick-control panel subscribes to registry changes and renders
// all registered switches dynamically, grouped by source plugin.
//
// Built-in switches (theme, dock position, etc.) are also registered
// through the same registry — they just happen to be registered by
// this plugin itself.
//
//#region Module Entry ────────────────────────────────────────────────────────
window.__ModuleLoader__.load({
  id: 'dsh-flash',
  factory: (require) => {
    // ONE source of truth for the client version. It is logged at startup and
    // reported by `dshFlashOverlay()`, because a build that cannot name itself
    // cannot be distinguished from the previous one: several rounds of fixes were
    // once all labelled `v1.3.0`, so neither the maintainer nor the console could
    // say which build the browser actually had — and a reload that silently
    // served the old bundle looked exactly like a fix that did not work.
    const CLIENT_VERSION = '1.4.7'
    console.log('[dsh-flash] client v' + CLIENT_VERSION)
    const React = require('react')
    const { useState, useEffect, useLayoutEffect, useCallback, useRef, Component } = React
    const h = React.createElement
    let ReactDOMClient
    try { ReactDOMClient = require('react-dom/client') } catch (_) { ReactDOMClient = null }
    let ReactDOM
    try { ReactDOM = require('react-dom') } catch (_) { ReactDOM = null }   // createPortal lives on 'react-dom'


    // (The former module-level `_inDockPanel` flag lived here. It existed only to
    // hide the alert display-mode switches while the panel was rendered by
    // dock-base — and that gate was WRONG for the one mode left: the Toast mounts
    // on document.body and keeps running in dock mode, so hiding its switch only
    // removed the user's way to turn it off. The switch is now shown in both
    // modes and the flag has no reader.)
//#endregion ───────────────────────────────────────────────────────────────────

    // ── Monochrome switch/page icon set ──────────────────────────────────────
    //    One stroke style (currentColor, round caps, 1.4px on a 16px grid) so
    //    every quick-control switch and tab reads as a single visual family,
    //    regardless of the emoji a third-party definition might otherwise render
    //    in full colour. `_switchIcon()` renders a known name as an inline SVG;
    //    an unknown name falls back to the raw text. Icons here are geometric
    //    lines, never colour emoji — see AGENTS.md "Common Pitfalls".
    const _ICON_PATHS = {
      // The Workbench tab carries the plugin's OWN controls (appearance / layout / system),
      // so it gets a controls glyph rather than a second lightning bolt. The bolt is the
      // PRODUCT mark — `LIGHTNING_ICON`, used by the sidebar panel header, the activity bar,
      // the Settings card and the floating window — and a section label inside the panel
      // should answer "what is this", not "whose is this". The pair used to be two different
      // bolt drawings (this map's filled 16px one vs the stroked 20px mark), which read as a
      // mistake when they appeared together.
      // Line art, like every other entry here: `_switchIcon` draws each subpath with
      // `fill: none; stroke: currentColor; strokeWidth: 1.4`, so a shape built from THIN
      // FILLED rectangles (a 1.6-unit-tall track) strokes into a mush of overlapping edges.
      // Three tracks with a knob each, as strokes.
      sliders: [
        'M2.5 4.2h11', 'M6.4 2.6h2.4v3.2H6.4z',
        'M2.5 8h11', 'M9.2 6.4h2.4v3.2H9.2z',
        'M2.5 11.8h11', 'M4.4 10.2h2.4v3.2H4.4z',
      ],
      blocks:  ['M3 3h4.2v4.2H3zM8.8 3H13v4.2H8.8zM3 8.8h4.2V13H3zM8.8 8.8H13V13H8.8z'],
      doc:     ['M5 2.5h6l3 3V13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V3.5a1 1 0 0 1 1-1z', 'M11 2.5V5.5h3', 'M6 8h5M6 10.5h5'],
      pin:     ['M8 2.4a4.1 4.1 0 0 0-4.1 4.1c0 3 4.1 7.2 4.1 7.2s4.1-4.2 4.1-7.2A4.1 4.1 0 0 0 8 2.4z', 'M8 8.6a1.9 1.9 0 1 0 0-3.8 1.9 1.9 0 0 0 0 3.8z'],
      ruler:   ['M2.6 8.4h10.8M4.6 8.4V6.2M7.1 8.4V6.2M9.6 8.4V6.2M12.1 8.4V6.2', 'M3.2 5 13 8h0 0l-9.8 3z'],
      eye:     ['M1.8 8S4.2 3.6 8 3.6 14.2 8 14.2 8 11.8 12.4 8 12.4 1.8 8 1.8 8z', 'M8 9.8A1.8 1.8 0 1 0 8 6.2a1.8 1.8 0 0 0 0 3.6z'],
      // A panel outline with a pointer leaving it: "click away and it closes". The same shape the
      // header's close-on-blur BUTTON draws, and it is the same entry on purpose — the button's SVG
      // is built from this array, because the row and the button used to show two different glyphs
      // for the one setting (the row had the generic `eye`, the button this drawing), which reads
      // as two settings. A rect is spelled as a path here because `_switchIcon` draws entries as
      // STROKED paths, never as shapes.
      'close-on-blur': [
        'M3.65 3.25h4.7a1.4 1.4 0 0 1 1.4 1.4v6.7a1.4 1.4 0 0 1-1.4 1.4h-4.7a1.4 1.4 0 0 1-1.4-1.4V4.65a1.4 1.4 0 0 1 1.4-1.4z',
        'M11 6.4 13.8 8 11 9.6',
      ],
      rail:    ['M12.5 8H4m2.5 3L4 8l2.5-3'],
      theme:   ['M8 2.2a5.8 5.8 0 1 0 5.8 5.8 4.4 4.4 0 0 1-5.8-5.8z', 'M11.4 3.6l.7.7M13.4 6.4l.9.1M12.9 9.4l.8.4'],
      palette: ['M8 2.4a5.8 5.8 0 1 0 0 11.6c1 0 1.4-.7 1.2-1.4-.3-.9-.1-1.6 1-1.6H12a1.9 1.9 0 0 0 1.9-1.9A5.6 5.6 0 0 0 8 2.4z', 'M5.3 8.2a.9.9 0 1 0 0-1.8.9.9 0 0 0 0 1.8zM8 5.3a.9.9 0 1 0 0-1.8.9.9 0 0 0 0 1.8zM10.8 6.2a.9.9 0 1 0 0-1.8.9.9 0 0 0 0 1.8z'],
      expand:  ['M6 2.5H2.5V6M10 2.5h3.5V6M6 13.5H2.5V10M10 13.5h3.5V10'],
      // Fold-all button glyphs — DOUBLE chevrons, one per state, because a single
      // shared/rotated arrow reads identically in both states. fold all pulls up
      // (collapse the blocks into their summaries) so its chevrons point up;
      // unfold all pushes back down (expand the folded blocks) so its point down.
      // Doubles the stroke count so either state is readable at 12px.
      fold:    ['M3.5 11l4.5-4.5L12.5 11M3.5 7l4.5-4.5L12.5 7'],
      unfold:  ['M3.5 5l4.5 4.5L12.5 5M3.5 9l4.5 4.5L12.5 9'],
      more:    ['M4 8.2a1 1 0 1 0 0-2 1 1 0 0 0 0 2zm4 0a1 1 0 1 0 0-2 1 1 0 0 0 0 2zm4 0a1 1 0 1 0 0-2 1 1 0 0 0 0 2z'],
      bell:    ['M5.5 11.5H2.8l1.6-1.3V7.4a3.6 3.6 0 0 1 7.2 0v2.8l1.6 1.3H10.5', 'M6.6 12.8a1.4 1.4 0 0 0 2.8 0'],
      // A pop-up notification banner: a rounded message box with a little pointer
      // tail toward its source and two content lines inside. The bell stays the
      // system-alerts glyph; this marks the Toast (a corner pop-up), so the two
      // switches in the same cluster stop reading as the same control. Kept as
      // STROKED subpaths like every other entry here (never filled shapes).
      toast:   ['M3.2 4.2h9.6a1.6 1.6 0 0 1 1.6 1.6v4.4a1.6 1.6 0 0 1-1.6 1.6H8l-2.4 2.4v-2.4h-2.4A1.6 1.6 0 0 1 1.6 10.2V5.8a1.6 1.6 0 0 1 1.6-1.6z', 'M5.4 7.2h5.2M5.4 9h3.4'],
      globe:   ['M8 2.4a5.6 5.6 0 1 0 0 11.2A5.6 5.6 0 0 0 8 2.4z', 'M2.4 8h11.2', 'M8 2.4c1.3 1.4 2 3.4 2 5.6s-.7 4.2-2 5.6c-1.3-1.4-2-3.4-2-5.6s.7-4.2 2-5.6z'],
      link:    ['M6.6 9.4a2.6 2.6 0 0 0 3.7.1l2-2a2.6 2.6 0 0 0-3.7-3.7L7.9 4.5M9.4 6.6a2.6 2.6 0 0 0-3.7-.1l-2 2a2.6 2.6 0 0 0 3.7 3.7l.7-.7'],
      log:     ['M5 2.5H11l2.5 2.5v8.5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-10a1 1 0 0 1 1-1z', 'M11 2.5V5h2.5', 'M5.8 8h4.4M5.8 10.6h4.4'],
      chip:    ['M5.2 5.2h5.6v5.6H5.2zM3 8V6.6M3 9.4V8M13 8V6.6M13 9.4V8M8 3V6.6M6.6 3H8M9.4 3H8M8 13V9.4M6.6 13H8M9.4 13H8'],
      message: ['M2.8 3.6h10.4A1.2 1.2 0 0 1 14.4 4.8v5.2a1.2 1.2 0 0 1-1.2 1.2H7.4l-3.6 2.8V11H3.8A1.2 1.2 0 0 1 2.6 9.8V4.8a1.2 1.2 0 0 1 .2-1.2z'],
      signal:  ['M3.2 11.6a6.8 6.8 0 0 1 9.6 0M5.6 9.2a4.2 4.2 0 0 1 4.8 0M8 6.8c.6 0 1.2.2 1.6.5M8 13a.9.9 0 1 0 0-1.8.9.9 0 0 0 0 1.8z'],
      queue:   ['M2.6 4.6h2.8M2.6 8h2.8M2.6 11.4h2.8M7.6 4.6h5.8M7.6 8h5.8M7.6 11.4h4.4'],
      // A list glyph: three short bullet ticks on the left with a row line each.
      // Used by the Active Alerts list switch so it reads as a page of rows rather
      // than a re-used queue mark. STROKED subpaths, like every entry here.
      list:    ['M3 4.6h.01M7 4.6h6M3 8h.01M7 8h6M3 11.4h.01M7 11.4h4'],
      clock:   ['M8 2.4a5.6 5.6 0 1 0 0 11.2A5.6 5.6 0 0 0 8 2.4z', 'M8 5.2V8l2 1.4'],
      shield:  ['M8 2 3 3.8v3.5c0 3.7 2.2 6.1 5 6.7 2.8-.6 5-3 5-6.7V3.8z', 'M6.2 8.1l1.2 1.2 2.4-2.6'],
      bot:     ['M5 7.5h6a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V8.5a1 1 0 0 1 1-1z', 'M4.5 6c-1.2 0-2.3-.8-2.6-2M11.5 6c1.2 0 2.3-.8 2.6-2', 'M8 7.5V5.8M4 11.2h.01M12 11.2h-.01'],
      play:    ['M5.5 3.5l7 4.5-7 4.5z'],
      pause:   ['M5.5 3.5h2.2v9H5.5zM8.3 3.5h2.2v9H8.3z'],
      scroll:  ['M5 3.2h6M5 8h6M5 12.8h4', 'M12.4 3.6l1.4 1.4-1.4 1.4M12.4 8l1.4 1.4-1.4 1.4'],
      plus:    ['M8 3.5v9M3.5 8h9'],
      // Patch-editor floating toolbar glyphs, stroke subpaths like every entry
      // here so they survive `_switchIcon`'s thin 1.4 stroke.
      edit:    ['M11.2 2.8l2 2L5.9 12.1l-2.9.9.9-2.9z', 'M9.4 4.6l2 2'],
      save:    ['M3.5 3.5h9v9h-9zM6 3.5v3.2h3.8V3.5M6.5 12.5V9.2h3v3.3', 'M2.8 11.6l2 2 1.6-1.7'],
      collapse:['M6 2.5H2.5V6M10 2.5h3.5V6M6 13.5H2.5V10M10 13.5h3.5V10'],
      // Format button glyph — a paintbrush (slanted shaft + flat brush head in
      // the bottom-left), all straight strokes so it stays crisp at toolbar size.
      format:  ['M13 3 7.8 8.2', 'M4 13.2h3.5l1.3-1.4-1.6-1.6-3.2 1z'],
      close:   ['M4 4l8 8M12 4l-8 8'],
    }

    // Renders `icon` as a monochrome inline SVG sized to the switchIcon box.
    // Falls back to the raw text for names it does not know (e.g. a third-party
    // plugin's own glyph), which is exactly the behaviour the row expected.
    // `size` overrides the 12px default; compact mode passes a larger one so the
    // glyph's height tracks the toggle control it sits beside.
    function _switchIcon(icon, style, size) {
      const paths = typeof icon === 'string' ? _ICON_PATHS[icon] : null
      const px = size || 12
      if (!paths) return h('span', { style }, icon)
      return h('span', { style, 'aria-hidden': 'true' },
        h('svg', {
          width: px, height: px, viewBox: '0 0 16 16',
          fill: 'none', xmlns: 'http://www.w3.org/2000/svg',
          style: { display: 'block', margin: 'auto', color: 'currentColor' },
        }, paths.map((d, i) =>
          h('path', { key: i, d, stroke: 'currentColor', strokeWidth: 1.4,
            strokeLinecap: 'round', strokeLinejoin: 'round' }),
        )),
      )
    }


    // ── Error Boundary ──────────────────────────────────────────────────
//#region ErrorBoundary ────────────────────────────────────────────────────────
    // dock-base's WorkbenchRoot has NO error boundary — any uncaught render
    // error in a panel component will crash the entire React root, causing
    // the whole dock (activity bar + panels) to disappear.  We wrap every
    // dsh-flash panel component in this boundary so a bug inside our render
    // path is caught gracefully instead of taking down the entire workbench.
    class PanelErrorBoundary extends Component {
      constructor(props) {
        super(props)
        this.state = { hasError: false, error: null }
      }
      static getDerivedStateFromError(error) {
        return { hasError: true, error }
      }
      componentDidCatch(error, info) {
        console.error('[dsh-flash] Panel render error (caught by boundary):', error, info)
      }
      render() {
        if (this.state.hasError) {
          return h('div', {
            style: {
              padding: '12px 16px',
              color: 'var(--dsw-alias-label-secondary, #8b949e)',
              fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
              fontSize: '12px',
            },
          },
            h('div', { style: { marginBottom: '6px', color: 'var(--dsw-alias-state-warn-label, #dd8629)' } },
              '⚠ dsh-flash render error'),
            h('div', null, String(this.state.error?.message || this.state.error || 'Unknown error')),
            h('button', {
              style: {
                marginTop: '8px',
                padding: '2px 10px',
                fontSize: '11px',
                cursor: 'pointer',
                borderRadius: R.xs,
                border: '1px solid var(--dsw-alias-border-l2, #21262d)',
                background: 'var(--dsw-alias-bg-layer-2, rgba(255,255,255,0.85))',
                color: 'var(--dsw-alias-label-primary, #c9d1d9)',
              },
              onClick: () => this.setState({ hasError: false, error: null }),
            }, 'Retry'),
          )
        }
        return this.props.children
      }
    }
//#endregion ───────────────────────────────────────────────────────────────────

    // ── Locale ───────────────────────────────────────────────────────────
//#region i18n ─────────────────────────────────────────────────────────────────
    const NS = 'dsh-flash'
    const zh = {
      title: '快捷控制',
      compactOn: '切换到精简面板',
      compactOff: '切换到完整面板',
      builtinGroup: '工作台',
      thirdPartyGroup: '扩展',
      theme: '外观',
      themeLight: '浅色',
      themeDark: '深色',
      themeSystem: '跟随系统',
      on: '开',
      off: '关',
      emptyHint: '暂无扩展开关',
      action: '执行',
      language: '语言',
      langZh: '中文',
      langEn: 'English',
      fullscreen: '全屏',
      recentChange: '最近修改',
      appearanceGroup: '外观',
      layoutGroup: '布局',
      systemGroup: '系统',
      sessionLogDownload: '更多按钮',
      skin: '皮肤',
      // Title of the inline "skin-theme" cluster row: the one label its two
      // dropdowns share (see `renderInlineCluster`).
      skinTheme: '皮肤主题',
      skinDefault: '默认',
      closeOnBlur: '失焦关闭',
      closeOnBlurOff: '已关闭',
      closeOnBlurOn: '已开启',
      triggerPosition: '触发位置',
      triggerInputLeft: '输入框左侧',
      triggerInputRight: '输入框右侧',
      triggerSessionHeader: '会话标题栏操作',
      triggerSessionHeaderUtils: '会话标题栏工具',
      // A floating button inside the conversation viewport, draggable. Named
      // for where it sits rather than for what it is, because the other four
      // entries in the list are also "where".
      triggerConversationOverlay: '对话区右上角（可拖动）',
      triggerViewportFree: '自由浮动（窗口内任意位置）',
      triggerSize: '入口按钮大小',
      triggerSizeHint: '仅标准模式；可拖动位置可调更大（24–64px），槽位位置最大 48px',
      // ── Right-click menu on the draggable trigger ──
      menuResetPosition: '重置位置',
      menuOffset: '当前位置',
      menuLayer: '层级',
      menuOpacity: '静止时深浅',
      menuCopy: '点击复制',
      menuCopied: '已复制',
      triggerOverlayDragHint: '拖动可调整位置',
      turnRailLeft: '时间线靠左',
      orderEdit: '排序',
      orderDone: '完成',
      // Two keys, not one, because the two tabs have DIFFERENT consequences.
      // The split is by id prefix and is absolute: the Workbench tab holds only
      // `dsh-flash:*` switches, so nothing third-party can ever be in its
      // slice — warning about disabled plugins there would describe something
      // that cannot happen, and imply this plugin's ordering reaches other
      // plugins' switches. The Extensions tab is entirely third-party, so the
      // warning is exactly right there.
      orderReset: '恢复本页签的默认顺序',
      orderResetExt: '恢复本页签的默认顺序（同时清除各插件的记录，包括已禁用的）',
      orderResetShort: '恢复默认顺序',
      // Shown in place of the tab title for ~1.6s after a reset. Phrased as a
      // completed action ("已恢复"), not as a question or a label, because it
      // is a receipt: the click already happened.
      orderResetDone: '本页签顺序已恢复默认',
      // Shown when reorder mode is LEFT, not entered. Ordering is saved on
      // every move, so this states a fact the user cannot otherwise confirm.
      orderSaved: '排序已保存',
      orderHint: '用 ▲▼ 调整分组与开关的先后；排序会自动保存，重装插件后位置仍会恢复',
      // ── Visibility mode ──────────────────────────────────────────────
      // A second mode beside reordering: the same header control area, the same
      // per-tab scope, but it shows/hides rows instead of moving them. It gets
      // its own reset because the two are independent intents — see
      // clearPanelHidden.
      visEdit: '显示/隐藏控件',
      visDone: '完成',
      visHint: '勾选要显示的控件，取消勾选即隐藏；此设置会保存，换浏览器也生效',
      hideRow: '隐藏此项',
      showRow: '显示此项',
      // Editing modes list EVERY registered control, including ones that are not
      // in the normal view. Each such row says which of the two layers removed
      // it, so "I can see it here but not there" is answered on the row itself.
      rowStoodDown: '插件当前未提供此项（仍可排序或隐藏）',
      rowHiddenByUser: '已被你隐藏（在显示/隐藏中恢复）',
      // Names its own scope, like the order reset does: only the hidden rows of
      // THIS tab come back, and the saved ordering is left alone.
      visReset: '恢复本页签的全部控件显示',
      visResetShort: '恢复全部显示',
      visResetDone: '本页签控件已全部显示',
      // Shown when visibility mode is LEFT. Symmetric with `orderSaved`, which
      // is what the reorder toggle says on its way out.
      visSaved: '显示设置已保存',
      moveUp: '上移',
      moveDown: '下移',
      expand: '展开',
      collapse: '收起',
      systemAlerts: '系统告警',
      alertTitle: '告警',
      alertDismissAll: '清除全部',
      // alertHostMem* / alertHostGc* keys moved to dsh-flash-mem-mon
      alertHostQueue: '主机推送告警',
      alertToast: '弹窗通知',
      alertDropdown: '点击展开',
      alertNoActiveAlerts: '当前无活跃告警',
      alertClickToView: '点击查看详情',
      alertDetailTitle: '告警详情',
      alertDetailSeverity: '严重程度',
      alertDetailTime: '时间',
      alertDetailFirstSeen: '首次发现',
      alertDetailEnded: '结束时间',
      alertDetailSource: '监控项',
      alertDetailDismiss: '关闭',
      alertDetailDelete: '删除该告警',
      alertSevInfo: '信息',
      alertSevWarning: '警告',
      alertSevError: '错误',
      alertSevCritical: '严重',
      alertDetailNoMessage: '无详细描述',
      // Active alert list view — opened by the 当前告警 action switch
      alertListTitle: '告警列表',
      alertListCount: '共 {n} 条',
      alertListEmpty: '当前无活跃告警',
      // Past / resolved / dismissed alert history (below the active list)
      alertListHistoryTitle: '告警历史',
      alertListHistoryCount: '{n} 条',
      alertListDismissed: '已关闭',
      alertListResolved: '已解决',
      alertListHistoryClear: '清空',
      alertListDeleteHistory: '删除此记录',
      alertListClearHistory: '清除告警历史',
      // Alert threshold settings — cluster heads
      alertMemCluster: '性能监控',
      alertCtxCluster: '上下文监控',
      alertNetCluster: '网络监控',
      // Monitor config button (shared with companion monitor plugins)
      monitorConfig: '配置',

      // Units
      unitPercent: '%',
      unitMs: 'ms',
      unitTokens: 'tokens',
      unitHours: '小时',
      // Missing companion plugins (2.0.0 moved the monitors and the proxy controls out)
      companionsProxyLabel: '系统代理控制',
      companionsSkinLabel: '皮肤主题',
      companionsAdapterLabel: '工作台适配器',
      companionsMissingLabel: '缺少的配套插件',
      companionsMeta: '未运行 {n} 项',
      companionsStateMissing: '未安装',
      companionsStateUnknown: '状态未知',
      companionsInstallHint: '在 profile 中安装（装完请重启 DSH）：',
      companionsDesktopHint: '此 profile 由 DSH Desktop 独占管理，请用应用内的 Plugins 页面安装。',
      companionsUnknownHint: '「状态未知」表示读不到 profile 的包清单，因此无法确认是否已安装 —— 若上面这条命令没装过，可以直接执行。',
      companionsCopyAction: '复制安装命令',
      companionsDontShow: '不再提示 —— 之后可在标签栏的 ◉ 可见性模式里重新勾选，把这两行找回来',
      companionsCopied: '已复制',
      companionsCopyFailed: '复制失败 —— 请手动选中上面的命令',
      patchDocButton: '编辑 patch 文档',
      patchDocOpening: '打开中…',
      patchDocTitle: '编辑 cordis.patch.yml',
      patchDocEdit: '编辑',
      patchDocDrag: '拖动以移动工具栏',
      patchDocClose: '关闭',
      patchDocSave: '保存',
      patchDocSaving: '保存中…',
      patchDocEmpty: '当前 profile 还没有 cordis.patch.yml —— 保存时将创建它。',
      patchDocMissing: '（不存在，保存时创建）',
      patchDocCurrent: '当前 profile',
      patchDocSaved: '已保存',
      patchDocValidating: '校验中…',
      patchDocValidationPassed: '校验通过',
      patchDocFormat: '格式化',
      patchDocFormatted: '已格式化',
      patchDocUpdated: '更新于',
      patchDocSwitch: '切换 patch 文件…',
      patchDocSaveFailed: '保存失败 —— 请稍后重试',
      patchDocErrorTitle: '校验未通过，未保存',
      patchDocWarnTitle: '已保存（有警告）',
      patchDocErrors: '条错误',
      patchDocWarnings: '条警告',
      patchDocRuleYaml: '文档是合法 YAML',
      patchDocRuleNonEmpty: '文档非空',
      patchDocRuleTopList: '顶层是配置项列表',
      patchDocRuleDupId: '配置项 id 不重复',
      patchDocRuleDisabledBool: 'disabled 为布尔值',
      patchDocRowDisabled: '未启用',
      patchDocRowConfig: '配置被修改',
      patchDocRowSkin: '皮肤插件',
      patchDocRowOfficial: '官方插件',
      patchDocRuleHasEntries: '至少包含一个配置项',
      patchDocRuleEntriesMapped: '每个条目都是合法映射',
      patchDocRuleIdString: '每个条目都有字符串 id',
      patchDocRuleNameString: 'name 为字符串',
      patchDocRuleKnownFields: '无未知字段',
      patchDocRuleOrphan: '无孤儿配置（引用的插件已安装）',
      patchDocChecking: '校验中',
      patchDocPassed: '通过',
      patchDocFailed: '未通过',
      patchDocWarned: '有警告',
      hostLogsLabel: '主机端日志',
      hostLogsClear: '清空主机端日志',
      hostLogsEmpty: '（暂无主机端日志 —— 尚未捕获宿主进程中任何插件的 `ctx.logger` 输出）',
      hostLogsEmptyMeta: '空',
      hostLogsCountMeta: '条',
      hostLogLevelLabel: '日志级别',
      hostLogLevelAll: '全部',
      hostLogLevelError: '错误',
      hostLogLevelWarn: '警告',
      hostLogLevelInfo: '信息',
      hostLogLevelDebug: '调试',
      description: '工作台快捷控制面板，含皮肤切换与布局开关',
    }
    const en = {
      title: 'Quick Control',
      compactOn: 'Switch to compact panel',
      compactOff: 'Switch to full panel',
      builtinGroup: 'Workbench',
      thirdPartyGroup: 'Extensions',
      theme: 'Appearance',
      themeLight: 'Light',
      themeDark: 'Dark',
      themeSystem: 'System',
      on: 'On',
      off: 'Off',
      emptyHint: 'No extension switches yet',
      action: 'Run',
      language: 'Language',
      langZh: '中文',
      langEn: 'English',
      fullscreen: 'Fullscreen',
      recentChange: 'Recent Changes',
      appearanceGroup: 'Appearance',
      layoutGroup: 'Layout',
      systemGroup: 'System',
      sessionLogDownload: 'More Button',
      skin: 'Skin',
      // Title of the inline "skin-theme" cluster row: the one label its two
      // dropdowns share (see `renderInlineCluster`). Names the pair in the order
      // the row draws them — theme first, skin second.
      skinTheme: 'Theme & Skin',
      skinDefault: 'Default',
      closeOnBlur: 'Close on Blur',
      closeOnBlurOff: 'Off',
      closeOnBlurOn: 'On',
      triggerPosition: 'Trigger Position',
      triggerInputLeft: 'Input Left',
      triggerInputRight: 'Input Right',
      triggerSessionHeader: 'Session Header Actions',
      triggerSessionHeaderUtils: 'Session Header Utils',
      triggerConversationOverlay: 'Conversation top-right (draggable)',
      triggerViewportFree: 'Free-floating (anywhere in window)',
      triggerSize: 'Trigger button size',
      triggerSizeHint: 'Standalone mode only; the draggable position allows more (24–64px), a slot position at most 48px',
      // ── Right-click menu on the draggable trigger ──
      menuResetPosition: 'Reset position',
      menuOffset: 'Offset',
      menuLayer: 'Layer',
      menuOpacity: 'Rest opacity',
      menuCopy: 'click to copy',
      menuCopied: 'copied',
      triggerOverlayDragHint: 'drag to reposition',
      turnRailLeft: 'Timeline on the Left',
      orderEdit: 'Reorder',
      orderDone: 'Done',
      orderReset: 'Reset this tab\'s order',
      orderResetExt: 'Reset this tab\'s order (also forgets each plugin\'s saved position, including disabled ones)',
      orderResetShort: 'Reset order',
      orderResetDone: 'This tab\'s order was reset',
      orderSaved: 'Order saved',
      orderHint: 'Use ▲▼ to order groups and switches; the order is saved automatically and plugins keep their place across reinstalls',
      visEdit: 'Show/hide controls',
      visDone: 'Done',
      visHint: 'Tick the controls to show, untick to hide; this is saved and follows you to another browser',
      hideRow: 'Hide this control',
      showRow: 'Show this control',
      // Editing modes list EVERY registered control, including ones that are not
      // in the normal view. Each such row says which of the two layers removed
      // it, so "I can see it here but not there" is answered on the row itself.
      rowStoodDown: 'Not offered right now by its plugin (still orderable and hideable)',
      rowHiddenByUser: 'Hidden by you (restore it in Show/hide)',
      visReset: 'Show every control in this tab again',
      visResetShort: 'Show all',
      visResetDone: 'Every control in this tab is shown',
      visSaved: 'Visibility saved',
      moveUp: 'Move up',
      moveDown: 'Move down',
      expand: 'Expand',
      collapse: 'Collapse',
      systemAlerts: 'System Alerts',
      alertTitle: 'Alerts',
      alertDismissAll: 'Dismiss all',
      // alertHostMem* / alertHostGc* keys moved to dsh-flash-mem-mon
      alertHostQueue: 'Host pushed alert',
      alertToast: 'Toast Notification',
      alertDropdown: 'Click Dropdown',
      alertNoActiveAlerts: 'No active alerts',
      alertClickToView: 'Click to view details',
      alertDetailTitle: 'Alert Details',
      alertDetailSeverity: 'Severity',
      alertDetailTime: 'Time',
      alertDetailFirstSeen: 'First seen',
      alertDetailEnded: 'Ended',
      alertDetailSource: 'Monitor',
      alertDetailDismiss: 'Close',
      alertDetailDelete: 'Delete this alert',
      alertSevInfo: 'Info',
      alertSevWarning: 'Warning',
      alertSevError: 'Error',
      alertSevCritical: 'Critical',
      alertDetailNoMessage: 'No detailed description',
      // Active alert list view — opened by the Active Alerts action switch
      alertListTitle: 'Active Alerts',
      alertListCount: '{n} alerts',
      alertListEmpty: 'No active alerts',
      alertListHistoryTitle: 'Alert History',
      alertListHistoryCount: '{n} records',
      alertListDismissed: 'Dismissed',
      alertListResolved: 'Resolved',
      alertListHistoryClear: 'Clear',
      alertListDeleteHistory: 'Delete this record',
      alertListClearHistory: 'Clear alert history',
      // Alert threshold settings — cluster heads
      alertMemCluster: 'Performance Monitor',
      alertCtxCluster: 'Context Monitor',
      alertNetCluster: 'Network Monitor',
      // Monitor config button (shared with companion monitor plugins)
      monitorConfig: 'Configure',
      // Units
      unitPercent: '%',
      unitMs: 'ms',
      unitTokens: 'tokens',
      unitHours: 'hours',
      // Missing companion plugins (2.0.0 moved the monitors and the proxy controls out)
      companionsProxyLabel: 'System proxy control',
      companionsSkinLabel: 'Skin theme',
      companionsAdapterLabel: 'Workbench adapter',
      companionsMissingLabel: 'Missing companion plugins',
      companionsMeta: '{n} not running',
      companionsStateMissing: 'not installed',
      companionsStateUnknown: 'state unknown',
      companionsInstallHint: 'Install into the profile (restart DSH afterwards):',
      companionsDesktopHint: 'This profile is managed exclusively by DSH Desktop — install from its in-app Plugins page.',
      companionsUnknownHint: '"state unknown" means the profile\'s package list could not be read, so whether it is installed cannot be confirmed — if you have never installed it, the command above is safe to run.',
      companionsCopyAction: 'Copy install command',
      companionsDontShow: "Don't show again — bring these rows back later with the ◉ visibility mode in the tab header",
      companionsCopied: 'Copied',
      companionsCopyFailed: 'Copy failed — select the command above manually',
      patchDocButton: 'Edit patch document',
      patchDocOpening: 'Opening…',
      patchDocTitle: 'Edit cordis.patch.yml',
      patchDocEdit: 'Edit',
      patchDocDrag: 'Drag to move the toolbar',
      patchDocClose: 'Close',
      patchDocSave: 'Save',
      patchDocSaving: 'Saving…',
      patchDocEmpty: 'This profile has no cordis.patch.yml yet — saving will create it.',
      patchDocMissing: ' (missing — created on save)',
      patchDocCurrent: 'current profile',
      patchDocSaved: 'Saved',
      patchDocValidating: 'Validating…',
      patchDocValidationPassed: 'Validation passed',
      patchDocFormat: 'Format',
      patchDocFormatted: 'Formatted',
      patchDocUpdated: 'Updated',
      patchDocSwitch: 'Switch patch file…',
      patchDocSaveFailed: 'Save failed — try again shortly',
      patchDocErrorTitle: 'Validation failed — nothing saved',
      patchDocWarnTitle: 'Saved (with warnings)',
      patchDocErrors: ' error(s)',
      patchDocWarnings: ' warning(s)',
      patchDocRuleYaml: 'Document is valid YAML',
      patchDocRuleNonEmpty: 'Document is not empty',
      patchDocRuleTopList: 'Top level is a list of entries',
      patchDocRuleDupId: 'No duplicate entry ids',
      patchDocRuleDisabledBool: 'disabled is a boolean',
      patchDocRowDisabled: 'Not enabled',
      patchDocRowConfig: 'config modified',
      patchDocRowSkin: 'Skin plugin',
      patchDocRowOfficial: 'Official plugin',
      patchDocRuleHasEntries: 'Contains at least one entry',
      patchDocRuleEntriesMapped: 'Every entry is a mapping',
      patchDocRuleIdString: 'Every entry has a string id',
      patchDocRuleNameString: 'name is a string',
      patchDocRuleKnownFields: 'No unknown fields',
      patchDocRuleOrphan: 'No orphan config (all referenced plugins installed)',
      patchDocChecking: 'checking',
      patchDocPassed: 'passed',
      patchDocFailed: 'failed',
      patchDocWarned: 'warned',
      hostLogsLabel: 'Host-side logs',
      hostLogsClear: 'Clear host-side logs',
      hostLogsEmpty: '(No host-side logs yet — no `ctx.logger` output from any plugin in this host process has been captured)',
      hostLogsEmptyMeta: 'empty',
      hostLogsCountMeta: 'entries',
      hostLogLevelLabel: 'Log level',
      hostLogLevelAll: 'All',
      hostLogLevelError: 'Error',
      hostLogLevelWarn: 'Warning',
      hostLogLevelInfo: 'Info',
      hostLogLevelDebug: 'Debug',
      description: 'Workbench quick-control panel with skin switcher and layout toggles',
    }

    // ── i18n: a proxy over DSH's official locale framework ────────────────
    // The authority is the client Cordis service `locale`, published by
    // @deepseek-ai/dsh-client-locale: it owns the active-locale preference
    // (Host-backed, browser-derived until the Host answers), the dictionary
    // registry, the `locale/change` event, AND `<html lang>` — which is why
    // nothing here reads or writes that attribute any more. A MutationObserver
    // on `<html lang>` was a side channel: it watched an attribute some other
    // plugin owns and inferred a preference from it, so it could not see a
    // switch that had not reached the DOM yet, and it fired for a value nobody
    // had chosen.
    //
    // `t` / `L` / `i18nOptions` keep their published shapes, because the
    // `dshFlashPanel` service hands `{ t, L }` to the `dock-flash` adapter and
    // ~45 imperative call sites read the dictionary outside a React render.
    // `t.getLocale()` and `t.onLocaleChange()` are part of that contract too.
    const LOCALES = { zh, en }
    const FALLBACK_LOCALE = 'en'
    const localeListeners = new Set()

    // ── 1. Active-locale resolution, with a degradation path ──────────────
    // The service may be absent (a composition without dsh-client-locale) or
    // simply not yet provided (module order). Both must still render text, so
    // the fallback mirrors what the official runtime does with no explicit
    // choice: the browser's own language, matched on the primary subtag.
    function resolveFallbackLocale() {
      try {
        if (typeof window === 'undefined') return FALLBACK_LOCALE
        const tags = [].concat(navigator.languages || [], navigator.language || [])
        for (const tag of tags) {
          const primary = String(tag || '').toLowerCase().split('-')[0]
          if (LOCALES[primary]) return primary
        }
      } catch (_) {}
      return FALLBACK_LOCALE
    }

    // The active-locale source. `source.get()` reads the authority; `source.id`
    // tells the runtime WHICH authority answered, so a service that arrives
    // later (module order can hand us nothing at first) can be detected and
    // adopted, and so a lost service can be released back to the fallback.
    let _fallbackLocaleKey = resolveFallbackLocale()
    let _localeSource = {
      id: 'fallback',
      get: () => _fallbackLocaleKey,
    }

    function notifyLocaleChange() {
      localeListeners.forEach((fn) => { try { fn() } catch (_) {} })
    }

    /**
     * Re-point the i18n proxy at DSH's `locale` service: hand the zh/en
     * dictionaries to the official registry under `NS` — the same namespace the
     * slot registration declares, so the shell resolves our strings through the
     * same lookup as its own — and route every read and change notification
     * through the service.
     *
     * Two throws in the official API shape this function:
     *  - `register(ns, dicts)` REJECTS a locale already registered under the
     *    namespace, so a prior binding is always released before a new one is
     *    claimed and the claim is never attempted twice for one service;
     *  - `setLocale(id)` REJECTS an unregistered id, which is why the language
     *    row asks the service for its own list instead of trusting ours.
     *
     * Idempotent, because it is called from two places on the plugin fiber —
     * eagerly, for the case where `locale` is already provided, and again from
     * `ctx.inject(['locale'], …)` for the case where it arrives later. Neither
     * is a second registration.
     *
     * @param {any} localeService - the `locale` service, or undefined to keep
     *   the built-in fallback.
     * @returns {boolean} whether the official service is now in force.
     */
    function bindLocaleService(localeService) {
      let svc = null
      try { svc = typeof localeService === 'function' ? localeService() : localeService } catch (_) { svc = undefined }
      const owns = !!svc && typeof svc.register === 'function' && typeof svc.bind === 'function'
        && typeof svc.getSnapshot === 'function'
      if (!owns) {
        // No service to bind. A read that transiently finds nothing must NOT
        // tear down a working registration, so only the fallback source is
        // refreshed — which is also the first call, where the browser tag may
        // have settled after the module was evaluated.
        if (_localeSource.id !== 'fallback') return false
        const next = resolveFallbackLocale()
        if (next === _fallbackLocaleKey) return false
        _fallbackLocaleKey = next
        notifyLocaleChange()
        return false
      }
      if (_localeSource.id === 'service' && _localeSource.service === svc) return true
      // A different service instance is taking over: give up the old claim on
      // the namespace before making a new one, or the new one would be refused.
      releaseLocaleBinding()
      let disposeRegister = () => {}
      let disposeSubscribe = () => {}
      try {
        disposeRegister = svc.register(NS, { zh, en }) || (() => {})
      } catch (err) {
        console.warn('[dsh-flash] the `locale` service refused our dictionaries — ' +
          'keeping the built-in zh/en tables for this session:', err)
        return false
      }
      if (typeof svc.subscribe === 'function') {
        disposeSubscribe = svc.subscribe(notifyLocaleChange) || (() => {})
      }
      _localeSource = {
        id: 'service',
        service: svc,
        get: () => {
          try { return svc.getSnapshot().active } catch (_) { return undefined }
        },
        dispose: () => {
          try { disposeSubscribe() } catch (_) {}
          try { disposeRegister() } catch (_) {}
        },
      }
      notifyLocaleChange()
      return true
    }

    /**
     * Undo whatever dictionary registration is in force and fall back.
     *
     * The single release lives on the PLUGIN fiber, deliberately: the watchers
     * that adopt the service (the slots trigger, the claim/release cycle) come
     * and go many times per session, and re-claiming the namespace on each
     * remount is exactly what `register`'s duplicate guard punishes. One
     * claim, one release, both scoped to the plugin.
     */
    function releaseLocaleBinding() {
      const source = _localeSource
      if (source.id !== 'service') return
      _localeSource = { id: 'fallback', get: () => _fallbackLocaleKey }
      try { source.dispose() } catch (_) {}
    }

    // ── 2. The read / write / subscribe surface ───────────────────────────
    /** Current locale key ('zh' | 'en'), whatever authority is in force. */
    function currentLocaleKey() {
      const active = _localeSource.get()
      return LOCALES[active] ? active : FALLBACK_LOCALE
    }

    /** Translate a key using the current locale. */
    function t(k) {
      if (_localeSource.id === 'service') {
        try {
          const bound = _localeSource.service.bind(NS)
          const value = bound(k)
          // The official lookup ends at the key itself; ours ends at the en
          // dictionary, so a zh-only key still reads as English rather than
          // as its own name.
          if (value !== undefined && value !== k) return value
        } catch (_) {}
      }
      const dict = LOCALES[currentLocaleKey()] || LOCALES[FALLBACK_LOCALE]
      return dict[k] || LOCALES[FALLBACK_LOCALE][k] || k
    }

    /** Get the current locale key ('zh' | 'en'). */
    t.getLocale = currentLocaleKey

    /**
     * Set the active locale — through whatever authority is in force, never
     * through a copy of it. With the official service bound this is a single
     * `setLocale` on the service: it validates the id against ITS OWN locale
     * list (an unregistered one is REJECTED, hence the guard), publishes the new
     * snapshot, syncs `<html lang>`, persists the preference to the Host, and
     * notifies us back through the subscription below. Writing a second local
     * key beside that is the drift this whole block exists to remove, so there
     * is exactly one writer per state and `t()` is a read of the authority.
     *
     * With no service, this keeps the standalone fallback reactive — which is
     * also what makes the language row do something in a composition that has
     * no locale plugin at all.
     */
    t.setLocale = (key) => {
      if (!LOCALES[key]) return
      if (_localeSource.id === 'service') {
        const svc = _localeSource.service
        let known = true
        try {
          const list = svc.getSnapshot().locales
          known = Array.isArray(list) ? list.some((l) => l && l.id === key) : true
        } catch (_) {}
        if (!known) return
        // `setLocale` also WRITES the preference to the Host, so a rejected
        // promise here is a failed persist, not a failed switch — the local
        // snapshot already moved. Swallow it, but say so.
        try {
          const result = svc.setLocale(key)
          if (result && typeof result.catch === 'function') {
            result.catch((err) => console.warn('[dsh-flash] the locale preference could not be saved:', err))
          }
        } catch (err) {
          console.warn('[dsh-flash] the `locale` service refused "' + key + '":', err)
        }
        return
      }
      if (key === _fallbackLocaleKey) return
      _fallbackLocaleKey = key
      notifyLocaleChange()
    }

    /** Subscribe to locale changes; returns a disposer. */
    t.onLocaleChange = (fn) => {
      localeListeners.add(fn)
      return () => { localeListeners.delete(fn) }
    }

    /** Functional i18n label — guarantees a reactive () => t(key) wrapper.
     *  Use for every user-visible label (switch label, option label, title).
     *  Never write `() => t('key')` directly — L() makes the intent explicit
     *  and eliminates the risk of accidentally using a static `t('key')`. */
    function L(key) { return () => t(key) }

    /** Build an option array from [i18nKey, value] pairs.
     *  Each option gets a functional label via L(), ensuring language
     *  switches propagate to select/buttongroup options. */
    function i18nOptions(pairs) {
      return pairs.map(function (pair) { return { label: L(pair[0]), value: pair[1] } })
    }

    // DSH-style dropdown option plumbing — implemented by <team>.
    // `opt` is one entry from a switch's options[]: may be a string label, an
    // object {value,label}, or an object with a `format` renderer.
    // The canonical dsh-flash option shape is `{ value, label }` with `label` a
    // string or `() => string` (see renderSelectSwitch / renderButtonGroupSwitch);
    // `format` is switch-level on slider/number types, NOT per-option — so the
    // `format` branch here is best-effort for other callers, and the real
    // switching key is `opt.value` (option object), never a formatted display.
    function optionLabelFor(opt, value) {
      if (opt && typeof opt.format === 'function') return opt.format(value)
      if (opt && typeof opt.label === 'function') return opt.label()
      if (opt && opt.label !== undefined) return opt.label
      if (opt && opt.label === undefined && 'value' in (opt||{})) return opt.value
      return opt == null ? '' : String(opt)
    }
    function optionValueFor(opt) {
      if (opt && typeof opt === 'object' && 'value' in opt) return opt.value
      return String(opt) // string-label options: value is the string itself
    }
//#endregion ───────────────────────────────────────────────────────────────────

    // ── Styling contract / 样式契约 ─────────────────────────────────────
//#region Styles ───────────────────────────────────────────────────────────────
    // Aligned with @deepseek-ai/dsh-client-ui-primitives and dsh-client-ui-theme tokens.
    // Radius: R.xs/sm/md/lg/xl/panel → --dsw-radius-*
    // Elevation: E.soft/panel/prominent → --dsw-elevation-*
    // Colors: --dsw-alias-* tokens (theme-aware, no hardcoded fallbacks needed on DSH ≥0.1.7)
    // All colors MUST go through --dsw-alias-* design tokens (official DSH Web
    // styling contract); literal colors only as fallbacks for hosts predating
    // the alias table. Never write [data-theme] selectors.

    const R = {
      xs: 'var(--dsw-radius-xs, 4px)',
      sm: 'var(--dsw-radius-sm, 8px)',
      md: 'var(--dsw-radius-md, 12px)',
      lg: 'var(--dsw-radius-lg, 16px)',
      xl: 'var(--dsw-radius-xl, 20px)',
      panel: 'var(--dsw-radius-panel, 28px)',
    }
    const E = {
      soft: 'var(--dsw-elevation-soft, 0 0 0 0.5px var(--dsw-alias-border-l4, #0003), 0 4px 16px 0 rgba(0,0,0,.03), 0 0 24px 0 rgba(0,0,0,.03))',
      panel: 'var(--dsw-elevation-panel, 0 0 0 0.5px var(--dsw-alias-border-l4, #0003), 0 3px 8px 0 rgba(0,0,0,.03), 0 0 16px 0 rgba(0,0,0,.02))',
      prominent: 'var(--dsw-elevation-prominent, 0 0 0 0.5px var(--dsw-alias-border-l4, #0003), 0 3px 8px 0 rgba(0,0,0,.04), 0 0 20px 0 rgba(0,0,0,.05))',
    }
    const F = {
      ring: 'var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary, #4176e6))',
      offset: 2,
    }

    // The tab cards' hairline, stated ONCE, and declared by EVERY tab-header style.
    //
    // A tab header SWAPS its style object on the same element (`tabPageHeaderOpen` <-> one of the
    // closed ones), and React diffs style objects KEY BY KEY: a key present in the old object and
    // absent from the new one is written as `''`, and that clears the longhands a `border`
    // shorthand had set. `border` itself is byte-identical in both objects, so React SKIPS
    // re-applying it — nothing puts the edge back. The collapsed header therefore lost its bottom
    // border, and only when it had been open first: rendering collapsed from a fresh mount was
    // always fine, which is why reading the declarations or looking at a static render shows
    // nothing wrong.
    //
    // MEASURED (headless Chrome, 2x, identical markup): the fresh card `top=1px bottom=1px`; the
    // same card reached by open -> collapsed `top=1px bottom=0px`, with no `border-bottom` in its
    // inline style at all. The rule that follows: **two style objects that swap on one element
    // must declare the same keys** — which sharing this constant makes structural rather than a
    // comment.
    const TAB_HAIRLINE = '0.5px solid var(--dsw-alias-border-l4, #0003)'

    const S = {
      root: {
        // Establish our own stacking context. Without this the panel is a plain
        // static block, so ANY positioned sibling inside dock-base's
        // `.dsh-wb-root` paints over it — dock-git's `.dg-graph` is only
        // `position:absolute; z-index:2` yet was still covering the panel
        // (see AGENTS.md, "Stacking: why this panel needs its own context").
        //
        // 10 is deliberate, not arbitrary: it beats in-content escapees like
        // `.dg-graph` (2) while staying BELOW dock-base's floating windows
        // (`--dsh-wb-floating`, z-index 70), so dock-base's own precedence
        // (floating above docked panels) is preserved rather than inverted.
        position: 'relative',
        zIndex: 10,
        // Flex column layout: the scrollable body contains per-tab
        // (header + body) groups that scroll together. Only the panel
        // title bar (provided by dock-base or standalone floatingHead)
        // stays fixed above.
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        // Fill the parent container (dock-base sidebar panel, floating window,
        // or standalone reactRoot). Both flex:1 and height:100% are declared
        // because the two parent shapes need different mechanisms:
        //   - Standalone mode: the parent is reactRoot (flex:1, no height),
        //     so flex:1 is what constrains this element.
        //   - Workbench mode: dock-base's panel slot may use a block layout
        //     with a definite height, so height:100% is what constrains it.
        // minHeight:0 allows the flex item to shrink below its content height,
        // which is what gives panelBody a constrained height so overflowY:auto
        // engages. Without it the default min-height:auto means "never smaller
        // than my content" and the body never scrolls.
        flex: '1',
        height: '100%',
        minHeight: '0',
        // Padding lives entirely on S.panelBody now (the single scrollable
        // section that holds alert bar + tab headers + tab bodies).
        padding: '0',
        color: 'var(--dsw-alias-label-primary, #c9d1d9)',
        fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
        fontSize: '12px',
        lineHeight: '1.5',
        // `box-sizing: border-box` is load-bearing: without it the 12px side
        // padding sits OUTSIDE minWidth, so the box could never be narrower than
        // 240 + 24 = 264px — and in workbench mode the sidebar is dock-base's,
        // which the user can drag narrower than that. The panel then refused to
        // shrink and the overflow surfaced as a horizontal scrollbar.
        boxSizing: 'border-box',
        // `min-width: 0` rather than a pixel floor: the floor's job is done by
        // the CONTENT, and any fixed floor re-creates the same overflow as soon
        // as the container is narrower than it.
        minWidth: '0',
        maxWidth: '100%',
      },
      // Scrollable body section: alert bar + per-tab (header + body) groups
      // all scroll together. Only the panel title bar (provided by dock-base
      // or the standalone floatingHead) stays fixed above this area.
      panelBody: {
        flex: '1',
        overflowY: 'auto',
        overflowX: 'hidden',
        // minHeight: 0 allows the flex item to shrink below its content height
        minHeight: '0',
        padding: '8px 6px 12px',
        // DSH-native scrollbar tokens (thin, subtle thumb over layering bg).
        scrollbarWidth: 'thin',
        scrollbarColor: 'var(--dsw-alias-scrollbar-bg-l1, #ccc) var(--dsw-alias-bg-layer-2, transparent)',
      },
      // An inline cluster in compact mode keeps its ROWS but not its card: the mode is defined by
      // having no borders, and a bordered box around two dropdowns was the one piece of chrome it
      // still drew. The rows are what carry the meaning here, not the box.
      clusterCardMinimal: {
        border: 'none',
        background: 'transparent',
        padding: '2px 0',
        marginBottom: '4px',
      },
      // The compact panel's body: same scroller, but no visible scrollbar and tighter edges.
      // Hiding the scrollbar is NOT disabling scrolling — the wheel still scrolls, and the rule
      // injected beside the number-input style covers WebKit, where `scrollbar-width` is ignored.
      panelBodyMinimal: {
        flex: '1',
        overflowY: 'auto',
        overflowX: 'hidden',
        minHeight: '0',
        padding: '4px 4px 6px',
        scrollbarWidth: 'none',
        msOverflowStyle: 'none',
      },
      // A tab in compact mode: the glyph IS the tab. Sized as a full-width strip so the whole row
      // stays a comfortable target — the label it lost would otherwise be the only hit area.
      tabChip: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '5px 0',
        marginBottom: '3px',
        cursor: 'pointer',
        userSelect: 'none',
        borderRadius: R.sm,
        background: 'transparent',
        color: 'var(--dsw-alias-label-secondary, #666)',
        transition: 'background 0.15s, color 0.15s',
      },
      tabChipOpen: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '5px 0',
        marginBottom: '3px',
        cursor: 'pointer',
        userSelect: 'none',
        borderRadius: R.sm,
        background: 'var(--dsw-alias-bg-layer-1, #fff)',
        color: 'var(--dsw-alias-label-primary, #111)',
        transition: 'background 0.15s, color 0.15s',
      },
      // The row the compact panel's tab chips live in, ABOVE the scroller. `flex: none` is the
      // whole point: `S.root` is a flex COLUMN and the body below is `flex: 1`, so a strip that
      // kept the default `flex: 0 1 auto` would be SQUEEZED by a long list rather than staying
      // put — which is exactly the defect this row replaces (a chip scrolling away with the rows
      // it switches is no longer an entry point).
      tabStrip: {
        display: 'flex',
        flex: 'none',
        gap: '3px',
        padding: '4px 4px 0',
      },
      // A chip inside that row. Equal shares (`flex: 1 1 0`), because one chip alone has to read
      // as a tab bar rather than as a stray button in the top-left corner.
      tabStripChip: {
        flex: '1 1 0',
        minWidth: 0,
      },
      // The open tab's body in compact mode: no card at all. The rows sit directly on the panel
      // background, which is what "no borders" has to mean for this to look like one surface
      // rather than a bordered card inside a borderless one.
      tabPageBodyMinimal: {
        padding: '2px 2px 6px',
        background: 'transparent',
      },
      panelCloseBtn: {
        border: 0,
        borderRadius: R.sm,
        background: 'transparent',
        color: 'inherit',
        cursor: 'pointer',
        fontSize: '18px',
        lineHeight: 1,
        padding: '3px 8px',
      },
      switchRow: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        marginBottom: '6px',
        minHeight: '22px',
        // `space-between` pushes the two apart but guarantees NOTHING when they meet, so a narrow
        // row put the label hard against the dropdown. MEASURED in a docked panel at 200px before
        // this: the label wrapped to two lines and the gap between it and the select was 0px.
        columnGap: '8px',
      },
      // The compact strip rows carry NO vertical margin of their own — spacing there comes
      // entirely from the group/cluster container's `gap`. A row that kept `switchRow`'s
      // bottom margin would ADD it to the flex `gap` (16px between two number rows inside
      // the system-alerts cluster), which is exactly the uneven rhythm this mode must not
      // have. Same key set as `switchRow` (only `marginBottom` differs) so no key-set swap
      // can clear an edge when React diffs a row that changed mode.
      compactRow: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        marginBottom: '0px',
        minHeight: '22px',
        columnGap: '8px',
      },
      // sliderRow and numberRow are nested INSIDE a switchRow/compactRow, so their own
      // bottom margin (8px, tuned for the roomy full panel) must collapse to 0 in the
      // compact strip too or it double-counts against the cluster/group `gap`.
      compactSliderRow: {
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        marginBottom: '0px',
        minWidth: 0,
      },
      compactNumberRow: {
        display: 'flex',
        alignItems: 'center',
        gap: '6px',
        marginBottom: '0px',
        minWidth: 0,
      },
      switchLabel: {
        display: 'flex',
        alignItems: 'center',
        gap: '6px',
        color: 'var(--dsw-alias-label-primary, #c9d1d9)',
        fontSize: '12px',
        flex: 1,
        minWidth: 0,
      },
      switchIcon: {
        fontSize: '13px',
        width: '18px',
        textAlign: 'center',
        flexShrink: 0,
      },
      // The row's own name. It ellipsizes rather than wrapping, for the same reason
      // `switchSubtitle` does: a squeezed label reading "触发位 / 置" looks broken, while "触发…"
      // with the full text in its `title` is still a name. `minWidth: 0` is what lets a flex item
      // go below its content width instead of pushing into the control beside it.
      switchLabelText: {
        whiteSpace: 'nowrap',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        minWidth: 0,
      },
      switchSubtitle: {
        color: 'var(--dsw-alias-label-secondary, #8b949e)',
        fontSize: '10px',
        marginTop: '1px',
        lineHeight: 1.3,
        whiteSpace: 'nowrap',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
      },
      // Full-width variant of switchSubtitle, used when a switch sets
      // `subtitleBlock: true`. The inline variant must ellipsize to share the row
      // with the control, which silently hides the tail of a long value — for a
      // URL that meant the informative part was exactly what got cut off. This
      // variant gets its own line and wraps instead.
      // `paddingLeft` aligns it under the label text (icon column 18px + 6px gap).
      switchSubtitleBlock: {
        color: 'var(--dsw-alias-label-secondary, #8b949e)',
        fontSize: '10px',
        lineHeight: 1.5,
        marginTop: '-3px',
        marginBottom: '7px',
        paddingLeft: '24px',
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
        whiteSpace: 'pre-wrap',
        wordBreak: 'break-all',
      },
      infoIcon: {
        fontSize: '11px',
        opacity: 0.5,
        flexShrink: 0,
        lineHeight: 1,
        // `display: inline-flex` + `justifyContent/alignItems` turns the glyph
        // into a box the line can actually size. As a bare inline span with
        // `line-height: 1` the line box was 11px tall while the glyph needed
        // 13px, so it overflowed its own row by 2px — invisible to the eye and
        // exactly the kind of thing the overflow probe exists to catch.
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        height: '13px',
      },
      // Read-only multi-line output block (`log` switch type). Unlike the
      // changelog it does not expire after 30s, so a report stays on screen
      // until it is replaced by the next run.
      logBlock: {
        marginBottom: '8px',
        border: '1px solid var(--dsw-alias-border-l1, #30363d)',
        borderRadius: R.xs,
        background: 'var(--dsw-alias-bg-layer-1, #0d1117)',
        overflow: 'hidden',
      },
      logHead: {
        display: 'flex',
        alignItems: 'center',
        gap: '6px',
        padding: '4px 8px',
        fontSize: '11px',
        color: 'var(--dsw-alias-label-secondary, #8b949e)',
        borderBottom: '1px solid var(--dsw-alias-border-l1, #30363d)',
      },
      logMeta: {
        marginLeft: 'auto',
        fontSize: '10px',
        opacity: 0.8,
        whiteSpace: 'nowrap',
      },
      logClearBtn: {
        border: 'none',
        background: 'transparent',
        color: 'inherit',
        cursor: 'pointer',
        fontSize: '11px',
        lineHeight: 1,
        padding: '0 2px',
        opacity: 0.7,
      },
      logBody: {
        margin: 0,
        padding: '6px 8px',
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
        fontSize: '10px',
        lineHeight: 1.5,
        color: 'var(--dsw-alias-label-primary, #c9d1d9)',
        whiteSpace: 'pre-wrap',
        wordBreak: 'break-all',
        maxHeight: '190px',
        overflowY: 'auto',
        scrollbarWidth: 'thin',
        scrollbarColor: 'var(--dsw-alias-scrollbar-bg-l1, #ccc) var(--dsw-alias-bg-layer-2, transparent)',
      },
      value: {
        color: 'var(--dsw-alias-label-secondary, #8b949e)',
        fontSize: '11px',
        // A slider's value label is a flex sibling of the <input type=range>, so as
        // the digits change (9% → 100%, or 32 → 64 px) the text's width reflows the
        // row and the slider itself shifts — the "视觉抖动". The length must be
        // reserved UP FRONT: a fixed width with `flex: none` so the box can neither
        // shrink nor stretch, `nowrap` so it never wraps, and ellipsis so a
        // plugin-provided label wider than the reservation cannot grow the box. The
        // reservation is sized for the widest BUILT-IN label ("64 px" at 11px).
        // The label sits LEFT of the slider (value-first layout), so it is
        // right-aligned within its reserved box to sit FLUSH against the slider
        // — a left-aligned label leaves the un-used box width as a gap between
        // the digits and the control, which reads as "far away".
        width: '44px',
        flex: 'none',
        textAlign: 'right',
        whiteSpace: 'nowrap',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
      },
      slider: {
        // `flex: 0 1 auto` rather than `flexShrink: 0`: the control may narrow
        // when the container is too small, and `minWidth` stops it collapsing
        // into an unusable sliver — which is what `flexShrink: 0` was
        // protecting against, at the cost of making the panel unable to fit a
        // narrow sidebar.
        width: '100px',
        minWidth: '56px',
        flex: '0 1 auto',
        accentColor: 'var(--dsw-alias-brand-primary, #000)',
        cursor: 'pointer',
      },
      sliderRow: {
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        marginBottom: '8px',
        // A flex ITEM's default `min-width: auto` means "never narrower than
        // my content", so without this the row refuses to shrink and pushes
        // the panel wider than dock-base's sidebar. The controls inside keep
        // their own sizing; this only lets the BOX give way.
        minWidth: 0,
      },
      // DSH SegmentedControl.module.css: track with bg=interactive-bg-hover,
      // indicator slides under the selected tab (bg-layer-1 + elevation-soft).
      btnGroup: {
        position: 'relative',
        display: 'inline-grid',
        gridAutoFlow: 'column',
        gridAutoColumns: '1fr',
        gap: '2px',
        padding: '4px',
        borderRadius: R.md,
        background: 'var(--dsw-alias-interactive-bg-hover, #2631480f)',
        flexShrink: 0,
        // No-op in the full panel (flexShrink 0 means this box never shrinks
        // there) because the compact variant must swap in with the SAME key
        // set — the width let-up `minWidth: 0` provides is the whole point
        // downstream in a narrow compact pane.
        minWidth: 0,
      },
      btnGroupIndicator: {
        position: 'absolute',
        top: '4px',
        left: '4px',
        height: 'calc(100% - 8px)',
        border: 0,
        borderRadius: R.sm,
        background: 'var(--dsw-alias-bg-layer-1, #fff)',
        boxShadow: E.soft,
        transition: 'transform 160ms ease',
        pointerEvents: 'none',
      },
      btn: {
        position: 'relative',
        zIndex: 1,
        height: '28px',
        padding: '0 16px',
        fontSize: '12px',
        lineHeight: '18px',
        fontWeight: 500,
        border: 0,
        borderRadius: R.sm,
        background: 'transparent',
        color: 'var(--dsw-alias-label-secondary, #cfd3d6)',
        cursor: 'pointer',
        transition: 'color 120ms ease',
        whiteSpace: 'nowrap',
      },
      btnActive: {
        position: 'relative',
        zIndex: 1,
        height: '28px',
        padding: '0 16px',
        fontSize: '12px',
        lineHeight: '18px',
        fontWeight: 500,
        border: 0,
        borderRadius: R.sm,
        background: 'transparent',
        color: 'var(--dsw-alias-label-primary, #f9fafb)',
        cursor: 'pointer',
        transition: 'color 120ms ease',
        whiteSpace: 'nowrap',
      },
      // ── Compact-mode button group ─────────────────────────────────────
      // The full panel keeps the group at its intrinsic width (flexShrink 0,
      // minWidth 0 is inert there). A narrow compact pane (~150px) leaves a
      // row only ~144px wide, and a centered iconless group's two nowrap
      // labels — the language switcher's 中文/English — measured ~143px: it
      // overflowed. These variants let the box give way: flexShrink 1 so the
      // flex row may shrink it, minmax(0,1fr) tracks (and minWidth 0 from the
      // base) so the grid shrinks below the buttons' intrinsic text, and a
      // tighter 10px button padding to clear the measured widths with margin.
      // Each is a strict superset of its full-mode counterpart — the key sets
      // are identical, so swapping base↔compact across a mode change cannot
      // strip an edge (React diffs style objects key by key).
      btnGroupCompact: {
        position: 'relative',
        display: 'inline-grid',
        gridAutoFlow: 'column',
        gridAutoColumns: 'minmax(0, 1fr)',
        gap: '2px',
        padding: '3px',
        borderRadius: R.md,
        background: 'var(--dsw-alias-interactive-bg-hover, #2631480f)',
        flexShrink: 1,
        minWidth: 0,
      },
      btnCompact: {
        position: 'relative',
        zIndex: 1,
        height: '26px',
        padding: '0 10px',
        fontSize: '12px',
        lineHeight: '18px',
        fontWeight: 500,
        border: 0,
        borderRadius: R.sm,
        background: 'transparent',
        color: 'var(--dsw-alias-label-secondary, #cfd3d6)',
        cursor: 'pointer',
        transition: 'color 120ms ease',
        whiteSpace: 'nowrap',
      },
      btnActiveCompact: {
        position: 'relative',
        zIndex: 1,
        height: '26px',
        padding: '0 10px',
        fontSize: '12px',
        lineHeight: '18px',
        fontWeight: 500,
        border: 0,
        borderRadius: R.sm,
        background: 'transparent',
        color: 'var(--dsw-alias-label-primary, #f9fafb)',
        cursor: 'pointer',
        transition: 'color 120ms ease',
        whiteSpace: 'nowrap',
      },
      // DSH Input.module.css: 32px height, 0.5px border, radius-md,
      // bg-layer-1, focus→state-business-primary border.
      selectInput: {
        height: '32px',
        padding: '0 28px 0 10px',
        fontSize: '13px',
        lineHeight: '20px',
        border: '0.5px solid var(--dsw-alias-border-l4, #0003)',
        borderRadius: R.md,
        background: 'var(--dsw-alias-bg-layer-1, #fff)',
        color: 'var(--dsw-alias-label-primary, #000)',
        cursor: 'pointer',
        // Same reasoning as the slider: shrinkable, but never below a usable
        // width. `minWidth: 0` is what actually permits shrinking — a flex
        // item's default `min-width: auto` keeps it at content width no matter
        // what `flex-shrink` says.
        flex: '0 1 auto',
        minWidth: 0,
        maxWidth: '150px',
        // Focus feedback comes from the injected `:focus-visible` ring
        // (data-dsh-flash-focus) — no unconditional `outline: none` here.
        transition: 'border-color 0.15s',
        // DSH-style dropdown arrow via background image + right padding
        appearance: 'none',
        WebkitAppearance: 'none',
        MozAppearance: 'none',
        backgroundImage: 'url("data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'12\' height=\'12\' viewBox=\'0 0 16 16\' fill=\'none\'%3E%3Cpath d=\'M4 6l4 4 4-4\' stroke=\'%238b949e\' stroke-width=\'1.5\' stroke-linecap=\'round\' stroke-linejoin=\'round\'/%3E%3C/svg%3E")',
        backgroundRepeat: 'no-repeat',
        backgroundPosition: 'right 8px center',
        backgroundSize: '12px',
      },
      // ── DSH-style custom dropdown (DSHSelectDropdown) ───────────────────
      // Closed control for a regular switch `select` (32px — same surface as
      // S.selectInput). The chevron is a real <svg> child in a fixed flex-none
      // box rather than a background image, and focus feedback comes from the
      // injected `:focus-visible` ring (data-dsh-flash-focus).
      selectButton: {
        height: '32px',
        padding: '0 4px 0 10px',
        fontSize: '13px',
        lineHeight: '20px',
        border: '0.5px solid var(--dsw-alias-border-l4, #0003)',
        borderRadius: R.md,
        background: 'var(--dsw-alias-bg-layer-1, #fff)',
        color: 'var(--dsw-alias-label-primary, #000)',
        cursor: 'pointer',
        display: 'inline-flex',
        alignItems: 'center',
        gap: '6px',
        flex: '0 1 auto',
        minWidth: 0,
        maxWidth: '150px',
        boxSizing: 'border-box',
        transition: 'border-color 0.15s, background-color 0.15s',
      },
      // Compact variant for inline filter dropdowns (28px height).
      selectButtonCompact: {
        height: '28px',
        padding: '0 2px 0 8px',
        fontSize: '12px',
        lineHeight: '18px',
        border: '0.5px solid var(--dsw-alias-border-l4, #0003)',
        borderRadius: R.md,
        background: 'var(--dsw-alias-bg-layer-1, #fff)',
        color: 'var(--dsw-alias-label-primary, #000)',
        cursor: 'pointer',
        display: 'inline-flex',
        alignItems: 'center',
        gap: '4px',
        flex: '0 1 auto',
        minWidth: 0,
        maxWidth: '130px',
        boxSizing: 'border-box',
        transition: 'border-color 0.15s, background-color 0.15s',
      },
      selectValueText: {
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
        flex: '1 1 auto',
        minWidth: 0,
        textAlign: 'left',
      },
      selectChevron: {
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: '22px',
        height: '100%',
        flex: 'none',
      },
      selectChevronCompact: {
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: '18px',
        height: '100%',
        flex: 'none',
      },
      // Popover option list — a real React-mangled portal, same surface as the
      // existing dsh-flash overlay menus (bg-layer-2 + border-l4 + E.soft).
      selectMenuList: {
        position: 'fixed',
        // Static default for the WORKBENCH panel: it clears S.root (z10) and the
        // host modal (1000). Overridden string per render to `_dropdownZIndex`
        // (raised above the STANDALONE panel's own `triggerLayer`) — see the
        // DSHSelectDropdown region.
        zIndex: '1100',
        minWidth: '144px',
        maxWidth: '240px',
        maxHeight: '280px',
        overflowY: 'auto',
        padding: '4px',
        borderRadius: R.md,
        background: 'var(--dsw-alias-bg-layer-2, #ffffff)',
        border: '0.5px solid var(--dsw-alias-border-l4, #0003)',
        boxShadow: E.soft,
        fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
        fontSize: '13px',
        color: 'var(--dsw-alias-label-primary, #000)',
        boxSizing: 'border-box',
        listStyle: 'none',
        margin: 0,
      },
      selectOptionRow: {
        display: 'inline-flex',
        alignItems: 'center',
        gap: '8px',
        padding: '5px 10px',
        borderRadius: R.sm,
        fontSize: '13px',
        lineHeight: 1.5,
        userSelect: 'none',
        cursor: 'pointer',
        color: 'var(--dsw-alias-label-primary, #000)',
        width: '100%',
        boxSizing: 'border-box',
      },
      selectOptionTick: {
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: '16px',
        flex: 'none',
      },
      numberInput: {
        height: '32px',
        padding: '0 8px',
        fontSize: '12px',
        border: '0.5px solid var(--dsw-alias-border-l4, #0003)',
        borderRadius: R.md,
        background: 'var(--dsw-alias-bg-layer-1, #fff)',
        color: 'var(--dsw-alias-label-primary, #000)',
        width: '64px',
        minWidth: '48px',
        maxWidth: '80px',
        textAlign: 'right',
        // Focus feedback comes from the injected `:focus-visible` ring
        // (data-dsh-flash-focus) — no unconditional `outline: none` here.
        transition: 'border-color 0.15s',
        // Hide the native spin buttons for a cleaner look
        MozAppearance: 'textfield',
        // Hide spin buttons in WebKit (Chrome/Safari)
        // These are applied via the inline style; the pseudo-element
        // selectors cannot be set inline, so we use a CSS class trick
        // via the `webkit-spin` class below.
      },
      numberRow: {
        display: 'flex',
        alignItems: 'center',
        gap: '6px',
        marginBottom: '8px',
        minWidth: 0,
      },
      numberHint: {
        color: 'var(--dsw-alias-label-secondary, #8b949e)',
        fontSize: '11px',
        whiteSpace: 'nowrap',
      },
      // DSH Button.module.css: outline variant (0.5px border-l3) for sm size
      // (28px height, radius-sm). Ghost hover=interactive-bg-hover.
      btnAction: {
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        height: '28px',
        padding: '0 10px',
        fontSize: '12px',
        lineHeight: '18px',
        border: '0.5px solid var(--dsw-alias-border-l3, #0003)',
        borderRadius: R.sm,
        background: 'transparent',
        color: 'var(--dsw-alias-label-primary, #000)',
        cursor: 'pointer',
        transition: 'background 0.15s',
        whiteSpace: 'nowrap',
      },
      // DSH Switch.module.css: 36×20 track, 2px padding, no border,
      // borderRadius 999px (pill), thumb uses transform not left/top.
      toggle: {
        position: 'relative',
        width: '36px',
        height: '20px',
        padding: '2px',
        border: 0,
        borderRadius: '999px',
        background: 'var(--dsw-alias-border-l3, #0000001f)',
        cursor: 'pointer',
        transition: 'background 0.2s',
        flexShrink: 0,
        boxSizing: 'border-box',
      },
      toggleOn: {
        position: 'relative',
        width: '36px',
        height: '20px',
        padding: '2px',
        border: 0,
        borderRadius: '999px',
        background: 'var(--dsw-alias-brand-primary, #000)',
        cursor: 'pointer',
        transition: 'background 0.2s',
        flexShrink: 0,
        boxSizing: 'border-box',
      },
      toggleThumb: {
        display: 'block',
        width: '16px',
        height: '16px',
        borderRadius: '50%',
        background: 'var(--dsw-alias-label-primary-foreground, #fff)',
        transition: 'transform 120ms ease',
        transform: 'translateX(0)',
      },
      toggleThumbOn: {
        display: 'block',
        width: '16px',
        height: '16px',
        borderRadius: '50%',
        background: 'var(--dsw-alias-label-primary-foreground, #fff)',
        transition: 'transform 120ms ease',
        transform: 'translateX(16px)',
      },
      emptyHint: {
        color: 'var(--dsw-alias-label-secondary, #8b949e)',
        fontSize: '12px',
        fontStyle: 'italic',
        padding: '4px 0',
      },
      sourceTag: {
        fontSize: '10px',
        color: 'var(--dsw-alias-label-secondary, #8b949e)',
        background: 'var(--dsw-alias-bg-layer-2, #161b22)',
        padding: '1px 5px',
        borderRadius: R.sm,
        marginLeft: '6px',
      },
      changeLogEntry: {
        display: 'flex',
        alignItems: 'center',
        gap: '4px',
        marginBottom: '2px',
        fontSize: '11px',
        color: 'var(--dsw-alias-label-secondary, #8b949e)',
        lineHeight: '1.4',
        animation: 'dockFlashFadeIn 0.3s ease',
      },
      changeLogIcon: {
        fontSize: '11px',
        width: '14px',
        textAlign: 'center',
        flexShrink: 0,
      },
      changeLogLabel: {
        fontWeight: '500',
        flexShrink: 0,
        color: 'var(--dsw-alias-label-primary, #c9d1d9)',
      },
      changeLogArrow: {
        color: 'var(--dsw-alias-button-primary-fill, #58a6ff)',
        margin: '0 3px',
        fontWeight: '600',
        flexShrink: 0,
      },
      changeLogOld: {
        textDecoration: 'line-through',
        opacity: '0.6',
      },
      changeLogNew: {
        color: 'var(--dsw-alias-label-primary, #c9d1d9)',
        fontWeight: '500',
      },
      subGroupTitle: {
        fontSize: '11px',
        fontWeight: '600',
        letterSpacing: '0.3px',
        color: 'var(--dsw-alias-label-secondary, #8b949e)',
        marginTop: '8px',
        marginBottom: '5px',
        paddingBottom: '2px',
        textAlign: 'center',
        opacity: '0.7',
      },
      subGroupTitleFirst: {
        fontSize: '11px',
        fontWeight: '600',
        letterSpacing: '0.3px',
        color: 'var(--dsw-alias-label-secondary, #8b949e)',
        marginTop: '0',
        marginBottom: '5px',
        paddingBottom: '2px',
        textAlign: 'center',
        opacity: '0.7',
      },
      compactToggleGrid: {
        display: 'flex',
        flexDirection: 'column',
        gap: '4px',
        marginBottom: '6px',
      },
      // Compact mode's two-per-row toggle grid — a real grid, unlike `compactToggleGrid` above,
      // whose name promises one and whose `flexDirection: column` delivers a stack. A lone toggle
      // sits in the left half and keeps its half-row, which is what makes an odd run read as a
      // row that happens to be short rather than as a differently shaped control.
      compactToggleGridTight: {
        display: 'grid',
        gridTemplateColumns: '1fr 1fr',
        columnGap: '4px',
        rowGap: '1px',
        alignItems: 'center',
      },
      compactToggleRow: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'flex-start',
        // The compact strip's toggle rows are icon-only, and the full row width is ~176px while
        // the icon (18px) + control (36px) need only ~60px. `space-between` pushed the control to
        // the far edge and left a wide empty middle that read as the glyph and its switch being
        // two unrelated things. Group them: the control sits right after its icon, one small gap.
        gap: '6px',
        minHeight: '22px',
      },
      compactToggleLabel: {
        display: 'flex',
        alignItems: 'center',
        gap: '5px',
        color: 'var(--dsw-alias-label-primary, #c9d1d9)',
        fontSize: '12px',
        flex: 1,
        minWidth: 0,
      },
      // The compact strip's always-on system-alerts cluster renders as a permanently
      // MOUNTED collapsible group: the master row is hidden (being ON is the whole point),
      // but the members it gates open and collapse with a real transition instead of a
      // blink. The container never unmounts — `maxHeight` + `opacity` are what animate, so
      // CSS can drive the slide while React just flips the boolean state. When the master
      // is OFF the group collapses to zero height (members are gated off anyway) and takes
      // up no space; when ON it slides open to show toast/queue/max-age.
      compactClusterGroup: {
        display: 'flex',
        flexDirection: 'column',
        gap: '6px',
        marginBottom: '6px',
        overflow: 'hidden',
        maxHeight: '0px',
        opacity: 0,
        transition: 'max-height 0.35s ease, opacity 0.3s ease',
      },
      tabPage: {
        marginBottom: '4px',
        borderRadius: R.md,
        border: '0.5px solid var(--dsw-alias-border-l4, #0003)',
        background: 'var(--dsw-alias-bg-layer-1, #fff)',
        overflow: 'hidden',
      },
      tabPageLast: {
        marginBottom: '0',
        borderRadius: R.md,
        border: '0.5px solid var(--dsw-alias-border-l4, #0003)',
        background: 'var(--dsw-alias-bg-layer-1, #fff)',
        overflow: 'hidden',
      },
      // ── Tab styles (header and body rendered as one card) ──
      // Each tab's header and body are adjacent DOM siblings, so an open tab
      // renders as a single visual card: the header has bottom corners rounded
      // away and the body has top corners rounded away, with no border between.
      //
      // Closed tab: standalone card with all corner radii.
      // Open tab:   header (top radii only) + body (bottom radii only) form
      //             one continuous card.
      tabPageHeaderClosed: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '7px 6px',
        cursor: 'pointer',
        userSelect: 'none',
        transition: 'background 0.15s',
        borderRadius: R.md,
        border: TAB_HAIRLINE,
        // Declared explicitly even though `border` already covers it: the key must EXIST in this
        // object, because the open style declares it too and React turns a vanished key into ''.
        borderBottom: TAB_HAIRLINE,
        background: 'var(--dsw-alias-bg-layer-1, #fff)',
        marginBottom: '4px',
      },
      tabPageHeaderClosedLast: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '7px 6px',
        cursor: 'pointer',
        userSelect: 'none',
        transition: 'background 0.15s',
        borderRadius: R.md,
        border: TAB_HAIRLINE,
        borderBottom: TAB_HAIRLINE,
        background: 'var(--dsw-alias-bg-layer-1, #fff)',
        marginBottom: '0',
      },
      tabPageHeaderOpen: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '7px 6px',
        cursor: 'pointer',
        userSelect: 'none',
        transition: 'background 0.15s',
        // Top radii only — the body shares the card below.
        borderRadius: R.md + ' ' + R.md + ' 0 0',
        border: TAB_HAIRLINE,
        borderBottom: 'none',
        background: 'var(--dsw-alias-bg-layer-1, #fff)',
      },
      tabPageBodyJoined: {
        padding: '6px 6px 10px',
        // Bottom radii only — the header shares the card above.
        borderRadius: '0 0 ' + R.md + ' ' + R.md,
        border: TAB_HAIRLINE,
        borderTop: 'none',
        background: 'var(--dsw-alias-bg-layer-1, #fff)',
        marginBottom: '4px',
        animation: 'dockFlashFadeIn 0.2s ease',
      },
      tabPageHeader: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '7px 6px',
        cursor: 'pointer',
        userSelect: 'none',
        transition: 'background 0.15s',
      },
      // The reset receipt, shown in place of the tab's own name. Same metrics as
      // tabPageHeaderTitle so the header keeps its height and nothing jumps
      // when the text swaps; only the accent colour differs, to read as a
      // transient message rather than as the tab having been renamed.
      tabPageHeaderNotice: {
        display: 'flex',
        alignItems: 'center',
        gap: '5px',
        fontSize: '11px',
        fontWeight: '600',
        color: 'var(--dsw-alias-state-business-primary, #4a9eff)',
        minWidth: 0,
        overflow: 'hidden',
        whiteSpace: 'nowrap',
        textOverflow: 'ellipsis',
      },
      tabPageHeaderTitle: {
        display: 'flex',
        alignItems: 'center',
        gap: '5px',
        fontSize: '11px',
        fontWeight: '600',
        color: 'var(--dsw-alias-label-primary, #c9d1d9)',
        // The header is `justify-content: space-between` with two children and
        // NEITHER could shrink, so a title wide enough to meet the button group
        // pushed past the container — a 3px overflow, small but real, and the
        // same flex `min-width: auto` rule that caused every other one. The
        // label ellipsizes rather than wrapping, because the header is a
        // single fixed-height row.
        minWidth: 0,
        overflow: 'hidden',
        whiteSpace: 'nowrap',
        textOverflow: 'ellipsis',
      },
      tabPageChevron: {
        fontSize: '10px',
        color: 'var(--dsw-alias-label-secondary, #8b949e)',
        transition: 'transform 0.2s',
        // U+25B6 is a WIDE glyph: at 10px its ink is about 13px, while an
        // inline box reserves roughly the font size — a 3px shortfall that
        // showed up as the header's `overX: 3`. An explicit flex box the
        // glyph is centred in removes the guesswork, and rotating it for the
        // open state stays inside the same square.
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: '14px',
        height: '14px',
        lineHeight: 1,
      },
      tabPageChevronOpen: {
        fontSize: '10px',
        color: 'var(--dsw-alias-label-secondary, #8b949e)',
        transform: 'rotate(90deg)',
        transition: 'transform 0.2s',
        // Same box as the closed state, so the header does not shift by a
        // pixel when a tab opens.
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: '14px',
        height: '14px',
        lineHeight: 1,
      },
      // The reorder toggle lives in the tab header, immediately left of the
      // collapse chevron: icon-only, no label, with the wording carried by the
      // tooltip. It is a sibling of the chevron inside a clickable header, so
      // every handler here stops propagation — otherwise toggling the mode
      // would also collapse the tab.
      tabPageHeaderRight: {
        display: 'flex',
        alignItems: 'center',
        gap: '4px',
        // `flex: none` means this side NEVER shrinks, so the title is what
        // gives way (it ellipsizes). A `minWidth: 0` was added here once and
        // removed again: with `flex-shrink: 0` it can have no effect, so it
        // only looked like a fix. The real constraint is the opposite one —
        // this group must be given enough width for its buttons, which is why
        // the chevron now declares a box instead of relying on font metrics.
        flex: 'none',
      },
      orderIconBtn: {
        font: 'inherit',
        fontSize: '11px',
        lineHeight: '1',
        padding: '3px 5px',
        borderRadius: R.sm,
        cursor: 'pointer',
        color: 'var(--dsw-alias-label-secondary, #8b949e)',
        background: 'transparent',
        border: 'none',
        // Same treatment the chevron got in 1.1.10, applied to the buttons that
        // were reported in the SAME measurement and left alone: that release
        // fixed the header's `overX: 3` on the *title* and the *chevron*, and the
        // buttons in between kept relying on font metrics.
        //
        // Measured with .NET's MeasureString at 11px, every glyph these buttons
        // carry is wider than the 11px an inline box reserves for it — and the
        // spread across the fonts a Windows browser may pick is what makes the
        // guess unworkable: `⇅` is 14.6px in Segoe UI but 20.0px in Yu Gothic UI;
        // `◉` is 13.2px against 20.0px; `✓` is 21.5px in Segoe UI and Consolas
        // but 16.2px in Segoe UI Symbol. A hard pixel box is the only form that
        // holds whatever the user's font stack resolves to.
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        // Wide enough for the widest of the four glyphs (`✓` at 21.5px) so the
        // button does not change width as the mode toggles between `◉`/`⇅` and
        // `✓`, which would slide its neighbour sideways under the pointer that
        // just clicked it.
        width: '22px',
        height: '17px',
        boxSizing: 'border-box',
        padding: 0,
      },
      orderIconBtnOn: {
        font: 'inherit',
        fontSize: '11px',
        lineHeight: '1',
        padding: '3px 5px',
        borderRadius: R.sm,
        cursor: 'pointer',
        color: 'var(--dsw-alias-state-business-primary, #4a9eff)',
        background: 'var(--dsw-alias-interactive-bg-hover, rgba(255,255,255,0.06))',
        border: 'none',
        // Identical box to the off state — the pair must not resize when a mode
        // opens, or the row reflows at the exact moment the user is aiming at it.
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: '22px',
        height: '17px',
        boxSizing: 'border-box',
        padding: 0,
      },
      orderHead: {
        display: 'flex',
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '6px',
      },
      orderMoves: {
        display: 'flex',
        flexDirection: 'column',
        gap: '2px',
        flex: 'none',
      },
      orderMoveBtn: {
        font: 'inherit',
        fontSize: '9px',
        lineHeight: '1',
        padding: '2px 4px',
        borderRadius: R.xs,
        cursor: 'pointer',
        color: 'var(--dsw-alias-label-secondary, #8b949e)',
        background: 'var(--dsw-alias-bg-layer-3, #21262d)',
        border: '1px solid var(--dsw-alias-border-l2, #21262d)',
      },
      orderMoveBtnOff: {
        font: 'inherit',
        fontSize: '9px',
        lineHeight: '1',
        padding: '2px 4px',
        borderRadius: R.xs,
        cursor: 'default',
        opacity: '0.3',
        color: 'var(--dsw-alias-label-secondary, #8b949e)',
        background: 'var(--dsw-alias-bg-layer-3, #21262d)',
        border: '1px solid var(--dsw-alias-border-l2, #21262d)',
      },
      orderRow: {
        display: 'flex',
        alignItems: 'center',
        gap: '6px',
        marginBottom: '4px',
      },
      // The visibility mode's check box. Deliberately the same box as
      // `orderMoveBtn` — same font size, padding and radius — so the row's
      // control area looks identical whichever mode is open; only the glyph
      // differs. The two states differ by colour and opacity rather than by a
      // different glyph family, so a shown row and a hidden row are told apart at
      // a glance while both stay legible.
      //
      // `●`/`○` (U+25CF/U+25CB) rather than `☑`/`☐`, and `◉` rather than an eye:
      // those are EMOJI-CAPABLE code points, so on Windows they render through
      // the colour-emoji font — a full-colour glyph beside the monochrome `⇅`,
      // `↺` and `▶`, at whatever size that font decides. The plain geometric
      // shapes belong to the same family as the `▶▼▲` the panel already uses and
      // carry no emoji presentation at all.
      //
      // Both states declare the same explicit box, for the reason the pair above
      // does: these two glyphs are not the same width (`○` measures 17.9px in
      // Segoe UI against `●`'s 14.0px), so without a fixed box the box would jump
      // the moment a row is hidden.
      visBoxOn: {
        font: 'inherit',
        fontSize: '9px',
        lineHeight: '1',
        borderRadius: R.xs,
        cursor: 'pointer',
        color: 'var(--dsw-alias-state-business-primary, #4a9eff)',
        background: 'var(--dsw-alias-bg-layer-3, #21262d)',
        border: '1px solid var(--dsw-alias-border-l2, #21262d)',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: '18px',
        height: '16px',
        boxSizing: 'border-box',
        padding: 0,
      },
      visBoxOff: {
        font: 'inherit',
        fontSize: '9px',
        lineHeight: '1',
        borderRadius: R.xs,
        cursor: 'pointer',
        opacity: '0.45',
        color: 'var(--dsw-alias-label-secondary, #8b949e)',
        background: 'var(--dsw-alias-bg-layer-3, #21262d)',
        border: '1px solid var(--dsw-alias-border-l2, #21262d)',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: '18px',
        height: '16px',
        boxSizing: 'border-box',
        padding: 0,
      },
      // The switch itself is inert while reordering: a mis-click on a toggle
      // during a reorder would flip a real setting, so the body is click-through
      // and only the arrows respond.
      orderRowBody: {
        flex: '1 1 auto',
        minWidth: 0,
        pointerEvents: 'none',
      },
      // Editing modes list every registered control, so they also list the ones
      // the normal view drops. Those rows are dimmed rather than omitted —
      // dimming is the whole point of the change, since a row that is not
      // rendered cannot be arranged or hidden. The row's own title names which
      // layer removed it (see `editRowOffKey`).
      orderRowBodyOff: {
        flex: '1 1 auto',
        minWidth: 0,
        pointerEvents: 'none',
        opacity: 0.42,
      },
      // ── Cluster card ──
      //    A cluster has to read as ONE unit at a glance, because that is also
      //    what the ▲▼ moves while reordering. The card's border plus the left
      //    rail on the folded body are what carry that: the head sits on the
      //    card, the members hang off the rail beneath it.
      clusterCard: {
        border: '1px solid var(--dsw-alias-border-l2, #21262d)',
        borderRadius: R.sm,
        background: 'var(--dsw-alias-bg-layer-3, #1c2128)',
        padding: '4px 8px 2px',
        marginBottom: '6px',
      },
      // The fold row closes the card: a full-width, centred strip, so the hit
      // area is the whole bottom edge of the block rather than the glyph itself.
      // The button below is what has to make that true — see its `width`.
      clusterFoldRow: {
        display: 'flex',
        justifyContent: 'center',
        marginTop: '1px',
        marginBottom: '1px',
      },
      // The glyph is a FULL-SIZE triangle (`▼`/`▲`, U+25BC/U+25B2), not the small
      // variant (`▾`/`▴`): the small one's ink is only ~60% of the em box, which is
      // what made the control hard to see. Swapping the GLYPH is the fix, not the
      // font size — at the original 10px these already read clearly, and raising
      // the size as well overshot.
      //
      // The HIT AREA is the whole row, not the padded glyph. `width: 100%` is what
      // makes that true, and `boxSizing: border-box` is what keeps it honest: with
      // the default content box the button's own horizontal padding would be added
      // on top of 100% and the strip would overflow the card. `flex: none` alone
      // left the target as small as the glyph plus its padding, which is exactly
      // what was reported as too narrow. The glyph stays centred through the
      // button's own `textAlign`, so the DRAWN control is unchanged — only the
      // area that answers a click grew.
      clusterFoldBtn: {
        font: 'inherit',
        fontSize: '10px',
        lineHeight: '1',
        padding: '3px 0',
        width: '100%',
        boxSizing: 'border-box',
        textAlign: 'center',
        borderRadius: R.sm,
        cursor: 'pointer',
        flex: 'none',
        color: 'var(--dsw-alias-label-secondary, #8b949e)',
        background: 'transparent',
        border: 'none',
      },
      clusterBody: {
        marginLeft: '14px',
        paddingLeft: '8px',
        marginTop: '2px',
        paddingBottom: '2px',
        borderLeft: '2px solid var(--dsw-alias-border-l2, #21262d)',
      },
      // ── Inline cluster ──
      //    The second cluster form: the title on ONE row, the members' controls
      //    on the row BELOW it, right-aligned. No rail and no fold row, because
      //    there is nothing to fold — the card border is what still says "this
      //    is one unit" (see `renderInlineCluster`).
      //
      //    The controls get their own row because sharing the title's row does
      //    not fit: two dropdowns plus a label need ~88px of value text alone
      //    (the state that failed on screen). Dropping them to the next row
      //    trades one row of height for BOTH dropdowns showing their full value,
      //    which is the better deal — a dropdown whose value is truncated cannot
      //    do its job, and the extra 22px of panel is cheap.
      //
      //    Nothing here may let a row overflow. The cells HUG their content
      //    (`flex: 0 1 auto`) and cap it (`maxWidth: 150px`, the same cap
      //    S.selectButton applies); a long skin name then shrinks them instead of
      //    pushing the row wide, and every box on the way down carries
      //    `minWidth: 0`, without which a flex item refuses to shrink below its
      //    content. The dropdowns already ellipsize their own value text
      //    (S.selectValueText) once the box is narrow. **Hugging is also what
      //    makes the row's `flex-end` mean anything** — growing cells fill the
      //    row and leave nothing to align.
      clusterInlineRow: {
        display: 'flex',
        alignItems: 'center',
        gap: '6px',
        minHeight: '22px',
        marginBottom: '2px',
      },
      clusterInlineLabel: {
        display: 'flex',
        alignItems: 'center',
        gap: '6px',
        color: 'var(--dsw-alias-label-primary, #c9d1d9)',
        fontSize: '12px',
        flex: '0 1 auto',
        minWidth: 0,
      },
      clusterInlineTitle: {
        whiteSpace: 'nowrap',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
      },
      //     The controls' own row, right-aligned: two dropdowns read as a pair.
      //
      //     `justifyContent: 'flex-end'` only bites when the children do NOT
      //     already fill the row, so every cell must stay HUGGING: `flex: 0 1
      //     auto` (natural width, may shrink). The first version used
      //     `flex: 1 1 0%`, which grew both cells until the row was full — no free
      //     space left, so nothing to align, and each dropdown stretched instead
      //     of sitting at its own size. The `maxWidth` belongs on the CELL, not
      //     only on the button inside it: the button caps itself at 150px but the
      //     cell around it would keep growing, and the leftover would show up as
      //     a gap on the wrong side of the control.
      clusterInlineControls: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'flex-end',
        gap: '6px',
        flex: '1 1 auto',
        minWidth: 0,
        // Two dropdowns and a label do not fit everywhere: at the compact panel's 176px the
        // pair cannot share a line, and squeezing them into slivers hides the value each one
        // exists to show. Wrapping is the answer the values deserve — see `clusterInlineCell`
        // for the minimum that decides it. In a 320px panel the pair still fits on one line, so
        // this changes nothing there.
        flexWrap: 'wrap',
        rowGap: '4px',
      },
      clusterInlineCell: {
        display: 'flex',
        flex: '0 1 auto',
        minWidth: 0,
        maxWidth: '150px',
      },
      // Compact mode's version of the cell, and the difference is the whole wrapping rule.
      //
      // `flex: 0 0 auto` sizes the cell to its CONTENT and never shrinks it, so a short value
      // ("浅色", "默认") produces a short cell and the pair still fits on one line — which is what
      // a hard `minWidth` floor got wrong: it made a cell claim its floor whatever the value was,
      // so two cells were always too wide and the row wrapped even when there was room.
      // `maxWidth: 150px` is the other end: a long value tops out there, two of those exceed the
      // panel, and the row's `flexWrap` puts the second on its own line.
      //
      // MEASURED at 176px with these styles (headless Chrome): short values — 1 row, cells 52px,
      // no overlap; long values — 2 rows, cells 130px each, no overlap.
      clusterInlineCellMinimal: {
        display: 'flex',
        flex: '0 0 auto',
        maxWidth: '150px',
      },
      // A child cluster card rendered inside its parent's expanded body.
      // Indented with a slightly different background to convey nesting.
      clusterChildCard: {
        border: '1px solid var(--dsw-alias-border-l2, #21262d)',
        borderRadius: R.md,
        background: 'var(--dsw-alias-bg-base, #fff)',
        padding: '3px 6px 1px',
        marginBottom: '4px',
        marginLeft: '4px',
      },
      tabPageBody: {
        padding: '6px 6px 10px',
        borderTop: '1px solid var(--dsw-alias-border-l2, #21262d)',
        animation: 'dockFlashFadeIn 0.2s ease',
      },
      // ── Alert badge (on trigger button) ────────────────────────────────
      alertBadge: {
        position: 'absolute',
        top: '-4px',
        right: '-4px',
        minWidth: '16px',
        height: '16px',
        borderRadius: R.sm,
        color: 'var(--dsw-alias-label-primary-foreground, #fff)',
        fontSize: '10px',
        fontWeight: 600,
        lineHeight: '16px',
        textAlign: 'center',
        padding: '0 4px',
        boxSizing: 'border-box',
        pointerEvents: 'none',
        zIndex: 1,
      },
      alertBadgeCritical: { background: 'var(--dsw-alias-state-error-primary, #ec1313)' },
      alertBadgeError: { background: 'var(--dsw-alias-state-error-primary, #ec1313)' },
      alertBadgeWarning: { background: 'var(--dsw-alias-state-warn-label, #dd8629)' },
      alertBadgeInfo: { background: 'var(--dsw-alias-state-business-primary, #4176e6)' },
      // ── Alert bar (inside panel, above tab content) ────────────────────
      alertBar: {
        display: 'flex',
        flexDirection: 'column',
        // Each alert is its own rounded card; `gap` is the blank space between
        // them. No container overflow clipping is needed because every card
        // carries its own corners.
        gap: '2px',
        marginBottom: '6px',
      },
      alertItem: {
        display: 'flex',
        alignItems: 'flex-start',
        gap: '6px',
        padding: '5px 8px',
        fontSize: '11px',
        lineHeight: '1.4',
        color: 'var(--dsw-alias-label-primary, #0f1115)',
        // A rounded card around each alert; the severity tint above is the
        // card's background, so a single plain row looks identical except for
        // its own corners.
        borderRadius: R.md,
      },
      alertItemIcon: {
        fontSize: '13px',
        flexShrink: 0,
        lineHeight: '1.4',
      },
      alertItemText: {
        flex: 1,
        minWidth: 0,
      },
      alertItemCount: {
        marginLeft: '4px',
        color: 'var(--dsw-alias-label-secondary, #61666b)',
        fontWeight: 600,
        flexShrink: 0,
      },
      monitorConfigBtn: {
        border: '1px solid var(--dsw-alias-border-l1, #0000000a)',
        background: 'transparent',
        color: 'var(--dsw-alias-label-secondary, #61666b)',
        borderRadius: R.xs,
        width: '36px',
        height: '20px',
        padding: 0,
        marginRight: '6px',
        fontSize: '16px',
        lineHeight: 1,
        cursor: 'pointer',
        flexShrink: 0,
      },
      // ── Alert detail modal ──────────────────────────────────────────────
      alertDetailMask: {
        position: 'fixed',
        inset: 0,
        // zIndex is NOT set here — it comes from `layerOfAlertDetail()`, derived
        // from the user's `triggerLayer`. See the alert layer band above. A
        // literal here could be overtaken by a high `triggerLayer`.
        background: 'var(--dsw-alias-bg-mask-1, #0000003d)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      },
      alertDetailModal: {
        background: 'var(--dsw-alias-bg-layer-2, #fff)',
        border: 0,
        borderRadius: R.panel,
        width: '90vw',
        maxWidth: '480px',
        maxHeight: '80vh',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        boxShadow: E.prominent,
      },
      alertDetailHead: {
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        padding: '22px 14px 12px 24px',
        borderBottom: '0.5px solid var(--dsw-alias-border-l2, #0003)',
      },
      alertDetailHeadIcon: {
        fontSize: '20px',
        flexShrink: 0,
      },
      alertDetailHeadTitle: {
        flex: 1,
        fontWeight: 500,
        fontSize: '16px',
        lineHeight: '24px',
        color: 'var(--dsw-alias-label-primary, #000)',
        minWidth: 0,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      },
      alertDetailHeadClose: {
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: '28px',
        height: '28px',
        border: 0,
        borderRadius: R.sm,
        background: 'transparent',
        color: 'var(--dsw-alias-label-secondary, #61666b)',
        cursor: 'pointer',
        fontSize: '16px',
        padding: 0,
        flexShrink: 0,
      },
      alertDetailBody: {
        flex: 1,
        overflowY: 'auto',
        padding: '14px 16px',
        scrollbarWidth: 'thin',
        scrollbarColor: 'var(--dsw-alias-scrollbar-bg-l1, #ccc) var(--dsw-alias-bg-layer-2, transparent)',
      },
      alertDetailMessage: {
        fontSize: '13px',
        lineHeight: '1.6',
        color: 'var(--dsw-alias-label-primary, #0f1115)',
        marginBottom: '14px',
        whiteSpace: 'pre-wrap',
        wordBreak: 'break-word',
      },
      alertDetailMeta: {
        display: 'flex',
        flexDirection: 'column',
        gap: '6px',
      },
      alertDetailMetaRow: {
        display: 'flex',
        alignItems: 'baseline',
        gap: '8px',
        fontSize: '12px',
        lineHeight: '1.5',
      },
      alertDetailMetaLabel: {
        color: 'var(--dsw-alias-label-secondary, #61666b)',
        flexShrink: 0,
        minWidth: '72px',
      },
      alertDetailMetaValue: {
        color: 'var(--dsw-alias-label-primary, #0f1115)',
        wordBreak: 'break-all',
      },
      alertDetailLink: {
        color: 'var(--dsw-alias-interactive-primary, #4176e6)',
        cursor: 'pointer',
        textDecoration: 'none',
      },
      alertDetailSevBadge: {
        display: 'inline-block',
        padding: '1px 8px',
        borderRadius: R.lg,
        fontSize: '11px',
        fontWeight: 500,
        lineHeight: '18px',
      },
      // DSH uses --dsw-alias-state-* tokens for severity colours.
      alertDetailSevInfo: {
        background: 'color-mix(in srgb, var(--dsw-alias-state-business-primary, #4176e6) 18%, transparent)',
        color: 'var(--dsw-alias-state-business-primary, #4176e6)',
      },
      alertDetailSevWarning: {
        background: 'color-mix(in srgb, var(--dsw-alias-state-warn-label, #dd8629) 18%, transparent)',
        color: 'var(--dsw-alias-state-warn-label, #dd8629)',
      },
      alertDetailSevError: {
        background: 'color-mix(in srgb, var(--dsw-alias-state-error-primary, #ec1313) 18%, transparent)',
        color: 'var(--dsw-alias-state-error-primary, #ec1313)',
      },
      alertDetailSevCritical: {
        background: 'color-mix(in srgb, var(--dsw-alias-state-error-primary, #ec1313) 25%, transparent)',
        color: 'var(--dsw-alias-state-error-primary, #ec1313)',
      },
      // Legacy body-level sheet styles for the active alert list. The list is
      // now rendered in-panel inside `alertListMount` (90vw/560px no longer
      // applies), so this block is kept only to avoid churn and is unused.
      alertListModal: {
        background: 'var(--dsw-alias-bg-layer-2, #fff)',
        border: 0,
        borderRadius: R.panel,
        width: '90vw',
        maxWidth: '560px',
        maxHeight: '80vh',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        boxShadow: E.prominent,
      },
      // Inert, always-rendered mount point for the active-alert list, mirroring
      // `patchMount`: absolute inside the QuickControl root's stacking context,
      // so the list covers the panel's OWN rows — never the whole application.
      // `_showAlertList` appends the list DOM and flips `display` on it when it
      // opens; `_hideAlertList` clears it back and restores display:none.
      alertListMount: {
        position: 'absolute',
        inset: 0,
        zIndex: 50,
        display: 'none',
        flexDirection: 'column',
        overflow: 'hidden',
        background: 'var(--dsw-alias-bg-layer-2, #fff)',
      },
      // Compact header for the in-panel active-alert list. This is a SEPARATE
      // surface from the alert detail modal, so it gets its own smaller type:
      // a dense pad, a reduced glyph, a 12px title, the row count inline, and
      // a smaller close button. Do not reuse alertDetailHead* here — those
      // sizes belong to the floating detail sheet.
      alertListHead: {
        display: 'flex',
        alignItems: 'center',
        gap: '6px',
        padding: '8px 12px 6px 12px',
        borderBottom: '0.5px solid var(--dsw-alias-border-l2, #0003)',
      },
      alertListHeadIcon: {
        fontSize: '14px',
        flexShrink: 0,
      },
      alertListHeadTitle: {
        fontSize: '12px',
        fontWeight: 500,
        lineHeight: '18px',
        color: 'var(--dsw-alias-label-primary, #000)',
        flex: 1,
        minWidth: 0,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      },
      alertListHeadCount: {
        fontSize: '11px',
        color: 'var(--dsw-alias-label-tertiary, #9aa0a6)',
        flexShrink: 0,
      },
      // "清除告警历史" action in the list header, placed just left of the
      // close button.
      alertListHeadClear: {
        appearance: 'none',
        border: 0,
        background: 'transparent',
        padding: '2px 6px',
        margin: 0,
        fontSize: '11px',
        lineHeight: '18px',
        whiteSpace: 'nowrap',
        color: 'var(--dsw-alias-link, #4a6ee0)',
        cursor: 'pointer',
        borderRadius: R.sm,
        flexShrink: 0,
      },
      alertListHeadClearHover: {
        background: 'var(--dsw-alias-bg-layer-1, rgba(128,128,128,.12))',
      },
      alertListHeadClose: {
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: '22px',
        height: '22px',
        border: 0,
        borderRadius: R.sm,
        background: 'transparent',
        color: 'var(--dsw-alias-label-secondary, #61666b)',
        cursor: 'pointer',
        fontSize: '13px',
        padding: 0,
        flexShrink: 0,
      },
      alertListBody: {
        flex: 1,
        overflowY: 'auto',
        padding: '8px 10px 12px',
        scrollbarWidth: 'thin',
        scrollbarColor: 'var(--dsw-alias-scrollbar-bg-l1, #ccc) var(--dsw-alias-bg-layer-2, transparent)',
      },
      alertListEmpty: {
        padding: '28px 12px',
        textAlign: 'center',
        fontSize: '13px',
        color: 'var(--dsw-alias-label-secondary, #61666b)',
      },
      alertListHistorySection: {
        borderTop: '1px solid var(--dsw-alias-border-base, rgba(128,128,128,.2))',
        marginTop: '10px',
        paddingTop: '6px',
      },
      alertListHistoryHead: {
        display: 'flex',
        alignItems: 'center',
        gap: '6px',
        padding: '6px 12px',
        cursor: 'pointer',
        userSelect: 'none',
      },
      alertListHistoryCaret: {
        fontSize: '11px',
        color: 'var(--dsw-alias-label-secondary, #61666b)',
        width: '14px',
        flexShrink: 0,
      },
      alertListHistoryTitle: {
        fontSize: '12px',
        fontWeight: 600,
        color: 'var(--dsw-alias-label-primary, #0f1115)',
      },
      alertListHistoryMeta: {
        fontSize: '11px',
        color: 'var(--dsw-alias-label-secondary, #61666b)',
      },
      alertListHistoryClear: {
        marginLeft: 'auto',
        border: 'none',
        background: 'transparent',
        padding: '2px 6px',
        fontSize: '11px',
        color: 'var(--dsw-alias-link, #4a6ee0)',
        cursor: 'pointer',
      },
      alertListHistoryBody: {
        padding: '2px 10px 10px',
      },
      alertListHistoryRow: {
        opacity: 0.72,
        cursor: 'default',
      },
      alertListHistoryRowMeta: {
        fontSize: '11px',
        lineHeight: '1.5',
        marginTop: '2px',
        color: 'var(--dsw-alias-label-tertiary, #9aa0a6)',
      },
      // Each active/history row is a compact rounded card, painted exactly
      // like the active-alert cards above the workbench content (the in-panel
      // alert bar's `alertItem`): same corners, same compact metrics, and the
      // severity expressed as a background tint rather than a coloured edge.
      // The `2px` blank between cards mirrors the alert bar's `gap: 2px`.
      alertListRow: {
        display: 'flex',
        alignItems: 'flex-start',
        gap: '6px',
        padding: '5px 8px',
        fontSize: '11px',
        lineHeight: '1.4',
        color: 'var(--dsw-alias-label-primary, #0f1115)',
        borderRadius: R.md,
        cursor: 'pointer',
        marginBottom: '2px',
      },
      // Every row — live and history alike — renders as a two-column card: a
      // left column stacks the alert icon (top-left) directly above that row's
      // button (bottom-left, dismiss for live rows / delete for history), and
      // the alert text fills its own right column — so the button no longer
      // gets a full row to itself and does not crowd the icon. Live rows are
      // additionally marked `.dsh-flash-alert-row-live` (a bare class, styled
      // through CSS — see the keyframed border injection in `_showAlertList`),
      // so their flowing glow can live in a stylesheet and not on the element.
      alertListRowLeft: {
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: '6px',
        flexShrink: 0,
        minWidth: 0,
      },
      alertListRowIcon: {
        fontSize: '13px',
        flexShrink: 0,
        lineHeight: '1.4',
      },
      alertListRowText: {
        flex: 1,
        minWidth: 0,
      },
      alertListRowTitle: {
        fontSize: '11px',
        fontWeight: 600,
        lineHeight: '1.4',
        color: 'var(--dsw-alias-label-primary, #0f1115)',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      },
      alertListRowMsg: {
        fontSize: '11px',
        lineHeight: '1.4',
        color: 'var(--dsw-alias-label-secondary, #61666b)',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      },
      alertListRowSev: {
        display: 'inline-block',
        padding: '1px 8px',
        borderRadius: R.lg,
        fontSize: '11px',
        fontWeight: 500,
        lineHeight: '18px',
        flexShrink: 0,
      },
      alertDetailDivider: {
        marginTop: '10px',
        paddingTop: '10px',
        borderTop: '0.5px solid var(--dsw-alias-border-l2, #0003)',
      },
      alertDetailExtraTitle: {
        display: 'block',
        fontWeight: 600,
        fontSize: '12px',
        marginBottom: '8px',
        color: 'var(--dsw-alias-label-secondary, #61666b)',
      },
      alertDetailFooter: {
        display: 'flex',
        justifyContent: 'center',
        padding: '10px 16px 14px',
        marginTop: '10px',
        borderTop: '0.5px solid var(--dsw-alias-border-l2, #0003)',
      },
      alertDetailDeleteBtn: {
        border: '1px solid var(--dsw-alias-state-error-primary, #ec1313)',
        background: 'transparent',
        color: 'var(--dsw-alias-state-error-primary, #ec1313)',
        cursor: 'pointer',
        fontSize: '12px',
        padding: '4px 12px',
        borderRadius: '4px',
        lineHeight: '20px',
      },
      alertDetailActions: {
        display: 'flex',
        flexWrap: 'wrap',
        gap: '8px',
        justifyContent: 'center',
        padding: '10px 16px 2px',
        marginTop: '10px',
        borderTop: '0.5px solid var(--dsw-alias-border-l2, #0003)',
      },
      alertDetailActionStatus: {
        width: '100%',
        textAlign: 'center',
        fontSize: '12px',
        lineHeight: '18px',
        marginBottom: '6px',
        color: 'var(--dsw-alias-label-secondary, #61666b)',
      },
      alertDetailActionBtn: {
        border: '1px solid var(--dsw-alias-border-shade, #0003)',
        background: 'transparent',
        color: 'var(--dsw-alias-label-primary, #1f2226)',
        cursor: 'pointer',
        fontSize: '12px',
        padding: '4px 12px',
        borderRadius: '4px',
        lineHeight: '20px',
      },
      alertDetailActionBtnPrimary: {
        border: '1px solid var(--dsw-alias-state-info-primary, #4176e6)',
        background: 'var(--dsw-alias-state-info-primary, #4176e6)',
        color: '#fff',
        cursor: 'pointer',
        fontSize: '12px',
        padding: '4px 12px',
        borderRadius: '4px',
        lineHeight: '20px',
      },
      alertDismissBtn: {
        border: 0,
        background: 'transparent',
        color: 'var(--dsw-alias-label-secondary, #61666b)',
        cursor: 'pointer',
        fontSize: '14px',
        lineHeight: 1,
        padding: '0 2px',
        flexShrink: 0,
      },
      alertDismissAllBar: {
        display: 'flex',
        justifyContent: 'flex-end',
        padding: '2px 8px 4px',
      },
      alertDismissAllBtn: {
        border: 0,
        background: 'transparent',
        color: 'var(--dsw-alias-label-secondary, #61666b)',
        cursor: 'pointer',
        fontSize: '10px',
        padding: '2px 4px',
      },
      // ── Patch document editor (full-screen) ─────────────────────────────
      // Stacks above every alert surface: it is deliberate, user-invoked and
      // full-screen, so it belongs on its own layer band above the alert trio.
      patchMask: {
        position: 'absolute',
        inset: 0,
        zIndex: 20,
        background: 'var(--dsw-alias-bg-mask-1, #00000066)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      },
      patchModal: {
        background: 'var(--dsw-alias-bg-layer-2, #fff)',
        border: 0,
        borderRadius: 0,
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        position: 'relative',
      },
      // Floating icon-only toolbar: replaces the four text buttons that used to
      // live in the header. Anchored to the bottom centre of the modal so it
      // floats above the edited content, and raised above the folded-card
      // overlay (patchCard) so it stays clickable no matter what the body holds.
      patchFloatBar: {
        position: 'absolute',
        left: '50%',
        transform: 'translateX(-50%)',
        bottom: '12px',
        display: 'inline-flex',
        alignItems: 'center',
        gap: '4px',
        padding: '4px',
        background: 'color-mix(in srgb, var(--dsw-alias-bg-layer-3, #fff) 60%, transparent)',
        border: '0.5px solid var(--dsw-alias-border-l2, #0003)',
        borderRadius: '10px',
        boxShadow: '0 2px 12px rgba(0,0,0,0.14)',
        zIndex: 80,
      },
      patchFloatBtn: {
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: '28px',
        height: '28px',
        border: 'none',
        borderRadius: '7px',
        background: 'transparent',
        color: 'var(--dsw-alias-label-primary, #000)',
        cursor: 'pointer',
        padding: 0,
        fontFamily: 'inherit',
      },
      // Drag grip on the leading edge of the floating toolbar. Same glyph and
      // tone as the floating panel's title-bar grip, so dragging the toolbar
      // feels like dragging the panel — the one visual language the overlay uses.
      patchFloatGrip: {
        color: 'var(--dsw-alias-label-secondary, #656d76)',
        fontSize: '11px',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: '20px',
        height: '28px',
        cursor: 'grab',
        userSelect: 'none',
        marginLeft: '2px',
      },
      // Inert, always-rendered mount point for the patch editor. It sits as the
      // QuickControl root's last child with a raised z-index, so the editor it
      // hosts covers the panel's OWN rows — never the whole application — while
      // staying inside the root's stacking context (the root caps z-index at 10).
      // `_openPatchEditor` flips `display` on it on open and back on close.
      patchMount: {
        position: 'absolute',
        inset: 0,
        zIndex: 50,
        display: 'none',
      },
      patchHead: {
        display: 'flex',
        alignItems: 'center',
        gap: '10px',
        padding: '8px 14px 10px 18px',
        borderBottom: '0.5px solid var(--dsw-alias-border-l2, #0003)',
        flexShrink: 0,
      },
      patchHeadTitle: {
        flex: 1,
        minWidth: 0,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        textAlign: 'center',
      },
      patchTitleGroup: {
        display: 'inline-flex',
        alignItems: 'center',
        gap: '14px',
      },
      patchTitleBtn: {
        fontWeight: 600,
        fontSize: '12px',
        lineHeight: '18px',
        color: 'var(--dsw-alias-label-primary, #000)',
        background: 'transparent',
        border: '1px solid var(--dsw-alias-border-l2, #0003)',
        borderRadius: '6px',
        padding: '2px 10px',
        cursor: 'pointer',
        textAlign: 'left',
        display: 'inline-flex',
        alignItems: 'center',
        gap: '6px',
        fontFamily: 'inherit',
      },
      patchDir: {
        fontSize: '11px',
        lineHeight: '16px',
        color: 'var(--dsw-alias-label-secondary, #61666b)',
        whiteSpace: 'nowrap',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
      },
      // The closed trigger of the custom file picker: shows the current file
      // path, filling the flex column (patchHeadTitle, flex:1 minWidth:0) so it
      // wraps inside the room left by the close button (a sibling in the same
      // patchHead row) instead of overflowing toward it. The opened panel is
      // where each option may also wrap.
      patchDirSelect: {
        display: 'block',
        width: '100%',
        fontSize: '11px',
        lineHeight: '16px',
        color: 'var(--dsw-alias-label-secondary, #61666b)',
        border: 0,
        outline: 'none',
        background: 'transparent',
        padding: 0,
        textAlign: 'left',
        whiteSpace: 'normal',
        wordBreak: 'break-all',
        overflowWrap: 'anywhere',
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
        cursor: 'pointer',
      },
      // The open/close caret after the selected path: rendered larger than the
      // path text so it reads as the dropdown affordance.
      patchDirCaret: {
        fontSize: '18px',
        lineHeight: '16px',
        verticalAlign: 'middle',
        marginLeft: '2px',
      },
      // The closed trigger's PRIMARY line: the current profile's name (e.g. web),
      // styled as a coloured tag so the collapsed switch reads as the profile,
      // not as the document path. Layered over patchPickerTag colouring via
      // _patchRowTagStyle in the trigger.
      patchDirTriggerName: {
        display: 'inline-flex',
        alignItems: 'center',
        verticalAlign: 'middle',
        gap: '6px',
        padding: '1px 6px',
        borderRadius: '3px',
        fontSize: '12px',
        lineHeight: '16px',
        fontWeight: 600,
        fontFamily: 'inherit',
        whiteSpace: 'nowrap',
      },
      // The closed trigger's SECONDARY line: the full document path under the
      // profile name. Dimmed, monospace, single-line ellipsis so the collapsed
      // switch stays compact. Falls back to patchDocEmpty when nothing is known.
      patchDirTriggerPath: {
        display: 'block',
        fontSize: '10px',
        lineHeight: '14px',
        color: 'var(--dsw-alias-label-tertiary, #61666baa)',
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
        whiteSpace: 'nowrap',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
      },
      // Replaces the native <select> option list (which the OS draws and can
      // neither be width-bounded nor wrap). Pure DOM: absolute under the trigger,
      // each row wraps (word-break) inside a max-width column.
      patchPickerWrap: {
        position: 'relative',
        flex: '0 1 auto',
        minWidth: '0',
      },
      patchPickerPanel: {
        position: 'absolute',
        top: 'calc(100% + 6px)',
        left: '0',
        zIndex: 60,
        minWidth: '220px',
        maxWidth: 'min(420px, 70vw)',
        maxHeight: '60vh',
        overflow: 'auto',
        background: 'var(--dsw-alias-bg-layer-2, #fff)',
        border: '0.5px solid var(--dsw-alias-border-l2, #0003)',
        borderRadius: '6px',
        boxShadow: '0 8px 24px #0003',
        padding: '4px',
      },
      patchPickerItem: {
        display: 'block',
        width: '100%',
        boxSizing: 'border-box',
        textAlign: 'left',
        border: 0,
        outline: 'none',
        background: 'transparent',
        padding: '5px 8px',
        borderBottom: '0.5px solid var(--dsw-alias-border-l2, #00000012)',
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
        fontSize: '11px',
        lineHeight: '16px',
        color: 'var(--dsw-alias-label-primary, #000)',
        whiteSpace: 'normal',
        wordBreak: 'break-all',
        overflowWrap: 'anywhere',
        cursor: 'pointer',
      },
      patchPickerItemMissing: {
        color: 'var(--dsw-alias-label-secondary, #61666b)',
      },
      patchPickerItemOpen: {
        fontWeight: 700,
      },
      // Each picker row is a wrapping flex line: a distinguishing tag on the
      // left (当前 profile / HOME / other-profile name) beside the full path.
      patchPickerRow: {
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        columnGap: '6px',
        rowGap: '2px',
      },
      patchPickerTag: {
        padding: '0 5px',
        borderRadius: '3px',
        fontSize: '10px',
        lineHeight: '15px',
        fontWeight: 600,
        whiteSpace: 'nowrap',
        background: 'var(--dsw-alias-interactive-bg-hover, #26314810)',
        color: 'var(--dsw-alias-label-secondary, #61666b)',
      },
      patchPickerTagCurrent: {
        background: 'var(--dsw-alias-interactive-bg-active, #2631481c)',
        color: 'var(--dsw-alias-label-primary, #000)',
      },
      // The current profile's tag shows its REAL name in a dark green so it
      // reads as the live profile distinct from both the plain-name rows and
      // the red HOME tag. Layered over patchPickerTagCurrent.
      patchPickerTagActiveName: {
        color: 'var(--dsw-alias-status-success, #2e7d32)',
      },
      // HOME tag is always shown in red to mark the shared (non-profile) file.
      // Layered over the base patchPickerTag.
      patchPickerTagHome: {
        color: 'var(--dsw-alias-status-danger, #c62828)',
      },
      patchPickerName: {
        flex: '1 1 auto',
        minWidth: '0',
      },
      patchPickerNameOpen: {
        fontWeight: 700,
        color: 'var(--dsw-alias-label-primary, #000)',
      },
      patchHeadClose: {
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: '28px',
        height: '28px',
        border: 0,
        borderRadius: R.sm,
        background: 'transparent',
        color: 'var(--dsw-alias-label-secondary, #61666b)',
        cursor: 'pointer',
        fontSize: '14px',
        padding: 0,
        flexShrink: 0,
      },
      patchBody: {
        flex: 1,
        position: 'relative',
        overflow: 'hidden',
        minHeight: 0,
      },
      patchPre: {
        position: 'absolute',
        inset: 0,
        margin: 0,
        padding: '12px 14px',
        fontSize: '12px',
        lineHeight: 1.55,
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
        whiteSpace: 'pre',
        overflow: 'auto',
        tabSize: 2,
        background: 'transparent',
        color: 'var(--dsw-alias-label-primary, #1f2226)',
        pointerEvents: 'none',
        boxSizing: 'border-box',
        minWidth: 0,
        minHeight: 0,
      },
      patchTextarea: {
        position: 'absolute',
        inset: 0,
        margin: 0,
        padding: '12px 14px',
        fontSize: '12px',
        lineHeight: 1.55,
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
        whiteSpace: 'pre',
        overflowWrap: 'normal',
        wordBreak: 'keep-all',
        overflow: 'auto',
        tabSize: 2,
        border: 'none',
        outline: 'none',
        resize: 'none',
        background: 'transparent',
        color: 'transparent',
        caretColor: 'var(--dsw-alias-label-primary, #1f2226)',
        boxSizing: 'border-box',
        minWidth: 0,
        minHeight: 0,
      },
      // Per-plugin card overlay. pointerEvents:none so clicks/selection/caret
      // pass straight through to the transparent textarea beneath; only the
      // toggle button opts back in to be clickable. The canvas is translated
      // by the textarea's own scrollTop (see syncScroll), so cards stay pinned.
      patchOverlay: {
        position: 'absolute',
        inset: 0,
        overflow: 'hidden',
        pointerEvents: 'none',
      },
      patchCanvas: {
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
      },
      patchCard: {
        position: 'absolute',
        border: '1px solid var(--dsw-alias-border-l2, #0003)',
        borderRadius: '6px',
        background: 'rgba(0,0,0,0.045)',
      },
      // A patch row whose `disabled:` is truthy — the plugin is NOT part of
      // the active profile. Set apart by greying out the WHOLE card: a
      // semi-opaque neutral fill covers the body text beneath with a grey
      // wash, so the plugin reads as inactive at a glance. The user asked for
      // the ⏸ (U+23F8 PAUSE) glyph; it is a monochrome geometric shape, so it
      // stays in the grey family alongside the wash rather than jumping to the
      // colour-emoji font.
      patchCardDisabled: {
        border: '1px dashed var(--dsw-alias-border-l2, #666)',
        background: 'rgba(128,128,128,0.18)',
      },
      // The right-corner marker row on a folded card. Holds one or two small
      // glyphs: `≠` when the item carries a `config:` override, `⏸` when the
      // plugin is disabled. Both are monochrome shapes kept in the grey family
      // so they read as mute status indicators rather than coloured badges.
      patchCardBadges: {
        position: 'absolute',
        pointerEvents: 'none',
        top: '2px',
        right: '8px',
        display: 'flex',
        gap: '6px',
        alignItems: 'center',
      },
      patchCardBadgeItem: {
        fontSize: '13px',
        lineHeight: '1',
        whiteSpace: 'nowrap',
        color: '#999',
      },
      // The official "DS" text badge is set smaller than the geometric glyphs
      // (9px vs 13px) so two letters do not read larger than one glyph-shaped
      // symbol, and is bold so the small text stays legible; the fixed
      // lineHeight keeps it vertically centred with its siblings in the
      // shared `alignItems: center` row.
      patchCardBadgeOfficial: {
        fontSize: '9px',
        lineHeight: '13px',
        fontWeight: '700',
        letterSpacing: '0.02em',
        whiteSpace: 'nowrap',
        color: '#999',
      },
      // The '−' of the item's first line, the fold/expand switch. Opts back
      // into pointerEvents so it is the only clickable part of the overlay.
      patchCardToggle: {
        position: 'absolute',
        pointerEvents: 'auto',
        border: 'none',
        background: 'transparent',
        padding: 0,
        cursor: 'pointer',
        color: 'inherit',
        fontSize: '12px',
        lineHeight: 1.55,
        fontFamily: 'inherit',
        textAlign: 'left',
        whiteSpace: 'pre',
      },
      patchStatus: {
        flexShrink: 0,
        borderTop: '0.5px solid var(--dsw-alias-border-l2, #0003)',
        padding: '8px 14px',
        display: 'flex',
        flexDirection: 'column',
        gap: '4px',
        minHeight: 0,
        maxHeight: '30vh',
        overflowY: 'auto',
        scrollbarWidth: 'thin',
        scrollbarColor: 'var(--dsw-alias-scrollbar-bg-l1, #ccc) var(--dsw-alias-bg-layer-2, transparent)',
      },
      patchStatusOk: {
        fontSize: '12px',
        lineHeight: '18px',
        color: 'var(--dsw-alias-state-info-primary, #4176e6)',
      },
      patchStatusWarn: {
        fontSize: '12px',
        lineHeight: '18px',
        color: 'var(--dsw-alias-state-warn-label, #dd8629)',
      },
      patchStatusErr: {
        fontSize: '12px',
        lineHeight: '18px',
        color: 'var(--dsw-alias-state-error-primary, #ec1313)',
      },
      patchStatusRow: {
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        minWidth: 0,
      },
      patchStatusTime: {
        fontSize: '11px',
        lineHeight: '18px',
        color: 'var(--dsw-alias-label-secondary, #61666b)',
        marginLeft: 'auto',
        whiteSpace: 'nowrap',
        flexShrink: 0,
      },
      // 收起/展开 toggle on the "已保存"/"Saved" status row: folds the footer
      // to the message line or re-expands it, without dismissing the result.
      patchStatusToggle: {
        border: 0,
        background: 'transparent',
        color: 'var(--dsw-alias-label-secondary, #61666b)',
        cursor: 'pointer',
        fontSize: '12px',
        lineHeight: '18px',
        padding: '0 2px',
        flexShrink: 0,
      },
      patchReportToggle: {
        border: 0,
        background: 'transparent',
        color: 'var(--dsw-alias-label-secondary, #61666b)',
        cursor: 'pointer',
        fontSize: '12px',
        lineHeight: '18px',
        padding: 0,
        textAlign: 'left',
        alignSelf: 'flex-start',
      },
      patchReportList: {
        margin: 0,
        paddingLeft: '18px',
        display: 'flex',
        flexDirection: 'column',
        gap: '3px',
      },
      patchReportItem: {
        fontSize: '12px',
        lineHeight: '18px',
        wordBreak: 'break-word',
      },
      patchReportItemErr: {
        color: 'var(--dsw-alias-state-error-primary, #ec1313)',
      },
      patchReportItemWarn: {
        color: 'var(--dsw-alias-state-warn-label, #dd8629)',
      },
      patchReportItemOk: {
        color: 'var(--dsw-alias-state-info-primary, #4176e6)',
      },
      patchReportItemChecking: {
        color: 'var(--dsw-alias-label-secondary, #61666b)',
      },
      patchStepList: {
        margin: 0,
        padding: 0,
        listStyle: 'none',
        display: 'flex',
        flexDirection: 'column',
        gap: '3px',
      },
      // A fixed-width glyph box sized for the WIDEST mark that swaps in (✗),
      // so an all-checked list does not jiggle as ✓/○/✗ replace each other.
      patchStepGlyph: {
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: '16px',
        height: '18px',
        flexShrink: 0,
      },
      patchStepBody: {
        minWidth: 0,
      },
      patchStepMsg: {
        color: 'var(--dsw-alias-label-secondary, #61666b)',
      },
      // Severity-tinted backgrounds for alertItem
      alertSeverityInfo: {
        background: 'color-mix(in srgb, var(--dsw-alias-state-business-primary, #4176e6) 12%, transparent)',
      },
      alertSeverityWarning: {
        background: 'color-mix(in srgb, var(--dsw-alias-state-warn-label, #dd8629) 12%, transparent)',
      },
      alertSeverityError: {
        background: 'color-mix(in srgb, var(--dsw-alias-state-error-primary, #ec1313) 12%, transparent)',
      },
      alertSeverityCritical: {
        background: 'color-mix(in srgb, var(--dsw-alias-state-error-primary, #ec1313) 20%, transparent)',
        // Subtle pulse border for critical
        boxShadow: 'inset 0 0 0 1px color-mix(in srgb, var(--dsw-alias-state-error-primary, #ec1313) 40%, transparent)',
      },
      // ── Toast notification ──────────────────────────────────────────────
      toastContainer: {
        position: 'fixed',
        // zIndex is NOT set here — it comes from `layerOfToast()`, derived from
        // the user's `triggerLayer`. See the alert layer band above.
        display: 'flex',
        flexDirection: 'column',
        gap: '6px',
        pointerEvents: 'none',
        maxWidth: '300px',
        width: '300px',
      },
      // DSH-style toast: follows the active theme (light surface in light
      // mode, dark in dark mode) via the adaptive alias tokens, radius-lg,
      // --dsw-shadow-lv3, fixed top-center positioning.
      toastCard: {
        pointerEvents: 'auto',
        display: 'flex',
        alignItems: 'flex-start',
        gap: '6px',
        padding: '8px 10px',
        borderRadius: R.lg,
        fontSize: '12px',
        lineHeight: '1.4',
        color: 'var(--dsw-alias-label-primary, #0f1115)',
        background: 'var(--dsw-alias-bg-layer-3, #fff)',
        boxShadow: 'var(--dsw-shadow-lv3, 0 0 1px 0 #0003, 0 0 4px 0 #00000005, 0 12px 32px 0 #00000014)',
        borderLeft: '3px solid transparent',
        position: 'relative',
        overflow: 'hidden',
        cursor: 'pointer',
        transition: 'opacity .3s ease, transform .3s ease',
      },
      // Severity accent uses state-* tokens — the left border colour
      // carries the semantic meaning on the toast surface.
      toastCardCritical: { borderLeftColor: 'var(--dsw-alias-state-error-primary, #ec1313)' },
      toastCardError: { borderLeftColor: 'var(--dsw-alias-state-error-primary, #ec1313)' },
      toastCardWarning: { borderLeftColor: 'var(--dsw-alias-state-warn-label, #dd8629)' },
      toastCardInfo: { borderLeftColor: 'var(--dsw-alias-state-business-primary, #4176e6)' },
      toastIcon: {
        fontSize: '14px',
        flexShrink: 0,
        lineHeight: '1.4',
      },
      toastBody: {
        flex: 1,
        minWidth: 0,
      },
      toastTitle: {
        fontWeight: 600,
        marginBottom: '2px',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      },
      toastMessage: {
        color: 'var(--dsw-alias-label-secondary, #61666b)',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        display: '-webkit-box',
        WebkitLineClamp: 2,
        WebkitBoxOrient: 'vertical',
      },
      // DSH Toast.module.css close: small radius, hover→interactive-bg-hover.
      // The ✕'s INTERACTIVE hit area is deliberately larger than the painted
      // glyph: live probing (dshFlashToastProbe) showed the bare button box
      // was ~15×14 px parked at the very top edge of the window — with an
      // arrow cursor a click a couple of pixels off the mark glanced onto the
      // card and "did nothing" while every mask/handler/remove check passed.
      // Add generous padding and pull it back with negative margin so the
      // painted ✕ keeps its visual weight at the top-right corner but the
      // hit zone covers a comfortable finger/mouse target. This does not
      // move the top-center placement and touches none of the close logic.
      toastClose: {
        border: 0,
        borderRadius: R.xs,
        background: 'transparent',
        color: 'var(--dsw-alias-label-secondary, #61666b)',
        cursor: 'pointer',
        fontSize: '14px',
        lineHeight: 1,
        padding: '6px 10px',
        margin: '-6px -8px',
        flexShrink: 0,
      },
      toastProgress: {
        position: 'absolute',
        bottom: 0,
        left: 0,
        height: '2px',
        borderRadius: '0 0 0 var(--dsw-radius-sm, 8px)',
        transition: 'width linear',
      },
      // ── Badge click dropdown ────────────────────────────────────────────
      alertDropdown: {
        position: 'fixed',
        // zIndex is NOT set here — it comes from `layerOfAlertDropdown()`,
        // derived from the user's `triggerLayer`. See the alert layer band above.
        width: '260px',
        maxHeight: '280px',
        overflowY: 'auto',
        borderRadius: R.sm,
        background: 'var(--dsw-alias-bg-layer-3, #fff)',
        boxShadow: E.soft,
        border: '1px solid var(--dsw-alias-border-l2, #0000001a)',
        padding: '4px 0',
        scrollbarWidth: 'thin',
        scrollbarColor: 'var(--dsw-alias-scrollbar-bg-l1, #ccc) var(--dsw-alias-bg-layer-2, transparent)',      },
      alertDropdownItem: {
        display: 'flex',
        alignItems: 'flex-start',
        gap: '6px',
        padding: '6px 10px',
        fontSize: '11px',
        lineHeight: '1.4',
        color: 'var(--dsw-alias-label-primary, #0f1115)',
        cursor: 'pointer',
        transition: 'background .1s ease',
      },
      alertDropdownItemIcon: {
        fontSize: '13px',
        flexShrink: 0,
        lineHeight: '1.4',
      },
      alertDropdownItemText: {
        flex: 1,
        minWidth: 0,
      },
      alertDropdownItemTitle: {
        fontWeight: 600,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      },
      alertDropdownItemMsg: {
        color: 'var(--dsw-alias-label-secondary, #61666b)',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      },
      alertDropdownEmpty: {
        padding: '12px 10px',
        fontSize: '11px',
        color: 'var(--dsw-alias-label-secondary, #61666b)',
        textAlign: 'center',
      },
    }
//#endregion ───────────────────────────────────────────────────────────────────

    // ── Shared DSH-style dropdown (replaces native <select> elements) ────
    // The portaled list (below) is a direct child of <body>, so its z-index
    // competes with every other body-level overlay. The WORKBENCH panel sits
    // at z-index 10 (S.root), so a fixed 1100 clears it and the host modal
    // (also 1100). But the STANDALONE floating panel is itself a body-level
    // `position:fixed` element at the user's `triggerLayer` (default 1150) —
    // a hardcoded 1100 therefore paints the option rows UNDER the very panel
    // that opened them ("下拉选项都到面板后面去了"). `_dropdownZIndex` is a
    // factory-scope value so the standalone path can raise it above itself
    // (to `layerOfMenu()`) whenever `triggerLayer` changes, while workbench
    // keeps the historical 1100.
    var _dropdownZIndex = 1100
//#region DSHSelectDropdown ────────────────────────────────────────────────────
    // A single React component used by every `type:'select'` switch.
    // It renders a native-look closed <button>
    // (surface copied from S.selectInput) and, when
    // open, a REAL React-mangled portal (`createPortal(list, document.body)`)
    // so the option list is part of the panel's React tree, hooks stay legal,
    // and the tree sits under the panel's PanelErrorBoundary.
    //
    // The label shown is DERIVED from the CURRENT value (`props.value`) plus the
    // options at every render — never from the optimistically-clicked option.
    // That is what makes the cancel path on custom-prompt switches revert cleanly:
    // on cancel the switch's setValue() writes nothing, the registry re-renders,
    // and this label falls back to whatever getValue() returns.
    //
    // Props:
    //   value      — current string value (already resolved via safeGetValue)
    //   options    — resolved option array (array or array-of-functions from
    //                safeGetOptions; entries may be strings or {value,label})
    //   onSelect   — (newValue) where newValue is the string value
    //   compact    — true for inline toolbar filters (28px / 130px max)
    function DSHSelectDropdown(props) {
      var options = props.options || []
      var current = props.value !== undefined ? props.value : ''
      var onSelect = props.onSelect
      var compact = !!props.compact

      var openState = useState(false)
      var open = openState[0]
      var setOpen = openState[1]
      var anchorRef = useRef(null)
      var listRef = useRef(null)
      var posState = useState(null)
      var position = posState[0]
      var setPosition = posState[1]

      function optionFor(value) {
        for (var i = 0; i < options.length; i++) {
          if (optionValueFor(options[i]) === value) return options[i]
        }
        return null
      }
      var selectedOpt = optionFor(current)
      var label = optionLabelFor(selectedOpt, current)

      // Guard for hosts without `document` (the plugin already checks this at
      // the top; this component stays defensive for any other entry path).
      if (typeof document === 'undefined' || !document) return h('button', { type: 'button', style: compact ? S.selectButtonCompact : S.selectButton }, label)

      // Close the popover on outside mousedown (capture) + Escape. Listeners are
      // removed on unmount / close via the effect cleanup. Inside the list we
      // preventDefault() on mousedown so the anchor button never blurs, which
      // keeps clicking an option from being swallowed by a blur-close.
      useEffect(function () {
        if (!open) return undefined
        function onDocDown(ev) {
          var list = listRef.current
          var anchor = anchorRef.current
          var inList = !!(list && list.contains && ev.target && list.contains(ev.target))
          var inAnchor = !!(anchor && anchor.contains && ev.target && anchor.contains(ev.target))
          if (inList || inAnchor) return
          setOpen(false)
        }
        function onKey(ev) { if (ev.key === 'Escape') setOpen(false) }
        document.addEventListener('mousedown', onDocDown, true)
        document.addEventListener('keydown', onKey, true)
        return function () {
          document.removeEventListener('mousedown', onDocDown, true)
          document.removeEventListener('keydown', onKey, true)
        }
      }, [open])

      // Position the (portaled) list under the closed button once open; flip it
      // up when the bottom would overflow and clamp to the viewport — mirroring
      // the existing positionOverlayMenu() arithmetic in the overlay trigger.
      useEffect(function () {
        if (!open || !anchorRef.current) { setPosition(null); return undefined }
        var timer = null
        function apply() {
          var list = listRef.current
          var anchor = anchorRef.current
          if (!list || !anchor) return false
          var anchorRect = anchor.getBoundingClientRect()
          var listRect = list.getBoundingClientRect()
          var maxLeft = window.innerWidth - listRect.width - 8
          var maxTop = window.innerHeight - listRect.height - 8
          var left = Math.max(8, Math.min(anchorRect.left, maxLeft))
          var top = anchorRect.bottom + 4
          if (top + listRect.height > window.innerHeight - 8) top = Math.max(8, anchorRect.top - listRect.height - 4)
          top = Math.max(8, Math.min(top, Math.max(8, maxTop)))
          setPosition({ left: Math.round(left), top: Math.round(top) })
          return true
        }
        if (!apply()) {
          // The portaled list is not mounted yet (position is still null), so it
          // cannot be measured — lay it in a provisional spot from the anchor to
          // trigger the mount, then poll to refine to the real measured position.
          var anchor = anchorRef.current
          if (anchor) {
            var anchorRect = anchor.getBoundingClientRect()
            var left = Math.max(8, Math.min(anchorRect.left, window.innerWidth - 160))
            setPosition({ left: Math.round(left), top: Math.round(anchorRect.bottom + 4) })
          }
          var tries = 0
          timer = window.setInterval(function () {
            tries += 1
            if (apply()) { window.clearInterval(timer); timer = null }
            else if (tries >= 6) { window.clearInterval(timer); timer = null }
          }, 30)
        }
        return function () {
          if (timer !== null) window.clearInterval(timer)
        }
      }, [open])

      function choose(opt) {
        var newVal = optionValueFor(opt)
        if (newVal !== current && onSelect) onSelect(newVal)
        setOpen(false)
      }

      var hoverBg = 'var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,0.12))'
      var chevronStyle = compact ? S.selectChevronCompact : S.selectChevron
      var chevron = h('svg', { width: 12, height: 12, viewBox: '0 0 16 16', fill: 'none' },
        h('path', {
          d: 'M4 6l4 4 4-4',
          // DSH's native select arrow is label-tertiary (#81858c); matching DSH
          // over the old literal #8b949e, per the review's design note.
          stroke: 'var(--dsw-alias-label-tertiary, #81858c)',
          'stroke-width': 1.5,
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
        })
      )

      var optionRows = options.map(function (opt) {
        var val = optionValueFor(opt)
        var rowLabel = optionLabelFor(opt, val)
        var isSelected = val === current
        return h('li', {
          key: String(val),
          role: 'option',
          'aria-selected': isSelected,
          title: rowLabel,
          style: Object.assign({}, S.selectOptionRow, isSelected ? { background: hoverBg } : {}),
          onClick: function () { choose(opt) },
          onMouseEnter: function (ev) { ev.currentTarget.style.background = hoverBg },
          onMouseLeave: function (ev) { ev.currentTarget.style.background = isSelected ? hoverBg : 'transparent' },
        },
          h('span', { style: S.selectOptionTick }, isSelected ? '✓' : null),
          h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: '1 1 auto', minWidth: 0 } }, rowLabel)
        )
      })

      var portal = null
      if (open && position && ReactDOM && ReactDOM.createPortal) {
        portal = ReactDOM.createPortal(
          h('ul', {
            ref: listRef,
            role: 'listbox',
            // Mark this portaled list so the panel's close-on-blur handlers can
            // tell "clicked an open dropdown option" (part of the panel) from
            // "clicked away" — without this the list is a body sibling the
            // standalone outside-click logic does not know about, and choosing
            // an option mousedowns outside the panel, closing the whole panel.
            'data-dsh-flash-dropdown': '',
            style: Object.assign({}, S.selectMenuList, { zIndex: String(_dropdownZIndex), left: position.left + 'px', top: position.top + 'px' }),
            onMouseDown: function (ev) { if (ev && ev.preventDefault) ev.preventDefault() },
          }, optionRows),
          document.body
        )
      }

      // `display: flex` + `minWidth: 0`, NOT `inline-block`. MEASURED at the compact panel's
      // 176px with two long values: as an inline-block the wrapper kept its own content width
      // while its cell shrank underneath it, so the two dropdowns drew over each other by
      // 52px (button A 13..143, button B 91..221). An inline-block is shrink-to-fit and does not
      // follow a shrinking parent; a flex box here passes the width down, so the value text
      // ellipsizes inside its own button instead of spilling over the next one.
      return h('div', { style: { display: 'flex', flex: '0 1 auto', minWidth: 0, position: 'relative' } },
        h('button', {
          ref: anchorRef,
          type: 'button',
          'data-dsh-flash-focus': '',
          style: compact ? S.selectButtonCompact : S.selectButton,
          // `title` defaults to the selected option, which is all a LONE
          // dropdown needs to say. Two side by side have to name themselves
          // instead — the row's title says what the pair is, never which half is
          // which — so the inline cluster passes its own (see `selectControl`).
          title: props.title !== undefined ? props.title : label,
          'aria-label': props.ariaLabel !== undefined ? props.ariaLabel : undefined,
          onMouseEnter: function (ev) { ev.currentTarget.style.background = hoverBg },
          onMouseLeave: function (ev) { ev.currentTarget.style.background = '' },
          onKeyDown: function (ev) {
            if (ev.key === 'Escape') setOpen(false)
            // Enter/Space toggle open natively on a <button>.
            if ((ev.key === 'Enter' || ev.key === ' ') && !open) { ev.preventDefault(); setOpen(true) }
          },
          onClick: function () { setOpen(!open) },
        },
          h('span', { style: S.selectValueText }, label),
          h('span', { style: chevronStyle }, chevron)
        ),
        portal
      )
    }
//#endregion ───────────────────────────────────────────────────────────────────

    // ── SVG icon for the activity bar (lightning bolt ⚡) ────────────────
//#region StaticAssets ─────────────────────────────────────────────────────────
    // Compact-panel geometry, stated once: the React half decides what to draw, the container
    // decides how wide it is, and a literal in each is how the two would disagree.
    const COMPACT_PANEL_WIDTH = '176px'
    const COMPACT_PANEL_SHADOW = '0 4px 16px 0 rgba(0,0,0,.10)'
    /** Style tag carrying the compact mode's CSS invariant. See `_applyCompactCss()`. */
    const COMPACT_CSS_STYLE_ID = 'dsh-flash-compact-css'

    const LIGHTNING_ICON = {
      path: 'M13 2 3 14h9l-1 8 10-12h-9l1-8z',
      stroke: true,
      size: 20,
    }

    // ── Icon for the header close-on-blur toggle ─────────────────────────
    //    A panel outline with a pointer leaving it: "click away → closes".
    //    pointer-events:none so a click's event.target is always the button
    //    itself, which the standalone header's drag guard compares against.
    // Generated from the SAME `_ICON_PATHS` entry the switch row draws, so the button and the row
    // cannot drift apart — they already had, and two glyphs for one setting read as two settings.
    // The stroke width is `_switchIcon`'s 1.4 for the same reason: one drawing, two places.
    const CLOSE_ON_BLUR_ICON_SVG =
      '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg" style="display:block;pointer-events:none">' +
      _ICON_PATHS['close-on-blur'].map(function (d) {
        return '<path d="' + d + '" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>'
      }).join('') +
      '</svg>'

    // ── Icon for the header compact-mode toggle ───────────────────────────
    //    A panel outline with its left column drawn narrow: a wide panel, and the
    //    strip it collapses to. One glyph, not two — the button's STATE is carried
    //    by `aria-pressed` and its opacity exactly like the close-on-blur toggle, so
    //    a swap in shape would read as a different setting rather than the same one
    //    flipped. `pointer-events: none` for the same reason as above: the head's
    //    drag guard compares `e.target` against the BUTTON.
    const COMPACT_MODE_ICON_SVG =
      '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg" style="display:block;pointer-events:none">' +
      '<rect x="1.75" y="2.75" width="12.5" height="10.5" rx="1.75" stroke="currentColor" stroke-width="1.4"/>' +
      '<path d="M6.1 2.9v10.2" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>' +
      '</svg>'

    // ── Icon for the header "reload page" button ─────────────────────────
    //    A circular-arrow (sync) glyph: "reload what is on screen". The one
    //    click any surface needs when DSH exposes no built-in refresh — the
    //    Desktop client has no reload entry point at all. `pointer-events:none`
    //    for the same reason as the siblings: the head's drag guard compares
    //    `e.target` against the BUTTON.
    const RELOAD_ICON_SVG =
      '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg" style="display:block;pointer-events:none">' +
      '<path d="M3.5 8a4.5 4.5 0 0 1 6.34-4.02.75.75 0 1 0 .62-1.36 6 6 0 1 0 1.1 9.22.75.75 0 0 0-1.13-.99A4.5 4.5 0 0 1 3.5 8Z" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<path d="M13.5 1.9v3.2a.5.5 0 0 1-.5.5H9.75a.5.5 0 0 1 0-1h2.75V1.9a.5.5 0 0 1 1 0Z" fill="currentColor"/>' +
      '</svg>'

    // ── Page-reload helper for the header reload button ────────────────────
    //    A self-contained fade-then-reload, equivalent to the skin system's
    //    own `_fadeBeforeReload` but without the skin trace plumbing (that is
    //    private to `createSkinSystem`, so header code cannot reach it). The
    //    fade-overlay makes the click read as a deliberate transition instead
    //    of a bare white flash.
    function _fadeThenReload() {
      try {
        var overlay = document.createElement('div')
        overlay.setAttribute('data-dsh-flash-fade', '')
        Object.assign(overlay.style, {
          position: 'fixed',
          top: '0', left: '0', right: '0', bottom: '0',
          zIndex: '999999',
          background: 'var(--dsw-alias-bg-base, #fff)',
          opacity: '0',
          transition: 'opacity 150ms ease-in',
          pointerEvents: 'none',
        })
        document.body.appendChild(overlay)
        // Force layout then trigger transition
        overlay.offsetWidth // force reflow
        overlay.style.opacity = '1'
        // Reload after the transition completes
        setTimeout(function () { location.reload() }, 160)
      } catch (_) {
        // Fallback: just reload immediately
        try { location.reload() } catch (__) {}
      }
    }

    // ── close-on-blur: one key, one writer, one change channel ───────────
    //    The panel-header toggle is painted imperatively, so it cannot rely on
    //    React to re-render when the value changes elsewhere — in standalone
    //    mode the Layout switch writes the same setting. Every write therefore
    //    goes through writeCloseOnBlur(), which repaints every mounted header
    //    toggle AND pokes the registry so the switch UI re-renders too. That is
    //    what keeps the two controls in step in both directions.
    const CLOSE_ON_BLUR_KEY = 'dsh-flash:close-on-blur'
    const _closeOnBlurListeners = new Set()

    function readCloseOnBlur() {
      try { return localStorage.getItem(CLOSE_ON_BLUR_KEY) !== 'off' } catch (_) { return false }
    }

    /** Repaint `fn` whenever the setting changes; returns a disposer. */
    function subscribeCloseOnBlur(fn) {
      _closeOnBlurListeners.add(fn)
      return () => { _closeOnBlurListeners.delete(fn) }
    }

    /** The ONLY writer of the setting. `registry` may be undefined. */
    function writeCloseOnBlur(on, registry) {
      try { localStorage.setItem(CLOSE_ON_BLUR_KEY, on ? 'floating' : 'off') } catch (_) {}
      for (const fn of Array.from(_closeOnBlurListeners)) {
        try { fn() } catch (_) {}
      }
      // The standalone Layout switch lives inside the panel, which re-renders
      // only when the registry version changes. In workbench mode no such
      // switch is registered and notifyChange() is a no-op.
      if (registry) {
        try { registry.notifyChange('dsh-flash:close-on-blur') } catch (_) {}
      }
    }

    function closeOnBlurLabel(on) {
      return `${t('closeOnBlur')}: ${t(on ? 'closeOnBlurOn' : 'closeOnBlurOff')}`
    }

    /**
     * The panel-header chrome a dock host mounts: close-on-blur toggle + close.
     *
     * The dock adapter renders the quick-control panel through dock-base's
     * `registerPanel`, whose `headerComponent` this is. That header used to be
     * written inside the adapter and reached back into SEVEN internals of this
     * file — the close-button style, the three close-on-blur accessors, the
     * glyph, and the repaint-subscription slot. Publishing those one by one
     * would have made each of them API; the core therefore hands out the whole
     * header instead (`createPanelHeader(registry)` → `PanelHeader`), and the
     * adapter only forwards it.
     *
     * Painted imperatively rather than with hooks on purpose: dock-base may call
     * `headerComponent` as a plain render function rather than mounting it as a
     * component, which would make hooks illegal. `props.wb` is the dock-base
     * workbench service the close button drives.
     *
     * `registry` is the core's own quickControl registry — the SAME one the
     * standalone Layout switch writes through, so both controls stay in step.
     * (The version this replaced passed the workbench service where the registry
     * was expected, so its notifyChange threw into a try/catch: the workbench
     * header never repainted the switch, which the comment excused as a no-op.)
     */
    function createPanelHeader(registry) {
      // ONE mounted workbench header at a time, so a single disposer slot is
      // enough to keep the repaint subscription from leaking across renders.
      let cobHeaderDispose = null
      return function PanelHeader(props) {
        // Two shapes, on purpose. The service (see `dshFlashPanel`) hands it
        // `{ wb }`. But dock-base calls a registered header with its own ViewProps
        // — `{ ctx, viewId, sessionId, active, seed }` — and the version this
        // replaced read the workbench out of exactly that `ctx`. Accepting both
        // means a host can pass its raw props straight through, and the adapter
        // (which has `wb` in hand) does not have to know either.
        const wb = (props && props.wb)
          || (props && props.ctx && props.ctx.get ? props.ctx.get('workbench') : undefined)
        const close = () => {
          if (!wb) return
          let layout = null
          try { layout = wb.getLayout() } catch (_) { return }
          const myFloat = Object.entries((layout && layout.floatingWindows) || {})
            .find(([, fw]) => fw && fw.viewId === 'dock-flash:quick-control')
          if (myFloat) {
            try { wb.closeViewInstance(myFloat[0]) } catch (_) {}
            return
          }
          try { wb.updateLayout({ activity: null }) } catch (_) {}
        }
        const cobPaint = (el) => {
          if (!el) return
          const on = readCloseOnBlur()
          el.style.opacity = on ? '1' : '0.55'
          el.style.background = on
            ? 'var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.18))'
            : 'transparent'
          el.setAttribute('aria-pressed', String(on))
          el.setAttribute('aria-label', closeOnBlurLabel(on))
          el.setAttribute('title', closeOnBlurLabel(on))
        }
        return h('div', { style: { display: 'flex', alignItems: 'center', gap: '2px' } },
          h('button', {
            type: 'button',
            // React calls this with null on unmount — dispose first, then
            // re-subscribe for the newly mounted node.
            ref: (el) => {
              if (cobHeaderDispose) { cobHeaderDispose(); cobHeaderDispose = null }
              if (el) {
                cobPaint(el)
                cobHeaderDispose = subscribeCloseOnBlur(() => cobPaint(el))
              }
            },
            style: { ...S.panelCloseBtn, fontSize: '14px', display: 'inline-flex', alignItems: 'center' },
            onClick: (e) => {
              // The ONLY writer, with the registry it must poke — see above.
              writeCloseOnBlur(!readCloseOnBlur(), registry)
              cobPaint(e.currentTarget)
            },
            onMouseEnter: (e) => { e.currentTarget.style.opacity = '1' },
            onMouseLeave: (e) => cobPaint(e.currentTarget),
            dangerouslySetInnerHTML: { __html: CLOSE_ON_BLUR_ICON_SVG },
          }),
          h('button', {
            type: 'button',
            // A page reload — the one refresh DSH Desktop exposes no entry for.
            // Reuses the same fade-before-reload the skin switcher drives, so the
            // click reads as a deliberate transition rather than a white flash.
            style: S.panelCloseBtn,
            'aria-label': 'Reload page',
            title: 'Reload page',
            onClick: (e) => { e.stopPropagation(); _fadeThenReload() },
            onMouseEnter: (e) => {
              e.currentTarget.style.background = 'var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.12))'
            },
            onMouseLeave: (e) => {
              e.currentTarget.style.background = 'transparent'
            },
            dangerouslySetInnerHTML: { __html: RELOAD_ICON_SVG },
          }),
          h('button', {
            type: 'button',
            style: S.panelCloseBtn,
            'aria-label': 'Close',
            title: 'Close',
            onClick: close,
            onMouseEnter: (e) => {
              e.currentTarget.style.background = 'var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.12))'
            },
            onMouseLeave: (e) => {
              e.currentTarget.style.background = 'transparent'
            },
          }, '×')
        )
      }
    }

    /**
     * How long a host's claim may stand without any panel registration before the
     * core takes the panel back (see `host.claim()` in the panel service).
     *
     * Generous on purpose: the adapter registers synchronously right after
     * claiming, so this window is only ever reached when the adapter's
     * registration THREW — and the cost of waiting is a ⚡ that appears two
     * seconds late, against a page that would otherwise show nothing at all.
     */
    const CLAIM_WATCHDOG_MS = 2000

    // ── Inject CSS keyframe animation for changelog entries ──────────────
    if (typeof document !== 'undefined') {
      const _styleId = 'dsh-flash-changelog-styles'
      if (!document.getElementById(_styleId)) {
        const _style = document.createElement('style')
        _style.id = _styleId
        _style.textContent = '@keyframes dockFlashFadeIn{from{opacity:0;transform:translateY(-4px)}to{opacity:1;transform:translateY(0)}}'
        document.head.appendChild(_style)
      }
    }

    // ── Inject focus-visible rings for interactive elements ─────────────
    // Inline styles cannot express `:focus-visible`, so every interactive
    // control carries a `data-dsh-flash-focus` attribute and a single,
    // one-time <style> block turns that attribute into DSH's native focus
    // ring (--dsw-focus-ring-width solid --dsw-focus-ring-color). The
    // attribute-only list lives above (toggle, slider, select, buttongroup,
    // action, close buttons); this rule is what actually paints it.
    function injectFocusStyles() {
      if (typeof document === 'undefined') return
      if (document.getElementById('dsh-flash-focus-styles')) return
      const _s = document.createElement('style')
      _s.id = 'dsh-flash-focus-styles'
      _s.textContent = [
        '[data-dsh-flash-focus]:focus-visible {',
        '  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary, #4176e6));',
        '  outline-offset: 2px;',
        '}',
      ].join('\n')
      document.head.appendChild(_s)
    }
    injectFocusStyles()

    // ── DSH turn rail (右侧「轮次导航」时间线): optional left-side placement ──
    //    DSH renders that rail as hardcoded, right-anchored JSX inside
    //    @deepseek-ai/dsh-client-ui-chat (TurnNavigator) and exposes no
    //    setting, slot or service for it — it is not in the slot tree, so
    //    ctx.slots.* cannot touch it. The only lever is an injected CSS
    //    override, which is why this switch is a DOM override and not a
    //    workbench call.
    //
    //    Selector contract: anchor on the stable class SUFFIX plus the element
    //    type — never on the `eGxaPq` CSS-module hash, which is a build hash
    //    that changes whenever DSH rebuilds that stylesheet. `nav[class*=
    //    "_frame"]` is unique in DSH today (the other <nav>s carry
    //    `_crumbs` / `_nav` / `_panelList`); the bare `[class*="_frame"]`
    //    is NOT — eight DSH modules use a `frame` class. `*=` rather than `$=`
    //    because DSH joins class lists (`[styles.scroller, fadeBottom?].join('
    //    ')`), so a suffix test can stop matching on a rail that merely grew;
    //    `_preview` is the one token that must stay `$=`, since `_previewPrompt`
    //    and `_previewResponse` are its siblings inside the same card.
    //
    //    All four rules are load-bearing: the frame is right-anchored, the
    //    mark button inside it is horizontally anchored, the dash is
    //    `::before{right:0}`, and the hover preview opens toward
    //    `right:calc(100% + 10px)`. Flip one and the rail looks lopsided or
    //    the preview card lands off-screen.
    //
    //    **The frame's offset is MIRRORED from DSH, never computed here.** The
    //    old code reused DSH 0.1.5's own expression
    //    (`calc(12px - (var(--dsh-composer-side-clearance) + 16px))`), which was
    //    correct only for the slot layout of that version; 0.1.7 restructured
    //    that slot and the expression became a -20px offset that hid the whole
    //    rail off the left edge. `_railNativeRight()` reads whatever DSH
    //    currently declares, so the mirror survives the restructure and the
    //    next one.
    const TURN_RAIL_LEFT_KEY = 'dsh-flash:turn-rail-left'
    const TURN_RAIL_STYLE_ID = 'dsh-flash-turn-rail'

    /** DSH's OWN `right` for the rail, read from the stylesheet it ships.
     *
     *  The mirror has to come from here rather than from a formula of our own,
     *  because that declaration encodes the geometry of the slot the rail sits
     *  in — and **DSH restructured that slot in 0.1.7**:
     *
     *    - 0.1.5: `._slot` was `position:sticky`, in flow, so it was inset by
     *      its parent's `padding: 16px calc(var(--dsh-composer-side-clearance) + 16px)`;
     *      the rail's own `right` was `calc(12px - (clearance + 16px))` to cancel
     *      that inset. Mirroring the same expression put `left` 12px from the
     *      real edge, which is why this switch worked.
     *    - 0.1.7: the slot is `position:absolute; left:0; right:0;
     *      padding-inline:calc(clearance + 16px)`. An absolutely positioned
     *      child is placed against its containing block's padding BOX, which the
     *      slot's own padding does NOT inset — so the rail's `right` became a
     *      plain `12px`, and the old compensation evaluated to
     *      `calc(12px - 32px)` = **-20px**. The 28px rail, and every dash on it
     *      (drawn from `left:0`), sat off the left edge: present, correct and
     *      invisible.
     *
     *  Mirroring DSH's own value is right on both layouts, right for the
     *  `[data-conversation-scroll]` variant (same declaration), and right for
     *  the next restructure. Returns the cached value once found, or null while
     *  DSH's sheet has not loaded yet so the caller can fall back. */
    let _railRightCache = null
    function _railNativeRight() {
      if (_railRightCache !== null) return _railRightCache
      try {
        const sheets = document.styleSheets
        for (let s = 0; s < sheets.length; s++) {
          let rules = null
          try { rules = sheets[s].cssRules } catch (_) { continue }
          if (!rules) continue
          for (let r = 0; r < rules.length; r++) {
            const rule = rules[r]
            if (!rule || typeof rule.selectorText !== 'string' || !rule.style) continue
            // DSH's own rule is the bare class selector, `.eGxaPq_frame`.
            if (!/^\.[A-Za-z0-9_-]+_frame$/.test(rule.selectorText)) continue
            const right = rule.style.getPropertyValue('right')
            if (right) {
              _railRightCache = String(right).trim()
              return _railRightCache
            }
          }
        }
      } catch (_) {}
      return null
    }

    /** The mirrored declarations, built from DSH's own anchoring. */
    function _turnRailLeftCss() {
      const right = _railNativeRight() || '12px'
      return [
        // The frame — the one declaration that decides whether the rail is on
        // screen at all.
        'nav[class*="_frame"]{right:auto!important;left:' + right + '!important}',
        // Mark button — pins BOTH edges. 0.1.7 already ships `left:0;right:0`,
        // so this is a no-op there. 0.1.5 ships `inset:0 0 0 auto` + width:20px,
        // where `left:0` wins over the still-present `right:0` (an over-constrained
        // box drops `right` in LTR) and mirrors it. The old `inset:0 auto 0 0`
        // instead collapsed this button's width to zero on 0.1.7, taking its
        // click target with it.
        'nav[class*="_frame"] button[class*="_mark"]{left:0!important;right:0!important}',
        // Dash — move the anchor AND the transform origin. 0.1.7 sizes the dash
        // with `transform:scaleX()` about `transform-origin:100%`, so a mirrored
        // dash keeping that origin grows the wrong way. 0.1.5 has no transform
        // here, where the extra declaration is inert.
        'nav[class*="_frame"] button[class*="_mark"]::before{right:auto!important;left:0!important;transform-origin:0!important}',
        // Hover preview — opens away from the rail. `right:calc(100% + 10px)` in
        // BOTH versions, so this half of the mirror is fixed.
        'nav[class*="_frame"] div[class$="_preview"]{right:auto!important;left:calc(100% + 10px)!important}',
      ].join('')
    }

    function readTurnRailLeft() {
      try { return localStorage.getItem(TURN_RAIL_LEFT_KEY) === 'on' } catch (_) { return false }
    }

    /** The ONLY writer of the placement: one key, one injected rule. */
    function writeTurnRailLeft(on) {
      try { localStorage.setItem(TURN_RAIL_LEFT_KEY, on ? 'on' : 'off') } catch (_) {}
      applyTurnRailLeft()
    }

    /** Idempotent. Keeps the tag in <head> while enabled so it also applies to
     *  a rail that mounts later (the rail exists only while a session with
     *  turns is open), and removes it — never `disabled` — when switched off
     *  (Critical Rule 2). Re-writes the text only when the mirror actually
     *  changed, so the per-second retry below costs no style recalc. */
    function applyTurnRailLeft() {
      try {
        const el = document.getElementById(TURN_RAIL_STYLE_ID)
        if (!readTurnRailLeft()) {
          if (el) el.remove()
          return
        }
        const css = _turnRailLeftCss()
        if (!el) {
          const tag = document.createElement('style')
          tag.id = TURN_RAIL_STYLE_ID
          tag.textContent = css
          document.head.appendChild(tag)
          return
        }
        if (el.textContent !== css) el.textContent = css
      } catch (_) {}
    }
    // ── Another plugin owning the timeline surface ────────────────────────
    //    When a plugin whose job is the turn timeline is loaded, the rail on
    //    screen is THAT plugin's surface — dsh-flash must withdraw its
    //    placement switch rather than compete for the same edge. This is a
    //    policy question ("whose timeline is this?"), not a geometry one, so
    //    it cannot be answered by inspecting the rail's box.
    //
    //    dsh-codex-timeline (>=0.6.0) is the concrete case: it enhances DSH's
    //    native rail in place rather than rendering a second timeline, tags it
    //    with data-dsh-nav* (including dshNavxOriginalDisplay and
    //    dshNavigationSide — it moves and can hide the rail itself), watches
    //    those attributes with its own MutationObserver, and ships a
    //    `<style data-plugin="dsh-codex-timeline">`.
    //
    //    A DISABLED plugin is absent from both the boot manifest and the
    //    module graph, so "loaded" here really means "installed and switched
    //    on" — exactly the state in which the native rail stops being DSH's.
    const _timelineOwnerHint = /timeline/i
    function _timelineOwner() {
      try {
        // (a) The rail carries another plugin's ownership markers. DSH sets no
        //     data-* of its own on this element, so any nav/timeline-shaped one
        //     means someone else decorated the rail we are about to move.
        const rail = document.querySelector('nav[class*="_frame"]')
        if (rail !== null) {
          for (const key in rail.dataset) {
            if (/nav|timeline/i.test(key)) return 'rail:' + key
          }
        }
        // (b) A timeline plugin's stylesheet is in the document.
        const styled = document.querySelector('style[data-plugin*="timeline" i], link[data-plugin*="timeline" i]')
        if (styled !== null) return 'style:' + String(styled.getAttribute('data-plugin') || '')
        // (c) Boot manifest: every client plugin the host composed.
        const entries = window.__DSH_BOOT__ && window.__DSH_BOOT__.entries
        if (Array.isArray(entries)) {
          for (const entry of entries) {
            const id = entry && entry.id
            if (typeof id === 'string' && _timelineOwnerHint.test(id) && !/^dock-flash/.test(id)) {
              return 'boot:' + id
            }
          }
        }
      } catch (_) {}
      return null
    }

    /** Diagnose DSH's turn rail in one shot: `visible` is what the switch's
     *  predicate consumes, `rails[]` says what every candidate looked like,
     *  `owner` names the plugin that has taken the surface over.
     *  Exposed on window as `dshFlashTurnRail()`.
     *
     *  Scans ALL candidates, not the first: more than one rail can be mounted
     *  at once (a sub-session panel, the right sidebar, a retained view of the
     *  previous session), and `querySelector` would happily answer for a hidden
     *  one while the visible rail is further down the document. */
    function turnRailProbe() {
      try {
        const owner = _timelineOwner()
        // Class tests use `*=` (contains), not `$=` (ends with), because DSH
        // BUILDS these class attributes by JOINING a list: the scroller is
        // `[styles.scroller, fadeTop?, fadeBottom?].join(' ')`, so any rail long
        // enough to scroll carries `"…_scroller …_fadeBottom"`. A suffix test
        // then silently stopped matching, `usable` went empty and the turn-rail
        // switch hid itself — vanishing exactly when there were enough turns to
        // be worth moving, which is why it read as a feature that had been lost.
        // `*=` is safe for both tokens: neither `_frame` nor `_scroller` is a
        // prefix of a sibling class in that module. `_preview` is the exception
        // — its siblings `_previewPrompt`/`_previewResponse` mean the stylesheet
        // must keep `$=` there.
        const rails = Array.from(document.querySelectorAll('nav[class*="_frame"]'))
        const parts = rails.map((el) => {
          const rect = el.getBoundingClientRect()
          // Structural signature, so a future `_frame` class on an unrelated
          // <nav> cannot be mistaken for the rail.
          const scroller = el.querySelector('div[class*="_scroller"]') !== null
          const marks = el.querySelectorAll('button[class*="_mark"]').length
          // "In the DOM" is not "on screen". `display:none` (DSH's own
          // `@container (width<=900px)` hide) reports a zero rect, but so does
          // the ordinary case of a rail whose height collapses to 0 in a short
          // conversation viewport (`height: min(--turn-natural-height, max(0px,
          // --turn-rail-band - 64px), 420px)`) — and a 28x0 box is exactly what
          // a rect-COUNT test accepts. Hence the explicit box + viewport test.
          return {
            cls: el.className,
            scroller,
            marks,
            rect: { x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.width), h: Math.round(rect.height) },
            visible: rect.width > 0 && rect.height > 0 &&
              rect.bottom > 0 && rect.right > 0 && rect.top < innerHeight && rect.left < innerWidth,
          }
        })
        const usable = parts.filter((p) => p.scroller && p.marks > 0)
        const onScreen = usable.some((p) => p.visible)
        // Ownership outranks geometry: a rail that another plugin owns must
        // never enable dsh-flash's placement switch, however visible it is.
        const visible = onScreen && owner === null
        return {
          visible,
          reason: owner !== null ? 'owned-by:' + owner
            : rails.length === 0 ? 'no-rail'
            : usable.length === 0 ? 'no-usable-rail'
            : !onScreen ? 'all-hidden'
            : 'ok',
          owner,
          count: rails.length,
          viewport: { w: innerWidth, h: innerHeight },
          rails: parts,
        }
      } catch (e) { return { visible: false, reason: 'throw: ' + e, owner: null, count: 0, rails: [] } }
    }

    /** The conversation's scrollable viewport, or null when no session is open.
     *
     *  This is the anchor for the standalone overlay trigger. It is found by
     *  STRUCTURAL SIGNATURE rather than by class name, for the same reason the
     *  turn rail is: `wSkVaW_scrollBody` is a CSS-module hash that changes
     *  whenever DSH rebuilds that stylesheet, so matching it would break
     *  silently on an unrelated DSH upgrade. What identifies the element is
     *  what it DOES — it is the scrolling column the messages live in.
     *
     *  Two properties make it the right anchor beyond being the scroller:
     *  it carries `scrollbar-gutter: stable`, so the scrollbar's width is
     *  reserved whether or not one is showing (the offset therefore does not
     *  jump as content grows), and `clientWidth` reports that content box
     *  directly, so the gutter is subtracted without guessing its width.
     *
     *  Scans every candidate and prefers the largest visible one: a retained
     *  view of a previous session, or a sub-session panel, can leave a second
     *  scroller mounted, and `querySelector` would happily answer with a
     *  hidden one. */
    function conversationViewport() {
      try {
        var best = null
        var candidates = document.querySelectorAll('div[class*="_scrollBody"]')
        for (var i = 0; i < candidates.length; i++) {
          var el = candidates[i]
          var cs = getComputedStyle(el)
          if (cs.overflowY !== 'auto' && cs.overflowY !== 'scroll') continue
          var rect = el.getBoundingClientRect()
          // "In the DOM" is not "on screen" — the same trap the turn-rail probe
          // documents at length. A zero box, or one fully outside the viewport,
          // is not an anchor.
          if (rect.width <= 0 || rect.height <= 0) continue
          if (rect.bottom <= 0 || rect.right <= 0 || rect.top >= innerHeight || rect.left >= innerWidth) continue
          if (best === null || rect.width * rect.height > best.rect.width * best.rect.height) {
            best = { el: el, rect: rect, cs: cs }
          }
        }
        if (!best) return null
        var rect = best.rect
        // The gutter: `scrollbar-gutter: stable` reserves it permanently, so
        // this is a constant for the session rather than a value that changes
        // when the content crosses the scroll threshold.
        var gutter = Math.max(0, rect.width - best.el.clientWidth)
        return {
          el: best.el,
          rect: rect,
          gutter: gutter,
          // Right edge of the CONTENT box — i.e. inside the scrollbar, which is
          // what "do not cover the scrollbar" means in coordinates.
          contentRight: rect.right - gutter,
          scrollable: best.el.scrollHeight > best.el.clientHeight,
        }
      } catch (_) { return null }
    }

    /** The switch's `visible` predicate. */
    function dshTurnRailVisible() { return turnRailProbe().visible }
//#endregion ───────────────────────────────────────────────────────────────────

    // ═══════════════════════════════════════════════════════════════════════
    // ── Host-backed user preferences ──────────────────────────────────────
    // ═══════════════════════════════════════════════════════════════════════
//#region Preferences ──────────────────────────────────────────────────────────
    // Three preferences used to live only in localStorage, which made them
    // browser preferences rather than user preferences: a second browser, a
    // cleared cache or another machine lost them. They now live in the host
    // settings namespace with localStorage demoted to a cache.
    //
    // The shape of this layer is forced by one constraint: every reader is
    // SYNCHRONOUS and runs on render paths (`readPanelOrder` is called while
    // painting the panel), while the host is only reachable through an async
    // `remote.settings` call. So reads come from an in-memory value, the host
    // is consulted once at startup, and every write goes to all three layers —
    // memory (so the UI updates now), localStorage (so a reload shows the right
    // thing before the host answers) and the host (so it outlives the browser).
    //
    // localStorage is a cache, never the authority: after the host answers at
    // startup, the host's value wins, because it is the one that survives.

    /** Cache of what the host last told us; null until it has answered. */
    var _hostPrefs = null
    /** Reference to the alert registry, set in apply(). */
    var _alertRegistryRef = null

    /** Reference to the Cordis context, set in apply(). Used by _navigateToAlertProvider. */
    var _applyCtx = null

    /** Navigation target: when the panel is not yet mounted, the navigation
     *  signal is stored here and picked up on the component's first render.
     *  When the panel IS already mounted, a DOM CustomEvent carries the signal
     *  immediately.  Both paths are needed because a module-level variable
     *  cannot wake a mounted component (no re-render), and a DOM event cannot
     *  reach an unmounted one (no listener). */
    var _pendingNavTarget = null

    /** Monotonic counter for navigation dedup.  Each call to
     *  _navigateToAlertProvider increments this; both the mount-time check and
     *  the event handler record which seq they last processed, so whichever
     *  fires first consumes the navigation and the second is a no-op. */
    var _navSeq = 0

    /** Standalone-mode panel opener, set by mountStandaloneSlotTrigger.
     *  Unlike triggerEl.click() this is open-only — a no-op when the panel
     *  is already visible, so navigation never accidentally closes it. */
    var _standaloneOpenPanel = null

    /** Provider-id → switch id mapping for navigating from alert detail to panel config. */
    var _PROVIDER_SWITCH_MAP = {
      'dsh-flash-ctx-mon:context-alert': 'dsh-flash-ctx-mon:monitor-context',
      'dsh-flash-mem-mon:host-memory-alert': 'dsh-flash-mem-mon:monitor-memory',
      'dsh-flash-net-mon:network-alert': 'dsh-flash-net-mon:monitor-network',
      'dsh-flash-net-mon:network-audit': 'dsh-flash-net-mon:monitor-network',
    }

    /** Open the QuickControl panel and navigate to the switch associated with the
     *  given alert provider. Works in both workbench and standalone modes.
     *
     *  Navigation uses a dual mechanism to cover both timing windows:
     *   - _pendingNavTarget: stored for the component's mount-time check, when
     *     the panel was not open and the component hasn't mounted yet.
     *   - 'dock-flash:navigate' CustomEvent: dispatched after a short delay for
     *     the case where the component IS already mounted (or mounts fast enough).
     *  Both paths are needed because a module variable cannot wake a mounted
     *  component (no re-render), and a DOM event cannot reach an unmounted one
     *  (no listener). */
    function _navigateToAlertProvider(providerId) {
      var switchId = _PROVIDER_SWITCH_MAP[providerId]
      if (!switchId) return

      // Store for the mount-time check (panel not yet mounted)
      _pendingNavTarget = switchId
      _navSeq++

      // Open the panel (without toggling it closed if already open)
      var wb = _applyCtx && _applyCtx.get ? _applyCtx.get('workbench') : undefined
      if (wb) {
        // Workbench mode — open the dsh-flash panel view
        try { wb.openView('dock-flash:quick-control') } catch (_) {}
      } else {
        // Standalone mode — open the panel directly (not via triggerEl.click(),
        // which would TOGGLE and close it if already open)
        if (typeof _standaloneOpenPanel === 'function') {
          _standaloneOpenPanel()
        }
      }

      // Also dispatch a DOM event for the "already mounted" case.  The delay
      // is generous: React 18's createRoot().render() is fully async, and the
      // useEffect that registers the listener is a passive effect that runs
      // after commit + paint.  300 ms covers even slow devices.
      var seq = _navSeq
      setTimeout(function () {
        document.dispatchEvent(new CustomEvent('dock-flash:navigate', {
          detail: { switchId: switchId, seq: seq },
        }))
      }, 300)
    }
    /**
     * The dsh-flash namespace's current revision.
     *
     * `settings.update` takes THREE arguments — `(ns, patch, expectedRevision)` —
     * and the RUNTIME enforces all three even though the wire schema marks the
     * third optional (`z.union([z.undefined(), z.number()])`); calling it with
     * two throws `expected 3 argument(s), got 2`. The revision is a
     * compare-and-set token: it arrives as `ns.revision` in describe(), and
     * every successful write returns a new one, so it is refreshed per response.
     * Measured against @deepseek-ai/dsh-client-ui-settings, which threads it as
     * `expectedRevision ?? pendingRevision ?? snapshot.revision`.
     */
    var _hostRevision = null
    /** Serialization tail for host preference writes, plus the fence they share.
     *
     *  Every dsh-flash write to the `dsh-flash` namespace is a compare-and-set
     *  carrying ONE `expectedRevision` fence (the value z.readThenWrite
     *  validates against). With concurrent writers that fence is only correct if
     *  it is the LATEST revision the host has produced — and our `_hostRevision`
     *  cache is refreshed only from a write's own response. Issuing two writes
     *  while the first is still in flight makes the second reuse the first's
     *  stale fence and get rejected with "expected revision N, now N+1": a race
     *  that is entirely self-inflicted in a single-browser session. The official
     *  DSH settings client (ConfigFormController.enqueue) avoids it by chaining
     *  every write onto ONE promise tail so only one is ever in flight, and by
     *  fencing each queued write on the last known host revision
     *  (`pendingRevision ?? snapshot.revision`). This plugin mirrors that: every
     *  host write goes through `_prefWriteTail` (serialized), and its fence is
     *  `_pendingRevision` — the revision the most recent write reported, which
     *  survives an older `describe()` resolving late with a stale value.
     */
    var _prefWriteTail = Promise.resolve()
    var _pendingRevision = null
    function _fenceRevision() {
      // A pending value outranks the describe/mirror one: the shared mirror only
      // folds the LATEST settlement in, so a write that is still ahead of it must
      // hand its own next revision onward rather than let an older snapshot win.
      if (_pendingRevision !== null) return _pendingRevision
      return _hostRevision === null ? undefined : _hostRevision
    }
    /** The plugin context, set in apply(). The preference writers below are
     *  called from render paths and switch handlers that never receive `ctx`,
     *  so it is held here rather than threaded through every call site. Null
     *  before apply() runs, which `savePrefs` tolerates (the write then lands
     *  in memory and localStorage only). */
    var _prefCtx = null
    /** Callbacks to run when the host's preferences arrive or change. */
    var _prefListeners = []

    // ── Compact panel: the mode, its ONE reader and its ONE writer ────────
    // The compact-mode button in the panel header flips it through `_setCompactPanel()`; the panel
    // asks `_compactPanel()` while rendering. Kept here rather than inside the standalone closure
    // because the PANEL is a different scope from the TRIGGER, and a second copy of this flag is
    // exactly how the two surfaces would start disagreeing about which panel is on screen.
    function _compactPanel() {
      return !!(_hostPrefs && _hostPrefs.compactPanel)
    }

    /** Did the panel component actually re-render, and what did it decide?
     *
     *  Written during render, surfaced through `dshFlashPanelService().renders`. It exists because a symptom was
     *  diagnosed three times from the shape of this file and got it wrong three times. The
     *  decisive observation — "the container moved to 176px but a full text tab header stayed
     *  inside it" — has exactly one explanation (the tree did not re-render), and no reading of
     *  the source can establish whether the tree re-rendered. So the render says so.
     *
     *  Counted by SURFACE because the same component is mounted by two parents: a total that
     *  climbs while `standalone` does not means the docked panel re-rendered and the floating
     *  one did not, which is a different bug from "nothing re-renders".
     *
     *  Two scalars and three booleans, reset only by a reload. Never a log, never a ring. */
    var _renderCount = { standalone: 0, docked: 0 }
    var _renderSeen = { minimal: false, pref: false, standalone: false }

    /** One identity token per loaded COPY of this bundle.
     *
     *  "Each toggle adds another header" has a reading no in-file sweep can fix: two copies of
     *  `lib/client.js` loaded side by side — two closures, two `_hostPrefs`, two panels, and one
     *  button that only flips its own copy. Counting the tokens `window.dshFlashCopies` holds
     *  after the apply answers that directly: 2 means the diagnosis was looking in the wrong
     *  file all along. */
    var _copyToken = 'copy-' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 1e6).toString(36)
    try {
      if (typeof window === 'object' && window) {
        if (!Array.isArray(window.dshFlashCopies)) window.dshFlashCopies = []
        window.dshFlashCopies.push(_copyToken)
      }
    } catch (_) {}

    /** Is the compact panel in force on THIS surface?
     *
     *  STANDALONE ONLY, and that is a deliberate retreat rather than the original design. The mode
     *  was briefly offered in the docked panel too, through a toggle in its header and a second
     *  preference — and it did not earn its place there: the docked panel's width belongs to
     *  dock-base (its contract has no width field in `ViewDefinition` or `WorkbenchLayout`), so the
     *  mode could never make that panel narrower, only strip chrome from somebody else's window.
     *  The compact-mode button in the standalone panel's header is the single entry point.
     *
     *  Callable on its own so the answer is inspectable: `window.dshFlashCompactMode(true)`. */
    function _compactPanelForSurface(props) {
      return !!(props && props.standalone === true) && _compactPanel()
    }

    /** Compact mode's guarantee that does NOT depend on a React re-render.
     *
     *  Compact mode has two halves, and they were implemented differently. Width, border, radius,
     *  shadow and the title are set IMPERATIVELY by `applyCompactSurface()` — they move every time,
     *  unconditionally. Hiding the text tab header was DECLARATIVE only: `renderTabHeader()` returns
     *  `null` while `minimal` holds. So the single rule the user reported broken was the single rule
     *  that only held if the tree happened to re-render after the flip — which is why four fixes to
     *  the render path, all of them correct about the render path, changed nothing.
     *
     *  This makes the rule a CSS invariant instead: while compact is on, a text tab header inside
     *  the standalone container cannot be displayed, whatever that container's last render drew.
     *  `!important` is load-bearing: per the CSS cascade an inline `style` declaration outranks a
     *  stylesheet declaration, and only an `!important` one reverses that — the header's own style
     *  object carries `display: flex` in both of its variants.
     *
     *  Scoped by `[data-dsh-plugin="dsh-flash-standalone"]`, which only the floating container
     *  carries (`ensurePanelContainer`), so the docked panel keeps its headers by design. The
     *  compact CHIP carries `data-dsh-flash-tab`, a different name, and stays visible.
     *
     *  Idempotent and reversible, the way every style tag in this file works: identical text is not
     *  rewritten, and compact OFF removes the tag rather than disabling it (Critical Rule 2). */
    function _applyCompactCss() {
      try {
        var compact = _compactPanel()
        var tag = document.getElementById(COMPACT_CSS_STYLE_ID)
        if (!compact) {
          if (tag) tag.remove()
          return
        }
        if (!tag) {
          tag = document.createElement('style')
          tag.id = COMPACT_CSS_STYLE_ID
          document.head.appendChild(tag)
        }
        var css = '[data-dsh-plugin="dsh-flash-standalone"] [data-dsh-flash-tab-header]' +
          '{display:none !important}'
        if (tag.textContent !== css) tag.textContent = css
      } catch (_) {}
    }

    function _setCompactPanel(on) {
      var next = !!on
      var patch = { compactPanel: next }
      if (_hostPrefs) _hostPrefs.compactPanel = next
      // Optimistic in memory, persisted through the one writer: the panel re-renders from
      // `_emitPrefs`, not from the host's answer, so the button is instant and a rejected write
      // can still roll the flag back through `savePrefs`' own error path.
      try { savePrefs(_prefCtx, patch, null) } catch (_) {}
      // `_emitPrefs()` IS the re-render signal for this flag, in both halves: the imperative one
      // repaints the container, and the panel subscribes through `_subscribePrefs` because it can
      // NOT go through the registry. `notifyChange(id)` bumps the version only for an id that was
      // `registerSwitch`ed — and this flag is not a switch — so the call this line used to make
      // here was a silent no-op that read as coverage: the container moved to 176px while the tree
      // kept drawing the full text tab header it had rendered before the flip.
      _emitPrefs()
    }

    function _subscribePrefs(fn) {
      _prefListeners.push(fn)
      return function () {
        var i = _prefListeners.indexOf(fn)
        if (i >= 0) _prefListeners.splice(i, 1)
      }
    }

    function _emitPrefs() {
      // The CSS invariant rides the SAME signal as the listeners, ahead of them, and here rather
      // than inside `_setCompactPanel`: this is also where the async host reply lands (the initial
      // `describe()`), and a page that boots with `compactPanel: true` must never draw a header the
      // rule would remove a moment later.
      _applyCompactCss()
      _prefListeners.slice().forEach(function (fn) {
        try { fn() } catch (e) { console.warn('[dsh-flash] pref listener threw:', e) }
      })
    }

    /** The host's settings handle, or undefined when unavailable. */
    function _remoteSettings(ctx) {
      // `ctx.remote` is the declared-namespace accessor and is the form that
      // works; `ctx.get('remote')` returns undefined for a typert namespace.
      // `ctx.get` is kept as a fallback only so a harness exposing the
      // namespace the older way still resolves.
      try {
        if (ctx && ctx.remote && ctx.remote.settings) return ctx.remote.settings
      } catch (_) {}
      try {
        var remote = ctx && ctx.get ? ctx.get('remote') : undefined
        return remote && remote.settings ? remote.settings : undefined
      } catch (_) { return undefined }
    }

    /** Why the last load ended as it did. Reported by `dshFlashPrefs()`.
     *
     *  This exists because the first version of this loader returned `false` on
     *  every failure path and logged nothing, so "the preferences did not save"
     *  arrived with no way to tell which of the four steps had failed — the same
     *  silent-failure shape as the `require` in a try/catch that Critical Rule 11
     *  is about. Every exit now records a named reason. */
    var _prefsLoadState = { ok: false, reason: 'not attempted yet', detail: null, at: null }

    function _prefsFail(reason, detail) {
      _prefsLoadState = { ok: false, reason: reason, detail: detail || null, at: new Date().toISOString() }
      console.warn('[dsh-flash] host preferences NOT loaded — ' + reason + (detail ? ': ' + detail : ''))
      return false
    }

    /** Normalize a `describe()` result into a promise. NEVER let this throw.
     *
     *  `settings.describe().then(...)` is not safe, and the reason is that the
     *  SAME method name has two implementations:
     *
     *  - the WIRE form, where the typert gateway wraps the call and hands back a
     *    Promise;
     *  - the DIRECT form, where `ctx.remote.settings` is (or resolves to) the
     *    host controller itself. `SettingsController.describe()` in
     *    `@deepseek-ai/dsh-api-settings-controller` is **synchronous** and returns
     *    `{ writable, hasDocument, namespaces }` — measured there, and the reason
     *    the parser below already accepts both `{ ok, value }` and a bare view.
     *    In that shape `.then` is not a function.
     *
     *  And it can THROW: the same controller's `provider()` raises
     *  "settings service is absent: mount @deepseek-ai/dsh-settings …" when
     *  nothing is mounted. `Promise.resolve()` alone would not contain that,
     *  because the argument is evaluated first — hence the guard around the call.
     *
     *  WHY THIS MATTERS BEYOND A LOG LINE: the throw is SYNCHRONOUS, so it leaves
     *  `loadHostPreferences()` *before* the `.catch` at the end of its chain and
     *  escapes `apply()`. A plugin whose `apply()` throws never activates — its
     *  fiber goes FAILED, so its switches, panel and providers simply never
     *  appear. That is the "registered plugin silently disappeared" symptom, and
     *  the user-visible error is `settings.describe(...).then is not a function`.
     *  Two shapes, one normalization. */
    function _describeAsync(settings) {
      try { return Promise.resolve(settings.describe()) }
      catch (err) { return Promise.reject(err) }
    }

    /** Pull the whole namespace once and adopt it. Never rejects.
     *
     *  Retries up to _PREFS_MAX_RETRIES times when the dsh-flash namespace is
     *  absent — the host-side fiber may not have reached state 2 (active) when
     *  the client-side apply() first calls this.  The settings service only
     *  includes namespaces whose fiber.state === 2, so a race between the
     *  client loading and the host initializing produces a list that omits
     *  dsh-flash even though the host half is installed and will appear later.
     *
     *  Each retry is delayed by _PREFS_RETRY_DELAY_MS.  The "namespace not
     *  registered" path was the only one observed to race; other failures
     *  (no remote, no describe, bad response shape) are structural and retrying
     *  cannot fix them, so those still return immediately. */
    var _PREFS_MAX_RETRIES = 8
    var _PREFS_RETRY_DELAY_MS = 750

    function loadHostPreferences(ctx, _retryCount) {
      if (typeof _retryCount !== 'number') _retryCount = 0
      // Report WHY each step failed, because the first version of this loader
      // returned a bare `false` on four different branches and the failure was
      // indistinguishable from "there was nothing to load".
      var hasRemote = false
      try { hasRemote = !!(ctx && ctx.remote) } catch (_) {}
      var settings = _remoteSettings(ctx)
      if (!settings) {
        return Promise.resolve(_prefsFail(
          'the settings namespace did not resolve',
          'ctx.remote=' + (hasRemote ? 'present' : 'absent') +
          ' — "remote" and "remote.settings" must BOTH be declared in inject[], because a typert ' +
          'namespace is not available to a plugin that only ctx.get()s it'))
      }
      if (typeof settings.describe !== 'function') {
        return Promise.resolve(_prefsFail(
          'settings.describe is not a function',
          'keys=' + Object.keys(settings).join(',')))
      }
      return _describeAsync(settings).then(function (desc) {
        if (!desc) return _prefsFail('describe() resolved to nothing')
        // The response is { ok, value } and the view is ONE LEVEL DOWN:
        // `value.namespaces`. Measured against @deepseek-ai/dsh-client-ui-settings,
        // which does exactly `response.ok ? { view: response.value } : ...` and
        // then `view.namespaces.find((c) => c.ns === ns)`. Two earlier attempts
        // read `desc.value` as the array (it is an object) and `desc.namespaces`
        // (one level too high), and both found nothing while looking correct.
        if (desc.ok === false) {
          return _prefsFail(
            'describe() answered ok=false',
            (desc.error && (desc.error.message || desc.error.code)) || JSON.stringify(desc.error))
        }
        var view = desc.value || desc
        var list = view && Array.isArray(view.namespaces)
          ? view.namespaces
          : (Array.isArray(view) ? view : null)
        if (!list) {
          return _prefsFail(
            'describe() carried no namespace list',
            'response keys: ' + Object.keys(desc).join(',') +
            ' | value keys: ' + (view && typeof view === 'object' ? Object.keys(view).join(',') : typeof view))
        }
        // The descriptor's fields are `ns` and `value` — NOT `namespace` and
        // `resolved`. Getting this wrong is silent: the lookup returns
        // undefined, every value reads as absent, and nothing is logged. Both
        // spellings are accepted here, and the descriptor is reported verbatim
        // on failure, so a future rename shows up as data instead of as a
        // preference that quietly stops saving.
        var ns = list.find(function (n) {
          return (n && (n.ns || n.namespace)) === 'dsh-flash'
        })
        if (!ns) {
          // The host half's fiber may not have reached state 2 yet — retry.
          if (_retryCount < _PREFS_MAX_RETRIES) {
            console.log('[dsh-flash] dsh-flash namespace not yet visible (attempt ' + (_retryCount + 1) + '/' + _PREFS_MAX_RETRIES + '), retrying in ' + _PREFS_RETRY_DELAY_MS + 'ms')
            return new Promise(function (resolve) {
              setTimeout(function () {
                resolve(loadHostPreferences(ctx, _retryCount + 1))
              }, _PREFS_RETRY_DELAY_MS)
            })
          }
          return _prefsFail(
            'the dsh-flash namespace is not registered',
            'namespaces seen: ' + (list.map(function (n) { return (n && (n.ns || n.namespace)) || '?' }).join(',') || '(none)') +
            ' — the host half may not be loaded, or needs a DSH restart' +
            ' (retried ' + _PREFS_MAX_RETRIES + ' times)')
        }
        var resolved = ns.value || ns.resolved
        if (!resolved) {
          return _prefsFail(
            'the dsh-flash namespace carried no value',
            'descriptor keys: ' + Object.keys(ns).join(','))
        }
        // One in-memory object, but kept in per-subsystem blocks so that adding
        // a field to alerts (D) is a localized
        // edit that never has to touch the other blocks' lines (K7 decoupling).
        _hostPrefs = {
          // A · Panel / preference bridge (panel order, trigger, skin)
          panelOrder: resolved.panelOrder,
          activeSkin: resolved.activeSkin,
          triggerPosition: resolved.triggerPosition,
          // Both of these were MISSING until 1.4.0, and the omission was
          // invisible: `loadOverlayOffset()` and `overlayProbe()` already read
          // `_hostPrefs.triggerOverlayOffset`, but nothing ever put it there, so
          // the drag position reported `offsetSource: 'localStorage/default'`
          // forever and a host-held offset was silently ignored on load. A new
          // host-owned field is exactly how this class of bug gets reintroduced,
          // so every field of the namespace is mapped here — this list IS the
          // contract, and it is short enough to keep complete.
          triggerOverlayOffset: resolved.triggerOverlayOffset,
          // The viewport.free drag position. Absent when nothing was ever
          // saved (its host default is undefined on purpose), so adoptHost
          // and loadFreeOffset both fall through to the client's own
          // window-top-right seed; a host value only appears once the user
          // has actually dragged the button.
          triggerFreeOffset: resolved.triggerFreeOffset,
          triggerSize: resolved.triggerSize,
          triggerLayer: resolved.triggerLayer,
          overlayOpacity: resolved.overlayOpacity,
          compactPanel: resolved.compactPanel === true,

          // D · System alerts — the host alert queue's capacity and retention
          //      are fixed constants now; no settings live here.
          //      Per-monitor thresholds live in the companion namespaces
          //      (dsh-flash-ctx-mon / -mem-mon / -net-mon).
        }
        if (typeof ns.revision === 'number') _hostRevision = ns.revision
        _prefsLoadState = {
          ok: true,
          reason: 'loaded',
          detail: 'panelOrder=' + JSON.stringify(_hostPrefs.panelOrder) +
                  ' activeSkin=' + JSON.stringify(_hostPrefs.activeSkin) +
                  ' triggerPosition=' + JSON.stringify(_hostPrefs.triggerPosition) +
                  ' triggerOverlayOffset=' + JSON.stringify(_hostPrefs.triggerOverlayOffset) +
                  ' triggerFreeOffset=' + JSON.stringify(_hostPrefs.triggerFreeOffset) +
                  ' triggerSize=' + JSON.stringify(_hostPrefs.triggerSize) +
                  ' triggerLayer=' + JSON.stringify(_hostPrefs.triggerLayer) +
                  ' overlayOpacity=' + JSON.stringify(_hostPrefs.overlayOpacity) +
                  ' compactPanel=' + _hostPrefs.compactPanel,
          at: new Date().toISOString(),
        }
        console.log('[dsh-flash] host preferences loaded:', _prefsLoadState.detail)
        _migrateLocalToHost(ctx)
        _emitPrefs()
        return true
      }).catch(function (err) {
        return _prefsFail('describe() threw', String(err && err.message || err))
      })
    }

    /** Console hook: `dshFlashOverflow()` measures layout overflow on screen.
     *
     *  It exists because a scrollbar was reported on the panel and every
     *  attempt to explain it from the source came up with a plausible answer
     *  that was not the actual one — flex arithmetic that was self-consistent
     *  but measured the wrong element. Reading code tells you what SHOULD be
     *  wide; only the live DOM tells you what IS. The cost of measuring used to
     *  be "write a throwaway snippet and paste it correctly", which is exactly
     *  the kind of friction that turns into not measuring at all, so this makes
     *  it one word in the console.
     *
     *  Reports ONLY dsh-flash's own subtree by default, because that is the
     *  part this plugin can fix; pass `true` to scan the whole page and see
     *  whether a suspected scrollbar belongs to DSH or dock-base instead.
     */
    function overflowProbe(wholePage) {
      var root = wholePage
        ? document.body
        : (document.querySelector('[data-dsh-plugin="dsh-flash"]') ||
           document.querySelector('[data-dsh-plugin="dsh-flash-standalone"]'))
      if (!root) {
        return {
          ok: false,
          reason: 'the panel is not mounted — open it first (the measurement needs real geometry)',
        }
      }
      var scope = wholePage ? 'page' : 'dsh-flash'
      var rows = []
      var seen = new Set()
      ;(function walk(el, depth) {
        if (depth > 20 || seen.has(el) || typeof el.getBoundingClientRect !== 'function') return
        seen.add(el)
        var overX = el.scrollWidth - el.clientWidth
        var overY = el.scrollHeight - el.clientHeight
        if (overX > 1 || overY > 1) {
          var cs = getComputedStyle(el)
          rows.push({
            depth: depth,
            tag: el.tagName,
            cls: String(el.className || '').slice(0, 30) || '(inline styles)',
            w: el.clientWidth,
            h: el.clientHeight,
            overX: overX > 1 ? overX : 0,
            overY: overY > 1 ? overY : 0,
            overflowX: cs.overflowX,
            minWidth: cs.minWidth,
          })
        }
        for (var i = 0; i < el.children.length; i++) walk(el.children[i], depth + 1)
      })(root, 0)
      rows.sort(function (a, b) { return (b.overX + b.overY) - (a.overX + a.overY) })
      var worst = rows[0]
      return {
        ok: rows.length === 0,
        scope: scope,
        viewport: window.innerWidth + 'x' + window.innerHeight,
        devicePixelRatio: window.devicePixelRatio,
        overflowing: rows.length,
        rows: rows.slice(0, 12),
        verdict: rows.length === 0
          ? (wholePage
              ? 'no overflow anywhere on the page'
              : 'clean — nothing overflows inside dsh-flash (run with true to scan the page)')
          : 'largest: ' + worst.tag + ' .' + worst.cls + ' overX=' + worst.overX + ' overY=' + worst.overY,
      }
    }

    /** Console hook: `dshFlashPrefs()` reports what the host gave us and why. */
    function prefsProbe() {
      return {
        load: _prefsLoadState,
        host: _hostPrefs,
        local: {
          panelOrder: _readLocalPanelOrder(),
          activeSkin: _readLocalRaw('dsh-flash:active-skin') || null,
          triggerPosition: _readLocalRaw('dsh-flash:trigger-position') || null,
          // Listed here so "the host has this" and "only this browser has this"
          // can be told apart without opening settings.yaml.
          triggerSize: _readLocalRaw('dsh-flash:trigger-size') || null,
          overlayOffset: _readLocalRaw('dsh-flash:overlay-offset') || null,
        },
      }
    }

    /**
     * Console hook: `dshFlashTheme()` reports the theme service as the `外观`
     * dropdown sees it — the raw `themes` list, plus the KEYS each entry actually
     * exposes.
     *
     * Written because the dropdown's contents could not be established from the
     * outside. Two facts were needed and neither was knowable by reading code:
     * whether a skin's own packs appear in this list at all (Dream registers its
     * skins through `ctx.theme.register()`, but also reads `getTheme().themes` to
     * avoid id collisions — only one of those implies visibility), and, if they
     * do, WHICH FIELD separates them from the base light/dark preferences. Guessing
     * the second one is exactly how a filter ends up hiding the wrong half, or
     * every entry at once.
     *
     * Read-only on purpose: it calls `getTheme()` and nothing else, so it cannot
     * change what the page is wearing. `tokens` is reported as a COUNT rather than
     * a copy, because these objects carry the whole palette and this is a console
     * probe, not a data export. The dropdown's own `system` entry is hardcoded by
     * dsh-flash rather than supplied by the service, so it is reported separately
     * as `appendedByDockFlash`.
     */
    function themeProbe(getThemeService) {
      const describe = (th) => {
        if (!th || typeof th !== 'object') return th
        const keys = Object.keys(th)
        let tokens = null
        try {
          tokens = th.tokens && typeof th.tokens === 'object' ? Object.keys(th.tokens).length : null
        } catch (_) { tokens = null }
        try {
          return JSON.parse(JSON.stringify({
            id: th.id === undefined ? null : th.id,
            label: th.label === undefined ? null : th.label,
            name: th.name === undefined ? null : th.name,
            colorScheme: th.colorScheme === undefined ? null : th.colorScheme,
            builtin: th.builtin === undefined ? null : th.builtin,
            keys,
            tokens,
          }))
        } catch (_) {
          return { id: String(th.id), keys, stringifyFailed: true }
        }
      }
      try {
        const svc = getThemeService()
        if (!svc || typeof svc.getTheme !== 'function') {
          return { available: false, reason: 'ctx.get("theme") did not resolve, or it has no getTheme()' }
        }
        const snap = svc.getTheme() || {}
        return {
          available: true,
          snapshotKeys: Object.keys(snap),
          preference: snap.preference === undefined ? null : snap.preference,
          active: describe(snap.active),
          themes: Array.isArray(snap.themes) ? snap.themes.map(describe) : [],
          appendedByDockFlash: [{ label: 'System / 跟随系统', value: 'system' }],
        }
      } catch (e) {
        return { available: false, reason: String((e && e.message) || e) }
      }
    }

    /** Write one or more preference fields to memory + localStorage + host.
     *  The host write is fire-and-forget on purpose: the UI must not wait on a
     *  round trip, and a failure only means the value stays browser-local. The
     *  memory and localStorage layers update synchronously (optimistic), but the
     *  HOST write is enqueued on the shared serialized tail (`_prefWriteTail`) so
     *  it never carries a fence an earlier in-flight write has since advanced.
     *
     *  If a `onError` callback is supplied, it is called with the old values
     *  when the host write fails, so the caller can rollback its UI state.
     *  Signature: onError(patch, saved) where saved is a function that
     *  restores the old values. */
    function savePrefs(ctx, patch, localWrites, onError) {
      // Snapshot current values so we can rollback on failure.
      var saved = {}
      for (var k in patch) if (Object.prototype.hasOwnProperty.call(patch, k)) saved[k] = _hostPrefs && _hostPrefs[k]
      if (_hostPrefs) {
        for (var k in patch) if (Object.prototype.hasOwnProperty.call(patch, k)) _hostPrefs[k] = patch[k]
      }
      try { if (localWrites) localWrites() } catch (_) {}
      return _queuePrefWrite(ctx, patch, onError, saved)
    }

    /** Queue one serialized, fenced host write to the `dsh-flash` namespace.
     *  Shared by `savePrefs` and other switches that write to the host namespace
     *  so the SAME tail and the SAME fence back every write — a second write can
     *  no longer reuse a fence the first has already advanced. Resolves true on
     *  host accept, false on reject/failure, and on failure invokes
     *  `onError(patch, restore)` with a rollback over the captured `saved`.
     *
     *  Three arguments are always sent to `settings.update`: the runtime rejects
     *  two with "expected 3 argument(s), got 2". A KNOWN fence is preferred so a
     *  genuinely external concurrent writer is detected rather than silently
     *  overwritten; `undefined` (unconditional) is only used when no revision is
     *  known yet.
     *
     *  K7 note: The remaining subsystem writes to the single `dsh-flash`
     *  namespace; the host alert queue no longer contributes any field (its
     *  capacity and retention are fixed constants). Physical package splitting
     *  has given each monitor its own namespace:
     *  `dsh-flash-ctx-mon` (context), `dsh-flash-mem-mon` (memory),
     *  `dsh-flash-net-mon` (network) and `dsh-flash-proxy` (system proxy).
     *  The field-set isolation remains the structural boundary. */
    function _queuePrefWrite(ctx, patch, onError, saved) {
      var task = _prefWriteTail.then(function () {
        var settings = _remoteSettings(ctx)
        if (!settings || typeof settings.update !== 'function') {
          // No settings service — roll back the in-memory value and invoke
          // the error callback so the UI can revert.
          if (onError) onError(patch, function () {
            for (var k in saved) if (Object.prototype.hasOwnProperty.call(saved, k)) _hostPrefs[k] = saved[k]
          })
          return false
        }
        return settings.update('dsh-flash', patch, _fenceRevision())
          .then(function (res) {
            // Every write bumps the revision; keeping the newest one is what
            // makes the NEXT queued write succeed instead of failing its
            // compare-and-set.
            try {
              if (res && res.ok === false) {
                // Fence was genuinely stale (an external writer advanced the
                // host) — drop the pending fence AND re-read the namespace so
                // the next queued write frontomes a fresh revision instead of
                // replaying the stale one forever (the official controller's
                // `recover()` does the same mirror.load()).
                _pendingRevision = null
                console.warn('[dsh-flash] host rejected the preference write:',
                  (res.error && (res.error.message || res.error.code)) || res.error)
                // Roll back on rejection.
                if (onError) onError(patch, function () {
                  for (var k in saved) if (Object.prototype.hasOwnProperty.call(saved, k)) _hostPrefs[k] = saved[k]
                })
                // Best-effort re-sync of the fence; never rejects. Mirrors the
                // exact access path loadHostPreferences() uses on the describe
                // result (the wrapper `ok` flag, `value || desc`, the namespace
                // matching `ns`/`namespace`, and `ns.revision`).
                try {
                  _describeAsync(settings).then(function (desc) {
                    if (desc && desc.ok !== false) {
                      var view2 = desc.value || desc
                      var list2 = view2 && Array.isArray(view2.namespaces)
                        ? view2.namespaces
                        : (Array.isArray(view2) ? view2 : null)
                      var ns2 = list2 && list2.find(function (n) {
                        return (n && (n.ns || n.namespace)) === 'dsh-flash'
                      })
                      if (ns2 && typeof ns2.revision === 'number') _hostRevision = ns2.revision
                    }
                  }).catch(function () {})
                } catch (_) {}
                return false
              }
              var v = res && res.value
              if (v && typeof v.revision === 'number') {
                _pendingRevision = v.revision
                _hostRevision = v.revision
              }
            } catch (_) {}
            return true
          }).catch(function (err) {
            _pendingRevision = null
            console.warn('[dsh-flash] failed to persist preference to host:', err)
            // Roll back the in-memory value so the UI does not lie to the user.
            if (onError) onError(patch, function () {
              for (var k in saved) if (Object.prototype.hasOwnProperty.call(saved, k)) _hostPrefs[k] = saved[k]
            })
            return false
          })
      })
      // Keep the tail swallow-safe: a rejected link must not poison the queue.
      _prefWriteTail = task.then(function () {}, function () {})
      return task
    }

    /** One-time push of a pre-existing localStorage value into the host.
     *
     *  Users who configured the plugin before this release have their order,
     *  skin and trigger position in localStorage only. Adopt each one that the
     *  host does not already have, so the move is invisible in both directions:
     *  an untouched host accepts what the browser had, and a host that already
     *  carries a value (a second browser reaching it first) is not overwritten.
     */
    function _migrateLocalToHost(ctx) {
      if (!_hostPrefs) return
      var patch = {}
      // panelOrder: an empty host order means "never customized", which is the
      // only case where the local value should win — the reader normalizes a
      // missing value to empty arrays, so emptiness is unambiguous here.
      var hostOrder = _hostPrefs.panelOrder
      var hostHasOrder = hostOrder && (
        (Array.isArray(hostOrder.builtin) && hostOrder.builtin.length > 0) ||
        (Array.isArray(hostOrder.ext) && hostOrder.ext.length > 0) ||
        (hostOrder.switches && Object.keys(hostOrder.switches).length > 0)
      )
      if (!hostHasOrder) {
        var localOrder = _readLocalPanelOrder()
        if (localOrder) patch.panelOrder = localOrder
      }
      if (!_hostPrefs.activeSkin) {
        var localSkin = _readLocalRaw('dsh-flash:active-skin')
        if (localSkin) patch.activeSkin = localSkin
      }
      // triggerPosition's default is a real position, not an empty string, so
      // "the host is at its default" and "the user chose the default" are
      // indistinguishable. Only migrate when the local value differs from the
      // host's — overwriting an explicit host choice with a stale local one
      // would be worse than skipping the migration.
      var localPos = _readLocalRaw('dsh-flash:trigger-position')
      if (localPos && localPos !== _hostPrefs.triggerPosition) patch.triggerPosition = localPos

      // triggerSize: same shape of rule as triggerPosition, for the same reason
      // — the default is a real value (24), so "the host is at its default" and
      // "the user chose the default" are indistinguishable. Only a local value
      // that DISAGREES with the host is migrated.
      var localSize = _readLocalRaw('dsh-flash:trigger-size')
      if (localSize && localSize !== String(_hostPrefs.triggerSize)) {
        var parsedSize = Number(localSize)
        if (isFinite(parsedSize) && parsedSize > 0) patch.triggerSize = parsedSize
      }

      // triggerOverlayOffset: an object, and the host's default is non-empty
      // ({dx:8,dy:8}) for the same reason. Migrate only on a real disagreement,
      // so a user who dragged the overlay does not lose their offset to the
      // default the host was already carrying.
      var hostOffset = _hostPrefs.triggerOverlayOffset
      try {
        var localOffset = JSON.parse(_readLocalRaw('dsh-flash:overlay-offset') || 'null')
        var offsetOk = localOffset && typeof localOffset.dx === 'number' &&
          typeof localOffset.dy === 'number' && isFinite(localOffset.dx) && isFinite(localOffset.dy)
        var same = offsetOk && hostOffset &&
          hostOffset.dx === localOffset.dx && hostOffset.dy === localOffset.dy
        if (offsetOk && !same) patch.triggerOverlayOffset = { dx: localOffset.dx, dy: localOffset.dy }
      } catch (_) {}

      // triggerLayer / overlayOpacity: these exist in the host schema from the
      // moment the client could write them, so there is no pre-host history to
      // adopt — and the migration is dangerous here rather than merely useless.
      // It fires whenever the two disagree, which lets a STALE CACHE overwrite
      // an authoritative host value: a browser holding an old 1150 would push it
      // back over a deliberately chosen 9 on every load. So the host is only
      // overridden while it is still sitting at its DEFAULT, which is the one
      // state that genuinely means "never configured". A host value that is not
      // the default is a decision, and a decision is not something a cache gets
      // to reverse.
      var layerIsCurrent = function (n) {
        return LAYER_PRESETS.some(function (p) { return p.value === n })
      }
      var opacityIsCurrent = function (n) {
        return OPACITY_PRESETS.some(function (p) { return p.value === n })
      }
      var hostAtDefaultLayer = _hostPrefs.triggerLayer === DEFAULT_TRIGGER_LAYER
      var localLayer = _readLocalRaw(_layerStoreKey)
      if (hostAtDefaultLayer && localLayer) {
        var parsedLayer = Number(localLayer)
        if (isFinite(parsedLayer) && parsedLayer > 0 &&
            parsedLayer !== _hostPrefs.triggerLayer && layerIsCurrent(parsedLayer)) {
          patch.triggerLayer = parsedLayer
        }
      }
      var hostAtDefaultOpacity = _hostPrefs.overlayOpacity === DEFAULT_OVERLAY_OPACITY
      var localOpacity = _readLocalRaw(_opacityStoreKey)
      if (hostAtDefaultOpacity && localOpacity) {
        var parsedOpacity = Number(localOpacity)
        if (isFinite(parsedOpacity) && parsedOpacity > 0 && parsedOpacity <= 1 &&
            parsedOpacity !== _hostPrefs.overlayOpacity && opacityIsCurrent(parsedOpacity)) {
          patch.overlayOpacity = parsedOpacity
        }
      }

      if (Object.keys(patch).length === 0) return
      console.log('[dsh-flash] migrating browser-local preferences to host settings:', Object.keys(patch).join(', '))
      savePrefs(ctx, patch, null)
    }

    function _readLocalRaw(key) {
      try { return localStorage.getItem(key) || '' } catch (_) { return '' }
    }

    /** The pre-migration localStorage order, or null when there is none. */
    function _readLocalPanelOrder() {
      try {
        var parsed = JSON.parse(localStorage.getItem('dsh-flash:panel-order') || 'null')
        if (!parsed || typeof parsed !== 'object') return null
        var builtin = Array.isArray(parsed.builtin) ? parsed.builtin.filter(function (k) { return typeof k === 'string' }) : []
        var ext = Array.isArray(parsed.ext) ? parsed.ext.filter(function (k) { return typeof k === 'string' }) : []
        var switches = {}
        if (parsed.switches && typeof parsed.switches === 'object') {
          for (var key of Object.keys(parsed.switches)) {
            if (Array.isArray(parsed.switches[key])) {
              switches[key] = parsed.switches[key].filter(function (id) { return typeof id === 'string' })
            }
          }
        }
        if (builtin.length === 0 && ext.length === 0 && Object.keys(switches).length === 0) return null
        return { builtin: builtin, ext: ext, switches: switches }
      } catch (_) { return null }
    }
//#endregion ───────────────────────────────────────────────────────────────────

    // ═══════════════════════════════════════════════════════════════════════
    // ── QuickControlRegistry ─────────────────────────────────────────────
    // ═══════════════════════════════════════════════════════════════════════
//#region Registry ─────────────────────────────────────────────────────────────
    // A lightweight pub/sub registry that other plugins use to register
    // their quick switches. Published as ctx.provide('quickControl', ...).
    //
    // Switch types:
    //   'toggle'  — boolean on/off with a toggle switch
    //   'slider'  — numeric range with a slider
    //   'select'  — choose one from options with buttons
    //   'action'  — a button that fires a callback
    //
    function createQuickControlRegistry() {
      const switches = new Map()          // id → QuickSwitchDefinition
      const listeners = new Set()         // onChange callbacks
      const changelog = []                // recent change records
      let version = 0                     // bump on every mutation

      function notify() {
        version++
        listeners.forEach((fn) => { try { fn() } catch (_) {} })
      }

      return {
        /** Register a quick switch; returns a disposer. */
        registerSwitch(def) {
          if (!def || !def.id) {
            console.warn('[dsh-flash] registerSwitch: missing id')
            return () => {}
          }
          switches.set(def.id, { ...def, _v: 0 })
          notify()
          return () => {
            if (switches.delete(def.id)) notify()
          }
        },

        /** Unregister by id. */
        unregisterSwitch(id) {
          if (switches.delete(id)) notify()
        },

        /** Get all registered switches, sorted by order then id. */
        getSwitches() {
          return Array.from(switches.values()).sort((a, b) =>
            (a.order ?? 100) - (b.order ?? 100) || String(a.id).localeCompare(String(b.id))
          )
        },

        /** Signal that a switch's value has changed (triggers re-render). */
        notifyChange(id) {
          const sw = switches.get(id)
          if (sw) { sw._v++; notify() }
        },

        /** Record a change with old/new display values for the changelog. */
        recordChange(entry) {
          changelog.push({ ...entry, ts: Date.now() })
          // Keep only last 20 entries
          while (changelog.length > 20) changelog.shift()
          notify()
        },

        /** Get recent changes (within the last 30 seconds). */
        getChangelog() {
          const now = Date.now()
          return changelog.filter((e) => now - e.ts < 30000)
        },

        /** Subscribe to registry/value changes; returns disposer. */
        subscribe(fn) {
          listeners.add(fn)
          return () => { listeners.delete(fn) }
        },

        /** Current registry version (for shallow equality checks). */
        get version() { return version },
      }
    }
//#endregion ───────────────────────────────────────────────────────────────────

    // ═══════════════════════════════════════════════════════════════════════
    //#region AlertRegistry ────────────────────────────────────────────────────────
    // A lightweight pub/sub registry for system alert notifications.
    // Published as ctx.provide('dshFlashAlerts', registry).
    //
    // Alert shape:
    //   { id, severity, title, message, icon, timestamp, dismissible, action }
    //
    // AlertProvider interface:
    //   { id, start(callback), stop() }
    //   callback receives Alert[] — provider pushes its current alert set.

    /** Merge "identical" alerts for panel display. Two alerts are identical
     *  when their RESOLVED title and message strings both match — functions
     *  are evaluated so a fresh provider tick that re-emits the same text is
     *  folded into one row. The merged row keeps the representative (highest
     *  severity, then most recent) and stamps `_groupIds` (every member's full
     *  id) and `_groupCount` so the panel can show a ×N badge and dismiss the
     *  whole group at once. */
    function mergeAlertsForDisplay(alerts) {
      if (!alerts || !alerts.length) return []
      const byKey = new Map()
      const order = []
      for (const a of alerts) {
        const title = _resolveAlertText(a.title)
        const message = _resolveAlertText(a.message)
        const key = title + '\u0000' + message
        let group = byKey.get(key)
        if (!group) {
          group = { _rep: a, _groupIds: [a.id], _groupCount: 0 }
          byKey.set(key, group)
          order.push(group)
        } else {
          group._groupIds.push(a.id)
        }
        // Representative: highest severity, then most recent timestamp
        const prevSev = SEVERITY_ORDER[group._rep.severity] || 0
        const currSev = SEVERITY_ORDER[a.severity] || 0
        if (currSev > prevSev ||
            (currSev === prevSev && (a.timestamp || 0) > (group._rep.timestamp || 0))) {
          group._rep = a
        }
        // Duplicate id within the same provider set shares one key — only
        // count distinct member ids.
      }
      return order.map((g) => Object.assign({}, g._rep, {
        _groupIds: g._groupIds,
        _groupCount: g._groupIds.length,
      }))
    }

    const SEVERITY_ORDER = { info: 0, warning: 1, error: 2, critical: 3 }

    function createAlertRegistry(registryCtx) {
      const DISMISSED_KEY = 'dsh-flash:dismissed-alerts'
      // Dismissed IDs older than 7 days are pruned on load to prevent
      // unbounded growth.  Host-pushed alerts older than 24h are already
      // pruned by HostAlertProvider, so a 7-day window on dismissed IDs
      // covers the useful lifetime without accumulating stale entries.
      const DISMISSED_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000
      // Alert history keeps a bounded window of PAST alerts (resolved on their
      // own, or dismissed by the user) so the 当前告警 sheet can show them again
      // after they stop being live. Pruned on load and on every write.
      const HISTORY_KEY = 'dsh-flash:alert-history'
      const HISTORY_MAX = 200
      const HISTORY_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000
      const history = []   // newest first
      const providers = new Map()       // id → AlertProvider
      const activeAlerts = new Map()    // id → Alert
      const dismissed = new Set()       // user-dismissed alert ids
      const listeners = new Set()
      const newAlertListeners = new Set()  // called with (newAlerts[]) on genuinely new alerts
      const startedProviders = new Set()   // ids of providers currently started
      const disabledProviderIds = new Set() // ids the user has individually switched OFF
      let version = 0
      let running = false

      // ── Dismissed-set persistence ──────────────────────────────────────
      // The dismissed set is saved to localStorage on every mutation so
      // it survives the `location.reload()` triggered by market-managed
      // theme switches (which wipe all in-memory state).

      function saveDismissed() {
        try {
          if (dismissed.size === 0) {
            localStorage.removeItem(DISMISSED_KEY)
          } else {
            const payload = { ids: Array.from(dismissed), savedAt: Date.now() }
            localStorage.setItem(DISMISSED_KEY, JSON.stringify(payload))
          }
        } catch (_) {}
      }

      function loadDismissed() {
        try {
          const raw = localStorage.getItem(DISMISSED_KEY)
          if (!raw) return
          const payload = JSON.parse(raw)
          if (!payload || !Array.isArray(payload.ids)) return
          // If the entire payload is older than the TTL, discard it.
          // Individual IDs don't carry their own timestamps, so we
          // can only prune the whole set, not individual entries.
          if (payload.savedAt && (Date.now() - payload.savedAt) > DISMISSED_MAX_AGE_MS) {
            try { localStorage.removeItem(DISMISSED_KEY) } catch (_) {}
            return
          }
          for (const id of payload.ids) {
            if (typeof id !== 'string') continue
            dismissed.add(id)
          }
          // If nothing survived, clean up the store
          if (dismissed.size === 0) {
            try { localStorage.removeItem(DISMISSED_KEY) } catch (_) {}
          } else {
            saveDismissed() // rewrite with pruned set
          }
        } catch (_) {}
      }

      // ── Alert-history persistence ──────────────────────────────────────
      // Records a snapshot of an alert that just stopped being live, so it can
      // be shown again under "告警历史". title/message are resolved to plain
      // strings before storing (they may be i18n functions that JSON cannot hold).

      function _resolveHistoryText(val) {
        return typeof val === 'function' ? val() : (val || '')
      }

      function pushHistory(alertObj, endedBy) {
        if (!alertObj || !alertObj.id) return
        const entry = {
          id: alertObj.id,
          _providerId: alertObj._providerId || '',
          severity: alertObj.severity || 'info',
          icon: alertObj.icon || '',
          title: _resolveHistoryText(alertObj.title),
          message: _resolveHistoryText(alertObj.message),
          firstSeenAt: alertObj.timestamp || Date.now(),
          endedAt: Date.now(),
          endedBy: endedBy || 'resolved',
        }
        // Preserve ONLY the actions an alert's provider explicitly opted into
        // history (action.persistInHistory === true). onClick closures cannot be
        // JSON-serialized, so we keep just the button metadata (id/label/primary/
        // style) plus an arbitrary serializable `payload` the provider supplies;
        // reopening a history detail then asks the provider to rebuild a live,
        // executable action via its optional actionsForHistory hook. Providers
        // that opt nothing in keep the exact no-actions history shape as before.
        const historyActions = []
        if (Array.isArray(alertObj.actions)) {
          for (let _ai = 0; _ai < alertObj.actions.length; _ai++) {
            const _act = alertObj.actions[_ai]
            if (!_act || !_act.persistInHistory) continue
            const meta = {
              id: _act.id,
              label: _resolveHistoryText(_act.label),
              primary: !!_act.primary,
            }
            if (_act.style) meta.style = _act.style
            if (_act.payload !== undefined) meta.payload = _act.payload
            historyActions.push(meta)
          }
        }
        if (historyActions.length) entry.historyActions = historyActions
        history.unshift(entry)
        pruneHistory()
        saveHistory()
      }

      function pruneHistory() {
        const now = Date.now()
        for (let i = history.length - 1; i >= 0; i--) {
          if (now - history[i].endedAt > HISTORY_MAX_AGE_MS) history.splice(i, 1)
        }
        if (history.length > HISTORY_MAX) history.length = HISTORY_MAX
      }

      function saveHistory() {
        try {
          if (history.length === 0) {
            localStorage.removeItem(HISTORY_KEY)
          } else {
            const payload = { entries: history.slice(0, HISTORY_MAX), savedAt: Date.now() }
            localStorage.setItem(HISTORY_KEY, JSON.stringify(payload))
          }
        } catch (_) {}
      }

      function loadHistory() {
        try {
          const raw = localStorage.getItem(HISTORY_KEY)
          if (!raw) return
          const payload = JSON.parse(raw)
          if (!payload || !Array.isArray(payload.entries) || !payload.entries.length) return
          history.push(...payload.entries)
          pruneHistory()
          if (history.length === 0) {
            try { localStorage.removeItem(HISTORY_KEY) } catch (_) {}
          } else {
            saveHistory()
          }
        } catch (_) {}
      }

      // Restore dismissed set on creation (before any provider starts)
      loadDismissed()
      loadHistory()

      function notify() {
        version++
        console.debug('[dsh-flash] AlertRegistry notify: listeners=' + listeners.size + ', activeAlerts=' + activeAlerts.size)
        listeners.forEach((fn) => { try { fn() } catch (e) { console.warn('[dsh-flash] notify listener error:', e) } })
      }

      /** A stable string signature of an alert's rendered content, so the
       *  registry can re-render when a provider re-emits the same alert id
       *  with different title/message/actions (e.g. an action that has been
       *  consumed and must disappear even though severity is unchanged). */
      function alertVisualSig(a) {
        const parts = [a.severity || '', a.icon || '', a.dismissible === false ? 'nd' : 'd']
        try { parts.push(typeof a.title === 'function' ? a.title() : (a.title || '')) } catch (_) { parts.push('') }
        try { parts.push(typeof a.message === 'function' ? a.message() : (a.message || '')) } catch (_) { parts.push('') }
        const acts = Array.isArray(a.actions) ? a.actions : []
        parts.push(String(acts.length))
        for (const act of acts) {
          try {
            parts.push(act.id || '')
            parts.push(typeof act.label === 'function' ? act.label() : (act.label || ''))
            parts.push(act.primary ? 'p' : '')
          } catch (_) { parts.push('') }
        }
        return parts.join('\u0001')
      }

      /** Called by each provider when its alert set changes. */
      function handleProviderUpdate(providerId, alerts) {
        // Save old alerts from this provider BEFORE removing (needed for
        // severity escalation check on dismissed alerts)
        const oldAlerts = new Map()
        for (const [id, a] of activeAlerts) {
          if (id.startsWith(providerId + ':')) oldAlerts.set(id, a)
        }
        // Remove old alerts from this provider
        for (const [id] of oldAlerts) {
          activeAlerts.delete(id)
        }
        // Track whether anything actually changes to skip unnecessary
        // notify() calls (avoids re-renders when a stateless provider
        // reports the same alerts it did last time).
        let changed = false
        const newIds = new Set()
        const genuinelyNew = []  // alerts that are truly new (not seen before)
        // Add new alerts (skip dismissed ones unless severity escalated)
        if (alerts && alerts.length) {
          for (const a of alerts) {
            const fullId = providerId + ':' + a.id
            newIds.add(fullId)
            if (dismissed.has(fullId)) {
              // Re-show if severity escalated beyond the dismissed version
              const old = oldAlerts.get(fullId)
              if (old && SEVERITY_ORDER[a.severity] <= SEVERITY_ORDER[old.severity]) continue
              dismissed.delete(fullId)
              saveDismissed()
            }
            const oldAlert = oldAlerts.get(fullId)
            const severityChanged = oldAlert && oldAlert.severity !== a.severity
            const contentChanged = oldAlert && alertVisualSig(oldAlert) !== alertVisualSig(a)
            const isNew = !oldAlert
            const alertObj = { ...a, id: fullId, _providerId: providerId }
            activeAlerts.set(fullId, alertObj)
            if (!oldAlert || severityChanged || contentChanged) changed = true
            if (isNew) genuinelyNew.push(alertObj)
          }
        }
        // If any old alerts were removed (not in new set), that's a change.
        // That removal is also an end-of-life for the alert: record it in the
        // history so the 当前告警 sheet can keep showing it once it is past.
        for (const [id] of oldAlerts) {
          if (newIds.has(id)) continue
          changed = true
          try { pushHistory(oldAlerts.get(id), 'resolved') } catch (_) {}
        }
        if (changed) notify()
        // Notify new-alert listeners (for toast etc.)
        if (genuinelyNew.length > 0) {
          newAlertListeners.forEach((fn) => { try { fn(genuinelyNew) } catch (_) {} })
        }
      }

      return {
        /** Register an alert provider; returns a disposer. */
        registerProvider(provider) {
          if (!provider || !provider.id) {
            console.warn('[dsh-flash] registerProvider: missing id')
            return () => {}
          }
          providers.set(provider.id, provider)
          // If already running, start the new provider immediately — unless
          // the user has individually switched it OFF for this session.
          if (running && !disabledProviderIds.has(provider.id)) {
            try {
              provider.start((alerts) => handleProviderUpdate(provider.id, alerts))
              startedProviders.add(provider.id)
            } catch (e) {
              console.warn('[dsh-flash] provider start error:', e)
            }
          }
          return () => {
            try { provider.stop() } catch (_) {}
            startedProviders.delete(provider.id)
            providers.delete(provider.id)
            disabledProviderIds.delete(provider.id)
            handleProviderUpdate(provider.id, [])
          }
        },

        /** Start a single provider, respecting the per-monitor gate and the
         *  registry's overall running state. Idempotent. */
        startProvider(id) {
          const provider = providers.get(id)
          if (!provider || startedProviders.has(id)) return
          if (!running || disabledProviderIds.has(id)) return
          startedProviders.add(id)
          try {
            // Pass registryCtx so providers can call ctx.get()
            provider.start((alerts) => handleProviderUpdate(id, alerts), registryCtx)
          } catch (e) {
            console.warn('[dsh-flash] provider start error:', e)
            startedProviders.delete(id)
          }
        },

        /** Stop a single provider and remove its alerts. Idempotent. */
        stopProvider(id) {
          const provider = providers.get(id)
          if (!provider || !startedProviders.has(id)) return
          startedProviders.delete(id)
          try { provider.stop() } catch (_) {}
          handleProviderUpdate(id, [])
        },

        /** Turn a single monitor on/off. `enabled` is the USER intent (the
         *  master system-alerts toggle is handled separately via stop()/
         *  start()). When disabled, the provider is stopped and its alerts
         *  cleared, even if the registry is otherwise running. */
        setProviderEnabled(id, enabled) {
          if (enabled) {
            disabledProviderIds.delete(id)
            this.startProvider(id)
          } else {
            disabledProviderIds.add(id)
            this.stopProvider(id)
          }
        },

        /** Get all active alerts, sorted by severity (desc) then time (desc). */
        getAlerts() {
          return Array.from(activeAlerts.values()).sort((a, b) =>
            (SEVERITY_ORDER[b.severity] || 0) - (SEVERITY_ORDER[a.severity] || 0)
            || b.timestamp - a.timestamp
          )
        },

        /** The recorded alert history (newest first). Each entry is a plain
         *  object with title/message resolved to strings plus timestamps. */
        getHistory() {
          return history.slice()
        },

        /** Rebuild the action buttons for a history entry by asking its owning
         *  provider (matched by entry._providerId) how to restore them. The
         *  provider may implement an optional actionsForHistory(entry) hook that
         *  returns a full actions array (with live onClick closures) for the
         *  entries it explicitly marked persistInHistory; anything else yields
         *  undefined, which callers should treat as "no action rows". */
        actionsForHistory(entry) {
          if (!entry || !entry._providerId) return undefined
          const p = providers.get(entry._providerId)
          if (!p || typeof p.actionsForHistory !== 'function') return undefined
          try {
            return p.actionsForHistory(entry)
          } catch (err) {
            console.warn('[dsh-flash] actionsForHistory failed for ' + entry.id + ':', err)
            return undefined
          }
        },

        /** Drop all recorded history. Returns the number of entries cleared. */
        clearHistory() {
          var n = history.length
          history.length = 0
          try { localStorage.removeItem(HISTORY_KEY) } catch (_) {}
          return n
        },

        /** Remove a single entry from the recorded history by id and (optional)
         *  newest-first index. When two entries share an id the explicit index
         *  picks out the exact row; without one the newest match is removed.
         *  Active alerts and the rest of the history are untouched. */
        removeHistory(id, index) {
          var idx = (typeof index === 'number' && index >= 0 && index < history.length)
            ? index
            : history.findIndex(function (e) { return e.id === id })
          if (idx < 0) return false
          history.splice(idx, 1)
          if (history.length === 0) {
            try { localStorage.removeItem(HISTORY_KEY) } catch (_) {}
          } else {
            saveHistory()
          }
          notify()
          return true
        },

        /** Dismiss a single alert by full id. */
        dismissAlert(id) {
          if (activeAlerts.has(id)) {
            const alertObj = activeAlerts.get(id)
            activeAlerts.delete(id)
            dismissed.add(id)
            pushHistory(alertObj, 'dismissed')
            saveDismissed()
            console.log('[dsh-flash] dismissAlert: ' + id + ', remaining=' + activeAlerts.size)
            notify()
          }
        },

        /** Dismiss a set of alert ids in one pass (single notify). Used by the
         *  panel's merged-alert groups: closing a merged row clears every
         *  member id it stands for. */
        dismissMany(ids) {
          if (!ids || !ids.length) return
          var changed = false
          for (const id of ids) {
            if (activeAlerts.has(id)) {
              const alertObj = activeAlerts.get(id)
              activeAlerts.delete(id)
              dismissed.add(id)
              pushHistory(alertObj, 'dismissed')
              changed = true
            }
          }
          if (changed) {
            saveDismissed()
            notify()
          }
        },

        /** Dismiss all active alerts. */
        dismissAll() {
          var count = activeAlerts.size
          for (const [id, alertObj] of activeAlerts) {
            dismissed.add(id)
            pushHistory(alertObj, 'dismissed')
          }
          activeAlerts.clear()
          saveDismissed()
          console.log('[dsh-flash] dismissAll: cleared=' + count)
          notify()
        },

        /** Subscribe to alert changes; returns a disposer. */
        subscribe(fn) {
          listeners.add(fn)
          return () => { listeners.delete(fn) }
        },

        /** Subscribe to genuinely new alerts; callback receives Alert[].
         *  Unlike subscribe() which fires on any change, this only fires
         *  when alerts that were NOT previously in the registry arrive.
         *  Returns a disposer. */
        onNewAlert(fn) {
          newAlertListeners.add(fn)
          return () => { newAlertListeners.delete(fn) }
        },

        /** Start all providers. Idempotent. Providers the user has
         *  individually switched OFF stay stopped. */
        start() {
          if (running) return
          running = true
          for (const [id] of providers) {
            if (disabledProviderIds.has(id)) continue
            this.startProvider(id)
          }
          notify()
        },

        /** Stop all providers. Idempotent.
         *  NOTE: `dismissed` is intentionally NOT cleared here.  It represents
         *  user intent (which alerts to suppress) and must survive stop/start
         *  cycles — including the `location.reload()` triggered by market-
         *  managed theme switches, which calls `stop()` via ctx.on('dispose').
         *  Without this, all dismissed alerts would reappear after a skin
         *  switch.  The dismissed set is pruned on load (7-day TTL) and
         *  entries are removed when a host alert ages out of the 24h window,
         *  so it does not grow unboundedly. */
        stop() {
          if (!running) return
          running = false
          for (const id of startedProviders) {
            const provider = providers.get(id)
            try { if (provider) provider.stop() } catch (_) {}
          }
          startedProviders.clear()
          activeAlerts.clear()
          // dismissed survives — see NOTE above
          notify()
        },

        /** Clear all alert-related data: dismissed set, host provider
         *  accumulated alerts, and their localStorage keys.  Called when
         *  the master system-alerts toggle is switched OFF so no stale
         *  data lingers. */
        clearAlertData() {
          // Clear dismissed set + localStorage
          dismissed.clear()
          try { localStorage.removeItem(DISMISSED_KEY) } catch (_) {}
          // Clear HostAlertProvider's accumulated data + localStorage
          try { localStorage.removeItem('dsh-flash:host-alerts') } catch (_) {}
          // Notify any provider that supports clearData (HostAlertProvider)
          for (const [, provider] of providers) {
            try { if (provider && typeof provider.clearData === 'function') provider.clearData() } catch (_) {}
          }
          console.log('[dsh-flash] clearAlertData: dismissed + host accumulated cleared')
        },

        get version() { return version },
        get alertCount() { return activeAlerts.size },
        get isRunning() { return running },
        /** Count of active alerts grouped by severity. */
        get alertCountsBySeverity() {
          const counts = { critical: 0, error: 0, warning: 0, info: 0 }
          for (const [, a] of activeAlerts) {
            if (counts[a.severity] !== undefined) counts[a.severity]++
          }
          return counts
        },
      }
    }
//#endregion ───────────────────────────────────────────────────────────────────

    // ═══════════════════════════════════════════════════════════════════════
    //#region Alert Preference Accessors ──────────────────────────────────────────
    //
    // The host alert queue's capacity and retention used to be user settings,
    // read into `_hostPrefs` here with fallback defaults. They are now fixed
    // constants (50 entries, 24 h), so no alert preferences are read from the
    // host namespace. The per-monitor thresholds moved to the companion
    // namespaces: dsh-flash-ctx-mon (context), dsh-flash-mem-mon (memory),
    // dsh-flash-net-mon (network).

    //#endregion ───────────────────────────────────────────────────────────────────

    // ═══════════════════════════════════════════════════════════════════════
    //#region AlertProviders ──────────────────────────────────────────────────────

    /**
     * HostAlertProvider — polls the host-side /host-alerts queue for alerts
     * pushed by external tools via POST /push-alert.
     *
     * The host drains the queue on each GET, so every alert is delivered once.
     * Because handleProviderUpdate replaces the provider's ENTIRE alert set,
     * we must accumulate internally: only push the full list when new alerts
     * arrive, so existing (not-yet-dismissed) alerts survive between polls.
     * The registry's `dismissed` set prevents re-added alerts from reappearing
     * after the user dismisses them.
     */
    function createHostAlertProvider() {
      var timer = null
      var callback = null
      var POLL_URL = '/plugins/dsh-flash/host-alerts'
      var STORE_KEY = 'dsh-flash:host-alerts'
      // Accumulated alerts — appended on each poll that returns new items,
      // re-pushed in full so the registry can apply dismissal logic.
      var accumulated = []

      /** Serialize accumulated alerts for localStorage.
       *  Functions (title/message) are stored as their return values. */
      function saveAccumulated() {
        try {
          var serializable = accumulated.map(function (a) {
            return {
              id: a.id,
              severity: a.severity,
              _title: typeof a.title === 'function' ? a.title() : a.title,
              _message: typeof a.message === 'function' ? a.message() : (a.message || ''),
              icon: a.icon,
              timestamp: a.timestamp,
              dismissible: a.dismissible,
            }
          })
          var payload = { alerts: serializable, savedAt: Date.now() }
          localStorage.setItem(STORE_KEY, JSON.stringify(payload))
        } catch (_) {}
      }

      /** Restore accumulated alerts from localStorage.
       *  Prunes entries older than the fixed retention (24 h) and reconstructs
       *  the function wrappers for title/message. */
      function loadAccumulated() {
        try {
          var raw = localStorage.getItem(STORE_KEY)
          if (!raw) return
          var payload = JSON.parse(raw)
          if (!payload || !Array.isArray(payload.alerts)) return
          var now = Date.now()
          var maxAgeMs = 24 * 60 * 60 * 1000   // fixed: host alerts retained for 24h
          var cutoff = now - maxAgeMs
          accumulated = payload.alerts
            .filter(function (a) { return a.timestamp && a.timestamp > cutoff })
            .map(function (a) {
              var titleText = a._title || ''
              var messageText = a._message || ''
              return {
                id: a.id,
                severity: a.severity || 'info',
                title: function () { return titleText },
                message: function () { return messageText },
                icon: a.icon || '🔔',
                timestamp: a.timestamp,
                dismissible: a.dismissible !== false,
              }
            })
          // If all were pruned, clear the store
          if (accumulated.length === 0) {
            try { localStorage.removeItem(STORE_KEY) } catch (_) {}
          }
        } catch (_) {}
      }

      function poll() {
        if (!callback) return
        try {
          fetch(POLL_URL, { method: 'GET', cache: 'no-store' })
            .then(function (r) { return r.json() })
            .then(function (data) {
              var hostAlerts = (data && data.alerts) ? data.alerts : []
              if (hostAlerts.length > 0) {
                // Map new host alerts to the standard Alert shape
                var mapped = hostAlerts.map(function (a) {
                  return {
                    id: 'host:' + a.id,
                    severity: a.severity || 'info',
                    title: typeof a.title === 'function' ? a.title : function () { return a.title },
                    message: typeof a.message === 'function' ? a.message : function () { return a.message || '' },
                    icon: a.icon || '🔔',
                    timestamp: a.timestamp || Date.now(),
                    dismissible: a.dismissible !== false,
                  }
                })
                accumulated = accumulated.concat(mapped)
                // Persist the new state so alerts survive page reloads
                saveAccumulated()
                // Re-push the full accumulated list; the registry will
                // skip any that are in its `dismissed` set.
                try { callback(accumulated) } catch (_) {}
              }
              // If no new alerts, do NOT call callback — that would
              // replace the provider's alert set with [] and erase
              // everything the user hasn't dismissed yet.

              // Adaptive: more alerts → poll more frequently
              var queueCap = 50   // fixed: host alert queue capacity
              var fillRatio = hostAlerts.length / (queueCap > 0 ? queueCap : 50)
              var nextInterval = Math.max(2000, Math.round(20000 * Math.pow(1 - Math.min(fillRatio, 1), 2) + 2000))
              timer = setTimeout(poll, nextInterval)
            })
            .catch(function () {
              // On failure, retry with default interval
              timer = setTimeout(poll, 20000)
            })
        } catch (_) {
          timer = setTimeout(poll, 20000)
        }
      }

      return {
        id: 'dock-flash:host-alert',
        start: function (cb) {
          callback = cb
          accumulated = []
          // Restore persisted alerts before the first poll so they are
          // immediately available in the registry.
          loadAccumulated()
          if (accumulated.length > 0) {
            try { callback(accumulated) } catch (_) {}
          }
          poll()
        },
        stop: function () {
          callback = null
          // Do NOT clear accumulated — the persisted copy in localStorage
          // is what survives the page reload.  Clearing in-memory here
          // only affects the current (dying) session.
          accumulated = []
          if (timer) { clearTimeout(timer); timer = null }
        },
        /** Clear in-memory + localStorage data.  Called by the registry's
         *  clearAlertData() when the master system-alerts toggle is OFF. */
        clearData: function () {
          accumulated = []
          try { localStorage.removeItem(STORE_KEY) } catch (_) {}
        },
      }
    }
    //#endregion ───────────────────────────────────────────────────────────────────
    // Two independent alert display modes: Toast, Dropdown.
    // Each can be toggled on/off via its own switch in the System group.
    // Default: Toast ON, others OFF.

    // ── Display mode preference keys ───────────────────────────────────────
    var ALERT_DISPLAY_KEYS = {
      toast: 'dsh-flash:alert-toast',
      dropdown: 'dsh-flash:alert-dropdown',
    }
    var ALERT_DISPLAY_DEFAULTS = { toast: true, dropdown: true }

    function _getAlertDisplayMode(mode) {
      // Dropdown is always on — no longer a user preference
      if (mode === 'dropdown') return true
      try {
        var v = localStorage.getItem(ALERT_DISPLAY_KEYS[mode])
        return v === null ? ALERT_DISPLAY_DEFAULTS[mode] : v === '1'
      } catch (_) { return ALERT_DISPLAY_DEFAULTS[mode] }
    }
    function _setAlertDisplayMode(mode, v) {
      try { localStorage.setItem(ALERT_DISPLAY_KEYS[mode], v ? '1' : '0') } catch (_) {}
    }

    // ── Severity helpers ───────────────────────────────────────────────────
    var SEV_COLORS = {
      critical: 'var(--dsw-alias-state-error-primary, #ec1313)',
      error: 'var(--dsw-alias-state-error-primary, #ec1313)',
      warning: 'var(--dsw-alias-state-warn-label, #dd8629)',
      info: 'var(--dsw-alias-state-business-primary, #4176e6)',
    }
    var SEV_ICONS = { critical: '🔴', error: '🟠', warning: '🟡', info: '🔵' }

    /** How long a toast stays up, by severity: higher-severity alerts deserve
     *  more attention, so they are shown longer than a routine info. Derived
     *  from the same `SEVERITY_ORDER` ladder used for ranking, so it cannot
     *  drift from it: a base plus a per-level step.
     *      info=0 → 4000ms, warning=1 → 7000ms, error=2 → 10000ms, critical=3 → 13000ms.
     *  `_showToast` feeds this single value to BOTH the auto-dismiss timer and
     *  the progress bar, so the bar always drains exactly as long as the toast
     *  stays up — it never lingers past the toast or empties early. */
    var SEV_TOAST_BASE_MS = 4000
    var SEV_TOAST_STEP_MS = 3000
    function _toastDurationMs(sev) {
      return SEV_TOAST_BASE_MS + (SEVERITY_ORDER[sev] || 0) * SEV_TOAST_STEP_MS
    }

    function _resolveAlertText(val) {
      return typeof val === 'function' ? val() : (val || '')
    }

    function _getTriggerRect() {
      var el = document.querySelector('[data-dsh-flash-trigger]')
      return el ? el.getBoundingClientRect() : null
    }

    // ════════════════════════════════════════════════════════════════════════
    // 1. TOAST NOTIFICATION
    // ════════════════════════════════════════════════════════════════════════
    var _toastContainer = null
    var _toastUnsub = null
    var _activeToasts = []  // { id, el, timer, severity } — at most ONE on screen at a time
    var _toastQueue = []    // pending alerts waiting to be shown, highest severity first
    var _toastCooldownTimer = null  // 2s gap between consecutive toasts
    var TOAST_COOLDOWN_MS = 2000

    /** `prefers-reduced-motion: reduce`, read from the media query and never
     *  assumed. The toast's EXIT slides the card sideways and its progress bar
     *  animates for 5s; those are the movement this drops. The fade stays — an
     *  opacity change is not motion — which is the same split DSH's own Toast
     *  makes (`@media (prefers-reduced-motion: reduce)` there keeps the delayed
     *  fade and drops the translate). */
    function _prefersReducedMotion() {
      try {
        return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)
      } catch (_) { return false }
    }

    /** Distance in px between the toast and the window's top edge. */
    var TOAST_INSET = 12

    // ── Toast placement: centered on the WINDOW horizontally, pinned near its
    //    top vertically ──────────────────────────────────────────────────────
    // The HORIZONTAL anchor is the whole DSH window's center (user request),
    // not the conversation's — the toast shares no corner with the overlay ⚡
    // trigger button on the right and follows nothing. The VERTICAL anchor is
    // the window's top (also the user's choice: "horizontal, not vertical"), so
    // the card does not sit over the middle of the conversation. Centering with
    // a CSS transform needs neither a measured width nor the conversation's
    // rect, so only the horizontal axis has to adapt to the window width — and
    // it does by construction. `positionToastContainer()` is still called on
    // container creation so the fixed styles are applied once.
    function positionToastContainer() {
      if (!_toastContainer) return
      _toastContainer.style.left = '50%'
      _toastContainer.style.top = TOAST_INSET + 'px'
      _toastContainer.style.transform = 'translateX(-50%)'
      _toastContainer.style.right = 'auto'
      _toastContainer.style.bottom = 'auto'
    }

    function _getToastContainer() {
      if (!_toastContainer) {
        _toastContainer = document.createElement('div')
        _toastContainer.setAttribute('data-dsh-flash-toast-container', '')
        Object.keys(S.toastContainer).forEach(function (k) {
          _toastContainer.style[k] = S.toastContainer[k]
        })
        // Layer: derived from the user's `triggerLayer`, so a high one can never
        // put the panel over the toast. See the alert layer band.
        _toastContainer.style.zIndex = String(layerOfToast())
        document.body.appendChild(_toastContainer)
        // Position AFTER the append: this reads the rendered width.
        positionToastContainer()
      }
      return _toastContainer
    }

    // Remove a toast's DOM + bookkeeping WITHOUT draining the pending queue.
    // Used when a higher-severity alert takes over the single toast slot.
    function _removeToastEntry(toastEntry) {
      if (toastEntry.timer) clearTimeout(toastEntry.timer)
      if (toastEntry.el && toastEntry.el.parentNode) {
        toastEntry.el.style.opacity = '0'
        // The sideways slide is dropped under reduced motion; the fade is what
        // ends the toast either way.
        if (!_prefersReducedMotion()) toastEntry.el.style.transform = 'translateX(20px)'
        setTimeout(function () {
          if (toastEntry.el && toastEntry.el.parentNode) {
            toastEntry.el.parentNode.removeChild(toastEntry.el)
          }
        }, 300)
      }
      var idx = _activeToasts.indexOf(toastEntry)
      if (idx >= 0) _activeToasts.splice(idx, 1)
    }

    function _removeToast(toastEntry) {
      _removeToastEntry(toastEntry)
      // A toast slot just freed — wait for the cooldown before surfacing
      // the next one, so the user gets a brief pause between toasts.
      _scheduleToastDrain()
    }

    // True while a toast occupies the single on-screen slot.
    function _toastShowing() { return _activeToasts.length > 0 }

    // Keep the pending queue ordered by severity (desc) so the higher-level
    // alert is always the next one surfaced.
    function _sortToastQueue() {
      _toastQueue.sort(function (a, b) {
        return (SEVERITY_ORDER[b.severity] || 0) - (SEVERITY_ORDER[a.severity] || 0)
      })
    }

    /** Enqueue a new batch of alerts and surface them one at a time, higher
     *  severity first. Only one toast is ever on screen; a newly-arrived
     *  alert that outranks the current one replaces it immediately. */
    function _enqueueToasts(newAlerts) {
      if (!_alertDisplayActive.toast) return  // mode may have been stopped
      if (!newAlerts || !newAlerts.length) return
      var sorted = newAlerts.slice().sort(function (a, b) {
        return (SEVERITY_ORDER[b.severity] || 0) - (SEVERITY_ORDER[a.severity] || 0)
      })
      for (var i = 0; i < sorted.length; i++) {
        var a = sorted[i]
        if (!_toastShowing() && !_toastCooldownTimer) {
          // Nothing on screen and no cooldown — show immediately
          _showToast(a)
        } else if (_toastShowing() && (SEVERITY_ORDER[a.severity] || 0) >
                   (SEVERITY_ORDER[_activeToasts[0].severity] || 0)) {
          // A higher-severity alert arrived mid-display — take the slot now.
          _showToast(a)
        } else {
          _toastQueue.push(a)
        }
      }
      // If nothing is showing and queue has items, schedule the next drain
      _scheduleToastDrain()
    }

    /** Schedule the next toast after the cooldown period.  If a cooldown is
     *  already running, this is a no-op — the pending queue will be drained
     *  when it fires. */
    function _scheduleToastDrain() {
      if (_toastCooldownTimer) return  // already waiting
      if (!_toastQueue.length) return  // nothing to show
      _toastCooldownTimer = setTimeout(function () {
        _toastCooldownTimer = null
        _drainToastQueue()
      }, TOAST_COOLDOWN_MS)
    }

    function _drainToastQueue() {
      if (_toastShowing()) return  // only one toast at a time
      if (!_toastQueue.length) return
      _sortToastQueue()
      _showToast(_toastQueue.shift())
    }

    function _showToast(alert) {
      if (!_alertDisplayActive.toast) return  // mode may have been stopped
      var container = _getToastContainer()
      var sev = alert.severity || 'info'
      var sevStyleKey = 'toastCard' + sev.charAt(0).toUpperCase() + sev.slice(1)

      // Single-toast display: if another toast holds the slot (a higher-severity
      // alert is taking over mid-display), clear it first.
      if (_activeToasts.length) _removeToastEntry(_activeToasts[0])

      var card = document.createElement('div')
      Object.keys(S.toastCard).forEach(function (k) { card.style[k] = S.toastCard[k] })
      if (S[sevStyleKey]) {
        Object.keys(S[sevStyleKey]).forEach(function (k) { card.style[k] = S[sevStyleKey][k] })
      }
      // Enter from fully transparent: the card's own `transition` (opacity
      // .3s ease) fades it in over the same length as the exit below, so the
      // pop starts soft instead of snapping to full opacity. A fade is an
      // opacity change, not motion, so it stays under reduced motion — the
      // same split the exit already makes (it keeps the fade, drops only the
      // sideways slide). The value is flipped to 1 in the same rAF that
      // drives the progress bar, with a forced reflow so the browser treats
      // the change as a transition and does not coalesce the two paints.
      card.style.opacity = '0'
      // A toast IS an announcement, so it has to be one in the accessibility
      // tree too. Severity picks the live region: `alert` is assertive and
      // interrupts (critical/error), `status` is polite and waits for a pause
      // (info/warning). Both roles imply `aria-atomic="true"`, so inserting the
      // card reads the whole card rather than only the changed node. Without
      // this the popup was invisible to screen readers.
      card.setAttribute('role', (sev === 'critical' || sev === 'error') ? 'alert' : 'status')

      // Icon
      var iconEl = document.createElement('span')
      Object.keys(S.toastIcon).forEach(function (k) { iconEl.style[k] = S.toastIcon[k] })
      iconEl.textContent = alert.icon || SEV_ICONS[sev] || '⚡'
      card.appendChild(iconEl)

      // Body
      var body = document.createElement('div')
      Object.keys(S.toastBody).forEach(function (k) { body.style[k] = S.toastBody[k] })

      var titleEl = document.createElement('div')
      Object.keys(S.toastTitle).forEach(function (k) { titleEl.style[k] = S.toastTitle[k] })
      titleEl.textContent = _resolveAlertText(alert.title)
      body.appendChild(titleEl)

      var msgEl = document.createElement('div')
      Object.keys(S.toastMessage).forEach(function (k) { msgEl.style[k] = S.toastMessage[k] })
      msgEl.textContent = _resolveAlertText(alert.message)
      body.appendChild(msgEl)

      card.appendChild(body)

      // Close button
      var closeBtn = document.createElement('button')
      closeBtn.setAttribute('data-dsh-flash-focus', '')
      Object.keys(S.toastClose).forEach(function (k) { closeBtn.style[k] = S.toastClose[k] })
      closeBtn.textContent = '✕'
      closeBtn.addEventListener('mouseenter', function () { closeBtn.style.background = 'var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,0.12))' })
      closeBtn.addEventListener('mouseleave', function () { closeBtn.style.background = 'transparent' })
      closeBtn.addEventListener('click', function (e) {
        e.stopPropagation()
        _removeToast(entry)
      })
      card.appendChild(closeBtn)

      // Progress bar (auto-dismiss timer). NOT drawn under reduced motion: its
      // only content is the 5s width animation, so a static copy would read as a
      // stuck bar. The auto-dismiss timer itself is unaffected.
      var reduceMotion = _prefersReducedMotion()
      var progress = null
      if (!reduceMotion) {
        progress = document.createElement('div')
        Object.keys(S.toastProgress).forEach(function (k) { progress.style[k] = S.toastProgress[k] })
        progress.style.background = SEV_COLORS[sev] || SEV_COLORS.info
        progress.style.width = '100%'
        card.appendChild(progress)
      }

      // Click to open alert detail
      card.addEventListener('click', function () {
        _removeToast(entry)
        _showAlertDetail(alert)
      })

      container.appendChild(card)

      // Re-anchor per toast, not only when the container was created: the
      // conversation may have been rebuilt (or opened) since the last one, and
      // a ResizeObserver is only armed once an anchor has been found.
      positionToastContainer()

      // How long this toast stays up, by severity (see _toastDurationMs).
      // One value feeds both the auto-dismiss timer and the progress bar, so
      // the bar drains exactly as long as the toast is on screen.
      var durationMs = _toastDurationMs(sev)

      // Animate: fade the card in to full opacity and start the progress bar's
      // shrink (durationMs) together, off one frame. Reading offsetWidth forces
      // a reflow so the browser sees opacity going 0 -> 1 as a change and runs
      // the transition — without it some engines coalesce both paints into the
      // same frame and the fade would not happen.
      requestAnimationFrame(function () {
        void card.offsetWidth
        card.style.opacity = '1'
        if (progress) {
          progress.style.width = '0%'
          progress.style.transitionDuration = (durationMs / 1000) + 's'
        }
      })

      var entry = { id: alert.id, el: card, timer: null, severity: sev }
      entry.timer = setTimeout(function () { _removeToast(entry) }, durationMs)
      _activeToasts.push(entry)
    }

    function _startToastMode(alertRegistry) {
      // Defensive: never stack a second subscriber on an existing one.  The
      // module-level _toastUnsub can survive an apply() cycle (hot reload,
      // ctx rebuild), so starting again must first drop the old subscription
      // or a single genuinely-new alert would render toasts from every stale
      // subscriber at once — the "I turned it off but toasts still pop" bug.
      if (_toastUnsub) { try { _toastUnsub() } catch (_) {}; _toastUnsub = null }
      _toastUnsub = alertRegistry.onNewAlert(function (newAlerts) {
        if (!_alertDisplayActive.toast) return  // mode may have been stopped
        _enqueueToasts(newAlerts)
      })
    }

    function _stopToastMode() {
      _alertDisplayActive.toast = false
      if (_toastUnsub) { try { _toastUnsub() } catch (_) {}; _toastUnsub = null }
      if (_toastCooldownTimer) { clearTimeout(_toastCooldownTimer); _toastCooldownTimer = null }
      _toastQueue = []
      // Remove all active toasts (without triggering cooldown for each)
      while (_activeToasts.length > 0) {
        _removeToastEntry(_activeToasts[0])
      }
      if (_toastContainer && _toastContainer.parentNode) {
        _toastContainer.parentNode.removeChild(_toastContainer)
        _toastContainer = null
      }
    }

    // ════════════════════════════════════════════════════════════════════════
    // 2. DROPDOWN (click badge to expand alert list)
    // ════════════════════════════════════════════════════════════════════════
    var _dropdownEl = null
    var _dropdownVisible = false
    var _dropdownClickHandler = null
    var _dropdownOutsideHandler = null

    function _createDropdown(alerts) {
      if (_dropdownEl && _dropdownEl.parentNode) {
        _dropdownEl.parentNode.removeChild(_dropdownEl)
      }
      _dropdownEl = document.createElement('div')
      _dropdownEl.setAttribute('data-dsh-flash-alert-dropdown', '')
      Object.keys(S.alertDropdown).forEach(function (k) {
        _dropdownEl.style[k] = S.alertDropdown[k]
      })
      // Layer: derived from `triggerLayer` — the dropdown is anchored to the
      // trigger, which itself sits at `triggerLayer + 1`, so a fixed value could
      // end up underneath the button that opens it.
      _dropdownEl.style.zIndex = String(layerOfAlertDropdown())

      if (!alerts || alerts.length === 0) {
        var empty = document.createElement('div')
        Object.keys(S.alertDropdownEmpty).forEach(function (k) { empty.style[k] = S.alertDropdownEmpty[k] })
        empty.textContent = t('alertNoActiveAlerts')
        _dropdownEl.appendChild(empty)
      } else {
        for (var i = 0; i < alerts.length; i++) {
          (function (alert) {
            var sev = alert.severity || 'info'
            var item = document.createElement('div')
            item.setAttribute('data-dsh-flash-focus', '')
            Object.keys(S.alertDropdownItem).forEach(function (k) { item.style[k] = S.alertDropdownItem[k] })
            item.addEventListener('mouseenter', function () { item.style.background = 'var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,0.08))' })
            item.addEventListener('mouseleave', function () { item.style.background = 'transparent' })

            var iconSpan = document.createElement('span')
            Object.keys(S.alertDropdownItemIcon).forEach(function (k) { iconSpan.style[k] = S.alertDropdownItemIcon[k] })
            iconSpan.textContent = alert.icon || SEV_ICONS[sev] || '⚡'
            item.appendChild(iconSpan)

            var textDiv = document.createElement('div')
            Object.keys(S.alertDropdownItemText).forEach(function (k) { textDiv.style[k] = S.alertDropdownItemText[k] })

            var titleDiv = document.createElement('div')
            Object.keys(S.alertDropdownItemTitle).forEach(function (k) { titleDiv.style[k] = S.alertDropdownItemTitle[k] })
            titleDiv.textContent = _resolveAlertText(alert.title)
            textDiv.appendChild(titleDiv)

            var msgDiv = document.createElement('div')
            Object.keys(S.alertDropdownItemMsg).forEach(function (k) { msgDiv.style[k] = S.alertDropdownItemMsg[k] })
            msgDiv.textContent = _resolveAlertText(alert.message)
            textDiv.appendChild(msgDiv)

            item.appendChild(textDiv)

            // Severity color left border
            item.style.borderLeft = '2px solid ' + (SEV_COLORS[sev] || SEV_COLORS.info)

            item.addEventListener('click', function () {
              _hideDropdown()
              _showAlertDetail(alert)
            })

            _dropdownEl.appendChild(item)
          })(alerts[i])
        }
      }

      return _dropdownEl
    }

    function _positionDropdown() {
      if (!_dropdownEl) return
      var rect = _getTriggerRect()
      if (!rect) {
        _dropdownEl.style.top = '60px'
        _dropdownEl.style.right = '12px'
      } else {
        _dropdownEl.style.top = (rect.bottom + 4) + 'px'
        _dropdownEl.style.left = Math.max(4, rect.left) + 'px'
        // Adjust if it would overflow the right edge
        var ddWidth = 260
        if (rect.left + ddWidth > window.innerWidth - 8) {
          _dropdownEl.style.left = Math.max(4, window.innerWidth - ddWidth - 8) + 'px'
        }
      }
    }

    function _showDropdown(alertRegistry) {
      if (_dropdownVisible) { _hideDropdown(); return }
      var alerts = alertRegistry.getAlerts()
      _createDropdown(alerts)
      _positionDropdown()
      document.body.appendChild(_dropdownEl)
      _dropdownVisible = true

      // Outside click to close
      _dropdownOutsideHandler = function (e) {
        if (_dropdownEl && !_dropdownEl.contains(e.target)) {
          _hideDropdown()
        }
      }
      setTimeout(function () { document.addEventListener('mousedown', _dropdownOutsideHandler) }, 0)
    }

    function _hideDropdown() {
      _dropdownVisible = false
      if (_dropdownEl && _dropdownEl.parentNode) {
        _dropdownEl.parentNode.removeChild(_dropdownEl)
      }
      if (_dropdownOutsideHandler) {
        document.removeEventListener('mousedown', _dropdownOutsideHandler)
        _dropdownOutsideHandler = null
      }
    }

    function _startDropdownMode(alertRegistry) {
      // Defensive: drop any listener left over from an earlier start before
      // re-arming, or document-level listeners accumulate across apply().
      // _stopDropdownMode() clears the active flag too, so re-assert it after.
      _stopDropdownMode()
      _alertDisplayActive.dropdown = true
      // Intercept clicks on the trigger BADGE to show dropdown.
      // Clicking the trigger itself still toggles the panel normally.
      _dropdownClickHandler = function (e) {
        if (!_alertDisplayActive.dropdown) return  // mode may have been stopped
        // Only intercept clicks on the badge span inside the trigger
        var badge = e.target.closest && e.target.closest('[data-dsh-flash-trigger] span')
        var trigger = e.target.closest && e.target.closest('[data-dsh-flash-trigger]')
        if (badge && trigger && alertRegistry.alertCount > 0) {
          e.preventDefault()
          e.stopPropagation()
          _showDropdown(alertRegistry)
        }
      }
      // Use capture phase to intercept before the normal click handler
      document.addEventListener('click', _dropdownClickHandler, true)
    }

    function _stopDropdownMode() {
      _alertDisplayActive.dropdown = false
      _hideDropdown()
      if (_dropdownClickHandler) {
        document.removeEventListener('click', _dropdownClickHandler, true)
        _dropdownClickHandler = null
      }
    }

    // ── Open panel to System tab ───────────────────────────────────────────
    function _openPanelToSystem() {
      // Use the open-only path in standalone mode so clicking the alert bar
      // while the panel is already open does not close it.
      if (typeof _standaloneOpenPanel === 'function') {
        _standaloneOpenPanel()
      } else {
        var triggerEl = document.querySelector('[data-dsh-flash-trigger]')
        if (triggerEl) triggerEl.click()
      }
    }

    // ── Alert detail modal ────────────────────────────────────────────────
    // A modal popup that shows the full detail of a single alert, including
    // severity, timestamp, source, message, and type-specific extra data
    // (e.g. network entries show host, method, risk, flags).
    var _alertDetailEl = null     // the mask element
    var _alertDetailOutsideHandler = null
    // ── Active alert list view ───────────────────────────────────────────
    // An in-panel full-screen list of every current alert, opened from the
    // system-alerts "当前告警" action switch, rendered exactly like the patch
    // editor: the `alertListMount` element is always in the panel tree and the
    // list is appended into it (panel size, not a 90vw modal). It is the one
    // surface that shows ALL active alerts at once (the dropdown is a compact
    // badge popover; this is the inspect list).
    var _alertListEl = null            // the live mount node
    var _alertListCountEl = null       // the header row-count span (live ref)
    var _alertListOutsideHandler = null
    // While the list is open we hold "close on blur" OFF (as the patch editor
    // does) so a click outside the panel does not pull the list away; this
    // records the previous value to restore on close.
    var _alertListPrevCloseOnBlur = null

    /** Provider-id → human-readable source name */
    var _PROVIDER_LABELS = {
      // Context monitor — owned by dsh-flash-ctx-mon; dsh-flash still
      // displays the alert source label in the alert card.
      'dsh-flash-ctx-mon:context-alert': function () { return t('alertCtxCluster') },
      'dock-flash:host-alert':    function () { return t('alertHostQueue') },
      // Memory monitor — owned by dsh-flash-mem-mon.
      'dsh-flash-mem-mon:host-memory-alert': function () { return t('alertMemCluster') },
      // dsh-flash-net-mon providers — registered via ctx.get('dshFlashAlerts')
      'dsh-flash-net-mon:network-alert': function () { return t('alertNetCluster') },
      'dsh-flash-net-mon:network-audit': function () { return t('alertNetCluster') },
    }

    // ── The companion plugin table — ONE source of truth ──────────────────
    // Since 2.0.0 the monitors and the proxy controls live in their own packages, and an
    // upgrade does not bring them along. Three places need to know that list, and they used
    // to spell it out separately: `_COMPANION_PREFIXES` (which decides that a companion's
    // switches are built-in, i.e. they belong in the ⚡ tab rather than Extensions), this
    // table's own labels, and the "missing companions" hint. A new companion means one
    // entry here — see `_isBuiltInSwitch` for the derivation.
    var _COMPANIONS = [
      { prefix: 'dsh-flash-ctx-mon:', pkg: 'dsh-flash-ctx-mon', label: 'alertCtxCluster' },
      { prefix: 'dsh-flash-mem-mon:', pkg: 'dsh-flash-mem-mon', label: 'alertMemCluster' },
      { prefix: 'dsh-flash-net-mon:', pkg: 'dsh-flash-net-mon', label: 'alertNetCluster' },
      { prefix: 'dsh-flash-proxy:', pkg: 'dsh-flash-proxy', label: 'companionsProxyLabel' },
      // The skin (portrait / level) companion: its `dsh-flash-skin:open-details`
      // action switch joins the built-in Appearance group so it renders directly
      // under the skin-theme cluster (order 26, just past the cluster at 25).
      { prefix: 'dsh-flash-skin:', pkg: 'dsh-flash-skin', label: 'companionsSkinLabel' },
    ]

    // The rows the "missing companions" hint owns, and the group they are addressed under when
    // they are hidden (`<scope><group>`, the panel's own addressing — see `readPanelOrder`).
    var _COMPANION_HINT_IDS = ['dsh-flash:companions-missing', 'dsh-flash:companions-copy']

    /** Dismissing the hint means HIDING those rows, through the panel's one hidden-set writer.
     *
     * Deliberately not a second "dismissed" flag. The ◉ visibility mode already owns the question
     * "this row is not wanted": it is persisted in the host's `panelOrder.hidden`, its ↺ reset
     * restores it, and the panel re-reads the map on every render. A separate flag would give the
     * same row TWO sources of truth — the visibility page would draw it ticked while the normal
     * view refused to draw it at all — and would need its own undo path nobody could find.
     *
     * So the ✕ on the block is a shortcut to exactly the state a user can reach by hand, and the
     * way back is the one that already exists: ◉ → tick the row again. */
    function _dismissCompanionHint(registry) {
      var order = readPanelOrder()
      if (!order.hidden || typeof order.hidden !== 'object') order.hidden = {}
      var groupKey = 'builtin:system'
      var list = Array.isArray(order.hidden[groupKey]) ? order.hidden[groupKey].slice() : []
      _COMPANION_HINT_IDS.forEach(function (id) {
        if (list.indexOf(id) === -1) list.push(id)
      })
      order.hidden[groupKey] = list
      writePanelOrder(order)
      // The panel re-reads the order during render; this is what asks for that render.
      try { registry.notifyChange(_COMPANION_HINT_IDS[1]) } catch (_) {}
    }

    // ── Is a companion actually RUNNING? ──────────────────────────────────
    // "Present" means a switch with its prefix is registered — deliberately NOT "the package
    // is in the profile". A package can be installed and still be switched off, or have
    // failed during `apply()`; that is exactly how the 2.0.2 `describe()` crash looked, and
    // telling that user to install something they already have is worse than saying nothing.
    function _companionRunning(registry, prefix) {
      try {
        if (!registry || typeof registry.getSwitches !== 'function') return null
        var list = registry.getSwitches() || []
        for (var i = 0; i < list.length; i++) {
          if (String(list[i] && list[i].id).indexOf(prefix) === 0) return true
        }
        return false
      } catch (_) {
        return null   // unable to tell, and "unable to tell" is not "not installed"
      }
    }

    // ── The profile's own package list, for the "installed but not running" case ──
    // The skin system already fetches `/plugins/dsh-flash/profile-packages`, but its copy
    // lives inside that closure and is keyed to a skin scan. This is a second, one-shot,
    // cached read of the same stateless route, which is cheaper than restructuring the skin
    // scan to share it. `installed` is the profile manifest's dependencies; `active` is what
    // survives to `dsh.profile.bundles`.
    var _companionProfile = null
    var _companionProfileInFlight = null
    function _fetchCompanionProfile() {
      if (_companionProfile) return Promise.resolve(_companionProfile)
      if (_companionProfileInFlight) return _companionProfileInFlight
      var done = function (snapshot) {
        _companionProfile = snapshot
        _companionProfileInFlight = null
        return snapshot
      }
      try {
        _companionProfileInFlight = fetch('/plugins/dsh-flash/profile-packages', {
          headers: { accept: 'application/json' },
        }).then(function (r) {
          return r && r.ok ? r.json() : null
        }, function () { return null }).then(function (body) {
          if (!body) {
            // A FAILED read is not an empty profile: report it as unknown and do not
            // cache it, so the next panel render can try again.
            _companionProfileInFlight = null
            return { installed: null, active: null, error: 'the host route did not answer' }
          }
          return done({
            dir: typeof body.dir === 'string' ? body.dir : null,
            installed: Array.isArray(body.installed) ? body.installed : [],
            active: Array.isArray(body.active) ? body.active : [],
            error: body.error || null,
          })
        }, function (e) {
          _companionProfileInFlight = null
          return { installed: null, active: null, error: String((e && e.message) || e) }
        })
      } catch (e) {
        _companionProfileInFlight = null
        return Promise.resolve({ installed: null, active: null, error: String(e) })
      }
      return _companionProfileInFlight
    }

    function _providerLabel(alert) {
      if (!alert._providerId) return ''
      var fn = _PROVIDER_LABELS[alert._providerId]
      if (fn) return fn()
      // Fallback: strip known prefixes
      return alert._providerId.replace(/^(dock-flash|dsh-flash-ctx-mon|dsh-flash-net-mon|dsh-flash-mem-mon):/, '')
    }

    function _formatTimestamp(ts) {
      if (!ts) return '—'
      var d = new Date(ts)
      var pad = function (n) { return n < 10 ? '0' + n : '' + n }
      return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
             ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds())
    }

    function _sevBadgeClass(sev) {
      if (sev === 'critical') return S.alertDetailSevCritical
      if (sev === 'error')    return S.alertDetailSevError
      if (sev === 'warning')  return S.alertDetailSevWarning
      return S.alertDetailSevInfo
    }

    function _sevLabel(sev) {
      if (sev === 'critical') return t('alertSevCritical')
      if (sev === 'error')    return t('alertSevError')
      if (sev === 'warning')  return t('alertSevWarning')
      return t('alertSevInfo')
    }

    function _formatBytes(b) {
      if (b < 0) return '—'
      if (b === 0) return '0 B'
      if (b < 1024) return b + ' B'
      if (b < 1048576) return (b / 1024).toFixed(1) + ' KB'
      return (b / 1048576).toFixed(1) + ' MB'
    }

    function _hideAlertDetail() {
      if (_alertDetailOutsideHandler) {
        document.removeEventListener('keydown', _alertDetailOutsideHandler)
        _alertDetailOutsideHandler = null
      }
      if (_alertDetailEl && _alertDetailEl.parentNode) {
        _alertDetailEl.parentNode.removeChild(_alertDetailEl)
      }
      _alertDetailEl = null
    }

    /** Show or replace the status line inside the alert-detail actions row. */
    function _alertDetailActionStatus(statusEl, text, level) {
      if (!statusEl) return
      statusEl.textContent = text || ''
      statusEl.hidden = !text
      statusEl.className = 'dsh-flash-action-status'
      statusEl.setAttribute('data-level', level || 'info')
    }

    /** Normalise a plugin action's result and apply its effects.
     *  Result shapes:
     *    undefined                → success, close the modal
     *    string                   → status text, keep modal open (unless suffix
     *                               `!` → also close); convenience for tests
     *    { message, level?, close?, hideAction? }
     *                               → show status; close only when close===true;
     *                               hideAction removes the action's OWN button
     *                               (a one-shot control that must not be
     *                               re-clicked) while keeping the alert's other
     *                               affordances, including its dismiss button.
     *  Returns true when the modal should be left open. */
    function _settleAlertAction(res, api, btn) {
      var statusText = null
      var level = 'info'
      var shouldClose = false
      var hideAction = false
      if (res && typeof res === 'object' && !Array.isArray(res)) {
        statusText = res.message || null
        level = res.level || 'info'
        shouldClose = res.close === true
        hideAction = res.hideAction === true
      } else if (typeof res === 'string') {
        if (res.slice(-1) === '!') { shouldClose = true; res = res.slice(0, -1) }
        statusText = res || null
      } else {
        shouldClose = true   // bare success → close
      }
      if (statusText) api.status(statusText, level)
      if (shouldClose) api.dismiss()
      else if (hideAction && btn && btn.parentNode) btn.parentNode.removeChild(btn)
      else if (btn) btn.disabled = false
    }

    /** Build and show the alert detail modal for a single alert. */
    function _showAlertDetail(alert) {
      // Remove any existing detail modal first
      _hideAlertDetail()

      var sev = alert.severity || 'info'

      // ── Mask ──────────────────────────────────────────────────────────
      var mask = document.createElement('div')
      Object.keys(S.alertDetailMask).forEach(function (k) { mask.style[k] = S.alertDetailMask[k] })
      // Layer: derived from `triggerLayer`, above the whole alert band, so the
      // panel can never cover an open modal. See the alert layer band.
      mask.style.zIndex = String(layerOfAlertDetail())

      // ── Modal card ────────────────────────────────────────────────────
      var modal = document.createElement('div')
      Object.keys(S.alertDetailModal).forEach(function (k) { modal.style[k] = S.alertDetailModal[k] })

      // ── Header ────────────────────────────────────────────────────────
      var head = document.createElement('div')
      Object.keys(S.alertDetailHead).forEach(function (k) { head.style[k] = S.alertDetailHead[k] })

      var iconSpan = document.createElement('span')
      Object.keys(S.alertDetailHeadIcon).forEach(function (k) { iconSpan.style[k] = S.alertDetailHeadIcon[k] })
      iconSpan.textContent = alert.icon || SEV_ICONS[sev] || '⚡'
      head.appendChild(iconSpan)

      var titleSpan = document.createElement('span')
      Object.keys(S.alertDetailHeadTitle).forEach(function (k) { titleSpan.style[k] = S.alertDetailHeadTitle[k] })
      titleSpan.textContent = _resolveAlertText(alert.title)
      head.appendChild(titleSpan)

      var closeBtn = document.createElement('button')
      closeBtn.setAttribute('data-dsh-flash-focus', '')
      Object.keys(S.alertDetailHeadClose).forEach(function (k) { closeBtn.style[k] = S.alertDetailHeadClose[k] })
      closeBtn.textContent = '✕'
      closeBtn.addEventListener('click', function (e) {
        e.stopPropagation()
        _hideAlertDetail()
      })
      head.appendChild(closeBtn)

      modal.appendChild(head)

      // ── Body ──────────────────────────────────────────────────────────
      var body = document.createElement('div')
      Object.keys(S.alertDetailBody).forEach(function (k) { body.style[k] = S.alertDetailBody[k] })

      // Message
      var msgText = _resolveAlertText(alert.message)
      if (msgText) {
        var msgDiv = document.createElement('div')
        Object.keys(S.alertDetailMessage).forEach(function (k) { msgDiv.style[k] = S.alertDetailMessage[k] })
        msgDiv.textContent = msgText
        body.appendChild(msgDiv)
      }

      // Meta rows
      var metaDiv = document.createElement('div')
      Object.keys(S.alertDetailMeta).forEach(function (k) { metaDiv.style[k] = S.alertDetailMeta[k] })

      // Severity badge
      var sevRow = document.createElement('div')
      Object.keys(S.alertDetailMetaRow).forEach(function (k) { sevRow.style[k] = S.alertDetailMetaRow[k] })
      var sevLabel = document.createElement('span')
      Object.keys(S.alertDetailMetaLabel).forEach(function (k) { sevLabel.style[k] = S.alertDetailMetaLabel[k] })
      sevLabel.textContent = t('alertDetailSeverity')
      sevRow.appendChild(sevLabel)
      var sevBadge = document.createElement('span')
      Object.keys(S.alertDetailSevBadge).forEach(function (k) { sevBadge.style[k] = S.alertDetailSevBadge[k] })
      var sevStyle = _sevBadgeClass(sev)
      Object.keys(sevStyle).forEach(function (k) { sevBadge.style[k] = sevStyle[k] })
      sevBadge.textContent = _sevLabel(sev)
      sevRow.appendChild(sevBadge)
      metaDiv.appendChild(sevRow)

      // Timestamp — live alerts carry a single `timestamp`; history entries
      // carry `firstSeenAt` + `endedAt` and are shown as two separate rows.
      var timeLabels, timeValues
      if (alert.timestamp) {
        timeLabels = [t('alertDetailTime')]
        timeValues = [_formatTimestamp(alert.timestamp)]
      } else {
        timeLabels = [t('alertDetailFirstSeen'), t('alertDetailEnded')]
        timeValues = [_formatTimestamp(alert.firstSeenAt), _formatTimestamp(alert.endedAt)]
      }
      for (var ti = 0; ti < timeLabels.length; ti++) {
        var tsRow = document.createElement('div')
        Object.keys(S.alertDetailMetaRow).forEach(function (k) { tsRow.style[k] = S.alertDetailMetaRow[k] })
        var tsLabel = document.createElement('span')
        Object.keys(S.alertDetailMetaLabel).forEach(function (k) { tsLabel.style[k] = S.alertDetailMetaLabel[k] })
        tsLabel.textContent = timeLabels[ti]
        tsRow.appendChild(tsLabel)
        var tsValue = document.createElement('span')
        Object.keys(S.alertDetailMetaValue).forEach(function (k) { tsValue.style[k] = S.alertDetailMetaValue[k] })
        tsValue.textContent = timeValues[ti]
        tsRow.appendChild(tsValue)
        metaDiv.appendChild(tsRow)
      }

      // Source (provider) — clickable link to navigate to the monitor config
      var srcLabel = _providerLabel(alert)
      if (srcLabel) {
        var srcRow = document.createElement('div')
        Object.keys(S.alertDetailMetaRow).forEach(function (k) { srcRow.style[k] = S.alertDetailMetaRow[k] })
        var srcKey = document.createElement('span')
        Object.keys(S.alertDetailMetaLabel).forEach(function (k) { srcKey.style[k] = S.alertDetailMetaLabel[k] })
        srcKey.textContent = t('alertDetailSource')
        srcRow.appendChild(srcKey)
        // If this provider has a navigable switch, render as a clickable link
        var canNavigate = !!_PROVIDER_SWITCH_MAP[alert._providerId]
        var srcVal = document.createElement(canNavigate ? 'a' : 'span')
        Object.keys(S.alertDetailMetaValue).forEach(function (k) { srcVal.style[k] = S.alertDetailMetaValue[k] })
        if (canNavigate) {
          Object.keys(S.alertDetailLink).forEach(function (k) { srcVal.style[k] = S.alertDetailLink[k] })
          srcVal.href = '#'
          srcVal.addEventListener('click', function (e) {
            e.preventDefault()
            e.stopPropagation()
            _hideAlertDetail()
            _navigateToAlertProvider(alert._providerId)
          })
        }
        srcVal.textContent = srcLabel
        srcRow.appendChild(srcVal)
        metaDiv.appendChild(srcRow)
      }

      body.appendChild(metaDiv)

      modal.appendChild(body)

      // ── Plugin-registered action buttons ─────────────────────────────
      // A companion monitor can attach an `actions` array to any alert it
      // raises. Each entry is { id, label, primary?, onClick }. dsh-flash
      // renders one button per entry and calls onClick with an api the plugin
      // uses to report back and/or dismiss the alert. This is how a monitor
      // handles its own situation (e.g. offer to disable a sister plugin)
      // without dsh-flash knowing anything about the action.
      var alertActions = Array.isArray(alert.actions) ? alert.actions : []
      // Reopened history entries store no live actions, so ask the owning
      // provider to rebuild only the action buttons it explicitly opted into
      // history. Providers without an actionsForHistory hook keep the current
      // no-buttons behavior for their history rows.
      if (!alertActions.length && alert && alert._providerId) {
        try {
          const _ar0 = (_applyCtx && _applyCtx.get) ? _applyCtx.get('dshFlashAlerts') : undefined
          if (_ar0 && typeof _ar0.actionsForHistory === 'function') {
            const rebuilt = _ar0.actionsForHistory(alert)
            if (Array.isArray(rebuilt) && rebuilt.length) alertActions = rebuilt
          }
        } catch (_) {}
      }
      if (alertActions.length) {
        var actsEl = document.createElement('div')
        Object.keys(S.alertDetailActions).forEach(function (k) { actsEl.style[k] = S.alertDetailActions[k] })
        var actsStatus = document.createElement('div')
        Object.keys(S.alertDetailActionStatus).forEach(function (k) { actsStatus.style[k] = S.alertDetailActionStatus[k] })
        actsStatus.hidden = true
        actsEl.appendChild(actsStatus)

        alertActions.forEach(function (action) {
          var actionBtn = document.createElement('button')
          var abStyle = action.primary ? S.alertDetailActionBtnPrimary : S.alertDetailActionBtn
          Object.keys(abStyle).forEach(function (k) { actionBtn.style[k] = abStyle[k] })
          // Optional per-action override (e.g. a red "danger" action). Merged
          // after the base style so existing actions without a `style` are
          // completely unaffected.
          if (action.style) Object.keys(action.style).forEach(function (k) { actionBtn.style[k] = action.style[k] })
          actionBtn.textContent = (typeof action.label === 'function') ? action.label() : (action.label || action.id || '')
          actionBtn.addEventListener('click', function (e) {
            e.stopPropagation()
            if (actionBtn.disabled) return
            actionBtn.disabled = true
            var ar = (_applyCtx && _applyCtx.get) ? _applyCtx.get('dshFlashAlerts') : undefined
            var api = {
              registry: ar,
              dismiss: function () {
                if (!ar) return
                if (alert._groupIds && alert._groupIds.length > 1) ar.dismissMany(alert._groupIds)
                else ar.dismissAlert(alert.id)
              },
              status: function (text, level) { _alertDetailActionStatus(actsStatus, text, level || 'info') },
            }
            var out
            try {
              out = action.onClick(alert, api)
            } catch (err) {
              api.status((err && err.message) || 'error', 'error')
              actionBtn.disabled = false
              return
            }
            if (out && typeof out.then === 'function') {
              out.then(function (res) { _settleAlertAction(res, api, actionBtn) },
                function (err) { api.status((err && err.message) || 'error', 'error'); actionBtn.disabled = false })
            } else {
              _settleAlertAction(out, api, actionBtn)
            }
          })
          actsEl.appendChild(actionBtn)
        })

        modal.appendChild(actsEl)
      }

      // ── Footer (delete alert) ────────────────────────────────────────
      if (alert.dismissible !== false) {
        var footer = document.createElement('div')
        Object.keys(S.alertDetailFooter).forEach(function (k) { footer.style[k] = S.alertDetailFooter[k] })
        var deleteBtn = document.createElement('button')
        Object.keys(S.alertDetailDeleteBtn).forEach(function (k) { deleteBtn.style[k] = S.alertDetailDeleteBtn[k] })
        deleteBtn.textContent = t('alertDetailDelete')
        deleteBtn.addEventListener('click', function (e) {
          e.stopPropagation()
          var ar = _applyCtx && _applyCtx.get ? _applyCtx.get('dshFlashAlerts') : undefined
          // The detail modal is a snapshot, so classify the entry against the
          // live registry at click time: a still-live alert is dismissed (moves
          // to history), while a history entry is permanently removed from the
          // recorded history instead of being dismissed as if it were live.
          var inHistory = false
          if (ar && typeof ar.getHistory === 'function') {
            try { inHistory = (ar.getHistory() || []).indexOf(alert) >= 0 } catch (_) {}
          }
          if (ar) {
            if (inHistory) {
              if (typeof ar.removeHistory === 'function') {
                try { _deleteHistoryEntry(ar, alert) } catch (_) {}
              }
            } else if (alert._groupIds && alert._groupIds.length > 1) {
              ar.dismissMany(alert._groupIds)
            } else {
              ar.dismissAlert(alert.id)
            }
          }
          // If the open alert-list sheet holds this entry, drop its row with the
          // same fade/collapse (+ count re-sync) as the list's own buttons, so
          // deleting from the detail modal never strands a ghost row.
          if (_alertListEl) _removeOpenAlertListRow(alert.id, ar)
          _hideAlertDetail()
        })
        footer.appendChild(deleteBtn)
        modal.appendChild(footer)
      }

      // ── Assemble ─────────────────────────────────────────────────────
      mask.appendChild(modal)

      // Close on mask click (outside modal)
      mask.addEventListener('click', function (e) {
        if (e.target === mask) _hideAlertDetail()
      })

      // Close on Escape
      _alertDetailOutsideHandler = function (e) {
        if (e.key === 'Escape') _hideAlertDetail()
      }
      document.addEventListener('keydown', _alertDetailOutsideHandler)

      document.body.appendChild(mask)
      _alertDetailEl = mask

      // Focus the close button for keyboard accessibility
      try { closeBtn.focus() } catch (_) {}
    }

    // ── Active alert list view ─────────────────────────────────────────────
    // Builds the "当前告警" sheet: a scrollable list of every active alert,
    // each row a one-line preview that opens its own detail modal when clicked.
    // The sheet is rebuilt from `alertRegistry.getAlerts()` on every open, so
    // it is never stale — and the registry is a live provider store, so an
    // alert arriving while the sheet is open is simply not shown until reopen
    // (matching the detail modal, which is likewise a snapshot).
    function _showAlertList(alertRegistry, quickControl) {
      _hideAlertList(quickControl)

      // The list renders inside the always-present `#dsh-flash-alertlist-mount`
      // node, exactly like the patch editor. That node lives in the panel root,
      // so a closed panel takes it out of the live document; a re-opened panel
      // renders a FRESH node. Re-resolve the live mount now and back out when it
      // is gone — `_hideAlertList` above already cleared a detached stale ref.
      var host = document.getElementById('dsh-flash-alertlist-mount')
      if (!host || !document.body.contains(host)) {
        _alertListEl = null
        return
      }
      _alertListEl = host

      // Active + history shown as one flat list — active on top, history below.
      // Collected before the header so the header can carry the running count.
      var alerts = []
      if (alertRegistry && typeof alertRegistry.getAlerts === 'function') {
        try { alerts = alertRegistry.getAlerts() || [] } catch (_) {}
      }
      var history = []
      if (alertRegistry && typeof alertRegistry.getHistory === 'function') {
        try { history = alertRegistry.getHistory() || [] } catch (_) {}
      }
      var allRows = []
      alerts.forEach(function (a) { allRows.push({ live: true, alert: a }) })
      history.forEach(function (h) { allRows.push({ live: false, alert: h }) })

      // ── Header (compact) ──────────────────────────────────────────────
      var head = document.createElement('div')
      Object.keys(S.alertListHead).forEach(function (k) { head.style[k] = S.alertListHead[k] })

      var iconSpan = document.createElement('span')
      Object.keys(S.alertListHeadIcon).forEach(function (k) { iconSpan.style[k] = S.alertListHeadIcon[k] })
      iconSpan.textContent = '☰'
      head.appendChild(iconSpan)

      var titleSpan = document.createElement('span')
      Object.keys(S.alertListHeadTitle).forEach(function (k) { titleSpan.style[k] = S.alertListHeadTitle[k] })
      titleSpan.textContent = t('alertListTitle')
      head.appendChild(titleSpan)

      // Row count lives in the header now, right-aligned before the close
      // button — the single "共 N 条" line instead of a separate body meta.
      var countSpan = document.createElement('span')
      Object.keys(S.alertListHeadCount).forEach(function (k) { countSpan.style[k] = S.alertListHeadCount[k] })
      countSpan.textContent = t('alertListCount').replace('{n}', String(allRows.length))
      head.appendChild(countSpan)
      // Live ref for per-row deletes so they can re-sync the count without a
      // full rebuild (which would reset the list's scroll position).
      _alertListCountEl = countSpan

      // "清除告警历史" — drop every recorded history entry. Only offered when
      // there is something to clear. Rebuilds the sheet afterwards so the
      // (now empty) history section disappears and the header count re-syncs.
      if (history.length > 0) {
        var clearHistBtn = document.createElement('button')
        Object.keys(S.alertListHeadClear).forEach(function (k) { clearHistBtn.style[k] = S.alertListHeadClear[k] })
        clearHistBtn.textContent = t('alertListClearHistory')
        clearHistBtn.title = t('alertListClearHistory')
        clearHistBtn.setAttribute('data-dsh-flash-focus', '')
        clearHistBtn.addEventListener('mouseenter', function () {
          Object.keys(S.alertListHeadClearHover).forEach(function (k) { clearHistBtn.style[k] = S.alertListHeadClearHover[k] })
        })
        clearHistBtn.addEventListener('mouseleave', function () {
          Object.keys(S.alertListHeadClear).forEach(function (k) { clearHistBtn.style[k] = S.alertListHeadClear[k] })
        })
        clearHistBtn.addEventListener('click', function (e) {
          e.stopPropagation()
          if (alertRegistry && typeof alertRegistry.clearHistory === 'function') {
            try { alertRegistry.clearHistory() } catch (_) {}
          }
          _showAlertList(alertRegistry, quickControl)
        })
        head.appendChild(clearHistBtn)
      }

      var closeBtn = document.createElement('button')
      closeBtn.setAttribute('data-dsh-flash-focus', '')
      Object.keys(S.alertListHeadClose).forEach(function (k) { closeBtn.style[k] = S.alertListHeadClose[k] })
      closeBtn.textContent = '✕'
      closeBtn.addEventListener('click', function (e) {
        e.stopPropagation()
        _hideAlertList(quickControl)
      })
      head.appendChild(closeBtn)

      host.appendChild(head)

      // Inject the keyframed border once (keyframes can't live on an inline style).
      // A rotating conic-gradient, masked down to a thin ring, sweeps a bright
      // light around live rows. Colors come from the state aliases with hex
      // fallbacks; reduced-motion turns the sweep into a static outline.
      ;(function () {
        var id = 'dsh-flash-alert-list-glow'
        if (document.getElementById(id)) return
        var s = document.createElement('style')
        s.id = id
        s.textContent =
          '@property --dsh-flash-flow-angle{syntax:\'<angle>\';inherits:false;initial-value:0deg}' +
          '@keyframes dsh-flash-alert-flow{to{--dsh-flash-flow-angle:360deg}}' +
          '.dsh-flash-alert-row-live{position:relative;isolation:isolate}' +
          '.dsh-flash-alert-row-live::after{' +
            'content:\'\';position:absolute;inset:-1px;border-radius:inherit;padding:1.5px;' +
            'background:conic-gradient(from var(--dsh-flash-flow-angle),' +
              'rgba(65,118,230,0) 0deg,rgba(65,118,230,0) 110deg,#4176e6 160deg,#22d3ee 205deg,rgba(65,118,230,0) 255deg,rgba(65,118,230,0) 360deg) border-box;' +
            '-webkit-mask:linear-gradient(#fff 0 0) content-box,linear-gradient(#fff 0 0);' +
            '-webkit-mask-composite:xor;mask-composite:exclude;' +
            'animation:dsh-flash-alert-flow 2.6s linear infinite;' +
            'pointer-events:none;z-index:1;' +
          '}' +
          '@media (prefers-reduced-motion:reduce){.dsh-flash-alert-row-live::after{animation:none;opacity:.5}}' +
          // Row removal: opacity+scale fade-out that also collapses the card's
          // height to zero so the rows below glide up instead of snapping. The
          // JS fixes the live height before adding .removing so the collapse is
          // smooth regardless of how tall the row is.
          '@keyframes dsh-flash-alert-collapse{from{opacity:1;transform:scale(1)}45%{opacity:0;transform:scale(.97)}to{opacity:0;transform:scale(.97);height:0;padding-top:0;padding-bottom:0;margin-top:0;margin-bottom:0}}' +
          '.dsh-flash-alert-row-removing{pointer-events:none;overflow:hidden;animation:dsh-flash-alert-collapse 0.3s ease forwards}' +
          '@media (prefers-reduced-motion:reduce){.dsh-flash-alert-row-removing{animation-duration:0.01s}}'
        document.head.appendChild(s)
      })()

      // ── Body ──────────────────────────────────────────────────────────
      var body = document.createElement('div')
      Object.keys(S.alertListBody).forEach(function (k) { body.style[k] = S.alertListBody[k] })

      if (allRows.length === 0) {
        var empty = document.createElement('div')
        Object.keys(S.alertListEmpty).forEach(function (k) { empty.style[k] = S.alertListEmpty[k] })
        empty.textContent = t('alertListEmpty')
        body.appendChild(empty)
      } else {
        allRows.forEach(function (item) {
          var live = item.live
          var alert = item.alert
          var sev = alert.severity || 'info'
          var row = document.createElement('div')
          Object.keys(S.alertListRow).forEach(function (k) { row.style[k] = S.alertListRow[k] })
          row.setAttribute('data-dsh-flash-alert-row', alert.id || '')
          // Severity as a background tint on the whole card — identical to the
          // active-alert cards above the workbench content (the in-panel alert
          // bar's `alertItem`): the severity colour surfaces as a soft bg fill
          // rather than a coloured left edge.
          var sevBg =
            sev === 'critical' ? S.alertSeverityCritical
            : sev === 'error' ? S.alertSeverityError
            : sev === 'warning' ? S.alertSeverityWarning
            : S.alertSeverityInfo
          Object.keys(sevBg).forEach(function (k) { row.style[k] = sevBg[k] })

          // Every row — live or history — renders as the same two-column card:
          // a fixed left column stacks the icon (top-left) directly above that
          // row's action button (bottom-left), and the alert text fills the
          // right column. For a live row the button is the same dismiss control
          // as the active-alert cards above the workbench content — closing it
          // clears this alert (or its whole merged group) and moves it to
          // history. History rows instead carry a per-entry delete button that
          // drops just THAT entry from the recorded history (by its
          // newest-first index, so duplicate ids pick out the exact row),
          // leaving active alerts and the rest of the history untouched; the
          // sheet is rebuilt in place so the row disappears immediately.
          var actionBtn = null
          var leftCol = document.createElement('div')
          Object.keys(S.alertListRowLeft).forEach(function (k) { leftCol.style[k] = S.alertListRowLeft[k] })
          row.appendChild(leftCol)
          if (live) {
            // Live rows stand out with a flowing luminous border.
            row.classList.add('dsh-flash-alert-row-live')
            if (alert.dismissible !== false) {
              actionBtn = document.createElement('button')
              Object.keys(S.alertDismissBtn).forEach(function (k) { actionBtn.style[k] = S.alertDismissBtn[k] })
              actionBtn.textContent = '×'
              actionBtn.title = t('alertDetailDelete')
              actionBtn.addEventListener('click', function (e) {
                e.stopPropagation()
                if (alert._groupIds && alert._groupIds.length > 1) alertRegistry.dismissMany(alert._groupIds)
                else alertRegistry.dismissAlert(alert.id)
              })
            }
          } else {
            actionBtn = document.createElement('button')
            Object.keys(S.alertDismissBtn).forEach(function (k) { actionBtn.style[k] = S.alertDismissBtn[k] })
            actionBtn.textContent = '×'
            actionBtn.title = t('alertListDeleteHistory')
            actionBtn.addEventListener('click', function (e) {
              e.stopPropagation()
              // The entry is located by object identity at click time, so the
              // delete is exact even for duplicated ids and stays correct as
              // earlier rows are removed (a captured index would drift).
              try { _deleteHistoryEntry(alertRegistry, alert) } catch (_) {}
              // Drop just this row with a fade/collapse — the list is NOT
              // rebuilt, so the scroll position and focus are preserved and the
              // user never gets thrown back to the top of the list.
              _removeAlertListRow(row, alertRegistry)
            })
          }

          var icon = document.createElement('span')
          Object.keys(S.alertListRowIcon).forEach(function (k) { icon.style[k] = S.alertListRowIcon[k] })
          icon.textContent = alert.icon || SEV_ICONS[sev] || '⚡'
          leftCol.appendChild(icon)
          if (actionBtn) leftCol.appendChild(actionBtn)

          var text = document.createElement('div')
          Object.keys(S.alertListRowText).forEach(function (k) { text.style[k] = S.alertListRowText[k] })

          var title = document.createElement('div')
          Object.keys(S.alertListRowTitle).forEach(function (k) { title.style[k] = S.alertListRowTitle[k] })
          title.textContent = _resolveAlertText(alert.title)
          text.appendChild(title)

          var msg = _resolveAlertText(alert.message)
          if (msg) {
            var msgDiv = document.createElement('div')
            Object.keys(S.alertListRowMsg).forEach(function (k) { msgDiv.style[k] = S.alertListRowMsg[k] })
            msgDiv.textContent = msg
            text.appendChild(msgDiv)
          }

          // A history row carries its end-state meta (reason · time · provider).
          if (!live) {
            var metaDiv = document.createElement('div')
            Object.keys(S.alertListHistoryRowMeta).forEach(function (k) { metaDiv.style[k] = S.alertListHistoryRowMeta[k] })
            var reason = alert.endedBy === 'dismissed' ? t('alertListDismissed') : t('alertListResolved')
            var who = alert._providerId ? _providerLabel(alert) : ''
            metaDiv.textContent = reason + ' · ' + _formatTimestamp(alert.endedAt) +
              (who ? ' · ' + who : '')
            text.appendChild(metaDiv)
          }

          row.appendChild(text)

          // Every row — active or history — opens that alert's full detail
          // modal, mirroring the dropdown's always-open-on-click behaviour.
          row.addEventListener('click', function (e) {
            e.stopPropagation()
            _showAlertDetail(alert)
          })

          body.appendChild(row)
        })
      }

      host.appendChild(body)

      // While the list is open, temporarily turn the quick-control "close on
      // blur" setting OFF (as the patch editor does) so an outside click does
      // not unmount the whole list with the panel. Remember the previous value
      // so _hideAlertList can restore it.
      var _alReg = quickControl
      _alertListPrevCloseOnBlur = readCloseOnBlur()
      if (_alertListPrevCloseOnBlur) writeCloseOnBlur(false, _alReg)

      _alertListOutsideHandler = function (e) {
        if (e.key === 'Escape') _hideAlertList(quickControl)
      }
      document.addEventListener('keydown', _alertListOutsideHandler)

      host.style.display = 'flex'
      try { closeBtn.focus() } catch (_) {}
    }

    // Locate a history entry by object identity at click time and drop it.
    // Using object identity (not a captured index) keeps the delete exact even
    // for duplicated ids and stays correct as earlier rows are removed — a
    // captured index would drift under the incremental (no-rebuild) deletion.
    function _deleteHistoryEntry(registry, alertObj) {
      if (!registry || typeof registry.removeHistory !== 'function') return false
      var list = []
      try {
        list = (typeof registry.getHistory === 'function')
          ? (registry.getHistory() || [])
          : []
      } catch (_) {}
      var idx = list.indexOf(alertObj)
      if (idx < 0) {
        try {
          idx = list.findIndex(function (e) { return e && e.id === alertObj.id })
        } catch (_) {}
      }
      return registry.removeHistory(alertObj.id, idx) !== false
    }

    // Play a fade+collapse on a just-deleted history row, then drop it from
    // the DOM and re-sync the header count. The list keeps its scroll position
    // because nothing else in the sheet is rebuilt or re-focused.
    function _removeAlertListRow(row, alertRegistry) {
      if (!row || !row.parentNode) return
      // Fix the card's current height so the CSS height:0 collapse is smooth
      // no matter how tall this particular row is.
      var h = row.offsetHeight
      row.style.height = (h > 0 ? h + 'px' : 'auto')
      row.style.boxSizing = 'border-box'
      row.classList.add('dsh-flash-alert-row-removing')

      function done() {
        if (row.parentNode) row.parentNode.removeChild(row)
        // Re-sync the running count (active + history) now the row is gone.
        var count = 0
        if (alertRegistry) {
          try { count += (alertRegistry.getAlerts() || []).length } catch (_) {}
          try { count += (alertRegistry.getHistory() || []).length } catch (_) {}
        }
        if (_alertListCountEl) {
          _alertListCountEl.textContent = t('alertListCount').replace('{n}', String(count))
        }
      }
      // animationend is authoritative; the timeout is a safety net so a reduced-
      // motion environment (0.01s animation) can never leave the row stranded.
      var timer = setTimeout(done, 400)
      row.addEventListener('animationend', function onEnd(ev) {
        if (ev.animationName !== 'dsh-flash-alert-collapse') return
        row.removeEventListener('animationend', onEnd)
        clearTimeout(timer)
        done()
      }, false)
    }

    // Delete entry only — the caller has already mutated the registry. Locate
    // the matching row in the OPEN alert-list sheet (a DOM entirely separate
    // from the detail modal) and animate it out with the same collapse used by
    // the list's own buttons, so deleting from the detail modal never leaves a
    // ghost row stranded in the sheet behind it.
    function _removeOpenAlertListRow(alertId, alertRegistry) {
      if (!_alertListEl || alertId === undefined || alertId === null) return
      var rows
      try { rows = _alertListEl.querySelectorAll('[data-dsh-flash-alert-row]') } catch (_) { return }
      for (var i = 0; i < rows.length; i++) {
        if (rows[i].getAttribute('data-dsh-flash-alert-row') === String(alertId)) {
          _removeAlertListRow(rows[i], alertRegistry)
          return
        }
      }
      // No matching row in the open sheet — nothing to animate. The registry
      // mutation already took effect for the sheet's next open.
    }

    function _hideAlertList(quickControl) {
      if (_alertListOutsideHandler) {
        document.removeEventListener('keydown', _alertListOutsideHandler)
        _alertListOutsideHandler = null
      }
      // Clear the mount back to inert and hide it. The mount itself stays in
      // the panel tree (it is rendered unconditionally), so we never remove it.
      if (_alertListEl) {
        _alertListEl.textContent = ''
        _alertListEl.style.display = 'none'
      }
      _alertListEl = null
      _alertListCountEl = null
      // The panel itself closing never fires the list's own close (React
      // unmounts the whole root), so restore the remembered close-on-blur here
      // too — callers re-open cleanly from the user's real setting.
      if (_alertListPrevCloseOnBlur) {
        writeCloseOnBlur(true, quickControl)
        _alertListPrevCloseOnBlur = null
      }
    }

    var _alertDisplayActive = { toast: false, dropdown: false }
    var _alertDisplayRegistry = null

    function _startAlertDisplayMode(mode) {
      if (!_alertDisplayRegistry || _alertDisplayActive[mode]) return
      _alertDisplayActive[mode] = true
      switch (mode) {
        case 'toast': _startToastMode(_alertDisplayRegistry); break
        case 'dropdown': _startDropdownMode(_alertDisplayRegistry); break
      }
    }

    function _stopAlertDisplayMode(mode) {
      if (!_alertDisplayActive[mode]) return
      _alertDisplayActive[mode] = false
      switch (mode) {
        case 'toast': _stopToastMode(); break
        case 'dropdown': _stopDropdownMode(); break
      }
    }

    function _initAlertDisplayModes(alertRegistry) {
      _alertDisplayRegistry = alertRegistry
      // Dropdown is always on — start unconditionally
      _startAlertDisplayMode('dropdown')
      if (_getAlertDisplayMode('toast')) {
        _startAlertDisplayMode('toast')
      }
    }

    function _destroyAlertDisplayModes() {
      var modes = ['toast', 'dropdown']
      for (var i = 0; i < modes.length; i++) {
        _stopAlertDisplayMode(modes[i])
      }
      _alertDisplayRegistry = null
      _hideAlertDetail()
    }

//#endregion ───────────────────────────────────────────────────────────────────
    // ═══════════════════════════════════════════════════════════════════════
//#region SwitchRenderers ──────────────────────────────────────────────────────

    // Safe wrappers for switch getValue()/options() — these are called during
    // React render, so any throw would crash the entire dock-base WorkbenchRoot
    // (which has no error boundary).  We wrap them to return safe fallbacks.
    function safeGetValue(sw, fallback) {
      try { return sw.getValue() } catch (e) {
        console.warn('[dsh-flash] switch getValue() threw:', sw.id, e)
        return fallback
      }
    }
    function safeGetOptions(sw) {
      try {
        return typeof sw.options === 'function' ? sw.options() : (sw.options || [])
      } catch (e) {
        console.warn('[dsh-flash] switch options() threw:', sw.id, e)
        return []
      }
    }

    /** Group display-ordered units into ROWS for the compact panel: two consecutive toggle-only
     *  units share a row, everything else keeps a row of its own.
     *
     *  CONSECUTIVE, not bucketed: the panel's full view already sorts an untouched group's toggles
     *  first, so pairing in display order reproduces that look without reordering anything — and a
     *  group the user HAS reordered keeps exactly their order, with its neighbours paired. Taking
     *  the toggles out of the list and pairing them separately would quietly undo that order in
     *  compact mode, which is the one thing the reorder feature exists to prevent.
     *
     *  `isGridToggle` is the existing predicate for "a toggle-only item" (`type === 'toggle'` with
     *  no cluster members), so a cluster headed by a toggle never pairs: it is a block, not a row.
     */
    function _pairToggleUnits(units) {
      var rows = []
      var i = 0
      while (i < units.length) {
        var u = units[i]
        var v = units[i + 1]
        if (isGridToggle(u) && v && isGridToggle(v)) {
          rows.push([u, v])
          i += 2
        } else {
          rows.push([u])
          i += 1
        }
      }
      return rows
    }

    /** The label column of a row: the ICON, then the text.
     *
     *  `minimal` is the compact panel — the icon stays, and every piece of text goes (`label`,
     *  `subtitle`, and the `ⓘ` tooltip that carries a longer description). Stated ONCE because
     *  six renderers draw this column, and "which text survives compact mode" has to have one
     *  answer: a rule re-implemented per renderer is how a panel ends up half-compact.
     *
     *  The ICON is not decoration here — with the text gone it is the only thing naming the row,
     *  which is why a switch without one still draws its (empty) column rather than collapsing
     *  the layout, so every row's control starts at the same place. */
    function _switchLabelColumn(sw, labelStyle, minimal, subtitleText, tooltipText, showBadge) {
      // In compact mode a few rows are better off WITHOUT their glyph, because the control beside
      // it already spells the row out and the icon column is width the control could be using.
      // `dsh-flash:language` is the case that prompted it: a `buttongroup` reading 中文 / English
      // needs no globe to be understood. Kept as a list rather than a rule about `buttongroup`s,
      // because the same argument would strip the theme and skin selects, and those DO benefit
      // from a glyph at a glance.
      const iconEl = (sw.icon && !(minimal && COMPACT_ICONLESS_ROWS.indexOf(sw.id) !== -1))
        ? _switchIcon(sw.icon, S.switchIcon)
        : null
      // Compact mode has no label text, so the icon is the row's whole face — it is drawn LARGER
      // so its height tracks the toggle control it sits beside (the control is ~20px tall; the
      // 12px glyph next to it reads as a stub). The full panel keeps the demure 12px glyph.
      const minimalIconEl = (minimal && iconEl)
        ? _switchIcon(sw.icon, { ...S.switchIcon, width: MINIMAL_ICON_SIZE + 'px', fontSize: MINIMAL_ICON_SIZE + 'px' }, MINIMAL_ICON_SIZE)
        : null
      if (minimal) {
        // With the text gone the icon is the row's only name, so the name follows the pointer:
        // `title` on the COLUMN rather than on the glyph, so it is reachable without aiming at an
        // 18px box. This is the whole reason that column is built in one place — an icon-only row
        // that cannot say what it is, is a puzzle.
        const name = typeof sw.label === 'function' ? sw.label() : sw.label
        // The icon's tooltip is the row's NAME first (as before), then the description the FULL
        // panel would have printed on the same row or in its hover — `subtitle` (the secondary
        // line: a URL, a path, a monitor's status) and `tooltip` (the ⓘ hover text). Compact mode
        // drops that text from the strip, so without it an icon-only row would say only its short
        // name; the tooltip is where the original description is reachable from a 12px glyph.
        const sub = sw.subtitle
          ? (typeof sw.subtitle === 'function' ? sw.subtitle() : sw.subtitle)
          : null
        const tip = sw.tooltip
          ? (typeof sw.tooltip === 'function' ? sw.tooltip() : sw.tooltip)
          : null
        const desc = [name, sub, tip].filter(Boolean).join(' — ')
        return h('span', {
          // `flex: none`, NOT the `flex: 1` the column carries elsewhere. A column holding one
          // glyph has nothing to grow or shrink, and `flex: 1 1 0%` makes it shrink to ZERO in a
          // tight row — at which point the glyph, which cannot shrink, spills out of it.
          // MEASURED in a compact row at 140px before this: the column was 0px wide, the 12px icon
          // drew from 4..16, the dropdown began at 12, and they overlapped by 4px. With
          // `flex: none` the column IS the glyph (4..16), the dropdown starts at 24, and the 8px
          // gap survives by shrinking the dropdown to 112px instead.
          style: { ...labelStyle, flex: 'none' },
          ...(desc ? { title: desc } : {}),
        }, minimalIconEl)
      }
      // `minWidth` keeps the glyph inside its own column in the full panel too: the column
      // shrinks before the control does, and below 12px the icon would spill onto it. 18px is the
      // glyph plus the column's own 6px gap, so the icon is never the thing that gives way.
      return h('span', { style: { ...labelStyle, minWidth: '18px' } },
        iconEl,
        h('div', {
          style: { display: 'flex', flexDirection: 'column', minWidth: 0 },
          ...(tooltipText ? { title: tooltipText } : {}),
        },
          h('span', { style: { display: 'flex', alignItems: 'center', gap: '4px', minWidth: 0 } },
            h('span', {
              style: S.switchLabelText,
              title: (typeof sw.label === 'function' ? sw.label() : sw.label) || undefined,
            }, typeof sw.label === 'function' ? sw.label() : sw.label),
            // The badge and the hover text are NOT the same decision: `select` shows ⓘ for its
            // `tooltip`, while `number` shows it for `hint` (a range like `10–200`) and uses
            // `tooltip` only as the title. Defaulting to the tooltip keeps the select call sites
            // unchanged, and an explicit flag is what keeps the number row as it was.
            (showBadge === undefined ? !!tooltipText : !!showBadge)
              ? h('span', { style: S.infoIcon }, 'ⓘ') : null,
          ),
          subtitleText ? h('span', { style: S.switchSubtitle }, subtitleText) : null,
        ),
      )
    }

    /** Rows whose CONTROL already names itself in compact mode — see `_switchLabelColumn`. */
    var COMPACT_ICONLESS_ROWS = ['dsh-flash:language']
    // Icon glyph size in compact mode. The toggle control beside it is ~20px tall, so the 12px
    // full-panel glyph reads as a stub next to it; 18px tracks the control's height while leaving
    // the 1.4-unit stroke legible. Only the icon-only compact column boosts it.
    var MINIMAL_ICON_SIZE = 18

    function renderToggleSwitch(sw, compact, minimal) {
      const on = !!safeGetValue(sw, false)
      const rowStyle = compact ? S.compactToggleRow : S.switchRow
      const labelStyle = compact ? S.compactToggleLabel : S.switchLabel
      // If the switch provides a `subtitle` (string or function), show it
      // as a secondary line below the label.
      const subtitleText = sw.subtitle
        ? (typeof sw.subtitle === 'function' ? sw.subtitle() : sw.subtitle)
        : null
      // `subtitleBlock` lifts the subtitle out of the label column and onto
      // its own full-width line below the row — same as select switches.
      const subtitleBlock = !minimal && !!sw.subtitleBlock && !!subtitleText
      // Config button: shown before the toggle when the switch is ON and
      // provides a `config` callback (used by the companion monitor toggles).
      const configBtn = (on && typeof sw.config === 'function')
        ? h('button', {
            type: 'button',
            // Compact mode lifts the ⚙ glyph to the strip's 18px icon baseline (the label
            // column already runs MINIMAL_ICON_SIZE there), so a config entry does not read
            // one step smaller than the row it sits in. Same key set as S.monitorConfigBtn —
            // only `fontSize` differs — so no mode change can diff a stray key off the button.
            style: minimal ? Object.assign({}, S.monitorConfigBtn, { fontSize: '18px' }) : S.monitorConfigBtn,
            title: t('monitorConfig'),
            onClick: (e) => { e.stopPropagation(); sw.config() },
          }, '⚙')
        : null
      const labelEl = _switchLabelColumn(sw, labelStyle, minimal,
        (!subtitleBlock && subtitleText) ? subtitleText : null, null)
      const toggleEl = h('div', {
        style: on ? S.toggleOn : S.toggle,
        role: 'switch',
        'aria-checked': String(on),
        'data-dsh-flash-focus': '',
        tabIndex: 0,
        onClick: () => {
          const oldDisplay = on ? t('on') : t('off')
          const newDisplay = on ? t('off') : t('on')
          sw.setValue(!on)
          sw._notifyChange(oldDisplay, newDisplay)
        },
        onKeyDown: (e) => {
          if (e.key === ' ' || e.key === 'Enter') {
            e.preventDefault()
            const oldDisplay = on ? t('on') : t('off')
            const newDisplay = on ? t('off') : t('on')
            sw.setValue(!on)
            sw._notifyChange(oldDisplay, newDisplay)
          }
        },
      },
        h('div', { style: on ? S.toggleThumbOn : S.toggleThumb })
      )
      if (!subtitleBlock) {
        return h('div', { style: rowStyle, key: sw.id, 'data-switch-id': sw.id }, labelEl, configBtn, toggleEl)
      }
      return h('div', { key: sw.id, 'data-switch-id': sw.id },
        h('div', { style: rowStyle }, labelEl, configBtn, toggleEl),
        h('div', { style: S.switchSubtitleBlock }, subtitleText),
      )
    }

    function renderSliderSwitch(sw, minimal) {
      const val = Number(safeGetValue(sw, 0)) || 0
      const min = sw.min ?? 0
      const max = sw.max ?? 100
      const step = sw.step ?? 1
      const pct = max > min ? Math.round(((val - min) / (max - min)) * 100) : 0
      // If the switch provides a `subtitle` (string or function), show it
      // as a secondary line below the label — same as toggle/select.
      const subtitleText = sw.subtitle
        ? (typeof sw.subtitle === 'function' ? sw.subtitle() : sw.subtitle)
        : null
      return h('div', { style: minimal ? S.compactRow : S.switchRow, key: sw.id, 'data-switch-id': sw.id },
        _switchLabelColumn(sw, S.switchLabel, minimal, subtitleText || null, null),
        h('div', { style: minimal ? S.compactSliderRow : S.sliderRow },
          h('span', { style: S.value }, sw.formatLabel ? sw.formatLabel(val) : (pct + '%')),
          h('input', {
            type: 'range',
            min, max, step,
            value: val,
            style: S.slider,
            'data-dsh-flash-focus': '',
            onChange: (e) => {
              const newVal = Number(e.target.value)
              const oldDisplay = sw.formatLabel ? sw.formatLabel(val) : (val + '%')
              const newDisplay = sw.formatLabel ? sw.formatLabel(newVal) : (newVal + '%')
              sw.setValue(newVal)
              sw._notifyChange(oldDisplay, newDisplay)
            },
          }),
        ),
      )
    }

    // Inject a style rule to hide the native spin buttons on number inputs
    // in WebKit browsers (Chrome/Safari). Firefox uses MozAppearance above.
    ;(function () {
      var id = 'dsh-flash-number-input-style'
      if (document.getElementById(id)) return
      var s = document.createElement('style')
      s.id = id
      s.textContent = '.dsh-flash-number-input::-webkit-inner-spin-button,.dsh-flash-number-input::-webkit-outer-spin-button{-webkit-appearance:none;margin:0}'
      document.head.appendChild(s)
    })()
    // The compact panel hides its scrollbar. `scrollbar-width: none` covers Chrome 121+ and
    // Firefox, but WebKit ignores it and would draw a full-width bar in a 176px panel — the one
    // piece of chrome this mode is defined by not having. Scrolling itself stays: the wheel works,
    // and the alternative (clipping the overflow) would make rows unreachable.
    ;(function () {
      var id = 'dsh-flash-compact-scroll-style'
      if (document.getElementById(id)) return
      var s = document.createElement('style')
      s.id = id
      s.textContent = '.dsh-flash-compact-scroll::-webkit-scrollbar{width:0;height:0;display:none}'
      document.head.appendChild(s)
    })()

    function renderNumberSwitch(sw, minimal) {
      const val = Number(safeGetValue(sw, 0)) || 0
      const min = sw.min ?? 0
      const max = sw.max ?? 9999
      const step = sw.step ?? 1
      const hint = sw.hint ? (typeof sw.hint === 'function' ? sw.hint() : sw.hint) : null
      // If the switch provides a `subtitle` (string or function), show it
      // as a secondary line below the label — same as toggle/select.
      const subtitleText = sw.subtitle
        ? (typeof sw.subtitle === 'function' ? sw.subtitle() : sw.subtitle)
        : null
      // If the switch provides a `tooltip` (string or function), show an ℹ️ icon
      // with a native browser tooltip on hover — same as select switches. The
      // number switch's value is a bare digit, so the description is better
      // surfaced as hover text than as a single-line ellipsized subtitle (the
      // inline subtitle shares the row with the input and truncates the point).
      const tooltipText = sw.tooltip
        ? (typeof sw.tooltip === 'function' ? sw.tooltip() : sw.tooltip)
        : null
      return h('div', { style: minimal ? S.compactRow : S.switchRow, key: sw.id, 'data-switch-id': sw.id },
        // `!!hint` — the number row's ⓘ marks the RANGE, exactly as it did before this column
        // was shared, and `tooltipText` stays its hover text.
        _switchLabelColumn(sw, S.switchLabel, minimal, subtitleText || null, tooltipText || null, !!hint),
        h('div', { style: minimal ? S.compactNumberRow : S.numberRow },
          h('input', {
            type: 'number',
            min, max, step,
            value: val,
            className: 'dsh-flash-number-input',
            style: S.numberInput,
            'data-dsh-flash-focus': '',
            onChange: (e) => {
              let newVal = Number(e.target.value)
              // Clamp to min/max
              if (newVal < min) newVal = min
              if (newVal > max) newVal = max
              const oldDisplay = sw.formatLabel ? sw.formatLabel(val) : String(val)
              const newDisplay = sw.formatLabel ? sw.formatLabel(newVal) : String(newVal)
              sw.setValue(newVal)
              sw._notifyChange(oldDisplay, newDisplay)
            },
            // Also commit on blur in case the user typed a value without
            // pressing Enter (some browsers don't fire onChange until blur).
            onBlur: (e) => {
              let newVal = Number(e.target.value)
              if (isNaN(newVal)) newVal = min
              if (newVal < min) newVal = min
              if (newVal > max) newVal = max
              // Write the clamped value back so the input shows the real state
              if (newVal !== Number(e.target.value)) {
                e.target.value = newVal
              }
              if (newVal !== val) {
                const oldDisplay = sw.formatLabel ? sw.formatLabel(val) : String(val)
                const newDisplay = sw.formatLabel ? sw.formatLabel(newVal) : String(newVal)
                sw.setValue(newVal)
                sw._notifyChange(oldDisplay, newDisplay)
              }
            },
          }),
          hint ? h('span', { style: S.numberHint }, hint) : null,
        ),
      )
    }

    /** The CONTROL half of a `select` switch — the dropdown itself, plus the ONE
     *  place that resolves the old/new display strings and hands the change to
     *  `setValue` + `_notifyChange`. Extracted from `renderSelectSwitch` so a
     *  member of an INLINE cluster can be drawn without its label column (see
     *  `renderInlineCluster`): the change path below is subtle enough (the
     *  `custom` prompts revert through `setValue` itself) that a second copy of
     *  it would be a second behaviour before long.
     *
     *  `title` names the control for a row that carries several — two dropdowns
     *  in one row are otherwise indistinguishable. It reaches the button's
     *  native tooltip AND its accessible name; `undefined` keeps the default,
     *  where a lone dropdown names itself with its selected option. */
    function selectControl(sw, title) {
      const current = safeGetValue(sw, '')
      const rawOpts = safeGetOptions(sw)
      return h(DSHSelectDropdown, {
        value: current,
        options: rawOpts,
        compact: false,
        title: title,
        ariaLabel: title,
        onSelect: (newVal) => {
          // Mirrors the old native <select> onChange verbatim: resolve the old
          // and new display strings via the option plumbing, then setValue with
          // ONLY the string value and let _notifyChange record the change. For
          // any `custom` prompt switch, setValue itself owns
          // the cancel/revert via registry.notifyChange — which re-renders this
          // component and re-derives the label from the CURRENT value.
          if (current !== newVal) {
            const oldOpt = rawOpts.find((o) => optionValueFor(o) === current)
            const oldDisplay = oldOpt ? optionLabelFor(oldOpt, current) : String(current)
            const newOpt = rawOpts.find((o) => optionValueFor(o) === newVal)
            const newDisplay = newOpt ? optionLabelFor(newOpt, newVal) : newVal
            sw.setValue(newVal)
            sw._notifyChange(oldDisplay, newDisplay)
          }
        },
      })
    }

    function renderSelectSwitch(sw, minimal) {
      // If the switch provides a `subtitle` (string or function), show it as a
      // secondary line (same as toggle switches).
      const subtitleText = sw.subtitle
        ? (typeof sw.subtitle === 'function' ? sw.subtitle() : sw.subtitle)
        : null
      // If the switch provides a `tooltip` (string or function), show an ℹ️ icon
      // with a native browser tooltip on hover.
      const tooltipText = sw.tooltip
        ? (typeof sw.tooltip === 'function' ? sw.tooltip() : sw.tooltip)
        : null
      // `subtitleBlock` lifts the subtitle out of the label column and onto its
      // own full-width line below the row — see S.switchSubtitleBlock for why a
      // long value must not use the inline variant.
      const subtitleBlock = !minimal && !!sw.subtitleBlock && !!subtitleText
      const labelEl = _switchLabelColumn(sw, S.switchLabel, minimal,
        (!subtitleBlock && subtitleText) ? subtitleText : null, tooltipText || null)
      const selectEl = selectControl(sw)
      if (!subtitleBlock) {
        return h('div', { style: minimal ? S.compactRow : S.switchRow, key: sw.id, 'data-switch-id': sw.id }, labelEl, selectEl)
      }
      return h('div', { key: sw.id, 'data-switch-id': sw.id },
        h('div', { style: S.switchRow }, labelEl, selectEl),
        h('div', { style: S.switchSubtitleBlock }, subtitleText),
      )
    }

    function renderActionSwitch(sw, minimal) {
      // `hideLabel` drops the title column for an action whose button already
      // carries its own wording (`actionLabel`) — without it the same text
      // prints twice, once as a title and once on the button.
      // The definition keeps `label` regardless: that is what the changelog and
      // the panel name the entry with, so hiding it here costs no bookkeeping.
      const actionText = typeof sw.actionLabel === 'function' ? sw.actionLabel() : (sw.actionLabel || t('action'))
      // Compact mode drops the title column AND the button's own wording, so the button shows
      // the switch's icon. An icon-only button has to name itself somehow, so the text it lost
      // becomes its `title` — the same wording, on hover instead of taking a row's width.
      const labelEl = (sw.hideLabel || minimal)
        ? null
        : h('span', { style: S.switchLabel },
            sw.icon ? _switchIcon(sw.icon, S.switchIcon) : null,
            h('span', null, typeof sw.label === 'function' ? sw.label() : sw.label),
          )
      // DSH Button.module.css outline variant: hover→interactive-bg-hover,
      // active→interactive-bg-active, transparent bg at rest.
      const btnStyle = sw.hideLabel
        ? Object.assign({}, S.btnAction, { width: '100%' })
        : S.btnAction
      // An action switch may be "busy" (an async open still in flight). While
      // busy it renders faded and disabled so a rapid re-click cannot restack.
      const busy = sw.busy && sw.busy() ? true : false
      const text = (minimal && sw.icon)
        ? _switchIcon(sw.icon, S.switchIcon)
        : actionText
      return h('div', { style: minimal ? S.compactRow : S.switchRow, key: sw.id, 'data-switch-id': sw.id },
        labelEl,
        h('button', {
          style: busy ? Object.assign({}, btnStyle, { opacity: 0.55 }) : btnStyle,
          disabled: busy ? true : undefined,
          ...(minimal ? { title: actionText, 'aria-label': actionText } : {}),
          'data-dsh-flash-focus': '',
          onMouseEnter: function (e) {
            e.currentTarget.style.background = 'var(--dsw-alias-interactive-bg-hover, #2631480f)'
          },
          onMouseLeave: function (e) {
            e.currentTarget.style.background = 'transparent'
          },
          onMouseDown: function (e) {
            e.currentTarget.style.background = 'var(--dsw-alias-interactive-bg-active, #2631481a)'
          },
          onMouseUp: function (e) {
            e.currentTarget.style.background = 'var(--dsw-alias-interactive-bg-hover, #2631480f)'
          },
          onClick: function () {
            if (!busy && sw.run) sw.run()
            if (!busy) sw._notifyChange('', t('action'))
          },
        }, text),
      )
    }

    function renderButtonGroupSwitch(sw, minimal) {
      const current = safeGetValue(sw, '')
      const rawOpts = safeGetOptions(sw)
      const selectedIndex = rawOpts.findIndex((o) => o.value === current)
      const count = rawOpts.length
      // Sliding indicator: positioned absolutely inside the track (S.btnGroup /
      // S.btnGroupCompact). Width, height and transform are computed from the
      // track's padding and segment count, matching DSH SegmentedControl.module.css's
      // grid-based arithmetic. The compact track pads 3px, the full one 4px — parameterise
      // so the indicator still sits exactly over the selected segment in both modes.
      const btnPad = minimal ? 3 : 4
      const btnGap = 2
      const indicatorStyle = count > 0 && selectedIndex >= 0
        ? Object.assign({}, S.btnGroupIndicator, {
            top: btnPad + 'px',
            left: btnPad + 'px',
            height: 'calc(100% - ' + (btnPad * 2) + 'px)',
            width: 'calc((100% - ' + (btnPad * 2) + 'px - ' + btnGap + 'px * ' + (count - 1) + ') / ' + count + ')',
            transform: 'translateX(calc(' + selectedIndex + ' * (100% + ' + btnGap + 'px)))',
          })
        : null
      const groupEl = h('div', { style: minimal ? S.btnGroupCompact : S.btnGroup },
        indicatorStyle ? h('div', { style: indicatorStyle }) : null,
        rawOpts.map((opt, i) => {
          const isActive = current === opt.value
          return h('button', {
            key: String(opt.value),
            style: isActive
              ? (minimal ? S.btnActiveCompact : S.btnActive)
              : (minimal ? S.btnCompact : S.btn),
            'data-dsh-flash-focus': '',
            // Hover lifts an inactive tab's label to primary (DSH
            // SegmentedControl hover behaviour); the slide indicator handles
            // the selected state, so only the label colour moves here.
            onMouseEnter: (e) => {
              if (!isActive) e.currentTarget.style.color = 'var(--dsw-alias-label-primary, #000)'
            },
            onMouseLeave: (e) => {
              if (!isActive) e.currentTarget.style.color = 'var(--dsw-alias-label-secondary, #666)'
            },
            onClick: () => {
              if (current !== opt.value) {
                const oldOpt = rawOpts.find((o) => o.value === current)
                const oldDisplay = oldOpt ? (typeof oldOpt.label === 'function' ? oldOpt.label() : oldOpt.label) : String(current)
                const newDisplay = typeof opt.label === 'function' ? opt.label() : opt.label
                sw.setValue(opt.value)
                sw._notifyChange(oldDisplay, newDisplay)
              }
            },
          }, typeof opt.label === 'function' ? opt.label() : opt.label)
        })
      )
      const labelEl = _switchLabelColumn(sw, S.switchLabel, minimal, null, null)
      // In compact mode an ICONLESS row (语言) draws an EMPTY label column, so the
      // row's `space-between` would shove the lone control against the right edge.
      // The control is then the row's whole contents — center it. With a glyph (or
      // in the full panel) the normal two-column layout stands untouched.
      // A centered row must ALSO drop `columnGap`: the empty (0-width) label column
      // is still a flex child, so the row's 8px column-gap lands as 8px of dead space
      // on the control's left, shifting the whole button group 4px right of true
      // centre. Zeroing it makes the lone centered child genuinely centred.
      const centerGroup = minimal && COMPACT_ICONLESS_ROWS.indexOf(sw.id) !== -1
      const rowStyle = minimal
        ? (centerGroup ? Object.assign({}, S.compactRow, { justifyContent: 'center', columnGap: '0px' }) : S.compactRow)
        : (centerGroup ? { ...S.switchRow, justifyContent: 'center', columnGap: '0px' } : S.switchRow)
      return h('div', {
        style: rowStyle,
        key: sw.id, 'data-switch-id': sw.id,
      }, labelEl, groupEl)
    }

    /**
     * Read-only multi-line output block.
     *
     * Switch contract:
     *   type: 'log'
     *   getLines()     -> string[]  (required) lines rendered verbatim
     *   hideWhenEmpty  -> boolean   (optional) render nothing at all until there
     *                               is a line, instead of an empty box
     *   emptyText()    -> string    (optional) placeholder while there are no
     *                               lines; ignored when hideWhenEmpty is set
     *   getMeta()      -> string    (optional) right-aligned status in the header
     *   onClear()                   (optional) when present, shows a ✕ button
     *   clearTitle     -> string    (optional) tooltip for that button
     *
     * Exists because the changelog is single-line and expires after 30s, which is
     * the wrong shape for a multi-line diagnostic report.
     */
    function renderLogSwitch(sw, minimal) {
      // Compact mode strips text: it keeps icons and drops every wordy block (group
      // titles, tab headers, the changes log — see `renderBuiltInGroup`). A `log`
      // block is text by construction — a titled multi-line report — so it never
      // belongs in an icon-only strip. This is what hides the "missing companion
      // plugins" nag in compact mode: the report is still registered, still fills
      // its lines, still notifies; only the full panel draws it.
      if (minimal) return null
      const lines = typeof sw.getLines === 'function' ? (sw.getLines() || []) : []
      // An empty block is pure cost: before the first run it would be a titled,
      // empty box occupying panel height and pushing the controls below it down.
      if (lines.length === 0 && sw.hideWhenEmpty) return null
      const metaText = typeof sw.getMeta === 'function' ? (sw.getMeta() || '') : ''
      const emptyText = typeof sw.emptyText === 'function' ? sw.emptyText() : (sw.emptyText || '')
      const clearTitle = typeof sw.clearTitle === 'function' ? sw.clearTitle() : (sw.clearTitle || '')
      return h('div', { key: sw.id, style: S.logBlock, 'data-switch-id': sw.id },
        h('div', { style: S.logHead },
          sw.icon ? _switchIcon(sw.icon, S.switchIcon) : null,
          h('span', null, typeof sw.label === 'function' ? sw.label() : sw.label),
          // Always rendered so `marginLeft: auto` keeps the ✕ pinned right
          // even when there is no status text yet.
          h('span', { style: S.logMeta }, metaText),
          (sw.onClear && lines.length > 0)
            ? h('button', {
                style: S.logClearBtn,
                title: clearTitle,
                onClick: () => { sw.onClear() },
              }, '✕')
            : null,
        ),
        h('pre', { style: S.logBody },
          lines.length > 0 ? lines.join('\n') : emptyText
        ),
      )
    }

    function renderSwitch(sw, force, minimal) {
      // `visible` is the panel-level way to drop a switch from the UI while
      // keeping it registered (so its state, changelog entries and callers are
      // unaffected).  The panel filters before grouping for the NORMAL view —
      // this is the backstop for any other caller of renderSwitch.
      //
      // `force` is what the two editing modes pass: they are INVENTORY views, so
      // they draw a stood-down switch rather than dropping it. Without that, a
      // row whose `visible()` is false could never be arranged or hidden, and the
      // turn-rail switch proved how bad that is — it stands itself down whenever
      // the rail is unrecognised, so the two configuration pages were the only
      // places that could have shown it, and both hid it.
      if (!force && typeof sw.visible === 'function' && !sw.visible()) return null
      // Inject _notifyChange helper so switch implementations can
      // trigger a re-render after async state changes.
      // Signature: _notifyChange(oldDisplay?, newDisplay?)
      if (!sw._notifyChange) {
        sw._notifyChange = (oldDisplay, newDisplay) => { /* filled by panel on subscribe */ }
      }
      switch (sw.type) {
        // The GRID form is the caller's choice — `toggles.map((u) => renderToggleSwitch(u.members[0], true))`
        // — so this dispatch always draws the full-width row in the NORMAL panel. In the compact
        // strip though (`minimal`), a cluster flattens to plain rows drawn through this same
        // `renderSwitch`, and those rows must group their icon next to their control exactly like
        // the grid chips do — otherwise the master toggle of a cluster (e.g. system-alerts) keeps
        // the full-width `space-between` while every standalone toggle around it sits tight. Passing
        // `compact = minimal` makes ONE rule: in the strip, every toggle row is a tight pair.
        case 'toggle': return renderToggleSwitch(sw, minimal, minimal)
        case 'slider': return renderSliderSwitch(sw, minimal)
        case 'number': return renderNumberSwitch(sw, minimal)
        case 'select': return renderSelectSwitch(sw, minimal)
        case 'buttongroup': return renderButtonGroupSwitch(sw, minimal)
        case 'action': return renderActionSwitch(sw, minimal)
        case 'log': return renderLogSwitch(sw, minimal)
        default: return null
      }
    }
//#endregion ───────────────────────────────────────────────────────────────────
//#region PanelOrder ───────────────────────────────────────────────────────────
    // ── User-adjustable panel ordering ───────────────────────────────────
    //    Two levels are orderable, and both live in ONE key written by ONE
    //    writer (the same discipline as close-on-blur): the order of the groups,
    //    and the order of the switches inside each group.
    //
    //    Groups are addressed by a scope-qualified key, because the two tabs
    //    name their groups from different namespaces — and a third-party plugin
    //    may legitimately call itself "appearance":
    //      builtin:<group>   — the Workbench tab's appearance/layout/system
    //      ext:<source>      — an Extensions group (the id prefix before ':')
    //    Switch order is stored per group under the same key, in `switches`.
    //
    //    Nothing derived is stored: the DEFAULT order still comes from each
    //    switch's `order` field (registry.getSwitches() already sorts by order
    //    then id). Storage records only the user's deviations from it, so a
    //    newly installed plugin or a new built-in switch joins at the end of
    //    its group rather than at some remembered index.
    const PANEL_ORDER_KEY = 'dsh-flash:panel-order'

    /** Read + normalize the persisted order. Never throws, never returns null:
     *  a corrupt or partial value degrades to "nothing customized yet".
     *
     *  Reads the host's value once it has arrived; localStorage only until then
     *  (and as the fallback when no host settings service exists, e.g. a
     *  standalone profile without one). Both are normalized the same way, so a
     *  partially-written value from either source cannot break the panel. */
    function readPanelOrder() {
      const out = { builtin: [], ext: [], switches: {}, hidden: {} }
      const normalize = (parsed) => {
        if (!parsed || typeof parsed !== 'object') return out
        for (const scope of ['builtin', 'ext']) {
          if (Array.isArray(parsed[scope])) {
            out[scope] = parsed[scope].filter((k) => typeof k === 'string')
          }
        }
        // `switches` (order) and `hidden` (visibility) share their addressing
        // exactly — scope-qualified group key → array of unit keys — so they are
        // normalized by the same loop. They stay separate fields because they are
        // separate user intents: resetting one must not disturb the other.
        for (const field of ['switches', 'hidden']) {
          if (parsed[field] && typeof parsed[field] === 'object') {
            for (const key of Object.keys(parsed[field])) {
              const ids = parsed[field][key]
              if (Array.isArray(ids)) out[field][key] = ids.filter((id) => typeof id === 'string')
            }
          }
        }
        return out
      }
      if (_hostPrefs && _hostPrefs.panelOrder) return normalize(_hostPrefs.panelOrder)
      try {
        return normalize(JSON.parse(localStorage.getItem(PANEL_ORDER_KEY) || 'null'))
      } catch (_) {}
      return out
    }

    /** The ONLY writers of the order — set and clear, declared side by side.
     *  Both go through the preference bridge (memory + cache + host), so the
     *  order survives a different browser, not just a reload. */
    function writePanelOrder(next) {
      savePrefs(_prefCtx, { panelOrder: next }, () => {
        try { localStorage.setItem(PANEL_ORDER_KEY, JSON.stringify(next)) } catch (_) {}
      })
    }
    /**
     * Clear saved ordering — for ONE tab, or for everything.
     *
     * `scope` is a TAB ID ('workbench' | 'extensions'), not a storage key
     * name. The mapping is 1:1 and worth stating because the two vocabularies
     * do not match: the Workbench tab owns `panelOrder.builtin` plus every
     * `builtin:*` entry in `switches`, and the Extensions tab owns
     * `panelOrder.ext` plus every `ext:*` entry. Resetting one tab therefore
     * has to touch BOTH halves of its slice, and must leave the other tab's
     * slice byte-for-byte intact — a group's saved position and the positions
     * inside it are the same user intent and should not survive each other.
     *
     * Called with no argument it clears everything, which is what a caller
     * that does not know its tab (or wants a hard reset) should do.
     */
    function clearPanelOrder(scope) {
      const current = readPanelOrder()
      const next = {
        builtin: scope === 'extensions' ? current.builtin : [],
        ext: scope === 'workbench' ? current.ext : [],
        switches: {},
        // The order reset restores ORDER only. Visibility is its own intent with
        // its own reset button, so it is carried through untouched — a user who
        // tidied up their order has not asked to see their hidden rows again.
        hidden: current.hidden,
      }
      // Keep the untouched tab's per-group lists; drop only this tab's.
      const dropPrefix = scope === 'workbench' ? 'builtin:' : (scope === 'extensions' ? 'ext:' : null)
      for (const key of Object.keys(current.switches)) {
        // `undefined` scope means "everything", so nothing is kept. Writing the
        // condition the other way round (`!keep`) rather than `drop || ...`
        // is what makes that case correct: a null prefix has to drop
        // EVERYTHING, and the inverse reads as the opposite.
        const keep = dropPrefix !== null && !key.startsWith(dropPrefix)
        if (keep) next.switches[key] = current.switches[key]
      }
      // The localStorage mirror is WRITTEN, never removed — even for a full
      // order clear. `next` now carries `hidden` through, so removing the key
      // would drop that half from the cache until the host answered, and an
      // empty order already normalizes to "nothing customized" on read.
      savePrefs(_prefCtx, { panelOrder: next }, () => {
        try { localStorage.setItem(PANEL_ORDER_KEY, JSON.stringify(next)) } catch (_) {}
      })
    }

    /**
     * Clear the user's hidden rows — for ONE tab, or for everything.
     *
     * Deliberately the mirror of `clearPanelOrder` and deliberately NOT merged
     * with it: order and visibility are two independent things a user can
     * arrange, so they get two buttons and two resets. Folding them into one
     * "restore everything" would make either button silently undo work done
     * with the other.
     *
     * `scope` is a TAB ID ('workbench' | 'extensions'), same mapping as
     * `clearPanelOrder` — the Workbench tab owns `hidden['builtin:*']`, the
     * Extensions tab owns `hidden['ext:*']`.
     */
    function clearPanelHidden(scope) {
      const current = readPanelOrder()
      const next = {
        // Order is untouched here, symmetrically.
        builtin: current.builtin,
        ext: current.ext,
        switches: current.switches,
        hidden: {},
      }
      const dropPrefix = scope === 'workbench' ? 'builtin:' : (scope === 'extensions' ? 'ext:' : null)
      for (const key of Object.keys(current.hidden)) {
        // Same inversion as clearPanelOrder, and for the same reason: an
        // `undefined` scope has to drop EVERYTHING, so the surviving case is the
        // one that has a prefix AND does not match it.
        const keep = dropPrefix !== null && !key.startsWith(dropPrefix)
        if (keep) next.hidden[key] = current.hidden[key]
      }
      savePrefs(_prefCtx, { panelOrder: next }, () => {
        try { localStorage.setItem(PANEL_ORDER_KEY, JSON.stringify(next)) } catch (_) {}
      })
    }

    /** `persisted` first, then every live key not yet listed, in the order the
     *  caller supplied (the registry's own order-then-id default).
     *
     *  Stale entries are RETAINED on purpose: a group or switch that is merely
     *  hidden right now (its `visible()` predicate is false) must not lose its
     *  slot when a neighbouring move writes this list back. Display callers go
     *  through `applyOrder`, which drops the stale ones for rendering. */
    function orderedKeys(persisted, live) {
      const out = []
      for (const key of persisted || []) if (!out.includes(key)) out.push(key)
      for (const key of live || []) if (!out.includes(key)) out.push(key)
      return out
    }

    /** `live` keys in persisted order, unknown keys appended. */
    function applyOrder(persisted, live) {
      const present = new Set(live || [])
      return orderedKeys(persisted, live).filter((key) => present.has(key))
    }

    /** One step up (`delta` -1) or down (+1). Returns the SAME array when the
     *  move is a no-op, so callers can skip writing storage. */
    function moveInList(list, key, delta) {
      const from = list.indexOf(key)
      const to = from + delta
      if (from < 0 || to < 0 || to >= list.length) return list
      const next = list.slice()
      next.splice(from, 1)
      next.splice(to, 0, key)
      return next
    }

    /** Split one group's switches into the units the user actually reorders.
     *
     *  A switch may declare `cluster: '<label>'`; the members of one cluster are
     *  a SINGLE unit and keep a fixed internal order (their own `order` field).
     *  That is not cosmetic: a typical cluster is a mode select, a dependent
     *  option, a button that runs a test, and a log that reports the result —
     *  and some members may be hidden until their condition is met, with the
     *  log hidden until the first run. Reordered individually they could
     *  end up with the log above the button that fills it, or with a half-hidden
     *  set torn apart, and a per-switch move would silently migrate only the
     *  visible member.
     *
     *  A unit is keyed by its own id, except a cluster, which is keyed by its
     *  LABEL (`\0cluster:<label>`) rather than by whichever member happens to be
     *  first. That matters because `visible()` can hide any member: keying on the
     *  head would move the unit's key the moment the head was hidden while
     *  another member stayed on screen, and the saved slot would be silently
     *  lost. The NUL prefix keeps the key out of the switch-id namespace (ids are
     *  `plugin:switch`), so the two can never collide; `JSON.stringify` escapes it
     *  in storage. A cluster-free switch is simply a unit of one, keyed by id. */
    function groupUnits(switches) {
      const units = []
      const byCluster = new Map()
      // superCluster: a cluster can declare a parent cluster label.
      // Child clusters are rendered inside the parent's expanded body
      // instead of as top-level units.
      const bySuperCluster = new Map()
      for (const sw of switches) {
        const label = typeof sw.cluster === 'string' && sw.cluster ? sw.cluster : null
        if (label !== null && byCluster.has(label)) {
          byCluster.get(label).members.push(sw)
          continue
        }
        const unit = {
          key: label === null ? sw.id : '\u0000cluster:' + label,
          type: sw.type,
          members: [sw],
          superCluster: (label !== null && typeof sw.superCluster === 'string' && sw.superCluster)
            ? sw.superCluster : null,
        }
        if (label !== null) {
          byCluster.set(label, unit)
          if (unit.superCluster) {
            if (!bySuperCluster.has(unit.superCluster)) bySuperCluster.set(unit.superCluster, [])
            bySuperCluster.get(unit.superCluster).push(unit)
          }
        }
        units.push(unit)
      }
      // Move child clusters into their parent's `children` array
      // and remove them from top-level units.
      if (bySuperCluster.size > 0) {
        const childKeys = new Set()
        for (const [parentLabel, children] of bySuperCluster) {
          const parent = byCluster.get(parentLabel)
          if (parent) {
            parent.children = children
            for (const child of children) childKeys.add(child.key)
          }
        }
        // Remove children from top-level; they render inside the parent
        return units.filter((u) => !childKeys.has(u.key))
      }
      return units
    }

    /** Units in the user's order, unknown keys appended in the order given. */
    function applyUnitOrder(persistedIds, units) {
      const byKey = new Map(units.map((u) => [u.key, u]))
      return applyOrder(persistedIds, units.map((u) => u.key))
        .map((key) => byKey.get(key))
        .filter(Boolean)
    }

    /** Whether a unit belongs in the compact toggle grid. A single toggle does;
     *  a cluster never does, whatever its head's type is — a grid cell has room
     *  for exactly one control, so a cluster placed there would silently lose
     *  every member but its head. Both the display order and the renderer ask
     *  this same question, so they cannot disagree about which bucket a unit is
     *  in. */
    function isGridToggle(unit) {
      return unit.type === 'toggle' && unit.members.length === 1
    }

    /** The units of one group in DISPLAY order.
     *
     *  For a built-in group this is not the registry order by default: the panel
     *  has always drawn `toggle`s first, in the compact grid, with every other
     *  control below them. That split is an ordering of its own, so "the order
     *  the user sees" and "the order the arrows produce" can only agree if both
     *  come from here:
     *    - not customized → toggles first, then the rest (the historical look);
     *    - customized     → strictly the saved order, because a strict order and
     *                       a two-bucket split cannot both hold. Taking control
     *                       of a group therefore also flattens it, which is the
     *                       visible price of the order being exact.
     *  Bucketing goes through `isGridToggle`, so a cluster is never a grid item.
     *  The Extensions tab passes `builtIn = false`: it has no such split, so its
     *  order is already exact with or without a customization.
     *
     *  Edit mode renders THIS list, so the arrows can never disagree with the
     *  result they produce. */
    function displayUnits(persistedIds, switches, builtIn) {
      const ordered = applyUnitOrder(persistedIds, groupUnits(switches))
      if (!builtIn || Array.isArray(persistedIds)) return ordered
      const grid = ordered.filter(isGridToggle)
      const rest = ordered.filter((u) => !isGridToggle(u))
      return grid.concat(rest)
    }

    /** Is this switch on offer right now? `visible()` is the PLUGIN's opinion —
     *  "I do not apply in this state" — and is one of the two layers the normal
     *  view ANDs. The editing modes ignore it on purpose: they are inventories,
     *  and a row that is not drawn cannot be arranged or hidden.
     *
     *  A unit answers the same question through `unitAvailable`, and a cluster
     *  counts as available when ANY member is — which is exactly what the old
     *  pre-grouping filter produced, since it dropped unavailable members before
     *  the unit was ever built. */
    /** Does COMPACT mode drop this whole cluster — head included?
     *
     *  The user's rule, stated once: "when the cluster's switch is off, show none of it". Two
     *  readings of "off" are needed because clusters declare it in two different ways, and the
     *  first is the structural one the fold control already relies on:
     *
     *    - every member after the head is `visible()`-false. That is how a member says "I belong
     *      to the master" (`visible: () => _getAlertsOn()`), so their disappearance IS the master
     *      being off — independent of what type the head is;
     *    - or the head is a toggle that reads OFF, which covers a cluster whose members are gated
     *      on something else entirely.
     *
     *  A cluster with a SINGLE member is never dropped: with no second member, "the rest went
     *  away" cannot mean anything, and hiding the only row would lose a working control. */
    function _compactDropsCluster(unit) {
      var members = (unit.members || []).filter(isSwitchAvailable)
      if (members.length === 0) return true
      if (unit.members.length === 1) return false
      var head = members[0]
      var rest = members.slice(1)
      var children = unit.children || []
      var liveChildren = children.filter(function (ch) {
        return ch.members.filter(isSwitchAvailable).length > 0
      })
      if (rest.length === 0 && liveChildren.length === 0) return true
      return head.type === 'toggle' && !safeGetValue(head, true)
    }

    function isSwitchAvailable(sw) {
      return typeof sw.visible !== 'function' || !!sw.visible()
    }
    function unitAvailable(unit) {
      return unit.members.some(isSwitchAvailable)
    }
//#endregion ───────────────────────────────────────────────────────────────────

    // ═══════════════════════════════════════════════════════════════════════
//#region PanelComponent ───────────────────────────────────────────────────────
    // Receives ViewProps: { ctx, viewId, sessionId, active, seed }
    //
    // IMPORTANT: `ctx` comes from dock-base's WorkbenchRoot, which may be a
    // DSH guarded proxy.  The guard blocks property-style service access
    // (ctx.workbench) when the service isn't declared in the plugin's inject.
    // Always use ctx.get('serviceName') instead — it bypasses the declaration
    // requirement.
    function QuickControlPanel(props) {
      const { ctx, active } = props
      // Use ctx.get() — NOT ctx.workbench — because the DSH guard proxy
      // blocks property access for services not in the provider's inject[].
      const wb = ctx.get ? ctx.get('workbench') : undefined
      const registry = ctx.get ? ctx.get('quickControl') : undefined


      const [layout, setLayout] = useState(() => wb ? wb.getLayout() : null)
      const [regVersion, setRegVersion] = useState(0)
      const [localeKey, setLocaleKey] = useState(() => t.getLocale())
      const [, setChangelogTick] = useState(0)
      const [themeTick, setThemeTick] = useState(0)
      const [openTabs, setOpenTabs] = useState(() => new Set(['workbench', 'extensions', 'changes']))
      const [skinTick, setSkinTick] = useState(0)
      // The compact-panel mode, re-read on every preference arrival. This tick EXISTS because the
      // registry cannot carry this flag: `notifyChange(id)` bumps the version only for an id that
      // was `registerSwitch`ed, and `dsh-flash:compact-panel` never is — so a write from the header
      // button left `regVersion` untouched and this tree kept drawing the mode it first
      // rendered. The imperative half (the container's width, border and title) moved; the React
      // half did not, which is what showed a full text tab header inside a 176px compact strip.
      // The same listener also covers the async boot, where the host answers AFTER the first
      // render and nothing else would re-evaluate `minimal`.
      const [compactTick, setCompactTick] = useState(0)
      // Panel ordering. `orderEdit` is deliberately NOT persisted: it is a
      // transient editing surface, not a preference. `orderTick` exists only to
      // re-render after a move — the arrows mutate localStorage, which React
      // cannot see, so without it a click would appear to do nothing.
      const [orderEdit, setOrderEdit] = useState(false)
      // The SECOND mode. It is kept mutually exclusive with `orderEdit` not by a
      // guard but by what each mode draws: while one is on, the other's entry
      // button is not rendered at all, so there is no way to have both open —
      // and therefore no state where a row carries a ▲▼ pair and a hide box at
      // once. That combination was the reason to reject a permanently-placed
      // toggle: two small adjacent controls, one of which makes a row vanish,
      // is a mis-click that removes the thing you were about to move.
      const [visibilityEdit, setVisibilityEdit] = useState(false)
      const [, setOrderTick] = useState(0)
      // The in-header receipt: `null` when nothing is showing, else
      // `{ tab, kind }`. It REPLACES THE TAB TITLE for ~1.6s, because the header
      // is already the tab's most prominent line and the message costs no new
      // chrome. Holding the TAB ID means only the tab whose button was pressed
      // reports it.
      //
      // `kind` distinguishes the four actions that report here — the two modes
      // reporting their own exit, and the two resets reporting their own
      // restore: 'reset' (order reset), 'saved' (left reorder mode), 'visReset'
      // (hidden rows restored), 'visSaved' (left visibility mode). Four kinds
      // rather than two is what keeps the message honest: each button undoes
      // only its own mode, so each one has to say what it actually did.
      const [orderNotice, setOrderNotice] = useState(null)
      // Cluster fold state, keyed by unit key. Absent means folded (the fresh
      // default), so a fold that was never touched stays folded and nothing
      // springs open on its own. Persisted in localStorage so an explicit
      // expand/collapse choice survives a page refresh.
      const CLUSTER_FOLD_KEY = 'dsh-flash:cluster-fold'
      const readClusterFold = () => {
        try {
          const raw = JSON.parse(localStorage.getItem(CLUSTER_FOLD_KEY) || 'null')
          if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw
        } catch (_) {}
        return {}
      }
      const [clusterFold, setClusterFold] = useState(readClusterFold)
      const toggleClusterFold = (key) => {
        const wasOpen = typeof clusterFold[key] === 'boolean' ? clusterFold[key] : false
        const next = { ...clusterFold, [key]: !wasOpen }
        setClusterFold(next)
        try { localStorage.setItem(CLUSTER_FOLD_KEY, JSON.stringify(next)) } catch (_) {}
      }
      // Active alerts for the alert bar at the top of the panel
      const [panelAlerts, setPanelAlerts] = useState([])

      // ── Close-on-blur: auto-close when clicking outside the panel ──
      // Works in two modes:
      //   - Sidebar mode: if our panel is active in the sidebar, clicking
      //     outside the workbench root collapses the sidebar.
      //   - Floating mode: if our panel is open as a floating window,
      //     clicking outside any floating window closes it.
      // The value is read through the shared module-level helper so the header
      // toggle and the standalone Layout switch cannot drift apart.
      useEffect(() => {
        if (!wb) return

        const handleMouseDown = (e) => {
          if (!readCloseOnBlur()) return

          // A portaled dropdown list anchored to a panel select is part of the
          // panel, but lives on <body> — exempt it in BOTH paths below or
          // choosing an option from a floating window or sidebar panel closes
          // the panel behind it.
          if (e.target && e.target.closest && e.target.closest('[data-dsh-flash-dropdown]')) return

          const layout = wb.getLayout()

          // ── Floating window path ──
          const myFloat = Object.entries(layout.floatingWindows || {})
            .find(([, fw]) => fw.viewId === 'dock-flash:quick-control')
          if (myFloat) {
            // Is the click inside any .dsh-wb-floating? If so, don't close.
            let el = e.target
            while (el) {
              if (el.classList && el.classList.contains('dsh-wb-floating')) return
              el = el.parentElement
            }
            try { wb.closeViewInstance(myFloat[0]) } catch (_) {}
            return
          }

          // ── Sidebar path ──
          // Our panel is in the sidebar if layout.activity matches our id
          // AND the sidebar is showing our pane.
          const ourActivityId = 'dock-flash:quick-control'
          if (layout.activity === ourActivityId && layout.sideBarOpen) {
            // Is the click inside the workbench root (.dsh-wb-root)?
            // If so, the user is interacting with the dock — don't close.
            let el = e.target
            let hitWorkbench = false
            while (el) {
              if (el.classList && el.classList.contains('dsh-wb-root')) {
                hitWorkbench = true
                break
              }
              el = el.parentElement
            }
            if (hitWorkbench) return
            // Click is outside the workbench — collapse the sidebar
            try { wb.updateLayout({ activity: null }) } catch (_) {}
          }
        }

        document.addEventListener('mousedown', handleMouseDown, true)
        return () => document.removeEventListener('mousedown', handleMouseDown, true)
      }, [wb])

      // Re-evaluate skin options when panel becomes active (so newly loaded
      // skin plugins are discovered without needing a MutationObserver).
      useEffect(() => {
        if (active) setSkinTick((v) => v + 1)
      }, [active])

      // Subscribe to registry changes (new switches registered / removed / value changed)
      useEffect(() => {
        if (!registry) return
        const dispose = registry.subscribe(() => {
          setRegVersion(registry.version)
        })
        // Also trigger initial render
        setRegVersion(registry.version)
        return dispose
      }, [registry])

      // Subscribe to the preference bridge for the ONE preference the registry cannot carry.
      // Registered here rather than fixed inside `_setCompactPanel` because that writer already
      // notifies correctly for a REGISTERED switch, and the flag is not a switch — the panel owns
      // the read, so the panel owns the subscription. Fires on boot too, when the host's answer
      // lands after the first paint.
      useEffect(() => _subscribePrefs(function () {
        setCompactTick((v) => v + 1)
      }), [])

      // Subscribe to layout changes
      useEffect(() => {
        if (!wb) return
        const dispose = wb.onDidChangeLayout(() => {
          setLayout(wb.getLayout())
        })
        return dispose
      }, [wb])

      // Subscribe to locale changes (re-render when language switches)
      useEffect(() => {
        return t.onLocaleChange(() => {
          setLocaleKey(t.getLocale())
        })
      }, [])

      // Wire _notifyChange for all registered switches so they can
      // trigger re-renders after setValue calls and record changes.
      // Signature: _notifyChange(oldDisplay?, newDisplay?)
      useEffect(() => {
        if (!registry) return
        const allSwitches = registry.getSwitches()
        allSwitches.forEach((sw) => {
          sw._notifyChange = (oldDisplay, newDisplay) => {
            // Record the change for the changelog display
            if (oldDisplay !== undefined || newDisplay !== undefined) {
              registry.recordChange({
                id: sw.id,
                label: typeof sw.label === 'function' ? sw.label() : sw.label,
                icon: sw.icon || '',
                oldDisplay: String(oldDisplay || ''),
                newDisplay: String(newDisplay || ''),
              })
            }
            registry.notifyChange(sw.id)
          }
        })
      }, [registry, regVersion])

      // Auto-refresh to dismiss expired changelog entries (30s TTL)
      useEffect(() => {
        const timer = setInterval(() => {
          setChangelogTick((v) => v + 1)
        }, 5000)
        return () => clearInterval(timer)
      }, [])

      // Re-render when theme changes (available themes may change)
      // NOTE: We use ctx.on() to subscribe but store the disposer returned
      // by ctx.on() rather than calling ctx.off() on cleanup, because
      // ctx.off is NOT in the DSH guard's CTX_VERBS and would throw through
      // the guarded proxy.
      useEffect(() => {
        const svc = ctx.get ? ctx.get('theme') : undefined
        if (!svc) return
        const handler = () => setThemeTick((v) => v + 1)
        const dispose = ctx.on('theme/change', handler)
        return () => { if (typeof dispose === 'function') dispose() }
      }, [ctx])

      // Listen for fullscreen changes (e.g. user presses Esc to exit)
      useEffect(() => {
        if (!registry) return
        const handler = () => registry.notifyChange('dsh-flash:fullscreen')
        document.addEventListener('fullscreenchange', handler)
        document.addEventListener('webkitfullscreenchange', handler)
        return () => {
          document.removeEventListener('fullscreenchange', handler)
          document.removeEventListener('webkitfullscreenchange', handler)
        }
      }, [registry])

      // Subscribe to alert registry for the alert bar
      useEffect(() => {
        let off = () => {}
        try {
          const ar = ctx.get ? ctx.get('dshFlashAlerts') : undefined
          if (ar) {
            setPanelAlerts(ar.getAlerts())
            off = ar.subscribe(() => {
              setPanelAlerts(ar.getAlerts())
            })
          }
        } catch (_) {}
        return off
      }, [ctx])

      if (!active) {
        return h('div', { style: S.root })
      }

      // Categorize switches: built-in (dsh-flash:*) vs third-party
      // skinTick/themeTick ensure re-render when panel becomes active or theme changes
      void skinTick; void themeTick
      // The compact mode is re-read per render, so this tick is what makes the read CURRENT —
      // naming it here states that dependency instead of leaving it to the reader's memory.
      void compactTick
      const allSwitches = registry ? registry.getSwitches() : []
      // EVERY registered switch is grouped, including the ones `visible()` stands
      // down right now (e.g. a cluster's dependent controls while their condition
      // is unmet, or the turn-rail switch while DSH's rail is unrecognised).
      //
      // The `visible()` layer is applied at the ROW level instead, and only by
      // the normal view — because the two editing modes are INVENTORY views: they
      // exist so a control can be ordered or hidden, and a control that is not
      // drawn cannot be either. Filtering before grouping was what made a
      // stood-down switch unreachable in every mode at once; the turn-rail switch
      // disappearing on a long conversation is how that was found.
      //
      // The normal view still ANDs both layers, so neither can override the
      // other: a user cannot force back a row the plugin has stood down, and the
      // plugin cannot drag back one the user put away. The predicate is
      // re-evaluated on every render and the panel re-renders on any
      // notifyChange, so a switch driven by `visible` must notify when its
      // condition changes (e.g. via its own notifyChange call).
      // Companion plugins whose switches should appear in the Workbench tab
      // alongside dsh-flash's own (treated as built-in for tab routing).
      // Derived, not restated: a new companion is one entry in `_COMPANIONS`, and the
      // panel's built-in grouping, the source labels and the missing-companion hint all
      // follow from it. Spelling the prefixes out again here is how the lists drift.
      var _COMPANION_PREFIXES = _COMPANIONS.map(function (c) { return c.prefix })
      function _isBuiltInSwitch(sw) {
        var id = String(sw.id)
        return id.startsWith('dsh-flash:') || _COMPANION_PREFIXES.some(function (p) { return id.startsWith(p) })
      }
      const builtIn = allSwitches.filter(_isBuiltInSwitch)
      const thirdParty = allSwitches.filter((sw) => !_isBuiltInSwitch(sw))

      // Group built-in switches by their `group` field, preserving order
      const groupOrder = ['appearance', 'layout', 'system']
      const groupI18n = { appearance: 'appearanceGroup', layout: 'layoutGroup', system: 'systemGroup' }
      const builtInGroups = new Map()
      builtIn.forEach((sw) => {
        const g = sw.group || 'other'
        if (!builtInGroups.has(g)) builtInGroups.set(g, [])
        builtInGroups.get(g).push(sw)
      })

      // Group third-party by source (extracted from id prefix before ':')
      const thirdPartyGroups = new Map()
      thirdParty.forEach((sw) => {
        const source = String(sw.id).split(':')[0] || 'unknown'
        if (!thirdPartyGroups.has(source)) thirdPartyGroups.set(source, [])
        thirdPartyGroups.get(source).push(sw)
      })

      // ── Ordering (persisted; see the PanelOrder region) ────────────────────
      // The DEFAULT group order stays `groupOrder`, not Map insertion order:
      // in standalone mode the two Layout switches are registered before the
      // Appearance ones, so trusting insertion order would silently reorder the
      // panel the moment this feature landed.
      const panelOrder = readPanelOrder()
      const builtInPresent = Array.from(builtInGroups.keys())
      const builtInDefault = groupOrder
        .filter((g) => builtInPresent.includes(g))
        .concat(builtInPresent.filter((g) => !groupOrder.includes(g)))
      const builtInKeys = applyOrder(panelOrder.builtin, builtInDefault)
      const extKeys = applyOrder(panelOrder.ext, Array.from(thirdPartyGroups.keys()))

      const bumpOrder = () => setOrderTick((v) => v + 1)

      // "An editing mode is open" — the two modes differ in WHAT they edit, not
      // in whether the panel is currently in an editing posture. Several render
      // decisions are about the posture rather than the mode: the switch bodies
      // go click-through, and a cluster is forced open. Asking once here is what
      // keeps those from having to enumerate the modes and drift apart.
      const editing = orderEdit || visibilityEdit

      // Both moves write through orderedKeys(), never through the display list:
      // that is what keeps the slot of a group or unit which is merely hidden
      // right now (its `visible()` predicate is false) instead of dropping it.
      function moveGroup(scope, displayKeys, key, delta) {
        const current = orderedKeys(panelOrder[scope], displayKeys)
        const next = moveInList(current, key, delta)
        if (next === current) return
        panelOrder[scope] = next
        writePanelOrder(panelOrder)
        bumpOrder()
      }

      /** Move one UNIT. Keys are unit keys, so a cluster travels as a whole and
       *  its members can never be separated by a move. */
      function moveUnit(groupKey, units, key, delta) {
        const current = orderedKeys(panelOrder.switches[groupKey], units.map((u) => u.key))
        const next = moveInList(current, key, delta)
        if (next === current) return
        panelOrder.switches[groupKey] = next
        writePanelOrder(panelOrder)
        bumpOrder()
      }

      /** Is this unit hidden by the USER? Only ever the user's own choice —
       *  never a switch's `visible()` predicate, which is the plugin saying "I do
       *  not apply right now". The two are deliberately separate and are ANDed at
       *  the call site, so neither can override the other: a user cannot force a
       *  row back that the plugin has stood down, and the plugin cannot drag back
       *  a row the user tucked away. */
      function isUnitHidden(groupKey, unitKey) {
        const list = panelOrder.hidden ? panelOrder.hidden[groupKey] : null
        return Array.isArray(list) && list.includes(unitKey)
      }

      /** Which layer keeps this unit out of the NORMAL view — or null when it is
       *  in it. Both editing modes draw the full inventory, so every row they
       *  draw that the normal view would filter has to say WHY: "its plugin has
       *  stood it down" and "you hid it" are different facts, and only the second
       *  is the user's to undo. Visibility mode marks only the plugin's layer,
       *  because its ○/● box already reports the user's own hide. */
      function editRowOffKey(unit, groupKey, mode) {
        if (!unitAvailable(unit)) return 'rowStoodDown'
        if (mode === 'order' && isUnitHidden(groupKey, unit.key)) return 'rowHiddenByUser'
        return null
      }

      /** The units the CURRENT mode draws for one group. This is the ONE
       *  expression both group renderers and `dshFlashPanelOrder()` use, so
       *  the hook cannot claim something different from what is on screen.
       *
       *  Both editing modes draw everything; the normal view ANDs the two layers.
       *  Filtering here rather than inside `displayUnits` keeps the persisted
       *  ordering and the hook's inventory view looking at the full list. */
      function drawnUnits(scoped, switches, builtIn) {
        const all = displayUnits(panelOrder.switches[scoped], switches, builtIn)
        return editing ? all : all.filter((u) => unitAvailable(u) && !isUnitHidden(scoped, u.key))
      }

      /** The groups THIS mode should draw, in order. Both editing modes draw
       *  every group — they are inventories, and a group whose rows are all
       *  filtered has to stay reachable so its rows can be brought back. The
       *  normal view drops a group that would draw no rows at all.
       *
       *  That filter is new here, and it is the price of moving the two layers
       *  down to the row level: while the `visible()` filter ran BEFORE grouping,
       *  a group with nothing left in it disappeared on its own, so its title
       *  could never float above nothing. */
      function drawableGroups(keys, groups, scope, builtIn) {
        if (editing) return keys
        return keys.filter((key) => drawnUnits(scope + key, groups.get(key), builtIn).length > 0)
      }
      const builtInDraw = drawableGroups(builtInKeys, builtInGroups, 'builtin:', true)
      const extDraw = drawableGroups(extKeys, thirdPartyGroups, 'ext:', false)


      /** Show/hide one unit, and write it through. Addressed exactly like a move
       *  (scope-qualified group key + unit key), so a hidden cluster stays one
       *  hidden thing rather than becoming its members' ids. */
      function toggleUnitHidden(groupKey, unitKey) {
        const current = Array.isArray(panelOrder.hidden[groupKey]) ? panelOrder.hidden[groupKey] : []
        const next = current.includes(unitKey)
          ? current.filter((k) => k !== unitKey)
          : current.concat([unitKey])
        // Drop the key entirely when nothing is hidden in this group, so the
        // stored object carries only real choices and an empty world is `{}`
        // rather than a map of empty arrays.
        if (next.length > 0) panelOrder.hidden[groupKey] = next
        else delete panelOrder.hidden[groupKey]
        writePanelOrder(panelOrder)
        bumpOrder()
      }

      /** ▲▼ pair. The unreachable direction renders disabled rather than
       *  disappearing, so a row does not shift sideways as it reaches an end. */
      function renderMoves(onUp, onDown, canUp, canDown) {
        const mk = (glyph, onClick, enabled, label) => h('button', {
          type: 'button',
          style: enabled ? S.orderMoveBtn : S.orderMoveBtnOff,
          disabled: !enabled,
          title: t(label),
          'aria-label': t(label),
          onClick,
        }, glyph)
        return h('div', { style: S.orderMoves },
          mk('▲', onUp, canUp, 'moveUp'),
          mk('▼', onDown, canDown, 'moveDown'),
        )
      }

      /** A cluster's effective fold state: the user's toggle if they have
       *  touched it, otherwise FOLDED. Only the head row is then on screen,
       *  which keeps a cluster — a mode select plus dependent options,
       *  a button and a log — from dominating a panel this short. The
       *  arrow on the card's last row is the way back, and it is drawn either
       *  way. The explicit entry the toggle writes is what keeps a fold from
       *  springing open on its own: a switch flipped inside a folded cluster
       *  re-renders the card, but nothing assigns `clusterFold`, so the state
       *  the user chose survives. 1.0.15 shipped the opposite default (open)
       *  on the reasoning that a fold starting closed reproduces the hidden
       *  state it replaces; that is true of a `visible()` gate, which has no
       *  way back, and not of a fold, whose control is on screen. */
      function clusterIsOpen(unit) {
        const chosen = clusterFold[unit.key]
        if (typeof chosen === 'boolean') return chosen
        return false
      }

      /** An INLINE cluster, as ONE row: the cluster's own title on the left, its
       *  members' controls side by side on the right. Declared by
       *  `clusterInline: true` on EVERY member — and every member a `select`;
       *  `renderCluster` says why anything else drops the unit back to a card.
       *
       *  No fold row here, deliberately: a fold hides members behind the head,
       *  and this form has nowhere to hide them, because the row IS the whole
       *  cluster. So this is the one cluster form that does not end in the fold
       *  control — the exception AGENTS.md records.
       *
       *  The title is read from the first member that declares `clusterLabel`, so
       *  either end of the pair may own it, while the members keep their own
       *  `label` for the changelog and for their tooltip: the row's title says
       *  what the PAIR is, each control's tooltip says which half is which. */
      function renderInlineCluster(unit, force) {
        const members = force ? unit.members : unit.members.filter(isSwitchAvailable)
        if (members.length === 0) return null
        const titleOwner = unit.members.find((m) => m.clusterLabel !== undefined && m.clusterLabel !== null)
        const title = titleOwner
          ? (typeof titleOwner.clusterLabel === 'function' ? titleOwner.clusterLabel() : titleOwner.clusterLabel)
          : ''
        return h('div', { key: unit.key, style: minimal ? S.clusterCardMinimal : S.clusterCard, 'data-switch-id': members[0].id },
          h('div', { style: S.clusterInlineRow },
            h('span', { style: S.clusterInlineLabel },
              // The head's icon anchors the title row the way every other row's
              // icon does; the members' own icons are dropped rather than doubled.
              // Compact mode boosts the glyph the same way `_switchLabelColumn` does
              // (12px reads as a stub beside ~20px controls), so an inline-cluster
              // head does not shrink below the strip's other rows.
              unit.members[0].icon
                ? _switchIcon(unit.members[0].icon,
                    minimal ? { ...S.switchIcon, width: MINIMAL_ICON_SIZE + 'px', fontSize: MINIMAL_ICON_SIZE + 'px' } : S.switchIcon,
                    minimal ? MINIMAL_ICON_SIZE : undefined)
                : null,
              h('span', { style: S.clusterInlineTitle, title: title }, title),
            ),
          ),
          // The controls get their OWN row, right-aligned
          // (S.clusterInlineControls sets justifyContent: 'flex-end'), instead of
          // sharing the title's: two dropdowns plus a label do not fit on one row
          // here, and the values were what got ellipsized away.
          h('div', { style: S.clusterInlineControls },
            members.map((sw) => h('div', { key: sw.id, style: minimal ? S.clusterInlineCellMinimal : S.clusterInlineCell },
              selectControl(sw, typeof sw.label === 'function' ? sw.label() : sw.label),
            )),
          ),
        )
      }

      /** The fold control: the card's LAST row, one full-width hit strip.
       *
       *  `foldable` is the caller's answer to "is there a body to fold?" — it is
       *  what keeps the control from being DEAD. A cluster whose members are all
       *  standing down has nothing behind the fold: that is exactly the case
       *  after the cluster's master switch goes OFF, because every other member is
       *  gated on it (`visible: () => _getAlertsOn()`), so `rest` and the child
       *  clusters both filter away to nothing while the head itself stays. The
       *  same reasoning that drops the control while reordering applies here — a
       *  dead control is worse than a long block.
       *
       *  Static and hover colours are DIFFERENT on purpose. The button is
       *  transparent apart from its glyph, so on a widened, full-row target the
       *  only thing that shows the user where the strip is, is the hover tint.
       *  Both handlers restore the values the style itself declares, so the two
       *  states can never drift from `S.clusterFoldBtn`. */
      function clusterFoldControl(unit, open, foldable) {
        if (editing || !foldable) return null
        return h('div', { style: S.clusterFoldRow },
          h('button', {
            type: 'button',
            style: S.clusterFoldBtn,
            title: t(open ? 'collapse' : 'expand'),
            'aria-label': t(open ? 'collapse' : 'expand'),
            'aria-expanded': open ? 'true' : 'false',
            onMouseEnter: (e) => {
              e.currentTarget.style.background = 'var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,0.12))'
              e.currentTarget.style.color = 'var(--dsw-alias-label-primary, #cfd3d6)'
            },
            onMouseLeave: (e) => {
              e.currentTarget.style.background = S.clusterFoldBtn.background
              e.currentTarget.style.color = S.clusterFoldBtn.color
            },
            onClick: (e) => {
              e.stopPropagation()
              toggleClusterFold(unit.key)
            },
          }, open ? '▲' : '▼'),
        )
      }

      /** A cluster, as ONE card: the head switch always on show, the remaining
       *  members behind a fold. The same card is drawn in and out of edit mode,
       *  so the block the ▲▼ moves is exactly the block the user sees; while
       *  reordering the cluster is forced open and the fold button is not drawn
       *  at all, because the body is click-through there and a dead control is
       *  worse than a long block. */
      function renderCluster(unit, force) {
        // ── Two forms, and the DECLARATION picks one ──────────────────────
        // An inline cluster is one row of side-by-side `select`s. The test reads
        // ALL members — never just the available ones — so a member going
        // unavailable cannot flip the shape under the user; that stability is
        // what the fold buys a stacked cluster. A member that is not a `select`
        // cannot be drawn label-lessly in that row, so it drops the whole unit
        // back to the card rather than being left out of a block it cannot fit.
        if (unit.members.length > 1 &&
            unit.members.every((m) => m.clusterInline === true && m.type === 'select')) {
          return renderInlineCluster(unit, force)
        }
        // system-alerts is an always-on monitor, and in the compact strip the master
        // row and the members it gates never BOTH show: ON → the members are what
        // matter (a master toggle that is already on is redundant), so show THEM and
        // hide the master row; OFF → show just the master row, so the strip always
        // offers the switch back on. The master toggle carries NO `visible()` gate
        // (it must always be reachable to turn the monitor back on), so a plain
        // availability filter keeps it in the list even when it should be hidden —
        // it is carved out explicitly, not by availability. The group stays MOUNTED
        // so `maxHeight` can animate the swap between the one master row and the
        // member rows as a slide. Scoped to this single head id: only this cluster
        // owns a toggle master (skin-theme's is a select), so the generic
        // `_compactDropsCluster` rule stays untouched and still serves the
        // `droppedClusters` diagnostic.
        var sysFirst = unit.members[0]
        if (minimal && sysFirst && sysFirst.type === 'toggle' && sysFirst.id === 'dsh-flash:system-alerts') {
          var sysOn = safeGetValue(sysFirst, true)
          var sysMembers = (force ? unit.members : unit.members.filter(isSwitchAvailable))
            .filter(function (m) { return m.id !== sysFirst.id })
          var sysChildren = unit.children || []
          var sysLiveChildren = force
            ? sysChildren
            : sysChildren.filter(function (ch) {
                return ch.members.filter(isSwitchAvailable).length > 0
              })
          return h('div', { key: unit.key, 'data-switch-id': sysFirst.id,
                             style: Object.assign({}, S.compactClusterGroup,
                               { maxHeight: sysOn ? '150px' : '30px', opacity: 1, marginBottom: '0px' }) },
            sysOn
              ? sysMembers.map((sw) => renderSwitch(sw, force, true))
              : renderSwitch(sysFirst, force, true),
            sysLiveChildren.map((ch) => renderCluster(ch, force)),
          )
        }
        // Outside an editing mode a cluster draws only its AVAILABLE members, so
        // a `visible()`-false member cannot leave an empty slot on the card.
        // (Editing modes pass `force`, and show the member dimmed instead.)
        const members = force ? unit.members : unit.members.filter(isSwitchAvailable)
        if (members.length === 0 && !(unit.children && unit.children.length)) return null
        const head = members[0]
        const rest = members.slice(1)
        // Forced open while editing, in BOTH modes: reordering has to show the
        // whole block it moves, and hiding has to show what is being hidden.
        const open = editing || clusterIsOpen(unit)
        // Child clusters: sub-clusters declared via superCluster, rendered as
        // nested cards inside this parent's expanded body.
        const children = unit.children || []
        const visibleChildren = force
          ? children
          : children.filter((ch) => {
              const chMembers = ch.members.filter(isSwitchAvailable)
              return chMembers.length > 0
            })
        // ── Compact panel: two rules, one of them asked for by name ────────
        //
        // (1) A cluster whose master switch is OFF contributes nothing to a quick-access strip,
        //     so the WHOLE unit goes, head included. The evidence is the same structural one the
        //     fold control already uses — every member after the head is `visible()`-false, which
        //     is how the members declare "I belong to the master" — plus the direct case of a
        //     toggle head that reads OFF, for a cluster whose members are gated on something else.
        //     A one-member cluster is never dropped this way: with no `rest`, its emptiness could
        //     mean anything. The way back is the header's compact-mode button, restoring the full panel.
        // (2) Otherwise the card is FLATTENED — no card, no title, no fold row; its members become
        //     plain rows. A fold is chrome, and chrome is what this mode removes.
        if (minimal) {
          if (_compactDropsCluster(unit)) return null
          // The flattened members are now plain `compactToggleRow`s (compact = true via the toggle
          // dispatch), which carry no vertical margin of their own — the two-per-row grid supplies
          // its spacing through `rowGap`. A cluster is NOT in that grid, so stack its members with a
          // small column gap, or `space-between`'s old breathing room vanishes into 0px and the rows
          // read as one fused block.
          return h('div', { key: unit.key, 'data-switch-id': head.id,
                             style: { display: 'flex', flexDirection: 'column', gap: '6px', marginBottom: '0px' } },
            members.map((sw) => renderSwitch(sw, force, true)),
            visibleChildren.map((ch) => renderCluster(ch, force)),
          )
        }
        return h('div', { key: unit.key, style: S.clusterCard, 'data-switch-id': head.id },
          renderSwitch(head, force),
          open
            ? h('div', { style: S.clusterBody },
                rest.map((sw) => renderSwitch(sw, force)),
                // Render child clusters as nested cards within the parent body
                visibleChildren.map((child) => renderChildCluster(child, force)),
              )
            : null,
          // The fold control is the card's LAST row and sits in the middle: it
          // reads as the edge of the block rather than as a decoration beside the
          // head, and the arrow points the way the click will move the content —
          // down to reveal it, up to tuck it away. No count: the card's height
          // already says whether anything is folded, and a number beside a
          // triangle reads as a badge rather than as a control. It is dropped
          // when the body is empty — see `clusterFoldControl`.
          clusterFoldControl(unit, open, rest.length > 0 || visibleChildren.length > 0),
        )
      }

      /** A child cluster rendered inside its parent's expanded body.
       *  Visually a nested card with its own fold, indented to show
       *  hierarchy.  The head shows the cluster label, members are
       *  behind the child's own fold. */
      function renderChildCluster(unit, force) {
        const members = force ? unit.members : unit.members.filter(isSwitchAvailable)
        if (members.length === 0) return null
        const head = members[0]
        const rest = members.slice(1)
        const childOpen = editing || clusterIsOpen(unit)
        return h('div', { key: unit.key, style: S.clusterChildCard, 'data-switch-id': head.id },
          renderSwitch(head, force),
          childOpen
            ? h('div', { style: S.clusterBody }, rest.map((sw) => renderSwitch(sw, force)))
            : null,
          clusterFoldControl(unit, childOpen, rest.length > 0),
        )
      }

      /** One unit outside edit mode: a single switch, or a cluster card whose
       *  members keep their fixed internal order. */
      function renderUnit(unit, force) {
        if (unit.members.length === 1) return renderSwitch(unit.members[0], force, minimal)
        return renderCluster(unit, force)
      }

      /** One unit inside an editing group. A cluster gets a SINGLE ▲▼ pair beside
       *  the whole card — the unit moves, its members never do. The block's
       *  controls are click-through while reordering (S.orderRowBody), so a
       *  mis-click cannot flip a setting mid-reorder. */
      function renderOrderUnit(unit, groupKey, units, index) {
        const off = editRowOffKey(unit, groupKey, 'order')
        return h('div', { key: unit.key, style: S.orderRow },
          renderMoves(
            () => moveUnit(groupKey, units, unit.key, -1),
            () => moveUnit(groupKey, units, unit.key, 1),
            index > 0,
            index < units.length - 1,
          ),
          h('div', {
            style: off ? S.orderRowBodyOff : S.orderRowBody,
            title: off ? t(off) : undefined,
          }, renderUnit(unit, true)),
        )
      }

      /** One unit inside visibility mode: a check box instead of the ▲▼ pair.
       *
       *  Same slot, same row shell as `renderOrderUnit`, because the two modes
       *  are never open together — one control area per row, never two. The box
       *  reports its CHECKED state as "shown", which is the direction the user
       *  thinks in: unticking a row makes it go away, so a tick means visible.
       *
       *  A row the user hid stays in the list here (that is the entire point — it
       *  is the only place it can be brought back), and so does a row the plugin
       *  has stood down, which is what `editRowOffKey` marks. Only the NORMAL
       *  view applies the two layers; both editing modes are inventories. */
      function renderVisibilityUnit(unit, groupKey) {
        const hidden = isUnitHidden(groupKey, unit.key)
        const off = editRowOffKey(unit, groupKey, 'visibility')
        return h('div', { key: unit.key, style: S.orderRow },
          h('button', {
            type: 'button',
            style: hidden ? S.visBoxOff : S.visBoxOn,
            title: t(hidden ? 'showRow' : 'hideRow'),
            'aria-label': t(hidden ? 'showRow' : 'hideRow'),
            'aria-pressed': hidden ? 'false' : 'true',
            onClick: (e) => {
              e.stopPropagation()
              toggleUnitHidden(groupKey, unit.key)
            },
          }, hidden ? '○' : '●'),
          h('div', {
            style: off ? S.orderRowBodyOff : S.orderRowBody,
            title: off ? t(off) : undefined,
          }, renderUnit(unit, true)),
        )
      }

      // Render a built-in sub-group. `displayUnits` decides the order — the same
      // function feeds edit mode, so what the arrows arrange is what the normal
      // view shows.
      /** Compact mode's rows for one group: paired toggles in a two-column grid, everything else
       *  as a full-width row. The pairing itself is `_pairToggleUnits`, so the console hook and
       *  the renderer cannot disagree about what shares a row. */
      function renderMinimalRows(units) {
        return _pairToggleUnits(units).map((row, i) => {
          if (row.length === 2) {
            return h('div', { key: 'pair-' + row[0].key, style: S.compactToggleGridTight },
              renderToggleSwitch(row[0].members[0], true, true),
              renderToggleSwitch(row[1].members[0], true, true),
            )
          }
          var u = row[0]
          if (isGridToggle(u)) {
            return h('div', { key: u.key, style: S.compactToggleGridTight },
              renderToggleSwitch(u.members[0], true, true))
          }
          return renderUnit(u, false, true)
        })
      }

      function renderBuiltInGroup(groupKey, switches, isFirst) {
        const scoped = 'builtin:' + groupKey
        const persistedIds = panelOrder.switches[scoped]
        const custom = Array.isArray(persistedIds)
        // What this mode draws (see `drawnUnits`). The order still comes from
        // `displayUnits`, the same function the arrows move against.
        const units = drawnUnits(scoped, switches, true)
        const toggles = units.filter(isGridToggle)
        const others = units.filter((u) => !isGridToggle(u))
        const gi = builtInKeys.indexOf(groupKey)
        const title = t(groupI18n[groupKey] || groupKey)
        // Compact: no group TITLE (it is text) and no editing branches — the entry points for
        // those are not drawn either, so they are unreachable here rather than merely unhandled.
        // The toggle grid is kept: icon-only chips in two columns are exactly what this mode is
        // for, and it is what keeps the strip short.
        if (minimal) return h('div', { key: groupKey,
          style: { display: 'flex', flexDirection: 'column', gap: '6px', marginBottom: '6px' } },
          ...renderMinimalRows(units))
        return h('div', { key: groupKey },
          h('div', { style: isFirst ? S.subGroupTitleFirst : S.subGroupTitle },
            orderEdit
              ? h('div', { style: S.orderHead },
                  h('span', null, title),
                  renderMoves(
                    () => moveGroup('builtin', builtInKeys, groupKey, -1),
                    () => moveGroup('builtin', builtInKeys, groupKey, 1),
                    gi > 0,
                    gi < builtInKeys.length - 1,
                  ),
                )
              : title
          ),
          orderEdit
            ? units.map((u, i) => renderOrderUnit(u, scoped, units, i))
            : visibilityEdit
              ? units.map((u) => renderVisibilityUnit(u, scoped))
              // A customized group renders strictly in the saved order; an
              // untouched one keeps the historical grid-then-rest presentation.
              : custom
                ? units.map((u) => renderUnit(u))
                : [
                    toggles.length > 0
                      ? h('div', { key: 'grid', style: S.compactToggleGrid },
                          toggles.map((u) => renderToggleSwitch(u.members[0], true))
                        )
                      : null,
                    ...others.map((u) => renderUnit(u)),
                  ],
        )
      }

      /** One Extensions group (all switches sharing an id prefix). */
      function renderExtGroup(source, switches, gi) {
        const scoped = 'ext:' + source
        // Same rule as the built-in groups: both editing modes are inventories.
        const units = drawnUnits(scoped, switches, false)
        // Compact: the source-plugin heading is text, so it goes, and the rows follow the rest.
        if (minimal) {
          return h('div', { key: source,
            style: { display: 'flex', flexDirection: 'column', gap: '6px', marginBottom: '6px' } },
            ...renderMinimalRows(units))
        }
        return h('div', { key: source, style: { marginBottom: '10px' } },
          h('div', { style: { ...S.switchLabel, fontSize: '11px', marginBottom: '4px' } },
            h('span', { style: { fontWeight: '500' } }, source),
            orderEdit
              ? renderMoves(
                  () => moveGroup('ext', extKeys, source, -1),
                  () => moveGroup('ext', extKeys, source, 1),
                  gi > 0,
                  gi < extKeys.length - 1,
                )
              : null,
          ),
          orderEdit
            ? units.map((u, i) => renderOrderUnit(u, scoped, units, i))
            : visibilityEdit
              ? units.map((u) => renderVisibilityUnit(u, scoped))
              : units.map((u) => renderUnit(u)),
        )
      }

      // ── Determine which tabs are available ──
      const hasWorkbench = builtIn.length > 0
      const hasExtensions = thirdPartyGroups.size > 0
      const hasChanges = registry && registry.getChangelog().length > 0

      // ── Compact panel ────────────────────────────────────────────────────
      // The mode is a PREFERENCE (the header's compact-mode button is its switch) — but it applies
      // to the panel dsh-flash OWNS, and to that one only. `props.standalone` is what says so: the
      // standalone floating panel is mounted by `renderPanel()` with `standalone: true`, while
      // dock-base mounts the very same component in its own sidebar (and in its floating window)
      // and passes none of that.
      //
      // This is not a nicety. The first version read the preference unconditionally, and the
      // docked panel then drew icon-only rows, no tab headers and no group titles inside
      // dock-base's normal-width pane — the workbench panel looked broken, because a mode
      // designed to strip chrome from a floating strip was being asked to strip it from somebody
      // else's window. A preference is not a licence to restyle a surface the plugin does not own.
      const minimal = _compactPanelForSurface(props)
      // Render counter: the one fact no amount of reading this file can establish is
      // whether this function actually ran again after a preference flipped. Both halves read
      // the same `_compactPanel()`, so "container at 176px, full text tab header inside it" can
      // only mean the tree did NOT re-render — and that is the one diagnosis worth pinning.
      // A module counter plus the last values seen is the whole answer, and costs nothing.
      _renderCount.standalone += props.standalone === true ? 1 : 0
      _renderCount.docked += props.standalone === true ? 0 : 1
      _renderSeen = {
        minimal: minimal,
        pref: _compactPanel(),
        standalone: props.standalone === true,
      }

      /** Is this page drawn WITHOUT a tab header in compact mode? Stated once, because the two
       *  halves — "do not draw the header" and "do not let it be collapsed" — have to agree:
       *  drawing no header for a page the user can still fold would hide its rows for good. */
      const compactPageAlwaysOpen = (page) => minimal && page.id === 'workbench'

      const toggleTab = (id) => {
        setOpenTabs((prev) => {
          const next = new Set(prev)
          if (next.has(id)) next.delete(id)
          else next.add(id)
          return next
        })
      }

      /** Open a tab if it is collapsed, and do nothing if it is already open.
       *
       *  For the header's mode buttons, which live INSIDE the header and are
       *  therefore reachable while the tab is folded. Both modes edit the rows
       *  in the body, so entering one on a collapsed tab would otherwise show a
       *  mode indicator and no rows to act on — the controls would be in a part
       *  of the panel the user cannot see. Opening is the whole effect: this
       *  never closes, so pressing a mode button on an open tab leaves it open
       *  as it was. */
      const ensureTabOpen = (id) => {
        setOpenTabs((prev) => (prev.has(id) ? prev : new Set(prev).add(id)))
      }

      // Build list of visible tab pages. `order` marks the pages whose content
      // the reorder mode can actually rearrange — that is what decides where the
      // header's reorder icon is offered, so the Changes page (nothing to order)
      // stays clean.
      const pages = []
      if (hasWorkbench) pages.push({ id: 'workbench', icon: 'sliders', label: L('builtinGroup'), order: true })
      if (hasExtensions) pages.push({ id: 'extensions', icon: 'blocks', label: L('thirdPartyGroup'), order: true })
      // The Changes page is a text log, so compact mode does not offer it at all.
      if (hasChanges && !minimal) pages.push({ id: 'changes', icon: 'doc', label: L('recentChange') })


      const orderable = builtIn.length + thirdParty.length > 0

      // Console hook: `dshFlashPanelOrder()` reports the order THIS render
      // resolved next to what is actually persisted, so "why is it displayed
      // like this?" — not customized, customized but looking at another
      // surface, or a stale bundle — is answerable instead of guessed at.
      // Assigned during render deliberately: it is a snapshot of the render it
      // came from, not state.
      try {
        window.dshFlashCompactMode = (standalone) => _compactPanelForSurface({ standalone })
      } catch (_) {}
      try {
        window.dshFlashPanelOrder = () => ({
          persisted: readPanelOrder(),
          editing: orderEdit,
          visibilityEditing: visibilityEdit,
          groups: builtInKeys,
          ext: extKeys,
          // Unit keys, not switch ids: a cluster reports one key, which is what
          // the arrows move and what the persisted list holds.
          switches: Object.fromEntries(
            builtInKeys
              .map((g) => [g, displayUnits(panelOrder.switches['builtin:' + g], builtInGroups.get(g), true)
                .map((u) => u.key)])
              .concat(extKeys.map((s) => ['ext:' + s, displayUnits(panelOrder.switches['ext:' + s], thirdPartyGroups.get(s), false)
                .map((u) => u.key)])),
          ),
          // Resolved per unit, so "why is this row missing?" is answerable: the
          // hidden list alone would not say whether the key still matches a live
          // unit, which is the difference between a stale record and a real hide.
          hidden: Object.fromEntries(
            builtInKeys
              .map((g) => [g, displayUnits(panelOrder.switches['builtin:' + g], builtInGroups.get(g), true)
                .filter((u) => isUnitHidden('builtin:' + g, u.key)).map((u) => u.key)])
              .concat(extKeys.map((s) => ['ext:' + s, displayUnits(panelOrder.switches['ext:' + s], thirdPartyGroups.get(s), false)
                .filter((u) => isUnitHidden('ext:' + s, u.key)).map((u) => u.key)])),
          ),
          // What the CURRENT mode draws, and which registered controls its plugin
          // is standing down right now. Both matter for the same question — "the
          // row is here in one mode and not the other, why?" — and they are the
          // two modes' whole difference: an editing mode's `drawn` is the full
          // inventory, while the normal view's is the ANDed subset. `groupsDrawn`
          // is the tab-level counterpart (a group drawing no rows is skipped).
          drawn: Object.fromEntries(
            builtInKeys
              .map((g) => ['builtin:' + g, drawnUnits('builtin:' + g, builtInGroups.get(g), true).map((u) => u.key)])
              .concat(extKeys.map((s) => ['ext:' + s, drawnUnits('ext:' + s, thirdPartyGroups.get(s), false).map((u) => u.key)])),
          ),
          stoodDown: Object.fromEntries(
            builtInKeys
              .map((g) => ['builtin:' + g, displayUnits(panelOrder.switches['builtin:' + g], builtInGroups.get(g), true)
                .filter((u) => !unitAvailable(u)).map((u) => u.key)])
              .concat(extKeys.map((s) => ['ext:' + s, displayUnits(panelOrder.switches['ext:' + s], thirdPartyGroups.get(s), false)
                .filter((u) => !unitAvailable(u)).map((u) => u.key)])),
          ),
          groupsDrawn: { workbench: builtInDraw, extensions: extDraw },
          // Compact mode, and WHICH clusters it is hiding. The rule drops a whole cluster when
          // its master switch is off, and "why is that block not here?" is otherwise answerable
          // only by reading this file — so it reports its own decision, the same way the two
          // editing modes do.
          compact: {
            on: minimal,
            // The surface: the docked panel is never compact, and this is how that is checked.
            surfaceStandalone: props.standalone === true,
            alertBar: !minimal,
            pages: pages.map((pg) => pg.id),
            // Which pages draw NO header inside the scroll flow. Compact mode moves every chip out
            // of that flow, so this is every page — and `tabStripPages` is the counterpart that
            // says where the entry point went instead. A page missing from BOTH lists would be a
            // page the user cannot open, which is the failure this pair exists to catch.
            headerlessPages: minimal ? pages.map((pg) => pg.id) : [],
            tabStripPages: minimal
              ? pages.filter((pg) => !compactPageAlwaysOpen(pg)).map((pg) => pg.id)
              : [],
            // Rows compact mode draws without their glyph — answerable, because "why is there no
            // icon beside 语言?" is otherwise a question for the source.
            // Which toggles share a row — the pairing is otherwise only visible in the layout.
            pairedToggleRows: !minimal ? [] : builtInKeys
              .map((g) => displayUnits(panelOrder.switches['builtin:' + g], builtInGroups.get(g), true))
              .concat(extKeys.map((src) => displayUnits(panelOrder.switches['ext:' + src], thirdPartyGroups.get(src), false)))
              .flatMap((units) => _pairToggleUnits(units).filter((row) => row.length === 2)
                .map((row) => row.map((u) => u.members[0].id))),
            iconless: !minimal ? [] : COMPACT_ICONLESS_ROWS.filter((id) =>
              allSwitches.some((sw) => sw.id === id)),
            droppedClusters: !minimal ? [] : builtInKeys
              .map((g) => displayUnits(panelOrder.switches['builtin:' + g], builtInGroups.get(g), true))
              .concat(extKeys.map((src) => displayUnits(panelOrder.switches['ext:' + src], thirdPartyGroups.get(src), false)))
              .flat()
              .filter((u) => _compactDropsCluster(u))
              .map((u) => u.key),
          },
        })
      } catch (_) {}

      // ── Alert bar (above tab content) ──
      const renderAlertBar = () => {
        if (panelAlerts.length === 0) return null
        const ar = ctx.get ? ctx.get('dshFlashAlerts') : undefined
        const severityStyle = (s) => {
          if (s === 'critical') return S.alertSeverityCritical
          if (s === 'error') return S.alertSeverityError
          if (s === 'warning') return S.alertSeverityWarning
          return S.alertSeverityInfo
        }
        // Fold identical alerts (same resolved title + message) into one row.
        // The panel is the one surface where a flood of duplicate lines is
        // noise; dropdown keeps the unmerged list.
        const merged = mergeAlertsForDisplay(panelAlerts)
        const dismissGroup = (alert) => {
          if (!ar) return
          if (alert._groupIds && alert._groupIds.length > 1) ar.dismissMany(alert._groupIds)
          else ar.dismissAlert(alert.id)
        }
        return h('div', { key: 'alert-bar', style: S.alertBar },
          ...merged.map((alert) =>
            h('div', {
              key: alert.id,
              style: { ...S.alertItem, ...severityStyle(alert.severity), cursor: 'pointer' },
              onClick: (e) => {
                // Don't open detail when the dismiss button was clicked
                if (e.target.tagName === 'BUTTON') return
                _showAlertDetail(alert)
              },
            },
              h('span', { style: S.alertItemIcon }, alert.icon || '⚠️'),
              h('span', { style: S.alertItemText, flex: 1 },
                typeof alert.title === 'function' ? alert.title() : alert.title,
                alert.message ? ': ' + (typeof alert.message === 'function' ? alert.message() : alert.message) : '',
                alert._groupCount > 1
                  ? h('span', { style: S.alertItemCount }, ' ×' + alert._groupCount)
                  : null,
              ),
              alert.dismissible !== false
                ? h('button', {
                    style: S.alertDismissBtn,
                    onClick: (e) => { e.stopPropagation(); dismissGroup(alert) },
                    title: t('alertDetailDelete'),
                  }, '×')
                : null,
            )
          ),
          merged.length > 1
            ? h('div', { style: S.alertDismissAllBar },
                h('button', {
                  style: S.alertDismissAllBtn,
                  onClick: () => { if (ar) ar.dismissAll() },
                }, t('alertDismissAll'))
              )
            : null,
        )
      }

      // ── Render the tab header for a given page ──
      const renderTabHeader = (page, pi) => {
        const isOpen = openTabs.has(page.id)
        const isLast = pi === pages.length - 1
        // Compact: NO tab header in the scroll flow at all. The chips that remain are drawn by
        // `renderCompactTabStrip()`, OUTSIDE the scroller — see the reason there. The Workbench
        // page has no chip even there: its controls ARE the panel, so a chip that only collapsed
        // them would be chrome for nothing, and `compactPageAlwaysOpen()` already means it can no
        // longer be collapsed, which is what makes drawing nothing safe rather than leaving a
        // page the user cannot fold.
        if (minimal) return null
        // Closed: standalone card. Open: top half of a joined card
        // (header + body share one border, no visual separation).
        const headerStyle = isOpen
          ? S.tabPageHeaderOpen
          : (isLast ? S.tabPageHeaderClosedLast : S.tabPageHeaderClosed)
        return h('div', {
          key: page.id,
          style: headerStyle,
          // The text header's identity, declared on EVERY render of it and never on anything
          // else. Compact mode must not show this row, and `_applyCompactCss()` hides it by
          // attribute so the rule holds even in a tree that did not re-render. `data-dsh-flash-tab`
          // is taken by the compact CHIP, which must stay visible — a different element, and the
          // reason this is a second name rather than a reuse.
          'data-dsh-flash-tab-header': '',
          onClick: () => toggleTab(page.id),
        },
          // While a notice is live for THIS tab, the title becomes the message:
          // same slot, same type scale, so nothing reflows beyond the text
          // itself. Four actions report here, hence the four `kind`s.
          orderNotice && orderNotice.tab === page.id
            ? h('span', { style: S.tabPageHeaderNotice }, _switchIcon(page.icon, S.switchIcon), ' ',
                t(orderNotice.kind === 'reset' ? 'orderResetDone'
                  : orderNotice.kind === 'visReset' ? 'visResetDone'
                  : orderNotice.kind === 'visSaved' ? 'visSaved' : 'orderSaved'))
            : h('span', { style: S.tabPageHeaderTitle }, _switchIcon(page.icon, S.switchIcon), ' ', page.label()),
          h('div', { style: S.tabPageHeaderRight },
            // ── Two modes, one control area ──────────────────────────────
            // Plan A: the two entry buttons sit side by side in the idle
            // state, and entering EITHER mode replaces the pair with
            // `✓ ↺`. The other mode's entry is simply not rendered — so the
            // modes are mutually exclusive by construction rather than by a
            // guard, and no state exists in which a row carries both a ▲▼ pair
            // and a hide box.
            //
            // Both modes therefore look identical in the header (`✓ ↺ ▶`);
            // what distinguishes them is the row body, which is unmistakable
            // (arrows vs check boxes) and also carried by each button's
            // tooltip.
            //
            // Visibility entry is on the LEFT, leaving `⇅` where it has been
            // since 1.0.14 — immediately left of the collapse chevron — so the
            // existing button does not move for users who never open the new
            // mode.
            page.order && orderable && !orderEdit
              ? h('button', {
                  type: 'button',
                  style: visibilityEdit ? S.orderIconBtnOn : S.orderIconBtn,
                  title: t(visibilityEdit ? 'visHint' : 'visEdit'),
                  'aria-label': t(visibilityEdit ? 'visDone' : 'visEdit'),
                  'aria-pressed': visibilityEdit ? 'true' : 'false',
                  onClick: (e) => {
                    e.stopPropagation()
                    ensureTabOpen(page.id)
                    const leaving = visibilityEdit
                    setVisibilityEdit((v) => !v)
                    if (leaving) {
                      setOrderNotice({ tab: page.id, kind: 'visSaved' })
                      setTimeout(() => setOrderNotice(null), 1600)
                    } else {
                      setOrderNotice(null)
                    }
                  },
                }, visibilityEdit ? '✓' : '◉')
              : null,
            // Reorder toggle — hidden while the visibility mode is open, which
            // is what makes the two mutually exclusive.
            page.order && orderable && !visibilityEdit
              ? h('button', {
                  type: 'button',
                  style: orderEdit ? S.orderIconBtnOn : S.orderIconBtn,
                  title: t(orderEdit ? 'orderHint' : 'orderEdit'),
                  'aria-label': t(orderEdit ? 'orderDone' : 'orderEdit'),
                  'aria-pressed': orderEdit ? 'true' : 'false',
                  onClick: (e) => {
                    e.stopPropagation()
                    ensureTabOpen(page.id)
                    const leaving = orderEdit
                    setOrderEdit((v) => !v)
                    if (leaving) {
                      setOrderNotice({ tab: page.id, kind: 'saved' })
                      setTimeout(() => setOrderNotice(null), 1600)
                    } else {
                      setOrderNotice(null)
                    }
                  },
                }, orderEdit ? '✓' : '⇅')
              : null,
            // Reset — ONE button, whose action depends on the mode that is
            // open, because each mode owns its own reset and neither may undo
            // the other's work. There is deliberately no combined "restore
            // everything": a user who tidied their order has not asked to see
            // their hidden rows again, and vice versa.
            page.order && orderable && editing
              ? h('button', {
                  type: 'button',
                  style: orderNotice && orderNotice.tab === page.id ? S.orderIconBtnOn : S.orderIconBtn,
                  title: t(visibilityEdit ? 'visReset'
                    : page.id === 'extensions' ? 'orderResetExt' : 'orderReset'),
                  'aria-label': t(visibilityEdit ? 'visResetShort' : 'orderResetShort'),
                  onClick: (e) => {
                    e.stopPropagation()
                    if (visibilityEdit) {
                      clearPanelHidden(page.id)
                      setOrderNotice({ tab: page.id, kind: 'visReset' })
                    } else {
                      clearPanelOrder(page.id)
                      setOrderNotice({ tab: page.id, kind: 'reset' })
                    }
                    bumpOrder()
                    setTimeout(() => setOrderNotice(null), 1600)
                  },
                }, '↺')
              : null,
            // Full-size triangle, same family as the cluster's fold control;
            // the open state is this glyph rotated, which keeps the CSS
            // transition and turns `▶` into the same `▼` the card uses.
            h('span', { style: isOpen ? S.tabPageChevronOpen : S.tabPageChevron }, '▶'),
          ),
        )
      }

      /** The compact panel's tab chips, in one fixed row ABOVE the scroller.
       *
       *  Compact mode used to draw each surviving chip inside the scroll flow, immediately above
       *  the page it switched. That put an entry point in the part of the panel that scrolls away:
       *  with a long list the Extensions chip — the ONLY way to reach a third-party plugin's rows
       *  at 176px, since the Changes page is not built here and the Workbench page is pinned open —
       *  ended up somewhere below the fold, which is not an entry point at all. So the chips leave
       *  the scroll flow and sit above it, where they cannot be scrolled out of reach.
       *
       *  The Workbench page is not in the row. `compactPageAlwaysOpen()` pins it open in this mode,
       *  so its chip would toggle nothing; a tab bar with one dead tab in it reads as a defect.
       *  `flex: none` on the row is what keeps it there — see `S.tabStrip`. */
      const renderCompactTabStrip = () => {
        if (!minimal) return null
        const chipPages = pages.filter((page) => !compactPageAlwaysOpen(page))
        // One page left means nothing to switch between, and the row would be pure chrome above
        // the only page the panel can show.
        if (chipPages.length === 0) return null
        return h('div', { style: S.tabStrip, role: 'tablist' },
          chipPages.map((page) => h('div', {
            key: page.id,
            // `tabChip` and `tabChipOpen` swap on this one element, so they must declare the SAME
            // keys (AGENTS.md: React diffs style objects key by key and a vanished key is written
            // as `''`). They do — verified by `check:overlay` section 26.
            style: Object.assign({}, openTabs.has(page.id) ? S.tabChipOpen : S.tabChip, S.tabStripChip),
            title: page.label(),
            role: 'tab',
            'aria-selected': openTabs.has(page.id) ? 'true' : 'false',
            'data-dsh-flash-focus': '',
            'data-dsh-flash-tab': page.id,
            onClick: () => toggleTab(page.id),
          }, _switchIcon(page.icon, S.switchIcon))),
        )
      }

      // ── Render the tab body for a given page (used in the scrollable body area) ──
      const renderTabBody = (page) => {
        // NO `key` here, and that is load-bearing rather than tidiness.
        //
        // The body is ALWAYS the second child of the page wrapper (`renderTabBody` is
        // the only caller, and the wrapper draws [header, body] positionally), so a key
        // buys nothing — while carrying `key: page.id` COLLIDED with the header, which
        // carries the very same id. React answers two siblings sharing a key with
        // "children may be duplicated and/or omitted", and it did exactly that: every
        // compact round trip that re-inserted the header left the previous header node
        // in the DOM. Compact mode hid the strays behind its CSS rule, so the mode
        // looked clean and the accumulation only became visible in the FULL panel —
        // "one more 工作台 tab header per toggle". MEASURED under jsdom + React 18.3.1
        // with the real bundle: 1 header → (compact on/off) 2 → 3 → 4, and React logged
        // `Encountered two children with the same key, workbench` on every commit that
        // added one. With the key removed the count stays at 1 for every round trip.
        //
        // `check:overlay` section 27 pins this: it renders the real panel tree and fails on any two
        // siblings that share a key, and on the body carrying one at all.
        return h('div', { style: minimal ? S.tabPageBodyMinimal : S.tabPageBodyJoined },
          page.id === 'workbench'
            ? builtInDraw.map((g, i) => renderBuiltInGroup(g, builtInGroups.get(g), i === 0))
          : page.id === 'extensions'
            ? extDraw.map((source, i) => renderExtGroup(source, thirdPartyGroups.get(source), i))
            : page.id === 'changes'
              ? registry.getChangelog().slice(-5).reverse().map((entry, i) =>
                  h('div', { key: entry.ts + '-' + i, style: S.changeLogEntry },
                    entry.icon
                      ? _switchIcon(entry.icon, S.changeLogIcon)
                      : null,
                    h('span', { style: S.changeLogLabel }, entry.label),
                    entry.oldDisplay
                      ? h('span', null,
                          h('span', { style: S.changeLogOld }, entry.oldDisplay),
                          h('span', { style: S.changeLogArrow }, ' → '),
                          h('span', { style: S.changeLogNew }, entry.newDisplay),
                        )
                      : h('span', { style: S.changeLogNew }, entry.newDisplay),
                  )
                )
              : null,
        )
      }

      // ── Navigate to a target switch — dual mechanism ────────────────────
      // Two paths carry the navigation signal, and both are needed:
      //
      //  1) _pendingNavTarget (module-level variable): read on MOUNT.
      //     Covers the case where the panel was not open and the component
      //     hasn't mounted yet — a DOM event would be lost because no
      //     listener exists.
      //
      //  2) 'dock-flash:navigate' CustomEvent: listened for on document.
      //     Covers the case where the panel IS already mounted — setting a
      //     module variable alone can't wake the component because it causes
      //     no re-render.
      //
      // Both paths converge on _doNavigate() below.

      var _doNavigate = function (targetId) {
        if (!targetId) return

        // Ensure the workbench tab is open (functional update reads latest state)
        setOpenTabs(function (prev) {
          if (prev.has('workbench')) return prev
          var n = new Set(prev); n.add('workbench'); return n
        })

        // Expand the system-alerts cluster if the target belongs to it
        var systemAlertSwitches = [
          'dsh-flash:system-alerts',
          'dsh-flash:alert-toast',
          'dsh-flash-ctx-mon:monitor-context',
          'dsh-flash-mem-mon:monitor-memory',
          'dsh-flash-net-mon:monitor-network',
        ]
        if (systemAlertSwitches.indexOf(targetId) >= 0) {
          setClusterFold(function (prev) {
            var foldKey = '\u0000cluster:system-alerts'
            var wasOpen = typeof prev[foldKey] === 'boolean' ? prev[foldKey] : false
            if (wasOpen) return prev
            var next = Object.assign({}, prev)
            next[foldKey] = true
            try { localStorage.setItem('dsh-flash:cluster-fold', JSON.stringify(next)) } catch (_) {}
            return next
          })
        }

        // Scroll to the target element after the tab/cluster state settles.
        // Two rAF frames: one for React to commit the state changes above,
        // one for the browser to paint the new DOM.  A small retry loop
        // handles the case where the panel has not yet finished mounting
        // (e.g. the component was just created by openView).
        var _scrollAttempts = 0
        var _maxScrollAttempts = 5
        function _tryScrollToSwitch() {
          var el = document.querySelector('[data-switch-id="' + targetId + '"]')
          if (el) {
            el.scrollIntoView({ behavior: 'smooth', block: 'center' })
            // Brief highlight
            el.style.transition = 'background 0.3s'
            el.style.background = 'color-mix(in srgb, var(--dsw-alias-state-business-primary, #4176e6) 20%, transparent)'
            setTimeout(function () {
              el.style.background = ''
            }, 1500)
            // If the target switch has a config() callback (monitor toggles),
            // invoke it so the user lands directly on the monitor configuration
            // page rather than just the toggle row.
            if (registry) {
              var sw = registry.getSwitches().find(function (s) { return s.id === targetId })
              if (sw && typeof sw.config === 'function') {
                try { sw.config() } catch (_) {}
              }
            }
          } else if (++_scrollAttempts < _maxScrollAttempts) {
            requestAnimationFrame(_tryScrollToSwitch)
          }
        }
        requestAnimationFrame(function () {
          requestAnimationFrame(_tryScrollToSwitch)
        })
      }

      useEffect(function () {
        // Track the last navigation seq processed by this component instance,
        // so whichever path fires first consumes the navigation and the second
        // is a no-op (preventing double-fire when both paths are active).
        var _lastNavSeq = 0

        // Path 1: check the module-level variable on mount.  This covers the
        // "panel was not open" case — the component just mounted, so the
        // variable is set and no DOM event listener existed to receive it.
        if (_pendingNavTarget) {
          _lastNavSeq = _navSeq
          var targetId = _pendingNavTarget
          _pendingNavTarget = null
          // Defer one frame so the rest of the mount (including layout) can
          // settle before we start flipping tabs and scrolling.
          requestAnimationFrame(function () { _doNavigate(targetId) })
        }

        // Path 2: listen for the CustomEvent.  This covers the "panel is
        // already mounted" case — the variable was set but this effect has
        // already run, so the DOM event is the only way to reach us.
        var handleNavigate = function (e) {
          var seq = e.detail && e.detail.seq
          if (seq && seq <= _lastNavSeq) return   // already processed
          var targetId = e.detail && e.detail.switchId
          if (!targetId) return
          _lastNavSeq = seq || _navSeq
          _pendingNavTarget = null   // consumed — prevent double-fire on remount
          _doNavigate(targetId)
        }

        document.addEventListener('dock-flash:navigate', handleNavigate)
        return function () {
          document.removeEventListener('dock-flash:navigate', handleNavigate)
        }
      }, [])

      return h('div', {
        key: 'qcp-' + localeKey,
        // Compact mode narrows the panel ITSELF, and that is the only width this plugin owns.
        // The docked panel lives in dock-base's sidebar, whose width is dock-base's business —
        // `ViewDefinition` has no width field and `WorkbenchLayout` has no width field, so there is
        // no supported lever to ask for a narrower pane (checked in dock-base's own contract, not
        // assumed). What we CAN do is stop filling it: the root is capped at the compact width and
        // centred, so the compact panel reads as a narrow column wherever it is mounted. In the
        // standalone floating panel this is a no-op (the container is already that wide).
        // `width: 100%` BEFORE the cap, and it is load-bearing: in dock-base's flex COLUMN the
        // root's width comes from the cross axis, and `margin: auto` cancels the stretch — so with
        // only `maxWidth` the root falls back to its content width (MEASURED: 2px, borders alone,
        // in an empty pane). `width: 100%` capped at 176 then gives 176 in a wide pane and the
        // pane's own width in a narrow one (MEASURED: 176 centred in 320, 150 in 150).
        style: minimal
          ? { ...S.root, width: '100%', maxWidth: COMPACT_PANEL_WIDTH, margin: '0 auto' }
          : S.root,
        'data-dsh-plugin': 'dsh-flash',
        'data-dsh-surface': 'floating-window',
      },
        // ── Compact tab strip (fixed, outside the scroller) ──
        //    Nothing in compact mode may live inside the scroll flow that is also an entry point,
        //    so the chips are the one thing above the body. `null` in the full panel, where each
        //    page's header is already its tab and sits with its own body.
        renderCompactTabStrip(),
        // ── Scrollable section: alert bar + per-tab (header + body) ──
        //    Each tab header is immediately followed by its body when open,
        //    forming a single visual card. Only the panel title bar
        //    (dock-base header or standalone floatingHead) stays fixed above.
        h('div', {
          style: minimal ? S.panelBodyMinimal : S.panelBody,
          ...(minimal ? { className: 'dsh-flash-compact-scroll' } : {}),
        },
          // No alert bar in compact mode (chosen deliberately): it is a text surface, and the
          // alerts themselves are still one click away in the full panel.
          minimal ? null : renderAlertBar(),
          pages.map((page, pi) => {
            // `compactPageAlwaysOpen` is the other half of the missing header: a page with no
            // header must not be a page that can be collapsed, or its rows would be unreachable.
            var isOpen = openTabs.has(page.id) || compactPageAlwaysOpen(page)
            return h('div', { key: page.id },
              renderTabHeader(page, pi),
              isOpen ? renderTabBody(page) : null,
            )
          }),
        ),
        // ── Patch editor mount ── always in the tree so `_openPatchEditor` can
        //    root into it. It is absolute inside the root's stacking context, so
        //    the editor covers the panel's own content, not the whole viewport.
        h('div', { id: 'dsh-flash-patch-mount', style: S.patchMount }),
        // ── Active-alert list mount ── the in-panel full-screen list, as tall
        //    as the panel itself (not a 90vw modal), exactly like the patch
        //    editor. It is always in the tree so `_showAlertList` can build the
        //    list DOM into it and flip its `display` on open.
        h('div', { id: 'dsh-flash-alertlist-mount', style: S.alertListMount }),
      )
    }
//#endregion ───────────────────────────────────────────────────────────────────

    // ═══════════════════════════════════════════════════════════════════════
    // ── Standalone floating panel (no dock-base required) ───────────────
    // ═══════════════════════════════════════════════════════════════════════
//#region StandaloneMode ───────────────────────────────────────────────────────
    // When dock-base is not installed, dsh-flash mounts its own trigger
    // button and floating panel directly into the DOM. This provides access
    // to all non-layout switches (theme, language, fullscreen,
    // session-log-download, skin) without the workbench infrastructure.

    /** Publish a console hook, loudly if it cannot be published.
     *
     *  A hook exists so a failure can be NAMED instead of guessed at, so one
     *  that silently fails to register defeats its own purpose. `overlayProbe`
     *  was once declared inside another function by mistake: the assignment
     *  threw `ReferenceError`, a bare `catch (_) {}` ate it, and the only
     *  symptom was a missing global with nothing in the console — a detour a
     *  single warning would have cut short. */
    function _exposeHook(name, fn) {
      try {
        window[name] = fn
      } catch (e) {
        console.warn('[dsh-flash] console hook ' + name + ' could not be registered:', e)
      }
    }
    /** Live overlay state, published for the console hook.
     *
     *  The probe and the overlay itself live in different scopes on purpose:
     *  the overlay's DOM and offset belong to `mountStandaloneSlotTrigger`'s
     *  closure, while the probe must be reachable from `apply()` so it can be
     *  registered at startup. Rather than hoist the overlay's state (which the
     *  drag handlers read on every mousemove) this single object crosses the
     *  boundary, and the inner scope updates it in place.
     *
     *  It exists because reading these through the DOM is not possible: the
     *  probe has to report WHY nothing is showing, and the element's absence
     *  from the DOM is the very thing being diagnosed. */
    var _overlayState = {
      position: null,        // currentPosition, as the trigger switch reports it
      el: null,              // the mounted button, or null
      offset: null,          // { dx, dy }
      freeOffset: null,      // free-mode seed { x, y }, window-absolute, as resolved
      offsetSource: null,    // 'host' | 'localStorage/default'
      anchorAdopted: false,  // the ResizeObserver is attached to a live viewport
      anchorWatcher: 'none', // 'none' | 'waiting-for-anchor' | 'adopted'
      size: null,            // the size actually in effect (clamped for the position)
      sizeStored: null,      // what the user stored, before clamping
      sizeRange: null,       // { min, max } for the selected position
      layer: null,           // stacking level of the PANEL; the button is this + 1
      opacity: null,         // rest opacity of the overlay button
      opacityHovered: false, // whether the pointer is over it right now
      menuOpen: false,       // the right-click menu is on screen
      dragging: false,       // mirrored from the closure: forces the button solid
    }

    /** Overlay layer and rest-opacity presets.
     *
     *  Declared HERE, in the factory's own closure, and deliberately not beside
     *  the menu that renders them. Two consumers need them and they live in
     *  different scopes: `mountStandaloneSlotTrigger` draws the rows, while
     *  `_migrateLocalToHost` needs the list to tell a value the user chose from
     *  one a previous build's presets produced. Declaring them inside the
     *  standalone function made the migration throw `ReferenceError`, which its
     *  own `.catch` swallowed — so the entire host-preference load silently
     *  failed and every host-stored setting reverted to its default. That is the
     *  same shape as the `_exposeHook` trap documented above, which is why the
     *  lists sit at the widest scope that needs them rather than the nearest.
     *
     *  The presets are ordered by the MEASURED host UI, and what matters is a
     *  STACKING CONTEXT, not a list of numbers. Two earlier passes got this wrong
     *  by reading z-index values off elements that never compete:
     *
     *    - DSH's modal UI is mounted into `._portal_1nxmc_44`, which is
     *      `position: fixed; z-index: 1100`. That declaration CREATES a stacking
     *      context, so its children paint as one group. The mask
     *      (`._mask_w1urq_14`) has **no z-index at all** and the dialog
     *      (`._dialog_w1urq_22`) has `z-index: 1` — both are meaningless against
     *      anything outside the portal, and neither can be outranked separately.
     *      The ONLY host number a sibling button competes with here is **1100**.
     *      An earlier pass modelled this as "two host bands, 1100 and 1000, with
     *      no gap between them": that was reasoning about the wrong elements. 1050
     *      does clear 1000, but still loses to the portal's 1100 — which is why it
     *      covered the settings mask.
     *    - Overlays that are NOT in the portal declare their own z-index:
     *      `dsh-client-ui-chat`'s stat panel (`.bRhRbq_panel`, 1100) and
     *      `dock-base`'s `.dsh-wb-settings-overlay` (1100; dock-base is not under
     *      `@deepseek-ai` and was missed on the first pass). Its
     *      `.dsh-wb-menu` is 1000.
     *
     *  The ceiling to stay under is therefore **1100**, with the host's menus at
     *  1000 as the next band down. A preset meant to go under all of it must be
     *  strictly below 1000, not merely below 1100. */
    var LAYER_PRESETS = [
      // Under EVERY host layer (portal 1100, chat panel 1100, dock-base settings
      // 1100, host menus 1000), and below DSH's own in-content chrome as well.
      // The "stay out of the way" choice. 9 rather than ~900 because the gap
      // between "above page content" and 1000 is wide and the low end is where a
      // value cannot surprise anything: DSH's z-index census tops out at single
      // digits for ordinary chrome, so 9 still clears the panel's own
      // `z-index: 10` sibling case while staying far below every host overlay.
      { value: 9, label: '9' },
      { value: 1150, label: '1150' },   // DEFAULT: clear of DSH and dock-base
      { value: 2000, label: '2000' },   // clear with headroom
    ]
    var OPACITY_PRESETS = [
      { value: 0.55, label: '0.55' },   // what the hardcoded value always was
      { value: 0.7, label: '0.70' },
      { value: 0.85, label: '0.85' },
      { value: 1, label: '1.00' },
    ]
    /** The localStorage keys behind those two lists, hoisted with them for the
     *  same reason: `_migrateLocalToHost` compares a stored value against the
     *  presets, and a key declared in the standalone scope threw there. */
    var _layerStoreKey = 'dsh-flash:trigger-layer'
    var _opacityStoreKey = 'dsh-flash:overlay-opacity'
    /** The defaults those two lists ship with, hoisted for a third reason: the
     *  preference migration must know whether the host is still sitting at its
     *  DEFAULT before it may let a cached value override it. Without that test it
     *  cannot tell "the host has never been configured" from "the host holds a
     *  value the user deliberately chose", and it would overwrite the latter with
     *  whatever a stale cache happened to contain. */
    var DEFAULT_TRIGGER_LAYER = 1150
    var DEFAULT_OVERLAY_OPACITY = 0.55

    // ── The alert surfaces' layer band ──────────────────────────────────────
    // The toast, the alert dropdown and the alert detail modal are BODY-LEVEL
    // surfaces that float above the standalone panel, and the panel's level is
    // the user's `triggerLayer` — so this band is DERIVED from it, exactly like
    // `panelLayer()` / `triggerLayerOfButton()` / `layerOfMenu()`, one step
    // above that trio. A literal is what broke: a fixed 1200 sat BELOW the
    // shipped 2000 preset, so picking 2000 put the panel on top of the toast
    // and of the dropdown anchored to the trigger.
    //
    // The floor is the host's own notice band. DSH puts its Toast at 1100 for a
    // stated reason — above the 1000 the image-lightbox backdrop uses, so a
    // failure reported while a preview is open stays readable — and a
    // notification the user cannot see is worse than a panel that is covered.
    // The floor only binds at the "stay out of the way" preset (9), where a
    // bare `triggerLayer + 3` would bury every alert under all host chrome.
    var ALERT_LAYER_FLOOR = 1100
    /** Mirrors `triggerLayer` for this band. Its ONE writer is
     *  `applyTriggerLayer()` in the standalone closure; workbench mode never
     *  mounts that closure and keeps this default, where the panel belongs to
     *  dock-base (`z-index: 10`) and cannot reach the band anyway. */
    var _alertLayerSetting = DEFAULT_TRIGGER_LAYER
    function alertLayerBase() { return Math.max(_alertLayerSetting + 3, ALERT_LAYER_FLOOR) }
    function layerOfAlertDropdown() { return alertLayerBase() }
    function layerOfToast() { return alertLayerBase() + 1 }
    /** A modal sits far above the band: it must clear every non-modal surface a
     *  plugin could park in between. */
    function layerOfAlertDetail() { return alertLayerBase() + 1000 }

    /** Console hook: `dshFlashHeaders()` answers "what IS that extra header?".
     *
     *  It exists because this defect was diagnosed three times from the shape of
     *  the source and three times wrongly. A header is not a name in the code, it
     *  is a box on screen, so this reads the boxes: every dsh-flash container,
     *  and inside each one the short, wide nodes whose text starts with a page
     *  name. That is the shape of a tab header whether React drew it, an orphan
     *  drew it, or something else did.
     *
     *  Deliberately NOT a dump. It reports the leaf facts a diagnosis needs —
     *  which container, how wide, is it the compact chip or a text header — and
     *  nothing else, so it can be pasted into a report as it stands. */
    function headerProbe() {
      var names
      try {
        names = [t('builtinGroup'), t('thirdPartyGroup'), t('recentChange')]
      } catch (_) {
        names = []
      }
      var out = {
        clientVersion: CLIENT_VERSION,
        compactPanel: _compactPanel(),
        // Whether the panel component re-rendered, and what it decided last time it did. Read
        // this together with the containers below: `minimal: true` next to a container holding a
        // `text` header would mean two trees, while a `renders.standalone` that does not climb
        // across toggles means the floating tree never re-rendered at all.
        renders: { count: _renderCount, last: _renderSeen },
        containers: [],
      }
      var nodes
      try {
        nodes = document.querySelectorAll('[data-dsh-plugin]')
      } catch (_) {
        return out
      }
      for (var i = 0; i < nodes.length; i++) {
        var el = nodes[i]
        var attr = el.getAttribute('data-dsh-plugin') || ''
        // This probe is scoped to the core's OWN surfaces only (the standalone
        // ⚡ root and its floating panel), never `dsh-flash-*` companion roots
        // like dsh-flash-ctx-mon — the two exact values this package sets.
        if (attr !== 'dsh-flash' && attr !== 'dsh-flash-standalone') continue
        var box = el.getBoundingClientRect()
        var rec = {
          surface: attr,
          w: Math.round(box.width),
          h: Math.round(box.height),
          display: el.style.display || '(inherited)',
          compactBtn: !!el.querySelector('[data-dsh-flash-compact]'),
          // How many text header rows are in the DOM at all, hidden or not. The `headers` list
          // below is measured from the box, so a row the CSS invariant hid measures 0×0 and is
          // dropped — which would report "nothing drawn" for BOTH "React never drew it" and "React
          // drew it and CSS is masking a tree that did not re-render". Those are different bugs.
          hdrNodes: (function () {
            try { return el.querySelectorAll('[data-dsh-flash-tab-header]').length } catch (_) { return -1 }
          })(),
          headers: [],
        }
        var divs = el.querySelectorAll('div')
        for (var j = 0; j < divs.length && rec.headers.length < 12; j++) {
          var d = divs[j]
          var dr = d.getBoundingClientRect()
          // A tab header is a short, wide row. The height window also drops
          // anything collapsed or unmounted, which cannot be what is on screen.
          if (dr.height < 20 || dr.height > 48) continue
          var txt = (d.textContent || '').replace(/\s+/g, ' ').trim()
          if (!txt) continue
          var named = false
          for (var k = 0; k < names.length; k++) {
            if (names[k] && txt.indexOf(names[k]) === 0) { named = true; break }
          }
          if (!named) continue
          rec.headers.push({
            text: txt.slice(0, 14),
            w: Math.round(dr.width),
            h: Math.round(dr.height),
            chip: d.hasAttribute('data-dsh-flash-tab') ? 'chip' : 'text',
          })
        }
        out.containers.push(rec)
      }
      // The verdict, stated once, in the order the causes have to be ruled out. Reading the
      // fields above and joining them up is the part that kept going wrong, so the probe does
      // it and the user pastes one line.
      var copies = 0
      try { copies = (typeof window === 'object' && window.dshFlashCopies) ? window.dshFlashCopies.length : 1 } catch (_) {}
      out.copies = copies
      var visible = out.containers.filter(function (c) { return c.display !== 'none' })
      var textHeaders = 0
      var hdrNodes = 0
      visible.forEach(function (c) {
        c.headers.forEach(function (hd) { if (hd.chip === 'text') textHeaders++ })
        if (c.hdrNodes > 0) hdrNodes += c.hdrNodes
      })
      // A text header that is still DISPLAYED now means the CSS rule failed to match, not that the
      // tree went stale — the rule is unconditional while the mode is on. So this branch changed
      // meaning, and saying the old thing would send the next reader down the wrong path again.
      out.verdict =
        copies > 1 ? 'COPIES: ' + copies + ' copies of this bundle are loaded — each owns its own preference, so a button only flips its own'
        : out.compactPanel && visible.length > 1 ? 'CONTAINERS: ' + visible.length + ' panels are on screen — the sweep is not running, so this bundle is not the one serving the page'
        : out.compactPanel && textHeaders > 0 ? 'CSS-NOT-MATCHING: compact is ON and a text header is still DISPLAYED, so the invariant rule is not reaching it — ' + JSON.stringify(out.containers.map(function (c) { return [c.surface, c.w, c.hdrNodes] }))
        : !out.compactPanel && textHeaders > 0 ? 'NORMAL: compact is OFF, so text headers are correct — what is on screen is not this mode'
        : !out.compactPanel ? 'NORMAL: compact is OFF'
        : hdrNodes > 0 ? 'HIDDEN-BY-CSS: compact is ON, ' + hdrNodes + ' header row(s) still in the DOM and hidden by the rule (tree rendered ' + out.renders.count.standalone + 'x, last minimal=' + out.renders.last.minimal + ') — the rule is load-bearing here'
        : 'CLEAN: compact is ON, no text header in the DOM at all'
      return out
    }

    /** Console hook: `dshFlashOverlay()` answers "why is the floating
     *  trigger not showing?" in one line, instead of leaving it to be
     *  inferred from the DOM. Every failure this feature can have is a
     *  silent one — not selected, no anchor, no element — so each is named. */
    function overlayProbe() {
      var currentPosition = _overlayState.position
      var overlayEl = _overlayState.el
      var overlayOffset = _overlayState.offset
      var candidates = []
      try {
        var found = document.querySelectorAll('div[class*="_scrollBody"]')
        for (var i = 0; i < found.length; i++) {
          var el = found[i]
          var rect = el.getBoundingClientRect()
          candidates.push({
            cls: String(el.className).slice(0, 40),
            overflowY: getComputedStyle(el).overflowY,
            rect: { x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.width), h: Math.round(rect.height) },
            clientWidth: el.clientWidth,
            gutter: Math.round(rect.width - el.clientWidth),
            scrollable: el.scrollHeight > el.clientHeight,
          })
        }
      } catch (_) {}
      var vp = conversationViewport()
      return {
        // First field on purpose: before reading any diagnosis, confirm WHICH
        // build produced it. A stale bundle is the one failure that makes every
        // other reading here meaningless.
        clientVersion: CLIENT_VERSION,
        selectedPosition: currentPosition,
        isOverlaySelected: currentPosition === 'conversation.overlay',
        overlayElMounted: !!overlayEl,
        overlayElInDom: !!(overlayEl && overlayEl.parentNode),
        overlayElDisplay: overlayEl ? overlayEl.style.display : null,
        overlayElRect: overlayEl ? (function () {
          var r = overlayEl.getBoundingClientRect()
          return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }
        })() : null,
        offset: overlayOffset,
        /** Free-mode seed (window-absolute `{x, y}`), as RESOLVED, mirrored into
         *  `_overlayState` (like `offset`) because this probe is at a scope that
         *  cannot see the closure's local `freeOffset`. A seed, not a drawing:
         *  the button's drawn position clamps either way, so only the resolved
         *  offset tells the healthy build from the vertical-only-drag one. */
        freeOffset: _overlayState.freeOffset,
        freeHostRaw: (function () { try { var h = _hostPrefs && _hostPrefs.triggerFreeOffset; return h && typeof h === 'object' ? h : { type: typeof h, val: h } } catch (e) { return { probeErr: String(e) } } })(),
        freeLocalRaw: (function () { try { var l = JSON.parse(localStorage.getItem('dsh-flash:free-offset') || 'null'); return l } catch (e) { return { localErr: String(e) } } })(),
        offsetSource: (_hostPrefs && (_hostPrefs.triggerOverlayOffset || _hostPrefs.triggerSize))
          ? 'host' : 'localStorage/default',
        // Size is reported as THREE facts, because they can legitimately
        // disagree: what is stored, what the selected position allows, and what
        // is actually on screen. A user who set 64 on the overlay and then
        // switched to a slot position sees 48 here and should be able to read
        // why rather than guess.
        triggerSize: _overlayState.size,
        triggerSizeStored: _overlayState.sizeStored,
        triggerSizeRange: _overlayState.sizeRange,
        sizeSource: (_hostPrefs && _hostPrefs.triggerSize) ? 'host' : 'localStorage/default',
        // The right-click menu's two settings, plus whether it is open — the
        // menu is imperative DOM, so "why is it not there" needs an answer that
        // does not require reproducing the right-click.
        triggerLayer: _overlayState.layer,
        overlayOpacity: _overlayState.opacity,
        overlayOpacityHovered: _overlayState.opacityHovered,
        /** The shared drag flag. Exposed because `dragging` is a SINGLETON that
         *  forces the button solid — if it is ever left stuck true, the symptom
         *  is "my opacity setting does nothing", and nothing else would say so.
         *  (Same class of bug as `dragSource`, a stale singleton for the same
         *  reason: a throw in one handler left the state set.) Mirrored into
         *  `_overlayState` because this probe is at module scope and cannot see
         *  the closure's locals — the split that caused three separate
         *  "it says it is not mounted" defects. */
        dragging: _overlayState.dragging,
        menuOpen: _overlayState.menuOpen,
        opacitySource: (_hostPrefs && _hostPrefs.overlayOpacity) ? 'host' : 'localStorage/default',
        /** Where the layer value came from, side by side. The three can
         *  legitimately disagree, and a disagreement IS the defect: the host is
         *  read FIRST, so a host value the user never chose silently beats the
         *  pick still sitting in the cache. Reporting only the resolved number
         *  would hide exactly that. */
        triggerLayerSources: {
          host: (_hostPrefs && typeof _hostPrefs.triggerLayer === 'number') ? _hostPrefs.triggerLayer : null,
          cache: (function () { try { return localStorage.getItem('dsh-flash:trigger-layer') } catch (_) { return null } })(),
          resolved: _overlayState.layer,
        },
        /** The panel's OWN DOM z-index. "The menu says 9" and "the element
         *  carries 9" are different facts, and only the second one stacks. */
        panelLayer: (function () {
          try {
            var p = document.querySelector('[data-dsh-plugin="dsh-flash-standalone"]')
            if (!p) return null
            var pcs = null
            try { pcs = getComputedStyle(p) } catch (_) {}
            return { style: p.style.zIndex, computed: pcs ? pcs.zIndex : null, display: p.style.display }
          } catch (_) { return null }
        })(),
        /** What a CLICK at the button's centre actually hits.
         *
         *  An element's z-index only competes INSIDE its own stacking context, so
         *  "the mask is 1000 and the panel is 9, why is the mask not on top" is
         *  not answerable from those two numbers alone. Siblings in one context
         *  compare directly; an element nested in a context compares only against
         *  that context. `elementFromPoint` asks the browser the question that
         *  actually matters, and the top few candidates are returned so the answer
         *  is a reading rather than a hypothesis. */
        hitTest: (function () {
          var el = _overlayState.el
          if (!el || typeof document.elementFromPoint !== 'function') return null
          var r = null
          try { r = el.getBoundingClientRect() } catch (_) { return null }
          if (!r || !r.width) return null
          var cx = Math.round(r.left + r.width / 2)
          var cy = Math.round(r.top + r.height / 2)
          var describe = function (n) {
            if (!n) return null
            var cs = null
            try { cs = getComputedStyle(n) } catch (_) {}
            return {
              tag: String(n.tagName || '').toLowerCase(),
              id: n.id || '',
              cls: String(n.className || '').slice(0, 60),
              zIndex: cs ? cs.zIndex : null,
              position: cs ? cs.position : null,
              pointerEvents: cs ? cs.pointerEvents : null,
            }
          }
          var list = []
          try {
            list = (typeof document.elementsFromPoint === 'function')
              ? document.elementsFromPoint(cx, cy)
              : [document.elementFromPoint(cx, cy)]
          } catch (_) { list = [] }
          var stack = []
          for (var i = 0; i < list.length && i < 4; i++) stack.push(describe(list[i]))
          return {
            at: { x: cx, y: cy },
            buttonZIndex: el.style ? el.style.zIndex : null,
            buttonIsOnTop: !!(list[0] && (list[0] === el || (el.contains && el.contains(list[0])))),
            top: stack[0] || null,
            stack: stack,
          }
        })(),
        anchorFound: !!vp,
        anchorRect: vp ? { x: Math.round(vp.rect.x), y: Math.round(vp.rect.y), w: Math.round(vp.rect.width), h: Math.round(vp.rect.height) } : null,
        anchorGutter: vp ? Math.round(vp.gutter) : null,
        // Acquisition is reported separately from the anchor, because "the
        // anchor exists" and "the button is watching the anchor" are different
        // facts and only the second one keeps the button in place.
        anchorAdopted: _overlayState.anchorAdopted,
        anchorWatcher: _overlayState.anchorWatcher,
        rail: (function () { var p = turnRailProbe(); return { visible: p.visible, reason: p.reason, count: p.count } })(),
        candidates: candidates,
        verdict: currentPosition !== 'conversation.overlay'
          ? 'this position is NOT selected — pick "Conversation top-right" in the trigger-position switch'
          : !overlayEl ? 'selected but NOT mounted — applyTrigger() did not run or mountOverlayTrigger() threw; check the console for a [dsh-flash] error'
          : !vp ? 'mounted, but NO ANCHOR yet: no visible div[class*="_scrollBody"] with overflow-y auto/scroll. The watcher is retrying — open a conversation, then re-run this.'
          : overlayEl.style.display !== 'flex' ? 'anchor found but the button is still ' + overlayEl.style.display + ' — positionOverlayTrigger() did not run after the anchor appeared'
          : 'ok — element ' + overlayEl.style.display + ' at ' + overlayEl.style.left + ',' + overlayEl.style.top,
      }
    }

    function mountStandaloneSlotTrigger(ctx, registry) {
      // ═══════════════════════════════════════════════════════════════════════
      // ── Standalone floating panel (no dock-base required) ───────────────
      // ═══════════════════════════════════════════════════════════════════════
      // The ⚡ trigger button is injected into one of several DSH UI slots.
      // The user can switch positions via the "trigger-position" switch.
      // Clicking the trigger opens a floating QuickControlPanel.

      // ── Trigger position configuration ──
      var _posStoreKey = 'dsh-flash:trigger-position'
      var TRIGGER_POSITIONS = [
        { value: 'input.left',        slot: 'conversation.input.left',                   label: L('triggerInputLeft'),          style: 'input' },
        { value: 'input.right',       slot: 'conversation.input.right',                  label: L('triggerInputRight'),         style: 'input' },
        { value: 'session.header',    slot: 'conversation.session.header.actions',       label: L('triggerSessionHeader'),      style: 'header' },
        { value: 'header.utils',      slot: 'conversation.session.header.utilities',     label: L('triggerSessionHeaderUtils'), style: 'header' },
        // No `slot`: this one is a floating overlay anchored to the conversation
        // viewport, not a slot injection. Absence of `slot` is what selects the
        // overlay path in applyTrigger(), and what makes injectTrigger() refuse
        // it — so the position has exactly one mount path.
        { value: 'conversation.overlay', label: L('triggerConversationOverlay'), style: 'overlay' },
        // Also no `slot`: this is a second independent overlay, free-floating in
        // window-absolute coordinates. It deliberately shares the overlay mount
        // path but NOT the corner-relative offset model — it is positioned from
        // `freeOffset` and clamped to the WINDOW, not anchored to the
        // conversation viewport (it stays visible with no session open).
        { value: 'viewport.free', label: L('triggerViewportFree'), style: 'overlay' },
      ]

      /** Host first once it has answered, localStorage until then — same rule
       *  as the panel order. Either source is validated against the list, so a
       *  stored value naming a slot that no longer exists falls back rather
       *  than injecting into nothing. */
      function loadTriggerPosition() {
        var valid = function (raw) {
          return raw && TRIGGER_POSITIONS.some(function (p) { return p.value === raw }) ? raw : null
        }
        var fromHost = valid(_hostPrefs && _hostPrefs.triggerPosition)
        if (fromHost) return fromHost
        try {
          var local = valid(localStorage.getItem(_posStoreKey))
          if (local) return local
        } catch (_) {}
        return 'input.right'
      }
      function saveTriggerPosition(pos) {
        savePrefs(_prefCtx, { triggerPosition: pos }, function () {
          try { localStorage.setItem(_posStoreKey, pos) } catch (_) {}
        })
      }

      // ── Preference subscriptions owned by THIS mount ───────────────────
      //   `_subscribePrefs` pushes into a module-level array and hands back a
      //   disposer. Every subscription this closure makes used to drop that
      //   disposer on the floor, so each standalone mount leaked one listener
      //   per subscription — and a listener whose closure is dead still fires
      //   forever. `panelHost.claim()` / `release()` tear this mount down and
      //   build a FRESH closure, so the count grew on every detach/re-attach
      //   cycle. Registering here means the teardown below can dispose all of
      //   them, which is what makes the cycle actually clean.
      var _prefUnsubs = []
      function subscribePrefsHere(fn) {
        try {
          var off = _subscribePrefs(fn)
          if (typeof off === 'function') _prefUnsubs.push(off)
        } catch (_) {}
      }

      // ── Overlay trigger: where the user dragged it to ──────────────────
      // Stored as an OFFSET from the conversation viewport's top-right corner,
      // not as absolute coordinates. That is the whole point of anchoring to
      // the conversation: opening the right sidebar, dragging the sash or
      // resizing the window moves the corner, and the trigger follows it
      // instead of being left behind in whatever empty space the layout
      // change created.
      //
      // Both components measure INWARD from that corner, so the default sits
      // 8px inside it and a larger value moves the button further in.
      var OVERLAY_EDGE = 8
      var OVERLAY_POS_KEY = 'dsh-flash:overlay-offset'
      var overlayOffset = null

      function loadOverlayOffset() {
        var fromHost = _hostPrefs && _hostPrefs.triggerOverlayOffset
        var raw = (fromHost && typeof fromHost === 'object') ? fromHost : null
        if (!raw) {
          try { raw = JSON.parse(localStorage.getItem(OVERLAY_POS_KEY) || 'null') } catch (_) { raw = null }
        }
        var ok = function (v) { return typeof v === 'number' && isFinite(v) && v >= 0 }
        if (raw && ok(raw.dx) && ok(raw.dy)) return { dx: raw.dx, dy: raw.dy }
        return { dx: OVERLAY_EDGE, dy: OVERLAY_EDGE }
      }
      function saveOverlayOffset(next) {
        overlayOffset = next
        _overlayState.offset = next
        savePrefs(_prefCtx, { triggerOverlayOffset: next }, function () {
          try { localStorage.setItem(OVERLAY_POS_KEY, JSON.stringify(next)) } catch (_) {}
        })
      }

      overlayOffset = loadOverlayOffset()
      _overlayState.offset = overlayOffset

      /** Same ordering problem as the size, and the same two-part fix: the host
       *  round trip starts before this closure exists, so the immediate call is
       *  what actually adopts an already-answered host value, and the
       *  subscription covers one that answers later. This one is a user-made
       *  POSITION, so losing it silently relocates the button rather than merely
       *  resizing it. */
      function adoptHostOffset() {
        var hostOffset = _hostPrefs && _hostPrefs.triggerOverlayOffset
        if (!hostOffset || typeof hostOffset !== 'object') return
        var ok = typeof hostOffset.dx === 'number' && typeof hostOffset.dy === 'number' &&
          isFinite(hostOffset.dx) && isFinite(hostOffset.dy)
        if (!ok) return
        if (overlayOffset && overlayOffset.dx === hostOffset.dx && overlayOffset.dy === hostOffset.dy) return
        overlayOffset = { dx: hostOffset.dx, dy: hostOffset.dy }
        _overlayState.offset = overlayOffset
        positionOverlayTrigger()
      }
      subscribePrefsHere(adoptHostOffset)
      adoptHostOffset()

      // ── Free-floating trigger offset ──────────────────────────────────
      // The `viewport.free` position is window-absolute: the button's left/top
      // ARE the offset, so it is stored as `{x, y}` rather than the
      // corner-relative `{dx, dy}` of `conversation.overlay`. It is a
      // DELIBERATELY SEPARATE storage — own localStorage key and own host pref —
      // and the two models never read each other. A free button starts at the
      // window's top-right, 8px off the edge, so it does not land on top of the
      // corner-relative button if the user has both mounted at once.
      var FREE_POS_KEY = 'dsh-flash:free-offset'
      var freeOffset = null

      function loadFreeOffset() {
        var fromHost = _hostPrefs && _hostPrefs.triggerFreeOffset
        var raw = (fromHost && typeof fromHost === 'object') ? fromHost : null
        if (!raw) {
          try { raw = JSON.parse(localStorage.getItem(FREE_POS_KEY) || 'null') } catch (_) { raw = null }
        }
        var ok = function (v) { return typeof v === 'number' && isFinite(v) }
        // A stored {x:0, y:0} is corruption, not a position: the draw clamp
        // floors both axes at OVERLAY_EDGE (8), so no button a user actually
        // dragged was ever saved as (0,0). It is exactly the garbage the old
        // free-drag accumulation bug persisted, and it would otherwise override
        // a valid position that is still in localStorage on every reload.
        if (raw && ok(raw.x) && ok(raw.y) && !(raw.x === 0 && raw.y === 0)) return { x: raw.x, y: raw.y }
        // Default to the window's top-right corner, 8px in.
        var size = effectiveTriggerSize()
        return { x: Math.max(OVERLAY_EDGE, window.innerWidth - size - OVERLAY_EDGE), y: OVERLAY_EDGE }
      }
      function saveFreeOffset(next) {
        freeOffset = next
        savePrefs(_prefCtx, { triggerFreeOffset: next }, function () {
          try { localStorage.setItem(FREE_POS_KEY, JSON.stringify(next)) } catch (_) {}
        })
      }
      /** The stored `freeOffset` is window-absolute, so it can outlive the
       *  window it was saved against — a narrow-then-wide window (or a saved
       *  position from a maximized monitor) leaves `x` far beyond the current
       *  right edge. `positionOverlayTrigger()` clamps only what it DRAWS, so
       *  a stale `x` dead-bands horizontal dragging: the button pins against
       *  `fMaxLeft` and stops following the pointer, and only reset-position
       *  (which re-derives from the CURRENT window) recovers it. Re-clamping
       *  the stored value when the free position is (re-)entered restores
       *  responsiveness — without making a mere resize clobber the position. */
      function clampFreeOffset() {
        if (!freeOffset) return
        var size = effectiveTriggerSize()
        var x = Math.max(OVERLAY_EDGE, Math.min(freeOffset.x, window.innerWidth - size - OVERLAY_EDGE))
        var y = Math.max(OVERLAY_EDGE, Math.min(freeOffset.y, window.innerHeight - size - OVERLAY_EDGE))
        freeOffset = { x: x, y: y }
      }

      /**
       * NOTE: `freeOffset = loadFreeOffset()` is NOT initialized here. It runs
       * after `triggerSize`/`triggerSizeMax` (and the `TRIGGER_SIZE_*`
       * constants) are declared below — see the assignment next to
       * `triggerSize = loadTriggerSize()`. `loadFreeOffset()`'s default branch
       * calls `effectiveTriggerSize()`, which clamps against those module-level
       * numbers; called any earlier they are still `undefined`, and the fallback
       * seed becomes `{ x: NaN, y: ... }` instead of the window's top-right
       * corner. A NaN `x` is exactly the vertical-only-drag dead band reported
       * in the field.
       */

      /** Same round-trip problem as the corner offset, fixed the same way:
       *  subscribe AND call once, so a host value that answered before this
       *  closure existed is still adopted. Deliberately reads ONLY
       *  `triggerFreeOffset` — the corner-relative value never leaks in here. */
      function adoptHostFreeOffset() {
        var hostOffset = _hostPrefs && _hostPrefs.triggerFreeOffset
        if (!hostOffset || typeof hostOffset !== 'object') return
        var ok = typeof hostOffset.x === 'number' && typeof hostOffset.y === 'number' &&
          isFinite(hostOffset.x) && isFinite(hostOffset.y) &&
          // (0,0) is unreachable by dragging — both axes clamp at OVERLAY_EDGE
          // (8) — so it is the old free-drag accumulation bug's garbage. Ignore
          // it so a valid position already loaded (e.g. from localStorage)
          // is not clobbered on a later host reply.
          !(hostOffset.x === 0 && hostOffset.y === 0)
        if (!ok) return
        if (freeOffset && freeOffset.x === hostOffset.x && freeOffset.y === hostOffset.y) return
        freeOffset = { x: hostOffset.x, y: hostOffset.y }
        // The host may answer AFTER `applyTrigger()` already clamped the entry
        // offset, so adopting a stale window-absolute value here would re-open
        // the vertical-only-drag dead band. Re-clamp the adopted seed into the
        // current window while free is the live position.
        if (currentPosition === 'viewport.free') clampFreeOffset()
        positionOverlayTrigger()
      }
      subscribePrefsHere(adoptHostFreeOffset)

      // ── Trigger button SIZE ────────────────────────────────────────────
      // ONE source of truth for a number that used to be scattered: 1.3.x had a
      // literal `OVERLAY_SIZE = 24` read in six places by the positioning
      // arithmetic, plus three independently chosen icon sizes (16 here, 14/16
      // for the slot button). Any of those drifting from the element's real
      // width is not a cosmetic bug — the clamp, the scrollbar clearance and the
      // turn-rail give-way all measure the BUTTON, so a stale constant parks the
      // button over the rail or off the conversation.
      //
      // The minimum IS the default IS the historical size, so the control can
      // only make the button larger: an upgrade changes nothing, and there is no
      // way to shrink the entry point until it is hard to hit.
      var TRIGGER_SIZE_MIN = 24
      // A slot button shares its row with DSH's own controls — the input's send
      // button, the session header's actions. Past roughly twice their height it
      // stops being an icon in a row and starts deforming the row.
      var TRIGGER_SIZE_SLOT_MAX = 48
      // The overlay is a sibling of nothing: it floats over the conversation and
      // is clamped into it, so its only real constraints are "never cover the
      // scrollbar" and "never cover the turn rail" — both of which
      // positionOverlayTrigger() already enforces for any size. Hence the larger
      // ceiling, which is the whole point of offering the draggable position.
      var TRIGGER_SIZE_OVERLAY_MAX = 64
      var DEFAULT_TRIGGER_SIZE = TRIGGER_SIZE_MIN
      var _sizeStoreKey = 'dsh-flash:trigger-size'
      var triggerSize = DEFAULT_TRIGGER_SIZE       // stored, unclamped
      var triggerSizeMax = TRIGGER_SIZE_SLOT_MAX   // ceiling for the CURRENT position

      /** Clamp a candidate to the range the current position allows.
       *  A non-numeric value (a hand-edited settings.yaml, a stale string in
       *  localStorage) falls back to the default rather than propagating NaN
       *  into a CSS length. */
      function clampTriggerSize(v, max) {
        var n = Number(v)
        if (!isFinite(n)) return DEFAULT_TRIGGER_SIZE
        var hi = isFinite(max) ? max : TRIGGER_SIZE_SLOT_MAX
        if (hi < TRIGGER_SIZE_MIN) hi = TRIGGER_SIZE_MIN
        return Math.max(TRIGGER_SIZE_MIN, Math.min(Math.round(n), hi))
      }
      /** The ceiling for a position: the draggable overlay may be larger. */
      function sizeRangeFor(pos) {
        return isOverlayPosition(pos) ? TRIGGER_SIZE_OVERLAY_MAX : TRIGGER_SIZE_SLOT_MAX
      }
      /** The ONE value the render paths and the positioning arithmetic read.
       *  Stored value first, then clamped — never the rendered box, whose
       *  getBoundingClientRect() still reports the OLD size for a frame after a
       *  style write, which would leave the clamp measuring last week's button. */
      function effectiveTriggerSize() {
        return clampTriggerSize(triggerSize, triggerSizeMax)
      }
      /** Icon edge for a button of `size`. Two thirds keeps the glyph inside its
       *  box with a visible margin: 24→16 (exactly what 1.3.x used), 48→32,
       *  64→43. Rounded, so the svg attribute is never fractional. */
      function triggerIconSize(size) {
        return Math.max(8, Math.round(size * 2 / 3))
      }
      /** Corner radius for a button of `size`: 24→6 (unchanged), 64→16. */
      function triggerRadius(size) {
        return Math.round(size / 4)
      }

      function loadTriggerSize() {
        var fromHost = _hostPrefs && _hostPrefs.triggerSize
        if (typeof fromHost === 'number' && isFinite(fromHost)) return fromHost
        try {
          var raw = localStorage.getItem(_sizeStoreKey)
          if (raw !== null && raw !== '') {
            var n = Number(raw)
            if (isFinite(n)) return n
          }
        } catch (_) {}
        return DEFAULT_TRIGGER_SIZE
      }
      function saveTriggerSize(next) {
        triggerSize = next
        savePrefs(_prefCtx, { triggerSize: next }, function () {
          try { localStorage.setItem(_sizeStoreKey, String(next)) } catch (_) {}
        })
      }
      triggerSize = loadTriggerSize()
      // The free-position seed must be resolved only AFTER the size above: its
      // default branch clamps against `innerWidth - size - OVERLAY_EDGE`, and
      // `effectiveTriggerSize()` reads `triggerSize`/`triggerSizeMax` (plus the
      // `TRIGGER_SIZE_*` constants). Resolved any earlier those are still
      // `undefined`, so a host/localStorage miss yields `{ x: NaN, ... }` — the
      // vertical-only-drag dead band reported in the field. The immediate
      // `adoptHostFreeOffset()` sits here for the same reason: a late host value
      // that IS valid goes through `clampFreeOffset()`, which re-uses this size.
      freeOffset = loadFreeOffset()
      adoptHostFreeOffset()

      // ── Overlay layer and rest opacity (right-click menu) ──────────────
      // Both are ONLY meaningful for the draggable overlay: it is the one
      // element that floats over host UI rather than inside it, so it is the
      // only one whose stacking and translucency are the user's business.
      //
      // `LAYER_PRESETS` / `OPACITY_PRESETS` are NOT declared here — they live in
      // the factory closure above, because the preference migration needs the
      // same list to recognise a stale preset. See the comment there.
      var triggerLayer = DEFAULT_TRIGGER_LAYER
      var overlayOpacity = DEFAULT_OVERLAY_OPACITY

      /** Read a host-first numeric preference, then localStorage, then default.
       *
       *  `validate` guards the SHAPE of a value wherever it comes from; `cacheOk`
       *  guards the CACHE only, and deliberately not the host. The asymmetry is
       *  the point: a host value is authoritative even when it is not one of this
       *  build's presets — a user may have set it by editing `settings.yaml`, and
       *  refusing it would discard a deliberate choice. localStorage is a cache of
       *  things past builds wrote, so it is trusted only when the current build
       *  could have written it (see `_isCurrentPreset`). */
      function _loadNumberPref(hostKey, localKey, fallback, validate, cacheOk) {
        var fromHost = _hostPrefs && _hostPrefs[hostKey]
        if (typeof fromHost === 'number' && isFinite(fromHost) && validate(fromHost)) return fromHost
        try {
          var raw = localStorage.getItem(localKey)
          if (raw !== null && raw !== '') {
            var n = Number(raw)
            if (isFinite(n) && validate(n) && (!cacheOk || cacheOk(n))) return n
          }
        } catch (_) {}
        return fallback
      }
      var _layerOk = function (n) { return isFinite(n) && n > 0 }
      var _opacityOk = function (n) { return isFinite(n) && n > 0 && n <= 1 }
      /** Is this value one of the presets the CURRENT build offers?
       *
       *  The cache is only trustworthy when it holds something this build could
       *  have written. A value left behind by a REMOVED preset (1050, retired in
       *  1.5.1) is not a user's choice any more — it is the previous build's
       *  default, and honouring it makes the new preset list look inert until the
       *  host answers. That is the same distinction `_migrateLocalToHost` draws,
       *  and it has to be drawn in BOTH readers or the slower one wins by
       *  accident: this function runs at mount, before the host reply lands, so a
       *  poisoned cache would otherwise take effect on every cold load. */
      function _isCurrentPreset(list, value) {
        for (var i = 0; i < list.length; i++) if (list[i].value === value) return true
        return false
      }
      triggerLayer = _loadNumberPref('triggerLayer', _layerStoreKey, DEFAULT_TRIGGER_LAYER, _layerOk, function (n) {
        return _isCurrentPreset(LAYER_PRESETS, n)
      })
      overlayOpacity = _loadNumberPref('overlayOpacity', _opacityStoreKey, DEFAULT_OVERLAY_OPACITY, _opacityOk, function (n) {
        return _isCurrentPreset(OPACITY_PRESETS, n)
      })
      /** Written on activation change, and reported by the menu. Note the
       *  asymmetry with `_loadNumberPref` above: a WRITE accepts any positive
       *  value (there is nothing to validate against — the user just picked it),
       *  while a READ of the CACHE requires it to be a current preset. Only the
       *  read path can be holding a value a build the user is no longer running
       *  produced. */
      function saveTriggerLayer(next) {
        triggerLayer = next
        savePrefs(_prefCtx, { triggerLayer: next }, function () {
          try { localStorage.setItem(_layerStoreKey, String(next)) } catch (_) {}
        })
        applyTriggerLayer()
      }
      function saveOverlayOpacity(next) {
        overlayOpacity = next
        savePrefs(_prefCtx, { overlayOpacity: next }, function () {
          try { localStorage.setItem(_opacityStoreKey, String(next)) } catch (_) {}
        })
        applyOverlayOpacity()
      }

      /** The panel's level, and the button one above it so an open panel can
       *  never hide the control that opened it (the 1.4.0 defect). Always
       *  DERIVED from one setting rather than stored twice, or the two drift and
       *  reproduce exactly that bug. */
      function panelLayer() { return triggerLayer }
      function triggerLayerOfButton() { return triggerLayer + 1 }
      function layerOfMenu() { return triggerLayer + 2 }

      /** Push the layer onto whatever exists right now. Safe when unmounted. */
      function applyTriggerLayer() {
        if (panelContainer) panelContainer.style.zIndex = String(panelLayer())
        if (overlayEl) overlayEl.style.zIndex = String(triggerLayerOfButton())
        if (overlayMenuEl) overlayMenuEl.style.zIndex = String(layerOfMenu())
        // The alert surfaces are body-level siblings of this panel too, so they
        // follow the SAME setting — one step above the panel/button/menu trio
        // instead of a literal, or a high `triggerLayer` (the 2000 preset did)
        // puts the panel over the toast and over the dropdown. This is the ONE
        // writer of `_alertLayerSetting`; the surfaces read it at creation and
        // are repainted here when the setting changes.
        _alertLayerSetting = triggerLayer
        if (_toastContainer) _toastContainer.style.zIndex = String(layerOfToast())
        if (_dropdownEl) _dropdownEl.style.zIndex = String(layerOfAlertDropdown())
        if (_alertDetailEl) _alertDetailEl.style.zIndex = String(layerOfAlertDetail())
        // Raise the shared DSHSelectDropdown portal above THIS panel: it is a
        // body-level sibling of panelContainer, so it must clear the same
        // `triggerLayer` instead of the workbench-fixed 1100. `layerOfMenu()`
        // (triggerLayer + 2) is the highest dsh-flash overlay level and is
        // never on screen at the same time as a dropdown.
        _dropdownZIndex = layerOfMenu()
        _overlayState.layer = triggerLayer
      }

      /** Is the pointer over the overlay button? Read from a flag rather than
       *  `:hover` because the drag path needs to force solid regardless. */
      var overlayHovered = false
      /** Paint the button's rest/hover opacity from STATE.
       *
       *  The rule is one place on purpose. The previous version wrote literals
       *  from three separate listeners, and its `mouseleave` guard was
       *  `if (!dragging) … = '0.55'` — so a drag that ENDED with the pointer off
       *  the button left it at hover brightness, making the same button look
       *  different depending on how the user last touched it. Hover and
       *  in-progress drag mean solid; everything else means the user's chosen
       *  rest value. Safe when unmounted. */
      function paintOverlayOpacity() {
        if (!overlayEl) return
        overlayEl.style.opacity = String((overlayHovered || dragging) ? 1 : overlayOpacity)
        _overlayState.opacity = overlayOpacity
        _overlayState.opacityHovered = overlayHovered
      }
      /** Re-paint after the setting changes, so a menu pick is visible at once. */
      function applyOverlayOpacity() { paintOverlayOpacity() }

      /** Adopt the size the host holds, if it disagrees with what we have.
       *
       *  CALLED IMMEDIATELY, and that first call is the load-bearing one: this
       *  function is installed by `mountStandaloneSlotTrigger()`, which runs at
       *  the END of `apply()`, while `loadHostPreferences()` is started at the
       *  TOP of it. In a browser the host's answer almost always lands BEFORE
       *  this code exists, so `_emitPrefs()` has already fired and a
       *  subscribe-only listener would never hear about the stored value — the
       *  host would be read into `_hostPrefs` and then ignored for the life of
       *  the page. That is the same shape as the `triggerOverlayOffset` defect
       *  this release also fixes: fetched, stored, never read. Subscribing
       *  covers a host that answers LATE; calling it once covers a host that
       *  answered EARLY, and both orderings occur. */
      function adoptHostSize() {
        var hostSize = _hostPrefs && _hostPrefs.triggerSize
        if (typeof hostSize !== 'number' || !isFinite(hostSize)) return
        if (hostSize === triggerSize) return
        triggerSize = hostSize
        applyTriggerSize()
        if (registry) { try { registry.notifyChange('dsh-flash:trigger-size') } catch (_) {} }
      }
      subscribePrefsHere(adoptHostSize)
      adoptHostSize()

      /** Adopt the LAYER and the rest OPACITY the host holds.
       *
       *  These two had no such handler until now, and that omission is the whole
       *  bug: `triggerLayer` and `overlayOpacity` are read ONCE at factory init
       *  by `_loadNumberPref`, and at that moment `_hostPrefs` is still `null`
       *  because `loadHostPreferences()` is an async round trip started later in
       *  `apply()`. So the host's stored copy — the authoritative one, the one
       *  the user sees in `settings.yaml` — was never read into the variables
       *  that position anything, and both the panel and the button kept whatever
       *  localStorage or the built-in default supplied.
       *
       *  The symptom is precisely "the layer setting does nothing": a user with
       *  `triggerLayer: 9` on disk still watched the icon float above DSH's
       *  modal mask, because on screen the pair was really at the default
       *  1150/1151. Right in the file, wrong on the glass. `adoptHostSize` above
       *  documents this exact two-ordering trap and `adoptHostOffset` before it
       *  does too — the same handler simply was not written for the two settings
       *  added in 1.5.0. Subscribing covers a host that answers LATE; calling it
       *  once covers a host that answered EARLY, and both orderings occur. */
      function adoptHostLayer() {
        var hostLayer = _hostPrefs && _hostPrefs.triggerLayer
        if (typeof hostLayer !== 'number' || !isFinite(hostLayer) || hostLayer <= 0) return
        if (hostLayer === triggerLayer) return
        triggerLayer = hostLayer
        applyTriggerLayer()
        if (registry) { try { registry.notifyChange('dsh-flash:trigger-layer') } catch (_) {} }
      }
      subscribePrefsHere(adoptHostLayer)
      adoptHostLayer()

      function adoptHostOpacity() {
        var hostOpacity = _hostPrefs && _hostPrefs.overlayOpacity
        if (typeof hostOpacity !== 'number' || !isFinite(hostOpacity) || hostOpacity <= 0 || hostOpacity > 1) return
        if (hostOpacity === overlayOpacity) return
        overlayOpacity = hostOpacity
        applyOverlayOpacity()
        if (registry) { try { registry.notifyChange('dsh-flash:overlay-opacity') } catch (_) {} }
      }
      _subscribePrefs(adoptHostOpacity)
      adoptHostOpacity()

      var currentPosition = loadTriggerPosition()
      _overlayState.position = currentPosition

      /** Is this position the floating overlay (i.e. carries no `slot`)? */
      function isOverlayPosition(v) {
        var cfg = TRIGGER_POSITIONS.find(function (p) { return p.value === v })
        return !!(cfg && !cfg.slot)
      }

      /** Bring the trigger for `v` into being, replacing whatever was there.
       *
       *  The overlay is mounted HERE, not inside the `ctx.inject(['slots'], …)`
       *  callback below, and that is the whole point: the overlay reads no slot
       *  service, so gating it on one meant that when the slots callback did not
       *  run the button simply never appeared — with the position correctly
       *  selected and the anchor correctly found, and nothing to explain it. A
       *  position that needs no service must not wait for one.
       *
       *  This is also the ONE writer of `_overlayState.position`: the initial
       *  load and the switch both route through here, so the probe can never
       *  report a position the mount path was not told about. */
      function applyTrigger(v) {
        if (slotDispose) { try { slotDispose() } catch (_) {} slotDispose = null }
        unmountOverlayTrigger()
        currentPosition = v
        _overlayState.position = v
        // The size ceiling FOLLOWS the position: leaving the overlay for a slot
        // position must shrink a 64px button back to what the row can hold. The
        // stored value is left alone, so returning to the overlay restores it —
        // clamping here is a display rule, not a destructive write.
        triggerSizeMax = sizeRangeFor(v)
        if (isOverlayPosition(v)) {
          // A free button is window-absolute and its offset may be stale from
          // a wider window/monitor, which dead-bands horizontal dragging until
          // reset. Re-clamp the stored offset into THIS window on entry so the
          // button is draggable the moment it appears.
          if (v === 'viewport.free') clampFreeOffset()
          ensureGlobalListeners()
          try {
            mountOverlayTrigger()
          } catch (e) {
            // Named, and non-fatal. This call sits before `ctx.inject(['slots'])`
            // in apply(), so an unguarded throw would take out every SLOT
            // position too — one position failing must not remove the other
            // four. Swallowing it instead is what made "the button never
            // appeared" unattributable in the first place.
            console.error('[dsh-flash] overlay trigger failed to mount:', e)
          }
        }
      }

      // ── Shared panel state ──
      var panelVisible = false
      var panelContainer = null
      /** Watches the panel's OWN box so placement is re-run once React has
       *  committed (the height is 0 at open time) and on every later content
       *  change. See `positionPanel()`. */
      var panelObserver = null
      var reactRoot = null
      var reactRootInstance = null
      var floatingHead = null
      var closeBtn = null
      var cobBtn = null
      // The compact-mode toggle lives here because the compact mode is a standalone-only
      // surface decision (see `_compactPanelForSurface`), and this closure owns that surface.
      var compactBtn = null
      // A standalone-title-bar "reload page" button (see `RELOAD_ICON_SVG`).
      var reloadBtn = null
      // The compact mode drops the panel title, so the skin that hides it needs a handle on it.
      var floatingTitle = null
      var cobDispose = null
      var dragging = false
      var dragSource = null
      var dragStartX = 0
      var dragStartY = 0
      var dragMoved = false
      var handleDragMove = null
      var handleDragEnd = null
      var handleOutsideClick = null
      var handleEscape = null
      var onPanelStateChange = null
      var slotDispose = null   // dispose function for current slot injection

      /** The compact mode's half that is NOT React.
       *
       *  The panel body decides what to DRAW; this decides what the floating box looks like —
       *  width, border, radius, shadow. One function, called at creation, on every pref change
       *  and right after the header's compact-mode button flips it, because a mode where one half
       *  moved and the other did not is precisely the bug this shape prevents. `positionPanel()`
       *  has to re-run with it:
       *  the panel is placed from its own measured rect, so a width change moves its edges. */
      function applyCompactSurface() {
        if (!panelContainer) return
        var compact = _compactPanel()
        // Belt and braces for the declarative half: this runs at creation, on every open and on
        // every pref emit, so the invariant is already in force before the tree below is looked at.
        _applyCompactCss()
        // The title goes in compact mode: at 176px "快捷控制" can only be drawn truncated, and a
        // truncated title is indistinguishable from a layout defect. The grip and the buttons
        // stay — they are what makes the panel movable and closable.
        //
        // `visibility`, NOT `display: none`, and the difference is the whole row's alignment. The
        // title carries `flex: 1`: it is what ABSORBS the free space and holds the close-on-blur
        // and close buttons against the right edge. Removing it from the layout drops them next to
        // the ⚡ instead. MEASURED in a 176px head: the × sat at 168 of 176 with the title shown and
        // with `visibility: hidden`, and at 90 with `display: none` — the whole right-hand pair
        // slides 78px left. An invisible element still holds its place.
        if (floatingTitle) {
          floatingTitle.style.display = ''
          floatingTitle.style.visibility = compact ? 'hidden' : ''
        }
        Object.assign(panelContainer.style, {
          width: compact ? COMPACT_PANEL_WIDTH : '320px',
          // No border in compact mode, and a plain drop shadow rather than `E.*` — those tokens
          // carry a 0.5px RING, and a ring is the border this mode removes. Without any shadow
          // the panel would simply dissolve into the conversation it floats over.
          border: compact ? 'none' : '1px solid var(--dsw-alias-border-l2, #0000001a)',
          borderRadius: compact ? R.lg : R.panel,
          boxShadow: compact ? COMPACT_PANEL_SHADOW : E.prominent,
        })
      }
      // A host answer (or a change made in another window) repaints the container. Registered
      // here because this runs once — `ensurePanelContainer` is guarded by `if (panelContainer)`.
      subscribePrefsHere(function () { applyCompactSurface() })

      // ── Panel container (created lazily on first open) ──
      function ensurePanelContainer() {
        if (panelContainer) return
        // Sweep a container left behind by a PREVIOUS mount before creating ours.
        //
        // A standalone teardown clears its holder before it runs, and a throw
        // anywhere in that teardown is swallowed by `_unmountCoreStandalone()`,
        // so an abandoned mount leaves its panel in `<body>` with nobody holding
        // a reference to it. Each mount closes over its own `panelContainer`, so
        // the `if (panelContainer) return` guard above cannot see the orphan and
        // cannot prevent a second panel. That is the accumulation: one extra
        // panel per abandoned teardown, each frozen at whatever it last rendered,
        // so a full tab header on an orphan never follows a later compact switch.
        //
        // Removing them here makes the one-container rule an invariant of the
        // mount rather than a property of a teardown that might have thrown.
        // Only OUR attribute is matched, and only nodes that are not already
        // ours — a remount of the live panel is not in this list.
        try {
          var orphans = document.querySelectorAll('[data-dsh-plugin="dsh-flash-standalone"]')
          for (var oi = 0; oi < orphans.length; oi++) {
            // Per node, not around the loop: one node whose removal throws must
            // not leave the rest of the orphans on screen.
            try { orphans[oi].remove() } catch (_) {}
          }
        } catch (_) {}
        panelContainer = document.createElement('div')
        panelContainer.setAttribute('data-dsh-plugin', 'dsh-flash-standalone')
        Object.assign(panelContainer.style, {
          position: 'fixed',
          width: '320px',
          // A viewport narrower than the panel would otherwise push it off
          // screen with no way back.
          maxWidth: 'calc(100vw - 24px)',
          // The panel's design ceiling. Placement NEVER touches it: when a
          // vertical side cannot hold this much, `positionPanel()` moves the
          // panel BESIDE the button rather than shrinking it.
          maxHeight: '70vh',
          overflow: 'hidden',
          borderRadius: R.panel,
          zIndex: String(panelLayer()),
          background: 'var(--dsw-alias-bg-layer-2, #ffffff)',
          border: '1px solid var(--dsw-alias-border-l2, #0000001a)',
          boxShadow: E.prominent,
          display: 'none',
          flexDirection: 'column',
          fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
          fontSize: '13px',
          color: 'var(--dsw-alias-label-primary, #0f1115)',
          boxSizing: 'border-box',
        })
        applyCompactSurface()

        // ── Floating head ──
        floatingHead = document.createElement('div')
        Object.assign(floatingHead.style, {
          display: 'flex',
          alignItems: 'center',
          gap: '6px',
          height: '34px',
          flex: 'none',
          padding: '0 6px',
          cursor: 'move',
          userSelect: 'none',
          fontSize: '12px',
          fontWeight: '600',
          color: 'var(--dsw-alias-label-primary, #1f2328)',
          background: 'var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.12))',
          borderBottom: '1px solid var(--dsw-alias-border-l2, #d8dbe0)',
        })
        var gripSpan = document.createElement('span')
        gripSpan.textContent = '⠿'
        Object.assign(gripSpan.style, {
          color: 'var(--dsw-alias-label-secondary, #656d76)',
          fontSize: '11px',
          marginRight: '2px',
        })
        var iconSpan = document.createElement('span')
        iconSpan.innerHTML = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg" style="display:block"><path d="M9.22 1.35a.75.75 0 0 1 .43.68v4.72h3.1a.75.75 0 0 1 .59 1.22l-5.4 6.72a.75.75 0 0 1-1.34-.46V9.49H3.25a.75.75 0 0 1-.59-1.22l5.4-6.72a.75.75 0 0 1 1.16-.2Z" fill="currentColor"/></svg>'
        Object.assign(iconSpan.style, { fontSize: '13px', display: 'inline-flex', alignItems: 'center', lineHeight: 1 })
        var titleSpan = document.createElement('span')
        floatingTitle = titleSpan
        // Named for the same reason the trigger button is: a test (and a person in the console)
        // has to be able to find the node whose `display` this mode drives.
        titleSpan.setAttribute('data-dsh-flash-title', '')
        titleSpan.textContent = t('title')
        Object.assign(titleSpan.style, {
          flex: '1',
          // `minWidth: 0` or the head overflows. `flex: 1` is `flex: 1 1 0%`, but a flex item's
          // default `min-width: auto` means "never narrower than my content", and with
          // `white-space: nowrap` that content is the whole title. MEASURED: at the compact
          // panel's 176px the fixed children (grip, ⚡, compact toggle, close-on-blur, reload,
          // ×, gaps, padding) total ~163px, so the title has ~13px — and without this line it
          // demands its full text width, pushing the × outside the panel. The title is hidden
          // in compact mode anyway.
          minWidth: '0',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
        })
        // ── Close-on-blur toggle, left of the close button ──
        //    Reads/writes through the module-level channel, so it stays in step
        //    with the outside-click handler, the standalone Layout switch and the
        //    workbench header button.
        var _cobPaint = function () {
          var on = readCloseOnBlur()
          cobBtn.setAttribute('aria-pressed', String(on))
          cobBtn.setAttribute('aria-label', closeOnBlurLabel(on))
          cobBtn.setAttribute('title', closeOnBlurLabel(on))
          cobBtn.style.opacity = on ? '1' : '0.55'
          cobBtn.style.background = on ? 'var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.18))' : 'transparent'
        }
        cobBtn = document.createElement('button')
        cobBtn.type = 'button'
        cobBtn.setAttribute('data-dsh-flash-focus', '')
        cobBtn.innerHTML = CLOSE_ON_BLUR_ICON_SVG
        Object.assign(cobBtn.style, {
          border: '0',
          borderRadius: R.sm,
          background: 'transparent',
          cursor: 'pointer',
          color: 'inherit',
          padding: '2px 6px',
          display: 'inline-flex',
          alignItems: 'center',
        })
        cobBtn.addEventListener('mouseenter', function () { cobBtn.style.opacity = '1' })
        cobBtn.addEventListener('mouseleave', _cobPaint)
        cobBtn.addEventListener('click', function (e) {
          e.stopPropagation()
          writeCloseOnBlur(!readCloseOnBlur(), registry)
        })
        _cobPaint()
        // Repaint when the Layout switch (or anything else) changes the value.
        cobDispose = subscribeCloseOnBlur(_cobPaint)

        // ── Compact-mode toggle, left of the close-on-blur toggle ──
        //    THE entry point for this mode. It used to be a double-click on the ⚡ trigger, and
        //    that failed twice over: a `detail >= 2` test is invisible to the user, and the
        //    handler only re-rendered the React tree when the panel happened to be CLOSED — so
        //    the common case (panel open) left the imperative container narrow while the React
        //    body kept drawing the full panel. A button states the gesture, and remounts the
        //    tree outright rather than depending on a subscription to fire.
        var _compactPaint = function () {
          var on = _compactPanel()
          compactBtn.setAttribute('aria-pressed', String(on))
          var label = t(on ? 'compactOff' : 'compactOn')
          compactBtn.setAttribute('aria-label', label)
          compactBtn.setAttribute('title', label)
          compactBtn.style.opacity = on ? '1' : '0.55'
          compactBtn.style.background = on ? 'var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.18))' : 'transparent'
        }
        compactBtn = document.createElement('button')
        compactBtn.type = 'button'
        compactBtn.setAttribute('data-dsh-flash-focus', '')
        compactBtn.setAttribute('data-dsh-flash-compact', '')
        compactBtn.innerHTML = COMPACT_MODE_ICON_SVG
        Object.assign(compactBtn.style, {
          border: '0',
          borderRadius: R.sm,
          background: 'transparent',
          cursor: 'pointer',
          color: 'inherit',
          padding: '2px 6px',
          display: 'inline-flex',
          alignItems: 'center',
        })
        compactBtn.addEventListener('mouseenter', function () { compactBtn.style.opacity = '1' })
        compactBtn.addEventListener('mouseleave', _compactPaint)
        compactBtn.addEventListener('click', function (e) {
          e.stopPropagation()
          _setCompactPanel(!_compactPanel())
          // Imperative half: the box.
          applyCompactSurface()
          _compactPaint()
          // Declarative half: what is DRAWN inside the box. `minimal` is read while rendering, so
          // the tree has to be re-rendered — and `renderPanel()` carries a fresh `seed`, which
          // makes the props differ, so React cannot bail out of it. This is a plain re-render,
          // not a remount: the open tab and the scroll position survive a mode switch.
          if (panelVisible) renderPanel()
          // Placed from its own measured rect, so a width change moves its edges.
          positionPanel()
          // Report the result of the flip, unprompted. Three rounds of this defect were
          // diagnosed by reading this file and all three were wrong, and asking for a console
          // paste was the fourth thing that did not happen — so the toggle states what it
          // produced on its own. Deferred: the verdict reads the DOM, and React's commit has to
          // have happened first. Non-fatal by construction: a diagnostic that throws out of a
          // click handler is worse than no diagnostic.
          try {
            setTimeout(function () {
              try {
                var probe = headerProbe()
                console.log('[dsh-flash] compact → ' + probe.verdict, JSON.stringify({
                  v: probe.clientVersion,
                  copies: probe.copies,
                  containers: probe.containers.map(function (c) {
                    return c.surface + ' ' + c.w + 'px ' + c.display +
                      ' [' + c.headers.map(function (hd) { return hd.chip + ':' + hd.text }).join(',') + ']'
                  }),
                  renders: probe.renders.count,
                  last: probe.renders.last,
                }))
              } catch (e) { console.warn('[dsh-flash] compact verdict failed:', e) }
            }, 0)
          } catch (_) {}
        })
        _compactPaint()

        closeBtn = document.createElement('button')
        closeBtn.setAttribute('data-dsh-flash-focus', '')
        closeBtn.textContent = '×'
        closeBtn.setAttribute('aria-label', 'Close')
        closeBtn.setAttribute('title', 'Close')
        Object.assign(closeBtn.style, {
          border: '0',
          borderRadius: R.sm,
          background: 'transparent',
          cursor: 'pointer',
          color: 'inherit',
          opacity: '0.75',
          padding: '2px 8px',
          fontSize: '13px',
        })
        closeBtn.addEventListener('mouseenter', function () {
          closeBtn.style.opacity = '1'
          closeBtn.style.background = 'color-mix(in srgb, var(--dsw-alias-state-error-primary, #ec1313) 18%, transparent)'
        })
        closeBtn.addEventListener('mouseleave', function () {
          closeBtn.style.opacity = '0.75'
          closeBtn.style.background = 'transparent'
        })
        floatingHead.appendChild(gripSpan)
        floatingHead.appendChild(iconSpan)
        floatingHead.appendChild(titleSpan)
        floatingHead.appendChild(compactBtn)
        floatingHead.appendChild(cobBtn)
        // Reload-page button — the one refresh DSH Desktop exposes no entry for.
        // Mirrors the sibling header buttons (pointer-events:none glyph, hover
        // highlight) and is excluded from the drag guard below so it stays clickable.
        reloadBtn = document.createElement('button')
        reloadBtn.type = 'button'
        reloadBtn.setAttribute('data-dsh-flash-focus', '')
        reloadBtn.setAttribute('aria-label', 'Reload page')
        reloadBtn.setAttribute('title', 'Reload page')
        reloadBtn.innerHTML = RELOAD_ICON_SVG
        Object.assign(reloadBtn.style, {
          border: '0',
          borderRadius: R.sm,
          background: 'transparent',
          cursor: 'pointer',
          color: 'inherit',
          opacity: '0.75',
          padding: '2px 6px',
          display: 'inline-flex',
          alignItems: 'center',
        })
        reloadBtn.addEventListener('mouseenter', function () { reloadBtn.style.opacity = '1' })
        reloadBtn.addEventListener('mouseleave', function () { reloadBtn.style.opacity = '0.75' })
        reloadBtn.addEventListener('click', function (e) {
          e.stopPropagation()
          _fadeThenReload()
        })
        floatingHead.appendChild(reloadBtn)
        floatingHead.appendChild(closeBtn)
        panelContainer.appendChild(floatingHead)

        // ── Head drag support ──
        floatingHead.addEventListener('mousedown', function (e) {
          if (e.target === closeBtn || e.target === cobBtn || e.target === compactBtn || e.target === reloadBtn) return
          e.preventDefault()
          dragging = true
          dragSource = 'head'
          dragMoved = false
          dragStartX = e.clientX
          dragStartY = e.clientY
        })

        // ── React rendering root ──
        reactRoot = document.createElement('div')
        Object.assign(reactRoot.style, {
          flex: '1',
          // Must be a flex column container so that S.root (also flex:1) can
          // correctly fill this element. Without display:flex here, S.root's
          // flex:1 is meaningless (the parent isn't a flex container) and its
          // height:100% can't resolve (no explicit height on this element —
          // the height comes from the outer flex layout, which CSS percentage
          // height does not resolve against). The result was: S.root grew to
          // content height, panelBody was never constrained, overflowY:auto
          // never engaged, and the panel had no scrollbar.
          display: 'flex',
          flexDirection: 'column',
          // BOTH axes. `minHeight: 0` and `minWidth: 0` are the standard flex
          // overflow fixes — without them the flex item's default `min-height:
          // auto` / `min-width: auto` means "never smaller than my content",
          // which prevents the internal scrollable body from ever shrinking and
          // the overflow surfaces as a scrollbar on an ancestor instead.
          minHeight: '0',
          minWidth: '0',
          // overflowY is 'hidden' because scrolling is handled by the
          // S.panelBody div inside the React component (which now includes
          // tab headers + body content). This prevents double scrollbars
          // and ensures only the body scrolls.
          overflowY: 'hidden',
          overflowX: 'hidden',
        })
        panelContainer.appendChild(reactRoot)

        // ── Close button ──
        closeBtn.addEventListener('click', function (e) {
          e.stopPropagation()
          closePanel()
        })

        document.body.appendChild(panelContainer)
        // Re-place and re-cap whenever the panel's OWN box changes: at open time
        // the height is still 0 (React 18's `createRoot().render()` is async, and
        // `positionPanel()` runs before `display: flex`), and the content can
        // change again on a tab switch. Setting an unchanged `max-height` does
        // not change the box, so this cannot feed itself.
        if (typeof ResizeObserver === 'function') {
          panelObserver = new ResizeObserver(function () { positionPanel() })
          panelObserver.observe(panelContainer)
        }
      }

      function renderPanel() {
        // After a teardown `reactRoot` is null and this mount is finished. A
        // late caller — a listener that had not yet been dropped when the
        // teardown ran — must not resurrect the tree, and must not throw out of
        // the catch below while trying.
        if (!reactRoot) return
        var props = {
          ctx: ctx,
          active: true,
          viewId: 'dock-flash:standalone',
          sessionId: 'standalone',
          seed: Date.now(),
          standalone: true,
        }
        try {
          if (ReactDOMClient && ReactDOMClient.createRoot && !reactRootInstance) {
            reactRootInstance = ReactDOMClient.createRoot(reactRoot)
          }
          var element = h(PanelErrorBoundary, null, h(QuickControlPanel, props))
          if (reactRootInstance) {
            reactRootInstance.render(element)
          } else {
            console.warn('[dsh-flash] renderPanel: no createRoot available')
            reactRoot.innerHTML = '<div style="padding:12px;color:#d29922;">⚠ React renderer not available</div>'
          }
        } catch (e) {
          console.error('[dsh-flash] standalone panel render error:', e)
          reactRoot.innerHTML = '<div style="padding:12px;color:#d29922;">⚠ render error</div>'
        }
      }

      function unmountPanel() {
        try {
          if (reactRootInstance) {
            reactRootInstance.unmount()
            reactRootInstance = null
          }
        } catch (_) {}
        if (reactRoot) reactRoot.innerHTML = ''
      }

      function closePanel() {
        panelVisible = false
        if (panelContainer) panelContainer.style.display = 'none'
        raiseOverlayAbovePanel(false)
        unmountPanel()
        if (onPanelStateChange) onPanelStateChange(false)
      }

      /** Keep the overlay button visible while the panel it opened is on screen.
       *
       *  The panel is z-index 99998 and the overlay button 99997 — deliberately,
       *  so the panel is drawn over the trigger. That is fine for every control
       *  EXCEPT one: the size. Changing the size while the panel covers the
       *  button makes the change invisible until the panel closes, which reads
       *  exactly like "the setting only applies after I close the panel" and was
       *  reported as such.
       *
       *  Rather than moving the panel away from its anchor (which weakens the
       *  relationship between the two) or raising the button permanently (which
       *  would put it over the panel's own header at all times), the button is
       *  lifted ABOVE the panel only while that panel is open, and lowered again
       *  on close. Only the overlay needs this: a slot button lives in DSH's own
       *  layout and is never covered by this panel. */
      /** Retired in favour of a permanent offset.
       *
       *  1.4.0 made the button visible while its panel was open by TOGGLING the
       *  button's z-index on open/close. That worked, but it was a second piece
       *  of state to keep in step with the panel's own level, and it only held
       *  because every caller remembered to call it.
       *
       *  The button now simply sits at `triggerLayer + 1` for its whole life —
       *  one level above the panel, always — so the property holds by
       *  construction. See `panelLayer()` / `triggerLayerOfButton()`: both are
       *  DERIVED from the single `triggerLayer` value, so the relationship
       *  cannot drift when the user changes the layer from the context menu. */
      function raiseOverlayAbovePanel() { applyTriggerLayer() }

      // ── Position the floating panel relative to the trigger element ──

      /** The window margin the panel is kept inside, and the gap to the button.
       *  There is deliberately no height constant here: the panel's height is its
       *  own (`max-height: 70vh`) and placement never overrides it. */
      var PANEL_MARGIN = 8
      var PANEL_GAP = 6

      /** Place the panel, turning the corner when it cannot fit above or below.
       *
       *  The panel keeps its OWN height (`max-height: 70vh`, its design
       *  ceiling) — placement never resizes it. What it does instead is give up
       *  on the vertical axis when neither side can hold it: a 630px panel on a
       *  900px window fits neither side of a mid-page button, and the old code
       *  parked it half outside the window. MEASURED at `top: -186px` for both
       *  the default `input` position and the overlay. A clipped panel loses its
       *  HEADER — the drag grip, the title, the × — which is the one part that
       *  cannot be done without, so the header is what the fallbacks protect.
       *
       *  Order of preference: the configured vertical side, then the other
       *  vertical side, then BESIDE the button. Inside each, the panel is clamped
       *  into the window on both axes, and if it cannot fit even beside (a window
       *  shorter than the panel) the TOP is pinned inside the margin so the
       *  overflow, if any, is at the bottom.
       *
       *  Horizontal clamping was wrong in the same shape: `right: innerWidth -
       *  rect.right` keeps only the panel's RIGHT edge inside the window, so a
       *  button near the LEFT edge drove the left edge negative — the opposite of
       *  what its comment claimed. */
      function positionPanel() {
        if (!panelContainer) return
        var vw = window.innerWidth
        var vh = window.innerHeight
        var triggerEl = document.querySelector('[data-dsh-flash-trigger]')

        if (!triggerEl) {
          // No anchor: bottom-left.
          panelContainer.style.top = 'auto'
          panelContainer.style.bottom = '64px'
          panelContainer.style.left = PANEL_MARGIN + 'px'
          panelContainer.style.right = 'auto'
          return
        }

        var rect = triggerEl.getBoundingClientRect()
        var posConfig = TRIGGER_POSITIONS.find(function (p) { return p.value === currentPosition })
        var style = posConfig && posConfig.style
        var box = panelContainer.getBoundingClientRect()
        var panelW = box.width || 320
        // 0 while the panel is `display: none`: `positionPanel()` also runs on a
        // window resize while it is closed, and at open time BEFORE React has
        // committed. An unknown height takes the configured side and lets the
        // panel's own ResizeObserver re-place once the real box exists.
        var panelH = box.height
        // Header and overlay open DOWNWARD; both input positions open UP.
        var rightAligned = style === 'header' || style === 'overlay'
        var wantBelow = rightAligned

        var maxLeft = Math.max(PANEL_MARGIN, vw - PANEL_MARGIN - panelW)
        var clampLeft = function (x) { return Math.round(Math.max(PANEL_MARGIN, Math.min(x, maxLeft))) }

        // Room above and below the button, inside the window margins.
        var roomBelow = vh - PANEL_MARGIN - (rect.bottom + PANEL_GAP)
        var roomAbove = (rect.top - PANEL_GAP) - PANEL_MARGIN

        var below = null
        if (!panelH) below = wantBelow                                              // height unknown yet
        else if (panelH <= (wantBelow ? roomBelow : roomAbove)) below = wantBelow    // preferred side
        else if (panelH <= (wantBelow ? roomAbove : roomBelow)) below = !wantBelow   // the other one
        // else `below` stays null: neither side can hold it, so it goes BESIDE.

        if (below !== null) {
          if (below) {
            panelContainer.style.top = Math.round(rect.bottom + PANEL_GAP) + 'px'
            panelContainer.style.bottom = 'auto'
          } else {
            // Anchored by its BOTTOM edge, so the panel hugs the button whatever
            // its rendered height.
            panelContainer.style.top = 'auto'
            panelContainer.style.bottom = Math.round(vh - (rect.top - PANEL_GAP)) + 'px'
          }
          panelContainer.style.left = clampLeft(rightAligned ? rect.right - panelW : rect.left) + 'px'
          panelContainer.style.right = 'auto'
          return
        }

        // ── Beside: turn the corner rather than shrink or clip ──
        panelContainer.style.bottom = 'auto'
        var roomRight = vw - PANEL_MARGIN - (rect.right + PANEL_GAP)
        var roomLeft = (rect.left - PANEL_GAP) - PANEL_MARGIN
        var toRight
        if (roomRight >= panelW) toRight = true          // the right side holds it
        else if (roomLeft >= panelW) toRight = false     // only the left one does
        else toRight = roomRight >= roomLeft             // neither: take the larger
        panelContainer.style.left = clampLeft(
          toRight ? rect.right + PANEL_GAP : rect.left - PANEL_GAP - panelW) + 'px'
        panelContainer.style.right = 'auto'

        // Level with the button, clamped to stay inside — and when the window is
        // shorter than the panel, pin the TOP so the HEADER is what survives.
        var maxTop = vh - PANEL_MARGIN - panelH
        var top = maxTop >= PANEL_MARGIN
          ? Math.min(Math.max(rect.top, PANEL_MARGIN), maxTop)
          : PANEL_MARGIN
        panelContainer.style.top = Math.round(top) + 'px'
      }

      function openPanel() {
        ensurePanelContainer()
        // Before `positionPanel()`: the placement measures the panel, so the mode has to be
        // applied to the box first or the panel opens at the previous mode's geometry once.
        applyCompactSurface()
        positionPanel()
        panelVisible = true
        panelContainer.style.display = 'flex'
        // After `display`, not before: this must win over the panel it just
        // opened, and the button is the one thing on screen that says how big the
        // trigger is while the panel is up.
        raiseOverlayAbovePanel(true)
        renderPanel()
        if (onPanelStateChange) onPanelStateChange(true)
      }

      // Expose a "panel-already-open-safe" opener for _navigateToAlertProvider.
      // Calling this when the panel is already visible is a no-op (it does not
      // close the panel the way triggerEl.click() would).
      _standaloneOpenPanel = function () {
        if (panelVisible) return   // already open — do not toggle closed
        openPanel()
      }

      // ── SVG lightning icon — uses currentColor to follow theme ──
      var LIGHTNING_PATH = 'M9.22 1.35a.75.75 0 0 1 .43.68v4.72h3.1a.75.75 0 0 1 .59 1.22l-5.4 6.72a.75.75 0 0 1-1.34-.46V9.49H3.25a.75.75 0 0 1-.59-1.22l5.4-6.72a.75.75 0 0 1 1.16-.2Z'
      // A contrast rim: a first path strokes `currentColor` (the bolt colour)
      // and inverts that stroke with a filter, so the rim is the OPPOSITE shade
      // of the bolt on either theme — black bolt → white rim (light theme),
      // white bolt → dark rim (dark theme). The face path then fills the bolt
      // with `currentColor` on top, which covers the inner half of the stroke
      // and leaves a clean outline at 50% opacity so the rim reads as a soft
      // (semi-transparent) halo rather than a hard border.
      // Paint order matters: halo first, face last.
      function LightningIcon(size) {
        return h('svg', {
          width: size, height: size, viewBox: '0 0 16 16',
          fill: 'none', xmlns: 'http://www.w3.org/2000/svg',
          style: { display: 'block' },
        },
          h('path', {
            d: LIGHTNING_PATH,
            fill: 'none',
            stroke: 'currentColor',
            strokeWidth: 3,
            strokeLinejoin: 'round',
            style: { filter: 'invert(1)', opacity: 0.5 },
          }),
          h('path', { d: LIGHTNING_PATH, fill: 'currentColor' }),
        )
      }

      /** The same ⚡ glyph, built as REAL DOM instead of a React element.
       *
       *  The overlay button is a plain `document.createElement('button')`, so
       *  `LightningIcon()`'s `h('svg', …)` cannot be its child: that call
       *  returns a React element DESCRIPTOR — a plain object — and
       *  `appendChild` requires a Node, so it threw
       *  `TypeError: parameter 1 is not of type 'Node'` before `overlayEl` was
       *  ever assigned. The result was a button that reported `mounted: false`
       *  and was never in the DOM, and because the overlay mounts before
       *  `ctx.inject(['slots'])`, the throw also stopped every SLOT position
       *  from registering. A React element is only a child for a React
       *  renderer; a hand-built element needs hand-built children. */
      function LightningIconNode(size) {
        var NS = 'http://www.w3.org/2000/svg'
        var svg = document.createElementNS(NS, 'svg')
        svg.setAttribute('width', String(size))
        svg.setAttribute('height', String(size))
        svg.setAttribute('viewBox', '0 0 16 16')
        svg.setAttribute('fill', 'none')
        svg.setAttribute('xmlns', NS)
        svg.style.display = 'block'
        // Contrast rim — halo first, face last (see LightningIcon).
        var halo = document.createElementNS(NS, 'path')
        halo.setAttribute('d', LIGHTNING_PATH)
        halo.setAttribute('fill', 'none')
        halo.setAttribute('stroke', 'currentColor')
        halo.setAttribute('stroke-width', '3')
        halo.setAttribute('stroke-linejoin', 'round')
        halo.style.filter = 'invert(1)'
        halo.style.opacity = '0.5'
        svg.appendChild(halo)
        var face = document.createElementNS(NS, 'path')
        face.setAttribute('d', LIGHTNING_PATH)
        face.setAttribute('fill', 'currentColor')
        svg.appendChild(face)
        return svg
      }

      // ── QuickTriggerIconButton — compact icon button for input/header slots ──
      function QuickTriggerIconButton(props) {
        var _s = useState(false)
        var active = _s[0]
        var setActive = _s[1]
        // A second state cell purely as a re-render trigger. The button's style —
        // including its size — is computed DURING RENDER, so it must be told when
        // to repaint. TWO sources can change the size, and they are different
        // events, which is what an earlier version of this got wrong:
        //   - the registry, when the user moves the slider. `setValue` bumps the
        //     registry version and the panel subscribes to it, but this button did
        //     NOT — so a slider move resized the overlay (which lives in the same
        //     closure and is resized imperatively) and left the slot button at its
        //     old size until something unrelated re-rendered it.
        //   - `_subscribePrefs`, when the HOST answers with a stored value or a
        //     migration lands. That path does not touch the registry.
        // Both are needed; neither implies the other.
        var _sz = useState(0)
        var bumpSize = _sz[1]
        // Alert count for the badge on this button
        var _ac = useState(0)
        var alertCount = _ac[0]
        var setAlertCount = _ac[1]

        // Per-severity alert counts for colored badges
        var _sc = useState({ critical: 0, error: 0, warning: 0, info: 0 })
        var severityCounts = _sc[0]
        var setSeverityCounts = _sc[1]

        useEffect(function () {
          onPanelStateChange = function (visible) { setActive(visible) }
          var offPrefs = _subscribePrefs(function () { bumpSize(function (n) { return n + 1 }) })
          var offRegistry = registry && registry.subscribe
            ? registry.subscribe(function () { bumpSize(function (n) { return n + 1 }) })
            : function () {}
          // Subscribe to alert registry for badge updates
          var offAlerts = function () {}
          try {
            var _ar = ctx.get('dshFlashAlerts')
            if (_ar) {
              setAlertCount(_ar.alertCount)
              setSeverityCounts(_ar.alertCountsBySeverity)
              offAlerts = _ar.subscribe(function () {
                setAlertCount(_ar.alertCount)
                setSeverityCounts(_ar.alertCountsBySeverity)
              })
            }
          } catch (_) {}
          return function () {
            onPanelStateChange = null
            offPrefs()
            offRegistry()
            offAlerts()
          }
        }, [])

        var handleClick = function () {
          // A single gesture with a single meaning. This handler used to also read
          // `MouseEvent.detail >= 2` and switch the compact mode on a double-click; that entry
          // point is gone — the panel header carries a button for it now. Re-interpreting the
          // second press here was both undiscoverable and broken: it re-rendered the React tree
          // only when the panel happened to be closed.
          if (panelVisible) closePanel(); else openPanel()
        }

        var posConfig = TRIGGER_POSITIONS.find(function (p) { return p.value === currentPosition })
        var isHeader = posConfig && posConfig.style === 'header'
        // The SAME number the overlay uses, clamped to this position's ceiling —
        // one source for both entry points, so the panel's slider cannot mean two
        // different sizes depending on where the button happens to live.
        var size = effectiveTriggerSize()

        var btnStyle = {
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          border: 'none',
          borderRadius: triggerRadius(size) + 'px',
          cursor: 'pointer',
          background: active ? 'color-mix(in srgb, var(--dsw-alias-brand-primary, #4176e6) 18%, transparent)' : 'transparent',
          color: 'var(--dsw-alias-label-primary, #c9d1d9)',
          // The header variant keeps horizontal padding so it still reads as an
          // icon control in that row; its box grows with the icon below.
          padding: isHeader ? '2px 4px' : '0',
          lineHeight: 1,
          transition: 'background 0.15s ease',
          userSelect: 'none',
          WebkitUserSelect: 'none',
          minWidth: size + 'px',
          height: size + 'px',
          boxSizing: 'border-box',
          position: 'relative',  // anchor for the alert badge
        }

        // Alert badge — single badge colored by highest severity, shows total count
        var _severityStyleKey = { critical: 'alertBadgeCritical', error: 'alertBadgeError', warning: 'alertBadgeWarning', info: 'alertBadgeInfo' }
        var badgeEl = null
        if (alertCount > 0) {
          // Find highest severity
          var highestSev = 'info'
          var _sevOrder = ['info', 'warning', 'error', 'critical']
          for (var si = _sevOrder.length - 1; si >= 0; si--) {
            if ((severityCounts[_sevOrder[si]] || 0) > 0) { highestSev = _sevOrder[si]; break }
          }
          badgeEl = h('span', {
            style: Object.assign({}, S.alertBadge, S[_severityStyleKey[highestSev]]),
          }, String(alertCount))
        }

        return h('button', {
          type: 'button',
          'data-dsh-flash-trigger': '',
          'data-dsh-flash-focus': '',
          'aria-label': t('title'),
          'aria-expanded': active,
          title: t('title'),
          onClick: handleClick,
          style: btnStyle,
          onMouseEnter: function (e) {
            if (!active) e.currentTarget.style.background = 'var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,0.12))'
          },
          onMouseLeave: function (e) {
            if (!active) e.currentTarget.style.background = 'transparent'
          },
        }, LightningIcon(triggerIconSize(size)), badgeEl)
      }

      // ── Overlay trigger: a floating button pinned inside the conversation ──
      //
      // Deliberately NOT a slot. A slot is a place in DSH's own layout, and the
      // whole point of this position is to sit *over* the conversation rather
      // than be laid out by it. So the button is appended to <body> at
      // `position: fixed`, exactly like the standalone panel, and positioned
      // from the conversation viewport's own rect.
      //
      // Two clearances, both measured rather than assumed:
      //   - the scrollbar, via `clientWidth` (the viewport reserves it with
      //     `scrollbar-gutter: stable`, so the value does not change when
      //     content crosses the scroll threshold)
      //   - the turn rail, via the existing turnRailProbe(), which already
      //     handles "another plugin owns it" and "the rail is off-screen"
      // No size constant here: the button's edge length comes from
      // `effectiveTriggerSize()`, which is the same number the element is drawn
      // with. A literal here would silently disagree with the box the moment the
      // user resized it, and every clamp below measures that box.
      var overlayEl = null
      var _overlayAlertUnsub = null
      /** The right-click menu, appended to <body> like the panel and the button.
       *  Deliberately NOT a child of the button: that element carries
       *  `opacity` (children inherit it, so the menu would go translucent too)
       *  and a fixed box with a border radius (the menu would be clipped). */
      var overlayMenuEl = null
      /** Outside-click / Escape wiring, installed once with the menu. */
      var overlayMenuDispose = null
      var overlayObserver = null
      // The element the ResizeObserver is attached to, plus the machinery that
      // ACQUIRES one. All three exist because the button is mounted during
      // `apply()`, which runs at app bootstrap — before any conversation exists.
      // Positioning once at mount therefore found no anchor, left the button at
      // its `display:none` default, and attached no observer, so nothing was
      // left to revisit it: the button was mounted, in the DOM, and permanently
      // invisible until an unrelated window resize happened. Geometry after
      // acquisition is the ResizeObserver's job; these only answer "which
      // element, and has it appeared yet".
      var overlayAnchor = null
      var overlayAnchorWatch = null
      var overlayRetryTimer = null
      var overlayReanchorScheduled = false

      /** Mirror this closure's live locals into the module-scope probe state.
       *  `overlayProbe()` lives at module scope and cannot see `overlayEl`,
       *  `overlayAnchor` or `overlayAnchorWatch` — that scope split is what
       *  produced three separate "it says it is not mounted" defects, so the
       *  answer is not to read them again from the probe but to copy them here,
       *  at every point where one of them changes. */
      function syncOverlayState() {
        _overlayState.el = overlayEl
        _overlayState.position = currentPosition
        _overlayState.offset = overlayOffset
        _overlayState.size = effectiveTriggerSize()
        // The STORED value, bounded only by the absolute OVERLAY ceiling — not
        // by the current position's. Reporting it clamped to the slot ceiling
        // made the field useless: it read 24 for every stored value above the
        // minimum, so the probe could not show that 64 was being held back by a
        // slot position, which is the one question it exists to answer.
        _overlayState.sizeStored = clampTriggerSize(triggerSize, TRIGGER_SIZE_OVERLAY_MAX)
        _overlayState.sizeRange = { min: TRIGGER_SIZE_MIN, max: triggerSizeMax }
        _overlayState.anchorAdopted = !!overlayAnchor
        _overlayState.anchorWatcher = overlayAnchorWatch
          ? (overlayAnchorMissing() ? 'waiting-for-anchor' : 'adopted')
          : 'none'
      }

      /** Point the ResizeObserver at `el`, re-pointing when the conversation is
       *  rebuilt (a new session gets a new scroller, and the old element
       *  disconnects rather than resizes). Idempotent, so calling it from every
       *  reposition costs one comparison. */
      function adoptOverlayAnchor(el) {
        if (overlayAnchor === el) return
        if (overlayObserver) { try { overlayObserver.disconnect() } catch (_) {} }
        overlayAnchor = el
        if (typeof ResizeObserver === 'function') {
          if (!overlayObserver) overlayObserver = new ResizeObserver(function () { positionOverlayTrigger() })
          overlayObserver.observe(el)
        }
        syncOverlayState()
      }

      /** Is there still no usable anchor? Deliberately O(1): this runs from a
       *  subtree MutationObserver, which fires continuously while a reply
       *  streams, so it must not search the DOM. `isConnected` is also what
       *  catches a conversation that was replaced rather than resized. */
      function overlayAnchorMissing() {
        return !overlayAnchor || !overlayAnchor.isConnected
      }

      /** Re-attempt acquisition at most once per frame, so a burst of mutations
       *  cannot turn into a burst of layout reads. */
      function scheduleOverlayReanchor() {
        if (overlayReanchorScheduled) return
        overlayReanchorScheduled = true
        var run = function () {
          overlayReanchorScheduled = false
          if (overlayEl) positionOverlayTrigger()
        }
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run)
        else setTimeout(run, 16)
      }

      /** Bounded re-attempts for the layout-settles case: the conversation can
       *  be in the DOM with no box yet — a zero-size element is not an anchor —
       *  and layout settling mutates nothing, so the watcher stays silent. Gives
       *  up after ~1.4s; the MutationObserver is what covers every later
       *  appearance. */
      function startOverlayAcquisition() {
        if (overlayRetryTimer) { clearTimeout(overlayRetryTimer); overlayRetryTimer = null }
        var tries = 0
        var tick = function () {
          overlayRetryTimer = null
          if (!overlayEl || !overlayAnchorMissing()) return
          positionOverlayTrigger()
          if (overlayAnchorMissing() && ++tries < 8) {
            overlayRetryTimer = setTimeout(tick, 50 * tries)
          }
        }
        tick()
      }

      /** Compute and apply the overlay button's position. Safe to call when
       *  unmounted or when no session is open — it hides instead of throwing,
       *  so every caller can stay unconditional. */
      function positionOverlayTrigger() {
        if (!overlayEl) return
        var size = effectiveTriggerSize()
        var isFree = currentPosition === 'viewport.free'

        if (isFree) {
          // Window-absolute placement, independent of any conversation. The
          // button can float anywhere in the window and stays visible with no
          // session open (`conversation.overlay` hides there; this position
          // exists precisely so the entry point need not live inside the
          // conversation UI). No anchor is adopted — ResizeObserver/clearance
          // belong to the corner-relative model.
          overlayEl.style.display = 'flex'
          var fLeft = freeOffset.x
          var fTop = freeOffset.y
          _overlayState.freeOffset = freeOffset
          // Clamp into the WINDOW, keeping the edge margin so a drag cannot
          // park the button half off-screen or under the scrollbar.
          var fMinLeft = OVERLAY_EDGE
          var fMaxLeft = Math.max(fMinLeft, window.innerWidth - size - OVERLAY_EDGE)
          var fMinTop = OVERLAY_EDGE
          var fMaxTop = Math.max(fMinTop, window.innerHeight - size - OVERLAY_EDGE)
          fLeft = Math.max(fMinLeft, Math.min(fLeft, fMaxLeft))
          fTop = Math.max(fMinTop, Math.min(fTop, fMaxTop))
          overlayEl.style.left = Math.round(fLeft) + 'px'
          overlayEl.style.top = Math.round(fTop) + 'px'
          overlayEl.style.right = 'auto'
          overlayEl.style.bottom = 'auto'
          return
        }

        var vp = conversationViewport()
        if (!vp) {
          // No conversation, no anchor. The other three positions are equally
          // absent with no session open; this one must not invent a fallback,
          // because "the conversation's top-right corner" has no meaning
          // without a conversation.
          overlayEl.style.display = 'none'
          return
        }
        overlayEl.style.display = 'flex'
        adoptOverlayAnchor(vp.el)

        // The button's CURRENT edge length, read from the stored preference
        // rather than from `getBoundingClientRect()`. The rendered box is one
        // frame stale right after a resize style write, and this function runs
        // from the ResizeObserver and from the drag loop, so measuring the DOM
        // here would clamp against the previous size.
        var left = vp.contentRight - size - overlayOffset.dx
        var top = vp.rect.top + overlayOffset.dy

        // Give way to the turn rail when it is on screen and on the right: the
        // rail is ~28px wide and sits in the same corner, so without this the
        // two would overlap. `turnRailProbe()` scans every candidate and
        // reports visibility, so a hidden rail (DSH hides the whole slot under
        // a container query, and its height collapses in a short viewport)
        // correctly does not push the button.
        var probe = turnRailProbe()
        if (probe.visible && probe.rails && probe.rails.length) {
          var railLeft = Infinity
          for (var i = 0; i < probe.rails.length; i++) {
            var r = probe.rails[i]
            if (!r.visible) continue
            // Only a rail on the RIGHT competes with this corner.
            if (r.rect.x > vp.rect.left + vp.rect.width / 2 && r.rect.x < railLeft) railLeft = r.rect.x
          }
          if (railLeft !== Infinity) left = Math.min(left, railLeft - size - 8)
        }

        // Clamp inside the viewport's content box, so a drag to (or past) an
        // edge cannot park the button over the scrollbar, under the rail, or
        // off the conversation entirely. Also what saves a stored offset when
        // the viewport later shrinks: the offset is kept, the position is not.
        var minLeft = vp.rect.left
        var maxLeft = vp.contentRight - size
        var minTop = vp.rect.top
        var maxTop = vp.rect.bottom - size
        if (maxLeft < minLeft) maxLeft = minLeft
        if (maxTop < minTop) maxTop = minTop
        left = Math.max(minLeft, Math.min(left, maxLeft))
        top = Math.max(minTop, Math.min(top, maxTop))

        overlayEl.style.left = Math.round(left) + 'px'
        overlayEl.style.top = Math.round(top) + 'px'
        overlayEl.style.right = 'auto'
        overlayEl.style.bottom = 'auto'
      }

      /** Apply the CURRENT size to the mounted overlay button.
       *
       *  The glyph node is REUSED — `width`/`height` are re-set on the existing
       *  <svg> rather than a new icon being built and swapped in, because the
       *  button carries its mousedown/click/mouseenter listeners and replacing
       *  its child would be an unnecessary rebuild of a live element. Resizing
       *  then repositions, since every clamp in positionOverlayTrigger() measures
       *  this box: a 24→64 jump against stale coordinates would leave the button
       *  hanging out of the conversation until the next resize.
       *
       *  Safe to call unmounted or with no session — both are no-ops, matching
       *  positionOverlayTrigger()'s contract so callers stay unconditional. */
      function applyTriggerSize() {
        var size = effectiveTriggerSize()
        _overlayState.size = size
        _overlayState.sizeStored = clampTriggerSize(triggerSize, TRIGGER_SIZE_OVERLAY_MAX)
        _overlayState.sizeRange = { min: TRIGGER_SIZE_MIN, max: triggerSizeMax }
        if (!overlayEl) return
        overlayEl.style.width = size + 'px'
        overlayEl.style.height = size + 'px'
        overlayEl.style.borderRadius = triggerRadius(size) + 'px'
        var icon = overlayEl.firstChild
        if (icon && icon.setAttribute) {
          icon.setAttribute('width', String(triggerIconSize(size)))
          icon.setAttribute('height', String(triggerIconSize(size)))
        }
        positionOverlayTrigger()
        // The panel is anchored to the button (its top is the button's bottom
        // plus a gap), so a growing button must carry the panel with it —
        // otherwise the resize leaves the panel overlapping the larger button.
        if (panelVisible) positionPanel()
      }

      function mountOverlayTrigger() {
        if (overlayEl) return
        var size = effectiveTriggerSize()
        var el = document.createElement('button')
        el.type = 'button'
        el.id = 'dsh-flash-overlay-trigger'
        el.setAttribute('data-dsh-flash-trigger', '')
        el.setAttribute('data-dsh-flash-focus', '')
        el.setAttribute('aria-label', t('title'))
        el.title = t('title') + ' — ' + t('triggerOverlayDragHint')
        el.style.cssText = [
          'position:fixed',
          'display:none',                    // shown only once an anchor exists
          'align-items:center',
          'justify-content:center',
          'width:' + size + 'px',
          'height:' + size + 'px',
          'padding:0',
          'border:none',
          'border-radius:' + triggerRadius(size) + 'px',
          'cursor:grab',
          'background:transparent',
          'color:var(--dsw-alias-label-primary, #c9d1d9)',
          'transition:opacity .15s ease, background .15s ease',
          'user-select:none',
          '-webkit-user-select:none',
        ].join(';')
        // Layer and opacity go through PROPERTIES, after `cssText`, not inside it.
        // Two reasons: `applyTriggerLayer()` and `paintOverlayOpacity()` are the
        // single writers of these two, and routing the initial value through the
        // same path is what keeps a mount and a later change indistinguishable.
        // (`cssText` also puts them out of reach of the camelCase readers:
        // `style.zIndex` does not see a `z-index:` declaration in some hosts,
        // which made "is the button above the panel?" unanswerable.)
        el.style.zIndex = String(triggerLayerOfButton())
        el.style.opacity = String(overlayOpacity)
        // Real DOM, not `LightningIcon()`: this button is not rendered by React,
        // so a React element here throws and takes `overlayEl` down with it.
        el.appendChild(LightningIconNode(triggerIconSize(size)))
        // Alert badge — imperative DOM, not React. Shows a single badge with
        // total count, colored by the highest active severity level.
        var _severityStyleKey = { critical: 'alertBadgeCritical', error: 'alertBadgeError', warning: 'alertBadgeWarning', info: 'alertBadgeInfo' }
        var _overlayBadge = document.createElement('span')
        // Default style; background will be updated by _paintBadge
        _overlayBadge.style.cssText = Object.entries(S.alertBadge).map(function (pair) {
          return pair[0].replace(/([A-Z])/g, '-$1').toLowerCase() + ':' + pair[1]
        }).join(';')
        _overlayBadge.style.display = 'none'
        el.appendChild(_overlayBadge)
        // Subscribe to the alert registry for badge updates.
        // NOTE: ctx.provide('dshFlashAlerts') runs before mountOverlayTrigger()
        // in apply(), but Cordis service resolution is asynchronous — ctx.get()
        // returns undefined in the same synchronous call stack. Defer the
        // subscription to give Cordis time to resolve the service.
        var _paintBadge = function () {
          var total = _ar ? _ar.alertCount : 0
          if (total > 0) {
            // Find highest severity with active alerts
            var counts = _ar.alertCountsBySeverity
            var highestSev = 'info'
            var _sevOrder = ['info', 'warning', 'error', 'critical']
            for (var i = _sevOrder.length - 1; i >= 0; i--) {
              if ((counts[_sevOrder[i]] || 0) > 0) { highestSev = _sevOrder[i]; break }
            }
            _overlayBadge.style.display = ''
            _overlayBadge.textContent = String(total)
            // Set background color based on highest severity
            var bgStyle = S[_severityStyleKey[highestSev]]
            if (bgStyle && bgStyle.background) {
              _overlayBadge.style.background = bgStyle.background
            }
          } else {
            _overlayBadge.style.display = 'none'
          }
        }
        var _ar = null
        var _badgeRetryCount = 0
        function _trySubscribeBadge() {
          try {
            _ar = ctx.get('dshFlashAlerts')
          } catch (_) {}
          if (_ar) {
            _overlayAlertUnsub = _ar.subscribe(_paintBadge)
            _paintBadge()
          } else if (++_badgeRetryCount < 30) {
            // Retry every 200ms for up to 6 seconds — the service WILL
            // become available once Cordis resolves it.
            setTimeout(_trySubscribeBadge, 200)
          }
        }
        setTimeout(_trySubscribeBadge, 0)
        // Subdued while at rest and solid on approach, because this one floats
        // over the conversation text rather than sitting in a toolbar. How
        // subdued is the user's call (context menu); the SHAPE of the rule is
        // not: hover or an in-progress drag always means solid, and everything
        // else asks `paintOverlayOpacity()` so a drag that ends with the pointer
        // elsewhere cannot strand the button at hover brightness.
        el.addEventListener('mouseenter', function () {
          overlayHovered = true
          el.style.background = 'var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,0.14))'
          paintOverlayOpacity()
        })
        el.addEventListener('mouseleave', function () {
          overlayHovered = false
          el.style.background = 'transparent'
          paintOverlayOpacity()
        })
        el.addEventListener('mousedown', beginOverlayDrag)
        el.addEventListener('click', function (e) {
          // A drag ends with a click event; swallow that one so dragging the
          // button never toggles the panel. `dragMoved` is the same ±3px test
          // the panel header uses, so the two cannot disagree about what a
          // drag was.
          if (dragMoved) { e.preventDefault(); e.stopPropagation(); return }
          // A plain click toggles the panel, which is the entire point of the
          // button — and the handler used to stop at the line above, so the
          // overlay mounted, positioned itself correctly and did nothing when
          // clicked. `QuickTriggerIconButton` is a React button and gets this
          // from its own onClick; a hand-built element has to do it here.
          // `handleOutsideClick` already exempts `[data-dsh-flash-trigger]`,
          // so the closing half of this toggle is not fighting it.
          //
          // This handler used to ALSO read `e.detail >= 2` and switch the compact mode on the
          // second press of a double-click. That entry point is gone: re-interpreting a press
          // is undiscoverable, and it only re-rendered the React tree when the panel happened
          // to be closed, so the open panel ended up half-switched. The panel header now has a
          // button that does this, and it remounts the tree outright.
          if (panelVisible) closePanel(); else openPanel()
        })
        document.body.appendChild(el)
        overlayEl = el
        _overlayState.el = el

        positionOverlayTrigger()

        // A1 means the offset is relative to the conversation corner, so the
        // corner moving must move the button. The viewport changes size when
        // the right sidebar opens, the sash is dragged, or the window resizes,
        // and the ResizeObserver `adoptOverlayAnchor()` installs catches all
        // three where a window `resize` listener would miss the two in-app ones.
        //
        // What the observer cannot do is find the corner in the first place,
        // because it is attached to an element that does not exist yet. So
        // acquisition is driven separately, and the watcher is kept for the life
        // of the button rather than disconnected once an anchor is found: a new
        // session builds a NEW scroller, and the old one disconnecting is
        // invisible to a `resize` listener. Only `isConnected` is read per
        // mutation, so the steady-state cost is a property access.
        if (typeof MutationObserver === 'function') {
          overlayAnchorWatch = new MutationObserver(function () {
            if (overlayAnchorMissing()) scheduleOverlayReanchor()
          })
          overlayAnchorWatch.observe(document.body, { childList: true, subtree: true })
        }
        startOverlayAcquisition()
        syncOverlayState()

        window.addEventListener('resize', positionOverlayTrigger)
        el.addEventListener('contextmenu', openOverlayMenu)
      }

      // ═══════════════════════════════════════════════════════════════════════
      // ── Overlay trigger: right-click menu ────────────────────────────────
      // ═══════════════════════════════════════════════════════════════════════
      // Why this menu exists at all, and why it holds only these items:
      //
      //  - **Reset position** is the one real GAP. A draggable element with no
      //    way back has no undo: the only escapes today are editing
      //    `settings.yaml` by hand or clearing localStorage.
      //  - **The offset, the version and the layer** are things no OTHER surface
      //    in the app can answer. The offset is visible nowhere but
      //    `dshFlashOverlay()`; the version is the first thing to check when
      //    "the fix did not work" (a stale bundle has happened here); the layer
      //    is a property of this floating button alone.
      //  - **Opacity** is the reading preference for an element that sits ON the
      //    text, so it belongs where the element is.
      //
      // What is deliberately NOT here: `trigger-size`, `trigger-position` and
      // `close-on-blur` all live in the panel, and a second control for one
      // setting is how two surfaces start disagreeing (Critical Rule 7). The
      // `trigger-position` item was rejected outright for a second reason: the
      // overlay is not among its options, so choosing one from the overlay's own
      // menu makes the button vanish from under the pointer.
      //
      // The menu is NOT a registry. A third party contributing entries would
      // justify an extension seam; one consumer does not, and this codebase's
      // rule is not to build the seam before the second caller exists.

      /** Diagonal grip glyph, drawn rather than typed: `⠿`-style braille and
       *  emoji-capable dots render at wildly different metrics per font. */
      function menuLabel(text, opts) {
        var row = document.createElement('div')
        row.setAttribute('role', 'menuitem')
        if (opts && opts.disabled) row.setAttribute('aria-disabled', 'true')
        Object.assign(row.style, {
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          padding: '5px 10px',
          borderRadius: R.sm,
          fontSize: '12px',
          lineHeight: '1.4',
          userSelect: 'none',
          cursor: (opts && opts.disabled) ? 'default' : 'pointer',
          color: 'var(--dsw-alias-label-primary, #c9d1d9)',
          opacity: (opts && opts.disabled) ? '0.7' : '1',
          whiteSpace: 'nowrap',
        })
        if (opts && opts.checked !== undefined) {
          var tick = document.createElement('span')
          tick.textContent = opts.checked ? '✓' : ''
          Object.assign(tick.style, {
            width: '12px',
            flex: 'none',
            display: 'inline-flex',
            justifyContent: 'center',
            // A pixel box, not a font-derived one: the tick must not resize the
            // row when it appears (see the glyph-metrics rule).
            fontSize: '11px',
            color: 'var(--dsw-alias-brand-primary, #4a7dff)',
          })
          row.appendChild(tick)
        }
        var label = document.createElement('span')
        label.textContent = text
        Object.assign(label.style, { flex: '1', minWidth: '0', overflow: 'hidden', textOverflow: 'ellipsis' })
        row.appendChild(label)
        if (opts && opts.hint) {
          var hint = document.createElement('span')
          hint.textContent = opts.hint
          Object.assign(hint.style, {
            flex: 'none',
            fontSize: '11px',
            color: 'var(--dsw-alias-label-secondary, #8b949e)',
          })
          row.appendChild(hint)
        }
        if (!(opts && opts.disabled)) {
          row.setAttribute('data-dsh-flash-focus', '')
          row.addEventListener('mouseenter', function () {
            row.style.background = 'var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,0.12))'
          })
          row.addEventListener('mouseleave', function () { row.style.background = 'transparent' })
        }
        return row
      }

      function menuSeparator() {
        var sep = document.createElement('div')
        Object.assign(sep.style, {
          height: '1px',
          margin: '4px 6px',
          background: 'var(--dsw-alias-border-l2, rgba(127,127,127,0.25))',
        })
        return sep
      }

      /** Where the menu is allowed to be: inside the viewport, and off the
       *  pointer. The band runs left→right from the trigger, flipped up when the
       *  bottom would overflow — the same shape as `positionPanel()`, because
       *  the button can be dragged into any of the four corners. */
      function positionOverlayMenu(menu, anchorRect) {
        var rect = menu.getBoundingClientRect()
        var maxLeft = window.innerWidth - rect.width - 8
        var maxTop = window.innerHeight - rect.height - 8
        var left = Math.max(8, Math.min(anchorRect.right - rect.width, maxLeft))
        var top = anchorRect.bottom + 4
        if (top + rect.height > window.innerHeight - 8) top = Math.max(8, anchorRect.top - rect.height - 4)
        top = Math.max(8, Math.min(top, Math.max(8, maxTop)))
        menu.style.left = Math.round(left) + 'px'
        menu.style.top = Math.round(top) + 'px'
      }

      function closeOverlayMenu() {
        if (overlayMenuDispose) { try { overlayMenuDispose() } catch (_) {} overlayMenuDispose = null }
        if (overlayMenuEl && overlayMenuEl.parentNode) overlayMenuEl.parentNode.removeChild(overlayMenuEl)
        overlayMenuEl = null
        _overlayState.menuOpen = false
      }

      function openOverlayMenu(e) {
        // Suppress the browser's own menu, and do not let this reach the panel's
        // close-on-blur handler (`[data-dsh-flash-trigger]` is already exempt,
        // but stopping here keeps that from depending on the exemption).
        if (e && e.preventDefault) e.preventDefault()
        if (e && e.stopPropagation) e.stopPropagation()
        closeOverlayMenu()

        var anchorRect = overlayEl.getBoundingClientRect()
        var menu = document.createElement('div')
        menu.setAttribute('data-dsh-flash-menu', '')
        menu.setAttribute('role', 'menu')
        Object.assign(menu.style, {
          position: 'fixed',
          zIndex: String(layerOfMenu()),
          minWidth: '190px',
          padding: '4px',
          borderRadius: R.sm,
          background: 'var(--dsw-alias-bg-layer-2, #ffffff)',
          border: '0.5px solid var(--dsw-alias-border-l4, rgba(127,127,127,0.3))',
          boxShadow: E.soft,
          fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
          fontSize: '12px',
          color: 'var(--dsw-alias-label-primary, #c9d1d9)',
          boxSizing: 'border-box',
        })

        // 1. Reset position — the gap this menu exists for.
        var isFreeMenu = currentPosition === 'viewport.free'
        var reset = menuLabel(t('menuResetPosition'), { hint: String(OVERLAY_EDGE) + ',' + String(OVERLAY_EDGE) })
        reset.addEventListener('click', function () {
          if (isFreeMenu) {
            var sizeHere = effectiveTriggerSize()
            saveFreeOffset({
              x: Math.max(OVERLAY_EDGE, window.innerWidth - sizeHere - OVERLAY_EDGE),
              y: OVERLAY_EDGE,
            })
            positionOverlayTrigger()
          } else {
            saveOverlayOffset({ dx: OVERLAY_EDGE, dy: OVERLAY_EDGE })
            positionOverlayTrigger()
          }
          closeOverlayMenu()
        })
        menu.appendChild(reset)

        // 2. Current offset — read-only, and the thing item 1 resets.
        menu.appendChild(menuLabel(
          t('menuOffset') + ': ' + (isFreeMenu ? freeOffset.x : overlayOffset.dx) + ', ' +
          (isFreeMenu ? freeOffset.y : overlayOffset.dy),
          { disabled: true }
        ))

        menu.appendChild(menuSeparator())

        // 3. Layer — presets measured against DSH's own stacking, not guessed.
        menu.appendChild(menuLabel(t('menuLayer'), { disabled: true }))
        for (var i = 0; i < LAYER_PRESETS.length; i++) {
          ;(function (preset) {
            var row = menuLabel(preset.label, { checked: Math.round(triggerLayer) === preset.value })
            row.style.paddingLeft = '22px'
            row.addEventListener('click', function () {
              saveTriggerLayer(preset.value)
              // Re-open rather than close: this is a multi-choice control, so the
              // tick has to be visible after the click or the choice is blind.
              openOverlayMenu()
            })
            menu.appendChild(row)
          })(LAYER_PRESETS[i])
        }

        // 4. Rest opacity — the reading preference for an element over text.
        menu.appendChild(menuLabel(t('menuOpacity'), { disabled: true }))
        for (var j = 0; j < OPACITY_PRESETS.length; j++) {
          ;(function (preset) {
            var row = menuLabel(preset.label, { checked: Math.abs(overlayOpacity - preset.value) < 0.001 })
            row.style.paddingLeft = '22px'
            row.addEventListener('click', function () {
              saveOverlayOpacity(preset.value)
              openOverlayMenu()
            })
            menu.appendChild(row)
          })(OPACITY_PRESETS[j])
        }

        menu.appendChild(menuSeparator())

        // 5. Version + a copyable diagnostic. A stale bundle and a fix that did
        //    not work look identical from the outside, so this is the one line
        //    worth being able to paste.
        var versionRow = menuLabel(CLIENT_VERSION, { hint: t('menuCopy') })
        versionRow.addEventListener('click', function () {
          var diag = 'dsh-flash ' + CLIENT_VERSION +
            ' position=' + currentPosition +
            ' offset=' + overlayOffset.dx + ',' + overlayOffset.dy +
            ' size=' + effectiveTriggerSize() +
            ' layer=' + triggerLayer +
            ' opacity=' + overlayOpacity
          try { navigator.clipboard.writeText(diag) } catch (_) {}
          versionRow.lastChild.textContent = t('menuCopied')
          setTimeout(closeOverlayMenu, 400)
        })
        menu.appendChild(versionRow)

        document.body.appendChild(menu)
        overlayMenuEl = menu
        _overlayState.menuOpen = true
        positionOverlayMenu(menu, anchorRect)

        // Dismissal. Capture phase for the pointer so a click INSIDE the menu is
        // seen before anything closes it, and the button itself is exempt (its
        // own contextmenu handler re-opens, and a left click toggles the panel).
        var onDown = function (ev) {
          // `contains` may be absent in exotic hosts (and in test stubs), and a
          // throw HERE would abort the rest of the handler — which is how a
          // missing `contains` once left `dragging` stuck true and made an
          // unrelated setting look broken. Tolerate its absence.
          var insideMenu = !!(menu.contains && ev.target && menu.contains(ev.target))
          if (insideMenu) return
          if (ev.target === overlayEl) return
          closeOverlayMenu()
        }
        var onKey = function (ev) { if (ev.key === 'Escape') closeOverlayMenu() }
        document.addEventListener('mousedown', onDown, true)
        document.addEventListener('keydown', onKey, true)
        overlayMenuDispose = function () {
          document.removeEventListener('mousedown', onDown, true)
          document.removeEventListener('keydown', onKey, true)
        }
      }

      function unmountOverlayTrigger() {
        window.removeEventListener('resize', positionOverlayTrigger)
        closeOverlayMenu()
        if (overlayEl) overlayEl.removeEventListener('contextmenu', openOverlayMenu)
        if (_overlayAlertUnsub) { try { _overlayAlertUnsub() } catch (_) {} _overlayAlertUnsub = null }
        if (overlayAnchorWatch) {
          try { overlayAnchorWatch.disconnect() } catch (_) {}
          overlayAnchorWatch = null
        }
        if (overlayRetryTimer) { clearTimeout(overlayRetryTimer); overlayRetryTimer = null }
        overlayReanchorScheduled = false
        if (overlayObserver) { try { overlayObserver.disconnect() } catch (_) {} overlayObserver = null }
        overlayAnchor = null
        if (overlayEl) {
          overlayEl.removeEventListener('mousedown', beginOverlayDrag)
          if (overlayEl.parentNode) overlayEl.parentNode.removeChild(overlayEl)
          overlayEl = null
          _overlayState.el = null
        }
        syncOverlayState()
      }

      /** Start a drag of the overlay button. Uses the shared `dragging` /
       *  `dragSource` / `dragMoved` state so `ensureGlobalListeners()`'s move
       *  and end handlers apply unchanged — that machinery already clamps to
       *  the window and already distinguishes a click from a drag. */
      function beginOverlayDrag(e) {
        if (e.button !== 0) return
        e.preventDefault()               // no text selection while dragging
        ensureGlobalListeners()
        dragging = true
        _overlayState.dragging = true
        dragSource = 'trigger'
        dragMoved = false
        dragStartX = e.clientX
        dragStartY = e.clientY
        if (overlayEl) {
          overlayEl.style.cursor = 'grabbing'
          // A drag is an interaction: solid for its duration, whatever the rest
          // setting says, so the button stays trackable while it moves.
          paintOverlayOpacity()
        }
      }

      // ── Register drag and outside-click handlers lazily ──
      function ensureGlobalListeners() {
        if (handleDragMove) return

        handleDragMove = function (e) {
          if (!dragging) return
          var dx = e.clientX - dragStartX
          var dy = e.clientY - dragStartY
          if (Math.abs(dx) > 3 || Math.abs(dy) > 3) dragMoved = true
          if (dragSource === 'head' && panelContainer) {
            var panelRect = panelContainer.getBoundingClientRect()
            var newLeft = panelRect.left + dx
            var newTop = panelRect.top + dy
            newLeft = Math.max(0, Math.min(newLeft, window.innerWidth - panelRect.width))
            newTop = Math.max(0, Math.min(newTop, window.innerHeight - panelRect.height))
            panelContainer.style.left = newLeft + 'px'
            panelContainer.style.right = 'auto'
            panelContainer.style.top = newTop + 'px'
            panelContainer.style.bottom = 'auto'
            dragStartX = e.clientX
            dragStartY = e.clientY
          } else if (dragSource === 'trigger' && overlayEl) {
            // Translate the pointer movement back into the stored offset, which
            // is what makes A1 work: the button is placed from the conversation
            // corner, so dragging it must adjust that relationship, not a pair
            // of absolute coordinates. `positionOverlayTrigger()` then does the
            // clamping and the scrollbar/rail clearance, so a drag that runs
            // past an edge simply stops there instead of needing its own rules.
            if (currentPosition === 'viewport.free') {
              // Window-absolute: the pointer's delta maps 1:1 onto the stored
              // {x, y}. No conversation viewport gate — a free button stays
              // draggable with or without a session open. Clamping happens
              // inside positionOverlayTrigger().
              freeOffset = { x: freeOffset.x + dx, y: freeOffset.y + dy }
              positionOverlayTrigger()
              // Reset the drag origin like the corner branch does below.
              // Without it, `dx`/`dy` stay cumulative from the mousedown while
              // `freeOffset` is ALSO mutated each move, so the button
              // over-accumulates and runs away in the drag direction — slammed
              // into a window edge, then persisted there on release (the
              // "icon ends up in the top-left after a drag/plus every reload"
              // effect).
              dragStartX = e.clientX
              dragStartY = e.clientY
            } else {
              var vp = conversationViewport()
              if (vp) {
                var nextDx = overlayOffset.dx - dx
                var nextDy = overlayOffset.dy + dy
                // `dx` is floored at 0 because a negative one would place the
                // button past the right edge, over the scrollbar. `dy` is NOT
                // floored here: dragging above the corner is a legitimate
                // gesture that the clamp below turns into "rest against the top
                // edge", and flooring it here would silently eat the pointer's
                // travel so that dragging back down felt detached.
                overlayOffset = { dx: Math.max(0, nextDx), dy: nextDy }
                positionOverlayTrigger()
              }
            }
            dragStartX = e.clientX
            dragStartY = e.clientY
          }
        }
        handleDragEnd = function () {
          if (!dragging) return
          dragging = false
          _overlayState.dragging = false
          if (dragSource === 'trigger') {
            if (overlayEl) overlayEl.style.cursor = 'grab'
            // Persist only on release, not on every move — a drag is one
            // intent, and writing through the preference bridge per mousemove
            // would be a host round trip per pixel.
            if (dragMoved) {
              if (currentPosition === 'viewport.free') saveFreeOffset(freeOffset)
              else saveOverlayOffset(overlayOffset)
            }
            // The drag FORCED solid; releasing must hand brightness back to the
            // rest/hover rule. Without this the button stays at hover brightness
            // whenever the pointer is not over it when the drag ends.
            paintOverlayOpacity()
          }
          dragSource = null
        }
        handleOutsideClick = function (e) {
          if (!panelVisible) return
          // Respect close-on-blur setting (shared key with workbench mode)
          try {
            var cobMode = localStorage.getItem('dsh-flash:close-on-blur')
            if (cobMode === 'off') return  // disabled — don't close on outside click
          } catch (_) {}
          if (panelContainer && panelContainer.contains(e.target)) return
          // A portaled dropdown list anchored to a panel select is part of the
          // panel even though it lives on <body> — clicking an option must
          // CHOOSE it, not close the panel behind it.
          if (e.target && e.target.closest && e.target.closest('[data-dsh-flash-dropdown]')) return
          var badgeEl = e.target.closest && e.target.closest('[data-dsh-flash-trigger]')
          if (badgeEl) return
          closePanel()
        }
        handleEscape = function (e) {
          if (e.key === 'Escape' && panelVisible) closePanel()
        }
        document.addEventListener('mousemove', handleDragMove)
        document.addEventListener('mouseup', handleDragEnd)
        document.addEventListener('mousedown', handleOutsideClick, true)
        document.addEventListener('keydown', handleEscape, true)
      }

      // ── Mount the trigger if it needs no service ──
      // The overlay reads only the DOM, so it mounts now. Slot-based positions
      // wait for `slots` below.
      applyTrigger(currentPosition)

      // ── Wait for the slots service via ctx.inject ──
      // ctx.inject(['slots'], callback) creates a sub-plugin that waits until
      // the 'slots' service is available, then runs the callback. This works
      // even though dsh-flash has inject:[] (no hard dependency on slots).
      // The inject return is a Cordis Fiber. Capturing it makes the standalone
      // mount fully re-entrant: `mountStandaloneSlotTrigger` can be torn down
      // and mounted again on the same ctx (the dock-hidden detach/re-attach
      // cycle) without the slots watcher double-registering. Disposing the
      // fiber unloads the slot injection AND the standalone Layout switches it
      // registers below, so a later remount starts from a clean slate.
      var slotsFiber = ctx.inject(['slots'], function (scope) {
        var slots = scope.slots
        console.log('[dsh-flash] standalone mode: slots service available, mounting trigger')

        // ── Standalone-Layout: one claim-aware visibility gate for all three ──
        // The trigger-position / trigger-size / close-on-blur switches restyle
        // the STANDALONE ⚡. When a dock host holds a CLAIM the standalone ⚡
        // stands down, so a workbench panel must not keep drawing Layout controls
        // that have nothing to act on — that is the whole point of mode mutual
        // exclusion. It is a single gate (not three copies) so the two modes can
        // never disagree about which switches the other surface should show.
        // `visible` drops only the ROW while the state stays registered; readers,
        // the changelog and ordering all keep working, and editing modes still
        // list every registered control by QuickSwitchDefinition design.
        // `dshFlashHost` is exposed through `_exposeHook`, which stores
        // `() => panelHost` — a FUNCTION, not the host object — so it is called
        // to reach `panelHost`, then queried for whether a live claim exists.
        // claim/release remount this closure (a fresh `visible` closure with
        // fresh state), so no extra notifyChange is needed for the flip.
        function standaloneVisible() {
          try {
            var host = typeof window.dshFlashHost === 'function'
              ? window.dshFlashHost()
              : window.dshFlashHost
            return !(host && typeof host.isClaimed === 'function' && host.isClaimed())
          } catch (_) { return true }
        }

        // ── Inject trigger into a slot by position value ──
        // SLOT POSITIONS ONLY. The overlay is mounted by `applyTrigger()` before
        // this callback runs, so it must not be mounted here as well — one
        // position with two mount paths is how "it mounted twice" and "it never
        // mounted" both become possible.
        function injectTrigger(posValue) {
          var posConfig = TRIGGER_POSITIONS.find(function (p) { return p.value === posValue })
          if (!posConfig || !posConfig.slot) return null

          var Component = QuickTriggerIconButton

          return ctx.effect(function () {
            ensureGlobalListeners()
            return slots.inject(posConfig.slot, function () {
              return slots.register({
                name: posConfig.slot,
                id: 'dsh-flash-trigger',
                locale: NS,
              }, Component)
            })
          }, 'dsh-flash: standalone trigger (' + posValue + ')')
        }

        // ── Inject the initial trigger ──
        // Skipped when the selected position is the overlay: it was mounted
        // before this callback ran, because it does not need this service.
        slotDispose = isOverlayPosition(currentPosition) ? null : injectTrigger(currentPosition)

        // ── Register trigger-position switch ──
        if (registry) {
          registry.registerSwitch({
            id: 'dsh-flash:trigger-position',
            label: L('triggerPosition'),
            icon: 'pin',
            type: 'select',
            group: 'layout',
            order: 25,
            visible: standaloneVisible,
            options: TRIGGER_POSITIONS.map(function (p) {
              return { label: p.label, value: p.value }
            }),
            getValue: function () { return currentPosition },
            setValue: function (v) {
              if (v === currentPosition) return
              // Close panel if open
              if (panelVisible) closePanel()
              // Switch position. `currentPosition` and `_overlayState.position`
              // are both written by applyTrigger(), the single writer.
              saveTriggerPosition(v)
              // Tear down whatever was mounted and bring up the new one. For an
              // overlay target this mounts immediately; for a slot target it
              // clears the overlay and lets the injection below register.
              applyTrigger(v)
              if (!isOverlayPosition(v)) slotDispose = injectTrigger(v)
              // The size ceiling moved with the position, so the new button must
              // be repainted at its clamped size and the slider re-labelled.
              applyTriggerSize()
              registry.notifyChange('dsh-flash:trigger-size')
            },
          })

          // ── Register trigger-size switch (standalone Layout group) ──────
          //    Sits beside trigger-position on purpose: the two together say
          //    "where the entry point is, and how big". The slider spans the
          //    OVERLAY ceiling (64) so its track and its printed value always
          //    agree; the ceiling actually in force is applied by getValue and
          //    by setValue's clamp, which is what makes a slot position show 48
          //    and the overlay position show the larger stored value.
          registry.registerSwitch({
            id: 'dsh-flash:trigger-size',
            label: L('triggerSize'),
            icon: 'ruler',
            type: 'slider',
            group: 'layout',
            order: 26,
            // Standalone-Layout only — the same mutual-exclusion gate as the
            // other Layout switches (see `standaloneVisible` above): once a dock
            // host claims the panel the standalone ⚡ stands down, so a size
            // control with nothing to act on must not be drawn inside the
            // workbench panel. It drops only the ROW; the state stays registered
            // and every reader keeps working.
            visible: standaloneVisible,
            min: TRIGGER_SIZE_MIN,
            max: TRIGGER_SIZE_OVERLAY_MAX,
            step: 2,
            formatLabel: function (px) { return px + ' px' },
            getValue: function () { return effectiveTriggerSize() },
            setValue: function (v) {
              // Bounded by the ABSOLUTE ceiling, never by the current position's.
              // Clamping the stored value to `triggerSizeMax` would let a slot
              // position overwrite a larger value the overlay is entitled to: set
              // 64 on the overlay, switch to a slot position, nudge the slider,
              // and the 64 would be permanently replaced by 48. The per-position
              // ceiling belongs to `getValue()` — what is DRAWN and DISPLAYED —
              // which is the whole reason the two are separate readers.
              saveTriggerSize(clampTriggerSize(v, TRIGGER_SIZE_OVERLAY_MAX))
              // Two entry points, two mechanisms. The overlay is a plain DOM
              // element owned by this closure, so it is resized imperatively.
              // The slot button is a React component that recomputes its style
              // during render, so it needs a re-render — and it gets one from the
              // registry subscription below, because `notifyChange` is what the
              // panel and that button both listen to.
              applyTriggerSize()
              registry.notifyChange('dsh-flash:trigger-size')
            },
          })
        }

        // ── Register close-on-blur switch (standalone Layout group) ──
        //    Same setting as the panel-header toggle, and the same control
        //    surface users had before it moved to the header. writeCloseOnBlur()
        //    is the only writer, so this switch and the header toggle stay in
        //    step in both directions. Standalone mode only: in workbench mode no
        //    built-in switch carries group 'layout', which is exactly why that
        //    category is absent there.
        if (registry) {
          registry.registerSwitch({
            id: 'dsh-flash:close-on-blur',
            label: L('closeOnBlur'),
            // The SAME entry the header button is drawn from — see `_ICON_PATHS['close-on-blur']`.
            icon: 'close-on-blur',
            type: 'buttongroup',
            group: 'layout',
            order: 42,
            visible: standaloneVisible,
            options: i18nOptions([['closeOnBlurOff', 'off'], ['closeOnBlurOn', 'floating']]),
            getValue: function () { return readCloseOnBlur() ? 'floating' : 'off' },
            setValue: function (v) { writeCloseOnBlur(v !== 'off', registry) },
          })
        }
      })

      // ── Return cleanup function ──
      // Note: ctx.inject creates a sub-plugin that is automatically disposed
      // when the parent (dsh-flash) is disposed, so slot injection cleanup
      // is handled by Cordis lifecycle. We only need to clean up DOM resources.
      // When this mount is torn down for a detach/re-attach cycle, dispose the
      // slots watcher fiber explicitly as well — that unloads the slot
      // injection and the standalone Layout switches, so a remount is clean.
      return function () {
        // Tear down BOTH entry points the standalone mount can own: the slot
        // trigger AND the overlay ⚡. `applyTrigger()` mounts the overlay itself
        // (it needs no `slots` service), so disposing the slots fiber below can
        // never reach it — omit this call and the draggable ⚡ with its
        // right-click menu survives a dock-hidden detach/re-attach cycle as a
        // stray overlay, still draggable and still offering its context menu.
        //
        // Every step is guarded, and the order is load-bearing.
        //
        // This teardown used to run its steps BARE. `unmountOverlayTrigger()`
        // ends in an unguarded `syncOverlayState()`, and `panelContainer.remove()`
        // was bare too — so a single throw anywhere in that chain abandoned the
        // rest of it. The consequence is the defect this comment exists for:
        // `_unmountCoreStandalone()` clears its holder BEFORE calling this, and
        // swallows whatever escapes into a `console.warn`. So an abandoned
        // teardown leaves the container mounted AND frees the holder, and the
        // next `_mountCoreStandalone()` builds a second closure with its own
        // `panelContainer = null`. The `if (panelContainer) return` guard cannot
        // help across closures, so `<body>` accumulates one panel per failed
        // cycle. Each orphan is frozen at its last render — a full tab header
        // that never re-renders and therefore never follows compact mode. That
        // is exactly "one more tab header per toggle, still visible in compact".
        //
        // So: guard everything, and null every DOM reference afterwards so even
        // a re-entrant call cannot act on a node that is already gone.
        try { unmountOverlayTrigger() } catch (_) {}
        try { unmountPanel() } catch (_) {}
        _standaloneOpenPanel = null  // clear the module-level reference
        if (slotDispose) {
          try { slotDispose() } catch (_) {}
          slotDispose = null
        }
        if (slotsFiber && slotsFiber.dispose) {
          try { slotsFiber.dispose() } catch (_) {}
          slotsFiber = null
        }
        if (panelObserver) { try { panelObserver.disconnect() } catch (_) {} panelObserver = null }
        // Drop every preference listener this mount registered. Without this the
        // module-level `_prefListeners` array grows by one per cycle, each entry
        // replaying against a closure whose nodes are long gone.
        for (var _u = 0; _u < _prefUnsubs.length; _u++) {
          try { _prefUnsubs[_u]() } catch (_) {}
        }
        _prefUnsubs.length = 0
        if (panelContainer) {
          try { panelContainer.remove() } catch (_) {}
          panelContainer = null
        }
        reactRoot = null
        floatingHead = null
        floatingTitle = null
        compactBtn = null
        cobBtn = null
        reloadBtn = null
        closeBtn = null
        if (cobDispose) { try { cobDispose() } catch (_) {} cobDispose = null }
        // Remove AND null. These are per-mount closures, so a REMOUNT builds fresh
        // ones either way — nulling is not what makes the next mount attach its
        // listeners, and it is worth saying so, because the guard in
        // `ensureGlobalListeners()` reads as if it were. What nulling does buy is
        // that a second, re-entrant call into this teardown cannot try to remove
        // the same handlers twice, and that nothing left in this closure still
        // names a function that is no longer attached to anything.
        if (handleDragMove) document.removeEventListener('mousemove', handleDragMove)
        if (handleDragEnd) document.removeEventListener('mouseup', handleDragEnd)
        if (handleOutsideClick) document.removeEventListener('mousedown', handleOutsideClick, true)
        if (handleEscape) document.removeEventListener('keydown', handleEscape, true)
        handleDragMove = null
        handleDragEnd = null
        handleOutsideClick = null
        handleEscape = null
      }
    }
//#endregion ───────────────────────────────────────────────────────────────────

//#region SkinSystem ───────────────────────────────────────────────────────────
    // ═══════════════════════════════════════════════════════════════════════
    // The skin subsystem, as one seam.  Everything below — the seven discovery
    // phases, the loader-entry writes, the trace ring, the switch registration —
    // was inlined in apply(), where it occupied ~2450 lines between two unrelated
    // consumers of `registry`.  It is a factory rather than a module because the
    // client half has no build step (see AGENTS.md), and because it still reads
    // four things from this closure: L for the switch labels, savePrefs/_prefCtx
    // and _hostPrefs for the preference bridge, and CLIENT_VERSION for its boot
    // trace.  Only ctx and registry are passed: they are what apply() owns.
    //
    // It returns the eight symbols the rest of apply() actually calls; the other
    // ~60 declarations are private to it.  Calling it is a pure read — it mounts
    // nothing.  Its side effects (the dshFlashSkinTrace/dshFlashSkinSwitch
    // globals and the boot trace line) are the ones the inlined code already had
    // at the same point in apply(), and the returned switch is registered through
    // the caller's ctx.effect, so a stop disposes every bit of it.
    // ═══════════════════════════════════════════════════════════════════════
    function createSkinSystem(ctx, registry) {
        // ── Skin plugin switcher ────────────────────────────────────────
        // Detects installed skin plugins by scanning the DOM for <style> and
        // <link> tags with data-plugin attributes containing skin-related
        // keywords, plus body data-dsh-* attributes.  Supports switching
        // between installed skins and "default" (no skin) by toggling the
        // `disabled` property on style/link tags and body attributes.
        //
        // NOTE: We intentionally do NOT use a MutationObserver to watch for
        // new skin plugins being loaded. A previous MutationObserver on
        // <head> fired on every DOM change (including DSH's own style
        // mutations during sidebar transitions), which called
        // registry.notifyChange() and triggered React re-renders that
        // corrupted the sidebar state, causing the entire sidebar to
        // collapse on any activity bar click. Instead, we re-scan the DOM
        // each time the panel becomes active (via the skinTick state).
        const _skinStorageKey = 'dsh-flash:active-skin'
        const _skinHint = /skin|theme(?!-manager)|maid|whale|aqua|endfield|claude|galgame|glass|neon|cyber|pixel|anime|game|transparent|ocean|sea|wallpaper|pastel|nocturne|day-night|visual|vtuber|waifu|dream|codex|qingxiao|kafka|verdandi|blue-whale|whalegirl|neo|bloom/i
        // Theme-only plugins that match _skinHint but should NOT appear in the
        // skin switcher — they work through the theme service, not CSS/body-attr.
        //
        // `timeline` belongs here for a different reason: dsh-codex-timeline
        // matches _skinHint through its `codex` token — a token that exists
        // for an actual Codex-style skin — while it is not a skin at all. It
        // enhances DSH's turn rail in place and injects a
        // `<style data-plugin="dsh-codex-timeline">`, i.e. it looks exactly
        // like a CSS skin to the DOM scan. Keeping it out also protects IT:
        // the switcher deactivates a skin by REMOVING its style element
        // (Critical Rule 2), which would strip the plugin's own stylesheet.
        // Same "another plugin owns the timeline" notion as _timelineOwner().
        //
        // `dsh-skin-market` is the MARKET ITSELF, and it is the reason this
        // entry exists rather than the `skin` token being narrowed: the plugin
        // that reports the installed-skin list was being offered as one of the
        // skins. Its name contains `skin`, so `_isThemeName()` kept it, and
        // `_labelFromId('dsh-skin-market')` strips the `dsh-` prefix and the
        // trailing `-skin` → **"Market"**, which is the entry users saw and
        // nothing happened when they picked it: activating the market is not a
        // visual state, and its own row is `disabled` in the market's registry
        // anyway. Narrowing the `skin` token is NOT the fix — it is what makes
        // every real `<name>-skin` package discoverable — so the market is
        // excluded by name, the same way the timeline plugin is.
        const _skinExclude = /black-hole|theme-manager|dsh-bloom-theme|timeline|dsh-skin-market|dsh-skin-market\/client/i
        // Known activation attributes: mapping from pluginId → attribute name.
        // DSH skins mark themselves active either on <body> or on <html>, so
        // every check below looks at BOTH elements.  Only list skins that may
        // NOT have a <style data-plugin="…"> tag discoverable by DOM scan; if a
        // skin IS found via DOM scan its attribute is looked up from this same
        // map, so every entry here serves double duty.
        // IMPORTANT: never map two plugin IDs to the same attribute — that
        // creates phantom entries in the skin switcher.
        const _skinBodyAttrs = {
          '@dsh-external/dsh-client-ui-skin-maid-atelier': 'data-dsh-maid-atelier',
          // Marks itself on <html>, not <body> (lib/client.js: setAttribute on
          // document.documentElement inside ctx.effect).
          'dsh-official-homepage-theme': 'data-dsh-harness-official-theme',
          // Sets data-dsh-claude-style on <body> via body.setAttribute inside
          // ctx.effect().  The <style data-skin-chrome> tag uses the style-element
          // ID ("claude-style-skin-style") rather than the package name, so the
          // body-attr mapping is essential for Phase 1b/4 activation detection.
          'claude-style-skin': 'data-dsh-claude-style',
        }

        // ── There is NO dsh-market integration here, and that is deliberate ──
        // This block used to hold `_marketThemes`, `_marketAvailable()`,
        // `_isMarketLiveTheme()` and `_invalidateMarketThemes()` for the
        // `/dsh-market/installed` + `/use-skin` API. Nothing in this tree ever
        // ASSIGNED `_marketThemes` — the market's loader and activation functions
        // were replaced by DSH's own plugin manager — so every one of those
        // predicates was permanently FALSE while still being called as if it were
        // a guard. They are gone; discovery and activation now go through
        // `ctx.remote.pluginManager` alone, and `_skinAllowed()` is a PURE name
        // heuristic. See the `## Skin System Architecture` note in AGENTS.md.
        //
        // Removing them is behaviour-preserving in BOTH directions, which is what
        // makes it safe: every reader was inside `if (_marketThemes …)` or
        // `if (_isMarketLiveTheme(…))`, so a permanently-false predicate meant the
        // branch never ran. The one place that read it as a NEGATIVE — the
        // `state === 'disabled'` filters — likewise never filtered.
        //
        // ── There is deliberately NO "disable the plugin" path here ──────────
        //    A skin that identifies nothing in the DOM (see `_skinNotControllable`)
        //    looks like it needs one, and `/dsh-market/toggle` looks like the
        //    answer. IT IS NOT. That route is the market's PLUGIN switch, not a
        //    skin switch: it writes `disabled: true` into the user patch layer
        //    *and* removes the package from `dsh.profile.bundles` — it edits the
        //    install layers. Driving it from a skin dropdown dismantles the
        //    user's profile: both themes were dropped from `bundles` and could
        //    no longer be enabled from the theme page at all, because
        //    `activateTheme()` (the theme path) only does live loader updates
        //    plus `state.json` and never clears a patch row or restores a bundle
        //    row. One write, no way back. A UI control must never reach for the
        //    install layers; if this comes up again, make the control HONEST
        //    instead (`_warnSkinNotControllable`) or exclude the skin.

        /** Human label from a package name, mirroring the DOM-scan rules. */
        function _labelFromId(id) {
          let label = String(id).split('/').pop() || String(id)
          label = label.replace(/^dsh-(client-)?(ui-)?(skin-)?/, '')
          label = label.replace(/[_-]?(ui|skin|theme|plugin)$/i, '')
          if (!label) label = String(id).split('/').pop() || String(id)
          label = label.replace(/[-_]+/g, ' ')
          label = label.replace(/\b\w/g, (c) => c.toUpperCase())
          return label
        }

        /**
         * The market's own theme classification is registry-backed, so we do
         * not re-implement it: we take every installed package the market
         * reports and keep it when the name looks like a skin/theme.  That is
         * deliberately broader than the DOM scan's hint because a disabled
         * theme has no DOM evidence to lean on.
         */
        function _isThemeName(name) {
          return _skinHint.test(name) && !_skinExclude.test(name)
        }

        /** Dispose handle for the skin switch (null when not registered). */
        var _skinSwitchDispose = null

        /**
         * Optimistic skin selection — set immediately in setValue() so that
         * getValue() returns the user's choice before the async activation
         * completes.  Cleared when the activation finishes or the page reloads.
         * This prevents the dropdown from snapping back to the old value while
         * the new skin is loading.
         */
        var _pendingSkinId = null
        /**
         * Skins WE switched off on this page. Their marks can linger — a plugin's own
         * dispose does not always take its style tag or its data-* attribute with it — and
         * a lingering mark is then RESIDUE, not evidence of rendering. `_skinInEffect()`
         * cannot tell those apart (its whole limitation), so the dropdown must stop naming
         * a skin once we have switched it off.
         */
        var _skinSwitchedOff = {}

        /**
         * Activation generation for the plugin-manager path (`_activateThemeViaPluginManager`).
         *
         * Distinct from `_applySkinGen`, which guards the in-page CSS path: the
         * two are independent mechanisms and sharing one counter would let a CSS
         * activation cancel a market one (or the reverse). Bumped per request so
         * a superseded call can tell that its result no longer describes what the
         * user asked for — it must then neither release the NEWER pending value
         * nor repaint the dropdown with a stale one.
         */
        var _skinActivationGen = 0

        /** Shared "Default" option for the skin switch. */
        var _defaultSkinOpt = { label: L('skinDefault'), value: 'default' }

        /** Register the skin switch; idempotent — skips if already registered. */
        function _registerSkinSwitch() {
          if (_skinSwitchDispose) return
          // On record, because "the dropdown does not exist" is one of the ways a
          // skin press can do nothing — and it is invisible in every other clue.
          _skinTrace('switch', { id: 'dsh-flash:skin' })
          _skinSwitchDispose = registry.registerSwitch({
            id: 'dsh-flash:skin',
            label: L('skin'),
            icon: 'palette',
            type: 'select',
            group: 'appearance',
            order: 25,
            // The other half of the inline "skin-theme" cluster. EVERY member
            // must declare `clusterInline` or the unit falls back to the
            // stacked card, and the row's title is declared once, on the head.
            cluster: 'skin-theme',
            clusterInline: true,
            options: () => {
              try {
                // Kick an async refresh when the cache is empty or stale —
                // disabled skins are invisible to the DOM/boot scan, so only
                // the plugin manager can discover them.  The first options()
                // call may return before the fetch completes; once it does,
                // registry.notifyChange triggers a re-render that picks up
                // the newly populated list.
                if (!_pluginEntriesCache) _refreshPluginEntries()
                // Same kick for the profile inventory (phase 6). On DSH Desktop
                // this is the ONLY source for an installed-but-switched-off
                // skin, because the plugin manager answers nothing there.
                _refreshProfilePackages()
                // ONE list, shared with _applySkin() — see _knownSkins(). The
                // market extras are the installed-but-not-loaded skins: absent
                // from the DOM and from the boot manifest, so the scan alone
                // cannot see them.
                const skins = _knownSkins()
                const opts = [{ label: _defaultSkinOpt.label, value: _defaultSkinOpt.value }]
                for (const skin of skins) {
                  opts.push({
                    label: skin.label,
                    value: skin.id,
                  })
                }
                return opts
              } catch (e) {
                console.error('[dsh-flash] skin options() threw:', e)
                return [_defaultSkinOpt]
              }
            },
            getValue: () => {
              try { return _getActiveSkinId() } catch (_) { return 'default' }
            },
            setValue: (v) => {
              // Set optimistic selection immediately so the dropdown updates
              // before the async skin activation completes.
              _pendingSkinId = (v === 'default') ? null : v
              // Every skin activation now goes through the plugin manager path
              // when the skin has a loader entry.  The distinction between
              // "market theme" and "plugin-local CSS skin" no longer exists —
              // if the plugin manager can address the entry, it is switched there;
              // otherwise _applySkin() handles it in-page.
              _skinTrace('press', { value: v, path: 'pluginManager' })
              if (v !== 'default') {
                const gen = ++_skinActivationGen
                const target = _knownSkins().find((s) => s.id === v)
                if (target && _skinNotControllable(target)) {
                  // Handle-less skins already go through _switchSkinBundle; the
                  // reload that lands the write comes from the activation path
                  // below it (`_activateThemeViaPluginManager` → `_fadeBeforeReload`,
                  // traced as `reload why=pluginManager:<name>`). Do NOT reload
                  // here as well — the harness pins one reload per press, and a
                  // second one is a double page load for no gain.
                  _switchSkinBundle(target, true).then(function () { return _activateThemeViaPluginManager(v, gen) })
                } else {
                  _activateThemeViaPluginManager(v, gen)
                }
                return
              }
              _applySkin(v)
              _pendingSkinId = null
            },
          })
        }

        /** Unregister the skin switch; idempotent. */
        function _unregisterSkinSwitch() {
          if (_skinSwitchDispose) {
            _skinSwitchDispose()
            _skinSwitchDispose = null
          }
        }

        /**
         * Fetch installed plugins/bundles from DSH's native plugin manager;
         * safe to call repeatedly.  Replaces _refreshMarketThemes().
         */
        function _refreshPluginEntries() {
          _fetchPluginEntries().then(function (snapshot) {
            // Sync managed plugins' enable flags with the currently active skin.
            // This runs after every fetch to heal stale state from earlier
            // versions or external changes.
            var activeId = _getActiveSkinId()
            _syncManagedEnableFlags(activeId !== 'default' ? activeId : null)

            if (typeof console !== 'undefined' && console.debug) {
              var skinEntries = snapshot.entries.filter(function (e) { return _skinAllowed(e.moduleName) })
              var skinBundles = snapshot.bundles.filter(function (b) { return _skinAllowed(b.name) })
              console.debug('[dsh-flash] plugin entries fetched:',
                snapshot.entries.length, 'entries (' + skinEntries.length + ' skin-like),',
                snapshot.bundles.length, 'bundles (' + skinBundles.length + ' skin-like),',
                'pm:', !!_pluginManagerRemote(), 'pi:', !!_pluginInventoryRemote())
            }

            // Re-render the dropdown with the newly known entries — but ONLY when
            // something actually arrived.  This notify is what closes the retry
            // loop: `options()` kicks a fetch whenever there is no cache, a failed
            // read is deliberately not cached, and an unconditional notify would
            // turn that into render → fetch → notify → render forever.  Notifying
            // only on real data means a failure retries on the next organic
            // render instead.
            if (snapshot.entries.length > 0 || snapshot.bundles.length > 0) {
              try { registry.notifyChange('dsh-flash:skin') } catch (_) {}
            }
          })
        }


        /**
         * Gate every scan phase must pass before listing a plugin.
         *
         * Without the market's registry classification, this is a pure name
         * heuristic: the id must match _skinHint and must NOT match _skinExclude.
         * This is the same check the DOM scan already applies, and it is the
         * only option without the market's category data.  A non-theme package
         * whose name contains "skin"/"theme" may appear; this is accepted —
         * the name heuristic is what the DOM scan already uses for its own
         * discovery, so the two paths agree.
         *
         * Returns true = LIST IT.
         */
        function _skinAllowed(id) {
          return _skinHint.test(id) && !_skinExclude.test(id)
        }



        /**
         * Installed skin plugins NOT yet found by the DOM scan, discovered through
         * the plugin manager's entry/bundle lists.  Replaces _marketThemeExtras(),
         * which used /dsh-market/installed.
         *
         * A disabled skin has no DOM evidence (no style tags, no body attributes),
         * so only the plugin manager can discover it.
         */
        function _pluginManagerSkinExtras(seenIds) {
          var snapshot = _pluginEntriesCache
          if (!snapshot) return []
          var out = []
          var bundleMap = {}
          for (var b = 0; b < snapshot.bundles.length; b++) {
            var bundle = snapshot.bundles[b]
            if (bundle && bundle.name) bundleMap[bundle.name] = bundle
          }

          // Discover from entries (listPlugins)
          for (var i = 0; i < snapshot.entries.length; i++) {
            var entry = snapshot.entries[i]
            if (!entry || !entry.moduleName) continue
            var id = _skinBundleName(entry.moduleName)
            if (id.endsWith('/client')) id = id.slice(0, -7)
            if (seenIds.has(id)) continue
            if (!_skinAllowed(id)) continue
            if (_managedSkins[id]) continue
            seenIds.add(id)
            var managed = _managedSkins[id]
            out.push({
              id: id,
              label: (managed && managed.label) || _labelFromId(id),
              state: entry.enabled ? 'live' : 'disabled',
            })
          }

          // Discover from bundles (listBundles) — catches packages with no
          // addressable entry (e.g. disabled bundles not yet composed)
          for (var j = 0; j < snapshot.bundles.length; j++) {
            var bun = snapshot.bundles[j]
            if (!bun || !bun.name) continue
            if (seenIds.has(bun.name)) continue
            if (!_skinAllowed(bun.name)) continue
            if (_managedSkins[bun.name]) continue
            seenIds.add(bun.name)
            out.push({
              id: bun.name,
              label: _labelFromId(bun.name),
              state: bun.enabled ? 'live' : 'disabled',
            })
          }

          return out
        }

        /**
         * Every skin the dropdown can offer, as ONE list.
         *
         * `options()` merges the DOM/boot scan with the plugin manager's
         * installed-but-not-loaded themes, but `_applySkin()` used to iterate
         * the SCAN ALONE — so a skin reachable only through the plugin manager
         * could not be acted on at all: not activated, and not switched off by
         * 默认.  The two lists disagreeing about what exists is the defect; one
         * list serving both callers is the fix.
         *
         * A pm-only entry exposes no DOM handle by construction — its
         * bundle is not loaded, so it has no style tag in this page.
         * `_skinNotControllable()` reads that shape, which is why 默认 can only
         * report such a skin rather than switch it off.
         */
        function _knownSkins() {
          const skins = _scanInstalledSkins()
          const seenIds = new Set(skins.map((s) => s.id))
          for (const extra of _pluginManagerSkinExtras(seenIds)) {
            skins.push({
              id: extra.id,
              label: extra.label,
              state: extra.state,
              sel: null,
              isActive: extra.state === 'live',
              bodyAttr: _skinBodyAttrs[extra.id] || null,
              pmOnly: true,
            })
          }
          return skins
        }

        /**
         * Activate a theme through DSH's native plugin manager.
         *
         * Enables the target skin's loader entry and disables every other skin
         * entry, then reloads the page.  This replaces _activateThemeViaMarket(),
         * which used POST /dsh-market/use-skin.
         *
         * `gen` is the caller's activation generation: a later click supersedes
         * this one, and a superseded call must not clear the NEWER pending value.
         */
        function _activateThemeViaPluginManager(name, gen) {
          var current = function () { return gen === undefined || gen === _skinActivationGen }
          var release = function (why) {
            _skinTrace('pluginManager', { name: name, status: 'refused', why: why })
            if (!current()) return false
            _pendingSkinId = null
            console.warn('[dsh-flash] could not activate "' + name + '" through the plugin manager — ' + why +
              ' — selection released; the dropdown shows the theme that is actually live')
            try { registry.notifyChange('dsh-flash:skin') } catch (_) {}
            return false
          }

          var pm = _pluginManagerRemote()
          if (!pm) return Promise.resolve(release('the plugin manager remote did not resolve'))

          return Promise.resolve()
            .then(function () { return typeof pm.listPlugins === 'function' ? pm.listPlugins() : [] })
            .then(function (rows) {
              if (!current()) return false
              var allSkins = _knownSkins()
              var bundleName = _skinBundleName(name)
              var targetRow = _skinEntryRow(rows, bundleName)

              if (!targetRow) {
                // No addressable loader entry — fall back to _applySkin which
                // handles in-page CSS activation for controllable skins and the
                // bundle fallback for handle-less skins.  This is the "otherwise
                // _applySkin() handles it in-page" part described in the setValue
                // comment that was never implemented.
                _skinTrace('pluginManager', { name: name, status: 'fallback' })
                _applySkin(name)
                _pendingSkinId = null
                return true
              }

              var pending = []

              // Enable the target — BOTH halves, exactly like the disable path below.
              // The ENTRY row is the RUNNING loader; `dsh.profile.bundles` is the NEXT
              // BOOT, and an entry that reads `disabled: false` while the package is
              // ABSENT from the roster does not load: it stays installed and never comes
              // back. MEASURED live: 默认 switched Claude off in both layers, and
              // selecting Claude again left `bundleCalls` EMPTY — Claude could be
              // switched off but never switched back on. A handle-less target escapes
              // this because `setValue()` writes its bundle BEFORE calling here; a CSS
              // skin WITH a row takes this branch, which wrote the entry and stopped.
              var targetWasOff = (targetRow.enabled !== true)
              if (targetWasOff) {
                pending.push(
                  Promise.resolve(pm.setPluginEnabled(targetRow.entryId, true))
                    .then(function () { return true }, function (e) {
                      console.warn('[dsh-flash] setPluginEnabled(true) failed for "' + bundleName + '": ' + String((e && e.message) || e))
                      return false
                    })
                )
              }
              // `entryWritten` only when we really wrote the row above: when the row
              // already reads `true` this still has to consult the roster, because an
              // earlier 默认 press is exactly what removed the package from it.
              var targetSkin = null
              for (var ts = 0; ts < allSkins.length; ts++) {
                if (allSkins[ts].id === name) { targetSkin = allSkins[ts]; break }
              }
              pending.push(_switchSkinBundle(targetSkin || { id: name }, true, {
                silent: true, entryWritten: targetWasOff,
              }))

              // Disable every other skin
              for (var i = 0; i < allSkins.length; i++) {
                var skin = allSkins[i]
                if (skin.id === name) continue
                var otherName = _skinBundleName(skin.id)
                var otherRow = _skinEntryRow(rows, otherName)
                if (otherRow && otherRow.entryId) {
                  // ── the ENTRY row is only half; the roster has to follow ──────────
                  // This branch used to write `setPluginEnabled(entryId, false)` and stop.
                  // That leaves the package inside `dsh.profile.bundles` — off in the
                  // loader, still composed in on the next boot — which is the reported
                  // "从 Claude 切换为 Dream 皮肤后 Claude 没被停用". MEASURED: the entry row
                  // really did go to `false` (`pluginCalls:
                  // ["dream-skin:true","ui-skin-claude-style:false"]`) while `bundleCalls`
                  // stayed EMPTY, and `claude-style-skin` was still in the roster.
                  //
                  // The handle-less branch below has always gone through
                  // `_switchSkinBundle()`, which writes BOTH halves; a skin WITH a row
                  // needs the same, so the row is written here and the roster is handed to
                  // `_switchSkinBundle()` with `entryWritten: true` — that flag tells it the
                  // row is already handled, which is what stops it from re-reading the
                  // freshly-disabled row and concluding there is nothing to do.
                  var rowWritten = (otherRow.enabled !== false)
                  if (rowWritten) {
                    pending.push(
                      Promise.resolve(pm.setPluginEnabled(otherRow.entryId, false))
                        .then(function () { return true }, function () { return false })
                    )
                  }
                  pending.push(_switchSkinBundle(skin, false, {
                    silent: true, entryWritten: rowWritten,
                  }))
                } else if (_skinNotControllable(skin)) {
                  // Handle-less skin with no loader entry — nothing in the
                  // DOM to remove; must use bundle-level switch.
                  pending.push(_switchSkinBundle(skin, false, { silent: true }))
                } else if (!skin.managed) {
                  // CSS skin with NO addressable loader entry — remove its DOM
                  // in-page AND take it off the next boot's roster. A companion
                  // bundle (e.g. dsh-flash-skin) is discovered through its
                  // `data-plugin` tag yet can fail `_skinEntryRow` name-matching
                  // while still being in `dsh.profile.bundles`; the in-page
                  // removal alone lets the reload re-mount it and re-inject the
                  // portrait / weight-formula UI. `_switchSkinBundle` handles the
                  // roster half here and is a safe no-op when the package is in
                  // no install layer. Managed skins are handled by
                  // _syncManagedEnableFlags.
                  _deactivateCssSkin(skin)
                  pending.push(_switchSkinBundle(skin, false, { silent: true }))
                }
                // else: managed skin without loader entry —
                // _syncManagedEnableFlags handles it after the loop.
              }

              // Sync managed skin enable flags before reload
              _syncManagedEnableFlags(name)

              return Promise.all(pending).then(function (results) {
                if (!current()) return false
                var anyWrite = results.some(Boolean)
                _skinTrace('pluginManager', { name: name, status: 'ok', wrote: anyWrite })
                _skinReloadWhy = 'pluginManager:' + name
                try { sessionStorage.setItem('dsh-flash:activated-theme', name) } catch (_) {}
                // The reload stays UNCONDITIONAL here, deliberately: an entry switch
                // that DSH reports as `applied` still lets the plugin mount a moment
                // later, so "the marks are not back yet" is not evidence that nothing
                // happened. A page reload is cheap and it settles the mount either
                // way — what must never be required is a DSH RESTART, and the entry
                // switch is exactly what removes that requirement.
                _fadeBeforeReload()
                return true
              })
            })
            .catch(function (e) { return release(String((e && e.message) || e)) })
        }

        /**
         * Create a smooth fade-out overlay before a page reload.
         * The overlay fades in over 150ms, then triggers location.reload().
         * This replaces the jarring "white flash" of a bare reload with
         * a brief dim-out that feels like a deliberate transition.
         */
        function _fadeBeforeReload() {
          // Recorded before the overlay is even built: a scheduled reload is the
          // only way a loader write becomes visible in this page, so its presence
          // (or absence) is the decisive line in `dshFlashSkinTrace()`.
          _skinTrace('reload', { why: _skinReloadWhy || 'unspecified' })
          _skinReloadWhy = null
          try {
            var overlay = document.createElement('div')
            overlay.setAttribute('data-dsh-flash-fade', '')
            Object.assign(overlay.style, {
              position: 'fixed',
              top: '0', left: '0', right: '0', bottom: '0',
              zIndex: '999999',
              background: 'var(--dsw-alias-bg-base, #fff)',
              opacity: '0',
              transition: 'opacity 150ms ease-in',
              pointerEvents: 'none',
            })
            document.body.appendChild(overlay)
            // Force layout then trigger transition
            overlay.offsetWidth // force reflow
            overlay.style.opacity = '1'
            // Reload after the transition completes
            setTimeout(function () { location.reload() }, 160)
          } catch (_) {
            // Fallback: just reload immediately
            location.reload()
          }
        }

        /**
         * Does `attr` appear on either root element?  Skin plugins are
         * inconsistent about which one they mark, and a skin is active if
         * either carries the attribute.
         */
        function _hasSkinAttr(attr) {
          if (!attr) return false
          try {
            return document.documentElement.hasAttribute(attr) ||
              document.body.hasAttribute(attr)
          } catch (_) { return false }
        }

        /**
         * Set or clear a skin's activation attribute on BOTH root elements.
         * dsh-flash cannot know which element a plugin marks (they differ),
         * and the CSS these plugins ship targets its own element, so writing
         * both is safe and keeps the switcher's state readable by
         * `_hasSkinAttr` regardless of which one the plugin later touches.
         */
        function _setSkinAttr(attr, on) {
          if (!attr) return
          try {
            if (on) {
              document.documentElement.setAttribute(attr, '')
              document.body.setAttribute(attr, '')
            } else {
              document.documentElement.removeAttribute(attr)
              document.body.removeAttribute(attr)
            }
          } catch (_) {}
        }

        // Skins that manage their own enable/disable lifecycle via
        // localStorage + JS.  We toggle these through the plugin's own
        // mechanism (write localStorage from a same-origin iframe to trigger
        // the storage event) instead of blindly disabling their style tags,
        // because they create DOM elements, run WebGL shaders, etc. that
        // must be properly cleaned up.
        const _managedSkins = {
          'dsh-theme-mineradio': {
            label: 'Mineradio',
            enabledKey: 'dsh.ui-mineradio.enabled',
            // The cordis plugin ID (from cordis.patch.yml half.pluginId).
            // The client runner registers the loader entry as 'dyn/' + pluginId,
            // so the entry name is 'dyn/ui-mineradio', NOT 'dyn/dsh-theme-mineradio'.
            pluginId: 'ui-mineradio',
            // Attribute on <html> that indicates the skin is active
            activeAttr: 'data-dsh-aqua',
            // Selector that proves the plugin is loaded (any of its style tags)
            installedSelector: 'style[data-plugin="dsh-theme-mineradio"]',
          },
        }

        /**
         * The install signals a MANAGED skin can be recognised by.
         *
         * Returns the reason string, or null when there is none. THREE things
         * prove installation: the boot manifest, the module graph, or a style
         * tag the plugin itself injected.
         *
         * **`cfg.enabledKey` in localStorage is deliberately NOT on that list,
         * and removing it is the fix for a real report.** That key is a
         * PREFERENCE, and it is one this plugin writes itself
         * (`_syncManagedEnableFlags` → `_toggleManagedSkin`). Treating it as an
         * install signal was therefore circular: dsh-flash planted
         * `dsh.ui-mineradio.enabled='false'` on the first market fetch, then
         * read that same key back as proof Mineradio was installed, and offered
         * it in the dropdown on every later load — including on a machine where
         * the plugin had been uninstalled, or had never been installed at all.
         * Nothing can tell "installed but switched off" from "not here" by
         * looking at a leftover preference.
         *
         * `bootIds`/`graphRows` may be passed in by a caller that already built
         * them (the scan does, for its later phases); otherwise they are
         * gathered here, so the rule is stated ONCE for both callers. */
        function _managedInstallSignals() {
          var bootIds = null
          try {
            var boot = window.__DSH_BOOT__
            if (boot && Array.isArray(boot.entries)) {
              bootIds = new Set()
              for (var i = 0; i < boot.entries.length; i++) {
                var bid = boot.entries[i] && boot.entries[i].id
                if (typeof bid !== 'string' || !bid) continue
                bootIds.add(bid)
                if (bid.endsWith('/client')) bootIds.add(bid.slice(0, -7))
              }
            }
          } catch (_) {}
          var graphRows = null
          try {
            var mod = ctx.get('modules')
            if (mod && mod.graphRows) graphRows = mod.graphRows
          } catch (_) {}
          return { bootIds: bootIds, graphRows: graphRows }
        }

        function _managedInstallReason(id, cfg, signals) {
          var s = signals || _managedInstallSignals()
          var variants = [id, id + '/client']
          var has = function (set) {
            if (!set) return false
            for (var i = 0; i < variants.length; i++) {
              if (set.has(variants[i])) return true
            }
            return false
          }
          if (has(s.bootIds)) return 'boot'
          if (has(s.graphRows)) return 'graphRows'
          try {
            if (cfg.installedSelector && document.querySelector(cfg.installedSelector)) return 'dom'
          } catch (_) {}
          return null
        }

        /**
         * Mirror a market activation into the plugin's OWN enable flag.
         *
         * A managed skin keeps a private localStorage switch that gates its
         * own mount()/unmount() (Mineradio: `dsh.ui-mineradio.enabled`, read
         * once at construction and re-read on a `storage` event).  The market
         * knows nothing about that flag — it only adds/removes the loader
         * entry — so activating the theme through the market loads its bundle
         * while the bundle boots itself DISABLED and renders nothing.
         *
         * Writing the key here fixes both the current page (the plugin's
         * `storage` listener re-syncs live) and the next boot (it reads the
         * key at construction).  Web storage events do not fire in the tab
         * that made the write, so we use the iframe cross-tab trick to
         * trigger the skin's onStorage handler.
         */
        function _syncManagedEnableFlags(activeName) {
          for (const [id, cfg] of Object.entries(_managedSkins)) {
            if (!cfg.enabledKey) continue
            // NEVER write the key for a skin that is not installed. This is the
            // other half of the same bug: writing it planted
            // `dsh.ui-mineradio.enabled` on machines that never had the plugin,
            // and the scan used to read that key back as proof of installation.
            // It is also meaningless on its own — with no plugin loaded, nothing
            // is listening for the flag.
            if (!_managedInstallReason(id, cfg)) continue
            const want = id === activeName
            let current = null
            try { current = localStorage.getItem(cfg.enabledKey) } catch (_) { continue }
            if (current === String(want)) continue
            // Use the iframe cross-tab trick so the skin's onStorage handler fires
            _toggleManagedSkin(id, want)
          }
        }

        /**
         * Collapse a plugin-tagged id to the package that owns it.
         *
         * DSH plugin bundles span two id spaces: the boot manifest and module
         * graph key a plugin by its PACKAGE name ("dsh-qq-skin"), while the
         * `<style data-plugin>` tags a plugin injects may carry a SUBPATH of
         * that package ("dsh-qq-skin/layout").  Left alone, the same plugin is
         * discovered twice under two labels.  A scoped package keeps its scope
         * ("@scope/name"); everything after the first bare "/" is a subpath.
         */
        function _canonicalSkinId(id) {
          const s = String(id)
          if (s.startsWith('@')) {
            const parts = s.split('/')
            return parts.length > 2 ? parts[0] + '/' + parts[1] : s
          }
          return s.split('/')[0]
        }

        function _scanInstalledSkins() {
          const skins = []
          const seen = new Set()
          // Track which body attributes are already claimed by DOM-scanned skins
          const claimedAttrs = new Set()

          // Gather all available detection sources upfront.
          // Priority: __DSH_BOOT__ > graphRows > DOM > localStorage.
          // Both manifest sources are optional and independently useful, so a
          // missing one never disables the other.
          var _bootEntries = null
          try {
            var _boot = window.__DSH_BOOT__
            if (_boot && Array.isArray(_boot.entries)) _bootEntries = _boot.entries
          } catch (_) {}
          var _graphRows = null
          try {
            var _mod = ctx.get('modules')
            if (_mod && _mod.graphRows) _graphRows = _mod.graphRows
          } catch (e) {
            // ctx.get('modules') may not be available in this plugin's context
          }

          // Build a fast lookup set of ALL installed plugin IDs from the boot
          // manifest.  The manifest is served before any script runs and lists
          // every installed client plugin regardless of fiber state, so it is
          // the most reliable install signal.  Entries are keyed by package
          // name; the "/client" suffix appears on some rows, so normalize both
          // forms into the set.
          var _bootIds = new Set()
          if (_bootEntries) {
            for (var _bi = 0; _bi < _bootEntries.length; _bi++) {
              var _bid = _bootEntries[_bi] && _bootEntries[_bi].id
              if (typeof _bid !== 'string' || !_bid) continue
              _bootIds.add(_bid)
              if (_bid.endsWith('/client')) _bootIds.add(_bid.slice(0, -7))
            }
          }

          // 0. Managed skins — plugins with their own enable/disable lifecycle.
          //    These cannot be toggled by simply disabling style tags; they
          //    must be toggled through their own mechanism.
          //    INSTALLATION is decided by `_managedInstallReason`: the boot
          //    manifest, the module graph, or the plugin's own style tag.
          //    A leftover `enabledKey` in localStorage is deliberately NOT an
          //    install signal any more — that key is a preference dsh-flash
          //    writes itself, so trusting it was circular and listed managed
          //    skins that were not installed.
          for (const [id, cfg] of Object.entries(_managedSkins)) {
            if (!_managedInstallReason(id, cfg, { bootIds: _bootIds, graphRows: _graphRows })) continue
            if (!_skinAllowed(id)) continue
            seen.add(id)
            const isActive = _hasSkinAttr(cfg.activeAttr)
            skins.push({ id, label: cfg.label, sel: null, isActive, bodyAttr: null, managed: true })
          }

          // 1a. Scan <head> for style[data-plugin] / link[data-plugin]
          //     (DSH runner-injected styles — e.g. dock-base, other plugins)
          //
          //     A plugin may tag these with a SUBPATH of its package id, while
          //     the boot manifest/graph knows it by the bare package name; see
          //     _canonicalSkinId.  We key the entry by the package and collect
          //     every tag's selector, so one plugin yields one entry that can
          //     still toggle all of its tags.
          const els1 = document.querySelectorAll('head style[data-plugin], head link[data-plugin]')
          for (const el of els1) {
            const rawId = el.dataset.plugin
            if (!rawId || rawId.startsWith('@deepseek-ai/')) continue
            const id = _canonicalSkinId(rawId)
            if (_managedSkins[id]) continue  // skip — handled in phase 0
            if (!_skinHint.test(id)) continue
            if (_skinExclude.test(id)) continue
            if (!_skinAllowed(id)) continue
            const sel = el.tagName === 'LINK'
              ? 'link[data-plugin="' + rawId + '"]'
              : 'style[data-plugin="' + rawId + '"]'
            // Already listed (another subpath tag of the same package, or an
            // earlier phase): keep one entry, widen its selector set.
            const existing = skins.find((s) => s.id === id)
            if (existing) {
              if (existing.selectors.indexOf(sel) === -1) existing.selectors.push(sel)
              if (!existing.sel) existing.sel = sel
              if (!existing.isActive && !el.disabled) existing.isActive = true
              continue
            }
            if (seen.has(id)) continue
            seen.add(id)
            const label = _labelFromId(id)
            const bodyAttr = _skinBodyAttrs[id] || null
            const isActive = !el.disabled && (!bodyAttr || _hasSkinAttr(bodyAttr))
            if (bodyAttr) claimedAttrs.add(bodyAttr)
            skins.push({ id, label, sel, selectors: [sel], isActive, bodyAttr })
          }

          // 1b. Scan <head> for style[data-skin-chrome]
          //     Some skin plugins create their own <style> element inside
          //     ctx.effect() with data-skin-chrome instead of data-plugin.
          //     We discover these by the chrome attribute and use the chrome
          //     value itself as the plugin id.  However, some skins set
          //     data-skin-chrome to their style-element ID rather than their
          //     package name (e.g., "claude-style-skin-style" for package
          //     "claude-style-skin"), which would cause duplicates when Phase 4
          //     also discovers the same skin from the boot manifest.  We resolve
          //     the canonical package ID by cross-referencing with the boot
          //     manifest when available.
          const els2 = document.querySelectorAll('head style[data-skin-chrome]')
          for (const el of els2) {
            const chrome = el.dataset.skinChrome
            var id = chrome
            // Resolve the canonical package ID.  Skin plugins often set
            // data-skin-chrome to a derived value (style-element ID, etc.)
            // rather than their package name, which lists the SAME skin twice:
            // once here, once under its body attribute in phase 2.
            //
            // A decorative suffix is stripped only when the stripped name is a
            // name we can CONFIRM — never blindly, because a package may
            // genuinely be called `foo-style`.  The set of confirming sources is
            // what this fix widens.  It used to be the boot manifest alone,
            // behind a `_bootIds.size &&` gate, and that gate was the bug: with
            // no manifest the whole block was skipped, so `claude-style-skin-style`
            // (chrome) and `claude-style-skin` (its own `_skinBodyAttrs` key, and
            // therefore provably the real package) were both listed.  The
            // curated tables and the ids earlier phases already saw are just as
            // authoritative as the manifest, and are available more often.
            const _chromeKnown = (candidate) =>
              _bootIds.has(candidate) ||
              _bootIds.has(candidate + '/client') ||
              Object.prototype.hasOwnProperty.call(_skinBodyAttrs, candidate) ||
              Object.prototype.hasOwnProperty.call(_managedSkins, candidate) ||
              seen.has(candidate)
            if (!_chromeKnown(id)) {
              const _chromeSuffixes = ['-style', '-chrome', '-css']
              for (var _csi = 0; _csi < _chromeSuffixes.length; _csi++) {
                if (id.endsWith(_chromeSuffixes[_csi])) {
                  const candidate = id.slice(0, -_chromeSuffixes[_csi].length)
                  if (_chromeKnown(candidate)) {
                    id = candidate
                    break
                  }
                }
              }
            }
            if (seen.has(id)) continue
            if (_skinExclude.test(id)) continue
            if (!_skinAllowed(id)) continue
            seen.add(id)
            const label = _labelFromId(id)
            const bodyAttr = _skinBodyAttrs[id] || null
            const isActive = !el.disabled && (!bodyAttr || _hasSkinAttr(bodyAttr))
            const sel = 'style[data-skin-chrome="' + chrome + '"]'
            if (bodyAttr) claimedAttrs.add(bodyAttr)
            skins.push({ id, label, sel, isActive, bodyAttr })
          }

          // 2. Check <html>/<body> for known data-dsh-* attributes not yet found.
          //    Skip entries whose attribute was already claimed by a
          //    DOM-scanned skin (prevents phantom duplicate entries).
          for (const [pluginId, bodyAttr] of Object.entries(_skinBodyAttrs)) {
            if (seen.has(pluginId)) continue
            if (claimedAttrs.has(bodyAttr)) continue
            if (_skinExclude.test(pluginId)) continue
            if (!_skinAllowed(pluginId)) continue
            if (_hasSkinAttr(bodyAttr)) {
              seen.add(pluginId)
              skins.push({
                id: pluginId,
                label: _labelFromId(pluginId),
                sel: null, // no style element selector — attribute-only skin
                isActive: true,
                bodyAttr,
              })
            }
          }

          // 3. (removed — skins are discovered from real evidence only)

          // 4. Discover installed-but-inactive skin plugins from the boot manifest
          //    and module graph.  When a skin plugin's fiber is unloaded, its
          //    <style> tags and body attributes are removed from the DOM — so
          //    phases 1a, 1b, and 2 all miss it.  Managed skins are already handled
          //    in phase 0.
          //
          //    `__DSH_BOOT__.entries` is a USEFUL source, NOT a complete install
          //    list — measured on a real profile, its 73 rows contained neither
          //    `dsh-dream-skin` nor `dsh-flash`, though both are in
          //    `dsh.profile.bundles` and both were running.  Do not treat "absent
          //    from the manifest" as "not installed"; that is why phase 5 exists.
          // Collect candidate IDs from both graphRows and boot manifest
          var _candidateIds = new Set()
          if (_graphRows) {
            for (const [rawId, row] of _graphRows) {
              var id = rawId
              if (id.endsWith('/client')) id = id.slice(0, -7)
              _candidateIds.add(id)
            }
          }
          for (var _bid2 of _bootIds) {
            var _bnid = _bid2
            if (_bnid.endsWith('/client')) _bnid = _bnid.slice(0, -7)
            _candidateIds.add(_bnid)
          }
          for (var _cid of _candidateIds) {
            // The boot manifest keys a skin by its real PACKAGE name, which may
            // carry an npm scope the DOM tag does not: `__DSH_BOOT__` lists
            // `@leon___/dsh-client-liang-intensity-skin` while `data-plugin` is
            // `dsh-client-liang-intensity-skin`.  Same skin, two strings: dedup
            // on the scope-insensitive base name, or the pair enters the
            // dropdown twice (Critical Rule 8 — canonicalize before
            // `seen.has()/seen.add()` on every raw-string source; this is the
            // 0.15.3 failure mode returning through phase 4).
            if (_cid.startsWith('@deepseek-ai/')) continue
            var id = _cid.startsWith('@') ? _cid.replace(/^@[^/]+\//, '') : _cid
            if (seen.has(id)) continue
            if (!_skinHint.test(id)) continue
            if (_skinExclude.test(id)) continue
            if (_managedSkins[id]) continue
            if (!_skinAllowed(id)) continue
            seen.add(id)
            const label = _labelFromId(id)
            const bodyAttr = _skinBodyAttrs[id] || null
            const isActive = _hasSkinAttr(bodyAttr)
            skins.push({
              id,
              label,
              sel: null,
              isActive,
              bodyAttr,
              graphRow: true,
            })
          }

          // 5. Skins whose own marks are IN THIS PAGE but which no other phase can
          //    see.  `dsh-dream-skin` is the case: it is handle-less (no
          //    data-plugin, no data-skin-chrome, absent from `_skinBodyAttrs`) and
          //    it can also be absent from `__DSH_BOOT__` and from the plugin
          //    manager's rows — measured on a real profile: 73 boot entries
          //    containing neither it nor dsh-flash itself, and `listPlugins()`
          //    reading `[]`.  With every other phase blind to it, nothing ever
          //    tried to switch it off: the deactivate-others loop iterates THIS
          //    list, so choosing another skin left it rendering and
          //    `_getActiveSkinId()` kept naming it — "switch to claude, it snaps
          //    back to Dream".
          //
          //    `_skinLiveMarks` is a CURATED table (detection only, never removal),
          //    and a mark present in the document proves the plugin is installed
          //    AND on — the same class of evidence as the plugin's own style tag,
          //    which the managed-skin install rule already accepts.  Nothing here
          //    removes a mark; it only makes the skin LISTABLE, so the existing
          //    whole-plugin switch can reach it.
          for (const liveId of Object.keys(_skinLiveMarks)) {
            if (seen.has(liveId)) continue
            if (!_skinInEffect(liveId)) continue
            if (_skinExclude.test(liveId)) continue
            if (!_skinAllowed(liveId)) continue
            if (_managedSkins[liveId]) continue
            seen.add(liveId)
            skins.push({
              id: liveId,
              label: _labelFromId(liveId),
              // No DOM handle and no body attribute: `_skinNotControllable()`
              // reads exactly this shape and routes the switch through
              // `_switchSkinBundle()` — the whole plugin, the only lever that can
              // turn such a skin off.
              sel: null,
              isActive: true,
              bodyAttr: null,
              liveMark: true,
            })
          }

          // 6. INSTALLED but switched off — from the profile's own manifest, read
          //    by the host half. This is the ONLY source that can see a skin in
          //    that state on DSH Desktop: the plugin manager refuses the reserved
          //    desktop profile (so it answers nothing) and a handle-less skin
          //    that is off has no DOM mark either, so phases 0-5 are all blind to
          //    it. Without phase 6 the switcher could turn such a skin OFF but
          //    never back ON — the asymmetry that left `dsh-dream-skin`
          //    unreachable after it was switched off.
          //
          //    Only packages that are installed and NOT in `dsh.profile.bundles`:
          //    the active ones are phases 0-5's job, and listing them here as well
          //    would offer a duplicate of a skin that is already on screen.
          const pkgs = _profilePackages()
          if (pkgs) {
            const active = new Set(pkgs.active)
            for (const id of pkgs.installed) {
              if (active.has(id)) continue
              if (seen.has(id)) continue
              if (_skinExclude.test(id)) continue
              if (!_skinAllowed(id)) continue
              if (_managedSkins[id]) continue
              seen.add(id)
              skins.push({
                id,
                label: _labelFromId(id),
                sel: null,
                isActive: false,
                bodyAttr: null,
                installedOnly: true,
              })
            }
          }

          return skins
        }

        /**
         * Is this skin's OWN evidence in the document — its activation attribute or one
         * of its style tags, i.e. exactly what `_deactivateCssSkin()` would remove?
         *
         * `_skinInEffect()` cannot answer this: it only knows the two curated handle-less
         * marks. That asymmetry is what let a residue mark outrank a CSS skin.
         */
        function _skinEvidencePresent(skin) {
          if (skin.bodyAttr && _hasSkinAttr(skin.bodyAttr)) return true
          var sels = skin.selectors || (skin.sel ? [skin.sel] : [])
          for (var i = 0; i < sels.length; i++) {
            try { if (document.querySelector(sels[i])) return true } catch (_) {}
          }
          return false
        }

        /**
         * Does the PROFILE say this skin is switched off — installed, but absent from
         * `dsh.profile.bundles`? Then a mark of its own is RESIDUE, not evidence that it
         * renders, and the dropdown must not name it. This is the data-driven form of
         * `_skinSwitchedOff`, and it is the one that survives a reload: a page loaded
         * WHILE the plugin was still bundled keeps its browser half painted after the
         * bundle list changes, which is exactly what made 默认 unreachable.
         */
        function _skinOffInProfile(id) {
          var pkgs = _profilePackages()
          if (!pkgs || !pkgs.installed || !pkgs.active) return false
          return pkgs.installed.indexOf(id) !== -1 && pkgs.active.indexOf(id) === -1
        }

        function _getActiveSkinId() {
          // Optimistic: if the user just selected a skin and activation is in
          // progress, report the pending selection immediately so the dropdown
          // reflects the user's choice.
          if (_pendingSkinId) return _pendingSkinId
          // No market `live` lookup here. This used to consult the market's
          // persisted `live` row BEFORE the stored preference — and to write
          // that row outward — because a stale `live` would otherwise overwrite
          // the user's explicit 默认 on every read, making 默认 impossible to
          // stick. That whole ladder is gone: `_marketThemes` was never assigned,
          // so the branch never ran and the guard it needed never applied.
          // The stored preference and the physical marks are the authorities now,
          // in that order, and 默认 sticks because nothing echoes over it.
          // A handle-less skin can be rendering while every bookkeeping layer
          // says `default`: the stored
          // preference still holds `default`, and yet the page is visibly
          // wearing the theme.  The dropdown would then show 默认 — the value it
          // is already showing, so the <select> fires no change event and the
          // user has nothing to click and no way out.  The plugin's own marks
          // are the physical evidence, so they outrank the stored id here.
          // The user's OWN persisted choice outranks a stale mark once its evidence is
          // present too. On DSH Desktop a handle-less skin's marks cannot be cleared
          // without a restart (the patch and bundle layers are both boot-time), so a
          // residue mark otherwise named it FOREVER: every pick applied its styles while
          // the dropdown reported Dream, and the selection looked like it snapped back.
          // Only the chosen skin's own evidence is checked, and only when it is not
          // `default` — the documented case below (everything says default while a
          // handle-less theme is painted) still falls through to the mark.
          var chosenId = (_hostPrefs && _hostPrefs.activeSkin) || null
          if (!chosenId) {
            try { chosenId = localStorage.getItem(_skinStorageKey) } catch (_) {}
          }
          // The stored preference is a RAW package id read back from the host
          // namespace or localStorage cache; the options list (`_knownSkins()`)
          // holds the scope-stripped form. A persisted `@scope/name` therefore
          // never equals an option value and the <select> renders with nothing
          // selected — the same raw-vs-normalized collision Critical Rule 8
          // guards against in the scan phases. Canonicalize before comparing.
          if (chosenId && chosenId !== 'default' && chosenId.charAt(0) === '@') {
            chosenId = chosenId.replace(/^@[^/]+\//, '')
          }
          if (chosenId && chosenId !== 'default') {
            const chosen = _knownSkins().find((s) => s.id === chosenId)
            if (chosen && !_skinNotControllable(chosen) && !_skinOffInProfile(chosen.id) && _skinEvidencePresent(chosen)) return chosen.id
          }
          const inEffect = _knownSkins().find((s) => _skinInEffect(s.id) &&
            !_skinSwitchedOff[s.id] && !_skinOffInProfile(s.id))
          if (inEffect) return inEffect.id
          // First check the host's stored preference, then localStorage.
          // The host wins once it has answered: it is the copy that survives
          // a different browser, which is the whole point of moving it.
          try {
            let saved = (_hostPrefs && _hostPrefs.activeSkin) || localStorage.getItem(_skinStorageKey)
            if (saved !== null) {
              if (saved !== 'default' && saved.charAt(0) === '@') {
                saved = saved.replace(/^@[^/]+\//, '')
              }
              // Name the persisted choice ONLY when this row can offer it. The
              // options list comes from `_knownSkins()`; a stored id no scan sees
              // (a diverged host pref, a base-scheme name such as `light`) would
              // render the <select> pointing at a BLANK row — the same defect the
              // theme select's getValue() guards. A name nothing offers cannot
              // keep a selection on screen, so fall through to the DOM answer.
              if (saved === 'default' || (_knownSkins().some((s) => s.id === saved) && !_skinOffInProfile(saved))) return saved
            }
          } catch (_) {}
          // Otherwise detect from DOM
          const skins = _scanInstalledSkins()
          const active = skins.find((s) => s.isActive)
          return active ? active.id : 'default'
        }

        var _applySkinGen = 0  // generation counter to cancel stale async activations

        /**
         * Deactivate a CSS skin plugin: remove its style tags, body attributes,
         * and injected DOM elements.  Tags are removed (not just disabled)
         * because some skins check for tag existence before re-injecting.
         */
        /**
         * True when a listed skin exposes NO handle dsh-flash can switch off
         * in the DOM: no style selectors, no `<style>` tag, no activation
         * attribute.  `_scanInstalledSkins()` records exactly that shape for a
         * skin it knows only from the boot manifest / module graph (phase 4) —
         * it was never seen injecting anything, so there is nothing to remove.
         *
         * This is a statement about what is REACHABLE in the DOM, not a queue
         * of work: on its own it decides nothing.  A skin that reports true here
         * is switched off as a WHOLE PLUGIN, through DSH's own plugin manager
         * (`_switchSkinBundle`) — never through the market's `/toggle`, which
         * edits the install layers.
         */
        function _skinNotControllable(skin) {
          if (skin.managed) return false
          if (skin.sel) return false
          if (skin.bodyAttr) return false
          return !(Array.isArray(skin.selectors) && skin.selectors.length > 0)
        }

        /**
         * Is a handle-less skin VISIBLY in effect in this page?
         *
         * `_skinNotControllable()` answers "can dsh-flash reach it in the DOM?"
         * and for these two themes the answer is no — which is exactly why their
         * own marks have to be read instead.  Both inject a `<style>` element (or
         * an activation attribute) of their own, and those outlive the in-place
         * switches DSH performs: a plugin the loader tears down leaves its
         * stylesheets behind, and an instance dsh-flash re-mounted itself keeps
         * re-asserting its own saved skin.  So a mark means "this skin is
         * rendering right now", and that is the only question asked of it.
         *
         * DETECTION ONLY — never removal.  A mark is not a handle: nothing here
         * authorises deleting an element or an attribute, because both plugins
         * re-inject their own and would simply undo it.  The switch stays
         * `_switchSkinBundle()`; what the marks buy is honesty — the dropdown can
         * name the skin that is actually rendering, and 默认 can know that a reload
         * is the only thing that will clear it.
         */
        const _skinLiveMarks = {
          // dream-skin sets `data-dsh-material` on <html> and injects these two
          // style elements (package lib/client.js:1778, :2393-2394, :6414-6415).
          'dsh-dream-skin': ['html[data-dsh-material]', 'style#dsh-dream-skin-nav-icon',
            'style[id="dsh-dream-skin:material:liquid-glass"]'],
          // macintosh: its root stylesheet carries `data-mc-root`, and the dock /
          // menubar / hero gates are <html> attributes it removes on teardown
          // (package client.js:6168, :3325, :1703, :4571).
          'dsh-theme-macintosh': ['style[data-mc-root]', 'html[data-mc-dock-on]',
            'html[data-mc-menubar]', 'html[data-mc-hero]'],
        }

        function _skinInEffect(id) {
          const marks = _skinLiveMarks[id]
          if (!marks) return false
          for (const sel of marks) {
            try {
              if (document.querySelector(sel)) return true
            } catch (_) {}
          }
          return false
        }

        /** Say so, once per skin per session, instead of silently doing nothing.
         *  `默认` cannot switch such a skin off — the honest outcome is to name
         *  it and point at its own settings, which is where its switch lives. */
        const _warnedNotControllable = new Set()
        function _warnSkinNotControllable(skin) {
          if (_warnedNotControllable.has(skin.id)) return
          _warnedNotControllable.add(skin.id)
          console.warn('[dsh-flash] "' + skin.id + '" cannot be switched off from here: it ' +
            'injects its styles without a data-plugin marker and drives itself from its own ' +
            'state, so there is nothing for dsh-flash to remove. Turn it off in its own ' +
            'settings (or in the plugins page), then pick 默认 again.')
        }

        /**
         * DSH's OWN plugin switch, reached through the client remote.
         *
         * This is the switch the official plugins page uses — its client does
         * `ctx.remote.pluginManager.setBundleEnabled(packageName, enabled)` — and it
         * is the only lever that can switch off a skin that gives dsh-flash no
         * handle in the DOM.  `_deactivateCssSkin()` cannot touch one: both
         * installed themes re-inject themselves from a MutationObserver, so
         * removing their tags is undone immediately, and they carry no
         * `data-plugin` marker for dsh-flash to match.
         *
         * Why THIS and never the market's `/dsh-market/toggle`: that route writes
         * the INSTALL layers on every disable — `disableRow()` appends a
         * `disabled: true` row to the profile's `cordis.patch.yml` and
         * `removeProfileBundle()` drops the package from `dsh.profile.bundles` —
         * while the market's own enable path (`/use-skin` → `activateTheme`)
         * only does live-loader work and clears neither.  One call there is a
         * one-way door.  The plugin manager's switch is SYMMETRIC (the same call
         * with `true` puts the bundle back) and is the same operation the
         * official plugins page offers, so it is always undoable by hand.
         *
         * @returns the remote namespace, or null when the remote service or the
         *          pluginManager namespace is unavailable in this page.
         */
        function _pluginManagerRemote() {
          try {
            const remote = (ctx && typeof ctx.get === 'function' && ctx.get('remote')) ||
              (ctx && ctx.remote)
            const pm = remote && remote.pluginManager
            return pm && (typeof pm.setBundleEnabled === 'function' || typeof pm.setPluginEnabled === 'function') ? pm : null
          } catch (_) {
            return null
          }
        }

        /** Accessor for the plugin inventory remote, mirroring _pluginManagerRemote(). */
        function _pluginInventoryRemote() {
          try {
            const remote = (ctx && typeof ctx.get === 'function' && ctx.get('remote')) ||
              (ctx && ctx.remote)
            const pi = remote && remote.pluginInventory
            return pi && typeof pi.list === 'function' ? pi : null
          } catch (_) {
            return null
          }
        }

        /**
         * Fetch all installed plugin entries and bundles from DSH's native APIs.
         * Returns { entries: PluginInventoryEntry[], bundles: BundleInfo[] }.
         * Either array may be empty if the corresponding remote is unavailable.
         * Never throws — returns empty arrays on failure.
         */
        var _pluginEntriesCache = null
        var _pluginEntriesFetchInFlight = false

        // ── The profile's OWN manifest, read through the HOST half ───────────
        // `dependencies` says what is INSTALLED, `dsh.profile.bundles` says what
        // this DSH composes at boot. On DSH Desktop the plugin manager refuses
        // the reserved desktop profile (`manageDesktopProfile` /
        // `rejectElectronProfile`), so `listPlugins()` / `listBundles()` answer
        // nothing — and a handle-less skin that is switched OFF has no DOM mark
        // either. This route is then the ONLY proof that it is installed, and
        // without it the switcher could turn such a skin off but never back on.
        //
        // Same caching discipline as _fetchPluginEntries(): cache only a read
        // that brought something, so a failure stays retryable; and notify when
        // rows arrive (never unconditionally, which would make render → fetch →
        // notify a loop).
        var _profilePackagesCache = null
        var _profilePackagesInFlight = null
        var _profilePackagesLastError = null
        var _profilePackagesNextTry = 0

        /** The cached manifest, or null when it has not been read yet. */
        function _profilePackages() {
          return _profilePackagesCache
        }

        function _fetchProfilePackages() {
          try {
            return fetch('/plugins/dsh-flash/profile-packages', {
              headers: { accept: 'application/json' },
            }).then(function (r) {
              return r && r.ok ? r.json() : null
            }, function (e) {
              return { error: String((e && e.message) || e) }
            }).then(function (body) {
              if (!body) {
                return { installed: [], active: [], error: 'the host route did not answer', at: Date.now() }
              }
              var snapshot = {
                dir: body.dir || null,
                installed: Array.isArray(body.installed) ? body.installed : [],
                active: Array.isArray(body.active) ? body.active : [],
                error: body.error || null,
                at: Date.now(),
              }
              if (snapshot.installed.length > 0 || snapshot.active.length > 0) {
                _profilePackagesCache = snapshot
              }
              return snapshot
            })
          } catch (e) {
            return Promise.resolve({
              installed: [], active: [], error: String((e && e.message) || e), at: Date.now(),
            })
          }
        }

        /**
         * Warm the manifest cache. A failure is not cached, but it must not turn
         * every render into a request either — hence the bounded retry.
         */
        function _refreshProfilePackages() {
          if (_profilePackagesCache || _profilePackagesInFlight) return _profilePackagesInFlight
          if (Date.now() < _profilePackagesNextTry) return null
          _profilePackagesInFlight = _fetchProfilePackages().then(function (snapshot) {
            _profilePackagesInFlight = null
            _profilePackagesLastError = snapshot.error || null
            if (snapshot.installed.length > 0 || snapshot.active.length > 0) {
              // Rows arrived: the dropdown now has more to show.
              try { registry.notifyChange('dsh-flash:skin') } catch (_) {}
            } else {
              _profilePackagesNextTry = Date.now() + 5000
              if (typeof console !== 'undefined' && console.debug) {
                console.debug('[dsh-flash] profile inventory unavailable:', _profilePackagesLastError)
              }
            }
            return snapshot
          })
          return _profilePackagesInFlight
        }

        function _fetchPluginEntries() {
          if (_pluginEntriesCache) return Promise.resolve(_pluginEntriesCache)
          if (_pluginEntriesFetchInFlight) return _pluginEntriesFetchInFlight

          _pluginEntriesFetchInFlight = Promise.all([
            (function () {
              var pm = _pluginManagerRemote()
              if (pm && typeof pm.listPlugins === 'function') {
                // `ok` means "this read CONCLUDED", and it is what the cache
                // decision below reads.  A rejection used to be reported as
                // `data: []` with `pmAvailable: true` — which looks exactly like
                // "this profile has no plugins", so the empty snapshot was cached
                // and ONE transient failure made every skin unaddressable
                // (`NO ADDRESSABLE ROW`) until a page reload.  Measured on a
                // profile with 73 client packages whose dropdown read `[]`.
                return Promise.resolve(pm.listPlugins()).then(
                  function (r) { return { data: Array.isArray(r) ? r : [], pmAvailable: true, ok: true } },
                  function () { return { data: [], pmAvailable: true, ok: false } }
                )
              }
              // Fallback: use the plugin inventory remote when the plugin
              // manager is unavailable.  The inventory's list() returns
              // { entries: [...] } with the same entry shape (entryId,
              // moduleName, enabled) — enough for skin discovery, though
              // without the management fields (readOnlyReason, patchId)
              // that only the plugin manager provides.
              var pi = _pluginInventoryRemote()
              if (pi && typeof pi.list === 'function') {
                return Promise.resolve(pi.list()).then(
                  function (r) {
                    var entries = (r && Array.isArray(r.entries)) ? r.entries : []
                    return { data: entries, piAvailable: true, ok: true }
                  },
                  function () { return { data: [], piAvailable: true, ok: false } }
                )
              }
              // No remote at all: NOT a concluded read.  The remotes namespace
              // can arrive late at boot, so caching this emptiness would block
              // discovery for good.
              return Promise.resolve({ data: [], pmAvailable: false, ok: false })
            })(),
            (function () {
              var pm = _pluginManagerRemote()
              if (!pm || typeof pm.listBundles !== 'function') return Promise.resolve({ data: [], pmAvailable: false, ok: false })
              return Promise.resolve(pm.listBundles()).then(
                function (r) { return { data: Array.isArray(r) ? r : [], pmAvailable: true, ok: true } },
                function () { return { data: [], pmAvailable: true, ok: false } }
              )
            })(),
          ]).then(function (results) {
            var snapshot = { entries: results[0].data, bundles: results[1].data, at: Date.now() }
            // Cache only a read that CONCLUDED.  `pmAvailable` answers "does the
            // remote exist", which is a different question, and keying the cache
            // off it is what let one rejection masquerade as "no skins installed".
            // The entries read decides: it is what discovery and addressability
            // need.  NOT caching means the next render retries — the loop that
            // would otherwise cause is closed in _refreshPluginEntries(), which
            // only notifies when rows actually arrived.
            if (results[0].ok) {
              _pluginEntriesCache = snapshot
            }
            _pluginEntriesFetchInFlight = false
            return snapshot
          }).catch(function (err) {
            _pluginEntriesFetchInFlight = false
            console.warn('[dsh-flash] _fetchPluginEntries failed:', err)
            return { entries: [], bundles: [], at: Date.now() }
          })

          return _pluginEntriesFetchInFlight
        }

        /** `listBundles()`/`setBundleEnabled()` are keyed by PACKAGE name, while
         *  a skin id may carry a loader entry suffix. */
        function _skinBundleName(id) {
          return String(id).replace(/\/client$/, '')
        }

        /**
         * The composition entry the plugin manager can address for one skin, or
         * null when there is none.
         *
         * Two switches exist and they are NOT interchangeable:
         * `setPluginEnabled(entryId, enabled)` acts on the RUNNING loader, and
         * `setBundleEnabled(package, enabled)` only edits `dsh.profile.bundles`,
         * which DSH composes at BOOT.  Only the entry switch can change what the
         * user is looking at, and it is also the one that writes AND clears the
         * entry's `disabled:` row in the profile patch layer.  A row the manager
         * refuses to touch carries `readOnlyReason` and is skipped.
         */
        function _skinEntryRow(rows, name) {
          if (!Array.isArray(rows)) return null
          const cands = [name, name.replace(/^@[^/]+\//, ''), name.replace(/^dsh-/, '')]
            .filter((v, i, a) => v && a.indexOf(v) === i)
          let best = null
          let bestScore = 0
          for (const r of rows) {
            if (!r || !r.entryId || r.readOnlyReason) continue
            const keys = [[String(r.moduleName || ''), 3], [String(r.entryId), 2]]
            for (const [k, weigh] of keys) {
              if (!k) continue
              for (const c of cands) {
                const score = k === c ? weigh * 2
                  : (k.indexOf(c + '/') === 0 || k === c + '/client') ? weigh : 0
                if (score > bestScore) { bestScore = score; best = r }
              }
            }
          }
          return best
        }

        /**
         * Switch a handle-less theme plugin on or off through DSH's own plugin
         * manager, and report whether the profile actually CHANGED.
         *
         * The ENTRY switch is tried first — it applies to the running loader, and
         * it is symmetric: `false` writes the entry's `disabled:` row, `true`
         * clears it again.  `setBundleEnabled()` is only the fallback for a
         * package with no addressable row; that one is composed at boot, so it
         * says a DSH restart is needed instead of looking like a dead control.
         *
         * The state is read FIRST, so pressing 默认 on an already-default page
         * writes nothing and cannot reload in a loop — `_applySkin()` also runs at
         * boot, and an unconditional write there would be an endless reload.
         *
         * When no lever is available, a disable falls back to
         * `_warnSkinNotControllable()`: the honest "do it in its own settings"
         * message.  Never a silent no-op, and never a market write.
         */
        const _bundleReported = new Set()

        // ── Skin-switch trace ─────────────────────────────────────────────
        // A press that does nothing leaves no trace in any file: either no write
        // happened, or a write happened and no reload followed it.  Those two have
        // completely different fixes and look identical from the outside, so every
        // decision on the way is recorded in a small ring.
        // `dshFlashSkinTrace()` in the console.
        const _skinTraceKey = 'dsh-flash:skin-trace'
        const _skinTraceMem = []
        var _skinReloadWhy = null
        // The ring lives in sessionStorage, NOT just in memory: the switches this
        // trace explains CAUSE the reloades they would be read after, and an
        // in-memory ring is wiped by exactly the event it is meant to record —
        // which makes "no entries" look like "nothing was pressed".  40 entries
        // hold several press/reload cycles.  The in-memory copy is the fallback
        // for a context where sessionStorage does not round-trip (the harness
        // stubs it), so a no-op stub degrades to memory instead of losing data.
        function _skinTraceRead() {
          try {
            const raw = sessionStorage.getItem(_skinTraceKey)
            if (raw) {
              const parsed = JSON.parse(raw)
              if (Array.isArray(parsed)) return parsed
            }
          } catch (_) {}
          return _skinTraceMem
        }
        function _skinTraceWrite(ring) {
          try {
            _skinTraceMem.length = 0
            for (let i = 0; i < ring.length; i++) _skinTraceMem.push(ring[i])
          } catch (_) {}
          try { sessionStorage.setItem(_skinTraceKey, JSON.stringify(ring)) } catch (_) {}
        }
        function _skinTrace(label, detail) {
          try {
            const ring = _skinTraceRead()
            ring.push({ at: new Date().toISOString(), event: label, detail: detail || null })
            while (ring.length > 40) ring.shift()
            _skinTraceWrite(ring)
          } catch (_) {}
        }
        window.dshFlashSkinTrace = function () {
          try { return JSON.parse(JSON.stringify(_skinTraceRead())) } catch (_) { return [] }
        }
        // Seed the ring immediately, because an empty answer is otherwise
        // ambiguous between the two opposite conclusions: the bundle never ran,
        // or nothing was pressed.  With a `boot` line in it, empty can only mean
        // this code did not load.
        try { _skinTrace('boot', { version: CLIENT_VERSION, page: String(location && location.href) }) } catch (_) {}
        // And what is actually PAINTED a few seconds later — the reload's own
        // outcome, which no write can report.
        try {
          setTimeout(function () {
            try {
              _skinTrace('render', {
                inEffect: Object.keys(_skinLiveMarks).filter(function (id) { return _skinInEffect(id) }),
                stored: _getActiveSkinId(),
              })
            } catch (_) {}
          }, 2500)
        } catch (_) {}
        /**
         * The loader entry ids a client plugin can be addressed by, WITHOUT
         * `listPlugins()`.
         *
         * That call is not the only source of an entry id, and on DSH Desktop it
         * is an EMPTY one: the plugin manager refuses the reserved desktop profile,
         * so no row ever arrives and every switch fell through to the bundle layer
         * — which only the next DSH boot can apply.  MEASURED: DSH's OWN Plugins
         * page toggles the very same plugin **live** on that profile, so the entry
         * switch is reachable; what its rows provide is the id, and the boot
         * manifest carries the same ids for every client plugin this page loaded.
         *
         * Candidates are restricted to strings that name THIS package (or its
         * `/client` half) — never a fuzzy match — because a wrong id would toggle
         * somebody else's plugin.
         */
        function _entryIdCandidates(name) {
          var out = []
          var add = function (v) {
            if (typeof v === 'string' && v && out.indexOf(v) === -1) out.push(v)
          }
          add(name)
          try {
            var boot = window.__DSH_BOOT__
            if (boot && Array.isArray(boot.entries)) {
              for (var i = 0; i < boot.entries.length; i++) {
                var id = boot.entries[i] && boot.entries[i].id
                if (typeof id !== 'string') continue
                if (id === name || id === name + '/client' || id.indexOf(name + '/') === 0) add(id)
              }
            }
          } catch (_) {}
          add(name + '/client')
          return out
        }

        /** Is this package loaded in the page right now, per the boot manifest? */
        function _isBootLoaded(name) {
          var signals = _managedInstallSignals()
          var variants = [name, name + '/client']
          var has = function (set) {
            if (!set) return false
            for (var i = 0; i < variants.length; i++) if (set.has(variants[i])) return true
            return false
          }
          if (has(signals.bootIds)) return true
          try {
            if (signals.graphRows && typeof signals.graphRows.has === 'function') {
              for (var j = 0; j < variants.length; j++) if (signals.graphRows.has(variants[j])) return true
            }
          } catch (_) {}
          return false
        }

        /**
         * Ask the HOST half to flip this plugin's loader entry.
         *
         * It performs the same edit DSH's own plugin manager performs — the
         * `disabled:` row in the profile's patch document — and the running loader
         * watches that document. This is the live switch the client remote cannot
         * provide on DSH Desktop, where EVERY id answers `unknown-plugin` because
         * its inventory does not manage the reserved profile.
         *
         * Returns true only when the host reports `applied`.
         */
        function _setEntryViaHost(name, enabled) {
          try {
            return fetch('/plugins/dsh-flash/set-plugin-entry', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ name: name, enabled: !!enabled }),
            }).then(function (r) {
              return r && r.ok ? r.json() : null
            }, function () { return null }).then(function (body) {
              var value = (body && body.value) || {}
              _skinTrace('host', {
                name: name,
                want: !!enabled,
                ok: !!(body && body.ok),
                application: String(value.application || 'unknown'),
                changed: value.changed === undefined ? undefined : !!value.changed,
                error: value.error
                  ? String(value.error.code || value.error.message || value.error)
                  : undefined,
              })
              // The caller decides, because the host reports DSH's own vocabulary:
              // `applied` (live), `restart-required` (the patch layer decides the NEXT
              // boot — MEASURED on DSH Desktop), or a failure. `null` means the route
              // did not answer at all, which is the caller's cue to fall back.
              if (!body || !body.ok) return null
              return String(value.application || 'unknown')
            })
          } catch (e) {
            return Promise.resolve(null)
          }
        }

        /**
         * Remove a handle-less skin's own marks AFTER it has been unloaded through the
         * loader. Safe only at that point: while the plugin is alive it re-injects them,
         * which is why the marks are DETECTION-ONLY everywhere else. Its dispose does not
         * always take them with it, and a stale mark then names a skin that is no longer
         * running — MEASURED: after the loader unloaded Dream, the dropdown still
         * reported Dream while 默认 was the real state.
         */
        function _clearLiveMarks(id) {
          // Intent first: even with no mark left to remove, this skin must not be named again.
          _skinSwitchedOff[id] = true
          var marks = _skinLiveMarks[id]
          if (!marks) return
          for (var i = 0; i < marks.length; i++) {
            try {
              var sel = marks[i]
              var attr = /\[([^\]=]+)/.exec(sel)
              if (attr) {
                // An activation attribute (e.g. `html[data-dsh-material]`): drop the
                // attribute itself, whatever value it carries.
                var nodes = document.querySelectorAll(sel.replace(/\[[^\]]*\]/, '[' + attr[1] + ']'))
                for (var j = 0; j < nodes.length; j++) nodes[j].removeAttribute(attr[1])
              } else {
                var els = document.querySelectorAll(sel)
                for (var k = 0; k < els.length; k++) els[k].remove()
              }
            } catch (_) {}
          }
        }

        function _switchSkinBundle(skin, enabled, opts) {
          // `opts.silent` suppresses the user-facing "switch it off yourself"
          // fallbacks.  It is for the deactivation of a CONTROLLABLE skin the
          // market still records as `live`: dsh-flash already removed it from
          // the DOM (`_deactivateCssSkin`), so the switch visibly worked, and
          // telling the user there is nothing to remove would be both wrong and
          // noise.  The loader write is still ATTEMPTED — it is what makes the
          // dirty/boot-time layers persist — but its absence is traced, not
          // shouted.  Handle-less skins keep the loud default.
          const silent = !!(opts && opts.silent)
          const name = _skinBundleName(skin.id)
          const pm = _pluginManagerRemote()
          const give = (why) => {
            _skinTrace('bundle', { name: name, want: !!enabled, wrote: false, why: (why || 'no lever available') })
            if (silent) return false
            if (why && !_bundleReported.has('give:' + name)) {
              _bundleReported.add('give:' + name)
              console.warn('[dsh-flash] no plugin-manager switch available for "' + name + '": ' + why)
            } else if (!enabled && !_bundleReported.has(name)) {
              _bundleReported.add(name)
              _warnSkinNotControllable(skin)
            }
            return false
          }
          if (!pm) return Promise.resolve(give(
            'the client remote did not resolve — "remote.pluginManager" must be declared in ' +
            'this plugin\'s inject[] (each typert namespace is its own service) and ' +
            'dsh.client.inject must name @deepseek-ai/dsh-api-remotes'))
          const fail = (e) => {
            _skinTrace('bundle', { name: name, want: !!enabled, wrote: false, error: String((e && e.message) || e) })
            if (!_bundleReported.has(name)) {
              _bundleReported.add(name)
              console.warn('[dsh-flash] could not switch "' + name + '" ' +
                (enabled ? 'on' : 'off') + ' through DSH’s plugin manager — ' +
                String((e && e.message) || e) + ' — use the plugins page instead.')
            }
            return false
          }
          const byBundle = () => {
            // The write SUCCEEDED — this runs as the success handler of
            // setBundleEnabled(). It used to be traced as `wrote: false`, which
            // conflated two different facts: "did a write happen" and "does this
            // call request a reload". MEASURED on DSH 0.2.0-rc.2: a profile whose
            // bundle row was switched this way lost the plugin on the NEXT PAGE
            // LOAD with no DSH restart, so the reload `_applySkin()` performs is
            // what applies this write — and a trace that said `wrote: false` made
            // that impossible to see.
            _skinTrace('bundle', {
              name: name,
              want: !!enabled,
              wrote: true,
              path: 'bundle',
              reloadRequested: false,
              why: 'dsh.profile.bundles — the ON path reloads via the plugin-manager activation',
            })
            if (!_bundleReported.has('bundle:' + name)) {
              _bundleReported.add('bundle:' + name)
              console.warn('[dsh-flash] "' + name + '" was switched in ' +
                'dsh.profile.bundles; the page reloads to apply it — restart DSH ' +
                'if it does not.')
            }
            // false = "this call does not ask for a reload of its own". The reload
            // that applies this write comes from the caller: `_applySkin()`'s
            // `inEffect` rule (OFF) or `_activateThemeViaPluginManager()` (ON).
            // Asking for one here as well produced TWO page loads per press —
            // `check:overlay` pins one, and it was right to.
            return false
          }
          return Promise.resolve()
            .then(() => (typeof pm.listPlugins === 'function' ? pm.listPlugins() : null))
            .then((rows) => _skinEntryRow(rows, name), () => null)
            .then((row) => {
              var byBundlePath = () => {
                return Promise.resolve()
                  .then(() => (typeof pm.listBundles === 'function' ? pm.listBundles() : null))
                  .then((rows) => {
                    const bundleRow = Array.isArray(rows) ? rows.find((x) => x && x.name === name) : null
                    // The plugin manager's row is authoritative when it exists.
                    // When it does NOT — DSH Desktop answers nothing for its
                    // reserved profile — the profile's own manifest is: `installed`
                    // proves the name is real, `active` is the state. That is what
                    // lifts the `give()` below for an installed-but-off skin, and it
                    // is also the state read that keeps an already-satisfied press
                    // from writing (and reloading) in a loop.
                    const pkgs = _profilePackages()
                    const hostKnows = !!(pkgs && pkgs.installed.indexOf(name) !== -1)
                    if (bundleRow) {
                      if ((bundleRow.enabled !== false) === !!enabled) return false
                    } else if (hostKnows) {
                      if ((pkgs.active.indexOf(name) !== -1) === !!enabled) return false
                    } else if (Array.isArray(rows)) {
                      return give()
                    }
                    return Promise.resolve(pm.setBundleEnabled(name, enabled)).then(byBundle, fail)
                  }, fail)
              }

              // An addressable ENTRY is authoritative: it is the live lever, and a
              // plugin the loader can already address must never have its install
              // layer edited instead.
              if (row) {
                if (typeof pm.setPluginEnabled !== 'function') {
                  return give('setPluginEnabled is not on the plugin-manager remote')
                }
                // ── "the row already reads the wanted state" has TWO causes ──────
                // The row governs the HOST half; `dsh.profile.bundles` governs the VISIBLE
                // one, and neither implies the other.
                //
                // The plain case: the row already read that state BEFORE this call, so
                // nothing was written and the roster has nothing to follow.
                //
                // The case the caller reports with `opts.entryWritten`: the CALLER wrote the
                // row itself. The deactivation loops do exactly that — they call
                // `setPluginEnabled(entryId, false)` and THEN ask for the package to go — so
                // by the time this branch reads `row` it already says `false`, equal to the
                // wanted `false`, and the roster write was skipped. MEASURED on a Claude →
                // Dream switch: the entry really was disabled
                // (`pluginCalls: ["dream-skin:true","ui-skin-claude-style:false"]`) while
                // `bundleCalls` stayed EMPTY, leaving `claude-style-skin` inside
                // `dsh.profile.bundles` — off in the loader and still composed in on the next
                // boot, i.e. the reported "切换后 Claude 没被停用". The flag was already being
                // passed by both loops and never read here.
                //
                // So: the row work is skipped (either it is already done, or the caller did
                // it) and the roster is consulted. `byBundlePath()` keeps its own
                // already-satisfied guard and reports whether it really wrote, and only a
                // real write asks for a reload — an ON press that changes nothing therefore
                // stays silent, which is the guard that stops a boot loop.
                if (row.enabled === enabled || (opts && opts.entryWritten)) {
                  return byBundlePath().then(function (wrote) { return wrote === true })
                }
                return Promise.resolve(pm.setPluginEnabled(row.entryId, enabled)).then(function (result) {
                  var application = (result && result.value && result.value.application) || 'unknown'
                  _skinTrace('entry', {
                    name: name, want: !!enabled, entryId: row.entryId, application: String(application),
                  })
                  // ── the entry is the RUNNING loader; the roster is the NEXT BOOT ──
                  // Writing the entry and stopping here leaves the package inside
                  // `dsh.profile.bundles`, so the next load composes it straight back
                  // in. MEASURED in the harness with an entry that was ENABLED:
                  // `switchSkinBundle name=dsh-repo-installed-skin want=false
                  // row=dsh-repo-installed-skin:true` was followed by NO
                  // `byBundlePath()` call at all, so the roster still read `true` while
                  // the loader row read `false` — which is precisely the reported
                  // "停不掉 Claude": the entry switches off, the page looks right, and
                  // the skin is back after the next load. The already-satisfied branch
                  // above consults the roster; this one has to as well, or the two
                  // layers disagree for exactly one boot — the boot after the press.
                  //
                  // The two reasons to reload are OR-ed rather than replaced:
                  // `application === 'unknown'` keeps the meaning it had ("cannot tell
                  // what the loader did, assume a reload is needed"), and a roster write
                  // is its own reason — a bundle row only takes effect on a load.
                  return byBundlePath().then(function (wrote) {
                    return wrote === true || application === 'unknown'
                  })
                }, fail)
              }

              // NO row. On DSH Desktop there never is one — the plugin manager
              // refuses the reserved desktop profile — while DSH's OWN Plugins page
              // toggles the very same plugin LIVE there (MEASURED). What those rows
              // provide is the entry ID, and the boot manifest carries the same ids
              // for every client plugin this page loaded, so the LIVE switch is
              // reachable without them — which is the difference between a skin
              // toggle that works and one that demands a DSH restart.
              var candidates = []
              if (typeof pm.setPluginEnabled === 'function') {
                // Only attempted when the known state DISAGREES with the wanted one,
                // so a switch never rewrites the patch row of a plugin that is
                // already where the user wants it (and cannot reload in a loop).
                var pkgsNow = _profilePackages()
                var enabledNow = _isBootLoaded(name) || !!(pkgsNow && pkgsNow.active.indexOf(name) !== -1)
                if (enabledNow !== !!enabled) candidates = _entryIdCandidates(name)
              }
              // ── no remote candidates is NOT "nothing to do" ──────────────────────
              // `candidates` comes from `_entryIdCandidates()` — a GUESS built from the
              // package name — and it is empty in the two states that matter most:
              //   * `_profilePackages()` has not answered yet, so `enabledNow` reads
              //     `false`, and for a DISABLE that happens to equal the wanted `false`.
              //     That is exactly the FIRST press of 默认: MEASURED, the press fell
              //     straight through to `byBundlePath()`, which has no lever on DSH
              //     Desktop, wrote nothing, and the page reloaded on `inEffect` alone —
              //     the trace carried `press` + `reload` and no `entry`/`host` line at
              //     all. The NEXT press worked, because the reload had populated the
              //     manifest cache by then: "从 Dream 切回默认需要切两次".
              //   * the plugin's real entry id is not derivable from its package name
              //     (`dsh-dream-skin` → `dream-skin`), so the guess cannot be right.
              // The HOST is the authority on both: it reads the package's own
              // `cordis.patch.yml` (`entryIdFor()`), writes the patch row the running
              // loader watches, and answers `changed`.
              //
              // BOTH layers are written, and that is the whole point — they are not
              // interchangeable and neither may replace the other: the ENTRY row is what
              // the running loader acts on, while `dsh.profile.bundles` is what the NEXT
              // boot composes from. Writing only the entry is how a re-enable left
              // `dsh-dream-skin` installed but absent from the roster, so the plugin could
              // not come back ("选了 Dream 还是停用"); writing only the bundle is the
              // two-press bug above. MEASURED both ways.
              if (!candidates.length) {
                return _setEntryViaHost(name, enabled).then(function (application) {
                  // `null` = the route did not answer (a host half without it). Fall back
                  // to the bundle path, which is what such a build has — without this the
                  // press went silent instead of at least recording the wanted state and
                  // saying a DSH restart is needed.
                  if (application === null) return byBundlePath()
                  // 'applied' means the entry really moved, and the roster still has to
                  // follow; 'failed'/'restart-required' leaves the bundle write to record
                  // the wanted state. Either way a real change asks for the reload, and an
                  // already-satisfied entry (`changed: false`) reports the same 'applied',
                  // so the press stays silent and cannot reload in a loop.
                  return byBundlePath().then(function (wrote) {
                    return wrote === true || application === 'applied'
                  })
                })
              }

              var attempt = function (i) {
                if (i >= candidates.length) return Promise.resolve(null)
                return Promise.resolve(pm.setPluginEnabled(candidates[i], enabled)).then(function (result) {
                  if (result && result.ok === true) {
                    // Only an EXPLICIT `applied` counts as live. A result with no
                    // `value.application` (an older host) stays unknown and keeps the
                    // old reload, because assuming "live" from silence would leave
                    // the user looking at a page that never changes.
                    var value = result.value || {}
                    var application = value.application || 'unknown'
                    // `application: "failed"` names no reason. `ChangeResult` carries
                    // DSH's own diagnostic beside it, and that is the only thing that
                    // says WHY — record it, or the next reader ends up guessing among
                    // permission, id shape and loader state all at once.
                    var failure
                    if (value.error) {
                      failure = typeof value.error === 'string'
                        ? value.error
                        : String(value.error.code || value.error.message || JSON.stringify(value.error))
                    }
                    _skinTrace('entry', {
                      name: name, want: !!enabled, entryId: candidates[i], application: String(application),
                      error: failure,
                      resultKeys: Object.keys(value).join(','),
                    })
                    if (application === 'applied' || application === 'restart-required') {
                      if (application === 'restart-required' && !_bundleReported.has('restart:' + name)) {
                        _bundleReported.add('restart:' + name)
                        console.warn('[dsh-flash] "' + name + '" was switched in the loader, but DSH ' +
                          'reports restart-required for it — restart DSH to see the change.')
                      }
                      return application
                    }
                    // `ok: true` with any OTHER application (MEASURED: "failed" on
                    // DSH Desktop) means this id did not work. The call shape is
                    // right — `pluginEntryId()` is a pass-through brand for "the
                    // entry id as the Loader tree spells it" — so try the next
                    // candidate before giving up: the same plugin is addressable as
                    // the package or as its `/client` half, and stopping at the
                    // first answer is what made the `/client` spelling unreachable.
                    return attempt(i + 1)
                  }
                  return attempt(i + 1)
                }, function () { return attempt(i + 1) })
              }
              return attempt(0).then(function (application) {
                if (application === null || application === 'failed') {
                  // The remote could not address this profile — DSH Desktop answers
                  // `unknown-plugin` for every id — so ask the HOST half, which
                  // performs the plugin manager's own edit on the patch document the
                  // running loader watches. Only if THAT fails do we touch install
                  // layers, which shape the next boot instead of this page.
                  return _setEntryViaHost(name, enabled).then(function (application) {
                    // A disable that reached the layer means the plugin is going away,
                    // whatever application it reports — so its marks are residue from here
                    // on. Recording that BEFORE the branches decide is what makes the
                    // dropdown follow reality; doing it in one branch only is exactly how
                    // the residue survived and kept naming Dream.
                    if (!enabled && application !== null) {
                      // Tear down what we can immediately, then RELOAD. The cleanup is a
                      // courtesy, not the mechanism: MEASURED and already in AGENTS.md, the
                      // page's desired roster is fixed at boot (`start(loader, manifest)` →
                      // `this.desired = manifest`, with no setDesired/onManifest), so nothing
                      // in the RUNNING page unmounts a plugin's browser half — "in that state
                      // the reload IS the switch". `application: 'applied'` speaks only for the
                      // HOST loader entry, which was never the half that was painting.
                      _clearLiveMarks(name)
                      _skinReloadWhy = 'entryDisable:' + name
                      // BOTH layers. The ENTRY row governs only the host half; the VISIBLE
                      // half follows membership in `dsh.profile.bundles` — MEASURED across
                      // this whole investigation (the plugin kept painting while its entry
                      // read `disabled: true`, and vanished only once it was out of the
                      // bundle list). Returning on the entry route's `applied` is exactly why
                      // selecting another skin stopped switching the previous handle-less
                      // plugin off, so the bundle write must still run — then reload.
                      return byBundlePath().then(function () {
                        // BOTH branches of this route invalidate the manifest snapshot; only
                        // the enable one used to. The bundle list just changed, so the cached
                        // snapshot still describes the state BEFORE it — which made
                        // `_skinOffInProfile()` answer "active" for a package that is no
                        // longer bundled, and the marks rule then kept naming a skin that is
                        // on its way out. A residue that outlives its cause is exactly the
                        // class of bug this whole route exists to end.
                        _profilePackagesCache = null
                        _profilePackagesNextTry = 0
                        _fadeBeforeReload()
                        return false
                      })
                    }
                    if (application === 'applied' || application === 'restart-required') {
                      // The patch row was WRITTEN either way, and MEASURED with the correct
                      // shape (`id` + `name` + `disabled`) the running loader drops the
                      // plugin at once. Its own marks can linger, and those stale marks then
                      // name a skin that is no longer running. Cleaning them is safe even if
                      // this build of the host only reports `restart-required`: a plugin that
                      // is still alive simply re-injects its marks.
                      if (!enabled) _clearLiveMarks(name)
                      else {
                        // The two directions are NOT symmetric. OFF: the host unloads the
                        // fiber and the page stops painting it, so nothing more is needed
                        // (lingering marks are cleaned above). ON: the host mounts the
                        // fiber, but the CLIENT half must be fetched into the page — the
                        // browser's module graph is built at page load. Without a reload
                        // the selection looks inert, which is what was reported.
                        // And ONE patch row is not enough for this direction either: an
                        // entry missing from `dsh.profile.bundles` is ABSENT from the
                        // composition, so the row has nothing to un-disable — MEASURED: the
                        // plugin stayed 停用 and never came back while only the row was
                        // written. Record the wanted state in the bundle layer too (it keeps
                        // its own already-satisfied guard), THEN reload so the client half
                        // is fetched into the page.
                        _skinReloadWhy = 'entryEnable:' + name
                        return byBundlePath().then(function () {
                          // The bundle list just changed and the cached snapshot still
                          // describes the state BEFORE it — which made
                          // `_skinOffInProfile()` answer "active" and the marks rule name a
                          // plugin that is no longer bundled. Drop the cache so the next
                          // read is fresh.
                          _profilePackagesCache = null
                          _profilePackagesNextTry = 0
                          _fadeBeforeReload()
                          return false
                        })
                      }
                      if (application === 'applied') return false
                    }
                    if (application === 'restart-required') {
                      // MEASURED: the patch layer decides what the NEXT boot loads and
                      // does not unload a running entry here, so this is the same answer
                      // DSH's own dialog gives — a page reload cannot help either. Say it
                      // once, and STILL let the bundle layer record the wanted state:
                      // that list is what actually adds or removes a plugin at boot, so
                      // stopping here is what made "select Dream" do nothing at all.
                      // `byBundlePath()` keeps its own already-satisfied guard.
                      if (!_bundleReported.has('restart:' + name)) {
                        _bundleReported.add('restart:' + name)
                        console.warn('[dsh-flash] "' + name + '" was switched in the profile patch ' +
                          'layer; restart DSH (not just this page) for it to take effect.')
                      }
                      return byBundlePath()
                    }
                    return byBundlePath()
                  })
                }
                if (application === 'applied' || application === 'restart-required') {
                  // `applied` needs no reload (the loader and the page already agree)
                  // and `restart-required` cannot be helped by one — asking for it is
                  // what turned every switch into a page load.
                  return false
                }
                return true
              })
            })
            .then((wrote) => {
              // The one fact that separates "the switch is broken" from "the switch
              // worked and this page never reloaded": did a write actually happen?
              _skinTrace('bundle', { name: name, want: !!enabled, wrote: wrote === true })
              return wrote
            })
        }

        /**
         * One line of evidence for the skin switch, for when a press does nothing:
         * whether the remote resolved at all, which rows the plugin manager can
         * address for the skin packages, and what the bundle list says.
         * `dshFlashSkinSwitch()` in the console.
         */
        window.dshFlashSkinSwitch = function () {
          // Every fact needed to explain a 默认 press that did nothing: whether the
          // remote resolved at all (and through which accessor), which skins the
          // dropdown actually knows about, and what the plugin manager can address
          // for each of them.  Read-only: it writes nothing.
          const probe = (fn) => { try { return fn() } catch (e) { return "threw: " + String((e && e.message) || e) } }
          const asKeys = (v) => v === undefined ? "undefined"
            : (v && typeof v === "object" ? Object.keys(v) : String(v))
          const ctxRemote = probe(() => ctx && ctx.remote)
          const viaGet = probe(() => (ctx && typeof ctx.get === "function") ? ctx.get("remote") : undefined)
          const pm = _pluginManagerRemote()
          const out = {
            remote: pm ? "available" : "MISSING — dsh.client.inject must name the remotes package",
            ctxRemote: asKeys(ctxRemote),
            ctxGetRemote: asKeys(viaGet),
            pluginManager: pm ? Object.keys(pm) : "MISSING",
            skins: _knownSkins().map((s) => String(s.id) +
              " | handle-less=" + String(_skinNotControllable(s)) +
              " | managed=" + String(!!s.managed) +
              " | pmOnly=" + String(!!s.pmOnly) +
              // `liveMark=true` means this row came from PHASE 5 — i.e. the skin was
              // listed because its own marks are in the document right now. It is also
              // the only way to tell a fresh bundle from a cached one from the outside:
              // CLIENT_VERSION does not move for a code change that was never released.
              " | liveMark=" + String(!!s.liveMark) +
              " | sel=" + String(s.sel) +
              " | bodyAttr=" + String(s.bodyAttr) +
              " | selectors=" + String((s.selectors || []).length)),
            entries: null,
            plugins: null,
            bundles: null,
            // The profile's OWN manifest — phase 6's source, and the only one
            // that survives when the plugin manager answers nothing. Computed
            // here, BEFORE the `if (!pm) return out` below, because that is
            // exactly the case it exists for.
            profilePackages: (function () {
              _refreshProfilePackages()
              var p = _profilePackages()
              if (!p) {
                return "not read yet — call again (" +
                  String(_profilePackagesLastError || "first read in flight") + ")"
              }
              var off = p.installed.filter(function (n) { return p.active.indexOf(n) === -1 })
              return String(p.installed.length) + " installed, " + String(p.active.length) + " active" +
                " | installed-but-off: " + (off.join(", ") || "(none)") +
                " | dir: " + String(p.dir || "?") +
                (p.error ? " | error: " + String(p.error) : "")
            })()
          }
          if (!pm) return out
          const skinnish = (v) => /skin|macintosh|theme/i.test(String(v))
          return Promise.resolve()
            .then(() => (typeof pm.listPlugins === "function" ? pm.listPlugins() : []))
            .then((rows) => {
              const list = Array.isArray(rows) ? rows : []
              out.entries = _knownSkins().map((s) => {
                const name = _skinBundleName(s.id)
                const row = _skinEntryRow(list, name)
                return name + " -> " + (row
                  ? String(row.entryId) + " | enabled=" + String(row.enabled) +
                    (row.readOnlyReason ? " | READ-ONLY " + row.readOnlyReason : "") +
                    (row.patchId ? " | patch=" + row.patchId : "")
                  : "NO ADDRESSABLE ROW")
              })
              out.plugins = list.filter((r) => r && (skinnish(r.moduleName) || skinnish(r.entryId)))
                .map((r) => String(r.entryId) + " | " + String(r.moduleName) +
                  " | enabled=" + String(r.enabled) +
                  (r.readOnlyReason ? " | READ-ONLY " + r.readOnlyReason : "") +
                  (r.patchId ? " | patch=" + r.patchId : ""))
              // RAW, UNFILTERED evidence. `plugins` above drops every row whose
              // `moduleName`/`entryId` reads as undefined, so if DSH spells those fields
              // differently on this profile the filter empties the list AND
              // `_skinEntryRow()` finds no row to address — the exact pair of symptoms we
              // have. The entry id is what the plugin manager's own UI hands to
              // `setPluginEnabled()`, so a row naming Dream here IS the accepted id.
              out.pluginRowCount = list.length
              out.pluginRowKeys = list.length ? Object.keys(list[0]).join(",") : "(no rows)"
              out.pluginsRawSample = list.slice(0, 2).map((r) => JSON.stringify(r).slice(0, 400))
              out.rowsMentioningDream = list
                .filter((r) => JSON.stringify(r).toLowerCase().indexOf("dream") !== -1)
                .map((r) => JSON.stringify(r).slice(0, 400))
              return typeof pm.listBundles === "function" ? pm.listBundles() : []
            })
            .then((rows) => {
              out.bundles = (Array.isArray(rows) ? rows : []).filter((b) => b && skinnish(b.name))
                .map((b) => String(b.name) + " | enabled=" + String(b.enabled))
              return out
            }, (e) => { out.error = String((e && e.message) || e); return out })
        }

        function _deactivateCssSkin(skin) {
          // 1. Remove style/link tags (not just disabled — disabled tags
          //    still exist and some skins check for existence before
          //    re-injecting, so disabled tags would block re-activation).
          for (const s of (skin.selectors || (skin.sel ? [skin.sel] : []))) {
            const el = document.querySelector(s)
            if (el) el.remove()
          }
          // Fallback: remove any style/link tags whose data-plugin matches.
          const pluginEls = document.querySelectorAll(
            'style[data-plugin="' + skin.id + '"], link[data-plugin="' + skin.id + '"],' +
            'style[data-plugin^="' + skin.id + '/"], link[data-plugin^="' + skin.id + '/"]'
          )
          for (const el of pluginEls) { el.remove() }

          // 2. Remove activation body/html attribute
          if (skin.bodyAttr) {
            _setSkinAttr(skin.bodyAttr, false)
          }

          // 3. Remove plugin-injected DOM elements (switcher UIs, etc.)
          //    that use data-plugin on non-style tags.
          const domEls = document.querySelectorAll(
            '[data-plugin="' + skin.id + '"]:not(style):not(link)'
          )
          for (const el of domEls) { el.remove() }
        }

        /**
         * Reactivate a CSS skin whose style tags were removed by
         * _deactivateCssSkin().  Strategy:
         *   1. mod.import() → ctx.plugin(exports.apply)  (preferred)
         *   2. <script> tag reload of the plugin's client.js  (fallback)
         *
         * The first approach reuses the already-loaded module and only runs
         * the plugin's apply() (which is idempotent — it checks for missing
         * style tags and re-injects them).  The second approach re-runs the
         * entire client.js IIFE, which unconditionally injects CSS; this is
         * heavier (may create a duplicate hot-reload interval) but guarantees
         * the skin is fully restored even if the module graph is corrupted.
         */
        function _reactivateCssSkin(skinId, gen) {
          // Strategy 1: mod.import() → ctx.plugin(exports.apply)
          try {
            var mod = ctx.get('modules')
            if (mod && mod.import) {
              mod.import(skinId).then(function(exports) {
                if (gen !== _applySkinGen) return  // stale
                if (exports && typeof exports.apply === 'function') {
                  try { ctx.plugin(exports.apply) } catch(e) {}
                }
              }).catch(function() {
                // Strategy 2: fallback — reload the plugin's client.js via
                // a <script> tag.  This re-runs the entire IIFE which
                // unconditionally injects CSS, sets body attributes, and
                // re-registers observers.
                if (gen !== _applySkinGen) return  // stale
                _reloadSkinScript(skinId)
              })
              return  // async path started
            }
          } catch (_) {}
          // mod.get('modules') unavailable — try script fallback immediately
          _reloadSkinScript(skinId)
        }

        /**
         * Fallback skin reactivation: load the plugin's client.js bundle
         * via a <script> tag.  The DSH web server serves each plugin's
         * client bundle at /plugins/<id>/client.js.
         */
        function _reloadSkinScript(skinId) {
          try {
            var existing = document.querySelector('script[data-skin-reload="' + skinId + '"]')
            if (existing) existing.remove()
            var script = document.createElement('script')
            script.setAttribute('data-skin-reload', skinId)
            script.src = '/plugins/' + skinId + '/client.js'
            script.onerror = function() { script.remove() }
            document.head.appendChild(script)
          } catch (_) {}
        }

        /**
         * Toggle a managed skin by writing localStorage and restarting its
         * cordis fiber.  The client runner wraps each plugin's apply() in a
         * guard surface, so the original exports.apply is NOT the callback
         * registered in ctx.registry.  Instead, we locate the fiber through
         * ctx.loader (EntryTree), which tracks entries by module name.
         */
        function _toggleManagedSkin(skinId, enabled) {
          var cfg = _managedSkins[skinId]
          if (!cfg) return
          var value = String(enabled)
          var key = cfg.enabledKey

          // Cross-tab storage trick: managed skins (like Mineradio) listen for
          // the `storage` event on window to detect enable/disable changes.
          // Per spec, `storage` only fires in OTHER browsing contexts — not the
          // same window.  By writing localStorage from a same-origin iframe,
          // the parent window receives the `storage` event, which triggers the
          // skin's onStorage handler → sync() → mount()/unmount().
          var iframeDone = false
          try {
            var iframe = document.createElement('iframe')
            iframe.style.cssText = 'width:0;height:0;border:none;position:fixed;left:-9999px'
            document.body.appendChild(iframe)
            // about:blank inherits the parent's origin → same localStorage
            iframe.contentWindow.localStorage.setItem(key, value)
            iframe.remove()
            iframeDone = true
          } catch (_) {}

          // Fallback: if the iframe trick failed, write directly and do a
          // best-effort DOM cleanup/mount so the user sees the change even
          // if the skin's own handler never fired.
          if (!iframeDone) {
            try { localStorage.setItem(key, value) } catch (_) {}
            if (enabled) {
              // Re-enable: the skin's mount() is complex (canvas, particles,
              // etc.) — we can't reconstruct it from outside.  The localStorage
              // key is now set to "true", so a page reload will restore it.
              // Hint the user with the attribute.
              if (cfg.activeAttr) {
                document.documentElement.setAttribute(cfg.activeAttr, '')
              }
            } else {
              // Disable: strip the activation attribute and remove known
              // DOM elements that the skin's unmount() would clean up.
              if (cfg.activeAttr) {
                document.documentElement.removeAttribute(cfg.activeAttr)
              }
            }
          }
        }

        var _applySkinInFlight = false

        /**
         * Apply a skin selection, enforcing mutual exclusivity.
         *
         * @param {string} targetId  Skin id or 'default'.
         * @param {boolean} bootMode  True when called at boot to reconcile
         *   CSS-skin state.  In boot mode: (1) preferences are NOT re-persisted
         *   (they were just loaded from the host), (2) bundle writes
         *   (_switchSkinBundle) are skipped (the loader already decided which
         *   bundles to load), (3) no page reload is triggered (the running
         *   page already reflects the loader's decisions).  Only the
         *   CSS-level enforcement runs: body attributes and style-tag removal.
         */
        function _applySkin(targetId, bootMode) {
          if (_applySkinInFlight) return
          _applySkinInFlight = true
          try {

          const canonicalId = targetId
          const gen = ++_applySkinGen  // invalidate any in-flight async activations

          // ── Persist selection immediately (skip in boot mode) ──
          // At boot the preference was just loaded from the host; re-persisting
          // is a no-op that costs a host round trip for nothing.
          if (!bootMode) {
            savePrefs(_prefCtx, { activeSkin: canonicalId }, () => {
              try { localStorage.setItem(_skinStorageKey, canonicalId) } catch (_) {}
            })
          }
          if (canonicalId !== 'default') {
            document.body.setAttribute('data-switch-skin', canonicalId)
          } else {
            document.body.removeAttribute('data-switch-skin')
          }

          // ONE list, shared with the dropdown's options() — see _knownSkins().
          // Iterating the scan alone would leave every market-only skin (an
          // installed skin whose bundle is not loaded) un-actionable.
          const skins = _knownSkins()

          // ── Activate the NEW skin first, then deactivate the OLD one ──
          // This avoids the "naked DOM" flash where old styles are removed
          // before new ones are ready.  The brief overlap is harmless:
          // CSS skins use body attributes as activation switches, and only
          // one attribute is set at a time (the new one).

          // Bundle writes are asynchronous and only take effect at boot, so
          // they are collected here and the page reloads once, after all of
          // them settle — and only if one of them changed something.
          const pending = []

          // Handle-less skins VISIBLY in effect right now, read before anything
          // is switched.  Their loader row can already say `disabled` (and the
          // package not even be in the bundle list) while their styles are still
          // in this document, so `_switchSkinBundle()` has nothing to change — and
          // "no call changed anything" does NOT mean "nothing to do": the reload
          // itself is the only switch left.  See _skinLiveMarks.
          const inEffect = Object.keys(_skinLiveMarks).filter((id) => _skinInEffect(id))

          if (canonicalId === 'default') {
            // Going to default: deactivate all skins, no activation needed
            for (const skin of skins) {
              if (skin.managed) {
                if (!bootMode) _toggleManagedSkin(skin.id, false)
              } else if (_skinNotControllable(skin)) {
                // Nothing in the DOM to remove: switch the whole plugin off
                // through DSH's own plugin manager.  NEVER reach for the
                // market's /toggle here — it edits the install layers.
                // In boot mode the loader already decided which bundles to
                // load, so a bundle write here is pointless.
                if (!bootMode) pending.push(_switchSkinBundle(skin, false))
              } else {
                _deactivateCssSkin(skin)
                // ── the DOM removal is not enough: the package must leave the roster ──
                // Removing the styles takes the skin off THIS page, but
                // `dsh.profile.bundles` is what the next boot composes from, so leaving
                // it there brings the skin straight back and `_getActiveSkinId()` keeps
                // echoing its name over the user's 默认.
                //
                // This write used to be gated on a market `live` record, and that gate
                // could NEVER pass — nothing in this tree ever assigned the market's
                // theme list. MEASURED with `claude-style-skin` active and 默认 pressed:
                // `bundleCalls` stayed empty and the skin came back on the next load.
                // A dead predicate is not a guard, so the write is UNCONDITIONAL here.
                //
                // Boot mode still writes nothing — there the loader has already decided
                // the page's bundles, and that path is covered by `enforceBootSkin()`'s
                // own sweep.
                if (!bootMode) {
                  pending.push(_switchSkinBundle(skin, false, { silent: true }))
                }
              }
            }
          } else {
            // Activate the target skin FIRST
            const target = skins.find((s) => s.id === canonicalId)
            if (target) {
              if (target.managed) {
                if (!bootMode) _toggleManagedSkin(target.id, true)
              } else if (_skinNotControllable(target)) {
                // A handle-less theme is a whole plugin, so switching it back on
                // means enabling the plugin, not re-enabling a style tag.
                // This write MUST be collected like the 默认 branch's.  Enabling
                // the entry only changes what the NEXT page load boots, so a
                // dropped promise is a silent half-switch: the loader turns the
                // plugin on, this page keeps the old skin, and the theme only
                // appears after a manual refresh — i.e. "switching to Dream works
                // once, then nothing until I reload the page".
                // In boot mode the loader already decided; skip bundle writes.
                if (!bootMode) pending.push(_switchSkinBundle(target, true))
              } else {
                // CSS skin — re-enable or re-inject its styles.
                // ...AND the plugin half: re-injecting in-page is only this page.
                // `dsh.profile.bundles` is what the next boot composes from, so a CSS
                // skin brought back by DOM work alone disappears on the next load —
                // "启用不了，一刷新就没了". Symmetric with the 默认 branch above, which
                // already writes BOTH halves on the way out; a CSS skin is a whole
                // plugin in both directions (Critical Rule in the skin section: the
                // switch has three call sites and every one needs both halves).
                if (!bootMode) pending.push(_switchSkinBundle(target, true))
                const sels = target.selectors || (target.sel ? [target.sel] : [])
                let anyFound = false
                for (const s of sels) {
                  const el = document.querySelector(s)
                  if (el) { el.disabled = false; anyFound = true }
                }
                if (!anyFound) {
                  // Style tags were removed (deactivation removes them rather
                  // than disabling).  Re-import the plugin's own client bundle
                  // and re-create its fiber so its apply() re-injects the
                  // style tags / DOM elements.
                  _reactivateCssSkin(target.id, gen)
                }
                // Set the activation attribute — this turns the CSS rules on
                if (target.bodyAttr) {
                  _setSkinAttr(target.bodyAttr, true)
                }
              }
            }

            // NOW deactivate all OTHER skins (skip the one we just activated)
            for (const skin of skins) {
              if (skin.id === canonicalId) continue
              if (skin.managed) {
                if (!bootMode) _toggleManagedSkin(skin.id, false)
              } else if (_skinNotControllable(skin)) {
                // A handle-less theme has to be switched off as a plugin: the
                // DOM removal would be a silent no-op.
                // In boot mode the loader state is already determined.
                if (!bootMode) pending.push(_switchSkinBundle(skin, false))
              } else {
                _deactivateCssSkin(skin)
                // BOTH halves, like the 默认 branch above (see 13635-13637).
                // Removing the style tags takes the skin off THIS page, but a
                // companion bundle discovered through its `data-plugin` tag (e.g.
                // dsh-flash-skin) stays inside `dsh.profile.bundles` — the NEXT
                // boot composes it back in and its apply() re-injects the style
                // and re-renders the React UI (portrait + weight-formula panel).
                // `_switchSkinBundle(skin, false)` writes the roster half and
                // clears live marks; it is a safe silent no-op when the package
                // is genuinely in no install layer (byBundlePath → give()).
                if (!bootMode) pending.push(_switchSkinBundle(skin, false, { silent: true }))
              }
            }
          }

          // Only a reload makes a loader write visible, so name the reason here:
          // the trace then shows "wrote: true" with (or without) a reload.
          // In boot mode: skip the reload entirely.  The running page already
          // reflects the loader's bundle decisions, and a boot-time reload
          // would either be a no-op or an infinite loop.
          if (!bootMode) {
            _skinReloadWhy = 'applySkin:' + canonicalId
            if (pending.length > 0 || inEffect.length > 0) {
              Promise.all(pending).then((changed) => {
                if (changed.some(Boolean) || inEffect.length > 0) {
                  // A bundle is composed at boot, so the switch only becomes
                  // visible after a reload — the same hand-off theme activation
                  // uses.  Only when something actually changed: pressing 默认 on a
                  // page that is already default must not reload anything.
                  // `inEffect` is the case that proves the rule: when a handle-less
                  // skin is still on screen although its row already reads
                  // `disabled`, no write can change anything and the reload is the
                  // switch itself.
                  _fadeBeforeReload()
                }
              })
            }
          }

          // Also remove any leftover data-dsh-font attribute
          document.body.removeAttribute('data-dsh-font')

          } finally {  // _applySkinInFlight guard
            _applySkinInFlight = false
          }
        }

      return {
        // Read by the boot sweep and the skin-switch effect below — nothing else
        // outside this factory may reach in.
        _registerSkinSwitch,
        _unregisterSkinSwitch,
        _refreshPluginEntries,
        _scanInstalledSkins,
        _skinNotControllable,
        _skinTrace,
        _switchSkinBundle,
        _applySkin,
        // The ONE "is this a skin" predicate, shared with the patch-document
        // editor so a patch row that names a skin plugin carries its 🎨 marker
        // through exactly the same heuristic the scan and switcher use. Do not
        // inline a second copy beside the editor — see Skin System rules.
        _skinAllowed,
      }
    }
//#endregion ───────────────────────────────────────────────────────────────────


    // ═══════════════════════════════════════════════════════════════════════
    // ── Plugin entry point ───────────────────────────────────────────────
    // ═══════════════════════════════════════════════════════════════════════
//#region PluginEntry ──────────────────────────────────────────────────────────
    return {
      // A typert namespace is not one service — it is one service PER namespace:
      // `remote` (the mount point) plus a `remote.<namespace>` for each one this
      // plugin uses. @deepseek-ai/dsh-api-gateway registers them through
      // `remoteServiceKey(ns)` = `remote.${ns}`, and Cordis' guard proxy blocks a
      // namespace that is not declared, so a plugin that merely `ctx.get()`s it
      // gets nothing back.
      // Measured against the official consumers: @deepseek-ai/dsh-client-ui-settings
      // declares ["remote", "remote.settings"], and
      // @deepseek-ai/dsh-client-ui-plugin-manager declares ["slots", "locale",
      // "remote", "remote.pluginManager", "remote.pluginInventory",
      // "remote.pluginRegistryProbe", "configForms", "layout"].
      // The failure is silent in both directions: without the entry, every
      // host-backed preference reads as absent, and the 默认 press that has to
      // switch a handle-less skin off finds no lever and writes nothing at all.
      inject: ['remote', 'remote.settings', 'remote.pluginManager', 'remote.pluginInventory', 'remote.session'],
      apply(ctx) {
        try {
          // This package is deliberately environment-agnostic: it offers the
          // standalone ⚡ and NEVER inspects dock-base. The dock integration is a
          // SEPARATE package (`dock-flash`), which consumes the `dshFlashPanel`
          // service published at the bottom of this apply() and resolves the
          // workbench service itself. See
          // docs/refactor-plan-core-adapter-split.md §1.
          //
          // The guard below is what makes a duplicate composition harmless: DSH can
          // apply the same client module more than once (a stale entry alongside the
          // profile row, or a re-enable without a reload). A second apply would
          // publish a second panel service, mount a second ⚡ and fight over the
          // claim state, so it returns immediately. The marker is the SERVICE, not a
          // module-level flag — the bundle is evaluated once per page, and a
          // page-level flag would additionally make a legitimate disable→enable
          // cycle inert until the next reload.
          if (ctx.get && ctx.get('dshFlashPanel')) {
            console.log('[dsh-flash] the panel service is already published in this context ' +
              '— skipping the duplicate apply')
            return
          }

          // DSH locale service (from @deepseek-ai/dsh-client-locale).
          // The authority for the active UI language: it holds the dictionary
          // registry, the persisted preference, the `locale/change` event and
          // `<html lang>`. Resolved lazily — locale may not be available at
          // apply() time — and adopted for good by the watcher below.
          const getLocaleService = () => {
            try { return ctx.get('locale') } catch (_) { return undefined }
          }

          // ── i18n: hand our dictionaries to the official registry ───────
          // Claiming the namespace is what makes `t()` a read of DSH's locale
          // framework instead of a parallel implementation of it. The claim is
          // bound to THIS fiber so a dispose (or a disable→enable cycle) gives
          // the namespace back rather than leaving a stale registration behind.
          ctx.effect(() => {
            bindLocaleService(getLocaleService())
            return releaseLocaleBinding
          }, 'dsh-flash: i18n locale dictionaries')

          // …and adopt it if it turns up LATER. `dsh.client.inject` orders the
          // modules, not the service registrations, so a provided-late locale
          // plugin is a real case, not a hypothetical: without this watcher the
          // panel would sit on the browser-language fallback for the whole
          // session and follow the global language only by accident. A fiber
          // waiting for a service that never arrives is harmless — the fallback
          // already renders every string — and `bindLocaleService` is idempotent,
          // so the eager claim above costs nothing to repeat here.
          ctx.inject(['locale'], function (scope) {
            bindLocaleService(scope.locale)
          })

          // DSH theme service (from @deepseek-ai/dsh-client-ui-theme).
          // Provides setTheme(id) to change global color scheme and
          // getTheme() to read the current preference/snapshot.
          // Resolved lazily — theme may not be available at apply() time.
          const getThemeService = () => {
            try { return ctx.get('theme') } catch (_) { return undefined }
          }

          // ── 0. Host-backed user preferences ────────────────────────────
          // Remember the context so the module-level writers (panel order,
          // skin, trigger position) can reach the host without threading `ctx`
          // through every render path, then pull the host's values once. Until
          // that promise settles every reader falls back to localStorage, so
          // the panel renders immediately and simply re-renders when the
          // authoritative values arrive.
          _prefCtx = ctx
          // Registering a console hook must never break `apply()`, so these stay
          // wrapped — but they WARN rather than swallowing, because a hook that
          // is silently absent is indistinguishable from a feature that does not
          // work. That is not hypothetical: `overlayProbe` was declared inside
          // another function by mistake, so this line threw `ReferenceError`
          // and the only symptom was a missing global with nothing in the
          // console to explain it. Same shape as Critical Rule 11.
          _exposeHook('dshFlashPrefs', prefsProbe)
          _exposeHook('dshFlashTheme', () => themeProbe(getThemeService))
          _exposeHook('dshFlashOverlay', overlayProbe)
          // Measuring must be as cheap as looking, or it does not happen.
          _exposeHook('dshFlashOverflow', overflowProbe)
          _exposeHook('dshFlashHeaders', headerProbe)
          loadHostPreferences(ctx).then((ok) => {
            if (!ok) return
            // The values just changed underneath the first render.
            try { registry.notifyChange('dsh-flash:skin') } catch (_) {}
            try { registry.notifyChange('dsh-flash:trigger-position') } catch (_) {}

            // ── Boot-time skin mutual exclusivity ──
            // The DSH runner calls apply() for every loaded plugin
            // unconditionally — multiple CSS skins may set their activation
            // attributes and inject style tags simultaneously.  The boot
            // enforcement cleans this up: for the stored preference, keep
            // only the matching CSS skin active and deactivate the rest.
            //
            // CRITICAL: we only touch CSS skins here.  Market-managed themes
            // are handled by the loader (at most one is loaded), handle-less
            // skins (dream-skin, macintosh) manage their own DOM and
            // re-inject on removal, and managed skins (Mineradio) own their
            // lifecycle.  Trying to CSS-deactivate a non-CSS skin either
            // strips a market theme's styles or is immediately undone by the
            // skin's own MutationObserver.
            //
            // Also: if the stored skin is NOT a CSS skin (or not found in
            // the DOM), we must NOT deactivate other CSS skins — the stored
            // skin's activation path is not the CSS one, and removing other
            // skins' CSS would leave the page unstyled.
            // ONE pass, run twice — see the delay below for why the second is not redundant.
            const enforceBootSkin = () => {
              try {
                // Raw stored id — scope-strip it the same way the scan phases
                // and `_getActiveSkinId()` do, or a persisted `@scope/name`
                // never matches `skins.find((s) => s.id === storedSkin)` below
                // and the CSS branches silently no-op off a stale scope.
                let storedSkin = _hostPrefs.activeSkin
                if (storedSkin && storedSkin !== 'default' && storedSkin.charAt(0) === '@') {
                  storedSkin = storedSkin.replace(/^@[^/]+\//, '')
                }
                const isDefault = !storedSkin || storedSkin === 'default'

                const skins = _scanInstalledSkins()
                const activeCss = skins.filter((s) =>
                  s.isActive && !s.managed && !_skinNotControllable(s))
                const activeIds = activeCss.map((s) => s.id)

                if (isDefault) {
                  // Default preferred — deactivate all active CSS skins.
                  // Handle-less / managed / market skins are left alone.
                  if (activeIds.length > 0) {
                    _skinTrace('boot-enforce', { storedSkin: 'default', reason: 'deactivate-css-at-boot', activeIds: activeIds })
                    _applySkin('default', true)
                    // ── ...and switch them off as PLUGINS too, or they simply come back ──
                    // `_applySkin('default', true)` is a BOOT-mode call, and boot mode skips
                    // every bundle write on purpose ("the loader already decided"). So it
                    // removes the skin's STYLE and leaves its loader ENTRY untouched —
                    // MEASURED: with the stored skin at `default` and `claude-style-skin`
                    // active, the sweep traced `deactivate-css-at-boot` and
                    // `- id: ui-skin-claude-style / disabled: false` stayed in the profile,
                    // so the next boot loaded Claude again, its `apply()` re-injected the
                    // body attribute and the style tag, and the user sees it as "默认 does
                    // not switch Claude off". This is the default-skin half of the same
                    // defect the `else` branch below already handles for a non-CSS target;
                    // the two branches needed it for the same reason and only one had it.
                    //
                    // No reload and no `pending` collection: boot mode reloads nothing by
                    // definition, and the write is for the NEXT load — which is exactly the
                    // load that would have re-painted it. `_switchSkinBundle()` keeps its
                    // own already-satisfied guard, so the ladder's repeated passes over an
                    // already-off skin write nothing.
                    for (const s of activeCss) {
                      try { _switchSkinBundle(s, false) } catch (_) {}
                    }
                  }
                } else {
                  // A specific skin is preferred.
                  const target = skins.find((s) => s.id === storedSkin)
                  // Only enforce if:
                  // 1. Multiple CSS skins are active (conflict), AND
                  // 2. The target IS a CSS skin we can activate in-page.
                  // If the target is handle-less / managed / not found,
                  // the CSS-layer enforcement cannot make it active, so
                  // deactivating other CSS skins would only make things worse.
                  const targetIsCss = target &&
                    !target.managed && !_skinNotControllable(target)
                  if (targetIsCss && activeIds.length > 1) {
                    _skinTrace('boot-enforce', { storedSkin: storedSkin, reason: 'multiple-css-conflict', activeIds: activeIds })
                    _applySkin(storedSkin, true)
                  } else if (targetIsCss && activeIds.length === 1 && activeIds[0] !== storedSkin) {
                    _skinTrace('boot-enforce', { storedSkin: storedSkin, reason: 'wrong-css-active', activeIds: activeIds })
                    _applySkin(storedSkin, true)
                  } else if (target && !targetIsCss && activeIds.length > 0) {
                    // ── the target is NOT a CSS skin, so nobody was switching the CSS ones off ──
                    // The `target &&` guard: a stored skin that names a package NOT installed in
                    // this profile (a diverged / renamed pref such as an old skin id) leaves
                    // `target` undefined and `targetIsCss` false for the wrong reason.  With no
                    // target there is no authority deciding that the painted CSS skins are strays
                    // — stripping them would wipe whatever skin the user actually has live on
                    // every boot, which is exactly the "always falls back to default" report.  The
                    // choice ladder (`_getActiveSkinId`) already names the genuinely-painted skin in
                    // this state, so the sweep must leave those skins in place.
                    // The two branches above exist for a CSS target: the CSS layer is what makes
                    // it active, so `_applySkin()` is the right way to enforce it. When the
                    // stored skin is handle-less or managed (Dream, macintosh, Mineradio) that
                    // reasoning does not apply — its own lifecycle activates it — and this
                    // branch used to fall through to "do nothing" on that basis.
                    //
                    // MEASURED defect: "Claude 不会被停用，它的样式会污染别的皮肤". Dream was the
                    // stored skin and `claude-style-skin` was still ACTIVE, so this branch was
                    // skipped, nothing ever switched Claude off, and every boot left it loaded
                    // and painting — `document.body.getAttribute('data-dsh-claude-style')` read
                    // `""` (present) with its `<style data-skin-chrome>` still in `<head>` while
                    // Dream's own `data-dsh-material="frosted"` was set. The page wore both.
                    //
                    // The skin-switch press does not cover this either: `_activateThemeViaPluginManager()`
                    // wrote a bundle for a CSS skin only when a market `live` record named it, and
                    // that record never existed on DSH Desktop — so the press left this skin loaded.
                    //
                    // So the extra CSS skins are switched off as PLUGINS here — the ENTRY row plus
                    // `dsh.profile.bundles`, through `_switchSkinBundle()`, whose own guards make
                    // an already-off package a silent no-op (so repeated boot passes write nothing
                    // and cannot reload in a loop). This is deliberately NOT `_applySkin(storedSkin,
                    // true)`: the target must not be "activated" through the CSS layer, because for
                    // a handle-less skin there is nothing there to activate.
                    _skinTrace('boot-enforce', {
                      storedSkin: storedSkin, reason: 'stray-css-skins-vs-non-css-target', activeIds: activeIds,
                    })
                    const stray = activeCss.filter((s) => s.id !== storedSkin)
                    for (const s of stray) {
                      // `pending` is not needed: boot mode triggers no reload of its own, and
                      // the write lands for the NEXT load — which is exactly when it matters,
                      // because that is when the stray skin would have painted again.
                      try { _switchSkinBundle(s, false) } catch (_) {}
                    }
                  }
                }
              } catch (e) {
                try { console.warn('[dsh-flash] boot-time skin enforcement failed:', e) } catch (_) {}
              }
            }

            enforceBootSkin()

            // ── ...and once more, late, because a CSS skin can arrive after it ──
            // A plugin's browser half runs its own `apply()` when the module loader
            // reaches it, which is not necessarily before this one: MEASURED with
            // `dsh-client-liang-intensity-skin`, whose `<style data-plugin>` tag was
            // still absent when the pass above ran. The scan then saw no active CSS
            // skin, 默认 had nothing to remove, and the skin stayed painted for the
            // rest of the session — the switch looked like it had no effect while
            // every write it made was correct. The second pass is cheap and
            // idempotent: it re-reads the DOM, and an already-clean page falls
            // through every branch (that is the same guard that makes it safe when
            // the first pass did fire — `_deactivateCssSkin` removed the tag the
            // re-scan is looking for).
            setTimeout(enforceBootSkin, 1500)
          }).catch((err) => {
            // Belt and braces for the whole block: `loadHostPreferences()` can no
            // longer throw synchronously (see `_describeAsync`), but the boot-skin
            // sweep touches the DOM and could. Anything that escapes here would
            // otherwise be an unhandled rejection, and a throw that reached
            // `apply()` would fail this plugin's fiber — which is exactly the
            // "the plugin was registered and then was not there" symptom.
            console.warn('[dsh-flash] preference load / boot sweep failed (non-fatal):', err)
          })

          // ── 1. Create & publish the quickControl registry service ──────
          const registry = createQuickControlRegistry()
          ctx.provide('quickControl', registry)

          // ── 1b. Create & publish the alert registry service ──────────
          // Published BEFORE the ready event so listeners can ctx.get() both
          // services immediately inside their handler.
          const alertRegistry = createAlertRegistry(ctx)
          _alertRegistryRef = alertRegistry
          _applyCtx = ctx
          ctx.provide('dshFlashAlerts', alertRegistry)

          // Emit a ready event so other plugins can discover the quickControl
          // and dshFlashAlerts services without declaring a hard inject
          // dependency.  The event payload carries both registries so
          // listeners need not call ctx.get() at all (Cordis service
          // resolution is asynchronous — ctx.get() may return undefined in
          // the same synchronous call stack even after provide()).
          // See INTEGRATION.md for the recommended dual-mode pattern:
          //   ctx.on('dsh-flash:ready', cb) + ctx.get('quickControl') fallback.
          // Note: we use try/catch because the cordis context available on the
          // client side may not have a full EventEmitter implementation.
          try { ctx.emit('dsh-flash:ready', { quickControl: registry, alerts: alertRegistry }) } catch (_) {}

          // ── 1c. Publish the panel service — the core's face to a dock host ──
          // The core OWNS the quick-control panel. It renders it standalone, and it
          // stands down only while a HOST holds a claim. That is the whole point of
          // the handshake: the core never asks whether dock-base is installed, so
          // the combination "dock-base present but no dock adapter" shows the ⚡
          // instead of an empty page. A dock host — the `dock-flash` adapter
          // package — reads this ONE service
          // instead of reaching into the panel's internals. The field set is frozen
          // (docs/refactor-plan-core-adapter-split.md §2): changing it means bumping
          // `version` and releasing both sides together.
          let _standaloneDispose = null
          let _claimLease = null
          let _claimWatchdog = null

          function _mountCoreStandalone() {
            if (_standaloneDispose) return
            console.log('[dsh-flash] standalone mode — injecting trigger via slots')
            try { localStorage.removeItem('dsh-flash:standalone-position') } catch (_) {}
            _standaloneDispose = mountStandaloneSlotTrigger(ctx, registry)
          }

          function _unmountCoreStandalone() {
            const dispose = _standaloneDispose
            if (!dispose) return
            _standaloneDispose = null
            try { dispose() } catch (e) {
              console.warn('[dsh-flash] standalone teardown failed:', e)
            }
          }

          // Hand the panel BACK to the core: called by a host that is done with it
          // (dock-base hid the plugin, or the host fiber was disposed) and by the
          // watchdog below. Idempotent — dock-base's settings handler fires it on
          // every layout change while hidden.
          function _releaseClaim(reason) {
            if (_claimWatchdog) { clearTimeout(_claimWatchdog); _claimWatchdog = null }
            const lease = _claimLease
            _claimLease = null
            if (lease) lease.released = true
            _mountCoreStandalone()
            console.log('[dsh-flash] panel released back to standalone mode (' + reason + ')')
          }

          // How many MOUNTS currently hold the panel, and the lease they share.
          //
          // Both live here, beside each other, because two of dock-base's own paths
          // mount the panel — the sidebar pane and the floating-window route — and
          // the first version handed both mounts the same lease while counting nothing,
          // so whichever unmounted first pulled the panel out from under the other.
          //
          // The ONE invariant that keeps this honest: `_claimHolders > 0` if and only
          // if `_claimLease` is live. Every release path therefore decrements the same
          // counter and lets the LAST decrement end the claim — a whole-host release
          // included, which is why `release()` no longer zeroes the counter itself
          // (that left a live lease with a zero count, and the next claim/release pair
          // then behaved as if it still had company).
          let _claimHolders = 0

          // End the claim and every holder's count in ONE step, so the invariant
          // above cannot be broken by a caller. `_releaseClaim` does the visible work
          // (drop the lease, remount the ⚡, log the reason).
          function releaseAll(reason) {
            _claimHolders = 0
            _releaseClaim(reason || 'claim ended')
          }

          const panelHost = {
            // Claim the panel before registering anything that renders it. The core
            // stands its own ⚡ down immediately, so the two can never be on screen
            // at once. The claim must be CONFIRMED (lease.confirm()) once the
            // host's registration has returned: an unconfirmed claim is rolled back
            // after CLAIM_WATCHDOG_MS. That watchdog is the difference between
            // "dock-base is about to render the panel" and "the host threw before it
            // registered anything" — the latter would otherwise leave a page with
            // neither a dock panel nor a ⚡.
            claim() {
              _claimHolders += 1
              if (_claimLease) return _claimLease
              _unmountCoreStandalone()
              const lease = {
                released: false,
                confirmed: false,
                // This holder letting go. Called by the mount that took it, and by
                // everything that ends a whole-host claim.
                release: () => {
                  if (lease.released) return
                  if (_claimHolders > 0) _claimHolders -= 1
                  if (_claimHolders > 0) return
                  releaseAll()
                },
                // Called by the host once its panel registration returned.
                confirm: () => {
                  lease.confirmed = true
                  if (_claimWatchdog) { clearTimeout(_claimWatchdog); _claimWatchdog = null }
                },
              }
              _claimLease = lease
              _claimWatchdog = setTimeout(() => {
                if (_claimLease !== lease || lease.confirmed || lease.released) return
                console.warn('[dsh-flash] a host claimed the panel but registered nothing within ' +
                  CLAIM_WATCHDOG_MS + 'ms — taking it back')
                releaseAll('unconfirmed claim')
              }, CLAIM_WATCHDOG_MS)
              console.log('[dsh-flash] panel claimed by a host — the standalone ⚡ stood down')
              return lease
            },
            // End the claim NOW, whoever still holds it — the dock-hidden path is a
            // whole-host decision and cannot wait for mounts to unmount one by one.
            // It goes through the count as well (see the invariant above): the lease
            // is dropped and the counter with it, so a mount that unmounts later
            // finds a consistent zero rather than a stale holder.
            release() {
              releaseAll('host released')
            },
            // One mount letting go. The last one returns the panel to the core.
            releaseOne() {
              if (_claimLease) { _claimLease.release(); return }
              // No live lease (already released by the host): just stop counting.
              if (_claimHolders > 0) _claimHolders -= 1
            },
            isClaimed() { return !!_claimLease },
          }

          const panelService = {
            version: 1,
            // The panel and the error boundary it must be wrapped in. Every dock
            // host wraps it: dock-base's WorkbenchRoot has no boundary of its own,
            // so a render error in the panel would take the whole workbench down.
            Panel: QuickControlPanel,
            ErrorBoundary: PanelErrorBoundary,
            // The header chrome (close-on-blur toggle + close), built around THIS
            // context's registry so the workbench header and the standalone Layout
            // switch write through the same object.
            Header: createPanelHeader(registry),
            icon: LIGHTNING_ICON,
            // The registry itself, for a host that wants to register switches.
            registry,
            // i18n helpers bound to this context's locale.
            i18n: { t, L },
            host: panelHost,
          }
          ctx.provide('dshFlashPanel', panelService)

          // Teardown: drop the claim and the ⚡ WITHOUT remounting anything — a
          // dispose that remounted the ⚡ would resurrect the plugin's DOM after
          // cordis tore it down.
          ctx.on('dispose', () => {
            if (_claimWatchdog) { clearTimeout(_claimWatchdog); _claimWatchdog = null }
            if (_claimLease) _claimLease.released = true
            _claimLease = null
            _unmountCoreStandalone()
            // The compact-mode CSS invariant is module-level DOM, so this teardown owns it. A
            // re-apply re-establishes it: `loadHostPreferences()` emits, and `openPanel()` paints
            // through `applyCompactSurface()` — neither waits on the other.
            try {
              var _ccss = document.getElementById(COMPACT_CSS_STYLE_ID)
              if (_ccss) _ccss.remove()
            } catch (_) {}
          })

          // Test seams (scripts/check-overlay-mount.mjs): the harness evaluates this
          // bundle once in a single VM, so it cannot compose the plugin twice — the
          // handshake's truth table is driven through these instead. Same mechanism
          // as the existing dshFlashPrefs / dshFlashTheme / dshFlashOverlay
          // hooks.
          _exposeHook('dshFlashHost', () => panelHost)
          _exposeHook('dshFlashPanelService', () => panelService)

          // Register built-in alert providers.  Every monitor is now owned by a
          // companion plugin that registers itself through
          // ctx.get('dshFlashAlerts'): context by dsh-flash-ctx-mon, memory by
          // dsh-flash-mem-mon, network by dsh-flash-net-mon. dsh-flash keeps
          // only the host-pushed queue provider plus the shared registry.
          const alertProviders = [
            createHostAlertProvider(),
          ]
          const alertProviderDisposers = alertProviders.map((p) =>
            alertRegistry.registerProvider(p)
          )

          // ── 2. Register built-in switches through the same registry ────
          //    (other plugins use the exact same API)

          // Clean up legacy zoom state (removed in v0.15.1)
          // If the user had set a non-100% zoom before upgrading,
          // the style.zoom property would still be on <html> and
          // the localStorage key would remain — remove both.
          try {
            document.documentElement.style.removeProperty('zoom')
            localStorage.removeItem('dsh-flash:zoom')
          } catch (_) {}

          // ── DSH turn rail placement (Appearance group) ─────────────────
          //    Moves DSH's right-side 「轮次导航」 timeline to the left gutter.
          //    'appearance' — NOT 'layout': in this plugin `layout` means
          //    dsh-flash's own layout (trigger position, close-on-blur), while
          //    this switch rearranges DSH's UI. It is registered here in the
          //    shared path rather than inside mountStandaloneSlotTrigger, so it
          //    exists in both modes.
          //    applyTurnRailLeft() runs at apply() time, i.e. the saved
          //    placement is restored on load rather than on first panel open.
          ctx.effect(() => {
            applyTurnRailLeft()
            // Console hook for the predicate: `dshFlashTurnRail()` reports
            // {visible, reason, marks, rect, viewport}. The difference between
            // "the rail is gone" and "the rail is there but has no box" is not
            // observable from the panel, and that difference is the whole bug.
            try { window.dshFlashTurnRail = turnRailProbe } catch (_) {}
            const dispose = registry.registerSwitch({
              id: 'dsh-flash:turn-rail-left',
              label: L('turnRailLeft'),
              icon: 'rail',
              type: 'toggle',
              group: 'appearance',
              order: 30,
              // Only offered while DSH's OWN rail is what the user sees: no
              // session / no turns / hidden by the ≤900px container query all
              // mean nothing to move, and a loaded timeline plugin (e.g.
              // dsh-codex-timeline) means the rail on screen is that plugin's
              // surface, which dsh-flash must not fight for the same edge.
              visible: () => dshTurnRailVisible(),
              getValue: () => readTurnRailLeft(),
              // Pure state setter: the toggle renderer records the changelog
              // entry and re-renders through _notifyChange() itself
              // (Critical Rule 7).
              setValue: (v) => writeTurnRailLeft(!!v),
            })

            // `visible` is re-evaluated on every render, but DSH changes that
            // DOM without telling us — a session opens or closes, the ≤900px
            // container query flips, a sidebar drag resizes the column — so
            // the condition has to be watched and pushed, or the switch only
            // flips on the next unrelated render.
            //
            // Edge-triggered on purpose: notify only when the boolean changes.
            // A level-triggered notify on every DOM mutation is exactly what
            // once corrupted the dock-base sidebar (see the skin-scan note),
            // and polling cannot inherit that failure mode.
            let railShown = dshTurnRailVisible()
            const railWatch = setInterval(() => {
              // Keep trying to resolve DSH's own rail offset while the placement
              // is on: its stylesheet loads with the chat plugin and can land
              // after the first apply. `_railNativeRight()` caches on success,
              // so this becomes free once resolved, and `applyTurnRailLeft()`
              // rewrites the tag only when the mirror actually changed.
              if (readTurnRailLeft() && _railRightCache === null) applyTurnRailLeft()
              const next = dshTurnRailVisible()
              if (next === railShown) return
              railShown = next
              try { registry.notifyChange('dsh-flash:turn-rail-left') } catch (_) {}
            }, 1000)

            return () => {
              clearInterval(railWatch)
              dispose()
              try { delete window.dshFlashTurnRail } catch (_) {}
              try {
                const el = document.getElementById(TURN_RAIL_STYLE_ID)
                if (el) el.remove()
              } catch (_) {}
            }
          }, 'dsh-flash: turn-rail-left switch')

          /**
           * ONE list for the 外观 select, read by BOTH `options()` and `getValue()`.
           *
           * The theme service publishes the base colour schemes AND every palette a
           * skin has registered; `tokens` is what tells them apart, and the rationale
           * plus the live measurement sit on `options()` below. What matters here is
           * that the two readers must agree — a value that names no offered option is
           * a BLANK row in a `<select>`, which is exactly how the `system` case broke.
           *
           * `hasThemePalettes` is what decides the `system` entry, and the distinction
           * is the whole point: it is offered exactly while the BASE schemes are what
           * is on offer. There DSH's own "follow the system" preference is real and
           * supported — resolving light/dark from the OS is what it does.
           *
           * It is withheld only while some theme is publishing a palette of its OWN,
           * because then a fixed `colorScheme` is what paints. That is a property of
           * the THEME, never of "a skin": MEASURED live, Claude is a skin that only
           * restyles the base schemes and registers no palette, so with Claude active
           * the list is still 浅色 / 深色 / 跟随系统 — and the first version of this
           * function deleted it for Claude as well. Removing it in both cases took a
           * working capability away from every non-palette theme.
           */
          function _offeredThemes(svc) {
            let themes = []
            try {
              themes = (svc && typeof svc.getTheme === 'function')
                ? ((svc.getTheme() || {}).themes || [])
                : []
            } catch (_) { themes = [] }
            if (!Array.isArray(themes)) return { list: [], hasThemePalettes: false }
            const withOwnPalette = themes.filter((th) => {
              const t = th && th.tokens
              return !!t && (Array.isArray(t) ? t.length > 0 : Object.keys(t).length > 0)
            })
            return withOwnPalette.length > 0
              ? { list: withOwnPalette, hasThemePalettes: true }
              : { list: themes, hasThemePalettes: false }
          }

          // Theme toggle — controls global DSH color scheme
          ctx.effect(() => {
            const dispose = registry.registerSwitch({
              id: 'dsh-flash:theme',
              label: L('theme'),
              icon: 'theme',
              type: 'select',
              group: 'appearance',
              order: 20,
              // This switch and the skin select below are ONE unit drawn as ONE
              // row — see `renderInlineCluster`. The cluster string is the unit
              // key (`\0cluster:skin-theme`) and is never printed; the row prints
              // `clusterLabel`. `order` 20 < 25 is what puts the theme dropdown
              // FIRST in that row.
              cluster: 'skin-theme',
              clusterInline: true,
              clusterLabel: () => t('skinTheme'),
              options: () => {
                try {
                  const svc = getThemeService()
                  const labelMap = { light: L('themeLight'), dark: L('themeDark') }
                  // ── only the entries that carry their OWN palette ──────────────
                  // The service hands back the base colour schemes AND every palette a
                  // skin has registered, and they are told apart by `tokens`: MEASURED
                  // with Dream active, `light`/`dark` report `tokens: 0` while all
                  // eight of its palettes (`abyss`, `aurora`, `nebula`, `ember`,
                  // `midnight`, `ivory`, `mist`, `rose`) report `tokens: 33`.
                  //
                  // The token-less pair is not "one more option" while a theme is
                  // publishing palettes: `ctx.theme.overrideTokens()` paints over the
                  // base scheme, so picking 浅色 or 深色 changes nothing on screen — the
                  // reported "Dream 皮肤不支持默认的那三个外观选项".
                  //
                  // That is a property of the THEME, never of "a skin". MEASURED live:
                  // Claude is a skin that restyles the base schemes WITHOUT registering
                  // a palette, so with Claude active this list is unchanged — 浅色 /
                  // 深色 / 跟随系统, exactly as with no skin at all.
                  //
                  // The `system` entry is withheld only in the palette case, and by the
                  // palette's own account: a palette declares a FIXED `colorScheme`, so
                  // "follow the system" has nothing to resolve to there (Dream's own
                  // comment calls a reset to `system` an issue and re-applies "the last
                  // concrete built-in preference" instead). With no palette published —
                  // no skin, or a restyling skin such as Claude — DSH resolves `system`
                  // against the OS, so it is offered.
                  //
                  // The filter itself, and the base-scheme fallback, live in
                  // `_offeredThemes()` — ONE list, because `getValue()` has to answer
                  // from the same one this offers.
                  const offered = _offeredThemes(svc)
                  const opts = offered.list.map((th) => ({ label: labelMap[th.id] || th.id, value: th.id }))
                  if (!offered.hasThemePalettes) opts.push({ label: L('themeSystem'), value: 'system' })
                  return opts
                } catch (_) {
                  return []
                }
              },
              getValue: () => {
                const svc = getThemeService()
                if (svc && typeof svc.getTheme === 'function') {
                  try {
                    const snap = svc.getTheme() || {}
                    // The preference is USUALLY an offered id, but it can also name one
                    // this row does not offer, in TWO ways: `system` while a SKIN is
                    // painting (a DSH-side reset — Dream's own note records a client
                    // reload / agent-preset change doing exactly that), or a base scheme
                    // such as `dark` that a skin has since painted over. Either one would
                    // leave the `<select>` pointing at a BLANK row. So the value is
                    // answered from the SAME list the options come from —
                    // `_offeredThemes()` — and when the stored preference is not in it,
                    // `active.id` (the palette actually painted) is the honest value.
                    const pref = snap.preference
                    const activeId = snap.active && snap.active.id
                    let offered = []
                    let hasThemePalettes = false
                    try {
                      const o = _offeredThemes(svc)
                      offered = o.list.map((th) => (th && th.id))
                      hasThemePalettes = o.hasThemePalettes
                    } catch (_) { offered = [] }
                    // `system` is offered exactly when the base schemes are, so it counts
                    // as a present option there and as an absent one under a skin.
                    if (!hasThemePalettes) offered.push('system')
                    if (typeof pref === 'string' && pref && offered.indexOf(pref) !== -1) return pref
                    // Only an ACTIVE value this row actually offers can drive the
                    // selection. Under a skin whose palette is painted it is common for
                    // `active.id` to be a base scheme such as `light` — that id names no
                    // offered option, so naming it returns exactly the BLANK `<select>`
                    // this ladder exists to avoid. Fall through to a value that is on
                    // offer instead of echoing a name nothing matches.
                    if (typeof activeId === 'string' && activeId && offered.indexOf(activeId) !== -1) return activeId
                    // By here neither the preference nor the active id names an option
                    // this row offers. `pref` was checked at the top (returned when
                    // present); echoing it again now would re-select the SAME un-offered
                    // name and paint a BLANK row. The only honest answer is a value that
                    // IS on offer.
                    return offered.length ? offered[0] : 'dark'
                  } catch (_) { /* fall through to the computed scheme */ }
                }
                try {
                  const cs = getComputedStyle(document.documentElement).colorScheme
                  return cs === 'light' ? 'light' : 'dark'
                } catch (_) { return 'dark' }
              },
              setValue: (v) => {
                const svc = getThemeService()
                const _BH_ID = 'wxj-black-hole'

                // Special handling when switching AWAY from wxj-black-hole:
                // That plugin has a synchronous theme/change listener that
                // reverts to wxj-black-hole if its own settings still say
                // "wxj-black-hole".  We must update those settings first,
                // then retry setTheme until the client-side mirror catches up.
                if (v !== _BH_ID && svc && svc.getTheme().preference === _BH_ID) {
                  // Fire-and-forget: tell the host to set black-hole setting to "off"
                  try {
                    const bhSettings = _remoteSettings(ctx)
                    if (bhSettings && typeof bhSettings.update === 'function') {
                      // A foreign namespace: this plugin has no revision for
                      // it, so `undefined` is passed explicitly to satisfy the
                      // runtime's three-argument check (last write wins).
                      bhSettings.update('wxj-theme-black-hole', { theme: 'off' }, undefined).catch(() => {})
                    }
                  } catch (_) {}

                  // Retry setTheme with short delays until the settings mirror
                  // on the client side has updated and the plugin stops reverting.
                  let attempts = 0
                  const retry = () => {
                    if (attempts++ > 15) return   // give up after ~2.4 s
                    try {
                      svc.setTheme(v)
                      if (svc.getTheme().preference === v) {
                        // Theme stuck — success
                        try { registry.notifyChange() } catch (_) {}
                        return
                      }
                    } catch (_) {}
                    setTimeout(retry, 150)
                  }
                  retry()
                  return
                }

                // Normal path: set theme synchronously
                if (svc) {
                  try { svc.setTheme(v) } catch (_) {}
                }
                try { registry.notifyChange() } catch (_) {}
              },
            })
            return dispose
          }, 'dsh-flash: theme switch')

          // The skin subsystem lives beside createQuickControlRegistry(); this is
          // its only wiring.  Destructured rather than dotted because every one of
          // these is called by name below, and a prefix on ~40 call sites would
          // hide nothing and add nothing.
          const {
            _registerSkinSwitch, _unregisterSkinSwitch, _refreshPluginEntries,
            _scanInstalledSkins, _skinNotControllable, _skinTrace,
            _switchSkinBundle, _applySkin, _skinAllowed,
          } = createSkinSystem(ctx, registry)

          ctx.effect(() => {
            // Register the skin switch unconditionally — the plugin manager
            // (not the market) provides disabled-skin discovery.
            _registerSkinSwitch()
            // Fetch the current plugin state for the dropdown.
            _refreshPluginEntries()
            return () => { _unregisterSkinSwitch() }
          }, 'dsh-flash: skin switch')

          // Language selector — controls global DSH UI language.
          //   In the APPEARANCE group, not System: this row is the one place in
          //   this panel that speaks to what the UI looks like as text, and it
          //   sits beside the theme dropdown it pairs with in every user's head
          //   ("light or dark" / "Chinese or English"). System is left to the
          //   controls that act on process health — the alert cluster.
          //   `order` 15 keeps it immediately above the
          //   theme row (20), so the panel reads: language, then skin/theme,
          //   then the toggles.
          ctx.effect(() => {
            const dispose = registry.registerSwitch({
              id: 'dsh-flash:language',
              label: L('language'),
              icon: 'globe',
              type: 'buttongroup',
              group: 'appearance',
              order: 15,
              options: i18nOptions([['langZh', 'zh'], ['langEn', 'en']]),
              // Both directions go through the i18n proxy, which is itself a
              // read of — and a write to — DSH's `locale` service when that
              // service is in force. Reading the service HERE would give this
              // row its own path to the same state, which is how two surfaces
              // start disagreeing (Critical Rule 7); `t.getLocale()` already
              // answers with the service's active id, and degrades to the
              // browser's language when no locale plugin is composed.
              getValue: () => t.getLocale(),
              // A pure delegation, and nothing else: the service publishes the
              // new snapshot, which notifies the panel through the subscription
              // the panel already holds. No `notifyChange`, no local mirror.
              setValue: (v) => t.setLocale(v),
            })
            return dispose
          }, 'dsh-flash: language switch')

          // Fullscreen toggle — uses the browser Fullscreen API
          ctx.effect(() => {
            const dispose = registry.registerSwitch({
              id: 'dsh-flash:fullscreen',
              label: L('fullscreen'),
              icon: 'expand',
              type: 'toggle',
              group: 'appearance',
              order: 55,
              getValue: () => {
                try { return !!(document.fullscreenElement || document.webkitFullscreenElement) } catch (_) { return false }
              },
              setValue: (v) => {
                try {
                  if (v) {
                    const el = document.documentElement
                    const rq = el.requestFullscreen || el.webkitRequestFullscreen
                    if (rq) rq.call(el)
                  } else {
                    const ex = document.exitFullscreen || document.webkitExitFullscreen
                    if (ex) ex.call(document)
                  }
                } catch (_) {}
              },
            })
            return dispose
          }, 'dsh-flash: fullscreen switch')

          // Session log download button visibility toggle
          const _logBtnKey = 'dsh-flash:hide-session-log-download'
          const _getLogBtnHidden = () => {
            try { return localStorage.getItem(_logBtnKey) === '1' } catch (_) { return false }
          }
          const _setLogBtnHidden = (v) => {
            try { localStorage.setItem(_logBtnKey, v ? '1' : '0') } catch (_) {}
          }
          const _applyLogBtnHidden = (v) => {
            try {
              let tag = document.getElementById('dsh-flash-hide-session-log')
              if (v) {
                if (!tag) {
                  tag = document.createElement('style')
                  tag.id = 'dsh-flash-hide-session-log'
                  document.head.appendChild(tag)
                }
                // DSH v0.1.5+: the session log download is inside a "more actions" (⋯)
                // menu button in the session header; earlier builds rendered a dedicated
                // "Session log" capsule instead.  The class was renamed over time
                // (sessionLogButton -> moreButton) AND carries a CSS-module build HASH
                // that changes on any DSH rebuild: `nL4_yW_` held from 0.0.1-rc.5
                // through 0.1.7-rc.2 and became `_4Nnt6q_` by 0.2.0-rc.2, which killed
                // this switch silently — the injected rule matched nothing while the
                // toggle kept flipping and persisting its state.
                //   Match the stable SUFFIX, never the hash: `[class*="…"]` is a strict
                // SUPERSET of the literal selectors it replaces, so every DSH build in
                // which this switch ever worked still matches.
                //   DSH 0.2.2-rc.3 renamed the button's suffix yet again: the ⋯ trigger
                // is now rendered through the `contextMenu.button` factory slot
                // (ContextMenuButton) with `className: …headerMenuButton`, so it no
                // longer carries `_moreButton`/`_sessionLogButton`.  The suffix list
                // therefore accumulates `_headerMenuButton`; DSH keeps only the current
                // token in each build, so an ever-growing `*=` union stays correct.
                tag.textContent = '[class*="_moreButton"], [class*="_sessionLogButton"], [class*="_headerMenuButton"] { display: none !important; }'
              } else if (tag) {
                tag.remove()
              }
            } catch (_) {}
          }

          // Apply on startup
          _applyLogBtnHidden(_getLogBtnHidden())

          ctx.effect(() => {
            const dispose = registry.registerSwitch({
              id: 'dsh-flash:session-log-download',
              label: L('sessionLogDownload'),
              icon: 'more',
              type: 'toggle',
              group: 'appearance',
              order: 60,
              getValue: () => !_getLogBtnHidden(),
              setValue: (v) => {
                _setLogBtnHidden(!v)
                _applyLogBtnHidden(!v)
              },
            })
            return dispose
          }, 'dsh-flash: session-log-download switch')

          // ── System alerts toggle ────────────────────────────────────
          //    Controls whether the alert registry actively polls for
          //    memory / context / network warnings.  Persists the ON/OFF
          //    choice in localStorage so it survives a page refresh.
          // Canonical key is `dsh-flash:system-alerts` — the same key every
          // companion monitor (dsh-flash-ctx-mon / -mem-mon / -net-mon) reads
          // to gate its own toggle's `visible()` on the master system-alerts
          // state. A one-sided rename in 1.4.0 left the companions reading a
          // key nothing writes, so their rows never stood down after turning
          // 系统告警 off.
          const _alertToggleKey = 'dsh-flash:system-alerts'
          const _getAlertsOn = () => {
            try { return localStorage.getItem(_alertToggleKey) !== '0' } catch (_) { return true }
          }
          const _setAlertsOn = (v) => {
            try { localStorage.setItem(_alertToggleKey, v ? '1' : '0') } catch (_) {}
          }

          ctx.effect(() => {
            const dispose = registry.registerSwitch({
              id: 'dsh-flash:system-alerts',
              label: L('systemAlerts'),
              icon: 'bell',
              type: 'toggle',
              group: 'system',
              cluster: 'system-alerts',
              order: 57,
              getValue: () => _getAlertsOn(),
              setValue: (v) => {
                _setAlertsOn(v)
                if (v) {
                  alertRegistry.start()
                  _initAlertDisplayModes(alertRegistry)
                } else {
                  _destroyAlertDisplayModes()
                  alertRegistry.stop()
                  // Clear all alert data: dismissed set, host provider
                  // accumulated alerts, localStorage keys, and the
                  // host-side alert queue — nothing should linger.
                  alertRegistry.clearAlertData()
                  try {
                    fetch('/plugins/dsh-flash/clear-alerts', { method: 'POST' }).catch(function () {})
                  } catch (_) {}
                }
                // Notify the panel so the switch re-renders
                registry.notifyChange('dsh-flash:system-alerts')
                // Notify all switches whose visible() depends on _getAlertsOn(),
                // so they appear/disappear immediately instead of waiting for the
                // next unrelated render.  Includes both dsh-flash-owned switches
                // and companion toggles (dsh-flash-ctx-mon, dsh-flash-net-mon,
                // dsh-flash-mem-mon).
                const _alertsDependentIds = [
                  'dsh-flash:alert-toast',
                  'dsh-flash-ctx-mon:monitor-context',
                  'dsh-flash-mem-mon:monitor-memory',
                  'dsh-flash-net-mon:monitor-network',
                ]
                _alertsDependentIds.forEach(function (sid) {
                  try { registry.notifyChange(sid) } catch (_) {}
                })
              },
            })
            return dispose
          }, 'dsh-flash: system-alerts switch')

          // Auto-start alert registry if the toggle is ON (default)
          if (_getAlertsOn()) {
            alertRegistry.start()
          }

          // ── Alert display-mode toggles ───────────────────────────────
          //    An independent toggle controlling how alerts are shown: Toast.
          //    Default: Toast ON. Dropdown is always on.
          //
          //    NOTE: the Toast switch is NOT gated on the dock-panel mode any
          //    more. It used to be (`&& !_inDockPanel`), on the theory that the
          //    display modes only matter around the standalone ⚡ — but the Toast
          //    mounts on `document.body` and keeps running in BOTH modes, so
          //    hiding the switch there left the user with a popup they could not
          //    turn off. Only the Dropdown is dock-mode-inert (dock-base's own
          //    render has no badge to drop it from), and it has no switch.
          const _alertDisplayModes = [
            { mode: 'toast', labelKey: 'alertToast', icon: 'toast', order: 61 },
          ]
          _alertDisplayModes.forEach(({ mode, labelKey, icon, order }) => {
            ctx.effect(() => {
              const dispose = registry.registerSwitch({
                id: 'dsh-flash:alert-' + mode,
                label: L(labelKey),
                icon: icon,
                type: 'toggle',
                group: 'system',
                cluster: 'system-alerts',
                order: order,
                // Shown in BOTH modes: the Toast runs in both, so its switch
                // must be reachable in both. See the note above this list.
                visible: () => _getAlertsOn(),
                getValue: () => _getAlertDisplayMode(mode),
                setValue: (v) => {
                  _setAlertDisplayMode(mode, v)
                  if (v) {
                    _startAlertDisplayMode(mode)
                  } else {
                    _stopAlertDisplayMode(mode)
                  }
                  registry.notifyChange('dsh-flash:alert-' + mode)
                },
              })
              return dispose
            }, 'dsh-flash: alert-' + mode + ' switch')
          })

          // ── Active-alerts list ──────────────────────────────────────────
          //    A read-only action row inside the system-alerts cluster: opens
          //    the current-alerts overlay (same modal chrome as the detail
          //    view). The registry is the same queue the toast/dropdown read,
          //    so "no active alerts" genuinely means both surfaces agree.
          //    Like the "edit patch document" button, `hideLabel` drops the
          //    title column and the button's own wording names it instead,
          //    which also stretches the button to full width.
          ctx.effect(() => {
            const dispose = registry.registerSwitch({
              id: 'dsh-flash:alert-list',
              label: L('alertListTitle'),
              icon: 'list',
              type: 'action',
              group: 'system',
              cluster: 'system-alerts',
              hideLabel: true,
              actionLabel: () => t('alertListTitle'),
              // Listed in BOTH modes: the action works from the workbench panel
              // and the standalone panel alike.
              visible: () => _getAlertsOn(),
              run: () => {
                // `_showAlertList` lives in a different closure scope than
                // this factory-level `ctx`, so hand it the quick-control
                // registry explicitly (see `_companionStatus` for the same
                // `ctx.get` pattern). The registry may be absent in workbench
                // mode, in which case close-on-blur is simply left untouched.
                _showAlertList(alertRegistry, ctx.get && ctx.get('quickControl'))
              },
            })
            return dispose
          }, 'dsh-flash: alert-list switch')

          // ── Per-monitor threshold/polling sliders live in each monitor's own
          //    config popup, owned by its companion plugin (dsh-flash-ctx-mon /
          //    -mem-mon / -net-mon).  dsh-flash owns no monitor config modal,
          //    and the host alert queue's capacity/retention were once sliders
          //    here but are now fixed constants — so the system-alerts cluster
          //    holds only the master toggle, its display modes, the active-alerts
          //    list action and the companion monitor toggles.

          // ── Missing companion plugins ─────────────────────────────────────
          // Since 2.0.0 the monitors and the proxy controls are separate packages, and
          // upgrading does NOT bring them along: the panel simply has no such rows, and
          // nothing said so. This names what is absent and hands over the one command.
          //
          // READ-ONLY by design — it installs nothing, writes no profile, and makes no
          // request beyond DSH's own host route. A switch that could install a package is a
          // supply-chain-shaped feature; DSH's own Plugins page is the install surface, and
          // this only points at it.
          //
          // A companion counts as present when a switch with its prefix is REGISTERED — not
          // when its package appears in the profile. "installed but off" and "failed during
          // apply()" are different problems from "not installed", and they get different
          // words. See `_companionRunning` and `_fetchCompanionProfile`.
          var _companionReport = { missing: [], unknown: [], at: 0 }
          /** Transient action label after a copy press; cleared by a timer. */
          var _companionCopyState = ''

          function _companionStatus() {
            var qc = ctx.get && ctx.get('quickControl')
            var profile = _companionProfile
            var known = !!(profile && Array.isArray(profile.installed))
            var rows = { missing: [], idle: [], unknown: [] }
            _COMPANIONS.forEach(function (c) {
              var running = _companionRunning(qc, c.prefix)
              if (running === true) return
              var row = { pkg: c.pkg, label: t(c.label) }
              if (running === null || !known) rows.unknown.push(row)
              else if (profile.installed.indexOf(c.pkg) !== -1) rows.idle.push(row)
              else rows.missing.push(row)
            })
            // The workbench adapter (`dock-flash`) is a DIFFERENT kind of companion,
            // so it is not in `_COMPANIONS`: it owns no switch prefix to probe, and
            // it is only *missing* when a workbench (dock-base) is actually present.
            // "Installed but silent" means the panel was never claimed; "absent"
            // means the adapter was never installed — both are the AGENTS.md
            // empty-UI failure mode. Only the *absent* case is reported (as the
            // install command does); an installed-but-silent adapter is silenced
            // the same way an installed-but-silent monitor is (see _companionLines).
            var wantsAdapter = known && profile.installed.indexOf('dock-base') !== -1
            if (wantsAdapter && !_adapterRunning()) {
              var arow = { pkg: 'dock-flash', label: t('companionsAdapterLabel') }
              if (profile.installed.indexOf('dock-flash') !== -1) rows.idle.push(arow)
              else rows.missing.push(arow)
            }
            return rows
          }

          /** Whether the `dock-flash` adapter actually integrated the panel.
           *  The adapter claims the `dshFlashPanel` service on apply(); a live
           *  claim is the adapter running, exactly the way a switch prefix means
           *  a monitor running. Guarded per Critical Rule 13. */
          function _adapterRunning() {
            try {
              return !!(panelService && typeof panelService.host.isClaimed === 'function' &&
                        panelService.host.isClaimed())
            } catch (_) { return false }
          }

          /** The profile NAME the CLI wants, from the route's resolved directory
           *  (`…/profiles/web` → `web`). Null when either is unknown. */
          function _companionProfileName() {
            var dir = _companionProfile && _companionProfile.dir
            if (!dir || typeof dir !== 'string') return null
            var parts = dir.replace(/[\\/]+$/, '').split(/[\\/]/)
            return parts[parts.length - 1] || null
          }

          /** True only on DSH Desktop. `desktop` is a RESERVED profile that a
           *  normal `dsh` refuses; its directory is the ONLY signal the browser
           *  half has for "this is the desktop shell", and it is the same signal
           *  `_companionInstallCommand` already trusts (reserved name → no CLI).
           *  The 主机端日志 entry point exists only because desktop hides the host
           *  console, so it must not render anywhere else — and once the async
           *  profile reply flips this, the caller must notifyChange its rows. */
          function _desktopShell() {
            return _companionProfileName() === 'desktop'
          }

          /** The install command for the genuinely missing ones, or '' when there is
           *  nothing to install — or when it must not be printed. `desktop` is a RESERVED
           *  profile that a normal `dsh` refuses ("managed exclusively by the Electron
           *  application"), so that case gets the Plugins-page wording instead. */
          function _companionInstallCommand() {
            var pkgs = _companionReport.missing.map(function (r) { return r.pkg })
            if (pkgs.length === 0) return ''
            var name = _companionProfileName()
            if (name === 'desktop') return ''
            return 'dsh plugin --profile ' + (name || '<profile>') + ' add ' + pkgs.join(' ')
          }

          function _companionLines() {
            var rows = _companionStatus()
            _companionReport = {
              missing: rows.missing, unknown: rows.unknown, at: Date.now(),
            }
            var out = []
            var push = function (list, stateKey) {
              list.forEach(function (r) {
                out.push(r.pkg + '  ' + r.label + ' — ' + t(stateKey))
              })
            }
            // An installed-but-silent companion is NOT reported at all: it is not missing
            // (nothing to install) and, per the user's choice, is no longer nagged about
            // being "installed but not running". Only genuinely-not-installed (missing) and
            // genuinely-unknowable (unknown) rows are shown.
            push(rows.missing, 'companionsStateMissing')
            push(rows.unknown, 'companionsStateUnknown')
            if (rows.missing.length > 0) {
              out.push('')
              var cmd = _companionInstallCommand()
              if (cmd) {
                out.push(t('companionsInstallHint'))
                out.push(cmd)
              } else {
                out.push(t('companionsDesktopHint'))
              }
            }
            if (rows.unknown.length > 0) out.push(t('companionsUnknownHint'))
            return out
          }

          function _companionsPending() {
            var r = _companionReport
            return (r.missing.length + r.unknown.length) > 0
          }

          ctx.effect(function () {
            var dispose = registry.registerSwitch({
              id: 'dsh-flash:companions-missing',
              label: L('companionsMissingLabel'),
              icon: 'message',
              type: 'log',
              group: 'system',
              order: 90,
              hideWhenEmpty: true,
              // The ✕ is "stop telling me", not "clear the lines": this block is not a log, it is
              // a nag, and a user who has decided not to install the monitors is entitled to make
              // it stop. It routes to the SAME hidden-set state the ◉ mode writes (see
              // `_dismissCompanionHint`), so the tooltip can honestly name the way back.
              onClear: function () { _dismissCompanionHint(registry) },
              clearTitle: L('companionsDontShow'),
              // Recomputed on every render, so it is right once every plugin has applied —
              // and it disappears by itself the moment the last companion registers.
              getLines: _companionLines,
              getMeta: function () {
                var r = _companionReport
                var n = r.missing.length + r.unknown.length
                return n > 0 ? t('companionsMeta').replace('{n}', String(n)) : ''
              },
            })
            // The profile list is a second, asynchronous fact: until it lands, a companion
            // is reported as UNKNOWN rather than as missing, and this is what re-renders
            // the panel when it does.
            _fetchCompanionProfile().then(function () {
              try { registry.notifyChange('dsh-flash:companions-missing') } catch (_) {}
            })
            return dispose
          }, 'dsh-flash: companions-missing log')

          ctx.effect(function () {
            var dispose = registry.registerSwitch({
              id: 'dsh-flash:companions-copy',
              label: L('companionsCopyAction'),
              icon: 'doc',
              type: 'action',
              group: 'system',
              order: 91,
              hideLabel: true,
              visible: function () {
                return _companionsPending() && !!_companionInstallCommand()
              },
              actionLabel: function () {
                return _companionCopyState || t('companionsCopyAction')
              },
              run: function () {
                var cmd = _companionInstallCommand()
                if (!cmd) return
                var ok = function () {
                  _companionCopyState = t('companionsCopied')
                  try { registry.notifyChange('dsh-flash:companions-copy') } catch (_) {}
                  setTimeout(function () {
                    _companionCopyState = ''
                    try { registry.notifyChange('dsh-flash:companions-copy') } catch (_) {}
                  }, 2000)
                }
                try {
                  navigator.clipboard.writeText(cmd).then(ok, function () {
                    _companionCopyState = t('companionsCopyFailed')
                    try { registry.notifyChange('dsh-flash:companions-copy') } catch (_) {}
                  })
                } catch (_) {
                  _companionCopyState = t('companionsCopyFailed')
                  try { registry.notifyChange('dsh-flash:companions-copy') } catch (_) {}
                }
              },
            })
            return dispose
          }, 'dsh-flash: companions-copy action')

          // ── Host-side logs ───────────────────────────────────────────────
          // On DSH Desktop there is no visible host console, so this plugin's
          // host half may report (patch writes, preference migration) lines the
          // user can never see. This switch reads the host's in-memory log
          // buffer back through GET /plugins/dsh-flash/host-logs and renders it
          // as a `log` block — the desktop user's only read surface for its host
          // logs. It is a VIEW, not an event: the host buffer is non-draining, so
          // we REFRESH from the route on a slow timer rather than consume (unread
          // host alerts are exactly the draining case, and this is the opposite).
          // The block is ALWAYS rendered (no hideWhenEmpty) so the entry point
          // never disappears — an empty buffer draws the localized emptyText
          // placeholder instead, and the ✕ only appears once there are lines.
          // The ✕ routes to the clear route below. Every remote call is guarded
          // per Critical Rule 13 — it may throw or resolve non-Promise.
          var _hostLogUrl = '/plugins/dsh-flash/host-logs'
          var _hostLogClearUrl = '/plugins/dsh-flash/clear-host-logs'
          var _hostLogEntries = []
          var _hostLogTimer = null
          var _hostLogBusy = false
          var _hostLogId = 'dsh-flash:host-logs'
          // View-side level filter for the log block ('all' | 'error' | 'warn'
          // | 'info' | 'debug'). Pure client state — it never touches the host
          // buffer, only what the panel paints.
          var _hostLogLevelFilter = 'all'
          var _hostLogLevelId = 'dsh-flash:host-log-level'

          // True when the entry matches the active level filter. 'all' passes
          // everything; a non-'all' value must equal the record's level.
          function _hostLogLevelPass(entry) {
            return _hostLogLevelFilter === 'all' ||
              (entry && entry.level === _hostLogLevelFilter)
          }

          function _hostLogLine(entry) {
            var at = entry && entry.ts ? new Date(entry.ts) : new Date()
            var pad = function (n) { return (n < 10 ? '0' : '') + n }
            var stamp = at.getFullYear() + '-' + pad(at.getMonth() + 1) + '-' + pad(at.getDate()) +
              ' ' + pad(at.getHours()) + ':' + pad(at.getMinutes()) + ':' + pad(at.getSeconds())
            var sev = entry && entry.level === 'error' ? '✖ '
              : (entry && entry.level === 'warn' ? '⚠ ' : '')
            // Every record names the logger scope that emitted it (the plugin's
            // own path defaults to 'dsh-flash'); show it so host-wide lines from
            // other plugins are traceable.
            var name = (entry && entry.name) ? '[' + entry.name + '] ' : ''
            return sev + '[' + stamp + '] ' + name + (entry ? entry.text : '')
          }

          function _refreshHostLogs() {
            if (_hostLogBusy) return
            _hostLogBusy = true
            var settle = function () { _hostLogBusy = false }
            try {
              Promise.resolve(fetch(_hostLogUrl, { method: 'GET', cache: 'no-store' }))
                .then(function (r) { return r.json() })
                .then(function (data) {
                  _hostLogEntries = (data && Array.isArray(data.logs)) ? data.logs : []
                  try { registry.notifyChange(_hostLogId) } catch (_) {}
                })
                .catch(function () {})
                .then(settle)
            } catch (_) { settle() }
          }

          function _clearHostLogs() {
            // Clear IN ORDER: tell the host to drop its buffer, and only once it
            // has answered, blank the local view and re-read it back. A GET fired
            // before the clear lands would repopulate with the pre-clear snapshot,
            // which is exactly the "✕ does nothing" bug the old fire-and-forget
            // version hit. The busy flag is held so a racing timer refresh cannot
            // paint a stale frame in between.
            _hostLogBusy = true
            var done = function () { _hostLogBusy = false }
            try {
              Promise.resolve(fetch(_hostLogClearUrl, { method: 'POST' }))
                .then(function () {
                  _hostLogEntries = []
                  try { registry.notifyChange(_hostLogId) } catch (_) {}
                  return fetch(_hostLogUrl, { method: 'GET', cache: 'no-store' })
                })
                .then(function (r) { return r.json() })
                .then(function (data) {
                  _hostLogEntries = (data && Array.isArray(data.logs)) ? data.logs : []
                  try { registry.notifyChange(_hostLogId) } catch (_) {}
                })
                .catch(function () {})
                .then(done)
            } catch (_) { done() }
          }

          ctx.effect(function () {
            var dispose = registry.registerSwitch({
              id: _hostLogId,
              label: L('hostLogsLabel'),
              icon: 'log',
              type: 'log',
              group: 'system',
              order: 88,
              getMeta: function () {
                if (_hostLogEntries.length === 0) return t('hostLogsEmptyMeta')
                return _hostLogEntries.length + ' · ' + t('hostLogsCountMeta')
              },
              emptyText: function () { return t('hostLogsEmpty') },
              onClear: _clearHostLogs,
              clearTitle: L('hostLogsClear'),
              // Desktop-only: this block exists because desktop hides the host
              // console, so it must not draw (or poll) anywhere else.
              visible: _desktopShell,
              getLines: function () {
                return _hostLogEntries.filter(_hostLogLevelPass).map(_hostLogLine)
              },
            })
            var disposeLevel = registry.registerSwitch({
              id: _hostLogLevelId,
              label: L('hostLogLevelLabel'),
              icon: 'queue',
              type: 'select',
              group: 'system',
              order: 87,
              // Desktop-only, matching the log block it filters.
              visible: _desktopShell,
              options: ['all', 'error', 'warn', 'info', 'debug'].map(function (lv) {
                return {
                  label: t('hostLogLevel' + (lv.charAt(0).toUpperCase() + lv.slice(1))),
                  value: lv,
                }
              }),
              getValue: function () { return _hostLogLevelFilter },
              setValue: function (v) {
                _hostLogLevelFilter = (v === undefined || v === null) ? 'all' : String(v)
                // The select's own row repaints itself; the LOG block is the
                // dependent reader, so nudge it (Critical Rule 7: this is a
                // proactive repaint of a different switch, not a duplicate
                // changelog for this one).
                try { registry.notifyChange(_hostLogId) } catch (_) {}
              },
            })

            // Fetch once now in case the host already has logs, then keep the
            // view fresh on a slow timer while the switch is registered. Only
            // arm on DSH Desktop — on web the rows are hidden by `visible`, so
            // polling would be a pointless round trip to the host route.
            function armHostLogs() {
              if (_desktopShell() && !_hostLogTimer) {
                _refreshHostLogs()
                _hostLogTimer = setInterval(_refreshHostLogs, 10000)
              }
            }
            function disarmHostLogs() {
              if (_hostLogTimer) {
                clearInterval(_hostLogTimer)
                _hostLogTimer = null
              }
            }
            armHostLogs()
            // The profile is a second, asynchronous fact: until it resolves we
            // do not know whether this is the desktop shell. When it lands,
            // arm/disarm accordingly and repaint so the rows appear (desktop) or
            // vanish (web) — a `visible`-driven switch must notifyChange on the
            // condition flip, or it flips only on the next unrelated render.
            _fetchCompanionProfile().then(function () {
              armHostLogs()
              try { registry.notifyChange(_hostLogId) } catch (_) {}
              try { registry.notifyChange(_hostLogLevelId) } catch (_) {}
            })
            return function () {
              disarmHostLogs()
              dispose()
              disposeLevel()
            }
          }, 'dsh-flash: host-logs log switch')

          // ── Patch document editor ─────────────────────────────────────────
          //    A full-screen editor for the current boot profile's
          //    cordis.patch.yml. Saving runs validation on the HOST: a real
          //    YAML parse plus structural checks (including orphan-config
          //    detection) in `validatePatchText`. In the returned validation,
          //    `errors` block the write (the host refuses to persist),
          //    `warnings` — including notes that a referenced plugin is not
          //    installed and will be silently skipped — only warn.
          var PATCH_ROUTE = '/plugins/dsh-flash/patch-document'
          // The host's side-effect-free structural "validate preview" route: it
          // runs `validatePatchText` over the supplied text and returns the
          // per-item `errors`/`warnings` arrays without writing anything. The
          // save path calls it before POSTing.
          var VALIDATE_ROUTE = '/plugins/dsh-flash/validate-patch'
          var _patchOpen = false
          // In-flight lock for the "edit patch document" open: `_patchOpen` only
          // flips true AFTER the async fetch resolves, so while the open is slow
          // it still reads false and a duplicate click on the button starts a
          // SECOND concurrent fetch + close-on-blur/notifyChange round-trip.
          // Piling those up on a slow open is what locked the quick panel. This
          // flag is set before the fetch and cleared the moment it resolves, and
          // the button shows "opening…" while it is up.
          var _patchOpening = false
          // One React root, reused across opens. React 18 refuses a SECOND
          // createRoot() on the same container (it silently renders nothing),
          // so a fresh root per open made the editor mount exactly once. Keep a
          // single root and show/hide it with render()/render(null) instead.
          var _patchRoot = null
          // The DOM node `_patchRoot` is currently bound to. Closing the quick
          // panel never fires the editor's own onClose, so `_patchOpen`/`_patchRoot`
          // outlive the panel. A re-opened panel renders a FRESH mount node, so
          // this records whether the stored root is still live. `_patchMountNode`
          // is null whenever `_patchOpen` is false except as a stale residue
          // during an in-flight fetch, which `_openPatchEditor` clears below.
          var _patchMountNode = null
          // While the patch editor is open we temporarily turn the quick-control
          // "close on blur" setting OFF, so clicking outside the panel does not
          // pull the whole editor away with it. This records the previous value
          // so the user's setting is restored when the editor closes.
          var _patchPrevCloseOnBlur = null
          // Pacing for the step-by-step validation reveal: how long each newly
          // revealed checklist item stays in its checking state before the next
          // one appears.
          var _CHECK_MS = 220

          // Fetch the current patch document. Error-tolerant like the companion
          // profile fetch: any transport failure resolves to null so the editor
          // can still open (its save will surface the host's own error). When a
          // specific patch file is given, ask the host for that one so the
          // editor can switch among the resolvable patch documents.
          function _fetchPatchDocument(path) {
            var url = PATCH_ROUTE
            if (path) {
              url += (url.indexOf('?') === -1 ? '?' : '&') + 'path=' + encodeURIComponent(path)
            }
            return fetch(url, { method: 'GET' }).then(
              function (r) { return r && r.ok ? r.json() : null },
              function () { return null }
            )
          }

          // Normalize one validation item to {line, level, message}. The host
          // returns errors/warnings as plain strings; render them verbatim.
          function _patchItem(item, level) {
            if (item == null) return { line: 0, level: level, message: '' }
            if (typeof item === 'string') return { line: 0, level: level, message: item }
            var line = typeof item.line === 'number' ? item.line : 0
            var message = item.message != null ? String(item.message) : JSON.stringify(item)
            return { line: line, level: level, message: message }
          }

          // The ordered rule table for the save checklist. Each rule matches the
          // HOST validation messages it is responsible for; a message is bucketed
          // to the FIRST rule whose discriminator matches (order matters — the
          // generic "unknown field" / id / type rules must come after the
          // document-structure and duplicate-id rules). Every rule is always
          // emitted as a step, so an all-pass document shows the complete set of
          // rules each with a ✓ verdict, exactly the progressive per-rule
          // checklist the user asked for.
          var _PATCH_RULES = [
            { key: 'yaml',            match: /^yaml parse error/i },
            { key: 'nonEmpty',        match: /the patch document is empty/i },
            { key: 'topList',         match: /must be a top-level list/i },
            { key: 'dupId',           match: /^duplicate entry id/i },
            { key: 'disabledBool',    match: /must be true or false/i },
            { key: 'hasEntries',      match: /has no entries/i },
            { key: 'entriesMapped',   match: /not a mapping|empty list item/i },
            { key: 'idString',        match: /missing a string `id`/i },
            { key: 'nameString',      match: /`name` should be a string/i },
            { key: 'knownFields',     match: /unknown field/i },
            { key: 'orphan',          match: /is not installed/i },
          ]

          // i18n key for a rule entry, e.g. 'patchDocRuleYaml'. Called at build
          // time inside the component, so `t` is in scope there.
          function _patchRuleKey(key) {
            return 'patchDocRule' + key.charAt(0).toUpperCase() + key.slice(1)
          }

          // Build the ordered checklist of validation rules for a save. Every host
          // message is bucketed (in order) to the first rule it matches; ONE step
          // is emitted per rule, always — its verdict is 'error' if any bucketed
          // message is an error, 'warn' if only warnings, else 'ok'. Host messages
          // are preserved verbatim (joined by '; ') so each rule names the exact
          // config items it flags.
          function _buildSteps(text, errors, warnings) {
            var steps = []
            var buckets = {}
            for (var bi = 0; bi < _PATCH_RULES.length; bi++) {
              buckets[_PATCH_RULES[bi].key] = []
            }
            function bucket(list, level) {
              for (var i = 0; i < (list || []).length; i++) {
                var msg = String(list[i] && list[i].message || '')
                var assigned = false
                for (var ii = 0; ii < _PATCH_RULES.length; ii++) {
                  if (_PATCH_RULES[ii].match.test(msg)) {
                    buckets[_PATCH_RULES[ii].key].push({ level: level, message: msg })
                    assigned = true
                    break
                  }
                }
                // A message matching no known rule is still shown, as an advisory
                // line under the last step rather than silently dropped.
                if (!assigned) buckets[_PATCH_RULES[_PATCH_RULES.length - 1].key].push({ level: level, message: msg })
              }
            }
            bucket(errors, 'error')
            bucket(warnings, 'warn')
            // One step per rule, always present so the full rule set is visible.
            for (var s = 0; s < _PATCH_RULES.length; s++) {
              var r = _PATCH_RULES[s]
              var hit = buckets[r.key]
              var hasErr = hit.some(function (h) { return h.level === 'error' })
              var hasWarn = hit.some(function (h) { return h.level === 'warn' })
              steps.push({
                label: t(_patchRuleKey(r.key)),
                state: hasErr ? 'error' : (hasWarn ? 'warn' : 'ok'),
                message: hit.length ? hit.map(function (h) { return h.message }).join('; ') : '',
              })
            }
            return steps
          }

          // Very small YAML token highlighter (cosmetic only). Escapes the raw
          // text and wraps keys / strings / scalars / comments in coloured
          // spans. White-space is preserved because the <pre> owns the layout.
          function _highlightPatchSingle(line) {
            var C = 'var(--dsw-alias-label-secondary, #6a737d)'
            var KP = 'var(--dsw-alias-state-info-primary, #4176e6)'
            var VL = 'var(--dsw-alias-label-primary, #1f2226)'
            var BO = 'var(--dsw-alias-state-warn-label, #dd8629)'
            function esc(s) {
              return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            }
            // A trailing # comment is dimmed; a # inside a quoted string is a
            // cosmetic edge case we accept rather than add a real parser here.
            var hash = line.indexOf('#')
            var code = hash >= 0 ? line.slice(0, hash) : line
            var comment = hash >= 0 ? line.slice(hash) : ''
            var html = ''
            var re = /(- )|((?:^|[^ ])[^:]*?)(?=:)|(:)|('(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*")|(\btrue\b|\bfalse\b|\bnull\b)/g
            var last = 0
            var m
            while ((m = re.exec(code)) !== null) {
              html += esc(code.slice(last, m.index))
              if (m[1]) html += '<span style="color:' + C + '">' + esc(m[1]) + '</span>'
              else if (m[2]) html += '<span style="color:' + KP + '">' + esc(m[2]) + '</span>'
              else if (m[3]) html += '<span style="color:' + C + '">' + esc(m[3]) + '</span>'
              else if (m[4]) html += '<span style="color:' + VL + '">' + esc(m[4]) + '</span>'
              else if (m[5]) html += '<span style="color:' + BO + '">' + esc(m[5]) + '</span>'
              last = m.index + m[0].length
            }
            html += esc(code.slice(last))
            if (comment) html += '<span style="color:' + C + ';font-style:italic">' + esc(comment) + '</span>'
            return html
          }

          // Produce the single folded view shared by every patch-body layer:
          // hidden body rows (start+1 .. start+count-1 of each folded block)
          // compacted away, so the scrollable height DOES shrink with the fold.
          // Built as plain text so BOTH the highlight layer and the real
          // textarea consume the SAME string and the native scrollbar's range
          // tracks the visible content, not the raw document. The saved YAML
          // bytes never change — the textarea only ever edits the raw `text`
          // state, and a folded body is read-only (entering edit resets fold).
          function _patchDisplayText(text, folded) {
            var arr = String(text || '').split('\n')
            var hide = _patchHiddenSet(_patchBlocks(text), folded, arr.length)
            var out = []
            for (var i = 0; i < arr.length; i++) if (!hide[i]) out.push(arr[i])
            var display = out.join('\n')
            // Mirror the phantom trailing row the textarea adds (see below).
            if (/\n$/.test(String(text || ''))) display += '\n'
            return display
          }

          function _patchBodyHTML(text, folded) {
            // The shared folded view — hidden rows already compacted away, so
            // the highlight layer's height matches the (folded) textarea and
            // cards exactly and every row here is real content; nothing to
            // skip. The `- id:` title row of each folded block is kept and
            // becomes the fold summary the user clicks to expand again.
            var arr = String(_patchDisplayText(text, folded) || '').split('\n')
            var out = []
            for (var i = 0; i < arr.length; i++) {
              var l = arr[i]
              // Fold summary lines (keep them dim markers, not editable content)
              if (/^\s*…/.test(l) || /more$/.test(l)) {
                out.push('<span style="color:var(--dsw-alias-label-secondary, #6a737d)">' +
                  // escape manually
                  String(l).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') + '</span>')
              } else {
                out.push(_highlightPatchSingle(l))
              }
            }
            var html = out.join('\n')
            // The <textarea> renders an extra trailing blank line when the
            // value ends in a newline, so its scrollTop range is ~one line
            // taller than the <pre>'s. Without mirroring that phantom line
            // into the highlight layer the two scroll out of sync at the
            // bottom: the last real line is drawn one row below where it is
            // selectable (the highlight no longer matches the text). Append a
            // matching trailing newline so both layers scroll in lockstep.
            if (/\n$/.test(_patchDisplayText(text, folded))) html += '\n'
            return html
          }

          // The per-plugin card overlay reuses the exact font metrics of the
          // highlight/text layers below (patchPre/patchTextarea share these
          // values), so a card's top can be computed in whole line units
          // instead of measured per render.
          var PATCH_LINE_H = 12 * 1.55 // fontSize * lineHeight
          var PATCH_PAD_TOP = 12
          var PATCH_PAD_LEFT = 14

          // Split a patch document into plugin blocks. A block begins at a line
          // whose first non-space character is '-' immediately followed by
          // whitespace and the "id:" key (i.e. a top-level array item). Any
          // line that does not start that way — header comments, blank lines,
          // in-block comments — belongs to the current block, which mirrors how
          // the body highlight and textarea treat the region anyway. Returns a
          // fresh array each call so it can swap with a living fold state.
          function _patchBlocks(text) {
            var lines = String(text || '').split('\n')
            var blocks = []
            var cur = null
            for (var i = 0; i < lines.length; i++) {
              // A fold block starts only at a TOP-LEVEL array item: a `- id:`
              // line at column 0. Nested patch layers (items indented under
              // `- insert:` / `- foot:` etc.) — even their own `- id:` rows —
              // belong to the enclosing block and are collapsed together with
              // it, so they never receive their own fold switch. The switch
              // glyph only ever sits at the column-0 `-`, so col is always 0.
              if (/^-\s+id:/.test(lines[i])) {
                // Capture the entry id (the FIRST top-level `- id:` line is the
                // row's own id; nested layers' ids belong to the enclosing block
                // and are not parsed here) so the card can tell at a glance
                // whether this row names a SKIN plugin.
                var idm = /^-\s+id:\s*(["']?)(.*?)\1\s*$/.exec(lines[i])
                cur = { start: i, col: 0, count: 1, id: idm ? idm[2] : '' }
                blocks.push(cur)
              } else if (cur) {
                // Header comments, blank lines and in-block lines all belong to
                // the current block, mirroring how the body highlight treats the
                // region anyway. Lines before the first `- id:` (the patch
                // header comment) never enter a block.
                cur.count++
              }
            }
            // A plugin block's trailing blank row(s) are SEPARATION between
            // plugins, not part of the block's body. Trim consecutive blank rows
            // off the tail of every block (title row start .. last non-blank) so
            // a folded card never swallows the blank line that separates it from
            // the next plugin — and so format can re-add exactly one separator.
            // A block whose body is nothing but blank rows collapses to count 1
            // (its title only) and simply cannot fold, which is what its empty
            // body deserves.
            for (var t = 0; t < blocks.length; t++) {
              var tb = blocks[t]
              var te = Math.min(tb.start + tb.count - 1, lines.length - 1)
              while (te > tb.start && lines[te] === '') te--
              tb.count = te - tb.start + 1
            }
            // Mark each block's `disabled:` status so the card overlay can set
            // apart a plugin that is not part of the active profile, and flag
            // rows whose entry names a SKIN plugin so they carry the 🎨 marker.
            for (var j = 0; j < blocks.length; j++) {
              blocks[j].disabled = _blockDisabled(lines, blocks[j].start, blocks[j].count)
              blocks[j].config = _blockHasConfig(lines, blocks[j].start, blocks[j].count)
              blocks[j].skin = !!blocks[j].id && _skinAllowed(blocks[j].id)
              blocks[j].official = _blockOfficial(lines, blocks[j].start, blocks[j].count)
            }
            return blocks
          }

          // Does a block's own `disabled:` key hold a TRUTHY value? A patch
          // row's `disabled` is a direct child of the `- id:` item (indented
          // by two spaces). It accepts a boolean, null or a `!!js` expression;
          // the plugin is /not/ enabled whenever it is truthy. `disabled:`
          // alone (null) and `disabled: false` leave the plugin enabled.
          function _blockDisabled(lines, start, count) {
            var end = Math.min(start + count, lines.length)
            for (var i = start; i < end; i++) {
              var m = /^ {2}disabled\s*:\s*(.*)$/.exec(lines[i])
              if (!m) continue
              var v = String(m[1]).trim()
              if (!v || v === 'false' || v === 'null' || v === '~') continue
              return true
            }
            return false
          }

          // Does a block's item carry a `config:` key at all? A top-level
          // `- id:` item in a patch row may add an optional `config:` mapping
          // that overrides the plugin's defaults — only the parts a user
          // actually changed appear here, so its mere presence means this
          // plugin is pinned to a non-default configuration. The card overlay
          // shows a `≠` marker on such a row to flag it at a glance.
          function _blockHasConfig(lines, start, count) {
            var end = Math.min(start + count, lines.length)
            for (var i = start; i < end; i++) {
              if (/^ {2}config\s*:/.test(lines[i])) return true
            }
            return false
          }

          // Is the plugin named by a block's `name:` an OFFICIAL one, i.e. does
          // its package name carry the `@deepseek-ai/` scope? A patch row may
          // optionally pin `name: <pkg>` (the package/specifier this entry
          // resolves, distinct from the entry `id`); a row with no `name:`
          // field — or one whose value lacks the official scope — is not
          // flagged. The value may be quoted; an optional surrounding quote
          // pair is stripped before the prefix test. The card overlay shows a
          // ◆ marker on such a row to set the official plugins apart at a glance.
          function _blockOfficial(lines, start, count) {
            var end = Math.min(start + count, lines.length)
            for (var i = start; i < end; i++) {
              var m = /^ {2}name\s*:\s*(.*)$/.exec(lines[i])
              if (!m) continue
              var v = String(m[1]).trim()
              if ((v[0] === '"' && v[v.length - 1] === '"') ||
                  (v[0] === "'" && v[v.length - 1] === "'")) v = v.slice(1, -1)
              return v.indexOf('@deepseek-ai/') === 0
            }
            return false
          }

          // Build the "everything collapsed" fold state for a document: a Set
          // (object) keyed by every foldable block index (count > 1). Used as
          // the initial state on open and on every file switch, so a patch
          // document starts fully collapsed — the user expands an individual
          // block, or enters edit (which resets to {}, exposing the FULL text
          // for cursor/edit/save). A count === 1 block cannot fold, so it is
          // never keyed.
          function _patchAllFolded(text) {
            var blocks = _patchBlocks(text)
            var set = {}
            for (var i = 0; i < blocks.length; i++) {
              if (blocks[i].count > 1) set[i] = true
            }
            return set
          }

          // The id of the plugin named by a block's `- id:` title line (its
          // `start` row). Accepts an optional surrounding quote pair. Fallback
          // to '' when the line is missing or cannot be parsed — a nameless
          // block still sorts deterministically and is never dropped by format.
          function _blockId(lines, start) {
            var m = /^-\s+id:\s*['"]?([^'"]*?)['"]?\s*$/.exec(lines[start] || '')
            return m ? m[1] : ''
          }

          // Is a block an EMPTY-ENABLED stub, i.e. carries only `- id:` plus a
          // lone `disabled: false`? Blank lines and `#` comments count as
          // nothing. Any other field — a `config:` pin, a nested patch layer
          // (even a `  - id:` row), a non-`false` `disabled:` value, an unknown
          // key — makes the block non-trivial and keeps it. The block title row
          // (start) is skipped; a block with no body rows at all (count 1) is
          // not a stub and is returned false, so an empty `- id:` alone is kept.
          function _blockOnlyDisabledFalse(lines, start, count) {
            var end = Math.min(start + count, lines.length)
            var saw = false
            for (var i = start + 1; i < end; i++) {
              var ln = lines[i]
              if (ln.trim() === '') continue
              if (/^\s*#/.test(ln)) continue
              if (/^ {2}disabled\s*:\s*false\s*$/.test(ln)) { saw = true; continue }
              return false
            }
            return saw
          }

          // Format a patch document: drop every block that is an empty-enabled
          // stub (only `disabled: false`) and order the surviving blocks by id
          // (locale-insensitive ascending). The header rows before the first
          // block — the patch header comment — are preserved untouched, as is
          // every block's own body. The document's own trailing newline(s) stay
          // at the end of the output (they belong to the file, never to a block
          // that might sort into the middle). The result is written back through
          // setText, so the change lands in the editor and must still be saved.
          function _patchFormat(text) {
            var lines = String(text || '').split('\n')
            // Slice off any trailing empty line(s) produced by a document that
            // ends with a newline, and re-append them after reformatting. Only
            // do this when the split actually saw line breaks: split('') on an
            // empty string yields [''] with no newline and must stay empty.
            var tail = 0
            if (lines.length > 1) {
              while (lines.length && lines[lines.length - 1] === '') {
                lines.pop()
                tail++
              }
            }
            var blocks = _patchBlocks(text)
            var kept = []
            for (var i = 0; i < blocks.length; i++) {
              var b = blocks[i]
              if (_blockOnlyDisabledFalse(lines, b.start, b.count)) continue
              kept.push(b)
            }
            // Stable ascending sort by id (`<` is enough; the ids differ).
            kept.sort(function (a, b) {
              return _blockId(lines, a.start) < _blockId(lines, b.start) ? -1 : 1
            })
            var out = []
            var headerEnd = blocks.length ? blocks[0].start : lines.length
            var first = true
            for (var h = 0; h < headerEnd; h++) out.push(lines[h])
            for (var k = 0; k < kept.length; k++) {
              var kb = kept[k]
              var bend = Math.min(kb.start + kb.count, lines.length)
              // Exactly one blank line separates consecutive blocks. Trailing
              // blanks were trimmed off each block by _patchBlocks, so the tail
              // of the previous block is never blank and pushing one line here
              // can never stack into two — already-separated blocks stay at one.
              // The leading block stays tight against the header, which kept its
              // own original spacing above.
              if (!first && out.length && out[out.length - 1] !== '') out.push('')
              first = false
              for (var r = kb.start; r < bend; r++) out.push(lines[r])
            }
            var result = out.length ? out.join('\n') : ''
            if (tail) result += '\n'.repeat(tail)
            return result
          }

          // Mark which document rows a folded block hides: every body line after
          // the block's `- id:` title (rows start+1 .. start+count-1). A block's
          // own title row is NEVER hidden — it becomes the fold summary the user
          // clicks to expand again. Shared by the highlight layer (which drops
          // these rows so the lines below move up to fill the gap — true code
          // folding, not a static mask) and the card overlay (which shortens the
          // folded card to a single title row). The textarea text is untouched,
          // so the saved YAML bytes never change.
          function _patchHiddenSet(blocks, folded, lineCount) {
            var hide = new Array(lineCount)
            for (var b = 0; b < blocks.length; b++) {
              if (!folded || !folded[b]) continue
              var bl = blocks[b]
              if (bl.count < 2) continue
              var last = Math.min(bl.start + bl.count - 1, lineCount - 1)
              for (var r = bl.start + 1; r <= last; r++) hide[r] = true
            }
            return hide
          }

          // Render the per-plugin card overlay for a patch body. Cards live in
          // WHOLE LINE UNITS starting at PATCH_PAD_TOP, pinned to the (also
          // compacted) highlight layer by the canvas translate in syncScroll.
          // A folded block keeps a single title-row card instead of spanning
          // its whole body — that is what lets the blocks below slide up and
          // fill the space the body vacated. Every card's top is shifted up by
          // the tally of body rows hidden by the folded blocks BEFORE it
          // (acc), so cards and text stay in lockstep even when several blocks
          // are collapsed at once.
          function _patchCards(blocks, folded, setFolded) {
            var cards = []
            // `acc` = body rows hidden by every previously-folded block; each
            // folded block here adds its own hidden rows so the NEXT block's
            // title row is drawn at the compacted position.
            var acc = 0
            for (var i = 0; i < blocks.length; i++) {
              ;(function (idx) {
                var b = blocks[idx]
                var isFold = !!folded[idx]
                // The block's title row sits at its original line minus the
                // rows collapsed by earlier folded blocks. Header comments and
                // non-`- id:` top-level lines before it are not a block, so it
                // keeps its true offset within the compacted document.
                var top = PATCH_PAD_TOP + (b.start - acc) * PATCH_LINE_H
                // Collapsed: a single title row. Expanded: the whole block.
                var hgt = isFold ? PATCH_LINE_H : b.count * PATCH_LINE_H
                cards.push(
                  h('div', {
                    key: 'pc' + idx,
                    style: Object.assign(
                      {},
                      S.patchCard,
                      b.disabled ? S.patchCardDisabled : null,
                      {
                        top: top + 'px',
                        left: PATCH_PAD_LEFT + 'px',
                        right: PATCH_PAD_LEFT + 'px',
                        height: hgt + 'px',
                      }
                    ),
                  }, (b.config || b.disabled || b.skin || b.official) && isFold
                    ? h('span', {
                        style: S.patchCardBadges,
                      }, [
                        // A row whose `name:` carries the `@deepseek-ai/` scope
                        // is an OFFICIAL plugin and leads the badge row with a
                        // "DS" marker — the DeepSeek product mark, set apart
                        // from the grey geometric shape badges so the official
                        // plugins are recognisable at a glance.
                        b.official
                          ? h('span', { key: 'off', style: S.patchCardBadgeOfficial, title: t('patchDocRowOfficial'), role: 'img', 'aria-label': t('patchDocRowOfficial') }, 'DS')
                          : null,
                        // A row whose `- id:` names a SKIN plugin carries a
                        // monochrome half-disc (U+25D0), the theme/light-dark
                        // mark — deliberately a plain geometric shape in the
                        // same grey family as ≠/⏸, not a colour emoji.
                        b.skin
                          ? h('span', { key: 'skin', style: S.patchCardBadgeItem, title: t('patchDocRowSkin'), role: 'img', 'aria-label': t('patchDocRowSkin') }, '◐')
                          : null,
                        b.config
                          ? h('span', { key: 'cfg', style: S.patchCardBadgeItem, title: t('patchDocRowConfig'), role: 'img', 'aria-label': t('patchDocRowConfig') }, '≠')
                          : null,
                        b.disabled
                          ? h('span', { key: 'dis', style: S.patchCardBadgeItem, title: t('patchDocRowDisabled'), role: 'img', 'aria-label': t('patchDocRowDisabled') }, '⏸')
                          : null,
                      ])
                    : null)
                )
                // A block of a single `- id:` line cannot actually fold —
                // _patchHiddenSet keeps every row of a `count < 2` block — so
                // it gets no fold switch: a switch that toggles a state with
                // no visible effect is worse than none.
                if (b.count < 2) return
                // The '-' of the item's first line is the fold/expand switch —
                // and only a column-0 `- id:` line begins a fold block, so only
                // those rows get a switch; a name row, or an indented `- id:`
                // inside a nested patch layer, never does. col is always 0, so
                // the glyph lands exactly on that column-0 dash.
                var dashLeft = 'calc(' + PATCH_PAD_LEFT + 'px + ' + b.col + 'ch)'
                // The fold switch covers the `- id:` lead of an item's first
                // line — the whole prefix, not just the dash, so it is easy to
                // catch, yet it stops before the id value, keeping that text
                // selectable in the FOLDED (summary) state. That is the state
                // that needs an easy, obvious target: the user clicks the
                // single title row to expand a block. Once EXPANDED the switch
                // stretches across the WHOLE first line — click anywhere on
                // the `- id:` row to collapse the node back — because that is
                // what the user asked for: a whole-line collapse target, not a
                // dash-only sliver. The body below stays text-selectable.
                var toggleStyle = {
                  left: dashLeft,
                  top: top + 'px',
                  width: isFold
                    ? '5ch'
                    : 'calc(100% - ' + (PATCH_PAD_LEFT * 2) + 'px)',
                  height: PATCH_LINE_H + 'px',
                }
                cards.push(
                  h('button', {
                    key: 'pt' + idx,
                    title: isFold ? t('expand') : t('collapse'),
                    style: Object.assign({}, S.patchCardToggle, toggleStyle),
                    onClick: function (e) {
                      e.preventDefault()
                      e.stopPropagation()
                      setFolded(function (prev) {
                        var next = Object.assign({}, prev)
                        if (next[idx]) delete next[idx]
                        else next[idx] = true
                        return next
                      })
                    },
                  }, '-')
                )
              })(i)
              if (folded && folded[i] && blocks[i].count > 1) {
                acc += blocks[i].count - 1
              }
            }
            return cards
          }

          // The full-screen editor overlay. Mounted on <body> via its own
          // createRoot (like the standalone panel) because it is not part of
          // dock-base's tree; wrapped in PanelErrorBoundary all the same.
          function PatchEditor(props) {
            var initial = props.initial
            var dir = props.dir
            var exists = props.exists
            var files = props.files
            var active = props.active
            var onClose = props.onClose

            var _state = useState(initial)
            var text = _state[0]
            var setText = _state[1]
            var _sav = useState(false)
            var saving = _sav[0]
            var setSaving = _sav[1]
            var _st = useState(null)
            var status = _st[0]
            var setStatus = _st[1]
            var _rep = useState(true)
            var reportOpen = _rep[0]
            var setReportOpen = _rep[1]
            // Panel-level collapse state for the "已保存"/"Saved" status footer.
            // 收起 folds the footer to a compact message line (hiding the time
            // and any warning/error report); 展开 restores it. Unlike clearing
            // `status`, folding keeps the message so the outcome stays visible
            // and the footer can always be re-expanded.
            var _sc = useState(false)
            var statusCollapsed = _sc[0]
            var setStatusCollapsed = _sc[1]
            var _ed = useState(false)
            var editing = _ed[0]
            var setEditing = _ed[1]
            var _mt = useState(props.mtime)
            var mtime = _mt[0]
            var setMtime = _mt[1]
            // The patch file currently shown. Defaults to the host-selected file
            // (the active profile's patch), preserved when no candidate list is
            // resolvable (files === null keeps the previous single-file shape).
            var _sp = useState(active || '')
            var selectedPath = _sp[0]
            var setSelectedPath = _sp[1]
            // Whether the custom file dropdown panel is open. The native <select>
            // option menu is drawn by the OS and cannot take a max-width or wrap,
            // so the picker is a custom panel whose rows wrap and are width-bounded.
            var _mo = useState(false)
            var menuOpen = _mo[0]
            var setMenuOpen = _mo[1]
            var preRef = useRef(null)
            var taRef = useRef(null)
            var pickerRef = useRef(null)
            // Overlay scroll anchor, keeping the card layer in lockstep with the
            // highlight layer by reusing the textarea's own scroll.
            var ovRef = useRef(null)
            var ovCanvasRef = useRef(null)
            // Set of plugin block indexes currently folded (title line only).
            // The underlying textarea text stays untouched — folding is only a
            // visual overlay, so the saved YAML bytes are unchanged.
            // Starts fully collapsed on open: `initial` is the complete fetched
            // text (PatchEditor mounts only after the document is loaded), and
            // every foldable block is folded. Entering edit resets this to {}
            // so the textarea exposes the FULL text for cursor/edit/save.
            var _fld = useState(function () { return _patchAllFolded(initial) })
            var folded = _fld[0]
            var setFolded = _fld[1]
            // Live step-by-step validation progress while a save is running:
            // { items:[{label,state,message}], cursor, checking, done }. The
            // reveal loop drives this and clears it once the run resolves, so
            // the footer can render the checklist progressively.
            var _pg = useState(null)
            var prog = _pg[0]
            var setProg = _pg[1]
            var _unsubRef = useRef(null)

            function syncScroll() {
              var pre = preRef.current
              var ta = taRef.current
              if (pre && ta) { pre.scrollTop = ta.scrollTop; pre.scrollLeft = ta.scrollLeft }
              // Keep the card overlay pinned to its source lines: translate the
              // canvas up by the textarea's scrollTop. Cards are positioned in
              // whole line units measured from PATCH_PAD_TOP (the pre's own
              // padding), so the raw scroll offset is the only shift needed to
              // keep them glued to the highlight layer.
              var cv = ovCanvasRef.current
              if (cv) cv.style.transform = 'translateY(' + (-(ta ? ta.scrollTop : 0)) + 'px)'
            }

            // Switch to another patch file: fetch it fresh and reset every
            // per-document editor state so the swapped-in content renders with
            // the same editing/save/time invariants as a brand-new open.
            // Re-derive the fold state from the NEW document as its text lands,
            // so a swapped-in file opens fully collapsed just like a fresh open
            // — and stale block indexes from the previous file are never folded
            // onto unrelated blocks of the new one.
            function switchPatch(path) {
              if (!path || path === selectedPath) return
              setSaving(false)
              setEditing(false)
              setStatus(null)
              setProg(null)
              setReportOpen(true)
              setMtime(null)
              setSelectedPath(path)
              _fetchPatchDocument(path).then(function (doc) {
                var dt = doc && typeof doc.text === 'string' ? doc.text : ''
                setText(dt)
                setFolded(_patchAllFolded(dt))
                setMtime(doc ? (doc.mtime || null) : null)
              })
            }

            // Close the custom dropdown when the user clicks anywhere outside it.
            useEffect(function () {
              if (!menuOpen) return
              function onDocClick(e) {
                var root = pickerRef.current
                if (!root || (e.target && root.contains(e.target))) return
                setMenuOpen(false)
              }
              document.addEventListener('mousedown', onDocClick)
              return function () { document.removeEventListener('mousedown', onDocClick) }
            }, [menuOpen])

            // Pin the overlay to the initial (unchanged) scroll position once the
            // layers are laid out; later scrolls re-sync through onScroll, and a
            // re-run here covers any text- or fold-driven scroll reset. Folding
            // shortens the scroller, so the browser clamps scrollTop — re-sync
            // after every fold state change to align pre/cards with the clamp.
            useLayoutEffect(function () {
              syncScroll()
            }, [text, folded])

            // Cancel any in-flight reveal timer, always through this one path.
            function _cancelStepTimer() {
              if (_unsubRef.current) { clearTimeout(_unsubRef.current); _unsubRef.current = null }
            }

            // Reveal the validation checklist one step at a time. Each newly
            // revealed item briefly shows a checking state for _CHECK_MS before
            // the next one appears; a single self-rescheduling timeout chain
            // drives it and the timer lives in _unsubRef so re-renders and the
            // unmount can cancel it. onDone fires once every step is revealed.
            function _revealSteps(steps, onDone) {
              _cancelStepTimer()
              setProg({ items: steps, cursor: 0, checking: false, done: false })
              var i = 0
              function tick() {
                if (i >= steps.length) {
                  _unsubRef.current = null
                  setProg({ items: steps, cursor: steps.length, checking: false, done: true })
                  if (onDone) onDone()
                  return
                }
                setProg({ items: steps, cursor: i + 1, checking: true })
                _unsubRef.current = setTimeout(function () {
                  _unsubRef.current = null
                  i++
                  tick()
                }, _CHECK_MS)
              }
              tick()
            }

            function doSave() {
              if (saving) return
              setSaving(true)
              // Phase 1 — visible validation step: structurally check every
              // mapping in the document and surface the per-item pass/fail list
              // as the save's progress, BEFORE anything is written. One host
              // route feeds the checklist — `validatePatchText` through the
              // validate-preview route, whose `errors` BLOCK the save (matching
              // what the write route itself would refuse) and whose `warnings`
              // (including orphan-config notes) only warn.
              setStatus({ kind: 'validating', message: t('patchDocValidating'), items: [] })
              fetch(VALIDATE_ROUTE, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ text: text || '' }),
              }).then(function (r) { return r && r.ok ? r.json() : null }, function () { return null })
                .then(function (body) {
                  var v = (body && body.validation) || {}
                  var errors = Array.isArray(v.errors) ? v.errors.map(function (e) { return _patchItem(e, 'error') }) : []
                  var warnings = Array.isArray(v.warnings) ? v.warnings.map(function (w) { return _patchItem(w, 'warn') }) : []
                  if (errors.length) {
                    // Phase 2 result — blocked: show the failing items, write NOTHING.
                    setSaving(false)
                    setStatus({ kind: 'error', message: t('patchDocErrorTitle'), items: errors.concat(warnings) })
                    return
                  }
                  // Phase 2 result — passed: reveal the derived checklist one
                  // step at a time (parse + each found entry + warnings) as the
                  // visible save progress, then phase 3 writes the document.
                  // Capturing saveText now keeps the write consistent even if
                  // the user types during the timed reveal.
                  var saveText = text
                  var steps = _buildSteps(saveText, errors, warnings)
                  _revealSteps(steps, function () { _postPatchSave(saveText) })
                })
                .catch(function () {
                  // Internal failure — do not block on the validation itself; write.
                  _postPatchSave(text)
                })
            }

            // Format-only action, decoupled from saving: tidy the current text
            // in place — drop every empty-enabled block (only `disabled:
            // false`) and order the survivors by id — and write the result
            // straight back into the editor via setText. Nothing is written to
            // disk and the edit session stays open; the user must still choose
            // 保存 to persist the reformatted document.
            function doFormat() {
              if (saving) return
              var formatted = _patchFormat(text || '')
              setText(formatted)
              // Format reorders the surviving blocks by id and drops empty stubs,
              // so the old block-index fold map no longer refers to what it did —
              // a stale entry would fold a now-different block. Reset it against
              // the freshly-formatted text: fully collapsed in read mode (the
              // same default a freshly-opened document has), but all-expanded in
              // edit mode so the full reformatted text stays visible to edit and
              // save.
              setFolded(editing ? {} : _patchAllFolded(formatted))
              setProg(null)
              setStatus({ kind: 'ok', message: t('patchDocFormatted'), items: [] })
            }

            function _postPatchSave(saveText) {
              var bodyText = saveText != null ? saveText : text
              fetch(PATCH_ROUTE, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ text: bodyText, path: selectedPath || undefined }),
              }).then(function (r) { return r && r.ok ? r.json() : null }, function () { return null })
                .then(function (body) {
                  setSaving(false)
                  if (!body || body.ok !== true) {
                    var v = (body && body.validation) || {}
                    var errs = Array.isArray(v.errors) ? v.errors : []
                    setStatus({
                      kind: 'error',
                      message: t('patchDocErrorTitle'),
                      items: errs.map(function (e) { return _patchItem(e, 'error') }),
                    })
                    return
                  }
                  var v2 = (body && body.validation) || {}
                  var warns = Array.isArray(v2.warnings) ? v2.warnings : []
                  setEditing(false)
                  if (body && body.mtime) setMtime(body.mtime)
                  setStatus({
                    kind: warns.length ? 'warn' : 'ok',
                    message: warns.length ? t('patchDocWarnTitle') : t('patchDocSaved'),
                    items: warns.map(function (w) { return _patchItem(w, 'warn') }),
                  })
                }, function () {
                  setSaving(false)
                  setStatus({ kind: 'error', message: t('patchDocSaveFailed'), items: [] })
                })
            }

            var statusRow = null
            if (status || mtime) {
              // One horizontal row: the status message on the left, and the
              // last-saved time pinned to the bottom-right of the footer (the
              // same line the "已保存"/"Saved" message sits on).
              var timeEl = mtime
                ? h('span', { style: S.patchStatusTime },
                    t('patchDocUpdated') + ' ' + _formatTimestamp(mtime))
                : null
              var msgEl = status
                ? h('div', {
                    style: status.kind === 'error' ? S.patchStatusErr
                      : (status.kind === 'warn' ? S.patchStatusWarn : S.patchStatusOk),
                  }, status.message)
                : null
              // Panel-level 收起/展开 toggle (reuses the header fold tokens):
              // right-end button on the status row. Collapsing folds the footer
              // to the message line only; expanding restores the time and any
              // warning/error report. It folds, it does NOT clear `status`/`mtime`
              // — so the save outcome stays visible and the footer can reopen.
              var statusToggle = h('button', {
                style: S.patchStatusToggle,
                title: statusCollapsed ? t('expand') + ' ' + t('patchDocSaved') : t('collapse'),
                onClick: function (e) {
                  e.stopPropagation()
                  setStatusCollapsed(!statusCollapsed)
                },
              }, statusCollapsed ? '▸ ' + t('expand') : '▾ ' + t('collapse'))
              statusRow = h('div', { style: S.patchStatusRow },
                msgEl,
                statusCollapsed ? null : timeEl,
                statusToggle)
            }

            var report = null
            if (status && status.items && status.items.length) {
              report = h('div', { style: S.patchStatus },
                h('button', {
                  style: S.patchReportToggle,
                  onClick: function (e) { e.stopPropagation(); setReportOpen(!reportOpen) },
                },
                  (reportOpen ? '▾ ' : '▸ ') + String(status.items.length) + ' '
                    + (status.kind === 'error' ? t('patchDocErrors') : t('patchDocWarnings'))),
                reportOpen ? h('ul', { style: S.patchReportList },
                  status.items.map(function (it, idx) {
                    return h('li', {
                      key: idx,
                      style: it.level === 'error' ? S.patchReportItemErr : S.patchReportItemWarn,
                    }, (it.line ? '#L' + it.line + ' ' : '') + it.message)
                  })
                ) : null,
              )
            }

            // Step-by-step validation checklist rendered from `prog` (set by
            // `_revealSteps` during a save). Each revealed step shows a fixed
            // glyph box (○ while checking, ✓/⚠/✗ by state) plus its label and,
            // when the host reported a message for it, that message verbatim —
            // so every validation rule is shown clearly, one row each.
            var stepList = null
            if (prog && prog.items && prog.items.length) {
              var shown = prog.done || prog.checking
                ? Math.min(prog.cursor, prog.items.length)
                : 0
              var stepGlyph = function (checking, state) {
                if (checking) return '○'
                if (state === 'error') return '✗'
                if (state === 'warn') return '⚠'
                return '✓'
              }
              var stepRowStyle = function (checking, state) {
                if (checking) return S.patchReportItemChecking
                if (state === 'error') return S.patchReportItemErr
                if (state === 'warn') return S.patchReportItemWarn
                return S.patchReportItemOk
              }
              var stepEls = []
              for (var si = 0; si < shown; si++) {
                var st = prog.items[si]
                var checking = !!prog.checking && si === shown - 1
                stepEls.push(h('li', {
                  key: si,
                  style: Object.assign({}, S.patchReportItem, stepRowStyle(checking, st.state)),
                },
                  h('span', { style: S.patchStepGlyph }, stepGlyph(checking, st.state)),
                  h('span', { style: S.patchStepBody },
                    st.label,
                    st.message ? h('span', { style: S.patchStepMsg }, ' — ' + st.message) : null,
                  ),
                ))
              }
              stepList = h('ul', { style: S.patchStepList }, stepEls)
            }

            var footer = null
            if (statusRow || report || stepList) {
              // While collapsed, only the message line (statusRow with the
              // 展开 toggle) remains — the step list and warning/error report
              // stay hidden so the fold is clean and re-expandable.
              footer = h('div', { style: S.patchStatus },
                statusRow,
                statusCollapsed ? null : report,
                statusCollapsed ? null : stepList)
            }

            // Custom file picker: replaces the native <select> whose OS-drawn
            // option menu can neither be width-bounded nor wrap. A trigger shows
            // the current path on one line; opening reveals a panel whose rows
            // wrap inside a max-width column. With no resolvable candidate list
            // (files === null) we fall back to the plain `dir` line as before.
            var picker = null
            if (Array.isArray(files) && files.length) {
              var openStyle = function (p) {
                if (p === selectedPath) return Object.assign({}, S.patchPickerItem, S.patchPickerItemOpen)
                if (files.some(function (f) { return f.path === p && f.exists === false })) {
                  return Object.assign({}, S.patchPickerItem, S.patchPickerItemMissing)
                }
                return S.patchPickerItem
              }
              // Distinguishing marker for a row: the current profile is labelled
              // with its REAL profile name and a dark-green accent tag, HOME
              // with a red 'HOME' tag, and every other profile with its
              // directory name. The current profile additionally gets a
              // bold/accented path so it reads as the live one.
              var _patchRowTagStyle = function (f) {
                if (f.active === true) {
                  return Object.assign({}, S.patchPickerTag, S.patchPickerTagCurrent, S.patchPickerTagActiveName)
                }
                if (f.label === 'HOME') {
                  return Object.assign({}, S.patchPickerTag, S.patchPickerTagHome)
                }
                return S.patchPickerTag
              }
              // The active row's stored label is a placeholder ('active'); the
              // real profile name is its parent directory's name, e.g. .../profiles/web → web.
              var _patchActiveName = function (f) {
                if (f.active !== true) return ''
                var p = String(f.path || '').replace(/\\/g, '/').replace(/\/+$/, '')
                // Drop the trailing file name (PATCH_FILENAME) so the name is
                // the profile's DIRECTORY, not the document's file name:
                // .../profiles/web/cordis.patch.yml → web.
                var slash = p.lastIndexOf('/')
                var dir = slash >= 0 ? p.slice(0, slash) : ''
                var parts = dir.split('/')
                for (var i = parts.length - 1; i >= 0; i--) {
                  if (parts[i]) return parts[i]
                }
                return ''
              }
              var fileTag = function (f) {
                if (f.active === true) return _patchActiveName(f) || t('patchDocCurrent')
                if (f.label === 'HOME') return 'HOME'
                if (f.label && f.label !== 'active') return f.label
                return ''
              }
              var fileRow = function (f) {
                var tag = h('span', { style: _patchRowTagStyle(f) }, fileTag(f))
                var nameStyle = f.active === true
                  ? Object.assign({}, S.patchPickerName, S.patchPickerNameOpen)
                  : S.patchPickerName
                return h('span', { style: S.patchPickerRow },
                  tag,
                  h('span', { style: nameStyle },
                    f.path + (f.exists === false ? t('patchDocMissing') : '')))
              }
              var panel = menuOpen
                ? h('div', { style: S.patchPickerPanel },
                    files.map(function (f) {
                      return h('button', {
                        key: f.path,
                        style: openStyle(f.path),
                        title: t('patchDocSwitch'),
                        onClick: function () { switchPatch(f.path); setMenuOpen(false) },
                      }, fileRow(f))
                    })
                  )
                : null
              picker = h('div', { style: S.patchPickerWrap, ref: pickerRef },
                h('button', {
                  style: S.patchDirSelect,
                  title: t('patchDocSwitch'),
                  onClick: function (e) {
                    e.stopPropagation()
                    setMenuOpen(!menuOpen)
                  },
                },
                  (function () {
                    var sel
                    for (var fi = 0; fi < files.length; fi++) {
                      if (files[fi].path === selectedPath) { sel = files[fi]; break }
                    }
                    // The collapsed switch leads with the PROFILE NAME (its tag:
                    // current profile name like `web`, `HOME`, or the other
                    // profile's name) rather than the document path. The path is
                    // demoted to a dimmed secondary line under it.
                    var selTag = sel ? fileTag(sel) : ''
                    var children = []
                    if (selTag) {
                      // Tag colour (active green / HOME red / plain) with the
                      // trigger's larger primary-name sizing kept on top so the
                      // profile name stays readable, not shrunk to the menu-tag.
                      children.push(h('span', {
                        style: Object.assign(
                          {}, sel ? _patchRowTagStyle(sel) : S.patchPickerTag,
                          S.patchDirTriggerName),
                      }, selTag))
                    }
                    var missing = sel && sel.exists === false
                    children.push(h('span', { style: S.patchDirTriggerPath },
                      (selTag ? (selectedPath || '') : (selectedPath || t('patchDocEmpty')))
                      + (missing ? t('patchDocMissing') : '')))
                    children.push(h('span', { style: S.patchDirCaret }, menuOpen ? ' ▴' : ' ▾'))
                    return children
                  })()),
                panel,
              )
            }

            // State of the Collapse/Expand header toggle. A block folds only
            // when it spans more than one line (count > 1); a document with no
            // such block has nothing to fold, so the toggle is hidden. "all
            // folded" ⇔ every foldable block sits collapsed — that is what picks
            // the label: 折叠 while any block is expanded, 展开 once everything is
            // collapsed. Clicking toggles the whole set. Entering edit forces
            // all-expanded (the textarea must expose the full text), so the
            // toggle only renders in read mode.
            var _blkFold = _patchBlocks(text)
            var anyFoldable = false
            var allFolded = true
            for (var _bfi = 0; _bfi < _blkFold.length; _bfi++) {
              if (_blkFold[_bfi].count < 2) continue
              anyFoldable = true
              if (!folded || !folded[_bfi]) allFolded = false
            }

            // Draggable floating toolbar. `floatPos` holds the toolbar's
            // bottom-left corner in CSS px relative to patchModal (the whole
            // modal box); null keeps the default bottom-centre placement.
            // Dragging the grip writes it, clamped to the modal box so the
            // toolbar can rest anywhere inside the editor window — including
            // over the header, which the user accepted. This is editor-local
            // state: PatchEditor mounts per open and is not a persisted
            // preference, so a fresh open returns to centred.
            var _fp = useState(null)
            var floatPos = _fp[0]
            var setFloatPos = _fp[1]
            var floatBarRef = useRef(null)
            // Live drag snapshot: origin pointer and the last-drawn corner, so
            // each move lands the corner from a fixed base instead of a
            // cumulative delta — a running `dx` would let the toolbar run away.
            var floatDragRef = useRef(null)

            function beginFloatDrag(e) {
              if (e.button !== 0) return
              e.preventDefault()               // no text selection while dragging
              e.stopPropagation()
              var bar = floatBarRef.current
              if (!bar) return
              var body = bar.parentElement      // floatBar anchors against patchModal
              var rect = bar.getBoundingClientRect()
              var bodyRect = body ? body.getBoundingClientRect() : null
              floatDragRef.current = {
                startX: e.clientX,
                startY: e.clientY,
                curLeft: floatPos ? floatPos.left : (bodyRect ? rect.left - bodyRect.left : 0),
                curBottom: floatPos ? floatPos.bottom : (bodyRect ? bodyRect.bottom - rect.bottom : 0),
                moved: false,
              }
              // The move/end references are STABLE per open (created once below),
              // so the exact pair added here is removable on mouseup AND unmount.
              window.addEventListener('mousemove', floatHandlersRef.current.move)
              window.addEventListener('mouseup', floatHandlersRef.current.end)
            }

            // The move/end handlers are created ONCE per editor open and reach
            // every render's state through refs and the stable setFloatPos, so
            // each add/remove — the drag and the unmount cleanup — targets the
            // same two references. Recreating them per render would let a
            // listener added under one render's closure leak once a later
            // render replaced the closure.
            var floatHandlersRef = useRef(null)
            if (!floatHandlersRef.current) {
              function move(e) {
                var d = floatDragRef.current
                if (!d) return
                var bar = floatBarRef.current
                var body = bar && bar.parentElement
                if (!bar || !body) return
                var dx = e.clientX - d.startX
                var dy = e.clientY - d.startY
                if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
                  d.moved = true
                  bar.style.cursor = 'grabbing'
                }
                // Drag right/down: left grows, bottom shrinks (bottom is measured
                // up). Clamp against the modal box so the toolbar can rest on the
                // edges but never leave the editor window.
                var left = d.curLeft + dx
                var bottom = d.curBottom - dy
                var bodyRect = body.getBoundingClientRect()
                left = Math.max(0, Math.min(left, bodyRect.width - bar.offsetWidth))
                bottom = Math.max(0, Math.min(bottom, bodyRect.height - bar.offsetHeight))
                setFloatPos({ left: Math.round(left), bottom: Math.round(bottom) })
              }
              function end() {
                var d = floatDragRef.current
                floatDragRef.current = null
                window.removeEventListener('mousemove', move)
                window.removeEventListener('mouseup', end)
                if (d && d.moved && floatBarRef.current) floatBarRef.current.style.cursor = ''
              }
              floatHandlersRef.current = { move: move, end: end }
            }

            // Unmount safety: if the editor closes mid-drag (no mouseup fired),
            // drop the window listeners so they cannot call setFloatPos on an
            // unmounted component.
            useEffect(function () {
              var h = floatHandlersRef.current
              return function () {
                window.removeEventListener('mousemove', h.move)
                window.removeEventListener('mouseup', h.end)
              }
            }, [])

            // Floating action bar — the four header buttons relocated to the
            // bottom of the editor as an icon-only, floating toolbar. Each
            // button renders its glyph via _switchIcon and keeps its label in
            // the `title` tooltip (no visible text). Same visibility as the
            // old header row: Edit/Save in both modes, Collapse/Expand when
            // anyFoldable in both modes, Format and Close in both modes. The
            // leading grip is the drag handle: once the user drags, `floatPos`
            // replaces the default centre anchor with explicit bottom-left CSS
            // px (and the translateX centring has to drop — it would stack on
            // top of a dragged `left` and visibly misplace the toolbar).
            var floatBar = h('div', {
              ref: floatBarRef,
              style: floatPos
                ? { ...S.patchFloatBar, left: floatPos.left + 'px', bottom: floatPos.bottom + 'px', transform: 'none' }
                : S.patchFloatBar,
            },
              h('span', {
                style: S.patchFloatGrip,
                title: t('patchDocDrag'),
                onMouseDown: beginFloatDrag,
              }, '⠿'),
              h('button', {
                style: S.patchFloatBtn,
                title: editing ? t('patchDocSave') + ' cordis.patch.yml' : t('patchDocTitle'),
                onClick: editing ? doSave : function (e) {
                  e.stopPropagation()
                  setProg(null)
                  // Entering edit KEEPS the current fold state: the
                  // user's collapsed/expanded layout is preserved.
                  setEditing(true)
                },
              }, _switchIcon(editing ? 'save' : 'edit')),
              anyFoldable
                ? h('button', {
                    style: S.patchFloatBtn,
                    title: allFolded ? t('expand') : t('collapse'),
                    onClick: allFolded
                      ? function () { setFolded({}) }
                      : function () { setFolded(_patchAllFolded(text)) },
                  }, _switchIcon(allFolded ? 'unfold' : 'fold'))
                : null,
              // Format acts on the live text, so it belongs to editing only —
              // hidden until the editor is opened (matches the readOnly pre).
              editing
                ? h('button', {
                    style: S.patchFloatBtn,
                    title: t('patchDocFormat'),
                    onClick: function (e) { e.stopPropagation(); doFormat() },
                  }, _switchIcon('format'))
                : null,
              h('button', {
                style: S.patchFloatBtn,
                onClick: onClose,
                title: t('patchDocClose'),
              }, _switchIcon('close')),
            )

            return h('div', { style: S.patchMask, onClick: onClose },
              h('div', { style: S.patchModal, onClick: function (e) { e.stopPropagation() } },
                h('div', { style: S.patchHead },
                  h('div', { style: S.patchHeadTitle },
                    // With resolvable files the custom picker shows at this exact
                    // position and is the switch; the `dir` div is only the
                    // single-file fallback for files === null.
                    Array.isArray(files) && files.length
                      ? picker
                      : h('div', { style: S.patchDir }, exists ? dir : t('patchDocEmpty')),
                  ),
                ),
                h('div', { style: S.patchBody },
                  h('pre', {
                    ref: preRef,
                    style: S.patchPre,
                    dangerouslySetInnerHTML: { __html: _patchBodyHTML(text, folded) },
                  }),
                  h('textarea', {
                    ref: taRef,
                    style: S.patchTextarea,
                    // Fold-aware value: the shared folded view, so the native
                    // scrollbar's range shrinks exactly as the cards do. Folded
                    // it is read-only (see readOnly below); entering edit mode
                    // resets fold state so this swaps back to the FULL text.
                    value: _patchDisplayText(text, folded),
                    readOnly: !editing,
                    spellCheck: false,
                    autoCorrect: 'off',
                    autoCapitalize: 'off',
                    wrap: 'off',
                    onScroll: syncScroll,
                    onChange: function (e) { setText(e.target.value) },
                  }),
                  // Above the textarea so the '-' fold toggles are clickable;
                  // everything else here is pointerEvents:none and passes
                  // through to the editor underneath.
                  h('div', { ref: ovRef, style: S.patchOverlay },
                    h('div', { ref: ovCanvasRef, style: S.patchCanvas },
                      _patchCards(_patchBlocks(text), folded, setFolded),
                    ),
                  ),
                  // The overlay is kept in the relative body — only the overlay
                  // itself sets pointerEvents:none, so the folded-card '-' toggles
                  // stay clickable while the rest passes through to the editor.
                  // (The floating toolbar lives in the modal, after footer below.)
                ),
                footer,
                // Floating toolbar — a child of the RELATIVE modal, not the body,
                // so bottom/left anchor against the WHOLE editor window and it can
                // be dragged anywhere inside it (including over the header), with
                // its z-index:80 keeping it clickable above head/body/footer.
                floatBar,
              ),
            )
          }

          // Open the editor INSIDE the QuickControl panel: root it into the
          // panel's always-present mount point (absolute, panel-scoped) so it
          // covers the panel's OTHER rows — not the whole application — and hide
          // it again on close by unmounting and returning the mount to
          // display:none. A fetch failure still opens an empty editor whose save
          // will surface the host's own error.
          function _openPatchEditor() {
            var host = document.getElementById('dsh-flash-patch-mount')
            // If the editor was open when the panel itself unmounted, the mount
            // is gone from the live document while `_patchOpen` still reads true
            // (closing the panel never fires the editor's own onClose). A
            // re-opened panel renders a FRESH mount node, so the stored root's
            // container is detached — notice that and allow a fresh open,
            // otherwise `_patchOpen` stays true forever and the editor can
            // never reopen.
            if (_patchOpen && (!_patchMountNode || !document.body.contains(_patchMountNode))) {
              _patchOpen = false
              // The old root's container is detached; drop it so the next open
              // creates a root on the re-mounted host.
              _patchRoot = null
              _patchMountNode = null
              // The panel closed while the editor was open, so the editor's own
              // onClose never ran; restore the remembered close-on-blur value
              // here so a subsequent open starts from the user's real setting.
              if (_patchPrevCloseOnBlur) {
                writeCloseOnBlur(true, ctx.get && ctx.get('quickControl'))
                _patchPrevCloseOnBlur = null
              }
            }
            if (_patchOpening || _patchOpen) return
            _patchOpening = true
            try { registry.notifyChange('dsh-flash:patch-document') } catch (_) {}
            _fetchPatchDocument().then(function (doc) {
              _patchOpening = false
              if (_patchOpen) return
              // The fetch is async: the panel may have closed while it was in
              // flight, taking the whole mount (and its node) out of the live
              // document. The guard above cannot see that yet, and reusing the
              // stale `host` would mount into a detached node while leaving
              // `_patchOpen` stuck true. Re-resolve the LIVE mount now and back
              // out when it is gone, so a later open works cleanly.
              host = document.getElementById('dsh-flash-patch-mount')
              if (!host || !document.body.contains(host)) {
                _patchOpen = false
                _patchRoot = null
                _patchMountNode = null
                return
              }
              _patchOpen = true
              _patchMountNode = host
              // While the editor is open, temporarily turn the quick-control
              // "close on blur" setting OFF so clicking outside the panel (or the
              // corner toggling/quick panel open) does not unmount the whole
              // editor with it. Remember the previous value so onClose restores it.
              var _patchReg = ctx.get && ctx.get('quickControl')
              _patchPrevCloseOnBlur = readCloseOnBlur()
              if (_patchPrevCloseOnBlur) writeCloseOnBlur(false, _patchReg)
              try {
                if (!_patchRoot) _patchRoot = ReactDOMClient.createRoot(host)
                host.style.display = 'flex'
                _patchRoot.render(h(PanelErrorBoundary, null,
                  h(PatchEditor, {
                    initial: doc ? doc.text : '',
                    mtime: doc ? (doc.mtime || null) : null,
                    dir: doc ? (doc.dir || '') : '',
                    exists: !!(doc && doc.exists),
                    files: doc && Array.isArray(doc.files) ? doc.files : null,
                    active: doc ? (doc.active || null) : null,
                    onClose: function () {
                      try { _patchRoot && _patchRoot.render(null) } catch (_) {}
                      host.style.display = 'none'
                      _patchOpen = false
                      _patchMountNode = null
                      // Restore the user's close-on-blur setting now that the
                      // editor is gone, and forget the remembered value.
                      if (_patchPrevCloseOnBlur) {
                        writeCloseOnBlur(true, _patchReg)
                        _patchPrevCloseOnBlur = null
                      }
                    },
                  })
                ))
                // The editor is now mounted and visible. If the panel was in
                // compact (176px) mode this opening was initiated from the
                // narrow strip, which cannot display the document usefully, so
                // switch the panel back to FULL mode afterwards. Deferred one
                // tick so React commits the editor before the flip re-reads
                // `minimal` and re-renders the panel tree; the editor lives on
                // its own root in the fixed `dsh-flash-patch-mount` slot, so the
                // panel re-render reuses that node without touching the editor.
                if (_compactPanel()) {
                  setTimeout(function () {
                    _setCompactPanel(false)
                    if (panelVisible) renderPanel()
                    if (panelVisible) positionPanel()
                  }, 0)
                }
              } catch (e) {
                try { host && (host.style.display = 'none') } catch (_) {}
                _patchOpen = false
                // The mount failed before the editor appeared; put close-on-blur
                // back the way the user had it.
                if (_patchPrevCloseOnBlur) {
                  writeCloseOnBlur(true, _patchReg)
                  _patchPrevCloseOnBlur = null
                }
                console.error('[dsh-flash] patch editor mount failed:', e)
              }
            }).catch(function (err) {
              // Defensive: _fetchPatchDocument is written to always resolve, but
              // if a subclass/override ever rejects here, do not leave the
              // in-flight lock stuck so the panel hard-locks again.
              _patchOpening = false
              try { registry.notifyChange('dsh-flash:patch-document') } catch (_) {}
              console.error('[dsh-flash] patch doc open failed:', err)
            })
          }

          // The "edit patch document" button.
          ctx.effect(function () {
            var dispose = registry.registerSwitch({
              id: 'dsh-flash:patch-document',
              label: L('patchDocButton'),
              icon: 'doc',
              type: 'action',
              group: 'system',
              order: 92,
              hideLabel: true,
              cluster: 'patch-document',
              // While a previous open is still in flight the button shows a
              // lightweight loading state instead of the normal wording, so a
              // rapid re-click does not stack a second fetch+remount.
              actionLabel: function () { return _patchOpening ? t('patchDocOpening') : t('patchDocButton') },
              busy: function () { return !!_patchOpening },
              run: function () {
                if (_patchOpening) return
                _openPatchEditor()
              },
            })
            return dispose
          }, 'dsh-flash: patch-document action')

          // Initialize alert display modes (starts each enabled mode)
          // Only if system alerts are turned ON; when OFF the modes are stopped
          // and should not be started until the user re-enables alerts.
          if (_getAlertsOn()) {
            _initAlertDisplayModes(alertRegistry)
          }

          // Clean up alert providers on context teardown
          ctx.on('dispose', () => {
            _destroyAlertDisplayModes()
            alertRegistry.stop()
            alertProviderDisposers.forEach((d) => { if (d) d() })
          })

          // ── 8. Always offer the standalone ⚡ ───────────────────────────
          // The core offers its own entry point unconditionally, and stands down
          // only because a host claimed the panel above. That is what removes the
          // old design's fatal combination — dock-base installed with no dock
          // adapter used to render nothing at all, because the mode decision read
          // `ctx.get('workbench')` and concluded somebody else would render the
          // panel. The core never asks that question now, so it cannot answer it
          // wrongly. Mounting eagerly (and synchronously) is correct rather than
          // merely harmless: when dock-base's workbench service lands late, the
          // adapter's claim unmounts this ⚡ then, so the user always has exactly
          // one entry point.
          if (!panelHost.isClaimed()) _mountCoreStandalone()
        } catch (e) {
          console.error('[dsh-flash] apply failed:', e)
        }
      },
    }
//#endregion ───────────────────────────────────────────────────────────────────
  },
})
