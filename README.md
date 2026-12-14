# ar-super-mcp

Servidores [MCP](https://modelcontextprotocol.io) para buscar y comparar precios de supermercados argentinos con venta online en CABA y el AMBA.

Cada cadena es un adaptador del sitio. El servidor copia lo que la cadena devuelve y no decide si dos productos son el mismo ni si un precio es un outlier. Ese juicio queda en quien llama. El alcance está en [docs/SCOPE.md](docs/SCOPE.md).

Cada cadena es un servidor. Hay uno más, `compare`, que busca en todas y junta por EAN exacto.

| Id | Cadena |
| --- | --- |
| `coto` | Coto |
| `carrefour` | Carrefour |
| `disco` | Disco |
| `jumbo` | Jumbo |
| `vea` | Vea |
| `dia` | Día |
| `changomas` | ChangoMás (Más Online) |
| `compare` | Las siete, juntas |

## Qué no hace

No paga, no compra y no manda el pedido. El checkout arma un resumen y, si la persona confirma, devuelve el link para terminar en el sitio de la cadena. No hay usuario, contraseña ni tarjeta.

## Requisitos

- Node.js 20 o más nuevo
- `npm`

## Instalación

```bash
git clone https://github.com/ignacio-mts/ar-super-mcp.git
cd ar-super-mcp
npm install
npm run build
```

El build deja los servidores en `<repo>/dist/`. `<repo>` es la carpeta donde clonaste el proyecto.

## Cómo correr cada cadena (stdio)

Un proceso por cadena. El protocolo MCP va por stdout. Los logs van a stderr.

```bash
node <repo>/dist/cli.js coto
node <repo>/dist/cli.js carrefour
node <repo>/dist/cli.js disco
node <repo>/dist/cli.js jumbo
node <repo>/dist/cli.js vea
node <repo>/dist/cli.js dia
node <repo>/dist/cli.js changomas
node <repo>/dist/cli.js compare
```

### Cursor

En la configuración MCP del proyecto o del usuario:

```json
{
  "mcpServers": {
    "coto": {
      "command": "node",
      "args": ["<repo>/dist/cli.js", "coto"],
      "env": { "AR_SUPER_POSTAL_CODE": "1425" }
    },
    "carrefour": {
      "command": "node",
      "args": ["<repo>/dist/cli.js", "carrefour"]
    },
    "disco": {
      "command": "node",
      "args": ["<repo>/dist/cli.js", "disco"]
    },
    "jumbo": {
      "command": "node",
      "args": ["<repo>/dist/cli.js", "jumbo"]
    },
    "vea": {
      "command": "node",
      "args": ["<repo>/dist/cli.js", "vea"]
    },
    "dia": {
      "command": "node",
      "args": ["<repo>/dist/cli.js", "dia"]
    },
    "changomas": {
      "command": "node",
      "args": ["<repo>/dist/cli.js", "changomas"]
    },
    "compare": {
      "command": "node",
      "args": ["<repo>/dist/cli.js", "compare"]
    }
  }
}
```

Reemplazá `<repo>` por la ruta absoluta del clon.

### Claude Desktop

El mismo JSON va en el archivo de configuración de Claude Desktop (`claude_desktop_config.json`), dentro de `mcpServers`. Después de guardarlo, reiniciá la app.

## Herramientas

Cada cadena expone estas tools. `compare` tiene `compare_products`, `optimize_list` y `list_chains`.

| Tool | Parámetros | Qué devuelve |
| --- | --- | --- |
| `search_products` | `query` (texto), `limit` (1–24, default 8), `postal_code`, `store_id` (sucursal Coto), `seller_id`, `sort` (`relevance`, `price_asc`, `price_desc`), `fallback_postal_codes`, `fallback_store_ids` | Lo que devolvió el sitio: nombre, precio, lista, promo, stock, marca, EAN, URL, imagen y sucursal. `priceRange` es el mínimo y el máximo de esos precios de góndola. `locationWarning` avisa si esa zona no tiene góndola. |
| `get_product` | `id` (id de la tienda, SKU o EAN), `postal_code`, `store_id`, `seller_id` | Un producto, con los mismos campos. |
| `list_locations` | `postal_code`, `store_id` | CP activo y, si la cadena lo publica, sellers o sucursales. |
| `set_location` | `postal_code`, `store_id`, `seller_id` | Guarda el CP o la sucursal para lo que sigue. |
| `cart_add` | `product_id`, `quantity` | Suma al carrito local. |
| `cart_update` | `product_id`, `quantity` | Cambia la cantidad. `0` saca el ítem. |
| `cart_remove` | `product_id` | Saca un ítem. |
| `cart_view` | — | El carrito. |
| `cart_clear` | — | Lo vacía. |
| `checkout_prepare` | — | Resumen y `confirmation_token`. No compra. |
| `checkout_confirm` | `confirmation_token`, `confirm: true` | Valida el token y devuelve el link. No cobra. |
| `compare_products` | `query`, `limit_per_store` (1–10), `postal_code`, `store_id`, `fallback_postal_codes`, `fallback_store_ids`, `include_equivalents`, `payment_promos`, `on` | `chains` con el resultado crudo de cada cadena (o su error). `groups` junta el mismo EAN, carácter por carácter. `locationWarnings` avisa si el CP no tiene góndola. `equivalents` y `payment` solo aparecen si se piden, y no cambian `groups` ni el precio. |
| `optimize_list` | `items` (`query`, `quantity`), los mismos de zona y `payment_promos` | Planes de una cadena y uno repartido, con totales. Es un cálculo de este servidor, no del sitio. |
| `list_chains` | — | Cadenas conectadas y las que quedaron afuera. |

Ejemplo abreviado de `search_products` con `query: "leche"`:

```json
{
  "store": "carrefour",
  "query": "leche",
  "postalCode": "1425",
  "priceRange": { "minPrice": 1890, "maxPrice": 4200 },
  "products": [
    {
      "name": "Leche entera 1 l",
      "brand": "La Serenisima",
      "ean": "7790742363107",
      "price": 2590,
      "listPrice": 2590,
      "currency": "ARS",
      "available": true,
      "priceSource": { "source": "priceRange", "sellingPrice": 2590, "listPrice": 2590 },
      "raw": { "measurementUnit": "un", "unitMultiplier": 1 },
      "sizeFromName": { "amount": 1, "unit": "l", "source": "name" },
      "derivedUnitPrice": { "pricePerUnit": 2590, "unit": "l", "source": "derived" }
    }
  ]
}
```

`price` es el número del payload, en pesos. `listPrice` también está en pesos: en Jumbo, Disco y Vea es `PriceWithoutDiscount` (el `ListPrice` de esas cadenas viene en centavos y queda en `priceSource.offerListPrice`, sin publicarse). `priceSource` dice de qué campo salió cada número. `raw` es la ficha de tamaño del sitio, sin interpretar. `sizeFromName` sale del nombre y no está verificado. `derivedUnitPrice` es `price / sizeFromName.amount`. Si el sitio manda su propio precio por unidad, viene en `unitPrice` con `source: "site"`.

Si el payload no trae un precio mayor a cero, `price` es `null`. `available` sigue lo que dijo el sitio y no se apaga solo porque falte el precio.

## Variables de entorno

Ninguna es obligatoria. No hay usuario ni contraseña.

| Variable | Default | Para qué |
| --- | --- | --- |
| `AR_SUPER_POSTAL_CODE` | `1425` | CP de CABA para el precio |
| `AR_SUPER_DISABLE_COVERAGE_FALLBACK` | apagado | `1` no reintenta los CP de la tabla de cobertura |
| `AR_SUPER_DATA_DIR` | `~/.ar-super-mcp` | Carritos y el CP elegido. Archivos en modo `0600` |
| `AR_SUPER_MIN_INTERVAL_MS` | `350` | Pausa mínima entre pedidos al mismo sitio |
| `AR_SUPER_CACHE_TTL_MS` | `180000` | Cache de búsquedas GET |
| `COTO_STORE_ID` | `200` | Sucursal de precios de Coto |
| `COTO_STORE_FALLBACK` | vacío | Sucursales Coto, separadas por coma, si la pedida no tiene precio. No se cambia sola. |
| `COTO_CONSTRUCTOR_KEY` | la clave pública del sitio | Por si Coto rota la clave de Constructor.io |
| `HOST` | `127.0.0.1` | Solo con `--http` |
| `PORT` | ver abajo | Solo con `--http` |

`COTO_CONSTRUCTOR_KEY` es la clave pública que el frontend de coto.com.ar manda en claro. No es una credencial de cuenta.

## HTTP

Además de stdio, cada cadena puede escuchar HTTP (`Streamable HTTP`). El carrito queda en disco.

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

```bash
node <repo>/dist/cli.js carrefour --http --port 8783
```

`GET /health` responde si el proceso está arriba.

## Carrito

- En ChangoMás, Carrefour, Jumbo, Disco, Vea y Día se arma un carrito anónimo de VTEX. El link es `https://<tienda>/checkout/?orderFormId=...#/cart`. Para pagar, la persona entra al sitio.
- En Coto el carrito del sitio pide login. Acá el carrito es local y la confirmación devuelve un link por producto.

El token de confirmación dura 30 minutos, se usa una vez y se invalida si cambia el carrito.

## De dónde sale cada campo

| Campo | Origen |
| --- | --- |
| `name`, `brand`, `ean`, `url`, `imageUrl`, `price`, `listPrice`, `available`, `stock`, `sellerId`, `promos` | El sitio, en ese momento. |
| `priceSource` | El campo del payload que se publicó en `price` y `listPrice`. En Jumbo, Disco y Vea `offerListPrice` conserva el `ListPrice` en centavos y `priceWithoutDiscount` es el de la góndola. |
| `raw` | Gramaje, `measurementUnit`, `unitMultiplier`, `PrecioPorUnd`, `product_format` y un `$/kg` o `$/l` si el sitio lo escribe. |
| `unitPrice` (`source: "site"`) | Un precio por unidad que el sitio publicó. |
| `sizeFromName` (`source: "name"`) | El primer peso, volumen o largo del nombre, más un conteo si está escrito aparte. No está verificado y no multiplica el pack. |
| `derivedUnitPrice` (`source: "derived"`) | `price / sizeFromName.amount`. No es un dato del sitio. |

Comparar tamaños, descartar un outlier o decidir si un resultado no tiene que ver con la búsqueda es trabajo de quien llama. Si igual querés una cuenta aparte, está en [docs/CALLER.md](docs/CALLER.md): medios de pago, equivalentes y el plan de una lista. Ninguna cambia el precio de góndola.

## Zona

El CP se manda en `postal_code` o en `AR_SUPER_POSTAL_CODE`. Coto no usa el CP para el precio: usa `store_id`.

ChangoMás no envía el almacén a 1722, 1723 ni 1724. Carrefour no lo envía a 1722, 1716, 1723, 1724 ni 1748. Se verificó el 2026-12-13 con la simulación pública de checkout (`cannotBeDelivered`) sobre un arroz que en 1714 sí se entrega. En 1722 la búsqueda de ChangoMás puede devolver otros rubros con precio, y la de Carrefour ítems con stock 0. Por eso la búsqueda reintenta 1718 (San Antonio de Padua) y, si tampoco hay góndola, 1714 (Ituzaingó). `coverage` dice qué CP se publicó. `locationWarning` lo explica. `fallback_postal_codes: []` no reintenta. `AR_SUPER_DISABLE_COVERAGE_FALLBACK=1` apaga la tabla. Jumbo, Disco, Vea y Día respondieron con precio de arroz en 1722 el mismo día: no están en la tabla.

La sucursal física de Coto en Merlo es la 208 (Av. Juan Domingo Perón 24080, publicada en coto.com.ar/sucursales). El catálogo online de Constructor, el 2026-12-13, no traía una fila de precio para 208. El default 200 sí. Pedir `store_id: "208"` deja el precio en null y lo avisa. No se cambia a otra sucursal salvo `fallback_store_ids` o `COTO_STORE_FALLBACK`. En zona oeste, 129 Ciudadela, 131 José C. Paz, 215 Morón y 219 Moreno sí aparecen en ese catálogo. `list_locations` los lista.

## Medios de pago, equivalentes y la lista

El detalle está en [docs/CALLER.md](docs/CALLER.md). Corto:

- `payment_promos` es una lista que manda quien llama. `examples/payment-promos.example.json` es un ejemplo inventado: no son promos vigentes y el servidor no las carga solo. `example: true` se repite en la respuesta.
- `include_equivalents` agrega grupos por marca y palabras del nombre. `groups` sigue siendo el EAN exacto. `matchType` es `normalized_name` (0.9) o `same_product_different_size` (0.7).
- `optimize_list` toma varios ítems y devuelve el total de una sola cadena y el de repartir. Si el ítem trae un tamaño, la línea es ese tamaño. Singular y plural cuentan igual; `talco` también es `polvo`. Un envase más barato por unidad queda en `alternatives` (`savingPerUnit`) y no entra en el total. La cantidad no se convierte. El mínimo de una promo no suma cadenas. Si la palabra no está en ningún nombre, `searchNote` dice que se publicó otra búsqueda.

## Limitaciones conocidas

- El stock `99999` de Jumbo, Disco y Vea es un tope del seller, no la góndola de una sucursal. `stockReliable` viene en `false` y el número igual se publica.
- Esas tres cadenas a veces rechazan el endpoint de regiones. Igual se pide la sesión con el CP, y eso mueve el precio.
- En Jumbo, Disco y Vea `priceRange.listPrice` y `commertialOffer.ListPrice` están en centavos. El `listPrice` publicado es `PriceWithoutDiscount`, en pesos, cuando no queda debajo del precio. Si ese campo no viene, el `ListPrice` se divide por 100. Si el resultado queda debajo, se publica el precio de góndola: el sitio no muestra una lista menor.
- Coto publica el `listPrice` de la sucursal pedida. Si esa sucursal no está en el payload, el precio queda `null` y `locationWarning` lo dice. Si el precio está pero la sucursal no figura en `store_availability`, `available` es `false` y `stock` es 0: el número puede ser viejo y no entra en `optimize_list`. El default es `200`. La sucursal física de Merlo es 208 y no está en el catálogo online de Constructor (revisado el 2026-12-13). El directorio viejo de sucursales trae nombre y dirección, no ese código. `list_locations` ahora también lista los códigos de precio conocidos.
- Día responde en `diaonline.supermercadosdia.com.ar`.
- ChangoMás online es Más Online (`masonline.com.ar`). `changomas.com.ar` no es el checkout.
- Quedaron afuera Toledo, La Anónima, Cooperativa Obrera, Mercado Libre y Farmacity: no cubren CABA/AMBA con una API pública de supermercado, o no son supermercado.
- Makro, Maxiconsumo y Diarco tampoco. El 2026-12-13: Makro es un WordPress de sucursales y el path VTEX responde 404. Maxiconsumo (Magento) en `/search/ajax/suggest/` devuelve títulos, no precios. Diarco en `wp-json/wc/store/products` devuelve precio 0 en USD. Hace falta login o HTML de una sucursal. No hay un adaptador fiel sin credenciales.
- Hay cache, timeout y una pausa por sitio. Si una cadena responde 429 o 5xx, se reintenta una vez. Si sigue fallando, el error es estructurado (`site_failed`, con status y URL). No se devuelve una lista vacía.

## Tests

```bash
npm test
npm run smoke
npm run smoke -- yerba
npm run fixtures:record
npm run smoke:live
```

`npm test` no sale a la red. Compila y corre el mapeo, las invariantes de fidelidad, el alcance y la cinta dorada de `test/fixtures/`. Esa cinta es la respuesta real de cada cadena, recortada. El test la vuelve a pasar por el adaptador y exige que el precio publicado sea el número del payload.

`npm run fixtures:record` vuelve a bajar la canasta (pollo, azúcar, té, atún, manzana, papas, galletitas, yerba, leche, arroz, aceite, fideos, cerveza, agua, lavandina, jabón en polvo, queso, huevos, café, harina) en las siete cadenas, más los casos de la ronda 13. Necesitás salida a internet.

`npm run smoke` busca "leche" (o el texto que le pases) en cada cadena. Sale con código 1 solo si fallan Coto, ChangoMás o Carrefour.

`npm run smoke:live` busca la canasta en vivo y controla que el precio publicado sea el número leído del payload. Escribe `reports/smoke-live.md`. Sale con código 1 si esa fidelidad se rompe. Un sitio caído queda en el informe como error estructurado y no como lista vacía. No forma parte de `npm test`: es el control diario, no la suite offline.

En GitHub Actions, cada push y cada PR corren `npm ci`, `npm run build` y `npm test`. Una vez por día, y cuando lo disparás a mano, corre `smoke:live` y sube el informe.

## Licencia

MIT. Copyright (c) 2026 Ignacio Mieites. Ver [LICENSE](LICENSE).
