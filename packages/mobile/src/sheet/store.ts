/**
 * 註の保存。vault の註ノート（obsidiannot/*.md）を WebDAV で直接読み書きする（docs/sync.md）。
 *
 * - ノートは本体と共通。本体と同じ規則（core の parseNote・insertAnnotation など）で読み書きし、註以外の部分には触れない
 * - 手元（シートのオリジンの IndexedDB。サイトごとに分かれる）には、ノートの控え・索引・送っていない操作を置く
 * - 操作はまず手元の控えに当てて、すぐ表示に出す。送るときは読み直したノートに当て直し、条件付きで書く
 * - 読み書きできるのは、開いているページのオリジンの URL（と DOI などの URL でない識別子）を持つノートだけ
 */
import {
  DEFAULT_STYLES,
  createNoteContent,
  dedupeUris,
  fileNameFromTitle,
  insertAnnotation,
  localIsoString,
  newAnnotationId,
  normalizeUri,
  parseNote,
  parseStyleConfig,
  removeAnnotation,
  replaceComment,
  type AnnotationData,
  type ObsidianThemeSnapshot,
  type ParsedAnnotation,
  type Selector,
  type StyleConfig,
} from '@a08/core';
import type { PageRef } from '../protocol.ts';
import * as dav from './dav.ts';
import type { Credentials } from './dav.ts';

export type Annotation = {
  id: string;
  created: string;
  source: string;
  selector: Selector[];
  comment: string;
  tags: string[];
  /** 入っている註ノート */
  path: string;
};

type NoteRec = {
  path: string;
  /** 手元の中身が基づく、サーバーの版。サーバーにまだないなら null */
  etag: string | null;
  /** 中身（まだ読んでいなければ null） */
  content: string | null;
  /** 正規化した URI（索引） */
  uris: string[];
  /** 送っていない操作がある */
  dirty?: boolean;
};

type Op =
  | { seq?: number; kind: 'create'; path: string; uris: string[]; title: string; data: AnnotationData; comment: string }
  | { seq?: number; kind: 'update'; path: string; id: string; comment: string }
  | { seq?: number; kind: 'remove'; path: string; id: string };

export type SyncStatus = {
  loggedIn: boolean;
  /** 送っていない操作の数 */
  pending: number;
  /** 最後の同期の失敗（なければ null） */
  error: string | null;
  syncing: boolean;
};

const PLUGIN_DIR = '.obsidian/plugins/niiinonno-a08';
const PLUGIN_DATA = `${PLUGIN_DIR}/data.json`;
/** プラグインが書く、Obsidian のテーマの色 */
const PLUGIN_THEME = `${PLUGIN_DIR}/theme.json`;
const SHARED_INDEX = '.obsidiannot-index.json';
/** 一覧を取り直す間隔 */
const LIST_TTL = 60_000;
/** 読むノートがこれより多いときは、先に共有の索引を読む */
const SHARED_INDEX_MIN = 30;
const PARALLEL = 8;

// ---------------------------------------------------------------- IndexedDB

const DB_NAME = 'obsidiannot-sync';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      db.createObjectStore('notes', { keyPath: 'path' }).createIndex('uris', 'uris', { multiEntry: true });
      db.createObjectStore('ops', { keyPath: 'seq', autoIncrement: true });
      db.createObjectStore('kv');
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
async function os(name: 'notes' | 'ops' | 'kv', mode: IDBTransactionMode = 'readonly') {
  return (await db()).transaction(name, mode).objectStore(name);
}
const kvGet = async <T>(key: string) => (await done((await os('kv')).get(key))) as T | undefined;
const kvSet = async (key: string, value: unknown) => void (await done((await os('kv', 'readwrite')).put(value, key)));
const kvDel = async (key: string) => void (await done((await os('kv', 'readwrite')).delete(key)));
const getNote = async (path: string) => (await done((await os('notes')).get(path))) as NoteRec | undefined;
const putNote = async (n: NoteRec) => void (await done((await os('notes', 'readwrite')).put(n)));
const delNote = async (path: string) => void (await done((await os('notes', 'readwrite')).delete(path)));
const allNotes = async () => (await done((await os('notes')).getAll())) as NoteRec[];
const notesByUri = async (u: string) => (await done((await os('notes')).index('uris').getAll(u))) as NoteRec[];
const allOps = async () => (await done((await os('ops')).getAll())) as Op[];
const addOp = async (op: Op) => void (await done((await os('ops', 'readwrite')).add(op)));
const delOp = async (seq: number) => void (await done((await os('ops', 'readwrite')).delete(seq)));

