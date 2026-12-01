'use strict';
/* Inventario — PWA local. Datos en IndexedDB del teléfono, sin servidor. */

// ---------- almacenamiento: todo el estado en una sola clave (atómico) ----------
let idb; // conexión abierta; null obliga a abrir otra (iOS la cierra a veces en segundo plano)
const abrir = () => idb ||= new Promise((ok, no) => {
  const r = indexedDB.open('inventario', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('kv');
  r.onsuccess = () => { r.result.onclose = () => { idb = null; }; ok(r.result); };
  r.onerror = () => no(r.error);
});
const kv = async (mode, fn, reintento) => {
  try {
    const db = await abrir();
    return await new Promise((ok, no) => {
      const t = db.transaction('kv', mode), q = fn(t.objectStore('kv'));
      t.oncomplete = () => ok(q?.result);
      t.onerror = t.onabort = () => no(t.error);
    });
  } catch (e) {
    // Conexión perdida (una transacción cortada puede llegar sin error o como AbortError): un solo reintento.
    if (reintento || (e && !['InvalidStateError', 'UnknownError', 'AbortError'].includes(e.name))) throw e;
    idb = null;
    return kv(mode, fn, true);
  }
};
const persist = () => kv('readwrite', s => s.put(S, 'state'))
  .catch(() => toast('⚠ No se pudo guardar. No cierres la app.', null, true));

// ---------- utilidades ----------
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// En Colombia el punto separa miles y la coma es decimal. "1.500" son mil quinientos;
// "0.500" y "2.5" siguen siendo decimales porque no forman un grupo de miles.
const num = v => {
  let s = String(v ?? '').trim();
  if (/^-?[1-9]\d{0,2}(\.\d{3})+(,\d*)?$/.test(s)) s = s.replace(/\./g, '');
  s = s.replace(',', '.');
  return /^-?(\d+\.?\d*|\.\d+)$/.test(s) ? Number(s) : NaN;
};
// En la plata el punto siempre es de miles; la coma también cuando agrupa de a tres ("15,000").
const money = v => {
  const s = String(v ?? '').replace(/[$\s]/g, '');
  return num(s.replace(/^[1-9]\d{0,2}(,\d{3})+$/, x => x.replace(/,/g, '')).replace(/\./g, ''));
};
const r3 = n => Math.round(n * 1000) / 1000;
const suma = (L, f) => L.reduce((s, x) => s + f(x), 0);
const cop = n => new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }).format(n || 0);
const qty = n => new Intl.NumberFormat('es-CO', { maximumFractionDigits: 3 }).format(n);
const txt = n => String(r3(n)).replace('.', ','); // número → valor de un campo
const fecha = ts => new Date(ts).toLocaleDateString('es-CO', { day: 'numeric', month: 'short' });
const dia = ts => { const d = new Date(ts); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }; // hora local, no UTC
// Se cierra a veces pasada la medianoche: hasta las 5 a. m. todo cuenta para el día anterior.
const CORTE = 5;
const jornada = ts => dia(ts - CORTE * 36e5);
const norm = s => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
// Una categoría "nueva" que solo cambia mayúsculas, tildes o espacios es la que ya existe.
const mismaCat = n => {
  const clave = s => norm(s).replace(/\s/g, '');
  return [...CATS, ...S.productos.map(p => p.cat)].find(c => clave(c) === clave(n)) || n.trim();
};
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
const CATS = ['Bebidas', 'Carnes', 'Panes', 'Salsas', 'Salsas en tarro', 'Complementos', 'Empaques', 'Otros'];
const UNIDADES = ['und', 'paq', 'bolsa', 'botella', 'tarro', 'caja', 'kg', 'lt'];
const MOTIVOS = ['Vencido', 'Dañado', 'Error', 'Otro'];
const TIPO = { ENTRADA: 'Entrada', SALIDA: 'Salida', MERMA: 'Merma', AJUSTE: 'Conteo' };
const MEDIO = { ef: 'Efectivo', cons: 'Consignación', nom: 'Descuento de nómina' };
// De dónde sale un pago: solo lo tomado de la plata del día antes de contarla se suma de vuelta.
const ORIGEN = [['efd', 'De hoy, antes de contar'], ['ef', 'Otro efectivo'], ['cons', 'Consignación']];
const origen = v => v === 'efd' ? { medio: 'ef', delDia: true } : { medio: v, delDia: false };
const TABS = [['inv', 'Inventario'], ['ped', 'Pedido'], ['caja', 'Caja'], ['eq', 'Equipo'], ['aj', 'Ajustes']];
const SEMANA = 7 * 864e5;

// Insumos del negocio para no teclearlos uno por uno: [categoría, unidad, nombres]
const SEED = [
  ['Bebidas', 'und', ['Coca-Cola 350 ml vidrio', 'Coca-Cola 400 ml', 'Coca-Cola 1,5 L', 'Coca-Cola 3 L',
    'Postobón 350 ml vidrio', 'Postobón 400 ml', 'Postobón 1,5 L', 'Postobón 3 L',
    'Bretaña 350 ml vidrio', 'Bretaña 400 ml', 'Bretaña 1,5 L']],
  ['Panes', 'paq', ['Pan de hamburguesa', 'Pan de perro']],
  ['Carnes', 'caja', ['Carne de hamburguesa 110 g', 'Carne de hamburguesa 80 g']],
  ['Carnes', 'paq', ['Salchicha x22', 'Salchicha suiza x8', 'Tocineta']],
  ['Salsas', 'bolsa', ['Salsa de tomate', 'Salsa mostaza', 'Salsa BBQ', 'Salsa showy', 'Salsa rosada', 'Salsa de maíz']],
  ['Salsas', 'botella', ['Miel']],
  ['Salsas en tarro', 'tarro', ['Salsa tártara', 'Salsa de piña']],
  ['Complementos', 'bolsa', ['Maíz dulce', 'Jalapeño']],
  ['Empaques', 'paq', ['Palillos', 'Servilletas', 'Porta hamburguesa', 'Porta perro', 'Caja de icopor C1', 'Caja de icopor C2', 'Caja de icopor C3']],
];

const EMPTY = () => ({ productos: [], movs: [], emp: [], caja: [], draft: {}, pin: null, fails: 0, lockUntil: 0, since: 0, lastBackup: 0, contarDespues: false, pedido: {} });
let S, view = 'inv', q = '', cat = '', counting = false, periodo = '', hoyVisto = '', locked = true, pinBuf = '', pinStep = 'new', tmp = '', hiddenAt = 0;

const low = p => p.min > 0 && p.stock <= p.min;
const sug = p => Math.max(0, r3(p.min * 2 - p.stock));
// Cantidad a pedir: la que se escribió a mano en Pedido o, si no hay, la sugerida.
const cant = p => { const v = S.pedido[p.id] === undefined ? NaN : num(S.pedido[p.id]); return v >= 0 ? v : sug(p); };
const st = p => !p.min ? 'g' : p.stock <= p.min ? 'r' : p.stock < p.min * 1.25 ? 'a' : 'v';
const stTxt = { g: 'Sin mínimo', r: 'Por pedir', a: 'Casi al mínimo', v: 'Bien' };
const copiaVencida = () => (S.productos.length || S.emp.length || S.caja.length) && Date.now() - (S.lastBackup || S.since) > SEMANA;

