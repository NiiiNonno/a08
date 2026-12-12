/**
 * Obsidian のキャンバスとのやりとり。
 *
 * キャンバスは、クリップボードに obsidian/canvas（キャンバスのデータの JSON）があれば、それをカードとして貼り付ける。
 * 照のリンクと一緒にこれも入れておくと、ノートには [[ノート#^id]] が、キャンバスには註ブロックだけを出すカード
 * （ノートのカードで、表示する部分を #^id にしたもの）が貼られる。
 */

/** キャンバスがコピー・貼り付けに使うクリップボードの形式 */
export const CANVAS_CLIPBOARD_TYPE = 'obsidian/canvas';

/** 貼り付けたときのカードの大きさ（キャンバスの既定の 400×400 は註には大きい） */
export const CANVAS_CARD_SIZE = { width: 400, height: 240 };

function randomId(): string {
  let s = '';
  for (let i = 0; i < 16; i++) s += Math.floor(Math.random() * 16).toString(16);
  return s;
}

/**
 * 註ブロック（notePath の ^blockId）を出すカード 1 枚の、クリップボード用のデータ。
 * キャンバスは center が表示の中央に来るようにずらして貼るので、カードの中心を center にしておく。
 */
export function canvasClipboardData(notePath: string, blockId: string, size = CANVAS_CARD_SIZE): string {
  const { width, height } = size;
  return JSON.stringify({
    nodes: [{ id: randomId(), type: 'file', file: notePath, subpath: `#^${blockId}`, x: 0, y: 0, width, height }],
    edges: [],
    center: { x: width / 2, y: height / 2 },
  });
}

/**
 * キャンバス（.canvas の JSON）の中で、notePath のカードがどう出ているか。
 * - block: どれも ^blockId だけを出すカード
 * - whole: どれもノート全体（など ^blockId 以外）を出すカード
 * - unknown: 両方ある・読めない・見つからない
 */
export function canvasNoteKind(canvasJson: string, notePath: string, blockId: string | undefined): 'block' | 'whole' | 'unknown' {
  let nodes: unknown;
  try {
    nodes = (JSON.parse(canvasJson) as { nodes?: unknown }).nodes;
  } catch {
    return 'unknown';
  }
  if (!Array.isArray(nodes)) return 'unknown';
  let block = false;
  let whole = false;
  for (const n of nodes as { type?: unknown; file?: unknown; subpath?: unknown }[]) {
    if (n?.type !== 'file' || n.file !== notePath) continue;
    if (blockId && n.subpath === `#^${blockId}`) block = true;
    else whole = true;
  }
  return block === whole ? 'unknown' : block ? 'block' : 'whole';
}

/**
 * クリップボードに複数の形式を書く（copy イベントで setData する）。
 * navigator.clipboard は独自の形式を書けないので、こうする。書けなかったら false
 */
export function writeClipboardData(doc: Document, data: Record<string, string>): boolean {
  let done = false;
  const onCopy = (e: ClipboardEvent) => {
    if (!e.clipboardData) return;
    for (const [type, value] of Object.entries(data)) e.clipboardData.setData(type, value);
    e.preventDefault();
    e.stopImmediatePropagation();
    done = true;
  };
  const win = doc.defaultView ?? window;
  win.addEventListener('copy', onCopy, true);
  try {
    return doc.execCommand('copy') && done;
  } catch {
    return false;
  } finally {
    win.removeEventListener('copy', onCopy, true);
  }
}
