'use strict';
/* Inventario — PWA local. Datos en IndexedDB del teléfono, sin servidor. */

// ---------- almacenamiento: todo el estado en una sola clave (atómico) ----------
const idb = new Promise((ok, no) => {
  const r = indexedDB.open('inventario', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('kv');
  r.onsuccess = () => ok(r.result);
  r.onerror = () => no(r.error);
});
const kv = async (mode, fn) => {
  const db = await idb;
  return new Promise((ok, no) => {
    const t = db.transaction('kv', mode), q = fn(t.objectStore('kv'));
    t.oncomplete = () => ok(q?.result);
    t.onerror = t.onabort = () => no(t.error);
  });
};
const persist = () => kv('readwrite', s => s.put(S, 'state')).catch(() => toast('⚠ No se pudo guardar'));

// ---------- utilidades ----------
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = v => { const n = parseFloat(String(v).replace(',', '.')); return isFinite(n) ? n : NaN; };
const r3 = n => Math.round(n * 1000) / 1000;
const cop = n => new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }).format(n || 0);
const qty = n => new Intl.NumberFormat('es-CO', { maximumFractionDigits: 2 }).format(n);
const fecha = ts => new Date(ts).toLocaleDateString('es-CO', { day: 'numeric', month: 'short' });
const uid = () => crypto.randomUUID();
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const byId = id => S.productos.find(p => p.id === id) || S.emp.find(e => e.id === id);

// PIN: solo bloquea la pantalla. Los datos ya están aislados por iOS (sandbox + cifrado del teléfono).
async function hashPin(pin, salt) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations: 200000 }, k, 256));
}

// ---------- estado ----------
const CATS = ['Bebidas', 'Carnes', 'Salsas', 'Empaques', 'Verduras', 'Otros'];
const UNIDADES = ['und', 'kg', 'lt', 'caja', 'paq'];
const MOTIVOS = ['Vencido', 'Dañado', 'Error', 'Otro'];
const TIPO = { ENTRADA: 'Entrada', SALIDA: 'Salida', MERMA: 'Merma', AJUSTE: 'Conteo' };
const TABS = [['inv', '📦', 'Inventario'], ['ped', '🛒', 'Pedido'], ['eq', '👥', 'Equipo'], ['aj', '⚙️', 'Ajustes']];
const EMPTY = () => ({ productos: [], movs: [], emp: [], pin: null, fails: 0, lockUntil: 0 });
let S, view = 'inv', q = '', cat = '', locked = true, pinBuf = '', pinStep = 'new', tmp = '', hiddenAt = 0;

const low = p => p.min > 0 && p.stock <= p.min;
const sug = p => Math.max(0, r3(p.min * 2 - p.stock));
const st = p => !p.min ? 'g' : p.stock <= p.min ? 'r' : p.stock < p.min * 1.25 ? 'a' : 'v';

// ---------- vistas ----------
const standalone = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

function render() {
  const app = $('#app');
  // En iOS el Safari normal y el icono instalado NO comparten datos: se obliga a instalar antes de usar.
  if (isIOS && !standalone) return app.innerHTML = `<section class="pin"><h1>Instala la app</h1>
    <p>Para que tus datos queden guardados:</p><ol class="steps">
    <li>Toca <b>Compartir</b> (cuadro con flecha ⬆︎) en Safari.</li>
    <li>Elige <b>Añadir a pantalla de inicio</b>.</li>
    <li>Abre <b>Inventario</b> desde el nuevo icono.</li></ol>
    <p><b>No registres datos antes de instalarla.</b></p></section>`;
  if (!S.pin || locked) return app.innerHTML = pinHTML();
  app.innerHTML = `<h1>${TABS.find(t => t[0] === view)[2]}</h1>${body()}${tabbar()}`;
  if (view === 'aj') storInfo();
}

