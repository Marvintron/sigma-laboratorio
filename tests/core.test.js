// Behaviour tests for core.js. Run: open tests/index.html in a browser (or `node tests/core.test.js`).
(function () {
  const C = typeof IkalCore !== 'undefined' ? IkalCore : require('../core.js');
  const results = [];
  const test = (name, fn) => { try { fn(); results.push({ name, ok: true }); } catch (e) { results.push({ name, ok: false, err: e.message }); } };
  const eq = (a, b, msg) => { const A = JSON.stringify(a), B = JSON.stringify(b); if (A !== B) throw new Error(`${msg || ''} expected ${B} got ${A}`); };
  const ok = (v, msg) => { if (!v) throw new Error(msg || 'expected truthy'); };

  // A device: holds state + index, edits go through stamp() like the app's saveState().
  function device(id, code, base, t0) {
    const d = { id, code, state: C.migrate(base || C.emptyState()), now: t0 || 1000 };
    d.index = C.buildIndex(d.state);
    d.save = () => { d.now += 10; const r = C.stamp(d.state, d.index, d.id, d.now); d.index = r.index; return r.changed; };
    d.pull = other => { const r = C.merge(d.state, other.state); d.state = r.state; d.index = C.buildIndex(d.state); return r; };
    return d;
  }
  const order = (id, extra) => Object.assign({ id, date: '2026-12-01', patientName: 'P ' + id, tests: ['bh'], total: 200, status: 'Pendiente', results: {} }, extra || {});
  const canon = s => JSON.stringify({ p: (s.payments || []).map(p => [p.id, p.amount]).sort(), o: s.orders.map(o => [o.id, o.patientName, o.status, o.results]).sort(), m: s.movements.map(m => m.id).sort(), i: s.inventory.map(i => [i.id, i.stock, i.min]).sort(), c: s.catalog.map(c => [c.id, c.price]).sort(), st: s.settings.labName });

  const seed = () => ({ settings: { labName: 'Ikal' }, catalog: [{ id: 'bh', name: 'BH', price: 200, consumable: 'tube' }],
    inventory: [{ id: 'tube', name: 'Tubo', stock: 30, min: 5, unit: 'pza' }], movements: [{ id: 'm1', date: '2026-11-01T00:00:00Z', itemId: 'tube', qty: 5, type: 'salida' }], orders: [] });

  test('migration adds an opening balance so stock is unchanged', () => {
    const s = C.migrate(seed());
    eq(s.inventory[0].stock, 30);
    ok(s.movements.some(m => m.id === 'mov_base_tube' && m.qty === 35));
  });

  test('folios are per device and never collide', () => {
    const orders = [order('IKL-2026-PC-001'), order('IKL-2026-PC-002'), order('IKL-2026-CEL-007')];
    eq(C.nextFolio(orders, 'PC', 2026), 'ZIG-2026-PC-003');
    eq(C.nextFolio(orders, 'cel', 2026), 'ZIG-2026-CEL-008');
    eq(C.nextFolio([], 'PC', 2027), 'ZIG-2027-PC-001');
  });

  test('ZIG- numbering continues after old SIG- and IKL- folios and never repeats', () => {
    const orders = [order('IKL-2026-PC-001'), order('SIG-2026-PC-002')];
    eq(C.nextFolio(orders, 'PC', 2026), 'ZIG-2026-PC-003');
    orders.push(order('ZIG-2026-PC-003'));
    eq(C.nextFolio(orders, 'PC', 2026), 'ZIG-2026-PC-004');
    orders.push(order('SIG-2026-PC-009'));
    eq(C.nextFolio(orders, 'PC', 2026), 'ZIG-2026-PC-010', 'an old folio with a higher number counts');
    eq(C.nextFolio([order('IKL-2026-001')], 'PC', 2026), 'ZIG-2026-PC-001', 'old demo folios without a code do not count');
  });

  test('offline orders on PC and phone both survive, in either merge order', () => {
    const pc = device('dev-pc', 'PC', seed()), ph = device('dev-ph', 'CEL', seed());
    pc.state.orders.push(order(C.nextFolio(pc.state.orders, 'PC', 2026))); pc.save();
    ph.state.orders.push(order(C.nextFolio(ph.state.orders, 'CEL', 2026))); ph.save();
    const a = C.merge(pc.state, ph.state).state, b = C.merge(ph.state, pc.state).state;
    eq(a.orders.length, 2); eq(canon(a), canon(b), 'not commutative');
  });

  test('merging the same file twice changes nothing (idempotent)', () => {
    const pc = device('dev-pc', 'PC', seed()), ph = device('dev-ph', 'CEL', seed());
    ph.state.orders.push(order('IKL-2026-CEL-001')); ph.save();
    pc.pull(ph); const before = canon(pc.state);
    const r = pc.pull(ph);
    eq(canon(pc.state), before); eq(r.stats.added + r.stats.updated, 0);
  });

  test('result entered on phone and another on PC for the same order are both kept', () => {
    const pc = device('dev-pc', 'PC', seed());
    pc.state.orders.push(order('IKL-2026-PC-001')); pc.save();
    const ph = device('dev-ph', 'CEL', pc.state, 5000);
    pc.state.orders[0].results.hb = '13.1'; pc.save();
    ph.state.orders[0].results.gluc = '95'; ph.state.orders[0].status = 'Completado'; ph.save();
    const a = C.merge(pc.state, ph.state).state, b = C.merge(ph.state, pc.state).state;
    eq(a.orders[0].results, { gluc: '95', hb: '13.1' }); eq(a.orders[0].status, 'Completado');
    eq(canon(a), canon(b));
  });

  test('a corrected result wins over the older value', () => {
    const pc = device('dev-pc', 'PC', seed());
    pc.state.orders.push(order('IKL-2026-PC-001', { results: { hb: '1.31' } })); pc.save();
    const ph = device('dev-ph', 'CEL', pc.state, pc.now);
    ph.state.orders[0].results.hb = '13.1'; ph.save();
    pc.pull(ph); eq(pc.state.orders[0].results.hb, '13.1');
  });

  test('price change on one device reaches the other (no longer ignored)', () => {
    const pc = device('dev-pc', 'PC', seed()); const ph = device('dev-ph', 'CEL', pc.state, 5000);
    ph.state.catalog[0].price = 250; ph.save();
    pc.pull(ph); eq(pc.state.catalog[0].price, 250);
  });

  test('settings: newest edit wins', () => {
    const pc = device('dev-pc', 'PC', seed()); const ph = device('dev-ph', 'CEL', pc.state, 5000);
    ph.state.settings.homeDrawFee = 180; ph.save();
    pc.pull(ph); eq(pc.state.settings.homeDrawFee, 180);
  });

  test('stock used offline on both devices adds up instead of overwriting', () => {
    const pc = device('dev-pc', 'PC', seed()); const ph = device('dev-ph', 'CEL', pc.state);
    const use = (d, n) => d.state.movements.push({ id: C.randomId('mov'), date: new Date().toISOString(), itemId: 'tube', qty: n, type: 'salida' });
    use(pc, 3); C.recomputeStock(pc.state); pc.save();
    use(ph, 4); C.recomputeStock(ph.state); ph.save();
    eq(pc.state.inventory[0].stock, 27); eq(ph.state.inventory[0].stock, 26);
    pc.pull(ph); eq(pc.state.inventory[0].stock, 23);
  });

  test('deleting an item on one device deletes it on the other', () => {
    const pc = device('dev-pc', 'PC', seed()); pc.state.inventory.push({ id: 'gauze', name: 'Gasas', stock: 0, min: 1 }); pc.save();
    const ph = device('dev-ph', 'CEL', pc.state, pc.now);
    ph.state.inventory = ph.state.inventory.filter(i => i.id !== 'gauze'); ph.save();
    pc.pull(ph); ok(!pc.state.inventory.some(i => i.id === 'gauze'));
    // and an old backup without the tombstone does not resurrect it
    pc.pull({ state: C.merge(seed(), { inventory: [{ id: 'gauze', name: 'Gasas', stock: 0, min: 1 }] }).state });
    ok(!pc.state.inventory.some(i => i.id === 'gauze'), 'resurrected');
  });

  test('same folio typed on two devices (same code): both orders kept, devices converge', () => {
    const pc = device('dev-aaaa', 'PC', seed()), ph = device('dev-bbbb', 'PC', seed());
    pc.state.orders.push(order('IKL-2026-PC-001', { patientName: 'Ana' })); pc.save();
    ph.state.orders.push(order('IKL-2026-PC-001', { patientName: 'Beto' })); ph.save();
    const a = C.merge(pc.state, ph.state).state, b = C.merge(ph.state, pc.state).state;
    eq(a.orders.length, 2); eq(canon(a), canon(b));
    ok(a.orders.some(o => o.patientName === 'Ana') && a.orders.some(o => o.patientName === 'Beto'));
  });

  test('cloud rows round-trip through extract/fromRows', () => {
    const pc = device('dev-pc', 'PC', seed()); pc.state.orders.push(order('X1')); const ch = pc.save();
    const rows = C.extract(pc.state, ch);
    const ph = device('dev-ph', 'CEL', seed());
    const r = C.merge(ph.state, C.fromRows(rows));
    ok(r.state.orders.some(o => o.id === 'X1'));
  });

  test('legacy v2 backup (no timestamps) merges with old rules', () => {
    const legacy = Object.assign(seed(), { orders: [order('IKL-2026-001', { status: 'Completado', results: { hb: '12' } })] });
    const pc = device('dev-pc', 'PC', Object.assign(seed(), { orders: [order('IKL-2026-001')] }));
    pc.pull({ state: legacy }); eq(pc.state.orders[0].status, 'Completado');
  });

  test('CSV: quoted commas, quotes, newlines, semicolons, BOM', () => {
    const rows = C.parseCSV('\uFEFFFolio,Paciente,Ref\r\nIKL-1,"Pérez, Ana","Dr. ""Toño"""\r\nIKL-2,"Línea\nDos",x\r\n');
    eq(rows, [['Folio', 'Paciente', 'Ref'], ['IKL-1', 'Pérez, Ana', 'Dr. "Toño"'], ['IKL-2', 'Línea\nDos', 'x']]);
    eq(C.parseCSV('a;b\n"1,5";2'), [['a', 'b'], ['1,5', '2']]);
    eq(C.parseCSV(C.toCSV([['a', 'b,c', 'd"e']])), [['a', 'b,c', 'd"e']]);
    ok(C.toCSV([['=HYPERLINK("x")']]).includes("'="), 'formula not neutralised');
  });

  test('escapeHtml neutralises markup in patient names', () => {
    eq(C.escapeHtml(`<img src=x onerror="alert(1)">'`), '&lt;img src=x onerror=&quot;alert(1)&quot;&gt;&#39;');
  });

  test('1,500 orders across 3 years merge fast with zero duplicates', () => {
    const pc = device('dev-pc', 'PC', seed()), ph = device('dev-ph', 'CEL', seed());
    for (let i = 0; i < 750; i++) pc.state.orders.push(order(`IKL-202${4 + i % 3}-PC-${i}`));
    for (let i = 0; i < 750; i++) ph.state.orders.push(order(`IKL-202${4 + i % 3}-CEL-${i}`));
    pc.save(); ph.save();
    const t0 = Date.now(); pc.pull(ph); pc.pull(ph); const ms = Date.now() - t0;
    eq(pc.state.orders.length, 1500); ok(ms < 3000, `too slow: ${ms}ms`);
  });

  // ---------- v3.1: result evaluation ----------
  const hb = { key: 'hb', min: 12, max: 17.5, ref: '12 – 17.5', byS: { F: { min: 12, max: 15.5, ref: '12 – 15.5' }, M: { min: 13.5, max: 17.5, ref: '13.5 – 17.5' } } };
  test('sex-specific range: Hb 16.0 is high for a woman, normal for a man', () => {
    eq(C.evaluateResult(hb, '16.0', 'Femenino').flag, 'high');
    eq(C.evaluateResult(hb, '16.0', 'Masculino').flag, '');
    eq(C.evaluateResult(hb, '13.0', 'Masculino').flag, 'low');
    eq(C.evaluateResult(hb, '13.0', 'Femenino').ref, '12 – 15.5');
  });
  test('without sex the general range is used', () => { eq(C.evaluateResult(hb, '17.0', '').flag, ''); eq(C.evaluateResult(hb, '18', undefined).flag, 'high'); });
  test('decimal comma is understood (13,1)', () => { eq(C.evaluateResult(hb, '18,2', 'M').flag, 'high'); });
  test('qualitative: "Reactivo" flagged, "no reactivo" (any case) is normal', () => {
    const p = { key: 'vih', normal: 'No reactivo' };
    eq(C.evaluateResult(p, 'Reactivo').flag, 'abnormal'); eq(C.evaluateResult(p, ' no REACTIVO ').flag, '');
  });
  test('qualitative with several normal answers (urocultivo)', () => {
    const p = { key: 'uc', normal: ['Sin desarrollo', '< 10,000 UFC/mL'] };
    eq(C.evaluateResult(p, '< 10,000 UFC/mL').flag, ''); eq(C.evaluateResult(p, '> 100,000 UFC/mL').flag, 'abnormal');
  });
  test('free text like "<5" or "Ver nota" never flags a numeric param', () => {
    const p = { key: 'pcr', min: 0, max: 5 };
    eq(C.evaluateResult(p, '<5').flag, ''); eq(C.evaluateResult(p, 'Ver nota').flag, ''); eq(C.evaluateResult(p, '').flag, '');
  });

  // ---------- v3.1: catalog top-up ----------
  test('new default studies are added once, and not re-added after the user deletes one', () => {
    const d = device('dev-pc', 'PC', seed());
    const defaults = [{ id: 'bh', name: 'BH', price: 999 }, { id: 'vdrl', name: 'VDRL', price: 120 }];
    eq(C.addMissingDefaults(d.state, defaults), ['vdrl']); d.save();
    eq(d.state.catalog.find(t => t.id === 'bh').price, 200, 'existing price overwritten');
    eq(C.addMissingDefaults(d.state, defaults), []);
    d.state.catalog = d.state.catalog.filter(t => t.id !== 'vdrl'); d.save();
    eq(C.addMissingDefaults(d.state, defaults), [], 'deleted study came back');
  });
  test('both devices adding the same new studies do not duplicate them', () => {
    const pc = device('dev-pc', 'PC', seed()), ph = device('dev-ph', 'CEL', seed());
    const defaults = [{ id: 'vdrl', name: 'VDRL', price: 120 }];
    C.addMissingDefaults(pc.state, defaults); pc.save(); C.addMissingDefaults(ph.state, defaults); ph.save();
    pc.pull(ph); eq(pc.state.catalog.filter(t => t.id === 'vdrl').length, 1);
  });

  const FORM = { ego: { cat: ['Urianálisis', 'Uroanálisis'], had: ['ph'] }, bh: { name: ['BH', 'BH completa'], had: ['hb'] } };
  const FORM_DEF = [{ id: 'ego', params: [{ key: 'ph' }, { key: 'eri_o', opt: true }] }, { id: 'bh', params: [{ key: 'hb' }, { key: 'seg', opt: true }] }];
  test('her form: new count fields, section and name reach studies that still are as delivered', () => {
    const st = { catalog: [{ id: 'ego', name: 'EGO', category: 'Urianálisis', price: 95, params: [{ key: 'ph', min: 4 }] }, { id: 'bh', name: 'BH', price: 230, params: [{ key: 'hb', min: 11 }] }] };
    eq(C.alignToForm(st, FORM_DEF, FORM), ['ego', 'bh']);
    eq(st.catalog[0].category, 'Uroanálisis'); eq(st.catalog[0].price, 95); eq(st.catalog[0].params, [{ key: 'ph', min: 4 }, { key: 'eri_o', opt: true }]);
    eq(st.catalog[1].name, 'BH completa'); eq(st.catalog[1].price, 230); eq(st.catalog[1].params[0].min, 11);
    eq(C.alignToForm(st, FORM_DEF, FORM), [], 'second run is a no-op');
    st.catalog[1].params.pop(); eq(C.alignToForm(st, FORM_DEF, FORM), [], 'a field she removed must not come back');
  });
  test('her form: a study she changed keeps her name, section and fields', () => {
    const st = { catalog: [{ id: 'bh', name: 'Mi BH', category: 'Sangre', params: [{ key: 'hb' }, { key: 'p_x', label: 'Neutrófilos' }] }] };
    eq(C.alignToForm(st, FORM_DEF, FORM), []); eq(st.catalog[0].params.length, 2); eq(st.catalog[0].name, 'Mi BH');
  });
  test('her form: aligning on two devices does not beat a newer price from the other one', () => {
    const base = Object.assign(seed(), { catalog: [{ id: 'bh', name: 'BH', price: 200, params: [{ key: 'hb' }] }] });
    const pc = device('dev-pc', 'PC', C.clone(base)), ph = device('dev-ph', 'CEL', C.clone(base));
    pc.state.catalog[0].price = 230; pc.save();
    [pc, ph].forEach(d => { C.alignToForm(d.state, FORM_DEF, FORM); d.index = C.buildIndex(d.state); }); ph.now = 9e6; ph.save();
    ph.pull(pc); eq(ph.state.catalog[0].price, 230); eq(ph.state.catalog[0].params.length, 2);
  });
  test('an optional field left blank is not reported as pending; a required one is', () => {
    const t = { params: [{ key: 'hb' }, { key: 'seg', opt: true }, { key: 'bas', opt: true }] };
    eq(C.reportParams(t, { seg: '60' }).map(p => p.key), ['hb', 'seg']); eq(C.reportParams(t, { bas: ' ' }).map(p => p.key), ['hb']);
  });

  test('existing default studies get new sex ranges/options, but keep her price and name', () => {
    const d = device('dev-pc', 'PC', Object.assign(seed(), { catalog: [{ id: 'bh', name: 'BH Mía', price: 230, params: [{ key: 'hb', min: 12, max: 17.5 }] }] }));
    const defaults = [{ id: 'bh', name: 'BH', price: 200, params: [{ key: 'hb', min: 12, max: 17.5, byS: { F: { min: 12, max: 15.5 } }, options: ['x'] }] }];
    eq(C.upgradeDefaultParams(d.state, defaults), ['bh']);
    const t = d.state.catalog[0];
    eq([t.name, t.price], ['BH Mía', 230]); ok(t.params[0].byS && t.params[0].options, 'not upgraded');
    eq(C.upgradeDefaultParams(d.state, defaults), [], 'should be a no-op the second time');
  });

  test('standard ranges update params she never edited, and leave her own ranges alone', () => {
    const d = device('dev-pc', 'PC', Object.assign(seed(), { catalog: [{ id: 'qs6', name: 'QS6', price: 300, params: [
      { key: 'gluc', unit: 'mg/dL', min: 70, max: 100, ref: '70 – 100' },
      { key: 'creat', unit: 'mg/dL', min: 0.5, max: 1.2, ref: '0.5 – 1.2' }] }] }));
    const previous = { gluc: { unit: 'mg/dL', min: 70, max: 100, ref: '70 – 100' }, creat: { unit: 'mg/dL', min: 0.6, max: 1.3, ref: '0.6 – 1.3' } };
    const defaults = [{ id: 'qs6', params: [
      { key: 'gluc', unit: 'mg/dL', min: 70, max: 99, ref: '70 – 99', note: '100–125 glucosa alterada en ayuno' },
      { key: 'creat', unit: 'mg/dL', min: 0.6, max: 1.3, ref: '0.6 – 1.3', byS: { F: { min: 0.6, max: 1.1, ref: '0.6 – 1.1' } } }] }];
    eq(C.upgradeStandardRanges(d.state, defaults, previous), ['gluc']);
    const [g, c] = d.state.catalog[0].params;
    eq([g.max, g.ref, g.note], [99, '70 – 99', '100–125 glucosa alterada en ayuno']);
    eq([c.min, c.max, c.byS], [0.5, 1.2, undefined], 'her own creatinine range must not change');
    eq(C.evaluateResult(g, '100', 'Femenino').flag, 'high');
    eq(C.upgradeStandardRanges(d.state, defaults, previous), [], 'second run is a no-op');
  });

  test('standard ranges that only add sex ranges run once and keep her later sex-range edits', () => {
    const d = device('dev-pc', 'PC', Object.assign(seed(), { catalog: [{ id: 'qs6', name: 'QS6', price: 300, params: [
      { key: 'creat', unit: 'mg/dL', min: 0.6, max: 1.3, ref: '0.6 – 1.3' }] }] }));
    const previous = { creat: { unit: 'mg/dL', min: 0.6, max: 1.3, ref: '0.6 – 1.3' } };
    const defaults = [{ id: 'qs6', params: [
      { key: 'creat', unit: 'mg/dL', min: 0.6, max: 1.3, ref: '0.6 – 1.3', byS: { F: { min: 0.6, max: 1.1, ref: '0.6 – 1.1' } } }] }];
    eq(C.upgradeStandardRanges(d.state, defaults, previous), ['creat']);
    eq(C.upgradeStandardRanges(d.state, defaults, previous), [], 'already upgraded: nothing to do');
    d.state.catalog[0].params[0].byS.F = { min: 0.5, max: 1.0, ref: '0.5 – 1.0' };
    eq(C.upgradeStandardRanges(d.state, defaults, previous), [], 'her sex range must not be put back');
    eq(d.state.catalog[0].params[0].byS.F.max, 1.0);
  });

  // ---------- v3.9: critical values, delta check, quality control, labels, turnaround ----------
  test('critical value: glucose 450 is critical, 150 is only high', () => {
    const p = { key: 'gluc', min: 70, max: 99, critLow: 50, critHigh: 400 };
    eq(C.evaluateResult(p, '450').critical, true); eq(C.evaluateResult(p, '450').flag, 'high');
    eq(C.evaluateResult(p, '150').critical, false); eq(C.evaluateResult(p, '40').critical, true);
    eq(C.evaluateResult({ key: 'x', min: 1, max: 2 }, '99').critical, false, 'no limits, never critical');
  });
  test('new default critical limits are added to existing params without touching her ranges', () => {
    const d = device('dev-pc', 'PC', Object.assign(seed(), { catalog: [{ id: 'qs6', name: 'QS6', price: 1, params: [{ key: 'gluc', min: 60, max: 110 }] }] }));
    C.upgradeDefaultParams(d.state, [{ id: 'qs6', params: [{ key: 'gluc', min: 70, max: 99, critLow: 50, critHigh: 400 }] }]);
    const g = d.state.catalog[0].params[0];
    eq([g.min, g.max, g.critLow, g.critHigh], [60, 110, 50, 400]);
  });
  test('delta check compares with the same patient\'s previous result', () => {
    const orders = [
      order('O1', { phone: '2281112233', patientName: 'Ana López', date: '2026-01-10', results: { gluc: '100' } }),
      order('O2', { phone: '228-111-2233', patientName: 'ana lopez', date: '2026-04-10', results: { gluc: '160' } }),
      order('O3', { phone: '2289999999', date: '2026-03-01', results: { gluc: '300' } })];
    const d = C.deltaCheck(orders, orders[1], 'gluc', 30);
    eq([d.prev, d.prevDate, d.change, d.flagged], [100, '2026-01-10', 60, true]);
    eq(C.deltaCheck(orders, orders[0], 'gluc', 30), null, 'first visit has nothing to compare');
    eq(C.deltaCheck(orders, orders[1], 'gluc', 80).flagged, false);
  });
  test('Westgard: 1-2s warns, 1-3s and 2-2s reject, in control passes', () => {
    const r = (vals) => C.westgard(vals, 100, 5).map(v => v.rule);
    eq(r([101, 99, 102]), []);
    eq(r([100, 111]), ['1-2s']);
    eq(r([100, 116]), ['1-3s']);
    eq(r([111, 112]), ['2-2s']);
    eq(r([89, 111]), ['R-4s']);
    eq(r([106, 107, 106, 108]), ['4-1s']);
    eq(r([101, 102, 101, 103, 101, 102, 101, 104, 102, 101]), ['10x']);
    ok(C.westgard([100, 116], 100, 5)[0].reject && !C.westgard([100, 111], 100, 5)[0].reject);
  });
  test('quality-control runs logged on PC and phone both survive a merge', () => {
    const pc = device('dev-pc', 'PC', seed()), ph = device('dev-ph', 'CEL', seed());
    pc.state.qcControls.push({ id: 'qc_gluc_n1', analyte: 'Glucosa', level: 'N1', mean: 100, sd: 5 }); pc.save();
    ph.pull(pc);
    pc.state.qcRuns.push({ id: 'r1', controlId: 'qc_gluc_n1', date: '2026-12-01', value: 101 }); pc.save();
    ph.state.qcRuns.push({ id: 'r2', controlId: 'qc_gluc_n1', date: '2026-12-02', value: 98 }); ph.save();
    pc.pull(ph); eq(pc.state.qcRuns.map(r => r.id).sort(), ['r1', 'r2']); eq(pc.state.qcControls.length, 1);
  });
  test('Code 39 barcode: start/stop stars, 10 modules per character, unknown characters refused', () => {
    const b = C.code39('SIG-1');
    eq(b.length, (5 + 2) * 10 - 1); ok(b.every(x => x === 1 || x === 3));
    const e = C.code39(''); eq(e.length, 19); eq(e.slice(0, 9), e.slice(10), 'empty text is just start + stop');
    eq(C.code39('sig-1'), b, 'lower case is upper-cased');
    let threw = false; try { C.code39('Ñ'); } catch (e) { threw = true; } ok(threw);
  });
  test('turnaround time: average hours from order to completed, only for orders that have both times', () => {
    const o = [order('A', { date: '2026-12-02', createdAt: '2026-12-02T08:00:00Z', completedAt: '2026-12-02T12:00:00Z', status: 'Completado' }),
      order('B', { date: '2026-12-03', createdAt: '2026-12-03T08:00:00Z', completedAt: '2026-12-04T08:00:00Z', status: 'Completado' }),
      order('C', { date: '2026-12-05', status: 'Completado' })];
    eq(C.monthlyReport(o, [], [{ id: 'bh', price: 200 }], [], '2026-12').avgTatHours, 14);
  });
  test('start fresh clears QC runs but keeps the control materials', () => {
    const s = C.migrate(seed()); s.qcControls.push({ id: 'c1' }); s.qcRuns.push({ id: 'r1', controlId: 'c1', value: 1 });
    C.startFresh(s); eq([s.qcControls.length, s.qcRuns.length], [1, 0]);
  });

  // ---------- more sync edge cases ----------
  test('an empty field saved on one device does not erase a result typed on the other', () => {
    const pc = device('dev-pc', 'PC', seed()); pc.state.orders.push(order('O1')); pc.save();
    const ph = device('dev-ph', 'CEL', pc.state, pc.now);
    pc.state.orders[0].results.hb = '13.4'; pc.save();
    ph.state.orders[0].results = { hb: '', gluc: '90' }; ph.save(); // phone form saves every box, hb left blank
    const a = C.merge(pc.state, ph.state).state, b = C.merge(ph.state, pc.state).state;
    eq(a.orders[0].results.hb, '13.4'); eq(a.orders[0].results.gluc, '90'); eq(canon(a), canon(b));
  });
  test('deliberately clearing a wrong result syncs (the newer blank wins)', () => {
    const pc = device('dev-pc', 'PC', seed()); pc.state.orders.push(order('O1', { results: { hb: '1.34' } })); pc.save();
    const ph = device('dev-ph', 'CEL', pc.state, pc.now);
    ph.state.orders[0].results.hb = ''; ph.save();
    pc.pull(ph); eq(pc.state.orders[0].results.hb, '');
  });
  test('order deleted on PC but finished on phone afterwards: the finished order survives', () => {
    const pc = device('dev-pc', 'PC', seed()); pc.state.orders.push(order('O1')); pc.save();
    const ph = device('dev-ph', 'CEL', pc.state, pc.now + 100);
    pc.state.orders = []; pc.save();
    ph.state.orders[0].status = 'Completado'; ph.save();
    pc.pull(ph); eq(pc.state.orders.length, 1); eq(pc.state.orders[0].status, 'Completado');
  });
  test('changing the device code continues numbering for the new code', () => {
    const orders = [order('IKL-2026-PC-001'), order('IKL-2026-PC-002')];
    eq(C.nextFolio(orders, 'CEL', 2026), 'ZIG-2026-CEL-001');
    eq(C.nextFolio(orders, 'pc-!', 2026), 'ZIG-2026-PC-003', 'code cleaned to PC');
  });
  test('three devices merged in any order end identical', () => {
    const a = device('dev-a', 'PC', seed()), b = device('dev-b', 'CEL', seed()), c = device('dev-c', 'TAB', seed());
    a.state.orders.push(order('IKL-2026-PC-001')); a.state.catalog[0].price = 210; a.save();
    b.state.orders.push(order('IKL-2026-CEL-001')); b.state.catalog[0].price = 220; b.save();
    c.state.orders.push(order('IKL-2026-TAB-001')); c.save();
    const abc = C.merge(C.merge(a.state, b.state).state, c.state).state;
    const cba = C.merge(C.merge(c.state, b.state).state, a.state).state;
    const bac = C.merge(C.merge(b.state, a.state).state, c.state).state;
    eq(canon(abc), canon(cba)); eq(canon(abc), canon(bac)); eq(abc.orders.length, 3);
  });
  test('restoring an old backup cannot bring back stock already used', () => {
    const pc = device('dev-pc', 'PC', seed());
    const old = C.clone(pc.state);
    pc.state.movements.push({ id: 'use1', date: '2026-12-10T00:00:00Z', itemId: 'tube', qty: 10, type: 'salida' }); C.recomputeStock(pc.state); pc.save();
    pc.pull({ state: old }); eq(pc.state.inventory[0].stock, 20);
  });

  // ---------- v3.3: payments ----------
  test('payments taken on PC and phone for the same order are both kept', () => {
    const pc = device('dev-pc', 'PC', seed()); pc.state.orders.push(order('SIG-2026-PC-001', { total: 500, payTracked: true })); pc.save();
    const ph = device('dev-ph', 'CEL', pc.state, pc.now);
    pc.state.payments.push({ id: 'pay_a', orderId: 'SIG-2026-PC-001', date: '2026-12-17', amount: 200, method: 'Efectivo' }); pc.save();
    ph.state.payments.push({ id: 'pay_b', orderId: 'SIG-2026-PC-001', date: '2026-12-18', amount: 300, method: 'Transferencia' }); ph.save();
    const a = C.merge(pc.state, ph.state).state, b = C.merge(ph.state, pc.state).state;
    eq(a.payments.length, 2); eq(C.balanceOf(a.orders[0], a.payments), 0);
    eq(canon(a), canon(b));
  });
  test('balance: tracked orders owe total minus payments; old orders count as paid', () => {
    const pays = [{ id: 'p1', orderId: 'A', amount: 150 }];
    eq(C.balanceOf({ id: 'A', total: 400, payTracked: true }, pays), 250);
    eq(C.balanceOf({ id: 'B', total: 400 }, pays), 0);
  });
  test('cash close sums by day and method', () => {
    const pays = [{ id: '1', date: '2026-12-17', amount: 100, method: 'Efectivo' }, { id: '2', date: '2026-12-17', amount: 50, method: 'Transferencia' },
      { id: '3', date: '2026-12-17', amount: 25, method: 'Efectivo' }, { id: '4', date: '2026-12-16', amount: 999, method: 'Efectivo' }];
    eq(C.cashClose(pays, '2026-12-17'), { total: 175, count: 3, byMethod: { Efectivo: 125, Transferencia: 50 } });
  });
  test('patients are grouped by phone, with visits newest first', () => {
    const orders = [order('A', { phone: '228 111 2233', patientName: 'Ana', date: '2026-01-10' }), order('B', { phone: '2281112233', patientName: 'Ana', date: '2026-06-01' }), order('C', { phone: '2289990000', date: '2026-03-01' })];
    const pts = C.groupPatients(orders);
    eq(pts.length, 2); eq(pts[0].visits.map(o => o.id), ['B', 'A']);
  });

  // ---------- v3.5: insights ----------
  const CAT = [
    { id: 'glu', name: 'Glucosa', price: 80, consumable: 'tube', reagentCost: 6, params: [{ key: 'g', label: 'Glucosa', unit: 'mg/dL', min: 70, max: 100, ref: '70 – 100' }] },
    { id: 'bh', name: 'Biometría', price: 200, consumable: 'tube', params: [{ key: 'hb', label: 'Hemoglobina', unit: 'g/dL', min: 12, max: 15.5, ref: '' }] },
    { id: 'lip', name: 'Perfil de Lípidos', price: 300, consumable: 'none', reagentCost: 40, params: [{ key: 'ct', label: 'Colesterol Total', unit: 'mg/dL', min: 0, max: 200, ref: '<200' }] }
  ];
  const INV = [{ id: 'tube', unitCost: 4 }];
  test('study cost = reagent cost + consumable cost', () => {
    eq(C.studyCost(CAT[0], INV), 10); eq(C.studyCost(CAT[1], INV), 4); eq(C.studyCost(CAT[2], INV), 40);
  });
  // ---------- v3.25: reagents from Inventario ----------
  const KIT = { id: 'kit', name: 'Kit', category: 'Reactivo', packSize: 96, packCost: 1500, unitCost: 15.625, stock: 200, min: 50 };
  test('reagent from inventory: box price / tests, replaces the typed cost, never counted twice', () => {
    const inv = [...INV, KIT, { id: 'k2', packSize: 50, packCost: 100, unitCost: 2 }], t = x => Object.assign({}, CAT[0], x);
    eq(C.studyCost(t({ reagents: { kit: 1 } }), inv), 19.63); // 15.625 + tube 4; the typed 6 is not added
    eq(C.studyCost(t({ reagents: { kit: 3 } }), inv), 50.88); eq(C.studyCost(t({ reagents: { kit: 1, k2: 2 } }), inv), 23.63);
    eq(C.studyCost(t({ consumable: 'kit', reagents: { kit: 1 } }), inv), 15.63); // same kit chosen in both places
    eq(C.studyCost(t({ reagents: { gone: 1 } }), inv), 10); eq(C.studyCost(t({ reagents: { kit: 0 } }), inv), 10); eq(C.studyCost(t({ reagents: null }), inv), 10);
    eq(C.studyCost(t({ reagents: { kit: 1 } }), [...INV, { id: 'kit', unitCost: 1500 }]), 10); // a box without its number of tests is not charged to one patient
  });
  test('materials of a study, purchases in whole boxes, studies without reagent cost', () => {
    const inv = [...INV, KIT];
    eq(C.studyMaterials({ consumable: 'tube', reagents: { kit: 2 } }, inv).map(m => [m.item.id, m.qty]), [['tube', 1], ['kit', 2]]); eq(C.studyMaterials({ consumable: 'none' }, inv), []);
    eq(C.buyPlan(KIT, 100), { qty: 192, packs: 2, cost: 3000 }); eq(C.buyPlan(KIT, 96), { qty: 96, packs: 1, cost: 1500 }); eq(C.buyPlan(KIT, 0), { qty: 0, packs: 0, cost: 0 }); eq(C.buyPlan({ unitCost: 4 }, 7), { qty: 7, packs: null, cost: 28 });
    eq([CAT[0], CAT[1], Object.assign({}, CAT[1], { reagents: { kit: 1 } })].map(t => C.noReagentCost(t, inv)), [false, true, false]);
  });
  test('monthly report: revenue, new vs returning, change vs last month, top study, weekday', () => {
    const orders = [
      order('A', { date: '2026-11-20', phone: '2281110000', patientName: 'Rosa', tests: ['glu'], total: 80 }),
      order('B', { date: '2026-12-01', phone: '2281110000', patientName: 'Rosa', tests: ['glu', 'bh'], total: 280 }),   // returning, Tuesday
      order('C', { date: '2026-12-01', phone: '2282220000', tests: ['glu'], total: 80 }),          // new, Tuesday
      order('D', { date: '2026-12-05', phone: '2283330000', tests: ['lip'], total: 450, homeDraw: true }) // new, Saturday
    ];
    const r = C.monthlyReport(orders, [], CAT, INV, '2026-12');
    eq([r.orders, r.patients, r.newPatients, r.revenue, r.homeDraws], [3, 3, 2, 810, 1]);
    eq(r.prev.revenue, 80); eq(r.revenueChange, 913);
    eq(r.topStudies[0].id, 'glu'); eq(r.topStudies[0].count, 2); eq(r.topStudies[0].profit, 140);
    eq(r.byWeekday[2], 2); eq(r.byWeekday[6], 1);
    eq(r.cost, 10 + 4 + 10 + 40);
  });
  test('follow-ups: high glucose at 85 days is due; a normal patient is not', () => {
    const orders = [
      order('A', { date: '2026-09-23', phone: '2281110000', sex: 'Femenino', tests: ['glu'], results: { g: '140' } }),
      order('B', { date: '2026-09-23', phone: '2282220000', sex: 'Femenino', tests: ['glu'], results: { g: '90' } })
    ];
    const due = C.followUps(orders, CAT, '2026-12-17');
    eq(due.map(d => [d.key, d.rule.id]), [[C.patientKey(orders[0]), 'glucosa']]);
    eq(due[0].flagged, ['Glucosa']);
  });
  test('follow-ups: low hemoglobin is due at 60 days; a newer visit or a sent reminder clears it', () => {
    const a = order('A', { date: '2026-10-15', phone: '2281110000', patientName: 'Rosa', sex: 'Femenino', tests: ['bh'], results: { hb: '10.1' } });
    eq(C.followUps([a], CAT, '2026-12-17').map(d => d.rule.id), ['anemia']);
    eq(C.followUps([a, order('B', { date: '2026-12-10', phone: '2281110000', patientName: 'Rosa', tests: ['glu'], results: { g: '85' } })], CAT, '2026-12-17'), []);
    eq(C.followUps([Object.assign({}, a, { reminded: { anemia: '2026-12-16' } })], CAT, '2026-12-17'), []);
  });
  test('follow-ups: everyone gets a yearly check-up reminder', () => {
    const due = C.followUps([order('A', { date: '2025-12-10', phone: '2281110000', tests: ['glu'], results: { g: '88' } })], CAT, '2026-12-17');
    eq(due.map(d => d.rule.id), ['anual']);
  });

  // ---------- v3.6: start fresh ----------
  test('start fresh clears orders, payments and stock movements; keeps catalog, supplies and settings', () => {
    const pc = device('dev-pc', 'PC', seed());
    pc.state.orders.push(order('SIG-2026-DEMO-001')); pc.state.payments.push({ id: 'p1', orderId: 'SIG-2026-DEMO-001', amount: 100, date: '2026-12-01' }); pc.save();
    C.startFresh(pc.state); pc.save();
    eq([pc.state.orders.length, pc.state.payments.length, pc.state.movements.length], [0, 0, 0]);
    eq(pc.state.inventory.map(i => [i.id, i.stock, i.min]), [['tube', 0, 5]]);
    eq(pc.state.catalog.map(c => c.id), ['bh']); eq(pc.state.settings.labName, 'Ikal');
  });
  // ---------- v3.10: duplicates, forecast, trends ----------
  test('duplicate visit: same patient, same day, same study on PC and phone is flagged once', () => {
    const o = [order('SIG-2026-PC-001', { phone: '228-111-2233', patientName: 'Laura Herrera', tests: ['qs6', 'bh'] }),
      order('SIG-2026-CEL-001', { phone: '2281112233', patientName: 'laura herrera', tests: ['bh'] }),
      order('SIG-2026-PC-002', { phone: '2281112233', patientName: 'Laura Herrera', date: '2026-12-02', tests: ['bh'] }),
      order('SIG-2026-PC-003', { phone: '2289990000', patientName: 'Otra', tests: ['bh'] })];
    const d = C.findDuplicateOrders(o);
    eq(d.length, 1);
    eq(d[0].ids.slice().sort(), ['SIG-2026-CEL-001', 'SIG-2026-PC-001']);
    eq(d[0].common, ['bh']);
  });
  test('duplicate visit: name match catches a mistyped phone; different studies or a dismissed pair do not count', () => {
    const a = order('A', { phone: '2281112233', patientName: 'José  Pérez', tests: ['bh'] });
    const b = order('B', { phone: '2281112234', patientName: 'jose perez', tests: ['bh'] });
    const c = order('C', { phone: '2281112233', patientName: 'José Pérez', tests: ['ego'] });
    eq(C.findDuplicateOrders([a, b, c]).map(x => x.ids.slice().sort()), [['A', 'B']]);
    b.notDup = ['A'];
    eq(C.findDuplicateOrders([a, b, c]), [], 'dismissed by the user');
  });
  const mov = (daysAgo, qty, type) => ({ id: 'm' + daysAgo + type + qty, itemId: 'tube', qty, type: type || 'salida', date: new Date(Date.UTC(2026, 11, 18, 12) - daysAgo * 86400000).toISOString() });
  const TODAY = '2026-12-19', P = (m, o) => C.predictItem(m, 'tube', Object.assign({ today: TODAY, horizon: 30, leadDays: 0, stock: 0 }, o)); // mov(0) = yesterday, the last complete day
  test('forecast: steady use of 2 a day, 10 in stock → 5 days left; fixed margin adds to the purchase', () => {
    const m = []; for (let d = 0; d < 140; d++) m.push(mov(d, 2));
    const f = P(m, { leadDays: 3, stock: 10, bufferPct: 0 });
    eq([f.daily, f.daysLeft, f.orderBy, f.toBuy, f.stage], [2, 5, '2026-12-21', 56, 'listo']);
    ok(P(m, { bufferPct: 20 }).toBuy > P(m, { bufferPct: 0 }).toBuy, 'margin must raise the purchase');
    eq(C.predictItem([], 'tube', { today: TODAY, horizon: 30, stock: 5 }).daysLeft, null, 'no use → no estimate');
  });
  test('forecast: stock that expires before it is used does not count', () => {
    const m = []; for (let d = 0; d < 140; d++) m.push(mov(d, 2));
    const f = P(m, { stock: 40, expiry: '2026-12-29', bufferPct: 0 });
    eq([f.usable, f.expiringUnused, f.daysLeft], [20, 20, 10], 'current lot lasts until it expires');
  });
  test('safety stock: automatic, larger for erratic items than for steady ones, zero lead = none', () => {
    const steady = [], erratic = [];
    for (let d = 0; d < 140; d++) { steady.push(mov(d, 2)); if (d % 21 === 0) erratic.push(mov(d, 42)); }
    const a = P(steady, { leadDays: 4 }), b = P(erratic, { leadDays: 4 });
    ok(a.safety >= 1 && b.safety > a.safety * 1.5, `steady ${a.safety}, erratic ${b.safety}`);
    eq(P(steady, { leadDays: 0 }).safety, 0);
  });
  test('linear regression: worked example 30,34,33,39,44 → 26.1 + 3.3x', () => {
    const r = C.linReg([30, 34, 33, 39, 44]);
    eq([Math.round((r.a - r.b) * 10) / 10, Math.round(r.b * 10) / 10], [26.1, 3.3]); // linReg counts x from 0
    eq(Math.round(r.at(5) * 10) / 10, 45.9);
  });
  test('autoForecast: a new lab gets no invented number, then a preliminary one, then a tested one', () => {
    eq([C.autoForecast([], 4).stage, C.autoForecast([], 4).weekly], ['nuevo', null]);
    const n = C.autoForecast([9, 12, 10], 4); eq([n.stage, n.weekly, n.weeksToGo], ['nuevo', null, 1]);
    const l = C.autoForecast([9, 12, 10, 11, 9, 10], 4); eq(l.stage, 'aprendiendo'); ok(l.error === null && l.weekly > 9 && l.weekly < 12);
    const s = Array.from({ length: 30 }, (_, i) => 10 + (i % 3)), r = C.autoForecast(s, 4);
    eq(r.stage, 'listo'); ok(r.error < 0.1, 'steady series error ' + r.error); ok(r.lastCheck && r.lastCheck.actual > 0);
  });
  test('autoForecast: with an expected use, a new lab starts from it and real data takes over', () => {
    const a = C.autoForecast([], 4, { prior: 10 }), b = C.autoForecast([20, 20], 4, { prior: 10 }), c = C.autoForecast(Array(10).fill(20), 4, { prior: 10 });
    eq([a.stage, a.weekly], ['nuevo', 10]); ok(b.weekly > 10 && b.weekly < 20 && c.weekly > b.weekly && c.weekly < 20, [b.weekly, c.weekly].join());
    ok((a.hi - a.lo) > (c.hi - c.lo) * 0.5, 'a guess has a wide range');
  });
  test('autoForecast: few units stay "aprendiendo" however long the history', () => {
    const s = Array(40).fill(0); s[5] = 1; s[20] = 1; s[33] = 1; eq(C.autoForecast(s, 4).stage === 'listo', false);
  });
  test('autoForecast: follows steady growth better than the plain average', () => {
    const s = Array.from({ length: 52 }, (_, i) => 5 + i), r = C.autoForecast(s, 4);
    ok(['holt', 'lineal'].includes(r.method), r.method); ok(Math.abs(r.weekly - 58.5) < 4, 'expected about 58.5 a week, got ' + r.weekly);
  });
  test('autoForecast: does not mistake growth for a slow season, but learns a real one', () => {
    const grow = Array.from({ length: 104 }, (_, i) => 10 + i / 4); ok(C.autoForecast(grow, 4).weekly > 33, 'growing lab ' + C.autoForecast(grow, 4).weekly);
    const seas = Array.from({ length: 108 }, (_, i) => Math.round(20 + 15 * Math.sin(i * 2 * Math.PI / 52)));
    const r = C.autoForecast(seas, 4); eq(r.method, 'temporada'); const t = [0, 1, 2, 3].reduce((a, k) => a + 20 + 15 * Math.sin((108 + k) * 2 * Math.PI / 52), 0) / 4;
    ok(Math.abs(r.weekly - t) < t * 0.2, `true ${t} got ${r.weekly}`);
  });
  test('autoForecast: after a sudden drop it follows the new level at once', () => {
    const s = Array.from({ length: 40 }, (_, i) => (i < 35 ? 20 : 8) + (i % 3) - 1), r = C.autoForecast(s, 4);
    eq(r.method, 'reciente'); ok(Math.abs(r.weekly - 8) < 1.5, 'got ' + r.weekly);
  });
  test('realChange: 40 a month → 45 is luck, 70 is real, and too little data says nothing', () => {
    const b = [40, 38, 43, 41, 37, 41];
    eq([C.realChange(45, b).verdict, C.realChange(70, b).verdict, C.realChange(15, b).verdict], ['normal', 'sube', 'baja']);
    eq(C.realChange(5, [1, 0, 1, 0, 0, 1]).verdict, 'sin-datos'); eq(C.realChange(5, [40]).verdict, 'sin-datos');
  });
  test('realChange: an outbreak of a study that was rare is flagged', () => {
    const r = C.realChange(16, [1, 0, 2, 1, 0, 1], 3); eq([r.verdict, r.lo], ['sube', 0]); ok(r.hi < 10);
    eq(C.realChange(7, [1, 0, 2, 1, 0, 1], 3).verdict, 'sin-datos', 'a handful is not an outbreak');
  });
  test('qcDrift: stays quiet while the limit is still far away', () => {
    eq(C.qcDrift(Array.from({ length: 20 }, (_, i) => 100 + 5 * (-0.9 + i * 0.055)), 100, 5), null);
  });
  test('studyPairs: finds studies ordered together, not merely popular ones; ignores cancelled', () => {
    const o = []; const add = (n, tests, x) => { for (let i = 0; i < n; i++) o.push(Object.assign({ id: 'o' + o.length, date: '2026-12-01', tests }, x)); };
    add(10, ['vdrl', 'vih']); add(2, ['vdrl']); add(60, ['bh']); add(60, ['ego']); add(20, ['bh', 'ego']); add(30, ['x', 'y'], { status: 'Cancelada' });
    const r = C.studyPairs(o, [{ id: 'vdrl', name: 'VDRL', price: 120 }, { id: 'vih', name: 'VIH', price: 250 }]);
    eq(r.map(p => [p.a, p.b, p.together, p.confidence, p.price]), [['vdrl', 'vih', 10, 100, 370]]);
  });
  test('qcDrift: warns on a steady climb before the limit, not on noise', () => {
    const noise = [0.3, -0.2, 0.1, -0.4, 0.2, 0, -0.1, 0.4, -0.3, 0.1, 0.2, -0.2];
    const up = noise.map((v, i) => 100 + 5 * (-1.2 + i * 0.2 + v));
    const d = C.qcDrift(up, 100, 5); ok(d && d.dir === 'sube' && d.runsToLimit > 0 && d.runsToLimit < 12, JSON.stringify(d));
    eq(C.qcDrift(noise.map(v => 100 + 5 * v), 100, 5), null); eq(C.qcDrift(up.slice(0, 6), 100, 5), null, 'too few runs'); eq(C.qcDrift(up, 100, 0), null);
  });
  test('study trends: 12 months of counts per study, same months last year, and change', () => {
    const o = [];
    const add = (month, tests, n, day) => { for (let i = 0; i < n; i++) o.push(order(month + '-' + tests.join() + i, { date: month + '-' + (day || '10'), tests })); };
    add('2025-01', ['bh'], 1, '02'); for (let m = 2; m <= 12; m++) add('2025-' + String(m).padStart(2, '0'), ['bh'], 2);
    add('2026-07', ['dengue'], 5); add('2026-08', ['dengue'], 25); add('2026-12', ['bh'], 12); add('2025-08', ['dengue'], 15);
    const t = C.studyTrends(o, [{ id: 'bh', name: 'BH' }, { id: 'dengue', name: 'Dengue' }], '2026-12', 12);
    eq(t.months.length, 12); eq(t.months[0], '2026-01'); eq(t.months[11], '2026-12');
    const den = t.rows.find(r => r.id === 'dengue'), bh = t.rows.find(r => r.id === 'bh');
    eq([den.total, den.prevTotal, den.peak, den.change], [30, 15, '2026-08', 100]);
    eq(den.counts[7], 25); eq(den.prevCounts[7], 15);
    eq([bh.total, bh.prevTotal, bh.change], [12, 23, -48]);
    eq(t.rows[0].id, 'dengue', 'sorted by total'); eq(t.monthTotals[7], 25); eq(t.compared.length, 12);
  });
  // The bug she saw: 14 months of history compared 12 months with 2 and showed +500%.
  const steadyLab = (from, to, perDay) => { const o = []; for (let d = new Date(from + 'T12:00:00Z'), i = 0; d <= new Date(to + 'T12:00:00Z'); d = new Date(+d + 86400000)) for (let k = 0; k < perDay; k++) o.push(order('S' + i++, { date: d.toISOString().slice(0, 10), tests: ['bh'] })); return o; };
  test('study trends: with 15 months of a steady lab the yearly change is near zero, not +300%', () => {
    const t = C.studyTrends(steadyLab('2025-09-15', '2026-12-22', 1), [], '2026-12', 12, '2026-12-22');
    eq(t.compared, ['2026-10', '2026-11', '2026-12'], 'September 2025 began halfway: not compared');
    const r = t.rows[0]; ok(r.total > 340); eq([r.cmpTotal, r.prevTotal, r.change], [83, 83, 0]); // 31 + 30 + 22 days in both years
    eq(r.recentChange, 0 + r.recentChange); ok(Math.abs(r.recentChange) <= 3, 'last 3 whole months vs 3 before: ' + r.recentChange);
  });
  test('study trends: too little history gives no percentage at all', () => {
    const one = C.studyTrends(steadyLab('2025-12-20', '2026-12-22', 1), [], '2026-12', 12, '2026-12-22');
    eq([one.compared.length, one.rows[0].change, one.readyFrom], [0, null, '2027-03']);
    const two = C.studyTrends(steadyLab('2025-11-01', '2026-12-22', 1), [], '2026-12', 12, '2026-12-22');
    eq([two.compared.length, two.rows[0].change], [2, null], 'two months are not enough to call it a trend');
    const young = C.studyTrends(steadyLab('2026-08-20', '2026-12-22', 1), [], '2026-12', 12, '2026-12-22');
    eq(young.rows[0].recentChange, null, 'June-August is not whole: no "subiendo"');
    const few = steadyLab('2025-01-01', '2026-12-22', 1).concat(['2025-03-01', '2026-03-01', '2026-04-01', '2026-05-01'].map((date, i) => order('R' + i, { date, tests: ['raro'] })));
    eq(C.studyTrends(few, [], '2026-12', 12, '2026-12-22').rows.find(r => r.id === 'raro').change, null, '1 → 3 is not +200%');
    eq(C.studyTrends([], [], '2026-12', 12, '2026-12-22').rows, []);
  });
  test('monthly report: an unfinished month is compared with the same days, a half first month with nothing', () => {
    const o = steadyLab('2026-10-20', '2026-12-10', 2);
    const dec = C.monthlyReport(o, [], [], [], '2026-12', '2026-12-10');
    eq([dec.orders, dec.ordersChange, dec.revenueChange, dec.prevDays], [20, 0, 0, 10]);
    const nov = C.monthlyReport(o, [], [], [], '2026-11', '2026-12-10');
    eq([nov.orders, nov.ordersChange], [60, null], 'October began on the 20th');
    eq(C.monthlyReport(o, [], [], [], '2026-12').ordersChange, -67, 'without a date it still compares whole months');
  });
  test('reminders are not offered to a patient who said no when signing', () => {
    const seen = promo => [order('A', { patientName: 'Ana Ruiz', phone: '2281111111', date: '2025-12-20', consent: { at: '2025-12-20T10:00:00Z', how: 'pantalla', promo } })];
    eq(C.followUps(seen(true), [], '2026-12-22').length, 1); eq(C.followUps(seen(undefined), [], '2026-12-22').length, 1);
    eq(C.followUps(seen(false), [], '2026-12-22'), []);
  });
  test('a signature needs real ink, and is stored small', () => {
    ok(!C.signatureOk([])); ok(!C.signatureOk([[500, 100]])); ok(!C.signatureOk([[500, 100, 510, 105]]), 'a tap or tiny line is not a signature');
    const s = []; for (let i = 0; i < 400; i++) s.push(100 + i * 2, 150 + Math.round(80 * Math.sin(i / 20)));
    ok(C.signatureOk([s])); const t = C.thinStroke(s); ok(t.length < s.length / 2, t.length + ' of ' + s.length); eq(t.slice(0, 2), s.slice(0, 2)); eq(t.slice(-2), s.slice(-2));
  });
  test('hours of fasting asked by the chosen studies', () => {
    eq(['Ayuno 8 a 12 hrs', 'Ayuno 12 hrs estricto', 'No requiere ayuno', 'Sin ayuno estricto', 'No requiere ayuno estricto', 'Muestra reciente', ''].map(C.fastingHours), [8, 12, 0, 0, 0, 0, 0]);
    eq(C.fastingHours('Sin menstruación; sin relaciones, duchas vaginales ni óvulos 48 hrs antes'), 0); eq(C.fastingHours('Ayuno 8 hrs, abstinencia 48h'), 8);
  });

  // ---------- v3.23: agenda, paper sheets, delivery targets, HIV consent ----------
  const T23 = [{ id: 'bh', name: 'BH' }, { id: 'uro', name: 'Urocultivo', targetDays: 3 }, { id: 'ego', name: 'EGO', targetDays: 0 }, { id: 'vih', name: 'VIH 1/2', params: [{ key: 'vih', label: 'VIH 1/2' }] }, { id: 'pre', name: 'Prenatal', params: [{ key: 'pp_vih', label: 'VIH 1/2' }] }];
  test('delivery target: working days, the slowest study decides, Sunday does not count', () => {
    const S = { targetDaysDefault: 1, closedDays: [0] };
    eq(C.dueDate(order('A', { date: '2026-12-22', tests: ['bh'] }), T23, S), '2026-12-23');
    eq(C.dueDate(order('A', { date: '2026-12-19', tests: ['bh'] }), T23, S), '2026-12-21', 'Saturday + 1 = Monday');
    eq(C.dueDate(order('A', { date: '2026-12-22', tests: ['ego'] }), T23, S), '2026-12-22'); eq(C.dueDate(order('A', { date: '2026-12-24', tests: ['ego', 'uro'] }), T23, S), '2026-12-28');
    eq(C.dueDate(order('A', { date: '2026-12-22', tests: ['bh'] }), T23, { targetDaysDefault: 1, closedDays: [0, 1, 2, 3, 4, 5, 6] }), '2026-12-23', 'every day closed must not hang');
    eq(C.dueDate(order('A', { date: '', tests: ['bh'] }), T23, S), null);
    ok(C.isLate(order('A', { date: '2026-12-18', tests: ['bh'] }), T23, S, '2026-12-22')); ok(!C.isLate(order('A', { date: '2026-12-22', tests: ['bh'] }), T23, S, '2026-12-23'));
    ok(!C.isLate(order('A', { date: '2026-12-01', status: 'Cancelada' }), T23, S, '2026-12-22')); ok(!C.isLate(order('A', { date: '2026-12-01', status: 'Completado' }), T23, S, '2026-12-22'));
  });
  test('delivery stats: on time, per study, reasons, repeats', () => {
    const S = { targetDaysDefault: 1, closedDays: [0] }, done = (id, date, end, x) => order(id, Object.assign({ date, tests: ['bh'], status: 'Completado', completedAt: end + 'T12:00:00' }, x));
    const o = [done('A', '2026-12-01', '2026-12-01'), done('B', '2026-12-01', '2026-12-02'), done('C', '2026-12-01', '2026-12-04', { lateReason: 'Faltó reactivo' }), done('D', '2026-12-02', '2026-12-03', { tests: ['uro'], redraws: [{ at: '2026-12-02T10:00:00', reason: 'Hemolizada' }] }),
      order('E', { date: '2026-12-02' }), order('X', { date: '2026-12-02', status: 'Cancelada', completedAt: '2026-12-20T10:00:00' }), done('F', '2026-11-02', '2026-11-20')];
    const r = C.deliveryStats(o, T23, S, '2026-12-01', '2026-12-22');
    eq([r.done, r.onTime, r.pct, r.openLate], [4, 3, 75, 1]); eq(r.reasons, [['Faltó reactivo', 1]]); eq([r.repeats, r.repeatReasons], [1, [['Hemolizada', 1]]]);
    const bh = r.studies.find(x => x.id === 'bh'); eq([bh.count, bh.late, bh.typical, bh.target], [3, 1, 1, 1]);
    eq(C.deliveryStats([], T23, S, '2026-12-01', '2026-12-22').pct, null);
  });
  test('reminders go out the open day before the appointment', () => {
    const a = (id, date, x) => Object.assign({ id, date, name: id, status: 'cita', tests: [] }, x), l = [a('mar', '2026-12-22'), a('mie', '2026-12-23'), a('lun', '2026-12-21'), a('dom', '2026-12-20'), a('ya', '2026-12-23', { remindedAt: 'x' }), a('no', '2026-12-23', { status: 'cancelada' })];
    eq(C.toRemind(l, '2026-12-22', [0]).map(x => x.id), ['mie']); eq(C.toRemind(l, '2026-12-19', [0]).map(x => x.id), ['dom', 'lun'], 'on Saturday, Monday too'); eq(C.toRemind(l, '2026-12-19', []).map(x => x.id), ['dom']);
  });
  test('fasting: the hour to stop eating, across midnight', () => {
    eq(C.fastFrom('2026-12-23', '08:00', 8), { date: '2026-12-23', time: '00:00' }); eq(C.fastFrom('2026-12-23', '08:30', 12), { date: '2026-12-22', time: '20:30' }); eq(C.fastFrom('2027-01-01', '07:00', 10), { date: '2026-12-31', time: '21:00' });
    eq(C.fastFrom('2026-12-23', '', 8), null); eq(C.fastFrom('2026-12-23', '08:00', 0), null);
  });
  test('agenda of a day: waiting in order of arrival, appointments by hour, missed ones apart', () => {
    const l = [{ id: 'c2', date: '2026-12-22', time: '10:00', status: 'cita' }, { id: 'c1', date: '2026-12-22', time: '08:00', status: 'cita' }, { id: 'w2', date: '2026-12-22', status: 'espera', arrivedAt: '2026-12-22T15:00:00Z' }, { id: 'w1', date: '2026-12-22', time: '09:00', status: 'espera', arrivedAt: '2026-12-22T14:00:00Z' },
      { id: 'old', date: '2026-12-20', time: '', status: 'cita' }, { id: 'oldw', date: '2026-12-21', status: 'espera', arrivedAt: '2026-12-21T14:00:00Z' }, { id: 'ok', date: '2026-12-22', status: 'atendida' }, { id: 'f', date: '2026-12-24', status: 'cita' }, { id: 'n', date: '2026-12-22', status: 'cita', time: '' }];
    const g = C.agenda(l, '2026-12-22'); eq([g.waiting, g.appts, g.missed, g.done, g.next].map(x => x.map(y => y.id)), [['w1', 'w2'], ['c1', 'c2', 'n'], ['old', 'oldw'], ['ok'], ['f']]);
  });
  test('paper sheets: numbers, no double entry, and gaps', () => {
    eq(['14', 'h-pcwn-14', 'H PC2 7', ' H-PCWN-0014 ', '', 'abc', '0'].map(x => C.sheetId(x, 'PCWN')), ['H-PCWN-014', 'H-PCWN-014', 'H-PC2-007', 'H-PCWN-014', '', '', '']);
    const o = [order('A', { sheet: 'H-PC-011', date: '2026-12-21' }), order('B', { sheet: 'H-PC-014', date: '2026-12-21' }), order('C', { sheet: 'H-CEL-002', date: '2026-12-21' }), order('D', { sheet: 'H-PC-003', date: '2026-10-01' }), order('E', { sheet: 'H-PC-013', status: 'Cancelada', date: '2026-12-21' })];
    eq(C.sheetOrder(o, 'H-PC-014').id, 'B'); eq(C.sheetOrder(o, 'H-PC-015'), null); eq(C.missingSheets(o, '2026-12-01'), ['H-PC-012']);
  });
  test('paper sheets: every device knows what was printed, so a number is never handed out twice', () => {
    const d = [{ id: 'd1', code: 'PC', sheets: [{ code: 'PC', from: 1, to: 20 }, { code: 'OLD', from: 1, to: 5 }] }, { id: 'd2', code: 'CEL', sheets: [{ code: 'CEL', from: 1, to: 3 }] }, { id: 'd3', code: 'X' }];
    const m = (v, c) => { const r = C.sheetMatch(d, v, c); return [r.id, r.known, r.options]; };
    eq(m('12', 'CEL'), ['H-PC-012', true, []]); // typed on the phone, printed on the PC
    eq(m('2', 'CEL'), ['', false, ['H-CEL-002', 'H-PC-002', 'H-OLD-002']]); // three papers have a 2: ask
    eq(m('H-OLD-002', 'CEL'), ['H-OLD-002', true, []]); eq(m('99', 'PC'), ['H-PC-099', false, []]); eq(m('x', 'PC'), ['', false, []]);
    eq(C.nextSheetNo(d, [], 'PC', 0), 21); eq(C.nextSheetNo(d, [], 'PC', 30), 31); eq(C.nextSheetNo([], [order('A', { sheet: 'H-PC-044' })], 'PC', 0), 45); eq(C.nextSheetNo([], [], 'PC'), 1);
    eq(C.sheetRanges([{ id: 'z', sheets: 'bad' }, null]), []);
  });
  test('paper sheets: a wrong order that was cancelled frees its sheet; copies and double captures are found', () => {
    const o = [order('A', { sheet: 'H-PC-001', status: 'Cancelada' }), order('B', { sheet: 'H-PC-002' }), order('C', { sheet: 'H-PC-002' }), order('D', { sheet: 'H-PC-090', sheetWas: 'H-PC-003', date: '2026-12-21' }), order('E', { sheet: 'H-PC-005', date: '2026-12-21' }), order('F', { sheet: 'H-PC-004', date: '2026-12-21' })];
    eq(C.sheetOrder(o, 'H-PC-001'), null); eq(C.repeatedSheets(o).map(g => g.map(x => x.id)), [['B', 'C']]);
    eq(C.missingSheets(o, '2026-12-20'), []); // 090 replaced a copy: 006 to 089 are not missing
  });
  test('device codes: one of two devices with the same code has to change, always the same one', () => {
    const d = [{ id: 'dev_a', code: 'PC' }, { id: 'dev_b', code: 'PC' }, { id: 'dev_c', code: 'CEL' }];
    eq(['dev_a', 'dev_b', 'dev_c'].map(i => C.mustChangeCode(d, i, i === 'dev_c' ? 'CEL' : 'PC')), [false, true, false]);
    ok(C.codeTaken(d, 'dev_c', 'PC')); ok(!C.codeTaken(d, 'dev_c', 'CEL'));
  });
  test('HIV: found inside packages, needs permission to be sent, reactive is recognised', () => {
    eq(T23.map(C.isHiv), [false, false, false, true, true]);
    const v = x => order('V', Object.assign({ tests: ['bh', 'pre'] }, x));
    ok(C.hasHiv(v(), T23)); ok(!C.hasHiv(order('B'), T23));
    eq([v(), v({ hiv: { at: 'x', delivery: 'persona' } }), v({ hiv: { at: 'x', delivery: 'whatsapp' } }), order('B')].map(o => C.hivMaySend(o, T23)), [false, false, true, true]);
    eq(['Reactivo', 'No reactivo', 'REACTIVO débil', '', 'Positivo', 'Negativo'].map(r => C.hivReactive(v({ results: { pp_vih: r } }), T23)), [true, false, true, false, true, false]);
  });
  test('appointments sync between devices and survive a backup check', () => {
    const a = C.migrate({ schema: 3, appointments: [{ id: 'cit_1', name: 'Ana', date: '2026-12-23', status: 'cita', _u: 5 }] }), b = C.migrate({ schema: 3, appointments: [{ id: 'cit_1', name: 'Ana', date: '2026-12-23', status: 'espera', _u: 9 }] });
    eq(C.merge(a, b).state.appointments[0].status, 'espera'); eq(C.merge(b, a).state.appointments[0].status, 'espera'); eq(C.migrate({}).appointments, []);
    eq(C.checkBackup({ orders: [], catalog: [], appointments: [{ id: 'x' }, null] }).state.appointments.length, 1); eq(C.startFresh(a).appointments, []);
  });

  // ---------- v3.11: one phone for the whole family, cancellations, promotions, zones ----------
  test('a mother and her children sharing one phone are different patients', () => {
    const orders = [order('M1', { phone: '2281112233', patientName: 'María López', date: '2026-01-10', results: { gluc: '100' } }),
      order('K1', { phone: '2281112233', patientName: 'Mateo  López', date: '2026-02-10', results: { gluc: '300' } }),
      order('M2', { phone: '228 111 2233', patientName: 'MARIA LOPEZ', date: '2026-04-10', results: { gluc: '110' } })];
    eq(C.groupPatients(orders).length, 2);
    eq(C.deltaCheck(orders, orders[2], 'gluc', 30).prev, 100, 'compares with her own result, not her son\'s');
    eq(C.patientKey(orders[0]), C.patientKey(orders[2]));
    ok(!/['"<>]/.test(C.patientKey(order('X', { patientName: "D'Angelo <b>" }))), 'key is safe inside onclick');
  });
  test('a cancelled order owes nothing and is left out of income, trends, duplicates and delta', () => {
    const cancel = { status: 'Cancelada', cancel: { reason: 'No pagó', at: '2026-12-02T10:00:00Z' }, payTracked: true };
    const orders = [order('A', Object.assign({ patientName: 'Ana', phone: '2281112233', results: { gluc: '500' } }, cancel)),
      order('B', { patientName: 'Ana', phone: '2281112233', date: '2026-12-01', payTracked: true }),
      order('C', { patientName: 'Ana', phone: '2281112233', date: '2026-12-09', results: { gluc: '100' } })];
    eq(C.balanceOf(orders[0], []), 0);
    eq(C.balanceOf(orders[1], []), 200);
    const r = C.monthlyReport(orders, [], [{ id: 'bh', price: 200 }], [], '2026-12');
    eq([r.orders, r.revenue], [2, 400]);
    eq(C.studyTrends(orders, [], '2026-12', 12).monthTotals[11], 2);
    eq(C.findDuplicateOrders(orders), []);
    eq(C.deltaCheck(orders, orders[2], 'gluc', 30), null);
    eq(C.groupPatients(orders)[0].spent, 400, 'cancelled order is not money spent');
  });
  test('order price: percent promotion on studies only, never on the home visit fee', () => {
    const cat = [{ id: 'bh', price: 200 }, { id: 'glu', price: 85 }];
    const school = { id: 'esc', name: 'Escuela', kind: 'pct', pct: 5 };
    eq(C.orderPrice(['bh', 'glu'], cat, {}), { subtotal: 285, discount: 0, fee: 0, total: 285 });
    eq(C.orderPrice(['bh', 'glu'], cat, { promo: school, homeDrawFee: 150 }), { subtotal: 285, discount: 14, fee: 150, total: 421 });
    const fam = { id: 'fam', kind: 'family', pct: 10 };
    eq(C.orderPrice(['bh'], cat, { promo: fam }).discount, 0, 'family promo needs a qualifying relative');
    eq(C.orderPrice(['bh'], cat, { promo: fam, family: true }).discount, 20);
  });
  test('promotion dates and on/off switch', () => {
    const p = { id: 'x', kind: 'pct', pct: 5, start: '2026-12-01', end: '2026-12-31' };
    eq([C.promoActive(p, '2026-11-30'), C.promoActive(p, '2026-12-01'), C.promoActive(p, '2026-12-31'), C.promoActive(p, '2027-01-01')], [false, true, true, false]);
    eq(C.promoActive(Object.assign({}, p, { active: false }), '2026-12-10'), false);
    eq(C.promoActive({ id: 'y', kind: 'pct', pct: 5 }, '2030-01-01'), true, 'no dates = always');
  });
  test('family discount: another relative already came within the allowed days', () => {
    const orders = [order('A', { patientName: 'María López', phone: '2281112233', familyId: 'fam1', date: '2026-12-10' }),
      order('B', { patientName: 'Luis López', phone: '2284445566', familyId: 'fam1', date: '2026-12-01', status: 'Cancelada' })];
    const mateo = { patientName: 'Mateo López', phone: '2281112233' };
    eq(C.familyQualifies(orders, 'fam1', C.patientKey(mateo), '2026-12-10', 0), true);
    eq(C.familyQualifies(orders, 'fam1', C.patientKey(mateo), '2026-12-12', 0), false, 'not the same day');
    eq(C.familyQualifies(orders, 'fam1', C.patientKey(mateo), '2026-12-12', 7), true);
    eq(C.familyQualifies(orders, 'fam1', C.patientKey(orders[0]), '2026-12-10', 0), false, 'the same person twice is not family');
    eq(C.familyQualifies(orders, 'fam1', C.patientKey(mateo), '2026-12-01', 0), false, 'a cancelled visit does not count');
    eq(C.familyQualifies(orders, '', C.patientKey(mateo), '2026-12-10', 0), false);
  });
  test('families group the patients that share a family id', () => {
    const orders = [order('A', { patientName: 'María', phone: '2281112233', familyId: 'f1', total: 300 }),
      order('B', { patientName: 'Mateo', phone: '2281112233', familyId: 'f1', total: 100 }),
      order('C', { patientName: 'Mateo', phone: '2281112233', date: '2026-12-05', total: 50 }),
      order('D', { patientName: 'Solo', phone: '2289998877', familyId: 'f2' })];
    const f = C.groupFamilies(orders);
    eq(f.length, 1, 'a family of one is not listed');
    eq([f[0].familyId, f[0].members.map(m => m.name).sort(), f[0].spent], ['f1', ['María', 'Mateo'], 450]);
  });
  test('zones: patients, new patients and income per colonia, spelling does not split it', () => {
    const orders = [order('A', { patientName: 'Ana', colonia: 'El Castillo', date: '2026-11-01', total: 100 }),
      order('B', { patientName: 'Ana', colonia: 'el castillo ', date: '2026-12-02', total: 200 }),
      order('C', { patientName: 'Beto', colonia: 'El Castillo', cp: '91196', date: '2026-12-03', total: 300, homeDraw: true }),
      order('D', { patientName: 'Caro', colonia: 'Pacho Viejo', date: '2026-12-04', total: 50 }),
      order('E', { patientName: 'Dani', date: '2026-12-05', total: 70 }),
      order('F', { patientName: 'Eva', colonia: 'Pacho Viejo', date: '2026-12-06', total: 999, status: 'Cancelada' })];
    const z = C.zoneReport(orders, '2026-12-01', '2026-12-31');
    eq(z.map(r => [r.colonia, r.patients, r.newPatients, r.orders, r.revenue, r.homeDraws]),
      [['El Castillo', 2, 1, 2, 500, 1], ['Pacho Viejo', 1, 1, 1, 50, 0], ['', 1, 1, 1, 70, 0]]);
    eq(z[0].cp, '91196');
  });
  test('promotion report: uses, discount given, income and new patients', () => {
    const promos = [{ id: 'esc', name: 'Escuela', kind: 'pct', pct: 5 }];
    const orders = [order('A', { patientName: 'Ana', promoId: 'esc', discount: 10, total: 190, date: '2026-12-02' }),
      order('B', { patientName: 'Beto', date: '2026-11-02' }), order('C', { patientName: 'Beto', promoId: 'esc', discount: 5, total: 95, date: '2026-12-03' }),
      order('D', { patientName: 'Caro', promoId: 'esc', discount: 5, total: 95, date: '2026-12-04', status: 'Cancelada' })];
    eq(C.promoReport(orders, promos, '2026-12-01', '2026-12-31'), [{ id: 'esc', name: 'Escuela', uses: 2, discount: 15, revenue: 285, newPatients: 1 }]);
  });

  // ---------- v3.12: tidy names and colonias ----------
  test('tidy text: capitals fixed only when typed all lower or ALL UPPER; spaces always', () => {
    eq(C.tidyText('  el   castillo '), 'El Castillo');
    eq(C.tidyText('MARÍA DE LA LUZ PÉREZ'), 'María de la Luz Pérez');
    eq(C.tidyText('josé del valle y lópez'), 'José del Valle y López');
    eq(C.tidyText('Pedro McDonald'), 'Pedro McDonald', 'mixed case is left as typed');
    eq(C.tidyText('Ana  López '), 'Ana López');
    eq(C.tidyText(''), '');
  });
  test('colonia key ignores case, accents, spaces, dots and a "Col." / "Colonia" prefix', () => {
    const k = C.coloniaKey('el castillo');
    eq([C.coloniaKey('Col. El Castillo'), C.coloniaKey('COLONIA el  castíllo'), C.coloniaKey(' El Castillo. ')], [k, k, k]);
    ok(C.coloniaKey('Pacho Viejo') !== C.coloniaKey('Pacho Nuevo'));
    eq(C.coloniaKey(''), '');
  });
  test('zone report joins "Col. El Castillo" and "el castillo" and shows the neat spelling', () => {
    const z = C.zoneReport([order('A', { patientName: 'Ana', colonia: 'Col. El Castillo' }), order('B', { patientName: 'Beto', colonia: 'el castillo' }),
      order('C', { patientName: 'Caro', colonia: 'El Castillo' })], '', '');
    eq(z.map(r => [r.colonia, r.patients]), [['El Castillo', 3]]);
  });
  test('similar colonias: a typo is suggested for merging, a different place is not', () => {
    const o = (id, col) => order(id, { patientName: id, colonia: col });
    const g = C.similarColonias([o('A', 'El Castillo'), o('B', 'El Castillo'), o('C', 'el castillo'), o('D', 'El Catillo'), o('E', 'Pacho Viejo'), o('F', 'Pacho Nuevo'), o('G', 'Centro'), o('H', 'Cento')]);
    eq(g.map(x => [x.suggested, x.members.map(m => [m.spelling, m.count])]),
      [['El Castillo', [['El Castillo', 3], ['El Catillo', 1]]], ['Centro', [['Centro', 1], ['Cento', 1]]]]);
  });
  test('canonical colonia: a new entry takes the spelling already in use', () => {
    const orders = [order('A', { colonia: 'El Castillo' }), order('B', { colonia: 'El Castillo' }), order('C', { colonia: 'el castillo' })];
    eq(C.canonicalColonia(orders, 'col. EL CASTILLO'), 'El Castillo');
    eq(C.canonicalColonia(orders, 'las trancas'), 'Las Trancas', 'new colonia is tidied');
    eq(C.canonicalColonia(orders, '  '), '');
  });
  test('distance in km between two points (lab to colonia)', () => {
    const d = C.distanceKm({ lat: 19.5438, lon: -96.9102 }, { lat: 19.5438, lon: -96.8102 });
    ok(d > 10.3 && d < 10.6, 'about 10.5 km, got ' + d);
  });

  // ---------- v3.13: running costs (rent, electricity, gas…) ----------
  const EXP = [
    { id: 'rent', kind: 'monthly', category: 'Renta', amount: 5000, from: '2026-10' },
    { id: 'net', kind: 'monthly', category: 'Internet y teléfono', amount: 400, from: '2026-01', to: '2026-11' },
    { id: 'luz', kind: 'once', category: 'Luz', amount: 850, date: '2026-12-05' },
    { id: 'gas', kind: 'once', category: 'Gasolina y transporte', amount: 300, date: '2026-12-09' },
    { id: 'gas2', kind: 'once', category: 'Gasolina y transporte', amount: 200, date: '2026-12-20' },
    { id: 'old', kind: 'once', category: 'Luz', amount: 999, date: '2026-11-30' }];
  test('expenses of a month: monthly ones inside their months plus one-off ones by date', () => {
    const e = C.expensesForMonth(EXP, '2026-12');
    eq([e.total, e.monthly, e.once], [6350, 5000, 1350]);
    eq(e.byCategory, [{ category: 'Renta', amount: 5000 }, { category: 'Luz', amount: 850 }, { category: 'Gasolina y transporte', amount: 500 }]);
    eq(C.expensesForMonth(EXP, '2026-11').total, 5000 + 400 + 999, 'internet still counted in November');
    eq(C.expensesForMonth(EXP, '2026-09').total, 400, 'rent starts in October');
    eq(C.expensesForMonth([], '2026-12').total, 0);
  });
  test('changing the rent from a month keeps past months as they were', () => {
    const [old, next] = C.changeMonthly(EXP[0], 5500, '2027-02', 'rent2');
    eq([old.to, next.from, next.amount, next.id, next.category], ['2027-01', '2027-02', 5500, 'rent2', 'Renta']);
    const list = [old, next];
    eq([C.expensesForMonth(list, '2027-01').total, C.expensesForMonth(list, '2027-02').total], [5000, 5500]);
    const [same, none] = C.changeMonthly(EXP[0], 4800, '2026-10', 'x');
    eq([same.amount, same.from, none], [4800, '2026-10', null], 'changing it in its first month just fixes the amount');
    const [ended, none2] = C.changeMonthly(EXP[0], 0, '2027-03', 'x');
    eq([ended.to, none2], ['2027-02', null], 'amount 0 = stops from that month');
  });
  test('break-even: income needed so that study profit covers the running costs', () => {
    const b = C.breakEven({ revenue: 20000, margin: 16000, orders: 80 }, 6000);
    eq([b.realProfit, b.breakEvenRevenue, b.breakEvenOrders, b.costPerOrder, b.covered], [10000, 7500, 30, 75, true]);
    const loss = C.breakEven({ revenue: 4000, margin: 3200, orders: 16 }, 6000);
    eq([loss.realProfit, loss.breakEvenRevenue, loss.covered], [-2800, 7500, false]);
    eq(C.breakEven({ revenue: 0, margin: 0, orders: 0 }, 6000).breakEvenRevenue, null, 'no sales yet: cannot estimate');
  });
  test('bimonthly: a fixed cost every 2 months counts half each month; a 2-month bill is split with the next month', () => {
    const list = [{ id: 'agua', kind: 'monthly', every: 2, category: 'Agua', amount: 360, from: '2026-11' },
      { id: 'cfe', kind: 'once', months: 2, category: 'Luz', amount: 1300, date: '2026-12-10' }];
    eq(C.expensesForMonth(list, '2026-12').byCategory, [{ category: 'Luz', amount: 650 }, { category: 'Agua', amount: 180 }]);
    eq(C.expensesForMonth(list, '2027-01').total, 830, 'the other half of the bill lands in January');
    eq(C.expensesForMonth(list, '2027-02').total, 180, 'the bill is fully counted after two months');
    eq(C.expensesForMonth(list, '2026-10').total, 0);
    const y = [{ id: 'x', kind: 'once', months: 2, category: 'Luz', amount: 1000, date: '2026-12-31' }];
    eq([C.expensesForMonth(y, '2026-12').total, C.expensesForMonth(y, '2027-01').total], [500, 500], 'December bill continues into January');
    const [, next] = C.changeMonthly(list[0], 400, '2027-03', 'agua2');
    eq([next.every, C.expensesForMonth([next], '2027-03').total], [2, 200], 'changing the amount keeps it bimonthly');
  });
  test('price check: premises cost per study from the last 3 months, tests that do not pay their share first', () => {
    const exp = [{ id: 'r', kind: 'monthly', category: 'Renta', amount: 3000, from: '2026-01' }];
    const ords = [];
    ['2026-10', '2026-11', '2026-12'].forEach((m, i) => { for (let k = 0; k < 10; k++) ords.push(order(`SIG-${i}-${k}`, { date: m + '-05', tests: ['bh', 'qs'] })); });
    ords.push(order('SIG-X', { date: '2026-12-06', tests: ['bh'], status: 'Cancelada' }));
    const oh = C.overheadPerStudy(ords, exp, '2026-12');
    eq([oh.studies, oh.expenses, oh.perStudy, oh.months], [60, 9000, 150, 3], 'cancelled orders do not count');
    const cat = [{ id: 'bh', name: 'BH', price: 160, reagentCost: 20 }, { id: 'qs', name: 'QS', price: 400, reagentCost: 50 },
      { id: 'pcr', name: 'PCR', price: 300, reagentCost: 320 }];
    const rows = C.priceCheck(cat, [], oh.perStudy);
    eq(rows.map(r => [r.id, r.status]), [['pcr', 'loses'], ['bh', 'short'], ['qs', 'ok']]);
    const bh = rows.find(r => r.id === 'bh');
    eq([bh.material, bh.profit, bh.real, bh.minPrice, bh.suggested], [20, 140, -10, 170, 220], 'suggested = cost + share + 25%, rounded up to $10');
    eq(rows.find(r => r.id === 'qs').real, 200);
    eq(C.overheadPerStudy([], exp, '2026-12').perStudy, null, 'no studies yet: no share');
  });

  test('price check: when most tests fall short the problem is volume, not prices', () => {
    const cat = [{ id: 'a', name: 'A', price: 100, reagentCost: 20 }, { id: 'b', name: 'B', price: 300, reagentCost: 60 }, { id: 'c', name: 'C', price: 200, reagentCost: 0 }];
    const oh = { months: 3, studies: 30, expenses: 18000, perStudy: 600 };
    const v = C.priceVolume(C.priceCheck(cat, [], oh.perStudy), oh);
    eq([v.problem, v.perMonth, v.avgProfit, v.neededPerMonth], ['volume', 10, 173, 35], 'avg profit (80+240+200)/3; 6000 a month / 173');
    const ok = C.priceVolume(C.priceCheck(cat, [], 50), { months: 3, studies: 400, expenses: 20000, perStudy: 50 });
    eq(ok.problem, 'prices');
  });

  test('balances in one pass give the same answer as one order at a time', () => {
    const ords = [order('A', { total: 300, payTracked: true }), order('B', { total: 200, payTracked: true }), order('C', { total: 100, payTracked: true, status: 'Cancelada' }), order('D', { total: 50 })];
    const pays = [{ id: 'p1', orderId: 'A', amount: 100 }, { id: 'p2', orderId: 'A', amount: 50 }, { id: 'p3', orderId: 'B', amount: 250 }, { id: 'p4', orderId: 'B', amount: -50 }];
    const paid = C.paidByOrder(pays);
    eq([paid.get('A'), paid.get('B'), paid.get('C') || 0], [150, 200, 0]);
    eq(ords.map(o => C.balanceOf(o, pays, paid)), ords.map(o => C.balanceOf(o, pays)), 'same results with and without the shortcut');
    eq(ords.map(o => C.balanceOf(o, pays, paid)), [150, 0, 0, 0]);
  });

  test('backup check: keeps good records, drops broken ones and says how many', () => {
    const file = { orders: [order('SIG-1'), { id: 5, patientName: 'x' }, null, order('SIG-2', { total: 'abc' }), { patientName: 'sin id' }],
      payments: [{ id: 'p1', orderId: 'SIG-1', amount: 200 }, { id: 'p2', orderId: 'SIG-1', amount: 'mucho' }], catalog: [{ id: 'bh', name: 'BH', price: 200 }],
      movements: 'no es lista', expenses: [{ id: 'e1', kind: 'monthly', amount: 4500, from: '2026-01' }] };
    const r = C.checkBackup(file);
    eq(r.ok, true);
    eq(r.state.orders.map(o => o.id), ['SIG-1', 'SIG-2']);
    eq(r.state.orders[1].total, 0, 'a broken number becomes 0, the order stays');
    eq(r.state.payments.map(p => p.id), ['p1'], 'a payment without a real amount is dropped');
    eq(r.state.movements, []);
    eq(r.dropped, { movements: 1, orders: 3, payments: 1 });
    eq(C.checkBackup({ hola: 1 }).ok, false, 'not a Sigma backup');
    eq(C.checkBackup('texto').ok, false);
  });

  test('clock check: a device whose clock is behind the newest saved change is flagged', () => {
    const st = C.emptyState(); st.orders = [Object.assign(order('A'), { _u: 1000000 })]; st.payments = [{ id: 'p', _u: 1500000 }];
    eq(C.clockBehind(st, 1500000 + 60000), 0, 'clock fine');
    eq(C.clockBehind(st, 1500000 - 3 * 3600000), 3 * 3600000, '3 hours behind the last change');
    eq(C.clockBehind(st, 1500000 - 60000), 0, 'small differences between devices are normal');
  });

  test('tests for one sex only: Papanicolaou is for women, PSA for men', () => {
    const pap = { id: 'pap', sex: 'F' }, psa = { id: 'psa', sex: 'M' }, bh = { id: 'bh' };
    eq(C.sexMismatch(pap, 'Femenino'), false);
    eq(C.sexMismatch(pap, 'Masculino'), true);
    eq(C.sexMismatch(psa, 'Femenino'), true);
    eq(C.sexMismatch(bh, 'Masculino'), false, 'tests without a rule are for everyone');
    eq(C.sexMismatch(pap, ''), false, 'sex not captured yet: no warning');
    // Installs that already have the test get the rule; one she removed by hand is not put back.
    const st = C.emptyState(); st.catalog = [{ id: 'psa', name: 'PSA', params: [] }, { id: 'hcg', name: 'HCG', params: [], sex: '' }];
    const changed = C.upgradeDefaultParams(st, [{ id: 'psa', sex: 'M', params: [] }, { id: 'hcg', sex: 'F', params: [] }]);
    eq(st.catalog.map(t => t.sex), ['M', '']);
    eq(changed, ['psa']);
  });

  test('search ignores accents and capitals, and finds phones with or without spaces', () => {
    eq(C.searchMatch('ramirez', ['María Ramírez López']), true);
    eq(C.searchMatch('MARIA', ['María Ramírez López']), true);
    eq(C.searchMatch('sig-2026', ['Otro', 'SIG-2026-PC-001']), true);
    eq(C.searchMatch('228 123 45', ['Juan'], '2281234567'), true, 'phone typed with spaces');
    eq(C.searchMatch('22', ['Juan'], '2281234567'), false, 'two digits are too few to mean a phone');
    eq(C.searchMatch('lopez', ['Juan Pérez'], '2281234567'), false);
    eq(C.searchMatch('', ['x']), true, 'empty search shows everything');
  });

  test('privacy consent is asked once per patient and found on later visits', () => {
    const a = order('A', { patientName: 'Ana Ruiz', phone: '2281111111', date: '2026-01-10', consent: { at: '2026-01-10T10:00:00Z', how: 'papel' } });
    const b = order('B', { patientName: 'Ana Ruiz', phone: '2281111111', date: '2026-05-02' });
    const c = order('C', { patientName: 'Luis Díaz', phone: '2282222222', date: '2026-05-02' });
    eq(C.consentFor([a, b, c], C.patientKey(b)).how, 'papel');
    eq(C.consentFor([a, b, c], C.patientKey(c)), null);
    const later = order('D', { patientName: 'Ana Ruiz', phone: '2281111111', date: '2026-06-01', consent: { at: '2026-06-01T09:00:00Z', how: 'whatsapp' } });
    eq(C.consentFor([a, later], C.patientKey(a)).how, 'whatsapp', 'the newest consent wins');
  });

  test('expense reminders: due day each month (or every 2 months), skip what was marked paid', () => {
    const exp = [{ id: 'renta', kind: 'monthly', category: 'Renta', amount: 4500, from: '2026-01', dueDay: 20 },
      { id: 'agua', kind: 'monthly', every: 2, category: 'Agua', amount: 360, from: '2026-11', dueDay: 15 },
      { id: 'net', kind: 'monthly', category: 'Internet', amount: 399, from: '2026-01', dueDay: 2, paid: ['2026-12'] },
      { id: 'luz', kind: 'once', category: 'Luz', amount: 900, date: '2026-12-01' },
      { id: 'old', kind: 'monthly', category: 'Sueldos', amount: 9, from: '2026-01', to: '2026-11', dueDay: 18 }];
    eq(C.expensesDue(exp, '2026-12-17').map(d => [d.id, d.due, d.days]), [['renta', '2026-12-20', 3]], 'agua is due in Jan, not Dec');
    eq(C.expensesDue(exp, '2027-01-14').map(d => [d.id, d.due, d.days]), [['renta', '2027-01-20', 6], ['agua', '2027-01-15', 1], ['net', '2027-01-02', -12]].sort((a, b) => a[2] - b[2]), 'overdue first');
    eq(C.expensesDue(exp, '2026-12-25').map(d => [d.id, d.days]), [['renta', -5]], 'unpaid rent stays until marked paid');
    eq(C.expensesDue([{ id: 'f', kind: 'monthly', from: '2027-02', amount: 1, dueDay: 31 }], '2027-02-25').map(d => d.due), ['2027-02-28'], 'day 31 in February = last day');
  });

  test('start fresh drops demo expenses and keeps the real rent', () => {
    const st = C.migrate({ expenses: [{ id: 'exp_demo_rent', kind: 'monthly', amount: 1 }, { id: 'exp_abc', kind: 'monthly', amount: 2 }] });
    eq(C.startFresh(st).expenses.map(e => e.id), ['exp_abc']);
  });
  test('expenses sync between devices like any other record', () => {
    const cel = device('dev-cel', 'CEL', C.emptyState(), 5000), pc = device('dev-pc', 'PC', C.emptyState(), 6000);
    cel.state.expenses.push({ id: 'e1', kind: 'monthly', category: 'Renta', amount: 5000, from: '2026-12' }); cel.save();
    pc.pull(cel); eq(pc.state.expenses.map(e => e.amount), [5000]);
    pc.state.expenses = []; pc.save(); cel.pull(pc);
    eq(cel.state.expenses, [], 'deleted on the PC, deleted on the phone');
  });

  test('start fresh reaches the other device; its old demo data does not come back', () => {
    const pc = device('dev-pc', 'PC', seed()); pc.state.orders.push(order('SIG-2026-DEMO-001')); pc.save();
    const ph = device('dev-ph', 'CEL', pc.state, pc.now);
    C.startFresh(pc.state); pc.save();
    const a = C.merge(pc.state, ph.state).state, b = C.merge(ph.state, pc.state).state;
    eq([a.orders.length, a.movements.length, a.inventory[0].stock], [0, 0, 0]); eq(canon(a), canon(b));
  });
  test('start fresh twice is harmless; an order made afterwards is kept', () => {
    const pc = device('dev-pc', 'PC', seed());
    C.startFresh(pc.state); pc.save(); C.startFresh(pc.state); pc.save();
    pc.state.orders.push(order('SIG-2026-PC-001')); pc.save();
    eq(pc.state.orders.map(o => o.id), ['SIG-2026-PC-001']);
  });

  test('a phone installed later with its own demo data cannot bring the demo back', () => {
    const demo = () => Object.assign(seed(), { orders: [order('SIG-2026-DEMO-001')] });
    const pc = device('dev-pc', 'PC', demo()); pc.save(); C.startFresh(pc.state); pc.save();
    pc.state.orders.push(order('SIG-2026-PC-001')); pc.save();
    const newPhone = device('dev-ph', 'CEL', demo(), 5000); // fresh install: demo records, never edited
    const a = C.merge(pc.state, newPhone.state).state, b = C.merge(newPhone.state, pc.state).state;
    eq(a.orders.map(o => o.id), ['SIG-2026-PC-001']); eq(a.movements.length, 0); eq(canon(a), canon(b));
  });

  // ---- Messy patient data (stress test v3.19)
  test('phoneDigits keeps only real 10-digit Mexican numbers', () => {
    eq(C.phoneDigits('228 111 0006'), '2281110006'); eq(C.phoneDigits('+52 228 111 0012'), '2281110012');
    eq(C.phoneDigits('5212281110012'), '2281110012'); eq(C.phoneDigits('2281110'), ''); eq(C.phoneDigits(''), ''); eq(C.phoneDigits(undefined), '');
  });
  test('phoneProblem explains a bad phone and accepts a good one', () => {
    eq(C.phoneProblem('2281110006'), ''); eq(C.phoneProblem('2281110'), 'corto');
    eq(C.phoneProblem('0000000000'), 'falso'); eq(C.phoneProblem('1234567890'), 'falso'); eq(C.phoneProblem(''), 'vacio');
  });
  test('ageText says something sensible for missing, baby and plural ages', () => {
    eq(C.ageText(''), 'Edad sin registrar'); eq(C.ageText(null), 'Edad sin registrar'); eq(C.ageText(0), 'Menos de 1 año');
    eq(C.ageText('0'), 'Menos de 1 año'); eq(C.ageText(1), '1 año'); eq(C.ageText(34), '34 años'); eq(C.ageText('<b>9'), 'Edad sin registrar');
  });
  test('a person id keeps two same-name patients apart', () => {
    const a = { patientName: 'Juan Pérez', phone: '' }, b = { patientName: 'Juan Pérez', phone: '', pid: 'p1' };
    eq(C.patientKey(a) === C.patientKey(b), false); eq(C.baseKey(a) === C.baseKey(b), true);
    eq(C.groupPatients([Object.assign({ id: 'A', date: '2026-01-01' }, a), Object.assign({ id: 'B', date: '2026-02-01' }, b)]).length, 2);
  });
  test('ageClusters finds two people hiding in one history', () => {
    const v = (date, age) => ({ id: date, date, age });
    eq(C.ageClusters([v('2026-01-10', 41), v('2026-09-01', 8)]).length, 2);
    eq(C.ageClusters([v('2025-01-10', 40), v('2026-09-01', 41)]).length, 1); // a birthday in between is the same person
    eq(C.ageClusters([v('2026-01-10', ''), v('2026-09-01', 8)]).length, 1);  // a missing age is not a conflict
  });
  test('samePersonChoices lists who a new order could belong to', () => {
    const orders = [{ id: 'A', date: '2025-12-01', patientName: 'Juan Pérez', phone: '', age: 41 }];
    eq(C.samePersonChoices(orders, { patientName: 'Juan Pérez', phone: '', age: 41, date: '2026-06-01' }), []); // same age: no question
    eq(C.samePersonChoices(orders, { patientName: 'Juan Pérez', phone: '', age: 8, date: '2026-06-01' }).length, 1); // age does not fit: ask
    orders.push({ id: 'B', date: '2026-02-01', patientName: 'Juan Pérez', phone: '', age: 8, pid: 'kid' });
    eq(C.samePersonChoices(orders, { patientName: 'juan perez', phone: '', age: 8, date: '2026-06-01' }).length, 2); // two people already: always ask
  });

  test('backupStatus warns when copies stop, also with a folder or the cloud', () => {
    const H = 3600000, now = 1000 * 24 * H, s = x => C.backupStatus(Object.assign({ now, lastEdit: now - H, lastExport: now - 2 * H, lastVerified: now - 24 * H }, x));
    eq(s({}), 'ok');
    eq(s({ lastExport: now - 30 * H }), 'old'); eq(s({ lastExport: 0, lastVerified: 0 }), 'old');
    eq(s({ lastExport: now - 30 * H, folder: true }), 'folder'); // the folder used to silence this for good
    eq(s({ lastExport: now - 90 * H, lastEdit: now - 95 * H }), 'ok'); // nothing new since the copy
    eq(s({ lastVerified: 0 }), 'check'); eq(s({ lastVerified: now - 31 * 24 * H }), 'check'); eq(s({ lastVerified: 0, checkLater: now + H }), 'ok');
    eq(s({ lastExport: 0, cloud: true }), 'ok'); eq(s({ lastExport: 0, cloud: true, oldestPending: now - H }), 'ok');
    eq(s({ lastExport: 0, cloud: true, oldestPending: now - 21 * H }), 'old');
  });
  test('compareBackup tells newer work from holes and ignores deletions', () => {
    const r = (id, u) => ({ id, _u: u }), at = new Date(1000).toISOString();
    const st = { orders: [r('A', 10), r('B', 2000), r('C', 20), r('D', 3000)], tombstones: { orders: { Z: 5 } } };
    const c = C.compareBackup(st, { exportedAt: at, orders: [r('A', 10), r('D', 30), r('Z', 1), r('Q', 1)] });
    eq(c.later, { orders: 2 }); eq(c.laterTotal, 2); eq(c.holes, 1); eq(c.extra, 1);
    eq(C.compareBackup({ orders: [Object.assign(r('E', 5000), { createdAt: new Date(500).toISOString() })] }, { exportedAt: at, orders: [] }).holes, 1);
    eq(C.compareBackup(st, Object.assign({ exportedAt: new Date(9000).toISOString() }, st)), { at: 9000, later: {}, laterTotal: 0, holes: 0, extra: 0 });
  });

  // ---- 3.27: quotes, company accounts, temperature log ----
  const CAT27 = [{ id: 'bh', name: 'BH', price: 180 }, { id: 'glu', name: 'Glucosa', price: 60 }, { id: 'vih', name: 'Prueba de VIH', price: 200 }];
  test('new collections survive migrate, merge and leaving the demo', () => {
    ['quotes', 'companies', 'equipment', 'logs'].forEach(c => { ok(C.COLLECTIONS.includes(c), c); ok(Array.isArray(C.emptyState()[c]), c); ok(Array.isArray(C.migrate({ schema: 3 })[c]), c); });
    const a = C.migrate({ schema: 3, logs: [{ id: 'l1', _u: 5 }] }), b = C.migrate({ schema: 3, logs: [{ id: 'l2', _u: 6 }], quotes: [{ id: 'q', _u: 1 }] }), m = C.merge(a, b).state;
    eq(m.logs.map(x => x.id).sort(), ['l1', 'l2']); eq(m.quotes.length, 1);
    const f = C.startFresh(C.migrate({ schema: 3, quotes: [{ id: 'q' }], companies: [{ id: 'emp_demo_1' }, { id: 'emp_1' }], equipment: [{ id: 'eq_demo_1' }, { id: 'eq_1' }], logs: [{ id: 'log_demo_1' }, { id: 'log_1' }] }));
    eq([f.quotes.length, f.companies.map(x => x.id), f.equipment.map(x => x.id), f.logs.map(x => x.id)], [0, ['emp_1'], ['eq_1'], ['log_1']]);
  });
  test('orderPrice uses agreed prices; companyPrices mixes discount and fixed prices', () => {
    eq(C.companyPrices({ pct: 10, prices: { glu: 45 } }, ['bh', 'glu'], CAT27), { bh: 162, glu: 45 });
    eq(C.companyPrices({ prices: { glu: 0 } }, ['bh', 'glu'], CAT27), { bh: 180, glu: 0 });
    const p = C.orderPrice(['bh', 'glu'], CAT27, { prices: { bh: 150 }, homeDrawFee: 100 }); eq([p.subtotal, p.total], [210, 310]);
    eq(C.orderPrice(['bh'], CAT27, {}).total, 180);
  });
  test('company account: previous balance, charges and payments by month', () => {
    const os = [{ id: 'A', date: '2026-11-03', billTo: 'e', total: 500, payTracked: true }, { id: 'B', date: '2026-12-02', billTo: 'e', total: 300.5, payTracked: true }, { id: 'X', date: '2026-12-02', billTo: 'e', total: 900, status: 'Cancelada', payTracked: true }, { id: 'O', date: '2026-12-02', billTo: 'z', total: 70, billName: 'Zeta', payTracked: true }, { id: 'P', date: '2026-12-03', companyId: 'e', total: 80, payTracked: true }];
    const ps = [{ id: '1', companyId: 'e', date: '2026-11-30', amount: 200 }, { id: '2', companyId: 'e', date: '2026-12-10', amount: 100 }, { id: '3', orderId: 'P', date: '2026-12-10', amount: 10 }];
    const a = C.companyAccount('e', os, ps, '2026-12');
    eq([a.prev, a.charged, a.paid, a.balance, a.charges.map(o => o.id), a.now], [300, 300.5, 100, 500.5, ['B'], 500.5]);
    eq(C.companyAccount('e', os, ps, '2026-11').balance, 300);
    eq(C.balanceOf(os[0], ps), 0, 'the patient owes nothing'); eq(C.balanceOf(os[4], ps), 70, 'agreed price but the patient pays');
    eq(C.companyDebts(os, ps, [{ id: 'e', name: 'Escuela' }]), [{ id: 'e', name: 'Escuela', balance: 500.5 }, { id: 'z', name: 'Zeta', balance: 70 }]);
    const r = C.monthlyReport(os, ps, CAT27, [], '2026-12'); eq([r.owed, r.billed, r.revenue, r.collected], [70, 370.5, 450.5, 110]);
  });
  test('monthly report counts a study at the price agreed for that order', () => {
    const r = C.monthlyReport([{ id: 'A', date: '2026-12-02', tests: ['bh'], total: 100, prices: { bh: 100 } }], [], CAT27, [], '2026-12'); eq(r.topStudies[0].revenue, 100);
  });
  test('quotes: state comes from the order that used it, never typed twice', () => {
    const T = '2026-12-22', qs = [{ id: 'q1', date: '2026-12-01', until: '2026-12-16', phone: '2281234567', total: 100 }, { id: 'q2', date: '2026-12-20', until: '2027-01-04', phone: '2281234567', total: 200 }, { id: 'q3', date: '2026-12-10', until: '2026-12-25', phone: '2289999999', total: 300 }, { id: 'q4', date: '2026-12-11', until: '2026-12-26', status: 'no', total: 50 }];
    const os = [{ id: 'O', quoteId: 'q3', date: T, total: 310 }, { id: 'O2', quoteId: 'q2', status: 'Cancelada', total: 9 }], came = C.quoteOrders(os);
    eq(qs.map(q => C.quoteState(q, came, T)), ['vencida', 'abierta', 'vino', 'no']);
    eq(C.quoteFor(qs, os, '228 123 4567', T).id, 'q2'); eq(C.quoteFor(qs, os, '2289999999', T), null); eq(C.quoteFor(qs, os, '', T), null);
    eq(C.quoteStats(qs, os, '2026-12-01', T, T), { total: 4, came: 1, open: 1, lost: 2, sold: 310 });
  });
  test('parseTemp reads what she types and refuses nonsense', () => {
    eq(['4.5', '4,5', ' -18 ', '−20', '+3', '0'].map(C.parseTemp), [4.5, 4.5, -18, -20, 3, 0]); eq(['', 'abc', '450', '4.5.1', '-'].map(C.parseTemp), [null, null, null, null, null]);
    const e = { min: 2, max: 8 }; eq([1.9, 2, 8, 8.1].map(v => C.tempState(e, v)), ['low', 'ok', 'ok', 'high']);
  });
  test('temperature month: missing days are shown, closed days and days before starting are not missing', () => {
    const e = { id: 'r', temp: true, min: 2, max: 8, from: '2026-12-03' }, L = [{ id: '1', eq: 'r', type: 'temp', date: '2026-12-03', value: 4, at: 'a' }, { id: '2', eq: 'r', type: 'temp', date: '2026-12-04', value: 11, action: 'x', at: 'b' }, { id: '3', eq: 'r', type: 'temp', date: '2026-12-04', value: 5, at: 'c' }, { id: '4', eq: 'r', type: 'temp', date: '2026-12-05', value: 5, void: { at: 'z' } }, { id: '5', eq: '*', type: 'cerrado', date: '2026-12-07' }, { id: '6', eq: 'r', type: 'temp', date: '2026-12-06', value: 5 }];
    const m = C.tempMonth(e, L, '2026-12', '2026-12-09', [0]); eq(m.days.length, 31);
    eq(m.days.slice(0, 11).map(d => d.state), ['antes', 'antes', 'ok', 'fuera', 'falta', 'ok', 'cerrado', 'falta', 'hoy', 'futuro', 'futuro']);
    eq([m.expected, m.done, m.missing, m.out], [5, 3, 2, 1], 'today is not missing yet; a reading on a Sunday counts');
    eq(m.days[4].readings.length, 1, 'a voided reading is still shown');
  });
  test('log reminders: today without a reading and services coming or overdue', () => {
    const E = [{ id: 'r', name: 'Refri', temp: true, from: '2026-12-01' }, { id: 'c', name: 'Centrífuga', due: '2026-12-30' }, { id: 'm', name: 'Micro', due: '2026-10-01' }, { id: 'x', name: 'Baja', temp: true, from: '2026-01-01', due: '2026-01-01', off: true }];
    const L = [{ id: 's', eq: 'm', type: 'servicio', date: '2026-10-02', next: '2027-10-02' }];
    eq(C.logDue(E, L, '2026-12-22', [0]), [{ kind: 'temp', id: 'r', name: 'Refri' }, { kind: 'servicio', id: 'c', name: 'Centrífuga', date: '2026-12-30', days: 8 }]);
    eq(C.logDue(E, L.concat({ id: 't', eq: 'r', type: 'temp', date: '2026-12-22', value: 4 }), '2026-12-22', [0]).length, 1);
    eq(C.logDue(E, L, '2026-12-20', [0]).filter(x => x.kind === 'temp').length, 0, 'closed on Sunday'); eq(C.logDue(E, L, '2026-12-01', [0], 15).length, 1);
    eq(C.nextService(E[2], L.concat({ id: 's2', eq: 'm', type: 'servicio', date: '2026-11-01', next: '' })), ''); eq(C.plusMonths('2026-08-31', 6), '2027-02-28');
  });

  // ---- 3.28: calendar (2026-12-23 is a Wednesday, 27 a Sunday) ----
  const AG = { closedDays: [0], agenda: { slot: 30, atOnce: 1, home: 60, hours: { 6: { open: '08:00', close: '10:00' } }, open: '07:00', close: '11:00', breakFrom: '09:00', breakTo: '09:30' } };
  const cita = (id, time, x) => Object.assign({ id, date: '2026-12-23', time, status: 'cita', name: id }, x);
  test('calendar: opening hours, defaults and closed days', () => {
    eq(C.agendaRules({}), { slot: 15, atOnce: 1, home: 60, breakFrom: '', breakTo: '' }); eq(C.dayHours({}, '2026-12-23'), { open: '07:00', close: '15:00' });
    eq(C.dayHours(AG, '2026-12-26'), { open: '08:00', close: '10:00' }); eq(C.dayHours(AG, '2026-12-27'), null);
  });
  test('calendar: free times skip appointments, the break, blocks and home visits', () => {
    const f = (l, x) => C.freeTimes(l, AG, '2026-12-23', Object.assign({}, x));
    eq(f([]), ['07:00', '07:30', '08:00', '08:30', '09:30', '10:00', '10:30']);
    eq(f([cita('a', '07:30'), cita('b', '10:00', { home: true })]), ['07:00', '08:00', '08:30', '09:30']);
    eq(f([], { mins: 60 }), ['07:00', '07:30', '08:00', '09:30', '10:00'], 'long ones must end before the break and closing');
    eq(f([cita('a', '07:30'), cita('x', '08:00', { status: 'cancelada' }), cita('n', '08:00', { status: 'novino' }), cita('s', '')], { id: 'a' }).length, 7, 'editing does not clash with itself; cancelled and no-hour do not take a place');
    eq(f([cita('b', '07:00', { status: 'bloqueo', mins: 120 })]), ['09:30', '10:00', '10:30']); eq(f([cita('b', '', { status: 'bloqueo', allDay: true })]), []);
    eq(f([], { after: '09:40' }), ['10:00', '10:30']); eq(C.freeTimes([], AG, '2026-12-27', {}), []);
    eq(f([cita('off', '07:10')]), ['08:00', '08:30', '09:30', '10:00', '10:30'], 'an odd minute takes both places it touches');
  });
  test('calendar: two people at once, and a block takes everyone', () => {
    const two = { agenda: Object.assign({}, AG.agenda, { atOnce: 2 }) }, l = [cita('a', '07:00'), cita('b', '07:00'), cita('c', '07:30')], k = (x, r) => C.slotCheck(l.concat(r || []), two, Object.assign({ date: '2026-12-23' }, x));
    eq(k({ time: '07:00' }).why, 'lleno'); eq(k({ time: '07:00' }).with, ['a', 'b']); eq(k({ time: '07:30' }).ok, true); eq(k({ time: '07:30' }, cita('z', '07:30', { status: 'bloqueo', mins: 30 })).why, 'bloqueado');
    eq(k({ time: '07:15', mins: 30 }).why, 'lleno', 'touches the full half hour'); eq(C.slotCheck([cita('a', '07:00'), cita('b', '07:30')], two, { date: '2026-12-23', time: '07:00', mins: 60 }).ok, true, 'one after the other is not two at once');
    eq([C.slotCheck([], AG, { date: '2026-12-27', time: '08:00' }).why, C.slotCheck([], AG, { date: '2026-12-23', time: '06:30' }).why, C.slotCheck([], AG, { date: '2026-12-23', time: '10:45' }).why, C.slotCheck([], AG, { date: '2026-12-23', time: '09:00' }).why], ['cerrado', 'fuera', 'fuera', 'descanso']);
    eq(C.slotCheck([], AG, { date: '2026-12-23', time: '' }).ok, true, 'without an hour there is nothing to check');
  });
  test('calendar: how full a day is, by hour', () => {
    const d = C.dayLoad([cita('a', '07:00'), cita('h', '10:00', { home: true }), cita('s', '')], AG, '2026-12-23');
    eq([d.open, d.count, d.noTime.length, d.pct], [true, 3, 1, 43], '90 of 210 minutes'); eq(d.hours.map(h => [h.hour, h.count, h.pct]), [[7, 1, 50], [8, 0, 0], [9, 0, 0], [10, 1, 100]]);
    eq(C.dayLoad([], AG, '2026-12-27').open, false); eq(C.dayLoad([cita('b', '', { status: 'bloqueo', allDay: true })], AG, '2026-12-23').blocked, true);
    const early = C.dayLoad([cita('e', '06:00')], AG, '2026-12-23'); eq([early.outside.length, early.pct], [1, 0]); eq(C.dayLoad([cita('a', '07:00'), cita('b', '07:00')], AG, '2026-12-23').clash.map(a => a.id), ['a', 'b']);
    eq(C.dayLoad([cita('w', '07:00', { status: 'espera', walkin: true })], AG, '2026-12-23').count, 0);
  });
  test('calendar: next free place jumps full and closed days', () => {
    const full = [cita('b', '', { status: 'bloqueo', allDay: true }), Object.assign(cita('c', '', { status: 'bloqueo', allDay: true }), { date: '2026-12-24' })];
    eq(C.nextFree(full, AG, '2026-12-23', {}), { date: '2026-12-25', time: '07:00' }); eq(C.nextFree([], AG, '2026-12-26', { after: '09:45' }), { date: '2026-12-28', time: '07:00' });
  });
  test('calendar: usual walk-ins need four weeks of data and ignore appointments and paper sheets', () => {
    const o = (d, h, x) => Object.assign({ id: d + h, date: d, createdAt: `${d}T${h}:10:00` }, x), W = ['2026-12-16', '2026-12-09', '2026-12-02', '2026-11-25'];
    const l = W.flatMap(d => [o(d, '08'), o(d, '08', { id: d + 'b' }), o(d, '09', { apptId: 'x' }), o(d, '10', { sheet: 'H-1' })]);
    eq(C.usualWalkins(l, '2026-12-23', '2026-12-23'), { weeks: 4, hours: { 8: 2 } }); eq(C.usualWalkins(l.filter(x => x.date > '2026-12-01'), '2026-12-23', '2026-12-23'), null);
  });

  if (typeof window !== 'undefined' && window.askTests) window.askTests(test, eq, ok);
  const failed = results.filter(r => !r.ok);
  if (typeof module !== 'undefined' && module.exports) {
    results.forEach(r => console.log(`${r.ok ? 'PASS' : 'FAIL'} ${r.name}${r.ok ? '' : ' — ' + r.err}`));
    if (failed.length) process.exitCode = 1;
  } else {
    window.__testResults = results;
    document.body.innerHTML = `<h1>${failed.length ? '❌' : '✅'} ${results.length - failed.length}/${results.length} pasan</h1>` +
      results.map(r => `<p style="color:${r.ok ? 'green' : 'crimson'}">${r.ok ? 'PASS' : 'FAIL'} ${C.escapeHtml(r.name)}${r.ok ? '' : ' — ' + C.escapeHtml(r.err)}</p>`).join('');
  }
})();
