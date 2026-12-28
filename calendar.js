/*
 * Zigma Laboratorios — the calendar: how busy each day is, free times when booking, blocked time and opening hours
 * (loaded after biz.js; uses its globals and window.Features). Every "is it free?" answer comes from core.js: slotCheck, freeTimes, dayLoad.
 */
(function () {
  'use strict';
  const F = window.Features, $ = id => document.getElementById(id), today = () => localDateStr(), S = () => F.S(), val = id => ($(id)?.value || '').trim();
  const { plural, names, dayText, field, INP, MAIN, SOFT, done } = F.kit;
  const appts = () => state.appointments = state.appointments || [], appt = id => appts().find(a => a.id === id), order = id => state.orders.find(o => o.id === id);
  const D3 = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'], WEEK = [1, 2, 3, 4, 5, 6, 0], DAYS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
  const wd = d => new Date(d + 'T12:00:00').getDay(), nowTime = () => new Date().toTimeString().slice(0, 5), h12 = t => t.replace(/^0/, '');
  const monday = d => C.plusDays(d, -((wd(d) + 6) % 7)), after = d => d === today() ? nowTime() : '', warn = (m, id) => { showToast(m, 'warning'); if (id && $(id)) $(id).focus(); return false; };
  const small = 'px-3 py-2 rounded-lg text-sm font-semibold';
  let day = '', view = 'dia';
  const cur = () => day || today();

  // ==================== WHY A TIME DOES NOT WORK ====================
  F.slotWhy = function (x) {
    const r = C.slotCheck(appts(), S(), x), h = C.dayHours(S(), x.date), R = C.agendaRules(S());
    if (x.time && x.date === today() && x.time < nowTime() && !x.keep) return 'Esa hora ya pasó.';
    return r.ok ? '' : r.why === 'cerrado' ? `El ${dayText(x.date)} no abre.` : r.why === 'fuera' ? `Queda fuera del horario de ese día: ${h12(h.open)} a ${h12(h.close)}.` : r.why === 'descanso' ? `Se junta con el descanso: ${h12(R.breakFrom)} a ${h12(R.breakTo)}.`
      : r.why === 'bloqueado' ? `Ese horario está bloqueado: ${r.with.join(', ')}.` : `Ya está ocupado con ${r.with.join(' y ')}.`;
  };
  /** Free hours under the date in the booking form. put(date, time) writes the choice in the form. */
  F.freePanel = function (box, x, put) {
    if (!box || !x.date) { if (box) box.innerHTML = ''; return; }
    const f = C.freeTimes(appts(), S(), x.date, Object.assign({}, x, { after: after(x.date) })), L = C.dayLoad(appts(), S(), x.date), why = F.slotWhy(x), n = f.length ? null : C.nextFree(appts(), S(), x.date < today() ? today() : x.date, Object.assign({}, x, { after: after(x.date) }));
    box.innerHTML = `${why ? `<p class="text-sm font-semibold text-rose-700 mb-1" role="status">${esc(why)}</p>` : ''}${f.length ? `<p class="text-sm text-slate-700 mb-1">Horas libres (${L.pct}% ocupado ese día):</p><div class="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto">${f.map(t => `<button type="button" data-t="${t}" aria-pressed="${t === x.time}" class="${small} border ${t === x.time ? 'bg-brand-700 border-brand-700 text-white' : 'bg-white border-teal-300 text-teal-900 hover:bg-teal-50'}">${h12(t)}</button>`).join('')}</div>`
      : `<p class="text-sm text-slate-700">Ese día no hay espacio.${n ? ` <button type="button" data-d="${n.date}" data-t="${n.time}" class="underline font-semibold text-brand-700 py-1">Usar el primero libre: ${esc(dayText(n.date))}, ${h12(n.time)}</button>` : ''}</p>`}`;
    box.querySelectorAll('button').forEach(b => { b.onclick = () => put(b.dataset.d || x.date, b.dataset.t); });
  };
  F.minsOptions = m => [...new Set([10, 15, 20, 30, 45, 60, 90, 120, 180, m])].filter(Boolean).sort((a, b) => a - b).map(n => `<option value="${n}" ${n === m ? 'selected' : ''}>${n < 60 ? `${n} min` : n % 60 ? `${Math.floor(n / 60)} h ${n % 60} min` : `${n / 60} h`}</option>`).join('');

  // ==================== THE CALENDAR ====================
  const tone = p => p == null ? 'bg-slate-100 text-slate-500' : p >= 75 ? 'bg-brand-700 text-white' : p >= 40 ? 'bg-teal-300 text-teal-950' : p > 0 ? 'bg-teal-100 text-teal-950' : 'bg-white text-slate-700';
  const end = (a, r) => { const [h, m] = a.time.split(':').map(Number), t = h * 60 + m + C.apptMins(a, r); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; };
  function chip(a, L) {
    const r = C.agendaRules(S()), bad = L.clash.includes(a), st = a.status, cls = st === 'bloqueo' ? 'bg-slate-200 border-slate-300 text-slate-800' : bad ? 'bg-rose-50 border-rose-500 text-rose-950' : st === 'atendida' ? 'bg-slate-50 border-slate-200 text-slate-600' : st === 'espera' ? 'bg-amber-50 border-amber-400 text-amber-950' : 'bg-teal-50 border-teal-400 text-teal-950';
    return `<button type="button" onclick="Features.apptOpen('${esc(a.id)}')" class="text-left border-l-4 border rounded-lg px-3 py-2 text-sm ${cls}"><span class="font-semibold">${a.allDay ? 'Todo el día' : a.time ? `${h12(a.time)} a ${end(a, r)}` : 'Sin hora'}</span> ${st === 'bloqueo' ? '<i class="fa-solid fa-ban"></i> ' : a.home ? '<i class="fa-solid fa-house" title="A domicilio"></i> ' : ''}${esc(a.name)}${st === 'atendida' ? ' <i class="fa-solid fa-check" title="Atendido"></i>' : st === 'espera' ? ' (ya llegó)' : ''}${bad ? ' <strong>empalmada</strong>' : ''}</button>`;
  }
  function dayPanel(d) {
    const L = C.dayLoad(appts(), S(), d), past = d < today(), free = past ? [] : C.freeTimes(appts(), S(), d, { after: after(d) }), usual = C.usualWalkins(state.orders, d, today()), R = C.agendaRules(S()), at = a => Number(a.time.slice(0, 2)), inHours = new Set(L.hours.map(h => h.hour));
    const all = L.items.concat(L.blocks.filter(b => !b.allDay)).sort((a, b) => a.time.localeCompare(b.time)), out = all.filter(a => !inHours.has(at(a))), nx = !past && !free.length ? C.nextFree(appts(), S(), d, { after: after(d) }) : null;
    const rows = L.hours.map(h => {
      const items = all.filter(a => at(a) === h.hour), fr = free.filter(t => Number(t.slice(0, 2)) === h.hour), n = usual && !past && usual.hours[h.hour], gone = past || (d === today() && h.hour < Number(nowTime().slice(0, 2)));
      return `<div class="flex gap-3 py-2 border-t border-slate-100"><div class="w-14 shrink-0 text-right"><p class="text-sm font-bold ${gone ? 'text-slate-500' : 'text-slate-900'}">${h.hour}:00</p><div class="h-1.5 rounded-full bg-slate-200 mt-1 overflow-hidden" role="img" aria-label="${h.pct == null ? 'cerrado' : h.pct + '% ocupado'}"><div class="h-1.5 bg-brand-700" style="width:${h.pct || 0}%"></div></div></div>
        <div class="flex-1 min-w-0"><div class="flex flex-wrap gap-1.5">${items.map(a => [a.time, chip(a, L)]).concat(fr.map(t => [t, `<button type="button" onclick="Features.apptAt('${d}','${t}')" aria-label="Agendar a las ${h12(t)}" class="border border-dashed border-slate-400 rounded-lg px-3 py-2 text-sm text-slate-700 hover:bg-teal-50 hover:border-teal-500">+ ${h12(t)}</button>`])).sort((a, b) => a[0].localeCompare(b[0])).map(x => x[1]).join('')}${!items.length && !fr.length ? `<span class="text-sm text-slate-500 py-1">${h.pct == null ? 'No se atiende' : gone ? 'Nada agendado' : h.pct ? 'Ocupado' : 'Sin espacio completo'}</span>` : ''}</div>${n ? `<p class="text-xs text-slate-600 mt-1">Suelen llegar ${n} sin cita.</p>` : ''}</div></div>`;
    }).join('');
    return `<div class="flex flex-wrap items-center justify-between gap-2 mb-2"><div><h4 class="font-bold text-slate-900 text-lg first-letter:uppercase">${esc(dayText(d))}</h4><p class="text-sm text-slate-700">${!L.open ? 'No abre' : L.blocked ? 'Bloqueado todo el día' : `${plural(L.count, 'cita')} · ${L.pct}% ocupado${past ? '' : free.length ? ` · primera hora libre: <strong>${h12(free[0])}</strong>` : ` · <strong>sin espacio</strong>${nx ? `. Lo más próximo: ${esc(dayText(nx.date))}, ${h12(nx.time)}` : ''}`}`}</p></div>
      <div class="flex flex-wrap gap-2">${past ? '' : `<button type="button" class="${MAIN} !px-3 !py-2" onclick="Features.apptAt('${d}','')">Nueva cita</button><button type="button" class="${SOFT} !px-3 !py-2" onclick="Features.blockTime('${d}')">Bloquear</button>`}${L.count ? `<button type="button" class="${SOFT} !px-3 !py-2" onclick="Features.calPrint('${d}')"><i class="fa-solid fa-print"></i> Imprimir</button>` : ''}</div></div>
      ${L.blocks.filter(b => b.allDay).map(b => `<div class="mb-2">${chip(b, L)}</div>`).join('')}
      ${L.noTime.length ? `<div class="flex flex-wrap items-center gap-1.5 mb-2"><span class="text-sm text-slate-700">Falta poner hora:</span>${L.noTime.map(a => chip(a, L)).join('')}</div>` : ''}
      ${out.length ? `<div class="flex flex-wrap items-center gap-1.5 mb-2"><span class="text-sm text-slate-700">Fuera de horario:</span>${out.map(a => chip(a, L)).join('')}</div>` : ''}${rows}
      ${L.open && usual ? `<p class="text-xs text-slate-600 mt-2">"Suelen llegar" es el promedio de las últimas ${usual.weeks} semanas. No aparta lugar.</p>` : ''}`;
  }
  function weekPanel(ds) {
    const Ls = ds.map(d => C.dayLoad(appts(), S(), d)), hs = Ls.flatMap(l => l.hours.map(h => h.hour)); if (!hs.length) return '<p class="text-sm text-slate-600">Esta semana no abre.</p>';
    const rows = []; for (let h = Math.min(...hs); h <= Math.max(...hs); h++) rows.push(`<div class="text-xs text-slate-700 text-right pr-1 self-center">${h}:00</div>${Ls.map(l => { const c = l.hours.find(x => x.hour === h), p = !c || l.blocked ? null : c.pct, n = c ? c.count : 0; return `<button type="button" onclick="Features.calGo('${l.date}','dia')" aria-label="${dayText(l.date)}, ${h}:00: ${p == null ? 'cerrado' : `${plural(n, 'cita')}, ${p}% ocupado`}" class="h-10 rounded border border-slate-200 text-sm font-semibold ${tone(p)}">${p == null ? '' : n || (p ? '·' : '')}</button>`; }).join('')}`);
    return `<div class="grid gap-1" style="grid-template-columns:2.75rem repeat(7,minmax(0,1fr))">${rows.join('')}</div><div class="flex flex-wrap gap-3 text-xs text-slate-700 mt-3">${[[0, 'Libre'], [20, 'Algo ocupado'], [50, 'A la mitad'], [90, 'Casi lleno'], [null, 'Cerrado']].map(([p, t]) => `<span class="flex items-center gap-1"><span class="w-4 h-4 rounded border border-slate-300 ${tone(p)}"></span>${t}</span>`).join('')}</div><p class="text-xs text-slate-600 mt-1">El número es cuántas citas empiezan en esa hora. Toque una para ver el día.</p>`;
  }
  /** Two devices can book the same place without internet. It is said until one of them moves. */
  function clashes() {
    const ds = [...new Set(appts().filter(a => a.status === 'cita' && a.date >= today()).map(a => a.date))].sort();
    return ds.map(d => ({ d, l: C.dayLoad(appts(), S(), d).clash.filter(a => a.status === 'cita') })).filter(x => x.l.length > 1);
  }
  F.calendarHTML = function () {
    const d = cur(), m = monday(d), ds = Array.from({ length: 7 }, (_, i) => C.plusDays(m, i)), bad = clashes(), tab = (k, t) => `<button type="button" onclick="Features.calGo('${d}','${k}')" aria-pressed="${view === k}" class="${small} ${view === k ? 'bg-brand-700 text-white' : 'bg-slate-100 text-slate-800'}">${t}</button>`;
    return `<section class="bg-white rounded-2xl border border-slate-200 shadow-sm p-3 sm:p-5">
      ${!S().agenda ? `<p class="mb-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 text-sm px-3 py-2">El calendario supone que abre de 7:00 a 15:00 y atiende a una persona cada 15 minutos. <button type="button" class="underline font-semibold" onclick="Features.agendaHours()">Poner mi horario</button></p>` : ''}
      ${bad.map(x => `<p class="mb-3 rounded-xl bg-rose-50 border border-rose-300 text-rose-950 text-sm px-3 py-2"><strong>Citas empalmadas</strong> el ${esc(dayText(x.d))}: ${esc(x.l.map(a => `${a.name} (${h12(a.time)})`).join(', '))}. <button type="button" class="underline font-semibold" onclick="Features.calGo('${x.d}','dia')">Ver</button></p>`).join('')}
      <div class="flex flex-wrap items-center justify-between gap-2 mb-3"><div class="flex items-center gap-1"><button type="button" aria-label="Semana anterior" class="${small} bg-slate-100" onclick="Features.calGo('${C.plusDays(d, -7)}')"><i class="fa-solid fa-chevron-left"></i></button><button type="button" class="${small} bg-slate-100 text-slate-800" onclick="Features.calGo('${today()}')">Hoy</button><button type="button" aria-label="Semana siguiente" class="${small} bg-slate-100" onclick="Features.calGo('${C.plusDays(d, 7)}')"><i class="fa-solid fa-chevron-right"></i></button><input type="date" aria-label="Ir a un día" value="${d}" onchange="if(this.value)Features.calGo(this.value)" class="px-2 py-1.5 rounded-lg border border-slate-300 text-sm bg-white w-36"></div>
        <div class="flex items-center gap-1">${tab('dia', 'Día')}${tab('semana', 'Semana')}<button type="button" class="${small} text-brand-700 underline" onclick="Features.agendaHours()">Horario</button></div></div>
      <div class="grid gap-1 mb-4" style="grid-template-columns:${view === 'semana' ? '2.75rem ' : ''}repeat(7,minmax(0,1fr))">${view === 'semana' ? '<span></span>' : ''}${ds.map(x => { const L = C.dayLoad(appts(), S(), x), off = !L.open || L.blocked; return `<button type="button" onclick="Features.calGo('${x}')" aria-pressed="${x === d}" aria-label="${dayText(x)}: ${off ? 'cerrado' : `${plural(L.count, 'cita')}, ${L.pct}% ocupado`}" class="rounded-xl border-2 px-0.5 py-2 text-center ${x === d ? 'border-brand-700 bg-teal-50' : 'border-transparent bg-slate-50 hover:bg-slate-100'}"><span class="block text-xs text-slate-600">${D3[wd(x)]}</span><span class="block text-lg font-extrabold ${x === today() ? 'text-brand-700' : 'text-slate-900'}">${Number(x.slice(8))}</span>${off ? '<span class="block text-[11px] text-slate-500">cerrado</span>' : `<span class="block h-1.5 mx-1 rounded-full bg-slate-200 overflow-hidden"><span class="block h-1.5 bg-brand-700" style="width:${L.pct}%"></span></span><span class="block text-[11px] text-slate-700 mt-0.5">${L.count ? `${L.count}<span class="hidden sm:inline"> ${L.count === 1 ? 'cita' : 'citas'}</span>` : '<span class="hidden sm:inline">libre</span>&nbsp;'}</span>`}</button>`; }).join('')}</div>
      ${view === 'semana' ? weekPanel(ds) : dayPanel(d)}</section>`;
  };
  F.calGo = function (d, v) { day = d; if (v) view = v; F.renderDesk(); };
  F.apptAt = (d, t) => F.apptNew({ date: d, time: t });
  F.calLine = function () {
    const L = C.dayLoad(appts(), S(), today()); if (!L.open || !L.count) return ''; const f = C.freeTimes(appts(), S(), today(), { after: nowTime() });
    return `${L.pct}% del día ocupado${f.length ? `, libre a las ${h12(f[0])}` : ''}`;
  };
  F.apptOpen = function (id) {
    const a = appt(id); if (!a) return; const x = esc(id), act = (fn, t, main) => `<button type="button" class="${main ? MAIN : SOFT} w-full text-left" onclick="document.getElementById('fm-cancel').click(); Features.${fn}">${t}</button>`;
    if (a.status === 'bloqueo') { openConfirmModal('Quitar bloqueo', `${a.name}: ${dayText(a.date)}${a.allDay ? ', todo el día' : `, ${h12(a.time)} a ${end(a, C.agendaRules(S()))}`}. Ese tiempo queda libre para citas.`, () => { state.appointments = appts().filter(b => b.id !== id); done('Bloqueo quitado.'); }, 'Quitar'); return; }
    F.modal(a.name, `<p class="text-sm text-slate-700">${esc(dayText(a.date))}${a.time ? `, ${h12(a.time)} a ${end(a, C.agendaRules(S()))}` : ', sin hora'}${a.phone ? ` · ${esc(a.phone)}` : ''}</p>${a.home ? `<p class="text-sm mt-1"><i class="fa-solid fa-house"></i> A domicilio${a.address ? `: ${esc(a.address)}` : '. Falta la dirección.'}</p>` : ''}${(a.tests || []).length ? `<p class="text-sm mt-1">${esc(names(a.tests).join(', '))}</p>` : ''}${a.note ? `<p class="text-sm mt-1">${esc(a.note)}</p>` : ''}
      <div class="space-y-2 mt-4">${a.status === 'atendida' ? (a.orderId && order(a.orderId) ? act(`quoteSee('${esc(a.orderId)}')`, 'Ver su orden', true) : '') : `${act(`attend('${x}')`, a.forOrder ? 'Ya se tomó la muestra' : 'Atender', true)}${a.status === 'cita' && a.date === today() && !a.home ? act(`apptArrived('${x}')`, 'Ya llegó') : ''}${act(`apptEdit('${x}')`, 'Cambiar día, hora o estudios')}${a.phone && a.status === 'cita' ? act(`apptRemind('${x}')`, '<i class="fa-brands fa-whatsapp"></i> Confirmar por WhatsApp') : ''}${a.date <= today() ? act(`apptGone('${x}')`, 'No vino') : ''}`}</div>`, () => {}, 'Cerrar'); $('fm-cancel').classList.add('hidden');
  };
  F.calPrint = function (d) {
    const L = C.dayLoad(appts(), S(), d), R = C.agendaRules(S()), l = L.items.concat(L.blocks).filter(a => a.time).sort((a, b) => a.time.localeCompare(b.time)).concat(L.noTime);
    F.printHTML(`${F.kit.CSS}<div class="bz"><h1>${esc(S().labName)}</h1><h2>Agenda del ${esc(dayText(d))}</h2><table><thead><tr><th>Hora</th><th>Nombre</th><th>Teléfono</th><th>Estudios y nota</th></tr></thead><tbody>${l.map(a => `<tr><td>${a.time ? `${h12(a.time)} a ${end(a, R)}` : 'Sin hora'}</td><td>${esc(a.name)}${a.home ? `<br>A domicilio: ${esc(a.address || 'falta la dirección')}` : ''}</td><td>${esc(a.phone || '')}</td><td>${esc([names(a.tests).join(', '), a.note].filter(Boolean).join('. '))}</td></tr>`).join('')}</tbody></table><p style="margin-top:3mm">Uso interno. Tiene datos de pacientes: no lo deje a la vista.</p></div>`);
  };

  // ==================== BLOCKED TIME AND OPENING HOURS ====================
  F.blockTime = function (d) {
    F.modal('Bloquear tiempo', `<div class="space-y-3"><p class="text-sm text-slate-700">Para vacaciones, días festivos, una junta o el mantenimiento de un equipo.</p>${field('Motivo', `<input id="bk-why" type="text" maxlength="80" autocomplete="off" placeholder="Ej. Día festivo" class="${INP}">`)}<div class="grid grid-cols-2 gap-3">${field('Día', `<input id="bk-date" type="date" min="${today()}" value="${esc(d || today())}" class="${INP}">`)}${field('Hasta el día', `<input id="bk-to" type="date" min="${today()}" value="${esc(d || today())}" class="${INP}">`)}</div>
      <label class="flex items-center gap-2 text-sm font-semibold"><input id="bk-all" type="checkbox" class="w-4 h-4" checked> Todo el día</label><div id="bk-hours" class="hidden grid grid-cols-2 gap-3">${field('Desde', `<input id="bk-from" type="time" step="300" class="${INP}">`)}${field('Hasta', `<input id="bk-end" type="time" step="300" class="${INP}">`)}</div></div>`, () => {
      const a = val('bk-date'), b = val('bk-to') || a, all = $('bk-all').checked, f = val('bk-from'), e = val('bk-end'), name = val('bk-why'), m = t => Number(t.slice(0, 2)) * 60 + Number(t.slice(3)); if (!name) return warn('Escriba el motivo.', 'bk-why');
      if (!a || a < today()) return warn('Elija el día, de hoy en adelante.', 'bk-date'); if (b < a) return warn('El último día debe ser igual o después del primero.', 'bk-to'); if (C.plusDays(a, 60) < b) return warn('Se pueden bloquear hasta 60 días seguidos.', 'bk-to'); if (!all && (!f || !e || e <= f)) return warn('Escriba desde y hasta qué hora.', 'bk-from');
      const add = []; for (let x = a; x <= b; x = C.plusDays(x, 1)) if (C.dayHours(S(), x)) add.push(Object.assign({ id: C.randomId('cit'), status: 'bloqueo', name, date: x, time: all ? '' : f, tests: [], createdAt: new Date().toISOString() }, all ? { allDay: true } : { mins: m(e) - m(f) }));
      if (!add.length) return warn('Esos días ya están marcados como cerrados.', 'bk-date');
      const hit = add.reduce((n, k) => n + appts().filter(p => p.status === 'cita' && p.date === k.date && (all || (p.time && m(p.time) < m(e) && m(p.time) + C.apptMins(p, C.agendaRules(S())) > m(f)))).length, 0); appts().push(...add); day = a;
      done(hit ? `Bloqueado. Ojo: hay ${plural(hit, 'cita')} en ese tiempo. Avise y cámbiela${hit === 1 ? '' : 's'}.` : 'Tiempo bloqueado.');
    }, 'Bloquear');
    $('bk-all').onchange = () => $('bk-hours').classList.toggle('hidden', $('bk-all').checked); $('bk-date').onchange = () => { if (val('bk-to') < val('bk-date')) $('bk-to').value = val('bk-date'); }; $('bk-why').focus();
  };
  F.agendaHours = function () {
    const s = S(), r = C.agendaRules(s), shut = C.closedDays(s), h = i => C.dayHours(Object.assign({}, s, { closedDays: [] }), C.plusDays('2026-12-20', i)); // 2026-12-20 is a Sunday
    F.modal('Horario de citas', `<div class="space-y-4"><div><p class="text-sm font-semibold text-slate-800 mb-1">¿Cuándo se atiende?</p>${WEEK.map(i => `<div class="flex items-center gap-2 py-1"><label class="flex items-center gap-2 text-sm w-28"><input type="checkbox" class="w-4 h-4" id="hr-on-${i}" ${shut.includes(i) ? '' : 'checked'}> ${DAYS[i]}</label><input id="hr-a-${i}" type="time" step="300" aria-label="${DAYS[i]}, abre" value="${h(i).open}" class="px-2 py-1.5 rounded-lg border border-slate-300 text-sm"><span class="text-sm">a</span><input id="hr-b-${i}" type="time" step="300" aria-label="${DAYS[i]}, cierra" value="${h(i).close}" class="px-2 py-1.5 rounded-lg border border-slate-300 text-sm"></div>`).join('')}</div>
      <div class="grid grid-cols-2 gap-3">${field('Tiempo por cita', `<select id="hr-slot" class="${INP}">${F.minsOptions(r.slot).replace(/<option value="(90|120|180)".*?<\/option>/g, '')}</select>`)}${field('Toma a domicilio', `<select id="hr-home" class="${INP}">${F.minsOptions(r.home)}</select>`)}</div>
      ${field('¿Cuántas personas toman muestras a la vez?', `<input id="hr-n" type="number" min="1" max="9" value="${r.atOnce}" class="${INP}">`)}<p class="text-xs text-slate-600 !mt-1">Si está sola, 1. Entonces una toma a domicilio ocupa todo ese tiempo.</p>
      <div class="grid grid-cols-2 gap-3">${field('Descanso desde (opcional)', `<input id="hr-ba" type="time" step="300" value="${r.breakFrom}" class="${INP}">`)}${field('Hasta', `<input id="hr-bb" type="time" step="300" value="${r.breakTo}" class="${INP}">`)}</div></div>`, () => {
      const hours = {}, closed = []; let bad = -1; WEEK.forEach(i => { const a = val(`hr-a-${i}`), b = val(`hr-b-${i}`); if (!$(`hr-on-${i}`).checked) { closed.push(i); if (a && b && a < b) hours[i] = { open: a, close: b }; return; } if (!a || !b || a >= b) { if (bad < 0) bad = i; return; } hours[i] = { open: a, close: b }; });
      if (bad >= 0) return warn(`Revise ${DAYS[bad].toLowerCase()}: la hora de cierre debe ser después de la de abrir.`, `hr-a-${bad}`); if (closed.length === 7) return warn('Deje al menos un día abierto.');
      const n = Math.round(Number(val('hr-n'))), a = val('hr-ba'), b = val('hr-bb'); if (!(n >= 1 && n <= 9)) return warn('Escriba de 1 a 9 personas.', 'hr-n'); if (!!a !== !!b || (a && a >= b)) return warn('Escriba el descanso completo, o déjelo vacío.', 'hr-ba');
      state.settings.agenda = { slot: Number(val('hr-slot')), home: Number(val('hr-home')), atOnce: n, breakFrom: a, breakTo: b, hours }; state.settings.closedDays = closed.sort(); done('Horario guardado.');
    }, 'Guardar', false);
  };

  // ==================== HOME VISITS ALREADY REGISTERED: give them an hour ====================
  const visitOf = id => appts().find(a => a.forOrder === id && (a.status === 'cita' || a.status === 'espera'));
  F.visitWhen = o => { const a = visitOf(o.id); return a ? `${dayText(a.date)}${a.time ? ` a las ${h12(a.time)}` : ''}` : ''; };
  F.visitHour = function (id) {
    const o = order(id), a = visitOf(id); if (!o) return; if (a) { F.apptEdit(a.id); return; }
    F.apptNew({ name: o.patientName, phone: o.phone, tests: o.tests, home: true, address: o.address, note: o.fastingNote, date: o.date >= today() ? o.date : today(), forOrder: id });
  };
  F.visitTaken = function (a) { a.status = 'atendida'; a.orderId = a.forOrder; done('Toma hecha.'); if (order(a.forOrder)) F.quoteSee(a.forOrder); };
  /** The order was cancelled or deleted: its place in the calendar is free again. */
  F.orderGone = id => { const a = visitOf(id); if (a) a.status = 'cancelada'; };

  F.demoCalendar = function () {
    const out = [], shut = C.closedDays(S()), N = ['Alma', 'Bruno', 'Clara', 'Darío', 'Elsa', 'Fabián', 'Gema', 'Hugo'], T = ['07:15', '07:30', '07:45', '08:15', '08:30', '09:00', '10:15', '11:00'], t = [['bh'], ['glucosa'], ['qs6'], ['ego'], ['lipidos'], ['tiroideo'], ['hba1c'], ['bh', 'ego']];
    for (let i = 0, d = today(), k = 0; k < 6; i++, d = C.plusDays(today(), i)) { if (shut.includes(wd(d))) continue; const n = [3, 7, 4, 2, 6, 1][k++]; for (let j = 0; j < n; j++) out.push({ id: `cit_demo_c${k}${j}`, name: `${N[(j + k) % 8]} Demo`, phone: `22810099${k}${j}`, date: d, time: T[(j + k) % 8], mins: 15, tests: t[(j + k) % 8], note: '', status: 'cita', createdAt: new Date().toISOString() }); if (k === 3) out.push({ id: 'cit_demo_h', name: 'Visita Demo', phone: '2281009990', date: d, time: '12:00', mins: 60, home: true, address: 'Calle Demo 12', tests: ['qs6'], note: '', status: 'cita', createdAt: new Date().toISOString() }); if (k === 4) out.push({ id: 'cit_demo_b', name: 'Junta demo', date: d, time: '12:00', mins: 90, tests: [], status: 'bloqueo', createdAt: new Date().toISOString() }); }
    return out;
  };
})();
