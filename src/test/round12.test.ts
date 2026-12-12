import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { applyQueryRelevance } from "../core/fallback.js";
import { parsePackSize, priceSpan, round2 } from "../core/money.js";
import type { Product } from "../core/types.js";
import { groupOffers } from "../stores/compare.js";
import { mapCotoHit } from "../stores/coto.js";
import { mapVtexProduct } from "../stores/vtex.js";

function expectPack(text: string, amount: number, unit: "kg" | "l" | "un") {
  const parsed = parsePackSize(text);
  assert.equal(parsed?.unit, unit, text);
  assert.ok(parsed != null && Math.abs(parsed.amount - amount) < 1e-6, `${text} → ${parsed?.amount}`);
}

function vtex(
  name: string,
  price: number,
  item: Record<string, unknown> = {},
  extra: Record<string, unknown> = {},
) {
  return mapVtexProduct(
    {
      productId: name,
      productName: name,
      link: "https://example.test/p",
      categories: ["/Almacén/"],
      ...extra,
      items: [
        {
          itemId: "1",
          ean: "7790000000101",
          measurementUnit: "un",
          unitMultiplier: 1,
          sellers: [
            {
              sellerId: "1",
              commertialOffer: { Price: price, ListPrice: price, AvailableQuantity: 8, IsAvailable: true },
            },
          ],
          ...item,
        },
      ],
    },
    "dia",
  );
}

function coto(name: string, price: number) {
  return mapCotoHit(
    {
      value: name,
      data: {
        id: "prod1",
        price: [{ store: "200", listPrice: price }],
        store_availability: ["200"],
        product_main_ean: "7790000000011",
      },
    },
    "200",
  );
}

function row(partial: Partial<Product> & Pick<Product, "name" | "price">): Product {
  return {
    store: partial.store || "dia",
    id: partial.id || partial.name,
    skuId: "1",
    url: "https://example.test/p",
    listPrice: partial.price,
    currency: "ARS",
    available: true,
    stockReliable: true,
    priceReliable: true,
    promos: [],
    ...partial,
  };
}

