# Alcance

ar-super-mcp es un adaptador fiel de cada sitio de supermercado. Quien llama (un agente) mira los datos y decide. Este servidor no decide qué es un producto ni si dos ofertas se pueden comparar.

## Criterios

1. **Fidelidad.** Nombre, precio, precio de lista, texto y condiciones de la promo, stock, marca, EAN, URL, imagen y sucursal salen de lo que el sitio devolvió en ese momento. El precio de góndola es el número del payload (`priceRange.sellingPrice.lowPrice`, `commertialOffer.Price` o el `listPrice` de la sucursal de Coto), ya en pesos. En Jumbo, Disco y Vea, `priceRange.listPrice` y `commertialOffer.ListPrice` están en centavos y no se publican. El precio de lista publicado es `commertialOffer.PriceWithoutDiscount` cuando ese campo ya está en pesos y no queda debajo del precio de góndola. Si falta, ese `ListPrice` se divide por 100 (escala fija del campo, centavos a pesos) y se usa si queda en la misma escala. Si igual quedaría debajo, el sitio no muestra una lista menor y se publica el precio de góndola. En el resto, el `listPrice` del payload ya está en pesos. Unit/scale normalization of a single field so it matches what the site displays is allowed; cross-field or cross-chain inference is not.
2. **Campos crudos, con procedencia.** El bloque `raw` copia tamaño y unidad como los manda el sitio: gramaje, `measurementUnit`, `unitMultiplier`, `PrecioPorUnd`, `product_format` y un `$/kg` o `$/l` si el sitio lo escribe. `sizeFromName` es un solo tamaño leído del nombre (número, unidad y, si está, un conteo), con `source: "name"`. Nunca está verificado. `unitPrice` con `source: "site"` es un precio por unidad que el sitio publicó. `derivedUnitPrice` con `source: "derived"` es el precio de góndola dividido por ese tamaño del nombre, y nada más.
3. **Cobertura.** Coto, Carrefour, Disco, Día, ChangoMás, Jumbo y Vea buscan, traen el detalle y eligen sucursal o código postal. Hay timeout, un reintento y un error estructurado si el sitio falla. Una falla no se disfraza de lista vacía ni de datos inventados. El límite de resultados se respeta.
4. **Compare.** La misma búsqueda se reparte en las siete cadenas. Cada una vuelve con su resultado crudo, o con su error. Los grupos juntan el mismo EAN, carácter por carácter. El rango de un grupo es el mínimo y el máximo del precio de góndola de esas ofertas.

## Qué no entra

- Inferencia entre cadenas.
- Consenso de código de barras para completar un tamaño.
- Marcas de outlier.
- Puntaje o filtro de relevancia (“esto no es lo que se buscó”).
- Arbitraje entre la ficha y el nombre.
- Topes por categoría (precio por kilo “imposible”, peso máximo, etc.).
- Un precio por unidad nuestro, salvo el derivado etiquetado de arriba.

## Regla

Si un arreglo necesita juzgar qué es el producto o si es comparable, no va en el MCP. Se documenta el campo crudo y lo resuelve el agente.

Normalizar la unidad o la escala de un solo campo, para que coincida con lo que el sitio muestra, está permitido. Inferir entre campos o entre cadenas, no.

## Cuentas del que llama

`payment`, `equivalents` y `optimize_list` no son datos del sitio. No cambian `price` ni los grupos por EAN. Están en [CALLER.md](CALLER.md). Un cambio que meta ese juicio adentro de `price` o de `groups` no entra.

## Historia

Las rondas 4 a 17 sumaron heurísticas de tamaño, outlier y relevancia. El 2026-12-12 el dueño decidió volver a un adaptador fino.
