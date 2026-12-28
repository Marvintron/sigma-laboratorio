/*
 * Zigma Laboratorios — sync core (pure functions, no DOM).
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

  const COLLECTIONS = ['catalog', 'inventory', 'movements', 'orders', 'payments', 'qcControls', 'qcRuns', 'expenses', 'appointments', 'devices', 'quotes', 'companies', 'equipment', 'logs'];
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
    return { schema: SCHEMA_VERSION, settings: {}, catalog: [], inventory: [], movements: [], orders: [], payments: [], qcControls: [], qcRuns: [], expenses: [], appointments: [], quotes: [], companies: [], equipment: [], logs: [], tombstones: {} };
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
    const s = { schema: SCHEMA_VERSION, tombstones: {} };
    COLLECTIONS.forEach(c => { s[c] = []; s.tombstones[c] = {}; });
    rows.forEach(r => {
      if (r.col === 'settings') { s.settings = r.data; return; }
      if (!COLLECTIONS.includes(r.col)) return;
      if (r.deleted) s.tombstones[r.col][r.id] = r.u; else s[r.col].push(r.data);
    });
    return s;
  }

  // ---------- folios ----------
  /**
   * Per-device folio: ZIG-2026-PC-004. Two offline devices can never produce the same one.
   * The number continues from this device's older SIG- and IKL- (beta) folios of the same year, so no number repeats.
   */
  const FOLIO_PREFIX = 'ZIG';
  const OLD_PREFIXES = ['SIG', 'IKL'];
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
    if (!v) return { flag: '', ref: r.ref, critical: false };
    if (p.normal != null) {
      const ok = [].concat(p.normal).some(n => String(n).trim().toLowerCase() === v.toLowerCase());
      return { flag: ok ? '' : 'abnormal', ref: r.ref, critical: false };
    }
    const num = parseFloat(v.replace(',', '.'));
    if (isNaN(num) || !/^[-+]?\d/.test(v)) return { flag: '', ref: r.ref, critical: false };
    // Critical (panic) limits: results that need an immediate call to the doctor/patient.
    const critical = (p.critLow != null && num < p.critLow) || (p.critHigh != null && num > p.critHigh);
    if (r.min == null || r.max == null) return { flag: '', ref: r.ref, critical };
    return { flag: num > r.max ? 'high' : num < r.min ? 'low' : '', ref: r.ref, critical };
  }
  /** A study for one sex only (test.sex 'F' or 'M') ordered for the other. Unknown sex: no warning. */
  function sexMismatch(test, sex) {
    const k = sexKey(sex);
    return !!(test && test.sex && k && test.sex !== k);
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
      if (def.sex && t.sex === undefined) { t.sex = def.sex; touched = true; } // '' = she removed the rule: keep it
      (def.params || []).forEach(dp => {
        const p = t.params.find(x => x.key === dp.key);
        if (!p) return;
        ['byS', 'options', 'normal', 'critLow', 'critHigh'].forEach(f => {
          if (dp[f] != null && p[f] == null) { p[f] = clone(dp[f]); touched = true; }
        });
        if (dp.options && p.min === 0 && p.max === 999) { delete p.min; delete p.max; p.label = dp.label; touched = true; } // old text-as-number param
      });
      if (touched) changed.push(t.id);
    });
    return changed;
  }

  /**
   * Move params to new standard ranges (unit/min/max/ref/byS/note) only where the install still has
   * exactly the previous default values, i.e. she never edited that range. previous: { key: {unit,min,max,ref} }.
   */
  function upgradeStandardRanges(state, defaults, previous) {
    const changed = [];
    (defaults || []).forEach(def => {
      const t = (state.catalog || []).find(x => x.id === def.id);
      if (!t || !Array.isArray(t.params)) return;
      (def.params || []).forEach(dp => {
        const p = t.params.find(x => x.key === dp.key), old = previous && previous[dp.key];
        if (!p || !old) return;
        // Each field must still be either the pre-v3.8 value or the new standard (anything else = she edited it),
        // and something must still differ from the new standard (otherwise it was already upgraded).
        const F = ['unit', 'min', 'max', 'ref', 'byS', 'note'], same = (x, y) => JSON.stringify(x == null ? null : x) === JSON.stringify(y == null ? null : y);
        if (!F.every(f => same(p[f], old[f]) || same(p[f], dp[f])) || F.every(f => same(p[f], dp[f]))) return;
        F.forEach(f => { if (dp[f] == null) delete p[f]; else p[f] = clone(dp[f]); });
        changed.push(dp.key);
      });
    });
    return changed;
  }

  /**
   * Bring studies that still are as delivered in line with the lab's printed form. plan: { id: { cat: [old, new],
   * name: [old, new], had: [param keys as delivered] } }. Anything she changed stays; `formRev` makes the fields a one-time gift.
   */
  function alignToForm(state, defaults, plan) {
    const changed = [];
    (state.catalog || []).forEach(t => {
      const p = plan[t.id], def = p && (defaults || []).find(d => d.id === t.id); if (!def || t.formRev) return;
      let touched = false;
      if (p.cat && t.category === p.cat[0]) { t.category = p.cat[1]; touched = true; }
      if (p.name && t.name === p.name[0]) { t.name = p.name[1]; touched = true; }
      if (p.had && JSON.stringify((t.params || []).map(x => x.key)) === JSON.stringify(p.had)) {
        t.params = t.params.concat(clone(def.params.filter(x => !p.had.includes(x.key)))); touched = true;
      }
      if (touched) { t.formRev = 1; changed.push(t.id); }
    });
    return changed;
  }
  /** Lines of a study that go in a report: an optional field (opt) nobody filled in is left out, not "Pendiente". */
  const reportParams = (t, results) => ((t && t.params) || []).filter(p => !p.opt || String((results || {})[p.key] ?? '').trim());

  // ---------- payments, cash close, patients ----------
  /** What the patient still owes. Orders from before payments existed (no payTracked) count as paid. */
  // ---------- Safety checks ----------
  /** Check a backup file record by record before restoring: drop what would break screens, keep the rest. */
  function checkBackup(obj) {
    if (!obj || typeof obj !== 'object' || !Array.isArray(obj.orders) || !Array.isArray(obj.catalog)) return { ok: false, reason: 'Este archivo no es un respaldo de Zigma Laboratorios.' };
    const out = Object.assign({}, obj), dropped = {};
    const num = v => (v === '' || v == null || !isFinite(Number(v))) ? null : Number(v);
    const rules = {
      orders: r => { if (typeof r.patientName !== 'string') r.patientName = String(r.patientName ?? ''); if (num(r.total) == null) r.total = 0; if (!Array.isArray(r.tests)) r.tests = []; if (!r.results || typeof r.results !== 'object') r.results = {}; return true; },
      payments: r => num(r.amount) != null,
      expenses: r => num(r.amount) != null,
      movements: r => num(r.qty) != null
    };
    COLLECTIONS.forEach(c => {
      const list = obj[c];
      if (list == null) { out[c] = []; return; }
      if (!Array.isArray(list)) { out[c] = []; dropped[c] = 1; return; }
      let bad = 0;
      out[c] = list.filter(r => {
        const good = r && typeof r === 'object' && typeof r.id === 'string' && r.id && (!rules[c] || rules[c](r));
        if (!good) bad++; return good;
      });
      if (bad) dropped[c] = bad;
    });
    if (!out.settings || typeof out.settings !== 'object') out.settings = {};
    return { ok: true, state: out, dropped };
  }
  const HOUR = 3600000, DAY_MS = 24 * HOUR;
  /**
   * Is there a recent copy outside this device? 'ok', 'old' (changes with no copy for over 20 h), 'folder' (same, and the
   * connected folder stopped receiving copies) or 'check' (there is a copy, but nobody has opened one in 30 days).
   * All times in ms, 0 = never. oldestPending: oldest change still waiting for the cloud (0 = none).
   */
  function backupStatus(o) {
    if (o.cloud && (!o.oldestPending || o.now - o.oldestPending < 20 * HOUR)) return 'ok';
    if (o.lastEdit > (o.lastExport || 0) && o.now - (o.lastExport || 0) > 20 * HOUR) return o.folder ? 'folder' : 'old';
    if (o.lastExport && o.now - (o.lastVerified || 0) > 30 * DAY_MS && o.now > (o.checkLater || 0)) return 'check';
    return 'ok';
  }
  /**
   * Compare a backup file (already through checkBackup) with this device, changing nothing.
   * later: made here after the backup, normal. holes: already existed when it was saved and are not in it (another device's file, or a bad copy).
   * extra: only in the file; what was deleted here on purpose does not count.
   */
  function compareBackup(state, file) {
    const at = Date.parse(file.exportedAt) || 0, by = {}; let holes = 0, extra = 0;
    COLLECTIONS.forEach(c => {
      const theirs = new Map((file[c] || []).map(r => [r.id, r])), gone = (state.tombstones || {})[c] || {}, mine = new Set();
      (state[c] || []).forEach(r => {
        mine.add(r.id); const f = theirs.get(r.id);
        if (f && (f._u || 0) >= (r._u || 0)) return;
        const wasThere = !f && r.createdAt && Date.parse(r.createdAt) <= at; // edited later, but it should have been in the file
        if (at && (r._u || 0) > at && !wasThere) by[c] = (by[c] || 0) + 1; else holes++;
      });
      theirs.forEach((r, id) => { if (!mine.has(id) && !gone[id]) extra++; });
    });
    return { at, later: by, laterTotal: Object.values(by).reduce((a, b) => a + b, 0), holes, extra };
  }
  /** How far (ms) this device's clock is behind the newest change it has saved. Over 10 minutes means the clock is wrong. */
  function clockBehind(state, now) {
    let newest = (state && state.settings && state.settings._u) || 0;
    COLLECTIONS.forEach(c => ((state && state[c]) || []).forEach(r => { if (r && r._u > newest) newest = r._u; }));
    const behind = newest - now;
    return behind > 10 * 60000 ? behind : 0;
  }

  /** Total paid per order id, in one pass over the payments. */
  function paidByOrder(payments) {
    const m = new Map();
    (payments || []).forEach(p => { if (p && p.orderId) m.set(p.orderId, (m.get(p.orderId) || 0) + (Number(p.amount) || 0)); });
    return m;
  }
  // paidMap (optional, from paidByOrder) avoids scanning every payment for every order: years of data stay fast.
  function balanceOf(order, payments, paidMap) {
    if (!order || !order.payTracked || order.billTo || isCancelled(order)) return 0; // billTo: a company pays it, see companyAccount
    const paid = paidMap ? (paidMap.get(order.id) || 0) : (payments || []).filter(p => p.orderId === order.id).reduce((s, p) => s + (Number(p.amount) || 0), 0);
    return Math.max(0, Math.round(((Number(order.total) || 0) - paid) * 100) / 100);
  }
  function cashClose(payments, day) {
    const list = (payments || []).filter(p => (p.date || '').slice(0, 10) === day);
    const byMethod = {};
    list.forEach(p => { byMethod[p.method || 'Otro'] = (byMethod[p.method || 'Otro'] || 0) + (Number(p.amount) || 0); });
    return { total: list.reduce((s, p) => s + (Number(p.amount) || 0), 0), count: list.length, byMethod };
  }
  /** Patients derived from orders: same 10-digit phone AND same name = same patient (a family often shares one phone). */
  function groupPatients(orders) {
    const map = new Map();
    (orders || []).forEach(o => {
      const ph = String(o.phone || '').replace(/\D/g, '').slice(-10);
      const key = patientKey(o);
      if (!map.has(key)) map.set(key, { key, phone: ph, visits: [] });
      map.get(key).visits.push(o);
    });
    return Array.from(map.values()).map(p => {
      p.visits.sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.id || '').localeCompare(a.id || ''));
      const last = p.visits[0];
      return Object.assign(p, { name: last.patientName, sex: last.sex, age: last.age, lastDate: last.date, pid: (p.visits.find(o => o.pid) || {}).pid || '',
        familyId: (p.visits.find(o => o.familyId) || {}).familyId || '',
        colonia: (p.visits.find(o => o.colonia) || {}).colonia || '',
        spent: p.visits.filter(o => !isCancelled(o)).reduce((s, o) => s + (Number(o.total) || 0), 0) });
    }).sort((a, b) => (b.lastDate || '').localeCompare(a.lastDate || ''));
  }

  // ---------- Start fresh (leave demo) ----------
  // Empties orders, payments and the stock ledger. Keeps the catalog (prices, ranges, costs), the supply list
  // (names, minimums, unit costs, expiry) with stock 0, and settings. stamp() turns the removals into tombstones,
  // so other devices drop the same records when they sync.
  /** Delta check: change vs the same patient's previous numeric result for this param. null if nothing to compare. */
  function deltaCheck(orders, order, key, limitPct) {
    const num = v => { const t = String(v == null ? '' : v).trim(); return /^[-+]?\d/.test(t) ? parseFloat(t.replace(',', '.')) : NaN; };
    const cur = num((order.results || {})[key]); if (isNaN(cur)) return null;
    const k = patientKey(order);
    const prev = (orders || []).filter(o => o.id !== order.id && !isCancelled(o) && patientKey(o) === k && (o.date || '') < (order.date || '') && !isNaN(num((o.results || {})[key])))
      .sort((a, b) => (b.date || '').localeCompare(a.date || ''))[0];
    if (!prev) return null;
    const p = num(prev.results[key]);
    const change = p === 0 ? 0 : Math.round((cur - p) / Math.abs(p) * 100);
    return { prev: p, prevDate: prev.date, change, flagged: Math.abs(change) >= (Number(limitPct) || 0) };
  }

  /** Westgard multirule check for the newest value. Returns [] when in control. */
  const WESTGARD_TEXT = {
    '1-2s': 'Un valor fuera de ±2 DE: advertencia, revise antes de reportar',
    '1-3s': 'Un valor fuera de ±3 DE: error aleatorio, no reporte',
    '2-2s': 'Dos seguidos fuera de 2 DE del mismo lado: error sistemático',
    'R-4s': 'Dos seguidos separados por más de 4 DE: error aleatorio',
    '4-1s': 'Cuatro seguidos fuera de 1 DE del mismo lado: error sistemático',
    '10x': 'Diez seguidos del mismo lado de la media: error sistemático'
  };
  function westgard(values, mean, sd) {
    const z = (values || []).map(Number).filter(v => !isNaN(v)).map(v => (v - mean) / sd);
    if (!z.length || !(sd > 0)) return [];
    const n = z.length, last = z[n - 1], tail = k => z.slice(-k);
    const side = (arr, lim) => arr.length && (arr.every(x => x > lim) || arr.every(x => x < -lim));
    const out = [];
    if (Math.abs(last) > 3) out.push('1-3s');
    if (n >= 2 && side(tail(2), 2)) out.push('2-2s');
    if (n >= 2 && Math.abs(z[n - 1] - z[n - 2]) > 4 && Math.abs(z[n - 1]) > 2 && Math.abs(z[n - 2]) > 2) out.push('R-4s');
    if (n >= 4 && side(tail(4), 1)) out.push('4-1s');
    if (n >= 10 && side(tail(10), 0)) out.push('10x');
    if (!out.length && Math.abs(last) > 2) return [{ rule: '1-2s', reject: false, text: WESTGARD_TEXT['1-2s'] }];
    return out.map(rule => ({ rule, reject: true, text: WESTGARD_TEXT[rule] }));
  }

  /** Code 39 barcode as module widths (1 narrow, 3 wide), bars and spaces alternating, '*' start/stop. */
  const C39 = { '0': 'nnnwwnwnn', '1': 'wnnwnnnnw', '2': 'nnwwnnnnw', '3': 'wnwwnnnnn', '4': 'nnnwwnnnw', '5': 'wnnwwnnnn', '6': 'nnwwwnnnn', '7': 'nnnwnnwnw', '8': 'wnnwnnwnn', '9': 'nnwwnnwnn',
    A: 'wnnnnwnnw', B: 'nnwnnwnnw', C: 'wnwnnwnnn', D: 'nnnnwwnnw', E: 'wnnnwwnnn', F: 'nnwnwwnnn', G: 'nnnnnwwnw', H: 'wnnnnwwnn', I: 'nnwnnwwnn', J: 'nnnnwwwnn', K: 'wnnnnnnww', L: 'nnwnnnnww', M: 'wnwnnnnwn',
    N: 'nnnnwnnww', O: 'wnnnwnnwn', P: 'nnwnwnnwn', Q: 'nnnnnnwww', R: 'wnnnnnwwn', S: 'nnwnnnwwn', T: 'nnnnwnwwn', U: 'wwnnnnnnw', V: 'nwwnnnnnw', W: 'wwwnnnnnn', X: 'nwnnwnnnw', Y: 'wwnnwnnnn', Z: 'nwwnwnnnn',
    '-': 'nwnnnnwnw', '.': 'wwnnnnwnn', ' ': 'nwwnnnwnn', '$': 'nwnwnwnnn', '/': 'nwnwnnnwn', '+': 'nwnnnwnwn', '%': 'nnnwnwnwn', '*': 'nwnnwnwnn' };
  function code39(text) {
    const t = String(text || '').toUpperCase();
    [...t].forEach(ch => { if (!C39[ch] || ch === '*') throw new Error('Carácter no válido para Code 39: ' + ch); });
    const out = [];
    ['*', ...t, '*'].forEach((ch, i) => { if (i) out.push(1); [...C39[ch]].forEach(m => out.push(m === 'w' ? 3 : 1)); });
    return out;
  }

  function startFresh(state) {
    state.orders = []; state.payments = []; state.movements = []; state.qcRuns = []; state.appointments = []; state.quotes = [];
    ['companies', 'equipment', 'logs'].forEach(c => { state[c] = (state[c] || []).filter(x => !/^(emp|eq|log)_demo_/.test(x.id)); });
    state.expenses = (state.expenses || []).filter(e => !/^exp_demo_/.test(e.id));
    delete state.selectedOrderId;
    return recomputeStock(state);
  }

  // ---------- Insights (v3.5) ----------
  // Reagents are counted in tests: {packSize: tests per box, packCost: price of the box}. A study says which it uses: reagents {itemId: tests}.
  const perUnit = i => Number(i.packSize) > 0 ? (Number(i.packCost) || 0) / Number(i.packSize) : Number(i.unitCost) || 0;
  function linkedReagents(test, inventory) {
    return Object.entries((test && test.reagents) || {}).map(([id, qty]) => ({ item: (inventory || []).find(i => i.id === id && Number(i.packSize) > 0), qty: Number(qty) || 0 }))
      .filter(m => m.item && m.qty > 0 && m.item.id !== test.consumable);
  }
  /** Everything one study takes out of the inventory: its tube or container, and its reagents. */
  function studyMaterials(test, inventory) {
    const tube = (inventory || []).find(i => i.id === (test && test.consumable));
    return (tube ? [{ item: tube, qty: 1 }] : []).concat(linkedReagents(test, inventory));
  }
  // Cost of running one study once. Reagents linked from Inventario replace the cost typed in the catalog, so none is counted twice.
  const hasKit = (test, inventory) => studyMaterials(test, inventory).some(m => Number(m.item.packSize) > 0);
  function studyCost(test, inventory) {
    const typed = hasKit(test, inventory) ? 0 : Number(test && test.reagentCost) || 0;
    return round2(typed + studyMaterials(test, inventory).reduce((s, m) => s + perUnit(m.item) * m.qty, 0));
  }
  const noReagentCost = (test, inventory) => !hasKit(test, inventory) && !(Number(test && test.reagentCost) > 0);
  /** What to order for `n` units: reagents come in whole boxes. */
  function buyPlan(item, n) {
    const size = Number(item.packSize) || 0; if (!(size > 0)) return { qty: n, packs: null, cost: round2(n * (Number(item.unitCost) || 0)) };
    const packs = Math.ceil(n / size); return { qty: packs * size, packs, cost: round2(packs * (Number(item.packCost) || 0)) };
  }
  function round2(n) { return Math.round(n * 100) / 100; }
  // Name part keeps only letters, digits and spaces: the key goes inside onclick attributes.
  const nameKey = n => normName(n).replace(/[^a-z0-9ñ ]/g, '').replace(/\s+/g, ' ').trim();
  const baseKey = o => { const ph = String(o.phone || '').replace(/\D/g, '').slice(-10); return (ph.length === 10 ? 'tel:' + ph + ':' : 'nom:') + nameKey(o.patientName); };
  /** Same name and phone can still be two people (no phone, or father and son sharing one): o.pid tells them apart. */
  const patientKey = o => baseKey(o) + (o.pid ? '#' + String(o.pid).replace(/[^\w-]/g, '') : '');
  /** 10-digit Mexican number from whatever was typed (+52, spaces, dashes), or '' if it is not one. */
  function phoneDigits(v) {
    let d = String(v == null ? '' : v).replace(/\D/g, '');
    if (d.length === 13 && d.startsWith('521')) d = d.slice(3); else if (d.length === 12 && d.startsWith('52')) d = d.slice(2);
    return d.length === 10 ? d : '';
  }
  /** '' = fine; 'vacio' | 'corto' (not 10 digits) | 'falso' (0000000000, 1234567890…). */
  function phoneProblem(v) {
    if (!String(v == null ? '' : v).replace(/\D/g, '')) return 'vacio';
    const d = phoneDigits(v); if (!d) return 'corto';
    return /^(\d)\1{9}$/.test(d) || d === '1234567890' || d === '0123456789' ? 'falso' : '';
  }
  const ageNum = a => { const n = typeof a === 'number' ? a : /^\s*\d{1,3}\s*$/.test(String(a == null ? '' : a)) ? Number(a) : NaN; return isFinite(n) && n >= 0 && n <= 130 ? n : null; };
  function ageText(a) { const n = ageNum(a); return n === null ? 'Edad sin registrar' : n === 0 ? 'Menos de 1 año' : n === 1 ? '1 año' : `${n} años`; }
  /** Visits grouped by estimated birth year. More than one group = probably two people in one history. */
  function ageClusters(visits) {
    const yr = d => { const t = Date.parse(String(d || '') + 'T12:00:00Z'); return isFinite(t) ? 1970 + t / 31557600000 : null; };
    const pts = (visits || []).map(v => ({ v, b: ageNum(v.age) === null || yr(v.date) === null ? null : yr(v.date) - ageNum(v.age) })).filter(x => x.b !== null).sort((a, b) => a.b - b.b);
    const out = [];
    pts.forEach(x => { const last = out[out.length - 1]; if (last && x.b - last.start <= 2) last.visits.push(x.v); else out.push({ start: x.b, visits: [x.v] }); });
    return out.map(c => c.visits);
  }
  /** Before saving an order: the existing patients it might belong to, when that is not obvious. [] = no question needed. */
  function samePersonChoices(orders, cand) {
    const bk = baseKey(cand);
    const pts = groupPatients((orders || []).filter(o => !isCancelled(o) && baseKey(o) === bk));
    if (pts.length > 1) return pts;
    if (pts.length === 1 && ageClusters(pts[0].visits.concat([Object.assign({ date: cand.date }, cand)])).length > 1) return pts;
    return [];
  }
  const isCancelled = o => !!o && o.status === 'Cancelada';
  const weekday = d => new Date(d + 'T12:00:00Z').getUTCDay();
  function prevMonth(m) { const [y, mo] = m.split('-').map(Number); return mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, '0')}`; }

  /** With `today`, the month in course is compared with the same days of the month before, and never with a half-recorded first month. */
  function monthlyReport(orders, payments, catalog, inventory, month, today) {
    orders = (orders || []).filter(o => !isCancelled(o));
    const byId = new Map((catalog || []).map(t => [t.id, t]));
    const firstVisit = new Map();
    (orders || []).forEach(o => { const k = patientKey(o); if (!firstVisit.has(k) || (o.date || '') < firstVisit.get(k)) firstVisit.set(k, o.date || ''); });
    const paidMap = paidByOrder(payments);
    const sum = (m, maxDay) => {
      const list = (orders || []).filter(o => (o.date || '').slice(0, 7) === m && (!maxDay || Number(o.date.slice(8, 10)) <= maxDay));
      const pts = new Set(list.map(patientKey));
      const studies = {}; let cost = 0;
      list.forEach(o => (o.tests || []).forEach(id => {
        const t = byId.get(id) || { id, name: id, price: 0 };
        const c = studyCost(t, inventory); cost += c;
        const r = studies[id] = studies[id] || { id, name: t.name, count: 0, revenue: 0, cost: 0 };
        r.count++; r.revenue += priceIn(o.prices, id, t); r.cost += c;
      }));
      const revenue = list.reduce((s, o) => s + (Number(o.total) || 0), 0);
      const byWeekday = [0, 0, 0, 0, 0, 0, 0]; list.forEach(o => byWeekday[weekday(o.date)]++);
      return {
        month: m, orders: list.length, patients: pts.size, revenue,
        newPatients: [...pts].filter(k => (firstVisit.get(k) || '').slice(0, 7) === m).length,
        avgTicket: list.length ? Math.round(revenue / list.length) : 0,
        homeDraws: list.filter(o => o.homeDraw).length,
        cost: round2(cost), margin: round2(revenue - cost),
        collected: (payments || []).filter(p => (p.date || '').slice(0, 7) === m).reduce((s, p) => s + (Number(p.amount) || 0), 0),
        owed: list.reduce((s, o) => s + balanceOf(o, payments, paidMap), 0),
        billed: round2(list.filter(o => o.billTo).reduce((s, o) => s + (Number(o.total) || 0), 0)),
        byWeekday,
        avgTatHours: (() => { const t = list.filter(o => o.createdAt && o.completedAt).map(o => (Date.parse(o.completedAt) - Date.parse(o.createdAt)) / 3600000).filter(h => h >= 0);
          return t.length ? Math.round(t.reduce((a, b) => a + b, 0) / t.length * 10) / 10 : null; })(),
        topStudies: Object.values(studies).map(r => Object.assign(r, { cost: round2(r.cost), profit: round2(r.revenue - r.cost) }))
          .sort((a, b) => b.count - a.count || b.revenue - a.revenue)
      };
    };
    const prevDays = today && today.slice(0, 7) === month ? Number(today.slice(8, 10)) : null, start = today ? firstFullMonth(orders) : '';
    const cur = sum(month), prev = sum(prevMonth(month), prevDays), fair = !today || (start && prevMonth(month) >= start);
    cur.prevDays = prevDays;
    cur.prev = { month: prev.month, revenue: prev.revenue, orders: prev.orders, patients: prev.patients };
    cur.revenueChange = fair && prev.revenue ? Math.round((cur.revenue - prev.revenue) / prev.revenue * 100) : null;
    cur.ordersChange = fair && prev.orders ? Math.round((cur.orders - prev.orders) / prev.orders * 100) : null;
    return cur;
  }

  // Follow-up rules: a flagged result in the patient's latest results → remind after `days`.
  // `flags` says which directions count. Order matters: the first matching rule wins.
  const FOLLOW_UP_RULES = [
    { id: 'glucosa', label: 'Control de glucosa', days: 90, match: /glucosa|hba1c|a1c|hemoglobina glicosilada/i, flags: ['high'], why: 'su glucosa salió alta' },
    { id: 'anemia', label: 'Control de anemia', days: 60, match: /hemoglobina$|^hemoglobina|ferritina/i, flags: ['low'], why: 'su hemoglobina salió baja' },
    { id: 'tiroides', label: 'Control de tiroides', days: 90, match: /tsh|t4|t3/i, flags: ['high', 'low'], why: 'su perfil tiroideo salió fuera de rango' },
    { id: 'lipidos', label: 'Control de colesterol', days: 180, match: /colesterol|triglic|ldl/i, flags: ['high'], why: 'su colesterol o triglicéridos salieron altos' },
    { id: 'renal', label: 'Control renal / ácido úrico', days: 180, match: /creatinina|úrico|urico|urea/i, flags: ['high'], why: 'su función renal o ácido úrico salieron alterados' },
    { id: 'psa', label: 'Control de próstata', days: 180, match: /psa/i, flags: ['high'], why: 'su antígeno prostático salió elevado' }
  ];
  const ANNUAL = { id: 'anual', label: 'Chequeo anual', days: 365, why: 'ya pasó un año desde su último chequeo' };
  const daysBetween = (a, b) => Math.round((new Date(b + 'T12:00:00Z') - new Date(a + 'T12:00:00Z')) / 86400000);

  function followUps(orders, catalog, today) {
    orders = (orders || []).filter(o => !isCancelled(o));
    const params = []; (catalog || []).forEach(t => (t.params || []).forEach(p => params.push(p)));
    const pByKey = new Map(params.map(p => [p.key, p]));
    return groupPatients(orders).map(pt => {
      if ((newestConsent(pt.visits) || {}).promo === false) return null; // signed "no" to reminders
      const last = pt.visits[0];
      const days = daysBetween(last.date, today);
      const withResults = pt.visits.find(o => Object.values(o.results || {}).some(v => String(v || '').trim()));
      let rule = null, flagged = [];
      if (withResults) {
        for (const r of FOLLOW_UP_RULES) {
          const hits = Object.entries(withResults.results || {}).map(([k, v]) => [pByKey.get(k), v])
            .filter(([p, v]) => p && r.match.test(p.label) && r.flags.includes(evaluateResult(p, v, withResults.sex).flag)).map(([p]) => p.label);
          if (hits.length) { rule = r; flagged = Array.from(new Set(hits)); break; }
        }
      }
      rule = rule || ANNUAL;
      const sent = pt.visits.some(o => o.reminded && o.reminded[rule.id] && o.reminded[rule.id] >= last.date);
      const due = days >= rule.days - 10 && days <= rule.days + 60 && !sent;
      return due ? { key: pt.key, name: pt.name, phone: pt.phone, age: pt.age, sex: pt.sex, lastDate: last.date, lastId: last.id, days, rule: { id: rule.id, label: rule.label, days: rule.days, why: rule.why }, flagged } : null;
    }).filter(Boolean).sort((a, b) => (a.rule.id === 'anual') - (b.rule.id === 'anual') || b.days - a.days);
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

  // ---------- v3.10: duplicate visits, inventory forecast, study trends ----------
  const normName = n => String(n || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  /** One search rule for every list: ignores accents and capitals; 3+ digits also match the phone. */
  function searchMatch(q, texts, phone) {
    const nq = normName(q); if (!nq) return true;
    if ((texts || []).some(t => normName(t).includes(nq))) return true;
    const dq = String(q).replace(/\D/g, '');
    return dq.length >= 3 && String(phone || '').replace(/\D/g, '').includes(dq);
  }
  /** The patient's newest privacy consent ({at, how, by}) from any of their orders, or null. Asked once per patient. */
  function consentFor(orders, key) {
    return newestConsent((orders || []).filter(o => o.consent && patientKey(o) === key));
  }
  function newestConsent(visits) {
    let best = null; (visits || []).forEach(o => { if (o.consent && o.consent.at && (!best || o.consent.at > best.at)) best = o.consent; }); return best;
  }
  // Signature on screen: strokes [x,y,x,y…] on a 1000-wide pad, thinned so one takes about 1 KB instead of a picture.
  function thinStroke(s) {
    if (s.length <= 4) return s.slice();
    const out = [s[0], s[1]];
    for (let i = 2; i < s.length - 2; i += 2) if (Math.hypot(s[i] - out[out.length - 2], s[i + 1] - out[out.length - 1]) >= 7) out.push(s[i], s[i + 1]);
    out.push(s[s.length - 2], s[s.length - 1]); return out;
  }
  function signatureOk(strokes) {
    let len = 0, lo = Infinity, hi = -Infinity;
    (strokes || []).forEach(s => { for (let i = 0; i < s.length; i += 2) { lo = Math.min(lo, s[i]); hi = Math.max(hi, s[i]); if (i) len += Math.hypot(s[i] - s[i - 2], s[i + 1] - s[i - 1]); } });
    return len >= 200 && hi - lo >= 60;
  }
  /** Hours of fasting a study asks for ("Ayuno 8 a 12 hrs" → 8), 0 when it does not. */
  const fastingHours = t => { const m = /^\s*ayuno\s+(?:de\s+)?(\d{1,2})/i.exec(String(t || '')); return m ? Number(m[1]) : 0; };
  const phone10 = o => { const p = String(o.phone || '').replace(/\D/g, '').slice(-10); return p.length === 10 ? p : ''; };
  /** Same patient (phone or normalized name), same day, at least one study in common = probably typed twice (e.g. PC + phone). */
  function findDuplicateOrders(orders) {
    const byDate = new Map();
    (orders || []).filter(o => !isCancelled(o)).forEach(o => { if (!byDate.has(o.date)) byDate.set(o.date, []); byDate.get(o.date).push(o); });
    const out = [];
    byDate.forEach(list => {
      if (list.length < 2) return;
      const parent = list.map((_, i) => i), find = i => (parent[i] === i ? i : (parent[i] = find(parent[i])));
      let any = false;
      for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
        const a = list[i], b = list[j];
        const same = (phone10(a) && phone10(a) === phone10(b)) || (normName(a.patientName) && normName(a.patientName) === normName(b.patientName));
        if (!same || !(a.tests || []).some(t => (b.tests || []).includes(t))) continue;
        if ((a.notDup || []).includes(b.id) || (b.notDup || []).includes(a.id)) continue;
        parent[find(i)] = find(j); any = true;
      }
      if (!any) return;
      const groups = new Map();
      list.forEach((o, i) => { const r = find(i); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(o); });
      groups.forEach(g => {
        if (g.length < 2) return;
        const count = {}; g.forEach(o => new Set(o.tests || []).forEach(t => { count[t] = (count[t] || 0) + 1; }));
        out.push({ date: g[0].date, name: g[0].patientName, ids: g.map(o => o.id), common: (g[0].tests || []).filter(t => count[t] > 1) });
      });
    });
    return out.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  }

  const dayNum = d => Math.round(Date.parse(String(d).slice(0, 10) + 'T00:00:00Z') / 86400000);
  const localDay = iso => { const d = new Date(iso); return isNaN(d) ? null : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  // ---------- v3.20: predictions that test themselves ----------
  const avg = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0;
  const total = a => a.reduce((x, y) => x + y, 0);
  /** Least squares line y = a + b·x, x = 0,1,2…  t = how many standard errors the slope is away from flat. */
  function linReg(y) {
    const n = y.length, mx = (n - 1) / 2, my = avg(y);
    let sxy = 0, sxx = 0; y.forEach((v, x) => { sxy += (x - mx) * (v - my); sxx += (x - mx) * (x - mx); });
    const b = sxx ? sxy / sxx : 0, a = my - b * mx, at = x => a + b * x;
    const sse = y.reduce((s, v, x) => s + (v - at(x)) * (v - at(x)), 0), se = n > 2 && sxx ? Math.sqrt(sse / (n - 2) / sxx) : 0;
    return { a, b, at, t: se > 1e-9 ? b / se : (Math.abs(b) > 1e-9 ? Math.sign(b) * 99 : 0) };
  }
  // Each method: weekly counts so far (oldest first) → expected count per week over the next h weeks, or null if it needs more data.
  const weighted = s => { let w = 0, q = 0; s.slice(-12).reverse().forEach((v, i) => { const k = Math.pow(0.75, i); w += k; q += k * v; }); return w ? q / w : 0; };
  const METHODS = {
    ponderado: weighted, // weighted moving average: the default
    lineal: (s, h) => { const y = s.slice(-26); if (y.length < 8) return null; return (Math.min(2 * Math.max(...y), Math.max(0, linReg(y).at(y.length - 1 + (h + 1) / 2))) + weighted(s)) / 2; }, // averaged with the default: a line alone overshoots when growth stops
    // Holt with a damped trend (growth fades with time), averaged with the default so it can't run far past a turning point.
    holt: (s, h) => {
      if (s.length < 8) return null;
      const A = 0.3, B = 0.1, D = 0.95; let l = avg(s.slice(0, 4)), t = (avg(s.slice(4, 8)) - l) / 4;
      s.forEach(v => { const p = l + D * t, n = A * v + (1 - A) * p; t = B * (n - l) + (1 - B) * D * t; l = n; });
      let sum = 0, k = 0, f = 1; for (let i = 0; i < h; i++) { f *= D; k += f; sum += l + k * t; }
      return (Math.max(0, sum / h) + weighted(s)) / 2;
    },
    // Season: how the coming weeks compared with the weeks just before them, one year ago (so growth is not mistaken for a season).
    temporada: (s, h) => {
      const i = s.length - 52; if (i < 8) return null;
      const before = s.slice(Math.max(0, i - 8), i), next = s.slice(i, i + h), b = avg(before), n = total(next) + total(before);
      if (b <= 0 || !n) return null;
      return avg(s.slice(-8)) * (1 + (Math.min(3, Math.max(0.33, avg(next) / b)) - 1) * n / (n + 20));
    }
  };
  /** Did the last 4 weeks break away from the 12 before them? Then older weeks (and the methods that suited them) no longer apply. */
  const jumped = s => s.length >= 16 && ['sube', 'baja'].includes(realChange(total(s.slice(-4)), [total(s.slice(-8, -4)), total(s.slice(-12, -8)), total(s.slice(-16, -12))], 3).verdict);
  /**
   * Forecast of a weekly series that checks itself: hides past weeks, predicts them with every method and keeps the most accurate.
   * Another method replaces the default only if it was clearly better on 4+ checks: 10% for a season, 25% for a trend
   * (a trend keeps going past the turning point of a first, still unknown season). `error` comes from choices made
   * without seeing the answer, so it is the error to really expect.
   * stage: 'nuevo' (<4 weeks or <5 units: no number unless opts.prior), 'aprendiendo' (preliminary), 'listo' (tested).
   */
  function autoForecast(series, h, opts) {
    const s = series || [], n = s.length, used = total(s), prior = Number((opts || {}).prior) || 0;
    h = Math.max(1, Math.round(h || 4));
    const folds = [];
    for (let i = Math.max(6, n - h - 38); i + h <= n; i++) {
      const past = s.slice(0, i), p = {}; Object.keys(METHODS).forEach(m => { const v = METHODS[m](past, h); if (v !== null) p[m] = v * h; });
      folds.push({ i, p, jump: jumped(past) ? avg(past.slice(-4)) * h : null, actual: total(s.slice(i, i + h)) });
    }
    const choose = known => {
      let best = 'ponderado', ratio = 0.9;
      Object.keys(METHODS).forEach(m => {
        if (m === 'ponderado') return;
        const f = known.filter(x => x.p[m] !== undefined).slice(-16); if (f.length < 4) return;
        const e = k => total(f.map(x => Math.abs(x.p[k] - x.actual))), base = e('ponderado');
        if (base > 0 && e(m) / base < ratio && (m === 'temporada' || e(m) / base < 0.75)) { ratio = e(m) / base; best = m; }
      });
      return best;
    };
    folds.forEach(f => { const m = choose(folds.filter(x => x.i + h <= f.i)); f.pred = f.jump !== null && m !== 'temporada' ? f.jump : f.p[f.p[m] === undefined ? 'ponderado' : m]; });
    const recent = folds.slice(-26), act = total(recent.map(f => f.actual));
    const ready = n >= 12 && recent.length >= 4 && used >= 20 && act > 0;
    const stage = ready ? 'listo' : n >= 4 && used >= 5 ? 'aprendiendo' : 'nuevo';
    let method = 'ponderado', weekly = null;
    if (ready) { method = choose(folds); weekly = METHODS[method](s, h); if (weekly === null) { method = 'ponderado'; weekly = weighted(s); }
      if (method !== 'temporada' && jumped(s)) { method = 'reciente'; weekly = avg(s.slice(-4)); } }
    else if (prior > 0) { method = 'esperado'; weekly = (prior * 4 + used) / (4 + n); } // the expected use counts as 4 weeks of data
    else if (stage === 'aprendiendo') { method = 'promedio'; weekly = used / n; }
    if (weekly === null) return { stage, method: null, weekly, lo: null, hi: null, error: null, lastCheck: null, scores: {}, weeks: n, weeksToGo: Math.max(1, 4 - n) };
    // 80% range: chance alone (Poisson) plus how little data there is, or the errors actually made if larger.
    const v = weekly * h, info = Math.max(1, ready ? total(s.slice(-12)) : used + prior * 4 * (n ? 1 : 0.25));
    const wob = n >= 4 && avg(s) > 0 ? Math.max(1, total(s.slice(-12).map(x => (x - avg(s.slice(-12))) ** 2)) / (Math.min(n, 12) - 1) / Math.max(0.1, avg(s.slice(-12)))) : 1; // weeks more uneven than chance → wider
    const chance = Math.sqrt((v + v * v / info) * wob) * (ready ? 1 : 1.3), made = ready ? Math.sqrt(avg(recent.map(f => (f.pred - f.actual) * (f.pred - f.actual)))) : 0;
    const half = 1.28 * Math.max(chance, made) / h, last = ready ? folds[folds.length - 1] : null, scores = {};
    if (ready) Object.keys(METHODS).forEach(m => { const f = recent.filter(x => x.p[m] !== undefined), t = total(f.map(x => x.actual)); if (f.length >= 4 && t) scores[m] = total(f.map(x => Math.abs(x.p[m] - x.actual))) / t; });
    return { stage, method, weekly, lo: Math.max(0, weekly - half), hi: weekly + half, scores, weeks: n, weeksToGo: ready ? 0 : Math.max(1, 12 - n),
      error: ready ? total(recent.map(f => Math.abs(f.pred - f.actual))) / act : null,
      lastCheck: last ? { predicted: Math.round(last.pred), actual: last.actual } : null };
  }
  /** Counts per week ending yesterday (today is not over yet), starting at the first event. events: [{date:'YYYY-MM-DD', qty}] */
  function weeklySeries(events, today) {
    const t = dayNum(today) - 1, ev = (events || []).map(e => ({ ago: t - dayNum(e.date), q: Number(e.qty) || 0 })).filter(e => e.ago >= 0);
    if (!ev.length) return [];
    const n = Math.floor((ev.reduce((m, e) => Math.max(m, e.ago), 0) + 1) / 7), out = Array(n).fill(0); // an incomplete first week is left out
    ev.forEach(e => { const w = Math.floor(e.ago / 7); if (w < n) out[n - 1 - w] += e.q; });
    return out;
  }
  /**
   * Purchase forecast for one item. Stock that would expire before being used does not count.
   * bufferPct null = automatic safety stock: 1.65 × daily variation × √delivery days (about 95% of deliveries arrive in time).
   * expectedMonthly (optional, typed by the user) is the starting point while there is little data.
   */
  function predictItem(movements, itemId, opts) {
    const o = Object.assign({ horizon: 30, leadDays: 0, bufferPct: null, stock: 0 }, opts || {}), today = dayNum(o.today), lead = Number(o.leadDays) || 0;
    const ev = (movements || []).filter(m => m.itemId === itemId && m.type === 'salida').map(m => ({ date: localDay(m.date), qty: m.qty })).filter(e => e.date);
    const series = weeklySeries(ev, o.today), f = autoForecast(series, (o.horizon + lead) / 7, { prior: (Number(o.expectedMonthly) || 0) * 7 / 30 });
    const stock = Math.max(0, Number(o.stock) || 0), rate = f.weekly === null ? 0 : f.weekly / 7, days = o.horizon + lead;
    let usable = stock, left = Infinity;
    if (o.expiry) { left = Math.max(0, dayNum(o.expiry) - today); if (f.weekly !== null) usable = Math.min(stock, Math.floor(rate * left + 1e-9)); }
    const base = rate * days, w = series.slice(-12), m = avg(w);
    const sdDay = Math.max(Math.sqrt(rate), w.length > 3 ? Math.sqrt(total(w.map(v => (v - m) * (v - m))) / (w.length - 1) / 7) : 0);
    const safety = o.bufferPct === null ? Math.ceil(1.65 * sdDay * Math.sqrt(lead)) : Math.ceil(base * (Number(o.bufferPct) || 0) / 100 - 1e-9);
    // Current lot lasts until it runs out or expires, whichever comes first.
    const daysLeft = rate > 0 ? Math.min(Math.floor(stock / rate + 1e-9), left) : (stock > 0 && left !== Infinity ? left : null);
    const early = o.bufferPct === null && rate > 0 ? Math.ceil(safety / rate) : 0;
    const orderBy = daysLeft === null ? null : new Date((today + Math.max(0, daysLeft - lead - early)) * 86400000).toISOString().slice(0, 10);
    const demand = Math.ceil(base - 1e-9);
    return Object.assign(f, { daily: Math.round(rate * 100) / 100, demand, demandLo: f.lo === null ? null : Math.floor(f.lo / 7 * days), demandHi: f.hi === null ? null : Math.ceil(f.hi / 7 * days),
      safety, usable, expiringUnused: stock - usable, daysLeft, orderBy, toBuy: f.weekly === null ? null : Math.max(0, demand + safety - usable) });
  }
  /**
   * Is this count a real change or just luck? Compares with earlier periods of the same length.
   * Counts vary by about ±√n on their own (Poisson); if past periods varied more than that, the limits widen.
   */
  function realChange(count, base, z) {
    const n = (base || []).length, m = avg(base || []);
    if (n < 3) return { verdict: 'sin-datos' };
    if (total(base) < 12) { // rare until now: only a clear jump (8 or more) says something
      const u = (total(base) + 3) / n, hi = u + 3 * Math.sqrt(u * (1 + 1 / n));
      return count >= 8 && count > hi ? { verdict: 'sube', expected: Math.round(m), lo: 0, hi: Math.floor(hi) } : { verdict: 'sin-datos' };
    }
    const spread = Math.max(1, total(base.map(v => (v - m) * (v - m))) / (n - 1) / m), half = (z || 2) * Math.sqrt(m * (1 + 1 / n) * spread);
    const lo = Math.max(0, m - half), hi = m + half;
    return { verdict: count > hi ? 'sube' : count < lo ? 'baja' : 'normal', expected: Math.round(m), lo: Math.ceil(lo), hi: Math.floor(hi) };
  }
  /** Last 30 days against the six 30-day periods before: all orders, and each study (stricter limits, since many are checked at once). */
  function recentChanges(orders, catalog, today) {
    const t = dayNum(today) - 1, all = Array(7).fill(0), by = new Map(); let first = -1;
    (orders || []).forEach(o => {
      if (isCancelled(o) || !o.date) return; const ago = t - dayNum(o.date); if (!(ago >= 0)) return;
      if (ago > first) first = ago; const k = Math.floor(ago / 30); if (k > 6) return;
      all[k]++; (o.tests || []).forEach(id => { if (!by.has(id)) by.set(id, Array(7).fill(0)); by.get(id)[k]++; });
    });
    const periods = Math.min(7, Math.floor((first + 1) / 30)); // only complete periods since the lab opened
    const cmp = (a, z) => Object.assign({ count: a[0] }, realChange(a[0], a.slice(1, periods), z));
    const studies = Array.from(by, ([id, a]) => Object.assign({ id, name: ((catalog || []).find(c => c.id === id) || {}).name || id }, cmp(a, 3))).filter(r => r.verdict === 'sube' || r.verdict === 'baja');
    return { periods, orders: cmp(all, 2), studies };
  }
  /** Studies ordered together clearly more often than chance (association rules). Packages are left out: they are already bundles. */
  function studyPairs(orders, catalog) {
    const list = (orders || []).filter(o => !isCancelled(o) && (o.tests || []).length), N = list.length, one = new Map(), two = new Map();
    list.forEach(o => {
      const t = Array.from(new Set(o.tests)).filter(id => !/^pkg_/.test(id)).sort();
      t.forEach((a, i) => { one.set(a, (one.get(a) || 0) + 1); t.slice(i + 1).forEach(b => { const k = a + '|' + b; two.set(k, (two.get(k) || 0) + 1); }); });
    });
    const info = id => (catalog || []).find(c => c.id === id) || { name: id, price: 0 };
    return Array.from(two, ([k, c]) => {
      const [a, b] = k.split('|'), na = one.get(a), nb = one.get(b), exp = na * nb / N;
      return { a, b, nameA: info(a).name, nameB: info(b).name, together: c, confidence: Math.round(c / Math.min(na, nb) * 100), lift: Math.round(c / exp * 10) / 10,
        price: (Number(info(a).price) || 0) + (Number(info(b).price) || 0), z: (c - exp) / Math.sqrt(exp) };
    }).filter(p => p.together >= 5 && p.lift >= 1.5 && p.z >= 3 && p.confidence >= 30).sort((x, y) => y.together - x.together);
  }
  /** Control values creeping toward a limit: a clear slope over the last 8–20 runs that has moved at least 1 SD. null = no drift. */
  function qcDrift(values, mean, sd) {
    const y = (values || []).slice(-20).map(v => (Number(v) - mean) / sd);
    if (y.length < 8 || !(sd > 0) || y.some(v => !isFinite(v))) return null;
    const r = linReg(y), n = y.length; if (Math.abs(r.t) < 3 || Math.abs(r.b * (n - 1)) < 1) return null;
    const now = r.at(n - 1), dir = r.b > 0 ? 1 : -1; if (now * dir < 0) return null; // moving toward the mean is not a problem
    const runsToLimit = Math.max(0, Math.ceil((2 - now * dir) / Math.abs(r.b))); if (runsToLimit > 10) return null; // too far away to act on
    return { dir: dir > 0 ? 'sube' : 'baja', perRun: Math.round(r.b * 100) / 100, now: Math.round(now * 10) / 10, runsToLimit, runs: n };
  }

  /** First month recorded from (nearly) its beginning. Earlier or half-recorded months can't be compared with a whole one. */
  function firstFullMonth(orders) {
    let first = ''; (orders || []).forEach(o => { if (!isCancelled(o) && /^\d{4}-\d{2}-\d{2}/.test(o.date || '') && (!first || o.date < first)) first = o.date; });
    return !first ? '' : Number(first.slice(8, 10)) <= 3 ? first.slice(0, 7) : nextMonth(first.slice(0, 7));
  }
  /**
   * Studies requested per month for the `months` months ending at endMonth (YYYY-MM).
   * The yearly change only uses months recorded in BOTH years (`compared`), and the month in course only up to the same day
   * (needs `today`). Under 3 such months, or fewer than 10 studies last year, there is no percentage: it would be chance.
   */
  function studyTrends(orders, catalog, endMonth, months, today) {
    months = months || 12;
    const start = firstFullMonth(orders), nowMonth = today ? today.slice(0, 7) : '', nowDay = today ? Number(today.slice(8, 10)) : 31;
    const list = []; let m = endMonth;
    for (let i = 0; i < months; i++) { list.unshift(m); m = prevMonth(m); }
    const yearBack = x => { let y = x; for (let i = 0; i < 12; i++) y = prevMonth(y); return y; };
    const idx = new Map(list.map((x, i) => [x, i])), prevIdx = new Map(list.map((x, i) => [yearBack(x), i]));
    const rows = new Map(), monthTotals = list.map(() => 0);
    const seenBefore = list.map(() => 0); // orders a year earlier, per month
    const row = id => { if (!rows.has(id)) { const t = (catalog || []).find(c => c.id === id); rows.set(id, { id, name: t ? t.name : id, counts: list.map(() => 0), prevCounts: list.map(() => 0) }); } return rows.get(id); };
    (orders || []).filter(o => !isCancelled(o)).forEach(o => {
      const mo = String(o.date || '').slice(0, 7);
      if (idx.has(mo)) (o.tests || []).forEach(t => { row(t).counts[idx.get(mo)]++; monthTotals[idx.get(mo)]++; });
      if (prevIdx.has(mo)) {
        const i = prevIdx.get(mo); if (list[i] === nowMonth && Number(String(o.date).slice(8, 10)) > nowDay) return;
        seenBefore[i]++; (o.tests || []).forEach(t => { row(t).prevCounts[i]++; });
      }
    });
    const cmp = list.map((m, i) => i).filter(i => start && yearBack(list[i]) >= start && seenBefore[i] > 0 && !(nowMonth && list[i] > nowMonth));
    const whole = list.filter(m => !nowMonth || m < nowMonth), idxOf = m => idx.get(m);
    const lastM = whole.slice(-3), beforeM = whole.slice(-6, -3), canRecent = beforeM.length === 3 && start && beforeM[0] >= start;
    const pct = (now, before) => Math.round((now - before) / before * 100), at = (arr, ix) => ix.reduce((a, i) => a + arr[i], 0);
    const out = Array.from(rows.values()).map(r => {
      const total = r.counts.reduce((a, b) => a + b, 0), prevTotal = at(r.prevCounts, cmp), cmpTotal = at(r.counts, cmp);
      const max = Math.max(...r.counts);
      const last3 = canRecent ? at(r.counts, lastM.map(idxOf)) : 0, before3 = canRecent ? at(r.counts, beforeM.map(idxOf)) : 0;
      return Object.assign(r, { total, prevTotal, cmpTotal, change: cmp.length >= 3 && prevTotal >= 10 ? pct(cmpTotal, prevTotal) : null,
        peak: max > 0 ? list[r.counts.indexOf(max)] : null, recentChange: before3 >= 5 ? pct(last3, before3) : null });
    }).filter(r => r.total || (cmp.length >= 3 && r.prevTotal)).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
    const readyFrom = start ? Array.from({ length: 14 }).reduce(m => nextMonth(m), start) : null; // third month with a year behind it
    return { months: list, rows: out, monthTotals, compared: cmp.map(i => list[i]), readyFrom };
  }

  // ---------- v3.23: delivery targets, agenda, paper sheets, HIV ----------
  const plusDays = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10);
  const realDay = d => /^\d{4}-\d{2}-\d{2}$/.test(d || '') && isFinite(Date.parse(d + 'T12:00:00Z'));
  const shut = (d, closed) => (closed || []).length < 7 && (closed || []).includes(weekday(d));
  const closedDays = S => (S && Array.isArray(S.closedDays) ? S.closedDays : [0]); // Sundays unless she says otherwise
  function addWorkdays(date, n, closed) { let d = date; for (let left = n, guard = 0; left > 0 && guard < 400; guard++) { d = plusDays(d, 1); if (!shut(d, closed)) left--; } return d; }
  // Studies that take longer than the rest unless she types her own target.
  const SLOW = { urocultivo: 3, pap: 5, ex_faringeo: 3, ex_vaginal: 3, ex_uretral: 3, cultivo_otro: 3, copro3: 3 };
  const targetDays = (t, S) => { const own = t && t.targetDays; if (own !== undefined && own !== null && own !== '' && isFinite(Number(own))) return Number(own); if (t && SLOW[t.id]) return SLOW[t.id]; const d = (S || {}).targetDaysDefault; return d === undefined || d === '' || !isFinite(Number(d)) ? 1 : Number(d); };
  /** Internal target (never shown to the patient): the day by which every study of the order should be ready. */
  function dueDate(o, catalog, S) {
    if (!o || !realDay(o.date)) return null;
    const days = Math.max(0, ...(o.tests || []).map(id => targetDays((catalog || []).find(t => t.id === id), S)));
    return addWorkdays(o.date, days, closedDays(S));
  }
  const isLate = (o, catalog, S, today) => { if (!o || o.status !== 'Pendiente') return false; const d = dueDate(o, catalog, S); return !!d && d < today; };
  const tally = list => Object.entries(list.reduce((m, x) => { m[x] = (m[x] || 0) + 1; return m; }, {})).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  /** How orders dated from..to were delivered against the target. */
  function deliveryStats(orders, catalog, S, from, to) {
    const inR = (orders || []).filter(o => !isCancelled(o) && o.date >= from && o.date <= to), done = inR.filter(o => o.status === 'Completado' && localDay(o.completedAt) && dueDate(o, catalog, S)).map(o => { const end = localDay(o.completedAt); return { o, days: Math.max(0, daysBetween(o.date, end)), late: end > dueDate(o, catalog, S) }; });
    const by = {}; done.forEach(x => (x.o.tests || []).forEach(id => { (by[id] = by[id] || []).push(x); }));
    const redraws = inR.flatMap(o => o.redraws || []), onTime = done.filter(x => !x.late).length;
    return { done: done.length, onTime, pct: done.length ? Math.round(onTime / done.length * 100) : null, openLate: (orders || []).filter(o => isLate(o, catalog, S, to)).length,
      studies: Object.entries(by).map(([id, l]) => { const t = (catalog || []).find(c => c.id === id), d = l.map(x => x.days).sort((a, b) => a - b), own = l.filter(x => localDay(x.o.completedAt) > addWorkdays(x.o.date, targetDays(t, S), closedDays(S))).length;
        return { id, name: t ? t.name : id, count: l.length, late: own, typical: d[Math.floor((d.length - 1) / 2)], target: targetDays(t, S) }; }).sort((a, b) => b.late - a.late || b.count - a.count),
      reasons: tally(done.filter(x => x.late && x.o.lateReason).map(x => x.o.lateReason)), noReason: done.filter(x => x.late && !x.o.lateReason).length, repeats: redraws.length, repeatReasons: tally(redraws.map(r => r.reason || 'Otro')) };
  }
  /** Appointments to remind today: tomorrow's, plus those right after the closed days that follow. */
  function toRemind(appts, today, closed) {
    let last = plusDays(today, 1); for (let i = 0; i < 7 && shut(last, closed); i++) last = plusDays(last, 1);
    return (appts || []).filter(a => a.status === 'cita' && !a.remindedAt && a.date > today && a.date <= last).sort(byHour);
  }
  const byHour = (a, b) => (a.date || '').localeCompare(b.date || '') || (a.time || '99').localeCompare(b.time || '99') || String(a.id).localeCompare(String(b.id));
  function agenda(appts, day) {
    const l = appts || [], on = s => l.filter(a => a.status === s && a.date === day);
    return { waiting: on('espera').sort((a, b) => (b.prio ? 1 : 0) - (a.prio ? 1 : 0) || (a.arrivedAt || '').localeCompare(b.arrivedAt || '')), appts: on('cita').sort(byHour), done: on('atendida'),
      missed: l.filter(a => (a.status === 'cita' || a.status === 'espera') && a.date < day).sort(byHour), next: l.filter(a => a.status === 'cita' && a.date > day).sort(byHour) };
  }
  /** Last moment to eat for an appointment that needs `hours` of fasting. */
  function fastFrom(date, time, hours) {
    if (!realDay(date) || !/^\d{2}:\d{2}$/.test(time || '') || !(hours > 0)) return null;
    const x = new Date(Date.parse(`${date}T${time}:00Z`) - hours * 3600000).toISOString(); return { date: x.slice(0, 10), time: x.slice(11, 16) };
  }
  /** Number printed on a paper order sheet, from whatever she types: "14" → H-PCWN-014. '' when it is not one. */
  function sheetId(v, code) {
    const m = String(v || '').toUpperCase().trim().match(/^(?:H[\s-]*([A-Z0-9]{1,6})[\s-]+)?0*(\d{1,5})$/); if (!m || !Number(m[2])) return '';
    return `H-${m[1] || String(code || 'PC').toUpperCase()}-${m[2].padStart(3, '0')}`;
  }
  const sheetOrder = (orders, sheet) => (orders || []).find(o => o.sheet && o.sheet === sheet && o.status !== 'Cancelada') || null;
  // Each device keeps one record in `devices`: {id, code, sheets: [{code, from, to, at}]}. Only that device writes it, so syncing never loses a printed batch.
  const sheetRanges = devices => (devices || []).flatMap(d => d && Array.isArray(d.sheets) ? d.sheets.filter(r => r && r.code && r.from > 0 && r.to >= r.from) : []);
  /** Which printed sheet she means. A bare "12" is looked up among every printed batch: known → one id; several → options to choose from. */
  function sheetMatch(devices, v, code) {
    const id = sheetId(v, code); if (!id) return { id: '', known: false, options: [] };
    const m = /^H-(.+)-(\d+)$/.exec(id), n = Number(m[2]), all = sheetRanges(devices).filter(r => n >= r.from && n <= r.to).map(r => r.code);
    if (/[a-z]/i.test(String(v))) return { id, known: all.includes(m[1]), options: [] };
    const codes = [...new Set(all)].sort((a, b) => (b === m[1]) - (a === m[1]));
    return codes.length > 1 ? { id: '', known: false, options: codes.map(c => sheetId(String(n), c)) } : { id: codes.length ? sheetId(String(n), codes[0]) : id, known: !!codes.length, options: [] };
  }
  /** Next number to print for a code: above everything printed or captured with it, on any device. */
  function nextSheetNo(devices, orders, code, last) {
    const pre = `H-${code}-`; let max = Number(last) || 0;
    sheetRanges(devices).forEach(r => { if (r.code === code && r.to > max) max = r.to; });
    (orders || []).forEach(o => { if (o.sheet && o.sheet.startsWith(pre)) max = Math.max(max, Number(o.sheet.slice(pre.length)) || 0); });
    return max + 1;
  }
  /** The same sheet captured twice (two devices offline, or a photocopy): groups of orders. */
  function repeatedSheets(orders) {
    const by = new Map(); (orders || []).forEach(o => { if (o.sheet && o.status !== 'Cancelada') by.set(o.sheet, (by.get(o.sheet) || []).concat(o)); });
    return [...by.values()].filter(g => g.length > 1);
  }
  const codeTaken = (devices, deviceId, code) => (devices || []).some(d => d && d.id !== deviceId && d.code === code);
  /** Two devices with one code: the one whose id sorts higher changes, so only one of them moves. */
  const mustChangeCode = (devices, deviceId, code) => (devices || []).some(d => d && d.id < deviceId && d.code === code);
  /** Sheets skipped between the first and last one captured since `since`: probably still on the desk. */
  function missingSheets(orders, since) {
    const all = new Set((orders || []).map(o => o.sheet).filter(Boolean)), by = {};
    (orders || []).forEach(o => { const m = o.date >= since && !o.sheetWas && /^(H-.+-)(\d+)$/.exec(o.sheet || ''); if (m) (by[m[1]] = by[m[1]] || []).push(Number(m[2])); });
    return Object.entries(by).flatMap(([p, n]) => { const out = []; for (let i = Math.min(...n) + 1; i < Math.max(...n) && out.length < 50; i++) { const id = p + String(i).padStart(3, '0'); if (!all.has(id)) out.push(id); } return out; });
  }
  // HIV (NOM-010-SSA-2023): written consent before the test; the result goes to the person, or by the means they chose.
  const HIV = /\b(vih|hiv)\b/i;
  const isHiv = t => !!t && (HIV.test(t.name || '') || (t.params || []).some(p => HIV.test(p.label || '')));
  const hasHiv = (o, catalog) => ((o && o.tests) || []).some(id => isHiv((catalog || []).find(t => t.id === id)));
  const hivMaySend = (o, catalog) => !hasHiv(o, catalog) || !!(o.hiv && o.hiv.delivery === 'whatsapp');
  const hivReactive = (o, catalog) => ((o && o.tests) || []).some(id => (((catalog || []).find(t => t.id === id) || {}).params || []).some(p => HIV.test(p.label || '') && /^\s*(reactiv|positiv)/i.test(String((o.results || {})[p.key] || ''))));

  // ---------- v3.11: promotions, families, zones ----------
  /** A promotion counts on `date` if it is switched on and the date is inside its optional start/end. */
  const promoActive = (p, date) => !!p && p.active !== false && (!p.start || date >= p.start) && (!p.end || date <= p.end);
  /**
   * Price of an order. The promotion discounts the studies only, never the home visit fee.
   * opts.prices {testId: price}: prices agreed with a company or kept by a quote; they replace the catalog price.
   * kind 'pct': always; kind 'family': only when a relative qualifies (see familyQualifies).
   */
  function orderPrice(testIds, catalog, opts) {
    const o = opts || {}, byId = new Map((catalog || []).map(t => [t.id, t]));
    const subtotal = round2((testIds || []).reduce((s, id) => s + priceIn(o.prices, id, byId.get(id)), 0));
    const p = o.promo, applies = p && (p.kind !== 'family' || o.family);
    const discount = applies ? Math.round(subtotal * (Number(p.pct) || 0) / 100) : 0;
    const fee = Number(o.homeDrawFee) || 0;
    return { subtotal, discount, fee, total: subtotal - discount + fee };
  }
  /** True if another member of the family (a different patient) has a non-cancelled order within `withinDays` of date. */
  function familyQualifies(orders, familyId, key, date, withinDays) {
    if (!familyId) return false;
    const d0 = dayNum(date), w = Number(withinDays) || 0;
    return (orders || []).some(o => o.familyId === familyId && !isCancelled(o) && patientKey(o) !== key && Math.abs(dayNum(o.date) - d0) <= w);
  }
  /** Families with two or more patients. */
  function groupFamilies(orders) {
    const fams = new Map();
    groupPatients(orders).forEach(p => {
      if (!p.familyId) return;
      if (!fams.has(p.familyId)) fams.set(p.familyId, { familyId: p.familyId, members: [], spent: 0, lastDate: '' });
      const f = fams.get(p.familyId);
      f.members.push({ key: p.key, name: p.name, phone: p.phone }); f.spent += p.spent;
      if ((p.lastDate || '') > f.lastDate) f.lastDate = p.lastDate;
    });
    return Array.from(fams.values()).filter(f => f.members.length > 1).sort((a, b) => b.lastDate.localeCompare(a.lastDate));
  }
  const firstVisits = orders => { const m = new Map(); (orders || []).filter(o => !isCancelled(o)).forEach(o => { const k = patientKey(o); if (!m.has(k) || o.date < m.get(k)) m.set(k, o.date); }); return m; };
  const inRange = (o, from, to) => !isCancelled(o) && (!from || o.date >= from) && (!to || o.date <= to);
  /** Patients, new patients, orders and income per colonia between from and to (YYYY-MM-DD, inclusive). '' = not captured, listed last. */
  function zoneReport(orders, from, to) {
    const first = firstVisits(orders), zones = new Map();
    (orders || []).filter(o => inRange(o, from, to)).forEach(o => {
      const k = coloniaKey(o.colonia);
      if (!zones.has(k)) zones.set(k, { spell: {}, cp: '', pts: new Set(), orders: 0, revenue: 0, homeDraws: 0 });
      const z = zones.get(k), name = coloniaDisplay(o.colonia);
      z.spell[name] = (z.spell[name] || 0) + 1; if (o.cp && !z.cp) z.cp = String(o.cp).trim();
      z.pts.add(patientKey(o)); z.orders++; z.revenue += Number(o.total) || 0; if (o.homeDraw) z.homeDraws++;
    });
    return Array.from(zones.entries()).map(([k, z]) => ({
      key: k, colonia: k ? Object.entries(z.spell).sort((a, b) => b[1] - a[1] || (a[0] === a[0].toLowerCase()) - (b[0] === b[0].toLowerCase()))[0][0] : '', cp: z.cp,
      patients: z.pts.size, newPatients: [...z.pts].filter(p => (first.get(p) || '') >= (from || '') && (!to || (first.get(p) || '') <= to)).length,
      orders: z.orders, revenue: z.revenue, homeDraws: z.homeDraws
    })).sort((a, b) => (!a.colonia) - (!b.colonia) || b.patients - a.patients || b.revenue - a.revenue);
  }
  /** Per promotion: times used, discount given, income and patients whose first visit came with it. */
  function promoReport(orders, promos, from, to) {
    const first = firstVisits(orders);
    return (promos || []).map(p => {
      const list = (orders || []).filter(o => o.promoId === p.id && inRange(o, from, to));
      return { id: p.id, name: p.name, uses: list.length, discount: list.reduce((s, o) => s + (Number(o.discount) || 0), 0),
        revenue: list.reduce((s, o) => s + (Number(o.total) || 0), 0),
        newPatients: new Set(list.filter(o => first.get(patientKey(o)) === o.date).map(patientKey)).size };
    });
  }

  // ---------- v3.12: neat names and colonias, distance ----------
  const SMALL = new Set(['de', 'del', 'la', 'las', 'los', 'y', 'e', 'en', 'el']);
  /** Collapse spaces; fix capitals only when the text was typed all lower or ALL UPPER (keeps "McDonald"). */
  function tidyText(v) {
    const t = String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
    if (!t || (t !== t.toLowerCase() && t !== t.toUpperCase())) return t;
    return t.toLowerCase().split(' ').map((w, i) => i > 0 && SMALL.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
  }
  const stripColPrefix = v => String(v == null ? '' : v).replace(/^\s*(col\.?|colonia)\s+/i, '');
  /** Grouping key for a colonia: no case, accents, dots, extra spaces or "Col."/"Colonia" prefix. */
  const coloniaKey = v => normName(stripColPrefix(v)).replace(/[.,;:]/g, ' ').replace(/\s+/g, ' ').trim();
  const coloniaDisplay = v => tidyText(stripColPrefix(v).replace(/[.,;:]+\s*$/, ''));
  /** For each colonia key: the most used spelling (capitalized wins a tie) and how many orders. */
  function coloniaSpellings(orders) {
    const m = new Map();
    (orders || []).forEach(o => {
      const k = coloniaKey(o.colonia); if (!k) return;
      if (!m.has(k)) m.set(k, { key: k, count: 0, spell: {} });
      const e = m.get(k), sp = coloniaDisplay(o.colonia); e.count++; e.spell[sp] = (e.spell[sp] || 0) + 1;
    });
    m.forEach(e => { e.spelling = Object.entries(e.spell).sort((a, b) => b[1] - a[1] || (a[0] === a[0].toLowerCase()) - (b[0] === b[0].toLowerCase()))[0][0]; });
    return m;
  }
  /** The spelling to save for a typed colonia: the one already in use for that key, else the tidied text. */
  function canonicalColonia(orders, typed) {
    const k = coloniaKey(typed); if (!k) return '';
    const e = coloniaSpellings(orders).get(k);
    return e ? e.spelling : coloniaDisplay(typed);
  }
  function editDistance(a, b) {
    const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
    for (let j = 1; j <= b.length; j++) d[0][j] = j;
    for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    return d[a.length][b.length];
  }
  /** Colonias whose spellings differ by a typo or two (never by more): candidates to merge, the most used first. */
  function similarColonias(orders) {
    const list = Array.from(coloniaSpellings(orders).values()).sort((a, b) => b.count - a.count);
    const used = new Set(), groups = [];
    list.forEach(a => {
      if (used.has(a.key)) return;
      const members = [a].concat(list.filter(b => b !== a && !used.has(b.key) &&
        editDistance(a.key, b.key) <= (Math.min(a.key.length, b.key.length) >= 8 ? 2 : 1)));
      if (members.length < 2) return;
      members.forEach(m => used.add(m.key));
      groups.push({ suggested: a.spelling, keys: members.map(m => m.key), members: members.map(m => ({ key: m.key, spelling: m.spelling, count: m.count })) });
    });
    return groups.sort((a, b) => b.members.reduce((s, m) => s + m.count, 0) - a.members.reduce((s, m) => s + m.count, 0));
  }
  /** Great-circle distance in km. */
  function distanceKm(a, b) {
    const r = x => x * Math.PI / 180, dLat = r(b.lat - a.lat), dLon = r(b.lon - a.lon);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLon / 2) ** 2;
    return Math.round(2 * 6371 * Math.asin(Math.sqrt(h)) * 100) / 100;
  }

  // ---------- v3.13: running costs ----------
  // An expense is kind 'monthly' (counts every month from `from` to optional `to`, YYYY-MM) or 'once' (counts in the month of `date`).
  // Bimonthly (common in Mexico): a fixed cost with every: 2 counts half each month; a bill with months: 2 counts half in the
  // month it was paid and half in the next one, so no month looks better or worse just because the bill landed there.
  const nextMonth = m => { const [y, mo] = m.split('-').map(Number); return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`; };
  function expenseShare(e, month) {
    const a = Number(e.amount) || 0;
    if (e.kind === 'monthly') return (e.from && e.from <= month && (!e.to || e.to >= month)) ? a / (Number(e.every) === 2 ? 2 : 1) : 0;
    const m = String(e.date || '').slice(0, 7);
    if (Number(e.months) === 2) return m === month || nextMonth(m) === month ? a / 2 : 0;
    return m === month ? a : 0;
  }
  function expensesForMonth(expenses, month) {
    const items = (expenses || []).filter(e => expenseShare(e, month) > 0), cat = {};
    let monthly = 0, once = 0;
    items.forEach(e => { const a = expenseShare(e, month); if (e.kind === 'monthly') monthly += a; else once += a; cat[e.category || 'Otro'] = (cat[e.category || 'Otro'] || 0) + a; });
    return { total: round2(monthly + once), monthly: round2(monthly), once: round2(once), items,
      byCategory: Object.entries(cat).map(([category, amount]) => ({ category, amount: round2(amount) })).sort((a, b) => b.amount - a.amount) };
  }
  /** New amount for a monthly expense starting in `month`, keeping earlier months as they were. Amount 0 = it stops. Returns [old, new|null]. */
  function changeMonthly(e, amount, month, newId) {
    const old = clone(e);
    if (month <= e.from) { if (Number(amount) > 0) { old.amount = Number(amount); return [old, null]; } old.to = e.from; return [old, null]; }
    old.to = prevMonth(month);
    if (!(Number(amount) > 0)) return [old, null];
    const next = clone(e); META.forEach(k => delete next[k]);
    Object.assign(next, { id: newId, from: month, amount: Number(amount) }); if (e.to) next.to = e.to; else delete next.to;
    return [old, next];
  }
  /** What is left after running costs, and the income needed to cover them at this month's study margin. */
  // Premises cost (rent, light…) that each study has to carry, averaged over `months` months so one big bill doesn't swing prices.
  function overheadPerStudy(orders, expenses, month, months) {
    months = months || 3; const ms = []; let m = month;
    for (let i = 0; i < months; i++) { ms.push(m); m = prevMonth(m); }
    const studies = (orders || []).filter(o => !isCancelled(o) && ms.includes((o.date || '').slice(0, 7))).reduce((n, o) => n + (o.tests || []).length, 0);
    const exp = round2(ms.reduce((t, x) => t + expensesForMonth(expenses, x).total, 0));
    return { months, studies, expenses: exp, perStudy: studies ? Math.round(exp / studies) : null };
  }
  // Each test: material cost, profit, profit after its share of the premises, and a suggested price (cost + share + 25%).
  function priceCheck(catalog, inventory, perStudy) {
    const share = Number(perStudy) || 0, rank = { loses: 0, short: 1, ok: 2 };
    return (catalog || []).filter(t => t && !t.archived).map(t => {
      const price = Number(t.price) || 0, material = studyCost(t, inventory), profit = round2(price - material), real = round2(profit - share);
      const minPrice = Math.ceil(material + share);
      return { id: t.id, name: t.name, price, material, profit, share, real, minPrice,
        suggested: Math.ceil(minPrice * 1.25 / 10) * 10, status: price < material ? 'loses' : real < 0 ? 'short' : 'ok' };
    }).sort((a, b) => rank[a.status] - rank[b.status] || a.real - b.real);
  }
  // If more than half the tests don't cover their share, raising prices is the wrong fix: the lab needs more studies a month.
  function priceVolume(rows, oh) {
    const priced = (rows || []).filter(r => r.price > 0), bad = priced.filter(r => r.status !== 'ok').length;
    const avg = priced.length ? priced.reduce((t, r) => t + r.profit, 0) / priced.length : 0, perMonthExp = oh.expenses / (oh.months || 1);
    return { problem: priced.length && bad > priced.length / 2 ? 'volume' : 'prices', bad, perMonth: Math.round(oh.studies / (oh.months || 1)),
      avgProfit: Math.round(avg), neededPerMonth: avg > 0 ? Math.ceil(perMonthExp / avg) : null };
  }
  // Monthly costs with a due day: what is due in the next `ahead` days or overdue up to `back` days, unless marked paid for that month.
  function expensesDue(expenses, todayStr, ahead, back) {
    ahead = ahead == null ? 7 : ahead; back = back == null ? 20 : back;
    const t0 = Date.UTC(+todayStr.slice(0, 4), +todayStr.slice(5, 7) - 1, +todayStr.slice(8, 10)), out = [];
    const thisM = todayStr.slice(0, 7), months = [prevMonth(thisM), thisM, nextMonth(thisM)];
    (expenses || []).forEach(e => {
      if (e.kind !== 'monthly' || !e.dueDay || !e.from) return;
      months.forEach(m => {
        if (m < e.from || (e.to && m > e.to)) return;
        if (Number(e.every) === 2 && monthIndex(m) % 2 !== monthIndex(e.from) % 2) return;
        if ((e.paid || []).includes(m)) return;
        const [y, mo] = m.split('-').map(Number), last = new Date(Date.UTC(y, mo, 0)).getUTCDate(), d = Math.min(Number(e.dueDay), last);
        const days = Math.round((Date.UTC(y, mo - 1, d) - t0) / 86400000);
        if (days <= ahead && days >= -back) out.push({ id: e.id, category: e.category, amount: Number(e.amount) || 0, month: m, due: `${m}-${String(d).padStart(2, '0')}`, days });
      });
    });
    return out.sort((a, b) => a.days - b.days);
  }
  const monthIndex = m => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7));
  function breakEven(r, fixed) {
    const ratio = r.revenue > 0 ? r.margin / r.revenue : 0, avg = r.orders ? r.revenue / r.orders : 0;
    const be = ratio > 0 ? Math.ceil(fixed / ratio) : null;
    return { fixed, realProfit: round2(r.margin - fixed), breakEvenRevenue: be, breakEvenOrders: be != null && avg > 0 ? Math.ceil(be / avg) : null,
      costPerOrder: r.orders ? Math.round(fixed / r.orders) : null, covered: r.margin >= fixed };
  }

  // ---------- Quotes, company accounts, temperature and maintenance log (v3.27) ----------
  const amt = x => Number(x) || 0, sumOf = (l, f) => round2(l.reduce((s, x) => s + amt(f(x)), 0));
  /** What one study was charged at: the agreed price when there is one, else the catalog. */
  function priceIn(prices, id, test) { return prices && prices[id] != null ? amt(prices[id]) : amt(test && test.price); }
  /** company: {pct, prices: {testId: fixed price}}. A fixed price wins over the general discount. */
  function companyPrices(company, ids, catalog) {
    const c = company || {}, out = {};
    (ids || []).forEach(id => { const t = (catalog || []).find(x => x.id === id); if (!t) return; out[id] = c.prices && c.prices[id] != null ? amt(c.prices[id]) : Math.round(amt(t.price) * (100 - amt(c.pct)) / 100); });
    return out;
  }
  /** Account of a company that pays by the month. Payments carry companyId (no orderId). `now` is what it owes today. */
  function companyAccount(id, orders, payments, month) {
    const os = (orders || []).filter(o => o.billTo === id && !isCancelled(o)), ps = (payments || []).filter(p => p.companyId === id), m = x => (x.date || '').slice(0, 7);
    const charges = os.filter(o => m(o) === month).sort((a, b) => (a.date || '').localeCompare(b.date || '') || a.id.localeCompare(b.id)), pays = ps.filter(p => m(p) === month).sort((a, b) => (a.date || '').localeCompare(b.date || ''));
    const prev = round2(sumOf(os.filter(o => m(o) < month), o => o.total) - sumOf(ps.filter(p => m(p) < month), p => p.amount)), charged = sumOf(charges, o => o.total), paid = sumOf(pays, p => p.amount);
    return { prev, charges, charged, payments: pays, paid, balance: round2(prev + charged - paid), now: round2(sumOf(os, o => o.total) - sumOf(ps, p => p.amount)) };
  }
  /** Companies that owe money today, the largest first. */
  function companyDebts(orders, payments, companies) {
    const by = new Map(), e = id => { if (!by.has(id)) by.set(id, { id, name: '', balance: 0 }); return by.get(id); };
    (orders || []).forEach(o => { if (o.billTo && !isCancelled(o)) { const x = e(o.billTo); x.balance += amt(o.total); x.name = x.name || o.billName || ''; } });
    (payments || []).forEach(p => { if (p.companyId && by.has(p.companyId)) by.get(p.companyId).balance -= amt(p.amount); });
    return [...by.values()].map(x => ({ id: x.id, name: ((companies || []).find(c => c.id === x.id) || {}).name || x.name || 'Empresa', balance: round2(x.balance) })).filter(x => x.balance > 0).sort((a, b) => b.balance - a.balance);
  }
  /** Which order used each quote. A cancelled order does not count, so the quote opens again by itself. */
  const quoteOrders = orders => new Map((orders || []).filter(o => o.quoteId && !isCancelled(o)).map(o => [o.quoteId, o]));
  const quoteState = (q, came, today) => came.has(q.id) ? 'vino' : q.status === 'no' ? 'no' : (q.until || '') < today ? 'vencida' : 'abierta';
  /** The newest open quote given to this phone, or null. */
  function quoteFor(quotes, orders, phone, today) {
    const ph = phoneDigits(phone); if (!ph) return null; const came = quoteOrders(orders);
    return (quotes || []).filter(q => phoneDigits(q.phone) === ph && quoteState(q, came, today) === 'abierta').sort((a, b) => String(b.at || b.date).localeCompare(String(a.at || a.date)))[0] || null;
  }
  function quoteStats(quotes, orders, from, to, today) {
    const came = quoteOrders(orders), l = (quotes || []).filter(q => q.date >= from && q.date <= to), n = s => l.filter(q => quoteState(q, came, today) === s).length;
    return { total: l.length, came: n('vino'), open: n('abierta'), lost: n('no') + n('vencida'), sold: sumOf(l.filter(q => came.has(q.id)), q => came.get(q.id).total) };
  }
  /** "4,5" → 4.5. null when it is not a temperature a lab could read. */
  function parseTemp(v) {
    const t = String(v == null ? '' : v).trim().replace(',', '.').replace(/^[−–]/, '-'); if (!/^[+-]?\d{1,3}(\.\d+)?$/.test(t)) return null;
    const n = Number(t); return n < -100 || n > 60 ? null : n;
  }
  // A reading keeps the limits of its day, so changing them later never rewrites the past.
  const tempState = (eq, v) => eq.min != null && v < eq.min ? 'low' : eq.max != null && v > eq.max ? 'high' : 'ok';
  /** One line per day for the printed sheet. Days without a reading are said, never filled in. `closed`: weekdays the lab does not open. */
  function tempMonth(eq, logs, month, today, closed) {
    const [y, mo] = month.split('-').map(Number), n = new Date(Date.UTC(y, mo, 0)).getUTCDate(), mine = (logs || []).filter(l => l.type === 'temp' && l.eq === eq.id), shut = new Set((logs || []).filter(l => l.type === 'cerrado').map(l => l.date));
    const days = Array.from({ length: n }, (_, i) => {
      const date = `${month}-${String(i + 1).padStart(2, '0')}`, readings = mine.filter(l => l.date === date).sort((a, b) => (a.time || '').localeCompare(b.time || '') || String(a.at || '').localeCompare(String(b.at || ''))), good = readings.filter(l => !l.void);
      const state = good.length ? (good.some(l => tempState(l.min != null || l.max != null ? l : eq, l.value) !== 'ok') ? 'fuera' : 'ok') : date > today ? 'futuro' : date < (eq.from || '') ? 'antes' : shut.has(date) || (closed || []).includes(weekday(date)) ? 'cerrado' : date === today ? 'hoy' : 'falta';
      return { date, state, readings };
    });
    const c = s => days.filter(d => d.state === s).length;
    return { days, done: c('ok') + c('fuera'), out: c('fuera'), missing: c('falta'), expected: c('ok') + c('fuera') + c('falta') };
  }
  const plusMonths = (d, n) => { const [y, m, day] = d.split('-').map(Number), last = new Date(Date.UTC(y, m - 1 + n + 1, 0)); return new Date(Date.UTC(last.getUTCFullYear(), last.getUTCMonth(), Math.min(day, last.getUTCDate()))).toISOString().slice(0, 10); };
  /** Next service date: what the last service said, else the date typed with the equipment. '' when none. */
  function nextService(eq, logs) {
    const l = (logs || []).filter(x => x.type === 'servicio' && x.eq === eq.id && !x.void).sort((a, b) => (b.date || '').localeCompare(a.date || '') || String(b.at || '').localeCompare(String(a.at || '')))[0];
    return (l && l.next != null ? l.next : eq.due) || '';
  }
  /** What to do today: temperatures not written yet, and services overdue or within `ahead` days. */
  function logDue(equipment, logs, today, closed, ahead) {
    const live = (equipment || []).filter(e => !e.off), out = [], shut = (closed || []).includes(weekday(today)) || (logs || []).some(l => l.type === 'cerrado' && l.date === today);
    if (!shut) live.forEach(e => { if (e.temp && (e.from || '') <= today && !(logs || []).some(l => l.type === 'temp' && l.eq === e.id && l.date === today && !l.void)) out.push({ kind: 'temp', id: e.id, name: e.name }); });
    return out.concat(live.map(e => { const d = nextService(e, logs); return { kind: 'servicio', id: e.id, name: e.name, date: d, days: d ? dayNum(d) - dayNum(today) : null }; }).filter(x => x.date && x.days <= (ahead == null ? 15 : ahead)).sort((a, b) => a.days - b.days));
  }

  // ---------- Calendar (v3.28) ----------
  const toMin = t => /^\d{1,2}:\d{2}$/.test(t || '') ? Number(t.split(':')[0]) * 60 + Number(t.split(':')[1]) : null, toTime = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  /** settings.agenda: {slot: minutes per appointment, atOnce: people attended at the same time, home: minutes of a home visit, open, close, hours: {weekday: {open, close}}, breakFrom, breakTo}. */
  function agendaRules(S) {
    const a = (S && S.agenda) || {}; return { slot: Number(a.slot) || 15, atOnce: Number(a.atOnce) || 1, home: Number(a.home) || 60, breakFrom: a.breakFrom || '', breakTo: a.breakTo || '' };
  }
  /** {open, close} of that day, or null when the lab does not open. closedDays stays the only place that says which weekdays are closed. */
  function dayHours(S, date) {
    const a = (S && S.agenda) || {}, w = weekday(date); if (closedDays(S).includes(w)) return null;
    const h = (a.hours || {})[w] || {}; return { open: h.open || a.open || '07:00', close: h.close || a.close || '15:00' };
  }
  const apptMins = (a, r) => Number(a.mins) || (a.home ? r.home : r.slot);
  /** Everything that takes a place that day: appointments with an hour (also those already attended) and blocked time. */
  function taken(appts, S, date, id) {
    const r = agendaRules(S);
    return (appts || []).filter(a => a.date === date && a.id !== id && !a.walkin && (['cita', 'espera', 'atendida'].includes(a.status) ? toMin(a.time) != null : a.status === 'bloqueo'))
      .map(a => { const from = a.allDay ? 0 : toMin(a.time); return { a, block: a.status === 'bloqueo', from, to: a.allDay ? 1440 : (from || 0) + apptMins(a, r) }; });
  }
  // The most people attended at one moment between two times (one after the other is not two at once).
  const peak = (list, from, to) => Math.max(0, ...list.filter(x => x.from < to && x.to > from).map(x => { const m = Math.max(from, x.from); return list.filter(y => y.from <= m && y.to > m).length; }));
  function checkIn(list, r, h, from, mins) {
    const to = from + mins, hit = list.filter(x => x.from < to && x.to > from);
    if (!h) return { ok: false, why: 'cerrado', with: [] };
    if (hit.some(x => x.block)) return { ok: false, why: 'bloqueado', with: hit.filter(x => x.block).map(x => x.a.name) };
    if (from < toMin(h.open) || to > toMin(h.close)) return { ok: false, why: 'fuera', with: [] };
    const b1 = toMin(r.breakFrom), b2 = toMin(r.breakTo); if (b1 != null && b2 > b1 && from < b2 && to > b1) return { ok: false, why: 'descanso', with: [] };
    if (peak(hit, from, to) >= r.atOnce) return { ok: false, why: 'lleno', with: hit.map(x => x.a.name) };
    return { ok: true, why: '', with: [] };
  }
  /** Can x = {date, time, mins, home, id} be booked? why: cerrado, bloqueado, fuera, descanso, lleno. It informs: she can still book. */
  function slotCheck(appts, S, x) {
    const r = agendaRules(S), from = toMin(x.time), h = dayHours(S, x.date); if (from == null && h) { const all = taken(appts, S, x.date, x.id).filter(t => t.a.allDay); return all.length ? { ok: false, why: 'bloqueado', with: all.map(t => t.a.name) } : { ok: true, why: '', with: [] }; }
    return checkIn(taken(appts, S, x.date, x.id), r, h, from || 0, apptMins(x, r));
  }
  /** Start times still free. x: {mins, home, id: the one being changed, after: 'HH:MM'} */
  function freeTimes(appts, S, date, x) {
    x = x || {}; const r = agendaRules(S), h = dayHours(S, date); if (!h) return [];
    const list = taken(appts, S, date, x.id), mins = apptMins(x, r), out = [], after = toMin(x.after); 
    for (let m = toMin(h.open); m + mins <= toMin(h.close); m += r.slot) if ((after == null || m >= after) && checkIn(list, r, h, m, mins).ok) out.push(toTime(m));
    return out;
  }
  function nextFree(appts, S, from, x) {
    x = x || {}; for (let i = 0, d = from; i < 90; i++, d = plusDays(d, 1)) { const f = freeTimes(appts, S, d, i ? Object.assign({}, x, { after: '' }) : x); if (f.length) return { date: d, time: f[0] }; }
    return null;
  }
  /** One day for the calendar: how full it is, hour by hour. pct counts minutes of attention over minutes available. */
  function dayLoad(appts, S, date) {
    const r = agendaRules(S), h = dayHours(S, date), all = taken(appts, S, date), ap = all.filter(x => !x.block).sort((a, b) => a.from - b.from || String(a.a.id).localeCompare(String(b.a.id))), noTime = (appts || []).filter(a => a.date === date && a.status === 'cita' && !a.walkin && toMin(a.time) == null);
    const b1 = toMin(r.breakFrom), b2 = toMin(r.breakTo), rests = all.filter(x => x.block).concat(b1 != null && b2 > b1 ? [{ from: b1, to: b2 }] : []);
    const open = h ? toMin(h.open) : 0, close = h ? toMin(h.close) : 0, hours = [], shut = m => rests.some(x => x.from <= m && x.to > m), load = (f, t) => { let can = 0, used = 0; for (let m = f; m < t; m += 5) if (!shut(m)) { can += r.atOnce; used += Math.min(r.atOnce, ap.filter(x => x.from <= m && x.to > m).length); } return { can, used, pct: can ? Math.round(used / can * 100) : null }; };
    for (let m = Math.floor(open / 60) * 60; m < close; m += 60) { const l = load(Math.max(open, m), Math.min(close, m + 60)); hours.push({ hour: m / 60, count: ap.filter(x => x.from >= m && x.from < m + 60).length, pct: l.pct }); }
    const inside = x => h && x.from >= open && x.to <= close, over = ap.filter(x => peak(ap, x.from, x.to) > r.atOnce);
    return { date, open: !!h, blocked: all.some(x => x.a && x.a.allDay), count: ap.length + noTime.length, items: ap.map(x => x.a), blocks: all.filter(x => x.block).map(x => x.a), noTime, outside: ap.filter(x => !inside(x)).map(x => x.a), clash: over.map(x => x.a), hours, pct: load(open, close).pct || 0 };
  }
  /** People who usually arrive without appointment on that weekday, by hour, from the last 8 weeks. null with fewer than 4 weeks of data. */
  function usualWalkins(orders, date, today) {
    const w = weekday(date), from = plusDays(today, -56), l = (orders || []).filter(o => o.date >= from && o.date < today && weekday(o.date) === w && !isCancelled(o)), days = new Set(l.map(o => o.date)); if (days.size < 4) return null;
    const by = {}; l.forEach(o => { if (o.apptId || o.sheet || !o.createdAt) return; const x = new Date(o.createdAt); if (!isNaN(x)) by[x.getHours()] = (by[x.getHours()] || 0) + 1; });
    return { weeks: days.size, hours: Object.fromEntries(Object.entries(by).map(([k, n]) => [k, Math.round(n / days.size)]).filter(e => e[1] > 0)) };
  }

  const api = {
    agendaRules, dayHours, slotCheck, freeTimes, nextFree, dayLoad, usualWalkins, apptMins,
    companyPrices, companyAccount, companyDebts, quoteOrders, quoteState, quoteFor, quoteStats, parseTemp, tempState, tempMonth, plusMonths, nextService, logDue, priceIn,
    SCHEMA_VERSION, COLLECTIONS, normName, clone, bodyOf: body, escapeHtml, randomId, emptyState, migrate, recomputeStock,
    buildIndex, stamp, merge, extract, fromRows, nextFolio, FOLIO_PREFIX, parseCSV, toCSV,
    sexKey, sexMismatch, rangeFor, evaluateResult, FLAG_LABEL, addMissingDefaults, alignToForm, reportParams, upgradeDefaultParams, upgradeStandardRanges, balanceOf, paidByOrder, checkBackup, compareBackup, backupStatus, clockBehind, searchMatch, consentFor, newestConsent, thinStroke, signatureOk, fastingHours, firstFullMonth, targetDays, closedDays, dueDate, isLate, deliveryStats, toRemind, agenda, fastFrom, sheetId, sheetOrder, sheetRanges, sheetMatch, nextSheetNo, repeatedSheets, codeTaken, mustChangeCode, missingSheets, isHiv, hasHiv, hivMaySend, hivReactive, plusDays, addWorkdays, baseKey, phoneDigits, phoneProblem, ageText, ageClusters, samePersonChoices, cashClose, groupPatients,
    studyCost, studyMaterials, linkedReagents, noReagentCost, buyPlan, monthlyReport, followUps, FOLLOW_UP_RULES, startFresh, deltaCheck, westgard, WESTGARD_TEXT, code39,
    findDuplicateOrders, linReg, autoForecast, weeklySeries, predictItem, realChange, recentChanges, studyPairs, qcDrift, studyTrends,
    patientKey, isCancelled, promoActive, orderPrice, familyQualifies, groupFamilies, zoneReport, promoReport,
    tidyText, coloniaKey, coloniaSpellings, canonicalColonia, similarColonias, distanceKm,
    expensesForMonth, changeMonthly, breakEven, overheadPerStudy, priceCheck, priceVolume, expensesDue
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.IkalCore = api;
})(typeof self !== 'undefined' ? self : this);
