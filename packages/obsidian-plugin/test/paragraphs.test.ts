// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { blockParagraphsToDivs } from '../src/paragraphs.ts';

describe('blockParagraphsToDivs', () => {
  it('keeps an embed inside its paragraph after a round trip through HTML', () => {
    const el = document.createElement('div');
    const p = el.appendChild(document.createElement('p'));
    p.setAttribute('dir', 'auto');
    const embed = p.appendChild(document.createElement('span'));
    embed.className = 'internal-embed markdown-embed';
    embed.appendChild(document.createElement('div')).className = 'markdown-embed-content';
    el.appendChild(document.createElement('p')).textContent = 'plain';

    blockParagraphsToDivs(el);
    const back = document.createElement('div');
    back.innerHTML = el.innerHTML;
    const span = back.querySelector('.internal-embed');
    expect(span?.querySelector('.markdown-embed-content')).not.toBeNull();
    expect(span?.parentElement?.tagName).toBe('DIV');
    expect(span?.parentElement?.className).toBe('obsidiannot-p');
    expect(span?.parentElement?.getAttribute('dir')).toBe('auto');
    expect(back.querySelector('p')?.textContent).toBe('plain');
  });
});