describe("ronda 12", () => {
  it("x N saquitos no multiplica el peso de la caja, y Grm son gramos", () => {
    expectPack("Te X25 Saquitos LA VIRGINIA Caja 50 Grm", 0.05, "kg");
    expectPack("Te x 20 sobres Caja 40 gr", 0.04, "kg");
    expectPack("Cafe x 10 filtros 250 g", 0.25, "kg");
    expectPack("Cerveza Quilmes Clásica Lata 473mlx6", 2.838, "l");

    const tea = coto("Te X25 Saquitos LA VIRGINIA Caja 50 Grm", 996);
    assert.equal(tea?.unit?.unit, "kg");
    assert.equal(tea?.unit?.amount, 0.05);
    assert.equal(tea?.unit?.pricePerUnit, round2(996 / 0.05));
    assert.notEqual(tea?.unit?.amount, 1.25);
  });

  it("N Ud. sin peso en el nombre se cobra por unidad; 10 Gr de la ficha no es el paquete", () => {
    const sheet = {
      properties: [
        { name: "UnidaddeMedida", values: ["10 Gr"] },
        { name: "PrecioPorUnd", values: ["1375.00"] },
      ],
    };
    const manzanilla = vtex("Te De Manzanilla Saint Gottard 10 Ud.", 1375, {}, sheet);
    assert.equal(manzanilla?.unit?.unit, "un");
    assert.equal(manzanilla?.unit?.amount, 10);
    assert.equal(manzanilla?.unit?.pricePerUnit, round2(1375 / 10));
    assert.notEqual(manzanilla?.unit?.unit, "kg");

    const suenos = vtex("Te Dulces Sueños En Saquitos Saint Gottard 10 Ud.", 2625, {}, {
      properties: [
        { name: "UnidaddeMedida", values: ["10 Gr"] },
        { name: "PrecioPorUnd", values: ["1750.00"] },
      ],
    });
    assert.equal(suenos?.unit?.unit, "un");
    assert.equal(suenos?.unit?.amount, 10);
    assert.notEqual(suenos?.unit?.pricePerUnit, round2(2625 / 0.01));

    const limon = vtex("TE LIMON LA VIRGINIA 20 Ud.", 2165, {}, {
      properties: [
        { name: "UnidaddeMedida", values: ["10 Gr"] },
        { name: "PrecioPorUnd", values: ["541.25"] },
      ],
    });
    assert.equal(limon?.unit?.unit, "un");
    assert.equal(limon?.unit?.amount, 20);

    const sinFicha = vtex("Te Limon Lima Jeng Menta Saint Gottard 10 Ud.", 4200);
    assert.equal(sinFicha?.unit?.unit, "un");
    assert.equal(sinFicha?.unit?.amount, 10);
    assert.equal(sinFicha?.unit?.pricePerUnit, 420);
  });

  it("80 G 3 U y x3 80 gr son el peso del paquete si la ficha no lo confirma", () => {
    expectPack("Lomitos De Atún Check Al Natural 80 G 3 U", 0.08, "kg");
    expectPack("Lomitos x3 80 gr", 0.08, "kg");
    expectPack("Pan de Pancho Lactal 210 Grs x 6 Un", 0.21, "kg");

    const atun = vtex("Lomitos De Atún Check Al Natural 80 G 3 U", 5999);
    assert.equal(atun?.unit?.amount, 0.08);
    assert.equal(atun?.unit?.unit, "kg");
    assert.equal(atun?.unit?.pricePerUnit, round2(5999 / 0.08));

    const corroborated = vtex("Lomitos De Atún Check Al Natural 80 G 3 U", 5999, {}, {
      properties: [
        { name: "Gramaje factor de conversión", values: ["0,24"] },
        { name: "Gramaje de unidad de medida", values: ["KG"] },
      ],
    });
    assert.equal(corroborated?.unit?.amount, 0.24);
    assert.equal(corroborated?.unit?.pricePerUnit, round2(5999 / 0.24));
    assert.equal(corroborated?.unit?.specSource, "vtex:gramaje");
  });

  it("el nombre edulcorante gana al estante azúcar y edulcorantes, y el rango queda null", () => {
    const sugar = (name: string, price: number): Product =>
      row({
        name,
        price,
        categories: ["/Almacén/Azúcar y Edulcorantes/"],
      });
    const stevia = (price: number, store: string): Product =>
      row({
        store,
        id: `${store}-stevia`,
        name: "Edulcorante HILERET Stevia Caja Sobres",
        brand: "HILERET",
        ean: "7790001111111",
        price,
        categories: ["/Almacén/Azúcar y Edulcorantes/"],
      });
    const impalpable = row({
      name: "Azucar Impalpable La Parmesana 250 g",
      price: 1099,
      categories: ["/Almacén/Para Preparar/Pastelería/"],
    });
    const ranked = applyQueryRelevance("azucar", [
      stevia(6590, "dia"),
      stevia(7000, "jumbo"),
      sugar("Azúcar Ledesma 1 kg", 1635),
      sugar("Azúcar común Plus 1 kg", 995),
      sugar("Azúcar común Bulnez 1 kg", 1390),
      impalpable,
    ]);
    assert.equal(ranked.find((item) => /edulcorante/i.test(item.name))?.unrelated, true);
    assert.equal(ranked.find((item) => /impalpable/i.test(item.name))?.unrelated, undefined);
    assert.equal(ranked.find((item) => /ledesma/i.test(item.name))?.unrelated, undefined);

    const groups = groupOffers([
      { store: "dia", storeName: "Día", query: "azucar", products: ranked.filter((item) => item.store === "dia") },
      { store: "jumbo", storeName: "Jumbo", query: "azucar", products: ranked.filter((item) => item.store === "jumbo") },
    ]);
    const steviaGroup = groups.find((group) => /edulcorante|stevia/i.test(group.name));
    assert.equal(steviaGroup?.priceRange, null);
    assert.equal(steviaGroup?.cheapest, undefined);
    const root = priceSpan(
      groups.flatMap((group) =>
        group.offers.map((offer) =>
          offer.product.available && !offer.product.unrelated && !offer.product.outlier ? offer.product.price : null,
        ),
      ),
    );
    assert.equal(root?.maxPrice, 1635);
    assert.notEqual(root?.maxPrice, 7000);
  });

  it("1000 cc es un litro aunque la ficha diga 1 kg", () => {
    const kiloField = {
      "Gramaje factor de conversión": ["1"],
      "Gramaje de unidad de medida": ["KG"],
      "Gramaje descripción de medida": ["Kilos a 1Kg"],
    };
    const grande = vtex("Mayonesa Natura 1000 Cc", 4694.25, { measurementUnit: "un", unitMultiplier: 1 }, kiloField);
    assert.equal(grande?.unit?.unit, "l");
    assert.equal(grande?.unit?.amount, 1);
    assert.equal(grande?.unit?.pricePerUnit, round2(4694.25 / 1));

    const media = vtex("Mayonesa Natura 500 Cc", 2391.75, { measurementUnit: "un", unitMultiplier: 1 }, {
      "Gramaje factor de conversión": ["0.5"],
      "Gramaje de unidad de medida": ["KG"],
      "Gramaje descripción de medida": ["Kilos a 1Kg"],
      "Gramaje leyenda de conversión": ["lt"],
    });
    assert.equal(media?.unit?.unit, "l");
    assert.equal(media?.unit?.amount, 0.5);

    const chica = vtex("Mayonesa Natura 250 Cc", 1221.75);
    assert.equal(chica?.unit?.unit, "l");
    assert.equal(chica?.unit?.amount, 0.25);
  });

  it("1,5 kg en bolsa es el paquete; sin bolsa y con multiplicador fraccionario queda por kilo y avisa", () => {
    expectPack("Manzana En Bolsa 1,5 Kg", 1.5, "kg");

    const bolsa = vtex("Manzana En Bolsa 1,5 Kg", 2999, { measurementUnit: "kg", unitMultiplier: 1.5 });
    assert.equal(bolsa?.unit?.unit, "kg");
    assert.equal(bolsa?.unit?.amount, 1.5);
    assert.equal(bolsa?.unit?.pricePerUnit, round2(2999 / 1.5));
    assert.notEqual(bolsa?.unit?.amount, 1);

    const suelta = vtex("Manzana 1,5 Kg", 2999, { measurementUnit: "kg", unitMultiplier: 1.5 });
    assert.equal(suelta?.unit?.amount, 1);
    assert.equal(suelta?.unit?.pricePerUnit, 2999);
    assert.match(suelta?.alerts?.join(" ") || "", /por kilo/i);
  });

  it("mascotas, perfumería, juguetes y el sabor de otro producto quedan fuera del rango", () => {
    const tuna = (name: string) =>
      row({ name, price: 2500, categories: ["/Almacén/Conservas/"] });
    const atun = applyQueryRelevance("atun", [
      tuna("Atún al natural 170 g"),
      tuna("Atún en aceite 170 g"),
      tuna("Lomitos de Atún al natural 80 g"),
      row({ name: "Alimento Felix Atún 85 g", price: 1200, categories: ["/Mascotas/Gatos/"] }),
      row({ name: "Whiskas Atún 85 g", price: 1400, categories: ["/Mascotas/Gatos/"] }),
    ]);
    assert.equal(atun.find((item) => /felix/i.test(item.name))?.unrelated, true);
    assert.equal(atun.find((item) => /whiskas/i.test(item.name))?.unrelated, true);
    assert.equal(atun.find((item) => /lomitos/i.test(item.name))?.unrelated, undefined);

    const apple = (name: string, price: number, categories: string[]) => row({ name, price, categories });
    const manzana = applyQueryRelevance("manzana", [
      apple("Manzana Roja por Kg", 1500, ["/Frutas y Verduras/Frutas/"]),
      apple("Manzana Verde por Kg", 1600, ["/Frutas y Verduras/Frutas/"]),
      apple("Manzana En Bolsa 1,5 Kg", 2999, ["/Frutas y Verduras/Frutas/"]),
      apple("Shampoo Head Shoulders Manzana 400 ml", 12725, ["/Perfumería/Cuidado capilar/"]),
      apple("Sidra de manzana 750 ml", 3500, ["/Bebidas/Sidras/"]),
      apple("Jugo En Polvo Clight Manzana 7 g", 629, ["/Bebidas/Jugos/"]),
      apple("Agua Saborizada Manzana 1,5 l", 1800, ["/Bebidas/Aguas/"]),
    ]);
    for (const name of ["shampoo", "sidra", "clight", "saborizada"]) {
      assert.equal(manzana.find((item) => new RegExp(name, "i").test(item.name))?.unrelated, true, name);
    }
    assert.equal(manzana.find((item) => /bolsa/i.test(item.name))?.unrelated, undefined);

    const tea = applyQueryRelevance("te", [
      row({ name: "Té de manzanilla 25 saquitos", price: 1800, categories: ["/Desayuno y Merienda/Infusiones/"] }),
      row({ name: "Té negro 50 saquitos", price: 2200, categories: ["/Desayuno y Merienda/Infusiones/"] }),
      row({ name: "Té verde 20 saquitos", price: 2100, categories: ["/Desayuno y Merienda/Infusiones/"] }),
      row({ name: "Playset Té 8 piezas", price: 7425, categories: ["/Juguetería/Juegos/"] }),
    ]);
    assert.equal(tea.find((item) => /playset/i.test(item.name))?.unrelated, true);
    assert.equal(tea.find((item) => /manzanilla/i.test(item.name))?.unrelated, undefined);

    const groups = groupOffers([
      { store: "dia", storeName: "Día", query: "manzana", products: manzana },
    ]);
    const root = priceSpan(
      groups.flatMap((group) =>
        group.offers.map((offer) => (offer.product.unrelated ? null : offer.product.price)),
      ),
    );
    assert.equal(root?.maxPrice, 2999);
    assert.notEqual(root?.minPrice, 629);
  });
});
