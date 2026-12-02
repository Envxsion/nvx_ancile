/**
 * ------------------------------------------------------------------
 *  Title    |  Layout rules (in the page)
 *  Ref      |  LI1 · docs/testing.md (States gallery, The rules)
 *  ID       |  tests/gallery
 * ------------------------------------------------------------------
 *  Purpose  |  The one definition of what a layout fault is, run in
 *           |  the page by the gallery runner and by
 *           |  apps/cockpit/scripts/layout-check.mjs: spill, clip,
 *           |  overlap, hscroll, onscreen, text-size, focus, tap,
 *           |  backdrop (DX3: at most 6 backdrop-filters on a screen).
 *  How      |  `rules` is a single self-contained function (Playwright
 *           |  sends its source into the page, so it may use nothing
 *           |  outside itself). Call it with an op:
 *           |    page.evaluate(rules, { op: 'static', ... })
 *           |  'static'  every rule but focus, over the cells and any
 *           |            layers opened beside them
 *           |  'focus'   the control that has keyboard focus now
 *           |  'sentinel' a focus anchor placed before a cell
 *           |  'mark' / 'unmark'  red boxes over offenders, for the
 *           |            failure screenshot
 *           |  A fault is { rule, label, target, message, hint, rect }.
 *           |  `label` names the element for people; `target` is the
 *           |  stable form the baseline stores.
 *  Note     |  Opt out with data-layout-ok="<rule> <reason>" on the
 *           |  element or an ancestor (several rules: "spill,clip
 *           |  reason"). The reason is required, 12 characters or
 *           |  more; a bad one is itself a fault (rule optout).
 * ------------------------------------------------------------------
 */