// ---------------------------------------------------------------- 変換

const urisOf = (content: string) => [...new Set(parseNote(content).uris.map(normalizeUri).filter(Boolean))];

function annotationsOf(path: string, content: string): Annotation[] {
  return parseNote(content).annotations.map((a: ParsedAnnotation) => ({
    id: a.id,
    created: a.created,
    source: a.source,
    selector: a.selector,
    comment: a.comment,
    tags: a.tags,
    path,
  }));
}

/** 操作を中身に当てる。当てる先がない（ほかで消された）なら null */
function applyOp(content: string | null, op: Op): string | null {
  switch (op.kind) {
    case 'create': {
      const isNew = content == null;
      const base = content ?? createNoteContent({ titles: [op.title], uris: op.uris });
      return insertAnnotation(base, { uris: op.uris, title: op.title, data: op.data, comment: op.comment, isNew }).text;
    }
    case 'update':
      return content == null ? null : replaceComment(content, op.id, op.comment);
    case 'remove':
      return content == null ? null : removeAnnotation(content, op.id);
  }
}

/**
 * なくてもよいファイル（プラグインの設定・テーマ）を読む。読めなければ null。
 * ログインできない（401）ときだけは、そのまま失敗にする
 */
async function optional<T>(p: Promise<T | null>): Promise<T | null> {
  try {
    return await p;
  } catch (e) {
    if (e instanceof dav.HttpError && e.status === 401) throw e;
    return null;
  }
}

async function pool<T>(items: T[], n: number, fn: (t: T) => Promise<void>) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) await fn(items[i++]);
  }));
}

// ---------------------------------------------------------------- Store

export class Store {
  /** 同期で中身が変わったとき（表示を描き直す） */
  onChange: () => void = () => {};
  /** 同期の状態が変わったとき */
  onStatus: (s: SyncStatus) => void = () => {};

  private cred: Credentials | null = null;
  private folder = 'obsidiannot';
  private styleConfig: StyleConfig = DEFAULT_STYLES;
  private themeSnap: ObsidianThemeSnapshot | null = null;
  private listedAt = 0;
  private running: Promise<void> | null = null;
  private again = false;
  private lastError: string | null = null;
  private pending = 0;
  private ready: Promise<void>;

  constructor(private readonly origin: string) {
    this.ready = this.load();
  }

  private async load() {
    this.cred = (await kvGet<Credentials>('cred')) ?? null;
    this.folder = (await kvGet<string>('folder')) ?? 'obsidiannot';
    const yaml = await kvGet<string>('stylesYaml');
    if (yaml) this.styleConfig = parseStyleConfig(yaml).config;
    this.themeSnap = (await kvGet<ObsidianThemeSnapshot>('theme')) ?? null;
    this.pending = (await allOps()).length;
  }

  get styles(): StyleConfig {
    return this.styleConfig;
  }

  /** Obsidian のテーマの色（まだ読んでいなければ null） */
  get theme(): ObsidianThemeSnapshot | null {
    return this.themeSnap;
  }

  async whenReady() {
    await this.ready;
  }

  status(): SyncStatus {
    return { loggedIn: !!this.cred, pending: this.pending, error: this.lastError, syncing: !!this.running };
  }

  private emitStatus() {
    this.onStatus(this.status());
  }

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

  /**
   * ページの URI のうち、使ってよいもの（正規化済み）。
   * http(s) はページと同じオリジンのものだけ（ほかのサイトの註の引用を、別のサイトに読ませないように）
   */
  private pageUris(page: PageRef): string[] {
    const out = new Set<string>();
    for (const raw of [page.url, ...page.uris]) {
      const n = normalizeUri(String(raw ?? ''));
      if (!n) continue;
      if (/^https?:/i.test(n)) {
        try {
          if (new URL(n).origin !== this.origin) continue;
        } catch {
          continue;
        }
      }
      out.add(n);
    }
    return [...out];
  }

  private async notesFor(page: PageRef): Promise<NoteRec[]> {
    const found = new Map<string, NoteRec>();
    for (const u of this.pageUris(page)) for (const n of await notesByUri(u)) found.set(n.path, n);
    return [...found.values()];
  }

