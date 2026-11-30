"""Regresiones de hallazgos corregidos. Cada caso parte de datos vacíos."""
import json
from common import *

CASOS = []


def caso(f):
    CASOS.append(f)
    return f


def limpiar(page):
    page.evaluate("""() => { Object.assign(S, { productos: [], movs: [], emp: [], caja: [], draft: {} });
        counting = false; q = ''; cat = ''; periodo = ''; view = 'inv'; closeSheet(); hideToast(); persist(); render(); }""")


def con_pan(page, **extra):
    page.evaluate("p => { S.productos.push(p); persist(); render(); }",
                  {'id': 'p1', 'nombre': 'Pan', 'cat': 'Panes', 'unidad': 'paq', 'min': 0, 'costo': 100, 'stock': 0, **extra})


@caso
def restaurar_conserva_pin_actual(page):  # BUG-001
    copia = page.evaluate("""async () => JSON.stringify({ ...S, fails: 0, lockUntil: 0,
        pin: { salt: 's', hash: await hashPin('9999', 's') } })""")
    antes = page.evaluate("() => { S.fails = 3; S.lockUntil = 12345; persist(); return [S.pin, 3, 12345]; }")
    tab(page, 'aj')
    page.once('dialog', lambda d: d.accept())
    page.set_input_files('#imp', files=[{'name': 'inventario.json', 'mimeType': 'application/json', 'buffer': copia.encode()}])
    page.wait_for_selector('.pad')
    assert page.evaluate('[S.pin, S.fails, S.lockUntil]') == antes
    pin(page)  # el PIN de siempre
    page.wait_for_selector('.tabbar')


@caso
def abono_ligado_a_caja(page):  # BUG-002 / EVA-001
    ev = page.evaluate
    ev("""() => { S.emp.push({ id: 'e1', nombre: 'Ana', saldo: 50000, h: [] });
        FORM.cuenta({ monto: '20.000', medio: 'ef', nota: '' }, { id: 'e1', s: 'ab' }); }""")
    foto = "[S.emp[0] && S.emp[0].saldo, S.emp[0] && S.emp[0].h.map(x => x.monto), S.caja.map(c => [c.tipo, c.monto])]"
    inicial = [30000, [-20000], [['in', 20000]]]
    assert ev(foto) == inicial

    # editar el pago ajusta la deuda, sigue siendo ingreso y se puede deshacer
    ev("FORM.pago({ monto: '15.000', medio: 'cons', nota: 'Abono Ana', fecha: dia(Date.now()) }, { id: S.caja[0].id, tipo: 'out' })")
    assert ev(foto) == [35000, [-15000], [['in', 15000]]]
    assert ev('S.emp[0].h[0].medio') == 'cons'
    page.click('#undo')
    assert ev(foto) == inicial

    # eliminarlo devuelve la deuda; deshacer restaura ambos
    ev("ACT.delc({ id: S.caja[0].id })")
    assert ev(foto) == [50000, [], []]
    page.click('#undo')
    assert ev(foto) == inicial

    # sin empleado solo cambia la Caja
    ev("S.emp = []; ACT.delc({ id: S.caja[0].id })")
    assert ev('[S.emp.length, S.caja.length]') == [0, 0]


@caso
def reconecta_indexeddb(page):  # BUG-003
    ev = page.evaluate
    guardados = "kv('readonly', s => s.get('state')).then(x => x.emp.map(e => e.nombre))"
    # conexión cerrada (iOS al volver de segundo plano): se reabre y se guarda
    ev("async () => { (await idb).close(); S.emp.push({ id: 'b', nombre: 'Beto', saldo: 0, h: [] }); await persist(); }")
    assert ev(guardados) == ['Beto']
    # aviso de cierre del navegador: la siguiente operación usa una conexión nueva
    assert ev("async () => { const a = await idb; a.dispatchEvent(new Event('close')); await kv('readonly', s => s.get('state')); return a !== await idb; }")
    # si sigue fallando: un solo reintento y el aviso se queda hasta que lo toquen
    ev("""async () => { window.tx = IDBDatabase.prototype.transaction; window.intentos = 0;
        IDBDatabase.prototype.transaction = () => { intentos++; throw new DOMException('x', 'UnknownError'); };
        await persist(); }""")
    page.wait_for_timeout(3000)
    assert ev('intentos') == 2
    assert page.is_visible('#toast') and 'No se pudo guardar' in page.inner_text('#toast')
    ev('() => { IDBDatabase.prototype.transaction = window.tx; }')
    page.click('#toast button')
    assert page.is_hidden('#toast')


