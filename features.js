/*
 * Zigma Laboratorios — v3.3 features (loaded after the main script; uses its globals:
 * state, saveState, applyState, renderAll, esc, C, showToast, formatMXN, meta, kvSet, idb, localDateStr…).
 *   Payments + caja · Pacientes (historial y tendencias) · Editor de rangos · Caducidad de insumos
 *   PDF para WhatsApp · Reporte por médico · PIN de bloqueo · Carpeta de sincronización (PC)
 */
(function () {
  'use strict';
  const F = window.Features = {};
  const $ = id => document.getElementById(id);
  const money = v => (Number(v) < 0 ? '−' : '') + formatMXN(Math.abs(Number(v) || 0));
  const money2 = v => (Number(v) < 0 ? '−' : '') + '$' + Math.abs(Number(v) || 0).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const METHODS = ['Efectivo', 'Transferencia', 'Tarjeta'];
  const INP = 'w-full px-3 py-1.5 rounded-lg border border-slate-300 text-sm outline-none focus:ring-2 focus:ring-brand-600';
  const LBL = 'block text-xs font-semibold text-slate-700 mb-1 mt-2';
  const BTN = 'text-xs font-semibold px-3 py-2 rounded-lg transition';
  // NOM / report settings added in v3.9. Read through these defaults instead of writing them into state:
  // writing them on load would re-stamp settings on every device and could overwrite a newer edit when syncing.
  F.NOM_DEFAULTS = { logo: 'original', promos: [], mapCity: 'Xalapa, Veracruz', avisoFuncionamiento: '', methodNote: 'según los métodos de este laboratorio',
    legalFooter: 'Los resultados deben ser interpretados por su médico tratante.', printNomNotes: true, printFlags: false, privacyNotice: '', pediatricWarning: true, deltaPct: 30, signature: '' };
  F.S = () => Object.assign({}, F.NOM_DEFAULTS, state.settings);
  const fmtDT = F.fmtDT = iso => { const d = new Date(iso); return isNaN(d) ? '' : `${localDateStr(d)} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  const today = () => localDateStr();

  // ==================== generic modal ====================
  function formModal(title, bodyHtml, onSave, saveLabel, wide) {
    let m = $('feature-modal');
    if (!m) {
      m = document.createElement('div');
      m.id = 'feature-modal';
      m.className = 'fixed inset-0 z-50 bg-slate-900/60 hidden items-center justify-center p-4 no-print';
      document.body.appendChild(m);
    }
    m.innerHTML = `
      <div class="bg-white rounded-2xl shadow-2xl w-full ${wide ? 'max-w-5xl' : 'max-w-md'} max-h-[90vh] flex flex-col">
        <div class="px-5 py-4 border-b border-slate-100 font-bold text-slate-900">${esc(title)}</div>
        <div class="px-5 py-3 overflow-y-auto flex-1" id="fm-body">${bodyHtml}</div>
        <div class="px-5 py-3 border-t border-slate-100 flex justify-end gap-2">
          <button type="button" id="fm-cancel" class="${BTN} bg-slate-100 text-slate-700">Cancelar</button>
          <button type="button" id="fm-save" class="${BTN} bg-brand-700 hover:bg-brand-800 text-white">${esc(saveLabel || 'Guardar')}</button>
        </div>
      </div>`;
    const close = () => { m.classList.add('hidden'); m.classList.remove('flex'); };
    m.querySelector('#fm-cancel').onclick = close;
    m.querySelector('#fm-save').onclick = async () => { if ((await onSave()) !== false) close(); };
    m.classList.remove('hidden'); m.classList.add('flex');
    return m;
  }

  F.modal = formModal;

  // ==================== 1. PAYMENTS + CAJA ====================
  // Paid-per-order map reused until the payments change (new array, new length, or any save).
  let paidCache = null;
  F.invalidatePaid = () => { paidCache = null; };
  F.balance = o => {
    const p = state.payments || [];
    if (!paidCache || paidCache.ref !== p || paidCache.len !== p.length) paidCache = { ref: p, len: p.length, map: C.paidByOrder(p) };
    return C.balanceOf(o, p, paidCache.map);
  };
  F.paidOf = o => (state.payments || []).filter(p => p.orderId === o.id).reduce((s, p) => s + (Number(p.amount) || 0), 0);

  function addPayment(orderId, amount, method, when) {
    state.payments.push({ id: C.randomId('pay'), orderId, date: (when && when.date) || today(), time: (when && when.iso) || new Date().toISOString(),
      amount: Math.round(Number(amount) * 100) / 100, method, device: meta.deviceCode });
  }

  /** Called by createOrder() before the order is saved. */
  F.onCreateOrder = function (order) {
    order.payTracked = true;
    if ($('pos-pid')?.value) order.pid = $('pos-pid').value;
    F.resetPerson();
    F.takeConsent(order); F.takeSheet(order);
    const raw = String($('pos-paid')?.value ?? '').trim();
    const amt = order.billTo ? 0 : raw === '' ? order.total : Math.max(0, Math.min(order.total, Number(raw) || 0));
    if (amt > 0) addPayment(order.id, amt, $('pos-paymethod')?.value || 'Efectivo', order.sheet ? { date: order.date, iso: order.createdAt } : null);
    if ($('pos-paid')) $('pos-paid').value = '';
  };

  F.payDialog = function (orderId) {
    const o = state.orders.find(x => x.id === orderId); if (!o) return;
    const bal = F.balance(o);
    formModal(`Registrar pago · ${o.id}`, `
      <p class="text-sm text-slate-700">${esc(o.patientName)} · Total ${money(o.total)} · Pagado ${money(F.paidOf(o))}</p>
      <p class="text-sm font-bold text-rose-700 mt-1">Saldo: ${money(bal)}</p>
      <label class="${LBL}">Monto recibido (MXN)</label><input id="fm-amount" type="number" min="1" step="1" value="${bal}" class="${INP}">
      <label class="${LBL}">Forma de pago</label><select id="fm-method" class="${INP}">${METHODS.map(m => `<option>${m}</option>`).join('')}</select>`,
      () => {
        const a = Number($('fm-amount').value) || 0;
        if (a <= 0) { showToast('Escribe un monto mayor a 0.', 'warning'); return false; }
        addPayment(o.id, a, $('fm-method').value);
        saveState(); renderAll(); if (state.selectedOrderId === o.id) renderResultsWorkspace();
        showToast(`Pago de ${money(a)} registrado.`);
      }, 'Registrar pago');
  };

  F.balanceBadge = function (o) {
    const b = F.balance(o);
    if (o.billTo && !C.isCancelled(o)) return `<span class="text-[11px] font-bold bg-slate-200 text-slate-800 px-1.5 py-0.5 rounded-full ml-1">Paga ${esc(F.payerName(o))}</span>`;
    return b > 0 ? `<span class="text-[11px] font-bold bg-rose-100 text-rose-700 px-1.5 py-0.5 rounded-full ml-1">Debe ${money(b)}</span>` : '';
  };

  function renderCash() {
    const el = $('cash-content'); if (!el) return;
    const day = $('cash-day')?.value || today();
    const close = C.cashClose(state.payments, day);
    const pays = state.payments.filter(p => p.date === day).sort((a, b) => (b.time || '').localeCompare(a.time || ''));
    const owed = state.orders.map(o => ({ o, b: F.balance(o) })).filter(x => x.b > 0).sort((a, b) => (a.o.date || '').localeCompare(b.o.date || ''));
    const totalOwed = owed.reduce((s, x) => s + x.b, 0) + F.companiesOwed().reduce((s, x) => s + x.balance, 0);
    const firms = F.companiesOwed();
    el.innerHTML = `
      <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div class="bg-white rounded-2xl p-4 border border-slate-200"><p class="text-xs text-slate-500">Cobrado el ${esc(day)}</p><p class="text-2xl font-extrabold text-emerald-700">${money(close.total)}</p><p class="text-xs text-slate-500">${close.count} pago(s)</p></div>
        ${METHODS.map(m => `<div class="bg-white rounded-2xl p-4 border border-slate-200"><p class="text-xs text-slate-500">${m}</p><p class="text-xl font-bold text-slate-900">${money(close.byMethod[m] || 0)}</p></div>`).join('')}
      </div>
      <div class="grid grid-cols-1 lg:grid-cols-2 gap-4 mt-4">
        <div class="bg-white rounded-2xl border border-slate-200 overflow-hidden">
          <div class="px-4 py-3 border-b border-slate-100 flex justify-between items-center"><h3 class="font-bold text-sm">Pagos del día</h3>
            <div class="flex gap-2"><button onclick="Features.cashCSV()" class="${BTN} bg-emerald-600 text-white"><i class="fa-solid fa-file-excel"></i> CSV</button>
            <button onclick="Features.cashWhatsApp()" class="${BTN} bg-slate-800 text-white"><i class="fa-brands fa-whatsapp"></i> Enviarme el corte</button></div></div>
          <table class="w-full text-sm"><tbody>${pays.map(p => `<tr class="border-b border-slate-100"><td class="px-4 py-2 text-xs text-slate-500">${new Date(p.time || p.date).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}</td><td class="px-2 py-2 font-mono text-xs hidden sm:table-cell">${esc(p.orderId || 'Empresa')}</td><td class="px-2 py-2">${esc(F.payName(p))}</td><td class="px-2 py-2 text-xs">${esc(p.method)}</td><td class="px-4 py-2 text-right font-bold">${money(p.amount)}</td></tr>`).join('') || '<tr><td class="px-4 py-6 text-center text-xs text-slate-500">Sin pagos este día.</td></tr>'}</tbody></table>
        </div>
        <div class="bg-white rounded-2xl border border-slate-200 overflow-hidden">
          <div class="px-4 py-3 border-b border-slate-100 flex justify-between"><h3 class="font-bold text-sm">Por cobrar</h3><span class="text-sm font-bold text-rose-700">${money(totalOwed)}</span></div>
          <div class="divide-y divide-slate-100">${firms.map(x => `<div class="px-4 py-2 flex items-center justify-between gap-2"><div class="min-w-0"><p class="text-sm font-semibold truncate">${esc(x.name)}</p><p class="text-xs text-slate-500">Empresa, cuenta del mes</p></div><div class="flex items-center gap-2"><span class="text-sm font-bold text-rose-700">${money(x.balance)}</span><button onclick="Features.companyPay('${esc(x.id)}')" class="${BTN} bg-brand-700 text-white">Cobrar</button></div></div>`).join('')}${owed.map(x => `<div class="px-4 py-2 flex items-center justify-between gap-2"><div class="min-w-0"><p class="text-sm font-semibold truncate">${esc(x.o.patientName)}</p><p class="text-xs text-slate-500 font-mono">${esc(x.o.id)} · ${esc(x.o.date)}</p></div><div class="flex items-center gap-2"><span class="text-sm font-bold text-rose-700">${money(x.b)}</span><button onclick="Features.payDialog('${esc(x.o.id)}')" class="${BTN} bg-brand-700 text-white">Cobrar</button></div></div>`).join('') || (firms.length ? '' : '<p class="px-4 py-6 text-center text-xs text-slate-500">Nadie debe. 🎉</p>')}</div>
        </div>
      </div>`;
  }
  F.cashCSV = function () {
    const day = $('cash-day')?.value || today();
    const rows = state.payments.filter(p => p.date === day).map(p => [p.date, p.time ? new Date(p.time).toLocaleTimeString('es-MX') : '', p.orderId || 'Empresa', F.payName(p), p.method, p.amount, p.device || '']);
    downloadBlob(C.toCSV([['Fecha', 'Hora', 'Folio', 'Paciente', 'Forma de pago', 'Monto', 'Equipo'], ...rows]), 'text/csv;charset=utf-8;', `Zigma_Laboratorios_Corte_${day}.csv`);
  };
  /** Opens WhatsApp with a message, or says why not (no phone, short number). Returns true when opened. */
  F.waOpen = function (phone, msg, who) {
    const ph = C.phoneDigits(phone);
    if (!ph) { showToast(`${who ? who + ': ' : ''}no hay un WhatsApp válido de 10 dígitos${String(phone || '').trim() ? ' ("' + String(phone).trim() + '")' : ''}. Corrija el teléfono en la orden.`, 'warning'); return false; }
    window.open(`https://wa.me/52${ph}?text=${encodeURIComponent(msg)}`, '_blank');
    return true;
  };
  F.cashWhatsApp = function () {
    const day = $('cash-day')?.value || today();
    const c = C.cashClose(state.payments, day);
    const msg = `*Corte de caja ${day}* — ${state.settings.labName}\nTotal: ${money(c.total)} (${c.count} pagos)\n` + METHODS.map(m => `• ${m}: ${money(c.byMethod[m] || 0)}`).join('\n');
    F.waOpen(state.settings.phone, msg, 'Teléfono del laboratorio');
  };

  // ==================== 2. PACIENTES ====================
  let selectedPatient = null;
  function renderPatients() {
    const list = $('patients-list'); if (!list) return;
    const q = ($('patients-search')?.value || '').toLowerCase();
    const pts = C.groupPatients(state.orders).filter(p => C.searchMatch(q, [p.name], p.phone));
    list.innerHTML = pts.slice(0, 300).map(p => {
      const owed = p.visits.reduce((s, o) => s + F.balance(o), 0);
      return `<button onclick="Features.showPatient('${esc(p.key)}')" class="w-full text-left p-3 hover:bg-slate-50 ${selectedPatient === p.key ? 'bg-teal-50/70 border-l-4 border-brand-700' : ''}">
        <p class="font-semibold text-sm text-slate-900 truncate">${esc(p.name)}${owed > 0 ? ` <span class="text-[11px] font-bold text-rose-700">debe ${money(owed)}</span>` : ''}</p>
        <p class="text-xs text-slate-500">${p.visits.length} visita(s) · última ${esc(p.lastDate)} · ${esc(p.phone || 'sin tel.')}</p></button>`;
    }).join('') || '<p class="p-6 text-center text-xs text-slate-500">Sin pacientes.</p>';
    if (selectedPatient) F.showPatient(selectedPatient, true);
  }

  function sparkline(values) {
    if (values.length < 2) return '';
    const w = 120, h = 28, min = Math.min(...values), max = Math.max(...values), span = (max - min) || 1;
    const pts = values.map((v, i) => `${(i / (values.length - 1) * w).toFixed(1)},${(h - 3 - (v - min) / span * (h - 6)).toFixed(1)}`).join(' ');
    return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" class="inline-block"><polyline points="${pts}" fill="none" stroke="#0f766e" stroke-width="2"/></svg>`;
  }

  // Phones show list and detail stacked: after a tap, scroll to the detail (and the detail has a way back).
  F.jumpTo = function (id) {
    if (window.innerWidth >= 1024) return;
    const el = $(id); if (!el) return;
    el.style.scrollMarginTop = '76px';
    setTimeout(() => el.scrollIntoView({ behavior: 'smooth', block: 'start' }), 30);
  };
  // Family sharing one phone: show who else uses it (they stay separate patients).
  F.samePhoneLine = function (p) {
    if (!C.phoneDigits(p.phone)) return '';
    const others = C.groupPatients(state.orders).filter(x => x.phone === p.phone && x.key !== p.key);
    return others.length ? `<p class="text-xs text-slate-600 mt-1"><i class="fa-solid fa-phone"></i> Mismo teléfono: ${others.map(x => `<button type="button" class="underline" onclick="Features.showPatient('${esc(x.key)}')">${esc(x.name)}</button>`).join(', ')}</p>` : '';
  };
  // Ages that cannot be one person (8 and 41 a few months apart): offer to split the history.
  F.mixedPeopleWarning = function (p) {
    const cl = C.ageClusters(p.visits); if (cl.length < 2) return '';
    const desc = cl.map(c => `${C.ageText(c[0].age)} (${c.length} visita${c.length > 1 ? 's' : ''})`).join(' y ');
    return `<div class="mt-2 rounded-xl border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-900"><strong>¿Dos personas con el mismo nombre?</strong> Este historial tiene edades que no coinciden: ${esc(desc)}.
      <button type="button" onclick="Features.splitByAge('${esc(p.key)}')" class="ml-1 font-bold underline">Separar en ${cl.length} pacientes</button></div>`;
  };
  F.splitByAge = function (key) {
    const p = C.groupPatients(state.orders).find(x => x.key === key); if (!p) return;
    const cl = C.ageClusters(p.visits); if (cl.length < 2) return;
    openConfirmModal('Separar pacientes', `Se separarán ${cl.length} historiales por edad (${cl.map(c => C.ageText(c[0].age)).join(', ')}). Las órdenes, pagos y resultados no cambian; solo dejan de mezclarse en Pacientes y en las gráficas.`, () => {
      const latest = p.visits[0];
      cl.forEach(c => { if (c.includes(latest)) return; const pid = C.randomId('per'); c.forEach(o => { o.pid = pid; }); });
      saveState(); selectedPatient = null; renderAll(); showToast(`Listo: ${cl.length} pacientes separados.`);
    }, 'Separar');
  };
  /** createOrder() asks this before saving: which existing person is it, when name and phone are not enough. */
  F.personReady = function (cand) {
    const box = $('pos-pid'); if (!box) return true;
    if (box.dataset.decided === '1') return true;
    const choices = C.samePersonChoices(state.orders, cand);
    if (!choices.length) return true;
    // Pre-select the person whose age fits, so a quick "Continuar" never creates a duplicate by habit.
    const fits = choices.find(c => C.ageClusters(c.visits.concat([Object.assign({}, cand)])).length === 1) || null;
    const row = (val, title, sub, checked) => `<label class="flex items-start gap-2 p-2.5 rounded-xl border border-slate-200 mb-2 cursor-pointer"><input type="radio" name="fm-person" value="${esc(val)}" ${checked ? 'checked' : ''} class="mt-1"><span><strong>${esc(title)}</strong><span class="block text-xs text-slate-600">${esc(sub)}</span></span></label>`;
    formModal('¿Es la misma persona?', `<p class="text-sm text-slate-700 mb-3">Ya hay ${choices.length > 1 ? 'pacientes' : 'un paciente'} con el nombre <strong>${esc(cand.patientName)}</strong>${C.phoneDigits(cand.phone) ? ' y el mismo teléfono' : ' sin teléfono'}. Ahora escribió ${esc(C.ageText(cand.age))}.</p>` +
      choices.map(c => row('pid:' + (c.pid || ''), `Sí, es ${c.name}`, `${C.ageText(c.age)} · última visita ${c.lastDate} · ${c.visits.length} visita(s)`, c === fits)).join('') +
      row('new', 'No, es otra persona', 'Se guarda aparte: sus resultados no se mezclan.', !fits), () => {
        const v = (document.querySelector('input[name="fm-person"]:checked') || {}).value || 'new';
        box.value = v === 'new' ? C.randomId('per') : v.slice(4); box.dataset.decided = '1';
        setTimeout(() => F.personThen(), 0);
      }, 'Continuar');
    return false;
  };
  F.personThen = () => createOrder({ preventDefault() {} });
  F.resetPerson = function () { const b = $('pos-pid'); if (b) { b.value = ''; delete b.dataset.decided; } };
  F.showPatient = function (key, quiet) {
    selectedPatient = key;
    const p = C.groupPatients(state.orders).find(x => x.key === key);
    const el = $('patient-detail'); if (!p || !el) return;
    if (!quiet) { renderPatients(); F.jumpTo('patient-detail'); }
    const owed = p.visits.reduce((s, o) => s + F.balance(o), 0);
    // Trends: every result key with numeric values in 2+ visits
    const series = {};
    p.visits.slice().reverse().forEach(o => (o.tests || []).forEach(tid => {
      const t = state.catalog.find(x => x.id === tid); if (!t) return;
      (t.params || []).forEach(prm => {
        const v = (o.results || {})[prm.key]; const n = parseFloat(String(v || '').replace(',', '.'));
        if (v === undefined || v === '' || isNaN(n)) return;
        const label = `${prm.label}${prm.unit ? ' (' + prm.unit + ')' : ''}`;
        (series[label] = series[label] || []).push({ date: o.date, v: n, raw: v, flag: C.evaluateResult(prm, v, o.sex).flag });
      });
    }));
    p.visits.slice().reverse().forEach(o => { const w = parseFloat(o.weight); if (w > 0) (series['Peso (kg)'] = series['Peso (kg)'] || []).push({ date: o.date, v: w, raw: String(w), flag: null }); });
    const trendRows = Object.entries(series).filter(([, s]) => s.length >= 2).map(([label, s]) => `
      <tr class="border-b border-slate-100"><td class="px-3 py-2 text-sm font-medium">${esc(label)}</td>
      <td class="px-3 py-2">${sparkline(s.map(x => x.v))}</td>
      <td class="px-3 py-2 text-xs">${s.map(x => `<span class="${x.flag ? 'text-rose-700 font-bold' : ''}">${esc(x.raw)}</span> <span class="text-slate-500">${esc(x.date.slice(2))}</span>`).join(' → ')}</td></tr>`).join('');
    el.innerHTML = `<button type="button" onclick="Features.jumpTo('patients-search')" class="lg:hidden mb-3 inline-flex items-center gap-1.5 text-sm font-semibold text-brand-700"><i class="fa-solid fa-arrow-up"></i> Volver a la lista</button>
      <div class="flex flex-wrap justify-between gap-3 pb-3 border-b border-slate-100">
        <div><h3 class="text-xl font-bold text-slate-900">${esc(p.name)}</h3>
          <p class="text-xs text-slate-500">${esc(C.ageText(p.age))} · ${esc(p.sex || 'Sexo sin registrar')} · ${C.phoneDigits(p.phone) ? 'WhatsApp ' + esc(p.phone) : '<span class="text-amber-700 font-semibold">Sin WhatsApp válido</span>'}</p>
          ${(() => { const k = F.knownClinical(p.visits); const bits = [k.bloodType && 'Sangre ' + k.bloodType, k.weight && k.weight + ' kg', k.height && k.height + ' cm', k.bmi && 'IMC ' + k.bmi, k.meds && 'Toma: ' + k.meds].filter(Boolean); return bits.length ? `<p class="text-xs text-slate-700">${esc(bits.join(' · '))}</p>` : ''; })()}
          <p class="text-xs text-slate-500">${p.visits.length} visita(s) · Total ${money(p.spent)}${owed > 0 ? ` · <strong class="text-rose-700">Debe ${money(owed)}</strong>` : ''}${p.colonia ? ` · Col. ${esc(p.colonia)}` : ''}</p>
          ${F.familyLine(p)}${F.consentLine(p)}${F.samePhoneLine(p)}${F.mixedPeopleWarning(p)}</div>
        <div class="flex gap-2 items-start"><button onclick="Features.historyPDF('${esc(p.key)}')" class="${BTN} bg-white border border-emerald-600 text-emerald-700"><i class="fa-solid fa-chart-line"></i> Historial PDF</button><button onclick="Features.newOrderFor('${esc(p.key)}')" class="${BTN} bg-brand-700 text-white"><i class="fa-solid fa-plus"></i> Nueva orden</button></div>
      </div>
      <h4 class="font-bold text-sm mt-4 mb-2">Tendencias</h4>
      ${trendRows ? `<table class="w-full">${trendRows}</table>` : '<p class="text-xs text-slate-500">Se muestran cuando un mismo estudio tiene resultados en 2 o más visitas.</p>'}
      <h4 class="font-bold text-sm mt-4 mb-2">Visitas</h4>
      <div class="divide-y divide-slate-100 border border-slate-200 rounded-xl">${p.visits.map(o => `
        <button onclick="state.selectedOrderId='${esc(o.id)}'; switchTab('results'); renderOrdersList(); renderResultsWorkspace();" class="w-full text-left px-3 py-2 hover:bg-slate-50 flex justify-between gap-2">
          <span><span class="font-mono text-xs text-brand-700 font-bold">${esc(o.id)}</span> <span class="text-xs text-slate-500">${esc(o.date)}</span><br><span class="text-xs">${esc((o.tests || []).map(id => (state.catalog.find(t => t.id === id) || { name: id }).name).join(', '))}</span></span>
          <span class="text-right text-xs whitespace-nowrap">${money(o.total)}<br>${esc(o.status)}${F.balanceBadge(o)}</span></button>`).join('')}</div>`;
  };

  F.newOrderFor = function (key) {
    const p = C.groupPatients(state.orders).find(x => x.key === key); if (!p) return;
    const last = p.visits[0];
    switchTab('orders');
    $('pos-name').value = last.patientName || ''; $('pos-age').value = last.age || '';
    $('pos-sex').value = last.sex || ''; $('pos-phone').value = last.phone || '';
    if ($('pos-referral')) $('pos-referral').value = last.referral || '';
    if ($('pos-colonia')) $('pos-colonia').value = p.colonia || '';
    if ($('pos-cp')) $('pos-cp').value = (p.visits.find(o => o.cp) || {}).cp || '';
    F.resetFamily(); if (p.familyId) { posFam = { familyId: p.familyId, relKey: '', label: 'su familia registrada' }; }
    F.familyHint(); updatePOSTotal();
    const k = F.knownClinical(p.visits);
    $('pos-blood').value = k.bloodType || ''; $('pos-height').value = k.height || ''; $('pos-meds').value = k.meds || '';
    if (k.bloodType || k.height || k.meds) $('pos-clinical').open = true;
    F.useReturning(key); F.updateBMI(); F.visitGo(1, true);
    showToast('Datos cargados. Revíselos y toque Siguiente.');
  };

  // ==================== 2b. DATOS CLÍNICOS ====================
  const num = v => { const n = parseFloat(String(v ?? '').replace(',', '.')); return n > 0 ? n : ''; };
  F.bmi = (w, h) => { w = num(w); h = num(h); return w && h ? Math.round(w / Math.pow(h / 100, 2) * 10) / 10 : ''; };
  const bmiLabel = b => b < 18.5 ? 'bajo peso' : b < 25 ? 'normal' : b < 30 ? 'sobrepeso' : 'obesidad';
  F.readClinical = function () {
    const v = id => ($(id) ? $(id).value.trim() : '');
    const c = { weight: num(v('pos-weight')), height: num(v('pos-height')), bloodType: v('pos-blood'), fastingHours: v('pos-fasthours') === '' ? '' : Number(v('pos-fasthours')),
      meds: v('pos-meds'), diagnosis: v('pos-diagnosis'), pregnant: !!($('pos-pregnant') && $('pos-pregnant').checked && $('pos-sex').value === 'Femenino') };
    Object.keys(c).forEach(k => { if (c[k] === '' || c[k] === false) delete c[k]; });
    return c;
  };
  F.resetClinical = function () { if ($('pos-clinical')) $('pos-clinical').open = false; F.updateBMI(); };
  F.updateBMI = function () {
    const el = $('pos-bmi'); if (!el) return;
    const b = F.bmi($('pos-weight').value, $('pos-height').value);
    el.textContent = b ? `IMC ${b} (${bmiLabel(b)})` : '';
    if ($('pos-preg-wrap')) $('pos-preg-wrap').classList.toggle('hidden', $('pos-sex').value !== 'Femenino');
  };
  // Latest known values across a patient's visits (newest first). A Grupo y Rh RESULT beats what the patient said.
  F.knownClinical = function (visits) {
    const out = {};
    for (const o of visits) {
      ['weight', 'height', 'meds'].forEach(k => { if (!out[k] && o[k]) out[k] = o[k]; });
      const lab = (o.results || {}).rh_res;
      if (!out.bloodLab && lab) out.bloodLab = lab;
      if (!out.bloodSaid && o.bloodType) out.bloodSaid = o.bloodType;
    }
    out.bloodType = out.bloodLab || out.bloodSaid || '';
    out.bmi = F.bmi(out.weight, out.height);
    return out;
  };
  // [label, value] pairs for the patient-facing report. No referring doctor here on purpose.
  F.clinicalLines = function (o) {
    const L = [];
    if (o.weight) L.push(['Peso', `${o.weight} kg`]);
    if (o.height) L.push(['Talla', `${o.height} cm`]);
    const b = F.bmi(o.weight, o.height); if (b) L.push(['IMC', `${b} (${bmiLabel(b)})`]);
    const blood = (o.results || {}).rh_res || o.bloodType; if (blood) L.push(['Tipo de sangre', blood + ((o.results || {}).rh_res ? '' : ' (referido)')]);
    if (o.fastingHours !== undefined && o.fastingHours !== '') L.push(['Ayuno', `${o.fastingHours} h`]);
    if (o.pregnant) L.push(['Embarazo', 'Sí']);
    if (o.meds) L.push(['Medicamentos', o.meds]);
    return L;
  };
  document.addEventListener('input', e => { if (['pos-weight', 'pos-height'].includes(e.target.id)) F.updateBMI(); });
  document.addEventListener('change', e => { if (e.target.id === 'pos-sex') F.updateBMI(); });

  // ==================== 3. EDITOR DE RANGOS ====================
  F.rangeEditor = function (testId) {
    const t = state.catalog.find(x => x.id === testId); if (!t) return;
    const cell = 'w-full px-1.5 py-1 rounded border border-slate-300 text-xs';
    const row = p => `<tr class="border-b border-slate-100" data-key="${esc(p.key || '')}">
      <td class="p-1"><input class="${cell}" data-f="label" value="${esc(p.label || '')}"></td>
      <td class="p-1 w-16"><input class="${cell}" data-f="unit" value="${esc(p.unit || '')}"></td>
      <td class="p-1 w-16"><input class="${cell}" data-f="min" type="number" step="any" value="${p.min ?? ''}"></td>
      <td class="p-1 w-16"><input class="${cell}" data-f="max" type="number" step="any" value="${p.max ?? ''}"></td>
      <td class="p-1"><input class="${cell}" data-f="ref" value="${esc(p.ref || '')}"></td>
      <td class="p-1 w-14"><input class="${cell}" data-f="fmin" type="number" step="any" value="${p.byS?.F?.min ?? ''}"></td>
      <td class="p-1 w-14"><input class="${cell}" data-f="fmax" type="number" step="any" value="${p.byS?.F?.max ?? ''}"></td>
      <td class="p-1 w-14"><input class="${cell}" data-f="mmin" type="number" step="any" value="${p.byS?.M?.min ?? ''}"></td>
      <td class="p-1 w-14"><input class="${cell}" data-f="mmax" type="number" step="any" value="${p.byS?.M?.max ?? ''}"></td>
      <td class="p-1"><input class="${cell}" data-f="normal" placeholder="ej. Negativo" value="${esc([].concat(p.normal ?? []).join(' | '))}"></td>
      <td class="p-1"><input class="${cell}" data-f="options" placeholder="A | B | C" value="${esc((p.options || []).join(' | '))}"></td>
      <td class="p-1 w-14"><input class="${cell}" data-f="critLow" type="number" step="any" value="${p.critLow ?? ''}"></td>
      <td class="p-1 w-14"><input class="${cell}" data-f="critHigh" type="number" step="any" value="${p.critHigh ?? ''}"></td>
      <td class="p-1"><input class="${cell}" data-f="note" placeholder="ej. 100–125: glucosa alterada (NOM-015)" value="${esc(p.note || '')}"></td>
      <td class="p-1"><button type="button" class="text-rose-600 text-xs px-1" onclick="this.closest('tr').remove()" title="Quitar"><i class="fa-solid fa-trash"></i></button></td></tr>`;
    formModal(`Rangos de referencia · ${t.name}`, `
      <p class="text-xs text-slate-500 mb-2">Mín/Máx generales se usan si el sexo no aplica. F/M = rangos por sexo (opcional). "Normal" y "Opciones" son para resultados de texto (sepáralos con |). Crít. = valores críticos (aviso inmediato). Nota = texto de interpretación (NOM) que sale bajo el resultado. Los resultados ya capturados no cambian.</p>
      <div class="overflow-x-auto"><table class="w-full text-left min-w-[1200px]"><thead class="text-[11px] uppercase text-slate-500"><tr>
        <th class="p-1">Parámetro</th><th class="p-1">Unidad</th><th class="p-1">Mín</th><th class="p-1">Máx</th><th class="p-1">Texto ref.</th><th class="p-1">F mín</th><th class="p-1">F máx</th><th class="p-1">M mín</th><th class="p-1">M máx</th><th class="p-1">Normal</th><th class="p-1">Opciones</th><th class="p-1">Crít. bajo</th><th class="p-1">Crít. alto</th><th class="p-1">Nota (NOM)</th><th></th></tr></thead>
        <tbody id="re-body">${(t.params || []).map(row).join('')}</tbody></table></div>
      <button type="button" id="re-add" class="mt-2 ${BTN} bg-slate-100 text-slate-700"><i class="fa-solid fa-plus"></i> Agregar parámetro</button>`,
      () => {
        const num = v => (v === '' || v == null ? undefined : Number(v));
        const params = [];
        for (const tr of document.querySelectorAll('#re-body tr')) {
          const g = f => tr.querySelector(`[data-f="${f}"]`).value.trim();
          const label = g('label'); if (!label) continue;
          const p = { key: tr.dataset.key || ('p_' + C.randomId('k').slice(-8)), label, unit: g('unit') };
          const min = num(g('min')), max = num(g('max'));
          if (min !== undefined) p.min = min; if (max !== undefined) p.max = max;
          if (min !== undefined && max !== undefined && min > max) { showToast(`${label}: el mínimo es mayor que el máximo.`, 'warning'); return false; }
          p.ref = g('ref') || (min !== undefined && max !== undefined ? `${min} – ${max}` : '');
          const byS = {};
          [['F', 'fmin', 'fmax'], ['M', 'mmin', 'mmax']].forEach(([k, a, b]) => {
            const lo = num(g(a)), hi = num(g(b));
            if (lo !== undefined && hi !== undefined) byS[k] = { min: lo, max: hi, ref: `${lo} – ${hi}` };
          });
          if (Object.keys(byS).length) p.byS = byS;
          const normal = g('normal').split('|').map(s => s.trim()).filter(Boolean);
          if (normal.length) p.normal = normal.length === 1 ? normal[0] : normal;
          const options = g('options').split('|').map(s => s.trim()).filter(Boolean);
          if (options.length) p.options = options;
          const cl = num(g('critLow')), ch = num(g('critHigh'));
          if (cl !== undefined) p.critLow = cl; if (ch !== undefined) p.critHigh = ch;
          if (g('note')) p.note = g('note');
          if ((t.params || []).some(x => x.key === p.key && x.opt)) p.opt = true;
          params.push(p);
        }
        t.params = params;
        saveState(); renderAll();
        showToast(`Rangos de "${t.name}" guardados.`);
      }, 'Guardar rangos', true);
    $('re-add').onclick = () => $('re-body').insertAdjacentHTML('beforeend', row({}));
  };

  // ==================== 4. CADUCIDAD DE INSUMOS ====================
  F.daysToExpiry = item => item.expiry ? Math.round((new Date(item.expiry + 'T12:00:00') - new Date(today() + 'T12:00:00')) / 86400000) : null;
  F.expiryBadge = function (item) {
    const d = F.daysToExpiry(item); if (d === null) return '';
    if (d < 0) return `<span class="ml-1 text-[11px] font-bold bg-rose-600 text-white px-1.5 py-0.5 rounded-full">Caducado</span>`;
    if (d <= 30) return `<span class="ml-1 text-[11px] font-bold bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded-full">Caduca en ${d} d</span>`;
    return `<span class="ml-1 text-[11px] text-slate-500">cad. ${esc(item.expiry)}</span>`;
  };
  function renderExpiryAlerts() {
    const el = $('dash-expiry'); if (!el) return;
    const soon = state.inventory.map(i => ({ i, d: F.daysToExpiry(i) })).filter(x => x.d !== null && x.d <= 30).sort((a, b) => a.d - b.d);
    el.innerHTML = soon.map(x => `<div class="p-2.5 rounded-xl ${x.d < 0 ? 'bg-rose-50 border-rose-200' : 'bg-amber-50 border-amber-200'} border text-xs flex justify-between"><span class="font-semibold truncate pr-2">${esc(x.i.name)}</span><span class="font-bold whitespace-nowrap">${x.d < 0 ? 'Caducado' : `${x.d} días`}</span></div>`).join('')
      || '<p class="text-xs text-slate-500">Ningún insumo caduca en los próximos 30 días (agrega la fecha en Inventario → Editar).</p>';
  }

  // ==================== 5. PDF PARA WHATSAPP ====================
  let jsPDFPromise = null;
  function loadJsPDFCore() {
    if (window.jspdf) return Promise.resolve(window.jspdf.jsPDF);
    if (!jsPDFPromise) jsPDFPromise = new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js';
      s.onload = () => res(window.jspdf.jsPDF); s.onerror = () => { jsPDFPromise = null; rej(new Error('No se pudo cargar el generador de PDF (¿sin internet la primera vez?)')); };
      document.head.appendChild(s);
    });
    return jsPDFPromise;
  }

  // ==================== LOGOS ====================
  // Logos on a 135 grid. mark = only the symbol (no tile), for the PDF watermark.
  const SIG = (d, color, w) => `<path d="${d}" fill="none" stroke="${color}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
  const PETAL = 'M10 -50H-8L3 -38L-8 -26H10';
  const G = m => (m ? '' : '<rect x="0.5" y="0.5" width="134" height="134" rx="30" fill="#ffffff" stroke="#bbf7d0"/>');
  F.LOGOS = {
    original: { name: 'Original', svg: m => (m ? '' : '<rect width="135" height="135" rx="30" fill="#0f766e"/>') + SIG('M96 33.75H41.7l31.1 33.75-31.1 33.75H96', m ? '#0f766e' : '#ffffff', 12.1) },
    colibri: { name: 'Colibrí', svg: m => { const W = m ? '#0f766e' : '#ffffff', W2 = m ? '#2a9d8f' : '#9fe0d5';
      return (m ? '' : '<rect width="135" height="135" rx="30" fill="#0f766e"/>') + `<g transform="translate(3,5)">` +
        `<path d="M58 54C52 38 40 26 22 22C30 34 40 46 52 60Z" fill="${W2}"/><path d="M64 52C64 34 70 20 84 12C82 28 78 42 70 58Z" fill="${W2}"/>` +
        `<path d="M76 42C62 44 50 56 44 74C41 84 44 89 50 85C62 77 74 64 84 52Z" fill="${W}"/>` +
        `<path d="M44 76L26 102L43 93Z" fill="${W}"/><path d="M49 80L39 108L54 89Z" fill="${W}"/>` +
        `<circle cx="82" cy="46" r="9.5" fill="${W}"/><path d="M90 44L118 58L89 50Z" fill="${W}"/>` +
        (m ? '' : '<circle cx="84.5" cy="44" r="1.9" fill="#0f766e"/>') +
        `<path d="M117 66c0 0-7 9-7 14a7 7 0 0 0 14 0c0-5-7-14-7-14z" fill="#ef4444"/></g>`; } },
    flor: { name: 'Flor', svg: m => (m ? '' : '<rect x="0.5" y="0.5" width="134" height="134" rx="30" fill="#fdf6ec" stroke="#e7d7c1"/>') +
      `<g transform="translate(67.5,67.5)">${[0, 60, 120, 180, 240, 300].map((a, i) => `<g transform="rotate(${a})">${SIG(PETAL, i % 2 ? '#e76f51' : '#0f766e', 5)}</g>`).join('')}<circle r="9" fill="#dc2626"/></g>` },
    pulso: { name: 'Pulso', svg: m => (m ? '' : '<rect width="135" height="135" rx="30" fill="#0b3b38"/>') + SIG('M96 28H40l28 40-28 40h56', m ? '#0f766e' : '#ffffff', 12) + SIG('M68 68H80L86 50L94 86L100 68H124', m ? '#e05252' : '#f87171', 5) },
    // Green family (all ages): white tile, Xalapa greens, a coffee-amber accent.
    gota: { name: 'Gota Σ', svg: m => G(m) + '<path d="M67.5 12C67.5 12 28 58 28 83a39.5 39.5 0 0 0 79 0C107 58 67.5 12 67.5 12Z" fill="#16a34a"/><circle cx="47" cy="74" r="6" fill="#bbf7d0"/>' + SIG('M55 66H83M55 66L71 84L55 102H83', '#ffffff', 9) },
    matraz: { name: 'Matraz', svg: m => G(m) + '<path d="M44 86H91L100 101Q104 113 90 113H45Q31 113 35 101Z" fill="#4ade80"/>' + SIG('M55 20H80M61 21V53L36 101Q31 113 45 113H90Q104 113 99 101L74 53V21', '#14532d', 8) +
      '<circle cx="60" cy="72" r="5" fill="#f59e0b"/><circle cx="73" cy="62" r="3.5" fill="#16a34a"/>' + SIG('M61 93H75M61 93L68 100L61 107H75', '#ffffff', 5) },
    molecula: { name: 'Molécula', svg: m => G(m) + SIG('M38 32H97M38 32L70 67L38 103H97', '#14532d', 7) +
      '<circle cx="38" cy="32" r="12" fill="#16a34a"/><circle cx="97" cy="32" r="10" fill="#4ade80"/><circle cx="70" cy="67" r="13" fill="#f59e0b"/><circle cx="38" cy="103" r="12" fill="#16a34a"/><circle cx="97" cy="103" r="10" fill="#4ade80"/>' },
    colibri2: { name: 'Colibrí bolita', svg: m => G(m) + '<path d="M36 90C20 98 15 112 22 118C33 111 40 100 36 90Z" fill="#15803d"/><circle cx="64" cy="76" r="32" fill="#16a34a"/><ellipse cx="59" cy="90" rx="19" ry="12" fill="#bbf7d0"/><path d="M92 68L114 63L93 77Z" fill="#14532d"/>' +
      '<path d="M52 70C30 42 50 22 74 28C74 52 66 66 52 70Z" fill="#4ade80"/>' + SIG('M53 68C60 54 66 42 72 31', '#15803d', 3) + '<circle cx="79" cy="66" r="7" fill="#fff"/><circle cx="81" cy="66" r="3.5" fill="#14532d"/><circle cx="76" cy="80" r="4.5" fill="#f59e0b"/>' },
    hoja: { name: 'Hoja Σ', svg: m => G(m) + SIG('M34 101L18 117', '#14532d', 7) + '<path d="M32 103C28 52 58 24 110 24C112 78 84 108 32 103Z" fill="#16a34a"/><path d="M98 34C96 36 93 38 90 40" fill="none" stroke="#bbf7d0" stroke-width="4" stroke-linecap="round"/>' +
      SIG('M58 50H88M58 50L74 67L58 84H88', '#ffffff', 8.5) + '<circle cx="100" cy="98" r="7" fill="#f59e0b"/>' },
    tubos: { name: 'Tubos', svg: m => G(m) + [[28, 82, '#bbf7d0'], [57, 62, '#4ade80'], [86, 42, '#16a34a']].map(([x, lv, c]) =>
      `<path d="M${x + 3} ${lv}H${x + 19}V99a8 8 0 0 1-16 0Z" fill="${c}"/>` + SIG(`M${x - 3} 28H${x + 25}M${x} 29V99a11 11 0 0 0 22 0V29`, '#14532d', 6)).join('') + '<circle cx="68" cy="50" r="4" fill="#f59e0b"/><circle cx="64" cy="40" r="2.5" fill="#4ade80"/>' },
    lupa: { name: 'Lupa', svg: m => G(m) + SIG('M84 84L110 110', '#14532d', 14) + '<circle cx="58" cy="58" r="34" fill="#f0fdf4" stroke="#14532d" stroke-width="9"/>' +
      '<path d="M40 56C40 42 52 36 62 38C76 40 80 52 76 64C72 76 58 80 48 74C42 70 40 64 40 56Z" fill="#4ade80"/><circle cx="60" cy="57" r="8" fill="#16a34a"/><circle cx="48" cy="66" r="3.5" fill="#f59e0b"/><circle cx="70" cy="46" r="2.5" fill="#15803d"/>' },
    atomo: { name: 'Átomo Σ', svg: m => G(m) + '<ellipse cx="67.5" cy="67.5" rx="54" ry="20" transform="rotate(-30 67.5 67.5)" fill="none" stroke="#4ade80" stroke-width="5"/><circle cx="67.5" cy="67.5" r="31" fill="#16a34a"/>' +
      SIG('M55 52H81M55 52L70 67.5L55 83H81', '#ffffff', 8.5) + '<circle cx="114" cy="40.5" r="8" fill="#f59e0b"/><circle cx="21" cy="94.5" r="5" fill="#15803d"/>' }
  };
  const logoId = () => (F.LOGOS[F.S().logo] ? F.S().logo : 'original');
  F.logoSVG = (id, mark) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 135 135" width="512" height="512">${(F.LOGOS[id] || F.LOGOS.original).svg(!!mark)}</svg>`;
  F.logoURL = (id, mark) => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(F.logoSVG(id || logoId(), mark));
  // jsPDF can't draw SVG: turn the chosen logo into a 512 px PNG on this device (works offline).
  const logoPNG = {};
  // Watermark strength. Baked into solid light colours (no PDF transparency): phone viewers, WhatsApp previews
  // and printers often drop transparency, which made the old 6% watermark disappear.
  const WM = 0.14;
  const wmTint = rgb => rgb.map(c => Math.round(255 - WM * (255 - c)));
  function prepLogo() {
    const id = logoId(); if (id === 'original') return Promise.resolve();
    return Promise.all([false, true].map(mark => {
      const key = id + (mark ? ':m' : ''); if (logoPNG[key]) return null;
      return new Promise(res => { const img = new Image(); img.onload = () => { const c = document.createElement('canvas'); c.width = c.height = 512; const g = c.getContext('2d');
        if (mark) { g.fillStyle = '#ffffff'; g.fillRect(0, 0, 512, 512); g.globalAlpha = WM; } g.drawImage(img, 0, 0, 512, 512); logoPNG[key] = c.toDataURL('image/png'); res(); }; img.onerror = () => res(); img.src = F.logoURL(id, mark); });
    }));
  }
  function loadJsPDF() { return Promise.all([loadJsPDFCore(), prepLogo().catch(() => {})]).then(([J]) => J); }
  F.applyLogo = function () {
    const url = F.logoURL();
    document.querySelectorAll('img[data-logo]').forEach(im => { if (im.getAttribute('src') !== url) im.src = url; });
    const fav = document.querySelector('link[rel="icon"]'); if (fav && fav.getAttribute('href') !== url) fav.href = url;
  };
  F.renderLogoPicker = function () {
    const el = $('logo-picker'); if (!el) return;
    const cur = logoId();
    el.innerHTML = Object.entries(F.LOGOS).map(([id, L]) => `<button type="button" onclick="Features.setLogo('${id}')" class="flex flex-col items-center gap-1.5 p-2 rounded-2xl border-2 ${id === cur ? 'border-brand-700 bg-teal-50' : 'border-transparent hover:bg-slate-50'}">
      <img src="${F.logoURL(id)}" alt="" class="w-16 h-16 rounded-2xl"><span class="text-xs font-semibold ${id === cur ? 'text-brand-700' : 'text-slate-600'}">${id === cur ? '✓ ' : ''}${esc(L.name)}</span></button>`).join('');
  };
  F.setLogo = function (id) {
    if (!F.LOGOS[id]) return;
    state.settings.logo = id; saveState(); renderAll();
    showToast(`Logo "${F.LOGOS[id].name}" listo. Los PDF nuevos ya lo usan.`);
  };
  F.preloadPDF = () => { if (navigator.onLine) loadJsPDF().catch(() => {}); };
  // jsPDF's built-in fonts cover Spanish accents but not symbols like ↑ ≥ µ-less arrows.
  const pdfText = s => String(s ?? '').replace(/≥/g, '>=').replace(/≤/g, '<=').replace(/[↑]/g, '').replace(/[↓]/g, '').replace(/⚠/g, '').replace(/[^\x20-\x7E\u00A0-\u00FF–—µ³]/g, '').trim();
  const FLAG_PDF = { high: 'ALTO', low: 'BAJO', abnormal: 'FUERA DE REF.' };

  // The Sigma logo (same geometry as icon.svg, a 512 grid) drawn as vectors: sharp in print, no image to load offline.
  // mark = true draws only the Σ, for the watermark.
  function drawLogo(doc, x, y, size, mark) {
    const png = logoPNG[logoId() + (mark ? ':m' : '')];
    if (logoId() !== 'original' && png) { try { doc.addImage(png, 'PNG', x, y, size, size, 'logo' + (mark ? 'm' : '') + logoId(), 'FAST'); return; } catch (e) { /* fall back to the vector Σ */ } }
    const k = size / 512, X = v => x + v * k, Y = v => y + v * k;
    if (!mark) { doc.setFillColor(15, 118, 110); doc.roundedRect(x, y, size, size, 112 * k, 112 * k, 'F'); }
    doc.setDrawColor(...(mark ? wmTint([15, 118, 110]) : [255, 255, 255])); doc.setLineWidth(46 * k);
    doc.setLineCap('round'); doc.setLineJoin('round');
    doc.lines([[-206 * k, 0], [118 * k, 128 * k], [-118 * k, 128 * k], [206 * k, 0]], X(364), Y(128), [1, 1], 'S');
    doc.setLineCap('butt'); doc.setLineJoin('miter');
  }
  function drawWatermark(doc) {
    const w = doc.internal.pageSize.getWidth(), h = doc.internal.pageSize.getHeight(), size = 130;
    drawLogo(doc, (w - size) / 2, (h - size) / 2 + 8, size, true); // drawn first, so all text prints over it
  }
  F.drawLogo = drawLogo;

  // Digitized signature (NOM-007 5.1.8 allows it), drawn just above the signature line.
  function addSignature(doc, S, lineY) {
    if (!S.signature) return;
    try { doc.addImage(S.signature, /^data:image\/jpe?g/.test(S.signature) ? 'JPEG' : 'PNG', 85, lineY - 17, 45, 15, 'firma', 'FAST'); } catch (e) { /* bad image: print without it */ }
  }

  async function buildPDF(o) {
    const jsPDF = await loadJsPDF();
    const doc = new jsPDF({ unit: 'mm', format: 'letter' });
    const S = F.S(); let y = 18;
    drawWatermark(doc); drawLogo(doc, 15, 9.5, 16);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(16); doc.setTextColor(17, 94, 89); doc.text(pdfText(S.labName), 34, y);
    doc.setFontSize(9); doc.setTextColor(60); doc.setFont('helvetica', 'normal');
    doc.text(pdfText(`Responsable Sanitario: ${S.qcName} · Céd. Prof. ${S.cedula}`), 34, y += 6);
    doc.text(pdfText(`${S.address} · Tel/WhatsApp ${S.phone}`), 34, y += 4.5);
    if (S.avisoFuncionamiento) doc.text(pdfText(`Aviso de funcionamiento: ${S.avisoFuncionamiento}`), 34, y += 4.5);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.setTextColor(0); doc.text(pdfText(o.id), 200, 18, { align: 'right' });
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.text(pdfText(`Fecha: ${o.date}`), 200, 23, { align: 'right' });
    doc.setDrawColor(15, 118, 110); doc.setLineWidth(0.6); doc.line(15, y += 4, 200, y);
    doc.setFontSize(10);
    doc.text(pdfText(`Edad / Sexo: ${C.ageText(o.age)} / ${o.sex || 'sin registrar'}`), 120, y + 7);
    { const nl = doc.splitTextToSize(pdfText(`Paciente: ${o.patientName}`), 100); doc.text(nl, 15, y += 7); y += (nl.length - 1) * 4.5; }
    // Referring doctor is internal (reports/CSV), not shown to the patient.
    F.clinicalLines(o).forEach(([k, v], i) => { if (i % 2 === 0) y += 5.5; doc.text(pdfText(`${k}: ${v}`).slice(0, 60), i % 2 ? 120 : 15, y); });
    y += 8;
    const head = () => { doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5); doc.setTextColor(90); doc.text('ESTUDIO / PARÁMETRO', 15, y); doc.text('RESULTADO', 100, y); doc.text('UNIDADES', 140, y); doc.text('REFERENCIA', 165, y); doc.setDrawColor(30); doc.setLineWidth(0.3); doc.line(15, y + 1.5, 200, y + 1.5); y += 6; };
    const newPageIfNeeded = need => { if (y + need > 255) { doc.addPage(); drawWatermark(doc); y = 18; head(); } };
    // NOM-007-SSA3-2011 4.8: reference intervals must state the sex and age group they apply to.
    const adult = !(C.ageText(o.age) !== 'Edad sin registrar' && Number(o.age) < 18);
    doc.setFontSize(7.5); doc.setTextColor(100);
    doc.text(pdfText(`Intervalos de referencia: ${adult || !S.pediatricWarning ? 'adulto' : 'ADULTO (paciente menor de 18 años: su médico debe usar valores pediátricos)'}${o.sex ? ', sexo ' + o.sex.toLowerCase() : ''}${S.methodNote ? ', ' + S.methodNote : ''}.`).slice(0, 175), 15, y - 2);
    y += 3;
    head();
    (o.tests || []).forEach(tid => {
      const t = state.catalog.find(x => x.id === tid); if (!t) return;
      newPageIfNeeded(12);
      doc.setFillColor(241, 245, 249); doc.rect(15, y - 4, 185, 6, 'F');
      doc.setFont('helvetica', 'bold'); doc.setFontSize(9.5); doc.setTextColor(0); doc.text(pdfText(t.name).slice(0, 95), 16, y); y += 6;
      C.reportParams(t, o.results).forEach(p => {
        const val = (o.results || {})[p.key] || '';
        const ev0 = C.evaluateResult(p, val, o.sex);
        const ev = S.printFlags ? ev0 : Object.assign({}, ev0, { flag: '' }); // flags are interpretation: only if she turns them on
        doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(30);
        // Long written results (e.g. Papanicolaou) wrap inside their column instead of running over the next one.
        if (ev.flag) doc.setFont('helvetica', 'bold');
        const vLines = doc.splitTextToSize(pdfText(val || 'Pendiente') + (ev.flag ? '  ' + FLAG_PDF[ev.flag] : ''), p.unit ? 38 : 62);
        doc.setFont('helvetica', 'normal');
        const rLines = doc.splitTextToSize(pdfText(ev.ref), 34).slice(0, 3);
        const lines = Math.max(vLines.length, rLines.length);
        newPageIfNeeded(2 + lines * 4);
        doc.text(pdfText(p.label).slice(0, 48), 17, y);
        if (ev.flag) { doc.setFont('helvetica', 'bold'); doc.setTextColor(190, 18, 60); }
        doc.text(vLines, 100, y, { lineHeightFactor: 1.2 });
        doc.setFont('helvetica', 'normal'); doc.setTextColor(30);
        doc.text(pdfText(p.unit), 140, y); doc.text(rLines, 165, y, { lineHeightFactor: 1.2 });
        y += 5.5 + (lines - 1) * 3.9;
        if (S.printNomNotes && p.note && val) { newPageIfNeeded(4); doc.setFont('helvetica', 'italic'); doc.setFontSize(7); doc.setTextColor(110); doc.text(pdfText(p.note).slice(0, 120), 19, y - 1.5); y += 3.2; }
      });
      y += 2;
    });
    newPageIfNeeded(30);
    y = Math.max(y + 18, 232);
    addSignature(doc, S, y);
    doc.setDrawColor(120); doc.line(70, y, 145, y);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(9.5); doc.setTextColor(30); doc.text(pdfText(S.qcName), 107.5, y += 5, { align: 'center' });
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.text(pdfText(`Responsable Sanitario · Céd. Prof. ${S.cedula}`), 107.5, y += 4.5, { align: 'center' });
    if (o.completedAt) { doc.setFontSize(7.5); doc.setTextColor(90); doc.text(pdfText(`Resultados validados por ${o.validatedBy || S.qcName} · ${fmtDT(o.completedAt)}`), 107.5, y += 4.2, { align: 'center' }); }
    doc.setFontSize(7); doc.setTextColor(130); doc.text(pdfText(S.legalFooter), 107.5, 270, { align: 'center' });
    return doc.output('blob');
  }

  F.buildPDF = buildPDF;
  F.sharePDF = async function (orderId) {
    const o = state.orders.find(x => x.id === orderId); if (!o) return;
    if (C.isCancelled(o)) { showToast('Esta orden está cancelada: sus resultados no se envían.', 'warning'); return; }
    if (!F.shareGate(o, () => F.sharePDF(orderId))) return;
    saveResults(orderId, o.status === 'Completado');
    try {
      const blob = await buildPDF(o);
      const fname = `${o.id}_${String(o.patientName || 'paciente').replace(/[^A-Za-z0-9ÁÉÍÓÚÑáéíóúñ]+/g, '_')}.pdf`;
      await shareFile(blob, fname, `Hola ${o.patientName}, le comparto sus resultados de ${state.settings.labName} (folio ${o.id}).`, o.phone);
    } catch (e) { showToast(e.message || 'No se pudo crear el PDF.', 'error'); }
  };

  // Phone: share sheet (pick the WhatsApp chat). PC: download + open the patient's chat to attach it.
  async function shareFile(blob, fname, text, phone) {
    const file = new File([blob], fname, { type: 'application/pdf' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: fname, text }); return; }
      catch (e) { if (e.name === 'AbortError') return; }
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = fname; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    if (!C.phoneDigits(phone)) { showToast('PDF descargado. Este paciente no tiene un WhatsApp válido: entréguelo impreso o corrija el teléfono.', 'warning'); return; }
    showToast('PDF descargado. Se abre el chat: arrastra el PDF a la conversación.');
    setTimeout(() => F.waOpen(phone, text), 600);
  }

  F.resultsButtons = function (order) {
    const bal = F.balance(order);
    return `
      ${bal > 0 ? `<button onclick="Features.payDialog('${esc(order.id)}')" class="bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold px-4 py-2.5 rounded-xl flex items-center gap-2"><i class="fa-solid fa-money-bill"></i> Cobrar ${money(bal)}</button>` : ''}
      <button onclick="Features.sharePDF('${esc(order.id)}')" class="bg-white border border-emerald-600 text-emerald-700 hover:bg-emerald-50 text-sm font-semibold px-4 py-2.5 rounded-xl flex items-center gap-2"><i class="fa-solid fa-file-pdf"></i> PDF por WhatsApp</button>`;
  };

  // ==================== 6. REPORTE POR MÉDICO ====================
  function doctorRows(month) {
    const map = {};
    state.orders.filter(o => (o.date || '').startsWith(month) && !C.isCancelled(o)).forEach(o => {
      const k = o.referral || 'Sin especificar';
      const r = map[k] = map[k] || { referral: k, patients: new Set(), orders: 0, revenue: 0, owed: 0 };
      r.patients.add(C.patientKey(o)); r.orders++; r.revenue += Number(o.total) || 0; r.owed += F.balance(o);
    });
    return Object.values(map).sort((a, b) => b.revenue - a.revenue);
  }
  function renderDoctorReport() {
    const el = $('doctor-report'); if (!el) return;
    const inp = $('doctor-month'); if (inp && !inp.value) inp.value = today().slice(0, 7);
    const rows = doctorRows(inp ? inp.value : today().slice(0, 7));
    const tot = rows.reduce((s, r) => s + r.revenue, 0);
    el.innerHTML = rows.length ? `<table class="w-full text-sm"><thead class="text-xs uppercase text-slate-500"><tr><th class="text-left py-1.5">Médico / canal</th><th>Pacientes</th><th>Órdenes</th><th class="text-right">Ingresos</th><th class="text-right">%</th></tr></thead><tbody>
      ${rows.map(r => `<tr class="border-t border-slate-100"><td class="py-1.5">${esc(r.referral)}</td><td class="text-center">${r.patients.size}</td><td class="text-center">${r.orders}</td><td class="text-right font-semibold">${money(r.revenue)}</td><td class="text-right text-slate-500">${tot ? Math.round(r.revenue / tot * 100) : 0}%</td></tr>`).join('')}</tbody></table>`
      : '<p class="text-xs text-slate-500">Sin órdenes en ese mes.</p>';
  }
  F.renderDoctorReport = renderDoctorReport;
  F.doctorCSV = function () {
    const month = $('doctor-month')?.value || today().slice(0, 7);
    const rows = doctorRows(month).map(r => [month, r.referral, r.patients.size, r.orders, r.revenue, r.owed]);
    downloadBlob(C.toCSV([['Mes', 'Médico / canal', 'Pacientes', 'Órdenes', 'Ingresos MXN', 'Por cobrar MXN'], ...rows]), 'text/csv;charset=utf-8;', `Zigma_Laboratorios_Medicos_${month}.csv`);
  };

  // ==================== 7. PIN DE BLOQUEO ====================
  const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
  const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  async function hashPin(pin, saltB64) {
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
    return b64(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: unb64(saltB64), iterations: 150000 }, key, 256));
  }
  let locked = false, idleTimer = null, hiddenAt = 0, fails = 0, blockedUntil = 0;
  const pinOn = () => !!(meta.pin && meta.pin.hash);
  const lockMinutes = () => (meta.pin && meta.pin.minutes) || 10;

  function lock() {
    F.clearAsk();
    if (!pinOn() || locked) return;
    locked = true;
    let o = $('lock-screen');
    if (!o) {
      o = document.createElement('div'); o.id = 'lock-screen';
      o.className = 'fixed inset-0 z-[100] bg-slate-900 flex items-center justify-center p-6 no-print';
      o.innerHTML = `<form id="lock-form" class="bg-white rounded-2xl p-6 w-full max-w-xs text-center space-y-3 shadow-2xl">
        <div class="w-12 h-12 mx-auto rounded-xl bg-gradient-to-br from-teal-400 to-emerald-600 text-white flex items-center justify-center font-extrabold text-xl">Σ</div>
        <h2 class="font-bold text-slate-900">${esc(state.settings.labName || 'Zigma Laboratorios')}</h2>
        <p class="text-xs text-slate-500">Escribe tu PIN para continuar</p>
        <input id="lock-pin" type="password" inputmode="numeric" autocomplete="off" maxlength="8" class="w-full text-center text-2xl tracking-[0.5em] px-3 py-2 rounded-xl border border-slate-300 outline-none focus:ring-2 focus:ring-brand-600">
        <p id="lock-msg" class="text-xs text-rose-600 min-h-[1em]"></p>
        <button class="w-full bg-brand-700 text-white font-semibold py-2.5 rounded-xl">Entrar</button>
        <details class="text-xs text-slate-500 text-left"><summary class="cursor-pointer">¿Olvidaste tu PIN?</summary>
          Borra los datos del sitio en el navegador y vuelve a abrir la app; después recupera tus datos con la nube o con "Combinar" tu último respaldo. Sin respaldo, lo de este equipo se pierde.</details>
      </form>`;
      document.body.appendChild(o);
      $('lock-form').onsubmit = async e => {
        e.preventDefault();
        const msg = $('lock-msg');
        if (Date.now() < blockedUntil) { msg.textContent = `Espera ${Math.ceil((blockedUntil - Date.now()) / 1000)} s.`; return; }
        const ok = (await hashPin($('lock-pin').value, meta.pin.salt)) === meta.pin.hash;
        if (ok) { fails = 0; unlock(); return; }
        fails++; $('lock-pin').value = '';
        if (fails >= 5) { blockedUntil = Date.now() + 30000 * (fails - 4); msg.textContent = 'Demasiados intentos. Espera 30 segundos.'; }
        else msg.textContent = 'PIN incorrecto.';
      };
    }
    o.classList.remove('hidden');
    setTimeout(() => $('lock-pin')?.focus(), 50);
  }
  function unlock() { locked = false; $('lock-screen')?.classList.add('hidden'); $('lock-pin').value = ''; $('lock-msg').textContent = ''; armIdle(); }
  function armIdle() { clearTimeout(idleTimer); if (pinOn()) idleTimer = setTimeout(lock, lockMinutes() * 60000); }
  ['pointerdown', 'keydown'].forEach(ev => document.addEventListener(ev, () => { if (!locked) armIdle(); }, { passive: true }));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') hiddenAt = Date.now();
    else if (hiddenAt && Date.now() - hiddenAt > lockMinutes() * 60000) lock();
  });

  F.savePin = async function () {
    if (!window.crypto || !crypto.subtle) { showToast('El PIN necesita la app abierta desde https (GitHub Pages).', 'error'); return; }
    const a = $('pin-new').value.trim(), b = $('pin-repeat').value.trim();
    if (!/^\d{4,8}$/.test(a)) { showToast('El PIN debe tener de 4 a 8 números.', 'warning'); return; }
    if (a !== b) { showToast('Los PIN no coinciden.', 'warning'); return; }
    const salt = b64(crypto.getRandomValues(new Uint8Array(16)));
    meta.pin = { salt, hash: await hashPin(a, salt), minutes: Number($('pin-minutes').value) || 10 };
    await kvSet('meta', meta);
    $('pin-new').value = $('pin-repeat').value = '';
    armIdle(); renderSettingsExtras();
    showToast('PIN activado en este equipo.');
  };
  F.removePin = function () {
    openConfirmModal('Quitar PIN', 'Este equipo ya no pedirá PIN al abrir la app.', async () => { delete meta.pin; await kvSet('meta', meta); clearTimeout(idleTimer); renderSettingsExtras(); showToast('PIN desactivado.'); });
  };
  F.lockNow = lock;

  // ==================== 8. CARPETA DE SINCRONIZACIÓN (PC) + ENVIAR RESPALDO (CELULAR) ====================
  const folderSupported = () => typeof window.showDirectoryPicker === 'function';
  const ownFileName = () => `Zigma_Laboratorios_${meta.deviceCode}.json`;
  let folderTimer = null, writeTimer = null, folderBusy = false;
  function folderStatus(text, kind) {
    const el = $('folder-status'); if (el) { el.textContent = text; el.className = `text-xs ${kind === 'error' ? 'text-rose-600' : kind === 'warn' ? 'text-amber-700' : 'text-slate-600'}`; }
  }
  F.pickFolder = async function () {
    if (!folderSupported()) { showToast('Tu navegador no permite carpetas. Usa Chrome o Edge en la PC.', 'error'); return; }
    try {
      const h = await window.showDirectoryPicker({ id: 'sigma-sync', mode: 'readwrite' });
      await idb.set('syncDir', h);
      meta.folderName = h.name; meta.folderSeen = {}; await kvSet('meta', meta);
      renderSettingsExtras();
      await F.folderSync(true);
      if (!folderTimer) folderTimer = setInterval(() => F.folderSync(false), 3 * 60000);
    } catch (e) { if (e.name !== 'AbortError') showToast('No se pudo usar esa carpeta: ' + e.message, 'error'); }
  };
  F.forgetFolder = async function () { await idb.set('syncDir', null); delete meta.folderName; await kvSet('meta', meta); renderSettingsExtras(); showToast('Carpeta desconectada.'); };

  /** Read every other device's file in the folder (merge), then write this device's file. */
  F.folderSync = async function (interactive) {
    if (folderBusy) return; folderBusy = true;
    try {
      const h = await idb.get('syncDir').catch(() => null);
      if (!h) return;
      let perm = await h.queryPermission({ mode: 'readwrite' });
      if (perm !== 'granted' && interactive) perm = await h.requestPermission({ mode: 'readwrite' });
      if (perm !== 'granted') { folderStatus('Haz clic en "Sincronizar carpeta" para dar permiso. Si Chrome ofrece "Permitir en cada visita", elíjalo y no volverá a preguntar.', 'warn'); if (interactive) showToast('Chrome no dio permiso para la carpeta. Vuelva a tocar el botón y elija Permitir.', 'warning'); return; }
      const seen = meta.folderSeen || {};
      let changes = 0, files = 0;
      for await (const [name, entry] of h.entries()) {
        if (entry.kind !== 'file' || !/\.json$/i.test(name) || name === ownFileName()) continue;
        const f = await entry.getFile();
        if (seen[name] === f.lastModified) continue;
        try {
          const data = JSON.parse(await f.text());
          if (Array.isArray(data.orders) && Array.isArray(data.catalog)) {
            const r = C.merge(window.getSerializableState(), data);
            if (r.changed.length) { applyState(r.state, r.changed, true); changes += r.changed.length; }
            files++;
          }
          seen[name] = f.lastModified;
        } catch (e) { console.warn('Archivo omitido', name, e); }
      }
      meta.folderSeen = seen;
      await writeOwnFile(h);
      meta.lastFolderSync = Date.now();
      await kvSet('meta', meta);
      folderStatus(`Sincronizado ${new Date().toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })} · ${files} archivo(s) leído(s), ${changes} cambio(s) recibido(s).`);
      F.renderBackupBanner();
      if (interactive) showToast(changes ? `Carpeta: ${changes} cambio(s) de otros equipos combinados.` : 'Carpeta sincronizada.');
    } catch (e) {
      console.warn('Folder sync', e); folderStatus('Error con la carpeta: ' + e.message, 'error');
      if (interactive) showToast(e.name === 'NotFoundError' ? 'No se encontró la carpeta: se movió o se borró. Elíjala otra vez en Configuración y Datos.' : 'No se pudo usar la carpeta: ' + e.message, 'error');
    } finally { folderBusy = false; }
  };
  /**
   * Emergency copy on the PC: this device's file in the folder, rewritten 4 s after every change, plus one dated copy per day
   * in Respaldos_<code>/ (last 30 kept). Only writes; reading the other devices' files stays on the 3-minute cycle.
   */
  async function writeOwnFile(handle) {
    const h = handle || await idb.get('syncDir').catch(() => null);
    if (!h || (await h.queryPermission({ mode: 'readwrite' })) !== 'granted') return false;
    const json = JSON.stringify(Object.assign({ exportedAt: new Date().toISOString(), exportedBy: meta.deviceCode }, window.getSerializableState()));
    const put = async (dir, name) => { const f = await dir.getFileHandle(name, { create: true }), w = await f.createWritable(); await w.write(json); await w.close(); return f; };
    const own = await put(h, ownFileName());
    const sub = await h.getDirectoryHandle(`Respaldos_${meta.deviceCode}`, { create: true });
    await put(sub, `Zigma_Laboratorios_${meta.deviceCode}_${today()}.json`);
    const old = [];
    for await (const [name, e] of sub.entries()) if (e.kind === 'file' && /_\d{4}-\d{2}-\d{2}\.json$/.test(name)) old.push(name);
    old.sort().reverse().slice(30).forEach(n => sub.removeEntry(n).catch(() => {}));
    // Twice a day the copy is opened again: a full disk or a sync program can leave a broken file without any error.
    if (Date.now() - (meta.lastVerified || 0) > 12 * 3600000) { if (await (await own.getFile()).text() !== json) throw new Error('la copia no quedó completa. Revise el espacio en disco.'); meta.lastVerified = Date.now(); }
    meta.lastExport = Date.now(); await kvSet('meta', meta); F.renderBackupBanner();
    folderStatus(`Copia guardada ${new Date().toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })} en la carpeta (y copia del día en Respaldos_${meta.deviceCode}).`);
    return true;
  }
  F.afterSave = function () {
    if (meta.folderName) { clearTimeout(writeTimer); writeTimer = setTimeout(() => writeOwnFile().catch(e => folderStatus('Error con la carpeta: ' + e.message, 'error')), 4000); }
    scheduleSnapshot();
  };

  // ==================== 8b. COPIAS AUTOMÁTICAS DENTRO DEL EQUIPO (todos: PC, celular, tablet) ====================
  // Two per day (first and latest), last 7 days, in this device's own storage. They undo mistakes (a bad combine, a wrong
  // "Limpiar"), not the loss of the device: for that the copy must leave the device (folder, Drive, cloud).
  const SNAP_KEY = 'snapshots';
  let snapTimer = null, lastSnap = 0;
  function scheduleSnapshot() {
    if (snapTimer) return;
    snapTimer = setTimeout(() => { snapTimer = null; F.takeSnapshot(); }, Math.max(15000, 5 * 60000 - (Date.now() - lastSnap)));
  }
  F.takeSnapshot = async function () {
    try {
      if (!state.orders.length && !state.movements.length) return;
      const snaps = (await idb.get(SNAP_KEY)) || [], day = today();
      const entry = { day, at: Date.now(), orders: state.orders.length, data: window.getSerializableState() };
      const hasFirst = snaps.some(x => x.day === day && x.kind === 'first');
      const keep = snaps.filter(x => !(x.day === day && x.kind === 'last'));
      keep.push(Object.assign(entry, { kind: hasFirst ? 'last' : 'first' }));
      const days = [...new Set(keep.map(x => x.day))].sort().reverse().slice(0, 7);
      await idb.set(SNAP_KEY, keep.filter(x => days.includes(x.day)).sort((a, b) => b.at - a.at));
      lastSnap = Date.now();
      renderSnapshots();
    } catch (e) { console.warn('Snapshot', e && e.message); }
  };
  async function renderSnapshots() {
    const el = $('snapshot-list'); if (!el) return;
    const snaps = (await idb.get(SNAP_KEY).catch(() => null)) || [];
    el.innerHTML = snaps.length ? snaps.map(x => `<div class="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 py-1.5 text-xs">
      <span><strong>${esc(x.day)}</strong> ${new Date(x.at).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })} · ${x.kind === 'first' ? 'inicio del día' : 'última del día'} · ${x.orders} órdenes</span>
      <span class="flex gap-2"><button class="text-brand-700 font-semibold hover:underline" onclick="Features.downloadSnapshot(${x.at})">Descargar</button>
      <button class="text-rose-700 font-semibold hover:underline" onclick="Features.restoreSnapshot(${x.at})">Restaurar</button></span></div>`).join('')
      : '<p class="text-xs text-slate-500">Se crea la primera copia unos minutos después del primer cambio.</p>';
  }
  const findSnap = async at => ((await idb.get(SNAP_KEY).catch(() => null)) || []).find(x => x.at === at);
  F.downloadSnapshot = async function (at) {
    const x = await findSnap(at); if (!x) return;
    downloadBlob(JSON.stringify(Object.assign({ exportedAt: new Date(x.at).toISOString(), exportedBy: meta.deviceCode }, x.data)), 'application/json', `Zigma_Laboratorios_${meta.deviceCode}_copia_${x.day}.json`);
  };
  F.restoreSnapshot = async function (at) {
    const x = await findSnap(at); if (!x) return;
    openConfirmModal('Restaurar copia automática',
      `Los datos de este equipo volverán a como estaban el ${x.day} a las ${new Date(x.at).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })} (${x.orders} órdenes). Antes se guarda un respaldo de lo actual. Si después combina con otro equipo que tenga los cambios que quiere deshacer, esos cambios regresan.`,
      async () => {
        if (await exportJSON() === false) { showToast('No se restauró nada porque se canceló el respaldo.', 'warning'); return; }
        applyState(C.migrate(x.data), [], false);
        window.IkalApp && window.IkalApp.queueAll && window.IkalApp.queueAll();
        showToast(`Copia del ${x.day} restaurada.`);
      });
  };

  // Daily reminder on devices that do not write a folder copy (phones, tablets, Safari): their data only leaves the device by hand.
  F.renderBackupBanner = function () {
    const el = $('backup-banner'); if (!el) return;
    const tab = document.querySelector('.tab-btn.active')?.dataset.tab;
    const lastEdit = Math.max(0, ...C.COLLECTIONS.flatMap(c => (state[c] || []).map(r => r._u || 0)));
    const since = meta.lastExport || 0, cloud = !!localStorage.getItem('ikal_fb_config');
    const waiting = cloud && window.IkalApp ? window.IkalApp.extract(window.IkalApp.pendingKeys()).map(r => r.u || 0).filter(Boolean) : [];
    const what = tab === 'dashboard' && state.orders.length ? C.backupStatus({ now: Date.now(), lastEdit, lastExport: since, lastVerified: meta.lastVerified, checkLater: meta.checkLater, folder: !!meta.folderName, cloud, oldestPending: waiting.length ? waiting.reduce((a, b) => Math.min(a, b)) : 0 }) : 'ok';
    const btn = 'text-white text-sm font-semibold px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-900';
    el.classList.toggle('hidden', what === 'ok');
    if (what === 'folder') el.innerHTML = `<div class="flex flex-wrap items-center justify-between gap-3"><p><i class="fa-solid fa-folder-open"></i> <strong>La carpeta "${esc(meta.folderName)}" dejó de recibir copias.</strong> ${since ? `Última copia: ${new Date(since).toLocaleDateString('es-MX')}.` : 'Todavía no tiene ninguna.'} Casi siempre basta con dar permiso otra vez.</p>
      <button type="button" onclick="Features.folderSync(true)" class="${btn}">Reconectar la carpeta</button></div>`;
    if (what === 'check') el.innerHTML = `<div class="flex flex-wrap items-center justify-between gap-3"><p><i class="fa-solid fa-magnifying-glass"></i> <strong>Compruebe que su respaldo abre.</strong> Toma un minuto: elija el archivo que guardó y la app lo revisa sin cambiar nada.</p>
      <span class="flex flex-wrap items-center gap-3"><label class="cursor-pointer ${btn}">Revisar un respaldo<input type="file" accept=".json" onchange="Features.reviewBackup(event)" class="sr-only"></label><button type="button" onclick="Features.checkLater()" class="text-sm font-semibold underline py-2">En una semana</button></span></div>`;
    if (what === 'old') el.innerHTML = `<div class="flex flex-wrap items-center justify-between gap-3"><p><i class="fa-solid fa-shield-halved"></i> <strong>Hay cambios sin copia fuera de este equipo.</strong> Si el equipo se pierde o se borra el navegador, se pierden. ${since ? `Última copia: ${new Date(since).toLocaleDateString('es-MX')}.` : 'Nunca se ha sacado una copia.'}</p>
      <button onclick="Features.shareBackup()" class="bg-slate-800 hover:bg-slate-900 text-white text-xs font-semibold px-3 py-2 rounded-lg"><i class="fa-solid fa-share-nodes"></i> Enviar mis datos ahora</button></div>`;
  };

  F.checkLater = async function () { meta.checkLater = Date.now() + 7 * 86400000; await kvSet('meta', meta); F.renderBackupBanner(); };
  /** Open a backup and say whether it would really bring everything back. Reads only: nothing on this device changes. */
  F.reviewBackup = async function (e) {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    const say = (title, body, redo) => {
      const m = formModal(title, `<div class="space-y-2 text-sm text-slate-700">${body}</div>`, () => { if (redo) (folderSupported() ? exportJSON : F.shareBackup)(); }, redo ? 'Guardar uno nuevo' : 'Entendido');
      m.querySelector('#fm-cancel').textContent = 'Cerrar'; m.querySelector('#fm-cancel').classList.toggle('hidden', !redo);
    };
    const p = t => `<p>${t}</p>`, name = `<strong class="break-all">${esc(f.name)}</strong>`;
    let raw; try { raw = JSON.parse(await f.text()); } catch (x) { return say('Este archivo no sirve', p(`${name} está incompleto o no es un respaldo.`) + p('Sus datos en este equipo están bien. Guarde un respaldo nuevo.'), true); }
    let chk, r;
    try { chk = C.checkBackup(raw); if (chk.ok) { C.migrate(C.clone(chk.state)); r = C.compareBackup(state, chk.state); } } // migrate: the same step a real restore takes
    catch (x) { chk = { ok: false, reason: 'El archivo está dañado y no se podría restaurar.' }; }
    if (!chk.ok) return say('Este archivo no sirve', p(name) + p(esc(chk.reason)) + p('Sus datos en este equipo están bien. Guarde un respaldo nuevo.'), true);
    const bad = Object.values(chk.dropped).reduce((a, b) => a + b, 0), s = chk.state, days = r.at ? Math.floor((Date.now() - r.at) / 86400000) : null, n = (k, one, many) => `${k} ${k === 1 ? one : many}`;
    const good = !bad && !r.holes && days !== null && days <= 7;
    if (good) { meta.lastVerified = Date.now(); await kvSet('meta', meta); F.renderBackupBanner(); if (typeof renderDeviceStatus === 'function') renderDeviceStatus(); }
    const orders = r.later.orders || 0, other = r.laterTotal - orders;
    say(good ? 'El respaldo está bien' : bad ? 'El respaldo abre, pero tiene daños' : r.holes ? 'El respaldo abre, pero no trae todo' : 'El respaldo abre, pero es viejo',
      p(`${name}${r.at ? `, guardado el ${new Date(r.at).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' })}` : ', sin fecha'}${raw.exportedBy ? ` en el equipo ${esc(String(raw.exportedBy))}` : ''}.`)
      + p(`Trae ${n(s.orders.length, 'orden', 'órdenes')}, ${n(C.groupPatients(s.orders).length, 'paciente', 'pacientes')} y ${n((s.payments || []).length, 'pago', 'pagos')}.`)
      + (bad ? p(`<strong>${n(bad, 'registro está dañado', 'registros están dañados')}</strong> y no se podría recuperar.`) : '')
      + (r.laterTotal ? p(`Después de guardarlo, aquí ${orders ? `cambiaron o se agregaron ${n(orders, 'orden', 'órdenes')}` : 'no cambió ninguna orden'}${other ? ` y ${n(other, 'dato más', 'datos más')} (pagos, inventario, citas…)` : ''}. Eso todavía no está en este archivo.`) : r.holes ? '' : p('Tiene todo lo que hay en este equipo.'))
      + (r.holes ? p(`Le faltan ${n(r.holes, 'registro', 'registros')} que este equipo ya tenía. Es normal si el archivo es de otro equipo y no se han combinado; si es de este, guarde uno nuevo.`) : '')
      + (r.extra ? p(`Trae ${n(r.extra, 'registro que no está', 'registros que no están')} en este equipo. Para sumarlos use <strong>Combinar Respaldo</strong>.`) : '')
      + p('<span class="text-slate-500">Solo se revisó: no se cambió nada en este equipo.</span>'), !good || r.laterTotal > 0);
  };

  F.shareBackup = async function () {
    const json = JSON.stringify(Object.assign({ exportedAt: new Date().toISOString(), exportedBy: meta.deviceCode }, window.getSerializableState()));
    const file = new File([json], ownFileName(), { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: ownFileName() });
        meta.lastExport = Date.now(); await kvSet('meta', meta); F.renderBackupBanner();
        return;
      } catch (e) { if (e.name === 'AbortError') return; }
    }
    exportJSON();
  };

  function renderSettingsExtras() {
    const pinBox = $('pin-state');
    if (pinBox) {
      const secure = !!(window.crypto && crypto.subtle);
      pinBox.innerHTML = !secure ? '<span class="text-amber-700">Disponible cuando la app se abre desde https (GitHub Pages).</span>'
        : pinOn() ? `<span class="text-emerald-700 font-semibold">PIN activo</span> · se bloquea tras ${lockMinutes()} min sin uso.` : 'Sin PIN en este equipo.';
      $('pin-remove')?.classList.toggle('hidden', !pinOn());
      $('pin-locknow')?.classList.toggle('hidden', !pinOn());
    }
    const fb = $('folder-box');
    if (fb) {
      $('folder-name').textContent = meta.folderName ? `Carpeta: ${meta.folderName}` : 'Sin carpeta conectada.';
      $('folder-unsupported').classList.toggle('hidden', folderSupported());
      $('folder-actions').classList.toggle('hidden', !folderSupported());
      $('folder-sync-btn').classList.toggle('hidden', !meta.folderName);
      $('folder-forget-btn').classList.toggle('hidden', !meta.folderName);
    }
  }

  // ==================== wiring ====================
  // ==================== 9. REPORTE MENSUAL ====================
  const DAYS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
  const monthName = m => { const [y, mo] = m.split('-').map(Number); return new Date(y, mo - 1, 15).toLocaleDateString('es-MX', { month: 'long', year: 'numeric' }); };
  const vsMonth = r => r.prevDays ? `vs mismos días del mes anterior (1 al ${r.prevDays})` : 'vs mes anterior';
  const chg = (v, r) => v == null ? '<span class="text-slate-500">sin un mes anterior completo</span>' : `<span class="${v >= 0 ? 'text-emerald-700' : 'text-rose-700'} font-semibold">${v >= 0 ? '▲' : '▼'} ${Math.abs(v)}%</span> ${vsMonth(r)}`;
  const curMonth = () => ($('monthly-month') && $('monthly-month').value) || today().slice(0, 7);
  const report = () => C.monthlyReport(state.orders, state.payments, state.catalog, state.inventory, curMonth(), today());
  function renderMonthly() {
    const el = $('monthly-report'); if (!el) return;
    const inp = $('monthly-month'); if (inp && !inp.value) inp.value = today().slice(0, 7);
    const r = report();
    r.exp = C.expensesForMonth(state.expenses, r.month); r.be = C.breakEven(r, r.exp.total);
    if (!r.orders) { el.innerHTML = `<p class="text-sm text-slate-500">Sin órdenes en ${esc(monthName(r.month))}.</p>`; return; }
    const card = (label, value, sub) => `<div class="rounded-xl border border-slate-200 p-3"><p class="text-xs uppercase text-slate-500 font-semibold">${label}</p><p class="text-xl font-extrabold text-slate-900">${value}</p><p class="text-xs text-slate-500">${sub || ''}</p></div>`;
    const maxDay = Math.max(...r.byWeekday, 1);
    const marginPct = r.revenue ? Math.round(r.margin / r.revenue * 100) : 0;
    el.innerHTML = `
      <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
        ${card('Ingresos', money(r.revenue), chg(r.revenueChange, r))}
        ${card('Órdenes', r.orders, chg(r.ordersChange, r))}
        ${card('Pacientes', r.patients, `${r.newPatients} nuevos · ${r.patients - r.newPatients} regresaron`)}
        ${card('Ticket promedio', money(r.avgTicket), `${r.homeDraws} a domicilio`)}
        ${card('Costo de insumos', money(r.cost), 'reactivo + tubo/frasco')}
        ${card('Ganancia de estudios', money(r.margin), `${marginPct}% de los ingresos, antes de gastos del local`)}
        ${r.exp.total ? card('Gastos del local', money(r.exp.total), `renta, luz, gas… <a href="#" class="underline" onclick="switchTab('expenses');return false">ver</a>`) : card('Gastos del local', '—', `<a href="#" class="underline text-brand-700" onclick="switchTab('expenses');return false">Agregar renta, luz, gas…</a>`)}
        ${r.exp.total ? card('Ganancia real', `<span class="${r.be.realProfit < 0 ? 'text-rose-700' : 'text-emerald-700'}">${money(r.be.realProfit)}</span>`, r.be.breakEvenRevenue ? `se cubren gastos con ${money(r.be.breakEvenRevenue)} de ingreso` : '') : ''}
        ${card('Cobrado en el mes', money(r.collected), 'pagos registrados')}
        ${card('Por cobrar', money(r.owed), `de órdenes del mes${r.billed ? `. Aparte, ${money(r.billed)} cargados a empresas` : ''}`)}
        ${F.deliveryCard(r.month, card)}
      </div>
      ${F.deliveryDetail(r.month)}
      <div class="grid grid-cols-1 lg:grid-cols-3 gap-4 mt-4">
        <div class="lg:col-span-2 overflow-x-auto"><h4 class="text-xs font-bold uppercase text-slate-500 mb-1">Estudios del mes</h4>
          <table class="w-full text-sm"><thead class="text-xs uppercase text-slate-500"><tr><th class="text-left py-1">Estudio</th><th>Cant.</th><th class="text-right">Ingreso</th><th class="text-right">Costo</th><th class="text-right">Ganancia</th></tr></thead><tbody>
          ${r.topStudies.slice(0, 12).map(s => `<tr class="border-t border-slate-100"><td class="py-1">${esc(s.name)}</td><td class="text-center">${s.count}</td><td class="text-right">${money(s.revenue)}</td><td class="text-right text-slate-500">${money(s.cost)}</td><td class="text-right font-semibold ${s.profit < 0 ? 'text-rose-700' : 'text-emerald-700'}">${money(s.profit)}</td></tr>`).join('')}
          </tbody></table></div>
        <div><h4 class="text-xs font-bold uppercase text-slate-500 mb-1">Días con más órdenes</h4>
          ${r.byWeekday.map((n, i) => `<div class="flex items-center gap-2 text-xs my-1"><span class="w-8 text-slate-500">${DAYS[i]}</span><div class="flex-1 bg-slate-100 rounded h-3"><div class="bg-brand-600 h-3 rounded" style="width:${Math.round(n / maxDay * 100)}%"></div></div><span class="w-6 text-right">${n}</span></div>`).join('')}
        </div>
      </div>`;
  }
  F.renderMonthly = renderMonthly;
  F.monthlyCSV = function () {
    const r = report();
    const rows = [['Mes', r.month], ['Ingresos', r.revenue], ['Órdenes', r.orders], ['Pacientes', r.patients], ['Pacientes nuevos', r.newPatients],
      ['Ticket promedio', r.avgTicket], ['A domicilio', r.homeDraws], ['Costo insumos', r.cost], ['Ganancia de estudios', r.margin],
      ['Gastos del local', C.expensesForMonth(state.expenses, r.month).total], ['Ganancia real', C.breakEven(r, C.expensesForMonth(state.expenses, r.month).total).realProfit],
      ['Cobrado', r.collected], ['Por cobrar', r.owed], ['Cargado a empresas', r.billed],
      [], ['Estudio', 'Cantidad', 'Ingreso', 'Costo', 'Ganancia'], ...r.topStudies.map(s => [s.name, s.count, s.revenue, s.cost, s.profit])];
    downloadBlob(C.toCSV(rows), 'text/csv;charset=utf-8;', `Zigma_Laboratorios_Reporte_${r.month}.csv`);
  };
  F.monthlyWhatsApp = function () {
    const r = report(); const pct = v => v == null ? '' : ` (${v >= 0 ? '+' : ''}${v}% ${vsMonth(r)})`;
    const msg = `*Reporte ${monthName(r.month)}* — ${state.settings.labName}\nIngresos: ${money(r.revenue)}${pct(r.revenueChange)}\nÓrdenes: ${r.orders}${pct(r.ordersChange)}\nPacientes: ${r.patients} (${r.newPatients} nuevos)\nTicket promedio: ${money(r.avgTicket)}\nGanancia de estudios: ${money(r.margin)}\nGastos del local: ${money(C.expensesForMonth(state.expenses, r.month).total)}\nGanancia real: ${money(C.breakEven(r, C.expensesForMonth(state.expenses, r.month).total).realProfit)}\nPor cobrar: ${money(r.owed)}\nTop: ${r.topStudies.slice(0, 3).map(s => `${s.name} (${s.count})`).join(', ')}`;
    F.waOpen(state.settings.phone, msg, 'Teléfono del laboratorio');
  };

  // ==================== 10. RECORDATORIOS POR CONDICIÓN ====================
  function renderFollowUps() {
    const list = C.followUps(state.orders, state.catalog, today());
    const badge = $('badge-followups');
    if (badge) { badge.textContent = list.length; badge.classList.toggle('hidden', !list.length); }
    const el = $('reminders-list'); if (!el) return;
    const color = { glucosa: 'bg-amber-100 text-amber-800', anemia: 'bg-rose-100 text-rose-800', tiroides: 'bg-violet-100 text-violet-800', lipidos: 'bg-orange-100 text-orange-800', renal: 'bg-sky-100 text-sky-800', psa: 'bg-indigo-100 text-indigo-800', anual: 'bg-slate-100 text-slate-700' };
    el.innerHTML = list.map(d => `
      <div class="border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div><p class="font-bold text-slate-900 text-sm">${esc(d.name)} <span class="text-slate-500 font-normal">· ${esc(C.ageText(d.age))}</span>
          <span class="ml-1 text-xs font-semibold px-2 py-0.5 rounded-full ${color[d.rule.id] || ''}">${esc(d.rule.label)}</span></p>
          <p class="text-xs text-slate-500">Última visita ${esc(d.lastDate)} (hace ${d.days} días)${d.flagged.length ? ' · Fuera de rango: ' + esc(d.flagged.join(', ')) : ''}</p></div>
        <div class="flex gap-2"><button onclick="Features.sendFollowUp('${esc(d.key)}', '${d.rule.id}')" class="bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold px-4 py-2 rounded-xl flex items-center gap-1.5"><i class="fa-brands fa-whatsapp text-sm"></i> Enviar</button>
          <button onclick="Features.markFollowUp('${esc(d.key)}', '${d.rule.id}')" class="bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold px-3 py-2 rounded-xl" title="Quitar de la lista sin enviar">Listo</button></div>
      </div>`).join('') || '<p class="text-sm text-slate-500">No hay pacientes por recordar hoy.</p>';
  }
  F.renderFollowUps = renderFollowUps;
  F.markFollowUp = function (key, ruleId, quiet) {
    const p = C.groupPatients(state.orders).find(x => x.key === key); if (!p) return;
    const o = p.visits[0]; o.reminded = Object.assign({}, o.reminded, { [ruleId]: today() });
    saveState(); renderFollowUps(); if (!quiet) showToast('Quitado de la lista.');
  };
  F.sendFollowUp = function (key, ruleId) {
    const d = C.followUps(state.orders, state.catalog, today()).find(x => x.key === key && x.rule.id === ruleId); if (!d) return;
    const S = state.settings;
    const msg = ruleId === 'anual'
      ? `Hola *${d.name}*, le saluda ${S.qcName} de *${S.labName}*. Ya pasó un año desde su último chequeo (${d.lastDate}). Le recomendamos sus estudios de rutina; también tomamos muestras a domicilio en El Castillo. ¿Le agendo?`
      : `Hola *${d.name}*, le saluda ${S.qcName} de *${S.labName}*. En sus estudios del ${d.lastDate} ${d.rule.why}. Ya es buen momento para su *${d.rule.label.toLowerCase()}*, si su médico así lo indicó. Podemos tomar la muestra a domicilio. ¿Le agendo?`;
    if (!F.waOpen(d.phone, msg, d.name)) return;
    F.markFollowUp(key, ruleId, true);
  };

  // ==================== 11. HISTORIAL DEL PACIENTE (PDF) ====================
  F.historyPDF = async function (key) {
    const p = C.groupPatients(state.orders).find(x => x.key === key); if (!p) return;
    try {
      const jsPDF = await loadJsPDF();
      const doc = new jsPDF({ unit: 'mm', format: 'letter' }); const S = F.S();
      const visits = p.visits.slice().reverse().filter(o => Object.values(o.results || {}).some(v => String(v || '').trim()));
      if (!visits.length) { showToast('Este paciente aún no tiene resultados capturados.', 'warning'); return; }
      // rows: one per parameter (label+unit), values by visit
      const rows = new Map(); let hidHiv = false;
      visits.forEach(o => (o.tests || []).forEach(tid => {
        const t = state.catalog.find(x => x.id === tid); if (!t) return;
        (t.params || []).forEach(prm => {
          const v = String((o.results || {})[prm.key] || '').trim(); if (!v) return;
          if (C.isHiv({ params: [prm] }) && !C.hivMaySend(o, state.catalog)) { hidHiv = true; return; } // this file goes out by WhatsApp
          const k = prm.label + '|' + (prm.unit || '');
          const r = rows.get(k) || { label: prm.label, unit: prm.unit || '', prm, pts: [] };
          r.pts.push({ date: o.date, v, n: parseFloat(v.replace(',', '.')), flag: C.evaluateResult(prm, v, o.sex).flag });
          rows.set(k, r);
        });
      }));
      let y = 16;
      drawWatermark(doc); drawLogo(doc, 15, 7.5, 15);
      doc.setFont('helvetica', 'bold'); doc.setFontSize(16); doc.setTextColor(17, 94, 89); doc.text(pdfText(S.labName), 33, y);
      doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(60);
      doc.text(pdfText(`Responsable Sanitario: ${S.qcName} · Céd. Prof. ${S.cedula}`), 33, y += 5.5); doc.text(pdfText(`${S.address} · Tel/WhatsApp ${S.phone}`), 33, y += 4.2);
      doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.setTextColor(0); doc.text('HISTORIAL DE RESULTADOS', 200, 18, { align: 'right' });
      doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.text(pdfText(`Emitido: ${today()}`), 200, 23, { align: 'right' });
      doc.setDrawColor(15, 118, 110); doc.setLineWidth(0.6); doc.line(15, y += 4, 200, y);
      const k = F.knownClinical(p.visits);
      doc.setFontSize(10); doc.text(pdfText(`Edad / Sexo: ${C.ageText(p.age)} / ${p.sex || 'sin registrar'}`), 120, y + 7);
      { const nl = doc.splitTextToSize(pdfText(`Paciente: ${p.name}`), 100); doc.text(nl, 15, y += 7); y += (nl.length - 1) * 4.5; }
      const extra = [k.bloodType && `Tipo de sangre: ${k.bloodType}`, k.weight && `Peso: ${k.weight} kg`, k.bmi && `IMC: ${k.bmi}`].filter(Boolean).join('   ·   ');
      doc.text(pdfText(`${visits.length} visita(s) con resultados, del ${visits[0].date} al ${visits[visits.length - 1].date}`), 15, y += 5.5);
      if (extra) doc.text(pdfText(extra), 15, y += 5.5);
      y += 7;
      // ---- table: last 6 visits as columns
      const cols = visits.slice(-6).map(o => o.date);
      const cw = Math.min(26, 110 / cols.length);
      const head = () => { doc.setFont('helvetica', 'bold'); doc.setFontSize(8); doc.setTextColor(90); doc.text('PARÁMETRO', 15, y); cols.forEach((d, i) => doc.text(d.slice(2), 75 + i * cw, y)); doc.text('REFERENCIA', 186, y, { align: 'right' }); doc.setDrawColor(30); doc.setLineWidth(0.3); doc.line(15, y + 1.5, 200, y + 1.5); y += 5.5; };
      const page = need => { if (y + need > 262) { doc.addPage(); drawWatermark(doc); y = 18; return true; } return false; };
      head();
      [...rows.values()].forEach(r => {
        if (page(6)) head();
        doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(30);
        doc.text(pdfText(r.label + (r.unit ? ` (${r.unit})` : '')).slice(0, 38), 15, y);
        cols.forEach((d, i) => { const pt = r.pts.filter(x => x.date === d).pop(); if (!pt) return;
          const fl = F.S().printFlags ? pt.flag : '';
          if (fl) { doc.setFont('helvetica', 'bold'); doc.setTextColor(190, 18, 60); } else { doc.setFont('helvetica', 'normal'); doc.setTextColor(30); }
          doc.text(pdfText(pt.v + (fl === 'high' ? ' A' : fl === 'low' ? ' B' : fl ? ' *' : '')).slice(0, 12), 75 + i * cw, y); });
        doc.setFont('helvetica', 'normal'); doc.setTextColor(90); doc.text(pdfText(C.rangeFor(r.prm, p.sex).ref || '').slice(0, 18), 200, y, { align: 'right' });
        y += 5;
      });
      doc.setFontSize(7.5); doc.setTextColor(120); doc.text(F.S().printFlags ? 'A = alto, B = bajo, * = fuera de referencia. Se muestran las últimas 6 visitas.' : 'Se muestran las últimas 6 visitas.', 15, y += 2);
      // ---- charts: numeric parameters with 2+ values
      const charts = [...rows.values()].filter(r => r.pts.filter(x => !isNaN(x.n)).length >= 2);
      if (charts.length) { y += 8; if (page(20)) {} doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.setTextColor(0); doc.text('Evolución', 15, y); y += 4; }
      charts.forEach((r, idx) => {
        const col = idx % 2, W = 88, H = 38, x0 = 15 + col * 97;
        if (col === 0 && page(H + 12)) {}
        const pts = r.pts.filter(x => !isNaN(x.n)).slice(-12);
        const rg = C.rangeFor(r.prm, p.sex);
        const vals = pts.map(x => x.n).concat([rg.min, rg.max].filter(v => v != null && isFinite(v)));
        let lo = Math.min(...vals), hi = Math.max(...vals); if (hi === lo) { hi += 1; lo -= 1; } const pad = (hi - lo) * 0.12; lo -= pad; hi += pad;
        const X = i => x0 + 8 + (pts.length === 1 ? (W - 12) / 2 : i / (pts.length - 1) * (W - 12));
        const Y = v => y + 6 + (H - 12) * (1 - (v - lo) / (hi - lo));
        doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5); doc.setTextColor(30); doc.text(pdfText(r.label + (r.unit ? ` (${r.unit})` : '')).slice(0, 50), x0, y + 3);
        doc.setDrawColor(210); doc.setLineWidth(0.2); doc.rect(x0, y + 4.5, W, H - 6);
        if (rg.min != null && rg.max != null && isFinite(rg.min) && isFinite(rg.max)) { doc.setFillColor(220, 245, 238); doc.rect(x0 + 0.2, Math.max(y + 4.7, Y(rg.max)), W - 0.4, Math.min(Y(rg.min), y + H - 1.7) - Math.max(y + 4.7, Y(rg.max)), 'F'); }
        doc.setDrawColor(15, 118, 110); doc.setLineWidth(0.6);
        for (let i = 1; i < pts.length; i++) doc.line(X(i - 1), Y(pts[i - 1].n), X(i), Y(pts[i].n));
        pts.forEach((pt, i) => { if (pt.flag) doc.setFillColor(190, 18, 60); else doc.setFillColor(15, 118, 110); doc.circle(X(i), Y(pt.n), 0.9, 'F');
          doc.setFont('helvetica', 'normal'); doc.setFontSize(6.5); doc.setTextColor(60); doc.text(pdfText(pt.v).slice(0, 8), X(i), Y(pt.n) - 1.6, { align: 'center' }); });
        doc.setFontSize(6.5); doc.setTextColor(120); doc.text(pts[0].date.slice(2), x0 + 2, y + H + 1.2); doc.text(pts[pts.length - 1].date.slice(2), x0 + W - 2, y + H + 1.2, { align: 'right' });
        if (col === 1 || idx === charts.length - 1) y += H + 6;
      });
      page(20); y = Math.max(y + 10, 240);
      addSignature(doc, S, y);
      doc.setDrawColor(120); doc.setLineWidth(0.3); doc.line(70, y, 145, y);
      doc.setFont('helvetica', 'bold'); doc.setFontSize(9); doc.setTextColor(30); doc.text(pdfText(S.qcName), 107.5, y += 4.5, { align: 'center' });
      doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.text(pdfText(`Responsable Sanitario · Céd. Prof. ${S.cedula}`), 107.5, y += 4, { align: 'center' });
      doc.setFontSize(7); doc.setTextColor(130); doc.text(pdfText(S.legalFooter), 107.5, 272, { align: 'center' });
      const fname = `Historial_${String(p.name || 'paciente').replace(/[^A-Za-z0-9ÁÉÍÓÚÑáéíóúñ]+/g, '_')}.pdf`;
      if (hidHiv) showToast('El resultado de VIH no va en el historial: el paciente lo recibe en persona.', 'warning');
      await shareFile(doc.output('blob'), fname, `Hola ${p.name}, le comparto su historial de resultados de ${S.labName}.`, p.phone);
    } catch (e) { showToast(e.message || 'No se pudo crear el historial.', 'error'); }
  };

  // ==================== 12. PACIENTES DE DEMOSTRACIÓN ====================
  // Deterministic ids (ZIG-YYYY-DEMO-NNN, pay_demo_N, mov_demo_N): loading twice updates instead of duplicating.
  // Example labs. Each one shows a different situation for the forecasts; 'completo' shows every feature.
  const DEMOS = {
    completo: { label: 'Completo: un año, para ver todas las funciones', hint: 'Crece de 25 a 45 órdenes al mes, con un brote de dengue, un control de calidad que se desvía y pacientes con datos difíciles.', days: 364, rate: m => 25 + (11 - m) * 1.8, full: true },
    nuevo: { label: 'Recién abierto: 3 semanas', hint: 'Así se ve al principio: la app dice que está aprendiendo y compra por el mínimo, sin inventar números.', days: 20, rate: () => 45 },
    inicio: { label: 'Dos meses: cálculo preliminar', hint: 'Ya calcula, pero con un rango amplio y sin haberse puesto a prueba.', days: 58, rate: () => 40 },
    estable: { label: 'Estable: un año igual', hint: 'Unas 40 órdenes al mes. Casi no debe haber avisos: las subidas y bajadas son casualidad.', days: 364, rate: () => 40 },
    temporada: { label: 'Por temporada: dos años', hint: 'Mucho más trabajo y dengue de agosto a octubre. Con dos años la app puede reconocer la temporada.', days: 729, rate: (m, month) => month >= 8 && month <= 10 ? 85 : 35, rainy: true },
    caida: { label: 'Bajó de golpe: hace 5 semanas', hint: 'De unas 60 órdenes al mes a unas 18. La app debe avisar y dejar de comprar para el nivel anterior.', days: 364, rate: () => 60, drop: 35 }
  };
  F.demoHint = function () {
    const el = $('demo-kind'); if (!el) return;
    if (!el.options.length) el.innerHTML = Object.entries(DEMOS).map(([k, d]) => `<option value="${k}">${esc(d.label)}</option>`).join('');
    $('demo-hint').textContent = DEMOS[el.value].hint;
  };
  F.loadShowcase = function () {
    const kind = DEMOS[$('demo-kind')?.value] ? $('demo-kind').value : 'completo';
    const real = state.orders.filter(o => !/-DEMO-/.test(o.id));
    if (real.length) { showToast(`Ya hay ${real.length} orden(es) reales en este equipo. La demostración solo se carga en un equipo sin pacientes reales.`, 'warning'); return; }
    openConfirmModal('Cargar pacientes de demostración',
      `${DEMOS[kind].label}. Reemplaza la demostración anterior, si hay una. Cuando termines de probar, usa "Limpiar Datos de Prueba" para borrar todo.`,
      () => {
        const isDemo = { orders: r => /-DEMO-/.test(r.id), payments: r => /^pay_demo_/.test(r.id) || /-DEMO-/.test(r.orderId || ''), movements: r => /^mov_demo_/.test(r.id), qcControls: r => /^qc_demo_/.test(r.id), qcRuns: r => /^qcr_demo_/.test(r.id), expenses: r => /^exp_demo_/.test(r.id), appointments: r => /^cit_demo_/.test(r.id), quotes: r => /^cot_demo_/.test(r.id), companies: r => /^emp_demo_/.test(r.id), equipment: r => /^eq_demo_/.test(r.id), logs: r => /^log_demo_/.test(r.id) };
        const d = buildShowcase(kind);
        Object.keys(isDemo).forEach(col => { state[col] = (state[col] || []).filter(r => !isDemo[col](r)).concat(d[col]); });
        C.recomputeStock(state);
        state.orders.sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.id.localeCompare(a.id));
        state.selectedOrderId = null; F.invalidatePaid();
        saveState(); renderAll();
        showToast(`Listo: ${d.orders.length} órdenes de ${d.patients} pacientes de demostración. Mira Resumen e Inventario.`);
      });
  };

  function buildShowcase(kind) {
    const SC = DEMOS[kind] || DEMOS.completo;
    let seed = 20261217; const rnd = () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
    const pick = a => a[Math.floor(rnd() * a.length)];
    const ago = n => { const x = new Date(); x.setDate(x.getDate() - n); return localDateStr(x); };
    const byId = id => state.catalog.find(t => t.id === id);
    const REF = ['Directo / Mostrador', 'Recomendación Familiar', 'Facebook El Castillo', 'Dr. Roberto Méndez (General)', 'Dra. Ana Lucía Torres (Ginecología)', 'Farmacia El Castillo', 'Google Maps / WhatsApp Directo'];
    const DEMO_DIFF = { seg: '58', ban: '2', lin: '30', mon: '6', eos: '3', bas: '1' };
    const normalValue = (p, sex) => {
      if (DEMO_DIFF[p.key.slice(3)] && p.unit === '%') return DEMO_DIFF[p.key.slice(3)]; // the six add up to 100
      if (p.options || p.normal) return [].concat(p.normal || p.options)[0] || '';
      const r = C.rangeFor(p, sex); if (r.min == null || r.max == null || !isFinite(r.min) || !isFinite(r.max) || r.max >= 999) return '';
      const v = r.min + (r.max - r.min) * (0.25 + rnd() * 0.5); return String(r.max - r.min < 5 ? Math.round(v * 10) / 10 : Math.round(v));
    };
    // [name, sex, age, phone, visits: [daysAgo, tests[], overrides{}], clinical]
    const P = [
      ['Rosa Elena Vásquez', 'Femenino', 62, '2281000101', [[372, ['pkg_diab'], { gluc_a: '182', pd_gluc: '182', hba1c: '8.4', pd_a1c: '8.4' }], [282, ['glucosa', 'hba1c'], { gluc_a: '165', hba1c: '7.9' }], [190, ['glucosa', 'hba1c'], { gluc_a: '149', hba1c: '7.4' }], [86, ['pkg_diab'], { gluc_a: '131', pd_gluc: '131', hba1c: '7.0', pd_a1c: '7.0' }]], { weight: 78, height: 156, meds: 'Metformina 850 mg', bloodType: 'O+' }],
      ['Juan Carlos Ortiz', 'Masculino', 55, '2281000102', [[360, ['lipidos'], { col_l: '262', ldl: '178', trig_l: '240', hdl: '38' }], [176, ['lipidos', 'qs6'], { col_l: '231', ldl: '150', trig_l: '205', hdl: '41', col: '231', trig: '205' }]], { weight: 92, height: 172, meds: 'Atorvastatina 20 mg' }],
      ['Guadalupe Martínez Cruz', 'Femenino', 34, '2281000103', [[180, ['bh', 'ferritina'], { hb: '9.6', hto: '30', ferr: '6' }], [118, ['bh'], { hb: '10.4', hto: '32' }], [58, ['bh', 'ferritina'], { hb: '11.3', hto: '35', ferr: '11' }]], { weight: 58, height: 158, meds: 'Sulfato ferroso' }],
      ['Alberto Sánchez Luna', 'Masculino', 48, '2281000104', [[300, ['tiroideo'], { tsh: '6.9' }], [210, ['tiroideo'], { tsh: '5.4' }], [32, ['tiroideo'], { tsh: '3.1' }]], { meds: 'Levotiroxina 50 mcg', weight: 84, height: 175 }],
      ['Sofía Hernández Ruiz', 'Femenino', 28, '2281000105', [[75, ['pkg_prenatal'], { pp_hb: '11.9', pp_gluc: '84' }], [12, ['bh', 'ego'], { hb: '11.6' }]], { pregnant: true, weight: 64, height: 162, bloodType: 'A+' }],
      ['Pedro Ramírez Aguilar', 'Masculino', 74, '2281000106', [[340, ['pkg_adulto'], {}], [250, ['qs6', 'psa'], { psa: '5.2', creat: '1.4' }], [150, ['psa'], { psa: '5.9' }], [40, ['pkg_adulto'], { creat: '1.5' }]], { weight: 70, height: 165, meds: 'Losartán 50 mg', homeDraw: true }],
      ['Leticia Morales Paz', 'Femenino', 41, '2281000107', [[362, ['qs6', 'bh', 'ego'], {}]], { weight: 66, height: 160 }],
      ['Martha Jiménez Rivas', 'Femenino', 58, '2281000108', [[268, ['colesterol', 'trigliceridos'], { col_t: '228', trig_t: '190' }], [88, ['glucosa', 'colesterol'], { gluc_a: '112', col_t: '205' }]], { weight: 74, height: 155 }]
    ];
    // ---- A realistic year: ~25 orders a month a year ago, growing to ~45 now; about 3 in 10 visits are returning patients.
    const SINGLE = [['bh'], ['ego'], ['qs6'], ['glucosa'], ['grupo_rh'], ['embarazo_orina'], ['febriles'], ['pcr'], ['dengue'], ['vdrl', 'vih'], ['bh', 'ego'], ['pkg_esc'], ['urocultivo'], ['vitd'], ['copro'],
      ['glucosa'], ['bh'], ['lipidos'], ['qs6', 'ego'], ['pkg_adulto'], ['tiroideo'], ['hba1c'], ['pap'], ['psa'], ['bh', 'glucosa']];
    const FIRST = [['María', 'F'], ['José', 'M'], ['Carmen', 'F'], ['Luis', 'M'], ['Ana', 'F'], ['Miguel', 'M'], ['Verónica', 'F'], ['Jorge', 'M'], ['Patricia', 'F'], ['Ricardo', 'M'],
      ['Laura', 'F'], ['Fernando', 'M'], ['Diana', 'F'], ['Raúl', 'M'], ['Isabel', 'F'], ['Daniel', 'M'], ['Gabriela', 'F'], ['Héctor', 'M'], ['Silvia', 'F'], ['Arturo', 'M'],
      ['Teresa', 'F'], ['Óscar', 'M'], ['Juana', 'F'], ['Francisco', 'M'], ['Alejandra', 'F'], ['Eduardo', 'M'], ['Rocío', 'F'], ['Sergio', 'M'], ['Adriana', 'F'], ['Manuel', 'M'],
      ['Elena', 'F'], ['Roberto', 'M'], ['Yolanda', 'F'], ['Antonio', 'M'], ['Beatriz', 'F'], ['Javier', 'M'], ['Lorena', 'F'], ['Alejandro', 'M'], ['Norma', 'F'], ['Iván', 'M'],
      ['Ximena', 'F'], ['Emiliano', 'M'], ['Valeria', 'F'], ['Santiago', 'M']];
    const LAST = ['García', 'López', 'Pérez', 'González', 'Rodríguez', 'Flores', 'Torres', 'Domínguez', 'Castillo', 'Romero', 'Herrera', 'Medina', 'Aguilar', 'Vargas', 'Reyes', 'Cortés',
      'Mendoza', 'Silva', 'Navarro', 'Ríos', 'Luna', 'Campos', 'Hernández', 'Martínez', 'Sánchez', 'Ramírez', 'Cruz', 'Morales', 'Jiménez', 'Ortiz', 'Gutiérrez', 'Chávez', 'Ramos',
      'Ruiz', 'Álvarez', 'Contreras', 'Landa', 'Murrieta', 'Bárcenas', 'Utrera'];
    if (!SC.full) P.length = 0; // the story patients belong to the full demo only
    const usedPhones = new Set(P.map(x => x[3]));
    const newPhone = () => { let ph; do ph = '228' + String(1000000 + Math.floor(rnd() * 8999999)); while (usedPhones.has(ph)); usedPhones.add(ph); return ph; };
    const newAge = () => { const r = rnd(); return r < 0.1 ? 1 + Math.floor(rnd() * 12) : r < 0.25 ? 13 + Math.floor(rnd() * 12) : r < 0.75 ? 25 + Math.floor(rnd() * 35) : 60 + Math.floor(rnd() * 30); };
    const pool = [];
    for (let m = Math.ceil((SC.days + 1) / 30.4) - 1; m >= 0; m--) {
      const month = Number(ago(Math.round(m * 30.4 + 15)).slice(5, 7)), count = Math.round(SC.rate(m, month) + rnd() * 5);
      for (let k = 0; k < count; k++) {
        const days = Math.floor(m * 30.4 + rnd() * 30.4) + 1;
        if (days > SC.days || (SC.drop && days <= SC.drop && rnd() < 0.7)) continue;
        const back = pool.filter(x => x.firstDays > days + 20);
        let who;
        if (back.length && rnd() < 0.3) who = pick(back);
        else {
          const [f, sx] = pick(FIRST), age = newAge();
          who = { row: [`${f} ${pick(LAST)} ${pick(LAST)}`, sx === 'F' ? 'Femenino' : 'Masculino', age, newPhone(), [], rnd() < 0.4 ? { weight: age < 13 ? 12 + age * 3 : 52 + Math.floor(rnd() * 40), height: age < 13 ? 80 + age * 6 : 150 + Math.floor(rnd() * 30) } : {}], firstDays: days };
          pool.push(who); P.push(who.row);
        }
        let tests = SC.rainy && month >= 8 && month <= 10 && rnd() < 0.45 ? ['dengue', 'bh'] : pick(SINGLE);
        if (who.row[1] === 'Masculino') tests = tests.filter(t => !['pap', 'embarazo_orina', 'hcg'].includes(t));
        else tests = tests.filter(t => t !== 'psa');
        if (!tests.length) tests = ['bh'];
        who.row[4].push([days, tests, {}]);
      }
    }
    // ---- Messy cases a real lab sees. They test that the app keeps different people apart and survives missing data.
    // [name, sex, age, phone, visits, clinical, extra{colonia, cp}]  visit opts: {cancel, unpaid, pending}
    if (SC.full) for (let k = 0; k < 14; k++) P.push([`${pick(FIRST)[0]} ${pick(LAST)} ${pick(LAST)}`, 'Femenino', newAge(), newPhone(), [[2 + k * 2, ['dengue', 'bh'], {}]], {}]); // outbreak in the last month
    if (SC.full) P.push(
      ['María García López', 'Femenino', 34, '2281110001', [[200, ['bh'], {}], [40, ['glucosa'], {}]], {}, { colonia: 'El Castillo', cp: '91196' }],
      ['María García López', 'Femenino', 67, '2281110002', [[150, ['qs6'], {}], [10, ['lipidos'], {}]], {}, { colonia: 'Coatepec Centro', cp: '91500' }],
      ['Juan Pérez Hernández', 'Masculino', 41, '', [[300, ['glucosa'], {}]], {}, { colonia: 'Briones', cp: '91197' }],
      ['Juan Pérez Hernández', 'Masculino', 8, '', [[90, ['bh'], {}]], {}, { colonia: 'Las Trancas', cp: '91194' }],
      ['Lucía Romero Díaz', 'Femenino', 36, '2281110005', [[120, ['pkg_prenatal'], {}], [20, ['bh'], {}]], {}, { colonia: 'El Castillo', cp: '91196' }],
      ['Mateo Romero Díaz', 'Masculino', 6, '2281110005', [[20, ['copro'], {}]], {}, { colonia: 'El Castillo', cp: '91196' }],
      ['Sofía Romero Díaz', 'Femenino', 3, '2281110005', [[20, ['ego'], {}]], {}, { colonia: 'El Castillo', cp: '91196' }],
      ['JOSE LUIS PEREZ', 'Masculino', 50, '2281110006', [[250, ['glucosa'], {}]], {}, {}],
      ['José Luis Pérez', 'Masculino', 50, '228 111 0006', [[60, ['glucosa', 'hba1c'], {}]], {}, {}],
      ['Carmen', '', '', '', [[45, ['bh'], {}]], {}, { colonia: '', cp: '' }],
      ['Bebé de Ana Torres', 'Femenino', 0, '2281110010', [[15, ['bh'], {}]], {}, {}],
      ['Refugio Campos Utrera', 'Femenino', 98, '2281110011', [[100, ['qs6'], {}], [8, ['qs6', 'ego'], {}, { pending: true }]], { homeDraw: true }, {}],
      ['María de los Ángeles Guadalupe del Carmen Fernández de la Garza Villaseñor', 'Femenino', 45, '+52 228 111 0012', [[70, ['pkg_adulto'], {}]], {}, {}],
      ["Rodolfo O'Farrill Ruiz", 'Masculino', 52, '2281110013', [[130, ['lipidos'], {}], [30, ['lipidos'], {}, { unpaid: true }]], {}, {}],
      ['Ernesto Peña Muñoz', 'Masculino', 29, '2281110', [[55, ['vdrl', 'vih'], {}, { cancel: true }], [50, ['vdrl', 'vih'], {}]], {}, {}],
      ['Gloria Bárcenas Landa', 'Femenino', 71, '2281110015', [[65, ['glucosa'], {}, { unpaid: true }], [26, ['bh'], {}, { pending: true }]], {}, {}]
    );
    const visits = [];
    // Colonias near the lab, weighted: most patients from the lab's own colonia (for the "¿De dónde vienen?" report).
    const COL = [['El Castillo', '91196'], ['El Castillo', '91196'], ['El Castillo', '91196'], ['Pacho Viejo', '91637'], ['Pacho Viejo', '91637'], ['Coatepec Centro', '91500'], ['Las Trancas', '91194'], ['Briones', '91197'], ['', '']];
    P.forEach(([name, sex, age, phone, vs, clin, extra]) => { const [colonia, cp] = extra && extra.colonia != null ? [extra.colonia, extra.cp] : pick(COL); vs.forEach(([days, tests, over, opts]) => visits.push({ name, sex, age, phone, days, tests, over, clin, opts: opts || {}, ref: pick(REF), colonia, cp })); });
    visits.sort((a, b) => b.days - a.days);
    const orders = [], payments = [], movements = [];
    const counters = {};
    visits.forEach((v, idx) => {
      const date = ago(v.days), year = date.slice(0, 4);
      counters[year] = (counters[year] || 0) + 1;
      const id = `ZIG-${year}-DEMO-${String(counters[year]).padStart(3, '0')}`;
      const tests = v.tests.filter(byId);
      const home = !!v.clin.homeDraw || rnd() < 0.15;
      const total = tests.reduce((s, t) => s + Number(byId(t).price || 0), 0) + (home ? Number(state.settings.homeDrawFee || 0) : 0);
      const pending = v.days <= 2 || !!v.opts.pending;
      const results = {};
      if (!pending) tests.forEach(t => (byId(t).params || []).forEach(p => { const val = v.over[p.key] != null ? v.over[p.key] : normalValue(p, v.sex); if (val !== '') results[p.key] = val; }));
      const clin = Object.assign({}, v.clin); delete clin.homeDraw;
      if (clin.weight) clin.weight = Math.round((clin.weight + (rnd() - 0.5) * 3) * 10) / 10;
      orders.push(Object.assign({ id, date, patientName: v.name, age: v.age, sex: v.sex, phone: v.phone, referral: v.ref, homeDraw: home, colonia: v.colonia, cp: v.cp,
        address: home ? 'Col. El Castillo, Xalapa' : '', fastingNote: home ? 'Ayuno 8 hrs' : '', tests, total, status: pending ? 'Pendiente' : 'Completado',
        results, payTracked: true, fastingHours: 8 + Math.floor(rnd() * 4),
        createdAt: `${date}T${String(8 + Math.floor(rnd() * 4)).padStart(2, '0')}:15:00`,
        ...(v.opts.cancel ? { status: 'Cancelada', cancel: { reason: 'Se capturó dos veces', at: `${date}T12:00:00`, by: 'DEMO', prevStatus: 'Completado' } } : {}),
        ...(pending ? {} : { completedAt: `${date}T${String(13 + Math.floor(rnd() * 6)).padStart(2, '0')}:40:00`, validatedBy: state.settings.qcName }) }, clin));
      const partial = v.days < 25 && rnd() < 0.35;
      const paid = v.opts.unpaid ? 0 : partial ? Math.round(total * 0.5 / 10) * 10 : total;
      if (paid > 0) payments.push({ id: 'pay_demo_' + idx, orderId: id, date, time: date + 'T10:30:00', amount: paid, method: pick(['Efectivo', 'Efectivo', 'Transferencia', 'Tarjeta']), device: 'DEMO' });
      tests.forEach((t, k) => { C.studyMaterials(byId(t), state.inventory).forEach(({ item: it, qty }, n) => movements.push({ id: `mov_demo_${idx}_${k}${n ? '_' + n : ''}`, date: date + 'T10:00:00.000Z', itemId: it.id, itemName: it.name, qty, type: 'salida', device: 'Demostración', reason: `Orden ${id} (demostración)` })); });
    });
    // Purchases: opening stock, then a delivery each time an item gets close to its minimum.
    state.inventory.forEach(it => {
      const outs = movements.filter(m => m.itemId === it.id), min = Number(it.min) || 10; let bal = min * 3, n = 0;
      const buy = (date, qty, reason) => movements.push({ id: `mov_demo_in_${it.id}_${n++}`, date, itemId: it.id, itemName: it.name, qty, type: 'entrada', device: 'Demostración', reason });
      buy(ago(SC.days + 1) + 'T09:00:00.000Z', bal, 'Compra inicial (demostración)');
      outs.forEach(m => { bal -= m.qty; if (bal < min * 0.8) { buy(m.date.slice(0, 10) + 'T18:00:00.000Z', min * 2, 'Compra (demostración)'); bal += min * 2; } });
    });
    // Three control materials with 20 daily runs; the glucose control ends with a 1-2s warning to show the rules.
    const qcControls = [{ id: 'qc_demo_gluc_n1', analyte: 'Glucosa', level: 'N1', lot: 'DEMO-24', mean: 95, sd: 3, unit: 'mg/dL' },
      { id: 'qc_demo_col_n1', analyte: 'Colesterol Total', level: 'N1', lot: 'DEMO-24', mean: 180, sd: 6, unit: 'mg/dL' },
      { id: 'qc_demo_creat_n1', analyte: 'Creatinina', level: 'N1', lot: 'DEMO-24', mean: 1, sd: 0.05, unit: 'mg/dL' }];
    const qcRuns = [];
    qcControls.forEach(c => { for (let d = Math.min(19, SC.days); d >= 0; d--) {
      // Creatinine climbs a little every day but breaks no Westgard rule yet: only the drift warning sees it.
      const z = c.id === 'qc_demo_creat_n1' && SC.full ? -1.3 + (19 - d) * 0.125 + (rnd() - 0.5) * 0.4 : c.id === 'qc_demo_gluc_n1' && d === 0 ? 2.3 : (rnd() + rnd() + rnd() - 1.5) * 1.1;
      qcRuns.push({ id: `qcr_demo_${c.id.slice(8)}_${d}`, controlId: c.id, date: ago(d), value: Math.round((c.mean + z * c.sd) * (c.sd < 1 ? 1000 : 10)) / (c.sd < 1 ? 1000 : 10), t: 0, by: 'DEMO' }); } });
    // Running costs: rent and services every month for the last 13 months, electricity every two months, a few gasoline loads.
    const m0 = ago(Math.min(395, SC.days + 10)).slice(0, 7), expenses = [
      { id: 'exp_demo_renta', kind: 'monthly', category: 'Renta', amount: 4500, from: m0, note: 'Local', dueDay: Number(ago(-3).slice(8, 10)) },
      { id: 'exp_demo_agua', kind: 'monthly', category: 'Agua', amount: 180, from: m0 },
      { id: 'exp_demo_net', kind: 'monthly', category: 'Internet y teléfono', amount: 399, from: m0 },
      { id: 'exp_demo_contador', kind: 'monthly', category: 'Impuestos y contador', amount: 600, from: m0 }];
    for (let d = Math.min(380, SC.days); d >= 0; d -= 60) expenses.push({ id: 'exp_demo_luz_' + d, kind: 'once', months: 2, category: 'Luz', amount: 1200 + Math.round(rnd() * 500), date: ago(d), note: 'Recibo CFE bimestral' });
    for (let d = Math.min(350, SC.days); d >= 0; d -= 14) expenses.push({ id: 'exp_demo_gas_' + d, kind: 'once', category: 'Gasolina y transporte', amount: 250 + Math.round(rnd() * 150), date: ago(d) });
    if (kind === 'completo') F.demoDesk(orders, ago);
    const biz = kind === 'completo' ? F.demoBiz(orders, payments, ago) : { quotes: [], companies: [], equipment: [], logs: [] };
    return { ...biz, orders, payments, movements, qcControls, qcRuns, expenses, appointments: kind === 'completo' ? F.demoAppointments(ago).concat(F.demoCalendar()) : [], patients: P.length };
  }

  // ==================== 13. NOM EN CONFIGURACIÓN ====================
  let sigPending = null; // undefined change = keep the saved signature
  F.fillNomSettings = function () {
    const S = F.S(); if (!$('nom-aviso')) return;
    if (document.activeElement && document.activeElement.closest && document.activeElement.closest('#nom-card')) return; // don't overwrite while typing
    $('nom-aviso').value = S.avisoFuncionamiento; $('nom-method').value = S.methodNote; $('nom-footer').value = S.legalFooter; if ($('nom-privacy')) $('nom-privacy').value = S.privacyNotice || ''; if ($('nom-hiv')) $('nom-hiv').value = S.hivNotice || '';
    $('nom-delta').value = S.deltaPct; $('nom-notes').checked = !!S.printNomNotes; $('nom-flags').checked = !!S.printFlags; $('nom-pedi').checked = !!S.pediatricWarning;
    showSig(sigPending !== null ? sigPending : S.signature);
  };
  function showSig(url) { const img = $('nom-sig-prev'); if (!img) return; img.src = url || ''; img.classList.toggle('hidden', !url); $('nom-sig-clear').classList.toggle('hidden', !url); }
  F.loadSignature = function (input) {
    const f = input.files && input.files[0]; if (!f) return;
    const img = new Image(); const url = URL.createObjectURL(f);
    img.onload = () => {
      const k = Math.min(1, 600 / img.width, 200 / img.height), c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
      sigPending = c.toDataURL('image/png'); showSig(sigPending);
      showToast('Firma lista. Presiona "Guardar datos sanitarios".');
    };
    img.onerror = () => showToast('No se pudo leer esa imagen.', 'error');
    img.src = url; input.value = '';
  };
  F.clearSignature = function () { sigPending = ''; showSig(''); };
  F.saveNomSettings = function () {
    const st = state.settings;
    st.avisoFuncionamiento = $('nom-aviso').value.trim();
    st.methodNote = $('nom-method').value.trim();
    st.legalFooter = $('nom-footer').value.trim();
    if ($('nom-privacy')) st.privacyNotice = $('nom-privacy').value.trim();
    if ($('nom-hiv')) st.hivNotice = $('nom-hiv').value.trim();
    st.deltaPct = Math.max(1, Number($('nom-delta').value) || F.NOM_DEFAULTS.deltaPct);
    st.printNomNotes = $('nom-notes').checked; st.printFlags = $('nom-flags').checked; st.pediatricWarning = $('nom-pedi').checked;
    if (sigPending !== null) { st.signature = sigPending; sigPending = null; }
    saveState(); renderAll(); showToast('Datos sanitarios guardados. Salen en los próximos reportes.');
  };
  // One table with every NOM-related criterion in the catalog (notes, ranges, critical values), to update when a norm changes.
  F.openNomEditor = function () {
    const rows = [];
    state.catalog.forEach(t => (t.params || []).forEach(p => { if (p.note || p.critLow != null || p.critHigh != null) rows.push([t, p]); }));
    const cell = 'w-full px-1.5 py-1 rounded border border-slate-300 text-xs';
    formModal('Criterios NOM: rangos, notas y valores críticos', `
      <p class="text-xs text-slate-500 mb-2">Cada renglón es un parámetro de un estudio. Si la norma cambia, corrija aquí. Los rangos por sexo se editan en Catálogo → Rangos.</p>
      <div class="overflow-x-auto"><table class="w-full text-left min-w-[1000px]"><thead class="text-[11px] uppercase text-slate-500"><tr>
      <th class="p-1">Estudio</th><th class="p-1">Parámetro</th><th class="p-1">Unidad</th><th class="p-1">Mín</th><th class="p-1">Máx</th><th class="p-1">Texto ref.</th><th class="p-1">Crít. bajo</th><th class="p-1">Crít. alto</th><th class="p-1">Nota (NOM)</th></tr></thead><tbody id="nom-body">
      ${rows.map(([t, p], i) => `<tr class="border-b border-slate-100" data-i="${i}">
        <td class="p-1 text-xs text-slate-500">${esc(t.name)}</td><td class="p-1 text-xs font-semibold">${esc(p.label)}${p.byS ? ' <span class="text-[11px] text-slate-500">(por sexo)</span>' : ''}</td>
        <td class="p-1 w-20"><input class="${cell}" data-f="unit" value="${esc(p.unit || '')}"></td>
        <td class="p-1 w-16"><input class="${cell}" data-f="min" type="number" step="any" value="${p.min ?? ''}"></td>
        <td class="p-1 w-16"><input class="${cell}" data-f="max" type="number" step="any" value="${p.max ?? ''}"></td>
        <td class="p-1 w-24"><input class="${cell}" data-f="ref" value="${esc(p.ref || '')}"></td>
        <td class="p-1 w-16"><input class="${cell}" data-f="critLow" type="number" step="any" value="${p.critLow ?? ''}"></td>
        <td class="p-1 w-16"><input class="${cell}" data-f="critHigh" type="number" step="any" value="${p.critHigh ?? ''}"></td>
        <td class="p-1"><input class="${cell}" data-f="note" value="${esc(p.note || '')}"></td></tr>`).join('')}</tbody></table></div>`,
      () => {
        const num = v => (v === '' ? undefined : Number(v));
        for (const tr of document.querySelectorAll('#nom-body tr')) {
          const p = rows[Number(tr.dataset.i)][1], g = f => tr.querySelector(`[data-f="${f}"]`).value.trim();
          const min = num(g('min')), max = num(g('max'));
          if (min !== undefined && max !== undefined && min > max) { showToast(`${p.label}: el mínimo es mayor que el máximo.`, 'warning'); return false; }
          p.unit = g('unit'); p.ref = g('ref');
          ['min', 'max', 'critLow', 'critHigh'].forEach(f => { const v = num(g(f)); if (v === undefined) delete p[f]; else p[f] = v; });
          if (g('note')) p.note = g('note'); else delete p.note;
        }
        saveState(); renderAll(); showToast('Criterios NOM guardados.');
      }, 'Guardar criterios', true);
  };

  // ==================== 14. VALORES CRÍTICOS ====================
  F.criticalList = o => {
    const out = [];
    (o.tests || []).forEach(tid => { const t = state.catalog.find(x => x.id === tid);
      ((t && t.params) || []).forEach(p => { const v = (o.results || {})[p.key]; if (v && C.evaluateResult(p, v, o.sex).critical) out.push(`${p.label}: ${v} ${p.unit || ''}`.trim()); }); });
    return out;
  };
  F.criticalBanner = function (o) {
    const list = F.criticalList(o), log = o.criticalNotices || [];
    if (!list.length && !log.length) return '';
    return `<div class="mb-4 rounded-xl border-2 border-rose-500 bg-rose-50 p-3 text-sm" id="crit-banner">
      ${list.length ? `<p class="font-bold text-rose-700"><i class="fa-solid fa-triangle-exclamation"></i> Valor crítico: ${esc(list.join(' · '))}</p>
      <p class="text-xs text-rose-700 mb-2">Avise de inmediato al médico o al paciente y anote a quién avisó.</p>
      <div class="flex flex-wrap gap-2"><input id="crit-to" placeholder="¿A quién avisó? (ej. Dr. Méndez, por teléfono)" class="flex-1 min-w-[200px] px-3 py-1.5 rounded-lg border border-rose-300 text-xs">
      <button onclick="Features.logCritical('${esc(o.id)}')" class="bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold px-3 py-1.5 rounded-lg">Registrar aviso</button></div>` : ''}
      ${log.map(n => `<p class="text-xs text-slate-700 mt-1"><i class="fa-solid fa-check text-emerald-600"></i> Avisado a ${esc(n.to)} · ${esc(fmtDT(n.at))}${n.by ? ' · ' + esc(n.by) : ''}</p>`).join('')}</div>`;
  };
  F.logCritical = function (id) {
    const o = state.orders.find(x => x.id === id); if (!o) return;
    const to = ($('crit-to') && $('crit-to').value.trim()) || '';
    if (!to) { showToast('Escribe a quién avisaste.', 'warning'); return; }
    o.criticalNotices = (o.criticalNotices || []).concat([{ at: new Date().toISOString(), to, by: meta.deviceCode || '' }]);
    saveResults(id, false);
    showToast('Aviso de valor crítico registrado.');
  };

  // ==================== 15. ETIQUETAS Y LISTA DE TRABAJO ====================
  function barcodeSVG(text) {
    let bars; try { bars = C.code39(text); } catch (e) { return `<div style="font:bold 10pt monospace">${esc(text)}</div>`; }
    const total = bars.reduce((a, b) => a + b, 0); let x = 0, r = '';
    bars.forEach((w, i) => { if (i % 2 === 0) r += `<rect x="${x}" y="0" width="${w}" height="40"/>`; x += w; });
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} 40" preserveAspectRatio="none" style="display:block;width:100%;height:9mm">${r}</svg>`;
  }
  F.barcodeSVG = barcodeSVG; F.printHTML = printHTML;
  function printHTML(html) {
    const area = $('print-area'); if (!area) return;
    area.innerHTML = html;
    setTimeout(() => window.print(), 50);
  }
  F.labelGroups = function (o) {
    const groups = new Map();
    (o.tests || []).forEach(tid => {
      const t = state.catalog.find(x => x.id === tid); if (!t) return;
      const item = state.inventory.find(i => i.id === t.consumable);
      const k = item ? item.id : 'otro';
      if (!groups.has(k)) groups.set(k, { tube: item ? item.name.replace(/^Tubo\s+(Vacutainer\s+)?/i, '') : 'Muestra', tests: [] });
      groups.get(k).tests.push(t.name.replace(/\s*\(.*\)$/, ''));
    });
    return [...groups.values()];
  };
  F.printLabels = function (orderId) {
    const o = state.orders.find(x => x.id === orderId); if (!o) return;
    const S = F.S(), groups = F.labelGroups(o);
    const labels = (groups.length ? groups : [{ tube: 'Muestra', tests: [] }]).map(g => `
      <div class="lbl"><div class="row"><b>${esc(S.labName)}</b><span>${esc(o.date)}</span></div>
      ${barcodeSVG(o.id.replace(/^[SZ]IG-/, ''))}<div class="fol">${esc(o.id)}</div>
      <div class="nm">${esc(o.patientName)}</div>
      <div class="row"><span>${esc((o.sex || '').slice(0, 1))} · ${esc(String(o.age || ''))} a</span><b>${esc(g.tube)}</b></div>
      <div class="st">${esc(g.tests.join(', '))}</div></div>`).join('');
    printHTML(`<style>@page{size:50mm 25mm;margin:0}
      .lbl{width:50mm;height:25mm;padding:1.2mm 2mm;box-sizing:border-box;page-break-after:always;font:6.5pt/1.15 Arial,sans-serif;color:#000;overflow:hidden}
      .lbl .row{display:flex;justify-content:space-between;gap:2mm;white-space:nowrap;overflow:hidden}
      .lbl .fol{font:bold 7pt monospace;text-align:center;margin-top:.3mm}.lbl .nm{font-weight:bold;font-size:7.5pt;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .lbl .st{font-size:5.8pt;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}</style>${labels}`);
    showToast(`${groups.length || 1} etiqueta(s) para ${o.id}. Usa etiquetas de 50 × 25 mm.`);
  };
  F.printWorklist = function () {
    const pend = state.orders.filter(o => o.status !== 'Completado');
    if (!pend.length) { showToast('No hay órdenes pendientes.', 'warning'); return; }
    const byArea = new Map();
    pend.forEach(o => (o.tests || []).forEach(tid => {
      const t = state.catalog.find(x => x.id === tid); if (!t) return;
      const a = t.category || 'Otros'; if (!byArea.has(a)) byArea.set(a, []);
      byArea.get(a).push({ o, t });
    }));
    const S = F.S();
    printHTML(`<style>@page{size:letter;margin:12mm}.wl{font:10pt Arial,sans-serif;color:#000}.wl h1{font-size:15pt;margin:0}.wl h2{font-size:11pt;margin:12px 0 4px;border-bottom:2px solid #0f766e}
      .wl table{width:100%;border-collapse:collapse}.wl td,.wl th{border-bottom:1px solid #ccc;padding:4px;text-align:left;font-size:9pt}.wl .ck{width:14px;height:14px;border:1px solid #000;display:inline-block}</style>
      <div class="wl"><h1>Lista de trabajo · ${esc(S.labName)}</h1><p>${esc(fmtDT(new Date().toISOString()))} · ${pend.length} orden(es) pendientes</p>
      ${[...byArea.entries()].map(([a, rows]) => `<h2>${esc(a)} (${rows.length})</h2><table><tr><th></th><th>Folio</th><th>Paciente</th><th>Sexo/Edad</th><th>Estudio</th><th>Ayuno / nota</th></tr>
        ${rows.map(({ o, t }) => `<tr><td><span class="ck"></span></td><td style="font-family:monospace">${esc(o.id)}</td><td>${esc(o.patientName)}</td><td>${esc((o.sex || '').slice(0, 1))} ${esc(String(o.age || ''))}</td><td>${esc(t.name)}</td><td>${esc(o.fastingHours ? o.fastingHours + ' h' : (t.fasting || ''))}</td></tr>`).join('')}</table>`).join('')}</div>`);
  };

  // ==================== 16. CONTROL DE CALIDAD (Levey-Jennings + Westgard) ====================
  let qcSel = null;
  const qcRunsOf = id => (state.qcRuns || []).filter(r => r.controlId === id).sort((a, b) => (a.date || '').localeCompare(b.date || '') || (a.t || 0) - (b.t || 0));
  F.qcEvaluate = ctrl => { const runs = qcRunsOf(ctrl.id); return runs.map((r, i) => ({ r, v: C.westgard(runs.slice(0, i + 1).map(x => x.value), Number(ctrl.mean), Number(ctrl.sd)) })); };
  F.qcStatus = ctrl => {
    const ev = F.qcEvaluate(ctrl), last = ev[ev.length - 1];
    return { last, today: !!(last && last.r.date === today()), state: !last ? 'none' : last.v.some(x => x.reject) ? 'reject' : last.v.length ? 'warn' : 'ok' };
  };
  const QC_BADGE = { ok: ['bg-emerald-100 text-emerald-700', 'En control'], warn: ['bg-amber-100 text-amber-700', 'Advertencia'], reject: ['bg-rose-600 text-white', 'RECHAZO'], none: ['bg-slate-100 text-slate-500', 'Sin corridas'] };
  function ljChart(ctrl) {
    const ev = F.qcEvaluate(ctrl).slice(-30), m = Number(ctrl.mean), sd = Number(ctrl.sd);
    const W = 720, H = 260, L = 52, R = 12, T = 12, B = 28, yOf = v => T + (H - T - B) * (1 - ((v - m) / sd + 3.5) / 7);
    const xOf = i => L + (ev.length <= 1 ? (W - L - R) / 2 : i * (W - L - R) / (ev.length - 1));
    const line = (k, col, dash) => `<line x1="${L}" x2="${W - R}" y1="${yOf(m + k * sd)}" y2="${yOf(m + k * sd)}" stroke="${col}" stroke-width="${k ? 1 : 1.6}" ${dash ? `stroke-dasharray="${dash}"` : ''}/><text x="${L - 6}" y="${yOf(m + k * sd) + 3}" font-size="10" text-anchor="end" fill="#64748b">${k ? (k > 0 ? '+' : '') + k + 'DE' : 'Media'}</text>`;
    const pts = ev.map((e, i) => [xOf(i), yOf(Math.max(m - 3.4 * sd, Math.min(m + 3.4 * sd, Number(e.r.value)))), e]);
    return `<svg viewBox="0 0 ${W} ${H}" class="w-full h-auto" role="img" aria-label="Gráfica de Levey-Jennings">
      ${line(3, '#e11d48', '4 3')}${line(2, '#f59e0b', '6 4')}${line(1, '#cbd5e1', '2 3')}${line(0, '#0f766e')}${line(-1, '#cbd5e1', '2 3')}${line(-2, '#f59e0b', '6 4')}${line(-3, '#e11d48', '4 3')}
      ${pts.length > 1 ? `<polyline points="${pts.map(p => p[0] + ',' + p[1]).join(' ')}" fill="none" stroke="#334155" stroke-width="1.2"/>` : ''}
      ${pts.map(([x, y, e]) => `<circle cx="${x}" cy="${y}" r="4.5" fill="${e.v.some(v => v.reject) ? '#e11d48' : e.v.length ? '#f59e0b' : '#10b981'}"><title>${esc(e.r.date)}: ${esc(String(e.r.value))}${e.v.length ? ' · ' + esc(e.v.map(v => v.rule).join(', ')) : ''}</title></circle>`).join('')}
      ${pts.length ? `<text x="${L}" y="${H - 8}" font-size="10" fill="#64748b">${esc(ev[0].r.date)}</text><text x="${W - R}" y="${H - 8}" font-size="10" text-anchor="end" fill="#64748b">${esc(ev[ev.length - 1].r.date)}</text>` : ''}</svg>`;
  }
  F.renderQC = function () {
    const root = $('qc-root'); const ctrls = state.qcControls || [];
    const rejects = ctrls.filter(c => F.qcStatus(c).state === 'reject').length;
    const b = $('badge-qc'); if (b) { b.textContent = rejects; b.classList.toggle('hidden', !rejects); }
    if (!root || root.closest('.hidden')) return;
    if (!ctrls.find(c => c.id === qcSel)) qcSel = ctrls[0] ? ctrls[0].id : null;
    const sel = ctrls.find(c => c.id === qcSel);
    const inp = 'px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs';
    const analytes = [...new Set(state.catalog.flatMap(t => (t.params || []).filter(p => p.min != null).map(p => p.label)))];
    root.innerHTML = `
      <div class="bg-white rounded-2xl p-5 border border-slate-200 shadow-sm">
        <h3 class="font-bold text-slate-900">Controles del día</h3>
        <p class="text-xs text-slate-500 mb-3">Pase el control (material de control de su proveedor) antes de los pacientes y registre el valor. La app aplica las reglas de Westgard: <b>amarillo</b> = revise, <b>rojo</b> = no reporte pacientes de ese analito hasta corregir.</p>
        <div class="overflow-x-auto"><table class="w-full text-sm whitespace-nowrap min-w-[640px]"><thead class="text-xs uppercase text-slate-500"><tr><th class="text-left py-1">Analito</th><th>Nivel</th><th>Lote</th><th>Media ± DE</th><th>Último</th><th>Hoy</th><th>Estado</th><th></th></tr></thead><tbody>
        ${ctrls.map(c => { const st = F.qcStatus(c), [cls, txt] = QC_BADGE[st.state];
          return `<tr class="border-t border-slate-100 ${c.id === qcSel ? 'bg-teal-50/60' : ''}"><td class="py-1.5 font-semibold">${esc(c.analyte)}</td><td class="text-center">${esc(c.level || '')}</td><td class="text-center text-xs">${esc(c.lot || '')}</td>
          <td class="text-center">${esc(String(c.mean))} ± ${esc(String(c.sd))} ${esc(c.unit || '')}</td><td class="text-center text-xs">${st.last ? esc(st.last.r.date) + ': ' + esc(String(st.last.r.value)) : '—'}</td>
          <td class="text-center">${st.today ? '<i class="fa-solid fa-check text-emerald-600"></i>' : '<span class="text-xs text-amber-600">Falta</span>'}</td>
          <td class="text-center"><span class="text-xs font-bold px-2 py-0.5 rounded-full ${cls}">${txt}</span></td>
          <td class="text-right whitespace-nowrap"><button class="${BTN} bg-slate-100 text-slate-700" onclick="Features.qcSelect('${esc(c.id)}')">Ver</button> <button class="${BTN} text-rose-600" title="Eliminar control" onclick="Features.qcDeleteControl('${esc(c.id)}')"><i class="fa-solid fa-trash"></i></button></td></tr>`; }).join('') || '<tr><td colspan="8" class="py-4 text-center text-xs text-slate-500">Aún no hay controles. Agregue el primero abajo.</td></tr>'}
        </tbody></table></div>
        <details class="mt-3" ${ctrls.length ? '' : 'open'}><summary class="text-xs font-semibold text-brand-700 cursor-pointer">+ Agregar control</summary>
          <div class="flex flex-wrap gap-2 mt-2 items-end">
            <div><label class="block text-xs text-slate-600">Analito</label><input id="qc-analyte" list="qc-analytes" class="${inp} w-40" placeholder="Glucosa"><datalist id="qc-analytes">${analytes.map(a => `<option value="${esc(a)}">`).join('')}</datalist></div>
            <div><label class="block text-xs text-slate-600">Nivel</label><select id="qc-level" class="${inp}"><option>N1</option><option>N2</option><option>N3</option></select></div>
            <div><label class="block text-xs text-slate-600">Lote</label><input id="qc-lot" class="${inp} w-24"></div>
            <div><label class="block text-xs text-slate-600">Media</label><input id="qc-mean" type="number" step="any" class="${inp} w-20"></div>
            <div><label class="block text-xs text-slate-600">DE</label><input id="qc-sd" type="number" step="any" class="${inp} w-20"></div>
            <div><label class="block text-xs text-slate-600">Unidad</label><input id="qc-unit" class="${inp} w-20" placeholder="mg/dL"></div>
            <button class="${BTN} bg-brand-700 text-white" onclick="Features.qcAddControl()">Agregar</button>
          </div><p class="text-xs text-slate-500 mt-1">Media y DE vienen en el inserto del control, o calcúlelas con sus primeras 20 corridas.</p></details>
      </div>
      ${sel ? `<div class="bg-white rounded-2xl p-5 border border-slate-200 shadow-sm">
        <div class="flex flex-wrap items-end justify-between gap-3 mb-2">
          <div><h3 class="font-bold text-slate-900">${esc(sel.analyte)} · ${esc(sel.level || '')} ${sel.lot ? '· lote ' + esc(sel.lot) : ''}</h3><p class="text-xs text-slate-500">Gráfica de Levey-Jennings (últimas 30 corridas)</p></div>
          <div class="flex flex-wrap gap-2 items-end">
            <div><label class="block text-xs text-slate-600">Fecha</label><input id="qc-date" type="date" value="${today()}" class="${inp}"></div>
            <div><label class="block text-xs text-slate-600">Valor (${esc(sel.unit || '')})</label><input id="qc-value" type="number" step="any" class="${inp} w-24"></div>
            <button class="${BTN} bg-brand-700 text-white" onclick="Features.qcAddRun()">Registrar corrida</button>
          </div></div>
        ${(() => { const d = C.qcDrift(qcRunsOf(sel.id).map(x => x.value), Number(sel.mean), Number(sel.sd)); return d ? `<p class="rounded-xl border border-amber-300 bg-amber-50 p-2.5 text-sm text-amber-900 mb-2"><i class="fa-solid fa-arrow-trend-up mr-1"></i>${F.driftText(sel, d)}</p>` : ''; })()}
        ${ljChart(sel)}
        <div id="qc-runs" class="mt-3 max-h-64 overflow-y-auto">${F.qcEvaluate(sel).slice(-15).reverse().map(e => `<div class="flex items-center gap-3 border-t border-slate-100 py-1.5 text-xs">
          <span class="font-mono shrink-0">${esc(e.r.date)}</span><span class="font-semibold shrink-0 w-20">${esc(String(e.r.value))} ${esc(sel.unit || '')}</span>
          <span class="flex-1 ${e.v.some(v => v.reject) ? 'text-rose-700 font-semibold' : e.v.length ? 'text-amber-700' : 'text-emerald-700'}">${e.v.length ? esc(e.v.map(v => v.rule + ': ' + v.text).join(' · ')) : 'En control'}</span>
          <button class="text-slate-500 hover:text-rose-600" title="Borrar corrida" onclick="Features.qcDeleteRun('${esc(e.r.id)}')"><i class="fa-solid fa-xmark"></i></button></div>`).join('') || '<p class="text-xs text-slate-500">Sin corridas todavía.</p>'}</div>
      </div>` : ''}`;
  };
  F.qcSelect = id => { qcSel = id; F.renderQC(); };
  F.qcAddControl = function () {
    const analyte = $('qc-analyte').value.trim(), mean = Number($('qc-mean').value), sd = Number($('qc-sd').value);
    if (!analyte || !$('qc-mean').value || !(sd > 0)) { showToast('Escribe analito, media y una DE mayor que 0.', 'warning'); return; }
    const c = { id: C.randomId('qc'), analyte, level: $('qc-level').value, lot: $('qc-lot').value.trim(), mean, sd, unit: $('qc-unit').value.trim() };
    state.qcControls.push(c); qcSel = c.id; saveState(); renderAll(); showToast(`Control ${analyte} ${c.level} agregado.`);
  };
  F.qcAddRun = function () {
    const ctrl = (state.qcControls || []).find(c => c.id === qcSel); if (!ctrl) return;
    const raw = $('qc-value').value, date = $('qc-date').value || today();
    if (raw === '' || isNaN(Number(raw))) { showToast('Escribe el valor del control.', 'warning'); return; }
    state.qcRuns.push({ id: C.randomId('qcr'), controlId: ctrl.id, date, value: Number(raw), t: Date.now(), by: meta.deviceCode || '' });
    saveState(); renderAll();
    const st = F.qcStatus(ctrl), v = st.last ? st.last.v : [];
    if (st.state === 'reject') showToast(`RECHAZO (${v.map(x => x.rule).join(', ')}): no reporte ${ctrl.analyte} hasta corregir.`, 'error');
    else if (st.state === 'warn') showToast(`Advertencia 1-2s en ${ctrl.analyte}: revise antes de reportar.`, 'warning');
    else showToast(`${ctrl.analyte} ${ctrl.level}: en control.`);
  };
  F.qcDeleteRun = function (id) { state.qcRuns = state.qcRuns.filter(r => r.id !== id); saveState(); renderAll(); };
  F.qcDeleteControl = function (id) {
    const c = state.qcControls.find(x => x.id === id); if (!c) return;
    openConfirmModal('Eliminar control', `Se borrará el control ${c.analyte} ${c.level || ''} y sus ${qcRunsOf(id).length} corridas.`, () => {
      state.qcControls = state.qcControls.filter(x => x.id !== id); state.qcRuns = state.qcRuns.filter(r => r.controlId !== id);
      saveState(); renderAll(); showToast('Control eliminado.');
    });
  };

  // ==================== 18. TENDENCIAS DE ESTUDIOS ====================
  const trendsEnd = () => ($('trends-month') && $('trends-month').value) || today().slice(0, 7);
  const trends = () => C.studyTrends(state.orders, state.catalog, trendsEnd(), 12, today());
  const shortMonth = m => { const [y, mo] = m.split('-').map(Number); return new Date(y, mo - 1, 15).toLocaleDateString('es-MX', { month: 'short' }).replace('.', '') + (mo === 1 ? ` ${String(y).slice(2)}` : ''); };
  F.renderTrends = function () {
    const el = $('trends-report'); if (!el) return;
    const inp = $('trends-month'); if (inp && !inp.value) inp.value = today().slice(0, 7);
    const t = trends();
    if (!t.rows.length) { el.innerHTML = '<p class="text-sm text-slate-500">Aún no hay órdenes en estos 12 meses.</p>'; return; }
    const max = Math.max(1, ...t.rows.flatMap(r => r.counts));
    const cell = v => { const a = v / max; return `<td class="text-center text-xs px-1 py-1 ${a > 0.55 ? 'text-white font-bold' : 'text-slate-700'}" style="background:rgba(15,118,110,${v ? (0.08 + a * 0.85).toFixed(2) : 0})">${v || ''}</td>`; };
    const chg = v => v == null ? '<span class="text-slate-300">—</span>' : `<span class="${v > 0 ? 'text-emerald-700' : v < 0 ? 'text-rose-700' : 'text-slate-500'} font-semibold">${v > 0 ? '↑' : v < 0 ? '↓' : ''}${Math.abs(v)}%</span>`;
    const hasPrev = t.compared.length >= 3 && t.rows.some(r => r.change != null);
    const span = l => l.length === 12 ? '12 meses' : `${shortMonth(l[0])} a ${shortMonth(l[l.length - 1])}`;
    const movers = t.rows.filter(r => r.recentChange != null && r.counts.slice(-6).reduce((a, b) => a + b, 0) >= 4);
    const up = movers.filter(r => r.recentChange >= 25).sort((a, b) => b.recentChange - a.recentChange).slice(0, 3);
    const down = movers.filter(r => r.recentChange <= -25).sort((a, b) => a.recentChange - b.recentChange).slice(0, 3);
    const busiest = t.months[t.monthTotals.indexOf(Math.max(...t.monthTotals))];
    el.innerHTML = `
      <div class="flex flex-wrap gap-2 mb-3 text-xs">
        <span class="bg-slate-100 rounded-lg px-2 py-1">Mes con más estudios: <strong>${esc(monthName(busiest))}</strong> (${Math.max(...t.monthTotals)})</span>
        ${up.length ? `<span class="bg-emerald-50 text-emerald-800 rounded-lg px-2 py-1">Subiendo (últimos 3 meses completos contra los 3 anteriores): ${up.map(r => `<strong>${esc(r.name)}</strong> ${chg(r.recentChange)}`).join(', ')}</span>` : ''}
        ${down.length ? `<span class="bg-rose-50 text-rose-800 rounded-lg px-2 py-1">Bajando: ${down.map(r => `<strong>${esc(r.name)}</strong> ${chg(r.recentChange)}`).join(', ')}</span>` : ''}
      </div>
      <div class="overflow-x-auto"><table class="w-full text-sm whitespace-nowrap"><thead class="text-[11px] uppercase text-slate-500"><tr>
        <th class="text-left py-1 pr-2 sticky left-0 bg-white">Estudio</th>${t.months.map(m => `<th class="px-1 font-semibold">${esc(shortMonth(m))}</th>`).join('')}
        <th class="px-2">Total</th><th class="px-2">Pico</th>${hasPrev ? `<th class="px-2 normal-case">Contra el año pasado<br>(${esc(span(t.compared))})</th>` : ''}</tr></thead><tbody>
        ${t.rows.map(r => `<tr class="border-t border-slate-100"><td class="py-1 pr-2 text-xs font-medium text-slate-800 sticky left-0 bg-white max-w-[220px] truncate" title="${esc(r.name)}">${esc(r.name)}</td>
          ${r.counts.map(cell).join('')}<td class="text-center text-xs font-bold px-2">${r.total}</td><td class="text-center text-xs text-slate-500 px-2">${r.peak ? esc(shortMonth(r.peak)) : ''}</td>
          ${hasPrev ? `<td class="text-center text-xs px-2">${r.change == null ? '<span class="text-slate-500">pocos datos</span>' : chg(r.change)} <span class="text-[11px] text-slate-500">(${r.prevTotal} → ${r.cmpTotal})</span></td>` : ''}</tr>`).join('')}
        <tr class="border-t-2 border-slate-300"><td class="py-1 pr-2 text-xs font-bold sticky left-0 bg-white">Todos</td>${t.monthTotals.map(v => `<td class="text-center text-xs font-bold">${v || ''}</td>`).join('')}<td class="text-center text-xs font-bold">${t.monthTotals.reduce((a, b) => a + b, 0)}</td><td></td>${hasPrev ? '<td></td>' : ''}</tr>
      </tbody></table></div>
      <p class="text-xs text-slate-500 mt-2">${hasPrev ? `La comparación usa solo los meses registrados completos en los dos años${t.compared.includes(today().slice(0, 7)) ? ', y del mes en curso solo hasta el día de hoy' : ''}. Con menos de 10 estudios el año pasado no se muestra porcentaje.`
        : t.readyFrom ? `La comparación con el año pasado aparece en ${esc(monthName(t.readyFrom))}, cuando haya 3 meses completos para comparar.` : ''}</p>`;
  };
  // ==================== PREGUNTAR (v3.21) ====================
  // Questions are answered by ask.js on this device. The conversation lives in memory only: closing or locking the app erases it.
  let askCtx = {}, manualParts = null;
  async function loadManual() {
    if (manualParts) return manualParts;
    try {
      const d = new DOMParser().parseFromString(await (await fetch('manual.html')).text(), 'text/html'), parts = []; let cur = null;
      d.querySelectorAll('main h2, main h3, main p, main li, main tr').forEach(n => {
        const txt = n.tagName === 'TR' ? [...n.cells].map(c => c.textContent.trim()).join(': ') : n.textContent; const clean = txt.replace(/\s+/g, ' ').trim(); if (!clean) return;
        if (/^H[23]$/.test(n.tagName)) { cur = { id: n.id || (n.closest('section') || {}).id || '', title: clean.replace(/^\d+\.\s*/, ''), blocks: [] }; parts.push(cur); }
        else if (cur) cur.blocks.push(clean);
      });
      if (parts.length) manualParts = parts.filter(p => p.blocks.length);
    } catch (e) { /* manual not cached yet: everything else still answers */ }
    return manualParts || [];
  }
  F.openAsk = function () {
    let el = $('ask-panel');
    if (!el) {
      el = document.createElement('div'); el.id = 'ask-panel'; el.className = 'fixed inset-0 z-40 hidden no-print';
      el.innerHTML = `<div class="absolute inset-0 bg-slate-900/50" onclick="Features.closeAsk()"></div>
        <div role="dialog" aria-modal="true" aria-labelledby="ask-title" class="absolute inset-y-0 right-0 w-full sm:w-[420px] bg-slate-50 shadow-2xl flex flex-col">
          <div class="bg-white border-b border-slate-200 px-4 py-3 flex items-center justify-between gap-2">
            <div><h3 id="ask-title" class="font-bold text-slate-900">Preguntar</h3><p class="text-xs text-slate-500">Contesta con sus datos, sin internet. Nada sale de este equipo.</p></div>
            <button type="button" onclick="Features.closeAsk()" aria-label="Cerrar" class="w-10 h-10 rounded-xl hover:bg-slate-100 text-slate-600"><i class="fa-solid fa-xmark text-lg"></i></button>
          </div>
          <div id="ask-missed" class="empty:hidden bg-white border-b border-slate-200 px-4 py-2"></div>
          <div id="ask-log" aria-live="polite" class="flex-1 overflow-y-auto p-4 space-y-3"></div>
          <form id="ask-form" class="bg-white border-t border-slate-200 p-3 flex gap-2">
            <input id="ask-q" type="text" maxlength="200" autocomplete="off" enterkeyhint="send" aria-label="Escriba su pregunta" placeholder="Escriba su pregunta" class="flex-1 min-w-0 px-3 py-2.5 rounded-xl border border-slate-300 text-base sm:text-sm focus:ring-2 focus:ring-brand-600 outline-none">
            <button type="submit" class="bg-brand-700 hover:bg-brand-800 text-white font-semibold text-sm px-4 rounded-xl">Enviar</button>
          </form>
        </div>`;
      document.body.appendChild(el);
      $('ask-form').addEventListener('submit', e => { e.preventDefault(); const q = $('ask-q').value.trim(); if (q) { $('ask-q').value = ''; F.ask(q); } });
      $('ask-log').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.wrong) { F.logMissed(b.dataset.wrong, b.dataset.got); b.parentElement.outerHTML = '<p class="text-xs text-slate-600 text-right py-1.5" role="status">Anotado. Pruebe a preguntarlo con otras palabras.</p>'; } else if (b.dataset.q) F.ask(b.dataset.q); else if (b.dataset.tab) { F.closeAsk(); switchTab(b.dataset.tab); } else if (b.dataset.patient) { F.closeAsk(); switchTab('patients'); F.showPatient(b.dataset.patient); } });
      el.addEventListener('keydown', e => { if (e.key === 'Escape') F.closeAsk(); });
    }
    if (!$('ask-log').innerHTML) $('ask-log').innerHTML = `<p class="text-sm text-slate-600">Pregunte con sus palabras. Por ejemplo:</p>${askChips(window.SigmaAsk.EXAMPLES)}`;
    el.classList.remove('hidden'); F.renderMissed(); loadManual(); if (window.innerWidth >= 1024) $('ask-q').focus();
  };
  F.closeAsk = function () { $('ask-panel')?.classList.add('hidden'); $('ask-open')?.focus(); };
  F.clearAsk = function () { askCtx = {}; if ($('ask-log')) $('ask-log').innerHTML = ''; $('ask-panel')?.classList.add('hidden'); };
  const askChips = list => list && list.length ? `<div class="flex flex-wrap gap-2">${list.map(q => `<button type="button" data-q="${esc(q)}" class="text-left text-sm bg-white border border-brand-200 text-brand-700 font-medium px-3 py-2 rounded-xl hover:bg-brand-50">${esc(q)}</button>`).join('')}</div>` : '';
  F.ask = async function (q) {
    const log = $('ask-log'); let r;
    try { r = window.SigmaAsk.answer(q, state, { today: today(), now: new Date().toTimeString().slice(0, 5), ctx: askCtx, manual: await loadManual() }); }
    catch (e) { window.reportUIError ? window.reportUIError('Preguntar', e) : console.error(e); r = { title: 'No pude calcularlo', lines: ['Sus datos están bien. Revise la cifra en su pantalla correspondiente.'], list: [], suggest: [], ctx: {} }; }
    askCtx = r.ctx || {}; if (r.intent == null && /^No entendí/.test(r.title)) F.logMissed(q);
    const answered = r.intent != null;
    const g = r.go, btn = 'text-sm font-semibold text-brand-700 underline underline-offset-2 py-1';
    log.insertAdjacentHTML('beforeend', `<div class="flex justify-end"><p class="bg-brand-700 text-white text-sm rounded-2xl rounded-br-md px-3 py-2 max-w-[85%] break-words">${esc(q)}</p></div>
      <div class="bg-white border border-slate-200 rounded-2xl rounded-bl-md p-3 space-y-1.5">
        <p class="font-bold text-slate-900 break-words">${esc(r.title)}</p>
        ${r.lines.map(l => `<p class="text-sm text-slate-700">${esc(l)}</p>`).join('')}
        ${r.list.length ? `<ul class="text-sm text-slate-700 divide-y divide-slate-100">${r.list.map(l => `<li class="py-1">${esc(l)}</li>`).join('')}</ul>` : ''}
        ${r.note ? `<p class="text-xs text-slate-500">${esc(r.note)}</p>` : ''}
        ${g ? (g.manual != null ? `<a href="manual.html#${esc(g.manual)}" target="_blank" class="inline-block ${btn}">${esc(g.label)}</a>` : `<button type="button" ${g.patient ? `data-patient="${esc(g.patient)}"` : `data-tab="${esc(g.tab)}"`} class="${btn}">${esc(g.label)}</button>`) : ''}
        ${answered ? `<p class="text-right"><button type="button" data-wrong="${esc(q)}" data-got="${esc(r.intent)}" class="text-xs text-slate-600 underline underline-offset-2 py-1.5">No era eso</button></p>` : ''}
      </div>${askChips(r.suggest)}`);
    log.scrollTop = log.scrollHeight;
  };
  // She sees the exact text before copying it, so nothing leaves the app without her reading it.
  F.aiSummary = function () {
    formModal('Resumen para una IA', `<p class="text-sm text-slate-700 mb-2">Solo lleva totales: sin nombres, teléfonos, folios ni médicos. Cópielo y péguelo en la IA que use (Claude, ChatGPT u otra). Revíselo antes: lo que pegue ahí sale de este equipo.</p>
      <textarea id="ai-text" readonly rows="14" class="w-full text-xs font-mono p-3 rounded-xl border border-slate-300 bg-slate-50">${esc(window.SigmaAsk.summaryForAI(state, today()))}</textarea>`, () => {
      const box = $('ai-text'), txt = box.value;
      const done = () => showToast('Resumen copiado. Péguelo en su IA.');
      const old = () => { box.focus(); box.select(); if (document.execCommand('copy')) done(); else showToast('No se pudo copiar solo: selecciónelo y cópielo a mano.', 'warning'); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt).then(done, old); else old();
    }, 'Copiar');
  };

  // ==================== PREDICCIONES Y AVISOS (v3.20) ====================
  F.METHOD_TEXT = { ponderado: 'las semanas recientes pesan más', promedio: 'promedio simple', lineal: 'línea de crecimiento', holt: 'promedio con crecimiento', temporada: 'temporada del año pasado', reciente: 'nivel nuevo: últimas 4 semanas', esperado: 'parte del uso esperado que usted escribió' };
  const pct = v => Math.round(v * 100) + '%';
  const trust = f => f.error <= 0.2 ? ['bg-emerald-100 text-emerald-800', 'Confiable'] : f.error <= 0.35 ? ['bg-amber-100 text-amber-800', 'Aproximado'] : ['bg-rose-100 text-rose-800', 'Varía mucho'];
  F.forecastBadge = function (f) {
    const b = f.method === 'reciente' ? ['bg-amber-100 text-amber-800', 'Cambió de golpe'] : f.stage === 'listo' ? [trust(f)[0], `${trust(f)[1]} · suele fallar ${pct(f.error)}`]
      : f.stage === 'aprendiendo' ? ['bg-sky-100 text-sky-800', f.weeks < 12 ? `Preliminar · faltan ${f.weeksToGo} semana(s)` : 'Preliminar · se usa poco']
      : ['bg-slate-100 text-slate-700', f.weeks < 4 ? `Aprendiendo · ${f.weeks} de 4 semanas` : 'Se usa muy poco para calcular'];
    return `<span class="inline-block text-[11px] font-semibold px-2 py-0.5 rounded-lg ${b[0]}">${b[1]}</span>`;
  };
  F.renderInsights = function () {
    const el = $('insights-report'); if (!el) return;
    const live = state.orders.filter(o => !C.isCancelled(o) && o.date), T = today();
    if (!live.length) { el.innerHTML = '<p class="text-sm text-slate-500">Aparecen cuando registre órdenes. La primera predicción sale a las 4 semanas.</p>'; return; }
    const f = C.autoForecast(C.weeklySeries(live.map(o => ({ date: o.date, qty: 1 })), T), 30 / 7), m = 30 / 7, r = v => Math.round(v * m);
    const ch = C.recentChanges(state.orders, state.catalog, T), pairs = C.studyPairs(state.orders, state.catalog).slice(0, 4);
    const drift = (state.qcControls || []).map(c => ({ c, d: C.qcDrift(qcRunsOf(c.id).map(x => x.value), Number(c.mean), Number(c.sd)) })).filter(x => x.d);
    const days = Math.max(0, Math.round((Date.parse(T) - Date.parse(live.reduce((a, o) => o.date < a ? o.date : a, T))) / 86400000));
    const steps = [[28, 'Primer cálculo, con rango amplio'], [84, 'La app se pone a prueba y dice cuánto falla'], [120, 'Avisa si un cambio es real o casualidad'], [476, 'Puede reconocer temporadas']];
    const box = (title, body) => `<div class="border border-slate-200 rounded-xl p-4"><h4 class="text-sm font-bold text-slate-900 mb-1">${title}</h4>${body}</div>`;
    const p = t => `<p class="text-sm text-slate-700">${t}</p>`, small = t => `<p class="text-xs text-slate-500 mt-1">${t}</p>`;
    const change = (name, x) => `<li class="text-sm ${x.verdict === 'sube' ? 'text-emerald-800' : 'text-rose-800'}">${x.verdict === 'sube' ? '↑' : '↓'} <strong>${esc(name)}</strong>: ${x.count}; lo normal es de ${x.lo} a ${x.hi}</li>`;
    const moved = (ch.orders.verdict === 'sube' || ch.orders.verdict === 'baja' ? change('Total de órdenes', ch.orders) : '') + ch.studies.map(s => change(s.name, s)).join('');
    el.innerHTML = `<div class="grid md:grid-cols-2 gap-3">
      ${box('Órdenes en los próximos 30 días', f.weekly === null
        ? p('Todavía no hay datos suficientes para calcular.') + small(`Lleva ${f.weeks} de 4 semanas completas. Mientras tanto, el inventario se guía por sus mínimos.`)
        : `<p class="text-2xl font-extrabold text-brand-700">≈ ${r(f.weekly)} <span class="text-sm font-semibold text-slate-600">entre ${r(f.lo)} y ${r(f.hi)}</span></p>${F.forecastBadge(f)}` + small(`Método: ${F.METHOD_TEXT[f.method]}.`) +
          (f.lastCheck ? small(`Prueba: escondiendo las últimas 4 semanas, calculó ${f.lastCheck.predicted} y fueron ${f.lastCheck.actual}.`) : small('Aún no se ha puesto a prueba: tómelo como una idea.')))}
      ${box('Cambios reales en los últimos 30 días', ch.orders.verdict === 'sin-datos' ? p('Se necesitan unos 4 meses de órdenes para distinguir un cambio real de la casualidad.')
        : moved ? `<ul class="space-y-1">${moved}</ul>` : p(`Nada fuera de lo normal. Fueron ${ch.orders.count} órdenes; lo normal es de ${ch.orders.lo} a ${ch.orders.hi}.`))}
      ${box('Estudios que se piden juntos', pairs.length ? `<ul class="space-y-1">${pairs.map(x => `<li class="text-sm text-slate-700"><strong>${esc(x.nameA)}</strong> + <strong>${esc(x.nameB)}</strong>: ${x.together} veces · por separado ${money(x.price)}</li>`).join('')}</ul>` + small('Podrían ser un paquete.') : p('Todavía no hay estudios que se pidan juntos con claridad.'))}
      ${box('Control de calidad', drift.length ? `<ul class="space-y-1">${drift.map(x => `<li class="text-sm text-amber-800">${F.driftText(x.c, x.d)}</li>`).join('')}</ul>` : p((state.qcControls || []).length ? 'Ningún control se está desviando poco a poco.' : 'Sin controles registrados.'))}
      </div>
      ${days < 476 ? `<div class="mt-3 rounded-xl bg-slate-50 p-4"><h4 class="text-sm font-bold text-slate-900 mb-1">La app aprende con el tiempo</h4><ul class="grid sm:grid-cols-2 gap-1">${steps.map(([d, t]) => `<li class="text-xs ${days >= d ? 'text-emerald-800' : 'text-slate-600'}"><i class="fa-solid ${days >= d ? 'fa-circle-check' : 'fa-hourglass-half'} mr-1"></i>${t} <span class="text-slate-500">${days >= d ? 'activo' : `en ${d - days > 60 ? Math.round((d - days) / 30) + ' meses' : (d - days) + ' días'}`}</span></li>`).join('')}</ul></div>` : ''}
      ${Object.keys(f.scores).length ? `<details class="mt-3"><summary class="text-xs font-semibold text-brand-700 cursor-pointer">Cómo le fue a cada método con sus órdenes</summary><table class="text-xs mt-2"><tbody>${Object.entries(f.scores).sort((a, b) => a[1] - b[1]).map(([k, v]) => `<tr><td class="pr-4 py-0.5 ${k === f.method ? 'font-bold' : ''}">${F.METHOD_TEXT[k]}${k === f.method ? ' (en uso)' : ''}</td><td>falla ${pct(v)}</td></tr>`).join('')}</tbody></table><p class="text-xs text-slate-500 mt-1">Solo se cambia de método cuando otro falla claramente menos, para no saltar por casualidad.</p></details>` : ''}`;
  };
  F.driftText = (c, d) => `<strong>${esc(c.analyte)} ${esc(c.level || '')}</strong> ${d.dir} poco a poco en las últimas ${d.runs} corridas. ${d.runsToLimit ? `Si sigue así, llega a ±2 DE en unas ${d.runsToLimit} corrida(s).` : 'Ya está en ±2 DE.'} Revise calibración, lote y reactivo.`;
  F.trendsCSV = function () {
    const t = trends();
    const rows = [['Estudio', ...t.months, 'Total', `Comparable este año${t.compared.length ? ` (${t.compared[0]} a ${t.compared[t.compared.length - 1]})` : ''}`, 'Mismos meses año anterior', 'Cambio %', 'Pico'],
      ...t.rows.map(r => [r.name, ...r.counts, r.total, r.cmpTotal, r.prevTotal, r.change == null ? '' : r.change, r.peak || '']),
      ['Todos', ...t.monthTotals, t.monthTotals.reduce((a, b) => a + b, 0)]];
    downloadBlob(C.toCSV(rows), 'text/csv;charset=utf-8;', `Zigma_Laboratorios_Tendencias_${t.months[0]}_a_${t.months[11]}.csv`);
  };

  // ==================== 17. ÓRDENES DUPLICADAS (misma visita capturada en dos equipos) ====================
  let dupSeen = null;
  F.renderDuplicates = function () {
    const el = $('dup-panel'); if (!el) return;
    const tab = document.querySelector('.tab-btn.active')?.dataset.tab;
    const dups = C.findDuplicateOrders(state.orders);
    if (!dups.length || !['dashboard', 'results'].includes(tab)) { el.classList.add('hidden'); el.innerHTML = ''; return; }
    const name = id => (state.catalog.find(t => t.id === id) || {}).name || id;
    const paid = id => (state.payments || []).filter(p => p.orderId === id).reduce((a, p) => a + (Number(p.amount) || 0), 0);
    el.innerHTML = `<p class="font-bold text-amber-900"><i class="fa-solid fa-clone"></i> Posibles órdenes duplicadas (${dups.length})</p>
      <p class="text-xs text-amber-800 mb-2">Mismo paciente, mismo día y mismo estudio, normalmente porque se capturó en la PC y en el celular. Revise y elimine la que sobra, o marque que sí son dos visitas.</p>
      ${dups.map(d => `<div class="border-t border-amber-200 pt-2 mt-2 text-xs">
        <p class="font-semibold text-slate-800">${esc(d.name)} · ${esc(d.date)} · ${esc(d.common.map(name).join(', '))}</p>
        <div class="flex flex-wrap gap-2 mt-1">${d.ids.map(id => { const o = state.orders.find(x => x.id === id);
          return `<span class="inline-flex items-center gap-2 bg-white border border-amber-300 rounded-lg px-2 py-1"><span class="font-mono">${esc(id)}</span>
            <span class="text-slate-500">${esc(formatMXN(o.total))}${paid(id) ? ' · pagó ' + esc(formatMXN(paid(id))) : ''} · ${Object.values(o.results || {}).filter(v => String(v).trim()).length} resultado(s)</span>
            <button class="text-rose-700 font-semibold hover:underline" onclick="Features.removeDuplicate('${esc(id)}', '${esc(d.ids.find(x => x !== id))}')">Eliminar esta</button></span>`; }).join('')}
          <button class="${BTN} bg-white border border-slate-300 text-slate-700" onclick="Features.notDuplicate('${esc(d.ids.join('|'))}')">Son visitas distintas</button></div></div>`).join('')}`;
    el.classList.remove('hidden');
  };
  F.notDuplicate = function (idsJoined) {
    const ids = idsJoined.split('|');
    ids.forEach(id => { const o = state.orders.find(x => x.id === id); if (o) o.notDup = [...new Set([...(o.notDup || []), ...ids.filter(x => x !== id)])]; });
    saveState(); renderAll(); showToast('Marcadas como visitas distintas.');
  };
  F.removeDuplicate = function (dropId, keepId) {
    const drop = state.orders.find(o => o.id === dropId), keep = state.orders.find(o => o.id === keepId);
    if (!drop || !keep) return;
    const pays = (state.payments || []).filter(p => p.orderId === dropId);
    const movs = (state.movements || []).filter(m => m.type === 'salida' && String(m.reason || '').startsWith(`Orden ${dropId} `));
    const newRes = Object.keys(drop.results || {}).filter(k => String(drop.results[k]).trim() && !String((keep.results || {})[k] || '').trim());
    openConfirmModal('Eliminar orden duplicada',
      `Se elimina la orden ${dropId} en todos los equipos y se conserva ${keepId}.` +
      (pays.length ? ` Sus ${pays.length} pago(s) pasan a ${keepId}.` : '') +
      (newRes.length ? ` ${newRes.length} resultado(s) que solo tenía esta orden se copian a ${keepId}.` : '') +
      (movs.length ? ` Su material regresa al inventario.` : ''),
      () => {
        pays.forEach(p => { p.orderId = keepId; });
        newRes.forEach(k => { keep.results[k] = drop.results[k]; });
        if (newRes.length && keep.status !== 'Completado' && drop.status === 'Completado') keep.status = drop.status;
        movs.forEach(m => logInventoryMovement(m.itemId, m.itemName, m.qty, 'entrada', `Orden duplicada ${dropId} eliminada (se conserva ${keepId})`));
        state.orders = state.orders.filter(o => o.id !== dropId);
        if (state.selectedOrderId === dropId) state.selectedOrderId = keepId;
        saveState(); renderAll();
        showToast(`Orden ${dropId} eliminada. Se conserva ${keepId}.`);
      });
  };
  /** Called after combining data from another device. */
  F.afterMerge = function () {
    const n = C.findDuplicateOrders(state.orders).length;
    if (n && n !== dupSeen) setTimeout(() => showToast(`Al combinar se encontraron ${n} posible(s) orden(es) duplicada(s). Revíselas en Resumen.`, 'warning'), 900);
    dupSeen = n;
    if (F.registerDevice) setTimeout(F.registerDevice, 0); // two devices with one code: one of them changes
  };

  // ==================== 19. CORREGIR, CANCELAR O ELIMINAR UNA ORDEN ====================
  const testName = id => (state.catalog.find(t => t.id === id) || { name: id }).name;
  const paidOf = id => (state.payments || []).filter(p => p.orderId === id).reduce((s, p) => s + (Number(p.amount) || 0), 0);
  const hasResults = o => Object.values(o.results || {}).some(v => String(v ?? '').trim());
  /** Tubes still out for this order, per inventory item: its 'salida' minus what was already returned. */
  function tubesOut(id) {
    const net = {};
    (state.movements || []).forEach(m => {
      const r = String(m.reason || '');
      if (m.type === 'salida' && r.startsWith(`Orden ${id} (`)) net[m.itemId] = (net[m.itemId] || 0) + (Number(m.qty) || 0);
      if (m.type === 'entrada' && r.startsWith(`Orden ${id}: `)) net[m.itemId] = (net[m.itemId] || 0) - (Number(m.qty) || 0);
    });
    return Object.entries(net).filter(([, q]) => q > 0);
  }
  const itemName = id => (state.inventory.find(i => i.id === id) || { name: id }).name;
  function returnTubes(id, why) { tubesOut(id).forEach(([itemId, q]) => logInventoryMovement(itemId, itemName(itemId), q, 'entrada', `Orden ${id}: ${why}`)); }
  function takeTube(id, testId) {
    const t = state.catalog.find(x => x.id === testId); if (!t) return;
    C.studyMaterials(t, state.inventory).forEach(m => logInventoryMovement(m.item.id, m.item.name, m.qty, 'salida', `Orden ${id} (${t.name})`));
  }
  /** Give back only what this order really took: a reagent linked after the order was made never left the shelf. */
  function giveTube(id, testId, why, staying) {
    const t = state.catalog.find(x => x.id === testId); if (!t) return;
    const out = new Map(tubesOut(id)), need = new Map(), tail = [` (${t.name})`, ` (${esc(t.name)})`];
    staying.forEach(k => C.studyMaterials(state.catalog.find(x => x.id === k), state.inventory).forEach(m => need.set(m.item.id, (need.get(m.item.id) || 0) + m.qty)));
    const own = itemId => state.movements.reduce((n, m) => { const x = String(m.reason || ''); return m.itemId === itemId && x.startsWith(`Orden ${id}`) && tail.some(y => x.endsWith(y)) ? n + (m.type === 'salida' ? 1 : -1) * (Number(m.qty) || 0) : n; }, 0);
    C.studyMaterials(t, state.inventory).forEach(m => { const net = out.get(m.item.id) || 0, q = Math.min(m.qty, net, Math.max(net - (need.get(m.item.id) || 0), own(m.item.id))); if (q > 0) logInventoryMovement(m.item.id, m.item.name, q, 'entrada', `Orden ${id}: ${why} (${t.name})`); });
  }
  const promoById = id => (F.S().promos || []).find(p => p.id === id);
  const feeOf = o => o.homeDraw ? (o.fee != null ? Number(o.fee) : Number(state.settings.homeDrawFee || 0)) : 0;
  const field = (label, id, value, extra) => `<label class="block text-xs font-semibold text-slate-700">${label}<input id="${id}" value="${esc(value ?? '')}" ${extra || ''} class="mt-1 w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"></label>`;

  F.cancelBanner = o => !C.isCancelled(o) ? '' : `<div class="mb-4 rounded-xl border border-rose-300 bg-rose-50 p-3 text-sm text-rose-900"><strong>Orden cancelada</strong>${o.cancel ? ` el ${esc(fmtDT(o.cancel.at))}: ${esc(o.cancel.reason)}` : ''}. No cuenta en ingresos, estadísticas ni cobranza. <button class="underline font-semibold" onclick="Features.reactivateOrder('${esc(o.id)}')">Reactivar</button></div>`;

  F.editOrder = function (id) {
    const o = state.orders.find(x => x.id === id); if (!o) return;
    const key = C.patientKey(o), others = state.orders.filter(x => x.id !== id && C.patientKey(x) === key);
    const promos = (F.S().promos || []).filter(p => p.id === o.promoId || C.promoActive(p, o.date));
    const canDelete = !hasResults(o) && paidOf(id) === 0;
    formModal(`Corregir orden ${id}`, `
      <div class="grid grid-cols-2 gap-3">
        <div class="col-span-2">${field('Nombre completo', 'eo-name', o.patientName, 'onblur="this.value=IkalCore.tidyText(this.value)"')}</div>
        ${field('Edad', 'eo-age', o.age, 'type="number" min="0" max="120"')}
        <label class="block text-xs font-semibold text-slate-700">Sexo<select id="eo-sex" class="mt-1 w-full px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"><option ${o.sex === 'Femenino' ? 'selected' : ''}>Femenino</option><option ${o.sex === 'Masculino' ? 'selected' : ''}>Masculino</option></select></label>
        ${field('Teléfono / WhatsApp', 'eo-phone', o.phone, 'type="tel"')}
        ${field('Médico referente / origen', 'eo-referral', o.referral, 'list="referral-suggestions"')}
        ${field('Colonia', 'eo-colonia', o.colonia, 'list="colonia-suggestions" onblur="this.value=IkalCore.canonicalColonia(state.orders, this.value)"')}
        ${field('Código postal', 'eo-cp', o.cp, 'inputmode="numeric" maxlength="5"')}
        ${others.length ? `<label class="col-span-2 flex items-center gap-2 text-xs text-slate-700"><input id="eo-all" type="checkbox" checked class="w-4 h-4 accent-teal-700"> Corregir también nombre, teléfono, sexo y colonia en sus otras ${others.length} orden(es)</label>` : ''}
      </div>
      <h4 class="font-bold text-sm mt-4 mb-1">Estudios</h4>
      <p class="text-xs text-slate-500 mb-1">Quitar un estudio regresa su tubo al inventario. No se puede quitar uno que ya tiene resultados.</p>
      <div class="space-y-1">${(o.tests || []).map(t => { const locked = (state.catalog.find(c => c.id === t)?.params || []).some(p => String((o.results || {})[p.key] ?? '').trim());
        return `<label class="flex items-center gap-2 text-sm"><input type="checkbox" class="eo-test w-4 h-4 accent-teal-700" value="${esc(t)}" checked ${locked ? 'disabled' : ''}> ${esc(testName(t))}${locked ? ' <span class="text-[11px] text-slate-500">(con resultados)</span>' : ''}</label>`; }).join('')}</div>
      <select id="eo-add" class="mt-2 w-full px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"><option value="">+ Agregar estudio…</option>${state.catalog.filter(t => !(o.tests || []).includes(t.id)).map(t => `<option value="${esc(t.id)}">${esc(t.name)} · ${money(t.price)}</option>`).join('')}</select>
      <label class="block text-xs font-semibold text-slate-700 mt-3">Promoción<select id="eo-promo" class="mt-1 w-full px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"><option value="">Sin promoción</option>${promos.map(p => `<option value="${esc(p.id)}" ${p.id === o.promoId ? 'selected' : ''}>${esc(p.name)} (${p.pct}%)</option>`).join('')}</select></label>
      ${F.editPayer(o)}
      <p class="text-xs text-slate-500 mt-1">El total se recalcula solo si cambia estudios, promoción o quién paga. Pagado hasta hoy: ${money(paidOf(id))}.</p>
      <div class="mt-4 pt-3 border-t border-slate-200 flex flex-wrap gap-2">
        ${C.isCancelled(o) ? `<button type="button" class="${BTN} bg-emerald-600 text-white" onclick="Features.reactivateOrder('${esc(id)}')">Reactivar orden</button>`
          : `<button type="button" class="${BTN} bg-white border border-rose-400 text-rose-700" onclick="Features.cancelOrder('${esc(id)}')"><i class="fa-solid fa-ban"></i> Cancelar orden…</button>`}
        ${canDelete ? `<button type="button" class="${BTN} bg-rose-600 text-white" onclick="Features.deleteOrder('${esc(id)}')"><i class="fa-solid fa-trash"></i> Eliminar (capturada por error)</button>` : ''}
      </div>
      ${canDelete ? '' : '<p class="text-xs text-slate-500 mt-1">Eliminar solo es posible si no tiene resultados ni pagos. Si no, use Cancelar: queda el registro pero no cuenta.</p>'}`,
    () => {
      const name = C.tidyText($('eo-name').value); if (!name) { showToast('Escriba el nombre.', 'warning'); return false; }
      const tests = [...document.querySelectorAll('.eo-test')].filter(c => c.checked).map(c => c.value);
      const add = $('eo-add').value; if (add && !tests.includes(add)) tests.push(add);
      if (!tests.length) { showToast('La orden necesita al menos un estudio. Para quitarla toda use Cancelar.', 'warning'); return false; }
      const removed = (o.tests || []).filter(t => !tests.includes(t)), added = tests.filter(t => !(o.tests || []).includes(t));
      const firmId = $('eo-company') ? $('eo-company').value : o.companyId || '', newPayer = firmId !== (o.companyId || '');
      if (newPayer && F.payerWouldBill(firmId) && paidOf(id) > 0) { showToast('El paciente ya pagó algo de esta orden. Cancélela con devolución y regístrela de nuevo a nombre de la empresa.', 'warning'); return false; }
      const promoId = firmId ? '' : $('eo-promo').value;
      const patient = { patientName: name, phone: $('eo-phone').value.trim(), sex: $('eo-sex').value, colonia: C.canonicalColonia(state.orders.filter(x => x.id !== id), $('eo-colonia').value), cp: $('eo-cp').value.replace(/\D/g, '').slice(0, 5) };
      (($('eo-all') && $('eo-all').checked) ? [o, ...others] : [o]).forEach(x => Object.assign(x, patient));
      o.age = parseInt($('eo-age').value, 10) || 0; o.referral = $('eo-referral').value.trim() || o.referral;
      removed.forEach(t => giveTube(id, t, 'estudio quitado', tests));
      added.forEach(t => takeTube(id, t));
      if (removed.length || added.length || newPayer || promoId !== (o.promoId || '')) {
        const prices = F.editPrices(o, tests, firmId); if (newPayer) F.setPayer(o, firmId); if (prices) o.prices = prices; else delete o.prices;
        const p = promoById(promoId);
        const fam = p && p.kind === 'family' && C.familyQualifies(state.orders, o.familyId, C.patientKey(o), o.date, p.withinDays);
        const price = C.orderPrice(tests, state.catalog, { promo: p, family: fam, homeDrawFee: feeOf(o), prices });
        Object.assign(o, { tests, subtotal: price.subtotal, discount: price.discount, fee: price.fee, total: price.total, promoId: price.discount ? promoId : '', promoName: price.discount ? p.name : '' });
        if (p && !price.discount) showToast(`La promoción "${p.name}" no aplica: ningún familiar vino en esos días.`, 'warning');
      }
      saveState(); renderAll(); if (state.selectedOrderId === id) renderResultsWorkspace();
      showToast(`Orden ${id} corregida.${removed.length || added.length || newPayer ? ` Nuevo total ${money(o.total)}.` : ''}`);
      const extra = Math.round((paidOf(id) - o.total) * 100) / 100;
      if (o.payTracked && extra > 0) setTimeout(() => openConfirmModal('Pagó de más',
        `El paciente pagó ${money(paidOf(id))} y el nuevo total es ${money(o.total)}. ¿Le devolvió ${money(extra)}? Al confirmar se registra la devolución en la caja de hoy.`,
        () => { addPayment(id, -extra, 'Devolución'); saveState(); renderAll(); showToast(`Devolución de ${money(extra)} registrada.`); }), 300);
    }, 'Guardar cambios');
  };

  F.cancelOrder = function (id) {
    const o = state.orders.find(x => x.id === id); if (!o) return;
    const paid = paidOf(id), out = tubesOut(id);
    formModal(`Cancelar orden ${id}`, `
      <p class="text-sm text-slate-700 mb-3">La orden queda guardada (con folio y motivo) pero deja de contar en ingresos, estadísticas, tendencias y cobranza. Se puede reactivar.</p>
      <label class="block text-xs font-semibold text-slate-700">Motivo<select id="co-reason" class="mt-1 w-full px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white">
        <option>No pagó</option><option>No se tomó la muestra / no se presentó</option><option>Capturada por error</option><option>Paciente desistió</option><option value="otro">Otro…</option></select></label>
      <input id="co-other" placeholder="Escriba el motivo" class="hidden mt-2 w-full px-3 py-2 rounded-xl border border-slate-300 text-sm">
      ${out.length ? `<label class="flex items-center gap-2 text-sm mt-3"><input id="co-tubes" type="checkbox" ${hasResults(o) ? '' : 'checked'} class="w-4 h-4 accent-teal-700"> Regresar al inventario: ${esc(out.map(([i, q]) => `${q} ${itemName(i)}`).join(', '))} (márquelo si no se usaron)</label>` : ''}
      ${paid > 0 ? `<label class="flex items-center gap-2 text-sm mt-3"><input id="co-refund" type="checkbox" class="w-4 h-4 accent-teal-700"> Le devolví ${money(paid)} (se registra como devolución en la caja de hoy)</label>` : ''}`,
    () => {
      let reason = $('co-reason').value; if (reason === 'otro') reason = $('co-other').value.trim() || 'Otro';
      if ($('co-tubes') && $('co-tubes').checked) { returnTubes(id, 'orden cancelada'); o.tubesReturned = true; }
      if ($('co-refund') && $('co-refund').checked) addPayment(id, -paid, 'Devolución');
      o.cancel = { reason, at: new Date().toISOString(), by: meta.deviceCode, prevStatus: o.status };
      o.status = 'Cancelada'; F.orderGone(id);
      saveState(); renderAll(); if (state.selectedOrderId === id) renderResultsWorkspace();
      showToast(`Orden ${id} cancelada: ${reason}.`);
    }, 'Cancelar la orden');
    $('co-reason').onchange = () => $('co-other').classList.toggle('hidden', $('co-reason').value !== 'otro');
  };

  F.reactivateOrder = function (id) {
    const o = state.orders.find(x => x.id === id); if (!o || !C.isCancelled(o)) return;
    openConfirmModal('Reactivar orden', `La orden ${id} vuelve a contar en ingresos y cobranza.${o.tubesReturned ? ' Su material se descuenta otra vez del inventario.' : ''}`, () => {
      if (o.tubesReturned) { (o.tests || []).forEach(t => takeTube(id, t)); delete o.tubesReturned; }
      o.status = (o.cancel && o.cancel.prevStatus) || 'Pendiente'; delete o.cancel;
      saveState(); renderAll(); if (state.selectedOrderId === id) renderResultsWorkspace();
      showToast(`Orden ${id} reactivada.`);
    });
  };

  F.deleteOrder = function (id) {
    const o = state.orders.find(x => x.id === id); if (!o) return;
    if (hasResults(o) || paidOf(id) !== 0) { showToast('Tiene resultados o pagos: use Cancelar.', 'warning'); return; }
    openConfirmModal('Eliminar orden', `Se borra la orden ${id} de ${o.patientName} en todos los equipos y su material regresa al inventario. El folio no se vuelve a usar.`, () => {
      returnTubes(id, 'orden eliminada (capturada por error)'); F.orderGone(id);
      state.orders = state.orders.filter(x => x.id !== id);
      if (state.selectedOrderId === id) state.selectedOrderId = null;
      const m = $('feature-modal'); if (m) { m.classList.add('hidden'); m.classList.remove('flex'); }
      saveState(); renderAll();
      if (!state.selectedOrderId && $('results-workspace')) $('results-workspace').innerHTML = '<p class="text-center py-16 text-sm text-slate-500">Seleccione una orden.</p>';
      showToast(`Orden ${id} eliminada.`);
    });
  };

  // ==================== 20. FAMILIAS Y PROMOCIONES EN LA ORDEN ====================
  let posFam = { familyId: '', relKey: '', label: '' };
  F.resetFamily = () => { posFam = { familyId: '', relKey: '', label: '' }; if ($('pos-family')) $('pos-family').value = ''; F.familyHint(); };
  F.famState = v => { if (v) posFam = v; return posFam; };
  const newFamilyId = () => C.randomId('fam');
  F.linkFamily = function (key) {
    const p = C.groupPatients(state.orders).find(x => x.key === key); if (!p) return;
    posFam = { familyId: p.familyId || newFamilyId(), relKey: p.familyId ? '' : key, label: p.name };
    if ($('pos-family')) $('pos-family').value = '';
    F.familyHint(); updatePOSTotal();
  };
  F.pickFamily = function (v) {
    const p = C.groupPatients(state.orders).find(x => `${x.name} · ${x.phone || 'sin tel.'}` === v);
    if (p) F.linkFamily(p.key);
  };
  /** Under the phone field: who else uses this phone, and the current family link. */
  F.familyHint = function () {
    const el = $('pos-family-box'); if (!el) return;
    const ph = String($('pos-phone')?.value || '').replace(/\D/g, '').slice(-10);
    const me = C.patientKey({ patientName: $('pos-name')?.value || '', phone: ph });
    const pts = C.groupPatients(state.orders);
    const dl = $('family-suggestions');
    if (dl && dl.dataset.n !== String(pts.length)) { dl.innerHTML = pts.map(p => `<option value="${esc(`${p.name} · ${p.phone || 'sin tel.'}`)}"></option>`).join(''); dl.dataset.n = pts.length; }
    const same = ph.length === 10 && ($('pos-name')?.value || '').trim() ? pts.filter(p => p.phone === ph && p.key !== me) : [];
    const linked = posFam.familyId ? `<span class="inline-flex items-center gap-2 bg-teal-100 text-teal-900 rounded-lg px-2 py-1 text-xs font-semibold"><i class="fa-solid fa-people-roof"></i> Familiar de ${esc(posFam.label)}
        <button type="button" class="text-teal-700" title="Quitar" onclick="Features.resetFamily(); updatePOSTotal();">✕</button></span>` : '';
    const sugg = !posFam.familyId && same.length ? `<p class="text-xs text-amber-800">Este teléfono también es de: ${same.slice(0, 4).map(p => `<button type="button" class="underline font-semibold" onclick="Features.linkFamily('${esc(p.key)}')">${esc(p.name)}</button>`).join(', ')}. ¿Es familiar? Tóquelo para unirlos.</p>` : '';
    el.innerHTML = linked + sugg;
  };
  /** Promotions offered today in the order form. */
  function fillPosPromos() {
    const sel = $('pos-promo'); if (!sel) return;
    const list = (F.S().promos || []).filter(p => C.promoActive(p, today()));
    const sig = list.map(p => p.id + p.pct + p.name).join('|');
    if (sel.dataset.sig !== sig) {
      const keep = sel.value;
      sel.innerHTML = '<option value="">Sin promoción</option>' + list.map(p => `<option value="${esc(p.id)}">${esc(p.name)} (−${p.pct}%${p.kind === 'family' ? ', familiar' : ''})</option>`).join('');
      sel.value = list.some(p => p.id === keep) ? keep : ''; sel.dataset.sig = sig;
    }
    $('pos-promo-wrap')?.classList.toggle('hidden', !list.length);
  }
  /** Price of the order being typed, with the promotion and whether the family rule is met. */
  F.posPrice = function (testIds, homeDrawFee) {
    fillPosPromos();
    let p = promoById($('pos-promo')?.value || '');
    const key = C.patientKey({ patientName: $('pos-name')?.value || '', phone: $('pos-phone')?.value || '' });
    // A relative picked just now gets the family id only when the order is saved: count their visits already.
    const ords = posFam.relKey ? state.orders.map(o => C.patientKey(o) === posFam.relKey ? Object.assign({}, o, { familyId: posFam.familyId }) : o) : state.orders;
    const famOk = promo => promo && promo.kind === 'family' && C.familyQualifies(ords, posFam.familyId, key, today(), promo.withinDays);
    if (!p && posFam.familyId) { const auto = (F.S().promos || []).find(x => x.kind === 'family' && C.promoActive(x, today()) && famOk(x)); if (auto) { p = auto; $('pos-promo').value = auto.id; } }
    const deal = F.deal(testIds, homeDrawFee); // a company's price or a quote that is still valid
    if (deal.company) p = null; p = p || deal.promo || null;
    const price = C.orderPrice(testIds, state.catalog, { promo: p, family: famOk(p), homeDrawFee: deal.fee, prices: deal.prices });
    let note = deal.note;
    if (p && p.kind === 'family' && !price.discount) note = posFam.familyId ? `No aplica: ningún familiar vino ${p.withinDays ? `en los últimos ${p.withinDays} días` : 'hoy'}.` : 'Para aplicarla, una al paciente con su familiar (abajo del teléfono).';
    return Object.assign(price, { promo: p, note, prices: deal.prices });
  };
  /** Called by createOrder() with the price already applied. */
  F.orderExtras = function (order, price) {
    order.colonia = C.canonicalColonia(state.orders, $('pos-colonia')?.value); order.cp = ($('pos-cp')?.value || '').replace(/\D/g, '').slice(0, 5);
    Object.assign(order, { subtotal: price.subtotal, discount: price.discount, fee: price.fee });
    if (price.discount && price.promo) Object.assign(order, { promoId: price.promo.id, promoName: price.promo.name });
    F.dealTake(order, price);
    if (posFam.familyId) {
      order.familyId = posFam.familyId;
      if (posFam.relKey) { const rel = C.groupPatients(state.orders).find(x => x.key === posFam.relKey); if (rel) rel.visits.forEach(v => { v.familyId = posFam.familyId; }); }
    }
    F.resetFamily();
    const dl = $('colonia-suggestions'); if (dl) dl.dataset.n = '';
  };
  F.fillColonias = function () {
    const dl = $('colonia-suggestions'); if (!dl) return;
    // One pass over the orders (was one pass per order: 9 s with 5,000 orders).
    const set = [...C.coloniaSpellings(state.orders).values()].map(e => e.spelling).sort((a, b) => a.localeCompare(b, 'es'));
    if (dl.dataset.n === String(set.length)) return;
    dl.innerHTML = set.map(c => `<option value="${esc(c)}"></option>`).join(''); dl.dataset.n = set.length;
  };

  // Family on the patient page
  F.familyLine = function (p) {
    const fam = p.familyId ? C.groupFamilies(state.orders).find(f => f.familyId === p.familyId) : null;
    const others = fam ? fam.members.filter(m => m.key !== p.key) : [];
    return `<div class="text-xs text-slate-700 mt-1 flex flex-wrap items-center gap-2"><i class="fa-solid fa-people-roof text-brand-700"></i>
      ${others.length ? `Familia: ${others.map(m => `<button class="underline" onclick="Features.showPatient('${esc(m.key)}')">${esc(m.name)}</button>`).join(', ')} · gastan juntos ${money(fam.spent)}
        <button class="text-rose-700 hover:underline" onclick="Features.leaveFamily('${esc(p.key)}')">Quitar a ${esc(p.name)} de la familia</button>`
      : '<span class="text-slate-500">Sin familia registrada.</span>'}
      <input list="family-suggestions" placeholder="Agregar familiar…" class="px-2 py-1 rounded-lg border border-slate-300 text-xs w-48" onchange="Features.joinFamily('${esc(p.key)}', this.value)"></div>`;
  };
  F.joinFamily = function (key, value) {
    const pts = C.groupPatients(state.orders);
    const me = pts.find(x => x.key === key), rel = pts.find(x => `${x.name} · ${x.phone || 'sin tel.'}` === value);
    if (!me || !rel || rel.key === key) return;
    const fid = me.familyId || rel.familyId || newFamilyId();
    const ids = new Set([me.familyId, rel.familyId].filter(Boolean));
    state.orders.forEach(o => { if (ids.has(o.familyId)) o.familyId = fid; });   // two families become one
    [me, rel].forEach(p => p.visits.forEach(v => { v.familyId = fid; }));
    saveState(); renderAll(); F.showPatient(key);
    showToast(`${rel.name} agregado a la familia de ${me.name}.`);
  };
  F.leaveFamily = function (key) {
    const me = C.groupPatients(state.orders).find(x => x.key === key); if (!me) return;
    me.visits.forEach(v => { delete v.familyId; });
    saveState(); renderAll(); F.showPatient(key);
  };

  // ==================== 21. PROMOCIONES (Configuración) ====================
  F.renderPromoSettings = function () {
    const el = $('promo-list'); if (!el) return;
    const list = F.S().promos || [], d = today();
    const used = id => state.orders.filter(o => o.promoId === id && !C.isCancelled(o)).length;
    el.innerHTML = list.length ? list.map(p => `<div class="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 py-2 text-xs">
      <span><strong class="text-sm">${esc(p.name)}</strong> · −${p.pct}% ${p.kind === 'family' ? `al familiar que viene ${p.withinDays ? `dentro de ${p.withinDays} días` : 'el mismo día'}` : 'en toda la orden (sin cargo a domicilio)'}
        <br><span class="text-slate-500">${p.start || p.end ? `${esc(p.start || '…')} a ${esc(p.end || '…')}` : 'Sin fechas'} · ${C.promoActive(p, d) ? '<span class="text-emerald-700 font-semibold">Activa hoy</span>' : '<span class="text-slate-500">No activa hoy</span>'} · ${used(p.id) ? `usada ${used(p.id)} ${used(p.id) === 1 ? 'vez' : 'veces'}` : 'sin usar'}</span></span>
      <span class="flex gap-2"><button class="text-brand-700 font-semibold hover:underline" onclick="Features.editPromo('${esc(p.id)}')">Editar</button>
      <button class="text-slate-600 hover:underline" onclick="Features.togglePromo('${esc(p.id)}')">${p.active === false ? 'Encender' : 'Apagar'}</button>
      ${used(p.id) ? '' : `<button class="text-rose-700 hover:underline" onclick="Features.deletePromo('${esc(p.id)}')">Borrar</button>`}</span></div>`).join('')
      : '<p class="text-xs text-slate-500">Aún no hay promociones.</p>';
  };
  const savePromos = list => { state.settings.promos = list; saveState(); renderAll(); };
  F.editPromo = function (id) {
    const p = (F.S().promos || []).find(x => x.id === id) || { kind: 'pct', pct: 5, withinDays: 0 };
    formModal(id ? 'Editar promoción' : 'Nueva promoción', `
      <div class="space-y-3">
        ${field('Nombre (aparece en la orden y el reporte)', 'pr-name', p.name, 'placeholder="Ej. Escuela Primaria Benito Juárez"')}
        <label class="block text-xs font-semibold text-slate-700">Tipo<select id="pr-kind" class="mt-1 w-full px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white">
          <option value="pct" ${p.kind === 'pct' ? 'selected' : ''}>Descuento en toda la orden (escuela, empresa, campaña)</option>
          <option value="family" ${p.kind === 'family' ? 'selected' : ''}>Descuento al segundo familiar</option></select></label>
        <div class="grid grid-cols-2 gap-3">${field('Descuento %', 'pr-pct', p.pct, 'type="number" min="1" max="100"')}
          <span id="pr-days-wrap">${field('Días para venir (0 = mismo día)', 'pr-days', p.withinDays || 0, 'type="number" min="0" max="365"')}</span>
          ${field('Desde (opcional)', 'pr-start', p.start, 'type="date"')}${field('Hasta (opcional)', 'pr-end', p.end, 'type="date"')}</div>
        <p class="text-xs text-slate-500">El descuento se aplica a los estudios, no al cargo de toma a domicilio. Una orden lleva una sola promoción.</p>
      </div>`, () => {
      const name = $('pr-name').value.trim(), pct = Math.round(Number($('pr-pct').value));
      if (!name || !(pct > 0 && pct <= 100)) { showToast('Escriba nombre y un descuento de 1 a 100%.', 'warning'); return false; }
      const next = { id: id || C.randomId('promo'), name, kind: $('pr-kind').value, pct, withinDays: Math.max(0, parseInt($('pr-days').value, 10) || 0),
        start: $('pr-start').value || '', end: $('pr-end').value || '', active: p.active !== false };
      if (next.start && next.end && next.end < next.start) { showToast('"Hasta" es antes de "Desde".', 'warning'); return false; }
      const list = (F.S().promos || []).filter(x => x.id !== id); list.push(next);
      savePromos(list); showToast(`Promoción "${name}" guardada.`);
    });
    const sync = () => $('pr-days-wrap').classList.toggle('invisible', $('pr-kind').value !== 'family');
    $('pr-kind').onchange = sync; sync();
  };
  F.togglePromo = id => savePromos((F.S().promos || []).map(p => p.id === id ? Object.assign({}, p, { active: p.active === false }) : p));
  F.deletePromo = id => openConfirmModal('Borrar promoción', 'Se borra la promoción. Si ya se usó, mejor apáguela para conservar el reporte.', () => savePromos((F.S().promos || []).filter(p => p.id !== id)));

  // ==================== 22. ZONAS Y PROMOCIONES (Resumen) ====================
  const periodRange = () => {
    const v = $('zones-period')?.value || '12', d = new Date(today() + 'T12:00:00');
    if (v === 'all') return ['', ''];
    const from = new Date(d); from.setMonth(from.getMonth() - Number(v)); from.setDate(from.getDate() + 1);
    return [localDateStr(from), today()];
  };
  F.renderZones = function () {
    const el = $('zones-report'); if (!el) return;
    const [from, to] = periodRange();
    const z = C.zoneReport(state.orders, from, to);
    const known = z.filter(r => r.colonia), unknown = z.find(r => !r.colonia);
    const totalPts = z.reduce((s, r) => s + r.patients, 0), max = Math.max(1, ...known.map(r => r.patients));
    el.innerHTML = !z.length ? '<p class="text-sm text-slate-500">No hay órdenes en este periodo.</p>' : `
      ${unknown ? `<p class="text-xs text-amber-700 mb-2">${unknown.patients} de ${totalPts} pacientes no tienen colonia capturada. Al capturarla en cada orden este reporte se vuelve más útil.</p>` : ''}
      <div class="overflow-x-auto"><table class="w-full text-sm"><thead class="text-[11px] uppercase text-slate-500"><tr><th class="text-left py-1">Colonia</th><th class="text-left">CP</th><th class="hidden sm:table-cell"></th><th class="px-2">Pacientes</th><th class="px-2">Nuevos</th><th class="px-2">Órdenes</th><th class="px-2 text-right">Ingreso</th><th class="px-2">Domicilio</th>${geo && geo.lab ? '<th class="px-2">Km</th>' : ''}</tr></thead><tbody>
      ${z.map(r => `<tr class="border-t border-slate-100"><td class="py-1.5 text-xs font-medium ${r.colonia ? 'text-slate-800' : 'text-slate-500 italic'}">${esc(r.colonia || 'Sin colonia')}</td><td class="text-xs text-slate-500">${esc(r.cp)}</td>
        <td class="w-1/4 min-w-[80px] hidden sm:table-cell">${r.colonia ? `<div class="h-2 rounded bg-teal-600" style="width:${Math.max(4, r.patients / max * 100).toFixed(0)}%"></div>` : ''}</td>
        <td class="text-center font-bold">${r.patients}</td><td class="text-center text-emerald-700">${r.newPatients}</td><td class="text-center">${r.orders}</td><td class="text-right px-2">${money(r.revenue)}</td><td class="text-center">${r.homeDraws || ''}</td>${geo && geo.lab ? `<td class="text-center text-xs text-slate-500">${r.colonia && F.colGeo(r.key) ? C.distanceKm(geo.lab, F.colGeo(r.key)) : ''}</td>` : ''}</tr>`).join('')}
      </tbody></table></div>`;
    const pr = C.promoReport(state.orders, F.S().promos || [], from, to).filter(r => r.uses);
    const sim = C.similarColonias(state.orders).length, ab = $('tidy-btn');
    if (ab) ab.innerHTML = `<i class="fa-solid fa-broom"></i> Ordenar nombres y colonias${sim ? ` <span class="bg-amber-400 text-slate-900 rounded-full px-1.5">${sim}</span>` : ''}`;
    if (map) F.drawMap(); else if (geo && geo.lab) renderDistanceBands(z.filter(r => r.colonia));
    const pel = $('promo-report');
    if (pel) pel.innerHTML = !pr.length ? '<p class="text-xs text-slate-500">Ninguna promoción usada en este periodo. Créelas en Configuración → Promociones.</p>'
      : `<table class="w-full text-sm"><thead class="text-[11px] uppercase text-slate-500"><tr><th class="text-left py-1">Promoción</th><th>Usos</th><th>Pacientes nuevos</th><th class="text-right">Descuento dado</th><th class="text-right">Ingreso</th></tr></thead><tbody>
        ${pr.map(r => `<tr class="border-t border-slate-100"><td class="py-1.5 text-xs font-medium">${esc(r.name)}</td><td class="text-center">${r.uses}</td><td class="text-center text-emerald-700 font-semibold">${r.newPatients}</td><td class="text-right text-rose-700">${money(r.discount)}</td><td class="text-right">${money(r.revenue)}</td></tr>`).join('')}</tbody></table>`;
  };
  /** CSV that Google My Maps can import: one pin per colonia, sized by patients. */
  F.zonesCSV = function () {
    const [from, to] = periodRange(), city = F.S().mapCity || '';
    const rows = [['Colonia', 'Código postal', 'Dirección para el mapa', 'Pacientes', 'Pacientes nuevos', 'Órdenes', 'Ingreso', 'Tomas a domicilio'],
      ...C.zoneReport(state.orders, from, to).filter(r => r.colonia).map(r => [r.colonia, r.cp, [r.colonia, r.cp, city].filter(Boolean).join(', '), r.patients, r.newPatients, r.orders, r.revenue, r.homeDraws])];
    downloadBlob(C.toCSV(rows), 'text/csv;charset=utf-8;', `Zigma_Laboratorios_Zonas_${from || 'todo'}_a_${to || 'hoy'}.csv`);
  };
  F.saveMapCity = v => { state.settings.mapCity = String(v || '').trim(); saveState(); };

  // ==================== 23. ORDENAR NOMBRES Y COLONIAS ====================
  F.tidyData = function () {
    const names = state.orders.filter(o => o.patientName && C.tidyText(o.patientName) !== o.patientName);
    const cols = state.orders.filter(o => o.colonia && C.canonicalColonia(state.orders, o.colonia) !== o.colonia);
    const groups = C.similarColonias(state.orders);
    const ex = (list, f, g) => list.slice(0, 3).map(o => `"${esc(f(o))}" → "${esc(g(o))}"`).join(', ');
    formModal('Ordenar nombres y colonias', `
      <p class="text-xs text-slate-600 mb-3">Desde ahora la app ya guarda los nombres y colonias ordenados al registrar. Esto arregla lo que ya estaba capturado.</p>
      <label class="flex gap-2 text-sm mb-2"><input id="td-names" type="checkbox" ${names.length ? 'checked' : 'disabled'} class="w-4 h-4 mt-0.5 accent-teal-700">
        <span><strong>${names.length}</strong> nombre(s) en minúsculas, MAYÚSCULAS o con espacios de más.${names.length ? `<br><span class="text-xs text-slate-500">${ex(names, o => o.patientName, o => C.tidyText(o.patientName))}</span>` : ''}</span></label>
      <label class="flex gap-2 text-sm mb-2"><input id="td-cols" type="checkbox" ${cols.length ? 'checked' : 'disabled'} class="w-4 h-4 mt-0.5 accent-teal-700">
        <span><strong>${cols.length}</strong> orden(es) con una colonia escrita distinto a la forma más usada.${cols.length ? `<br><span class="text-xs text-slate-500">${ex(cols, o => o.colonia, o => C.canonicalColonia(state.orders, o.colonia))}</span>` : ''}</span></label>
      <h4 class="font-bold text-sm mt-4 mb-1">¿Son la misma colonia?</h4>
      <p class="text-xs text-slate-500 mb-2">Nombres parecidos, probablemente con una letra mal escrita. Marque solo los que sí son la misma.</p>
      ${groups.length ? groups.map((g, i) => `<label class="flex gap-2 text-sm border-t border-slate-100 py-2"><input type="checkbox" class="td-group w-4 h-4 mt-0.5 accent-teal-700" data-i="${i}">
        <span>${g.members.map(m => `<strong>${esc(m.spelling)}</strong> <span class="text-slate-500">(${m.count})</span>`).join(' · ')}<br>
        <span class="text-xs text-slate-500">Unir como</span> <select class="td-as text-xs border border-slate-300 rounded px-1" data-i="${i}">${g.members.map(m => `<option>${esc(m.spelling)}</option>`).join('')}</select></span></label>`).join('')
        : '<p class="text-xs text-slate-500">No se encontraron colonias parecidas.</p>'}`, () => {
      let n = 0;
      if ($('td-names')?.checked) names.forEach(o => { o.patientName = C.tidyText(o.patientName); n++; });
      if ($('td-cols')?.checked) { const fix = cols.map(o => [o, C.canonicalColonia(state.orders, o.colonia)]); fix.forEach(([o, c]) => { o.colonia = c; n++; }); }
      document.querySelectorAll('.td-group').forEach(cb => {
        if (!cb.checked) return;
        const g = groups[cb.dataset.i], as = document.querySelector(`.td-as[data-i="${cb.dataset.i}"]`).value;
        state.orders.forEach(o => { if (o.colonia && g.keys.includes(C.coloniaKey(o.colonia)) && o.colonia !== as) { o.colonia = as; n++; } });
      });
      if (!n) return;
      saveState(); renderAll(); showToast(`${n} dato(s) ordenados.`);
    }, 'Ordenar');
  };

  // ==================== 24. EN LÍNEA / SIN INTERNET ====================
  // navigator.onLine only says there is a network; a tiny request (bypassed by the service worker) says there is internet.
  F.online = navigator.onLine;
  async function checkNet() {
    let on = navigator.onLine;
    if (on && location.protocol.startsWith('http')) {
      try {
        const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 6000);
        const res = await fetch('./manifest.webmanifest?ping=' + Date.now(), { cache: 'no-store', signal: ctl.signal }); clearTimeout(t);
        const sd = Date.parse(res.headers.get('date') || ''); if (sd) F.checkClock(sd);
      } catch (e) { on = false; }
    }
    const changed = on !== F.online; F.online = on; renderNet();
    if (changed && on) showToast('Con internet otra vez. Ya puede enviar WhatsApp, ver el mapa y sincronizar.');
  }
  function renderNet() {
    const el = $('net-pill'); if (!el) return;
    el.className = `inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-semibold px-2.5 py-1.5 rounded-full ${F.online ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-slate-100 text-slate-600 border border-slate-300'}`;
    el.innerHTML = `<span class="w-2 h-2 rounded-full ${F.online ? 'bg-emerald-500' : 'bg-slate-400'}"></span><span>${F.online ? 'En línea' : 'Sin internet'}</span>`;
    el.title = F.online ? 'Hay internet: WhatsApp, mapa, nube y Drive funcionan.' : 'Sin internet: todo se guarda en este equipo. WhatsApp, el mapa y la sincronización esperan a que vuelva.';
    const mb = $('zones-map-btn'); if (mb) mb.disabled = !F.online;
  }
  F.explainNet = () => showToast(F.online
    ? 'En línea. Todo se guarda en este equipo igual que siempre; además funcionan WhatsApp, el mapa, la nube y Drive.'
    : 'Sin internet. Puede seguir registrando y capturando: todo queda guardado en este equipo. WhatsApp, el mapa y la sincronización esperan a que vuelva la señal.', F.online ? 'success' : 'warning');
  window.addEventListener('online', checkNet);
  window.addEventListener('offline', checkNet);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) checkNet(); });
  setInterval(checkNet, 60000);

  // ==================== 25. MAPA DE COLONIAS ====================
  // Only colonia + CP + city are sent to OpenStreetMap to find coordinates; never patient names, phones or street addresses.
  // Coordinates are kept on this device (idb 'geo'), not synced: writing them into settings could overwrite promotions edited elsewhere.
  let geo = null, map = null, layer = null, labMarker = null, placing = '';
  const loadGeo = async () => { if (!geo) geo = (await idb.get('geo').catch(() => null)) || { lab: null, col: {} }; return geo; };
  const saveGeo = () => idb.set('geo', geo).catch(() => {});
  F.geoReady = () => loadGeo().then(() => F.renderZones());
  F.colGeo = key => (geo && geo.col[key] && geo.col[key].lat != null) ? geo.col[key] : null;
  F.labGeo = () => geo && geo.lab;
  let lastQuery = 0;
  async function geocode(q, near) {
    const wait = 1100 - (Date.now() - lastQuery); if (wait > 0) await new Promise(r => setTimeout(r, wait));   // OSM rule: 1 request per second
    lastQuery = Date.now();
    let url = 'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=mx&accept-language=es&q=' + encodeURIComponent(q);
    if (near) url += `&viewbox=${near.lon - 0.35},${near.lat + 0.35},${near.lon + 0.35},${near.lat - 0.35}&bounded=1`;
    const r = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!r.ok) throw new Error('OSM ' + r.status);
    const j = await r.json();
    return j && j[0] ? { lat: Number(j[0].lat), lon: Number(j[0].lon) } : null;
  }
  const loadCss = href => new Promise((ok, no) => { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = href; l.onload = ok; l.onerror = no; document.head.appendChild(l); });
  const loadJs = src => new Promise((ok, no) => { const sc = document.createElement('script'); sc.src = src; sc.onload = ok; sc.onerror = no; document.head.appendChild(sc); });
  async function loadLeaflet() {
    if (window.L) return;
    await loadCss('https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css');
    await loadJs('https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js');
  }
  const mapMsg = (t, kind) => { const el = $('zones-map-msg'); if (el) { el.textContent = t; el.className = `text-xs mt-1 ${kind === 'warn' ? 'text-amber-700' : 'text-slate-500'}`; } };
  F.openMap = async function () {
    if (!F.online) { F.explainNet(); return; }
    const box = $('zones-map-wrap'); if (!box) return;
    box.classList.remove('hidden');
    try {
      mapMsg('Cargando mapa…');
      await Promise.all([loadLeaflet(), loadGeo()]);
      const city = F.S().mapCity || '';
      if (!geo.lab) {
        mapMsg('Buscando la dirección del laboratorio…');
        geo.lab = await geocode([state.settings.address, city, 'México'].filter(Boolean).join(', ')).catch(() => null)
          || await geocode(city || 'Xalapa, Veracruz').catch(() => null) || { lat: 19.5438, lon: -96.9102 };
        geo.lab.manual = false; saveGeo();
      }
      if (!map) {
        map = L.map('zones-map', { scrollWheelZoom: false }).setView([geo.lab.lat, geo.lab.lon], 13);
        L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '© OpenStreetMap' }).addTo(map);
        layer = L.layerGroup().addTo(map);
        labMarker = L.marker([geo.lab.lat, geo.lab.lon], { draggable: true, title: 'Laboratorio' }).addTo(map)
          .bindTooltip('Laboratorio (arrástrelo si no está en su lugar)', { direction: 'top' });
        labMarker.on('dragend', () => { const p = labMarker.getLatLng(); geo.lab = { lat: p.lat, lon: p.lng, manual: true }; saveGeo(); F.drawMap(); F.renderZones(); });
        map.on('click', e => {
          if (!placing) return;
          geo.col[placing] = { lat: e.latlng.lat, lon: e.latlng.lng, manual: true }; saveGeo();
          showToast('Colonia ubicada.'); placing = ''; if ($('map-place')) $('map-place').value = ''; $('zones-map').style.cursor = '';
          F.drawMap(); F.renderZones();
        });
      }
      setTimeout(() => map.invalidateSize(), 50);
      F.drawMap(true);
      // Find the colonias not located yet, one per second.
      const [from, to] = periodRange();
      const todo = C.zoneReport(state.orders, from, to).filter(r => r.colonia && !geo.col[r.key]);
      for (let i = 0; i < todo.length; i++) {
        const r = todo[i];
        mapMsg(`Ubicando colonias en el mapa: ${i + 1} de ${todo.length}…`);
        const near = geo.lab;
        // Most precise first; a colonia can belong to a neighbouring town, so also try without the city; last, the CP alone (approximate).
        const tries = [[r.colonia, r.cp, city], [r.colonia, city], [r.colonia, r.cp, 'Veracruz'], [r.colonia, 'Veracruz']].map(a => a.filter(Boolean).join(', '));
        let hit = null;
        for (const q of [...new Set(tries)]) { hit = await geocode(q, near).catch(() => null); if (hit) break; }
        if (!hit && r.cp) { hit = await geocode(`${r.cp}, México`, near).catch(() => null); if (hit) hit.approx = true; }
        geo.col[r.key] = hit ? Object.assign(hit, { manual: false }) : { miss: Date.now() };
        saveGeo(); F.drawMap();
      }
      F.drawMap(true); F.renderZones();
    } catch (e) { mapMsg('No se pudo abrir el mapa: ' + e.message + '. Revise la conexión.', 'warn'); }
  };
  F.placeColonia = key => { placing = key; if (key) { $('zones-map').style.cursor = 'crosshair'; mapMsg('Toque en el mapa dónde está la colonia.'); } };
  F.drawMap = function (fit) {
    if (!map || !layer) return;
    const [from, to] = periodRange(), metric = $('map-metric')?.value || 'patients';
    const z = C.zoneReport(state.orders, from, to).filter(r => r.colonia);
    const max = Math.max(1, ...z.map(r => r[metric]));
    layer.clearLayers();
    const pts = [[geo.lab.lat, geo.lab.lon]], missing = [];
    z.forEach(r => {
      const g = F.colGeo(r.key); if (!g) { if (geo.col[r.key]) missing.push(r); return; }
      const v = r[metric], km = C.distanceKm(geo.lab, g);
      pts.push([g.lat, g.lon]);
      L.circleMarker([g.lat, g.lon], { radius: 7 + 22 * Math.sqrt(v / max), color: '#0f766e', weight: 2, fillColor: '#14b8a6', fillOpacity: 0.25 + 0.5 * (v / max) })
        .bindTooltip(`${esc(r.colonia)}: ${metric === 'revenue' ? money(v) : v}`, { direction: 'top' })
        .bindPopup(`<strong>${esc(r.colonia)}</strong>${r.cp ? ' · CP ' + esc(r.cp) : ''}<br>${r.patients} paciente(s), ${r.newPatients} nuevo(s)<br>${r.orders} orden(es) · ${money(r.revenue)}<br>${r.homeDraws} a domicilio · ${km} km del laboratorio${g.approx ? '<br><em>Ubicación aproximada (por código postal)</em>' : ''}<br><a href="#" onclick="Features.placeColonia('${esc(r.key)}');return false">Corregir ubicación</a>`)
        .addTo(layer);
    });
    if (fit && pts.length > 1) map.fitBounds(pts, { padding: [30, 30], maxZoom: 15 });
    const sel = $('map-place');
    if (sel) {
      sel.innerHTML = '<option value="">Ubicar o corregir una colonia a mano…</option>' + z.map(r => `<option value="${esc(r.key)}">${esc(r.colonia)}${F.colGeo(r.key) ? '' : ' (sin ubicar)'}</option>`).join('');
      sel.value = placing || '';
    }
    mapMsg(missing.length ? `No se encontraron en el mapa: ${missing.map(r => r.colonia).join(', ')}. Elíjalas en la lista y toque el mapa donde están.`
      : 'Círculo más grande y oscuro = más ' + ({ patients: 'pacientes', newPatients: 'pacientes nuevos', revenue: 'ingreso' })[metric] + '. Toque un círculo para ver detalles. Arrastre el marcador si el laboratorio no está en su lugar.', missing.length ? 'warn' : '');
    renderDistanceBands(z);
  };
  /** How far patients travel: share of patients by distance band. */
  function renderDistanceBands(z) {
    const el = $('zones-bands'); if (!el || !geo || !geo.lab) return;
    const bands = [[0, 2, 'Menos de 2 km'], [2, 5, '2 a 5 km'], [5, 10, '5 a 10 km'], [10, 1e9, 'Más de 10 km']].map(b => ({ label: b[2], min: b[0], max: b[1], n: 0, nw: 0 }));
    let located = 0;
    z.forEach(r => { const g = F.colGeo(r.key); if (!g) return; const km = C.distanceKm(geo.lab, g); const b = bands.find(x => km >= x.min && km < x.max); b.n += r.patients; b.nw += r.newPatients; located += r.patients; });
    el.innerHTML = !located ? '' : `<div class="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-3">${bands.map(b => `<div class="rounded-xl border border-slate-200 p-2"><p class="text-[11px] uppercase text-slate-500">${b.label}</p>
      <p class="text-lg font-extrabold text-slate-900">${Math.round(b.n / located * 100)}%</p><p class="text-xs text-slate-500">${b.n} pacientes · ${b.nw} nuevos</p></div>`).join('')}</div>`;
  }

  // ==================== 26. GASTOS DEL LOCAL ====================
  // [name, icon, how often it is usually paid (1 = monthly, 2 = every 2 months, 0 = one time), same amount every time?]
  const EXP_CATS = [['Renta', 'fa-house', 1, true], ['Luz', 'fa-bolt', 2, false], ['Agua', 'fa-droplet', 1, true], ['Gas', 'fa-fire-flame-simple', 0, false],
    ['Internet y teléfono', 'fa-wifi', 1, true], ['Sueldos', 'fa-user-nurse', 1, true], ['Gasolina y transporte', 'fa-car', 0, false],
    ['Mantenimiento', 'fa-screwdriver-wrench', 0, false], ['Publicidad', 'fa-bullhorn', 0, false], ['Limpieza y papelería', 'fa-broom', 0, false],
    ['Impuestos y contador', 'fa-file-invoice-dollar', 1, true], ['Otro', 'fa-ellipsis', 0, false]];
  const catDef = c => EXP_CATS.find(x => x[0] === c) || EXP_CATS[EXP_CATS.length - 1];
  const catIcon = c => (EXP_CATS.find(x => x[0] === c) || EXP_CATS[EXP_CATS.length - 1])[1];
  const expMonth = () => ($('exp-month') && $('exp-month').value) || today().slice(0, 7);
  let expCat = 'Renta';
  const monthReport = m => C.monthlyReport(state.orders, state.payments, state.catalog, state.inventory, m);
  const shortM = m => { const [y, mo] = m.split('-').map(Number); return new Date(y, mo - 1, 15).toLocaleDateString('es-MX', { month: 'short', year: '2-digit' }).replace('.', ''); };
  F.renderExpenses = function (force) {
    const root = $('exp-root'); if (!root) return;
    // Don't redraw under her fingers (a sync can call renderAll while she types an amount).
    const a = document.activeElement;
    if (force !== true && a && root.contains(a) && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName)) return;
    const keepMonth = $('exp-month')?.value, m = keepMonth || today().slice(0, 7);
    const r = monthReport(m), e = C.expensesForMonth(state.expenses, m), be = C.breakEven(r, e.total);
    const isNow = m === today().slice(0, 7), dom = Number(today().slice(8, 10));
    const [yy, mm] = m.split('-').map(Number), days = new Date(yy, mm, 0).getDate();
    const projected = isNow && dom < days && r.revenue ? Math.round(r.revenue / dom * days) : null;
    const pct = be.breakEvenRevenue ? Math.min(100, Math.round(r.revenue / be.breakEvenRevenue * 100)) : 0;
    const monthly = (state.expenses || []).filter(x => x.kind === 'monthly' && (!x.to || x.to >= today().slice(0, 7))).sort((a, b) => b.amount - a.amount);
    const ended = (state.expenses || []).filter(x => x.kind === 'monthly' && x.to && x.to < today().slice(0, 7));
    const once = e.items.filter(x => x.kind === 'once').sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    const homeFees = state.orders.filter(o => o.homeDraw && !C.isCancelled(o) && (o.date || '').startsWith(m)).reduce((s2, o) => s2 + (o.fee != null ? Number(o.fee) : Number(state.settings.homeDrawFee || 0)), 0);
    const transport = (e.byCategory.find(c => c.category === 'Gasolina y transporte') || {}).amount || 0;
    const card = (label, value, sub, cls) => `<div class="rounded-xl border border-slate-200 bg-white p-3"><p class="text-xs uppercase text-slate-500 font-semibold">${label}</p><p class="text-xl font-extrabold ${cls || 'text-slate-900'}">${value}</p><p class="text-xs text-slate-500">${sub || ''}</p></div>`;
    const months = []; let mm2 = m; for (let i = 0; i < 6; i++) { months.unshift(mm2); mm2 = (([y, mo]) => mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, '0')}`)(mm2.split('-').map(Number)); }
    const hist = months.map(x => { const rr = monthReport(x), ee = C.expensesForMonth(state.expenses, x).total; return { m: x, rev: rr.revenue, margin: rr.margin, exp: ee, real: Math.round(rr.margin - ee) }; });
    const maxH = Math.max(1, ...hist.map(h => Math.max(h.rev, h.exp)));
    root.innerHTML = `
      <div class="bg-white rounded-2xl p-4 border border-slate-200 shadow-sm flex flex-wrap items-center gap-3">
        <h3 class="font-bold text-slate-900">Gastos del local</h3>
        <input id="exp-month" type="month" value="${esc(m)}" onchange="Features.renderExpenses(true)" class="px-2 py-1 rounded-lg border border-slate-300 text-sm">
        <p class="text-xs text-slate-500">Renta, luz, gas, sueldos… Los gastos de cada mes se ponen una sola vez y cuentan solos cada mes.</p>
      </div>
      <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
        ${card('Gastos del mes', money(e.total), `${money(e.monthly)} fijos · ${money(e.once)} otros`)}
        ${card('Ganancia de estudios', money(r.margin), 'ingreso − reactivos y tubos')}
        ${card('Ganancia real', money(be.realProfit), 'lo que queda después de gastos', be.realProfit < 0 ? 'text-rose-700' : 'text-emerald-700')}
        ${card('Costo del local por orden', be.costPerOrder != null ? money(be.costPerOrder) : '—', r.orders ? `${r.orders} órdenes en el mes` : 'sin órdenes')}
      </div>
      ${F.dueHTML()}
      ${(() => { const bad = priceRows().filter(r => r.status !== 'ok').length; return bad ? `<p class="text-sm rounded-xl bg-amber-50 border border-amber-200 text-amber-900 px-3 py-2"><i class="fa-solid fa-tags"></i> ${bad} estudio${bad > 1 ? 's' : ''} no cubre${bad > 1 ? 'n' : ''} su parte del local. <a href="#" class="underline font-semibold" onclick="switchTab('catalog');return false">Revisar precios</a></p>` : ''; })()}
      ${e.total ? `<div class="bg-white rounded-2xl p-4 border border-slate-200 shadow-sm">
        <p class="text-sm font-semibold text-slate-800">${be.breakEvenRevenue == null ? 'Todavía no hay ventas este mes para calcular cuánto falta.'
          : be.covered ? `Gastos cubiertos: con ${money(be.breakEvenRevenue)} de ingreso (unas ${be.breakEvenOrders} órdenes) ya se pagaba todo; lo demás es ganancia.`
          : `Para cubrir los gastos hace falta ${money(be.breakEvenRevenue)} de ingreso (unas ${be.breakEvenOrders} órdenes). Lleva ${money(r.revenue)}: faltan ${money(be.breakEvenRevenue - r.revenue)}.`}</p>
        ${be.breakEvenRevenue ? `<div class="mt-2 h-3 rounded-full bg-slate-100 overflow-hidden"><div class="h-3 ${be.covered ? 'bg-emerald-500' : 'bg-amber-500'}" style="width:${pct}%"></div></div>` : ''}
        ${projected ? `<p class="text-xs text-slate-500 mt-2">Al ritmo de este mes cerraría con unos ${money(projected)} de ingreso${be.breakEvenRevenue ? (projected >= be.breakEvenRevenue ? ', suficiente para cubrir los gastos.' : `, ${money(be.breakEvenRevenue - projected)} menos de lo necesario.`) : '.'}</p>` : ''}
        ${transport || homeFees ? `<p class="text-xs text-slate-500 mt-1">Tomas a domicilio: se cobraron ${money(homeFees)} de cargo; gasolina y transporte costaron ${money(transport)}${transport > homeFees ? ' — el cargo no alcanza a cubrir la gasolina.' : '.'}</p>` : ''}
      </div>` : ''}
      <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div class="bg-white rounded-2xl p-4 border border-slate-200 shadow-sm space-y-3">
          <h4 class="font-bold text-slate-900">Agregar gasto</h4>
          <div class="flex flex-wrap gap-1.5">${EXP_CATS.map(([c, ic]) => `<button type="button" onclick="Features.pickExpCat('${esc(c)}')" class="exp-cat text-xs px-2.5 py-1.5 rounded-lg border ${c === expCat ? 'bg-brand-700 text-white border-brand-700' : 'bg-white border-slate-300 text-slate-700'}"><i class="fa-solid ${ic}"></i> ${esc(c)}</button>`).join('')}</div>
          <div class="grid grid-cols-2 gap-2">
            <label class="text-xs font-semibold text-slate-700">Monto (MXN)<input id="exp-amount" type="number" min="1" step="1" inputmode="decimal" class="mt-1 w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"></label>
            <label class="text-xs font-semibold text-slate-700">¿Cada cuánto se paga?<select id="exp-freq" onchange="Features.syncExpKind()" class="mt-1 w-full px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white">
              <option value="1">Cada mes</option><option value="2">Cada 2 meses (bimestral)</option><option value="0">Una sola vez</option></select></label>
            <label id="exp-fixed-wrap" class="col-span-2 flex items-center gap-2 text-xs text-slate-700"><input id="exp-fixed" type="checkbox" onchange="Features.syncExpKind()" class="w-4 h-4 accent-teal-700">
              <span>Siempre el mismo monto: se captura una vez y se repite solo. <span class="text-slate-500">Si cambia con cada recibo (luz, gas), déjelo sin marcar y capture cada recibo.</span></span></label>
            <label id="exp-date-wrap" class="text-xs font-semibold text-slate-700">Fecha<input id="exp-date" type="date" value="${today()}" class="mt-1 w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"></label>
            <label id="exp-from-wrap" class="text-xs font-semibold text-slate-700">Desde el mes<input id="exp-from" type="month" value="${esc(m)}" class="mt-1 w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"></label>
            <label id="exp-due-wrap" class="text-xs font-semibold text-slate-700">Día de pago <span class="font-normal text-slate-500">(para avisarle)</span><input id="exp-due" type="number" min="1" max="31" inputmode="numeric" placeholder="Ej. 5" class="mt-1 w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"></label>
            <label class="col-span-2 text-xs font-semibold text-slate-700">Nota (opcional)<input id="exp-note" placeholder="Ej. recibo bimestral CFE" class="mt-1 w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"></label>
          </div>
          <button type="button" onclick="Features.addExpense()" class="${BTN} bg-brand-700 text-white"><i class="fa-solid fa-plus"></i> Guardar gasto</button>
          <p id="exp-hint" class="text-xs text-slate-500"></p>
        </div>
        <div class="bg-white rounded-2xl p-4 border border-slate-200 shadow-sm">
          <h4 class="font-bold text-slate-900 mb-2">Gastos de ${esc(monthName(m))} por tipo</h4>
          ${e.byCategory.length ? e.byCategory.map(c => `<div class="flex items-center gap-2 text-xs my-1.5"><i class="fa-solid ${catIcon(c.category)} w-4 text-slate-500"></i><span class="w-36 truncate">${esc(c.category)}</span>
            <div class="flex-1 bg-slate-100 rounded h-3"><div class="bg-rose-400 h-3 rounded" style="width:${Math.round(c.amount / e.total * 100)}%"></div></div><span class="w-20 text-right font-semibold">${money(c.amount)}</span></div>`).join('')
            : '<p class="text-xs text-slate-500">Sin gastos este mes.</p>'}
        </div>
      </div>
      <div class="bg-white rounded-2xl p-4 border border-slate-200 shadow-sm">
        <h4 class="font-bold text-slate-900 mb-1">Gastos fijos de cada mes</h4>
        ${monthly.length ? monthly.map(x => `<div class="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 py-2 text-sm">
          <span><i class="fa-solid ${catIcon(x.category)} text-slate-500 w-5"></i> <strong>${esc(x.category)}</strong> ${Number(x.every) === 2 ? `${money(x.amount)} cada 2 meses <span class="text-xs text-slate-500">(${money(x.amount / 2)} al mes)</span>` : `${money(x.amount)} al mes`} <span class="text-xs text-slate-500">desde ${esc(shortM(x.from))}${x.to ? ` hasta ${esc(shortM(x.to))}` : ''}${x.note ? ' · ' + esc(x.note) : ''}</span></span>
          <span class="flex flex-wrap gap-3 text-xs"><button class="${x.dueDay ? 'text-slate-600' : 'text-amber-700'} hover:underline" onclick="Features.setDueDay('${esc(x.id)}')"><i class="fa-regular fa-bell"></i> ${x.dueDay ? `Se paga el día ${Number(x.dueDay)}` : 'Avisarme el día de pago'}</button>
          <button class="text-brand-700 font-semibold hover:underline" onclick="Features.changeExpense('${esc(x.id)}')">Cambiar monto</button>
          <button class="text-slate-600 hover:underline" onclick="Features.stopExpense('${esc(x.id)}')">Ya no se paga</button>
          <button class="text-rose-700 hover:underline" onclick="Features.deleteExpense('${esc(x.id)}')">Borrar</button></span></div>`).join('')
          : '<p class="text-xs text-slate-500">Aún no hay. Empiece por la renta.</p>'}
        ${ended.length ? `<details class="mt-2 text-xs text-slate-500"><summary class="cursor-pointer">Gastos que ya terminaron (${ended.length})</summary>${ended.map(x => `<p class="py-0.5">${esc(x.category)} ${money(x.amount)} · ${esc(shortM(x.from))} a ${esc(shortM(x.to))}</p>`).join('')}</details>` : ''}
      </div>
      <div class="bg-white rounded-2xl p-4 border border-slate-200 shadow-sm">
        <h4 class="font-bold text-slate-900 mb-1">Otros gastos de ${esc(monthName(m))}</h4>
        ${once.length ? once.map(x => `<div class="flex items-center justify-between gap-2 border-t border-slate-100 py-1.5 text-sm">
          <span><i class="fa-solid ${catIcon(x.category)} text-slate-500 w-5"></i> ${esc(x.date)} · <strong>${esc(x.category)}</strong>${x.note ? ` <span class="text-xs text-slate-500">${esc(x.note)}</span>` : ''}</span>
          <span class="flex items-center gap-3"><span class="font-semibold text-right">${money(x.amount)}${Number(x.months) === 2 ? `<span class="block text-[11px] font-normal text-slate-500">bimestral · ${money(x.amount / 2)} en este mes</span>` : ''}</span><button class="text-rose-700 text-xs hover:underline" onclick="Features.deleteExpense('${esc(x.id)}')">Borrar</button></span></div>`).join('')
          : '<p class="text-xs text-slate-500">Ninguno.</p>'}
      </div>
      <div class="bg-white rounded-2xl p-4 border border-slate-200 shadow-sm overflow-x-auto">
        <h4 class="font-bold text-slate-900 mb-2">Últimos 6 meses</h4>
        <table class="w-full text-sm"><thead class="text-[11px] uppercase text-slate-500"><tr><th class="text-left py-1">Mes</th><th class="text-right">Ingreso</th><th class="text-right">Ganancia estudios</th><th class="text-right">Gastos del local</th><th class="text-right">Ganancia real</th><th class="w-1/4 hidden sm:table-cell"></th></tr></thead><tbody>
        ${hist.map(h => `<tr class="border-t border-slate-100 ${h.m === m ? 'bg-teal-50/60' : ''}"><td class="py-1.5 text-xs">${esc(shortM(h.m))}</td><td class="text-right">${money(h.rev)}</td><td class="text-right text-slate-600">${money(h.margin)}</td><td class="text-right text-rose-700">${money(h.exp)}</td>
          <td class="text-right font-bold ${h.real < 0 ? 'text-rose-700' : 'text-emerald-700'}">${money(h.real)}</td>
          <td class="hidden sm:table-cell pl-3"><div class="h-2 rounded bg-teal-500 mb-0.5" style="width:${Math.round(h.rev / maxH * 100)}%"></div><div class="h-2 rounded bg-rose-400" style="width:${Math.round(h.exp / maxH * 100)}%"></div></td></tr>`).join('')}
        </tbody></table>
        <p class="text-xs text-slate-500 mt-1">Verde = ingreso, rojo = gastos del local. La ganancia de estudios ya descuenta reactivos y tubos.</p>
      </div>`;
    applyExpDefaults();
  };
  function applyExpDefaults() {
    const d = catDef(expCat); if (!$('exp-freq')) return;
    $('exp-freq').value = String(d[2]); $('exp-fixed').checked = d[3]; F.syncExpKind();
  }
  F.pickExpCat = function (c) {
    expCat = c;
    document.querySelectorAll('.exp-cat').forEach(b => { const on = b.textContent.trim() === c; b.className = `exp-cat text-xs px-2.5 py-1.5 rounded-lg border ${on ? 'bg-brand-700 text-white border-brand-700' : 'bg-white border-slate-300 text-slate-700'}`; });
    applyExpDefaults(); $('exp-amount')?.focus();
  };
  F.syncExpKind = function () {
    const freq = Number($('exp-freq')?.value || 0), fixed = freq > 0 && $('exp-fixed')?.checked;
    $('exp-fixed-wrap')?.classList.toggle('hidden', freq === 0);
    $('exp-date-wrap')?.classList.toggle('hidden', fixed); $('exp-from-wrap')?.classList.toggle('hidden', !fixed); $('exp-due-wrap')?.classList.toggle('hidden', !fixed);
    const h = $('exp-hint');
    if (h) h.textContent = fixed ? (freq === 2 ? 'Cuenta la mitad en cada mes, para que ningún mes se vea peor solo porque tocó pagar.' : 'Cuenta solo cada mes desde el mes elegido.')
      : freq === 2 ? 'Capture el recibo con la fecha en que lo pagó: la mitad cuenta en ese mes y la otra mitad en el siguiente.'
      : freq === 1 ? 'Capture cada recibo con la fecha en que lo pagó.' : 'Cuenta solo en el mes de la fecha.';
  };
  F.addExpense = function () {
    const amount = Math.round(Number($('exp-amount').value) * 100) / 100;
    if (!(amount > 0)) { showToast('Escriba el monto.', 'warning'); return; }
    const freq = Number($('exp-freq').value), kind = freq > 0 && $('exp-fixed').checked ? 'monthly' : 'once', note = $('exp-note').value.trim();
    const rec = { id: C.randomId('exp'), kind, category: expCat, amount, note, device: meta.deviceCode };
    if (kind === 'monthly') { rec.from = $('exp-from').value || today().slice(0, 7); if (freq === 2) rec.every = 2; const dd = parseInt($('exp-due').value, 10); if (dd >= 1 && dd <= 31) rec.dueDay = dd; }
    else { rec.date = $('exp-date').value || today(); if (freq === 2) rec.months = 2; }
    const save = () => { state.expenses.push(rec); if (document.activeElement) document.activeElement.blur(); saveState(); renderAll(); showToast(`${rec.category}: ${money(amount)} ${kind === 'monthly' ? (rec.every === 2 ? 'cada 2 meses' : 'cada mes') : rec.months === 2 ? 'bimestral guardado' : 'guardado'}.`); };
    const same = kind === 'monthly' && (state.expenses || []).find(x => x.kind === 'monthly' && x.category === rec.category && (!x.to || x.to >= rec.from));
    if (same) openConfirmModal(`Ya hay ${rec.category}`, `Ya cuenta ${money(same.amount)} al mes de ${rec.category}. Si el monto cambió, cancele y use "Cambiar monto". Confirme solo si es un gasto aparte (por ejemplo, un segundo local).`, save);
    else save();
  };
  F.changeExpense = function (id) {
    const x = state.expenses.find(e => e.id === id); if (!x) return;
    formModal(`Cambiar ${x.category}`, `
      <p class="text-sm text-slate-600 mb-3">Ahora: ${money(x.amount)} ${Number(x.every) === 2 ? 'cada 2 meses' : 'al mes'}. Los meses anteriores se quedan como estaban.</p>
      <div class="grid grid-cols-2 gap-3"><label class="text-xs font-semibold text-slate-700">Nuevo monto<input id="ce-amount" type="number" min="1" value="${x.amount}" class="mt-1 w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"></label>
      <label class="text-xs font-semibold text-slate-700">A partir de<input id="ce-from" type="month" value="${today().slice(0, 7)}" class="mt-1 w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"></label></div>`, () => {
      const amount = Number($('ce-amount').value); if (!(amount > 0)) { showToast('Escriba el monto.', 'warning'); return false; }
      const [old, next] = C.changeMonthly(x, amount, $('ce-from').value || today().slice(0, 7), C.randomId('exp'));
      Object.assign(x, old); if (old.to == null) delete x.to;
      if (next) state.expenses.push(next);
      saveState(); renderAll(); showToast(`${x.category}: ${money(amount)} al mes desde ${shortM($('ce-from').value || today().slice(0, 7))}.`);
    });
  };
  F.stopExpense = function (id) {
    const x = state.expenses.find(e => e.id === id); if (!x) return;
    const m = today().slice(0, 7);
    openConfirmModal(`Ya no se paga: ${x.category}`, `Deja de contar desde el próximo mes. ${esc(monthName(m))} y los anteriores siguen contando ${money(x.amount)}.`, () => {
      const nextM = (([y, mo]) => mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`)(m.split('-').map(Number));
      const [old] = C.changeMonthly(x, 0, nextM, ''); Object.assign(x, old);
      saveState(); renderAll();
    });
  };
  F.deleteExpense = function (id) {
    const x = state.expenses.find(e => e.id === id); if (!x) return;
    openConfirmModal('Borrar gasto', `Se borra "${x.category} ${money(x.amount)}"${x.kind === 'monthly' ? ' de todos los meses (si solo dejó de pagarse, use "Ya no se paga")' : ''}, en todos los equipos.`, () => {
      state.expenses = state.expenses.filter(e => e.id !== id); saveState(); renderAll(); showToast('Gasto borrado.');
    });
  };


  // ==================== 27. RECORDATORIOS DE PAGO, REVISIÓN DE PRECIOS, HOY ====================
  const dueWhen = d => d.days < 0 ? `venció hace ${-d.days} día${d.days === -1 ? '' : 's'}` : d.days === 0 ? 'vence hoy' : d.days === 1 ? 'vence mañana' : `vence en ${d.days} días`;
  F.dueHTML = function () {
    const due = C.expensesDue(state.expenses, today());
    if (!due.length) return '';
    return `<div class="rounded-2xl border border-amber-300 bg-amber-50 p-3 space-y-1.5">
      <p class="text-xs font-bold text-amber-900"><i class="fa-regular fa-bell"></i> Pagos del local</p>
      ${due.map(d => `<div class="flex flex-wrap items-center justify-between gap-2 text-sm"><span class="text-amber-950"><strong>${esc(d.category)}</strong> ${money(d.amount)} · <span class="${d.days < 0 ? 'text-rose-700 font-semibold' : ''}">${dueWhen(d)}</span> <span class="text-xs text-amber-800">(${esc(d.due.slice(8))}/${esc(d.due.slice(5, 7))})</span></span>
        <button type="button" onclick="Features.markExpPaid('${esc(d.id)}','${esc(d.month)}')" class="text-xs font-semibold bg-white border border-amber-300 text-amber-900 rounded-lg px-2.5 py-1"><i class="fa-solid fa-check"></i> Ya se pagó</button></div>`).join('')}
    </div>`;
  };
  F.markExpPaid = function (id, month) {
    const x = state.expenses.find(e => e.id === id); if (!x) return;
    x.paid = [...new Set([...(x.paid || []), month])].sort().slice(-24);
    saveState(); renderAll(); showToast(`${x.category}: marcado como pagado.`);
  };
  F.setDueDay = function (id) {
    const x = state.expenses.find(e => e.id === id); if (!x) return;
    formModal(`Día de pago: ${x.category}`, `
      <p class="text-sm text-slate-600 mb-3">La app le avisa en Inicio unos días antes, hasta que toque "Ya se pagó".${Number(x.every) === 2 ? ' Como es cada 2 meses, avisa un mes sí y otro no.' : ''}</p>
      <label class="text-xs font-semibold text-slate-700">Día del mes (1 a 31, vacío = no avisar)<input id="dd-day" type="number" min="1" max="31" inputmode="numeric" value="${x.dueDay || ''}" class="mt-1 w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"></label>`, () => {
      const d = parseInt($('dd-day').value, 10);
      if (d >= 1 && d <= 31) x.dueDay = d; else delete x.dueDay;
      saveState(); renderAll(); showToast(x.dueDay ? `Le avisaremos del pago de ${x.category} cada día ${d}.` : 'Sin aviso.');
    });
  };
  const priceRows = () => {
    const oh = C.overheadPerStudy(state.orders, state.expenses, today().slice(0, 7));
    if (oh.perStudy == null || !oh.expenses) return [];
    const rows = C.priceCheck(state.catalog, state.inventory, oh.perStudy);
    return C.priceVolume(rows, oh).problem === 'volume' ? [] : rows;
  };
  F.renderPriceCheck = function () {
    const el = $('price-check'); if (!el) return;
    const oh = C.overheadPerStudy(state.orders, state.expenses, today().slice(0, 7));
    const box = inner => `<div class="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 shadow-sm"><h3 class="font-bold text-slate-900">¿Mis precios cubren el local?</h3>${inner}</div>`;
    if (!oh.expenses) { el.innerHTML = box(`<p class="text-sm text-slate-500 mt-1">Primero capture renta, luz y demás en <a href="#" class="underline text-brand-700" onclick="switchTab('expenses');return false">Gastos del local</a>. Con eso la app calcula cuánto le toca pagar a cada estudio.</p>`); return; }
    if (oh.perStudy == null) { el.innerHTML = box('<p class="text-sm text-slate-500 mt-1">Aún no hay estudios en los últimos 3 meses para repartir los gastos.</p>'); return; }
    const rows = C.priceCheck(state.catalog, state.inventory, oh.perStudy), noCost = state.catalog.filter(t => !t.archived && C.noReagentCost(t, state.inventory)).length, vol = C.priceVolume(rows, oh);
    const bad = vol.problem === 'volume' ? [] : rows.filter(r => r.status !== 'ok');
    const tag = { loses: '<span class="text-[11px] font-bold px-1.5 py-0.5 rounded bg-rose-100 text-rose-800">PIERDE</span>', short: '<span class="text-[11px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">NO CUBRE</span>', ok: '<span class="text-[11px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800">BIEN</span>' };
    const row = r => `<div class="grid grid-cols-[1fr_auto] sm:grid-cols-[1fr_repeat(4,6rem)_auto] gap-x-3 gap-y-0.5 items-center border-t border-slate-100 py-2 text-sm">
        <span class="font-semibold text-slate-800">${tag[r.status]} ${esc(r.name)}</span>
        <span class="sm:hidden text-right font-bold ${r.real < 0 ? 'text-rose-700' : 'text-emerald-700'}">${money(r.real)}</span>
        <span class="hidden sm:block text-right">${money(r.price)}</span><span class="hidden sm:block text-right text-slate-500">${r.material ? money(r.material) : '<span class="text-amber-700">sin costo</span>'}</span>
        <span class="hidden sm:block text-right text-slate-500">${money(r.share)}</span><span class="hidden sm:block text-right font-bold ${r.real < 0 ? 'text-rose-700' : 'text-emerald-700'}">${money(r.real)}</span>
        <span class="col-span-2 sm:col-span-1 text-xs text-slate-500 sm:text-right"><span class="sm:hidden">Cobra ${money(r.price)} · material ${money(r.material)} · local ${money(r.share)}. </span>${r.status !== 'ok' && vol.problem !== 'volume' ? `<button type="button" class="text-brand-700 font-semibold underline" onclick="Features.useSuggested('${esc(r.id)}', ${r.suggested})">Subir a ${money(r.suggested)}</button>` : ''}</span></div>`;
    el.innerHTML = box(`
      <p class="text-xs text-slate-500 mt-1 mb-2">Cada estudio carga ${money(oh.perStudy)} de renta, luz y demás (gastos de los últimos 3 meses ÷ ${oh.studies} estudios). "Queda" es lo que deja después de material y local.${noCost ? ` <span class="text-amber-700">${noCost} estudio(s) no tienen costo de reactivo: póngalo abajo para que el cálculo sea real.</span>` : ''}</p>
      <div class="hidden sm:grid grid-cols-[1fr_repeat(4,6rem)_auto] gap-x-3 text-[11px] uppercase font-semibold text-slate-500"><span>Estudio</span><span class="text-right">Precio</span><span class="text-right">Material</span><span class="text-right">Local</span><span class="text-right">Queda</span><span></span></div>
      ${vol.problem === 'volume' ? `<div class="rounded-xl bg-sky-50 border border-sky-200 text-sky-950 text-sm p-3 my-2">
          <p class="font-bold">El problema no son los precios: faltan estudios.</p>
          <p class="mt-1">Hoy se hacen unos <strong>${vol.perMonth}</strong> estudios al mes y los gastos del local se reparten entre muy pocos. Con lo que deja en promedio cada estudio (${money(vol.avgProfit)}), hacen falta unos <strong>${vol.neededPerMonth} estudios al mes</strong> para cubrir el local. Subir precios espantaría pacientes; mejor promociones, médicos que refieran y tomas a domicilio.</p></div>
        <details class="mt-1"><summary class="text-xs text-slate-500 cursor-pointer py-1">Ver cada estudio</summary>${rows.map(row).join('')}</details>`
        : `${bad.length ? bad.map(row).join('') : '<p class="text-sm text-emerald-700 py-2"><i class="fa-solid fa-circle-check"></i> Todos los estudios cubren su material y su parte del local.</p>'}
      ${rows.length > bad.length ? `<details class="mt-1"><summary class="text-xs text-slate-500 cursor-pointer py-1">Ver los ${rows.length - bad.length} que están bien</summary>${rows.filter(r => r.status === 'ok').map(row).join('')}</details>` : ''}`}
      <p class="text-xs text-slate-500 mt-2">Precio sugerido = material + parte del local + 25% de ganancia, redondeado a $10. Compárelo también con lo que cobran otros laboratorios de la zona.</p>`);
  };
  // ==================== REACTIVOS: from the box on the shelf to the cost of one test ====================
  const kits = () => state.inventory.filter(i => Number(i.packSize) > 0), perTest = i => (Number(i.packCost) || 0) / Number(i.packSize);
  const usedBy = id => state.catalog.filter(t => t.reagents && Number(t.reagents[id]) > 0);
  F.kitUsers = usedBy;
  const setKit = (t, itemId, qty) => { const r = Object.assign({}, t.reagents); if (qty > 0) r[itemId] = qty; else delete r[itemId]; if (Object.keys(r).length) t.reagents = r; else delete t.reagents; };
  F.dropKit = itemId => usedBy(itemId).forEach(t => setKit(t, itemId, 0));
  const kitRow = (cls, id, label, sub, qty) => `<div class="flex items-center gap-2 py-1.5 border-b border-slate-100 text-sm"><label class="flex items-center gap-2 flex-1 min-w-0"><input type="checkbox" class="${cls} w-5 h-5 shrink-0" value="${esc(id)}" ${qty ? 'checked' : ''}><span class="min-w-0">${esc(label)}${sub ? `<span class="block text-xs text-slate-600">${sub}</span>` : ''}</span></label><input type="number" min="1" step="1" value="${qty || 1}" aria-label="Pruebas que gasta: ${esc(label)}" title="Pruebas que gasta cada vez" class="w-14 px-2 py-1 rounded-lg border border-slate-300 text-right"></div>`;
  const kitRows = cls => [...document.querySelectorAll('.' + cls)].map(c => [c.value, c.checked ? Math.max(1, Math.round(Number(c.closest('div').querySelector('input[type=number]').value)) || 1) : 0]);

  /** Inventario form: a reagent asks for the box, the tests it gives, and the studies that use it. */
  let was = null; // {stock, min, unit} of an item still counted in boxes
  F.kitForm = function (item) {
    was = item && !item.packSize ? { stock: item.stock, min: item.min, unit: item.unit } : null;
    $('inv-pack').value = (item && item.packSize) || ''; if (item && item.packSize) $('inv-cost').value = item.packCost;
    $('inv-kit-list').innerHTML = state.catalog.filter(t => !t.archived).map(t => kitRow('inv-kit', t.id, t.name, t.reagentCost > 0 && !t.reagents ? `Reemplaza los ${money(t.reagentCost)} escritos en el catálogo` : '', item && t.reagents && Number(t.reagents[item.id]))).join('');
    $('inv-kit-find').value = ''; F.kitDraw();
  };
  F.kitFind = () => document.querySelectorAll('.inv-kit').forEach(c => { const d = c.closest('div'); d.classList.toggle('hidden', !c.checked && !C.searchMatch($('inv-kit-find').value, [d.querySelector('label').textContent])); });
  F.kitDraw = function (packChanged) {
    const kit = $('inv-category').value === 'Reactivo', n = Math.floor(Number($('inv-pack').value)) || 0, on = kit && n > 0;
    if (packChanged && on && was) { $('inv-stock').value = Math.round(was.stock * n); $('inv-min').value = Math.round(was.min * n); }
    $('inv-kit-box').classList.toggle('hidden', !kit); $('inv-unit-box').classList.toggle('hidden', on); $('inv-kit-studies').classList.toggle('hidden', !on);
    $('inv-cost-label').textContent = kit ? 'Precio de la caja *' : 'Costo Unit. (MXN) *'; $('inv-stock-label').textContent = on ? 'Pruebas que hay *' : 'Stock Actual *'; $('inv-min-label').textContent = on ? 'Avisar en (pruebas) *' : 'Alerta Mínimo *';
    $('inv-kit-msg').innerHTML = !kit ? '' : !on ? 'Sin este número, el reactivo no cuenta en la ganancia ni se descuenta con cada orden.'
      : `<strong>Cada prueba cuesta ${money2((Number($('inv-cost').value) || 0) / n)}.</strong> ${was && was.stock ? `Las ${esc(String(was.stock))} cajas que tenía son ${Math.round(was.stock * n)} pruebas. Corríjalo si alguna está empezada.` : `Dos cajas llenas son ${2 * n} pruebas.`}`;
    $('inv-kit-count').textContent = document.querySelectorAll('.inv-kit:checked').length;
  };
  /** Copy the reagent part of the form into the item. Call after name, category and cost are set. */
  F.kitSave = function (item) {
    const n = Math.floor(Number($('inv-pack').value)) || 0;
    if (item.category !== 'Reactivo' || n < 1) { delete item.packSize; delete item.packCost; F.dropKit(item.id); return; }
    item.packSize = n; item.packCost = item.unitCost; item.unitCost = Math.round(item.packCost / n * 10000) / 10000; item.unit = 'pruebas';
    kitRows('inv-kit').forEach(([id, q]) => { const t = state.catalog.find(x => x.id === id); if (t) setKit(t, item.id, q); });
  };
  /** Inventario table: a reagent that is not connected yet, and stock and price in boxes. */
  F.kitNote = i => i.category !== 'Reactivo' ? '' : !i.packSize || !usedBy(i.id).length ? `<button type="button" onclick="openInventoryModal('${esc(i.id)}')" class="block text-xs font-semibold text-amber-800 underline text-left py-1">${i.packSize ? 'Falta decir qué estudios lo usan' : 'Falta decir cuántas pruebas da'}</button>` : `<span class="block text-xs font-normal text-slate-600">${usedBy(i.id).length === 1 ? esc(usedBy(i.id)[0].name) : usedBy(i.id).length + ' estudios'}</span>`;
  F.kitBoxes = i => i.packSize ? `<span class="block text-xs font-normal text-slate-600">${(Math.round(i.stock / i.packSize * 10) / 10).toLocaleString('es-MX')} caja(s) de ${i.packSize}</span>` : '';
  F.kitPrice = i => i.packSize ? `${money2(i.packCost)} la caja<span class="block text-slate-600">${money2(perTest(i))} por prueba</span>` : money2(i.unitCost);

  /** Catálogo cell: the cost comes from Inventario, or is typed by hand. */
  F.reagentCell = function (t) {
    const l = C.linkedReagents(t, state.inventory), link = txt => `<button type="button" onclick="Features.kitPick('${esc(t.id)}')" class="block text-xs font-semibold text-brand-700 underline py-1">${txt}</button>`;
    if (l.length) return `<span class="font-semibold text-slate-900" title="${esc(l.map(m => `${m.item.name} x${m.qty}`).join(', '))}">${money2(l.reduce((s, m) => s + perTest(m.item) * m.qty, 0))}</span> <span class="text-xs text-slate-600">de Inventario</span>${link(`Cambiar (${l.length})`)}`;
    return `<input type="number" min="0" step="0.5" id="cat-cost-${t.id}" aria-label="Costo de reactivo por prueba" value="${t.reagentCost || ''}" placeholder="0" class="w-20 px-2 py-1 rounded-lg border border-slate-300 text-sm text-right outline-none focus:ring-2 focus:ring-brand-600">${link('Tomar de Inventario')}`;
  };
  F.kitPick = function (testId) {
    const t = state.catalog.find(x => x.id === testId), l = kits(), half = state.inventory.filter(i => i.category === 'Reactivo' && !i.packSize); if (!t) return;
    const nuevo = `<button type="button" class="text-sm font-semibold text-brand-700 underline py-2" onclick="document.getElementById('fm-cancel').click();switchTab('inventory');openInventoryModal();document.getElementById('inv-category').value='Reactivo';Features.kitDraw()">Dar de alta un reactivo</button>`;
    formModal(`Reactivos de ${t.name}`, `${l.length ? `<p class="text-sm text-slate-700 mb-2">Marque <strong>todos</strong> los que gasta este estudio y cuántas pruebas de cada uno.${t.reagentCost > 0 ? ` Reemplazan los ${money2(t.reagentCost)} escritos a mano.` : ''}</p>${l.map(i => kitRow('kp-kit', i.id, i.name, `${money2(perTest(i))} por prueba`, t.reagents && Number(t.reagents[i.id]))).join('')}` : '<p class="text-sm text-slate-700">Todavía no hay reactivos con precio de caja y número de pruebas.</p>'}
      ${half.length ? `<p class="text-sm text-amber-900 mt-3">Falta decir cuántas pruebas dan: ${half.map(i => `<button type="button" class="underline font-semibold" onclick="document.getElementById('fm-cancel').click();switchTab('inventory');openInventoryModal('${esc(i.id)}')">${esc(i.name)}</button>`).join(', ')}.</p>` : ''}${nuevo}`, () => {
      kitRows('kp-kit').forEach(([id, q]) => setKit(t, id, q)); saveState(); renderAll();
      const c = C.studyCost(t, state.inventory); showToast(`${t.name}: material ${money2(c)}, ganancia ${money2((Number(t.price) || 0) - c)}.`);
    });
  };

  F.useSuggested = function (id, price) {
    const t = state.catalog.find(x => x.id === id); if (!t) return;
    openConfirmModal(`Nuevo precio: ${t.name}`, `Pasa de ${money(t.price)} a ${money(price)} para las órdenes nuevas. Las órdenes ya registradas no cambian.`, () => {
      t.price = price; saveState(); renderAll(); showToast(`${t.name}: ahora ${money(price)}.`);
    });
  };
  F.returningHint = function () {
    const el = $('pos-returning'); if (!el) return;
    const ph = String($('pos-phone')?.value || '').replace(/\D/g, '').slice(-10);
    if (ph.length !== 10 || ($('pos-name')?.value || '').trim()) { el.innerHTML = ''; return; }
    const pts = C.groupPatients(state.orders).filter(p => p.phone === ph).slice(0, 4);
    el.innerHTML = pts.length ? `<div class="rounded-xl bg-teal-50 border border-teal-200 p-2.5"><p class="text-xs font-semibold text-teal-900 mb-1.5"><i class="fa-solid fa-user-check"></i> Ya vino antes. ¿Es…?</p><div class="flex flex-wrap gap-1.5">
      ${pts.map(p => `<button type="button" onclick="Features.useReturning('${esc(p.key)}')" class="text-left text-sm bg-white border border-teal-300 rounded-lg px-3 py-1.5"><strong>${esc(p.name)}</strong> <span class="text-xs text-slate-500">${p.visits.length} visita${p.visits.length > 1 ? 's' : ''}</span></button>`).join('')}</div></div>` : '';
  };
  F.useReturning = function (key) {
    const p = C.groupPatients(state.orders).find(x => x.key === key); if (!p) return;
    const v = p.visits.slice().sort((a, b) => (b.date || '').localeCompare(a.date || ''))[0];
    const yrs = Math.floor((Date.parse(today()) - Date.parse(v.date || today())) / (365.25 * 86400000));
    const set = (id, val) => { if ($(id) && val != null && val !== '') $(id).value = val; };
    F.resetPerson(); if ($('pos-pid')) { $('pos-pid').value = p.pid || ''; $('pos-pid').dataset.decided = '1'; }
    set('pos-name', v.patientName); set('pos-age', v.age ? Number(v.age) + Math.max(0, yrs) : ''); set('pos-sex', v.sex);
    set('pos-colonia', v.colonia); set('pos-cp', v.cp); set('pos-referral', v.referral); set('pos-blood', v.bloodType);
    $('pos-returning').innerHTML = `<p class="text-xs text-teal-800"><i class="fa-solid fa-circle-check"></i> Datos de la última visita (${esc(v.date || '')}). Revise la edad.</p>`;
    F.familyHint(); F.updateConsentBox(); if (typeof updatePOSTotal === 'function') updatePOSTotal();
  };
  F.renderToday = function () {
    const el = $('today-strip'); if (!el) return;
    const d = today(), m = d.slice(0, 7);
    const todays = state.orders.filter(o => (o.date || '') === d && !C.isCancelled(o));
    const cashToday = (state.payments || []).filter(p => (p.date || '') === d).reduce((t, p) => t + (Number(p.amount) || 0), 0);
    const pending = state.orders.filter(o => o.status === 'Pendiente').length;
    const r = C.monthlyReport(state.orders, state.payments, state.catalog, state.inventory, m), e = C.expensesForMonth(state.expenses, m), be = C.breakEven(r, e.total);
    const pct = be.breakEvenRevenue ? Math.min(100, Math.round(r.revenue / be.breakEvenRevenue * 100)) : null;
    const bad = priceRows().filter(x => x.status !== 'ok').length;
    const tile = (label, value, sub, onclick, cls) => `<button type="button" onclick="${onclick}" class="text-left bg-white rounded-2xl border border-slate-200 shadow-sm p-3 active:scale-[.98] transition"><p class="text-[11px] uppercase font-semibold text-slate-500">${label}</p><p class="text-xl font-extrabold ${cls || 'text-slate-900'}">${value}</p><p class="text-xs text-slate-500 truncate">${sub}</p></button>`;
    el.innerHTML = `
      <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-3">
        ${tile('Hoy', todays.length + (todays.length === 1 ? ' orden' : ' órdenes'), todays.length ? money(todays.reduce((t, o) => t + (Number(o.total) || 0), 0)) + ' vendido' : 'Toque + para registrar', "switchTab('orders')")}
        ${tile('Cobrado hoy', money(cashToday), 'ver caja', "switchTab('cash')", 'text-emerald-700')}
        ${tile('Por entregar', pending, pending ? (F.lateCount() ? `<span class="text-rose-700 font-semibold">${F.lateCount()} fuera de la meta</span>` : 'resultados pendientes') : 'todo al día', "switchTab('results')", pending ? 'text-amber-600' : 'text-slate-900')}
        ${tile('Gastos del mes', pct == null ? (e.total ? money(e.total) : '—') : pct + '%', pct == null ? (e.total ? 'aún sin ventas' : 'agregar renta, luz…') : be.covered ? 'gastos cubiertos' : `cubierto · faltan ${money(be.breakEvenRevenue - r.revenue)}`, "switchTab('expenses')", pct == null ? 'text-slate-900' : be.covered ? 'text-emerald-700' : 'text-amber-600')}
      </div>
      ${pct != null ? `<div class="h-1.5 rounded-full bg-slate-200 overflow-hidden -mt-1"><div class="h-1.5 ${be.covered ? 'bg-emerald-500' : 'bg-amber-500'}" style="width:${pct}%"></div></div>` : ''}
      ${F.deskStrip()}${F.bizStrip()}
      ${F.dueHTML()}
      ${bad ? `<button type="button" onclick="switchTab('catalog')" class="w-full text-left text-sm rounded-xl bg-amber-50 border border-amber-200 text-amber-900 px-3 py-2"><i class="fa-solid fa-tags"></i> ${bad} estudio${bad > 1 ? 's' : ''} no cubre${bad > 1 ? 'n' : ''} su parte del local · <span class="underline font-semibold">revisar precios</span></button>` : ''}`;
    const rem = $('reminders-exp'); if (rem) rem.innerHTML = F.dueHTML();
  };



  // ==================== AVISO DE PRIVACIDAD Y CONSENTIMIENTO ====================
  // LFPDPPP (2025): health data is sensitive and needs express written consent. Asked once per patient,
  // on a printed form she signs; the order records when. The suggested text is a starting point for her lawyer.
  F.privacyDefault = function (S) {
    S = S || F.S();
    return [
      `${S.labName}, con domicilio en ${S.address}, es responsable del uso y protección de sus datos personales. Responsable sanitario: ${S.qcName}.`,
      `Datos que usamos: nombre, edad, sexo, teléfono, colonia y, si pide factura, sus datos fiscales. También datos personales sensibles: su información de salud, los estudios que solicita, sus muestras y sus resultados.`,
      `Para qué los usamos (necesario): realizar sus estudios, entregarle sus resultados en persona, impresos o por WhatsApp, llevar su historial de resultados y cumplir obligaciones sanitarias y fiscales.`,
      `Para qué los usamos (adicional, puede negarse): enviarle recordatorios de estudios y promociones por WhatsApp. Negarse no afecta su atención.`,
      `Con quién los compartimos: con el laboratorio de referencia solo cuando su muestra se procesa fuera, con su médico si usted lo indica, y con autoridades cuando la ley lo exija. Sus datos se guardan en los equipos del laboratorio y en respaldos que pueden estar en servicios de Google (Drive o Firebase).`,
      `Sus derechos: puede pedir acceder, corregir o cancelar sus datos, oponerse a su uso o retirar su consentimiento, llamando o escribiendo al ${S.phone} o en el laboratorio. Le responderemos en un máximo de 20 días hábiles. Cualquier cambio a este aviso se informará en el laboratorio.`
    ].join('\n');
  };
  F.privacyText = S => ((S || F.S()).privacyNotice || F.privacyDefault(S));
  F.usePrivacyDefault = function () { if ($('nom-privacy')) $('nom-privacy').value = F.privacyDefault(); showToast('Texto sugerido puesto. Revíselo con su abogado o contador y toque Guardar.'); };

  function openPDF(blob, fname) {
    const url = URL.createObjectURL(blob);
    const w = window.open(url, '_blank');
    if (!w) { const a = document.createElement('a'); a.href = url; a.download = fname; document.body.appendChild(a); a.click(); a.remove(); showToast('Formato descargado: ábralo e imprímalo.'); }
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  /** Printable consent form. p = {name, phone, age, date, tests} for a patient, or nothing for a blank form. */
  F.consentPDF = async function (p) {
    const S = F.S(); p = p || {};
    if (['labName', 'address', 'phone', 'qcName'].some(k => !String(S[k] || '').trim())) {
      showToast('Complete primero los datos del laboratorio en Configuración: nombre, domicilio, teléfono y responsable sanitario.', 'warning'); return;
    }
    try {
      const jsPDF = await loadJsPDF();
      const doc = new jsPDF({ unit: 'mm', format: 'letter' });
      let y = 18;
      drawWatermark(doc); drawLogo(doc, 15, 9.5, 16);
      doc.setFont('helvetica', 'bold'); doc.setFontSize(16); doc.setTextColor(17, 94, 89); doc.text(pdfText(S.labName), 34, y);
      doc.setFontSize(9); doc.setTextColor(60); doc.setFont('helvetica', 'normal');
      doc.text(pdfText(`Responsable Sanitario: ${S.qcName} · Céd. Prof. ${S.cedula}`), 34, y += 6);
      doc.text(pdfText(`${S.address} · Tel/WhatsApp ${S.phone}`), 34, y += 4.5);
      if (S.avisoFuncionamiento) doc.text(pdfText(`Aviso de funcionamiento: ${S.avisoFuncionamiento}`), 34, y += 4.5);
      doc.setDrawColor(15, 118, 110); doc.setLineWidth(0.6); doc.line(15, y += 4, 200, y);
      doc.setFont('helvetica', 'bold'); doc.setFontSize(12); doc.setTextColor(0);
      doc.text('AVISO DE PRIVACIDAD Y CONSENTIMIENTO', 107.5, y += 8, { align: 'center' });
      doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(70);
      doc.text(pdfText('para el uso de datos personales sensibles (Ley Federal de Protección de Datos Personales en Posesión de los Particulares)'), 107.5, y += 4.5, { align: 'center' });
      y += 4;
      const para = (txt, size, gap) => {
        doc.setFontSize(size); const lines = doc.splitTextToSize(pdfText(txt), 185);
        if (y + lines.length * size * 0.42 > 250) { doc.addPage(); drawWatermark(doc); y = 20; }
        doc.text(lines, 15, y += 4, { lineHeightFactor: 1.3 }); y += (lines.length - 1) * size * 0.46 + (gap || 1.5);
      };
      doc.setTextColor(25);
      ((p.consent && p.consent.notice) || F.privacyText(S)).split('\n').filter(t => t.trim()).forEach(t => para(t, 9, 1.8));
      // ---- consent
      if (y > 175) { doc.addPage(); drawWatermark(doc); y = 20; }
      doc.setDrawColor(200); doc.setLineWidth(0.3); doc.line(15, y += 3, 200, y);
      doc.setFont('helvetica', 'bold'); doc.setFontSize(10.5); doc.text('CONSENTIMIENTO', 15, y += 6);
      doc.setFont('helvetica', 'normal');
      const blank = '______________________________________';
      const c = p.consent || {};
      para(`Yo, ${c.relation ? `${c.signer}, ${c.relation} de ${p.name}` : p.name || blank}, leí este aviso de privacidad y doy mi consentimiento expreso para que ${S.labName} use mis datos personales, incluidos mis datos de salud, para las finalidades necesarias descritas arriba.`, 9.5, 2);
      doc.setFontSize(9.5); y += 4;
      doc.rect(15, y - 3, 3.5, 3.5); doc.text('Sí', 20, y); doc.rect(27, y - 3, 3.5, 3.5); doc.text('No', 32, y);
      if (typeof c.promo === 'boolean') { doc.setFont('helvetica', 'bold'); doc.text('X', c.promo ? 15.7 : 27.7, y - 0.1); doc.setFont('helvetica', 'normal'); }
      doc.text(pdfText('acepto recibir recordatorios y promociones por WhatsApp (finalidad adicional).'), 40, y);
      const field = (label, value, x, w) => { doc.setTextColor(90); doc.setFontSize(8); doc.text(pdfText(label), x, y); doc.setTextColor(0); doc.setFontSize(10); doc.text(pdfText(value || ''), x, y + 5); doc.setDrawColor(150); doc.line(x, y + 6.2, x + w, y + 6.2); };
      y += 9; field('Nombre del paciente', p.name, 15, 110); field('Edad', p.age ? String(p.age) : '', 130, 20); field('Fecha', p.date, 155, 45);
      y += 12; field('Teléfono', p.phone, 15, 50); field('Estudios', (p.tests || []).join(', ').slice(0, 70), 70, 130);
      y += 12; field('Si es menor de edad o no puede firmar: nombre y parentesco del padre, madre o tutor', c.relation ? `${c.signer} (${c.relation})` : '', 15, 185);
      y = Math.max(y + 26, 238);
      if (c.sig) { // the strokes she signed with, drawn as lines (1000 units = 52 mm)
        doc.setDrawColor(20, 30, 90); doc.setLineWidth(0.5); doc.setLineCap('round');
        const X = v => 31.5 + v * 0.052, Y = v => y - 26 + v * 0.052;
        c.sig.forEach(s => { for (let i = 2; i < s.length; i += 2) doc.line(X(s[i - 2]), Y(s[i - 1]), X(s[i]), Y(s[i + 1])); });
        doc.setLineCap('butt'); doc.setLineWidth(0.3);
      }
      doc.setDrawColor(60); doc.line(20, y, 95, y); doc.line(120, y, 195, y);
      doc.setFontSize(8.5); doc.setTextColor(40);
      doc.text('Firma del paciente o tutor', 57.5, y + 4.5, { align: 'center' }); doc.text('Nombre y firma de quien recibe', 157.5, y + 4.5, { align: 'center' });
      doc.setFontSize(7.5); doc.setTextColor(120);
      if (c.sig) doc.text(pdfText(`Firmado en pantalla el ${fmtDT(c.at)} en el equipo ${c.by || ''}.`), 107.5, 264, { align: 'center' });
      doc.text(pdfText('Original para el laboratorio: consérvelo con el expediente del paciente. Si el paciente lo pide, entréguele una copia.'), 107.5, 268, { align: 'center' });
      const who = String(p.name || 'en_blanco').replace(/[^A-Za-z0-9ÁÉÍÓÚÑáéíóúñ]+/g, '_');
      openPDF(doc.output('blob'), `Consentimiento_${who}.pdf`);
    } catch (e) { showToast(e.message || 'No se pudo crear el formato.', 'error'); }
  };
  // ==================== VERSIÓN ====================
  // The version this device is really running = the ?v= of the features.js it loaded (bumped every release).
  F.version = () => { const s = document.querySelector('script[src*="features.js"]'); const m = s && s.src.match(/[?&]v=([\d.]+)/); return m ? m[1] : '—'; };
  const newer = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };
  F.checkUpdate = async function (byHand) {
    const v = $('app-version'), note = $('app-version-note'); if (v) v.textContent = F.version();
    if (!note || !location.protocol.startsWith('http')) return;
    if (!navigator.onLine) { note.textContent = byHand ? '· Sin internet: no se puede revisar ahora.' : ''; return; }
    if (byHand) note.textContent = '· Revisando…';
    try {
      const txt = await (await fetch('./sw.js?check=' + Date.now(), { cache: 'no-store' })).text();
      const live = (txt.match(/sigma-lab-v([\d.]+)/) || [])[1];
      if (live && newer(live, F.version())) {
        note.innerHTML = `· <span class="text-amber-700 font-semibold">Hay una versión nueva (${esc(live)}).</span> <button type="button" onclick="Features.updateNow()" class="underline font-semibold text-brand-700">Actualizar ahora</button>`;
      } else note.innerHTML = byHand ? '· <span class="text-emerald-700 font-semibold">Está al día.</span>' : '';
    } catch (e) { note.textContent = byHand ? '· No se pudo revisar; intente más tarde.' : ''; }
  };
  F.updateNow = async function () {
    if (window.__persistNow) await window.__persistNow(); // nothing typed is lost
    try { const r = await navigator.serviceWorker?.getRegistration(); if (r) await r.update(); } catch (e) {}
    location.reload();
  };

  // ==================== 28. UNA SOLA VENTANA Y RELOJ ====================
  // Two windows on one device each keep their own copy and each save the whole thing: the last to save would erase
  // the other's work. Only the window holding the lock writes; the other is paused behind a notice.
  const LOCK = 'sigma-lis-editor';
  const pauseHere = msg => {
    window.__readOnly = true;
    const el = $('window-lock'); if (!el) return;
    if (msg) $('window-lock-msg').textContent = msg;
    el.classList.remove('hidden');
  };
  const holdLock = lock => {
    if (!lock) { pauseHere(); return; }
    window.__readOnly = false; $('window-lock')?.classList.add('hidden');
    if (window.__skippedPersist && window.__persistNow) { window.__skippedPersist = false; window.__persistNow(); }
    return new Promise(() => {}); // keep it while this window is open
  };
  const lost = async e => {
    if (!e || e.name !== 'AbortError') return;
    if (window.__persistNow) await window.__persistNow(); // save what this window had, then pause
    pauseHere('La app se abrió en otra ventana, así que esta se pausó para no perder datos. Lo que había aquí ya quedó guardado.');
  };
  F.claimWindow = function () {
    if (!navigator.locks || !navigator.locks.request) return; // very old browsers: no protection, works as before
    window.__readOnly = true; // until the lock answers (a few ms)
    navigator.locks.request(LOCK, { ifAvailable: true }, holdLock).catch(lost);
  };
  F.takeWindow = function () {
    if (!navigator.locks) { $('window-lock')?.classList.add('hidden'); window.__readOnly = false; return; }
    navigator.locks.request(LOCK, { steal: true }, () => new Promise(res => {
      // Give the other window a moment to save, then reload so this one starts from the newest data.
      setTimeout(() => { res(); location.reload(); }, 900);
    })).catch(() => {});
  };

  // A wrong clock makes sync keep old changes over new ones. Checked against the newest saved change and, online, the server time.
  F.checkClock = function (serverMs) {
    const el = $('clock-banner'); if (!el) return;
    const now = Date.now();
    const off = serverMs ? now - serverMs : 0, behind = C.clockBehind(state, now);
    const wrong = Math.abs(off) > 10 * 60000 || behind > 0;
    el.classList.toggle('hidden', !wrong);
    if (!wrong) return;
    const real = serverMs ? new Date(serverMs).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' }) : '';
    el.innerHTML = `<p class="font-bold"><i class="fa-solid fa-clock"></i> La fecha u hora de este equipo está mal</p>
      <p class="mt-1">El equipo dice <strong>${esc(new Date(now).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' }))}</strong>${real ? `, pero la hora real es <strong>${esc(real)}</strong>` : ', que es antes del último cambio guardado'}:
      corríjala en los ajustes del equipo (fecha y hora automáticas) antes de seguir: con la hora mal, al sincronizar se pueden quedar datos viejos en lugar de los nuevos, y las fechas de las órdenes salen mal.</p>`;
  };

  F.renderAll = function () {
    const run = (name, fn, id) => { if (id && !window.inView(id)) return; try { fn(); } catch (e) { window.reportUIError ? window.reportUIError(name, e) : console.error(e); } };
    run('Caja', renderCash, 'cash-content'); run('Pacientes', renderPatients, 'patients-list'); run('Caducidad', renderExpiryAlerts);
    run('Médicos', renderDoctorReport, 'doctor-report'); run('Configuración', renderSettingsExtras); run('Reporte mensual', renderMonthly, 'monthly-report');
    run('Seguimiento', renderFollowUps); run('Calidad', F.renderQC); run('Normas', F.fillNomSettings); run('Duplicados', F.renderDuplicates);
    run('Predicciones', F.renderInsights, 'insights-report'); run('Demostración', F.demoHint); run('Tendencias', F.renderTrends, 'trends-report'); run('Respaldo', F.renderBackupBanner); run('Copias', renderSnapshots); run('Promociones', F.renderPromoSettings);
    run('Colonias', F.renderZones, 'zones-report'); run('Colonias', F.fillColonias, 'pos-catalog-grid'); run('Familia', F.familyHint, 'pos-catalog-grid');
    run('Gastos', F.renderExpenses, 'exp-root'); run('Hoy', F.renderToday); run('Precios', F.renderPriceCheck, 'price-check'); run('Logo', F.renderLogoPicker); run('Logo', F.applyLogo); run('Negocio', F.renderBiz);
  };
  F.clinicalBadge = function (o) {
    const L = F.clinicalLines(o); if (o.diagnosis) L.push(['Motivo', o.diagnosis]);
    return L.length ? `<p class="text-xs text-teal-800 bg-teal-50 border border-teal-100 rounded-lg px-2 py-1 mt-1 inline-block">${L.map(([k, v]) => `<strong>${esc(k)}:</strong> ${esc(v)}`).join(' · ')}</p>` : '';
  };

  F.init = function () {
    F.updateBMI(); F.visitInit();
    F.checkClock();
    F.checkUpdate(false);
    if (pinOn()) lock(); else armIdle();
    renderSettingsExtras();
    setTimeout(F.preloadPDF, 3000);
    if (meta.folderName) { F.folderSync(false); folderTimer = setInterval(() => F.folderSync(false), 3 * 60000); }
    setTimeout(F.takeSnapshot, 8000);
    renderNet(); checkNet(); F.geoReady();
  };
  F.isLocked = () => locked;
})();
