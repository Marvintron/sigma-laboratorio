/*
 * Zigma Laboratorios — assistant that answers questions in Spanish from the lab's own records.
 * Pure logic, no DOM, no network: nothing typed here leaves the device. It never invents a figure:
 * every number comes from core.js, the period used is always stated, and an unknown question gets "no entendí".
 * It reports results and ranges only; interpreting a result belongs to the patient's doctor.
 */
(function (root) {
  const C = typeof IkalCore !== 'undefined' ? IkalCore : require('./core.js');
  const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9ñ/.\s-]/g, ' ').replace(/[.-](?=\s|$)/g, ' ').replace(/\s+/g, ' ').trim();
  const words = s => norm(s).split(/[\s/]+/).filter(Boolean);
  const money = n => (n < 0 ? '−$' : '$') + String(Math.abs(Math.round(Number(n) || 0))).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const many = (n, one, plural) => `${n} ${n === 1 ? one : plural || one + 's'}`;
  const sum = (a, f) => a.reduce((t, x) => t + (Number(f(x)) || 0), 0);
  const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const addDays = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10);
  const monthEnd = m => { const [y, mo] = m.split('-').map(Number); return new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10); };
  const monthAdd = (m, n) => { const [y, mo] = m.split('-').map(Number); return new Date(Date.UTC(y, mo - 1 + n, 15)).toISOString().slice(0, 7); };
  const dayText = d => `${Number(d.slice(8, 10))} de ${MONTHS[Number(d.slice(5, 7)) - 1]}${''} de ${d.slice(0, 4)}`;
  const monthText = m => `${MONTHS[Number(m.slice(5, 7)) - 1]} de ${m.slice(0, 4)}`;

  /** Period named in the question, or null. {from, to, label, month?} — month is set when it is one calendar month. */
  function period(t, today) {
    const m = today.slice(0, 7), y = Number(today.slice(0, 4)), whole = (mm, label) => ({ from: mm + '-01', to: monthEnd(mm), label: label || monthText(mm), month: mm });
    let r;
    if (/\b(antier|anteayer)\b/.test(t)) { const d = addDays(today, -2); return { from: d, to: d, label: 'antier' }; }
    if (/\bayer\b/.test(t)) { const d = addDays(today, -1); return { from: d, to: d, label: 'ayer' }; }
    if (/\bhoy\b/.test(t)) return { from: today, to: today, label: 'hoy' };
    if ((r = t.match(/\bultim[oa]s? (\d{1,3}) (dia|semana|mes)/))) {
      const n = Number(r[1]) * ({ dia: 1, semana: 7, mes: 30 })[r[2]];
      return { from: addDays(today, 1 - n), to: today, label: `los últimos ${n} días` };
    }
    const monday = addDays(today, -((new Date(today + 'T12:00:00Z').getUTCDay() + 6) % 7));
    if (/semana (pasada|anterior)|ultima semana/.test(t)) return { from: addDays(monday, -7), to: addDays(monday, -1), label: 'la semana pasada (lunes a domingo)' };
    if (/\bsemana\b/.test(t) && !/proxima semana|semana que/.test(t)) return { from: monday, to: today, label: 'esta semana (desde el lunes)' };
    if (/mes (pasado|anterior)|ultimo mes/.test(t)) return whole(monthAdd(m, -1));
    for (let i = 0; i < 12; i++) {
      if (!new RegExp(`\\b(${MONTHS[i]}${i === 8 ? '|setiembre' : ''})\\b`).test(t)) continue;
      const yr = t.match(/\b(20\d\d)\b/), past = /ano pasado/.test(t), mm = String(i + 1).padStart(2, '0');
      return whole(`${yr ? yr[1] : past ? y - 1 : `${y}-${mm}` > m ? y - 1 : y}-${mm}`);
    }
    if (/\b(este|del|al|en el) mes\b(?! que)/.test(t)) return whole(m, `${monthText(m)}, hasta hoy`);
    if (/ano (pasado|anterior)/.test(t)) return { from: `${y - 1}-01-01`, to: `${y - 1}-12-31`, label: `todo ${y - 1}` };
    if ((r = t.match(/\b(20\d\d)\b/))) return { from: `${r[1]}-01-01`, to: `${r[1]}-12-31`, label: Number(r[1]) === y ? `${y}, hasta hoy` : `todo ${r[1]}` };
    if (/\b(este|del|al|en el) ano\b/.test(t)) return { from: `${y}-01-01`, to: today, label: `${y}, hasta hoy` };
    if (/\b(en total|historico|desde (el principio|siempre|que abri)|todo el tiempo)\b/.test(t)) return { from: '0000-00-00', to: today, label: 'todo el historial' };
    return null;
  }

  // ---------- what the question is about (first match wins) ----------
  const RULES = [
    ['howto', /\b(que (pasa|hago) si)\b/],
    ['medical', /\b(es grave|peligros\w*|que tratamiento|que medicamento|que medicina|que le (doy|receto|recomiendo)|que enfermedad|interpret\w+|diagnostic\w+)\b|(significa|quiere decir|por que).*\b(alt[oa]s?|baj[oa]s?|positiv\w*|elevad\w*|reactiv\w*)\b/],
    ['howto', /^(y )?(como (?!(voy|vamos|van?|cerr|me fue|nos fue|estuv|ando|andan|esta))|donde|en donde|puedo|se puede|para que (sirve|es)|que es |que hago|que pasa si|que significa)/],
    ['due', /(venc\w*|pagar|paga|toca).*\b(renta|luz|agua|gas|internet|recibos?|gastos?)\b|\b(recibos?|pagos?) (por|pendientes)/],
    ['badprice', /\b(pierdo|perdiendo|pierde|no (me )?convien\w*|(debo|deberia|conviene) subir|precios? (muy )?baj\w*|cobro de menos|cobrando (muy )?poco)\b/],
    ['quotes', /\bcotizaci?on\w*|\bcotiz(o|aron|amos|ado|adas?|ados)\b/],
    ['log', /\b(temperaturas?|refri\w*|congelador\w*|bitacoras?|mantenimientos?|calibraci\w+)\b/],
    ['reminders', /\b(recordatorios?|seguimientos?)\b|a quien\w* (le |les )?(debo |tengo que |toca |hay que )?(llam|escrib|record|avis)/],
    ['debt', /\b(debe|deben|debiendo|adeud\w*|deud\w+|por cobrar|fiad\w*|sin pagar)\b|no (me )?(ha|han|pag\w+)( pagado)?\b|falta\w* (de |por )?(pagar|cobrar)/],
    ['expiry', /\b(caduc\w*|vencer|vence\w?|vencid\w*|expira\w*)\b/],
    ['forecast', /\b(pronostic\w*|predic\w*|proyecc\w*|se esperan?|espero|voy a (tener|vender)|va a haber|habra|proxim[oa]s? (mes|semanas?|30 dias)|mes que (viene|entra))\b/],
    ['buy', /\b(comprar|compro|compras|surtir|resurt\w*|reabastec\w*|encargar|pedir(le)?|pedido al proveedor|proveedor)\b/],
    ['late', /\b(atrasad\w*|a tiempo|demor\w*|retras\w*|fuera de (la )?meta)\b|tard\w* (mas )?en (entregar|salir)/],
    ['busy', /\b(ocupad[oa]s?|disponib\w*|huecos?|hay (espacios?|lugar(es)?)|espacios? libres?|horas? libres?|horarios? libres?|llen[oa]|saturad[oa])\b/],
    ['appts', /\b(citas?|agendad[oa]s?|en espera|sala de espera)\b/],
    ['pending', /\b(pendientes?|atrasad\w*|sin resultados?)\b|por (entregar|capturar)|falta\w* (de |por )?(entregar|capturar|resultad)|resultados? .*falta/],
    ['fasting', /\b(ayun\w*|preparacion|prepararse|indicaciones)\b/],
    ['range', /\b(rangos?|valor(es)? (normal|de referencia)\w*|(lo )?normal de)\b/],
    ['qc', /\b(control(es)? de calidad|westgard|controles)\b/],
    ['homedraw', /\bdomicilios?\b/],
    ['zones', /\b(colonias?|zonas?)\b/],
    ['doctors', /\b(medicos?|doctor(es|as?)?|dra?|refier\w*|referid\w*|referentes?)\b/],
    ['breakeven', /\b(equilibrio|cubr\w+)\b|falta (para|vender)/],
    ['changes', /\b(subi[oó]|subiendo|bajaron|bajo|bajando|aument\w+|disminu\w+|creci\w*|creciendo|cambi\w+|compar\w+|tendencias?|mejor que|peor que)\b/],
    ['top', /\b(mas|menos) (se )?(pid\w*|pedid\w*|vend\w*|solicitad\w*|hago|hacemos|hecho\w*|popular\w*|frecuent\w*|comun\w*|deja\w*)\b|que (estudios?|pruebas?) .*\b(mas|menos)\b|\btop\b/],
    ['stock', /\b(stock|existencias?|inventario|insumos?|acab\w+|alcanza\w*)\b/],
    ['profit', /\b(ganancias?|gane|gano|ganamos|ganando|utilidad(es)?|margen|me queda\w*|me quedo|rentable)\b/],
    ['expenses', /\b(gast\w+|renta|luz|agua|gas|sueldos?|internet|impuestos?|publicidad|gasolina|pague|pagado|pagamos)\b/],
    ['collected', /\b(cobre|cobro|cobrado|cobramos|caja|efectivo|transferencias?|tarjetas?|entro|entraron)\b/],
    ['newpatients', /\b(pacientes?|personas?|gente|clientes?)\b.*\bnuev\w+|\bnuev\w+ (pacientes?|personas?|clientes?)/],
    ['history', /\b(ultima (vez|visita)|cuando (vino|fue|estuvo)|historial|visitas de|que se (hizo|ha hecho)|vino)\b/],
    ['price', /\b(cuesta\w*|precios?|vale\w*|a como)\b|cuanto (cobro|cobramos|es|sale)\b/],
    ['sales', /\b(vend\w+|ventas?|ingres\w+|factur\w+|ticket|dinero)\b|como (voy|vamos|van?|cerr\w+|ando|andan|estuv\w+|(me|nos) fue|esta\w* (las ventas|el (negocio|mes|laboratorio)))/],
    ['patients', /\b(pacientes?|personas?|gente|clientes?)\b/],
    ['orders', /\b(ordenes|orden|estudios?|pruebas?|analisis|cuant[oa]s)\b/]
  ];
  // One wrong, missing or swapped letter in a long word is corrected, but only toward a word the assistant knows.
  const VOCAB = 'ocupado disponible cotizaciones empresas temperatura mantenimiento vendido vendimos ventas ingresos ganancia ganancias ordenes estudios pacientes nuevos medicos doctores colonias gastos comprar inventario pendientes resultados recordatorios adeudos deben caduca caducan precio precios cuesta ayuno rango rangos calidad domicilio pasado semana ultimos ultima visita cobrado transferencia efectivo cuanto cuanta cuantos cuantas'.split(' ').concat(MONTHS);
  function near(a, b) {
    if (a === b) return true; if (Math.abs(a.length - b.length) > 1) return false;
    let i = 0; while (i < a.length && a[i] === b[i]) i++;
    const A = a.slice(i), B = b.slice(i);
    return A.slice(1) === B.slice(1) || A.slice(1) === B || A === B.slice(1) || (A.length > 1 && A[0] === B[1] && A[1] === B[0] && A.slice(2) === B.slice(2));
  }
  const STOP = new Set('de la el los las un una unos y e o en con para por que cual cuales cuanto cuanta cuantos cuantas como donde es son se me mi mis su sus le les lo al del a no si hay fue ha han he tengo tiene este esta mes ano hoy ayer dia dias semana pasado paciente pacientes estudio estudios prueba examen perfil precio cuesta rango normal valor ayuno necesita total ultima ultimo vez visita vino cuando resultados historial debe deben quien quiero ver dame dime hice hizo hicimos hicieron cobro doctor doctora dr dra nuevo nueva'.split(' '));
  // Same root for junto/juntar, precio/precios, amarilla/amarillos.
  const stem = w => { const r = w.replace(/(aciones|acion|ando|iendo|ados?|adas?|amos|ar|er|ir|os|as|es|[aoes])$/, ''); return r.length > 2 ? r : w; };
  const keyWords = t => words(t).filter(w => !STOP.has(w) && w.length > 1);

  function findStudies(t, catalog) {
    const q = keyWords(t), scored = (catalog || []).filter(s => !s.archived).map(s => {
      const w = words(s.name).filter(x => !STOP.has(x) && x.length > 1), alias = (norm(s.name.replace(/[()]/g, ' | ')).match(/\b[a-z]*\d+[a-z]*\b/g) || []).concat((s.name.match(/\(([A-Za-z0-9]{2,6})\)/) || []).slice(1).map(norm), norm(s.id));
      const hit = q.filter(x => w.some(y => y === x || (x.length > 4 && (near(x, y) || y.startsWith(x) || (y.length > 4 && x.startsWith(y))))));
      const exact = q.some(x => alias.includes(x));
      return { s, score: (exact ? 3 : 0) + hit.length + hit.length / (w.length + 1) - (/^pkg_/.test(s.id) ? 0.6 : 0), hits: hit.length };
    }).filter(x => x.score >= 1).sort((a, b) => b.score - a.score);
    const best = scored.length ? scored[0].score : 0;
    return scored.filter(x => x.score >= best - 0.001 || (best < 2 && x.score >= 1)).map(x => x.s);
  }
  function findItem(t, inventory) {
    const q = keyWords(t), r = (inventory || []).map(i => ({ i, n: q.filter(x => words(i.name).some(y => x === y || (x.length > 3 && stem(x) === stem(y)) || (x.length > 4 && near(x, y)))).length })).filter(x => x.n).sort((a, b) => b.n - a.n);
    return r.filter(x => x.n === r[0].n).map(x => x.i);
  }
  function findPatients(t, orders) {
    const q = keyWords(t), phone = (t.replace(/[\s-]/g, '').match(/\d{10}/) || [])[0];
    const pts = C.groupPatients(orders);
    if (phone) return pts.filter(p => p.phone === phone);
    const r = pts.map(p => { const w = words(p.name); return { p, n: q.filter(x => w.some(y => y === x || (x.length > 4 && near(x, y)))).length }; }).filter(x => x.n).sort((a, b) => b.n - a.n);
    return r.filter(x => x.n === r[0].n).map(x => x.p);
  }

  /** Manual search. sections: [{id, title, blocks:[text]}] → best section with its most relevant paragraphs, or null. */
  function searchManual(t, sections) {
    q = Array.from(new Set(words(t).filter(w => w === 'precio' || w === 'estudio' || w === 'paciente' || w === 'resultados' || (!STOP.has(w) && w.length > 1 && !/^(hago|hacer|hace|puedo|puede|pongo|poner|sirve|usar|uso|app|pasa|veo|ver|donde|como|otro|otra|algun|alguna)$/.test(w))).map(stem)));
    if (!q.length || !sections || !sections.length) return null;
    const S = sections.map(s => ({ s, title: new Set(words(s.title).map(stem)), blocks: s.blocks.map(b => ({ b, w: new Set(words(b).map(stem)) })) }));
    const df = w => S.filter(x => x.title.has(w) || x.blocks.some(b => b.w.has(w))).length, idf = {}; q.forEach(w => { const d = df(w); idf[w] = d ? Math.log(1 + S.length / d) : 0; });
    const r = S.map(x => {
      const bl = x.blocks.map(b => ({ b: b.b, v: sum(q.filter(w => b.w.has(w)), w => idf[w]) })).sort((a, b) => b.v - a.v);
      const found = q.filter(w => x.title.has(w) || x.blocks.some(b => b.w.has(w)));
      return { x, bl, found, v: sum(q.filter(w => x.title.has(w)), w => idf[w] * 3) + sum(found, w => idf[w]) + (bl[0] ? bl[0].v : 0) };
    }).sort((a, b) => b.v - a.v)[0];
    if (!r || !r.v || r.found.length < Math.max(1, Math.ceil(q.length * 0.5))) return null;
    const top = r.bl.filter(b => b.v > 0).slice(0, 3).map(b => b.b);
    return { id: r.x.s.id, title: r.x.s.title, blocks: top.length ? top : r.x.s.blocks.slice(0, 2) };
  }

  // Studies ordered in this period whose reagent cost was never typed: their "cost" is only the tube, so profit looks too high.
  const noCost = (list, cat, inv) => { const used = new Set(); list.forEach(o => (o.tests || []).forEach(id => used.add(id))); return cat.filter(c => used.has(c.id) && C.noReagentCost(c, inv)).length; };
  const noCostText = n => n ? `${many(n, 'estudio')} sin costo de reactivo en el catálogo: la ganancia real es menor.` : '';

  const EXAMPLES = ['¿Cuánto vendí este mes?', '¿Quién me debe?', '¿Qué tengo que comprar?', '¿Qué resultados faltan?', '¿Cuánto gané el mes pasado?', '¿Qué estudios se piden más?', '¿Cómo cancelo una orden?'];

  /**
   * Answer one question. opts: {today, manual, ctx}. ctx is the `ctx` of the previous answer, so "¿y el mes pasado?" works.
   * → {intent, title, lines[], list[], note, go:{tab,label} | {patient,label} | {manual,label}, suggest[], ctx}. Plain text: escape it before showing.
   */
  function answer(question, state, opts) {
    const o = opts || {}, today = o.today, prev = o.ctx || {}, m = today.slice(0, 7), inv = state.inventory || [], cat = state.catalog || [];
    const live = (state.orders || []).filter(x => !C.isCancelled(x)), paid = C.paidByOrder(state.payments);
    const known = new Set(VOCAB); // names and studies are matched later, with their own tolerance
    let t = norm(question).split(' ').map(w => { if (w.length < 5 || known.has(w)) return w; const n = VOCAB.filter(v => v.length > 4 && near(w, v)); return n.length === 1 && !RULES.some(r => r[1].test(w)) ? n[0] : w; }).join(' ');
    const said = period(t, today), rule = RULES.find(r => r[1].test(t)); let intent = rule ? rule[0] : null;
    let studies = findStudies(t, cat);
    // "¿y el mes pasado?", "¿y de glucosa?": same question as before, new detail. Also the reply to "¿De qué estudio?".
    const follow = prev.intent && (!intent || (/^(y|e|pero)\b/.test(t) && ['orders', 'patients'].includes(intent)));
    if (follow && (said || studies.length || findPatients(t, live).length)) { intent = prev.intent; if (!keyWords(t.replace(/\b(20\d\d|\d+)\b/g, '')).filter(w => !MONTHS.includes(w)).length) { t = `${prev.about || ''} ${t}`; studies = findStudies(t, cat); } }
    const per = said || (follow && prev.period) || null, P = def => per || def;
    const thisMonth = { from: m + '-01', to: today, label: `${monthText(m)}, hasta hoy`, month: m };
    const inP = (list, p) => list.filter(x => (x.date || '').slice(0, 10) >= p.from && (x.date || '').slice(0, 10) <= p.to);
    const out = r => Object.assign({ intent, title: '', lines: [], list: [], note: '', suggest: [], ctx: { intent, period: said || (follow ? prev.period : null), about: keyWords(t).filter(w => !MONTHS.includes(w) && !/^\d+$/.test(w)).join(' ') } }, r);
    const ask = what => out({ title: what, lines: ['Escriba solo el nombre y le contesto.'] });
    const name = id => (cat.find(c => c.id === id) || {}).name || id;
    // Compare with the same number of days of the month before, so a month that is not over is not called "low".
    const versus = (p, f) => {
      if (!p.month) return ''; const pm = monthAdd(p.month, -1), start = C.firstFullMonth(live); if (!start || pm < start) return ''; // half-recorded first month: nothing fair to compare with
      const cut = p.month === m ? Math.min(Number(today.slice(8, 10)), Number(monthEnd(pm).slice(8, 10))) : 31;
      const before = f({ from: pm + '-01', to: `${pm}-${String(cut).padStart(2, '0')}` }), now = f(p); if (!before) return '';
      const d = Math.round((now - before) / before * 100);
      return `${d === 0 ? 'Igual que' : d > 0 ? `${d}% más que` : `${-d}% menos que`} ${monthText(pm)}${p.month === m ? ` al mismo día (${cut})` : ''}.`;
    };
    const intents = {
      medical: () => out({ title: 'Eso lo decide el médico', lines: ['La app reporta el resultado y su rango de referencia. No interpreta resultados ni sugiere tratamientos.', 'Puedo decirle el rango, por ejemplo: "¿Cuál es el rango normal de glucosa?"'] }),
      sales() {
        const p = P(thisMonth), f = q => sum(inP(live, q), x => x.total), l = inP(live, p), v = f(p);
        return out({ title: `${money(v)} vendidos`, lines: [`Periodo: ${p.label}.`, `${many(l.length, 'orden', 'órdenes')}${l.length ? `, en promedio ${money(v / l.length)} cada una` : ''}.`, versus(p, f)], note: 'Es lo vendido, no lo cobrado. No cuenta órdenes canceladas.', go: { tab: 'dashboard', label: 'Ver Resumen' }, suggest: ['¿Y el mes pasado?', '¿Cuánto gané?', '¿Quién me debe?'] });
      },
      collected() {
        const p = P({ from: today, to: today, label: 'hoy' }), l = inP(state.payments || [], p), by = {}; l.forEach(x => { by[x.method || 'Otro'] = (by[x.method || 'Otro'] || 0) + (Number(x.amount) || 0); });
        return out({ title: `${money(sum(l, x => x.amount))} cobrados`, lines: [`Periodo: ${p.label}. ${many(l.length, 'pago')}.`], list: Object.entries(by).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}: ${money(v)}`), go: { tab: 'cash', label: 'Ver Caja' }, suggest: ['¿Quién me debe?', '¿Y este mes?'] });
      },
      profit() {
        const p = P(thisMonth), l = inP(live, p), months = []; let x = p.from < '2000' ? (live.reduce((a, q) => (q.date && q.date < a ? q.date : a), today)).slice(0, 7) : p.from.slice(0, 7);
        while (x <= p.to.slice(0, 7) && x <= m && months.length < 240) { months.push(x); x = monthAdd(x, 1); }
        const byId = new Map(cat.map(c => [c.id, c])), rev = sum(l, q => q.total), cost = sum(l, q => sum(q.tests || [], id => byId.has(id) ? C.studyCost(byId.get(id), inv) : 0));
        const full = p.month || p.from.slice(8) === '01' || p.from < '2000', exp = full ? sum(months, q => C.expensesForMonth(state.expenses, q).total) : 0;
        if (!full) return out({ title: `${money(rev - cost)} antes de gastos del local`, lines: [`Periodo: ${p.label}.`, `Vendido ${money(rev)} − insumos ${money(cost)}.`], note: `La renta y otros gastos son por mes: pregunte por un mes completo para restarlos. ${noCostText(noCost(l, cat, inv))}`.trim(), go: { tab: 'expenses', label: 'Ver Gastos' }, suggest: ['¿Cuánto gané este mes?'] });
        return out({ title: `${rev - cost - exp < 0 ? 'Pérdida' : 'Ganancia'}: ${money(rev - cost - exp)}`, lines: [`Periodo: ${p.label}.`, `Vendido ${money(rev)} − insumos ${money(cost)} − gastos del local ${money(exp)}.`, p.month === m && exp ? 'El mes no ha terminado: ya resta los gastos del mes completo.' : ''], note: [exp ? '' : 'No hay gastos registrados en ese periodo (renta, luz…): la ganancia real es menor.', noCostText(noCost(l, cat, inv))].filter(Boolean).join(' '), go: { tab: 'expenses', label: 'Ver Gastos' }, suggest: ['¿Y el mes pasado?', '¿Cuánto me falta para cubrir gastos?'] });
      },
      expenses() {
        const p = P(thisMonth), one = ['renta', 'luz', 'agua', 'gasolina', 'gas', 'sueldo', 'internet', 'impuesto', 'publicidad', 'mantenimiento', 'limpieza'].find(w => new RegExp(`\\b${w}${w === 'gas' ? '\\b' : ''}`).test(t)), tot = {}; let x = p.from.slice(0, 7), n = 0;
        while (x <= p.to.slice(0, 7) && x <= m && n++ < 240) { C.expensesForMonth(state.expenses, x).byCategory.forEach(c => { tot[c.category] = (tot[c.category] || 0) + c.amount; }); x = monthAdd(x, 1); }
        const rows = Object.entries(tot).filter(([k]) => !one || new RegExp(`\\b${one}${one === 'gas' ? '\\b' : ''}`).test(norm(k))).sort((a, b) => b[1] - a[1]), partial = !p.month && p.from.slice(8) !== '01';
        return out({ title: `${money(sum(rows, r => r[1]))} de ${one ? (rows[0] ? rows[0][0] : one) : 'gastos'}`, lines: [`Periodo: ${partial ? 'meses completos que toca ' : ''}${p.label}.`], list: one ? [] : rows.slice(0, 8).map(([k, v]) => `${k}: ${money(v)}`), note: one === 'luz' ? 'Los recibos bimestrales cuentan la mitad en cada mes.' : '', go: { tab: 'expenses', label: 'Ver Gastos' }, suggest: ['¿Cuánto gané este mes?', '¿Qué pagos vencen?'] });
      },
      due() {
        const l = C.expensesDue(state.expenses, today, 15);
        return out({ title: l.length ? `${many(l.length, 'pago')} por hacer` : 'Ningún pago por vencer', lines: l.length ? [] : ['En los próximos 15 días, según los gastos con día de pago.'], list: l.map(e => `${e.category}: ${money(e.amount)}, ${e.days < 0 ? `venció hace ${many(-e.days, 'día')}` : e.days === 0 ? 'vence hoy' : `en ${many(e.days, 'día')}`}`), go: { tab: 'expenses', label: 'Ver Gastos' } });
      },
      breakeven() {
        const r = C.monthlyReport(state.orders, state.payments, cat, inv, m), e = C.expensesForMonth(state.expenses, m), b = C.breakEven(r, e.total);
        if (!e.total) return out({ title: 'Faltan los gastos del local', lines: ['Registre renta, luz y sueldos para saber cuánto necesita vender.'], go: { tab: 'expenses', label: 'Agregar gastos' } });
        if (b.breakEvenRevenue == null) return out({ title: 'Todavía no se puede calcular', lines: ['Este mes no hay ventas con ganancia.'] });
        return out({ title: b.covered ? 'Los gastos del mes ya están cubiertos' : `Faltan ${money(b.breakEvenRevenue - r.revenue)} por vender`, lines: [`Para cubrir ${money(e.total)} de gastos necesita vender ${money(b.breakEvenRevenue)} (unas ${b.breakEvenOrders} órdenes).`, `Lleva ${money(r.revenue)} en ${many(r.orders, 'orden', 'órdenes')}.`], go: { tab: 'expenses', label: 'Ver Gastos' } });
      },
      orders() {
        const p = P(thisMonth), one = studies.length && studies.length <= 3 ? studies : null;
        if (one) { const ids = one.map(s => s.id), n = q => sum(inP(live, q), x => (x.tests || []).filter(id => ids.includes(id)).length); return out({ title: `${many(n(p), 'vez', 'veces')}: ${one.map(s => s.name).join(', ')}`, lines: [`Periodo: ${p.label}.`, versus(p, n)], note: 'No cuenta los que van dentro de un paquete.', suggest: ['¿Y el mes pasado?'] }); }
        const l = inP(live, p), n = q => inP(live, q).length;
        return out({ title: `${many(l.length, 'orden', 'órdenes')}, ${many(sum(l, x => (x.tests || []).length), 'estudio')}`, lines: [`Periodo: ${p.label}.`, versus(p, n)], go: { tab: 'results', label: 'Ver órdenes' }, suggest: ['¿Y el mes pasado?', '¿Qué estudios se piden más?'] });
      },
      patients() {
        const p = P(thisMonth), l = inP(live, p), all = new Set(live.map(C.patientKey)).size;
        return out({ title: `${many(new Set(l.map(C.patientKey)).size, 'paciente')}`, lines: [`Periodo: ${p.label}.`, `En todo el historial: ${all}.`], go: { tab: 'patients', label: 'Ver Pacientes' }, suggest: ['¿Cuántos pacientes nuevos este mes?'] });
      },
      newpatients() {
        const p = P(thisMonth), first = new Map(); live.forEach(x => { const k = C.patientKey(x); if (!first.has(k) || x.date < first.get(k)) first.set(k, x.date); });
        const n = [...first.values()].filter(d => d >= p.from && d <= p.to).length, tot = new Set(inP(live, p).map(C.patientKey)).size;
        return out({ title: `${many(n, 'paciente nuevo', 'pacientes nuevos')}`, lines: [`Periodo: ${p.label}.`, `De ${many(tot, 'paciente')} en total; los demás ya habían venido.`], go: { tab: 'patients', label: 'Ver Pacientes' } });
      },
      debt() {
        const who = findPatients(t, live), owe = live.map(x => ({ x, b: C.balanceOf(x, state.payments, paid) })).filter(r => r.b > 0);
        if (who.length && who.length <= 5) { const ks = new Set(who.map(q => q.key)), l = owe.filter(r => ks.has(C.patientKey(r.x))); return out({ title: l.length ? `${money(sum(l, r => r.b))} por cobrar` : 'No debe nada', lines: [who.map(q => q.name).join(', ')], list: l.map(r => `${r.x.patientName}, ${r.x.id} (${r.x.date}): ${money(r.b)}`), go: who.length === 1 ? { patient: who[0].key, label: 'Ver paciente' } : { tab: 'cash', label: 'Ver Caja' } }); }
        const firms = C.companyDebts(live, state.payments, state.companies), fl = firms.slice(0, 8).map(f => `${f.name}: ${money(f.balance)}`);
        if (/\b(empresas?|escuelas?|convenios?|companias?)\b/.test(t) || firms.some(f => keyWords(f.name).some(w => keyWords(t).includes(w)))) return out({ title: firms.length ? `Las empresas le deben ${money(sum(firms, f => f.balance))}` : 'Ninguna empresa le debe', list: fl, go: { tab: 'companies', label: 'Ver Empresas' } });
        const by = new Map(); owe.forEach(r => { const k = C.patientKey(r.x), e = by.get(k) || { name: r.x.patientName, b: 0, d: r.x.date }; e.b += r.b; if (r.x.date < e.d) e.d = r.x.date; by.set(k, e); });
        const l = [...by.values()].sort((a, b) => b.b - a.b);
        return out({ title: l.length || firms.length ? `Le deben ${money(sum(l, r => r.b) + sum(firms, f => f.balance))}` : 'Nadie le debe', lines: [l.length ? `${many(l.length, 'paciente')} con adeudo${l.length > 8 ? '. Los 8 más altos:' : ':'}` : '', firms.length ? `Las empresas deben ${money(sum(firms, f => f.balance))} de ese total.` : ''].filter(Boolean), list: l.slice(0, 8).map(r => `${r.name}: ${money(r.b)}, desde el ${dayText(r.d)}`).concat(fl), go: { tab: 'cash', label: 'Ver Caja' } });
      },
      quotes() {
        const p = P(thisMonth), q = C.quoteStats(state.quotes, live, p.from, p.to, today);
        return out({ title: q.total ? `${q.came} de ${q.total} vinieron` : 'Sin cotizaciones', lines: [`Cotizaciones hechas en este periodo: ${p.label}.`].concat(q.total ? [`Siguen abiertas: ${q.open}. Vencidas o que dijeron que no: ${q.lost}.`, `Vendido a quienes vinieron: ${money(q.sold)}.`] : []), go: { tab: 'quotes', label: 'Ver Cotizaciones' } });
      },
      log() {
        const d = C.logDue(state.equipment, state.logs, today, C.closedDays(state.settings)), n = (state.equipment || []).filter(e => !e.off).length, te = d.filter(x => x.kind === 'temp').length;
        return out({ title: !n ? 'Todavía no hay equipos en la bitácora' : d.length ? `${many(d.length, 'cosa')} por hacer` : 'La bitácora está al día', lines: n ? [te ? `Falta anotar ${many(te, 'temperatura')} de hoy.` : 'No falta ninguna temperatura de hoy.'] : [], list: d.map(x => x.kind === 'temp' ? `${x.name}: temperatura de hoy` : `${x.name}: servicio ${x.days < 0 ? 'vencido desde' : 'para'} el ${dayText(x.date)}`), go: { tab: 'log', label: 'Ver Temperatura y equipos' } });
      },
      late() {
        const S = state.settings, l = live.filter(x => C.isLate(x, cat, S, today)).sort((a, b) => (a.date || '').localeCompare(b.date || '')), p = P(thisMonth), d = C.deliveryStats(live, cat, S, p.from, p.to), worst = d.studies.filter(s => s.late)[0];
        return out({ title: l.length ? `${many(l.length, 'orden pasó', 'órdenes pasaron')} de la meta de entrega` : 'Ninguna orden pasa de la meta', lines: [d.pct == null ? '' : `Periodo: ${p.label}. ${d.onTime} de ${d.done} entregadas a tiempo (${d.pct}%).`, worst ? `El estudio que más se retrasa: ${worst.name} (${worst.late} de ${worst.count}).` : '', d.reasons.length ? `Motivo más común: ${d.reasons[0][0]}.` : ''], list: l.slice(0, 8).map(x => `${x.patientName}, ${x.id}: era para el ${dayText(C.dueDate(x, cat, S))}`), note: 'Es una meta interna. El paciente no la ve.', go: { tab: 'results', label: 'Ver órdenes' } });
      },
      busy() {
        const W = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'], w = W.findIndex(d => t.split(' ').includes(d)), now = new Date(today + 'T12:00:00Z').getUTCDay();
        const d = /pasado manana/.test(t) ? addDays(today, 2) : /\bmanana\b/.test(t) ? addDays(today, 1) : w >= 0 ? addDays(today, (w - now + 7) % 7) : today, S = state.settings, L = C.dayLoad(state.appointments, S, d), go = { tab: 'agenda', label: 'Ver Citas y espera' };
        if (!L.open || L.blocked) return out({ title: `El ${dayText(d)} no abre`, lines: L.blocked ? [`Bloqueado: ${L.blocks.map(b => b.name).join(', ')}.`] : [], go });
        const f = C.freeTimes(state.appointments, S, d, { after: d === today ? o.now || '' : '' });
        return out({ title: f.length ? `${many(f.length, 'horario libre', 'horarios libres')}` : 'Sin horarios libres', lines: [`${dayText(d)}: ${many(L.count, 'cita')}, ${L.pct}% ocupado.`, f.length ? `Libres: ${f.slice(0, 8).join(', ')}${f.length > 8 ? '…' : ''}.` : ''].filter(Boolean), go });
      },
      appts() {
        const tomorrow = /manana/.test(t), g = C.agenda(state.appointments, tomorrow ? addDays(today, 1) : today), rem = C.toRemind(state.appointments, today, C.closedDays(state.settings)).length;
        return out({ title: `${many(g.appts.length, 'cita')} ${tomorrow ? 'mañana' : 'hoy'}`, lines: [!tomorrow && g.waiting.length ? `${many(g.waiting.length, 'persona')} en espera.` : '', rem ? `Faltan ${many(rem, 'recordatorio')} por enviar hoy.` : ''], list: g.appts.slice(0, 8).map(a => `${a.time || 'Sin hora'}: ${a.name}`), go: { tab: 'agenda', label: 'Ver Citas y espera' } });
      },
      pending() {
        const l = live.filter(x => x.status === 'Pendiente').sort((a, b) => (a.date || '').localeCompare(b.date || ''));
        return out({ title: l.length ? `${many(l.length, 'orden pendiente', 'órdenes pendientes')} de resultado` : 'Todo está entregado', lines: l.length > 8 ? ['Las 8 más antiguas:'] : [], list: l.slice(0, 8).map(x => `${x.patientName}, ${x.id}: ${dayText(x.date)}`), go: { tab: 'results', label: 'Ver órdenes' } });
      },
      buy() {
        const rows = inv.map(i => { const f = C.predictItem(state.movements, i.id, { today, horizon: 30, leadDays: i.leadDays == null ? 3 : i.leadDays, bufferPct: null, stock: i.stock, expiry: i.expiry, expectedMonthly: i.expectedMonthly }); const n = f.toBuy === null ? (i.stock <= i.min ? Math.max(0, 2 * i.min - i.stock) : 0) : f.toBuy; return { i, f, n, b: C.buyPlan(i, n) }; }).filter(r => r.n > 0).sort((a, b) => (a.f.orderBy || '0').localeCompare(b.f.orderBy || '0'));
        return out({ title: rows.length ? `Comprar ${many(rows.length, 'insumo')}: ${money(sum(rows, r => r.b.cost))}` : 'No necesita comprar nada', lines: ['Para los próximos 30 días.'], list: rows.map(r => `${r.i.name}: ${r.b.packs ? `${many(r.b.packs, 'caja')} de ${r.i.packSize} pruebas` : `${r.n} ${r.i.unit || ''}`} (hay ${r.i.stock})${r.f.orderBy ? (r.f.orderBy <= today ? ', pedir hoy' : `, pedir antes del ${dayText(r.f.orderBy)}`) : ''}`), note: rows.length ? 'Es un cálculo con su consumo: revíselo antes de pedir.' : '', go: { tab: 'inventory', label: 'Ver Inventario' } });
      },
      stock() {
        const it = findItem(t, inv), low = inv.filter(i => i.stock <= i.min);
        if (it.length && it.length <= 6) return out({ title: it.length === 1 ? `Quedan ${it[0].stock} ${it[0].unit || ''}` : 'Existencias', lines: it.length === 1 ? [`${it[0].name}. Mínimo: ${it[0].min}.`] : [], list: it.length === 1 ? [] : it.map(i => `${i.name}: ${i.stock} ${i.unit || ''}${i.stock <= i.min ? ' (bajo)' : ''}`), go: { tab: 'inventory', label: 'Ver Inventario' }, suggest: ['¿Qué tengo que comprar?'] });
        return out({ title: low.length ? `${many(low.length, 'insumo')} en su mínimo o menos` : 'Ningún insumo está bajo', list: low.map(i => `${i.name}: ${i.stock} (mínimo ${i.min})`), go: { tab: 'inventory', label: 'Ver Inventario' }, suggest: ['¿Qué tengo que comprar?'] });
      },
      expiry() {
        const l = inv.filter(i => i.expiry && i.stock > 0 && i.expiry <= addDays(today, 60)).sort((a, b) => a.expiry.localeCompare(b.expiry)), none = inv.filter(i => !i.expiry).length;
        return out({ title: l.length ? `${many(l.length, 'insumo')} por caducar` : 'Nada caduca en 60 días', list: l.map(i => `${i.name}: ${i.expiry < today ? 'caducó' : 'caduca'} el ${dayText(i.expiry)} (hay ${i.stock})`), note: none ? `${many(none, 'insumo')} sin fecha de caducidad registrada.` : '', go: { tab: 'inventory', label: 'Ver Inventario' } });
      },
      price() {
        if (!studies.length) return ask('¿Precio de qué estudio?');
        return out({ title: studies.length === 1 ? `${money(studies[0].price)}` : 'Precios', lines: studies.length === 1 ? [studies[0].name, studies[0].fasting ? `Preparación: ${studies[0].fasting}.` : ''] : [], list: studies.length === 1 ? [] : studies.slice(0, 8).map(s => `${s.name}: ${money(s.price)}`), go: { tab: 'catalog', label: 'Ver Catálogo' } });
      },
      fasting() {
        if (!studies.length) return ask('¿Preparación de qué estudio?');
        return out({ title: 'Preparación', list: studies.slice(0, 8).map(s => `${s.name}: ${s.fasting || 'sin indicación registrada'}`), go: { tab: 'catalog', label: 'Ver Catálogo' } });
      },
      range() {
        const q = keyWords(t), hit = new Map(); cat.forEach(s => (s.params || []).forEach(p => { const w = words(p.label); if (q.some(x => w.some(y => y === x || (x.length > 4 && near(x, y)))) && !hit.has(norm(p.label))) hit.set(norm(p.label), p); }));
        const ps = hit.size ? [...hit.values()] : studies.length === 1 ? (studies[0].params || []) : [];
        if (!ps.length) return ask('¿Rango de qué estudio?');
        const show = p => { const f = C.rangeFor(p, 'Femenino').ref, h = C.rangeFor(p, 'Masculino').ref, u = p.unit ? ' ' + p.unit : ''; return `${p.label}: ${f === h ? (h || p.ref || 'sin rango') + u : `mujeres ${f}${u}, hombres ${h}${u}`}`; };
        return out({ title: 'Rango de referencia', list: ps.slice(0, 10).map(show), note: 'Es el rango guardado en su catálogo.', go: { tab: 'catalog', label: 'Ver Catálogo' } });
      },
      badprice() {
        const oh = C.overheadPerStudy(state.orders, state.expenses, m), rows = C.priceCheck(cat, inv, oh.perStudy || 0).filter(r => r.status !== 'ok' && r.price > 0);
        if (!oh.expenses) return out({ title: rows.length ? `${many(rows.length, 'estudio')} por debajo de su costo` : 'Ningún precio está por debajo de sus insumos', list: rows.slice(0, 8).map(r => `${r.name}: cobra ${money(r.price)}, insumos ${money(r.material)}`), note: 'Falta registrar renta y otros gastos para comparar el costo completo.', go: { tab: 'catalog', label: 'Ver Catálogo' } });
        const v = C.priceVolume(C.priceCheck(cat, inv, oh.perStudy), oh);
        if (v.problem === 'volume') return out({ title: 'El problema no son los precios: faltan estudios', lines: [`Hace unos ${v.perMonth} estudios al mes${v.neededPerMonth ? ` y necesita unos ${v.neededPerMonth} para cubrir los gastos` : ''}.`], go: { tab: 'expenses', label: 'Ver Gastos' } });
        return out({ title: rows.length ? `${many(rows.length, 'estudio')} con precio bajo` : 'Todos los precios cubren su costo', lines: rows.length ? [`Cuenta insumos más ${money(oh.perStudy)} de gastos del local por estudio.`] : [], list: rows.slice(0, 8).map(r => `${r.name}: cobra ${money(r.price)}, sugerido ${money(r.suggested)}`), go: { tab: 'catalog', label: 'Ver Catálogo' } });
      },
      top() {
        const p = P(thisMonth), by = {}, least = /\bmenos\b/.test(t), byMoney = /vend|deja|dinero|ingres/.test(t) && !/vendid/.test(t); inP(live, p).forEach(x => (x.tests || []).forEach(id => { const r = by[id] = by[id] || { id, n: 0, v: 0 }; r.n++; r.v += Number((cat.find(c => c.id === id) || {}).price) || 0; }));
        const l = Object.values(by).sort((a, b) => (byMoney ? b.v - a.v : b.n - a.n) * (least ? -1 : 1));
        return out({ title: l.length ? `${least ? 'Menos pedido' : 'Más pedido'}: ${name(l[0].id)}` : 'Sin órdenes en ese periodo', lines: [`Periodo: ${p.label}.`], list: l.slice(0, 7).map(r => `${name(r.id)}: ${many(r.n, 'vez', 'veces')}, ${money(r.v)} a precio de lista`), go: { tab: 'dashboard', label: 'Ver Tendencias' }, suggest: ['¿Y el mes pasado?', '¿Qué cambió este mes?'] });
      },
      doctors() {
        const p = P(thisMonth), by = {}; inP(live, p).forEach(x => { const k = x.referral || 'Sin especificar', r = by[k] = by[k] || { k, n: 0, v: 0 }; r.n++; r.v += Number(x.total) || 0; });
        const l = Object.values(by).sort((a, b) => b.n - a.n || b.v - a.v);
        return out({ title: l.length ? `Quien más envía: ${l[0].k}` : 'Sin órdenes en ese periodo', lines: [`Periodo: ${p.label}.`], list: l.slice(0, 8).map(r => `${r.k}: ${many(r.n, 'orden', 'órdenes')}, ${money(r.v)}`), go: { tab: 'dashboard', label: 'Ver Resumen' } });
      },
      zones() {
        const p = P({ from: '0000-00-00', to: today, label: 'todo el historial' }), l = C.zoneReport(live, p.from, p.to);
        return out({ title: l.length && l[0].colonia ? `De donde más vienen: ${l[0].colonia}` : 'Sin colonias registradas', lines: [`Periodo: ${p.label}.`], list: l.slice(0, 8).map(z => `${z.colonia || 'Sin colonia'}: ${many(z.patients, 'paciente')}, ${money(z.revenue)}`), go: { tab: 'dashboard', label: 'Ver mapa' } });
      },
      homedraw() {
        const pend = live.filter(x => x.homeDraw && x.status === 'Pendiente').sort((a, b) => (a.date || '').localeCompare(b.date || '')), p = P(thisMonth);
        return out({ title: `${many(inP(live, p).filter(x => x.homeDraw).length, 'toma')} a domicilio`, lines: [`Periodo: ${p.label}.`, pend.length ? 'Pendientes:' : 'Ninguna pendiente.'], list: pend.slice(0, 8).map(x => `${x.patientName}: ${dayText(x.date)}${x.colonia ? `, ${x.colonia}` : ''}`), go: { tab: 'homedraws', label: 'Ver Agenda' } });
      },
      reminders() {
        const l = C.followUps(state.orders, cat, today);
        return out({ title: l.length ? `${many(l.length, 'paciente')} por contactar` : 'Ningún seguimiento pendiente', lines: l.length > 8 ? ['Los primeros 8:'] : [], list: l.slice(0, 8).map(f => `${f.name}: ${f.rule.label}, vino hace ${f.days} días`), go: { tab: 'reminders', label: 'Ver Recordatorios' } });
      },
      qc() {
        const l = (state.qcControls || []).map(c => { const r = (state.qcRuns || []).filter(x => x.controlId === c.id).sort((a, b) => (a.date || '').localeCompare(b.date || '') || (a.id || '').localeCompare(b.id || '')), v = r.map(x => Number(x.value)), w = C.westgard(v, Number(c.mean), Number(c.sd)), d = C.qcDrift(v, Number(c.mean), Number(c.sd)), last = r.length ? r[r.length - 1].date.slice(0, 10) : '';
          return `${c.analyte} ${c.level || ''}: ${!r.length ? 'sin corridas' : w.some(x => x.reject) ? 'fuera de control, no reporte ese estudio' : w.length ? 'advertencia, revise' : d ? `en control, pero ${d.dir} poco a poco` : 'en control'}${last && last < today ? ` (última corrida: ${dayText(last)})` : ''}`; });
        return out({ title: l.length ? 'Control de calidad' : 'No hay controles registrados', list: l, go: { tab: 'qc', label: 'Ver Control de calidad' } });
      },
      forecast() {
        const f = C.autoForecast(C.weeklySeries(live.map(x => ({ date: x.date, qty: 1 })), today), 30 / 7), k = 30 / 7;
        if (f.weekly === null) return out({ title: 'Todavía no hay datos suficientes', lines: [`Lleva ${f.weeks} de 4 semanas completas.`] });
        return out({ title: `Unas ${Math.round(f.weekly * k)} órdenes en los próximos 30 días`, lines: [`Lo probable: entre ${Math.round(f.lo * k)} y ${Math.round(f.hi * k)}.`, f.error == null ? 'Cálculo preliminar: aún no se ha puesto a prueba.' : f.method === 'reciente' ? 'Hubo un cambio brusco: tómelo con reserva.' : `En pruebas con semanas pasadas suele fallar ${Math.round(f.error * 100)}%.`], go: { tab: 'dashboard', label: 'Ver Predicciones' }, suggest: ['¿Qué tengo que comprar?'] });
      },
      changes() {
        const c = C.recentChanges(state.orders, cat, today);
        if (c.orders.verdict === 'sin-datos') return out({ title: 'Se necesitan unos 4 meses de órdenes', lines: ['Con menos no se distingue un cambio real de la casualidad.'] });
        const l = c.studies.map(s => `${s.name}: ${s.count}; lo normal es de ${s.lo} a ${s.hi}`), v = c.orders.verdict;
        return out({ title: v === 'sube' ? 'Las órdenes subieron' : v === 'baja' ? 'Las órdenes bajaron' : 'Las órdenes están en lo normal', lines: [`Últimos 30 días: ${c.orders.count}. Lo normal es de ${c.orders.lo} a ${c.orders.hi}.`, l.length ? 'Estudios que cambiaron:' : 'Ningún estudio cambió más de lo normal.'], list: l, note: v === 'normal' ? '' : 'Los datos muestran que cambió, no por qué.', go: { tab: 'dashboard', label: 'Ver Predicciones' }, suggest: ['¿Qué médicos envían más?', '¿De qué colonias vienen?'] });
      },
      history() {
        const who = findPatients(t, state.orders || []);
        if (!who.length) return ask('¿De qué paciente?');
        if (who.length > 1) return out({ title: `Hay ${who.length} pacientes con ese nombre`, lines: ['Escriba el nombre completo o el teléfono.'], list: who.slice(0, 8).map(p => `${p.name}${p.age ? `, ${p.age} años` : ''}, última visita ${dayText(p.lastDate)}`), go: { tab: 'patients', label: 'Ver Pacientes' } });
        const p = who[0]; return out({ title: `${p.name}: ${many(p.visits.length, 'visita')}`, lines: [`Última visita: ${dayText(p.lastDate)}.`], list: p.visits.slice(0, 6).map(x => `${x.date}: ${(x.tests || []).map(name).join(', ')} (${x.status})`), go: { patient: p.key, label: 'Ver paciente' } });
      },
      howto() {
        const r = searchManual(t, o.manual);
        return r ? out({ intent: 'howto', title: r.title, lines: r.blocks, note: 'Del manual de uso.', go: { manual: r.id, label: 'Abrir el manual ahí' } }) : null;
      }
    };
    // "¿Cuántos tubos lila me quedan?" names a supply, "¿cuánto cuesta la glucosa?" a study, "¿cuándo vino María?" a person.
    const item = findItem(t, inv);
    if (item.length && /\b(quedan?|hay|tengo|duran?|cuant)/.test(t) && !studies.length && (!intent || ['orders', 'profit', 'patients', 'stock'].includes(intent))) intent = 'stock';
    if (intent === 'collected' && studies.length && /cobro|cobramos/.test(t)) intent = 'price';
    if (intent === 'top' && /medic|doctor/.test(t)) intent = 'doctors';
    if (!intent && studies.length) intent = 'price';
    if (!intent) { const w = findPatients(t, state.orders || []); if (w.length && (w.length === 1 || keyWords(t).length > 1)) intent = 'history'; }
    let r = intent ? intents[intent]() : null;
    if (!r) r = intents.howto();
    if (!r) { intent = null; r = out({ intent: null, title: 'No entendí la pregunta', lines: ['Contesto sobre ventas, ganancias, adeudos, pendientes, inventario, precios, pacientes y cómo usar la app. Pruebe con una de estas:'], suggest: EXAMPLES.slice(0, 5), ctx: prev }); }
    r.lines = r.lines.filter(Boolean); r.period = per; return r;
  }

  /**
   * Monthly figures as text for an outside AI (Claude, ChatGPT…). Totals only: no patient, no doctor, no phone, no folio,
   * and studies ordered fewer than 5 times are grouped so nobody can be picked out.
   */
  function summaryForAI(state, today) {
    const m = today.slice(0, 7), live = (state.orders || []).filter(o => !C.isCancelled(o)), cat = state.catalog || [], inv = state.inventory || [], L = [];
    const first = live.reduce((a, o) => (o.date && o.date < a ? o.date : a), today).slice(0, 7), months = []; for (let i = 11; i >= 0; i--) { const x = monthAdd(m, -i); if (x >= first) months.push(x); }
    L.push(`Soy responsable de un laboratorio de análisis clínicos pequeño en México. Estos son totales (sin datos de pacientes) al ${dayText(today)}. Montos en pesos mexicanos.`, '', 'MES | ÓRDENES | VENDIDO | INSUMOS | GASTOS DEL LOCAL | GANANCIA');
    months.forEach(x => { const r = C.monthlyReport(live, state.payments, cat, inv, x), e = C.expensesForMonth(state.expenses, x).total; L.push(`${x}${x === m ? ' (sin terminar)' : ''} | ${r.orders} | ${money(r.revenue)} | ${money(r.cost)} | ${money(e)} | ${money(r.margin - e)}`); });
    const from = addDays(today, -89), n = {}; live.filter(o => o.date >= from).forEach(o => (o.tests || []).forEach(id => { n[id] = (n[id] || 0) + 1; }));
    const rows = Object.entries(n).sort((a, b) => b[1] - a[1]), big = rows.filter(r => r[1] >= 5);
    L.push('', 'ESTUDIOS, ÚLTIMOS 90 DÍAS (veces, precio, costo de insumos)'); big.slice(0, 20).forEach(([id, k]) => { const s = cat.find(c => c.id === id) || { name: 'Otro', price: 0 }; L.push(`- ${s.name}: ${k}, ${money(s.price)}, ${money(C.studyCost(s, inv))}`); });
    if (rows.length > big.length) L.push(`- Otros con menos de 5 cada uno: ${rows.length - big.length} estudios`);
    const f = C.autoForecast(C.weeklySeries(live.map(x => ({ date: x.date, qty: 1 })), today), 30 / 7), k = 30 / 7, paid = C.paidByOrder(state.payments);
    L.push('', 'OTROS DATOS', `- Por cobrar: ${money(sum(live, o => C.balanceOf(o, state.payments, paid)))}`);
    if (f.weekly !== null) L.push(`- Órdenes esperadas en 30 días: ${Math.round(f.weekly * k)} (entre ${Math.round(f.lo * k)} y ${Math.round(f.hi * k)})`);
    const nc = noCost(live.filter(o => o.date >= from), cat, inv); if (nc) L.push(`- OJO: ${nc} de estos estudios no tienen registrado el costo del reactivo (solo el tubo), así que los costos están incompletos y la ganancia real es menor.`);
    const low = inv.filter(i => i.stock <= i.min); if (low.length) L.push(`- Insumos en su mínimo: ${low.map(i => i.name).join(', ')}`);
    L.push('', 'Con estos datos, dígame en español sencillo: 1) qué va bien, 2) qué me preocupa, 3) tres acciones concretas para este mes. Diga qué cifra apoya cada punto y qué dato le falta. No invente cifras.');
    return L.join('\n');
  }

  const api = { answer, period, searchManual, summaryForAI, EXAMPLES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.SigmaAsk = api;
})(typeof window !== 'undefined' ? window : globalThis);