  /** このページの註（手元の控えから。同期は裏で進める） */
  async forPage(page: PageRef): Promise<Annotation[]> {
    this.check(page);
    await this.ready;
    const notes = await this.notesFor(page);
    // まだ中身を読んでいないノートは、読めるなら読む
    const missing = notes.filter(n => n.content == null);
    if (missing.length && this.cred) {
      const cred = this.cred;
      await pool(missing, PARALLEL, async n => {
        try {
          const r = await dav.get(cred, n.path);
          if (r) {
            n.content = r.text;
            n.etag = r.etag;
            n.uris = urisOf(r.text);
            await putNote(n);
          }
        } catch {
          // つながらなければ、次の機会に
        }
      });
    }
    const out: Annotation[] = [];
    for (const n of notes) if (n.content != null) out.push(...annotationsOf(n.path, n.content));
    return out.sort((a, b) => a.created.localeCompare(b.created));
  }

  /**
   * このページのノートだけ、版が変わっていないか確かめる（軽い。開いているあいだ繰り返す）。
   * 変わっていれば読み直して true。新しくできたノートは、一覧の取り直し（sync）で見つける
   */
  async refreshPage(page: PageRef): Promise<boolean> {
    await this.ready;
    const cred = this.cred;
    if (!cred) return false;
    let changed = false;
    for (const n of await this.notesFor(page)) {
      if (n.dirty || n.etag == null) continue;
      try {
        const r = await dav.getIfChanged(cred, n.path, n.etag);
        if (r === 'same') continue;
        if (r == null) await delNote(n.path);
        else await putNote({ path: n.path, etag: r.etag, content: r.text, uris: urisOf(r.text) });
        changed = true;
      } catch {
        return changed;
      }
    }
    return changed;
  }

  async create(page: PageRef, selector: Selector[], comment: string): Promise<Annotation> {
    this.check(page);
    if (!Array.isArray(selector) || !selector.length) throw new Error('selector が必要です');
    await this.ready;
    const uris = dedupeUris(this.pageUris(page));
    const title = String(page.title ?? '').trim() || uris[0] || 'untitled';
    const existing = (await this.notesFor(page)).sort((a, b) => a.path.localeCompare(b.path))[0];
    const path = existing?.path ?? (await this.newPath(title));
    const data: AnnotationData = { id: newAnnotationId(), created: localIsoString(), source: normalizeUri(page.url), selector };
    await this.enqueue({ kind: 'create', path, uris, title, data, comment: comment.trim() });
    const rec = (await getNote(path))!;
    const a = annotationsOf(path, rec.content ?? '').find(x => x.id === data.id);
    if (!a) throw new Error('註を作れませんでした');
    return a;
  }

  async update(a: Annotation, comment: string): Promise<void> {
    await this.enqueue({ kind: 'update', path: a.path, id: a.id, comment: comment.trim() });
  }

  async remove(a: Annotation): Promise<void> {
    await this.enqueue({ kind: 'remove', path: a.path, id: a.id });
  }

  /** 手元にない名前を選ぶ（サーバーで既にあれば、送るときに決め直す） */
  private async newPath(title: string): Promise<string> {
    const base = fileNameFromTitle(title);
    for (let i = 1; ; i++) {
      const p = `${this.folder}/${i === 1 ? base : `${base} (${i})`}.md`;
      if (!(await getNote(p))) return p;
    }
  }

  /** 操作をためて、手元の控えに当てる。送るのは裏で */
  private async enqueue(op: Op) {
    const rec: NoteRec = (await getNote(op.path)) ?? { path: op.path, etag: null, content: null, uris: [] };
    const next = applyOp(rec.content, op);
    if (next == null) throw new Error('註が見つかりません');
    await putNote({ ...rec, content: next, uris: urisOf(next), dirty: true });
    await addOp(op);
    this.pending++;
    this.emitStatus();
    void this.sync(true);
  }

  // -------------------------------------------------------------- ログイン

  async login(cred: Credentials) {
    await kvSet('cred', cred);
    this.cred = cred;
    this.lastError = null;
    this.listedAt = 0;
    this.emitStatus();
    await this.sync(true);
  }

  /** 鍵を消す（送っていない操作と控えは残す） */
  async logout() {
    await kvDel('cred');
    this.cred = null;
    this.emitStatus();
  }

  // -------------------------------------------------------------- 同期

  /** 送っていない操作を送り、一覧を取り直す。force なら間隔を待たない */
  sync(force = false): Promise<void> {
    if (!force && Date.now() - this.listedAt < LIST_TTL) return Promise.resolve();
    if (this.running) {
      if (force) this.again = true;
      return this.running;
    }
    this.running = (async () => {
      await this.ready;
      do {
        this.again = false;
        if (!this.cred) break;
        try {
          const changed = await this.syncOnce(this.cred);
          this.lastError = null;
          if (changed) this.onChange();
        } catch (err) {
          this.lastError = err instanceof Error ? err.message : String(err);
          break;
        }
      } while (this.again);
    })().finally(() => {
      this.running = null;
      this.emitStatus();
    });
    this.emitStatus();
    return this.running;
  }

