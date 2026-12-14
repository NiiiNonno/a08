/**
 * WebDAV の読み書き（シートから直接）。
 *
 * 書くときは条件を付ける（If-Match / If-None-Match: *）。サーバーはそれを守るもの（Apache mod_dav など）を使う。
 * ETag は中身から作る強いもの（Apache なら FileETag Digest）を前提にする。
 */

export type Credentials = {
  /** WebDAV の入口（vault の根）。末尾は / */
  base: string;
  user: string;
  pass: string;
};

export type Entry = { path: string; etag: string; dir: boolean };

/** 412 など、条件が合わず書けなかった */
export class PreconditionFailed extends Error {
  constructor(public readonly path: string) {
    super(`ほかで書き換えられています: ${path}`);
  }
}

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly path: string,
  ) {
    super(status === 401 ? 'ログインできません（利用者名かパスワードが違います）' : `WebDAV ${status}: ${path}`);
  }
}

const enc = new TextEncoder();
/** UTF-8 を含む利用者名・パスワードでも通るように */
function basic(c: Credentials): string {
  let s = '';
  for (const b of enc.encode(`${c.user}:${c.pass}`)) s += String.fromCharCode(b);
  return `Basic ${btoa(s)}`;
}

/** vault 相対のパス（/ 区切り）を URL に */
export function urlOf(c: Credentials, path: string): string {
  return c.base + path.split('/').map(encodeURIComponent).join('/');
}

export function normalizeBase(input: string): string {
  const u = new URL(input.trim());
  if (u.protocol !== 'https:' && u.hostname !== 'localhost' && u.hostname !== '127.0.0.1') {
    throw new Error('https の URL を入れてください');
  }
  return u.href.endsWith('/') ? u.href : `${u.href}/`;
}

/**
 * Remotely Save と同じ書き方（同期の先の URL と vault 名）から、vault そのものの URL を作る。
 * Remotely Save は「同期の先 / vault 名 /」に同期するので、モバイル版も同じ所を読み書きする。
 */
export function vaultBase(server: string, vault: string): string {
  const name = vault.trim();
  if (!name || name.includes('/')) throw new Error('vault 名を入れてください（/ は使えません）');
  return normalizeBase(normalizeBase(server) + encodeURIComponent(name));
}

async function call(c: Credentials, method: string, path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set('Authorization', basic(c));
  return fetch(urlOf(c, path), { ...init, method, headers, cache: 'no-store', credentials: 'omit' });
}

const PROPFIND_BODY =
  '<?xml version="1.0" encoding="utf-8"?><D:propfind xmlns:D="DAV:"><D:prop><D:getetag/><D:resourcetype/></D:prop></D:propfind>';

/** フォルダの中身（Depth: 1）。folder は vault 相対で末尾 /（根は ''） */
export async function list(c: Credentials, folder: string): Promise<Entry[]> {
  const res = await call(c, 'PROPFIND', folder, {
    headers: { Depth: '1', 'Content-Type': 'application/xml; charset=utf-8' },
    body: PROPFIND_BODY,
  });
  if (res.status === 404) return [];
  if (res.status !== 207) throw new HttpError(res.status, folder);
  const doc = new DOMParser().parseFromString(await res.text(), 'application/xml');
  const basePath = decodeURIComponent(new URL(c.base).pathname);
  const out: Entry[] = [];
  for (const r of Array.from(doc.getElementsByTagNameNS('DAV:', 'response'))) {
    const href = r.getElementsByTagNameNS('DAV:', 'href')[0]?.textContent ?? '';
    let p: string;
    try {
      p = decodeURIComponent(new URL(href, c.base).pathname);
    } catch {
      continue;
    }
    if (!p.startsWith(basePath)) continue;
    const dir = r.getElementsByTagNameNS('DAV:', 'collection').length > 0;
    const rel = p.slice(basePath.length).replace(/\/$/, '');
    if (rel === folder.replace(/\/$/, '')) continue;
    const etag = r.getElementsByTagNameNS('DAV:', 'getetag')[0]?.textContent ?? '';
    out.push({ path: rel, etag: strong(etag), dir });
  }
  return out;
}

/** 弱い印（W/）を外す。中身から作る ETag なら、書いた直後でも同じ値になる */
function strong(etag: string): string {
  return etag.trim().replace(/^W\//, '');
}

/** 読む。なければ null */
export async function get(c: Credentials, path: string): Promise<{ text: string; etag: string } | null> {
  const res = await call(c, 'GET', path);
  if (res.status === 404) return null;
  if (!res.ok) throw new HttpError(res.status, path);
  return { text: await res.text(), etag: strong(res.headers.get('ETag') ?? '') };
}

/** 版が変わっていれば読む。同じなら 'same'、なければ null */
export async function getIfChanged(
  c: Credentials,
  path: string,
  etag: string,
): Promise<{ text: string; etag: string } | 'same' | null> {
  const res = await call(c, 'GET', path, { headers: { 'If-None-Match': etag } });
  if (res.status === 304) return 'same';
  if (res.status === 404) return null;
  if (!res.ok) throw new HttpError(res.status, path);
  return { text: await res.text(), etag: strong(res.headers.get('ETag') ?? '') };
}

/**
 * 条件付きで書く。etag が null なら新しいファイルとして（あれば断られる）。
 * 返すのは書いたあとの ETag（返ってこなければ読み直す）
 */
export async function put(c: Credentials, path: string, text: string, etag: string | null): Promise<string> {
  const res = await call(c, 'PUT', path, {
    headers: {
      'Content-Type': 'text/markdown; charset=utf-8',
      ...(etag ? { 'If-Match': etag } : { 'If-None-Match': '*' }),
    },
    body: text,
  });
  if (res.status === 412) throw new PreconditionFailed(path);
  if (!res.ok) throw new HttpError(res.status, path);
  const t = res.headers.get('ETag');
  if (t) return strong(t);
  return (await get(c, path))?.etag ?? '';
}
