# Inventario (PWA)

App de inventario para iPhone. Funciona sin internet. Los datos se guardan solo en el teléfono (IndexedDB), sin servidor ni base de datos externa.

## Qué hace

- **Inventario:** productos por categoría, semáforo de stock, entradas, salidas, merma y conteos. Botón *Cargar insumos del negocio* con la lista inicial.
- **Contar:** todos los productos en una pantalla, con − y ＋. El borrador se guarda solo.
- **Corregir:** toca un movimiento para cambiarlo o anularlo. Si hubo un conteo posterior, ese conteo manda y el stock actual no cambia.
- **Caja:** no se anota cada venta. Al final del día se hace el *cierre* (plata contada sin la base, indicando si fue antes o después de pagar los turnos, más los turnos pagados) y se anotan los gastos. Muestra dos ganancias, por día y por mes: vendido menos gastos y turnos, y vendido menos insumos usados (según el inventario) y turnos. «Vendido» es lo contado más lo que se pagó antes de contar con la plata del día (incluidos los turnos, si se contó después de pagarlos); en cada gasto hay que elegir de dónde salió (*De hoy, antes de contar*, *Otro efectivo* o *Consignación*).
- **Ajustes → Cierre de caja:** elige si la plata se suele contar antes o después de pagar los turnos. Es lo que viene marcado en un cierre nuevo; ahí mismo se puede cambiar, y cada cierre recuerda cómo se contó.
- **Jornada:** lo anotado antes de las 5 a. m. cuenta para el día anterior.
- **Pedido**, **Equipo** (deudas de empleados) y **Gráficas**.
- **Excel:** exporta inventario y caja en CSV.

## Publicar (gratis, GitHub Pages)

1. Crea un repo **público** llamado `inventario` en tu GitHub y sube todo el contenido de esta carpeta a la raíz.
2. Settings → Pages → Source: *Deploy from a branch* → `main` / `/ (root)`.
3. La URL queda como `https://TU-USUARIO.github.io/inventario/`.

> **NO RENOMBRES NI MUEVAS EL REPO después de instalar la app.** Cambia la dirección y el teléfono pierde los datos guardados.

## Instalar en el iPhone del jefe

1. Abre la URL en **Safari**.
2. Compartir (⬆︎) → **Añadir a pantalla de inicio**.
3. Abre la app desde el icono nuevo y crea el PIN.

Hazlo antes de registrar cualquier dato: Safari y el icono instalado guardan datos por separado.

## Actualizar la app

Sube los cambios al repo. La app se actualiza sola la siguiente vez que se abra con internet.

## Probar en tu PC

```bash
cd inventario && python -m http.server 8000
# abre http://localhost:8000
```

## Pruebas automáticas

Necesitan Python y Playwright (solo para desarrollar; la app no tiene dependencias).

```bash
pip install playwright && python -m playwright install chromium webkit
python tests/smoke.py chromium   # recorrido completo
python tests/test5.py chromium  # guardar la copia
python tests/test2.py webkit     # casos límite
python tests/test3.py chromium   # regresiones de fallas corregidas
python tests/test4.py chromium   # caja, consumo y categorías (reloj simulado)
```

## Copia de seguridad

Ajustes → *Guardar copia* genera siempre `inventario.json`. En iPhone se abre la hoja de compartir: *Guardar en Archivos*, la misma carpeta y *Reemplazar*, así queda un solo archivo. En Android y PC se descarga, y el navegador crea `inventario (1).json`, etc.: hay que borrar las viejas. La app avisa si pasan más de 7 días sin copia. *Restaurar copia* la recarga. La copia no va cifrada: contiene la caja y las deudas.

## Iconos

El dibujo fuente es `icons/icon.svg`. iOS no cambia el icono de una app ya instalada y **no conviene reinstalarla solo por eso**: al borrarla se pierden los datos.
