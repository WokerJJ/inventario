# Inventario (PWA)

App de inventario para iPhone. Funciona sin internet. Los datos se guardan solo en el teléfono (IndexedDB), sin servidor ni base de datos externa.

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
cd inventario && python3 -m http.server 8000
# abre http://localhost:8000
```

## Copia de seguridad

Ajustes → *Guardar copia* genera un `.json` (se envía a Archivos o WhatsApp). *Restaurar copia* lo recarga. El jefe no necesita usarlo; hazla tú cada vez que lo visites.
