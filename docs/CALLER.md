# Cuentas del que llama

El adaptador copia el sitio. Estas tres cuentas corren aparte, con datos que manda quien llama o con el nombre tal como vino. No cambian `price`, `listPrice` ni `groups`.

## Medios de pago

Los bancos y las billeteras casi no están en el precio de góndola. La regla la manda quien llama en `payment_promos`. El servidor no trae una tabla de promos vigentes.

Cada regla:

| Campo | Qué es |
| --- | --- |
| `id` | Nombre corto de la regla |
| `example` | `true` si los números son de muestra. El resultado lo repite. |
| `chains` | Cadenas. Si falta, todas. |
| `weekdays` | `0` domingo … `6` sábado, hora de Argentina. Si falta, todos los días. |
| `paymentMethod` | Texto libre: `mercado_pago_qr`, `modo`, `visa`, … |
| `kind` | `percent` (0 a 100) o `fixed` (pesos) |
| `amount` | El porcentaje o los pesos |
| `minPurchase` | Mínimo sobre las líneas que entran, en esa compra |
| `cap` | Tope de pesos descontados |
| `capPeriod` | `purchase` (esta compra) o `month` |
| `monthlyRemainder` | Lo que queda del tope del mes. Lo lleva quien llama. Si `capPeriod` es `month` y esto no viene, el tope se gasta entero en esta cuenta. |
| `application` | `at_register` baja lo que se paga en caja. `refund` deja la caja igual y resta el reintegro en `netTotal`. |
| `excludeNameIncludes` | Si el nombre o la marca contienen el texto, la línea no entra. No es una categoría del sitio. |
| `note` | Texto libre |

Los medios no se acumulan: cada uno es una alternativa. De un mismo medio se usa la regla que deja más descuento.

En `compare_products` cada producto se cotiza solo, con cantidad 1. El mínimo se mira contra ese precio. En `optimize_list` cada cadena es una compra: el mínimo no suma tickets de cadenas distintas. Un tope `month` se aplica una vez a todo el plan.

`examples/payment-promos.example.json` muestra la forma. Los números son inventados. El servidor no lo carga solo.

## Equivalentes

`include_equivalents: true` agrega `equivalents`. `groups` sigue siendo el EAN, carácter por carácter.

Entra una oferta si el sitio mandó `brand` y el nombre tiene un tamaño (`sizeFromName`). La clave es la marca, la unidad y las palabras que quedan al sacar la marca, el número y el envase (bolsa, paquete, botella). Esas palabras tienen que ser las mismas.

| `matchType` | `confidence` | Qué pasó |
| --- | --- | --- |
| `normalized_name` | 0.9 | Misma marca, mismas palabras, mismo tamaño |
| `same_product_different_size` | 0.7 | Misma marca, mismas palabras, otra cantidad de la misma unidad |

`confidence` no es una probabilidad: es el número de esa regla. `unitPriceRange` es el mínimo y el máximo de `derivedUnitPrice` (`price / tamaño del nombre`, `source: derived`). Si todas las ofertas del grupo tienen el mismo EAN, el grupo no se publica: ya está en `groups`.

## Plan de una lista

`optimize_list` busca cada ítem y devuelve un plan por cadena y uno repartido.

Una línea entra si las palabras de la búsqueda de 3 letras o más están en el nombre. "arroz largo fino" no elige un lavarropas. El singular y el plural comparten tallo (`huevos` y `huevo`). `crema` también acepta `cremoso`. `talco` acepta `polvo` y `shampoo` acepta `champú`. `bebe` y `concentrado` no se exigen si el resto coincide: si no, un Skip de 500 ml sin la palabra concentrado, o una toallita que no dice bebé, queda afuera. No es un diccionario de productos.

Hay tres rechazos por nombre, también de esta cuenta y no del sitio: un huevo de chocolate, Kinder, Pascua o Ferrero no es un maple de huevos; una toallita desinfectante no es una toallita de bebé; un acondicionador no es un shampoo. Si la búsqueda pide esa palabra, no se rechaza.

Si el nombre de la búsqueda trae un tamaño, la línea es el más barato de góndola de ese tamaño, aunque le falte `concentrado` o `bebe`. Otro envase de la misma unidad que salga menos por kilo o por litro no reemplaza esa línea: queda en `alternatives`, con `savingPerUnit` (pesos de menos por unidad, calculado con `derivedUnitPrice`) y el `shelfTotal` de comprarlo en la cantidad pedida. Esas alternativas no se suman al plan. Si el tamaño pedido no está, se elige la cantidad más cercana de la misma unidad, `matchType` es `same_product_different_size` y `confidence` es 0.7. Si coincide, `query_tokens` y 0.9. Si no se pidió tamaño y los envases comparten unidad, gana el menor precio derivado (un maple de 30 puede ganar a uno de 6). Si no había tamaño comparable, `query_tokens` y 0.6.

Si ningún nombre trae las palabras, la búsqueda de la cadena reintenta el singular, el plural o `talco`/`polvo`, y lo dice en `searchNote`. El precio publicado sigue siendo el del sitio.

`recommended` prefiere un plan completo que mantiene los tamaños pedidos. Uno que cambia de envase queda en la lista, pero no se recomienda mientras haya otro completo sin ese cambio.

La cantidad es la que se pidió. Un envase de 1 l con cantidad 1 no se convierte en el equivalente de 500 ml.

`recommended` es el plan completo con menor `bestNetTotal`. Si hay promos, ese neto sale de las reglas de arriba. Si una regla trae `example: true`, el plan también.

Conviene leer `matchType` y `locationWarnings` antes de tratar el plan como una compra.
