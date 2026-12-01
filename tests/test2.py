"""Casos límite: datos viejos, correcciones, CSV, PIN, copia vencida, restaurar y sin internet."""
import json
from common import *

PRODUCTO = {'id': 'p1', 'nombre': 'Pan', 'cat': 'Panes', 'unidad': 'paq', 'min': 2, 'costo': 4000, 'stock': 10}


def body(page, ctx, url):
    setup(page)

    # --- números: el punto separa miles en la plata, la coma es decimal ---
    r = page.evaluate("[money('15.000'), money('$ 1.200.000'), num('2,5'), num('12abc'), money('')]")
    assert r[:3] == [15000, 1200000, 2.5] and r[3] != r[3] and r[4] != r[4], r  # NaN != NaN

    # --- datos de la versión anterior (sin caja/draft/since) siguen abriendo ---
    page.evaluate("""p => kv('readwrite', s => s.put({productos:[p], movs:[], emp:[], pin:S.pin, fails:0, lockUntil:0}, 'state'))""", PRODUCTO)
    page.reload()
    pin(page)
    assert state(page, '[S.caja.length, Object.keys(S.draft).length, S.since > 0]') == [0, 0, True]
    assert prod(page, 'Pan')['stock'] == 10

    # --- corrección anterior a un conteo: el conteo manda ---
    def mov(t, cant):
        open_prod(page, 'Pan')
        page.click(f'[data-act=mov][data-t={t}]')
        page.fill('[name=cant]', cant)
        save_form(page)

    mov('ENTRADA', '5')   # 15
    mov('AJUSTE', '12')   # conteo: 12
    mov('SALIDA', '2')    # 10

    def correct(index, value=None):
        open_prod(page, 'Pan')
        page.locator('[data-act=editm]').nth(index).click()  # 0 = el más reciente
        if value is None:
            page.click('[data-act=delm]')
        else:
            page.fill('[name=cant]', value)
            save_form(page)

    correct(2, '8')  # la entrada era 8, no 5
    assert prod(page, 'Pan')['stock'] == 10
    assert state(page, 'S.movs.map(m => m.c)') == [8, -6, -2]
    correct(1, '11')  # el conteo era 11
    assert prod(page, 'Pan')['stock'] == 9
    assert state(page, 'S.movs.map(m => m.c)') == [8, -7, -2]
    correct(1)  # anular el conteo
    assert prod(page, 'Pan')['stock'] == 16
    correct(0, '99')  # salida imposible: se rechaza sin tocar nada
    assert 'negativo' in page.inner_text('#toast')
    assert prod(page, 'Pan')['stock'] == 16
    page.click('#sheet .x')

    # --- salida mayor que el stock ---
    mov('SALIDA', '50')
    assert 'Solo hay' in page.inner_text('#toast')
    page.click('#sheet .x')

    # --- conteo igual al stock se registra; cantidad inválida no se guarda ---
    page.click('[data-act=count]')
    page.fill('[data-cnt=p1]', 'abc')
    page.click('[data-act=savecount]')
    assert 'Revisa' in page.inner_text('#toast') and prod(page, 'Pan')['stock'] == 16
    page.fill('[data-cnt=p1]', '16')
    n = state(page, 'S.movs.length')
    page.click('[data-act=savecount]')
    assert state(page, 'S.movs.length') == n + 1 and state(page, 'S.movs.at(-1).c') == 0

    # --- CSV: separador, comillas y fórmulas ---
    out = page.evaluate("""csv([['=HYPERLINK("x")', 'a;b', 'di "hola"', -2.5, '@x', '+1']])""")
    assert out == '﻿"\'=HYPERLINK(""x"")";"a;b";"di ""hola""";-2,5;\'@x;\'+1', out

    # --- nombres con HTML no se ejecutan ---
    page.click('.fab')
    page.fill('[name=nombre]', '<img src=x onerror="window.xss=1">')
    page.select_option('[name=cat]', '+')
    page.fill('[name=catn]', '<b>x</b>')
    save_form(page)
    page.wait_for_timeout(200)
    assert state(page, 'window.xss') is None

    # --- eliminar producto y deshacer ---
    open_prod(page, 'Pan')
    page.once('dialog', lambda dlg: dlg.accept())
    page.click('[data-act=delp]')
    assert prod(page, 'Pan') is None and state(page, 'S.movs.length') == 0
    page.click('#undo')
    assert prod(page, 'Pan')['stock'] == 16 and state(page, 'S.movs.length') == 3

    # --- aviso de copia tras 7 días ---
    assert page.locator('.warn').count() == 0
    page.evaluate('S.since = Date.now() - 8 * 864e5; render()')
    assert 'copia' in page.inner_text('.warn')
    check_layout(page, 'aviso')
    shot(page, '12-aviso')
    with page.expect_download() as d:
        page.click('.warn [data-act=exp]')
    copy = d.value.path()
    assert page.locator('.warn').count() == 0

    # --- bloquear cierra la hoja abierta ---
    open_prod(page, 'Pan')
    page.evaluate('lock()')
    assert page.locator('#sheet').is_hidden() and page.locator('.pad').is_visible()

    # --- cinco fallos bloquean temporalmente ---
    for _ in range(5):
        pin(page, '9999')
        page.wait_for_function("document.querySelector('.dots').textContent.trim() === ''")
    assert state(page, 'S.lockUntil > Date.now()')
    pin(page)
    page.wait_for_timeout(400)
    assert page.locator('.pad').is_visible()
    page.evaluate('S.lockUntil = 0; S.fails = 0')
    pin(page)
    page.wait_for_selector('.tabbar')

    # --- restaurar: archivo malo y archivo bueno ---
    tab(page, 'aj')
    page.set_input_files('#imp', files=[{'name': 'x.json', 'mimeType': 'application/json', 'buffer': b'{"productos":1}'}])
    page.wait_for_selector('#toast:has-text("inválido")')
    # BUG-009: arreglos con registros dañados tampoco reemplazan los datos
    for malo in (b'{"productos":[null],"movs":[],"emp":[]}', b'{"productos":[{"id":"a","nombre":"X","stock":"x"}],"movs":[],"emp":[]}'):
        page.evaluate('hideToast()')
        page.set_input_files('#imp', files=[{'name': 'x.json', 'mimeType': 'application/json', 'buffer': malo}])
        page.wait_for_selector('#toast:has-text("inválido")')
    page.evaluate('S.productos = []; persist()')
    page.once('dialog', lambda dlg: dlg.accept())
    tab(page, 'aj')
    page.set_input_files('#imp', files=[{'name': 'inventario.json', 'mimeType': 'application/json', 'buffer': open(copy, 'rb').read()}])
    page.wait_for_selector('.pad')
    pin(page)
    page.wait_for_selector('.tabbar')
    assert prod(page, 'Pan')['stock'] == 16

    # --- el vidrio está aplicado ---
    f = page.evaluate("getComputedStyle(document.querySelector('.tabbar')).backdropFilter || getComputedStyle(document.querySelector('.tabbar')).webkitBackdropFilter")
    assert 'blur' in f, f

    # --- sin internet (Playwright solo emula bien el service worker en Chromium) ---
    if ENGINE == 'chromium':
        page.evaluate('navigator.serviceWorker.ready.then(() => 1)')
        page.wait_for_timeout(500)
        ctx.set_offline(True)
        page.reload()
        page.wait_for_selector('.pad')
        pin(page)
        page.wait_for_selector('.tabbar')
        assert prod(page, 'Pan')['stock'] == 16
        ctx.set_offline(False)


run(body)
