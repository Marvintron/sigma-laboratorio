/*
 * Zigma Laboratorios — the front desk on a busy day (loaded after visit.js; uses its globals and window.Features).
 *   Citas y espera, printed order sheets and capturing them afterwards, internal delivery targets,
 *   repeated or sent-out samples, who picked up the results, HIV consent text, and unanswered questions.
 */
(function () {
  'use strict';
  const F = window.Features, $ = id => document.getElementById(id), today = () => localDateStr();
  const val = id => ($(id)?.value || '').trim(), cat = () => state.catalog, S = () => F.S();
  const DAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'], MON = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const dayText = d => { const x = new Date(d + 'T12:00:00'); return isNaN(x) ? '' : `${DAYS[x.getDay()]} ${x.getDate()} de ${MON[x.getMonth()]}`; };
  const names = ids => (ids || []).map(id => (cat().find(t => t.id === id) || {}).name).filter(Boolean).map(n => n.replace(/\s*\(.*\)$/, ''));
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many || one + 's'}`;
  const MAIN = 'bg-brand-700 hover:bg-brand-800 text-white font-semibold text-sm px-4 py-2.5 rounded-xl', SOFT = 'bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 font-semibold text-sm px-4 py-2.5 rounded-xl';
  const INP = 'mt-1 w-full px-3 py-2.5 rounded-xl border border-slate-300 text-base sm:text-sm bg-white outline-none focus:ring-2 focus:ring-brand-600';
  const field = (label, html) => `<label class="block text-sm font-semibold text-slate-800">${label}${html}</label>`;
  const appts = () => state.appointments = state.appointments || [];
  const appt = id => appts().find(a => a.id === id), order = id => state.orders.find(o => o.id === id);
  const done = msg => { saveState(); renderAll(); if (msg) showToast(msg); };
  const redrawOrder = id => { if (state.selectedOrderId === id) renderResultsWorkspace(); };

  // ==================== CITAS Y ESPERA ====================
  const need = a => Math.max(0, ...(a.tests || []).map(id => C.fastingHours((cat().find(t => t.id === id) || {}).fasting || '')));
  const others = a => [...new Set((a.tests || []).map(id => cat().find(t => t.id === id)).map(t => String((t && t.fasting) || '').replace(/^(no requiere |sin )?ayuno( \d+( a \d+)? hrs)?( estricto)?[;,.]?\s*/i, '')).filter(x => x && !/consentimiento/i.test(x)))];
  F.kit = { plural, names, need, others, dayText, field, INP, MAIN, SOFT, done }; // shared with biz.js
  const toRemind = () => C.toRemind(appts(), today(), C.closedDays(S()));
  const waited = a => { const m = Math.max(0, Math.round((Date.now() - Date.parse(a.arrivedAt)) / 60000)); return isNaN(m) ? '' : m < 60 ? `${m} min esperando` : `${Math.floor(m / 60)} h ${m % 60} min esperando`; };

  function row(a, kind) {
    const id = esc(a.id), b = (fn, t, main) => `<button type="button" onclick="Features.${fn}('${id}')" class="${main ? MAIN : SOFT} !px-3 !py-2 !text-xs">${t}</button>`, h = need(a), extra = others(a);
    const when = kind === 'wait' ? waited(a) : kind === 'today' ? a.time || 'Sin hora' : `${dayText(a.date)}${a.time ? `, ${a.time}` : ''}`;
    return `<li class="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"><div class="min-w-0"><p class="font-semibold text-slate-900 break-words">${a.prio ? '<span class="text-xs font-bold text-rose-700">Primero</span> ' : ''}${esc(a.name)}</p>
      <p class="text-xs text-slate-600">${esc(when)}${a.phone ? ` · ${esc(a.phone)}` : ''}${a.tests && a.tests.length ? ` · ${esc(names(a.tests).join(', '))}` : ''}</p>
      ${h || extra.length || a.note ? `<p class="text-xs text-slate-600">${esc([h ? `Ayuno ${h} h` : '', ...extra, a.note].filter(Boolean).join(' · '))}</p>` : ''}</div>
      <div class="flex flex-wrap gap-2 shrink-0">${kind === 'wait' ? b('attend', 'Atender', true) + b('apptGone', 'Se fue')
        : kind === 'today' ? b('attend', 'Atender', true) + b('apptArrived', 'Ya llegó') + b('apptEdit', 'Cambiar')
        : kind === 'remind' ? b('apptRemind', '<i class="fa-brands fa-whatsapp"></i> Recordar', true) + b('apptReminded', 'Ya le avisé') + b('apptEdit', 'Cambiar')
        : kind === 'missed' ? b('apptEdit', 'Dar otra fecha', true) + b('apptGone', 'No vino')
        : b('apptEdit', 'Cambiar') + (a.phone ? b('apptRemind', '<i class="fa-brands fa-whatsapp"></i> Confirmar') : '')}</div></li>`;
  }
  const block = (title, sub, list, kind, empty) => !list.length && !empty ? '' : `<section class="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 sm:p-5"><h3 class="font-bold text-slate-900">${title}</h3>${sub ? `<p class="text-xs text-slate-600">${sub}</p>` : ''}
    ${list.length ? `<ul class="divide-y divide-slate-100">${list.map(a => row(a, kind)).join('')}</ul>` : `<p class="text-sm text-slate-500 py-3">${empty}</p>`}</section>`;
  F.renderDesk = function () {
    const g = C.agenda(appts(), today()), n = g.waiting.length + g.appts.length, badge = $('badge-agenda');
    if (badge) { badge.textContent = n; badge.classList.toggle('hidden', !n); }
    renderTargetCard();
    const el = $('desk-root'); if (!el || $('tab-agenda').classList.contains('hidden')) return;
    const from = C.plusDays(today(), -30), past = appts().filter(a => a.date >= from && a.date <= today() && !a.walkin && (a.status === 'atendida' || a.status === 'novino')), no = past.filter(a => a.status === 'novino').length;
    const miss = lostSheets(), rem = toRemind();
    el.innerHTML = `<div class="grid grid-cols-2 lg:flex gap-2"><button type="button" class="${MAIN}" onclick="Features.waitAdd()"><i class="fa-solid fa-user-plus mr-1"></i> Anotar en espera</button><button type="button" class="${SOFT}" onclick="Features.apptNew()"><i class="fa-solid fa-calendar-plus mr-1"></i> Nueva cita</button>
        <button type="button" class="${SOFT}" onclick="Features.sheetPrint()"><i class="fa-solid fa-print mr-1"></i> Imprimir hojas</button><button type="button" class="${SOFT}" onclick="Features.sheetStart()"><i class="fa-solid fa-keyboard mr-1"></i> Capturar hojas</button></div>
      ${F.calendarHTML()}
      ${miss.length ? `<section class="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950"><p class="font-bold">${plural(miss.length, 'hoja')} sin capturar</p><p class="text-xs mb-2">Hay números más altos ya capturados. Búsquelas, o marque las que no se usaron.</p><div class="flex flex-wrap gap-2">${miss.slice(0, 12).map(x => `<span class="inline-flex items-center gap-2 bg-white border border-amber-300 rounded-lg pl-3 pr-1 py-1 font-mono text-xs">${esc(x)}<button type="button" class="font-sans underline px-2 py-1" onclick="Features.sheetUnused('${esc(x)}')">no se usó</button></span>`).join('')}</div></section>` : ''}
      ${C.repeatedSheets(state.orders).slice(0, 5).map(g => `<section class="rounded-2xl border border-rose-300 bg-rose-50 p-4 text-sm text-rose-950"><p class="font-bold">La hoja ${esc(g[0].sheet)} está en ${g.length} órdenes</p><p class="text-xs mb-2">Si es la misma persona, cancele la orden que sobra. Si son dos pacientes, dé número nuevo a uno y corrija su hoja y sus tubos.</p><ul class="space-y-2">${g.map((o, i) => `<li class="flex flex-wrap items-center gap-2"><span>${esc(o.patientName)}, ${esc(o.id)}</span>${i ? `<button type="button" class="${SOFT} !px-3 !py-1.5 !text-xs" onclick="Features.sheetSplit('${esc(o.id)}')">Dar número nuevo</button>` : ''}</li>`).join('')}</ul></section>`).join('')}
      ${block('Recordar hoy', 'Citas del siguiente día que abre. El mensaje dice desde qué hora no comer y no menciona los estudios.', rem, 'remind')}
      ${block('En espera', '', g.waiting, 'wait', 'Nadie en espera.')}
      ${block(`Citas de hoy, ${dayText(today())}`, '', g.appts, 'today', 'Ninguna cita por atender.')}
      ${block('Quedaron pendientes', 'De días anteriores.', g.missed.filter(a => !(a.forOrder && (order(a.forOrder) || {}).status === 'Completado')), 'missed')}
      ${block('Próximas citas', '', g.next.filter(a => !rem.includes(a)), 'next')}
      ${past.length ? `<p class="text-xs text-slate-600 px-1">Últimos 30 días: ${plural(past.length, 'cita')}, ${plural(no, 'no vino', 'no vinieron')}.</p>` : ''}`;
  };
  /** One line on the home screen, only when there is something to do. */
  F.deskStrip = function () {
    const g = C.agenda(appts(), today()), r = toRemind().length, parts = [g.waiting.length && `${g.waiting.length} en espera`, g.appts.length && plural(g.appts.length, 'cita') + ' hoy', r && plural(r, 'recordatorio') + ' por enviar', F.calLine()].filter(Boolean);
    return parts.length ? `<button type="button" onclick="switchTab('agenda')" class="w-full text-left text-sm rounded-xl bg-teal-50 border border-teal-200 text-teal-950 px-3 py-2"><i class="fa-solid fa-calendar-day"></i> ${parts.join(' · ')} · <span class="underline font-semibold">ver</span></button>` : '';
  };

  F.waitAdd = function () {
    F.modal('Anotar en espera', `<div class="space-y-3">${field('Nombre', `<input id="ap-name" type="text" autocomplete="off" class="${INP}">`)}${field('WhatsApp (opcional)', `<input id="ap-phone" type="tel" inputmode="numeric" autocomplete="off" class="${INP}">`)}
      <label class="flex items-start gap-2 text-sm"><input id="ap-prio" type="checkbox" class="w-5 h-5 mt-0.5"><span>Pasa primero<span class="block text-xs text-slate-600">Embarazo, adulto mayor, niño pequeño o diabetes en ayuno.</span></span></label></div>`, () => {
      const name = C.tidyText(val('ap-name')); if (!name) { showToast('Escriba el nombre.', 'warning'); return false; }
      const now = new Date().toISOString();
      appts().push(Object.assign({ id: C.randomId('cit'), name, phone: C.phoneDigits(val('ap-phone')), tests: [], date: today(), time: '', status: 'espera', walkin: true, arrivedAt: now, createdAt: now }, $('ap-prio').checked ? { prio: true } : {}));
      done(`${name} quedó en espera.`);
    }, 'Anotar');
    $('ap-name').focus();
  };
  function apptForm(title, a, onSave) {
    const picked = new Set(a.tests || []); let sure = ''; // a full hour is allowed, but only after she says so
    const slot = () => ({ id: a.id, date: val('ap-date'), time: val('ap-time'), mins: Number(val('ap-mins')), home: $('ap-home').checked, keep: !!a.id && val('ap-date') === a.date && val('ap-time') === a.time });
    F.modal(title, `<div class="space-y-3">${field('Nombre', `<input id="ap-name" type="text" autocomplete="off" value="${esc(a.name || '')}" class="${INP}">`)}${field('WhatsApp', `<input id="ap-phone" type="tel" inputmode="numeric" autocomplete="off" value="${esc(a.phone || '')}" class="${INP}">`)}
      <label class="flex items-center gap-2 text-sm font-semibold"><input id="ap-home" type="checkbox" class="w-4 h-4" ${a.home ? 'checked' : ''}> Es toma a domicilio</label><div id="ap-where" class="${a.home ? '' : 'hidden'}">${field('Dirección', `<input id="ap-address" type="text" autocomplete="off" value="${esc(a.address || '')}" class="${INP}">`)}</div>
      <div class="grid grid-cols-2 sm:grid-cols-3 gap-3">${field('Día', `<input id="ap-date" type="date" min="${today()}" value="${esc(a.date || C.addWorkdays(today(), 1, C.closedDays(S())))}" class="${INP}">`)}${field('Hora', `<input id="ap-time" type="time" step="300" value="${esc(a.time || '')}" class="${INP}">`)}${field('Duración', `<select id="ap-mins" class="${INP}">${F.minsOptions(C.apptMins(a, C.agendaRules(S())))}</select>`)}</div><div id="ap-free"></div>
      <details ${picked.size ? '' : 'open'}><summary class="cursor-pointer text-sm font-semibold text-slate-800">Estudios <span id="ap-count" class="font-normal text-slate-600"></span></summary><input id="ap-find" type="search" placeholder="Buscar estudio" aria-label="Buscar estudio" class="${INP}">
        <div id="ap-tests" class="mt-2 max-h-40 overflow-y-auto border border-slate-200 rounded-xl divide-y divide-slate-100">${cat().filter(t => !t.archived).map(t => `<label data-n="${esc(C.normName(t.name))}" class="flex items-center gap-2 px-3 py-2 text-sm"><input type="checkbox" value="${esc(t.id)}" class="w-4 h-4" ${picked.has(t.id) ? 'checked' : ''}> ${esc(t.name)}</label>`).join('')}</div></details>
      ${field('Nota (opcional)', `<input id="ap-note" type="text" maxlength="200" value="${esc(a.note || '')}" class="${INP}">`)}<p id="ap-prep" class="text-sm text-slate-700 empty:hidden"></p></div>`, () => {
      const name = C.tidyText(val('ap-name')), phone = C.phoneDigits(val('ap-phone')), date = val('ap-date');
      if (!name) { showToast('Escriba el nombre.', 'warning'); return false; }
      if (val('ap-phone') && !phone) { showToast('El teléfono debe tener 10 dígitos. Si no lo tiene, déjelo vacío.', 'warning'); return false; }
      if (!date || date < today()) { showToast('Elija el día de la cita, de hoy en adelante.', 'warning'); return false; }
      const x = slot(), why = F.slotWhy(x);
      if (why && sure !== x.date + x.time + x.mins) { openConfirmModal('¿Agendar de todos modos?', why, () => { sure = x.date + x.time + x.mins; $('fm-save').click(); }, 'Sí, agendar'); return false; }
      return onSave({ name, phone, date, time: x.time, mins: x.mins, home: x.home, address: x.home ? val('ap-address') : '', note: val('ap-note'), tests: [...picked] });
    }, 'Guardar cita');
    const hint = () => {
      const x = { tests: [...picked], date: val('ap-date'), time: val('ap-time') }, h = need(x), f = C.fastFrom(x.date, x.time, h), extra = others(x);
      $('ap-count').textContent = picked.size ? `(${picked.size})` : '';
      $('ap-prep').textContent = [h ? (f ? `Ayuno de ${h} horas: sin comer desde las ${f.time} del ${dayText(f.date)}.` : `Ayuno de ${h} horas. Ponga la hora para calcular desde cuándo.`) : '', extra.length ? `Dígale también: ${extra.join('; ')}.` : ''].filter(Boolean).join(' ');
    };
    $('ap-tests').addEventListener('change', e => { if (e.target.checked) picked.add(e.target.value); else picked.delete(e.target.value); hint(); });
    $('ap-find').addEventListener('input', () => { const q = C.normName(val('ap-find')); $('ap-tests').querySelectorAll('label').forEach(l => l.classList.toggle('hidden', !l.dataset.n.includes(q))); });
    const free = () => { F.freePanel($('ap-free'), slot(), (d, t) => { $('ap-date').value = d; $('ap-time').value = t; hint(); free(); }); };
    $('ap-home').onchange = () => { const r = C.agendaRules(S()), on = $('ap-home').checked; $('ap-where').classList.toggle('hidden', !on); $('ap-mins').innerHTML = F.minsOptions(on ? r.home : r.slot); free(); };
    $('ap-mins').onchange = free; ['ap-date', 'ap-time'].forEach(id => $(id).addEventListener('input', () => { hint(); free(); })); hint(); free();
  }
  const saved = d => `Cita de ${d.name}: ${dayText(d.date)}${d.time ? ` a las ${d.time}` : ''}.`;
  F.apptNew = pre => apptForm('Nueva cita', pre || {}, d => { appts().push(Object.assign({ id: C.randomId('cit'), status: 'cita', createdAt: new Date().toISOString() }, d, pre && pre.quoteId ? { quoteId: pre.quoteId } : {}, pre && pre.forOrder ? { forOrder: pre.forOrder } : {})); done(saved(d)); });
  F.apptEdit = id => {
    const a = appt(id); if (!a) return;
    apptForm('Cambiar cita', a.date < today() ? Object.assign({}, a, { date: '' }) : a, d => {
      const now = appt(id); if (!now) return;
      if (d.date !== now.date || d.time !== now.time) delete now.remindedAt;
      if (d.date !== today()) { now.status = 'cita'; delete now.arrivedAt; delete now.walkin; }
      Object.assign(now, d); if (now.draft) { now.draft.tests = d.tests.slice(); now.draft.home = d.home; Object.assign(now.draft.v, { 'pos-name': d.name, 'pos-phone': d.phone, 'pos-address': d.address }); }
      done(saved(d));
    });
    const c = document.createElement('button'); c.type = 'button'; c.className = 'text-sm font-semibold text-rose-700 underline py-2'; c.textContent = 'Cancelar esta cita'; c.onclick = () => { $('fm-cancel').click(); end(id, 'cancelada', 'Cita cancelada.'); }; $('fm-body').appendChild(c);
  };
  // The typed data and signature are only kept while the appointment is alive.
  function end(id, status, msg) { const a = appt(id); if (!a) return; a.status = status; delete a.draft; done(msg); }
  F.apptGone = id => { const a = appt(id); if (!a) return; openConfirmModal(a.status === 'espera' ? 'Se fue sin atenderse' : 'No vino', `${a.name} sale de la lista.`, () => end(id, 'novino', 'Quitado de la lista.')); };
  F.apptArrived = id => { const a = appt(id); if (!a) return; a.status = 'espera'; a.arrivedAt = new Date().toISOString(); done(`${a.name} quedó en espera.`); };
  F.apptReminded = id => { const a = appt(id); if (!a) return; a.remindedAt = new Date().toISOString(); done('Marcado como avisado.'); };
  F.apptRemind = function (id) {
    const a = appt(id); if (!a) return;
    const urine = others(a).some(x => /primera orina/i.test(x)), h = need(a), f = C.fastFrom(a.date, a.time, h), day = a.date === C.plusDays(today(), 1) ? `mañana ${dayText(a.date)}` : `el ${dayText(a.date)}`;
    const eat = !h ? '' : f ? `\nVenga en ayuno de ${h} horas: no coma nada desde las ${f.time} ${f.date === a.date ? 'de ese mismo día' : `del ${dayText(f.date)}`}. Puede tomar agua simple. No suspenda sus medicinas sin preguntar a su médico.` : `\nVenga en ayuno de ${h} horas. Puede tomar agua simple. No suspenda sus medicinas sin preguntar a su médico.`;
    const ok = F.waOpen(a.phone, `Hola *${a.name}*, le recordamos su cita ${day}${a.time ? ` a las ${a.time}` : ''} en *${state.settings.labName}*.${eat}${urine ? '\nTraiga la primera orina de la mañana en un frasco limpio.' : ''}${others(a).some(x => !/orina/i.test(x)) ? '\nHay otra indicación para su preparación: pregúntenos por este medio.' : ''}\nSi no puede venir, avísenos y le damos otro día.`, a.name);
    if (ok && toRemind().some(x => x.id === id)) { a.remindedAt = new Date().toISOString(); done(); }
  };
  F.attend = function (id) {
    const a = appt(id); if (!a) return; if (a.forOrder) { F.visitTaken(a); return; } // its order already exists
    const go = () => {
      F.sheetStop(true); switchTab('orders');
      F.visitLoad(a.draft || { v: { 'pos-name': a.name, 'pos-phone': a.phone || '', 'pos-age': a.age || '', 'pos-sex': a.sex || '' }, tests: a.tests, home: a.home, deal: { quoteId: a.quoteId } }, id);
      if (a.home && a.address && !val('pos-address')) { $('pos-homedraw').checked = true; $('pos-homedraw-fields').classList.remove('hidden'); $('pos-address').value = a.address; updatePOSTotal(); F.saveDraft(); }
      showToast(`Datos de ${a.name} cargados. Revíselos y toque Siguiente.`);
    };
    if (F.visitBusy()) openConfirmModal('Hay una orden a medias', `Se borra lo que lleva capturado y se cargan los datos de ${a.name}.`, go); else go();
  };
  F.apptDone = function (o) {
    const a = o.apptId && appt(o.apptId); if (!a || a.status === 'atendida') return;
    a.status = 'atendida'; a.orderId = o.id; delete a.draft; saveState(); renderAll();
  };
  /** The patient came to ask, or did not fast: keep everything typed (and signed) for the day of the sample. */
  F.reschedule = function () {
    if (!F.visitStepOk(1, () => F.reschedule())) return;
    const d = F.visitSnapshot(), old = appt(d.appt);
    apptForm('Agendar para otro día', { name: C.tidyText(val('pos-name')), phone: val('pos-phone'), tests: d.tests, home: d.home, address: val('pos-address') }, x => {
      d.tests = x.tests.slice(); d.appt = ''; d.home = x.home; Object.assign(d.v, { 'pos-name': x.name, 'pos-phone': x.phone, 'pos-address': x.address });
      const rec = old && old.status !== 'atendida' ? old : { id: C.randomId('cit'), createdAt: new Date().toISOString() };
      delete rec.remindedAt; delete rec.arrivedAt; delete rec.walkin;
      Object.assign(rec, x, { status: 'cita', draft: d }); if (rec !== old) appts().push(rec);
      F.visitWipe(); done(saved(x)); switchTab('agenda');
    });
  };

  // ==================== HOJAS DE SOLICITUD: print, then capture ====================
  const myCode = () => String(meta.deviceCode || 'PC').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) || 'PC';
  const lostSheets = () => C.missingSheets(state.orders, C.plusDays(today(), -30)).filter(x => !(meta.sheetSkip || []).includes(x));
  F.sheetUnused = id => { meta.sheetSkip = (meta.sheetSkip || []).concat(id).slice(-200); kvSet('meta', meta); renderAll(); };
  /** Tell the other devices this one's code and which sheets it printed. Safe to call any number of times. */
  F.registerDevice = function () {
    if (window.__readOnly || !meta.deviceId) return;
    const list = state.devices = state.devices || [];
    if (C.mustChangeCode(list, meta.deviceId, myCode())) {
      const old = myCode(); let c; do c = makeDeviceCode(); while (C.codeTaken(list, meta.deviceId, c));
      if (!meta.sheets && meta.sheetNext > 1) meta.sheets = [{ code: old, from: 1, to: meta.sheetNext - 1 }];
      meta.deviceCode = c; fillSettingsForm(); showToast(`Otro equipo ya usaba el código ${old}. Este ahora usa ${c}, para que no se repitan folios ni hojas.`, 'warning');
    }
    if (!meta.sheets) meta.sheets = meta.sheetNext > 1 ? [{ code: myCode(), from: 1, to: meta.sheetNext - 1 }] : [];
    const me = list.find(d => d.id === meta.deviceId), by = new Map();
    [...C.sheetRanges([me]), ...meta.sheets].forEach(x => { const k = x.code + '|' + x.from, p = by.get(k); if (!p || x.to > p.to) by.set(k, { code: x.code, from: x.from, to: x.to }); });
    meta.sheets = [...by.values()]; kvSet('meta', meta);
    const rec = { id: meta.deviceId, code: myCode(), sheets: C.clone(meta.sheets) };
    if (!me) list.push(rec); else if (me.code === rec.code && JSON.stringify(me.sheets) === JSON.stringify(rec.sheets)) return; else Object.assign(me, rec);
    saveState();
  };
  /** Take the next n numbers for good. They are never offered again, even if the printing is cancelled. */
  const nextPrint = () => C.nextSheetNo(state.devices, state.orders, myCode(), (meta.sheetNext || 1) - 1);
  function claim(n) {
    F.registerDevice(); const from = nextPrint(), last = meta.sheets.find(x => x.code === myCode() && x.to === from - 1);
    if (last) last.to = from + n - 1; else meta.sheets.push({ code: myCode(), from, to: from + n - 1 });
    meta.sheetNext = from + n; F.registerDevice(); return from;
  }
  F.sheetPrint = function () {
    if (window.__readOnly) return;
    F.registerDevice();
    F.modal('Imprimir hojas de solicitud', `<p class="text-sm text-slate-700 mb-3">Una página por paciente, con su talón abajo. La primera será la <strong class="font-mono">${esc(C.sheetId(nextPrint(), myCode()))}</strong>.</p>${field('¿Cuántas hojas?', `<input id="sh-n" type="number" min="1" max="100" value="10" inputmode="numeric" class="${INP}">`)}
      <p class="text-sm text-slate-700 mt-3"><strong>No saque copias ni imprima dos veces el mismo PDF.</strong> Saldrían con el mismo número. Si faltan hojas, vuelva a este botón.</p>
      <div class="flex flex-wrap gap-x-4 mt-3"><button type="button" class="text-sm font-semibold text-brand-700 underline py-1" onclick="Features.noticePrint()">Imprimir aviso de privacidad</button><button type="button" class="text-sm font-semibold text-brand-700 underline py-1" onclick="Features.hivPrint()">Imprimir consentimiento de VIH en blanco</button></div>
      <p class="text-xs text-slate-600 mt-1">El aviso se imprime una sola vez y se deja a la vista: el paciente lo lee antes de firmar.</p>`, () => {
      const n = Math.round(Number(val('sh-n'))); if (!(n >= 1 && n <= 100)) { showToast('Escriba un número de 1 a 100.', 'warning'); return false; }
      const from = claim(n), a = C.sheetId(from, myCode()), z = C.sheetId(from + n - 1, myCode());
      F.printHTML(sheetsHTML(from, n)); showToast(n === 1 ? `Hoja ${a}.` : `Hojas ${a} a ${z}.`); renderAll();
    }, 'Imprimir');
  };
  F.noticePrint = () => F.printHTML(CSS + noticeHTML());
  const CSS = `<style>@page{size:letter;margin:9mm}#print-area{padding:0!important}.sh{font:9pt/1.25 Arial,sans-serif;color:#000;page-break-after:always;break-after:page}.sh:last-child{page-break-after:auto;break-after:auto}.sh .cut{break-inside:avoid}
    .sh h1{font-size:13pt;margin:0;font-weight:bold}.sh h2{font-size:9pt;margin:2.6mm 0 1mm;font-weight:bold;border-bottom:1.2px solid #0f766e}.sh .top{display:flex;justify-content:space-between;gap:6mm}.sh .no{width:62mm;text-align:center;font:bold 15pt monospace}
    .sh .ln{display:flex;gap:4mm;margin-top:3.6mm}.sh .ln span{display:flex;flex:1;white-space:nowrap;align-items:flex-end;gap:1mm}.sh .ln i{flex:1;border-bottom:.8px solid #000;height:5mm}.sh em{font-style:normal;white-space:nowrap;margin-right:3mm}.sh u{text-decoration:none}.sh .ck{display:inline-block;width:2.9mm;height:2.9mm;border:.8px solid #000;margin-right:1.2mm;vertical-align:-.4mm;flex:none}
    .sh .st{columns:3;column-gap:4mm;font-size:8pt;line-height:1.22}.sh .st b{display:block;margin-top:.8mm;break-after:avoid}.sh .st p{margin:.75mm 0;padding-left:4.1mm;text-indent:-4.1mm;break-inside:avoid}.sh .cut{border-top:1px dashed #000;margin-top:3.5mm;padding-top:2mm;display:flex;justify-content:space-between;gap:5mm}.sh .txt p{margin:0 0 2.2mm;font-size:10.5pt;line-height:1.4}</style>`;
  const blank = (...l) => `<div class="ln">${l.map(([t, w]) => `<span style="flex:${w || 1}">${t}<i></i></span>`).join('')}</div>`, box = t => `<em><u class="ck"></u>${t}</em>`;
  const noticeHTML = () => `<div class="sh txt"><h1>Aviso de privacidad</h1><p>${esc(S().labName)}</p>${F.privacyText(S()).split('\n').filter(x => x.trim()).map(p => `<p>${esc(p)}</p>`).join('')}</div>`;
  /** Shrink one sheet until it fits a letter page with room to spare, however long the catalog gets. */
  const PAGE_W = 190, PAGE_H = 240; // mm: also fits browsers that add wider margins
  function fitScale(html) {
    const box = document.createElement('div'); box.style.cssText = 'position:absolute;left:-9999px;top:0;visibility:hidden'; box.innerHTML = CSS + html; document.body.appendChild(box);
    let k = 1; const el = box.querySelector('.sh'), tall = () => { box.style.width = PAGE_W / k + 'mm'; return el.getBoundingClientRect().height * 25.4 / 96 * k; };
    while (k > 0.5 && tall() > PAGE_H) k = Math.round((k - 0.02) * 100) / 100;
    box.remove(); return k;
  }
  function sheetsHTML(from, n) {
    const s = S(), by = new Map(); cat().filter(t => !t.archived).forEach(t => by.set(t.category || 'Otros', (by.get(t.category || 'Otros') || []).concat(t)));
    const studies = [...by].map(([c, l]) => `<b>${esc(c)}</b>${l.map(t => `<p><span class="ck"></span>${esc(t.name)}${C.isHiv(t) ? ' <strong>(firma aparte)</strong>' : ''} ${t.priceCheck ? '$____' : `$${Number(t.price) || 0}`}</p>`).join('')}`).join('');
    const one = k => { const id = C.sheetId(k, myCode()); return `<div class="sh"><div class="top"><div><h1>${esc(s.labName)}</h1>${esc(s.address || '')}<br>Tel/WhatsApp ${esc(s.phone || '')}<br><strong>Solicitud de estudios</strong></div><div class="no">${F.barcodeSVG(id)}${id}</div></div>
      ${blank(['Fecha', 1], ['Hora de la toma', 1], ['Tomó la muestra', 1.4])}
      <h2>Paciente</h2>${blank(['Nombre completo', 3], ['Edad', .7])}${blank(['WhatsApp (10 dígitos)', 1.5], ['Colonia', 1.5])}<div class="ln" style="align-items:flex-end">${box('Mujer')}${box('Hombre')}${box('Embarazo')}<span style="flex:1">Horas sin comer<i></i></span><span style="flex:2">Médico que lo envía<i></i></span></div>${blank(['Medicinas que toma', 1])}
      <h2>Estudios</h2><div class="st">${studies}</div>${blank(['Otro', 2], ['Total $', 1], ['Pagó $', 1])}<div class="ln">${box('Efectivo')}${box('Tarjeta')}${box('Transferencia')}</div>
      <h2>Consentimiento</h2><p style="margin:0;font-size:8pt">Leí el aviso de privacidad de ${esc(s.labName)}, que está a la vista en el laboratorio, y doy mi consentimiento expreso para que use mis datos personales, incluidos los de salud, para realizar mis estudios y entregarme mis resultados.</p>
      <div class="ln" style="margin-top:2mm">¿Acepta recordatorios y promociones por WhatsApp?&nbsp; ${box('Sí')}${box('No')}</div>${blank(['Firma', 1.4], ['Si firma otra persona: nombre y parentesco', 1.6]).replace('class="ln"', 'class="ln" style="margin-top:9mm"')}
      <div class="cut"><div style="flex:1"><strong>Talón del paciente.</strong> Pregunte por sus resultados con este número. ${esc(s.labName)} · ${esc(s.phone || '')}${blank(['Nombre', 2], ['Fecha', 1])}</div><div style="font:bold 14pt monospace;white-space:nowrap">${id}</div></div></div>`; };
    const k = fitScale(one(from));
    return CSS + (k < 1 ? `<style>.sh{zoom:${k}}</style>` : '') + Array.from({ length: n }, (_, i) => one(from + i)).join('');
  }
  F.sheetsHTML = sheetsHTML;
  F.sheetSplit = function (oid) {
    const o = order(oid); if (!o || !o.sheet) return;
    const id = C.sheetId(claim(1), myCode()); o.sheetWas = o.sheetWas || o.sheet; o.sheet = id; done(`${o.patientName}: ahora es la hoja ${id}. Escríbalo en su hoja y en sus tubos.`);
  };

  let sheet = null; // {no, date, time, was?, sure?} while capturing paper sheets; kept on this device so a reload continues
  F.sheetOn = () => !!sheet;
  const keepSheet = () => kvSet('sheet', sheet);
  F.sheetStart = function () {
    F.registerDevice();
    if (!sheet) sheet = { no: '', date: today(), time: '' };
    keepSheet(); switchTab('orders'); F.visitRedraw(); $('ps-no').focus();
  };
  F.sheetStop = function (quiet) { if (!sheet) return; sheet = null; kvSet('sheet', null); F.visitRedraw(); if (!quiet) showToast('Listo. De vuelta a la captura normal.'); };
  F.renderSheetBox = function () {
    const el = $('pos-sheet-box'); if (!el) return; el.classList.toggle('hidden', !sheet); if (!sheet) { el.innerHTML = ''; return; }
    if (!$('ps-no')) {
      el.innerHTML = `<div class="flex justify-between items-start gap-3"><div><h3 class="font-bold text-slate-900">Capturar hojas de papel</h3><p class="text-xs text-slate-700">Al registrar una, la app pasa a la siguiente.</p></div><button type="button" class="${SOFT} !py-2" onclick="Features.sheetStop()">Terminar</button></div>
        <div class="grid grid-cols-2 sm:grid-cols-3 gap-3">${field('Número de hoja', `<input id="ps-no" type="text" autocomplete="off" autocapitalize="characters" placeholder="${esc(C.sheetId(12, myCode()))} o solo 12" class="${INP}">`)}${field('Día de la toma', `<input id="ps-date" type="date" max="${today()}" class="${INP}">`)}${field('Hora (si la anotó)', `<input id="ps-time" type="time" class="${INP}">`)}</div><div id="ps-msg" role="status" class="text-sm text-slate-800 empty:hidden"></div>`;
      // A barcode reader types the number and presses Enter: go on to the patient instead of saving the order.
      $('ps-no').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); $('pos-phone').focus(); } });
      ['no', 'date', 'time'].forEach(k => $('ps-' + k).addEventListener('input', e => { sheet[k] = e.target.value; if (k === 'no') { delete sheet.was; delete sheet.sure; } keepSheet(); sheetMsg(); }));
    }
    ['no', 'date', 'time'].forEach(k => { if ($('ps-' + k).value !== sheet[k]) $('ps-' + k).value = sheet[k]; }); $('ps-date').max = today(); sheetMsg();
  };
  const which = () => C.sheetMatch(state.devices, sheet.no, myCode());
  F.sheetPick = id => { sheet.no = id; delete sheet.was; delete sheet.sure; keepSheet(); $('ps-no').value = id; sheetMsg(); $('pos-phone').focus(); };
  F.sheetSure = on => { if (on) sheet.sure = which().id; else delete sheet.sure; keepSheet(); };
  /** A photocopy, or one PDF printed twice: the second patient gets a number nobody has. */
  F.sheetRenumber = function () {
    const old = which().id; if (!old) return;
    const id = C.sheetId(claim(1), myCode()); sheet.was = sheet.was || old; sheet.no = id; delete sheet.sure; keepSheet(); $('ps-no').value = id; sheetMsg();
  };
  /** Say which sheet it is and what is wrong with it. Returns the text that stops the registration, or ''. */
  function sheetMsg() {
    const el = $('ps-msg'), m = which(), d = m.id && C.sheetOrder(state.orders, m.id), btn = (fn, t) => `<button type="button" class="${SOFT} !py-2 mt-2 mr-2" onclick="${fn}">${t}</button>`;
    let html = '', stop = '';
    if (m.options.length) { stop = 'Elija cuál hoja es.'; html = `<p class="font-semibold">Hay varias hojas ${esc(sheet.no)}. ¿Cuál tiene en la mano?</p>${m.options.map(x => btn(`Features.sheetPick('${esc(x)}')`, esc(x))).join('')}`; }
    else if (d) { stop = 'Esa hoja ya está capturada. Revise el número.'; html = `<p class="font-semibold text-rose-700">${esc(m.id)} ya se capturó: ${esc(d.patientName)}, ${esc(d.id)}.</p><p>Si es la misma persona, no la registre otra vez. Si es otro paciente con una copia de la hoja, dele un número nuevo.</p>${btn('Features.sheetRenumber()', 'Es otro paciente: dar número nuevo')}`; }
    else if (sheet.was) html = `<p class="font-semibold">Tache ${esc(sheet.was)} y escriba <span class="font-mono text-base">${esc(m.id)}</span> en esta hoja y en sus tubos.</p>`;
    else if (m.id && !m.known) { if (sheet.sure !== m.id) stop = 'Ese número no está entre las hojas impresas. Revíselo.'; html = `<p class="font-semibold text-amber-900">${esc(m.id)} no está entre las hojas impresas que conoce este equipo.</p><label class="flex items-center gap-2 py-2"><input type="checkbox" class="w-5 h-5" ${sheet.sure === m.id ? 'checked' : ''} onchange="Features.sheetSure(this.checked)">Ya la revisé: así viene en la hoja</label>`; }
    else if (m.id) html = `Hoja <strong class="font-mono">${esc(m.id)}</strong>, sin capturar.`;
    if (el.innerHTML !== html) el.innerHTML = html;
    return stop;
  }
  F.sheetReady = function () {
    if (!sheet) return true;
    const bad = (msg, id) => { showToast(msg, 'warning'); $(id).scrollIntoView({ block: 'center' }); $(id).focus(); return false; };
    if (!C.sheetId(sheet.no, myCode())) return bad('Escriba el número impreso en la hoja. Por ejemplo: 12.', 'ps-no');
    const stop = sheetMsg(); if (stop) return bad(stop, 'ps-no');
    if (!sheet.date || sheet.date > today()) return bad('Revise el día de la toma: hoy o antes.', 'ps-date');
    return true;
  };
  F.takenAt = function () {
    const now = new Date(); if (!sheet) return { date: today(), iso: now.toISOString() };
    if (!F.sheetReady()) return null;
    const t = new Date(`${sheet.date}T${sheet.time || '12:00'}`); return { date: sheet.date, iso: new Date(Math.min(t, now)).toISOString() };
  };
  F.takeSheet = function (o) {
    if (!sheet) return; o.sheet = which().id; if (sheet.was) o.sheetWas = sheet.was; // the patient's slip still shows the old one
    // The tubes were used the day of the sample, not the day it was typed in.
    (state.movements || []).forEach(m => { if (String(m.reason || '').startsWith(`Orden ${o.id} (`)) m.date = o.createdAt; });
  };
  F.nextSheet = function (o) {
    const m = /^(H-.+-)(\d+)$/.exec(o.sheetWas || o.sheet), at = k => m[1] + String(k).padStart(3, '0'); let n = Number(m[2]) + 1; while (C.sheetOrder(state.orders, at(n))) n++;
    sheet.no = at(n); sheet.time = ''; delete sheet.was; delete sheet.sure; keepSheet();
    switchTab('orders'); F.visitRedraw(); $('pos-phone').focus(); showToast(`Hoja ${o.sheet} registrada como ${o.id}. Sigue la ${at(n)}.`);
  };

  // ==================== META DE ENTREGA: only for the lab, never in anything the patient gets ====================
  F.lateBadge = o => C.isLate(o, cat(), S(), today()) ? ' · <span class="text-rose-700 font-semibold">fuera de meta</span>' : '';
  F.lateCount = () => { const s = S(), d = today(); return state.orders.filter(o => o.status === 'Pendiente' && C.isLate(o, cat(), s, d)).length; };
  const LATE = ['Faltó reactivo', 'Falló el equipo', 'Se repitió la muestra', 'Tardó el laboratorio externo', 'Había mucho trabajo', 'Estaba listo, se capturó tarde', 'Otro'];
  F.askLate = function (o) {
    const due = C.dueDate(o, cat(), S()); if (!due || today() <= due || o.lateReason) return;
    F.modal('¿Por qué tardó?', `<p class="text-sm text-slate-700 mb-3">La meta era ${dayText(due)}. Solo lo ve usted, para saber qué mejorar.</p><div class="space-y-1">${LATE.map(r => `<label class="flex items-center gap-2 text-sm py-1.5"><input type="radio" name="late-r" value="${r}" class="w-4 h-4"> ${r}</label>`).join('')}</div>`, () => {
      const r = document.querySelector('input[name=late-r]:checked'); if (!r) { showToast('Elija un motivo, o toque Ahora no.', 'warning'); return false; }
      const now = order(o.id); if (now) { now.lateReason = r.value; done('Motivo guardado.'); }
    }, 'Guardar').querySelector('#fm-cancel').textContent = 'Ahora no';
  };
  const stats = month => { const end = month + '-31', d = today(); return C.deliveryStats(state.orders, cat(), S(), month + '-01', end < d ? end : d); };
  F.deliveryCard = (month, card) => { const d = stats(month); return d.pct == null ? '' : card('A tiempo', `<span class="${d.pct >= 90 ? 'text-emerald-700' : d.pct >= 75 ? 'text-amber-700' : 'text-rose-700'}">${d.pct}%</span>`, `${d.onTime} de ${d.done} dentro de su meta interna`); };
  F.deliveryDetail = function (month) {
    const d = stats(month), slow = d.studies.filter(s => s.late).slice(0, 6); if (!slow.length && !d.repeats) return '';
    const list = l => l.map(([t, n]) => `${esc(t)}: ${n}`).join(' · ');
    return `<div class="mt-4 rounded-xl border border-slate-200 p-4 text-sm text-slate-800"><h4 class="font-bold">Qué mejorar en las entregas</h4>${slow.length ? `<table class="w-full mt-2"><thead class="text-xs text-slate-600"><tr><th class="text-left py-1">Estudio</th><th class="text-right">Fuera de meta</th><th class="text-right">Tarda</th><th class="text-right">Meta</th></tr></thead><tbody>${slow.map(s => `<tr class="border-t border-slate-100"><td class="py-1.5">${esc(s.name)}</td><td class="text-right">${s.late} de ${s.count}</td><td class="text-right">${s.typical ? plural(s.typical, 'día') : 'mismo día'}</td><td class="text-right">${plural(s.target, 'día')}</td></tr>`).join('')}</tbody></table><p class="text-xs text-slate-600 mt-1">"Tarda" es lo habitual: la mitad salió en ese tiempo o menos, en días de calendario. La meta cuenta días hábiles.</p>` : ''}
      ${d.reasons.length || d.noReason ? `<p class="mt-2"><strong>Motivos:</strong> ${[list(d.reasons), d.noReason ? `sin motivo anotado: ${d.noReason}` : ''].filter(Boolean).join(' · ')}</p>` : ''}${d.repeats ? `<p class="mt-2"><strong>Muestras repetidas:</strong> ${d.repeats} (${list(d.repeatReasons)})</p>` : ''}</div>`;
  };
  function renderTargetCard() {
    const el = $('target-card'); if (!el || $('tab-catalog').classList.contains('hidden') || el.contains(document.activeElement)) return;
    const s = S(), shut = C.closedDays(s);
    el.innerHTML = `<div class="bg-white rounded-2xl border border-slate-200 shadow-sm p-5"><h3 class="font-bold text-slate-900">Meta de entrega (solo para el laboratorio)</h3><p class="text-xs text-slate-600">El paciente nunca la ve. Sirve para notar qué se retrasa. Cada estudio puede tener su propia meta en la tabla.</p>
      <div class="flex flex-wrap items-end gap-4 mt-3">${field('Días hábiles por estudio', `<input id="tg-days" type="number" min="0" max="60" value="${esc(s.targetDaysDefault == null ? 1 : s.targetDaysDefault)}" class="${INP} !w-24 block">`)}<fieldset><legend class="text-sm font-semibold text-slate-800">Días que no abre</legend><div class="flex flex-wrap gap-3 mt-2">${DAYS.map((d, i) => `<label class="flex items-center gap-1 text-sm"><input type="checkbox" name="tg-shut" value="${i}" ${shut.includes(i) ? 'checked' : ''}> ${d}</label>`).join('')}</div></fieldset><button type="button" class="${MAIN}" onclick="Features.saveTargets()">Guardar</button></div></div>`;
  }
  F.saveTargets = function () {
    const shut = [...document.querySelectorAll('input[name=tg-shut]:checked')].map(x => Number(x.value)); if (shut.length === 7) { showToast('Deje al menos un día abierto.', 'warning'); return; }
    state.settings.targetDaysDefault = Math.min(60, Math.max(0, Math.round(Number(val('tg-days'))) || 0)); state.settings.closedDays = shut; document.activeElement?.blur(); done('Meta guardada.');
  };

  // ==================== WHAT HAPPENED TO THE SAMPLE AND WHO PICKED UP THE RESULT ====================
  const link = (fn, id, t) => `<button type="button" onclick="Features.${fn}('${id}')" class="underline font-semibold text-brand-700 py-1">${t}</button>`;
  F.deskBanner = function (o) {
    if (C.isCancelled(o)) return '';
    const id = esc(o.id), wait = (o.redraws || []).find(r => !r.takenAt), out = o.sentOut && !o.sentOut.backAt, warn = t => `<div class="mb-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">${t}</div>`;
    const info = [o.sheet && `Hoja ${esc(o.sheet)}${o.sheetWas ? ` (talón ${esc(o.sheetWas)})` : ''}`, o.status === 'Pendiente' && C.dueDate(o, cat(), S()) && `Meta interna: ${dayText(C.dueDate(o, cat(), S()))}`, o.lateReason && `Tardó: ${esc(o.lateReason)}`, o.redraws && !wait && plural(o.redraws.length, 'muestra repetida', 'muestras repetidas'), o.sentOut && o.sentOut.backAt && `Procesada en ${esc(o.sentOut.to)}`, o.delivered && `Entregado ${o.delivered.to ? `a ${esc(o.delivered.to)}${o.delivered.relation ? ` (${esc(o.delivered.relation)})` : ''}` : 'al paciente'}, ${esc(o.delivered.how)}, ${esc(F.fmtDT(o.delivered.at))}`].filter(Boolean);
    return (wait ? warn(`<strong>Falta tomar otra muestra.</strong> Motivo: ${esc(wait.reason)}. ${link('redrawWA', id, 'Avisar por WhatsApp')} · ${link('redrawTaken', id, 'Ya la tomé')}`) : '') + (out ? warn(`<strong>La muestra está en ${esc(o.sentOut.to)}</strong> desde el ${esc(o.sentOut.at.slice(0, 10))}. ${link('sentBack', id, 'Ya llegó el resultado')}`) : '')
      + `<div class="mb-4 text-xs text-slate-600 flex flex-wrap items-center gap-x-3">${info.length ? `<span>${info.join(' · ')}</span>` : ''}${o.status === 'Pendiente' ? (wait ? '' : link('redraw', id, 'Repetir muestra')) + (out ? '' : link('sendOut', id, 'Mandar a otro laboratorio')) : link('deliver', id, o.delivered ? 'Cambiar entrega' : 'Registrar entrega')}</div>`;
  };
  const BAD = ['Hemolizada', 'Coagulada', 'Poca cantidad', 'Tubo equivocado', 'Sin etiqueta', 'No venía en ayuno', 'Otro'];
  F.redraw = function (id) {
    const o = order(id); if (!o) return; const items = [...new Set((o.tests || []).flatMap(t => C.studyMaterials(cat().find(c => c.id === t), state.inventory).map(m => m.item)))];
    F.modal('Repetir muestra', `<p class="text-sm text-slate-700 mb-2">La orden sigue abierta y no se cobra otra vez.</p>${field('Motivo', `<select id="rd-why" class="${INP}">${BAD.map(b => `<option>${b}</option>`).join('')}</select>`)}${items.length ? `<fieldset class="mt-3"><legend class="text-sm font-semibold">Material que se vuelve a usar</legend>${items.map(i => `<label class="flex items-center gap-2 text-sm py-1"><input type="checkbox" name="rd-item" value="${esc(i.id)}" ${i.packSize ? '' : 'checked'}> ${esc(i.name)}${i.packSize ? ' <span class="text-xs text-slate-600">(1 prueba, si ya la había procesado)</span>' : ''}</label>`).join('')}</fieldset>` : ''}`, () => {
      const now = order(id); if (!now) return; now.redraws = (now.redraws || []).concat({ at: new Date().toISOString(), reason: val('rd-why'), by: meta.deviceCode || '' });
      document.querySelectorAll('input[name=rd-item]:checked').forEach(x => { const i = state.inventory.find(k => k.id === x.value); if (i) logInventoryMovement(i.id, i.name, 1, 'salida', `Repetición de muestra ${id}`); });
      done('Anotado. Falta tomar la nueva muestra.'); redrawOrder(id);
    }, 'Anotar');
  };
  F.redrawWA = id => { const o = order(id), h = o ? need(o) : 0; if (o) F.waOpen(o.phone, `Hola *${o.patientName}*, para darle un resultado confiable necesitamos tomarle otra muestra, *sin costo*.\nFolio: *${o.id}*${h ? `\nVenga en ayuno de ${h} horas.` : ''}\n¿Qué día puede venir?\n*${state.settings.labName}*`, o.patientName); };
  F.redrawTaken = id => { const o = order(id); if (!o) return; o.redraws = o.redraws.map(r => r.takenAt ? r : Object.assign({}, r, { takenAt: new Date().toISOString() })); done('Nueva muestra tomada.'); redrawOrder(id); };
  F.sendOut = function (id) {
    const labs = [...new Set(state.orders.map(o => o.sentOut && o.sentOut.to).filter(Boolean))];
    F.modal('Mandar a otro laboratorio', field('¿A cuál?', `<input id="so-to" type="text" list="so-labs" autocomplete="off" class="${INP}">`) + `<datalist id="so-labs">${labs.map(l => `<option value="${esc(l)}">`).join('')}</datalist><p class="text-sm text-slate-600 mt-2">Quedará marcado hasta que llegue el resultado.</p>`, () => {
      const to = C.tidyText(val('so-to')), o = order(id); if (!to) { showToast('Escriba el nombre del laboratorio.', 'warning'); return false; }
      if (o) { o.sentOut = { to, at: new Date().toISOString() }; done('Anotado.'); redrawOrder(id); }
    }, 'Anotar envío');
  };
  F.sentBack = id => { const o = order(id); if (!o) return; o.sentOut = Object.assign({}, o.sentOut, { backAt: new Date().toISOString() }); done('Capture el resultado.'); redrawOrder(id); };
  F.deliver = function (id) {
    const o = order(id); if (!o) return; const d = o.delivered || {};
    F.modal('Registrar entrega', `${field('¿A quién?', `<select id="dl-who" class="${INP}"><option value="">Al paciente</option><option value="1" ${d.to ? 'selected' : ''}>A otra persona</option></select>`)}<div id="dl-other" class="mt-3 grid sm:grid-cols-2 gap-3 ${d.to ? '' : 'hidden'}">${field('Nombre', `<input id="dl-name" type="text" autocomplete="off" value="${esc(d.to || '')}" class="${INP}">`)}${field('Parentesco', `<input id="dl-rel" type="text" autocomplete="off" value="${esc(d.relation || '')}" class="${INP}">`)}<label class="sm:col-span-2 flex items-start gap-2 text-sm"><input id="dl-ok" type="checkbox" class="w-5 h-5"><span>El paciente autorizó que lo recoja, o es su mamá, papá o tutor</span></label></div>
      <div class="mt-3">${field('¿Cómo?', `<select id="dl-how" class="${INP}">${['en papel', 'por WhatsApp'].map(h => `<option ${d.how === h ? 'selected' : ''}>${h}</option>`).join('')}</select>`)}</div>${C.hasHiv(o, cat()) ? '<p class="mt-3 text-sm text-amber-900 font-semibold">Incluye prueba de VIH: a otra persona solo con autorización previa del paciente.</p>' : ''}`, () => {
      const other = val('dl-who') === '1', to = C.tidyText(val('dl-name'));
      if (other && (!to || !$('dl-ok').checked)) { showToast(to ? 'Confirme que el paciente lo autorizó.' : 'Escriba quién lo recoge.', 'warning'); return false; }
      const now = order(id); if (now) { now.delivered = Object.assign({ at: new Date().toISOString(), how: val('dl-how'), by: meta.deviceCode || '' }, other ? { to, relation: val('dl-rel') } : {}); done('Entrega registrada.'); redrawOrder(id); }
    });
    $('dl-who').onchange = e => $('dl-other').classList.toggle('hidden', e.target.value !== '1');
  };

  // ==================== VIH: text of the consent and who may receive the result ====================
  F.hivDefault = s => { s = s || S(); return [
    'Qué es: una prueba rápida de sangre que busca señales de infección por el Virus de la Inmunodeficiencia Humana (VIH). Se usa una muestra pequeña, con las molestias normales de tomar sangre.',
    'Es voluntaria: usted decide si se la hace. Puede decir que no o cambiar de opinión antes de la toma, y eso no afecta sus demás estudios ni su atención. Nadie puede condicionarle un derecho o un servicio a cambio de hacérsela.',
    'Si sale NO REACTIVO: no se encontraron señales de infección. Si tuvo un riesgo en los últimos 3 meses, puede hacer falta repetirla.',
    'Si sale REACTIVO: todavía no es un diagnóstico. Hace falta una prueba confirmatoria. Le explicaremos los pasos y le diremos dónde recibir atención y tratamiento.',
    `Es confidencial: ${s.labName} entrega el resultado solo a usted, o por el medio que usted elija. Otra persona solo puede recibirlo si usted lo autoriza antes. Si la infección se confirma, la norma obliga a notificarlo a la autoridad sanitaria, que también debe guardar el secreto.`,
    'Antes de firmar puede hacer todas las preguntas que quiera. Al recibir su resultado también recibirá orientación.'].join('\n'); };
  F.hivText = s => ((s || S()).hivNotice || F.hivDefault(s));
  /** Paper form: blank, with the patient's data, or a copy of the one signed on screen. */
  F.hivPrint = function (o, c) {
    const s = S(); o = o || {}; const line = (t, v) => v ? `<p><strong>${t}:</strong> ${esc(v)}</p>` : blank([t]), pick = k => c ? (c.delivery === k ? '[X] ' : '[  ] ') : '<span class="ck"></span>';
    const sig = c && c.sig ? `<svg viewBox="0 0 1000 500" style="width:70mm;height:35mm">${c.sig.map(p => { const q = []; for (let i = 0; i < p.length; i += 2) q.push(`${Number(p[i])},${Number(p[i + 1])}`); if (q.length === 1) q.push(q[0]); return `<polyline points="${q.join(' ')}" fill="none" stroke="#141e5a" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/>`; }).join('')}</svg>` : '<div style="height:22mm"></div>';
    F.printHTML(`${CSS}<div class="sh txt"><h1>${esc(s.labName)}</h1><p style="font-size:9pt">${esc(s.address || '')} · ${esc(s.phone || '')}<br>Responsable sanitario: ${esc(s.qcName || '')}${s.cedula ? ` · Céd. Prof. ${esc(s.cedula)}` : ''}</p><h1 style="text-align:center;margin:3mm 0">Consentimiento informado para la prueba de VIH</h1>
      ${line('Nombre', o.patientName)}${line('Edad', o.age != null && o.age !== '' ? C.ageText(o.age) : '')}${line('Fecha', c ? F.fmtDT(c.at) : o.date)}<div style="height:3mm"></div>${((c && c.notice) || F.hivText(s)).split('\n').filter(x => x.trim()).map(p => `<p>${esc(p)}</p>`).join('')}
      <p><strong>¿Cómo quiere recibir su resultado?</strong> &nbsp; ${pick('persona')}En persona &nbsp;&nbsp; ${pick('whatsapp')}Por WhatsApp</p><p>Me explicaron la prueba, pude hacer preguntas y acepto de forma libre que me la hagan.</p>${sig}
      <p style="border-top:1px solid #000;width:95mm;padding-top:1mm">${c && c.signer ? `${esc(c.signer)}${c.relation ? ` (${esc(c.relation)})` : ''}` : 'Firma del paciente, o de su mamá, papá o tutor si es menor'}</p>${c ? '' : blank(['Si firma otra persona: nombre', 2], ['Parentesco', 1])}</div>`);
  };
  let pass = '';
  /** True when the results may leave by WhatsApp now. Otherwise says why, or asks and then calls `go`. */
  F.shareGate = function (o, go) {
    if (!C.hasHiv(o, cat())) return true;
    if (pass === o.id) { pass = ''; return true; }
    if (!o.hiv) { showToast('Falta el consentimiento de VIH en esta orden. Regístrelo para poder enviarla.', 'warning'); return false; }
    if (!C.hivMaySend(o, cat())) { showToast('El paciente pidió recibir su resultado de VIH en persona. Imprímalo y entrégueselo en privado.', 'warning'); return false; }
    if (!C.hivReactive(o, cat())) return true;
    openConfirmModal('Resultado de VIH reactivo', 'Lo indicado es entregarlo en privado y con orientación. El paciente aceptó WhatsApp: ¿ya habló con él y quiere enviarlo?', () => { pass = o.id; setTimeout(go, 0); });
    return false;
  };

  // ==================== PREGUNTAS SIN RESPUESTA: this device only, never synced nor in backups, gone after 90 days ====================
  let missed = null;
  const loadMissed = async () => { if (!missed) { const l = await kvGet('askMissed'); missed = (Array.isArray(l) ? l : []).filter(m => Date.now() - m.at < 90 * 86400000); } return missed; };
  const keepMissed = () => { kvSet('askMissed', missed); F.renderMissed(); };
  // got: what kind of answer she received when it was the wrong one
  F.logMissed = async function (q, got) { await loadMissed(); const k = C.normName(q), old = missed.find(m => C.normName(m.q) === k); 
    if (old) { old.n++; old.at = Date.now(); if (got) old.got = got; } else missed.unshift(Object.assign({ q: String(q).slice(0, 200), at: Date.now(), n: 1 }, got ? { got } : {}));
    missed = missed.slice(0, 100); keepMissed(); };
  F.clearMissed = function () { missed = []; kvSet('askMissed', null); if ($('ask-missed')) $('ask-missed').innerHTML = ''; };
  F.renderMissed = async function () { await loadMissed(); const el = $('ask-missed'); if (el) el.innerHTML = missed.length ? `<button type="button" class="text-sm font-semibold text-brand-700 underline py-1" onclick="Features.showMissed()">${plural(missed.length, 'pregunta')} sin respuesta o mal contestada${missed.length === 1 ? '' : 's'}</button>` : ''; };
  F.showMissed = async function () {
    await loadMissed();
    const m = F.modal('Preguntas sin respuesta o mal contestadas', `<p class="text-sm text-slate-700 mb-2">Sirven para saber qué enseñarle a la app. Están solo en este equipo y se borran a los 90 días. Si las comparte, quite antes los nombres de pacientes.</p><ul class="divide-y divide-slate-100">${missed.map((x, i) => `<li class="py-2 flex justify-between items-start gap-3 text-sm"><span class="break-words min-w-0">${esc(x.q)}${x.n > 1 ? ` <span class="text-slate-500">(${x.n} veces)</span>` : ''}<span class="block text-xs text-slate-500">${x.got ? 'Contestó otra cosa' : 'No la entendió'}</span></span><button type="button" data-i="${i}" class="text-rose-700 underline text-xs py-1">Borrar</button></li>`).join('') || '<li class="py-3 text-sm text-slate-500">Ninguna.</li>'}</ul>${missed.length ? '<button type="button" data-all="1" class="text-sm font-semibold text-rose-700 underline py-2">Borrar todas</button>' : ''}`, async () => {
      if (!missed.length) return; const txt = missed.map(x => `- ${x.q}${x.n > 1 ? ` (${x.n})` : ''}${x.got ? ` [contestó: ${x.got}]` : ' [no entendió]'}`).join('\n');
      try { await navigator.clipboard.writeText(txt); showToast('Lista copiada.'); } catch (e) { showToast('Este navegador no dejó copiar.', 'warning'); return false; }
    }, missed.length ? 'Copiar lista' : 'Cerrar');
    m.querySelector('#fm-cancel').textContent = 'Cerrar';
    $('fm-body').onclick = e => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.all) { F.clearMissed(); $('fm-body').onclick = null; F.showMissed(); } else if (b.dataset.i) { missed.splice(Number(b.dataset.i), 1); keepMissed(); F.showMissed(); } };
  };

  // ==================== DEMO ====================
  F.demoAppointments = ago => {
    const next = C.addWorkdays(today(), 1, C.closedDays(S())), at = m => new Date(Date.now() - m * 60000).toISOString(), a = (k, x) => Object.assign({ id: 'cit_demo_' + k, phone: '228100090' + k, tests: [], time: '', note: '', status: 'cita', createdAt: at(2000) }, x);
    return [a(1, { name: 'Marisol Demo Castro', date: next, time: '08:00', tests: ['qs6', 'bh'] }), a(2, { name: 'Tomás Demo Rincón', date: next, time: '09:30', tests: ['ego'] }), a(3, { name: 'Amalia Demo Vidal', date: today(), status: 'espera', walkin: true, arrivedAt: at(12) }), a(4, { name: 'Julián Demo Prado', date: today(), status: 'espera', prio: true, walkin: true, arrivedAt: at(5) }),
      a(5, { name: 'Nora Demo Salas', date: today(), time: '12:00', tests: ['glucosa'] }), a(6, { name: 'Rubén Demo Mora', date: ago(3), time: '08:30', tests: ['lipidos'] }), a(7, { name: 'Celia Demo Luna', date: ago(8), time: '09:00', status: 'novino' }), ...[8, 9].map(k => a(k, { name: 'Paciente Demo ' + k, date: ago(k + 2), time: '10:00', status: 'atendida' }))];
  };
  F.demoDesk = (orders, ago) => orders.forEach((o, i) => {
    if (C.hasHiv(o, cat())) o.hiv = { at: o.createdAt, how: 'papel', by: 'DEMO', delivery: i % 2 ? 'persona' : 'whatsapp' };
    if (o.status !== 'Completado') return;
    const late = i % 11 === 4 && o.date < ago(8), slow = o.tests.includes('urocultivo') ? 2 : 0;
    if (late || slow) o.completedAt = C.plusDays(o.date, late ? slow + 4 : slow) + o.completedAt.slice(10);
    if (late && i % 3) o.lateReason = LATE[i % 5];
    if (i % 40 === 7) o.redraws = [{ at: o.createdAt, reason: BAD[i % 3], by: 'DEMO', takenAt: o.createdAt }];
  });

  F.sheetLoad = async () => { setTimeout(() => { try { F.registerDevice(); } catch (e) { console.error(e); } }, 1500); const s = await kvGet('sheet'); if (s && s.date) { sheet = s; F.visitRedraw(); } };
})();
