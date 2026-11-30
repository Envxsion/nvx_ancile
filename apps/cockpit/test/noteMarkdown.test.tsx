import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { NoteMarkdown } from '../src/ui/LiteMarkdown';

describe('sticky-note markdown', () => {
  it('renders bold, italics, code, lists and safe links, never raw HTML', () => {
    const { container } = render(
      <NoteMarkdown
        text={
          '**Example:** Jev routes _here_.\n\n- uses `plan`\n- [docs](https://nvx.sh)\n\n<script>x</script> [bad](javascript:alert(1))'
        }
      />,
    );
    expect(container.querySelector('strong')?.textContent).toBe('Example:');
    expect(container.querySelector('em')?.textContent).toBe('here');
    expect(container.querySelectorAll('li')).toHaveLength(2);
    expect(container.querySelector('code')?.textContent).toBe('plan');
    const links = container.querySelectorAll('a');
    expect(links).toHaveLength(1);
    expect(links[0]?.getAttribute('rel')).toBe('noopener noreferrer');
    expect(links[0]?.getAttribute('target')).toBe('_blank');
    expect(container.querySelector('script')).toBeNull();
    expect(container.textContent).toContain('<script>x</script>');
    expect(container.textContent).toContain('bad');
  });

  it('keeps a fenced block as written: a # or a dash in it is code, and the list after it counts on', () => {
    const { container } = render(
      <NoteMarkdown
        text={
          '1. Run this\n   ```sh\n   # install\n   - not a bullet\n     pnpm start\n   ```\n2. Wait\n\n```\nstill open'
        }
      />,
    );
    const blocks = container.querySelectorAll('pre');
    expect(blocks).toHaveLength(2);
    expect(blocks[0]?.textContent).toBe('# install\n- not a bullet\n  pnpm start');
    expect(container.querySelector('.fnote__h')).toBeNull();
    expect(container.querySelector('ul')).toBeNull();
    expect([...container.querySelectorAll('ol')].map((ol) => ol.getAttribute('start'))).toEqual([null, '2']);
    // A fence that never closes (an answer still arriving) is code so far, with no backticks shown.
    expect(blocks[1]?.textContent).toBe('still open');
    expect(container.textContent).not.toContain('`');
  });
});
