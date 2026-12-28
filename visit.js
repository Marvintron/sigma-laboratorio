/*
 * Zigma Laboratorios — a patient's visit, step by step (loaded after features.js; uses its globals and window.Features).
 *   1 Paciente → 2 Estudios → 3 Firma → 4 Cobro, consent signed on screen or on paper, draft kept if the page closes,
 *   and what to do next once the order is saved.
 */
(function () {
  'use strict';
  const F = window.Features, $ = id => document.getElementById(id);
  const money = v => formatMXN(Number(v) || 0), val = id => ($(id)?.value || '').trim();
  const STEPS = ['Paciente', 'Estudios', 'Firma', 'Cobro'];
  let appt = '', hiv = null, hivPaper = '';
  let cur = 1, signed = null, paper = false, noPromo = false, later = false, restored = '';
  const guided = () => !meta.posAll && !F.sheetOn();
  const form = () => $('pos-form');
  const dmy = iso => { const d = new Date(iso); return isNaN(d) ? '' : `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`; };
  const minor = age => String(age ?? '').trim() !== '' && Number(age) < 18;
  const MAIN = 'bg-brand-700 hover:bg-brand-800 text-white font-bold text-sm px-5 py-3 rounded-xl', SOFT = 'bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-sm px-4 py-3 rounded-xl';

  // ==================== STEPS ====================
  function draw() {
    const f = form(); if (!f) return; F.renderSheetBox(); F.dealRender();
    f.classList.toggle('guided', guided()); f.dataset.cur = cur;
    const typed = val('pos-name') || val('pos-phone') || state.posSelectedIds.length;
    $('visit-steps').innerHTML = `<div class="flex flex-wrap items-center gap-x-3 gap-y-2">
      ${guided() ? `<ol class="flex-1 min-w-[280px] grid grid-cols-4 gap-1.5">${STEPS.map((s, i) => { const n = i + 1, on = n === cur, done = n < cur; return `<li><button type="button" onclick="Features.visitGo(${n})" ${on ? 'aria-current="step"' : ''} class="w-full rounded-xl border px-1 py-2 text-xs sm:text-sm font-semibold ${on ? 'bg-brand-700 border-brand-700 text-white' : done ? 'bg-teal-50 border-teal-200 text-teal-900' : 'bg-white border-slate-200 text-slate-600'}">${done ? '<i class="fa-solid fa-check"></i>' : n} ${s}</button></li>`; }).join('')}</ol>` : '<p class="flex-1 text-sm text-slate-600">Todos los datos en una sola página.</p>'}
      <div class="flex gap-3 text-xs font-semibold text-brand-700"><button type="button" class="underline py-2" onclick="Features.visitMode()">${F.sheetOn() ? '' : guided() ? 'Ver todo junto' : 'Ir paso a paso'}</button>${F.sheetOn() ? '' : '<button type="button" class="underline py-2" onclick="Features.sheetStart()">Capturar hojas</button>'}${typed ? '<button type="button" class="underline py-2" onclick="Features.visitClear()">Vaciar</button>' : ''}</div></div>
      ${restored ? `<p class="mt-2 text-sm rounded-xl bg-teal-50 border border-teal-200 text-teal-900 px-3 py-2">Se recuperó lo que estaba capturando${restored === '?' ? '' : ` de <strong>${esc(restored)}</strong>`}. Siga donde se quedó, o toque Vaciar.</p>` : ''}`;
    const back = cur > 1 && guided(), next = guided() && cur < 4;
    $('visit-nav').innerHTML = guided() ? `${back ? `<button type="button" class="${SOFT}" onclick="Features.visitGo(${cur - 1})">Atrás</button>` : '<span></span>'}${next ? `<button type="button" class="${MAIN}" onclick="Features.visitGo(${cur + 1})">Siguiente: ${STEPS[cur]}</button>` : ''}` : '';
    $('visit-nav-phone').innerHTML = `${back ? `<button type="button" aria-label="Atrás" class="bg-slate-700 text-white font-bold text-sm w-11 h-11 rounded-xl" onclick="Features.visitGo(${cur - 1})"><i class="fa-solid fa-arrow-left"></i></button>` : ''}${next
      ? `<button type="button" class="bg-teal-500 hover:bg-teal-400 text-slate-950 font-bold text-sm px-4 h-11 rounded-xl" onclick="Features.visitGo(${cur + 1})">${STEPS[cur]} <i class="fa-solid fa-arrow-right"></i></button>`
      : '<button type="submit" form="pos-form" class="bg-teal-500 hover:bg-teal-400 text-slate-950 font-bold text-sm px-4 h-11 rounded-xl"><i class="fa-solid fa-check"></i> Registrar</button>'}`;
    F.updateConsentBox(); if (cur === 4) review();
  }
  const show = n => { cur = n; draw(); };
  function fault(step, msg, id) {
    if (cur !== step) show(step);
    showToast(msg, 'warning');
    const el = $(id); if (el) { el.scrollIntoView({ block: 'center' }); if (el.focus) el.focus({ preventScroll: true }); }
    return false;
  }
  /** True when the step is complete; otherwise says what is missing and takes her to it. `then` runs if "¿es la misma persona?" had to be asked. */
  function complete(step, then) {
    if (step === 1) {
      const issue = C.phoneProblem(val('pos-phone')), age = val('pos-age');
      if (issue) return fault(1, issue === 'falso' ? 'Ese teléfono no parece real. Si no tiene, use el de un familiar: cada quien conserva su historial.' : 'El teléfono debe tener 10 dígitos. Si no tiene, use el de un familiar.', 'pos-phone');
      if (!val('pos-name')) return fault(1, 'Falta el nombre completo del paciente.', 'pos-name');
      if (!/^\d{1,3}$/.test(age) || Number(age) > 120) return fault(1, 'Escriba la edad en años, de 0 a 120. Para un bebé de menos de un año, 0.', 'pos-age');
      if (!val('pos-sex')) return fault(1, 'Elija el sexo: los rangos de referencia dependen de él.', 'pos-sex');
      const odd = ['pos-weight', 'pos-height'].find(id => $(id) && !$(id).checkValidity());
      if (odd) { $('pos-clinical').open = true; return fault(1, odd === 'pos-weight' ? 'Revise el peso: de 1 a 300 kg.' : 'Revise la talla: en centímetros enteros, de 30 a 230.', odd); }
      if (then) F.personThen = then;
      return F.personReady({ patientName: C.tidyText(val('pos-name')), phone: C.phoneDigits(val('pos-phone')), age: Number(age), date: localDateStr() });
    }
    if (step === 2) {
      if (!state.posSelectedIds.length) return fault(2, 'Elija al menos un estudio.', 'pos-catalog-search');
      const wrong = state.posSelectedIds.map(id => state.catalog.find(t => t.id === id)).filter(t => t && C.sexMismatch(t, val('pos-sex')));
      if (wrong.length) return fault(2, `${wrong.map(t => t.name).join(', ')}: no corresponde al sexo registrado. Quite el estudio o corrija el sexo.`, 'pos-catalog-search');
      if (!$('pos-fasthours').checkValidity()) return fault(2, 'Revise las horas de ayuno: de 0 a 48.', 'pos-fasthours');
      return true;
    }
    return step === 3 ? F.consentReady() && hivReady() : true;
  }
  F.visitGo = function (n, force) {
    if (!force) for (let s = Math.min(cur, n); s < n; s++) if (!complete(s, () => F.visitGo(n))) return;
    show(n); if (!force) window.scrollTo(0, 0);
  };
  /** createOrder() calls this first. */
  F.visitCheck = () => F.sheetReady() && [1, 2, 3].every(s => complete(s, () => createOrder({ preventDefault() {} })));
  F.visitMode = function () { meta.posAll = !meta.posAll; kvSet('meta', meta); cur = 1; draw(); };
  F.visitReset = function () {
    signed = hiv = null; appt = hivPaper = ''; paper = noPromo = later = false; restored = ''; cur = 1; F.dealState({}); clearTimeout(draftTimer); kvSet('posDraft', null); F.renderPrep(); draw();
  };
  F.visitClear = function () {
    openConfirmModal('Vaciar', 'Se borra lo que lleva capturado de este paciente. Las órdenes ya registradas no cambian.', () => {
      F.visitWipe();
    });
  };

  // ==================== BEFORE THE SAMPLE ====================
  F.renderPrep = function () {
    const box = $('pos-prep'); if (!box) return;
    $('pos-picked').innerHTML = state.posSelectedIds.map(id => state.catalog.find(t => t.id === id)).filter(Boolean).map(t => `<button type="button" onclick="togglePOSTest('${esc(t.id)}')" aria-label="Quitar ${esc(t.name)}" class="inline-flex items-center gap-2 bg-teal-50 border border-teal-300 text-teal-950 rounded-lg px-3 py-2 text-xs font-semibold">${esc(t.name.replace(/\s*\(.*\)$/, ''))} <i class="fa-solid fa-xmark text-teal-700"></i></button>`).join('');
    const by = new Map();
    state.posSelectedIds.forEach(id => { const t = state.catalog.find(x => x.id === id), f = String((t && t.fasting) || '').trim(); if (f && !/^(no requiere|sin) ayuno/i.test(f)) by.set(f, (by.get(f) || []).concat(t.name.replace(/\s*\(.*\)$/, ''))); });
    box.classList.toggle('hidden', !by.size);
    $('pos-prep-list').innerHTML = [...by].map(([f, names]) => `<li><strong>${esc(f)}</strong>: ${esc(names.join(', '))}</li>`).join('');
    const need = Math.max(0, ...[...by.keys()].map(C.fastingHours)), has = val('pos-fasthours');
    $('pos-fast-wrap').classList.toggle('hidden', !need); $('pos-fast-wrap').classList.toggle('flex', !!need);
    $('pos-prep-warn').textContent = need && has !== '' && Number(has) < need ? `Lleva ${has} h y se piden ${need} h. Decida si toma la muestra hoy o la reagenda.` : '';
  };

  // ==================== HIV CONSENT (NOM-010-SSA-2023): asked for every HIV test, apart from the privacy notice ====================
  const wantsHiv = () => C.hasHiv({ tests: state.posSelectedIds }, state.catalog);
  const hivOk = () => !!hiv && C.baseKey({ patientName: hiv.name }) === C.baseKey({ patientName: who().patientName }) && !(minor(val('pos-age')) && !hiv.relation);
  const WAY = { persona: 'en persona', whatsapp: 'por WhatsApp' };
  function hivReady() {
    if (!wantsHiv() || hivOk() || hivPaper || (later && $('pos-homedraw')?.checked)) return true;
    return fault(3, 'Falta el consentimiento para la prueba de VIH.', 'pos-hiv-box');
  }
  function updateHivBox() {
    const box = $('pos-hiv-box'); if (!box) return; const on = wantsHiv(), home = !!$('pos-homedraw')?.checked && later;
    const sig = JSON.stringify([on, hivOk() && hiv.at, hivPaper, home, F.sheetOn()]); if (box.dataset.sig === sig) return; box.dataset.sig = sig;
    box.classList.toggle('hidden', !on); if (!on) { box.innerHTML = ''; return; }
    const head = '<h4 class="font-bold text-slate-900">Consentimiento para la prueba de VIH</h4>';
    if (hivOk()) { box.innerHTML = `${head}<p class="text-sm text-emerald-800 font-semibold"><i class="fa-solid fa-circle-check"></i> Firmó ${esc(hiv.signer)}. Resultado ${WAY[hiv.delivery]}.</p><button type="button" class="${SOFT}" onclick="Features.signHivForPOS()">Volver a firmar</button>`; return; }
    box.innerHTML = `${head}<p class="text-sm text-slate-600">Se firma cada vez que se hace esta prueba. Explíquele la prueba y resuelva sus dudas antes de que firme.</p>
      <button type="button" class="${MAIN} w-full sm:w-auto" onclick="Features.signHivForPOS()"><i class="fa-solid fa-signature mr-1"></i> Firmar en esta pantalla</button>
      ${home ? '<p class="text-sm text-slate-600">También puede firmarlo cuando vayan a la toma. La orden lo recordará.</p>' : ''}
      <details class="text-sm" ${hivPaper || F.sheetOn() ? 'open' : ''}><summary class="cursor-pointer font-semibold text-slate-700">Prefiere firmar en papel</summary><div class="pt-2 space-y-2">
        <button type="button" onclick="Features.hivPrintPOS()" class="text-xs font-semibold text-brand-700 border border-brand-700/30 bg-white px-3 py-2 rounded-lg"><i class="fa-solid fa-print"></i> Imprimir formato con sus datos</button>
        <label class="block text-sm font-semibold">¿Ya firmó el formato? ¿Cómo quiere su resultado?<select onchange="Features.hivWay(this.value)" class="mt-1 w-full px-3 py-2 rounded-xl border border-slate-300 bg-white"><option value="">Aún no firma</option>${Object.entries(WAY).map(([k, t]) => `<option value="${k}" ${hivPaper === k ? 'selected' : ''}>Firmó. Lo quiere ${t}</option>`).join('')}</select></label></div></details>`;
  }
  F.hivWay = v => { hivPaper = v; updateHivBox(); saveDraft(); };
  F.hivPrintPOS = () => F.hivPrint({ patientName: C.tidyText(val('pos-name')), age: val('pos-age'), date: localDateStr() });
  F.signHivForPOS = function () {
    if (!complete(1, () => F.signHivForPOS())) return;
    openSign({ name: C.tidyText(val('pos-name')), age: val('pos-age'), sex: val('pos-sex'), phone: C.phoneDigits(val('pos-phone')), tests: ['Prueba de VIH'] }, c => { hiv = c; hivPaper = ''; draw(); saveDraft(); showToast('Consentimiento de VIH guardado.'); }, true);
  };
  const setHiv = (id, c) => { const now = state.orders.find(x => x.id === id); if (!now) return; now.hiv = c; saveState(); renderAll(); if (state.selectedOrderId === id) renderResultsWorkspace(); showToast('Consentimiento de VIH guardado en la orden.'); };
  F.signHivForOrder = function (id) {
    const o = state.orders.find(x => x.id === id); if (!o) return;
    openSign({ name: o.patientName, age: o.age, sex: o.sex, phone: o.phone, tests: ['Prueba de VIH'] }, c => setHiv(id, c), true);
  };
  F.hivPaperForOrder = function (id) {
    F.modal('Firmó el consentimiento de VIH en papel', `<label class="block text-sm font-semibold">¿Cómo quiere recibir su resultado?<select id="hiv-way" class="mt-1 w-full px-3 py-2 rounded-xl border border-slate-300 bg-white"><option value="persona">En persona</option><option value="whatsapp">Por WhatsApp</option></select></label><p class="text-sm text-slate-600 mt-2">Guarde el papel con su expediente.</p>`,
      () => setHiv(id, { at: new Date().toISOString(), how: 'papel', by: meta.deviceCode, delivery: $('hiv-way').value }), 'Guardar');
  };
  F.hivBanner = function (o) {
    if (C.isCancelled(o) || !C.hasHiv(o, state.catalog)) return '';
    const id = esc(o.id), b = (fn, t, main) => `<button type="button" onclick="Features.${fn}('${id}')" class="${main ? 'bg-brand-700 text-white' : 'bg-white border border-slate-300 text-slate-800'} text-xs font-semibold px-3 py-2 rounded-lg">${t}</button>`;
    const no = o.hiv ? `<p class="mb-4 text-sm text-slate-700"><i class="fa-solid fa-lock text-slate-500"></i> Consentimiento de VIH firmado ${howText(o.hiv)} el ${dmy(o.hiv.at)}. Pidió su resultado <strong>${WAY[o.hiv.delivery] || 'en persona'}</strong>. ${b('hivView', 'Ver o imprimir')}</p>`
      : `<div class="mb-4 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950"><p class="mb-2"><strong>Falta el consentimiento de VIH.</strong> Se firma antes de tomar la muestra. Sin él, el resultado no se envía por WhatsApp.</p><div class="flex flex-wrap gap-2">${b('signHivForOrder', 'Firmar ahora', true)}${b('hivPaperForOrder', 'Firmó en papel')}</div></div>`;
    return no + (C.hivReactive(o, state.catalog) ? `<div class="mb-4 rounded-xl border-2 border-rose-500 bg-rose-50 p-3 text-sm text-rose-950"><p class="font-bold">VIH reactivo: todavía no es un diagnóstico</p><ul class="list-disc pl-5 mt-1 space-y-0.5"><li>Hace falta la prueba confirmatoria.</li><li>Entréguelo en privado, con orientación, y dígale dónde atenderse.</li><li>Un caso confirmado se notifica de inmediato a la autoridad sanitaria.</li></ul></div>` : '');
  };
  F.hivView = id => { const o = state.orders.find(x => x.id === id); if (o) F.hivPrint(o, o.hiv); };

  // ==================== CONSENT ====================
  const who = () => ({ patientName: C.tidyText(val('pos-name')), phone: C.phoneDigits(val('pos-phone')) || val('pos-phone'), pid: val('pos-pid') });
  const prior = () => (val('pos-name') ? C.consentFor(state.orders, C.patientKey(who())) : null);
  /** A signature only counts for the person it was made for: another name, or an adult who turns out to be a minor, signs again. */
  const signedOk = () => !!signed && C.baseKey({ patientName: signed.name }) === C.baseKey({ patientName: who().patientName }) && !(minor(val('pos-age')) && !signed.relation);
  const howText = c => c.how === 'pantalla' ? 'en pantalla' : c.how === 'papel' ? 'en papel' : '';
  F.updateConsentBox = function () {
    updateHivBox();
    const box = $('pos-consent-box'); if (!box) return;
    const p = prior(), home = !!$('pos-homedraw')?.checked, ok = signedOk(), sig = JSON.stringify([p && p.at, ok && signed.at, paper, noPromo, later, home, F.sheetOn()]);
    if (box.dataset.sig === sig) return; box.dataset.sig = sig;
    const head = '<h4 class="font-bold text-slate-900">Aviso de privacidad y consentimiento</h4>';
    const good = t => `<p class="text-sm text-emerald-800 font-semibold"><i class="fa-solid fa-circle-check"></i> ${t}</p>`;
    if (p) { box.innerHTML = head + good(`Ya firmó ${howText(p)} el ${dmy(p.at)}. No hace falta otra firma.`) + (p.promo === false ? '<p class="text-xs text-slate-600">Pidió no recibir recordatorios.</p>' : ''); return; }
    if (ok) { box.innerHTML = `${head}${good(`Firmó ${esc(signed.signer)}${signed.relation ? ` (${esc(signed.relation)})` : ''}.`)}<p class="text-xs text-slate-600">${signed.promo ? 'Acepta' : 'No acepta'} recordatorios por WhatsApp.</p><button type="button" class="${SOFT}" onclick="Features.signForPOS()">Volver a firmar</button>`; return; }
    const check = (on, name, title, sub) => `<label class="flex items-start gap-2 text-sm text-slate-800 cursor-pointer"><input type="checkbox" class="mt-1 w-4 h-4" ${on ? 'checked' : ''} onchange="Features.consentWay('${name}', this.checked)"><span>${title}${sub ? `<span class="block text-xs text-slate-600">${sub}</span>` : ''}</span></label>`;
    box.innerHTML = `${head}<p class="text-sm text-slate-600">Se pide una sola vez, la primera vez que viene. El paciente revisa sus datos, lee el aviso y firma con el dedo o el mouse.</p>
      <button type="button" class="${MAIN} w-full sm:w-auto" onclick="Features.signForPOS()"><i class="fa-solid fa-signature mr-1"></i> Firmar en esta pantalla</button>
      ${home ? check(later, 'later', '<strong>Firmará cuando vayamos a la toma</strong>', 'La orden queda marcada con "Falta la firma" hasta que firme.') : ''}
      <details class="text-sm" ${paper || F.sheetOn() ? 'open' : ''}><summary class="cursor-pointer font-semibold text-slate-700">Prefiere firmar en papel</summary><div class="pt-2 space-y-2">
        <button type="button" onclick="Features.consentForPOS()" class="text-xs font-semibold text-brand-700 border border-brand-700/30 bg-white px-3 py-2 rounded-lg"><i class="fa-solid fa-print"></i> Imprimir formato con sus datos</button>
        ${check(paper, 'paper', `<strong>${F.sheetOn() ? 'La hoja está firmada' : 'Ya firmó el formato impreso'}</strong>`, 'Guarde el papel con su expediente.')}${paper ? check(noPromo, 'noPromo', 'En el papel marcó que <strong>no</strong> quiere recordatorios', '') : ''}</div></details>`;
  };
  F.consentWay = function (k, on) { if (k === 'paper') { paper = on; if (on) later = false; else noPromo = false; } else if (k === 'later') { later = on; if (on) paper = false; } else noPromo = on; F.updateConsentBox(); saveDraft(); };
  F.consentForPOS = function () {
    F.consentPDF({ name: C.tidyText(val('pos-name')), phone: val('pos-phone'), age: val('pos-age'), date: dmy(new Date()), tests: testNames(state.posSelectedIds) });
  };
  F.consentReady = function () {
    if (prior() || signedOk() || paper || (later && $('pos-homedraw')?.checked)) return true;
    return fault(3, signed ? 'La firma era de otro nombre o edad. Hay que firmar de nuevo.' : 'Falta la firma del aviso de privacidad.', 'pos-consent-box');
  };
  /** Called while the order is being built: what she signed goes into the order. */
  F.takeConsent = function (order) {
    if (appt) order.apptId = appt;
    if (C.hasHiv(order, state.catalog)) { if (hivOk()) order.hiv = hiv; else if (hivPaper) order.hiv = { at: order.createdAt, how: 'papel', by: meta.deviceCode, delivery: hivPaper }; }
    if (prior()) return;
    if (signedOk()) order.consent = signed;
    else if (paper) order.consent = Object.assign({ at: order.createdAt, how: 'papel', by: meta.deviceCode }, noPromo ? { promo: false } : {});
    else if (later) order.consentPending = true;
  };
  F.signForPOS = function () {
    if (!complete(1, () => F.signForPOS())) return;
    openSign({ name: C.tidyText(val('pos-name')), age: val('pos-age'), sex: val('pos-sex'), phone: C.phoneDigits(val('pos-phone')), colonia: val('pos-colonia'), tests: testNames(state.posSelectedIds) },
      c => { signed = c; paper = later = noPromo = false; draw(); saveDraft(); showToast('Firma guardada.'); });
  };
  F.signForOrder = function (id) {
    const o = state.orders.find(x => x.id === id); if (!o) return;
    openSign({ name: o.patientName, age: o.age, sex: o.sex, phone: o.phone, colonia: o.colonia, tests: testNames(o.tests) }, c => {
      const now = state.orders.find(x => x.id === id); if (!now) return; // the list may have been replaced by a sync meanwhile
      now.consent = c; delete now.consentPending; saveState(); renderAll(); if (state.selectedOrderId === id) renderResultsWorkspace(); showToast('Firma guardada en la orden.');
    });
  };
  F.consentBanner = function (o) {
    if (C.isCancelled(o) || !(o.consentPending || o.status === 'Pendiente') || C.consentFor(state.orders, C.patientKey(o))) return '';
    return `<div class="mb-4 rounded-xl border border-amber-300 bg-amber-50 p-3 flex flex-wrap items-center justify-between gap-2 text-sm text-amber-950"><span><strong>Falta la firma</strong> del aviso de privacidad.</span><button type="button" onclick="Features.signForOrder('${esc(o.id)}')" class="bg-brand-700 text-white text-xs font-semibold px-3 py-2 rounded-lg">Firmar ahora</button></div>`;
  };
  // In the patient's file: when it was signed, see the signed document, and change reminders if the patient asks.
  F.consentLine = function (p) {
    const c = C.consentFor(state.orders, p.key), k = esc(p.key);
    return c ? `<p class="text-xs text-slate-600 mt-1"><i class="fa-solid fa-signature"></i> Consentimiento firmado ${howText(c)} el ${dmy(c.at)}${c.sig ? ` · <button type="button" class="underline" onclick="Features.viewConsent('${k}')">Ver</button>` : ''} · Recordatorios: ${c.promo === false ? 'no quiere' : 'sí'} <button type="button" class="underline" onclick="Features.toggleReminders('${k}')">cambiar</button></p>`
      : `<p class="text-xs text-amber-800 mt-1"><i class="fa-solid fa-signature"></i> Sin consentimiento firmado · <button type="button" class="underline font-semibold" onclick="Features.signForOrder('${esc(p.visits[0].id)}')">Firmar ahora</button></p>`;
  };
  const patient = key => C.groupPatients(state.orders).find(x => x.key === key);
  F.viewConsent = function (key) {
    const p = patient(key), c = C.consentFor(state.orders, key); if (!p || !c) return;
    const o = p.visits.find(v => v.consent === c) || p.visits[0];
    F.consentPDF({ name: c.name || o.patientName, phone: o.phone, age: o.age, date: dmy(c.at), tests: testNames(o.tests), consent: c });
  };
  F.toggleReminders = function (key) {
    const c = C.consentFor(state.orders, key), p = patient(key); if (!c || !p) return;
    const o = p.visits.find(v => v.consent === c), no = c.promo === false;
    openConfirmModal('Recordatorios por WhatsApp', no ? '¿El paciente pidió volver a recibir recordatorios?' : '¿El paciente pidió ya no recibir recordatorios? Dejará de aparecer en la lista de Recordatorios.', () => {
      o.consent = Object.assign({}, c, { promo: no, promoChanged: new Date().toISOString() }); saveState(); renderAll(); F.showPatient(key, true); showToast('Cambio guardado.');
    }, 'Sí, cambiar');
  };

  // ==================== SIGNING SHEET (the patient looks at this screen) ====================
  function openSign(who, done, forHiv) {
    const S = F.S(), notice = forHiv ? F.hivText(S) : F.privacyText(S);
    if (['labName', 'address', 'phone', 'qcName'].some(k => !String(S[k] || '').trim())) { showToast('Complete primero en Configuración el nombre, domicilio, teléfono y responsable sanitario del laboratorio.', 'warning'); return; }
    const kid = minor(who.age), box = document.createElement('div'); let strokes = [], line = null;
    box.id = 'sign-sheet'; box.className = 'fixed inset-0 z-[90] bg-slate-50 overflow-y-auto overscroll-contain no-print'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-labelledby', 'sg-title');
    const row = (k, v) => v ? `<div class="flex justify-between gap-4 py-1.5 border-b border-slate-100"><dt class="text-slate-600">${k}</dt><dd class="font-semibold text-right">${esc(v)}</dd></div>` : '';
    const card = 'bg-white rounded-2xl border border-slate-200 p-4 sm:p-5', inp = 'mt-1 w-full px-3 py-2.5 rounded-xl border border-slate-300 text-base bg-white';
    box.innerHTML = `<div class="max-w-2xl mx-auto p-4 space-y-4 text-slate-900">
      <div class="flex justify-between items-start gap-3"><div><p class="text-sm font-semibold text-brand-700">${esc(S.labName)}</p><h2 id="sg-title" tabindex="-1" class="text-2xl font-extrabold outline-none">Revise sus datos y firme</h2></div><button type="button" id="sg-close" class="${SOFT}">Cancelar</button></div>
      <section class="${card}"><h3 class="font-bold mb-1">1. ¿Están bien sus datos?</h3><dl class="text-base">${row('Nombre', who.name)}${row('Edad', C.ageText(who.age))}${row('Sexo', who.sex)}${row('WhatsApp', who.phone)}${row('Colonia', who.colonia)}${row('Estudios', (who.tests || []).join(', '))}</dl><p class="text-sm text-slate-600 mt-2">Si algo está mal, toque Cancelar y avise.</p></section>
      <section class="${card}"><h3 class="font-bold mb-2">2. ${forHiv ? 'Sobre la prueba de VIH' : 'Aviso de privacidad'}</h3><div tabindex="0" class="max-h-64 overflow-y-auto rounded-xl bg-slate-50 border border-slate-200 p-3 text-sm leading-relaxed space-y-2">${notice.split('\n').filter(t => t.trim()).map(t => `<p>${esc(t)}</p>`).join('')}</div></section>
      <fieldset class="${card}"><legend class="sr-only">Recordatorios</legend><p class="font-bold mb-2">3. ${forHiv ? '¿Cómo quiere recibir su resultado?' : '¿Acepta recibir recordatorios y promociones por WhatsApp?'}</p><p class="text-sm text-slate-600 mb-2">${forHiv ? 'Si otras personas usan su teléfono, le conviene recibirlo en persona.' : 'Puede decir que no. Sus resultados le llegan igual.'}</p><div class="flex gap-3">${(forHiv ? [['persona', 'En persona'], ['whatsapp', 'Por WhatsApp']] : [['1', 'Sí'], ['0', 'No']]).map(([v, t]) => `<label class="flex-1 flex items-center justify-center gap-2 border border-slate-300 rounded-xl py-3 text-base font-semibold cursor-pointer"><input type="radio" name="sg-promo" value="${v}" class="w-5 h-5"> ${t}</label>`).join('')}</div></fieldset>
      <section class="${card} space-y-3"><h3 class="font-bold">4. Firma</h3>
        ${kid ? '<p class="text-sm">Es menor de edad: firma su mamá, papá o tutor.</p>' : '<label class="flex items-center gap-2 text-sm"><input type="checkbox" id="sg-other" class="w-5 h-5"> Firma otra persona porque el paciente no puede firmar</label>'}
        <div id="sg-tutor" class="${kid ? '' : 'hidden'} grid sm:grid-cols-2 gap-3"><label class="text-sm font-semibold">Nombre de quien firma<input id="sg-name" type="text" autocomplete="off" class="${inp}"></label><label class="text-sm font-semibold">Parentesco<input id="sg-rel" type="text" list="sg-rels" autocomplete="off" placeholder="Mamá, papá, tutor…" class="${inp}"><datalist id="sg-rels"><option>Mamá</option><option>Papá</option><option>Tutor legal</option><option>Hija o hijo</option><option>Esposa o esposo</option></datalist></label></div>
        <p class="text-sm">${forHiv ? 'Me explicaron la prueba, pude hacer preguntas y acepto de forma libre que me la hagan.' : `Leí el aviso de privacidad y doy mi consentimiento expreso para que ${esc(S.labName)} use mis datos personales, incluidos los de salud, para las finalidades necesarias.`}</p>
        <div class="relative max-w-lg mx-auto"><canvas id="sg-pad" aria-label="Espacio para firmar con el dedo o el mouse" class="block w-full bg-white rounded-xl border-2 border-dashed border-slate-400" style="aspect-ratio:2/1;touch-action:none;cursor:crosshair"></canvas><p id="sg-hint" class="absolute inset-0 flex items-center justify-center text-slate-500 pointer-events-none">Firme aquí</p></div>
        <div class="flex justify-between items-center gap-3"><button type="button" id="sg-erase" class="${SOFT}">Borrar firma</button><button type="button" id="sg-ok" class="${MAIN}">Acepto y firmo</button></div>
        <p id="sg-msg" role="alert" class="text-sm font-semibold text-rose-700 empty:hidden"></p></section></div>`;
    document.body.appendChild(box); const before = document.activeElement, q = s => box.querySelector(s); document.body.style.overflow = 'hidden';
    const pad = q('#sg-pad'), g = pad.getContext('2d');
    // Points are kept on a 1000 × 500 pad, so turning the phone or resizing only redraws them.
    const redraw = () => { const w = pad.clientWidth, h = pad.clientHeight, r = window.devicePixelRatio || 1; if (!w) return; pad.width = w * r; pad.height = h * r; g.scale(w * r / 1000, w * r / 1000); g.lineWidth = 2200 / w > 9 ? 9 : 2200 / w; g.lineCap = g.lineJoin = 'round'; g.strokeStyle = '#141e5a';
      strokes.forEach(s => { g.beginPath(); g.moveTo(s[0], s[1]); for (let i = 2; i < s.length; i += 2) g.lineTo(s[i], s[i + 1]); g.stroke(); }); q('#sg-hint').classList.toggle('hidden', !!strokes.length); };
    const at = e => { const r = pad.getBoundingClientRect(), k = 1000 / r.width; return [Math.round(Math.min(1000, Math.max(0, (e.clientX - r.left) * k))), Math.round(Math.min(500, Math.max(0, (e.clientY - r.top) * k)))]; };
    pad.onpointerdown = e => { if (line) return; e.preventDefault(); try { pad.setPointerCapture(e.pointerId); } catch (x) { /* pointer already gone */ } line = { id: e.pointerId, s: at(e) }; strokes.push(line.s); redraw(); };
    pad.onpointermove = e => { if (!line || e.pointerId !== line.id) return; (e.getCoalescedEvents && e.getCoalescedEvents().length ? e.getCoalescedEvents() : [e]).forEach(x => line.s.push(...at(x))); redraw(); };
    pad.onpointerup = pad.onpointercancel = e => { if (line && e.pointerId === line.id) line = null; };
    const close = () => { window.removeEventListener('resize', redraw); document.removeEventListener('keydown', key); document.body.style.overflow = ''; box.remove(); if (before && before.focus && document.contains(before)) before.focus(); };
    const key = e => { if (F.isLocked()) return; if (e.key === 'Escape') close(); };
    window.addEventListener('resize', redraw); document.addEventListener('keydown', key);
    q('#sg-close').onclick = close; q('#sg-erase').onclick = () => { strokes = []; line = null; redraw(); };
    if (q('#sg-other')) q('#sg-other').onchange = e => q('#sg-tutor').classList.toggle('hidden', !e.target.checked);
    q('#sg-ok').onclick = () => {
      const promo = q('[name=sg-promo]:checked'), other = kid || q('#sg-other').checked, name = C.tidyText(q('#sg-name').value), rel = q('#sg-rel').value.trim();
      const say = (t, el) => { q('#sg-msg').textContent = t; if (el) { el.scrollIntoView({ block: 'center' }); el.focus(); } };
      if (!promo) return say('Falta responder la pregunta 3.', q('[name=sg-promo]'));
      if (other && (!name || !rel)) return say('Escriba el nombre y el parentesco de quien firma.', name ? q('#sg-rel') : q('#sg-name'));
      if (!C.signatureOk(strokes)) return say('Falta la firma. Dibújela en el recuadro.');
      close(); // the exact notice shown is kept with the signature, in case the text changes later
      done(Object.assign({ at: new Date().toISOString(), how: 'pantalla', by: meta.deviceCode, name: who.name, signer: other ? name : who.name, notice, sig: strokes.map(C.thinStroke) }, forHiv ? { delivery: promo.value } : { promo: promo.value === '1' }, other ? { relation: rel } : {}));
    };
    redraw(); q('#sg-title').focus();
  }

  // ==================== REVIEW AND AFTER SAVING ====================
  const testNames = ids => (ids || []).map(id => (state.catalog.find(t => t.id === id) || {}).name).filter(Boolean);
  function review() {
    const el = $('pos-review'); if (!el) return;
    const line = (n, title, text) => `<div class="flex justify-between gap-3 py-3 border-b border-slate-100"><div><p class="text-xs text-slate-500">${title}</p><p class="text-sm text-slate-900">${text}</p></div><button type="button" class="text-xs font-semibold text-brand-700 underline self-start py-1" onclick="Features.visitGo(${n})">Cambiar</button></div>`;
    const p = prior(), fast = val('pos-fasthours');
    el.innerHTML = `<h3 class="font-bold text-slate-900 text-lg">Revise antes de registrar</h3>
      ${line(1, 'Paciente', `<strong>${esc(C.tidyText(val('pos-name')))}</strong>, ${esc(C.ageText(val('pos-age')))}, ${esc(val('pos-sex'))}<br>WhatsApp ${esc(val('pos-phone'))}${val('pos-colonia') ? `, Col. ${esc(val('pos-colonia'))}` : ''}`)}
      ${line(2, 'Estudios', esc(testNames(state.posSelectedIds).join(', ')) + ($('pos-homedraw').checked ? `<br><strong>A domicilio:</strong> ${esc(val('pos-address') || 'falta la dirección')}` : '') + (fast !== '' ? `<br>Ayuno: ${esc(fast)} h` : ''))}
      ${line(3, 'Firma', (p ? 'Ya había firmado' : signedOk() ? `Firmó ${esc(signed.signer)}` : paper ? 'Firmó en papel' : 'Firmará en la toma a domicilio') + (wantsHiv() ? `<br>VIH: ${hivOk() || hivPaper ? 'consentimiento firmado' : 'firmará en la toma'}` : ''))}`;
  }
  F.receipt = function (id) {
    const o = state.orders.find(x => x.id === id); if (!o) return;
    const owe = F.balance(o), n = (o.tests || []).length, S = state.settings; // study names are left out: the phone may be a relative's
    F.waOpen(o.phone, `Hola *${o.patientName}*, gracias por venir a *${S.labName}*.\nFolio: *${o.id}*\nEstudios: ${n}\n${o.billTo ? '' : `Total: ${money(o.total)}\nPagado: ${money(o.total - owe)}${owe > 0 ? `\nPendiente: ${money(owe)}` : ''}\n`}Le avisamos por este medio cuando estén sus resultados.`, o.patientName);
  };
  F.visitDone = function (id) {
    const o = state.orders.find(x => x.id === id); if (!o) return;
    F.apptDone(o);
    if (o.sheet && F.sheetOn()) { F.nextSheet(o); return; }
    const owe = F.balance(o), b = 'w-full text-left border border-slate-200 hover:bg-slate-50 rounded-xl px-4 py-3 text-sm font-semibold text-slate-900';
    const m = F.modal(`Orden registrada: ${o.patientName}`, `<p class="text-sm"><span class="font-mono font-bold text-brand-700">${esc(o.id)}</span> · ${owe > 0 ? `<strong class="text-rose-700">Debe ${money(owe)}</strong>` : o.billTo ? `Se carga a ${esc(F.payerName(o))}` : 'Pagada'}</p>
      <p class="text-sm font-bold mt-3 mb-1">${o.homeDraw ? 'Lleve a la toma' : 'Prepare'}</p><ul class="text-sm text-slate-700 space-y-1 mb-3">${F.labelGroups(o).map(g => `<li><strong>${esc(g.tube)}</strong>: ${esc(g.tests.join(', '))}</li>`).join('')}</ul>
      <div class="space-y-2"><button type="button" class="${b}" onclick="Features.printLabels('${esc(id)}')"><i class="fa-solid fa-barcode w-6"></i> Imprimir etiquetas</button>
      <button type="button" class="${b}" onclick="Features.receipt('${esc(id)}')"><i class="fa-brands fa-whatsapp w-6"></i> Enviar comprobante por WhatsApp</button>${o.companyId && !F.sheetOn() ? `<button type="button" class="${b}" onclick="document.getElementById('fm-cancel').click(); Features.companyOrder('${esc(o.companyId)}')"><i class="fa-solid fa-building w-6"></i> Otro paciente de la misma empresa</button>` : ''}</div>`, () => { switchTab('orders'); }, 'Siguiente paciente');
    m.querySelector('#fm-cancel').textContent = 'Ver la orden';
  };

  // ==================== DRAFT: phones close pages in the background ====================
  const FIELDS = ['pos-phone', 'pos-colonia', 'pos-pid', 'pos-name', 'pos-age', 'pos-sex', 'pos-referral', 'pos-cp', 'pos-weight', 'pos-height', 'pos-blood', 'pos-fasthours', 'pos-meds', 'pos-diagnosis', 'pos-address', 'pos-fasting', 'pos-paid', 'pos-paymethod'];
  let draftTimer = null;
  function saveDraft() {
    clearTimeout(draftTimer);
    draftTimer = setTimeout(() => {
      if (!val('pos-name') && !val('pos-phone') && !state.posSelectedIds.length) { kvSet('posDraft', null); return; }
      kvSet('posDraft', snapshot());
    }, 400);
  }
  const snapshot = () => ({ at: Date.now(), cur, v: Object.fromEntries(FIELDS.map(id => [id, $(id).value])), decided: $('pos-pid').dataset.decided || '', home: $('pos-homedraw').checked, preg: $('pos-pregnant').checked, promo: $('pos-promo').value, fam: F.famState(), deal: F.dealState(), tests: state.posSelectedIds.slice(), signed, paper, noPromo, later, hiv, hivPaper, appt });
  F.saveDraft = saveDraft;
  async function restoreDraft() {
    const d = await kvGet('posDraft'); if (!d) return;
    if (Date.now() - d.at > 12 * 3600000) { kvSet('posDraft', null); return; } // a visit from yesterday is over: don't keep that person's data around
    if (val('pos-name') || val('pos-phone') || state.posSelectedIds.length) return; // already typing
    fill(d);
    restored = C.tidyText(d.v['pos-name'] || '') || '?'; cur = d.cur || 1; draw();
    showToast(`Tiene una orden a medias${restored === '?' ? '' : ' de ' + restored}. Está en "Nueva orden".`);
  }
  function fill(d) {
    FIELDS.forEach(id => { if ($(id) && d.v[id] != null) $(id).value = d.v[id]; });
    if (d.decided) $('pos-pid').dataset.decided = d.decided;
    $('pos-homedraw').checked = !!d.home; $('pos-homedraw-fields').classList.toggle('hidden', !d.home); $('pos-pregnant').checked = !!d.preg;
    state.posSelectedIds = (d.tests || []).filter(id => state.catalog.some(t => t.id === id));
    ({ signed = null, paper = false, noPromo = false, later = false, hiv = null, hivPaper = '', appt = '' } = d);
    F.dealState(d.deal || {}); if (d.fam) F.famState(d.fam); F.familyHint(); F.updateBMI();
    renderPOSCatalog(); if (d.promo && $('pos-promo')) { $('pos-promo').value = d.promo; updatePOSTotal(); }
  }
  /** Agenda: what is typed now, and putting an appointment's data back in the form. */
  F.visitSnapshot = function () { const d = snapshot(); ['pos-paid', 'pos-paymethod', 'pos-fasthours'].forEach(k => delete d.v[k]); d.cur = 1; return d; };
  F.visitBusy = () => !!(val('pos-name') || val('pos-phone') || state.posSelectedIds.length);
  F.visitStepOk = (n, then) => complete(n, then);
  F.visitWipe = function () {
    state.posSelectedIds = []; form().reset(); F.resetPerson(); F.resetFamily(); F.resetClinical(); $('pos-returning').innerHTML = '';
    $('pos-homedraw-fields').classList.add('hidden'); F.visitReset(); renderPOSCatalog();
  };
  F.visitLoad = function (d, id) { F.visitWipe(); fill(Object.assign({ v: {}, tests: [] }, d)); appt = id || ''; cur = 1; draw(); F.returningHint(); saveDraft(); };
  F.visitRedraw = () => draw();
  F.visitInit = function () {
    const f = form(); if (!f) return;
    ['pos-phone', 'pos-name'].forEach(id => $(id).addEventListener('input', F.resetPerson));
    f.addEventListener('input', () => { F.updateConsentBox(); saveDraft(); }); f.addEventListener('change', () => { F.updateConsentBox(); saveDraft(); });
    f.addEventListener('click', e => { if (e.target.closest('button')) setTimeout(saveDraft, 0); });
    // Enter moves on instead of trying to save the whole order; in the study search it picks the first match.
    f.addEventListener('keydown', e => {
      if (e.key !== 'Enter' || e.target.tagName !== 'INPUT' || e.isComposing) return;
      if (e.target.id === 'pos-catalog-search') { e.preventDefault(); const first = e.target.value.trim() && $('pos-catalog-grid').querySelector('button'); if (first) { first.click(); e.target.value = ''; renderPOSCatalog(); saveDraft(); } return; }
      if (guided() && cur < 4) { e.preventDefault(); e.target.blur(); F.visitGo(cur + 1); }
    });
    draw(); F.sheetLoad().catch(() => {}).then(restoreDraft).catch(() => {});
  };
})();
