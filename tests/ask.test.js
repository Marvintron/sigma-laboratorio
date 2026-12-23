// Behaviour tests for ask.js: phrases a person would really type → what must be answered. Loaded before core.test.js prints.
window.askTests = function (test, eq, ok) {
  const A = SigmaAsk, T = '2026-12-21';
  const S = () => ({
    settings: {}, qcControls: [{ id: 'q', analyte: 'Glucosa', level: 'N1', mean: 95, sd: 3 }], qcRuns: [{ id: 'r', controlId: 'q', date: T, value: 110 }],
    catalog: [
      { id: 'bh', name: 'Biometría Hemática Completa (BH)', price: 200, fasting: 'Sin ayuno', params: [{ key: 'hb', label: 'Hemoglobina', unit: 'g/dL', ref: '12 – 17', min: 12, max: 17, byS: { F: { min: 12, max: 15.5, ref: '12 – 15.5' }, M: { min: 13.5, max: 17.5, ref: '13.5 – 17.5' } } }] },
      { id: 'qs6', name: 'Química Sanguínea 6 Elementos (QS6)', price: 280, fasting: 'Ayuno 8 a 12 hrs', params: [] },
      { id: 'glucosa', name: 'Glucosa en Ayuno', price: 70, fasting: 'Ayuno 8 hrs', consumable: 'ty', params: [{ key: 'g', label: 'Glucosa', unit: 'mg/dL', ref: '70 – 99', min: 70, max: 99 }] }],
    inventory: [{ id: 'tl', name: 'Tubo Vacutainer Tapa Lila (EDTA)', stock: 4, min: 15, unit: 'pza', unitCost: 5 }, { id: 'ty', name: 'Tubo Vacutainer Tapa Amarilla (SST)', stock: 40, min: 15, unit: 'pza', unitCost: 6, expiry: '2027-01-05' }],
    movements: [], expenses: [{ id: 'e1', kind: 'monthly', category: 'Renta', amount: 300, from: '2026-01', dueDay: 24 }, { id: 'e2', kind: 'once', category: 'Luz', amount: 90, date: '2026-12-03' }],
    payments: [{ id: 'p1', orderId: 'A1', date: T, amount: 100, method: 'Efectivo' }, { id: 'p2', orderId: 'A3', date: '2026-11-10', amount: 280, method: 'Transferencia' }],
    orders: [
      { id: 'A1', date: T, patientName: 'María López Ruiz', phone: '2281112233', age: 40, sex: 'Femenino', tests: ['bh'], total: 200, status: 'Pendiente', payTracked: true, referral: 'Dr. Méndez', colonia: 'El Castillo' },
      { id: 'A2', date: '2026-12-20', patientName: 'Juan Pérez Soto', phone: '2284445566', age: 60, sex: 'Masculino', tests: ['glucosa', 'bh'], total: 270, status: 'Completada', referral: 'Dr. Méndez' },
      { id: 'A3', date: '2026-11-10', patientName: 'María López Ruiz', phone: '2281112233', age: 40, sex: 'Femenino', tests: ['qs6'], total: 280, status: 'Completada', payTracked: true },
      { id: 'A4', date: '2026-12-15', patientName: 'Rosa Cancelada', phone: '2280000000', tests: ['bh'], total: 999, status: 'Cancelada' }]
  });
  const manual = [{ id: 'corregir', title: 'Corregir, cancelar o eliminar una orden', blocks: ['Abra la orden y toque Cancelar orden.', 'Los tubos regresan al inventario.'] }, { id: 'respaldos', title: 'Respaldo: al cerrar el día', blocks: ['Toque Guardar Respaldo.'] }, { id: 'pin', title: 'PIN de seguridad', blocks: ['En Configuración escriba un PIN.'] }];
  const ask = (q, ctx) => A.answer(q, S(), { today: T, manual, ctx });
  const title = (q, re) => { const r = ask(q); ok(re.test(r.title), `"${q}" → ${r.intent}: ${r.title}`); return r; };

  test('ask: understands the ways people really phrase it', () => {
    const cases = {
      sales: ['¿Cuánto vendí este mes?', 'cuanto vendimos ayer', 'ventas de noviembre', 'como voy este mes', 'cómo nos fue la semana pasada', 'ingresos del año pasado', 'cuanto dinero hice hoy'],
      profit: ['¿Cuánto gané el mes pasado?', 'cual es mi ganancia', 'cuanto me quedó en noviembre', 'estoy ganando dinero?'],
      debt: ['¿Quién me debe?', 'quienes deben dinero', 'adeudos', 'que pacientes no han pagado', 'cuanto me deben', 'cuánto debe maría lópez'],
      pending: ['¿Qué resultados faltan?', 'ordenes pendientes', 'que me falta por entregar', 'cuantos resultados faltan de capturar'],
      buy: ['¿Qué tengo que comprar?', 'que hay que pedirle al proveedor', 'qué necesito surtir'],
      stock: ['cuantos tubos lila me quedan', '¿cuántos tubos tengo?', 'que insumos se están acabando', 'como esta el inventario', 'como esta el inventario?'.replace('como esta', 'ver')],
      expiry: ['¿Qué está por caducar?', 'que se vence este mes'], due: ['cuando se paga la renta', 'que pagos vencen de renta'],
      price: ['¿Cuánto cuesta la glucosa?', 'precio de la BH', 'cuanto cobro por la quimica sanguinea', 'biometria hematica'],
      fasting: ['¿La glucosa necesita ayuno?', 'preparación para la qs6'], range: ['rango normal de hemoglobina', 'valores normales de glucosa'],
      top: ['¿Qué estudios se piden más?', 'cual es el estudio mas vendido', 'que prueba hago menos'],
      doctors: ['que doctor me manda más pacientes', '¿Qué médicos envían más?'], zones: ['de que colonias vienen'], expenses: ['cuanto gasté este mes', 'cuánto pagué de luz'],
      collected: ['cuanto cobré hoy', 'cuanto hay en caja', 'cuanto entró en efectivo'], breakeven: ['cuanto me falta para cubrir los gastos', 'punto de equilibrio'],
      newpatients: ['cuantos pacientes nuevos tuve', 'nuevos pacientes en noviembre'], patients: ['cuantos pacientes vinieron ayer'], orders: ['cuantas ordenes hubo hoy', 'cuantas biometrias hice este mes'],
      history: ['cuando vino Juan Pérez', 'historial de maría lópez', 'Juan Pérez Soto'], reminders: ['a quien tengo que llamar', 'recordatorios'], qc: ['como estan los controles de calidad'.replace('como estan ', '')],
      forecast: ['cuantas ordenes voy a tener el proximo mes', 'que se espera el mes que viene'], changes: ['¿Qué cambió este mes?', 'bajaron las ordenes?'], badprice: ['que precios debo subir', 'en que estudio pierdo dinero'],
      homedraw: ['tomas a domicilio'], howto: ['¿Cómo cancelo una orden?', 'como hago un respaldo', 'donde pongo el pin', 'como cobro un adeudo de una orden'],
      medical: ['que significa glucosa alta', 'que tratamiento le doy', 'es grave la hemoglobina baja']
    };
    const bad = []; Object.keys(cases).forEach(k => cases[k].forEach(q => { const r = ask(q); if (r.intent !== k) bad.push(`"${q}" → ${r.intent}, not ${k}`); }));
    eq(bad, []);
  });
  test('ask: figures match the records and cancelled orders do not count', () => {
    title('cuanto vendí este mes', /^\$470 /); title('ventas de noviembre', /^\$280 /); title('cuanto vendi hoy', /^\$200 /); title('cuanto vendi ayer', /^\$270 /);
    title('cuanto me deben', /\$100/); title('cuánto debe maría lópez', /\$100/); title('cuanto debe juan perez', /No debe/);
    title('cuanto cobre hoy', /^\$100 /); title('cuanto cuesta la glucosa', /^\$70$/); title('cuantos tubos lila me quedan', /Quedan 4 /);
    eq(title('cuanto gaste este mes', /\$390/).list.length, 2); title('cuánto pagué de luz', /^\$90 de Luz/); title('cuantas biometrias hice este mes', /^2 veces/);
    title('cuantos pacientes nuevos tuve este mes', /^1 paciente nuevo$/); title('ganancia de noviembre', /Pérdida: −\$20/);
  });
  test('ask: a month not over is compared with the same days of the month before, but not with a half-recorded first month', () => {
    const old = S(); old.orders.push({ id: 'A0', date: '2026-09-15', patientName: 'Luis Vega', phone: '2287778899', tests: ['bh'], total: 200, status: 'Completada' });
    ok(A.answer('cuanto vendi este mes', old, { today: T, manual }).lines.some(l => /68% más que noviembre de 2026 al mismo día \(21\)/.test(l)));
    ok(!ask('cuanto vendi este mes').lines.some(l => /más que/.test(l)), 'the lab began on November 10');
  });
  test('ask: always says which period it used', () => ['cuanto vendi', 'estudios mas pedidos', 'cuanto gane', 'cuantos pacientes vinieron'].forEach(q => ok(/Periodo: diciembre de 2026/.test(ask(q).lines.join(' ')), q)));
  test('ask: periods', () => {
    const p = t => { const r = A.period(t, T); return r && [r.from, r.to]; };
    eq(p('semana pasada'), ['2026-12-14', '2026-12-20']); eq(p('esta semana'), [T, T]); eq(p('mes pasado'), ['2026-11-01', '2026-11-30']); eq(p('en febrero'), ['2026-02-01', '2026-02-28']);
    eq(p('ultimos 7 dias'), ['2026-12-15', T]); eq(p('ano pasado'), ['2025-01-01', '2025-12-31']); eq(p('marzo de 2025'), ['2025-03-01', '2025-03-31']); eq(A.period('en diciembre', '2027-01-10').from, '2026-12-01'); eq(p('hola'), null);
  });
  test('ask: follow-up questions keep the subject', () => {
    const a = ask('cuanto vendí este mes'), b = ask('¿y el mes pasado?', a.ctx); eq([b.intent, b.title], ['sales', '$280 vendidos']);
    const c = ask('y en febrero', b.ctx); eq([c.intent, c.title], ['sales', '$0 vendidos']);
    const d = ask('precio', {}); ok(/qué estudio/.test(d.title)); eq(ask('glucosa', d.ctx).title, '$70');
    const e = ask('cuantas biometrias hice este mes'); ok(/^0 veces: Bio/.test(ask('y en noviembre', e.ctx).title), ask('y en noviembre', e.ctx).title);
    const f = ask('necesita ayuno la glucosa'); eq(ask('y la bh?', f.ctx).intent, 'fasting');
  });
  test('ask: typing mistakes', () => { eq(ask('cuanto cuesta la glucoza').title, '$70'); eq(ask('ventas de novienbre').title, '$280 vendidos'); eq(ask('quien me deve').intent === 'debt' || ask('quien me deve').intent === null, true); eq(ask('historial de maria lopes').intent, 'history'); });
  test('ask: never answers what it did not understand', () => { ['asdf qwer', 'cual es la capital de francia', '', '???', 'cuentame un chiste'].forEach(q => { const r = ask(q); eq([q, r.intent], [q, null]); ok(r.suggest.length); }); });
  test('ask: does not interpret results', () => { const r = ask('que significa la glucosa alta'); ok(/médico/.test(r.title)); ok(!/diabet/i.test(JSON.stringify(r))); });
  test('ask: how-to questions come from the manual', () => { eq(ask('¿Cómo cancelo una orden?').go.manual, 'corregir'); eq(ask('como hago un respaldo').go.manual, 'respaldos'); eq(ask('como hago un pastel').intent, null); });
  test('ask: names a supply by its colour in any form', () => { ['cuantos tubos amarillos quedan', 'cuantos tubos de tapa amarilla hay'].forEach(q => eq(ask(q).title, 'Quedan 40 pza', q)); });
  test('ask: says when costs are missing, so profit is not oversold', () => { ok(/sin costo de reactivo/.test(ask('ganancia de noviembre').note)); ok(/OJO/.test(A.summaryForAI(S(), T))); const s = S(); s.catalog.forEach(c => { c.reagentCost = 10; }); ok(!/reactivo/.test(A.answer('ganancia de noviembre', s, { today: T }).note)); });
  test('ask: an empty lab gets answers, not errors', () => { const E = IkalCore.emptyState(); A.EXAMPLES.concat(['cuanto gane', 'que cambio', 'proximo mes', 'control de calidad', 'recordatorios', 'colonias', 'punto de equilibrio', 'que precios debo subir', 'historial de ana', 'caduca']).forEach(q => { const r = A.answer(q, E, { today: T, manual }); ok(r.title, q); ok(!/NaN|undefined|Infinity/.test(JSON.stringify(r)), q + JSON.stringify(r)); }); });
  test('summary for an outside AI has no patient, phone, folio or doctor', () => {
    const s = A.summaryForAI(S(), T); ok(/2026-12 \(sin terminar\) \| 2 \| \$470/.test(s), s); ['María', 'López', 'Juan', 'Pérez', 'Méndez', '228', 'A1', 'Castillo'].forEach(x => ok(!s.includes(x), x)); ok(/menos de 5/.test(s));
  });

  test('ask: appointments and late orders (internal target)', () => {
    const s = S(); s.appointments = [{ id: 'a', name: 'Ana', date: T, time: '08:00', status: 'cita', tests: [] }, { id: 'b', name: 'Beto', date: '2026-12-22', time: '09:00', status: 'cita', tests: [] }, { id: 'c', name: 'Cruz', date: T, status: 'espera', arrivedAt: T, tests: [] }];
    const q = x => A.answer(x, s, { today: T, manual: [] });
    eq([q('¿Qué citas tengo hoy?').title, q('citas de mañana').title], ['1 cita hoy', '1 cita mañana']); ok(q('¿Quién está en espera?').lines.some(l => /1 persona en espera/.test(l)));
    s.orders.push({ id: 'L1', date: '2026-12-15', patientName: 'Lalo Tarde', tests: ['bh'], total: 1, status: 'Pendiente', results: {} });
    const l = q('¿Qué órdenes van atrasadas?'); eq(l.intent, 'late'); ok(l.list.some(x => /Lalo Tarde/.test(x))); ok(!l.list.some(x => /María/.test(x)), 'today is not late');
    eq(q('¿Qué está pendiente?').intent, 'pending');
  });
  test('ask: companies in debts, quotes that came, temperature and services', () => {
    const s = S(); s.companies = [{ id: 'e', name: 'Escuela Luz' }]; s.orders.push({ id: 'E1', date: '2026-12-05', patientName: 'Zoe Alumna', billTo: 'e', total: 400, payTracked: true, tests: [] });
    s.quotes = [{ id: 'q', date: '2026-12-10', until: '2026-12-25', name: 'Eva', total: 90 }, { id: 'q2', date: '2026-12-11', until: '2026-12-26', total: 50 }]; s.orders.push({ id: 'Q1', quoteId: 'q', date: '2026-12-12', patientName: 'Eva Sol', total: 90, tests: [] });
    s.equipment = [{ id: 'r', name: 'Refri 1', temp: true, min: 2, max: 8, from: '2026-12-01', due: '2026-12-01' }]; s.logs = [];
    const q = x => A.answer(x, s, { today: T, manual: [] });
    const d = q('¿Cuánto me deben las empresas?'); eq(d.intent, 'debt'); ok(d.list.some(x => /Escuela Luz: \$400/.test(x)), d.list); ok(!d.list.some(x => /Zoe/.test(x)));
    ok(q('¿Quién me debe?').list.some(x => /Escuela Luz/.test(x)));
    const c = q('¿Cuántas cotizaciones vinieron?'); eq(c.intent, 'quotes'); ok(/1 de 2/.test(c.title), c.title);
    const t = q('¿Ya anoté la temperatura del refrigerador?'); eq(t.intent, 'log'); ok(t.list.some(x => /Refri 1/.test(x)), t.list); eq(q('¿Qué mantenimiento toca?').intent, 'log');
  });
  test('ask: how busy a day is and free times', () => {
    const s = S(); s.settings = Object.assign({}, s.settings, { closedDays: [0], agenda: { slot: 60, atOnce: 1, home: 60, open: '07:00', close: '11:00' } }); const C = window.IkalCore, t2 = C.plusDays(T, 1), wd = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
    let d = t2; while (C.closedDays(s.settings).includes(new Date(d + 'T12:00:00Z').getUTCDay())) d = C.plusDays(d, 1);
    s.appointments = [{ id: 'a', name: 'Ana', date: d, time: '08:00', status: 'cita' }]; const q = x => A.answer(x, s, { today: T, manual: [] }), name = wd[new Date(d + 'T12:00:00Z').getUTCDay()];
    const r = q(`¿Hay espacio el ${name}?`); eq(r.intent, 'busy'); ok(/3 horas? libres|3 horarios libres/.test(r.title), r.title); ok(r.lines.join(' ').includes('07:00, 09:00, 10:00'), r.lines);
    eq(q('¿Qué tan ocupado está el lunes?').intent, 'busy'); eq(q('¿Está lleno mañana?').intent, 'busy'); ok(/cerrado|no abre/i.test(q('¿Hay lugar el domingo?').title));
  });
};