function pinHTML() {
  const wait = Math.ceil((S.lockUntil - Date.now()) / 1000);
  const t = !S.pin ? (pinStep === 'confirm' ? 'Confirma el PIN' : 'Crea un PIN') : 'Ingresa tu PIN';
  const sub = !S.pin ? 'De 4 a 6 dígitos' : wait > 0 ? `Espera ${wait} s` : '';
  return `<section class="pin"><h1>${t}</h1><p>${sub || '&nbsp;'}</p>
    <div class="dots">${'●'.repeat(pinBuf.length) || '&nbsp;'}</div><div class="pad">
    ${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<button data-act="k" data-v="${n}">${n}</button>`).join('')}
    <button data-act="kb">⌫</button><button data-act="k" data-v="0">0</button><button class="pri" data-act="ok">OK</button></div></section>`;
}

const tabbar = () => `<nav class="tabbar">${TABS.map(([v, i, n]) =>
  `<button class="${view === v ? 'on' : ''}" data-act="tab" data-v="${v}"><span>${i}</span>${n}</button>`).join('')}</nav>`;

const body = () => ({ inv: invView, ped: pedView, eq: eqView, aj: ajView })[view]();

function listHTML() {
  const L = S.productos.filter(p => (!cat || p.cat === cat) && p.nombre.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  return L.map(p => `<button class="row" data-act="prod" data-id="${p.id}"><i class="dot ${st(p)}"></i>
    <span class="nm">${esc(p.nombre)}<small>${esc(p.cat)}</small></span>
    <span class="qt">${qty(p.stock)} <small>${esc(p.unidad)}</small></span></button>`).join('')
    || `<div class="empty">${S.productos.length ? 'Sin resultados' : 'Aún no hay productos.<br>Toca “＋ Producto”.'}</div>`;
}

function invView() {
  const mes = new Date(); mes.setDate(1); mes.setHours(0, 0, 0, 0);
  const valor = S.productos.reduce((s, p) => s + p.stock * p.costo, 0);
  const merma = S.movs.filter(m => m.t === 'MERMA' && m.ts >= mes).reduce((s, m) => s - m.c * m.costo, 0);
  const cats = [...new Set(S.productos.map(p => p.cat))].sort();
  const chip = (v, n) => `<button class="chip ${cat === v ? 'on' : ''}" data-act="cat" data-v="${esc(v)}">${esc(n)}</button>`;
  return `<div class="sum"><div><small>Valor</small><b>${cop(valor)}</b></div>
    <div><small>Por pedir</small><b>${S.productos.filter(low).length}</b></div>
    <div><small>Merma del mes</small><b>${cop(merma)}</b></div></div>
    <input id="q" type="search" placeholder="Buscar producto" value="${esc(q)}" autocomplete="off">
    <div class="chips">${chip('', 'Todos')}${cats.map(c => chip(c, c)).join('')}</div>
    <div id="list">${listHTML()}</div><button class="fab" data-act="newp">＋ Producto</button>`;
}

function pedView() {
  const L = S.productos.filter(low);
  if (!L.length) return '<div class="empty">✅ Nada por pedir</div>';
  const g = {}; L.forEach(p => (g[p.cat] ??= []).push(p));
  const total = L.reduce((s, p) => s + sug(p) * p.costo, 0);
  return Object.keys(g).sort().map(c => `<h3>${esc(c)}</h3>${g[c].map(p =>
    `<div class="li"><span>${esc(p.nombre)}</span><b>${qty(sug(p))} ${esc(p.unidad)}</b></div>`).join('')}`).join('')
    + `<p class="meta">Costo estimado: ${cop(total)}</p><button class="pri" style="width:100%" data-act="share">Compartir lista</button>`;
}

function eqView() {
  const tot = S.emp.reduce((s, e) => s + e.saldo, 0);
  return `<div class="sum"><div><small>Total que deben</small><b>${cop(tot)}</b></div></div>
    ${S.emp.map(e => `<button class="row" data-act="emp" data-id="${e.id}"><span class="nm">${esc(e.nombre)}</span>
    <span class="qt ${e.saldo > 0 ? 'neg' : ''}">${cop(e.saldo)}</span></button>`).join('') || '<div class="empty">Sin empleados</div>'}
    <button class="fab" data-act="newe">＋ Empleado</button>`;
}

const ajView = () => `<h3>Seguridad</h3><div class="grid"><button data-act="chpin">Cambiar PIN</button><button data-act="lock">Bloquear ya</button></div>
  <h3>Almacenamiento</h3><p class="meta" id="stor">…</p>
  <h3>Copia de seguridad</h3><div class="grid"><button data-act="exp">Guardar copia</button>
  <button data-act="imp">Restaurar copia</button></div><input id="imp" type="file" accept="application/json" hidden>`;

async function storInfo() {
  const el = $('#stor'); if (!el) return;
  const p = await navigator.storage?.persisted?.(), e = await navigator.storage?.estimate?.();
  el.textContent = (p ? 'Protegido: iOS no lo borra automáticamente. ' : 'Estándar: iOS podría liberarlo si el teléfono se queda sin espacio. ')
    + (e ? `Usa ${Math.ceil(e.usage / 1024)} KB.` : '');
}

// ---------- hojas (modales) y avisos ----------
function openSheet(h) {
  const s = $('#sheet');
  s.innerHTML = `<div class="bg" data-act="close"></div><div class="card">${h}</div>`;
  s.hidden = false;
  s.querySelector('input:not([type=radio])')?.focus();
}
const closeSheet = () => { $('#sheet').hidden = true; $('#sheet').innerHTML = ''; };

let tt;
function toast(msg, undo) {
  const t = $('#toast');
  t.innerHTML = esc(msg) + (undo ? '<button id="undo">Deshacer</button>' : '');
  t.hidden = false;
  if (undo) $('#undo').onclick = () => { undo(); t.hidden = true; };
  clearTimeout(tt); tt = setTimeout(() => t.hidden = true, undo ? 5000 : 2500);
}

function prodSheet(id) {
  const p = byId(id), h = S.movs.filter(m => m.pid === id).sort((a, b) => b.ts - a.ts).slice(0, 8);
  openSheet(`<h2>${esc(p.nombre)}</h2><p class="meta">${qty(p.stock)} ${esc(p.unidad)} · mín ${qty(p.min)} · ${cop(p.costo)}/${esc(p.unidad)}</p>
    <div class="grid"><button class="pri" data-act="mov" data-t="ENTRADA" data-id="${id}">＋ Entrada</button>
    <button data-act="mov" data-t="SALIDA" data-id="${id}">− Salida</button>
    <button data-act="mov" data-t="MERMA" data-id="${id}">Merma</button>
    <button data-act="mov" data-t="AJUSTE" data-id="${id}">Contar</button></div>
    <h3>Últimos movimientos</h3>${h.map(m => `<div class="li"><span>${fecha(m.ts)} · ${TIPO[m.t]}${m.motivo ? ' · ' + esc(m.motivo) : ''}</span>
    <b>${m.c > 0 ? '+' : ''}${qty(m.c)}</b></div>`).join('') || '<p class="meta">Sin movimientos</p>'}
    <div class="grid"><button data-act="editp" data-id="${id}">Editar</button><button class="danger" style="margin:0" data-act="delp" data-id="${id}">Eliminar</button></div>`);
}

function movSheet(id, t) {
  const p = byId(id);
  openSheet(`<h2>${TIPO[t]} · ${esc(p.nombre)}</h2><form data-form="mov" data-id="${id}" data-t="${t}">
    <label>${t === 'AJUSTE' ? 'Cantidad contada' : 'Cantidad'} (${esc(p.unidad)})<input name="cant" inputmode="decimal" autocomplete="off" required></label>
    ${t === 'ENTRADA' ? `<label>Costo por ${esc(p.unidad)} (opcional)<input name="costo" inputmode="decimal" value="${p.costo || ''}"></label>` : ''}
    ${t === 'MERMA' ? `<div class="chips">${MOTIVOS.map((m, i) => `<label class="chip"><input type="radio" name="motivo" value="${m}" ${i ? '' : 'checked'}>${m}</label>`).join('')}</div>` : ''}
    <button class="pri">Guardar</button></form>`);
}

function prodForm(p) {
  openSheet(`<h2>${p ? 'Editar' : 'Nuevo'} producto</h2><form data-form="prod" data-id="${p?.id || ''}">
    <label>Nombre<input name="nombre" required value="${esc(p?.nombre)}"></label>
    <label>Categoría<input name="cat" list="cats" required value="${esc(p?.cat)}"></label>
    <datalist id="cats">${CATS.map(c => `<option>${c}</option>`).join('')}</datalist>
    <label>Unidad<select name="unidad">${UNIDADES.map(u => `<option ${p?.unidad === u ? 'selected' : ''}>${u}</option>`).join('')}</select></label>
    ${p ? '' : '<label>Stock inicial<input name="stock" inputmode="decimal" value="0"></label>'}
    <label>Mínimo (avisa al llegar a esta cantidad)<input name="min" inputmode="decimal" value="${p?.min ?? 0}"></label>
    <label>Costo por unidad (COP)<input name="costo" inputmode="decimal" value="${p?.costo ?? 0}"></label>
    <button class="pri">Guardar</button></form>`);
}

function empSheet(id) {
  const e = byId(id);
  openSheet(`<h2>${esc(e.nombre)}</h2><p class="meta">Debe: <b class="${e.saldo > 0 ? 'neg' : ''}">${cop(e.saldo)}</b></p>
    <div class="grid"><button class="pri" data-act="cta" data-s="mas" data-id="${id}">＋ Suma deuda</button>
    <button data-act="cta" data-s="ab" data-id="${id}">Abono</button></div><h3>Historial</h3>
    ${[...e.h].reverse().slice(0, 10).map(x => `<div class="li"><span>${fecha(x.ts)}${x.nota ? ' · ' + esc(x.nota) : ''}</span><b>${cop(x.monto)}</b></div>`).join('') || '<p class="meta">Sin movimientos</p>'}
    <button class="danger" data-act="dele" data-id="${id}">Eliminar empleado</button>`);
}

// ---------- acciones (clicks) ----------
const ACT = {
  k({ v }) { if (pinBuf.length < 6) { pinBuf += v; render(); } },
  kb() { pinBuf = pinBuf.slice(0, -1); render(); },
  async ok() {
    if (pinBuf.length < 4) return toast('Mínimo 4 dígitos');
    if (!S.pin) {
      if (pinStep === 'new') { tmp = pinBuf; pinBuf = ''; pinStep = 'confirm'; return render(); }
      if (pinBuf !== tmp) { tmp = ''; pinBuf = ''; pinStep = 'new'; toast('No coinciden'); return render(); }
      const salt = uid();
      S.pin = { salt, hash: await hashPin(pinBuf, salt) };
      locked = false; pinBuf = tmp = ''; persist(); return render();
    }
    if (Date.now() < S.lockUntil) { pinBuf = ''; return render(); }
    if (await hashPin(pinBuf, S.pin.salt) === S.pin.hash) { S.fails = 0; S.lockUntil = 0; locked = false; }
    else {
      S.fails++;
      if (S.fails >= 5) S.lockUntil = Date.now() + Math.min(300000, 30000 * 2 ** (S.fails - 5));
      toast('PIN incorrecto');
    }
    pinBuf = ''; persist(); render();
  },
  tab({ v }) { view = v; render(); scrollTo(0, 0); },
  cat({ v }) { cat = v; render(); },
  close: closeSheet,
  newp() { prodForm(); },
  prod({ id }) { prodSheet(id); },
  mov({ id, t }) { movSheet(id, t); },
  editp({ id }) { prodForm(byId(id)); },
  delp({ id }) {
    const p = byId(id), ms = S.movs.filter(m => m.pid === id);
    S.productos = S.productos.filter(x => x !== p); S.movs = S.movs.filter(m => m.pid !== id);
    persist(); closeSheet(); render();
    toast('Producto eliminado', () => { S.productos.push(p); S.movs.push(...ms); persist(); render(); });
  },
  share() {
    const txt = 'Pedido ' + new Date().toLocaleDateString('es-CO') + '\n'
      + S.productos.filter(low).map(p => `• ${p.nombre}: ${qty(sug(p))} ${p.unidad}`).join('\n');
    navigator.share ? navigator.share({ text: txt }).catch(() => {}) : window.open('https://wa.me/?text=' + encodeURIComponent(txt));
  },
  newe() { openSheet('<h2>Nuevo empleado</h2><form data-form="emp"><label>Nombre<input name="nombre" required></label><button class="pri">Guardar</button></form>'); },
  emp({ id }) { empSheet(id); },
  cta({ id, s }) {
    const e = byId(id);
    openSheet(`<h2>${s === 'mas' ? 'Suma deuda' : 'Abono'} · ${esc(e.nombre)}</h2><form data-form="cuenta" data-id="${id}" data-s="${s}">
      <label>Monto (COP)<input name="monto" inputmode="numeric" required></label>
      <label>Nota (opcional)<input name="nota"></label><button class="pri">Guardar</button></form>`);
  },
  dele({ id }) {
    const e = byId(id);
    S.emp = S.emp.filter(x => x !== e); persist(); closeSheet(); render();
    toast('Empleado eliminado', () => { S.emp.push(e); persist(); render(); });
  },
  chpin() {
    openSheet(`<h2>Cambiar PIN</h2><form data-form="chpin">
      <label>PIN actual<input name="a" type="password" inputmode="numeric" maxlength="6" required></label>
      <label>PIN nuevo<input name="n" type="password" inputmode="numeric" maxlength="6" required></label>
      <label>Confirmar PIN nuevo<input name="c" type="password" inputmode="numeric" maxlength="6" required></label>
      <button class="pri">Guardar</button></form>`);
  },
  lock() { locked = true; pinBuf = ''; render(); },
  async exp() {
    const name = `inventario-${new Date().toISOString().slice(0, 10)}.json`;
    const blob = new Blob([JSON.stringify(S)], { type: 'application/json' }), f = new File([blob], name, { type: 'application/json' });
    if (navigator.canShare?.({ files: [f] })) return navigator.share({ files: [f] }).catch(() => {});
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click();
  },
  imp() { $('#imp').click(); },
};

// ---------- formularios ----------
const FORM = {
  mov(d, { id, t }) {
    const p = byId(id), c = num(d.cant);
    if (!(c >= 0) || (t !== 'AJUSTE' && c <= 0)) return toast('Cantidad inválida');
    const prev = { stock: p.stock, costo: p.costo };
    let delta;
    if (t === 'AJUSTE') { delta = r3(c - p.stock); p.stock = c; }
    else if (t === 'ENTRADA') { delta = c; p.stock = r3(p.stock + c); const k = num(d.costo); if (k > 0) p.costo = k; }
    else {
      if (c > p.stock) return toast(`Solo hay ${qty(p.stock)} ${p.unidad}`);
      delta = -c; p.stock = r3(p.stock - c);
    }
    const m = { id: uid(), pid: id, t, c: delta, costo: p.costo, motivo: d.motivo || '', ts: Date.now() };
    S.movs.push(m); persist(); closeSheet(); render();
    toast('Guardado', () => { Object.assign(p, prev); S.movs = S.movs.filter(x => x.id !== m.id); persist(); render(); });
  },
  prod(d, { id }) {
    const o = { nombre: d.nombre.trim(), cat: d.cat.trim() || 'Otros', unidad: d.unidad, min: num(d.min) || 0, costo: num(d.costo) || 0 };
    if (!o.nombre) return;
    if (id) Object.assign(byId(id), o); else S.productos.push({ id: uid(), ...o, stock: r3(num(d.stock) || 0) });
    persist(); closeSheet(); render();
  },
  emp(d) {
    if (!d.nombre.trim()) return;
    S.emp.push({ id: uid(), nombre: d.nombre.trim(), saldo: 0, h: [] });
    persist(); closeSheet(); render();
  },
  cuenta(d, { id, s }) {
    const e = byId(id), m = num(d.monto);
    if (!(m > 0)) return toast('Monto inválido');
    const delta = s === 'mas' ? m : -m;
    e.saldo = r3(e.saldo + delta); e.h.push({ ts: Date.now(), monto: delta, nota: d.nota.trim() });
    persist(); closeSheet(); render();
  },
  async chpin(d) {
    if (await hashPin(d.a, S.pin.salt) !== S.pin.hash) return toast('PIN actual incorrecto');
    if (!/^\d{4,6}$/.test(d.n) || d.n !== d.c) return toast('PIN nuevo inválido o no coincide');
    const salt = uid(); S.pin = { salt, hash: await hashPin(d.n, salt) };
    persist(); closeSheet(); toast('PIN cambiado');
  },
};

// ---------- eventos ----------
document.addEventListener('click', e => {
  const b = e.target.closest('[data-act]');
  if (b) ACT[b.dataset.act]?.(b.dataset);
});
document.addEventListener('submit', e => {
  e.preventDefault();
  const f = e.target;
  FORM[f.dataset.form]?.(Object.fromEntries(new FormData(f)), f.dataset);
});
document.addEventListener('input', e => {
  if (e.target.id === 'q') { q = e.target.value; $('#list').innerHTML = listHTML(); }
});
document.addEventListener('change', async e => {
  if (e.target.id !== 'imp') return;
  try {
    const d = JSON.parse(await e.target.files[0].text());
    if (!Array.isArray(d.productos) || !Array.isArray(d.movs) || !Array.isArray(d.emp)) throw 0;
    if (!confirm('¿Reemplazar todos los datos actuales con esta copia?')) return;
    S = { ...EMPTY(), ...d }; locked = true; pinBuf = ''; await persist(); render();
  } catch { toast('Archivo inválido'); }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) hiddenAt = Date.now();
  else if (S?.pin && !locked && Date.now() - hiddenAt > 120000) { locked = true; pinBuf = ''; render(); }
});

// ---------- arranque ----------
(async () => {
  try { S = { ...EMPTY(), ...(await kv('readonly', s => s.get('state'))) }; }
  catch { return document.body.textContent = 'Este navegador no permite guardar datos. Abre la app desde el icono instalado.'; }
  navigator.storage?.persist?.();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  render();
})();
