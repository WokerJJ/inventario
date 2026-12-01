"""Recorrido completo como lo haría el jefe."""
import json
from common import *


def body(page, ctx, url):
    setup(page)
    shot(page, '01-vacio')
    page.click('#list [data-act=seed]')
    assert state(page, 'S.productos.length') == 36
    assert state(page, "S.productos.filter(p => p.cat === 'Salsas en tarro').map(p => p.nombre).sort()") == ['Salsa de piña', 'Salsa tártara']
    page.evaluate('hideToast()')
    shot(page, '02-inventario')
    check_layout(page, 'inventario')

    # búsqueda sin tildes
    page.fill('#q', 'tartara')
    assert page.locator('.row').count() == 1
    page.fill('#q', '')

    # conteo rápido: el borrador sobrevive a una recarga
    page.click('[data-act=count]')
    page.fill('[aria-label="Cantidad de Coca-Cola 400 ml"]', '24')
    page.click('[aria-label="Sumar 1 a Coca-Cola 3 L"]')
    page.click('[aria-label="Sumar 1 a Coca-Cola 3 L"]')
    check_layout(page, 'conteo')
    shot(page, '03-conteo')
    page.wait_for_timeout(300)
    page.reload()
    pin(page)
    page.click('.warn [data-act=count]')
    assert page.input_value('[aria-label="Cantidad de Coca-Cola 400 ml"]') == '24'
    page.click('[data-act=savecount]')
    assert prod(page, 'Coca-Cola 400 ml')['stock'] == 24
    assert prod(page, 'Coca-Cola 3 L')['stock'] == 2
    page.click('#undo')
    assert prod(page, 'Coca-Cola 400 ml')['stock'] == 0
    assert state(page, 'Object.keys(S.draft).length') == 2
    page.click('[data-act=count]')
    page.click('[data-act=savecount]')
    assert prod(page, 'Coca-Cola 400 ml')['stock'] == 24

    # entrada pagada por consignación: costo con punto de miles
    open_prod(page, 'Coca-Cola 400 ml')
    page.click('[data-act=mov][data-t=ENTRADA]')
    page.fill('[name=cant]', '10')
    page.fill('[name=costo]', '2.500')
    page.click('label.chip:has-text("Consignación")')
    check_layout(page, 'entrada')
    shot(page, '04-entrada')
    save_form(page)
    p = prod(page, 'Coca-Cola 400 ml')
    assert (p['stock'], p['costo']) == (34, 2500), p
    assert state(page, 'S.caja[0].monto') == 25000

    # corregir y anular
    open_prod(page, 'Coca-Cola 400 ml')
    shot(page, '05-producto')
    check_layout(page, 'producto')
    page.locator('[data-act=editm]').first.click()
    page.fill('[name=cant]', '12')
    save_form(page)
    assert prod(page, 'Coca-Cola 400 ml')['stock'] == 36
    assert state(page, 'S.caja[0].monto') == 30000
    open_prod(page, 'Coca-Cola 400 ml')
    page.locator('[data-act=editm]').first.click()
    shot(page, '06-corregir')
    page.click('[data-act=delm]')
    assert prod(page, 'Coca-Cola 400 ml')['stock'] == 24
    assert state(page, 'S.caja.length') == 0
    page.click('#undo')
    assert prod(page, 'Coca-Cola 400 ml')['stock'] == 36
    assert state(page, 'S.caja.length') == 1

    # editar y agregar insumos
    open_prod(page, 'Coca-Cola 3 L')
    page.click('[data-act=editp]')
    page.fill('[name=min]', '6')
    page.fill('[name=costo]', '7.000')
    save_form(page)
    assert prod(page, 'Coca-Cola 3 L')['costo'] == 7000
    page.click('.fab')
    page.fill('[name=nombre]', 'Queso mozarella')
    page.select_option('[name=cat]', 'Complementos')
    page.select_option('[name=unidad]', 'kg')
    page.fill('[name=stock]', '2,5')
    save_form(page)
    assert prod(page, 'Queso mozarella')['stock'] == 2.5

    # la categoría se puede cambiar: a otra existente, de vuelta, y a una nueva
    for cat, nueva in [('Salsas', None), ('Otros', None), ('+', 'Lácteos'), ('Complementos', None)]:
        open_prod(page, 'Queso mozarella')
        page.click('[data-act=editp]')
        page.select_option('[name=cat]', cat)
        assert page.locator('[name=catn]').is_visible() == bool(nueva)
        if nueva:
            page.fill('[name=catn]', nueva)
            check_layout(page, 'categoria nueva')
            shot(page, '13-categoria')
        save_form(page)
        assert prod(page, 'Queso mozarella')['cat'] == (nueva or cat)

    # sin elegir categoría no se guarda
    page.click('.fab')
    page.fill('[name=nombre]', 'Sin categoría')
    save_form(page)
    assert prod(page, 'Sin categoría') is None
    page.click('#sheet .x')

    # merma
    open_prod(page, 'Coca-Cola 400 ml')
    page.click('[data-act=mov][data-t=MERMA]')
    page.fill('[name=cant]', '2')
    page.click('label.chip:has-text("Vencido")')
    save_form(page)

    # caja
    tab(page, 'caja')
    page.click('[data-act=cierre]')
    page.fill('[name=ef]', '1.500.000')
    page.fill('[name=cons]', '420.000')
    page.fill('[name=turnos]', '200.000')
    check_layout(page, 'cierre')
    shot(page, '14-cierre')
    save_form(page)
    # guardar otra vez el mismo día reemplaza, no duplica
    page.click('[data-act=cierre]')
    assert (page.input_value('[name=ef]'), page.input_value('[name=turnos]')) == ('1500000', '200000')
    save_form(page)
    page.click('[data-act=pago][data-v=out]')
    page.fill('[name=monto]', '380.000')
    page.fill('[name=nota]', 'Carnes')
    page.click('label.chip:has-text("De hoy, antes de contar")')
    check_layout(page, 'gasto')
    save_form(page)
    # vendido = contado + lo pagado con la plata del día (los turnos no se suman)
    assert state(page, "venta(S.caja)") == 2300000
    assert state(page, "total(S.caja,'out')") == 610000
    texto = page.inner_text('#app')
    # ventas - gastos y turnos; ventas - insumos usados (5.000) - turnos
    assert '1.690.000' in texto and '2.095.000' in texto, texto
    page.click('[data-act=per][data-v=mes]')
    assert '1.690.000' in page.inner_text('#app')
    page.click('[data-act=per][data-v=dia]')
    page.click('[data-act=mover][data-d="-1"]')
    assert 'Falta el cierre' in page.inner_text('#app')
    page.click('[data-act=mover][data-d="1"]')
    page.evaluate('hideToast()')
    check_layout(page, 'caja')
    shot(page, '07-caja')

    # empleados: abono en efectivo entra a caja; por nómina no
    tab(page, 'eq')
    page.click('.fab')
    page.fill('[name=nombre]', 'Camila')
    save_form(page)
    for s, monto, medio in [('mas', '50.000', None), ('ab', '20.000', 'Efectivo'), ('ab', '10.000', 'Descuento de nómina')]:
        page.click('.row:has-text("Camila")')
        page.click(f'[data-act=cta][data-s={s}]')
        page.fill('[name=monto]', monto)
        if medio:
            page.click(f'label.chip:has-text("{medio}")')
        save_form(page)
    assert state(page, 'S.emp[0].saldo') == 20000
    assert state(page, "[total(S.caja,'in'), venta(S.caja), S.caja.length]") == [1940000, 2300000, 6]  # el abono ya va en el cierre
    shot(page, '08-equipo')
    check_layout(page, 'equipo')

    # gráficas
    tab(page, 'inv')
    page.click('[data-act=charts]')
    for k in ['valor', 'meses', 'medio', 'consumo', 'merma']:
        page.click(f'[data-act=chart][data-v={k}]')
        page.wait_for_timeout(300)
        check_layout(page, 'grafica ' + k)
        shot(page, f'09-grafica-{k}')
    page.click('#sheet .x')

    # pedido
    tab(page, 'ped')
    assert 'Coca-Cola 3 L' in page.inner_text('#app')
    check_layout(page, 'pedido')
    inp = page.locator('[data-ped]').first
    sugerida = inp.input_value()
    inp.fill('7')
    assert '7' in page.evaluate("JSON.stringify(S.pedido)"), 'cantidad editada no quedó guardada'
    inp.fill('')
    assert page.evaluate("Object.keys(S.pedido).length") == 0, 'vaciar debe volver a la sugerida'
    shot(page, '10-pedido')

    # ajustes: CSV y copia
    tab(page, 'aj')
    check_layout(page, 'ajustes')
    shot(page, '11-ajustes')
    with page.expect_download() as d:
        page.click('[data-act=csvinv]')
    text = open(d.value.path(), encoding='utf-8-sig').read()
    assert d.value.suggested_filename == 'inventario.csv'
    assert 'Producto;Categoría;Unidad;Stock;Mínimo;Costo;Valor;Estado' in text
    assert 'Queso mozarella;Complementos;kg;2,5;0;0;0;Sin mínimo' in text, text
    with page.expect_download() as d:
        page.click('[data-act=csvcaja]')
    assert ';Ingreso;Efectivo;Cierre del día;1500000;' in open(d.value.path(), encoding='utf-8-sig').read()
    with page.expect_download() as d:
        page.click('[data-act=exp]')
    assert d.value.suggested_filename == 'inventario.json'
    data = json.load(open(d.value.path(), encoding='utf-8'))
    assert data['lastBackup'] > 0 and len(data['caja']) == 6


run(body)
