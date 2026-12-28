/*
 * Zigma Laboratorios — optional cloud sync (Firebase Auth + Firestore), per record.
 *
 * - Off until a firebaseConfig is saved in Configuración. The app works fully without it.
 * - One Firestore document per record: labs/{uid}/records/{collection__id}
 *   { col, id, u, del, d, data(JSON string), su(serverTimestamp) }
 * - Push: the app's outbox (records changed on this device). Pull: documents with
 *   su >= last pull, merged with the same core.merge() used for JSON files.
 * - Private: email/password login; firestore.rules lets only that user read/write.
 * Classic script with dynamic import() so the app still opens from file:// and offline.
 */
(function () {
  'use strict';
  const FB = 'https://www.gstatic.com/firebasejs/11.6.1/';
  const CFG_KEY = 'ikal_fb_config';
  let fb = null, app = null, auth = null, db = null, user = null, unsub = null, pushTimer = null, pushing = false;

  const App = () => window.IkalApp;
  const status = (k, t) => App() && App().status(k, t);
  const val = id => (document.getElementById(id) || {}).value || '';
  const toast = (m, t) => typeof showToast === 'function' && showToast(m, t);

  function readConfig() {
    try {
      const raw = localStorage.getItem(CFG_KEY);
      if (raw) return JSON.parse(raw);
      if (typeof __firebase_config !== 'undefined') return JSON.parse(__firebase_config);
    } catch (e) { console.warn('Bad firebase config', e); }
    return null;
  }

  function parseConfigText(text) {
    // Accepts pure JSON or the JS snippet the Firebase console shows (const firebaseConfig = {...};)
    const m = String(text).match(/\{[\s\S]*\}/);
    if (!m) throw new Error('No encontré { ... }');
    let body = m[0];
    try { return JSON.parse(body); } catch (e) {}
    body = body.replace(/([{,]\s*)([A-Za-z_][\w]*)\s*:/g, '$1"$2":').replace(/'/g, '"').replace(/,\s*}/g, '}');
    return JSON.parse(body);
  }

  async function load() {
    if (fb) return fb;
    const [a, au, fs] = await Promise.all([
      import(FB + 'firebase-app.js'), import(FB + 'firebase-auth.js'), import(FB + 'firebase-firestore.js')
    ]);
    fb = { ...a, ...au, ...fs };
    return fb;
  }

  const lastPullKey = () => `ikal_lastpull_${user && user.uid}`;
  const docId = (col, id) => encodeURIComponent(`${col}__${id}`);

  async function start() {
    const cfg = readConfig();
    if (!cfg) { status('local', `Guardado en este equipo (${App().meta().deviceCode}) · nube no configurada`); return; }
    if (!navigator.onLine) status('local', 'Sin internet · guardando en este equipo');
    try {
      await load();
      if (!app) {
        app = fb.initializeApp(cfg);
        auth = fb.getAuth(app);
        db = fb.getFirestore(app);
        await fb.setPersistence(auth, fb.browserLocalPersistence).catch(() => {});
        fb.onAuthStateChanged(auth, u => {
          user = u;
          if (unsub) { unsub(); unsub = null; }
          if (!u) { status('local', 'Nube configurada · inicia sesión en Configuración'); return; }
          status('busy', 'Conectando con la nube…');
          listen();
          pushSoon(0);
        });
      }
    } catch (e) {
      console.warn('Cloud start failed', e);
      status('local', navigator.onLine ? 'No se pudo conectar a la nube (se reintentará)' : 'Sin internet · guardando en este equipo');
    }
  }

  function listen() {
    const since = Number(localStorage.getItem(lastPullKey()) || 0);
    const q = fb.query(
      fb.collection(db, 'labs', user.uid, 'records'),
      fb.where('su', '>=', fb.Timestamp.fromMillis(since)),
      fb.orderBy('su')
    );
    unsub = fb.onSnapshot(q, { includeMetadataChanges: false }, snap => {
      const rows = []; let maxSu = since;
      snap.docChanges().forEach(ch => {
        if (ch.type === 'removed') return;
        const d = ch.doc.data({ serverTimestamps: 'none' });
        if (!d.su) return; // our own write still pending
        maxSu = Math.max(maxSu, d.su.toMillis());
        try { rows.push(d.del ? { col: d.col, id: d.id, u: d.u, deleted: true } : { col: d.col, id: d.id, u: d.u, data: JSON.parse(d.data) }); }
        catch (e) { console.warn('Bad cloud row', ch.doc.id); }
      });
      if (rows.length) App().applyRows(rows);
      if (maxSu > since) localStorage.setItem(lastPullKey(), String(maxSu));
      if (!snap.metadata.fromCache) status('ok', `Nube sincronizada · ${new Date().toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}`);
    }, err => {
      console.warn('Cloud listen error', err);
      status('error', err.code === 'permission-denied' ? 'Nube: permiso denegado (revisa firestore.rules)' : 'Nube: error de conexión, se reintentará');
      setTimeout(() => { if (user && !unsub) listen(); }, 15000);
      unsub = null;
    });
  }

  function pushSoon(ms) { clearTimeout(pushTimer); pushTimer = setTimeout(push, ms == null ? 1500 : ms); }

  async function push() {
    if (!user || !db || pushing) return;
    const keys = App().pendingKeys();
    if (!keys.length) return;
    if (!navigator.onLine) { status('local', `Sin internet · ${keys.length} cambio(s) esperando`); return; }
    pushing = true;
    status('busy', `Subiendo ${keys.length} cambio(s)…`);
    try {
      const rows = App().extract(keys);
      // One write per record (not a batch): firestore.rules rejects a write whose `u` is older
      // than the cloud copy, and that must not block the other records.
      for (let i = 0; i < rows.length; i += 100) {
        const chunk = rows.slice(i, i + 100);
        const res = await Promise.allSettled(chunk.map(r => fb.setDoc(fb.doc(db, 'labs', user.uid, 'records', docId(r.col, r.id)), {
          col: r.col, id: r.id, u: r.u || 0, del: !!r.deleted, d: App().meta().deviceId,
          data: r.deleted ? '' : JSON.stringify(r.data), su: fb.serverTimestamp()
        })));
        const done = [];
        for (let j = 0; j < chunk.length; j++) {
          if (res[j].status === 'fulfilled') { done.push(chunk[j]); continue; }
          const err = res[j].reason;
          if (err && err.code === 'permission-denied') {
            // Stale (cloud already has a newer version, which the listener delivers)? Then it's done.
            const cur = await fb.getDoc(fb.doc(db, 'labs', user.uid, 'records', docId(chunk[j].col, chunk[j].id))).catch(() => null);
            if (cur && cur.exists() && (cur.data().u || 0) > (chunk[j].u || 0)) { done.push(chunk[j]); continue; }
          }
          throw err;
        }
        App().ack(done);
      }
      status('ok', `Nube sincronizada · ${new Date().toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}`);
    } catch (e) {
      console.warn('Cloud push failed', e);
      status('error', 'No se pudo subir; se reintentará');
      pushSoon(20000);
    } finally {
      pushing = false;
      if (App().pendingKeys().length) pushSoon();
    }
  }

  window.addEventListener('online', () => { start(); pushSoon(500); });
  window.addEventListener('offline', () => status('local', 'Sin internet · guardando en este equipo'));

  window.IkalCloud = {
    start,
    schedulePush: () => pushSoon(),
    syncNow: async () => {
      if (!readConfig()) { toast('Primero pega la configuración de Firebase.', 'warning'); return; }
      if (!user) { toast('Inicia sesión para sincronizar.', 'warning'); return; }
      await push();
      if (unsub) { unsub(); unsub = null; } listen();
    },
    saveConfig: () => {
      try {
        const cfg = parseConfigText(val('cloud-config'));
        if (!cfg.apiKey || !cfg.projectId) throw new Error('Faltan apiKey / projectId');
        localStorage.setItem(CFG_KEY, JSON.stringify(cfg));
        toast('Configuración guardada. Recargando…');
        setTimeout(() => location.reload(), 800);
      } catch (e) { toast('Configuración inválida: ' + e.message, 'error'); }
    },
    signIn: async () => {
      try {
        await start(); if (!auth) throw new Error('Nube no configurada');
        await fb.signInWithEmailAndPassword(auth, val('cloud-email').trim(), val('cloud-pass'));
        document.getElementById('cloud-pass').value = '';
        App().queueAll(); // upload what this device has; older copies are rejected by the rules
        pushSoon(0);
        toast('Sesión iniciada. Sincronizando…');
      } catch (e) { toast('No se pudo iniciar sesión: ' + (e.code || e.message), 'error'); }
    },
    signUp: async () => {
      try {
        await start(); if (!auth) throw new Error('Nube no configurada');
        await fb.createUserWithEmailAndPassword(auth, val('cloud-email').trim(), val('cloud-pass'));
        document.getElementById('cloud-pass').value = '';
        App().queueAll(); // first device seeds the cloud with everything it has
        pushSoon(0);
        toast('Cuenta creada. Subiendo tus datos a la nube…');
      } catch (e) { toast('No se pudo crear la cuenta: ' + (e.code || e.message), 'error'); }
    },
    signOut: async () => { if (auth) await fb.signOut(auth); toast('Sesión cerrada. Los datos siguen guardados en este equipo.'); }
  };
})();
