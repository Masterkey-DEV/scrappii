# Scrappii

Extensión de navegador (Chrome/Firefox) para scrapear productos de eBay y
prepararlos para reventa en Colombia.

## Funcionalidades

- **Descarga rápida de imágenes** del anuncio (galería + miniaturas, alta resolución s-l1600).
- **Scrapper completo** (pestaña de trabajo): título, precio, imágenes, especificaciones y descripción.
- **Precio automático**: conversión USD/EUR → COP con TRM en vivo (open.er-api.com) y
  comisiones configurables (cambio de divisa, comisiones eBay/importación), envío y
  margen de ganancia: `final = (base + comisiones + envío) × (1 + margen%)`.
- **IA para descripciones**:
  - Modo gratuito sin clave: traducción (MyMemory) + plantilla automática.
  - Modo IA (DeepSeek por defecto, compatible con cualquier API estilo OpenAI):
    simplifica y traduce la descripción y las etiquetas al español.
- **Exportación**: por producto se genera `producto.json` (todos los datos) +
  las imágenes seleccionadas en `Descargas/<carpeta>/<slug>/`.

## Instalación (desarrollo)

- **Firefox**: `about:debugging` → "Este Firefox" → "Cargar complemento temporal" → seleccionar `manifest.json`.
- **Chrome**: `chrome://extensions` → Modo desarrollador → "Cargar descomprimida" → seleccionar esta carpeta.

## Configuración

Abre la configuración global de la extensión:

- Carpeta de destino (dentro de Descargas).
- Comisiones por defecto (cambio de divisa y eBay/importación).
- IA: URL base compatible con OpenAI, clave y modelo (por defecto DeepSeek `deepseek-chat`;
  sin clave usa el modo gratuito automático).

## Estructura

```
manifest.json        # MV2, permisos, content script en dominios eBay
background.js        # eventos de instalación
content-script.js    # scrapping: imágenes, precio, specs, descripción, JSON-LD
popup.*              # acceso rápido: descargar imágenes / abrir scrapper
product.*            # pestaña de trabajo del scrapper (edición + exportación)
options.*            # configuración global (carpeta, comisiones, IA)
```

## Notas

- La web que consume los exportados (`producto.json`) vive en un repositorio aparte.
- Los precios y comisiones son editables antes de exportar.
