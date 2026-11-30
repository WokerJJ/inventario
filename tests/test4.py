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
    page.evaluate("""() => { Object.assign(S, { productos: [], movs: [], emp: [], caja: [], draft: {}, contarDespues: false });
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


def poner_fecha(page, f):
    page.fill('#sheet [name=fecha]', f)
    page.dispatch_event('#sheet [name=fecha]', 'change')


def cierre(page, ef, f=None, turnos=''):
    page.click('[data-act=cierre]')
    if f:
        poner_fecha(page, f)
    page.fill('#sheet [name=ef]', ef)
    page.fill('#sheet [name=turnos]', turnos)
    save_form(page)


REG = "S.caja.map(c => [dia(c.ts), c.monto]).sort()"


@caso
def cambiar_fecha_del_cierre(page):  # BUG-011 / EVA-007
    ev = page.evaluate
    tab(page, 'caja')
    cierre(page, '100', '2026-11-08')
    tab(page, 'inv')
    tab(page, 'caja')  # de vuelta a hoy, 10
    cierre(page, '500', turnos='50')
    original = [['2026-11-08', 100], ['2026-11-10', 50], ['2026-11-10', 500]]
    assert ev(REG) == original
    borrar = '#sheet [data-act=delcierre]'
    page.click('[data-act=cierre]')
    assert corta(page, 10) in page.inner_text(borrar)
    # destino libre: se conserva lo escrito y no se puede eliminar una fecha distinta a la que se ve
    page.fill('#sheet [name=ef]', '700')
    poner_fecha(page, '2026-11-09')
    assert page.input_value('#sheet [name=ef]') == '700'
    assert page.is_hidden(borrar)
    poner_fecha(page, '2026-11-10')
    assert page.is_visible(borrar)
    poner_fecha(page, '2026-11-09')
    # no confirmar: no cambia nada
    textos = []
    page.once('dialog', lambda d: (textos.append(d.message), d.dismiss()))
    save_form(page)
    assert textos and 'Mover' in textos[0] and corta(page, 10) in textos[0] and corta(page, 9) in textos[0], textos
    assert ev(REG) == original and page.is_visible('#sheet form')
    page.once('dialog', lambda d: d.accept())
    save_form(page)
    assert ev(REG) == [['2026-11-08', 100], ['2026-11-09', 50], ['2026-11-09', 700]]
    page.click('#undo')
    assert ev(REG) == original
    # destino con cierre: se muestra el guardado y se avisa
    page.click('[data-act=mover][data-d="1"]')
    page.click('[data-act=cierre]')
    page.fill('#sheet [name=ef]', '999')
    poner_fecha(page, '2026-11-08')
    assert page.input_value('#sheet [name=ef]') == '100'
    assert 'ya tenía un cierre' in page.inner_text('#sheet')
    assert page.get_attribute(borrar, 'data-v') == '2026-11-08' and corta(page, 8) in page.inner_text(borrar)
    check_layout(page, 'cierre con aviso')
    shot(page, '15-cierre-aviso')
    save_form(page)  # sin diálogo: se edita ese mismo día
    assert ev(REG) == original


def con_pan(page, **extra):
    page.evaluate("p => { S.productos.push(p); persist(); render(); }",
                  {'id': 'p1', 'nombre': 'Pan', 'cat': 'Panes', 'unidad': 'und', 'min': 0, 'costo': 1000, 'stock': 50, **extra})


def mov(page, t, cant, costo=''):
    page.evaluate("([t, cant, costo]) => FORM.mov({ cant, costo }, { id: 'p1', t })", [t, cant, costo])


USADO = "suma(usado(dia(Date.now())), m => -m.c * costoDe(m))"


@caso
def conteos_del_mismo_dia_se_netean(page):  # BUG-012
    ev = page.evaluate
    con_pan(page)
    grafica = lambda: (ev("chartSheet('consumo')"), page.inner_text('#sheet'))[1]
    mov(page, 'AJUSTE', '5')  # mal digitado
    mov(page, 'AJUSTE', '50')  # vuelto a contar
    assert ev(USADO) == 0
    assert 'Sin consumo registrado' in grafica()
    # el neto del día sí cuenta, aparte de las salidas y la merma
    mov(page, 'AJUSTE', '40')
    mov(page, 'AJUSTE', '45')
    mov(page, 'SALIDA', '3')
    mov(page, 'MERMA', '2')
    assert ev(USADO) == 10000
    assert '8.000' in grafica()  # 5 del conteo y 3 de salida; la merma tiene su gráfica
    # días distintos no se compensan
    page.clock.set_system_time(hora(11))
    mov(page, 'AJUSTE', '50')
    assert ev("suma(usado('2026-11'), m => -m.c * costoDe(m))") == 10000


@caso
def corregir_costo_de_entrada_llega_a_lo_posterior(page):  # BUG-013
    ev = page.evaluate
    con_pan(page, costo=0, stock=0)
    mov(page, 'ENTRADA', '10', '25000')  # costo mal digitado
    mov(page, 'SALIDA', '4')
    mov(page, 'MERMA', '1')
    mov(page, 'ENTRADA', '5', '3000')
    mov(page, 'SALIDA', '1')
    costos = 'S.movs.map(m => m.costo)'
    ev("FORM.editm({ cant: '10', costo: '2500' }, { id: S.movs[0].id })")
    assert ev(costos) == [2500, 2500, 2500, 3000, 3000]
    assert ev('[S.movs[3].costoAntes, S.productos[0].costo]') == [2500, 3000]
    page.click('#undo')
    assert ev(costos) == [25000, 25000, 25000, 3000, 3000]
    # anular la entrada devuelve el costo anterior a lo que lo heredó
    ev('S.movs = []; S.productos[0].stock = 20; S.productos[0].costo = 1000')
    mov(page, 'ENTRADA', '10', '25000')
    mov(page, 'SALIDA', '4')
    mov(page, 'ENTRADA', '10', '3000')
    mov(page, 'SALIDA', '10')
    ev('ACT.delm({ id: S.movs[0].id })')
    assert ev(costos) == [1000, 3000, 3000]
    assert ev('[S.movs[1].costoAntes, S.productos[0].costo]') == [1000, 3000]
    page.click('#undo')
    assert ev(costos) == [25000, 25000, 3000, 3000]


@caso
def gasto_obliga_a_elegir_de_donde_sale(page):  # BUG-015 / EVA-008
    ev = page.evaluate
    con_pan(page)
    tab(page, 'caja')
    rotulos = ['De hoy, antes de contar', 'Otro efectivo', 'Consignación']
    elegido = "document.querySelector('#sheet [name=medio]:checked')?.value ?? null"
    page.click('[data-act=pago][data-v=out]')
    assert page.locator('#sheet label.chip').all_inner_texts() == rotulos
    assert ev(elegido) is None
    page.fill('#sheet [name=monto]', '500')
    save_form(page)
    assert ev('S.caja.length') == 0 and 'Elige' in page.inner_text('#toast')
    check_layout(page, 'gasto sin elegir')
    shot(page, '16-gasto')
    page.click('#sheet label.chip:has([value=ef])')
    save_form(page)
    assert ev('S.caja.map(c => [c.medio, c.delDia])') == [['ef', False]]
    # editar conserva la opción
    for medio, delDia, esperado in (('ef', False, 'ef'), ('ef', True, 'efd'), ('cons', False, 'cons')):
        ev('([medio, delDia]) => { Object.assign(S.caja[0], { medio, delDia }); render(); }', [medio, delDia])
        page.click('[data-act=editc]')
        assert ev(elegido) == esperado
        cerrar_hoja(page)
    # en la entrada de insumos «No» sigue por defecto
    ev("movSheet('p1', 'ENTRADA')")
    assert page.locator('#sheet label.chip').all_inner_texts() == ['No', *rotulos]
    assert ev(elegido) == ''


@caso
def la_ganancia_sobre_lo_usado_explica_cuando_se_descuenta(page):  # EVA-009
    con_pan(page)
    tab(page, 'caja')
    texto = lambda: page.inner_text('#app')
    aviso = 'No hay consumo registrado este día'
    assert 'se descuentan el día en que se anotan o se cuentan' in texto()
    assert aviso in texto()
    mov(page, 'SALIDA', '1')
    page.evaluate('render()')
    assert aviso not in texto()
    page.click('[data-act=mover][data-d="-1"]')
    assert aviso in texto()
    page.click('[data-act=per][data-v=mes]')
    assert aviso not in texto() and 'se anotan o se cuentan' in texto()
    check_layout(page, 'caja con notas')
    shot(page, '17-caja-notas')


@caso
def csv_de_caja_suma_lo_vendido(page):  # BUG-017
    filas = page.evaluate("""() => {
        S.emp.push({ id: 'e1', nombre: 'Ana', saldo: 50000, h: [] });
        FORM.cuenta({ monto: '20000', medio: 'ef', nota: '' }, { id: 'e1', s: 'ab' });
        FORM.cierre({ ef: '100000', cons: '30000', turnos: '40000', fecha: dia(Date.now()) }, {});
        FORM.pago({ monto: '5000', medio: 'efd', nota: 'Pan', fecha: dia(Date.now()) }, { tipo: 'out' });
        FORM.pago({ monto: '7000', medio: 'ef', nota: 'Gas', fecha: dia(Date.now()) }, { tipo: 'out' });
        return csvCaja().slice(1).split('\\r\\n').map(f => f.split(';'));
    }""")
    assert filas[0][-1] == 'Cuenta como vendido', filas[0]
    cuenta = {f[3]: f[-1] for f in filas[1:] if f[2] == 'Efectivo'}
    assert cuenta == {'Abono Ana': '0', 'Cierre del día': '100000', 'Turnos del día': '0', 'Pan': '5000', 'Gas': '0'}, cuenta
    assert sum(int(f[-1]) for f in filas[1:]) == page.evaluate('venta(S.caja)') == 135000


@caso
def categoria_nueva_parecida_usa_la_existente(page):  # EVA-011
    def crear(nombre, categoria):
        page.evaluate("([nombre, catn]) => FORM.prod({ nombre, cat: '+', catn, unidad: 'und', min: '', costo: '', stock: '' }, { id: '' })",
                      [nombre, categoria])
        return prod(page, nombre)['cat']

    assert crear('a', '  salsas  EN tarro ') == 'Salsas en tarro'
    assert crear('b', 'BEBIDAS') == 'Bebidas'
    assert crear('c', 'Lácteos') == 'Lácteos'
    assert crear('d', ' lacteos') == 'Lácteos'
    assert crear('e', 'Salsas frías') == 'Salsas frías'


@caso
def dos_cierres_del_mes_eliminar_y_tocar_la_fila(page):  # EVA-010
    ev = page.evaluate
    tab(page, 'caja')
    cierre(page, '100000', '2026-11-08')
    cierre_hoy = "FORM.cierre({ ef: '200000', cons: '', turnos: '30000', fecha: dia(Date.now()) }, {})"
    ev(cierre_hoy)
    page.click('[data-act=per][data-v=mes]')
    assert ev("venta(enPeriodo('2026-11'))") == 300000
    assert '300.000' in page.inner_text('#app') and '270.000' in page.inner_text('#app')
    assert page.locator('[data-act=editc]').count() == 3
    # tocar la fila de un cierre abre la hoja de ese día con lo guardado
    page.click(f'[data-act=editc]:has-text("{corta(page, 8)}")')
    assert (fecha_hoja(page), page.input_value('#sheet [name=ef]')) == ('2026-11-08', '100000')
    # eliminar solo quita ese día, y se puede deshacer
    antes = ev(REG)
    page.click('#sheet [data-act=delcierre]')
    assert ev(REG) == [['2026-11-10', 200000], ['2026-11-10', 30000]]
    page.click('#undo')
    assert ev(REG) == antes


@caso
def cierre_con_fecha_futura_no_se_guarda(page):  # EVA-010
    tab(page, 'caja')
    cierre(page, '100', '2026-11-11')  # el campo no deja enviarlo
    assert page.evaluate('S.caja.length') == 0
    page.evaluate("FORM.cierre({ ef: '100', cons: '', turnos: '', fecha: '2026-11-11' }, {})")
    assert page.evaluate('S.caja.length') == 0 and 'Fecha inválida' in page.inner_text('#toast')


@caso
def gasto_aparte_gasto_antiguo_y_productos_sin_costo(page):  # EVA-010
    ev = page.evaluate
    tab(page, 'caja')
    ev("FORM.cierre({ ef: '100000', cons: '', turnos: '', fecha: dia(Date.now()) }, {})")
    page.click('[data-act=pago][data-v=out]')
    page.fill('#sheet [name=monto]', '7000')
    page.click('#sheet label.chip:has-text("Otro efectivo")')
    save_form(page)
    # «Otro efectivo» es gasto pero no se suma a lo vendido
    assert ev("[venta(S.caja), total(S.caja, 'out')]") == [100000, 7000]
    # un gasto guardado antes de existir delDia: tampoco suma, se lista y se edita como «Otro efectivo»
    ev("S.caja.push({ id: 'viejo', ts: Date.now(), tipo: 'out', medio: 'ef', monto: 3000, nota: 'Antiguo' }); render()")
    assert ev("[venta(S.caja), total(S.caja, 'out')]") == [100000, 10000]
    page.click('[data-act=editc][data-id=viejo]')
    assert page.input_value('#sheet [name=medio]:checked') == 'ef'
    save_form(page)
    assert ev("S.caja.find(c => c.id === 'viejo').delDia") is False
    # aviso de productos sin costo
    assert 'Falta el costo' not in page.inner_text('#app')
    con_pan(page, costo=0)
    mov(page, 'SALIDA', '1')
    mov(page, 'SALIDA', '1')
    ev('render()')
    assert 'Falta el costo de 1 producto(s).' in page.inner_text('#app')


@caso
def pasada_la_medianoche_sigue_siendo_la_misma_jornada(page):  # BUG-016
    ev = page.evaluate
    con_pan(page, costo=1000)
    page.clock.set_system_time(datetime.datetime(2026, 11, 11, 0, 30, tzinfo=BOGOTA))
    mov(page, 'SALIDA', '2')
    tab(page, 'caja')
    page.click('[data-act=cierre]')
    assert fecha_hoja(page) == '2026-11-10'
    page.fill('#sheet [name=ef]', '50000')
    save_form(page)
    assert ev("[jornada(S.caja[0].ts), usado('2026-11-10').length, usado('2026-11-11').length]") == ['2026-11-10', 1, 0]
    # a las 6 ya es otro día
    page.clock.set_system_time(datetime.datetime(2026, 11, 11, 6, 0, tzinfo=BOGOTA))
    page.click('[data-act=cierre]')
    assert fecha_hoja(page) == '2026-11-11'
    cerrar_hoja(page)


@caso
def contar_antes_o_despues_de_pagar_turnos(page):
    ev = page.evaluate
    tab(page, 'caja')
    cierre(page, '100000', '2026-11-08', turnos='30000')  # antes (por defecto)
    assert ev('venta(S.caja)') == 100000
    tab(page, 'aj')
    page.click('[data-act=contar][data-v="1"]')
    check_layout(page, 'ajuste de conteo')
    shot(page, '15-ajuste')
    assert ev('S.contarDespues') is True
    tab(page, 'caja')
    page.click('[data-act=cierre]')
    assert page.input_value('#sheet [name=despues]:checked') == '1'
    page.fill('#sheet [name=ef]', '70000')
    page.fill('#sheet [name=turnos]', '30000')
    save_form(page)
    # contado 70.000 después de pagar 30.000 = se vendieron 100.000
    assert ev("venta(enPeriodo('2026-11-10'))") == 100000
    # el cierre anterior no cambia, ni siquiera al volver a guardarlo
    page.click('[data-act=per][data-v=mes]')
    page.click(f'[data-act=editc]:has-text("{corta(page, 8)}")')
    assert page.input_value('#sheet [name=despues]:checked') == ''
    save_form(page)
    assert ev('venta(S.caja)') == 200000


@caso
def el_cierre_permite_elegir_cuando_se_conto(page):  # BUG-019 / EVA-012
    ev = page.evaluate
    tab(page, 'caja')
    elegido = lambda: ev("document.querySelector('#sheet [name=despues]:checked')?.value ?? null")
    chip = lambda n: page.click(f'#sheet label.chip:has-text("{n} de pagar turnos")')
    page.click('[data-act=cierre]')
    assert page.locator('#sheet label.chip').all_inner_texts() == ['Antes de pagar turnos', 'Después de pagar turnos']
    assert elegido() == ''
    assert 'antes de pagar los turnos' not in page.inner_text('#sheet')  # la ayuda no contradice lo elegido
    chip('Después')
    check_layout(page, 'cierre con selector')
    shot(page, '18-cierre-selector')
    page.fill('#sheet [name=ef]', '70000')
    page.fill('#sheet [name=turnos]', '30000')
    save_form(page)
    assert ev('[venta(S.caja), S.contarDespues]') == [100000, False]  # no cambia el ajuste global
    # manda lo guardado en el cierre, y se puede corregir
    page.click('[data-act=cierre]')
    assert elegido() == '1'
    chip('Antes')
    save_form(page)
    assert ev('venta(S.caja)') == 70000
    # un cierre nuevo viene con el ajuste global
    ev('S.contarDespues = true')
    page.click('[data-act=cierre]')
    assert elegido() == ''
    cerrar_hoja(page)
    page.click('[data-act=mover][data-d="-1"]')
    page.click('[data-act=cierre]')
    assert elegido() == '1'


@caso
def las_pantallas_muestran_la_fecha_de_la_jornada(page):  # BUG-021 / EVA-013
    ev = page.evaluate
    con_pan(page)
    page.clock.set_system_time(datetime.datetime(2026, 11, 11, 0, 30, tzinfo=BOGOTA))
    mov(page, 'SALIDA', '2')
    ev("""S.emp.push({ id: 'e1', nombre: 'Ana', saldo: 50000, h: [] });
        FORM.cuenta({ monto: '20000', medio: 'ef', nota: '' }, { id: 'e1', s: 'ab' })""")
    ayer, hoy = corta(page, 10), corta(page, 11)
    for abrir in ("prodSheet('p1')", 'editMovSheet(S.movs[0].id)', "empSheet('e1')"):
        ev(abrir)
        texto = page.inner_text('#sheet')
        assert ayer in texto and hoy not in texto, (abrir, texto)
        cerrar_hoja(page)
    tab(page, 'caja')
    aviso = page.locator('#sheet #ayer')
    page.click('[data-act=cierre]')
    assert aviso.is_visible() and 'ayer' in aviso.inner_text() and ayer in aviso.inner_text()
    check_layout(page, 'cierre de madrugada')
    shot(page, '19-cierre-madrugada')
    # al elegir otra fecha el aviso ya no aplica
    poner_fecha(page, '2026-11-09')
    assert aviso.is_hidden()
    poner_fecha(page, '2026-11-10')
    assert aviso.is_visible()
    cerrar_hoja(page)
    page.clock.set_system_time(datetime.datetime(2026, 11, 11, 5, 0, tzinfo=BOGOTA))
    page.click('[data-act=cierre]')
    assert aviso.count() == 0


@caso
def un_gasto_no_se_guarda_con_jornada_futura(page):  # BUG-022
    ev = page.evaluate
    tab(page, 'caja')
    boton = '[data-act=pago][data-v=out]'
    # de madrugada la fecha del calendario (11) todavía es futura: la jornada es el 10
    page.clock.set_system_time(datetime.datetime(2026, 11, 11, 0, 30, tzinfo=BOGOTA))
    page.click(boton)
    assert page.get_attribute('#sheet [name=fecha]', 'max') == '2026-11-10'
    page.fill('#sheet [name=monto]', '500')
    page.click('#sheet label.chip:has([value=ef])')
    page.fill('#sheet [name=fecha]', '2026-11-11')
    save_form(page)  # el campo no deja enviarlo
    assert ev('S.caja.length') == 0
    ev("FORM.pago({ monto: '500', medio: 'ef', nota: '', fecha: '2026-11-11' }, { id: '', tipo: 'out' })")
    assert ev('S.caja.length') == 0 and 'Fecha inválida' in page.inner_text('#toast')
    cerrar_hoja(page)
    # mirando un día futuro, el gasto es el de hoy: ni el botón ni el campo proponen esa fecha
    page.click('[data-act=mover][data-d="1"]')
    assert page.inner_text(boton) == '− Anotar gasto'
    page.click(boton)
    assert fecha_hoja(page) == '2026-11-10'


def reloj(page, d, h, m=0):
    page.clock.set_system_time(datetime.datetime(2026, 11, d, h, m, tzinfo=BOGOTA))


@caso
def la_jornada_cambia_a_las_cinco(page):  # EVA-014
    for h, m, esperada in ((4, 59, '2026-11-10'), (5, 0, '2026-11-11')):
        reloj(page, 11, h, m)
        assert page.evaluate('jornada(Date.now())') == esperada


@caso
def gasto_y_abono_pasada_la_medianoche(page):  # EVA-014
    ev = page.evaluate
    tab(page, 'caja')
    reloj(page, 11, 0, 30)
    page.click('[data-act=pago][data-v=out]')
    assert fecha_hoja(page) == '2026-11-10'
    page.fill('#sheet [name=monto]', '7000')
    page.click('#sheet label.chip:has([value=efd])')
    save_form(page)
    ev("""S.emp.push({ id: 'e1', nombre: 'Ana', saldo: 50000, h: [] });
        FORM.cuenta({ monto: '20000', medio: 'ef', nota: '' }, { id: 'e1', s: 'ab' })""")
    assert ev('S.caja.map(c => jornada(c.ts))') == ['2026-11-10', '2026-11-10']
    assert ev("[enPeriodo('2026-11-10').length, enPeriodo('2026-11-11').length]") == [2, 0]


@caso
def mover_un_cierre_conserva_como_se_conto(page):  # EVA-014
    ev = page.evaluate
    ev('S.contarDespues = true')
    tab(page, 'caja')
    cierre(page, '70000', turnos='30000')
    ev('S.contarDespues = false')
    page.click('[data-act=cierre]')
    poner_fecha(page, '2026-11-09')
    page.once('dialog', lambda d: d.accept())
    save_form(page)
    assert ev('S.caja.map(c => [dia(c.ts), c.despues])') == [['2026-11-09', True]] * 2
    assert ev('venta(S.caja)') == 100000


@caso
def restaurar_una_copia_sin_el_ajuste_de_conteo(page):  # EVA-014
    ev = page.evaluate
    ev('S.contarDespues = true')
    tab(page, 'aj')
    page.once('dialog', lambda d: d.accept())
    page.set_input_files('#imp', files=[{'name': 'inventario.json', 'mimeType': 'application/json',
                                         'buffer': b'{"productos":[],"movs":[],"emp":[],"caja":[]}'}])
    page.wait_for_selector('.pad')
    pin(page)
    page.wait_for_selector('.tabbar')
    assert ev('S.contarDespues') is False
    tab(page, 'caja')
    page.click('[data-act=cierre]')
    assert page.input_value('#sheet [name=despues]:checked') == ''
    cerrar_hoja(page)


# --- fin ---


def body(page, ctx, url):
    page.clock.install(time=hora(10))
    page.reload()
    setup(page)
    for f in CASOS:
        limpiar(page)
        f(page)


run(body)
