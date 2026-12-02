# ar-super-mcp

Servidores MCP para armar la compra y comparar precios en supermercados con venta online en CABA y el AMBA. Pensado para un asistente (Lita) que busca, mira promos y deja el carrito listo. **Ningún servidor paga ni confirma el pedido solo**: el último paso es un handoff al sitio de la cadena, y recién después de un token de confirmación.

## Cadenas

| Id | Tienda | Cómo se lee |
| --- | --- | --- |
| `coto` | Coto Digital | Búsqueda pública de Constructor.io (la misma que usa coto.com.ar) |
| `changomas` | ChangoMás / Más Online (ex Walmart) | VTEX en [masonline.com.ar](https://www.masonline.com.ar) |
| `carrefour` | Carrefour | VTEX |
| `jumbo` | Jumbo | VTEX |
| `disco` | Disco | VTEX |
| `vea` | Vea | VTEX |
| `dia` | Día | VTEX en `diaonline.supermercadosdia.com.ar` |
| `toledo` | Toledo | VTEX. Fuerte en Mar del Plata y provincia |
| `compare` | Todas | Busca en paralelo y agrupa por EAN |

Quedaron afuera:

- **La Anónima.** No tiene catálogo VTEX ni otra API pública de búsqueda. El sitio es HTML propio y la red es sobre todo patagónica.
- **Cooperativa Obrera.** Cobertura del sur bonaerense, no de CABA/AMBA.
- **Mercado Libre.** `api.mercadolibre.com` respondió 403 y el carrito pide OAuth.
- **Farmacity.** El catálogo VTEX anda, pero es farmacia, no supermercado.

## Requisitos

Node.js 20 o más nuevo. No hace falta `apt`: alcanza con `npm install`.

## Instalación

```bash
git clone https://github.com/ignacio-mts/ar-super-mcp.git
cd ar-super-mcp
npm install
npm run build
```

En una caja Linux, si el repo queda en `/home/box/ar-super-mcp`:

```bash
cd /home/box/ar-super-mcp
npm install
npm run build
```

## Variables de entorno

Ninguna es obligatoria. **No hay usuario ni contraseña**: el checkout no inicia sesión.

| Variable | Default | Para qué |
| --- | --- | --- |
| `AR_SUPER_POSTAL_CODE` | `1425` | CP de CABA (Palermo) para el precio VTEX |
| `AR_SUPER_DATA_DIR` | `~/.ar-super-mcp` | Carritos, CP elegido y tokens. Archivos en modo `0600` |
| `AR_SUPER_MIN_INTERVAL_MS` | `350` | Pausa mínima entre requests al mismo host |
| `AR_SUPER_CACHE_TTL_MS` | `180000` | Cache de búsquedas GET |
| `COTO_STORE_ID` | `200` | Sucursal de precios de Coto |
| `COTO_CONSTRUCTOR_KEY` | la key pública del sitio | Override si Coto rota la key de Constructor |
| `HOST` | `127.0.0.1` | Solo con `--http` |
| `PORT` | ver tabla | Solo con `--http` |

`COTO_CONSTRUCTOR_KEY` es la key que el frontend de Coto manda en claro. No es una credencial de cuenta.

## stdio

Un proceso por cadena. Después del build:

```bash
node /home/box/ar-super-mcp/dist/cli.js coto
node /home/box/ar-super-mcp/dist/cli.js changomas
node /home/box/ar-super-mcp/dist/cli.js carrefour
node /home/box/ar-super-mcp/dist/cli.js jumbo
node /home/box/ar-super-mcp/dist/cli.js disco
node /home/box/ar-super-mcp/dist/cli.js vea
node /home/box/ar-super-mcp/dist/cli.js dia
node /home/box/ar-super-mcp/dist/cli.js toledo
node /home/box/ar-super-mcp/dist/cli.js compare
```

Ejemplo para un cliente MCP (Cursor, Claude Desktop, etc.):

```json
{
  "mcpServers": {
    "coto": {
      "command": "node",
      "args": ["/home/box/ar-super-mcp/dist/cli.js", "coto"],
      "env": { "AR_SUPER_POSTAL_CODE": "1425" }
    },
    "changomas": {
      "command": "node",
      "args": ["/home/box/ar-super-mcp/dist/cli.js", "changomas"]
    },
    "carrefour": {
      "command": "node",
      "args": ["/home/box/ar-super-mcp/dist/cli.js", "carrefour"]
    },
    "compare": {
      "command": "node",
      "args": ["/home/box/ar-super-mcp/dist/cli.js", "compare"]
    }
  }
}
```

El servidor escribe el protocolo por stdout. Los logs van a stderr.

## HTTP

Streamable HTTP, sin sesión (el carrito vive en disco). Cada cadena escucha en su puerto:

| Cadena | URL |
| --- | --- |
| compare | `http://127.0.0.1:8780/mcp` |
| coto | `http://127.0.0.1:8781/mcp` |
| changomas | `http://127.0.0.1:8782/mcp` |
| carrefour | `http://127.0.0.1:8783/mcp` |
| jumbo | `http://127.0.0.1:8784/mcp` |
| disco | `http://127.0.0.1:8785/mcp` |
| vea | `http://127.0.0.1:8786/mcp` |
| dia | `http://127.0.0.1:8787/mcp` |
| toledo | `http://127.0.0.1:8788/mcp` |

```bash
node dist/cli.js carrefour --http --port 8783
```

Healthcheck: `GET /health`.

En el cliente, el transporte es Streamable HTTP contra esa URL (`/mcp`).

## Herramientas de cada cadena

- `search_products` — texto, límite, CP, sucursal Coto, orden.
- `get_product` — id, SKU o EAN.
- `list_locations` — CP y, si la tienda lo publica, sellers. En Coto, el directorio de sucursales (sin el código de precio) más el código de precios activo.
- `set_location` — guarda CP o sucursal para lo que sigue.
- `cart_add`, `cart_update`, `cart_remove`, `cart_view`, `cart_clear`.
- `checkout_prepare` — resumen + `confirmation_token`. No compra.
- `checkout_confirm` — pide `confirmation_token` y `confirm: true`. **No crea la orden ni cobra.** Devuelve el link del carrito o de cada producto.

El comparador tiene `compare_products` y `list_chains`.

## Carrito y confirmación

- **VTEX** (ChangoMás, Carrefour, Jumbo, Disco, Vea, Día, Toledo): se crea un `orderForm` anónimo y se cargan los SKU. El link es `https://<tienda>/checkout/?orderFormId=...#/cart`. Para pagar, la persona inicia sesión en el sitio. No hace falta variable de login.
- **Coto**: el carrito del sitio (`addOrRemoveItemToOrder`) exige estar logueado. Acá el carrito es local y `checkout_confirm` devuelve un link por producto (`https://www.coto.com.ar/productos/_/R-...`). Tampoco hay variables de usuario.

El token dura 30 minutos, es de un solo uso y se invalida si cambia el carrito.

## Precio por unidad y promos

- Se calcula precio por kg o litro cuando el nombre, el gramaje (ChangoMás) o el formato (Coto) dicen el contenido.
- En Jumbo, Disco y Vea el `ListPrice` del catálogo a veces viene ×100. Si es al menos 50 veces el precio de venta, se divide por 100.
- Un 2x1 o un "Tarjeta Carrefour 15%" se informa como promo. No se resta del precio de góndola, porque depende de llevar 2 unidades o de pagar con esa tarjeta.
- La comparación entre cadenas junta por EAN. Sin código de barras el producto queda suelto.

## Límites por cadena

- El stock `99999` de Cencosud es un tope del seller principal, no la existencia de una sucursal. `stockReliable` viene en `false`.
- Jumbo/Disco/Vea a veces rechazan `/api/checkout/pub/regions`. Igual se pide `POST /api/sessions` con el CP, y eso sí mueve el precio.
- Carrefour, Día y ChangoMás publican sellers por CP. El nombre a veces es el id interno (`carrefourar0026`, `ardiaprod1080`).
- Coto: el código de precios default es `200`. El listado de sucursales del sitio trae nombre y dirección, no ese código. Otros códigos aparecen en `availableStoreIds` de cada producto.
- Día hay que pegarle a `diaonline.supermercadosdia.com.ar`. `diaonline.com.ar` redirige y puede duplicar la barra.
- `changomas.com.ar` no es el checkout. La tienda online es Más Online (`masonline.com.ar`).
- Hay cache y una pausa por host. No se saltean captchas. Si una cadena responde 429 o 5xx, se reintenta una vez.

## Tests

```bash
npm test
npm run smoke
npm run smoke -- yerba
```

`npm test` usa fixtures y no sale a la red. `npm run smoke` hace una búsqueda real de "leche" (o el argumento) en cada cadena. Sale con código 1 solo si fallan Coto, ChangoMás o Carrefour.

## Qué no hace

No guarda tarjetas, no manda usuario y contraseña, no llama al gateway de pago y no da de alta una orden. El asistente tiene que mostrar el resumen y esperar un sí antes de `checkout_confirm`.
