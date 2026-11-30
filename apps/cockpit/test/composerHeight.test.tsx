/**
 * The composer's box is fitted once for the text it has (25 Nov, opening a thread). Fitting reads scrollHeight,
 * which makes the browser lay the whole page out first, and a development build runs every effect twice.
 */
import { render } from '@testing-library/react';
import { StrictMode, useRef } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { useComposerHeight } from '../src/thread/composerHeight';

let reads = 0;
Object.defineProperty(HTMLTextAreaElement.prototype, 'scrollHeight', {
  configurable: true,
  get() {
    reads++;
    return 24;
  },
});
afterEach(() => {
  reads = 0;
});

function Box({ text }: { text: string }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useComposerHeight(ref, text);
  return <textarea ref={ref} value={text} readOnly />;
}

describe('useComposerHeight', () => {
  it('fits the box once on mount, even where every effect runs twice', () => {
    render(
      <StrictMode>
        <Box text="" />
      </StrictMode>,
    );
    expect(reads).toBe(1);
  });

  it('fits it again when the text changes, and not when it does not', () => {
    const view = render(<Box text="" />);
    expect(reads).toBe(1);
    view.rerender(<Box text="" />);
    expect(reads).toBe(1);
    view.rerender(<Box text="two lines&#10;of text" />);
    expect(reads).toBe(2);
    expect(view.container.querySelector('textarea')?.style.height).toBe('26px');
  });
});
