/*
 * Sigma Laboratorio — sync core (pure functions, no DOM).
 * Loaded by index.html as a plain script (window.IkalCore) and by Node tests (require).
 *
 * Model (see wiki/sync-model.md):
 *  - Every record in catalog / inventory / movements / orders carries:
 *      _u  last-modified time (ms)       _d  device id that modified it
 *      _c  device id that created it     _ru per-result-key modified time (orders only)
 *  - Deletions are tombstones: state.tombstones[collection][id] = time.
 *  - Merge is last-writer-wins per record (per result key for orders): commutative,
 *    idempotent, so file merge and cloud sync can apply the same data in any order.
 *  - Inventory stock is derived from the movement ledger, never synced as a number.
 */
(function (root) {
  'use strict';

  const COLLECTIONS = ['catalog', 'inventory', 'movements', 'orders', 'payments'];
  const SCHEMA_VERSION = 3;
  const META = new Set(['_u', '_d', '_c', '_ru', 'stock']); // stock is derived from movements

  // ---------- small helpers ----------
  function clone(x) { return x === undefined ? undefined : JSON.parse(JSON.stringify(x)); }

  function body(rec) {
    // JSON of a record without sync metadata, used to detect real changes.
    const o = {};
    Object.keys(rec).sort().forEach(k => { if (!META.has(k)) o[k] = rec[k]; });
    return JSON.stringify(o);
  }

  function escapeHtml(v) {
    return String(v ?? '').replace(/[&<>"'`]/g, c => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;'
    })[c]);
  }

  function randomId(prefix) {
    const rnd = (typeof crypto !== 'undefined' && crypto.randomUUID)
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : Math.random().toString(36).slice(2, 14);
    return `${prefix}_${Date.now().toString(36)}_${rnd}`;
  }

  // ---------- schema / migration ----------
  function emptyState() {
    return { schema: SCHEMA_VERSION, settings: {}, catalog: [], inventory: [], movements: [], orders: [], payments: [], tombstones: {} };
  }

  function signedQty(m) {
    const q = Number(m.qty) || 0;
    if (m.type === 'entrada') return q;
    if (m.type === 'salida') return -q;
    return q; // 'ajuste' is already signed
  }

  /** Stock = sum of the movement ledger. Mutates and returns state. */
  function recomputeStock(state) {
    const sums = {};
    (state.movements || []).forEach(m => { sums[m.itemId] = (sums[m.itemId] || 0) + signedQty(m); });
    (state.inventory || []).forEach(i => { i.stock = Math.round((sums[i.id] || 0) * 1000) / 1000; });
    return state;
  }

  /**
   * Bring any older saved state (v1/v2 backups) up to the current schema.
   * Adds a deterministic opening-balance movement so the ledger matches the stored stock.
   */
  function migrate(input) {
    const s = Object.assign(emptyState(), clone(input) || {});
    delete s.selectedOrderId; delete s.posSelectedIds;
    s.tombstones = s.tombstones || {};
    COLLECTIONS.forEach(c => { s[c] = Array.isArray(s[c]) ? s[c] : []; s.tombstones[c] = s.tombstones[c] || {}; });
    s.settings = s.settings || {};

    if ((input && input.schema) !== SCHEMA_VERSION) {
      const sums = {};
      s.movements.forEach(m => { sums[m.itemId] = (sums[m.itemId] || 0) + signedQty(m); });
      const earliest = s.movements.reduce((min, m) => (m.date && m.date < min ? m.date : min), new Date().toISOString());
      s.inventory.forEach(i => {
        const delta = (Number(i.stock) || 0) - (sums[i.id] || 0);
        const baseId = 'mov_base_' + i.id;
        if (delta !== 0 && !s.movements.some(m => m.id === baseId)) {
          s.movements.push({
            id: baseId, date: earliest, itemId: i.id, itemName: i.name, qty: delta,
            type: 'ajuste', device: 'Migración', reason: 'Saldo inicial (migración de datos)'
          });
        }
      });
      s.schema = SCHEMA_VERSION;
    }
    return recomputeStock(s);
  }

  // ---------- change tracking ----------
  /** Snapshot of record bodies, used by stamp() to see what changed since the last save. */
  function buildIndex(state) {
    const idx = { settings: body(state.settings || {}) };
    COLLECTIONS.forEach(c => {
      idx[c] = new Map();
      (state[c] || []).forEach(r => idx[c].set(r.id, { b: body(r), results: c === 'orders' ? clone(r.results || {}) : null }));
    });
    return idx;
  }

  /**
   * Compare state with the previous index; stamp changed records with (now, deviceId),
   * write tombstones for removed records. Returns { index, changed: [{col,id}] }.
   */
  function stamp(state, prevIndex, deviceId, now) {
    now = now || Date.now();
    const changed = [];
    const ts = state.tombstones = state.tombstones || {};

    if (body(state.settings || {}) !== prevIndex.settings) {
      state.settings._u = now; state.settings._d = deviceId;
      changed.push({ col: 'settings', id: 'settings' });
    }

    COLLECTIONS.forEach(c => {
      ts[c] = ts[c] || {};
      const prev = prevIndex[c] || new Map();
      const seen = new Set();
      (state[c] || []).forEach(r => {
        if (!r.id) r.id = randomId(c.slice(0, 3));
        seen.add(r.id);
        const before = prev.get(r.id);
        const b = body(r);
        if (before && before.b === b) return;
        r._u = now; r._d = deviceId;
        if (!r._c) r._c = deviceId;
        if (c === 'orders') {
          r._ru = r._ru || {};
          const oldRes = (before && before.results) || {};
          const res = r.results || {};
          new Set([...Object.keys(oldRes), ...Object.keys(res)]).forEach(k => {
            if ((oldRes[k] ?? '') !== (res[k] ?? '')) r._ru[k] = now;
          });
        }
        if (ts[c][r.id]) delete ts[c][r.id]; // re-created
        changed.push({ col: c, id: r.id });
      });
      prev.forEach((_, id) => {
        if (!seen.has(id)) { ts[c][id] = now; changed.push({ col: c, id }); }
      });
    });

    return { index: buildIndex(state), changed };
  }

  // ---------- merge ----------
  function newer(a, b) {
    // true if b should replace a (deterministic tie-break so every device agrees)
    const au = a._u || 0, bu = b._u || 0;
    if (bu !== au) return bu > au;
    if (au === 0) return null; // both legacy: caller decides
    const ad = a._d || '', bd = b._d || '';
    if (ad !== bd) return bd > ad;
    return body(b) > body(a);
  }

  function mergeOrder(a, b) {
    let win = newer(a, b);
    if (win === null) {
      // legacy (no timestamps): old heuristic — completed or more results wins
      const ar = Object.keys(a.results || {}).length, br = Object.keys(b.results || {}).length;
      win = (b.status === 'Completado' && a.status !== 'Completado') || br > ar;
    }
    const base = clone(win ? b : a), other = win ? a : b;
    // results merged key by key, each key last-writer-wins
    const res = Object.assign({}, base.results || {});
    const ru = Object.assign({}, base._ru || {});
    const oRes = other.results || {}, oRu = other._ru || {};
    Object.keys(oRes).forEach(k => {
      const take = !(k in res)
        || (oRu[k] || 0) > (ru[k] || 0)
        || ((oRu[k] || 0) === (ru[k] || 0) && res[k] === '' && oRes[k] !== '');
      if (take) { res[k] = oRes[k]; if (oRu[k]) ru[k] = oRu[k]; }
    });
    const sorted = o => Object.keys(o).sort().reduce((a, k) => (a[k] = o[k], a), {});
    base.results = sorted(res); base._ru = sorted(ru);
    return base;
  }

  function sameRecord(a, b) { return body(a) === body(b) && (a._u || 0) === (b._u || 0) && (a._d || '') === (b._d || ''); }

  /**
   * Merge `incoming` (full state or a partial slice from the cloud) into a copy of `local`.
   * Pure: returns { state, stats, changed } and never mutates its inputs.
   */
  function merge(local, incoming) {
    const out = migrate(local);
    const inc = migrate(incoming || {});
    const stats = { added: 0, updated: 0, deleted: 0, renamed: 0, byCol: {} };
    const changed = [];
    const bump = (c, k) => { stats.byCol[c] = stats.byCol[c] || { added: 0, updated: 0, deleted: 0 }; stats.byCol[c][k]++; stats[k]++; };

    // settings: whole object last-writer-wins
    if (incoming && incoming.settings && Object.keys(incoming.settings).length) {
      const w = newer(out.settings || {}, inc.settings);
      if (w || (w === null && !Object.keys(out.settings || {}).length)) {
        if (body(out.settings) !== body(inc.settings)) { out.settings = clone(inc.settings); changed.push({ col: 'settings', id: 'settings' }); }
      }
    }

    COLLECTIONS.forEach(c => {
      const map = new Map(out[c].map(r => [r.id, r]));
      const tsOut = out.tombstones[c], tsIn = inc.tombstones[c] || {};

      (inc[c] || []).forEach(r => {
        const cur = map.get(r.id);
        if (!cur) { map.set(r.id, clone(r)); bump(c, 'added'); changed.push({ col: c, id: r.id }); return; }
        if (sameRecord(cur, r)) return;

        // Same folio created independently on two devices: keep both.
        // Deterministic on every device: the creator id that sorts higher moves to "<folio>-XXXX".
        if (c === 'orders' && cur._c && r._c && cur._c !== r._c) {
          const loser = cur._c > r._c ? cur : r, keeper = loser === cur ? r : cur;
          const altId = `${r.id}-${String(loser._c).slice(-4).toUpperCase()}`;
          const moved = Object.assign(clone(loser), { id: altId });
          const existing = map.get(altId);
          map.set(altId, existing ? mergeOrder(existing, moved) : moved);
          map.set(r.id, clone(keeper));
          stats.renamed++; bump(c, 'added'); changed.push({ col: c, id: altId }, { col: c, id: r.id });
          return;
        }
        const merged = c === 'orders' ? mergeOrder(cur, r) : (newer(cur, r) ? clone(r) : cur);
        if (!sameRecord(merged, cur) || body(merged) !== body(cur)) {
          map.set(r.id, merged); bump(c, 'updated'); changed.push({ col: c, id: r.id });
        }
      });

      // tombstones: union (max time), then drop records not modified after their deletion
      Object.keys(tsIn).forEach(id => { if ((tsIn[id] || 0) > (tsOut[id] || 0)) tsOut[id] = tsIn[id]; });
      Object.keys(tsOut).forEach(id => {
        const r = map.get(id);
        if (r && (r._u || 0) <= tsOut[id]) { map.delete(id); bump(c, 'deleted'); changed.push({ col: c, id }); }
        else if (r) delete tsOut[id]; // edited after delete: edit wins
      });

      out[c] = Array.from(map.values());
    });

    out.orders.sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.id || '').localeCompare(a.id || ''));
    out.movements.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    recomputeStock(out);
    return { state: out, stats, changed };
  }

  /** Records/tombstones for a list of {col,id} keys, shaped for the cloud adapter. */
  function extract(state, keys) {
    const seen = new Set(); const out = [];
    keys.forEach(({ col, id }) => {
      const k = col + '|' + id; if (seen.has(k)) return; seen.add(k);
      if (col === 'settings') { out.push({ col, id, u: state.settings._u || 0, data: state.settings }); return; }
      const r = (state[col] || []).find(x => x.id === id);
      if (r) out.push({ col, id, u: r._u || 0, data: r });
      else if (state.tombstones && state.tombstones[col] && state.tombstones[col][id]) out.push({ col, id, u: state.tombstones[col][id], deleted: true });
    });
    return out;
  }

  /** Inverse of extract(): turn cloud rows into a partial state that merge() understands. */
  function fromRows(rows) {
    const s = { schema: SCHEMA_VERSION, catalog: [], inventory: [], movements: [], orders: [], payments: [], tombstones: {} };
    COLLECTIONS.forEach(c => { s.tombstones[c] = {}; });
    rows.forEach(r => {
      if (r.col === 'settings') { s.settings = r.data; return; }
      if (!COLLECTIONS.includes(r.col)) return;
      if (r.deleted) s.tombstones[r.col][r.id] = r.u; else s[r.col].push(r.data);
    });
    return s;
  }

  // ---------- folios ----------
  /**
   * Per-device folio: SIG-2026-PC-004. Two offline devices can never produce the same one.
   * The number continues from this device's older IKL- (beta) folios of the same year, so no number repeats.
   */
  const FOLIO_PREFIX = 'SIG';
  const OLD_PREFIXES = ['IKL'];
  function nextFolio(orders, deviceCode, year) {
    const code = String(deviceCode || 'PC').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) || 'PC';
    const tails = [FOLIO_PREFIX, ...OLD_PREFIXES].map(p => `${p}-${year}-${code}-`);
    let max = 0;
    (orders || []).forEach(o => {
      const t = o.id && tails.find(x => o.id.startsWith(x));
      if (t) { const n = parseInt(o.id.slice(t.length), 10); if (n > max) max = n; }
    });
    return `${FOLIO_PREFIX}-${year}-${code}-` + String(max + 1).padStart(3, '0');
  }

  // ---------- result evaluation ----------
  // A catalog param may have:  min/max/ref (numeric), byS: { F: {min,max,ref}, M: {...} } (sex-specific),
  // normal: 'No reactivo' | ['Negativo', ...] (qualitative), options: [...] (suggested values).
  function sexKey(sex) {
    const s = String(sex || '').trim().toLowerCase();
    return s.startsWith('f') ? 'F' : s.startsWith('m') ? 'M' : '';
  }
  function rangeFor(p, sex) {
    const k = sexKey(sex);
    const r = (p.byS && k && p.byS[k]) || p;
    return { min: r.min, max: r.max, ref: r.ref != null ? r.ref : (p.ref || '') };
  }
  /** Returns { flag: ''|'high'|'low'|'abnormal', ref } for one result value. */
  function evaluateResult(p, value, sex) {
    const v = String(value == null ? '' : value).trim();
    const r = rangeFor(p, sex);
    if (!v) return { flag: '', ref: r.ref };
    if (p.normal != null) {
      const ok = [].concat(p.normal).some(n => String(n).trim().toLowerCase() === v.toLowerCase());
      return { flag: ok ? '' : 'abnormal', ref: r.ref };
    }
    const num = parseFloat(v.replace(',', '.'));
    if (isNaN(num) || r.min == null || r.max == null || !/^[-+]?\d/.test(v)) return { flag: '', ref: r.ref };
    return { flag: num > r.max ? 'high' : num < r.min ? 'low' : '', ref: r.ref };
  }
  const FLAG_LABEL = { high: '↑ Alto', low: '↓ Bajo', abnormal: '⚠ Fuera de ref.' };

  /** Add default catalog studies this install doesn't have yet (unless the user deleted them). */
  function addMissingDefaults(state, defaults) {
    const have = new Set((state.catalog || []).map(t => t.id));
    const deleted = (state.tombstones && state.tombstones.catalog) || {};
    const added = [];
    (defaults || []).forEach(t => { if (!have.has(t.id) && !deleted[t.id]) { state.catalog.push(clone(t)); added.push(t.id); } });
    return added;
  }

  /**
   * For studies that came from the defaults: add new range features (byS, options, normal) to params
   * that don't have them yet. Never touches name, price, fasting, or min/max she may rely on.
   */
  function upgradeDefaultParams(state, defaults) {
    const changed = [];
    (defaults || []).forEach(def => {
      const t = (state.catalog || []).find(x => x.id === def.id);
      if (!t || !Array.isArray(t.params)) return;
      let touched = false;
      (def.params || []).forEach(dp => {
        const p = t.params.find(x => x.key === dp.key);
        if (!p) return;
        ['byS', 'options', 'normal'].forEach(f => {
          if (dp[f] != null && p[f] == null) { p[f] = clone(dp[f]); touched = true; }
        });
        if (dp.options && p.min === 0 && p.max === 999) { delete p.min; delete p.max; p.label = dp.label; touched = true; } // old text-as-number param
      });
      if (touched) changed.push(t.id);
    });
    return changed;
  }

  // ---------- payments, cash close, patients ----------
  /** What the patient still owes. Orders from before payments existed (no payTracked) count as paid. */
  function balanceOf(order, payments) {
    if (!order || !order.payTracked) return 0;
    const paid = (payments || []).filter(p => p.orderId === order.id).reduce((s, p) => s + (Number(p.amount) || 0), 0);
    return Math.max(0, Math.round(((Number(order.total) || 0) - paid) * 100) / 100);
  }
  function cashClose(payments, day) {
    const list = (payments || []).filter(p => (p.date || '').slice(0, 10) === day);
    const byMethod = {};
    list.forEach(p => { byMethod[p.method || 'Otro'] = (byMethod[p.method || 'Otro'] || 0) + (Number(p.amount) || 0); });
    return { total: list.reduce((s, p) => s + (Number(p.amount) || 0), 0), count: list.length, byMethod };
  }
  /** Patients derived from orders: same 10-digit phone = same patient (else same name). */
  function groupPatients(orders) {
    const map = new Map();
    (orders || []).forEach(o => {
      const ph = String(o.phone || '').replace(/\D/g, '').slice(-10);
      const key = ph.length === 10 ? 'tel:' + ph : 'nom:' + String(o.patientName || '').trim().toLowerCase();
      if (!map.has(key)) map.set(key, { key, phone: ph, visits: [] });
      map.get(key).visits.push(o);
    });
    return Array.from(map.values()).map(p => {
      p.visits.sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.id || '').localeCompare(a.id || ''));
      const last = p.visits[0];
      return Object.assign(p, { name: last.patientName, sex: last.sex, age: last.age, lastDate: last.date,
        spent: p.visits.reduce((s, o) => s + (Number(o.total) || 0), 0) });
    }).sort((a, b) => (b.lastDate || '').localeCompare(a.lastDate || ''));
  }

  // ---------- CSV (RFC 4180) ----------
  function parseCSV(text) {
    text = String(text || '').replace(/^\uFEFF/, '');
    const delim = (() => { // Excel in es-MX often saves with ';'
      const first = text.split(/\r?\n/)[0] || '';
      return (first.match(/;/g) || []).length > (first.match(/,/g) || []).length ? ';' : ',';
    })();
    const rows = []; let row = []; let f = ''; let q = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (q) {
        if (ch === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; }
        else f += ch;
      } else if (ch === '"') q = true;
      else if (ch === delim) { row.push(f); f = ''; }
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        row.push(f); f = '';
        if (row.some(x => x !== '')) rows.push(row);
        row = [];
      } else f += ch;
    }
    row.push(f); if (row.some(x => x !== '')) rows.push(row);
    return rows;
  }

  function toCSV(rows) {
    const cell = v => {
      let s = String(v ?? '');
      if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // block spreadsheet formula injection
      return /[",;\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    return '\uFEFF' + rows.map(r => r.map(cell).join(',')).join('\r\n');
  }

  const api = {
    SCHEMA_VERSION, COLLECTIONS, clone, bodyOf: body, escapeHtml, randomId, emptyState, migrate, recomputeStock,
    buildIndex, stamp, merge, extract, fromRows, nextFolio, FOLIO_PREFIX, parseCSV, toCSV,
    sexKey, rangeFor, evaluateResult, FLAG_LABEL, addMissingDefaults, upgradeDefaultParams, balanceOf, cashClose, groupPatients
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.IkalCore = api;
})(typeof self !== 'undefined' ? self : this);
