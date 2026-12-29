/* Local store that syncs to data.json in a private GitHub repo.
   Works offline. Each document keeps the time it last changed; deletes are kept
   as markers so they reach every device. When two copies differ, the newer one wins. */
(function (root) {
  'use strict';
  const KEY = 'vm-store-v1';     // this device's copy of the data
  const GHKEY = 'vm-github-v1';  // repo, branch, path and token for this device

  const ls = {
    get(k) { try { return root.localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { root.localStorage.setItem(k, v); return true; } catch (e) { return false; } }
  };

  /* ---------------- local store ---------------- */
  const Store = { docs: {}, listeners: new Set() };
  try { const j = JSON.parse(ls.get(KEY) || 'null'); if (j && j.docs) Store.docs = j.docs; } catch (e) {}
  const saveLocal = () => ls.set(KEY, JSON.stringify({ version: 1, docs: Store.docs }));
  const emit = () => { for (const f of [...Store.listeners]) { try { f(); } catch (e) { console.error(e); } } };

  let clock = 0; // never hand out the same time twice on one device
  const now = () => { clock = Math.max(Date.now(), clock + 1); return clock; };
  const clone = v => JSON.parse(JSON.stringify(v));

  function put(path, data) {
    Store.docs[path] = data === null ? { t: now(), del: true } : { t: now(), data: clone(data) };
    saveLocal(); emit(); Sync.soon();
  }
  const rid = () => Math.random().toString(36).slice(2, 10) + now().toString(36).slice(-5);
  const live = path => { const c = Store.docs[path]; return c && !c.del ? c : null; };

  function snapDoc(path) {
    const c = live(path), d = c ? Object.freeze(clone(c.data)) : undefined;
    return { id: path.split('/').pop(), exists: !!c, data: () => d, metadata: { fromCache: false, hasPendingWrites: false } };
  }
  function docRef(path) {
    return {
      id: path.split('/').pop(), path,
      async get() { return snapDoc(path); },
      async set(d) { put(path, d); },
      async update(d) {
        const c = live(path);
        if (!c) throw { code: 'invalid_argument', message: 'Document does not exist' };
        put(path, Object.assign(clone(c.data), clone(d)));
      },
      async delete() { put(path, null); },
      onSnapshot(cb) {
        const f = () => cb(snapDoc(path));
        Store.listeners.add(f); Promise.resolve().then(f);
        return () => Store.listeners.delete(f);
      }
    };
  }
  function colRef(path) {
    const depth = path.split('/').length + 1;
    const list = () => Object.keys(Store.docs)
      .filter(k => k.startsWith(path + '/') && k.split('/').length === depth && live(k))
      .sort().map(snapDoc);
    return {
      path,
      doc(id) { return docRef(path + '/' + (id || rid())); },
      async add(d) { const r = docRef(path + '/' + rid()); put(r.path, d); return r; },
      async get() { const docs = list(); return { docs, size: docs.length, empty: !docs.length, metadata: { fromCache: false } }; },
      onSnapshot(cb) {
        const f = () => { const docs = list(); cb({ docs, size: docs.length, empty: !docs.length, metadata: { fromCache: false, hasPendingWrites: false } }); };
        Store.listeners.add(f); Promise.resolve().then(f);
        return () => Store.listeners.delete(f);
      }
    };
  }
  const db = { doc: docRef, collection: colRef };

  /* ---------------- merging ---------------- */
  function merge(a, b) {
    const out = Object.assign({}, a);
    for (const k of Object.keys(b || {})) {
      const x = out[k], y = b[k];
      if (!y || typeof y.t !== 'number') continue;
      if (!x || y.t > x.t) out[k] = y;
    }
    return out;
  }
  function same(a, b) {
    const ka = Object.keys(a), kb = Object.keys(b || {});
    if (ka.length !== kb.length) return false;
    for (const k of ka) { if (!b[k] || b[k].t !== a[k].t || !!b[k].del !== !!a[k].del) return false; }
    return true;
  }

  /* ---------------- GitHub sync ---------------- */
  const b64enc = s => { const u = new TextEncoder().encode(s); let bin = ''; for (let i = 0; i < u.length; i += 0x8000) bin += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(bin); };
  const b64dec = s => { const bin = atob(String(s).replace(/\s/g, '')); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return new TextDecoder().decode(u); };

  const Sync = {
    state: 'idle', message: '', last: 0, listeners: new Set(),
    _busy: false, _again: false, _timer: null,
    get settings() { try { return JSON.parse(ls.get(GHKEY) || 'null'); } catch (e) { return null; } },
    set settings(v) { ls.set(GHKEY, JSON.stringify(v)); },
    get connected() { const s = this.settings; return !!(s && s.repo && s.token); },
    on(f) { this.listeners.add(f); return () => this.listeners.delete(f); },
    _set(state, message) { this.state = state; this.message = message || ''; for (const f of [...this.listeners]) { try { f(this); } catch (e) {} } },
    soon(ms) { clearTimeout(this._timer); if (this.connected) this._timer = setTimeout(() => this.run(), ms == null ? 1500 : ms); },
    _api(file) {
      const s = this.settings, path = (file || s.path || 'data.json').replace(/^\/+/, '');
      const repo = s.repo.trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/, '').replace(/\/+$/, '');
      const url = 'https://api.github.com/repos/' + repo.split('/').map(encodeURIComponent).join('/') + '/contents/' + path.split('/').map(encodeURIComponent).join('/');
      const headers = { Authorization: 'Bearer ' + s.token.trim(), Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
      return { url, headers, branch: (s.branch || '').trim() };
    },
    async _get(api) {
      const res = await root.fetch(api.url + (api.branch ? '?ref=' + encodeURIComponent(api.branch) : '') + (api.branch ? '&' : '?') + 't=' + Date.now(), { headers: api.headers, cache: 'no-store' });
      if (res.status === 404) return { sha: null, docs: {}, missing: true };
      if (!res.ok) throw httpErr(res.status);
      const j = await res.json();
      let text = j.content ? b64dec(j.content) : '';
      if (!j.content && j.size > 0) {   // over 1 MB GitHub leaves the content out: ask for that exact version's raw bytes
        const raw = await root.fetch(api.url.split('/contents/')[0] + '/git/blobs/' + j.sha, { headers: Object.assign({}, api.headers, { Accept: 'application/vnd.github.raw+json' }), cache: 'no-store' });
        if (!raw.ok) throw httpErr(raw.status);
        text = await raw.text();
      }
      let parsed = {};
      try { parsed = text ? JSON.parse(text) : {}; } catch (e) { throw { msg: 'data.json in the repo is not valid. Fix or restore it from a backup.' }; }
      return { sha: j.sha, docs: (parsed && parsed.docs) || {} };
    },
    async _put(api, docs, sha) {
      const body = { message: 'Update mileage data', content: b64enc(JSON.stringify({ version: 1, app: 'van-mileage', docs }, null, 1) + '\n') };
      if (sha) body.sha = sha;
      if (api.branch) body.branch = api.branch;
      return root.fetch(api.url, { method: 'PUT', headers: Object.assign({ 'Content-Type': 'application/json' }, api.headers), body: JSON.stringify(body) });
    },
    /* Receipt photos: small files kept in the same private repo, next to data.json. */
    async putFile(path, blob) {
      if (!this.connected) throw { msg: 'Connect GitHub in Settings first. Receipts are kept in your private data repo.' };
      const api = this._api(path);
      const b64 = await new Promise((res, rej) => { const r = new root.FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = () => rej(r.error); r.readAsDataURL(blob); });
      const body = { message: 'Add receipt ' + path.split('/').pop(), content: b64 };
      if (api.branch) body.branch = api.branch;
      const res = await root.fetch(api.url, { method: 'PUT', headers: Object.assign({ 'Content-Type': 'application/json' }, api.headers), body: JSON.stringify(body) });
      if (!res.ok) throw httpErr(res.status);
      return path;
    },
    async getFile(path) {
      if (!this.connected) throw { msg: 'Connect GitHub in Settings to see receipts.' };
      const api = this._api(path);
      const res = await root.fetch(api.url + (api.branch ? '?ref=' + encodeURIComponent(api.branch) : ''), { headers: Object.assign({}, api.headers, { Accept: 'application/vnd.github.raw+json' }) });
      if (!res.ok) throw httpErr(res.status);
      return res.blob();
    },
    async run() {
      if (!this.connected) { this._set('off', 'Not connected to GitHub. Data is saved on this device only.'); return false; }
      if (this._busy) { this._again = true; return false; }
      if (root.navigator && root.navigator.onLine === false) { this._set('offline', 'Offline. Changes are saved on this device and will sync later.'); return false; }
      this._busy = true; this._set('syncing', 'Syncing…');
      let ok = false;
      try {
        const api = this._api();
        for (let i = 0; i < 5 && !ok; i++) {
          const remote = await this._get(api);
          const merged = merge(Store.docs, remote.docs);       // newest of each document wins
          if (!same(merged, Store.docs)) { Store.docs = merged; saveLocal(); emit(); }
          if (same(merged, remote.docs) && !remote.missing) { ok = true; break; }
          const res = await this._put(api, merged, remote.sha);
          if (res.ok) { ok = true; break; }
          if (res.status === 409 || res.status === 422) { await sleep(300 + Math.random() * 700); continue; } // changed meanwhile: read again
          throw httpErr(res.status);
        }
        if (ok) { this.last = Date.now(); ls.set(GHKEY + '-last', String(this.last)); this._set('ok', 'Synced ' + timeStr(this.last)); }
        else this._set('error', 'GitHub kept changing during sync. It will try again.');
      } catch (e) {
        const offline = e instanceof TypeError || (root.navigator && root.navigator.onLine === false);
        this._set(offline ? 'offline' : 'error', offline ? 'Can’t reach GitHub. Changes are saved on this device and will sync later.' : (e && e.msg) || 'Sync failed.');
      } finally {
        this._busy = false;
        if (this._again) { this._again = false; this.soon(200); }
      }
      return ok;
    }
  };
  Sync.last = +ls.get(GHKEY + '-last') || 0;
  function httpErr(s) {
    const m = { 401: 'GitHub rejected the token (401). Paste a new token in Setup.', 403: 'The token can’t write to this repo (403). Give it Contents: Read and write on the data repo.', 404: 'Repo not found (404). Check the repo name, and that the token includes that repo.' };
    return { status: s, msg: m[s] || 'GitHub answered ' + s + '. It will try again.' };
  }
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const timeStr = t => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

  /* ---------------- backup ---------------- */
  const Backup = {
    text() { return JSON.stringify({ version: 1, app: 'van-mileage', exported: new Date().toISOString(), docs: Store.docs }, null, 1); },
    restore(text) {
      const j = JSON.parse(text);
      if (!j || typeof j.docs !== 'object') throw new Error('Not a backup from this app');
      const merged = merge(Store.docs, j.docs);
      const added = Object.keys(merged).filter(k => merged[k] !== Store.docs[k]).length;
      Store.docs = merged; saveLocal(); emit(); Sync.soon(300);
      return added;
    }
  };

  root.VM = { db, Sync, Backup, known: path => !!Store.docs[path], _test: { Store, merge, same, b64enc, b64dec } };

  if (root.addEventListener) {
    root.addEventListener('online', () => Sync.soon(300));
    root.addEventListener('focus', () => Sync.soon(300));
    root.document && root.document.addEventListener('visibilitychange', () => { if (root.document.visibilityState === 'visible') Sync.soon(300); });
  }
})(typeof window !== 'undefined' ? window : globalThis);
