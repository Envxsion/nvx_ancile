/**
 * A row that is not drawn yet reserves the room it will need (25 Nov). It was the browser's 180 px and then the
 * height of its raw words, so reading a long thread moved everything under a row as it drew.
 */
import { render } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { MessageView } from '../src/lib/types';
import { LazyRoot, LazyRow } from '../src/thread/LazyRow';
import { estimateRowHeight, forgetHeights, rememberHeight } from '../src/thread/rowHeight';

const msg = {
  id: 'm_tall',
  role: 'assistant',
  blocks: [],
  parts: [{ type: 'text', text: `Answer.\n\n${'- a point that is one line long\n'.repeat(30)}` }],
} as unknown as MessageView;

class QuietIo {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
}

beforeEach(() => {
  forgetHeights();
  globalThis.IntersectionObserver = QuietIo as never;
});
afterEach(() => {
  // jsdom has none: put it back as it was.
  Reflect.deleteProperty(globalThis, 'IntersectionObserver');
});

function draw() {
  const scroller = createRef<HTMLElement>() as { current: HTMLElement | null };
  scroller.current = document.createElement('div');
  const view = render(
    <LazyRoot scroller={scroller}>
      <ol>
        <LazyRow m={msg} eager={false}>
          {() => <p>the full message</p>}
        </LazyRow>
      </ol>
    </LazyRoot>,
  );
  const li = view.container.querySelector('li') as HTMLElement;
  const words = li.querySelector('[data-lazy]') as HTMLElement;
  return { li, words };
}

describe('a row that is not drawn', () => {
  it('reserves the height its words will need, in its words and in the browser skipping it', () => {
    const want = estimateRowHeight(msg, 700);
    expect(want).toBeGreaterThan(600);
    const { li, words } = draw();
    expect(words.style.height).toBe(`${want}px`);
    expect(li.style.containIntrinsicSize).toBe(`auto ${want}px`);
  });

  it('reserves what it measured when it was drawn before, instead of any guess', () => {
    rememberHeight('m_tall', 700, 1234);
    const { li, words } = draw();
    expect(words.style.height).toBe('1234px');
    expect(li.style.containIntrinsicSize).toBe('auto 1234px');
  });
});