  private async syncOnce(cred: Credentials): Promise<boolean> {
    let changed = false;
    if (Date.now() - this.listedAt >= LIST_TTL || this.listedAt === 0) {
      await this.loadSettings(cred);
      changed = (await this.refreshIndex(cred)) || changed;
      this.listedAt = Date.now();
    }
    changed = (await this.flush(cred)) || changed;
    return changed;
  }

  /** プラグインの設定から、註ノートのフォルダとスタイルを読む */
  private async loadSettings(cred: Credentials) {
    const t = await optional(dav.get(cred, PLUGIN_THEME));
    if (t) {
      try {
        const snap = JSON.parse(t.text) as ObsidianThemeSnapshot;
        if (snap && typeof snap === 'object') {
          this.themeSnap = { light: snap.light, dark: snap.dark };
          await kvSet('theme', this.themeSnap);
        }
      } catch {
        // 読めなければ、今までのまま
      }
    }
    const r = await optional(dav.get(cred, PLUGIN_DATA));
    if (!r) return;
    try {
      const data = JSON.parse(r.text) as { folder?: unknown; stylesYaml?: unknown };
      if (typeof data.folder === 'string' && data.folder.trim()) {
        const folder = data.folder.trim().replace(/^\/+|\/+$/g, '');
        if (folder !== this.folder) {
          this.folder = folder;
          await kvSet('folder', folder);
        }
      }
      if (typeof data.stylesYaml === 'string') {
        this.styleConfig = parseStyleConfig(data.stylesYaml).config;
        await kvSet('stylesYaml', data.stylesYaml);
      }
    } catch {
      // 読めなければ、今までのまま
    }
  }

  /** 一覧を取り、版が変わったノートだけ読み直して索引を直す。変わったものがあれば true */
  private async refreshIndex(cred: Credentials): Promise<boolean> {
    const remote = new Map<string, string>();
    const walk = async (folder: string) => {
      for (const e of await dav.list(cred, `${folder}/`)) {
        if (e.dir) await walk(e.path);
        else if (e.path.endsWith('.md')) remote.set(e.path, e.etag);
      }
    };
    await walk(this.folder);

    // 分割代入の for…of の中で await すると、Safari（JavaScriptCore）が落ちることがあるので、ここでは使わない
    const localList = await allNotes();
    const local = new Map<string, NoteRec>();
    for (const n of localList) local.set(n.path, n);
    let changed = false;
    // サーバーで消えたノート（送っていない操作のあるもの・まだ上げていないものは残す）
    for (const n of localList) {
      if (!remote.has(n.path) && !n.dirty && n.etag != null) {
        await delNote(n.path);
        changed = true;
      }
    }
    // 版が変わったノート（送っていない操作のあるものは、送るときに読み直す）
    type Stale = { path: string; etag: string };
    let stale: Stale[] = [];
    remote.forEach((etag, path) => {
      const n = local.get(path);
      if (!n || (!n.dirty && n.etag !== etag)) stale.push({ path, etag });
    });
    if (!stale.length) return changed;

    let shared: Record<string, { etag: string; uris: string[] }> = {};
    let sharedEtag: string | null = null;
    if (stale.length >= SHARED_INDEX_MIN) {
      const r = await dav.get(cred, `${this.folder}/${SHARED_INDEX}`);
      if (r) {
        sharedEtag = r.etag;
        try {
          shared = (JSON.parse(r.text) as { notes?: typeof shared }).notes ?? {};
        } catch {
          shared = {};
        }
        // 共有の索引で版が合うノートは、中身を読まずに索引だけ入れる（中身はページで要るときに読む）
        const rest: Stale[] = [];
        for (const st of stale) {
          const s = shared[st.path];
          if (s && s.etag === st.etag && Array.isArray(s.uris)) {
            await putNote({ path: st.path, etag: st.etag, content: null, uris: s.uris });
            changed = true;
          } else rest.push(st);
        }
        stale = rest;
      }
    }

    const fetched: NoteRec[] = [];
    await pool(stale, PARALLEL, async st => {
      const r = await dav.get(cred, st.path);
      if (!r) return;
      const rec: NoteRec = { path: st.path, etag: r.etag, content: r.text, uris: urisOf(r.text) };
      await putNote(rec);
      fetched.push(rec);
    });
    if (fetched.length) changed = true;

    // 読んだぶんを共有の索引に書き足す（ぶつかったら書かない。ただの控えなので次の機会でよい）
    if (fetched.length || sharedEtag == null) {
      const notes: typeof shared = {};
      for (const n of await allNotes()) if (n.etag && !n.dirty && remote.get(n.path) === n.etag) notes[n.path] = { etag: n.etag, uris: n.uris };
      try {
        if (sharedEtag == null) {
          const r = await dav.get(cred, `${this.folder}/${SHARED_INDEX}`);
          sharedEtag = r?.etag ?? null;
        }
        await dav.put(cred, `${this.folder}/${SHARED_INDEX}`, JSON.stringify({ v: 1, notes }), sharedEtag);
      } catch {
        // 書けなくてよい
      }
    }
    return changed;
  }

