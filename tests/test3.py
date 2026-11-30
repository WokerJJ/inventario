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


# --- fin ---


def body(page, ctx, url):
    setup(page)
    for f in CASOS:
        limpiar(page)
        f(page)


run(body)