export function rules(opts) {
  const RULES = [
    'spill',
    'clip',
    'overlap',
    'hscroll',
    'onscreen',
    'text-size',
    'focus',
    'tap',
    'backdrop',
    // DX5: the standing oversight list.
    'truncated',
    'hover-only',
    'scroll-chain',
    'cursor',
    'voice',
    'voice-case',
  ];
  /** The most surfaces that may blur what is behind them in one cell (DX3: backdrop-filter is costly on weak GPUs). */
  const MAX_BACKDROP = 6;
  const HINTS = {
    spill:
      'Let the parent shrink it (min-width: 0, flex-shrink), let text wrap (overflow-wrap: anywhere), or make the parent scroll on purpose.',
    clip: 'Show an ellipsis with the full text in a tooltip, wrap the text, or give the box room.',
    overlap:
      'Give the pair room (wrap, stack or shrink one), or mark an intended overlap with data-layout-ok="overlap <reason>".',
    hscroll: 'Find what is wider than the window: usually a fixed width or a missing min-width: 0.',
    onscreen:
      'Flip or clamp the layer (collision padding 8) and cap its max-width and max-height to the window.',
    'text-size':
      'Use 13px or more; timestamps and meta 12px; badges and counters 11px (mark them with data-text="meta" or "badge").',
    focus:
      'Give the control a ring of 2px or more that no ancestor clips, with 3:1 contrast against its background.',
    tap: 'Grow the hit area with padding or a positioned pseudo-element: 24px for a fine pointer, 40px for touch, 44px with large targets.',
    backdrop:
      'Blur is for bars and at most six surfaces a screen: give the rest a solid face (material "solid"), as Performance and Reduced transparency do.',
    truncated:
      'Put the full text in a title (or a tooltip) on the cut-off text, wrap it, or give the box room.',
    'hover-only':
      'Reveal the control on :focus-within and :focus-visible as well as :hover, or keep it in the layout at rest.',
    'scroll-chain':
      'Add overscroll-behavior: contain to the inner scroll area so a flick at its end does not move what is behind it.',
    cursor:
      'Enabled controls show the pointing hand (or grab, resize and so on), disabled ones the plain arrow or not-allowed.',
    voice:
      'UI copy: no em dashes, buttons say what happens ("Send message", not "Submit"), links say where they go ("Open settings", not "Click here").',
    'voice-case': 'UI copy is sentence case: capitalise the first word and proper names only.',
    optout: 'Write data-layout-ok="<rule> <reason of 12+ characters>" with a rule from the list.',
  };
  const TOL = 1;
  const doc = document;
  const win = window;
  const MARK = 'data-gallery-mark';

  // ---- shared helpers -------------------------------------------------------
  const styleCache = new WeakMap();
  const cs = (el) => {
    let s = styleCache.get(el);
    if (!s) {
      s = win.getComputedStyle(el);
      styleCache.set(el, s);
    }
    return s;
  };
  const px = (v) => Number.parseFloat(v) || 0;
  const round = (n) => Math.round(n * 10) / 10;
  const classOf = (el) =>
    typeof el.className === 'string' ? el.className.trim().split(/\s+/).filter(Boolean) : [];
  const label = (el) => {
    const t = el.tagName.toLowerCase();
    const cls = classOf(el)
      .slice(0, 2)
      .map((c) => `.${c}`)
      .join('');
    const role = el.getAttribute('role');
    const p = el.parentElement;
    const pc = p ? classOf(p)[0] : '';
    return `${pc ? `.${pc} > ` : ''}${t}${cls}${role ? `[role=${role}]` : ''}`;
  };
  const snip = (el, n = 36) => (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, n);
  const pageRect = (r) => ({
    x: round(r.left + win.scrollX),
    y: round(r.top + win.scrollY),
    w: round(r.width),
    h: round(r.height),
  });

  const CHROME = '[data-gallery-chrome], [data-gallery-mark]';
  const SKIP_TAGS = new Set([
    'SCRIPT',
    'STYLE',
    'NOSCRIPT',
    'TEMPLATE',
    'BR',
    'WBR',
    'SOURCE',
    'TRACK',
    'OPTION',
    'DATALIST',
  ]);

  const hidden = (el) => {
    for (let e = el; e && e !== doc.documentElement; e = e.parentElement) {
      const c = cs(e);
      if (c.display === 'none' || c.contentVisibility === 'hidden') return true;
      if (e === el && c.visibility === 'hidden') return true;
      if (Number(c.opacity) === 0) return true;
      if (e.hasAttribute('inert') && !e.closest('[data-gallery-cell]')) return true;
      // A closed <details> shows its summary and nothing else, but its other children still have boxes (SB17).
      if (e.tagName === 'DETAILS' && !e.open && el !== e) {
        const summary = [...e.children].find((k) => k.tagName === 'SUMMARY');
        if (!summary || !(summary === el || summary.contains(el))) return true;
      }
    }
    return false;
  };
  const srOnly = (el, r) => {
    const c = cs(el);
    if (c.clip && c.clip !== 'auto' && /rect\(0(px)?,? ?0(px)?,? ?0(px)?,? ?0(px)?\)/.test(c.clip))
      return true;
    if (c.clipPath && /inset\(50%\)|inset\(100%\)/.test(c.clipPath)) return true;
    return (
      (r.width <= 1 || r.height <= 1) && ['hidden', 'clip'].includes(c.overflowX) && c.position === 'absolute'
    );
  };
  const insideSvg = (el) => el instanceof SVGElement && el.tagName.toLowerCase() !== 'svg';
  const decorative = (el) => {
    const c = cs(el);
    if (c.pointerEvents !== 'none' || el.getAttribute('aria-hidden') !== 'true') return false;
    if (el.matches('svg, img, canvas, video')) return false;
    return !Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent.trim());
  };
  const ownText = (el) => Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent.trim());
  const _isControl = (el) => el.matches('input, textarea, select, button');

  // Opt-outs: data-layout-ok="spill,clip a reason of twelve characters or more"
  const optOuts = [];
  const optReason = (el, rule) => {
    for (let e = el; e; e = e.parentElement) {
      const v = e.getAttribute?.('data-layout-ok');
      if (!v) continue;
      const m = /^([\w,-]+)\s+([\s\S]+)$/.exec(v.trim());
      if (m?.[1].split(',').includes(rule)) return m[2].trim();
    }
    return null;
  };

  const faults = [];
  const add = (rule, el, message, rect, extraTarget = '') => {
    // The neighbours pass judges the component in the middle pane, not the panes beside it (opts.scope).
    if (opts.scope && !el.closest(opts.scope)) return;
    const reason = optReason(el, rule);
    const lab = label(el);
    if (reason) {
      optOuts.push({ rule, reason, label: lab, cell: opts.cell || '' });
      return;
    }
    faults.push({
      rule,
      label: lab,
      target: `${lab}${extraTarget}`,
      message,
      hint: HINTS[rule],
      rect: rect ? pageRect(rect) : null,
      cell: opts.cell || '',
    });
  };

  // Colour: any CSS colour to sRGB with alpha, through a canvas.
  const colourCache = new Map();
  let canvasCtx = null;
  const parseColour = (css) => {
    if (colourCache.has(css)) return colourCache.get(css);
    if (!canvasCtx) {
      const cv = doc.createElement('canvas');
      cv.width = 1;
      cv.height = 1;
      canvasCtx = cv.getContext('2d', { willReadFrequently: true });
    }
    const draw = (bg) => {
      canvasCtx.globalCompositeOperation = 'source-over';
      canvasCtx.fillStyle = bg;
      canvasCtx.fillRect(0, 0, 1, 1);
      canvasCtx.fillStyle = css;
      canvasCtx.fillRect(0, 0, 1, 1);
      return canvasCtx.getImageData(0, 0, 1, 1).data;
    };
    const onBlack = draw('#000');
    const onWhite = draw('#fff');
    // Solve alpha and colour from the same colour on black and on white.
    const alpha =
      1 - (onWhite[0] - onBlack[0] + onWhite[1] - onBlack[1] + onWhite[2] - onBlack[2]) / (3 * 255);
    const a = Math.min(1, Math.max(0, alpha));
    const out =
      a < 0.004 ? { r: 0, g: 0, b: 0, a: 0 } : { r: onBlack[0] / a, g: onBlack[1] / a, b: onBlack[2] / a, a };
    colourCache.set(css, out);
    return out;
  };
  const over = (top, bottom) => {
    const a = top.a + bottom.a * (1 - top.a);
    if (a === 0) return { r: 0, g: 0, b: 0, a: 0 };
    return {
      r: (top.r * top.a + bottom.r * bottom.a * (1 - top.a)) / a,
      g: (top.g * top.a + bottom.g * bottom.a * (1 - top.a)) / a,
      b: (top.b * top.a + bottom.b * bottom.a * (1 - top.a)) / a,
      a,
    };
  };
  const lum = (c) => {
    const f = (v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
  };
  const ratio = (a, b) => {
    const [hi, lo] = lum(a) > lum(b) ? [a, b] : [b, a];
    return (lum(hi) + 0.05) / (lum(lo) + 0.05);
  };
  /** The colour behind an element, or null when a gradient or image makes it unknowable here. */
  const backdrop = (el) => {
    let acc = { r: 0, g: 0, b: 0, a: 0 };
    for (let e = el; e; e = e.parentElement) {
      const c = cs(e);
      if (c.backgroundImage && c.backgroundImage !== 'none') return null;
      acc = over(acc, parseColour(c.backgroundColor));
      if (acc.a >= 0.995) return acc;
    }
    return over(acc, { r: 255, g: 255, b: 255, a: 1 });
  };

  // ---- ops that need no cells -------------------------------------------------
  if (opts.op === 'unmark') {
    for (const m of doc.querySelectorAll(`[${MARK}]`)) m.remove();
    for (const m of doc.querySelectorAll('[data-gallery-seen]')) m.removeAttribute('data-gallery-seen');
    return null;
  }
  if (opts.op === 'mark') {
    for (const f of opts.faults || []) {
      if (!f.rect) continue;
      const box = doc.createElement('div');
      box.setAttribute(MARK, '');
      box.style.cssText = `position:absolute;left:${f.rect.x}px;top:${f.rect.y}px;width:${f.rect.w}px;height:${f.rect.h}px;outline:2px solid #ff1f3d;outline-offset:1px;background:rgba(255,31,61,.12);pointer-events:none;z-index:2147483646`;
      doc.body.appendChild(box);
    }
    return null;
  }
  if (opts.op === 'sentinel') {
    for (const m of doc.querySelectorAll('[data-gallery-sentinel]')) m.remove();
    for (const m of doc.querySelectorAll('[data-gallery-seen]')) m.removeAttribute('data-gallery-seen');
    const screen = opts.cell === 'screen';
    const cell = screen ? doc.body.firstElementChild : doc.querySelector(`[data-cell="${opts.cell}"]`);
    if (!cell) return false;
    const s = doc.createElement('button');
    s.setAttribute('data-gallery-sentinel', '');
    s.setAttribute(MARK, '');
    s.setAttribute('aria-hidden', 'true');
    s.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px';
    cell.parentElement.insertBefore(s, cell);
    s.focus();
    return doc.activeElement === s;
  }

  // ---- which elements are in scope ------------------------------------------------
  const cells = opts.cellSelector ? Array.from(doc.querySelectorAll(opts.cellSelector)) : [doc.body];
  // Layers opened beside the cell (a menu portalled to <body>, the protected layer) belong to it too.
  const portals =
    opts.cellSelector && opts.layers !== false
      ? Array.from(doc.body.children).filter(
          (c) => !c.matches('#g-frame, #g-chrome, script, style, [data-gallery-mark]') && !hidden(c),
        )
      : [];
  const roots = [...cells, ...portals];
  const inScope = (el) => roots.some((r) => r === el || r.contains(el));

  const vw = doc.documentElement.clientWidth;
  const vh = win.innerHeight;
  const GAP = opts.gap ?? 8;

  const LAYER_ROLE =
    '[role=dialog],[role=alertdialog],[role=menu],[role=listbox],[role=tooltip],[role=region]';
  const layerOf = (el) => {
    for (let e = el; e && e !== doc.body; e = e.parentElement) {
      if (e.hasAttribute('data-gallery-cell')) return null;
      const c = cs(e);
      if (c.position === 'fixed') return e;
      if (e.hasAttribute('data-radix-popper-content-wrapper') || e.hasAttribute('data-layer')) return e;
      if (e.matches(LAYER_ROLE) && (c.position === 'absolute' || c.position === 'fixed')) return e;
    }
    return null;
  };

  /** Everything the rules look at: visible, sized, not chrome, not an SVG inner part. */
  const visibleEls = [];
  for (const r of roots) {
    const all = [r, ...r.querySelectorAll('*')];
    for (const el of all) {
      if (SKIP_TAGS.has(el.tagName) || el.closest(CHROME) || insideSvg(el)) continue;
      if (el.hasAttribute('data-gallery-cell')) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width < 0.5 && rect.height < 0.5) continue;
      if (hidden(el) || srOnly(el, rect)) continue;
      visibleEls.push({ el, rect });
    }
  }
  const stats = { elements: visibleEls.length, texts: 0, targets: 0, tabStops: 0 };

  // Focus op: the control that has focus now.
  if (opts.op === 'focus') {
    const el = doc.activeElement;
    if (!el || el === doc.body || el.hasAttribute('data-gallery-sentinel') || !inScope(el))
      return { done: true };
    // A focus trap (a dialog) cycles: the second visit to a control ends the walk.
    if (!opts.recheck) {
      if (el.hasAttribute('data-gallery-seen')) return { done: true };
      el.setAttribute('data-gallery-seen', '');
    }
    const r = el.getBoundingClientRect();
    const c = cs(el);
    const info = { label: label(el), done: false };
    if (!el.matches(':focus-visible')) return { ...info, skipped: 'not :focus-visible' };
    // The ring arrives by a short animation (base.css focus-in, from a transparent ring 6px out). Judge where it
    // ends up: WebKit can keep the first frame's style for a while after the animation has finished, and a ring
    // that is not there yet is not a ring that is missing.
    el.style.setProperty('animation', 'none');
    const ow = px(c.outlineWidth);
    const outlineOn = c.outlineStyle !== 'none' && ow >= 1.9 && parseColour(c.outlineColor).a > 0.1;
    // An outline pulled fully inside the border box (offset of minus its width or more) sits on the control's own face.
    const outlineInside = outlineOn && px(c.outlineOffset) <= -ow + 0.5;
    // box-shadow list: split at top-level commas.
    const layers = [];
    let depth = 0;
    let cur = '';
    for (const ch of c.boxShadow === 'none' ? '' : c.boxShadow) {
      if (ch === '(') depth++;
      if (ch === ')') depth--;
      if (ch === ',' && depth === 0) {
        layers.push(cur.trim());
        cur = '';
      } else cur += ch;
    }
    if (cur.trim()) layers.push(cur.trim());
    let shadowRing = null;
    for (const l of layers) {
      const inset = /\binset\b/.test(l);
      const colourText =
        /(rgba?\([^)]*\)|color\([^)]*\)|oklch\([^)]*\)|oklab\([^)]*\)|hsla?\([^)]*\)|#[0-9a-f]{3,8})/i.exec(
          l,
        )?.[0];
      const nums = (l.replace(colourText || '', '').match(/-?\d*\.?\d+px/g) || []).map(px);
      const [ox = 0, oy = 0, blur = 0, spread = 0] = nums;
      if (
        blur <= 1 &&
        Math.abs(spread) >= 1.9 &&
        Math.abs(ox) <= spread &&
        Math.abs(oy) <= spread &&
        colourText
      ) {
        const col = parseColour(colourText);
        if (col.a > 0.1) shadowRing = { inset, spread: Math.abs(spread), col };
      }
    }
    const forced = Boolean(opts.forced);
    const ring = outlineOn
      ? {
          inset: outlineInside,
          ext: Math.max(0, px(c.outlineOffset) + ow),
          col: parseColour(c.outlineColor),
          kind: 'outline',
        }
      : !forced && shadowRing
        ? {
            inset: shadowRing.inset,
            ext: shadowRing.inset ? 0 : shadowRing.spread,
            col: shadowRing.col,
            kind: 'shadow',
          }
        : null;
    if (!ring) {
      const why = forced
        ? 'only an outline shows under forced colours (a box-shadow ring is dropped)'
        : 'it has no outline of 2px or more and no ring shadow';
      return {
        ...info,
        rule: 'focus',
        target: label(el),
        message: `${label(el)} shows no focus ring: ${why}`,
        hint: HINTS.focus,
        rect: pageRect(r),
        skippedBy: optReason(el, 'focus'),
      };
    }
    // A clip-path on the control itself cuts its own outer ring off (DX3: the ring sits inside the clip, as an inset shadow).
    if (ring.ext > 0 && c.clipPath && c.clipPath !== 'none')
      return {
        ...info,
        rule: 'focus',
        target: `${label(el)} (ring clipped)`,
        message: `${label(el)} has a focus ring outside its own clip-path, which cuts it off: draw it inset`,
        hint: HINTS.focus,
        rect: pageRect(r),
        skippedBy: optReason(el, 'focus'),
      };
    // Clipped by an ancestor?
    if (ring.ext > 0) {
      let reached = c.position !== 'absolute';
      for (let a = el.parentElement; a; a = a.parentElement) {
        const ac = cs(a);
        if (!reached) {
          if (ac.position !== 'static') reached = true;
          else continue;
        }
        const clips =
          ['hidden', 'clip', 'auto', 'scroll'].some((o) => ac.overflowX === o || ac.overflowY === o) ||
          (ac.clipPath && ac.clipPath !== 'none');
        if (!clips || a === doc.body || a === doc.documentElement || a.hasAttribute('data-gallery-cell'))
          continue;
        const ar = a.getBoundingClientRect();
        const e = ring.ext;
        if (
          r.left - e < ar.left - 0.5 ||
          r.right + e > ar.right + 0.5 ||
          r.top - e < ar.top - 0.5 ||
          r.bottom + e > ar.bottom + 0.5
        )
          return {
            ...info,
            rule: 'focus',
            target: `${label(el)} (ring clipped)`,
            message: `${label(el)} has a focus ring that ${label(a)} clips`,
            hint: HINTS.focus,
            rect: pageRect(r),
            skippedBy: optReason(el, 'focus'),
          };
      }
    }
    // Contrast against what is behind it.
    const bg = backdrop(ring.inset ? el : el.parentElement || el);
    if (bg) {
      const ringOnBg = over(ring.col, bg);
      const cr = ratio(ringOnBg, bg);
      if (cr < 3)
        return {
          ...info,
          rule: 'focus',
          target: `${label(el)} (ring contrast)`,
          message: `${label(el)} has a focus ring at ${round(cr)}:1 against its background; 3:1 is the floor`,
          hint: HINTS.focus,
          rect: pageRect(r),
          skippedBy: optReason(el, 'focus'),
        };
    }
    return { ...info, ok: true };
  }

  // ---- the static rules --------------------------------------------------------------
  const enabled = new Set(opts.rules || RULES);
  // The standing oversight list (DX5) is about the component, not the dial profile it is drawn under: the runner
  // asks for it in the base look and the neighbours pass only (opts.dx5), so a variant does not repeat each fault.
  if (opts.dx5 === false)
    for (const r of ['truncated', 'hover-only', 'scroll-chain', 'cursor', 'voice', 'voice-case'])
      enabled.delete(r);

  // Opt-outs themselves must be well formed.
  for (const r of roots)
    for (const el of [r, ...r.querySelectorAll('[data-layout-ok]')]) {
      const v = el.getAttribute?.('data-layout-ok');
      if (!v) continue;
      const m = /^([\w,-]+)\s+([\s\S]+)$/.exec(v.trim());
      const names = m ? m[1].split(',') : [];
      if (!m || m[2].trim().length < 12 || names.some((n) => !RULES.includes(n)))
        faults.push({
          rule: 'optout',
          label: label(el),
          target: `${label(el)} [data-layout-ok]`,
          message: `data-layout-ok="${v.slice(0, 60)}" needs a rule from the list and a reason of 12+ characters`,
          hint: HINTS.optout,
          rect: pageRect(el.getBoundingClientRect()),
          cell: opts.cell || '',
        });
    }

  const scrolls = (c, axis) => ['auto', 'scroll'].includes(axis === 'x' ? c.overflowX : c.overflowY);
  const clipsAxis = (c, axis) => ['hidden', 'clip'].includes(axis === 'x' ? c.overflowX : c.overflowY);

  /** The box an element is laid out in: its parent, or its containing block when positioned out of flow. */
  const containerOf = (el, c) => {
    if (c.position === 'absolute') {
      for (let p = el.parentElement; p; p = p.parentElement) {
        const pc = cs(p);
        if (
          pc.position !== 'static' ||
          pc.transform !== 'none' ||
          pc.translate !== 'none' ||
          pc.filter !== 'none' ||
          /layout|paint|strict|content/.test(pc.contain) ||
          pc.containerType !== 'normal'
        )
          return p;
      }
      return null;
    }
    for (let p = el.parentElement; p; p = p.parentElement) {
      const d = cs(p).display;
      if (d !== 'contents' && d !== 'inline') return p;
    }
    return null;
  };

  // spill
  if (enabled.has('spill')) {
    for (const { el, rect } of visibleEls) {
      if (roots.includes(el)) continue;
      const c = cs(el);
      if (c.position === 'fixed' || decorative(el) || layerOf(el) !== layerOf(el.parentElement || el))
        continue;
      // The parts of a layered drawing (the mark) move inside the drawing's own box by design.
      if (el.parentElement?.hasAttribute('data-layered')) continue;
      const p = containerOf(el, c);
      if (!p || !roots.some((r) => r === p || r.contains(p))) continue;
      const pc = cs(p);
      const pr = p.getBoundingClientRect();
      // inline axis: always, unless the container scrolls sideways
      if (!scrolls(pc, 'x') && pr.width >= 1) {
        const left = pr.left - rect.left;
        const right = rect.right - pr.right;
        const fullyOutside = rect.right <= pr.left || rect.left >= pr.right;
        if ((left > TOL || right > TOL) && !(clipsAxis(pc, 'x') && fullyOutside))
          add(
            'spill',
            el,
            `${label(el)} runs ${round(Math.max(left, right))}px past the ${right >= left ? 'right' : 'left'} of ${label(p)}${snip(el) ? ` ("${snip(el, 24)}")` : ''}`,
            rect,
          );
      }
      // block axis: only where the container cuts what is below it
      if (clipsAxis(pc, 'y') && !scrolls(pc, 'y') && pr.height >= 1) {
        const top = pr.top - rect.top;
        const bottom = rect.bottom - pr.bottom;
        const fullyOutside = rect.bottom <= pr.top || rect.top >= pr.bottom;
        if ((top > TOL || bottom > TOL) && !fullyOutside)
          add(
            'spill',
            el,
            `${label(el)} is cut off ${round(Math.max(top, bottom))}px ${bottom >= top ? 'below' : 'above'} ${label(p)}`,
            rect,
            ' (block)',
          );
      }
    }
  }

  // Text runs, painted: each rect cut down to every ancestor that clips it.
  const runs = [];
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const t = n.textContent.trim();
    const el = n.parentElement;
    if (!t || !el || SKIP_TAGS.has(el.tagName) || !inScope(el) || el.closest(CHROME)) continue;
    const er = el.getBoundingClientRect();
    if (hidden(el) || srOnly(el, er)) continue;
    const range = doc.createRange();
    range.selectNodeContents(n);
    for (const r of range.getClientRects()) {
      if (r.width < 2 || r.height < 4) continue;
      let l = r.left;
      let rt = r.right;
      let tp = r.top;
      let bt = r.bottom;
      for (let e = el; e && e !== doc.body; e = e.parentElement) {
        const c = cs(e);
        const cx = ['hidden', 'clip', 'auto', 'scroll'].includes(c.overflowX);
        const cy = ['hidden', 'clip', 'auto', 'scroll'].includes(c.overflowY);
        if (!cx && !cy) continue;
        const b = e.getBoundingClientRect();
        if (cx) {
          l = Math.max(l, b.left);
          rt = Math.min(rt, b.right);
        }
        if (cy) {
          tp = Math.max(tp, b.top);
          bt = Math.min(bt, b.bottom);
        }
      }
      runs.push({ el, text: t, raw: r, l, r: rt, t: tp, b: bt, size: px(cs(el).fontSize) });
    }
    stats.texts++;
  }

  // spill (text): painted text that leaves the box that holds it
  if (enabled.has('spill')) {
    const seenBoxes = new Set();
    for (const run of runs) {
      let p = run.el;
      while (p && p !== doc.body && ['inline', 'contents'].includes(cs(p).display)) p = p.parentElement;
      if (!p || seenBoxes.has(p)) continue;
      const pc = cs(p);
      if (scrolls(pc, 'x') || clipsAxis(pc, 'x')) continue;
      const pr = p.getBoundingClientRect();
      if (pr.width < 1) continue;
      const excess = Math.max(pr.left - run.raw.left, run.raw.right - pr.right);
      if (excess > TOL) {
        seenBoxes.add(p);
        add(
          'spill',
          run.el,
          `text "${run.text.slice(0, 28)}" in ${label(p)} runs ${round(excess)}px past its box`,
          run.raw,
          ' (text)',
        );
      }
    }
  }

  // clip: text cut off with nothing to say so
  if (enabled.has('clip')) {
    for (const { el, rect } of visibleEls) {
      if (!(ownText(el) || el.matches('button')) || el.matches('input, textarea, select')) continue;
      const c = cs(el);
      if (c.display === 'inline' || el.matches('svg')) continue;
      const clamped = c.webkitLineClamp && c.webkitLineClamp !== 'none';
      if (clipsAxis(c, 'x') && el.scrollWidth > el.clientWidth + 1 && !clamped) {
        if (c.textOverflow !== 'ellipsis') {
          add(
            'clip',
            el,
            `${label(el)} cuts text off sideways: "${snip(el)}" (${el.scrollWidth}px in ${el.clientWidth}px)`,
            rect,
          );
        } else {
          const text = (el.textContent || '').trim();
          const avg = el.scrollWidth / Math.max(1, text.length);
          const shown = Math.floor(el.clientWidth / Math.max(1, avg));
          if (text.length > 6 && shown < 6)
            add(
              'clip',
              el,
              `${label(el)} shows only about ${Math.max(0, shown)} characters of "${snip(el, 24)}" before the ellipsis`,
              rect,
              ' (ellipsis)',
            );
        }
      }
      if (
        clipsAxis(c, 'y') &&
        el.scrollHeight > el.clientHeight + 1 &&
        !clamped &&
        c.whiteSpace !== 'nowrap' &&
        el.clientHeight > 1
      )
        add(
          'clip',
          el,
          `${label(el)} cuts text off below: "${snip(el)}" (${el.scrollHeight}px in ${el.clientHeight}px)`,
          rect,
          ' (block)',
        );
    }
  }

  // overlap: content boxes in one layer that sit on each other
  if (enabled.has('overlap')) {
    const boxes = [];
    for (const run of runs) {
      if (run.r - run.l < 3 || run.b - run.t < 5) continue;
      boxes.push({
        el: run.el,
        what: `"${run.text.slice(0, 24)}"`,
        l: run.l,
        r: run.r,
        t: run.t,
        b: run.b,
        layer: layerOf(run.el),
      });
    }
    for (const { el, rect } of visibleEls) {
      if (
        !el.matches(
          'button, input, textarea, select, img, svg, canvas, video, progress, meter, iframe, [role=img]',
        )
      )
        continue;
      if (decorative(el)) continue;
      // A layered drawing (the mark) is stacked parts of one picture: its first part stands for the whole.
      if (el.parentElement?.hasAttribute('data-layered') && el !== el.parentElement.firstElementChild)
        continue;
      let l = rect.left;
      let r = rect.right;
      let t = rect.top;
      let b = rect.bottom;
      for (let e = el.parentElement; e && e !== doc.body; e = e.parentElement) {
        const c = cs(e);
        if (['hidden', 'clip', 'auto', 'scroll'].includes(c.overflowX)) {
          const eb = e.getBoundingClientRect();
          l = Math.max(l, eb.left);
          r = Math.min(r, eb.right);
        }
        if (['hidden', 'clip', 'auto', 'scroll'].includes(c.overflowY)) {
          const eb = e.getBoundingClientRect();
          t = Math.max(t, eb.top);
          b = Math.min(b, eb.bottom);
        }
      }
      if (r - l < 3 || b - t < 3) continue;
      const nm = (el.getAttribute('aria-label') || snip(el, 20) || '').slice(0, 20);
      boxes.push({
        el,
        what: `${el.tagName.toLowerCase()}${nm ? ` "${nm}"` : ''}`,
        l,
        r,
        t,
        b,
        layer: layerOf(el),
      });
    }
    boxes.sort((x, y) => x.l - y.l);
    const done = new Set();
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i];
        const c = boxes[j];
        if (c.l >= a.r - 2) break;
        if (a.layer !== c.layer) continue;
        if (a.el === c.el || a.el.contains(c.el) || c.el.contains(a.el)) continue;
        // A sticky bar (a dialog's answer buttons) lies over what scrolls beneath it by design, and the bar has an
        // opaque face: that is a scroll position, not a layout fault.
        const stickyOf = (n) => {
          for (let e = n instanceof Element ? n : n.parentElement; e && e !== doc.body; e = e.parentElement)
            if (cs(e).position === 'sticky') return e;
          return null;
        };
        const sa = stickyOf(a.el);
        const sc = stickyOf(c.el);
        if ((sa && !sc) || (sc && !sa)) continue;
        const w = Math.min(a.r, c.r) - Math.max(a.l, c.l);
        const h = Math.min(a.b, c.b) - Math.max(a.t, c.t);
        if (w <= 2 || h <= 2) continue;
        // The offline banner lies over whatever is under it, and what is under it varies (a scroll, a row that has
        // loaded): it is one fault, named by the banner.
        const named = (l) => (l.includes('.conn-banner') ? '.conn-banner' : l);
        const key = [named(label(a.el)), named(label(c.el))].sort().join(' | ');
        if (done.has(key)) continue;
        done.add(key);
        if (opts.scope && !(a.el.closest(opts.scope) || c.el.closest(opts.scope))) continue;
        if (optReason(a.el, 'overlap') || optReason(c.el, 'overlap')) {
          optOuts.push({
            rule: 'overlap',
            reason: optReason(a.el, 'overlap') || optReason(c.el, 'overlap'),
            label: key,
            cell: opts.cell || '',
          });
          continue;
        }
        faults.push({
          rule: 'overlap',
          label: key,
          target: key,
          message: `${a.what} (${label(a.el)}) sits on ${c.what} (${label(c.el)}) by ${round(w)}x${round(h)}px`,
          hint: HINTS.overlap,
          rect: pageRect({ left: Math.max(a.l, c.l), top: Math.max(a.t, c.t), width: w, height: h }),
          cell: opts.cell || '',
        });
      }
    }
  }

  // hscroll
  if (enabled.has('hscroll')) {
    const de = doc.documentElement;
    // Interface zoom is CSS `zoom` on <body>, and body.scrollWidth is in its zoomed units: bring it back to window pixels.
    const zoom = Number.parseFloat(cs(doc.body).zoom) || 1;
    const content = Math.max(de.scrollWidth, doc.body.scrollWidth * zoom);
    if (content > de.clientWidth + TOL)
      faults.push({
        rule: 'hscroll',
        label: 'page',
        target: 'page',
        message: `the page scrolls sideways: ${Math.round(content)}px of content in a ${de.clientWidth}px window`,
        hint: HINTS.hscroll,
        rect: null,
        cell: opts.cell || '',
      });
  }

  // backdrop: at most MAX_BACKDROP surfaces blur what is behind them
  if (enabled.has('backdrop')) {
    const blurred = visibleEls.filter(({ el }) => {
      const c = cs(el);
      const v = c.backdropFilter || c.webkitBackdropFilter;
      return v && v !== 'none';
    });
    if (blurred.length > MAX_BACKDROP) {
      const over = blurred[MAX_BACKDROP];
      add(
        'backdrop',
        over.el,
        `${blurred.length} surfaces blur what is behind them (backdrop-filter); the most on one screen is ${MAX_BACKDROP}`,
        over.rect,
        ` [${blurred.length}]`,
      );
    }
  }

  // onscreen: layers inside the window, uncovered
  if (enabled.has('onscreen')) {
    const seen = new Set();
    for (const { el } of visibleEls) {
      const layer = layerOf(el);
      if (!layer || seen.has(layer)) continue;
      seen.add(layer);
      if (layer.matches('[role=region]') && !layer.matches('[data-layer]') && cs(layer).position !== 'fixed')
        continue;
      const lr = layer.getBoundingClientRect();
      const lc = cs(layer);
      if (
        lc.pointerEvents === 'none' &&
        layer.hasAttribute('data-radix-popper-content-wrapper') === false &&
        lr.width >= vw - 1
      )
        continue;
      if (lr.width >= vw - 1 && lr.height >= vh - 1) continue; // a scrim
      if (lr.width < 1 || lr.height < 1) continue;
      // A window over the workspace's tiles: it must sit wholly inside the workspace; other windows may cover it.
      const room = layer.parentElement?.closest('[data-layer-room]');
      if (room) {
        const rr = room.getBoundingClientRect();
        const past = [];
        if (lr.left < rr.left - TOL) past.push(`${round(rr.left - lr.left)}px past its left`);
        if (lr.top < rr.top - TOL) past.push(`${round(rr.top - lr.top)}px past its top`);
        if (lr.right > rr.right + TOL) past.push(`${round(lr.right - rr.right)}px past its right`);
        if (lr.bottom > rr.bottom + TOL) past.push(`${round(lr.bottom - rr.bottom)}px past its bottom`);
        if (past.length)
          add('onscreen', layer, `${label(layer)} sits outside ${label(room)}: ${past.join(', ')}`, lr);
        continue;
      }
      const off = [];
      if (lr.left < GAP - TOL) off.push(`${round(GAP - lr.left)}px past the left gap`);
      if (lr.top < GAP - TOL) off.push(`${round(GAP - lr.top)}px past the top gap`);
      if (lr.right > vw - GAP + TOL) off.push(`${round(lr.right - (vw - GAP))}px past the right gap`);
      if (lr.bottom > vh - GAP + TOL) off.push(`${round(lr.bottom - (vh - GAP))}px past the bottom gap`);
      if (off.length) {
        add(
          'onscreen',
          layer,
          `${label(layer)} (${round(lr.width)}x${round(lr.height)} in a ${vw}x${vh} window) is ${off.join(', ')}${lr.height > vh - 2 * GAP ? ' and is taller than the window' : ''}`,
          lr,
        );
        continue;
      }
      if (lc.pointerEvents !== 'none') {
        const pts = [
          [lr.left + lr.width / 2, lr.top + lr.height / 2],
          [lr.left + 10, lr.top + 10],
          [lr.right - 10, lr.top + 10],
          [lr.left + 10, lr.bottom - 10],
          [lr.right - 10, lr.bottom - 10],
        ];
        for (const [x, y] of pts) {
          if (x < 0 || y < 0 || x >= vw || y >= vh || lr.width < 24 || lr.height < 24) continue;
          const hit = doc.elementFromPoint(x, y);
          if (hit && !(layer === hit || layer.contains(hit) || hit.contains(layer))) {
            add(
              'onscreen',
              layer,
              `${label(layer)} is covered at (${Math.round(x)}, ${Math.round(y)}) by ${label(hit)}`,
              lr,
              ' (covered)',
            );
            break;
          }
        }
      }
    }
  }

  // text-size
  if (enabled.has('text-size') && opts.textSize !== false) {
    const MIN = opts.textMin ?? 13;
    const META = opts.metaMin ?? 12;
    const BADGE = opts.badgeMin ?? 11;
    const seen = new Set();
    // What counts as meta (12px) and as a badge or counter (11px): the data-text attribute says it outright;
    // the class names below are how the existing styles already name them (a source's "PDF · 18 pages", a tag, a key cap).
    const META_SEL =
      '[data-text="meta"], time, small, .meta, .timestamp, [class*="__meta"], [class*="__time"], [class*="__when"]';
    const BADGE_SEL =
      '[data-text="badge"], .badge, .tag, .count, .counter, kbd, [class*="badge"], [class*="__count"], [class*="kbd"]';
    const check = (el, text) => {
      if (el.closest('svg')) return;
      const size = px(cs(el).fontSize);
      const tagged = el.closest('[data-text]')?.getAttribute('data-text');
      const kind =
        tagged === 'badge' || (!tagged && el.closest(BADGE_SEL))
          ? 'badge'
          : tagged === 'meta' || (!tagged && el.closest(META_SEL))
            ? 'meta'
            : 'text';
      const floor = kind === 'badge' ? BADGE : kind === 'meta' ? META : MIN;
      if (size < floor - 0.01 && !seen.has(label(el))) {
        seen.add(label(el));
        add(
          'text-size',
          el,
          `${label(el)} is ${round(size)}px ${kind === 'text' ? 'text' : kind}; the floor is ${floor}px: "${text.slice(0, 28)}"`,
          el.getBoundingClientRect(),
        );
      }
    };
    for (const run of runs) check(run.el, run.text);
    for (const { el } of visibleEls)
      if (el.matches('input, textarea, select') && (el.value || el.getAttribute('placeholder')))
        check(el, String(el.value || el.getAttribute('placeholder')));
  }

  // tap
  if (enabled.has('tap')) {
    const coarse = opts.pointer === 'coarse';
    const large = doc.documentElement.dataset.targets === 'large';
    const min = large ? 44 : coarse ? 40 : 24;
    const SEL =
      'a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=link], [role=tab], [role=switch], [role=checkbox], [role=radio], [role=menuitem], [role=menuitemcheckbox], [role=menuitemradio], [role=option], [role=slider], [role=combobox]';
    const targets = [];
    for (const { el } of visibleEls) {
      if (!el.matches(SEL) || el.matches(':disabled') || el.getAttribute('aria-disabled') === 'true')
        continue;
      // an inline link inside a sentence is exempt (WCAG 2.5.8)
      if (
        el.matches('a') &&
        cs(el).display === 'inline' &&
        Array.from(el.parentElement?.childNodes || []).some(
          (n) => n !== el && n.nodeType === 3 && n.textContent.trim(),
        )
      )
        continue;
      targets.push(el);
    }
    stats.targets = targets.length;
    const startX = win.scrollX;
    const startY = win.scrollY;
    const centres = [];
    const measured = targets.map((el) => {
      let r = el.getBoundingClientRect();
      if (r.top < 0 || r.bottom > vh || r.left < 0 || r.right > vw) {
        el.scrollIntoView({ block: 'center', inline: 'center' });
        r = el.getBoundingClientRect();
      }
      const labelEl = el.matches('input') ? el.labels?.[0] : null;
      const owns = (n) =>
        Boolean(n) && (n === el || el.contains(n) || (labelEl && (n === labelEl || labelEl.contains(n))));
      // A control inside the viewport can still sit below the fold of an inner scroller: bring it into view
      // before reading what is at its centre, or the hit area is measured as the bare box.
      {
        const px0 = r.left + r.width / 2;
        const py0 = r.top + r.height / 2;
        if (px0 >= 0 && py0 >= 0 && px0 < vw && py0 < vh && !owns(doc.elementFromPoint(px0, py0))) {
          el.scrollIntoView({ block: 'center', inline: 'center' });
          r = el.getBoundingClientRect();
        }
      }
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      let w = r.width;
      let h = r.height;
      if (cx >= 0 && cy >= 0 && cx < vw && cy < vh && owns(doc.elementFromPoint(cx, cy))) {
        const run = (dx, dy) => {
          let n = 0;
          for (let s = 1; s <= 32; s++) {
            const x = cx + dx * s;
            const y = cy + dy * s;
            if (x < 0 || y < 0 || x >= vw || y >= vh || !owns(doc.elementFromPoint(x, y))) break;
            n = s;
          }
          return n;
        };
        w = Math.max(w, run(1, 0) + run(-1, 0) + 1);
        h = Math.max(h, run(0, 1) + run(0, -1) + 1);
      }
      centres.push({ el, cx, cy });
      return { el, w, h, r };
    });
    win.scrollTo(startX, startY);
    for (const m of measured) {
      if (m.w >= min - 0.5 && m.h >= min - 0.5) continue;
      // spacing exception (fine pointer only): no other target within 24px
      if (!coarse && !large) {
        const me = centres.find((c) => c.el === m.el);
        const crowded = centres.some((c) => c.el !== m.el && Math.hypot(c.cx - me.cx, c.cy - me.cy) < 24);
        if (!crowded && m.w >= 1 && m.h >= 1) continue;
      }
      const name = (
        m.el.getAttribute('aria-label') ||
        snip(m.el, 24) ||
        m.el.getAttribute('title') ||
        ''
      ).slice(0, 24);
      add(
        'tap',
        m.el,
        `${label(m.el)}${name ? ` ("${name}")` : ''} is a ${round(m.w)}x${round(m.h)} target; the floor is ${min}x${min} (${large ? 'large targets' : coarse ? 'touch' : 'fine pointer'})`,
        m.r,
        ` [${large ? 'large' : coarse ? 'coarse' : 'fine'}]`,
      );
    }
  }

  // ---- DX5: the standing oversight list ------------------------------------------------
  // truncated: text that is cut with an ellipsis or a line clamp, and no way to read all of it
  if (enabled.has('truncated')) {
    const tipped = (el) => {
      let n = 0;
      for (let e = el; e && n < 4; e = e.parentElement, n++) {
        if (e.hasAttribute('title') || e.hasAttribute('data-tooltip')) return true;
        // A Radix tooltip trigger carries data-state while closed; a menu or dialog trigger also says it opens one.
        const st = e.getAttribute('data-state');
        if (
          st &&
          /^(closed|delayed-open|instant-open)$/.test(st) &&
          !e.hasAttribute('aria-haspopup') &&
          e.getAttribute('aria-expanded') === null
        )
          return true;
        if (e.hasAttribute('data-gallery-cell')) break;
      }
      return false;
    };
    for (const { el, rect } of visibleEls) {
      if (!ownText(el) || el.matches('input, textarea, select')) continue;
      const c = cs(el);
      if (c.display === 'inline') continue;
      const clamp = c.webkitLineClamp && c.webkitLineClamp !== 'none';
      const cutX = c.textOverflow === 'ellipsis' && clipsAxis(c, 'x') && el.scrollWidth > el.clientWidth + 1;
      const cutY = clamp && el.scrollHeight > el.clientHeight + 1;
      if ((cutX || cutY) && !tipped(el))
        add(
          'truncated',
          el,
          `${label(el)} cuts "${snip(el)}" short with an ellipsis and offers no title or tooltip to read it all`,
          rect,
        );
    }
  }

  // hover-only: a control revealed by :hover that stays hidden when the keyboard reaches it
  if (enabled.has('hover-only') && opts.hoverOnly !== false) {
    const sheets = doc.styleSheets;
    const cached = win.__galleryRevealers;
    let revealers = cached && cached.n === sheets.length ? cached.list : null;
    if (!revealers) {
      revealers = [];
      const walk = (list) => {
        for (const r of list) {
          if (r.cssRules && !r.selectorText) {
            try {
              walk(r.cssRules);
            } catch {
              /* a cross-origin sheet */
            }
            continue;
          }
          if (!r.selectorText || !r.style || !r.selectorText.includes(':hover')) continue;
          if (!r.style.getPropertyValue('opacity') && !r.style.getPropertyValue('visibility')) continue;
          for (const part of r.selectorText.split(',')) {
            if (!part.includes(':hover')) continue;
            const base = part.replace(/:hover/g, '').trim();
            if (base) revealers.push(base);
          }
        }
      };
      for (const sh of sheets) {
        try {
          walk(sh.cssRules);
        } catch {
          /* a cross-origin sheet */
        }
      }
      win.__galleryRevealers = { n: sheets.length, list: revealers };
    }
    const faint = (e) => {
      const c = cs(e);
      return Number(c.opacity) < 0.05 || c.visibility === 'hidden';
    };
    const matchesAny = (e) =>
      revealers.some((s) => {
        try {
          return e.matches(s);
        } catch {
          return false;
        }
      });
    const FOCUSABLE =
      'button, a[href], input:not([type=hidden]), select, textarea, summary, [role=button], [role=menuitem]';
    const hoverSeen = new Set();
    for (const r of roots)
      for (const el of r.querySelectorAll(FOCUSABLE)) {
        if (el.closest(CHROME) || el.matches(':disabled') || el.getAttribute('tabindex') === '-1') continue;
        // Not drawn at all (inside a closed tab or a display: none part): no pointer or key reaches it, so it is not this fault.
        if (!el.getClientRects().length) continue;
        const list = [];
        for (let e = el; e && e !== doc.body; e = e.parentElement) list.push(e);
        if (!list.some(faint)) continue;
        // Inside a closed fold or tab (an ancestor that is visibility: hidden and no :hover rule reveals): nothing
        // there is reached by the keyboard or the pointer until it is opened, so it is not this fault.
        if (
          list
            .slice(1)
            .some(
              (e) =>
                cs(e).visibility === 'hidden' &&
                !matchesAny(e) &&
                (!e.parentElement || cs(e.parentElement).visibility !== 'hidden'),
            )
        )
          continue;
        // Only what a :hover rule reveals: something hidden for another reason (an enter animation) is not this fault.
        const rev = list.find((e) => faint(e) && matchesAny(e));
        if (!rev || cs(rev).display === 'none' || hoverSeen.has(rev)) continue;
        const keep = list.map((e) => e.style.getPropertyValue('transition'));
        for (const e of list) e.style.setProperty('transition', 'none', 'important');
        const before = doc.activeElement;
        el.focus({ preventScroll: true });
        const reached = doc.activeElement === el && !list.some(faint);
        el.blur();
        if (before && before !== doc.body && before.focus) before.focus({ preventScroll: true });
        list.forEach((e, i) => {
          if (keep[i]) e.style.setProperty('transition', keep[i]);
          else e.style.removeProperty('transition');
        });
        if (reached) continue;
        hoverSeen.add(rev);
        add(
          'hover-only',
          el,
          `${label(el)} ("${(el.getAttribute('aria-label') || snip(el, 20) || el.getAttribute('title') || '').slice(0, 20)}") appears only on hover: it stays hidden when the keyboard reaches it`,
          rev.getBoundingClientRect(),
        );
      }
  }

  // scroll-chain: an inner scroll area that hands the rest of a flick to what is behind it
  if (enabled.has('scroll-chain')) {
    for (const { el, rect } of visibleEls) {
      if (roots.includes(el) || el.matches('input, textarea, select')) continue;
      const c = cs(el);
      if (scrolls(c, 'y') && el.scrollHeight > el.clientHeight + 1 && c.overscrollBehaviorY === 'auto')
        add(
          'scroll-chain',
          el,
          `${label(el)} scrolls (${el.scrollHeight}px in ${el.clientHeight}px) and lets a flick at its end move what is behind it: overscroll-behavior is auto`,
          rect,
        );
    }
  }

  // cursor: the right cursor on controls, enabled and disabled
  if (enabled.has('cursor')) {
    const SEL =
      'button, [role=button], [role=tab], [role=switch], [role=checkbox], [role=radio], summary, a[href], input[type=checkbox], input[type=radio], input[type=button], input[type=submit], input[type=range]';
    for (const { el, rect } of visibleEls) {
      if (!el.matches(SEL)) continue;
      const c = cs(el);
      if (c.pointerEvents === 'none') continue;
      const off = el.matches(':disabled') || el.getAttribute('aria-disabled') === 'true';
      const cur = c.cursor;
      if (off) {
        if (cur === 'pointer')
          add(
            'cursor',
            el,
            `${label(el)} is disabled and still shows the pointing hand`,
            rect,
            ' (disabled)',
          );
      } else if (
        (cur === 'default' || (cur === 'auto' && !el.matches('a[href]'))) &&
        !el.closest('[role=menu], [role=listbox], [role=menubar]')
      )
        add(
          'cursor',
          el,
          `${label(el)} is a control and shows the plain arrow (cursor: ${cur})`,
          rect,
          ' (enabled)',
        );
    }
  }

  // voice: a word list, not a model
  if ((enabled.has('voice') || enabled.has('voice-case')) && opts.data !== 'hard') {
    const said = new Set();
    const EM = String.fromCharCode(0x2014);
    const NAMES = /NVX Ancile|Claude Code|Open Notebook|Google Drive|Hugging Face|Open Router|Run Pod/g;
    const say = (rule, el, message, tag) => {
      const k = `${rule}${label(el)}${tag}`;
      if (said.has(k)) return;
      said.add(k);
      add(rule, el, message, el.getBoundingClientRect(), tag);
    };
    const CAP = /^[A-Z][\w'’-]*$/;
    const SMALL = /^(of|the|and|to|a|an|in|on|for|or|with|by|at)$/;
    for (const run of runs) {
      const t = run.text;
      // What people wrote, code and key caps are not the product's voice.
      if (run.el.closest('[data-user-text], code, pre, kbd, textarea, [contenteditable=true]')) continue;
      if (enabled.has('voice')) {
        // A lone dash is the "no value" placeholder in a table cell, not a sentence.
        if (t.includes(EM) && t.trim() !== EM)
          say(
            'voice',
            run.el,
            `"${t.slice(0, 40)}" has an em dash: UI copy uses a comma, a colon or a full stop`,
            ' (em dash)',
          );
        if (/\bclick here\b/i.test(t))
          say(
            'voice',
            run.el,
            `"${t.slice(0, 40)}" says "click here": say where the link goes`,
            ' (click here)',
          );
        if (/^submit$/i.test(t) && run.el.closest('button, [role=button]'))
          say(
            'voice',
            run.el,
            'a button says "Submit": say what happens ("Send message", "Save changes")',
            ' (submit)',
          );
      }
      if (enabled.has('voice-case')) {
        const words = t.replace(NAMES, '').split(/\s+/).filter(Boolean);
        const caps = words.filter((w) => CAP.test(w) && !/^[A-Z0-9]+$/.test(w));
        if (
          words.length >= 3 &&
          words.length <= 8 &&
          caps.length >= 3 &&
          words.every((w) => CAP.test(w) || SMALL.test(w)) &&
          !/[.!?]$/.test(t)
        )
          say(
            'voice-case',
            run.el,
            `"${t.slice(0, 40)}" is in title case: UI copy is sentence case`,
            ' (title case)',
          );
      }
    }
  }

  return { faults, optOuts, stats };
}
