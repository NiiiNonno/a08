import { describe, expect, it } from 'vitest';
import { annotationCodeBlock, blockReference, draftAnnotationBlock, webDirectLink } from '../src/link-copy.ts';
import { parseNote } from '../src/note.ts';

const at = (text: string, needle: string) => {
  const i = text.indexOf(needle);
  if (i < 0) throw new Error(`no ${needle}`);
  return i;
};
const ids = () => {
  let n = 0;
  return () => `id${++n}`;
};

describe('blockReference', () => {
  it('adds an id at the end of a paragraph, or reuses one', () => {
    const text = '---\ntitle: x\n---\n\nfirst line\nsecond line\n\nnext';
    const r = blockReference(text, at(text, 'first'), ids());
    expect(r).toEqual({ blockId: 'id1', changed: true, text: '---\ntitle: x\n---\n\nfirst line\nsecond line ^id1\n\nnext' });
    const again = blockReference((r as { text: string }).text, at(text, 'second'), ids());
    expect(again).toMatchObject({ blockId: 'id1', changed: false });
  });

  it('links headings by name', () => {
    const text = 'intro\n\n## 節の名前 ##\nbody';
    expect(blockReference(text, at(text, '節'), ids())).toEqual({ heading: '節の名前' });
  });

  it('marks the list item that holds the quote', () => {
    const text = '- one\n- two\n  more of two\n- three';
    const r = blockReference(text, at(text, 'more'), ids());
    expect(r).toMatchObject({ blockId: 'id1', text: '- one\n- two\n  more of two ^id1\n- three' });
  });

  it('puts the id after code blocks, and after a blank line for tables and quotes', () => {
    const code = 'a\n\n```js\nx = 1\n```\nafter';
    expect(blockReference(code, at(code, 'x ='), ids())).toMatchObject({ text: 'a\n\n```js\nx = 1\n```\n^id1\n\nafter' });
    const table = '| a | b |\n| - | - |\n| 1 | 2 |';
    expect(blockReference(table, at(table, '1'), ids())).toMatchObject({ text: '| a | b |\n| - | - |\n| 1 | 2 |\n\n^id1' });
    const quote = '> [!note]\n> inside\n\n^q1\n';
    expect(blockReference(quote, at(quote, 'inside'), ids())).toEqual({ blockId: 'q1', text: quote, changed: false });
  });

  it('avoids ids already in the note and refuses the frontmatter', () => {
    const text = 'x ^id1\n\ny';
    expect(blockReference(text, at(text, 'y'), ids())).toMatchObject({ blockId: 'id2' });
    expect(blockReference('---\na: 1\n---\nb', 5, ids())).toBeNull();
  });
});

describe('annotationCodeBlock', () => {
  it('returns the fenced block as written, without the id line or comment', () => {
    const block = '````obsidiannot\nid: a1\nselector: []\n````';
    const text = `---\ntitles: [T]\n---\n${block}\n^b1\n\ncomment`;
    expect(annotationCodeBlock(text, 'a1')).toBe(block);
    expect(annotationCodeBlock(text, 'zz')).toBeNull();
  });
});

describe('links without saving', () => {
  const selector = [{ type: 'TextQuoteSelector' as const, exact: 'hello world', prefix: 'say ', suffix: '!' }];

  it('makes a text fragment URL from the selector', () => {
    expect(webDirectLink('https://e.example/p', selector)).toMatch(/^https:\/\/e\.example\/p#:~:text=/);
    expect(webDirectLink('https://e.example/p', selector)).toContain('hello');
  });

  it('makes an annotation block that parses back', () => {
    const block = draftAnnotationBlock('https://e.example/p', selector, new Date(2026, 0, 2, 3, 4, 5));
    const [a] = parseNote(block).annotations;
    expect(a.source).toBe('https://e.example/p');
    expect(a.selector).toEqual(selector);
    expect(a.created).toMatch(/^2026-01-02T03:04:05/);
    expect(a.id).toMatch(/\S/);
  });
});
