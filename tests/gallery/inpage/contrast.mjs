/**
 * ------------------------------------------------------------------
 *  Title    |  Rendered-pixel contrast (in the page)
 *  Ref      |  ST1 §13 "Acceptance for the build" (ST1e) · tests/gallery/specs/light.spec.ts
 *  ID       |  tests/gallery
 * ------------------------------------------------------------------
 *  Purpose  |  Measure what a person sees, not what the tokens say:
 *           |  for every piece of text on the page, the contrast of its
 *           |  colour against the pixels that are actually under it,
 *           |  with the text itself made transparent first so only the
 *           |  background is measured, and the worst 5% of the pixels
 *           |  under each text box counted.
 *  How      |  Two functions, each run inside the page by Playwright
 *           |  (they must not close over anything):
 *           |    textBoxes()      every visible text run: its box
 *           |                     clipped to what its ancestors show,
 *           |                     its colour and size.
 *           |    measure(boxes, png)  draws the screenshot (taken with
 *           |                     the text transparent) onto a canvas and
 *           |                     returns, per box, the mean contrast of
 *           |                     the worst 5% of pixels.
 *  Note     |  Body text is 13 px and over; meta (timestamps,
 *           |  counters) is under 13 px. The text colour is composited
 *           |  over each pixel at its own alpha and its ancestors'
 *           |  opacity, as the browser would draw it.
 * ------------------------------------------------------------------
 */

/** Every visible text run on the page. */
export function textBoxes() {
  const out = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const parse = (s) => {
    const m = s.match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    const p = m[1]
      .split(/[ ,/]+/)
      .filter(Boolean)
      .map(Number);
    return [p[0], p[1], p[2], p[3] === undefined ? 1 : p[3]];
  };
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const text = (n.nodeValue || '').trim();
    if (!text) continue;
    const el = n.parentElement;
    if (!el || el.closest('.lc, script, style, noscript, [data-gallery-chrome]')) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none') continue;
    // A disabled control is exempt from the contrast rule (WCAG 1.4.3, inactive components).
    const control = el.closest('button, input, select, textarea, [aria-disabled="true"]');
    if (control?.matches(':disabled, [aria-disabled="true"]') || el.closest('fieldset:disabled')) continue;
    let opacity = 1;
    for (let e = el; e; e = e.parentElement) opacity *= Number(getComputedStyle(e).opacity);
    if (opacity < 0.2) continue;
    const range = document.createRange();
    range.selectNodeContents(n);
    for (const r0 of range.getClientRects()) {
      // Text that an ancestor clips (an ellipsis, a scroller) is not on screen: measure only what is.
      let L = r0.left;
      let T = r0.top;
      let R = r0.right;
      let B = r0.bottom;
      for (let a = el; a && a !== document.documentElement; a = a.parentElement) {
        const c = getComputedStyle(a);
        if (c.overflowX !== 'visible' || c.overflowY !== 'visible') {
          const ar = a.getBoundingClientRect();
          if (c.overflowX !== 'visible') {
            L = Math.max(L, ar.left);
            R = Math.min(R, ar.right);
          }
          if (c.overflowY !== 'visible') {
            T = Math.max(T, ar.top);
            B = Math.min(B, ar.bottom);
          }
        }
      }
      // Where a scroller or a tile cuts a line, the last pixel or two of its box is the tile's own lit edge (its
      // hairline and rim), not the ground the text sits on. In Performance the Effects note adds a line to Settings
      // and a row lands on the window's bottom edge at dusk and dawn: count the line up to the edge, not the edge.
      const EDGE = 2;
      if (T > r0.top + 0.5) T += EDGE;
      if (B < r0.bottom - 0.5) B -= EDGE;
      if (L > r0.left + 0.5) L += EDGE;
      if (R < r0.right - 0.5) R -= EDGE;
      const w = R - L;
      const h = B - T;
      if (w < 4 || h < 6) continue;
      if (R < 0 || B < 0 || L > innerWidth || T > innerHeight) continue;
      const cx = Math.min(innerWidth - 1, Math.max(0, L + w / 2));
      const cy = Math.min(innerHeight - 1, Math.max(0, T + h / 2));
      const top = document.elementFromPoint(cx, cy);
      if (!top || !(el.contains(top) || top.contains(el))) continue;
      const col = parse(cs.color);
      if (!col) continue;
      out.push({
        x: Math.max(0, Math.floor(L)),
        y: Math.max(0, Math.floor(T)),
        w: Math.ceil(w),
        h: Math.ceil(h),
        c: col,
        a: col[3] * opacity,
        size: Number.parseFloat(cs.fontSize),
        text: text.slice(0, 40),
        cls: (el.className?.toString() ?? '').slice(0, 40),
      });
    }
  }
  return out;
}

/** The contrast under each box, from a screenshot taken with the text transparent. */
export async function measure({ boxes, png }) {
  const img = new Image();
  await new Promise((res) => {
    img.onload = res;
    img.src = `data:image/png;base64,${png}`;
  });
  const cv = document.createElement('canvas');
  cv.width = img.width;
  cv.height = img.height;
  const cx = cv.getContext('2d', { willReadFrequently: true });
  cx.drawImage(img, 0, 0);
  const lin = (v) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const Y = (r, g, b) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  const out = [];
  for (const b of boxes) {
    const w = Math.min(b.w, cv.width - b.x);
    const h = Math.min(b.h, cv.height - b.y);
    if (w < 2 || h < 2) continue;
    const d = cx.getImageData(b.x, b.y, w, h).data;
    const ratios = [];
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i];
      const g = d[i + 1];
      const bl = d[i + 2];
      const a = b.a;
      const y1 = Y(b.c[0] * a + r * (1 - a), b.c[1] * a + g * (1 - a), b.c[2] * a + bl * (1 - a));
      const y2 = Y(r, g, bl);
      ratios.push((Math.max(y1, y2) + 0.05) / (Math.min(y1, y2) + 0.05));
    }
    ratios.sort((p, q) => p - q);
    const k = Math.max(1, Math.floor(ratios.length * 0.05));
    let sum = 0;
    for (let i = 0; i < k; i++) sum += ratios[i];
    out.push({ ratio: sum / k, size: b.size, text: b.text, cls: b.cls, x: b.x, y: b.y });
  }
  return out;
}