// ---------- iconos (trazo, heredan el color) ----------
const PATHS = {
  inv: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M4 7.5l8 4.5 8-4.5M12 12v9"/>',
  ped: '<path d="M3 4h2l2.5 11h10L20 7H6.2"/><circle cx="9" cy="19.5" r="1.3"/><circle cx="17" cy="19.5" r="1.3"/>',
  caja: '<rect x="3" y="6" width="18" height="13" rx="3"/><circle cx="12" cy="12.5" r="2.6"/><path d="M6.5 12.5h.01M17.5 12.5h.01"/>',
  eq: '<circle cx="9" cy="8" r="3.2"/><path d="M3.5 19c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5M15.5 5.2a3.2 3.2 0 010 5.8M17 14.4c2 .6 3.2 2.2 3.6 4.6"/>',
  aj: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2.2"/><circle cx="9" cy="17" r="2.2"/>',
  graf: '<path d="M5 20v-7M12 20V4M19 20v-11"/>',
  cont: '<rect x="5" y="4" width="14" height="17" rx="3"/><path d="M9 4h6M9 11l1.5 1.5L14 9M9 17h6"/>',
};
const icon = n => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[n]}</svg>`;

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
  if (counting) return app.innerHTML = countView();
  const tool = (act, ic, label) => `<button class="tool" data-act="${act}">${icon(ic)}${label}</button>`;
  const tools = view === 'inv' ? (S.productos.length ? tool('count', 'cont', 'Contar') : '') + tool('charts', 'graf', 'Gráficas')
    : view === 'caja' ? tool('charts', 'graf', 'Gráficas') : '';
  app.innerHTML = `<header><h1>${TABS.find(t => t[0] === view)[1]}</h1><div>${tools}</div></header>${body()}${tabbar()}`;
  if (view === 'aj') storInfo();
}

function pinHTML() {
  const wait = Math.ceil((S.lockUntil - Date.now()) / 1000);
  const t = !S.pin ? (pinStep === 'confirm' ? 'Confirma el PIN' : 'Crea un PIN') : 'Ingresa tu PIN';
  const sub = !S.pin ? 'De 4 a 6 dígitos' : wait > 0 ? `Espera ${wait} s` : '';
  return `<section class="pin"><h1>${t}</h1><p>${sub || '&nbsp;'}</p>
    <div class="dots">${'●'.repeat(pinBuf.length) || '&nbsp;'}</div><div class="pad">
    ${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<button data-act="k" data-v="${n}">${n}</button>`).join('')}
    <button data-act="kb" aria-label="Borrar">⌫</button><button data-act="k" data-v="0">0</button><button class="pri" data-act="ok">OK</button></div></section>`;
}

const tabbar = () => `<nav class="tabbar glass">${TABS.map(([v, n]) =>
  `<button class="${view === v ? 'on' : ''}" data-act="tab" data-v="${v}" aria-current="${view === v ? 'page' : 'false'}">${icon(v)}${n}</button>`).join('')}</nav>`;

const body = () => ({ inv: invView, ped: pedView, caja: cajaView, eq: eqView, aj: ajView })[view]();

const porCat = (a, b) => a.cat.localeCompare(b.cat, 'es') || a.nombre.localeCompare(b.nombre, 'es', { numeric: true });
// Productos visibles según búsqueda y filtro, agrupados por categoría.
function grupos() {
  const L = S.productos.filter(p => (!cat || (cat === '!' ? low(p) : p.cat === cat)) && norm(p.nombre).includes(norm(q)))
    .sort(porCat);
  const g = new Map();
  L.forEach(p => g.has(p.cat) ? g.get(p.cat).push(p) : g.set(p.cat, [p]));
  return [...g];
}
const porGrupo = (G, fila) => G.map(([c, L]) => `<h3>${esc(c)}</h3>${L.map(fila).join('')}`).join('');

function listHTML() {
  return porGrupo(grupos(), p => `<button class="row" data-act="prod" data-id="${p.id}"><i class="dot ${st(p)}" title="${stTxt[st(p)]}"></i>
    <span class="nm">${esc(p.nombre)}${low(p) ? '<small class="neg">Por pedir</small>' : ''}</span>
    <span class="qt">${qty(p.stock)} <small>${esc(p.unidad)}</small></span></button>`)
    || (S.productos.length ? '<div class="empty">Sin resultados</div>'
      : '<div class="empty">Aún no hay productos.<br>Carga la lista del negocio o toca “＋ Producto”.<br><br><button class="pri" data-act="seed">Cargar insumos del negocio</button></div>');
}

const chip = (v, n) => `<button class="chip ${cat === v ? 'on' : ''}" data-act="cat" data-v="${esc(v)}" aria-pressed="${cat === v}">${esc(n)}</button>`;
const filtros = () => `<input id="q" type="search" placeholder="Buscar producto" aria-label="Buscar producto" value="${esc(q)}" autocomplete="off">
  <div class="chips">${chip('', 'Todos')}${chip('!', 'Por pedir')}${[...new Set(S.productos.map(p => p.cat))].sort().map(c => chip(c, c)).join('')}</div>`;

const mesActual = () => jornada(Date.now()).slice(0, 7);
const mermas = () => S.movs.filter(m => m.t === 'MERMA' && jornada(m.ts).startsWith(mesActual()));

function invView() {
  const valor = suma(S.productos, p => p.stock * p.costo);
  const merma = -suma(mermas(), m => m.c * m.costo);
  const aviso = copiaVencida() ? `<div class="warn"><span>Hace más de 7 días no guardas una copia.</span><button data-act="exp">Guardar copia</button></div>` : '';
  const pend = Object.keys(S.draft).length;
  return `${aviso}${pend ? `<div class="warn"><span>Tienes un conteo sin guardar (${pend}).</span><button data-act="count">Seguir</button></div>` : ''}
    <div class="sum"><div><small>Valor</small><b>${cop(valor)}</b></div>
    <div><small>Por pedir</small><b>${S.productos.filter(low).length}</b></div>
    <div><small>Merma del mes</small><b>${cop(merma)}</b></div></div>
    ${filtros()}<div id="list">${listHTML()}</div><button class="fab glass" data-act="newp">＋ Producto</button>`;
}

// ---------- conteo rápido ----------
const countList = () => porGrupo(grupos(), p => `<div class="cnt"><span class="nm">${esc(p.nombre)}<small>hay ${qty(p.stock)} ${esc(p.unidad)}</small></span>
  <button data-act="step" data-d="-1" data-id="${p.id}" aria-label="Restar 1 a ${esc(p.nombre)}">−</button>
  <input data-cnt="${p.id}" inputmode="decimal" autocomplete="off" placeholder="${qty(p.stock)}" value="${esc(S.draft[p.id])}" aria-label="Cantidad de ${esc(p.nombre)}">
  <button data-act="step" data-d="1" data-id="${p.id}" aria-label="Sumar 1 a ${esc(p.nombre)}">＋</button></div>`) || '<div class="empty">Sin resultados</div>';

function countView() {
  return `<header><h1>Contar</h1><div><button class="tool" data-act="clear">Borrar conteo</button></div></header>
    <p class="meta">Escribe solo lo que cuentes. Lo que dejes vacío no cambia.</p>${filtros()}<div id="list">${countList()}</div>
    <div class="bar glass"><button data-act="exitcount">Salir</button><button class="pri" data-act="savecount">Guardar (<span id="nc">${Object.keys(S.draft).length}</span>)</button></div>`;
}

function setDraft(id, v) {
  hideToast(); // un "Deshacer" pendiente pisaría lo que se está contando
  if (v.trim() === '') delete S.draft[id]; else S.draft[id] = v;
  $('#nc').textContent = Object.keys(S.draft).length;
  persist();
}

// ---------- pedido, caja, equipo, ajustes ----------
function pedView() {
  const L = S.productos.filter(low);
  for (const id of Object.keys(S.pedido)) if (!L.some(p => p.id === id)) delete S.pedido[id]; // ya no hace falta pedirlo
  if (!L.length) return '<div class="empty">✅ Nada por pedir<br><small>Aquí aparece lo que llegue a su mínimo.</small></div>';
  const g = {}; L.forEach(p => (g[p.cat] ??= []).push(p));
  return Object.keys(g).sort().map(c => `<h3>${esc(c)}</h3>${g[c].map(p =>
    `<label class="li"><span>${esc(p.nombre)}</span><span class="qin"><input data-ped="${p.id}" inputmode="decimal" placeholder="${txt(sug(p))}" autocomplete="off" value="${esc(S.pedido[p.id] ?? txt(sug(p)))}" aria-label="Cantidad a pedir de ${esc(p.nombre)}"><small>${esc(p.unidad)}</small></span></label>`).join('')}`).join('')
    + `<p class="meta">Costo estimado: <span id="pcost">${cop(costoPedido())}</span></p><button class="pri wide" data-act="share">Compartir lista</button>`;
}
const costoPedido = () => suma(S.productos.filter(low), p => cant(p) * p.costo);

