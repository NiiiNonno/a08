/**
 * 註の保存（シートのオリジンの IndexedDB）。
 *
 * ブラウザは埋め込まれた iframe の保存領域を外側のサイトごとに分けるので、註はサイトごとに別々に貯まる。
 * さらに、読み書きできるのは、作ったページと同じオリジンの註だけにする。
 */
import { extractTags, localIsoString, newAnnotationId, normalizeUri, type Selector } from '@a08/core';
import type { PageRef } from '../protocol.ts';

export type StoredAnnotation = {
  id: string;
  created: string;
  updated?: string;
  /** 作ったページのオリジン */
  origin: string;
  /** 正規化した URI（索引） */
  uris: string[];
  title: string;
  source: string;
  selector: Selector[];
  comment: string;
};

export type Annotation = StoredAnnotation & { tags: string[] };

const DB_NAME = 'obsidiannot-mobile';
const STORE = 'annotations';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const os = req.result.createObjectStore(STORE, { keyPath: 'id' });
      os.createIndex('uris', 'uris', { multiEntry: true });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function done<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

let dbPromise: Promise<IDBDatabase> | null = null;
const db = () => (dbPromise ??= openDb());

async function os(mode: IDBTransactionMode) {
  return (await db()).transaction(STORE, mode).objectStore(STORE);
}

const withTags = (a: StoredAnnotation): Annotation => ({ ...a, tags: extractTags(a.comment) });

export function normalizedUris(page: PageRef): string[] {
  return [...new Set(page.uris.map(normalizeUri))];
}

export class Store {
  constructor(private readonly origin: string) {}

  /** ページが名乗る URL が、本当にそのページのオリジンのものか */
  check(page: PageRef) {
    let origin: string;
    try {
      origin = new URL(page.url).origin;
    } catch {
      throw new Error('URL が不正です');
    }
    if (origin !== this.origin) throw new Error('ページのオリジンと URL が合いません');
  }

  async forPage(page: PageRef): Promise<Annotation[]> {
    this.check(page);
    const index = (await os('readonly')).index('uris');
    const found = new Map<string, StoredAnnotation>();
    for (const u of normalizedUris(page)) {
      for (const a of await done(index.getAll(u) as IDBRequest<StoredAnnotation[]>)) {
        if (a.origin === this.origin) found.set(a.id, a);
      }
    }
    return [...found.values()].sort((a, b) => a.created.localeCompare(b.created)).map(withTags);
  }

  async get(id: string): Promise<Annotation | null> {
    const a = (await done((await os('readonly')).get(id))) as StoredAnnotation | undefined;
    return a && a.origin === this.origin ? withTags(a) : null;
  }

  async create(page: PageRef, selector: Selector[], comment: string): Promise<Annotation> {
    this.check(page);
    if (!Array.isArray(selector) || !selector.length) throw new Error('selector が必要です');
    const a: StoredAnnotation = {
      id: newAnnotationId(),
      created: localIsoString(),
      origin: this.origin,
      uris: normalizedUris(page),
      title: String(page.title ?? ''),
      source: normalizeUri(page.url),
      selector,
      comment: comment.trim(),
    };
    await done((await os('readwrite')).put(a));
    return withTags(a);
  }

  async update(id: string, comment: string): Promise<Annotation> {
    const a = await this.get(id);
    if (!a) throw new Error('註が見つかりません');
    const { tags: _tags, ...stored } = a;
    const next: StoredAnnotation = { ...stored, comment: comment.trim(), updated: localIsoString() };
    await done((await os('readwrite')).put(next));
    return withTags(next);
  }

  async remove(id: string): Promise<void> {
    if (!(await this.get(id))) return;
    await done((await os('readwrite')).delete(id));
  }
}
