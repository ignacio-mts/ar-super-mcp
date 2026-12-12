# ar-super-mcp

Servidores [MCP](https://modelcontextprotocol.io) para buscar y comparar precios de supermercados argentinos con venta online en CABA y el AMBA.

Cada cadena es un servidor. Hay uno más, `compare`, que busca en todas y junta por código de barras.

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

Cada cadena expone estas tools. `compare` solo tiene `compare_products` y `list_chains`.

| Tool | Parámetros | Qué devuelve |
| --- | --- | --- |
| `search_products` | `query` (texto), `limit` (1–24, default 8), `postal_code`, `store_id` (sucursal Coto), `seller_id`, `sort` (`relevance`, `price_asc`, `price_desc`) | Productos con precio, promo, EAN y precio por unidad. `priceRange` es el mínimo y el máximo del resultado. |
| `get_product` | `id` (id de la tienda, SKU o EAN), `postal_code`, `store_id`, `seller_id` | Un producto. |
| `get_product_specs` | los mismos que `get_product` | Metros, rollos, kilos o litros con `specSource` y `confidence` (`verified`, `inferred`, `unknown`). |
| `list_locations` | `postal_code`, `store_id` | CP activo y, si la cadena lo publica, sellers o sucursales. |
| `set_location` | `postal_code`, `store_id`, `seller_id` | Guarda el CP o la sucursal para lo que sigue. |
| `cart_add` | `product_id`, `quantity` | Suma al carrito local. |
| `cart_update` | `product_id`, `quantity` | Cambia la cantidad. `0` saca el ítem. |
| `cart_remove` | `product_id` | Saca un ítem. |
| `cart_view` | — | El carrito. |
| `cart_clear` | — | Lo vacía. |
| `checkout_prepare` | — | Resumen y `confirmation_token`. No compra. |
| `checkout_confirm` | `confirmation_token`, `confirm: true` | Valida el token y devuelve el link. No cobra. |
| `compare_products` | `query`, `limit_per_store` (1–10), `postal_code`, `store_id` | Grupos por EAN, con `priceRange` del grupo y otro del resultado entero. |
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
      "priceRange": {
        "sellingPrice": { "lowPrice": 2590, "highPrice": 2590 },
        "listPrice": { "lowPrice": 2590, "highPrice": 2590 }
      },
      "unit": { "amount": 1, "unit": "l", "pricePerUnit": 2590, "label": "$2.590/l (1 l)" }
    }
  ]
}
```

Si no hay stock y el catálogo manda precio 0, `price` y `listPrice` vienen `null` y `available` es `false`.

## Variables de entorno

Ninguna es obligatoria. No hay usuario ni contraseña.

| Variable | Default | Para qué |
| --- | --- | --- |
| `AR_SUPER_POSTAL_CODE` | `1425` | CP de CABA para el precio |
| `AR_SUPER_DATA_DIR` | `~/.ar-super-mcp` | Carritos y el CP elegido. Archivos en modo `0600` |
| `AR_SUPER_MIN_INTERVAL_MS` | `350` | Pausa mínima entre pedidos al mismo sitio |
| `AR_SUPER_CACHE_TTL_MS` | `180000` | Cache de búsquedas GET |
| `COTO_STORE_ID` | `200` | Sucursal de precios de Coto |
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

## Limitaciones conocidas

- El stock `99999` de Jumbo, Disco y Vea es un tope del seller, no la góndola de una sucursal. `stockReliable` viene en `false`.
- Esas tres cadenas a veces rechazan el endpoint de regiones. Igual se pide la sesión con el CP, y eso mueve el precio.
- El `listPrice` de Jumbo, Disco y Vea a veces llega en centavos y sin IVA. Se pasa a pesos con IVA y nunca queda debajo del precio de venta.
- Si una búsqueda genérica no trae nada, se reintenta sin acentos y, solo en algunos productos, en singular o plural. Si sigue vacía, se buscan marcas conocidas de esa categoría. `matchedVia` y `fallbackQuery` dicen qué búsqueda respondió.
- Dos ofertas con el mismo EAN pero otra marca y otro nombre no se comparan como si fueran el mismo producto.
- Si las cadenas no declaran la misma unidad, `comparableUnit` queda `null` y el grupo trae una alerta. No se inventa un largo de rollo.
- Coto: el código de precios por defecto es `200`. El listado de sucursales trae nombre y dirección, no ese código.
- Día responde en `diaonline.supermercadosdia.com.ar`.
- ChangoMás online es Más Online (`masonline.com.ar`). `changomas.com.ar` no es el checkout.
- Quedaron afuera Toledo, La Anónima, Cooperativa Obrera, Mercado Libre y Farmacity: no cubren CABA/AMBA con una API pública de supermercado, o no son supermercado.
- Hay cache y una pausa por sitio. Si una cadena responde 429 o 5xx, se reintenta una vez.

## Tests

```bash
npm test
npm run smoke
npm run smoke -- yerba
npm run fixtures:record
npm run smoke:live
```

`npm test` no sale a la red. Compila y corre las rondas de QA, las invariantes y la cinta dorada de `test/fixtures/`. Esa cinta es la respuesta real de cada cadena, recortada, y el test la vuelve a pasar por el mismo código. Si cambia un tamaño, una unidad o quién entra al rango, el test falla.

`npm run fixtures:record` vuelve a bajar la canasta (pollo, azúcar, té, atún, manzana, papas, galletitas, yerba, leche, arroz, aceite, fideos, cerveza, agua, lavandina, jabón en polvo, queso, huevos, café, harina) en las siete cadenas, más los casos de la ronda 13. Necesitás salida a internet.

`npm run smoke` busca "leche" (o el texto que le pases) en cada cadena. Sale con código 1 solo si fallan Coto, ChangoMás o Carrefour.

`npm run smoke:live` busca la canasta en vivo, corre las invariantes y escribe `reports/smoke-live.md`. Sale con código 1 si alguna se rompe. No forma parte de `npm test`: es el control diario, no la suite offline.

En GitHub Actions, cada push y cada PR corren `npm ci`, `npm run build` y `npm test`. Una vez por día, y cuando lo disparás a mano, corre `smoke:live` y sube el informe.

## Licencia

MIT. Copyright (c) 2026 Ignacio Mieites. Ver [LICENSE](LICENSE).