// Si cambió el día (la app quedó abierta), la fecha que se estaba mirando ya no vale: se vuelve a hoy.
function alDia() {
  const hoy = jornada(Date.now());
  if (hoy === hoyVisto) return false;
  hoyVisto = hoy; periodo = '';
  return true;
}
const diaCorto = d => fecha(new Date(d + 'T12:00')); // para 'AAAA-MM-DD'

const enPeriodo = pre => S.caja.filter(c => jornada(c.ts).startsWith(pre));
const total = (L, tipo, medio) => suma(L.filter(c => c.tipo === tipo && (!medio || c.medio === medio)), c => c.monto);
/* El jefe no anota cada venta: cuenta la plata al cierre. Ahí ya van domicilios y abonos
   (por eso el abono no se suma otra vez) y ya faltan los pagos hechos con ella (se suman de vuelta).
   Los turnos solo se suman de vuelta si en Ajustes se cuenta después de pagarlos. */
const venta = (L, medio) => suma(L.filter(c => (!medio || c.medio === medio) && (c.tipo === 'in' ? !c.abonoId : c.delDia)), c => c.monto);
// Lo que se consumió según el inventario: salidas, merma y faltantes encontrados al contar.
// Los conteos de un producto en un mismo día se netean: un número mal digitado y vuelto a contar no es consumo.
function consumos(L) {
  const otros = [], conteos = new Map();
  for (const m of L) {
    if (m.t !== 'AJUSTE') { otros.push(m); continue; }
    const k = m.pid + jornada(m.ts);
    conteos.set(k, { ...m, c: r3(m.c + (conteos.get(k)?.c || 0)) });
  }
  return [...otros, ...conteos.values()].filter(m => m.c < 0);
}
const usado = pre => consumos(S.movs.filter(m => m.t !== 'ENTRADA' && jornada(m.ts).startsWith(pre)));
const costoDe = m => m.costo || byId(m.pid)?.costo || 0;
const titulo = p => new Date((p.length > 7 ? p : p + '-15') + 'T12:00')
  .toLocaleDateString('es-CO', p.length > 7 ? { weekday: 'long', day: 'numeric', month: 'long' } : { month: 'long', year: 'numeric' });

function cajaView() {
  alDia(); periodo ||= hoyVisto;
  const porDia = periodo.length > 7, L = enPeriodo(periodo).sort((a, b) => b.ts - a.ts), U = usado(periodo);
  const cerrado = L.some(c => c.cierre);
  // Los botones dicen la fecha cuando no es hoy. Un día futuro no se puede cerrar: el cierre es el de hoy.
  const otro = porDia && periodo !== hoyVisto ? 'del ' + diaCorto(periodo) : '';
  const ventas = venta(L), gastos = total(L, 'out'), insumos = suma(U, m => -m.c * costoDe(m));
  const turnos = suma(L.filter(c => c.turnos), c => c.monto);
  const sinCosto = new Set(U.filter(m => !costoDe(m)).map(m => m.pid)).size;
  const caja = (n, cls, t, ef, cons) => `<div><small>${n}</small><b class="${cls}">${cop(t)}</b>
    <small>Efectivo ${cop(ef)}</small><small>Consig. ${cop(cons)}</small></div>`;
  const gana = (n, v, nota) => `<div class="sum"><div><small>${n}</small><b class="${v < 0 ? 'neg' : 'pos'}">${cop(v)}</b><small>${nota}</small></div></div>`;
  const modo = (v, n, on) => `<button class="chip ${on ? 'on' : ''}" aria-pressed="${on}" data-act="per" data-v="${v}">${n}</button>`;
  return `<div class="chips">${modo('dia', 'Por día', porDia)}${modo('mes', 'Por mes', !porDia)}</div>
    <div class="month"><button data-act="mover" data-d="-1" aria-label="Anterior">‹</button><b>${titulo(periodo)}</b>
    <button data-act="mover" data-d="1" aria-label="Siguiente">›</button></div>
    <button class="pri wide" data-act="cierre">${porDia && cerrado ? 'Editar cierre' : 'Cierre'} ${otro && periodo < hoyVisto ? otro : 'del día'}</button>
    <button class="wide" data-act="pago" data-v="out">− Anotar gasto ${periodo < hoyVisto ? otro : ''}</button>
    <div class="sum">${caja('Vendido', 'pos', ventas, venta(L, 'ef'), venta(L, 'cons'))}${caja('Gastos', 'neg', gastos, total(L, 'out', 'ef'), total(L, 'out', 'cons'))}</div>
    ${porDia && !cerrado ? '<p class="meta">Falta el cierre de este día: las ganancias aún no están completas.</p>' : ''}
    ${gana('Ganancia con gastos', ventas - gastos, 'Vendido menos gastos y turnos.')}
    ${gana('Ganancia sobre lo usado', ventas - insumos - turnos, `Vendido menos insumos usados (${cop(insumos)}) y turnos (${cop(turnos)}). Los insumos se descuentan el día en que se anotan o se cuentan. No resta servicios ni arriendo.${porDia && !U.length ? ' No hay consumo registrado este día: no se está restando ningún insumo.' : ''}${sinCosto ? ` Falta el costo de ${sinCosto} producto(s).` : ''}`)}
    ${L.map(c => `<button class="row" data-act="editc" data-id="${c.id}"><span class="nm">${esc(c.nota || (c.tipo === 'in' ? 'Ingreso' : 'Gasto'))}
      <small>${diaCorto(jornada(c.ts))} · ${c.delDia ? 'Efectivo, antes de contar' : MEDIO[c.medio]}${c.abonoId ? ' · va en el cierre' : ''}</small></span>
      <span class="qt ${c.tipo === 'out' ? 'neg' : c.abonoId ? '' : 'pos'}">${c.tipo === 'in' ? '' : '−'}${cop(c.monto)}</span></button>`).join('')
    || '<div class="empty">Sin registros</div>'}`;
}

function eqView() {
  const tot = suma(S.emp, e => e.saldo);
  return `<div class="sum"><div><small>Total que deben</small><b>${cop(tot)}</b></div></div>
    ${S.emp.map(e => `<button class="row" data-act="emp" data-id="${e.id}"><span class="nm">${esc(e.nombre)}</span>
    <span class="qt ${e.saldo > 0 ? 'neg' : ''}">${cop(e.saldo)}</span></button>`).join('') || '<div class="empty">Sin empleados</div>'}
    <button class="fab glass" data-act="newe">＋ Empleado</button>`;
}

const ajView = () => `<h3>Copia de seguridad</h3><p class="meta">${S.lastBackup ? 'Última copia: ' + fecha(S.lastBackup) : 'Aún no has guardado ninguna copia.'}</p>
  <p class="meta"><small>${isIOS ? 'En Archivos, guárdala siempre en la misma carpeta y elige «Reemplazar»: queda un solo archivo.' : 'Se guarda en Descargas como inventario.json. Este navegador no reemplaza solo: borra las copias viejas.'}</small></p>
  <div class="grid"><button class="pri" data-act="exp">Guardar copia</button><button data-act="imp">Restaurar copia</button></div>
  <input id="imp" type="file" accept="application/json,.json" hidden>
  <h3>Para Excel (CSV)</h3><div class="grid"><button data-act="csvinv">Inventario</button><button data-act="csvcaja">Caja</button></div>
  <h3>Productos</h3><button class="wide" data-act="seed">Cargar insumos del negocio</button>
  <h3>Cierre de caja</h3><p class="meta">¿Cuándo cuentas la plata?</p>
  <div class="chips wrap">${CONTEO.map(([v, n]) => {
    const on = !!v === S.contarDespues;
    return `<button class="chip ${on ? 'on' : ''}" aria-pressed="${on}" data-act="contar" data-v="${v}">${n}</button>`;
  }).join('')}</div>
  <h3>Seguridad</h3><div class="grid"><button data-act="chpin">Cambiar PIN</button><button data-act="lock">Bloquear ya</button></div>
  <h3>Almacenamiento</h3><p class="meta" id="stor">…</p>`;