@caso
def separadores_de_miles(page):  # BUG-005
    ev = page.evaluate
    r = ev("['1.500', '1.500,5', '12.000.000', '0.500', '2.5', '2,5', '1500'].map(num)")
    assert r == [1500, 1500.5, 12000000, 0.5, 2.5, 2.5, 1500], r
    r = ev("['15,000', '1,500,000', '$ 15.000', '2500,5'].map(money)")
    assert r == [15000, 1500000, 15000, 2500.5], r
    # lo que la app escribe en un campo se vuelve a leer igual
    assert ev('[1500, 1.5, 0.125, 1500.25].map(n => num(txt(n)))') == [1500, 1.5, 0.125, 1500.25]
    # el conteo con − y ＋ entiende "1.500"
    con_pan(page, stock=3)
    page.click('[data-act=count]')
    page.fill('[data-cnt=p1]', '1.500')
    page.click('[data-act=step][data-d="1"]')
    assert page.input_value('[data-cnt=p1]') == '1501'


@caso
def corregir_entrada_respeta_pago_manual(page):  # BUG-004 / EVA-002
    ev = page.evaluate
    con_pan(page)
    ev("FORM.mov({ cant: '10', costo: '100', medio: 'ef' }, { id: 'p1', t: 'ENTRADA' })")
    corregir = lambda cant, costo='100': ev("([cant, costo]) => FORM.editm({ cant, costo }, { id: S.movs[0].id })", [cant, costo])
    pago = '[S.caja[0].monto, S.caja[0].nota]'
    corregir('12')  # monto automático: se recalcula
    assert ev(pago) == [1200, 'Pan × 12']
    ev("S.caja[0].monto = 1100; S.caja[0].nota = 'con descuento'")  # editado a mano
    corregir('12')  # sin cambios: no se toca ni se avisa
    assert ev(pago) == [1100, 'con descuento'] and 'Caja' not in page.inner_text('#toast')
    corregir('15')
    assert ev(pago) == [1100, 'con descuento'] and ev('S.movs[0].c') == 15
    assert 'Caja' in page.inner_text('#toast')
    corregir('15', '200')  # sigue siendo manual
    assert ev(pago) == [1100, 'con descuento']


@caso
def confirmar_antes_de_eliminar(page):  # BUG-006 / DIS-004
    ev = page.evaluate
    con_pan(page)
    ev("S.emp.push({ id: 'e1', nombre: 'Ana', saldo: 50000, h: [] }, { id: 'e2', nombre: 'Beto', saldo: 0, h: [] })")

    def eliminar(act, id, aceptar):
        textos = []
        page.once('dialog', lambda d: (textos.append(d.message), d.accept() if aceptar else d.dismiss()))
        ev("([act, id]) => ACT[act]({ id })", [act, id])
        assert len(textos) == 1, textos
        return textos[0]

    cuantos = '[S.productos.length, S.emp.length]'
    assert 'Pan' in eliminar('delp', 'p1', False)
    m = eliminar('dele', 'e1', False)
    assert 'Ana' in m and '50.000' in m, m
    assert ev(cuantos) == [1, 2]
    m = eliminar('dele', 'e2', True)
    assert 'Beto' in m and 'debe' not in m, m
    eliminar('delp', 'p1', True)
    assert ev(cuantos) == [0, 1]
    page.click('#undo')  # el deshacer se mantiene
    assert ev(cuantos) == [1, 1]


@caso
def anular_entrada_restaura_costo(page):  # EVA-003
    ev = page.evaluate
    con_pan(page)  # costo 100
    entrada = lambda k: ev("costo => FORM.mov({ cant: '5', costo }, { id: 'p1', t: 'ENTRADA' })", k)
    anular = lambda i: ev("i => ACT.delm({ id: S.movs.at(i).id })", i)
    costo = 'S.productos[0].costo'
    entrada('200')
    entrada('300')
    anular(0)  # no es la última: el costo vigente no cambia
    assert ev(costo) == 300
    page.click('#undo')
    anular(-1)
    assert ev(costo) == 200
    page.click('#undo')
    assert ev(costo) == 300
    anular(-1)
    anular(-1)
    assert ev(costo) == 100
    entrada('200')
    ev('S.productos[0].costo = 250')  # costo cambiado a mano después: se respeta
    anular(-1)
    assert ev(costo) == 250
    entrada('400')
    ev('delete S.movs[0].costoAntes')  # movimiento guardado antes de este cambio
    anular(-1)
    assert ev(costo) == 400


@caso
def contar_oculta_deshacer_pendiente(page):  # BUG-007
    con_pan(page, stock=3)
    page.click('[data-act=count]')
    for contar in (lambda: page.fill('[data-cnt=p1]', '8'), lambda: page.click('[data-act=step][data-d="1"]'),
                   lambda: page.click('[data-act=step][data-d="-1"]')):
        page.fill('[data-cnt=p1]', '5')
        page.click('[data-act=clear]')
        assert page.is_visible('#undo')
        contar()
        assert page.is_hidden('#undo')


# --- fin ---


def body(page, ctx, url):
    setup(page)
    for f in CASOS:
        limpiar(page)
        f(page)


run(body)
