/**
 * ------------------------------------------------------------------
 *  Title    |  Previews: how a model asks about looks and motion
 *  Ref      |  roadmap DI1, GU1 · spec DI3 §3.1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Draw what a choice's `preview` names: a motion on a
 *           |  sample box, colour chips, a line of type, a layout
 *           |  thumbnail, a sample of text. The model names; this
 *           |  draws. A literal colour is the subject of the question
 *           |  (a chip inside a fixed frame), never the surface's own
 *           |  styling.
 *  How      |  `motion` plays once on hover or focus, with the time of
 *           |  the intent it names (or the tune slider's value), on a
 *           |  sample box through the Web Animations API, compositor
 *           |  properties only. Still and Reduced motion show the end
 *           |  frame and play nothing. Everything else is static and
 *           |  made of text nodes and tokens.
 *  Note     |  `diagram` and `image` previews name something Ancile
 *           |  holds: drawn small by their own viewers later
 *           |  (TODO(phase-5)); for now a labelled box with the id.
 * ------------------------------------------------------------------
 */

import { INTENTS, type IntentName } from '@nvx/aperture';
import { PREVIEW_LAYOUTS, type SurfacePreview } from '@nvx/contracts';
import { useRef } from 'react';

const COLOUR = /^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

/** The time and travel of a named motion. An unknown name is a plain fade, never an error. */
export function motionOf(
  name: string,
  ms?: number,
): { ms: number; travel: { x: number; y: number; scale: number }; fade: boolean } {
  const intent = (INTENTS as Record<string, (typeof INTENTS)[IntentName] | undefined>)[name];
  const day = intent?.day;
  const t = (day?.travel ?? {}) as { x?: number; y?: number; scale?: number };
  const raw: unknown = day?.ms;
  const dayMs = (Array.isArray(raw) ? raw[0] : raw) as number | undefined;
  if (name === 'none') return { ms: 0, travel: { x: 0, y: 0, scale: 1 }, fade: false };
  return {
    // An intent's time is one number, or a pair (near, far): the preview shows the near one.
    ms: ms ?? dayMs ?? 160,
    travel: { x: t.x ?? 0, y: t.y ?? 0, scale: t.scale ?? 1 },
    fade: name === 'fade' || !intent || !day?.travel,
  };
}

const motionStill = () =>
  document.documentElement.getAttribute('data-motion') === 'reduced' ||
  document.documentElement.getAttribute('data-motion') === 'still' ||
  (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches);

function MotionPreview({ name, ms }: { name: string; ms?: number | undefined }) {
  const box = useRef<HTMLSpanElement>(null);
  const m = motionOf(name, ms);
  const play = () => {
    const el = box.current;
    if (!el || m.ms === 0 || motionStill() || typeof el.animate !== 'function') return;
    el.animate(
      [
        {
          opacity: m.fade ? 0 : 0.4,
          transform: `translate(${m.travel.x * 8}px, ${m.travel.y * 8}px) scale(${m.travel.scale})`,
        },
        { opacity: 1, transform: 'translate(0, 0) scale(1)' },
      ],
      { duration: m.ms, easing: 'cubic-bezier(0.23, 1, 0.32, 1)', fill: 'none' },
    );
  };
  return (
    <span
      className="sf-pv sf-pv--motion"
      data-preview="motion"
      onPointerEnter={play}
      onFocus={play}
      role="img"
      aria-label={`Motion preview: ${name}${m.ms ? `, ${m.ms} milliseconds` : ''}`}
    >
      <span ref={box} className="sf-pv__box" />
    </span>
  );
}

export function Preview({ preview, ms }: { preview: SurfacePreview; ms?: number | undefined }) {
  if (preview.motion !== undefined) return <MotionPreview name={preview.motion} ms={ms ?? preview.ms} />;
  if (preview.swatch)
    return (
      <span className="sf-pv sf-pv--swatch" data-preview="swatch" role="img" aria-label="Colour preview">
        {preview.swatch.map((c) =>
          COLOUR.test(c) ? (
            <span key={c} className="sf-pv__chip" data-literal="" style={{ background: c }} title={c} />
          ) : (
            <span key={c} className="sf-pv__chip" data-token={c} title={c} />
          ),
        )}
      </span>
    );
  if (preview.type)
    return (
      <span
        className="sf-pv sf-pv--type"
        data-preview="type"
        style={{ fontFamily: preview.type.font, fontSize: preview.type.size }}
      >
        {`${preview.type.font} ${preview.type.size}`}
      </span>
    );
  if (preview.layout !== undefined)
    return (
      <span
        className="sf-pv sf-pv--layout"
        data-preview="layout"
        data-layout={
          (PREVIEW_LAYOUTS as readonly string[]).includes(preview.layout) ? preview.layout : 'list'
        }
        role="img"
        aria-label={`Layout: ${preview.layout}`}
      >
        <i />
        <i />
        <i />
      </span>
    );
  if (preview.text !== undefined)
    return (
      <span className="sf-pv sf-pv--text" data-preview="text">
        {preview.text}
      </span>
    );
  const id = preview.diagram ?? preview.image;
  return id ? (
    <span className="sf-pv sf-pv--ref" data-preview={preview.diagram ? 'diagram' : 'image'}>
      {id}
    </span>
  ) : null;
}