async function storInfo() {
  const el = $('#stor'); if (!el) return;
  const p = await navigator.storage?.persisted?.(), e = await navigator.storage?.estimate?.();
  el.textContent = (p ? 'Protegido: iOS no lo borra automáticamente. ' : 'Estándar: iOS podría liberarlo si el teléfono se queda sin espacio. ')
    + (e ? `Usa ${Math.ceil(e.usage / 1024)} KB.` : '');
}

// ---------- hojas (modales) y avisos ----------
let tt;
const hideToast = () => { $('#toast').hidden = true; };
// Un aviso "fijo" no se quita solo: espera a que lo toquen.
function toast(msg, undo, fijo) {
  const t = $('#toast'), boton = fijo ? 'Entendido' : undo && 'Deshacer';
  t.innerHTML = esc(msg) + (boton ? `<button id="undo">${boton}</button>` : '');
  t.hidden = false;
  if (boton) $('#undo').onclick = () => { hideToast(); undo?.(); };
  clearTimeout(tt); if (!fijo) tt = setTimeout(hideToast, undo ? 5000 : 2500);
}

function openSheet(h, focus = true) {
  hideToast(); // un "Deshacer" viejo no debe revertir lo que se haga ahora
  const s = $('#sheet');
  s.innerHTML = `<div class="bg" data-act="close"></div><div class="card glass" role="dialog" aria-modal="true">
    <button class="x" data-act="close" aria-label="Cerrar">✕</button>${h}</div>`;
  s.hidden = false;
  if (focus) s.querySelector('input:not([type=radio]):not([type=date])')?.focus();
}
const closeSheet = () => { $('#sheet').hidden = true; $('#sheet').innerHTML = ''; };

const guardar = () => { persist(); closeSheet(); render(); };
// Aplica un cambio y ofrece deshacerlo restaurando la foto anterior de los datos.
function undoable(msg, change) {
  const { productos, movs, emp, caja, draft } = S;
  const antes = structuredClone({ productos, movs, emp, caja, draft });
  change(); guardar();
  toast(msg, () => { Object.assign(S, antes); guardar(); });
}

const radios = (name, opts, sel) => `<div class="chips wrap">${opts.map(([v, n]) =>
  `<label class="chip"><input type="radio" name="${name}" value="${v}" ${v === sel ? 'checked' : ''}>${n}</label>`).join('')}</div>`;

function prodSheet(id) {
  const p = byId(id), h = S.movs.filter(m => m.pid === id).slice(-15).reverse();
  openSheet(`<h2>${esc(p.nombre)}</h2><p class="meta">${qty(p.stock)} ${esc(p.unidad)} · mín ${qty(p.min)} · ${cop(p.costo)}/${esc(p.unidad)}</p>
    <div class="grid"><button class="pri" data-act="mov" data-t="ENTRADA" data-id="${id}">＋ Entrada</button>
    <button data-act="mov" data-t="SALIDA" data-id="${id}">− Salida</button>
    <button data-act="mov" data-t="MERMA" data-id="${id}">Merma</button>
    <button data-act="mov" data-t="AJUSTE" data-id="${id}">Contar</button></div>
    <h3>Movimientos <small>(toca uno para corregirlo)</small></h3>${h.map(m => `<button class="li" data-act="editm" data-id="${m.id}">
    <span>${diaCorto(jornada(m.ts))} · ${TIPO[m.t]}${m.motivo ? ' · ' + esc(m.motivo) : ''}</span><b>${m.c > 0 ? '+' : ''}${qty(m.c)} ✎</b></button>`).join('') || '<p class="meta">Sin movimientos</p>'}
    <div class="grid"><button data-act="editp" data-id="${id}">Editar producto</button><button class="danger" data-act="delp" data-id="${id}">Eliminar</button></div>`, false);
}

function movSheet(id, t) {
  const p = byId(id);
  openSheet(`<h2>${TIPO[t]} · ${esc(p.nombre)}</h2><form data-form="mov" data-id="${id}" data-t="${t}">
    <label>${t === 'AJUSTE' ? 'Cantidad contada' : 'Cantidad'} (${esc(p.unidad)})<input name="cant" inputmode="decimal" autocomplete="off" required></label>
    ${t === 'ENTRADA' ? `<label>Costo por ${esc(p.unidad)} (opcional)<input name="costo" inputmode="numeric" value="${p.costo ? txt(p.costo) : ''}"></label>
      <label>¿Anotar el pago en Caja?</label>${radios('medio', [['', 'No'], ...ORIGEN], '')}` : ''}
    ${t === 'MERMA' ? radios('motivo', MOTIVOS.map(m => [m, m]), MOTIVOS[0]) : ''}
    <button class="pri">Guardar</button></form>`);
}

// Stock que quedó justo después de un movimiento (se reconstruye desde el actual).
function despues(m) {
  const L = S.movs.filter(x => x.pid === m.pid), sig = L.slice(L.indexOf(m) + 1);
  return { sig, stock: r3(byId(m.pid).stock - suma(sig, x => x.c)) };
}

// Lo movido después de una entrada, hasta la siguiente, heredó su costo: si ese costo cambia, cambia también.
function reheredar(m, nuevo) {
  for (const x of despues(m).sig) {
    if (x.t === 'ENTRADA') { if (x.costoAntes === m.costo) x.costoAntes = nuevo; return; }
    if (x.costo === m.costo) x.costo = nuevo;
  }
}

function editMovSheet(mid) {
  const m = S.movs.find(x => x.id === mid), p = byId(m.pid);
  const val = m.t === 'AJUSTE' ? despues(m).stock : Math.abs(m.c);
  openSheet(`<h2>Corregir ${TIPO[m.t].toLowerCase()}</h2><p class="meta">${esc(p.nombre)} · ${diaCorto(jornada(m.ts))}</p><form data-form="editm" data-id="${mid}">
    <label>${m.t === 'AJUSTE' ? 'Cantidad contada' : 'Cantidad'} (${esc(p.unidad)})<input name="cant" inputmode="decimal" autocomplete="off" value="${txt(val)}" required></label>
    ${m.t === 'ENTRADA' ? `<label>Costo por ${esc(p.unidad)}<input name="costo" inputmode="numeric" value="${m.costo ? txt(m.costo) : ''}"></label>` : ''}
    ${m.t === 'MERMA' ? radios('motivo', MOTIVOS.map(x => [x, x]), m.motivo) : ''}
    <button class="pri">Guardar corrección</button></form><button class="danger wide" data-act="delm" data-id="${mid}">Anular movimiento</button>`, false);
}

/* Corrige (valor) o anula (null) un movimiento. Un conteo posterior es la verdad física:
   absorbe la diferencia y el stock actual no se mueve. Devuelve un error o la función que aplica. */
function planCorreccion(m, valor) {
  const p = byId(m.pid), { sig, stock } = despues(m);
  const c = valor === null ? 0 : m.t === 'AJUSTE' ? r3(valor - (stock - m.c)) : m.t === 'ENTRADA' ? valor : -valor;
  const dif = r3(c - m.c), conteo = sig.find(x => x.t === 'AJUSTE');
  let s = r3(stock + dif);
  for (const x of sig) { if (s < 0 || x === conteo) break; s = r3(s + x.c); }
  if (s < 0) return { error: 'No se puede: el stock quedaría en negativo' };
  return {
    aplicar() {
      if (conteo) conteo.c = r3(conteo.c - dif); else p.stock = r3(p.stock + dif);
      m.c = c;
    },
  };
}

