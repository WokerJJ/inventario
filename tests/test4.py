"""Regresiones de caja, consumo y categorías. Reloj simulado; cada caso parte de datos vacíos."""
import datetime

from common import *

CASOS = []
BOGOTA = datetime.timezone(datetime.timedelta(hours=-5))


def caso(f):
    CASOS.append(f)
    return f


def hora(d, h=20):
    """Fija el reloj del teléfono en noviembre de 2026."""
    return datetime.datetime(2026, 11, d, h, 0, tzinfo=BOGOTA)


def limpiar(page):
    page.clock.set_system_time(hora(10))
    page.evaluate("""() => { Object.assign(S, { productos: [], movs: [], emp: [], caja: [], draft: {} });
        counting = false; q = ''; cat = ''; periodo = ''; view = 'inv'; closeSheet(); hideToast(); persist(); render(); }""")


def corta(page, d):
    return page.evaluate("d => fecha(new Date(d + 'T12:00'))", f'2026-11-{d:02d}')


def fecha_hoja(page):
    return page.input_value('#sheet [name=fecha]')


def cerrar_hoja(page):
    page.click('#sheet .x')


@caso
def dia_nuevo_no_usa_la_fecha_vieja(page):  # BUG-010
    tab(page, 'caja')
    boton, gasto = '[data-act=cierre]', '[data-act=pago][data-v=out]'
    assert page.inner_text(boton) == 'Cierre del día'
    # navegar a otro día a propósito se respeta, y los botones dicen la fecha
    page.click('[data-act=mover][data-d="-1"]')
    assert page.inner_text(boton) == f'Cierre del {corta(page, 9)}'
    assert corta(page, 9) in page.inner_text(gasto)
    for b in (boton, gasto):
        page.click(b)
        assert fecha_hoja(page) == '2026-11-09'
        cerrar_hoja(page)
    # bloquear vuelve a hoy
    page.evaluate('lock()')
    pin(page)
    page.wait_for_selector(boton)
    assert page.inner_text(boton) == 'Cierre del día'
    # la app quedó abierta desde ayer: ni el cierre ni el gasto usan la fecha vieja
    for dia_, b in ((11, boton), (12, gasto)):
        page.clock.set_system_time(hora(dia_))
        page.click(b)
        assert fecha_hoja(page) == f'2026-11-{dia_}'
        cerrar_hoja(page)
        assert page.inner_text(boton) == 'Cierre del día'


# --- fin ---


def body(page, ctx, url):
    page.clock.install(time=hora(10))
    page.reload()
    setup(page)
    for f in CASOS:
        limpiar(page)
        f(page)


run(body)
