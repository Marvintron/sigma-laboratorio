/*
 * Zigma Laboratorios — quotes, company accounts, temperature and maintenance log (loaded after desk.js; uses its globals and window.Features).
 *   Money and dates come from core.js: companyPrices, companyAccount, quoteState, tempMonth, nextService, logDue.
 */
(function () {
  'use strict';
  const F = window.Features, $ = id => document.getElementById(id), today = () => localDateStr(), S = () => F.S();
  const val = id => ($(id)?.value || '').trim(), cat = () => state.catalog, now = () => new Date().toISOString();
  const { plural, names, need, others, dayText, field, INP, MAIN, SOFT, done } = F.kit;
  const money = v => '$' + (Number(v) || 0).toLocaleString('es-MX', { minimumFractionDigits: Number.isInteger(Number(v) || 0) ? 0 : 2, maximumFractionDigits: 2 });
  const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const monthText = m => `${MONTHS[Number(m.slice(5, 7)) - 1]} de ${m.slice(0, 4)}`, dmy = d => d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '';
  const lastMonth = () => C.plusDays(today().slice(0, 7) + '-01', -1).slice(0, 7), closed = () => C.closedDays(S());
  const quotes = () => state.quotes = state.quotes || [], firms = () => state.companies = state.companies || [], gear = () => state.equipment = state.equipment || [], logs = () => state.logs = state.logs || [];
  const quote = id => quotes().find(q => q.id === id), firm = id => firms().find(c => c.id === id), eq = id => gear().find(e => e.id === id);
  const test = id => cat().find(t => t.id === id), short = t => t.name.replace(/\s*\(.*\)$/, '');
  const open = id => { const p = $(id); return p && !p.classList.contains('hidden'); };
  const btn = (fn, id, t, main) => `<button type="button" onclick="Features.${fn}('${esc(id)}')" class="${main ? MAIN : SOFT} !px-3 !py-2 !text-xs">${t}</button>`;
  const card = (title, sub, html) => `<section class="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 sm:p-5"><h3 class="font-bold text-slate-900">${title}</h3>${sub ? `<p class="text-xs text-slate-600">${sub}</p>` : ''}${html}</section>`;
  const warn = (msg, id) => { showToast(msg, 'warning'); if (id && $(id)) $(id).focus(); return false; };
  const badge = (id, n) => { const b = $(id); if (b) { b.textContent = n; b.classList.toggle('hidden', !n); } };
  const extraButton = (label, fn) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'text-sm font-semibold text-brand-700 underline py-2'; b.textContent = label; b.onclick = fn; $('fm-body').appendChild(b); return b; };
  const closeModal = () => $('fm-cancel').click();

  // ==================== WHAT WAS AGREED FOR THE ORDER BEING TYPED: a quote, a company, or nothing ====================
  let deal = { quoteId: '', companyId: '' };
  const liveQuote = () => { const q = quote(deal.quoteId); return q && C.quoteState(q, C.quoteOrders(state.orders), today()) === 'abierta' ? q : null; };
  const payer = () => { const c = firm(deal.companyId); return c && !c.off ? c : null; };
  F.dealState = function (v) { if (v) { deal = { quoteId: v.quoteId || '', companyId: v.companyId || '' }; F.dealRender(); } return Object.assign({}, deal); };
  /** The company pays this order at the end of the month, so nothing is charged at the counter. */
  F.companyPays = () => { const c = payer(); return c && c.pays !== 'paciente' ? c : null; };
  F.deal = function (ids, fee) {
    const c = payer(), q = liveQuote(), keep = q && (q.companyId || '') === (c ? c.id : '') ? q : null;
    if (!c && !keep) return { fee, note: deal.quoteId ? 'La cotización ya no está vigente: se usan los precios de hoy.' : '' };
    const prices = c ? C.companyPrices(c, ids, cat()) : {}; if (keep) ids.forEach(id => { if (keep.prices[id] != null) prices[id] = keep.prices[id]; });
    return { company: c, prices, promo: keep && keep.promo, fee: fee && keep && keep.home ? keep.fee : fee, note: [keep && `Precio de la cotización del ${dmy(keep.date)}.`, c && `Precio de ${c.name}. No se suma con promociones.`].filter(Boolean).join(' ') };
  };
  F.dealTake = function (o, price) {
    const c = payer(); if (deal.quoteId && quote(deal.quoteId)) o.quoteId = deal.quoteId;
    if (price.prices) o.prices = Object.fromEntries(o.tests.filter(id => price.prices[id] != null).map(id => [id, price.prices[id]]));
    if (c) { o.companyId = c.id; if (F.companyPays()) Object.assign(o, { billTo: c.id, billName: c.name }); }
  };
  F.dealSet = function (k, v) {
    deal[k] = v; if (k === 'companyId' && F.companyPays() && $('pos-paid')) $('pos-paid').value = '';
    F.dealRender(); updatePOSTotal(); F.saveDraft(); F.visitRedraw();
  };
  F.dealUse = function (id) {
    const q = quote(id); if (!q) return;
    state.posSelectedIds = [...new Set(state.posSelectedIds.concat(q.tests.filter(test)))];
    deal = { quoteId: id, companyId: q.companyId && firm(q.companyId) ? q.companyId : deal.companyId };
    if (q.home) { $('pos-homedraw').checked = true; $('pos-homedraw-fields').classList.remove('hidden'); }
    if (!val('pos-name') && q.name) $('pos-name').value = q.name;
    F.dealRender(); renderPOSCatalog(); updatePOSTotal(); F.saveDraft(); F.visitRedraw();
  };
  F.dealRender = function () {
    const box = $('pos-deal'); if (!box) return;
    const q = quote(deal.quoteId), offer = !q && C.quoteFor(quotes(), state.orders, val('pos-phone'), today()), list = firms().filter(c => !c.off), c = F.companyPays();
    const html = `${offer ? `<div class="rounded-xl bg-teal-50 border border-teal-200 p-3 text-sm text-teal-950 flex flex-wrap items-center justify-between gap-2"><span>Tiene una cotización del ${dmy(offer.date)}: ${plural(offer.tests.length, 'estudio')}, ${money(offer.total)}.</span><button type="button" class="${SOFT} !px-3 !py-2 !text-xs" onclick="Features.dealUse('${esc(offer.id)}')">Usar cotización</button></div>` : ''}
      ${q ? `<p class="rounded-xl bg-teal-50 border border-teal-200 p-3 text-sm text-teal-950">${liveQuote() ? `Con la cotización del ${dmy(q.date)}.` : `Su cotización del ${dmy(q.date)} ya no está vigente: se cobran los precios de hoy.`} <button type="button" class="underline font-semibold" onclick="Features.dealSet('quoteId','')">Quitar</button></p>` : ''}
      ${list.length ? `<label class="block text-xs font-semibold text-slate-700">¿Quién paga?<select onchange="Features.dealSet('companyId', this.value)" class="mt-1 w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm bg-white outline-none focus:ring-2 focus:ring-brand-600"><option value="">El paciente</option>${list.map(x => `<option value="${esc(x.id)}" ${x.id === deal.companyId ? 'selected' : ''}>${esc(x.name)}${x.pays === 'paciente' ? ' (paga el paciente con su precio)' : ''}</option>`).join('')}</select></label>` : ''}`;
    if (box.dataset.sig !== html) { box.dataset.sig = html; box.innerHTML = html; }
    const pay = $('pos-pay-box'), by = $('pos-billed'); if (pay) pay.classList.toggle('hidden', !!c);
    if (by) { by.classList.toggle('hidden', !c); by.textContent = c ? `No cobre hoy. Se carga a la cuenta de ${c.name}.` : ''; }
  };
  /** A quote or a company opens the order form with its data. */
  function load(d, msg) {
    const go = () => { F.sheetStop(true); switchTab('orders'); F.visitLoad(d, d.apptId || ''); showToast(msg); };
    if (F.visitBusy()) openConfirmModal('Hay una orden a medias', 'Se borra lo que lleva capturado y se empieza esta.', go); else go();
  }
  /** Correcting an order: agreed prices stay as they were; studies added later use the company's price. */
  F.editPrices = function (o, tests, companyId) {
    const c = firm(companyId), same = (companyId || '') === (o.companyId || '');
    if (!c && !(same && o.prices)) return null;
    return Object.assign(c ? C.companyPrices(c, tests, cat()) : {}, same ? Object.fromEntries(tests.filter(t => o.prices && o.prices[t] != null).map(t => [t, o.prices[t]])) : {});
  };
  F.editPayer = o => { const l = firms().filter(c => !c.off || c.id === o.companyId); return l.length ? `<label class="block text-xs font-semibold text-slate-700 mt-3">¿Quién paga?<select id="eo-company" class="mt-1 w-full px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"><option value="">El paciente</option>${l.map(c => `<option value="${esc(c.id)}" ${c.id === o.companyId ? 'selected' : ''}>${esc(c.name)}${c.pays === 'paciente' ? ' (paga el paciente con su precio)' : ''}</option>`).join('')}</select></label>` : ''; };
  F.setPayer = function (o, companyId) {
    const c = firm(companyId); ['companyId', 'billTo', 'billName'].forEach(k => delete o[k]); if (!c) return;
    o.companyId = c.id; if (c.pays !== 'paciente') Object.assign(o, { billTo: c.id, billName: c.name });
  };
  F.payerWouldBill = id => { const c = firm(id); return !!c && c.pays !== 'paciente'; };
  F.payerName = o => o.billTo ? (firm(o.billTo) || {}).name || o.billName || 'la empresa' : '';
  F.payName = p => p.companyId ? (firm(p.companyId) || {}).name || p.companyName || 'Empresa' : (state.orders.find(o => o.id === p.orderId) || {}).patientName || '—';

  // ==================== COTIZACIONES ====================
  const FOLLOW = 3;
  const cameMap = () => C.quoteOrders(state.orders), stateOf = (q, m) => C.quoteState(q, m || cameMap(), today());
  const toFollow = () => { const m = cameMap(); return quotes().filter(q => stateOf(q, m) === 'abierta' && q.sentAt && !q.followedAt && C.phoneDigits(q.phone) && C.plusDays(localDateStr(new Date(q.sentAt)), FOLLOW) <= today()); };
  const quoteLines = q => q.tests.map(id => { const t = test(id); return { name: !t ? 'Estudio' : C.isHiv(t) ? 'El estudio que nos pidió' : short(t), price: q.prices[id] }; }); // the phone may be shared: HIV is never written
  const prep = q => { const h = need(q), x = others(q); return [h ? `Ayuno de ${h} horas (agua sí puede tomar).` : '', ...x.map(t => t.charAt(0).toUpperCase() + t.slice(1).replace(/\.?$/, '.'))].filter(Boolean); };
  const quoteText = q => { const p = prep(q); return `Hola${q.name ? ` *${q.name}*` : ''}, su cotización de *${S().labName}*:\n${quoteLines(q).map(l => `• ${l.name}: ${money(l.price)}`).join('\n')}${q.discount ? `\nDescuento: −${money(q.discount)}` : ''}${q.home ? `\nToma a domicilio: ${money(q.fee)}` : ''}\n*Total: ${money(q.total)}*\n\n${p.length ? `*Cómo prepararse*\n${p.map(x => `• ${x}`).join('\n')}` : 'No necesita ayuno ni preparación.'}\n\nPrecio válido hasta el ${dayText(q.until)}.${S().address ? `\nEstamos en ${S().address}.` : ''}\n¿Le agendamos una cita?`; };
  async function copy(text, msg) { try { await navigator.clipboard.writeText(text); showToast(msg); } catch (e) { showToast('Este navegador no dejó copiar.', 'warning'); } }

  function quoteForm(q) {
    const old = q && q.id, picked = new Set((q && q.tests) || []), live = old && stateOf(q) === 'abierta', list = firms().filter(c => !c.off), promos = (S().promos || []).filter(p => p.kind !== 'family' && C.promoActive(p, today()));
    q = q || {};
    F.modal(old ? (live ? 'Cambiar cotización' : 'Renovar cotización') : 'Nueva cotización', `<div class="grid lg:grid-cols-2 gap-4"><div class="space-y-3">
      ${field('Estudios', `<input id="qt-find" type="search" placeholder="Buscar estudio" autocomplete="off" class="${INP}">`)}
      <div id="qt-tests" class="h-56 lg:h-80 overflow-y-auto border border-slate-200 rounded-xl divide-y divide-slate-100">${cat().filter(t => !t.archived).map(t => `<label data-n="${esc(C.normName(t.name))}" class="flex items-center gap-2 px-3 py-2.5 text-sm"><input type="checkbox" value="${esc(t.id)}" class="w-4 h-4 shrink-0" ${picked.has(t.id) ? 'checked' : ''}><span class="flex-1">${esc(t.name)}</span><span class="text-slate-600">${money(t.price)}</span></label>`).join('')}</div></div>
      <div class="space-y-3"><div id="qt-sum" aria-live="polite" class="rounded-xl bg-slate-50 border border-slate-200 p-3 text-sm"></div>
      <label class="flex items-center gap-2 text-sm font-semibold"><input id="qt-home" type="checkbox" class="w-4 h-4" ${q.home ? 'checked' : ''}> Toma a domicilio (+${money(state.settings.homeDrawFee)})</label>
      ${list.length ? field('Precio de', `<select id="qt-firm" class="${INP}"><option value="">Público en general</option>${list.map(c => `<option value="${esc(c.id)}" ${c.id === q.companyId ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>`) : ''}
      ${promos.length ? field('Promoción', `<select id="qt-promo" class="${INP}"><option value="">Sin promoción</option>${promos.map(p => `<option value="${esc(p.id)}" ${q.promo && q.promo.id === p.id ? 'selected' : ''}>${esc(p.name)} (−${p.pct}%)</option>`).join('')}</select>`) : ''}
      <div class="grid grid-cols-2 gap-3">${field('Nombre (opcional)', `<input id="qt-name" type="text" autocomplete="off" value="${esc(q.name || '')}" class="${INP}">`)}${field('WhatsApp (opcional)', `<input id="qt-phone" type="tel" inputmode="numeric" autocomplete="off" value="${esc(q.phone || '')}" class="${INP}">`)}</div>
      ${field('Respetar el precio hasta', `<input id="qt-until" type="date" min="${today()}" value="${esc(live ? q.until : C.plusDays(today(), 15))}" class="${INP}">`)}</div></div>`, () => keep(true), 'Guardar y enviar', true);
    const read = () => {
      const tests = cat().filter(t => picked.has(t.id)).map(t => t.id), c = firm(val('qt-firm')), p = !c && promos.find(x => x.id === val('qt-promo')), base = c ? C.companyPrices(c, tests, cat()) : {};
      const prices = Object.fromEntries(tests.map(id => [id, C.priceIn(base, id, test(id))])), home = $('qt-home').checked, r = C.orderPrice(tests, cat(), { prices, promo: p, homeDrawFee: home ? state.settings.homeDrawFee : 0 });
      return { tests, prices, companyId: c ? c.id : '', promo: p ? { id: p.id, name: p.name, pct: p.pct, kind: p.kind } : null, home, fee: r.fee, subtotal: r.subtotal, discount: r.discount, total: r.total, name: C.tidyText(val('qt-name')), phone: C.phoneDigits(val('qt-phone')), until: val('qt-until') };
    };
    const draw = () => { const d = read(); if ($('qt-promo')) $('qt-promo').disabled = !!d.companyId; $('qt-sum').innerHTML = d.tests.length ? `<ul class="space-y-1">${d.tests.map(id => `<li class="flex justify-between gap-3"><span>${esc(short(test(id)))}</span><strong>${money(d.prices[id])}</strong></li>`).join('')}${d.discount ? `<li class="flex justify-between"><span>Descuento</span><strong>−${money(d.discount)}</strong></li>` : ''}${d.fee ? `<li class="flex justify-between"><span>Toma a domicilio</span><strong>${money(d.fee)}</strong></li>` : ''}</ul><p class="flex justify-between border-t border-slate-300 mt-2 pt-2 text-lg font-bold"><span>Total</span><span id="qt-total">${money(d.total)}</span></p><p class="mt-1 text-slate-700">${esc(prep(d).join(' ') || 'Sin ayuno ni preparación.')}</p>` : '<p class="text-slate-600">Elija los estudios. Aquí verá el precio y la preparación.</p>'; };
    const keep = send => {
      const d = read();
      if (!d.tests.length) return warn('Elija al menos un estudio.', 'qt-find');
      if (val('qt-phone') && !d.phone) return warn('El WhatsApp debe tener 10 dígitos. Si no lo tiene, déjelo vacío.', 'qt-phone');
      if (!d.until || d.until < today()) return warn('Elija hasta qué día respeta el precio, de hoy en adelante.', 'qt-until');
      if (send && !d.phone) return warn('Escriba el WhatsApp, o toque "Guardar sin enviar".', 'qt-phone');
      const x = (old && quote(old)) || { id: C.randomId('cot'), device: meta.deviceCode }; if (!old || !live) Object.assign(x, { date: today(), at: now() });
      delete x.status; delete x.followedAt; Object.assign(x, d); if (!quotes().includes(x)) quotes().push(x);
      done(send ? '' : `Cotización guardada: ${money(d.total)}.`); if (send) F.quoteSend(x.id);
    };
    $('qt-tests').addEventListener('change', e => { if (e.target.checked) picked.add(e.target.value); else picked.delete(e.target.value); draw(); });
    $('qt-find').addEventListener('input', () => { const s = C.normName(val('qt-find')); $('qt-tests').querySelectorAll('label').forEach(l => l.classList.toggle('hidden', !l.dataset.n.includes(s))); });
    ['qt-home', 'qt-firm', 'qt-promo'].forEach(id => $(id) && $(id).addEventListener('change', draw));
    extraButton('Guardar sin enviar', () => { if (keep(false) !== false) closeModal(); }); draw(); $('qt-find').focus();
  }
  F.quoteNew = () => quoteForm();
  F.quoteEdit = id => { const q = quote(id); if (q) quoteForm(q); };
  F.quoteSend = function (id) {
    const q = quote(id); if (!q) return; if (stateOf(q) === 'vencida') { warn('Ya venció. Renuévela para mandar los precios de hoy.'); return; }
    if (F.waOpen(q.phone, quoteText(q), q.name)) { q.sentAt = now(); done('Se abrió WhatsApp con la cotización. Falta tocar Enviar.'); }
  };
  F.quoteCopy = id => { const q = quote(id); if (q) copy(quoteText(q), 'Cotización copiada. Péguela donde la necesite.'); };
  F.quoteFollow = function (id) {
    const q = quote(id); if (!q) return;
    if (F.waOpen(q.phone, `Hola${q.name ? ` *${q.name}*` : ''}, le escribimos de *${S().labName}*. ¿Le quedó alguna duda de la cotización que le mandamos? Respetamos el precio hasta el ${dayText(q.until)}. Con gusto le agendamos.`, q.name)) { q.followedAt = now(); done('Marcada como preguntada.'); }
  };
  F.quoteOrder = function (id) {
    const q = quote(id); if (!q) return;
    load({ v: { 'pos-name': q.name || '', 'pos-phone': q.phone || '' }, tests: q.tests, home: q.home, deal: { quoteId: q.id, companyId: q.companyId } }, 'Cotización cargada. Complete los datos del paciente.');
  };
  F.quoteAppt = id => { const q = quote(id); if (q) F.apptNew({ name: q.name, phone: q.phone, tests: q.tests, quoteId: q.id, home: q.home }); };
  F.quoteNo = id => { const q = quote(id); if (q) openConfirmModal('No va a venir', 'La cotización se cierra y cuenta como no vendida.', () => { q.status = 'no'; done('Cotización cerrada.'); }, 'Cerrar'); };
  F.quoteDelete = id => { const q = quote(id); if (q) openConfirmModal('Borrar cotización', 'Se borra en todos los equipos y deja de contar. Úselo si fue un error.', () => { state.quotes = quotes().filter(x => x.id !== id); done('Cotización borrada.'); }, 'Borrar'); };
  F.quoteSee = id => { state.selectedOrderId = id; switchTab('results'); renderResultsWorkspace(); };
  function renderQuotes() {
    badge('badge-quotes', toFollow().length); if (!open('tab-quotes')) return;
    const m = cameMap(), l = quotes().slice().sort((a, b) => String(b.at || b.date).localeCompare(String(a.at || a.date))), by = s => l.filter(q => stateOf(q, m) === s), f = toFollow(), st = C.quoteStats(quotes(), state.orders, C.plusDays(today(), -89), today(), today());
    const row = (q, kind) => { const o = m.get(q.id); return `<li class="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"><div class="min-w-0"><p class="font-semibold text-slate-900 break-words">${esc(q.name || q.phone || 'Sin nombre')} <span class="font-normal text-slate-600">${money(q.total)}</span></p><p class="text-xs text-slate-600">${esc(names(q.tests).join(', '))}</p><p class="text-xs text-slate-600">${dmy(q.date)} · ${kind === 'vino' ? `vino el ${dmy(o.date)}, ${esc(o.id)}` : kind === 'gone' ? (q.status === 'no' ? 'dijo que no' : `venció el ${dmy(q.until)}`) : `vale hasta el ${dmy(q.until)}${q.sentAt ? ', enviada' : ', sin enviar'}`}</p></div>
      <div class="flex flex-wrap gap-2 shrink-0">${kind === 'follow' ? btn('quoteFollow', q.id, '<i class="fa-brands fa-whatsapp"></i> Preguntar', true) + btn('quoteOrder', q.id, 'Ya vino') + btn('quoteNo', q.id, 'No vendrá')
        : kind === 'abierta' ? btn('quoteOrder', q.id, 'Ya vino', true) + (q.phone ? btn('quoteSend', q.id, '<i class="fa-brands fa-whatsapp"></i> Enviar') : btn('quoteCopy', q.id, 'Copiar')) + btn('quoteAppt', q.id, 'Dar cita') + btn('quoteEdit', q.id, 'Cambiar') + btn('quoteNo', q.id, 'No vendrá')
        : kind === 'vino' ? btn('quoteSee', o.id, 'Ver orden') : btn('quoteEdit', q.id, 'Renovar') + btn('quoteDelete', q.id, 'Borrar')}</div></li>`; };
    const list = (x, kind) => `<ul class="divide-y divide-slate-100">${x.map(q => row(q, kind)).join('')}</ul>`, op = by('abierta').filter(q => !f.includes(q)), gone = l.filter(q => ['vencida', 'no'].includes(stateOf(q, m))), came = by('vino');
    $('quotes-root').innerHTML = `<div class="flex flex-wrap items-center gap-3"><button type="button" class="${MAIN}" onclick="Features.quoteNew()"><i class="fa-solid fa-plus mr-1"></i> Nueva cotización</button>
      ${st.total ? `<p class="text-sm text-slate-700">Últimos 90 días: <strong>vinieron ${st.came} de ${st.total}</strong>, ${money(st.sold)} vendidos. ${st.open ? `${plural(st.open, 'sigue abierta', 'siguen abiertas')}.` : ''}</p>` : ''}</div>
      ${f.length ? card('Preguntar si todavía viene', `Se enviaron hace ${FOLLOW} días o más. Se pregunta una sola vez.`, list(f, 'follow')) : ''}
      ${card('Abiertas', '', op.length ? list(op, 'abierta') : `<p class="text-sm text-slate-600 py-3">${l.length ? 'Ninguna por atender.' : 'Cuando pregunten cuánto cuesta, haga aquí la cotización: calcula el total y la preparación, y la manda por WhatsApp.'}</p>`)}
      ${came.length ? card('Ya vinieron', '', list(came.slice(0, 20), 'vino')) : ''}${gone.length ? card('Cerradas', 'Vencidas o que dijeron que no.', list(gone.slice(0, 20), 'gone')) : ''}`;
  }

  // ==================== EMPRESAS ====================
  const account = (id, m) => C.companyAccount(id, state.orders, state.payments, m || today().slice(0, 7));
  const toBill = () => firms().filter(c => c.pays !== 'paciente' && !(c.sent && c.sent[lastMonth()])).filter(c => account(c.id, lastMonth()).charged > 0);
  const priceRule = c => [Number(c.pct) ? `${c.pct}% de descuento` : '', Object.keys(c.prices || {}).length ? plural(Object.keys(c.prices).length, 'precio especial', 'precios especiales') : ''].filter(Boolean).join(' y ') || 'Precio normal';
  F.companyForm = function (id) {
    const c = firm(id) || {}, special = Object.assign({}, c.prices);
    F.modal(c.id ? 'Cambiar empresa' : 'Nueva empresa', `<div class="space-y-3">${field('Nombre de la empresa, escuela o médico', `<input id="co-name" type="text" autocomplete="off" value="${esc(c.name || '')}" class="${INP}">`)}
      <div class="grid grid-cols-2 gap-3">${field('Contacto', `<input id="co-contact" type="text" autocomplete="off" value="${esc(c.contact || '')}" class="${INP}">`)}${field('WhatsApp', `<input id="co-phone" type="tel" inputmode="numeric" autocomplete="off" value="${esc(c.phone || '')}" class="${INP}">`)}${field('RFC (opcional)', `<input id="co-rfc" type="text" maxlength="13" autocomplete="off" value="${esc(c.rfc || '')}" class="${INP}">`)}${field('Descuento general (%)', `<input id="co-pct" type="number" min="0" max="100" step="1" value="${esc(c.pct || '')}" placeholder="0" class="${INP}">`)}</div>
      <fieldset class="text-sm space-y-1"><legend class="font-semibold text-slate-800 mb-1">¿Quién paga?</legend>${[['empresa', 'La empresa, una vez al mes'], ['paciente', 'Cada paciente al venir, con este precio']].map(([v, t]) => `<label class="flex items-center gap-2 py-1"><input type="radio" name="co-pays" value="${v}" class="w-4 h-4" ${(c.pays || 'empresa') === v ? 'checked' : ''}> ${t}</label>`).join('')}</fieldset>
      <details ${Object.keys(special).length ? 'open' : ''}><summary class="cursor-pointer text-sm font-semibold text-slate-800">Precio especial por estudio</summary><p class="text-xs text-slate-600 mt-1">Deje vacío lo que lleva solo el descuento general.</p><input id="co-find" type="search" placeholder="Buscar estudio" aria-label="Buscar estudio" class="${INP}"><div id="co-tests" class="mt-2 max-h-48 overflow-y-auto border border-slate-200 rounded-xl divide-y divide-slate-100">${cat().filter(t => !t.archived || special[t.id] != null).map(t => `<label data-n="${esc(C.normName(t.name))}" class="flex items-center gap-2 px-3 py-1.5 text-sm"><span class="flex-1">${esc(t.name)} <span class="text-xs text-slate-600">${money(t.price)}</span></span><input type="number" min="0" step="0.01" data-id="${esc(t.id)}" value="${esc(special[t.id] ?? '')}" class="w-24 px-2 py-1.5 rounded-lg border border-slate-300 text-right"></label>`).join('')}</div></details>
      <label class="flex items-start gap-2 text-sm"><input id="co-names" type="checkbox" class="w-4 h-4 mt-1" ${c.showStudies ? 'checked' : ''}><span>Poner el nombre de los estudios en el estado de cuenta<span class="block text-xs text-slate-600">Son datos de salud. Márquelo solo si los pacientes lo autorizaron por escrito. El de VIH nunca se nombra.</span></span></label>
      ${field('Nota (opcional)', `<input id="co-note" type="text" maxlength="200" value="${esc(c.note || '')}" class="${INP}">`)}</div>`, () => {
      const name = C.tidyText(val('co-name')), phone = C.phoneDigits(val('co-phone')), pct = Number(val('co-pct') || 0), prices = {};
      if (!name) return warn('Escriba el nombre.', 'co-name');
      if (firms().some(x => x.id !== c.id && !x.off && C.normName(x.name) === C.normName(name))) return warn('Ya hay una empresa con ese nombre.', 'co-name');
      if (val('co-phone') && !phone) return warn('El WhatsApp debe tener 10 dígitos. Si no lo tiene, déjelo vacío.', 'co-phone');
      if (!(pct >= 0 && pct <= 100)) return warn('El descuento va de 0 a 100.', 'co-pct');
      let bad = null; $('co-tests').querySelectorAll('input').forEach(i => { if (i.validity.badInput || Number(i.value) < 0) bad = bad || i; else if (i.value.trim() !== '') prices[i.dataset.id] = Number(i.value); });
      if (bad) { bad.focus(); return warn('Revise ese precio: debe ser 0 o más.'); }
      const x = firm(id) || { id: C.randomId('emp'), createdAt: now() };
      Object.assign(x, { name, contact: val('co-contact'), phone, rfc: val('co-rfc').toUpperCase(), pct, prices, pays: document.querySelector('[name=co-pays]:checked').value, showStudies: $('co-names').checked, note: val('co-note') });
      if (!firms().includes(x)) firms().push(x); done(`${name} guardada.${c.id ? ' El cambio vale para las órdenes nuevas.' : ''}`);
    }, 'Guardar');
    $('co-find').addEventListener('input', () => { const s = C.normName(val('co-find')); $('co-tests').querySelectorAll('label').forEach(l => l.classList.toggle('hidden', !l.dataset.n.includes(s))); });
    if (c.id) extraButton(c.off ? 'Volver a activar' : 'Dar de baja', () => { closeModal(); F.companyOff(id); });
  };
  F.companyOff = function (id) {
    const c = firm(id); if (!c) return; if (c.off) { delete c.off; done(`${c.name} está activa.`); return; }
    const used = state.orders.some(o => o.companyId === id) || state.payments.some(p => p.companyId === id);
    openConfirmModal('Dar de baja', used ? `${c.name} ya no saldrá al registrar órdenes. Sus cuentas se conservan.` : `${c.name} no tiene órdenes ni pagos, así que se borra.`, () => { if (used) c.off = true; else state.companies = firms().filter(x => x.id !== id); done('Listo.'); }, used ? 'Dar de baja' : 'Borrar');
  };
  F.companyOrder = id => { const c = firm(id); if (c) load({ deal: { companyId: id } }, `Orden de ${c.name}. Capture al paciente.`); };
  F.companyPay = function (id) {
    const a = account(id), name = F.payerName({ billTo: id, billName: (state.orders.find(o => o.billTo === id) || {}).billName });
    F.modal(`Registrar pago de ${name}`, `<p class="text-sm mb-3">Debe hoy: <strong>${money(Math.max(0, a.now))}</strong></p><div class="space-y-3">${field('Monto recibido', `<input id="cp-amount" type="number" min="0" step="0.01" value="${a.now > 0 ? a.now : ''}" class="${INP}">`)}${field('Forma de pago', `<select id="cp-method" class="${INP}"><option>Transferencia</option><option>Efectivo</option><option>Tarjeta</option></select>`)}<p class="text-xs text-slate-600">Entra en la caja de hoy.</p></div>`, () => {
      const n = Math.round(Number(val('cp-amount')) * 100) / 100; if (!(n > 0)) return warn('Escriba un monto mayor a 0.', 'cp-amount');
      state.payments.push({ id: C.randomId('pay'), companyId: id, companyName: name, date: today(), time: now(), amount: n, method: val('cp-method'), device: meta.deviceCode });
      const left = account(id).now; done(`Pago de ${money(n)} registrado. ${left > 0 ? `Queda ${money(left)}.` : left < 0 ? `Tiene ${money(-left)} a favor.` : 'Queda en cero.'}`);
    }, 'Registrar pago');
  };
  F.companyVoid = function (pid) {
    const p = state.payments.find(x => x.id === pid); if (!p || state.payments.some(x => x.voids === pid)) return;
    openConfirmModal('Anular pago', `Se resta ${money(p.amount)} en la caja de hoy y vuelve a la cuenta de ${F.payName(p)}.`, () => {
      state.payments.push({ id: C.randomId('pay'), companyId: p.companyId, companyName: p.companyName, voids: pid, date: today(), time: now(), amount: -p.amount, method: p.method, device: meta.deviceCode }); closeModal(); done('Pago anulado.');
    }, 'Anular');
  };
  const studyText = (o, c) => { const l = (o.tests || []).map(test); return c.showStudies ? l.map(t => !t || C.isHiv(t) ? 'Estudio de laboratorio' : short(t)).join(', ') : plural(l.length, 'estudio'); };
  const sentLine = (c, m, a) => { const s = c.sent && c.sent[m]; return !s ? '' : `Enviado el ${dmy(localDateStr(new Date(s.at)))} por ${money(s.balance)}.${s.balance !== a.balance ? ` Desde entonces cambió: ahora son ${money(a.balance)}.` : ''}`; };
  F.companyAccount = function (id, m) {
    const c = firm(id); if (!c) return; m = m || (toBill().includes(c) ? lastMonth() : today().slice(0, 7));
    const a = account(id, m), tr = (l, r, cls) => `<tr class="border-t border-slate-100 ${cls || ''}"><td class="py-2 pr-2">${l}</td><td class="py-2 text-right whitespace-nowrap">${r}</td></tr>`, isNow = m === today().slice(0, 7);
    F.modal(`Estado de cuenta: ${c.name}`, `<div class="flex flex-wrap items-end gap-3">${field('Mes', `<input id="ca-month" type="month" max="${today().slice(0, 7)}" value="${m}" class="${INP}">`)}<div class="flex flex-wrap gap-2"><button type="button" class="${SOFT}" onclick="Features.statementPrint('${esc(id)}','${m}')"><i class="fa-solid fa-print"></i> Imprimir o PDF</button><button type="button" class="${SOFT}" onclick="Features.statementSend('${esc(id)}','${m}')"><i class="fa-brands fa-whatsapp"></i> Enviar total</button><button type="button" class="${SOFT}" onclick="Features.statementCSV('${esc(id)}','${m}')"><i class="fa-solid fa-file-excel"></i> Excel</button></div></div>
      <p class="text-sm text-slate-700 mt-3">${isNow ? 'El mes no ha terminado: todavía puede cambiar. ' : ''}${esc(sentLine(c, m, a))}</p>
      <table class="w-full text-sm mt-2"><tbody>${tr('Saldo anterior', money(a.prev), 'font-semibold')}${a.charges.map(o => tr(`${dmy(o.date)} · ${esc(o.patientName)}<span class="block text-xs text-slate-600">${esc(o.id)} · ${esc(studyText(o, c))}</span>`, money(o.total))).join('') || tr('<span class="text-slate-600">Sin órdenes este mes.</span>', '')}
      ${a.payments.map(p => tr(`${dmy(p.date)} · ${p.voids ? 'Pago anulado' : `Pago, ${esc(p.method)}`}${p.voids || state.payments.some(x => x.voids === p.id) ? '' : ` <button type="button" class="underline text-xs text-slate-600" onclick="Features.companyVoid('${esc(p.id)}')">anular</button>`}`, money(-p.amount), 'text-emerald-800')).join('')}
      ${tr(a.balance < 0 ? 'Saldo a favor' : 'Total por pagar', money(Math.abs(a.balance)), 'font-bold text-lg border-t-2 !border-slate-400')}</tbody></table>`, () => { F.companyPay(id); return false; }, 'Registrar pago', true);
    $('fm-cancel').textContent = 'Cerrar'; $('ca-month').onchange = e => { if (e.target.value) F.companyAccount(id, e.target.value); };
  };
  const markSent = (c, m) => { c.sent = Object.assign({}, c.sent, { [m]: { at: now(), balance: account(c.id, m).balance } }); };
  F.statementSend = function (id, m) {
    const c = firm(id); if (!c) return; const a = account(id, m);
    if (F.waOpen(c.phone, `Hola${c.contact ? ` *${c.contact}*` : ''}, le comparto el estado de cuenta de *${c.name}* con *${S().labName}*, ${monthText(m)}:\nSaldo anterior: ${money(a.prev)}\n${plural(a.charges.length, 'orden', 'órdenes')}: ${money(a.charged)}\nPagos: ${money(a.paid)}\n*${a.balance < 0 ? 'Saldo a favor' : 'Total por pagar'}: ${money(Math.abs(a.balance))}*\nSi necesita el detalle, se lo mandamos en un documento.`, c.name)) { markSent(c, m); closeModal(); done('Se abrió WhatsApp con el total. Falta tocar Enviar.'); }
  };
  F.statementMark = id => { const c = firm(id); if (c) { markSent(c, lastMonth()); done('Marcado como entregado.'); } };
  F.statementCSV = function (id, m) {
    const c = firm(id); if (!c) return; const a = account(id, m);
    downloadBlob(C.toCSV([['Estado de cuenta', c.name], ['Mes', m], [], ['Fecha', 'Folio', 'Paciente', 'Estudios', 'Cargo', 'Pago'], ['', '', 'Saldo anterior', '', a.prev, ''], ...a.charges.map(o => [o.date, o.id, o.patientName, studyText(o, c), o.total, '']), ...a.payments.map(p => [p.date, '', p.voids ? 'Pago anulado' : 'Pago', p.method, '', p.amount]), ['', '', 'Total por pagar', '', a.balance, '']]), 'text/csv;charset=utf-8;', `Estado_de_cuenta_${c.name.replace(/[^\p{L}\p{N}]+/gu, '_')}_${m}.csv`);
  };
  const CSS = `<style>@page{size:letter;margin:12mm}#print-area{padding:0!important}.bz{font:9.5pt/1.35 Arial,sans-serif;color:#000;break-after:page}.bz:last-child{break-after:auto}.bz h1{font-size:14pt;font-weight:bold;margin:0}.bz h2{font-size:11.5pt;font-weight:bold;margin:4mm 0 1.5mm}.bz p{margin:0 0 1mm}.bz table{width:100%;border-collapse:collapse;margin-top:2mm}.bz thead{display:table-header-group}.bz tr{break-inside:avoid}.bz th{text-align:left;border-bottom:1.5px solid #000;padding:1mm}.bz td{border-bottom:.6px solid #999;padding:.75mm 1mm;vertical-align:top}.bz .r{text-align:right;white-space:nowrap}.bz .t td{font-weight:bold;font-size:12pt;border-top:1.5px solid #000}.bz .sg{margin-top:12mm;width:75mm;border-top:1px solid #000;text-align:center;padding-top:1mm}</style>`;
  F.kit.CSS = CSS;
  const head = () => `<h1>${esc(S().labName)}</h1><p>${esc(S().address || '')}${S().phone ? ` · Tel. ${esc(S().phone)}` : ''}</p>`;
  F.statementHTML = function (id, m) {
    const c = firm(id), a = account(id, m), row = (d, t, x, y) => `<tr><td>${d}</td><td>${t}</td><td class="r">${x}</td><td class="r">${y}</td></tr>`;
    return `${CSS}<div class="bz">${head()}<h2>Estado de cuenta, ${monthText(m)}</h2><p><strong>${esc(c.name)}</strong>${c.rfc ? ` · RFC ${esc(c.rfc)}` : ''}${c.contact ? ` · ${esc(c.contact)}` : ''}</p><p>Impreso el ${dmy(today())}${m === today().slice(0, 7) ? '. El mes no ha terminado.' : ''}</p>
      <table><thead><tr><th>Fecha</th><th>Concepto</th><th class="r">Cargo</th><th class="r">Pago</th></tr></thead><tbody>${row('', 'Saldo anterior', money(a.prev), '')}${a.charges.map(o => row(dmy(o.date), `${esc(o.patientName)}<br>${esc(o.id)}, ${esc(studyText(o, c))}`, money(o.total), '')).join('')}${a.payments.map(p => row(dmy(p.date), p.voids ? 'Pago anulado' : `Pago, ${esc(p.method)}`, '', money(p.amount))).join('')}<tr class="t"><td></td><td>${a.balance < 0 ? 'Saldo a favor' : 'Total por pagar'}</td><td class="r" colspan="2">${money(Math.abs(a.balance))}</td></tr></tbody></table><p style="margin-top:4mm">${plural(a.charges.length, 'orden', 'órdenes')} este mes. Este documento no es una factura (CFDI).</p></div>`;
  };
  F.statementPrint = function (id, m) { const c = firm(id); if (!c) return; F.printHTML(F.statementHTML(id, m)); if (m < today().slice(0, 7)) { markSent(c, m); done(); } };
  function renderFirms() {
    const due = toBill(); badge('badge-companies', due.length); if (!open('tab-companies')) return;
    const l = firms().slice().sort((a, b) => !!a.off - !!b.off || a.name.localeCompare(b.name, 'es')), row = c => { const a = account(c.id); return `<li class="py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-2"><div class="min-w-0"><p class="font-semibold text-slate-900 break-words">${esc(c.name)}${c.off ? ' <span class="text-xs font-normal text-slate-600">(de baja)</span>' : ''}</p><p class="text-xs text-slate-600">${esc(priceRule(c))} · ${c.pays === 'paciente' ? 'paga cada paciente' : 'paga cada mes'}</p>${c.pays === 'paciente' && !a.now ? '' : `<p class="text-sm">${a.now > 0 ? `Debe <strong class="text-rose-700">${money(a.now)}</strong>` : a.now < 0 ? `Tiene ${money(-a.now)} a favor` : 'No debe nada'}${a.charged ? ` · ${money(a.charged)} este mes` : ''}</p>`}</div>
      <div class="flex flex-wrap gap-2 shrink-0">${c.off ? '' : btn('companyOrder', c.id, 'Nueva orden', true)}${c.pays === 'paciente' && !a.now ? '' : btn('companyAccount', c.id, 'Estado de cuenta') + btn('companyPay', c.id, 'Registrar pago')}${btn('companyForm', c.id, 'Cambiar')}</div></li>`; };
    $('companies-root').innerHTML = `<button type="button" class="${MAIN}" onclick="Features.companyForm()"><i class="fa-solid fa-plus mr-1"></i> Nueva empresa</button>
      ${due.length ? card(`Entregar estado de cuenta de ${monthText(lastMonth())}`, 'Al enviarlo o imprimirlo sale de esta lista.', `<ul class="divide-y divide-slate-100">${due.map(c => `<li class="py-3 flex flex-wrap items-center justify-between gap-2"><span><strong>${esc(c.name)}</strong> ${money(account(c.id, lastMonth()).balance)}</span><span class="flex gap-2">${btn('companyAccount', c.id, 'Ver y enviar', true)}${btn('statementMark', c.id, 'Ya se entregó')}</span></li>`).join('')}</ul>`) : ''}
      ${card('Empresas', '', l.length ? `<ul class="divide-y divide-slate-100">${l.map(row).join('')}</ul>` : '<p class="text-sm text-slate-600 py-3">Agregue escuelas, negocios o médicos que mandan grupos. Cada uno tiene su precio y una sola cuenta al mes.</p>')}`;
  }

  // ==================== TEMPERATURA Y EQUIPOS ====================
  const PRESET = { refri: ['Refrigerador', 2, 8], congelador: ['Congelador', -25, -15], ambiente: ['Cuarto o área', 15, 30], otro: ['Otro', '', ''] };
  const rangeText = e => e.min != null && e.max != null ? `${e.min} a ${e.max} °C` : e.min != null ? `${e.min} °C o más` : e.max != null ? `${e.max} °C o menos` : 'sin rango', live = () => gear().filter(e => !e.off), due = () => C.logDue(gear(), logs(), today(), closed());
  const STATE = { low: 'Baja', high: 'Alta', ok: 'En rango' }, of = l => l.min != null || l.max != null ? l : eq(l.eq) || {};
  F.gearForm = function (id) {
    const e = eq(id) || {}, isT = e.id ? !!e.temp : true, nx = e.id ? C.nextService(e, logs()) : '';
    F.modal(e.id ? 'Cambiar equipo' : 'Nuevo equipo', `<div class="space-y-3">${field('Nombre', `<input id="eq-name" type="text" autocomplete="off" placeholder="Ej. Refrigerador de reactivos" value="${esc(e.name || '')}" class="${INP}">`)}${field('Marca, modelo o serie (opcional)', `<input id="eq-serial" type="text" autocomplete="off" value="${esc(e.serial || '')}" class="${INP}">`)}
      <label class="flex items-center gap-2 text-sm font-semibold"><input id="eq-temp" type="checkbox" class="w-4 h-4" ${isT ? 'checked' : ''}> Anotar su temperatura cada día</label>
      <div id="eq-box" class="${isT ? '' : 'hidden'} space-y-3">${field('Tipo', `<select id="eq-kind" class="${INP}">${Object.entries(PRESET).map(([k, p]) => `<option value="${k}" ${(e.kind || 'refri') === k ? 'selected' : ''}>${p[0]}</option>`).join('')}</select>`)}
        <div class="grid grid-cols-2 gap-3">${field('Mínima (°C)', `<input id="eq-min" type="text" autocomplete="off" value="${esc(e.id ? e.min ?? '' : 2)}" class="${INP}">`)}${field('Máxima (°C)', `<input id="eq-max" type="text" autocomplete="off" value="${esc(e.id ? e.max ?? '' : 8)}" class="${INP}">`)}</div><p class="text-xs text-slate-600">Son los límites usuales. Use los que digan sus reactivos.</p>${field('Se anota desde', `<input id="eq-from" type="date" max="${today()}" value="${esc(e.from || today())}" class="${INP}">`)}</div>
      <div class="grid grid-cols-2 gap-3">${field('Próximo servicio (opcional)', `<input id="eq-due" type="date" value="${esc(nx)}" class="${INP}">`)}${field('Se repite cada (meses)', `<input id="eq-every" type="number" min="1" max="60" value="${esc(e.every || '')}" placeholder="12" class="${INP}">`)}</div></div>`, () => {
      const name = C.tidyText(val('eq-name')), temp = $('eq-temp').checked, min = val('eq-min') === '' ? null : C.parseTemp(val('eq-min')), max = val('eq-max') === '' ? null : C.parseTemp(val('eq-max')), every = Number(val('eq-every')) || 0;
      if (!name) return warn('Escriba el nombre del equipo.', 'eq-name');
      if (live().some(x => x.id !== e.id && C.normName(x.name) === C.normName(name))) return warn('Ya hay un equipo con ese nombre. Agregue un número: "Refrigerador 2".', 'eq-name');
      if (temp && ((val('eq-min') && min == null) || (val('eq-max') && max == null) || (min == null && max == null))) return warn('Escriba la temperatura mínima y la máxima.', 'eq-min');
      if (temp && min != null && max != null && min >= max) return warn('La mínima debe ser menor que la máxima.', 'eq-min');
      if (temp && (!val('eq-from') || val('eq-from') > today())) return warn('Elija desde qué día se anota, hoy o antes.', 'eq-from');
      const x = eq(id) || { id: C.randomId('eq'), createdAt: now() }, d = val('eq-due');
      Object.assign(x, { name, serial: val('eq-serial'), temp, kind: val('eq-kind'), every }, temp ? { min, max, from: val('eq-from') } : {});
      if (d !== nx) { const s = logs().filter(l => l.type === 'servicio' && l.eq === x.id && !l.void).sort((a, b) => (b.date + (b.at || '')).localeCompare(a.date + (a.at || '')))[0]; if (s) s.next = d; else x.due = d; }
      if (!gear().includes(x)) gear().push(x); done(`${name} guardado.`);
    }, 'Guardar');
    $('eq-temp').onchange = () => $('eq-box').classList.toggle('hidden', !$('eq-temp').checked);
    $('eq-kind').onchange = () => { const p = PRESET[$('eq-kind').value]; $('eq-min').value = p[1]; $('eq-max').value = p[2]; };
    if (e.id) extraButton(e.off ? 'Volver a usar' : 'Dar de baja', () => { closeModal(); if (e.off) { delete e.off; done('Equipo activo.'); return; } openConfirmModal('Dar de baja el equipo', 'Ya no se pide su temperatura ni su servicio. Lo anotado se conserva y se puede imprimir.', () => { e.off = true; done('Equipo dado de baja.'); }, 'Dar de baja'); });
  };
  /** One form for every fridge: she walks past them once. */
  F.tempNow = function (day) {
    const list = live().filter(e => e.temp); if (!list.length) { F.gearForm(); return; } day = typeof day === 'string' && day ? day : today();
    F.modal('Anotar temperaturas', `<div class="space-y-3"><div class="grid grid-cols-2 gap-3">${field('Día', `<input id="tp-date" type="date" max="${today()}" value="${esc(day)}" class="${INP}">`)}${field('Quién la tomó', `<input id="tp-by" type="text" autocomplete="off" value="${esc(meta.logBy || S().qcName || '')}" class="${INP}">`)}</div>
      ${list.map(e => `<div class="rounded-xl border border-slate-200 p-3" data-eq="${esc(e.id)}"><label class="flex items-center justify-between gap-3 text-sm font-semibold"><span>${esc(e.name)}<span class="block text-xs font-normal text-slate-600">${rangeText(e)}</span></span><span class="flex items-center gap-1"><input type="text" inputmode="${e.min != null && e.min >= 0 ? 'decimal' : 'text'}" autocomplete="off" class="tp-v w-24 px-3 py-2.5 rounded-xl border border-slate-300 text-lg text-right"> °C</span></label><p class="tp-msg text-sm font-semibold text-rose-700 mt-2 empty:hidden" role="status"></p><input type="text" maxlength="200" placeholder="¿Qué hizo? Ej. Cerré bien la puerta, revisé en 1 hora" aria-label="Qué hizo" class="tp-a hidden ${INP}"></div>`).join('')}
      <p class="text-xs text-slate-600">Deje vacío el que no revisó.</p></div>`, () => {
      const date = val('tp-date'), by = C.tidyText(val('tp-by')), out = []; let bad = null;
      if (!date || date > today()) return warn('Elija hoy o un día anterior.', 'tp-date'); if (!by) return warn('Escriba quién la tomó.', 'tp-by');
      document.querySelectorAll('#fm-body [data-eq]').forEach(b => { const i = b.querySelector('.tp-v'), a = b.querySelector('.tp-a'), e = eq(b.dataset.eq), v = C.parseTemp(i.value); if (bad || !i.value.trim() || !e) return; if (v == null) { bad = [i, `${e.name}: escriba solo el número, por ejemplo 4.5`]; return; } if (C.tempState(e, v) !== 'ok' && !a.value.trim()) { bad = [a, `${e.name} está fuera de rango: escriba qué hizo.`]; return; } out.push({ e, v, action: a.value.trim() }); });
      if (bad) { bad[0].focus(); return warn(bad[1]); } if (!out.length) return warn('Escriba al menos una temperatura.');
      const at = now(); out.forEach(({ e, v, action }) => logs().push(Object.assign({ id: C.randomId('log'), type: 'temp', eq: e.id, date, at, value: v, min: e.min, max: e.max, by, device: meta.deviceCode }, date === today() ? { time: new Date().toTimeString().slice(0, 5) } : { late: true }, action ? { action } : {})));
      meta.logBy = by; kvSet('meta', meta); done(`${plural(out.length, 'temperatura anotada', 'temperaturas anotadas')}.`);
    }, 'Guardar');
    $('fm-body').querySelectorAll('[data-eq]').forEach(b => { const i = b.querySelector('.tp-v'), a = b.querySelector('.tp-a'); i.addEventListener('input', () => { const v = C.parseTemp(i.value), s = v == null ? 'ok' : C.tempState(eq(b.dataset.eq), v); b.querySelector('.tp-msg').textContent = s === 'ok' ? '' : `${STATE[s]}, fuera de rango. Revise si los reactivos siguen sirviendo.`; a.classList.toggle('hidden', s === 'ok'); }); });
    $('fm-body').querySelector('.tp-v').focus();
  };
  F.logVoid = function (id) {
    const l = logs().find(x => x.id === id); if (!l || l.void) return;
    F.modal('Anular un registro', `<p class="text-sm mb-3">No se borra: en la hoja sale tachado con el motivo.</p>${field('Motivo', `<input id="lv-why" type="text" maxlength="120" placeholder="Ej. Me equivoqué al escribir" class="${INP}">`)}`, () => { if (!val('lv-why')) return warn('Escriba el motivo.', 'lv-why'); l.void = { at: now(), why: val('lv-why') }; done('Registro anulado.'); }, 'Anular');
  };
  F.gearService = function (id) {
    const e = eq(id); if (!e) return; const nx = C.nextService(e, logs()), sug = () => ['Mantenimiento', 'Calibración'].includes(val('sv-what')) && e.every && val('sv-date') ? C.plusMonths(val('sv-date'), e.every) : ['Mantenimiento', 'Calibración'].includes(val('sv-what')) ? '' : nx;
    F.modal(`Servicio de ${e.name}`, `<div class="space-y-3"><div class="grid grid-cols-2 gap-3">${field('Qué se hizo', `<select id="sv-what" class="${INP}">${['Mantenimiento', 'Calibración', 'Reparación', 'Limpieza', 'Otro'].map(x => `<option>${x}</option>`).join('')}</select>`)}${field('Día', `<input id="sv-date" type="date" max="${today()}" value="${today()}" class="${INP}">`)}</div>${field('Quién lo hizo', `<input id="sv-by" type="text" autocomplete="off" class="${INP}">`)}${field('Detalle (opcional)', `<input id="sv-note" type="text" maxlength="300" class="${INP}">`)}${field('Próximo servicio', `<input id="sv-next" type="date" class="${INP}">`)}<p class="text-xs text-slate-600">Se avisa 15 días antes. Si lo pagó, regístrelo también en Gastos del local.</p></div>`, () => {
      const date = val('sv-date'), by = C.tidyText(val('sv-by')), next = val('sv-next'); if (!date || date > today()) return warn('Elija hoy o un día anterior.', 'sv-date'); if (!by) return warn('Escriba quién lo hizo.', 'sv-by'); if (next && next <= date) return warn('El próximo servicio debe ser después de este.', 'sv-next');
      logs().push({ id: C.randomId('log'), type: 'servicio', eq: id, date, at: now(), what: val('sv-what'), by, note: val('sv-note'), next, device: meta.deviceCode }); done(`Servicio anotado.${next ? ` El próximo es el ${dayText(next)}.` : ''}`);
    }, 'Guardar');
    const put = () => { $('sv-next').value = sug(); }; $('sv-what').onchange = put; $('sv-date').onchange = put; put();
  };
  F.dayClosed = function (date, on) {
    if (on) logs().push({ id: C.randomId('log'), type: 'cerrado', eq: '*', date, at: now(), device: meta.deviceCode }); else state.logs = logs().filter(l => !(l.type === 'cerrado' && l.date === date));
    done(on ? 'Marcado: ese día no se abrió.' : 'Quitado.');
  };
  F.tempSheet = function (id, m) {
    const e = eq(id); if (!e) return; m = m || today().slice(0, 7); const r = C.tempMonth(e, logs(), m, today(), closed()), miss = r.days.filter(d => d.state === 'falta'), shut = r.days.filter(d => logs().some(l => l.type === 'cerrado' && l.date === d.date));
    const modal = F.modal(`Hoja de ${e.name}`, `<div class="space-y-3">${field('Mes', `<input id="ts-month" type="month" max="${today().slice(0, 7)}" value="${m}" class="${INP}">`)}<p class="text-sm">Anotados <strong>${r.done} de ${r.expected}</strong> días. ${r.out ? `${plural(r.out, 'día')} fuera de rango.` : 'Ninguno fuera de rango.'}</p>
      ${miss.length ? `<div class="rounded-xl bg-amber-50 border border-amber-300 p-3 text-sm text-amber-950"><p class="font-bold">${plural(miss.length, 'día')} sin anotar</p><p class="text-xs mb-1">Saldrán como "Sin registro". Si la tiene en papel, anótela. Si no se abrió, márquelo.</p><ul class="max-h-48 overflow-y-auto">${miss.map(d => `<li class="flex items-center justify-between gap-2 py-1"><span>${esc(dayText(d.date))}</span><span class="flex gap-3 text-xs font-semibold"><button type="button" class="underline py-1" onclick="Features.tempNow('${d.date}')">Anotar</button><button type="button" class="underline py-1" data-shut="${d.date}">No se abrió</button></span></li>`).join('')}</ul></div>` : ''}
      ${shut.length ? `<p class="text-xs text-slate-600">No se abrió: ${shut.map(d => `${dmy(d.date).slice(0, 5)} <button type="button" class="underline" data-open="${d.date}">quitar</button>`).join(', ')}</p>` : ''}</div>`, () => { F.printHTML(F.tempSheetHTML(id, m)); }, 'Imprimir o PDF');
    $('ts-month').onchange = x => { if (x.target.value) F.tempSheet(id, x.target.value); };
    modal.querySelectorAll('[data-shut],[data-open]').forEach(b => { b.onclick = () => { F.dayClosed(b.dataset.shut || b.dataset.open, !!b.dataset.shut); F.tempSheet(id, m); }; });
  };
  F.tempSheetHTML = function (id, m) {
    const e = eq(id), r = C.tempMonth(e, logs(), m, today(), closed()), TXT = { falta: 'Sin registro', cerrado: 'No se abrió', hoy: '', futuro: '', antes: 'Aún no se anotaba' };
    const line = (d, l, i) => { const v = `${l.value} °C`, s = C.tempState(of(l), l.value); return `<tr><td>${i ? '' : Number(d.date.slice(8))}</td><td>${l.time || ''}</td><td>${l.void ? `<s>${v}</s>` : `<strong>${v}</strong>`}</td><td>${l.void ? 'Anulado' : STATE[s]}</td><td>${esc([l.void ? l.void.why : l.action, l.late ? `Se capturó el ${dmy(localDateStr(new Date(l.at)))}` : ''].filter(Boolean).join('. '))}</td><td>${esc(l.by || '')}</td></tr>`; };
    return `${CSS}<div class="bz" style="font-size:8.6pt;line-height:1.2">${head()}<h2>Registro de temperatura, ${monthText(m)}</h2><p><strong>${esc(e.name)}</strong>${e.serial ? ` · ${esc(e.serial)}` : ''} · Rango permitido: ${rangeText(e)}</p>
      <table><thead><tr><th>Día</th><th>Hora</th><th>Temperatura</th><th>Estado</th><th>Qué se hizo u observaciones</th><th>Quién la tomó</th></tr></thead><tbody>${r.days.map(d => d.readings.map((l, i) => line(d, l, i)).join('') + (d.readings.some(l => !l.void) ? '' : `<tr><td>${d.readings.length ? '' : Number(d.date.slice(8))}</td><td></td><td colspan="4">${TXT[d.state]}</td></tr>`)).join('')}</tbody></table>
      <p style="margin-top:2mm">Días anotados: ${r.done} de ${r.expected}. Fuera de rango: ${r.out}. Sin registro: ${r.missing}. Impreso el ${dmy(today())}.</p><p class="sg" style="margin-top:9mm">${esc(S().qcName || '')}<br>Responsable sanitario</p></div>`;
  };
  const services = id => logs().filter(l => l.type === 'servicio' && (!id || l.eq === id)).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  F.serviceHTML = () => `${CSS}<div class="bz">${head()}<h2>Mantenimiento y calibración de equipos</h2><table><thead><tr><th>Equipo</th><th>Marca, modelo o serie</th><th>Próximo servicio</th></tr></thead><tbody>${gear().map(e => `<tr><td>${esc(e.name)}${e.off ? ' (de baja)' : ''}</td><td>${esc(e.serial || '')}</td><td>${e.off ? '' : dmy(C.nextService(e, logs())) || 'Sin fecha'}</td></tr>`).join('')}</tbody></table>
    <h2>Servicios hechos</h2><table><thead><tr><th>Fecha</th><th>Equipo</th><th>Qué se hizo</th><th>Detalle</th><th>Quién</th></tr></thead><tbody>${services().map(l => `<tr><td>${dmy(l.date)}</td><td>${esc((eq(l.eq) || {}).name || '')}</td><td>${l.void ? `<s>${esc(l.what)}</s>` : esc(l.what)}</td><td>${esc(l.void ? `Anulado: ${l.void.why}` : l.note || '')}</td><td>${esc(l.by || '')}</td></tr>`).join('') || '<tr><td colspan="5">Ninguno registrado.</td></tr>'}</tbody></table><p style="margin-top:2mm">Impreso el ${dmy(today())}.</p><p class="sg">${esc(S().qcName || '')}<br>Responsable sanitario</p></div>`;
  F.servicePrint = () => F.printHTML(F.serviceHTML());
  F.gearHistory = function (id) {
    const e = eq(id); if (!e) return; const l = logs().filter(x => x.eq === id).sort((a, b) => (b.date + (b.at || '')).localeCompare(a.date + (a.at || ''))).slice(0, 60);
    F.modal(`Historial de ${e.name}`, l.length ? `<ul class="divide-y divide-slate-100 text-sm">${l.map(x => `<li class="py-2 flex justify-between gap-3"><span class="${x.void ? 'line-through text-slate-500' : ''}">${dmy(x.date)}${x.time ? ` ${x.time}` : ''} · ${x.type === 'temp' ? `<strong>${x.value} °C</strong>${C.tempState(of(x), x.value) === 'ok' ? '' : ` ${STATE[C.tempState(of(x), x.value)]}`}` : `<strong>${esc(x.what)}</strong>`} · ${esc([x.by, x.action || x.note].filter(Boolean).join(' · '))}</span>${x.void ? '<span class="text-xs">anulado</span>' : `<button type="button" class="underline text-xs" onclick="Features.logVoid('${esc(x.id)}')">Anular</button>`}</li>`).join('')}</ul>` : '<p class="text-sm">Nada anotado todavía.</p>', () => {}, 'Cerrar'); $('fm-cancel').classList.add('hidden');
  };
  function renderLog() {
    const d = due(); badge('badge-log', d.length); if (!open('tab-log')) return;
    const temps = d.filter(x => x.kind === 'temp'), any = live().some(e => e.temp), row = e => { const last = e.temp && logs().filter(l => l.type === 'temp' && l.eq === e.id && !l.void).sort((a, b) => (b.date + (b.at || '')).localeCompare(a.date + (a.at || '')))[0], nx = C.nextService(e, logs()), s = d.find(x => x.kind === 'servicio' && x.id === e.id), st = last && C.tempState(of(last), last.value);
      return `<li class="py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-2"><div><p class="font-semibold text-slate-900">${esc(e.name)}${e.off ? ' <span class="text-xs font-normal text-slate-600">(de baja)</span>' : ''}</p>${e.temp ? `<p class="text-sm">${last ? `<strong class="${st === 'ok' ? 'text-emerald-700' : 'text-rose-700'}">${last.value} °C</strong> ${last.date === today() ? `hoy${last.time ? ` a las ${last.time}` : ''}` : `el ${dmy(last.date)}`}${st === 'ok' ? '' : ', fuera de rango'}` : 'Sin temperaturas todavía'} <span class="text-xs text-slate-600">(${rangeText(e)})</span></p>` : ''}${e.off ? '' : `<p class="text-xs ${s && s.days < 0 ? 'text-rose-700 font-semibold' : 'text-slate-600'}">${nx ? `Próximo servicio: ${dmy(nx)}${s && s.days < 0 ? ', vencido' : ''}` : 'Sin fecha de servicio'}</p>`}</div>
      <div class="flex flex-wrap gap-2 shrink-0">${e.temp ? btn('tempSheet', e.id, 'Hoja del mes') : ''}${e.off ? '' : btn('gearService', e.id, 'Anotar servicio')}${btn('gearHistory', e.id, 'Historial')}${btn('gearForm', e.id, 'Cambiar')}</div></li>`; };
    $('log-root').innerHTML = `<div class="flex flex-wrap gap-2">${any ? `<button type="button" class="${MAIN}" onclick="Features.tempNow()"><i class="fa-solid fa-temperature-half mr-1"></i> Anotar temperaturas</button>` : ''}<button type="button" class="${any ? SOFT : MAIN}" onclick="Features.gearForm()"><i class="fa-solid fa-plus mr-1"></i> Nuevo equipo</button>${gear().length ? `<button type="button" class="${SOFT}" onclick="Features.servicePrint()"><i class="fa-solid fa-print mr-1"></i> Imprimir servicios</button>` : ''}</div>
      ${temps.length ? `<p class="rounded-xl bg-amber-50 border border-amber-300 text-amber-950 text-sm px-3 py-2"><strong>Falta la temperatura de hoy:</strong> ${esc(temps.map(x => x.name).join(', '))}.</p>` : ''}
      ${card('Equipos', '', gear().length ? `<ul class="divide-y divide-slate-100">${gear().slice().sort((a, b) => !!a.off - !!b.off || !!b.temp - !!a.temp || a.name.localeCompare(b.name, 'es')).map(row).join('')}</ul>` : '<p class="text-sm text-slate-600 py-3">Agregue su refrigerador y sus equipos. La app pide la temperatura cada día que abre, avisa cuándo toca servicio e imprime la hoja para una inspección.</p>')}`;
  }

  // ==================== HOME AND REDRAW ====================
  F.bizStrip = function () {
    const d = due(), t = d.filter(x => x.kind === 'temp').length, s = d.length - t, b = toBill().length, q = toFollow().length;
    const chip = (fn, icon, text) => `<button type="button" onclick="${fn}" class="flex-1 min-w-[230px] text-left text-sm rounded-xl bg-teal-50 border border-teal-200 text-teal-950 px-3 py-2"><i class="fa-solid ${icon}"></i> ${text}</button>`;
    const l = [t && chip('Features.tempNow()', 'fa-temperature-half', `Falta anotar ${plural(t, 'temperatura')} de hoy`), s && chip("switchTab('log')", 'fa-screwdriver-wrench', `${plural(s, 'equipo')} con servicio próximo o vencido`), b && chip("switchTab('companies')", 'fa-building', `${plural(b, 'estado')} de cuenta por entregar`), q && chip("switchTab('quotes')", 'fa-comments-dollar', `${plural(q, 'cotización', 'cotizaciones')} por preguntar`)].filter(Boolean);
    return l.length ? `<div class="flex flex-wrap gap-2">${l.join('')}</div>` : '';
  };
  F.companiesOwed = () => C.companyDebts(state.orders, state.payments, firms());
  F.renderBiz = function () {
    [['Cotizaciones', renderQuotes], ['Empresas', renderFirms], ['Bitácora', renderLog], ['¿Quién paga?', F.dealRender]].forEach(([n, fn]) => { try { fn(); } catch (e) { reportUIError(n, e); } });
  };

  // ==================== DEMO ====================
  F.demoBiz = function (orders, payments, ago) {
    const e1 = { id: 'emp_demo_1', name: 'Colegio Demo Las Lomas', contact: 'Directora Demo', phone: '2281000921', pct: 15, prices: {}, pays: 'empresa', createdAt: now() }, e2 = { id: 'emp_demo_2', name: 'Dr. Demo Medina', pct: 10, prices: {}, pays: 'paciente', createdAt: now() };
    const pick = orders.filter(o => o.date >= ago(70) && o.status !== 'Cancelada' && !C.hasHiv(o, cat())).filter((o, i) => i % 5 === 2).slice(0, 16);
    pick.forEach(o => { o.prices = C.companyPrices(e1, o.tests, cat()); o.total = C.orderPrice(o.tests, cat(), { prices: o.prices }).total + (o.homeDraw ? Number(state.settings.homeDrawFee || 0) : 0); Object.assign(o, { companyId: e1.id, billTo: e1.id, billName: e1.name }); for (let i = payments.length - 1; i >= 0; i--) if (payments[i].orderId === o.id) payments.splice(i, 1); });
    if (pick.length) payments.push({ id: 'pay_demo_emp1', companyId: e1.id, companyName: e1.name, date: ago(5), time: ago(5) + 'T11:00:00', amount: Math.round(pick.slice(0, 5).reduce((s, o) => s + o.total, 0)), method: 'Transferencia', device: 'DEMO' });
    const mk = (k, days, tests, x) => { tests = tests.filter(test); const prices = Object.fromEntries(tests.map(t => [t, test(t).price])), p = C.orderPrice(tests, cat(), { prices }); return Object.assign({ id: 'cot_demo_' + k, date: ago(days), at: ago(days) + 'T10:00:00', until: C.plusDays(ago(days), 15), sentAt: ago(days) + 'T16:00:00.000Z', name: 'Cotización Demo ' + k, phone: '228100093' + k, tests, prices, promo: null, companyId: '', home: false, fee: 0, subtotal: p.subtotal, discount: 0, total: p.total }, x); };
    const q = [mk(1, 0, ['qs6', 'bh']), mk(2, 1, ['lipidos']), mk(3, 5, ['tiroideo']), mk(4, 40, ['bh', 'ego']), mk(5, 20, ['pkg_adulto']), mk(6, 25, ['hba1c', 'glucosa'])];
    [4, 5].forEach(k => { const x = q[k - 1], o = orders.find(o => o.date >= x.date && o.date <= x.until && o.status !== 'Cancelada' && !o.quoteId && !o.billTo); if (o) { o.quoteId = x.id; Object.assign(x, { name: o.patientName, phone: o.phone, tests: o.tests.slice(), prices: Object.fromEntries(o.tests.map(t => [t, (test(t) || {}).price || 0])), total: o.total }); } });
    const g = (k, x) => Object.assign({ id: 'eq_demo_' + k, createdAt: now() }, x), G = [g(1, { name: 'Refrigerador de reactivos (demo)', temp: true, kind: 'refri', min: 2, max: 8, from: ago(45), every: 12, due: C.plusDays(today(), 9) }), g(2, { name: 'Congelador de sueros (demo)', temp: true, kind: 'congelador', min: -25, max: -15, from: ago(45), every: 0 }), g(3, { name: 'Centrífuga (demo)', serial: 'Serie 4471', temp: false, every: 6 })], L = [], shut = closed();
    for (let d = 45; d > 0; d--) { const date = ago(d); if (shut.includes(new Date(date + 'T12:00:00').getDay()) || d === 13) continue; [[1, 4.2], [2, -20]].forEach(([k, b]) => { const hot = k === 1 && d === 22, v = hot ? 9.6 : Math.round((b + Math.sin(d * k) * 1.4) * 10) / 10, e = G[k - 1]; L.push(Object.assign({ id: `log_demo_${k}_${d}`, type: 'temp', eq: e.id, date, at: date + 'T14:10:00.000Z', time: '08:10', value: v, min: e.min, max: e.max, by: S().qcName, device: 'DEMO' }, hot ? { action: 'Puerta mal cerrada. A la hora marcó 4.8 °C.' } : {})); }); }
    L.push({ id: 'log_demo_s1', type: 'servicio', eq: G[2].id, date: ago(200), at: ago(200) + 'T17:00:00.000Z', what: 'Mantenimiento', by: 'Técnico Demo', note: 'Cambio de carbones', next: C.plusMonths(ago(200), 6), device: 'DEMO' });
    return { quotes: q, companies: [e1, e2], equipment: G, logs: L };
  };
})();