function prodForm(p) {
  openSheet(`<h2>${p ? 'Editar' : 'Nuevo'} producto</h2><form data-form="prod" data-id="${p?.id || ''}">
    <label>Nombre<input name="nombre" required value="${esc(p?.nombre)}"></label>
    <label>Categoría<select name="cat">${p ? '' : '<option value="" disabled selected>Elige una…</option>'}
      ${[...new Set([...CATS, ...S.productos.map(x => x.cat)])].map(c => `<option value="${esc(c)}" ${p?.cat === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}
      <option value="+">＋ Nueva categoría…</option></select></label>
    <label id="catn" hidden>Nombre de la categoría<input name="catn" autocomplete="off"></label>
    <label>Unidad<select name="unidad">${[...new Set([...UNIDADES, ...(p ? [p.unidad] : [])])].map(u => `<option ${p?.unidad === u ? 'selected' : ''}>${esc(u)}</option>`).join('')}</select></label>
    ${p ? '' : '<label>Stock inicial<input name="stock" inputmode="decimal" placeholder="0"></label>'}
    <label>Mínimo (avisa al llegar a esta cantidad)<input name="min" inputmode="decimal" value="${p?.min ? txt(p.min) : ''}" placeholder="0"></label>
    <label>Costo por unidad (COP)<input name="costo" inputmode="numeric" value="${p?.costo ? txt(p.costo) : ''}" placeholder="0"></label>
    <button class="pri">Guardar</button></form>`, !p);
}

function empSheet(id) {
  const e = byId(id);
  openSheet(`<h2>${esc(e.nombre)}</h2><p class="meta">Debe: <b class="${e.saldo > 0 ? 'neg' : ''}">${cop(e.saldo)}</b></p>
    <div class="grid"><button class="pri" data-act="cta" data-s="mas" data-id="${id}">＋ Suma deuda</button>
    <button data-act="cta" data-s="ab" data-id="${id}">Abono</button></div><h3>Historial</h3>
    ${[...e.h].reverse().slice(0, 10).map(x => `<div class="li"><span>${diaCorto(jornada(x.ts))}${x.medio ? ' · ' + MEDIO[x.medio] : ''}${x.nota ? ' · ' + esc(x.nota) : ''}</span><b>${cop(x.monto)}</b></div>`).join('') || '<p class="meta">Sin movimientos</p>'}
    <button class="danger wide" data-act="dele" data-id="${id}">Eliminar empleado</button>`, false);
}

const CONTEO = [['', 'Antes de pagar turnos'], ['1', 'Después de pagar turnos']]; // '' = antes
function cierreSheet(f, aviso) {
  const L = S.caja.filter(c => c.cierre && jornada(c.ts) === f);
  const val = fn => { const c = L.find(fn); return c ? txt(c.monto) : ''; };
  const despues = L.length ? L.some(c => c.despues) : S.contarDespues;
  // De madrugada "hoy" todavía es ayer: se dice para que no sorprenda la fecha.
  const madrugada = new Date().getHours() < CORTE;
  const campo = (name, label, v, extra = '') => `<label>${label}<input name="${name}" inputmode="numeric" autocomplete="off" value="${v}" ${extra}></label>`;
  openSheet(`<h2>Cierre del día</h2><p class="meta">Cuenta la plata sin la base. Domicilios y abonos van incluidos.</p><form data-form="cierre" data-orig="${L.length ? f : ''}">
    ${aviso ? `<div class="warn" role="status"><span>${aviso}</span></div>` : ''}
    ${madrugada ? `<p class="meta" id="ayer" ${f === jornada(Date.now()) ? '' : 'hidden'}>Todavía no son las ${CORTE} a. m.: este cierre cuenta para ayer, ${diaCorto(jornada(Date.now()))}.</p>` : ''}
    <label>¿Cuándo contaste la plata?</label>${radios('despues', CONTEO, despues ? '1' : '')}
    ${campo('ef', 'Efectivo contado', val(c => c.tipo === 'in' && c.medio === 'ef'), 'required')}
    ${campo('cons', 'Consignaciones (opcional)', val(c => c.tipo === 'in' && c.medio === 'cons'))}
    ${campo('turnos', 'Pago de turnos de hoy (total)', val(c => c.turnos))}
    <label>Fecha<input name="fecha" type="date" value="${f}" max="${jornada(Date.now())}" required></label>
    <button class="pri">Guardar cierre</button></form>
    ${L.length ? `<button class="danger wide" data-act="delcierre" data-v="${f}">Eliminar cierre del ${diaCorto(f)}</button>` : ''}`, !L.length);
}

function pagoSheet(tipo, c) {
  const sugeridas = tipo === 'in' ? ['Ventas del día'] : ['Pan', 'Carnes', 'Gaseosas', 'Salsas', 'Empaques', 'Servicios', 'Arriendo'];
  const fechaIni = c?.ts || (periodo.length > 7 ? new Date(periodo + 'T12:00').getTime() : Date.now());
  const hoy = jornada(Date.now()), max = tipo === 'out' ? hoy : ''; // un gasto no puede ser de un día futuro
  const f = !c && max && jornada(fechaIni) > max ? max : jornada(fechaIni);
  openSheet(`<h2>${c ? 'Editar' : 'Nuevo'} ${tipo === 'in' ? 'ingreso' : 'gasto'}</h2><form data-form="pago" data-id="${c?.id || ''}" data-tipo="${tipo}">
    <label>Monto (COP)<input name="monto" inputmode="numeric" autocomplete="off" value="${c ? txt(c.monto) : ''}" required></label>
    ${tipo === 'in' ? radios('medio', [['ef', 'Efectivo'], ['cons', 'Consignación']], c?.medio || 'ef')
      : `<label>¿Con qué se pagó?</label>${radios('medio', ORIGEN, c && (c.delDia ? 'efd' : c.medio))}`}
    <label>Concepto<input name="nota" list="notas" value="${esc(c?.nota)}" placeholder="${sugeridas[0]}"></label>
    <datalist id="notas">${sugeridas.map(n => `<option>${n}</option>`).join('')}</datalist>
    <label>Fecha<input name="fecha" type="date" value="${f}" ${max ? `max="${max}"` : ''} required></label>
    <button class="pri">Guardar</button></form>
    ${c ? `<button class="danger wide" data-act="delc" data-id="${c.id}">Eliminar</button>` : ''}`, !c);
}

// ---------- gráficas ----------
const GRAF = [['valor', 'Valor por categoría'], ['meses', 'Ventas vs gastos'], ['medio', 'Efectivo vs consig.'], ['consumo', 'Más consumido'], ['merma', 'Merma']];

function barras(datos, vacio) {
  const L = datos.filter(d => d[1] > 0).sort((a, b) => b[1] - a[1]).slice(0, 8), max = L[0]?.[1];
  return L.map(([n, v]) => `<div class="hbar"><div><span>${esc(n)}</span><b>${cop(v)}</b></div><i style="width:${Math.max(2, v / max * 100)}%"></i></div>`).join('')
    || `<div class="empty">${vacio}</div>`;
}
const sumarPor = (L, clave, valor) => Object.entries(L.reduce((o, x) => { const k = clave(x); o[k] = (o[k] || 0) + valor(x); return o; }, {}));
const leyenda = items => `<div class="legend">${items.map(([cls, n, v]) => `<div><i class="${cls}"></i><span>${n}</span>${v === undefined ? '' : `<b>${cop(v)}</b>`}</div>`).join('')}</div>`;

const CHART = {
  valor: () => '<p class="meta">Plata invertida en lo que hay hoy.</p>'
    + barras(sumarPor(S.productos, p => p.cat, p => p.stock * p.costo), 'Pon el costo a los productos para ver esta gráfica.'),
  meses() {
    const M = [...Array(6)].map((_, i) => { const d = new Date(mesActual() + '-01T12:00'); d.setMonth(d.getMonth() - 5 + i); const L = enPeriodo(dia(d).slice(0, 7));
      return { n: d.toLocaleDateString('es-CO', { month: 'short' }).replace('.', ''), in: venta(L), out: total(L, 'out') }; });
    const max = Math.max(...M.flatMap(m => [m.in, m.out]));
    if (!max) return '<div class="empty">Aún no hay cierres ni gastos en Caja.</div>';
    return leyenda([['s1', 'Vendido'], ['s2', 'Gastos']])
      + `<div class="cols" aria-hidden="true">${M.map(m => `<div><span><i class="s1" style="height:${m.in / max * 100}%"></i><i class="s2" style="height:${m.out / max * 100}%"></i></span><small>${m.n}</small></div>`).join('')}</div>
      <table><tr><th>Mes</th><th>Vendido</th><th>Gastos</th></tr>${M.filter(m => m.in || m.out).map(m => `<tr><td>${m.n}</td><td>${cop(m.in)}</td><td>${cop(m.out)}</td></tr>`).join('')}</table>`;
  },
  medio() {
    const L = enPeriodo(mesActual());
    const dona = (n, ef, cons) => {
      if (!ef && !cons) return `<h3>${n} este mes</h3><p class="meta">Sin pagos</p>`;
      const p = ef / (ef + cons) * 100;
      return `<h3>${n} este mes</h3><div class="donut-row"><div class="donut" style="--p:${p}%" role="img" aria-label="Efectivo ${Math.round(p)}%"><b>${Math.round(p)}%<small>efectivo</small></b></div>
        ${leyenda([['s1', 'Efectivo', ef], ['s2', 'Consignación', cons]])}</div>`;
    };
    return dona('Vendido', venta(L, 'ef'), venta(L, 'cons')) + dona('Gastos', total(L, 'out', 'ef'), total(L, 'out', 'cons'));
  },
  consumo() {
    const desde = Date.now() - 30 * 864e5;
    // Salidas y faltantes encontrados al contar: así sirve aunque solo se hagan conteos.
    const L = consumos(S.movs.filter(m => m.ts >= desde && (m.t === 'SALIDA' || m.t === 'AJUSTE')));
    return '<p class="meta">Últimos 30 días, en pesos (salidas y faltantes al contar).</p>'
      + barras(sumarPor(L, m => byId(m.pid)?.nombre || '—', m => -m.c * m.costo), 'Sin consumo registrado (o los productos no tienen costo).');
  },
  merma: () => '<p class="meta">Lo perdido este mes, por motivo.</p>'
    + barras(sumarPor(mermas(), m => m.motivo || 'Otro', m => -m.c * m.costo), 'Sin merma este mes 🎉'),
};

function chartSheet(k) {
  openSheet(`<h2>Gráficas</h2><div class="chips wrap">${GRAF.map(([v, n]) => `<button class="chip ${v === k ? 'on' : ''}" data-act="chart" data-v="${v}" aria-pressed="${v === k}">${n}</button>`).join('')}</div>${CHART[k]()}`, false);
}

// ---------- archivos ----------
// Devuelve 'compartido', 'descargado' o false (el usuario cerró la hoja de compartir).
async function saveFile(name, type, content) {
  const f = new File([content], name, { type });
  // La hoja de compartir solo en iPhone: Chrome y Brave dicen que pueden y luego rechazan los .json.
  if (isIOS && navigator.canShare?.({ files: [f] })) {
    try { await navigator.share({ files: [f] }); return 'compartido'; }
    catch (e) { if (e.name === 'AbortError') return false; } // cualquier otro fallo: se descarga
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  return 'descargado';
}

// Excel en español usa ";" y coma decimal. El apóstrofo evita que un nombre se ejecute como fórmula.
const csv = rows => '﻿' + rows.map(r => r.map(v => {
  if (typeof v === 'number') return txt(v);
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}).join(';')).join('\r\n');

const csvInv = () => csv([['Producto', 'Categoría', 'Unidad', 'Stock', 'Mínimo', 'Costo', 'Valor', 'Estado'],
  ...[...S.productos].sort(porCat).map(p => [p.nombre, p.cat, p.unidad, p.stock, p.min, p.costo, r3(p.stock * p.costo), stTxt[st(p)]])]);
const csvCaja = () => csv([['Fecha', 'Tipo', 'Medio', 'Concepto', 'Monto', 'Pagado antes de contar', 'Cuenta como vendido'],
  ...[...S.caja].sort((a, b) => a.ts - b.ts).map(c => [jornada(c.ts), c.tipo === 'in' ? 'Ingreso' : 'Gasto', MEDIO[c.medio], c.nota, c.monto, c.tipo === 'out' ? (c.delDia ? 'Sí' : 'No') : '', venta([c])])]);

// ---------- abonos ligados a Caja ----------
// Si el pago de Caja viene de un abono, refleja el cambio (o su eliminación: null) en la deuda del empleado.
function ajustarAbono(c, nuevo) {
  const e = c.abonoId && S.emp.find(x => x.id === c.empId), x = e && e.h.find(h => h.id === c.abonoId);
  if (!x) return;
  const monto = nuevo ? -nuevo.monto : 0;
  e.saldo = r3(e.saldo + monto - x.monto);
  if (nuevo) Object.assign(x, { monto, medio: nuevo.medio, ts: nuevo.ts });
  else e.h = e.h.filter(h => h !== x);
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
  tab({ v }) { view = v; q = ''; cat = ''; periodo = ''; render(); scrollTo(0, 0); },
  cat({ v }) { cat = v; render(); },
  close: closeSheet,
  newp() { prodForm(); },
  prod({ id }) { prodSheet(id); },
  mov({ id, t }) { movSheet(id, t); },
  editp({ id }) { prodForm(byId(id)); },
  delp({ id }) {
    if (!confirm(`¿Eliminar el producto "${byId(id).nombre}" y sus movimientos?`)) return;
    undoable('Producto eliminado', () => {
      S.productos = S.productos.filter(x => x.id !== id); S.movs = S.movs.filter(m => m.pid !== id); delete S.draft[id];
    });
  },
  editm({ id }) { editMovSheet(id); },
  delm({ id }) {
    const m = S.movs.find(x => x.id === id), plan = planCorreccion(m, null);
    if (plan.error) return toast(plan.error);
    const p = byId(m.pid), ultima = S.movs.filter(x => x.pid === m.pid && x.t === 'ENTRADA').at(-1) === m;
    undoable('Movimiento anulado', () => {
      // Solo si el costo vigente es el que puso esta entrada (no uno escrito a mano después).
      if (ultima && m.costoAntes !== undefined && p.costo === m.costo) p.costo = m.costoAntes;
      if (m.t === 'ENTRADA' && m.costoAntes !== undefined) reheredar(m, m.costoAntes);
      plan.aplicar(); S.movs = S.movs.filter(x => x !== m); S.caja = S.caja.filter(c => c.movId !== id);
    });
  },
  seed() {
    const hay = new Set(S.productos.map(p => norm(p.nombre)));
    const nuevos = SEED.flatMap(([c, unidad, L]) => L.filter(n => !hay.has(norm(n)))
      .map(nombre => ({ id: uid(), nombre, cat: c, unidad, min: 0, costo: 0, stock: 0 })));
    if (!nuevos.length) return toast('Ya están todos cargados');
    undoable(`${nuevos.length} productos agregados`, () => S.productos.push(...nuevos));
  },
  count() { counting = true; q = ''; cat = ''; closeSheet(); hideToast(); render(); scrollTo(0, 0); },
  exitcount() { counting = false; q = ''; cat = ''; render(); scrollTo(0, 0); },
  clear() {
    if (!Object.keys(S.draft).length) return;
    undoable('Conteo borrado', () => { S.draft = {}; });
  },
  step({ id, d }) {
    const el = $(`[data-cnt="${id}"]`), actual = el.value.trim() === '' ? byId(id).stock : num(el.value);
    el.value = txt(Math.max(0, (Number.isNaN(actual) ? 0 : actual) + Number(d)));
    setDraft(id, el.value);
  },
  savecount() {
    const L = Object.entries(S.draft).map(([id, v]) => [byId(id), num(v)]);
    if (!L.length) return toast('Aún no has contado nada');
    const mal = L.find(([, v]) => !(v >= 0));
    if (mal) return toast(`Revisa la cantidad de ${mal[0].nombre}`);
    counting = false; q = ''; cat = '';
    // Se registra aunque no cambie: es la prueba de que ese día se contó (y fija el stock ante correcciones).
    undoable(`Conteo guardado (${L.length})`, () => {
      for (const [p, v] of L) { S.movs.push({ id: uid(), pid: p.id, t: 'AJUSTE', c: r3(v - p.stock), costo: p.costo, motivo: '', ts: Date.now() }); p.stock = r3(v); }
      S.draft = {};
    });
    scrollTo(0, 0);
  },
  share() {
    const t = 'Pedido ' + new Date().toLocaleDateString('es-CO') + '\n'
      + S.productos.filter(p => low(p) && cant(p) > 0).map(p => `• ${p.nombre}: ${qty(cant(p))} ${p.unidad}`).join('\n');
    navigator.share ? navigator.share({ text: t }).catch(() => {}) : window.open('https://wa.me/?text=' + encodeURIComponent(t));
  },
  charts() { chartSheet(view === 'caja' ? 'meses' : 'valor'); },
  chart({ v }) { chartSheet(v); },
  contar({ v }) { S.contarDespues = !!v; persist(); render(); },
  per({ v }) { periodo = v === 'dia' ? jornada(Date.now()) : periodo.slice(0, 7); render(); },
  mover({ d }) {
    const porDia = periodo.length > 7, x = new Date((porDia ? periodo : periodo + '-15') + 'T12:00');
    if (porDia) x.setDate(x.getDate() + Number(d)); else x.setMonth(x.getMonth() + Number(d));
    periodo = dia(x).slice(0, periodo.length); render();
  },
  cierre() { if (alDia()) render(); cierreSheet(periodo.length > 7 && periodo <= jornada(Date.now()) ? periodo : jornada(Date.now())); },
  delcierre({ v }) { undoable('Cierre eliminado', () => { S.caja = S.caja.filter(c => !(c.cierre && jornada(c.ts) === v)); }); },
  pago({ v }) { if (alDia()) render(); pagoSheet(v); },
  editc({ id }) { const c = S.caja.find(x => x.id === id); c.cierre ? cierreSheet(jornada(c.ts)) : pagoSheet(c.tipo, c); },
  delc({ id }) {
    undoable('Pago eliminado', () => { ajustarAbono(S.caja.find(c => c.id === id), null); S.caja = S.caja.filter(c => c.id !== id); });
  },
  newe() { openSheet('<h2>Nuevo empleado</h2><form data-form="emp"><label>Nombre<input name="nombre" required></label><button class="pri">Guardar</button></form>'); },
  emp({ id }) { empSheet(id); },
  cta({ id, s }) {
    const e = byId(id);
    openSheet(`<h2>${s === 'mas' ? 'Suma deuda' : 'Abono'} · ${esc(e.nombre)}</h2><form data-form="cuenta" data-id="${id}" data-s="${s}">
      <label>Monto (COP)<input name="monto" inputmode="numeric" autocomplete="off" required></label>
      ${s === 'ab' ? radios('medio', Object.entries(MEDIO), 'ef') : ''}
      <label>Nota (opcional)<input name="nota"></label><button class="pri">Guardar</button></form>`);
  },
  dele({ id }) {
    const e = byId(id);
    if (!confirm(`¿Eliminar a ${e.nombre}?` + (e.saldo > 0 ? ` Todavía debe ${cop(e.saldo)}.` : ''))) return;
    undoable('Empleado eliminado', () => { S.emp = S.emp.filter(x => x.id !== id); });
  },
  chpin() {
    openSheet(`<h2>Cambiar PIN</h2><form data-form="chpin">
      <label>PIN actual<input name="a" type="password" inputmode="numeric" maxlength="6" required></label>
      <label>PIN nuevo<input name="n" type="password" inputmode="numeric" maxlength="6" required></label>
      <label>Confirmar PIN nuevo<input name="c" type="password" inputmode="numeric" maxlength="6" required></label>
      <button class="pri">Guardar</button></form>`);
  },
  lock() { lock(); },
  async exp() {
    const ts = Date.now();
    // Nombre fijo: al "Reemplazar" en Archivos no se acumulan copias.
    const como = await saveFile('inventario.json', 'application/json', JSON.stringify({ ...S, lastBackup: ts }));
    if (!como) return;
    S.lastBackup = ts; persist(); render(); toast(como === 'descargado' ? 'Copia guardada en Descargas' : 'Copia guardada');
  },
  imp() { $('#imp').click(); },
  csvinv() { saveFile('inventario.csv', 'text/csv', csvInv()); },
  csvcaja() { saveFile('caja.csv', 'text/csv', csvCaja()); },
};

// ---------- formularios ----------
const FORM = {
  mov(d, { id, t }) {
    const p = byId(id), c = num(d.cant);
    if (!(c >= 0) || (t !== 'AJUSTE' && c <= 0)) return toast('Cantidad inválida');
    if ((t === 'SALIDA' || t === 'MERMA') && c > p.stock) return toast(`Solo hay ${qty(p.stock)} ${p.unidad}`);
    const k = d.costo ? money(d.costo) : 0;
    if (d.costo && !(k >= 0)) return toast('Costo inválido');
    if (d.medio && !(k || p.costo)) return toast('Para anotar el pago, escribe el costo');
    undoable('Guardado', () => {
      const delta = t === 'AJUSTE' ? r3(c - p.stock) : t === 'ENTRADA' ? c : -c;
      p.stock = r3(p.stock + delta);
      const costoAntes = p.costo;
      if (k > 0) p.costo = k;
      const m = { id: uid(), pid: id, t, c: delta, costo: p.costo, motivo: d.motivo || '', ts: Date.now() };
      if (t === 'ENTRADA') m.costoAntes = costoAntes; // para devolverlo si se anula
      S.movs.push(m); delete S.draft[id];
      if (d.medio) S.caja.push({ id: uid(), ts: m.ts, tipo: 'out', ...origen(d.medio), monto: Math.round(c * m.costo), nota: `${p.nombre} × ${qty(c)}`, movId: m.id });
    });
  },
  editm(d, { id }) {
    const m = S.movs.find(x => x.id === id), p = byId(m.pid), v = num(d.cant);
    if (!(v >= 0) || (m.t !== 'AJUSTE' && v <= 0)) return toast('Cantidad inválida');
    const k = d.costo ? money(d.costo) : m.costo;
    if (!(k >= 0)) return toast('Costo inválido');
    const plan = planCorreccion(m, v);
    if (plan.error) return toast(plan.error);
    // El pago ligado solo se recalcula si cambió la entrada y nadie ajustó el monto a mano.
    const pago = m.t === 'ENTRADA' && S.caja.find(x => x.movId === m.id);
    const cambia = pago && (v !== m.c || k !== m.costo), aMano = cambia && pago.monto !== Math.round(m.c * m.costo);
    undoable(aMano ? 'Corregido. El pago en Caja no cambió porque lo editaste a mano: revísalo.' : 'Movimiento corregido', () => {
      plan.aplicar();
      if (m.t === 'MERMA') m.motivo = d.motivo || m.motivo;
      if (m.t === 'ENTRADA') {
        if (k > 0) reheredar(m, k);
        m.costo = k;
        if (S.movs.filter(x => x.pid === p.id && x.t === 'ENTRADA').at(-1) === m && k > 0) p.costo = k;
        if (cambia && !aMano) { pago.monto = Math.round(v * k); pago.nota = `${p.nombre} × ${qty(v)}`; }
      }
      delete S.draft[p.id];
    });
  },
  prod(d, { id }) {
    const min = d.min.trim() ? num(d.min) : 0, costo = d.costo.trim() ? money(d.costo) : 0, stock = d.stock?.trim() ? num(d.stock) : 0;
    const o = { nombre: d.nombre.trim(), cat: d.cat === '+' ? mismaCat(d.catn || '') : (d.cat || '').trim(), unidad: d.unidad, min, costo };
    if (!o.nombre) return toast('Escribe el nombre');
    if (!o.cat) return toast('Elige la categoría');
    if (!(min >= 0 && costo >= 0 && stock >= 0)) return toast('Revisa los números');
    if (id) Object.assign(byId(id), o); else S.productos.push({ id: uid(), ...o, stock: r3(stock) });
    guardar();
  },
  pago(d, { id, tipo }) {
    const monto = money(d.monto);
    if (!(monto > 0)) return toast('Monto inválido');
    if (!d.medio) return toast('Elige con qué se pagó');
    const viejo = S.caja.find(c => c.id === id);
    const ts = viejo && jornada(viejo.ts) === d.fecha ? viejo.ts : d.fecha === jornada(Date.now()) ? Date.now() : new Date(d.fecha + 'T12:00').getTime();
    const t = viejo?.abonoId ? 'in' : tipo;
    if (!ts || (t === 'out' && d.fecha > jornada(Date.now()))) return toast('Fecha inválida');
    const o = { ts, tipo: t, ...(t === 'out' ? origen(d.medio) : { medio: d.medio }), monto, nota: d.nota.trim() };
    periodo = jornada(ts).slice(0, periodo.length || 10);
    if (viejo?.abonoId) return undoable('Guardado', () => { ajustarAbono(viejo, o); Object.assign(viejo, o); });
    if (viejo) Object.assign(viejo, o); else S.caja.push({ id: uid(), ...o });
    guardar(); toast('Guardado');
  },
  cierre(d, { orig }) {
    const despues = d.despues === undefined ? S.contarDespues : !!d.despues;
    const ef = money(d.ef), cons = d.cons.trim() ? money(d.cons) : 0, turnos = d.turnos.trim() ? money(d.turnos) : 0;
    if (!(ef >= 0 && cons >= 0 && turnos >= 0)) return toast('Monto inválido');
    const ts = d.fecha === jornada(Date.now()) ? Date.now() : new Date(d.fecha + 'T12:00').getTime();
    if (!ts || d.fecha > jornada(Date.now())) return toast('Fecha inválida');
    periodo = d.fecha.slice(0, periodo.length || 10);
    // Cambiar la fecha de un cierre guardado es moverlo: el día original queda sin cierre.
    const mover = orig && orig !== d.fecha;
    if (mover && !confirm(`¿Mover el cierre del ${diaCorto(orig)} al ${diaCorto(d.fecha)}?`)) return;
    // Un solo cierre por día: guardar de nuevo lo reemplaza.
    undoable(mover ? 'Cierre movido' : 'Cierre guardado', () => {
      S.caja = S.caja.filter(c => !(c.cierre && [d.fecha, orig].includes(jornada(c.ts))));
      const add = o => S.caja.push({ id: uid(), ts, cierre: true, despues, ...o });
      add({ tipo: 'in', medio: 'ef', monto: ef, nota: 'Cierre del día' });
      if (cons) add({ tipo: 'in', medio: 'cons', monto: cons, nota: 'Cierre del día' });
      if (turnos) add({ tipo: 'out', medio: 'ef', delDia: despues, turnos: true, monto: turnos, nota: 'Turnos del día' });
    });
  },
  emp(d) {
    if (!d.nombre.trim()) return;
    S.emp.push({ id: uid(), nombre: d.nombre.trim(), saldo: 0, h: [] });
    guardar();
  },
  cuenta(d, { id, s }) {
    const m = money(d.monto);
    if (!(m > 0)) return toast('Monto inválido');
    undoable('Guardado', () => {
      const e = byId(id), delta = s === 'mas' ? m : -m, ts = Date.now();
      // Un abono en efectivo o consignación es plata que entra; el descuento de nómina no.
      const enCaja = d.medio === 'ef' || d.medio === 'cons', abonoId = uid();
      e.saldo = r3(e.saldo + delta); e.h.push({ id: abonoId, ts, monto: delta, medio: d.medio, nota: d.nota.trim() });
      if (enCaja) S.caja.push({ id: uid(), ts, tipo: 'in', medio: d.medio, monto: m, nota: `Abono ${e.nombre}`, abonoId, empId: id });
    });
  },
  async chpin(d) {
    if (await hashPin(d.a, S.pin.salt) !== S.pin.hash) return toast('PIN actual incorrecto');
    if (!/^\d{4,6}$/.test(d.n) || d.n !== d.c) return toast('PIN nuevo inválido o no coincide');
    const salt = uid(); S.pin = { salt, hash: await hashPin(d.n, salt) };
    persist(); closeSheet(); toast('PIN cambiado');
  },
};

// ---------- eventos ----------
function lock() { locked = true; pinBuf = ''; periodo = ''; closeSheet(); hideToast(); render(); }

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
  if (e.target.id === 'q') { q = e.target.value; $('#list').innerHTML = counting ? countList() : listHTML(); }
  else if (e.target.dataset.cnt) setDraft(e.target.dataset.cnt, e.target.value);
  else if (e.target.dataset.ped) {
    const { ped } = e.target.dataset, v = e.target.value.trim();
    if (v === '') delete S.pedido[ped]; else S.pedido[ped] = v;
    $('#pcost').textContent = cop(costoPedido()); persist();
  }
});
// Una copia dañada o a mano no debe reemplazar los datos: cada registro tiene que traer lo mínimo que la app usa.
function copiaValida(d) {
  const obj = x => x !== null && typeof x === 'object' && !Array.isArray(x);
  const ok = (L, f) => Array.isArray(L) && L.every(x => obj(x) && f(x));
  const str = x => typeof x === 'string' && x !== '';
  const nums = (x, ...ks) => ks.every(k => x[k] === undefined || Number.isFinite(x[k]));
  return obj(d)
    && ok(d.productos, p => str(p.id) && str(p.nombre) && nums(p, 'stock', 'min', 'costo'))
    && ok(d.movs, m => str(m.pid) && Number.isFinite(m.c) && nums(m, 'costo', 'ts'))
    && ok(d.emp, e => str(e.id) && str(e.nombre) && nums(e, 'saldo'))
    && ok(d.caja ?? [], c => str(c.id) && nums(c, 'monto', 'ts'))
    && [d.draft, d.pedido].every(x => x === undefined || obj(x));
}
document.addEventListener('change', async e => {
  if (e.target.name === 'cat') $('#catn').hidden = e.target.value !== '+';
  if (e.target.name === 'fecha' && e.target.form.dataset.form === 'cierre') {
    const f = e.target.value, { orig } = e.target.form.dataset;
    if (f !== orig && S.caja.some(c => c.cierre && jornada(c.ts) === f))
      return cierreSheet(f, `El ${diaCorto(f)} ya tenía un cierre. Estos son sus datos guardados.`);
    const borrar = $('#sheet [data-act=delcierre]'); // solo se ofrece eliminar la fecha que se está viendo
    if (borrar) borrar.hidden = f !== orig;
    const ayer = $('#ayer');
    if (ayer) ayer.hidden = f !== jornada(Date.now());
  }
  if (e.target.id !== 'imp') return;
  try {
    const d = JSON.parse(await e.target.files[0].text());
    if (!copiaValida(d)) throw 0;
    if (!confirm('¿Reemplazar todos los datos actuales con esta copia?')) return;
    const { pin, fails, lockUntil } = S; // el PIN y sus bloqueos son de este teléfono, no de la copia
    S = { ...EMPTY(), ...d, pin, fails, lockUntil }; S.since ||= Date.now(); lock(); await persist();
  } catch { toast('Archivo inválido'); }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) hiddenAt = Date.now();
  else if (S?.pin && !locked && Date.now() - hiddenAt > 120000) lock();
});

// ---------- arranque ----------
(async () => {
  try { S = { ...EMPTY(), ...(await kv('readonly', s => s.get('state'))) }; }
  catch { return document.body.textContent = 'Este navegador no permite guardar datos. Abre la app desde el icono instalado.'; }
  if (!S.since) { S.since = Date.now(); persist(); }
  navigator.storage?.persist?.();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  render();
})();