  /** ためた操作を順に送る。送れたものがあれば true */
  private async flush(cred: Credentials): Promise<boolean> {
    let changed = false;
    // 一つ送るたびに読み直す（送る先を移した操作があるので）
    for (let op = (await allOps())[0]; op; op = (await allOps())[0]) {
      await this.send(cred, op);
      await delOp(op.seq!);
      this.pending = Math.max(0, this.pending - 1);
      changed = true;
    }
    if (changed) {
      // 送り終えたノートの「送っていない」印を外す
      const left = new Set((await allOps()).map(o => o.path));
      for (const n of await allNotes()) if (n.dirty && !left.has(n.path)) await putNote({ ...n, dirty: false });
      this.pending = left.size ? (await allOps()).length : 0;
    }
    return changed;
  }

  /** 一つの操作を、読み直したノートに当てて条件付きで書く。ぶつかったら読み直して当て直す */
  private async send(cred: Credentials, op: Op) {
    for (let attempt = 0; attempt < 8; attempt++) {
      if (op.kind === 'create') {
        // 手元で新しく作ったノートなら、サーバーにその URI のノートが既にないか見る（PC で作られていたなど）
        const rec = await getNote(op.path);
        if (rec?.etag == null) {
          const other = (await Promise.all(op.uris.map(u => notesByUri(normalizeUri(u))))).flat().find(n => n.path !== op.path && n.etag != null);
          if (other) {
            await this.retarget(op, other.path);
            continue;
          }
        }
      }
      const cur = await dav.get(cred, op.path);
      if (op.kind === 'create' && cur) {
        // 名前が既にあり、別のページのノートなら、番号を付けた名前にする
        const rec = await getNote(op.path);
        if (rec?.etag == null && !urisOf(cur.text).some(u => op.uris.map(normalizeUri).includes(u))) {
          await this.retarget(op, await this.freeName(cred, op.title));
          continue;
        }
      }
      const next = applyOp(cur?.text ?? null, op);
      if (next == null) {
        // 当てる先がない（ほかで消された）。この操作は捨てる。手元の控えはサーバーのものに戻す
        if (cur) await putNote({ path: op.path, etag: cur.etag, content: cur.text, uris: urisOf(cur.text), dirty: true });
        else await delNote(op.path);
        return;
      }
      try {
        const etag = await dav.put(cred, op.path, next, cur ? cur.etag : null);
        // 手元の控えは、送ったものに、残りの操作を当て直したもの
        let content = next;
        for (const rest of (await allOps()).filter(o => o.seq !== op.seq && o.path === op.path)) {
          content = applyOp(content, rest) ?? content;
        }
        await putNote({ path: op.path, etag, content, uris: urisOf(content), dirty: content !== next });
        return;
      } catch (err) {
        if (err instanceof dav.PreconditionFailed) continue;
        throw err;
      }
    }
    throw new Error(`書き込みがぶつかり続けています: ${op.path}`);
  }

  /** 手元で新しく作ったノートへの操作を、別のノートへ移す */
  private async retarget(op: Op, to: string) {
    const from = op.path;
    const ops = (await allOps()).filter(o => o.path === from);
    const store = await os('ops', 'readwrite');
    for (const o of ops) await done(store.put({ ...o, path: to }));
    op.path = to;
    // 移した先の控えに当て直す
    const rec: NoteRec = (await getNote(to)) ?? { path: to, etag: null, content: null, uris: [] };
    let content = rec.content;
    for (const o of ops) content = applyOp(content, o) ?? content;
    await delNote(from);
    if (content != null) await putNote({ ...rec, content, uris: urisOf(content), dirty: true });
    this.onChange();
  }

  private async freeName(cred: Credentials, title: string): Promise<string> {
    const base = fileNameFromTitle(title);
    for (let i = 2; ; i++) {
      const p = `${this.folder}/${base} (${i}).md`;
      if (!(await getNote(p)) && !(await dav.get(cred, p))) return p;
    }
  }
}
