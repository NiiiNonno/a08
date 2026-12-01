import { describe, expect, it } from 'vitest';
import { buildLocalCss } from '../src/local/styles.ts';

describe('buildLocalCss (PDF lines)', () => {
  const css = buildLocalCss({
    default: { light: { 'background-color': 'yellow' } },
    tags: [
      { tag: '校訂', style: { light: { 'text-decoration': 'line-through 2px red' } } },
      { tag: 'both', style: { light: { 'text-decoration': 'underline line-through' } } },
      { tag: 'light-only', style: { light: { 'text-decoration': 'line-through' }, dark: { color: 'white' } } },
    ],
  });

  it('draws line-through on PDF rects with ::before through the middle', () => {
    const rule = css.split('\n').find(l => l.startsWith('.obsidiannot-pdf-rect.obsidiannot-mark-t0::before'));
    expect(rule).toBeDefined();
    expect(rule).toContain('top: calc(45% - 2px / 2)');
    expect(rule).toContain('border-top: 2px solid red');
    expect(css).not.toContain('.obsidiannot-pdf-rect.obsidiannot-mark-t0::after');
  });

  it('draws underline and line-through together', () => {
    expect(css).toContain('.obsidiannot-pdf-rect.obsidiannot-mark-t1::after');
    expect(css).toContain('.obsidiannot-pdf-rect.obsidiannot-mark-t1::before');
  });

  it('removes the line in dark theme when the dark style has none', () => {
    expect(css).toContain('.theme-dark .obsidiannot-pdf-rect.obsidiannot-mark-t2::before { content: none; }');
  });

  it('adds no PDF lines for plain background styles', () => {
    expect(css).not.toContain('obsidiannot-mark-default::before');
    expect(css).not.toContain('obsidiannot-mark-default::after');
  });
});
