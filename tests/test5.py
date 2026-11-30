"""Guardar la copia: hoja de compartir en iPhone, descarga en los demás."""
from common import *

# Simula un navegador que dice poder compartir; `fallo` es el error que lanza (o null si funciona).
STUB = """fallo => {
  window.compartidos = 0;
  Object.defineProperty(navigator, 'canShare', { value: () => true, configurable: true });
  Object.defineProperty(navigator, 'share', { configurable: true, value: async () => {
    window.compartidos++;
    if (fallo) throw new DOMException('x', fallo);
  } });
  S.lastBackup = 0; view = 'aj'; hideToast(); render();
}"""


def guardar(page, fallo):
    """Toca Guardar copia y devuelve (veces compartido, nombres descargados, hay fecha de copia)."""
    descargas = []
    anotar = lambda d: descargas.append(d)
    page.on('download', anotar)
    page.evaluate(STUB, fallo)
    page.click('[data-act=exp]')
    page.wait_for_timeout(600)
    page.remove_listener('download', anotar)
    return page.evaluate('compartidos'), [d.suggested_filename for d in descargas], page.evaluate('S.lastBackup > 0')


def body(page, ctx, url):
    setup(page)
    # iPhone
    assert guardar(page, None) == (1, [], True)
    assert guardar(page, 'AbortError') == (1, [], False)  # canceló: no cuenta como copia
    assert guardar(page, 'NotAllowedError') == (1, ['inventario.json'], True)  # falló: se descarga
    assert 'Reemplazar' in page.inner_text('#app')

    # Android / PC: ni se intenta compartir
    otro = ctx.browser.new_context(viewport={'width': 390, 'height': 844}, accept_downloads=True, locale='es-CO',
                                   user_agent='Mozilla/5.0 (Linux; Android 14) Chrome/140 Mobile Safari/537.36')
    p = otro.new_page()
    p.goto(url)
    setup(p)
    assert guardar(p, 'NotAllowedError') == (0, ['inventario.json'], True)
    assert 'Descargas' in p.inner_text('#toast') and 'Descargas' in p.inner_text('#app')
    check_layout(p, 'ajustes en android')
    otro.close()


run(body)
