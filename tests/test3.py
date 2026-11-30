"""Regresiones de hallazgos corregidos. Cada caso parte de datos vacíos."""
import json
from common import *

CASOS = []


def caso(f):
    CASOS.append(f)
    return f


def limpiar(page):
    page.evaluate("""() => { Object.assign(S, { productos: [], movs: [], emp: [], caja: [], draft: {} });
        counting = false; q = ''; cat = ''; mes = ''; view = 'inv'; closeSheet(); hideToast(); persist(); render(); }""")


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


# --- fin ---


def body(page, ctx, url):
    setup(page)
    for f in CASOS:
        limpiar(page)
        f(page)


run(body)
