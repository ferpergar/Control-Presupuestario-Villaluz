# Cuentas Villaluz

Aplicación autoalojada para clasificar y analizar gastos bancarios (CSV, Excel y PDF) con persistencia local en JSON.

## Publicar la imagen del contenedor en GitHub (GHCR)

Este repositorio incluye el flujo de GitHub Actions `.github/workflows/docker-publish.yml`, que compila y publica automáticamente la imagen Docker multi-arquitectura (`linux/amd64` y `linux/arm64`) en **GitHub Container Registry** (`ghcr.io/<tu-usuario>/<tu-repo>:latest`) cada vez que haces `push` a `main`/`master`, creas una etiqueta `v*.*.*` o lo lanzas manualmente desde la pestaña **Actions**.

No requiere secretos adicionales: usa el `GITHUB_TOKEN` integrado de GitHub.

> Si quieres descargar la imagen sin iniciar sesión en Docker, recuerda marcar el paquete como público en **GitHub -> Packages -> cuentas-villaluz -> Package settings -> Change visibility**.

## Actualizar tu contenedor en ejecución sin perder datos ni reemplazar todo

Todos tus datos (reglas, categorías, titulares, extractos y movimientos) viven fuera de la imagen, en `./data/cuentas-villaluz-ledger.json`.

### Opción 1: Actualizar desde la imagen publicada en GitHub (recomendado)

1. Crea o edita tu archivo `.env` junto a `docker-compose.yml` con la ruta de tu imagen:

```env
CUENTAS_IMAGE=ghcr.io/tu-usuario/cuentas-villaluz:latest
```

2. Cada vez que publiques una nueva versión en GitHub, actualiza solo el contenedor manteniendo `./data` intacto:

```bash
docker compose pull && docker compose up -d
```

### Opción 2: Actualizar compilando en el propio servidor

Si ya tienes el repositorio clonado en tu servidor:

```bash
git pull && docker compose up -d --build
```

En ambos casos, `./data/cuentas-villaluz-ledger.json` no se borra ni se sobrescribe.
