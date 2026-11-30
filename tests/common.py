"""Utilidades de las pruebas: servidor local, iPhone 390x844 y atajos. Uso: python tests/smoke.py [chromium|webkit]"""
import functools, http.server, os, pathlib, sys, threading
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
SHOTS = pathlib.Path(os.environ.get('SHOTS', ROOT / 'tests' / 'shots'))
ENGINE = sys.argv[1] if len(sys.argv) > 1 else 'chromium'


class Quiet(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map,
                      '.js': 'text/javascript', '.webmanifest': 'application/manifest+json'}

    def log_message(self, *a):
        pass


def serve():
    s = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=str(ROOT)))
    threading.Thread(target=s.serve_forever, daemon=True).start()
    return s, f'http://127.0.0.1:{s.server_address[1]}/'


def run(body):
    SHOTS.mkdir(parents=True, exist_ok=True)
    server, url = serve()
    with sync_playwright() as p:
        browser = getattr(p, ENGINE).launch()
        device = {**p.devices['iPhone 13'], 'viewport': {'width': 390, 'height': 844}}
        device.pop('default_browser_type', None)
        ctx = browser.new_context(**device, accept_downloads=True, locale='es-CO', timezone_id='America/Bogota')
        # Simula la app ya instalada y fuerza la descarga clásica (no hay hoja de compartir en pruebas).
        ctx.add_init_script("""Object.defineProperty(navigator,'standalone',{get:()=>true});
            Object.defineProperty(navigator,'canShare',{value:undefined,configurable:true});""")
        page = ctx.new_page()
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.on('console', lambda m: m.type == 'error' and errors.append(m.text))
        page.goto(url)
        body(page, ctx, url)
        assert not errors, errors
        browser.close()
    server.shutdown()
    print(f'OK ({ENGINE})')


def pin(page, code='1234'):
    for d in code:
        page.click(f'[data-act=k][data-v="{d}"]')
    page.click('[data-act=ok]')


def setup(page):
    page.wait_for_selector('.pad')
    pin(page)
    page.wait_for_selector('text=Confirma el PIN')
    pin(page)
    page.wait_for_selector('.tabbar')


def tab(page, v):
    page.click(f'.tabbar [data-v={v}]')


def state(page, expr):
    return page.evaluate(expr)


def prod(page, name):
    return page.evaluate('n => S.productos.find(p => p.nombre === n)', name)


def open_prod(page, name):
    page.click(f'.row:has(.nm:text-is("{name}"))')


def save_form(page):
    page.click('#sheet form button.pri')


def shot(page, name):
    page.screenshot(path=str(SHOTS / f'{ENGINE}-{name}.png'))


def check_layout(page, where):
    """Nada se sale a lo ancho y todo control visible mide al menos 48 px de alto."""
    bad = page.evaluate("""() => {
      const out = [];
      if (document.documentElement.scrollWidth > innerWidth) out.push('scroll horizontal');
      const root = document.querySelector('#sheet:not([hidden]) .card') || document;
      if (root !== document && root.scrollWidth > root.clientWidth) out.push('hoja con scroll horizontal');
      for (const el of root.querySelectorAll('button, input:not([type=radio]):not([type=file]), select, label.chip')) {
        const r = el.getBoundingClientRect();
        if (r.height && r.height < 47.5) out.push((el.textContent || el.name || el.id).trim().slice(0, 30) + ' h=' + r.height);
      }
      return out;
    }""")
    assert not bad, f'{where}: {bad}'
