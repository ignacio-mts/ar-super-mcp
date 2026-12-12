import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { applyQueryRelevance, markUnitPriceOutliers } from "../core/fallback.js";
import { parsePackSize, round2 } from "../core/money.js";
import type { Product } from "../core/types.js";
import { groupOffers } from "../stores/compare.js";
import { mapCotoHit } from "../stores/coto.js";
import { mapVtexProduct } from "../stores/vtex.js";

function expectPack(text: string, amount: number, unit: "kg" | "l" | "m" | "un") {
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
      productId: "1",
      productName: name,
      link: "https://example.test/p",
      categories: ["/Limpieza/"],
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

function coto(name: string, price: number, data: Record<string, unknown> = {}) {
  return mapCotoHit(
    {
      value: name,
      data: {
        id: "prod1",
        price: [{ store: "200", listPrice: price }],
        store_availability: ["200"],
        product_main_ean: "7790000000011",
        ...data,
      },
    },
    "200",
  );
}

function row(partial: Partial<Product> & Pick<Product, "name" | "price">): Product {
  return {
    store: "dia",
    id: partial.name,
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

describe("ronda 11", () => {
  it("357g. pack x 3 es el total aunque haya un punto y después el peso de cada unidad", () => {
    const rows: Array<[string, number]> = [
      ["Galletitas PEPITOS Con Chips De Chocolate 357g. Pack X 3 Unidades De 119g.", 0.357],
      ["Pepitos 357g.  Pack X 3", 0.357],
      ["Pepitos 357 gr. pack x 3 de 119 gr", 0.357],
      ["Pepitos 357 Grs. Paquete X 3", 0.357],
      ["Pepitos 357 g . pack x 3", 0.357],
    ];
    for (const [text, amount] of rows) expectPack(text, amount, "kg");

    const pepitos = coto("Galletitas PEPITOS Con Chips De Chocolate 357g. Pack X 3 Unidades De 119g.", 6700, {
      product_brand: "PEPITOS",
      product_format: "Kilogramo",
      product_format_quantity: 1,
    });
    assert.equal(pepitos?.unit?.unit, "kg");
    assert.equal(pepitos?.unit?.amount, 0.357);
    assert.equal(pepitos?.unit?.pricePerUnit, round2(6700 / 0.357));
    assert.notEqual(pepitos?.unit?.pricePerUnit, round2(6700 / 0.119));
  });

  it("Px4 pegado a una palabra no multiplica; el 1kg del nombre queda", () => {
    expectPack("Yerba Mate Px4 Amanda 1kg", 1, "kg");
    expectPack("Detergente Fx2 750 ml", 0.75, "l");
    expectPack("Cerveza Quilmes Clásica Lata 473mlx6", 2.838, "l");
    expectPack("Galletitas Pepitos 354 Gr X 3", 1.062, "kg");

    const yerba = coto("Yerba Mate Px4 Amanda 1kg", 5069, {
      product_brand: "AMANDA",
      product_format: "Kilogramo",
      product_format_quantity: 1,
    });
    assert.equal(yerba?.unit?.amount, 1);
    assert.equal(yerba?.unit?.unit, "kg");
    assert.equal(yerba?.unit?.pricePerUnit, 5069);
    assert.notEqual(yerba?.unit?.amount, 4);
  });

  it("un corte de pollo en la familia de la categoría queda relacionado", () => {
    const entero = row({
      name: "Pollo Entero Fresco X Kg",
      price: 4399,
      categories: ["/Frescos/Aves/Pollo Entero Fresco/"],
    });
    const congelado = row({
      name: "Pollo Congelado X Kg",
      price: 4399,
      categories: ["/Frescos/Aves/Pollo Entero Congelado/"],
    });
    const pata = row({
      name: "Pata Muslo Con Piel X Kg Congelados",
      price: 3499,
      categories: ["/Frescos/Aves/"],
    });
    const suprema = row({
      name: "Suprema Sin Piel X Kg Congelado",
      price: 17999,
      categories: ["/Frescos/Aves/Pollo Trozado Congelado/Suprema/"],
    });
    const pechuga = row({
      name: "Pechuga Sin Piel X Kg Congelados",
      price: 13999,
      categories: ["/Frescos/Aves/"],
    });
    const ranked = applyQueryRelevance("pollo", [pata, suprema, pechuga, entero, congelado]);
    for (const name of [pata.name, suprema.name, pechuga.name]) {
      assert.equal(ranked.find((item) => item.name === name)?.unrelated, undefined, name);
    }
    const groups = groupOffers([
      { store: "coto", storeName: "Coto", query: "pollo", products: ranked.filter((item) => /pata muslo/i.test(item.name)) },
    ]);
    assert.notEqual(groups[0]?.priceRange, null);
    assert.deepEqual(groups[0]?.priceRange, { minPrice: 3499, maxPrice: 3499 });
  });

  it("500 g de azúcar comparte banda con el kilo y no se marca por estar debajo de la mediana", () => {
    const sugar = (name: string, shelf: number, amount: number): Product =>
      row({
        name,
        price: shelf,
        categories: ["/Almacén/Azúcar/"],
        unit: { amount, unit: "kg", pricePerUnit: round2(shelf / amount), label: "" },
      });
    const marked = markUnitPriceOutliers(
      [
        sugar("Azúcar Plus DIA Común tipo A 1 Kg.", 995, 1),
        sugar("Azucar Cuquets 500 Gr.", 691, 0.5),
        sugar("Azúcar Domino 1 Kg", 1500, 1),
        sugar("Azúcar Ledesma 1 kg", 1635, 1),
        sugar("Azúcar Mascabo 800 g", 2350, 0.8),
        sugar("Azúcar Orgánica Día 500 g", 2350, 0.5),
        sugar("Azúcar Ledesma Light 500 g", 2496, 0.5),
        sugar("Azúcar impalpable 250 g", 4800, 0.25),
      ],
      "azucar",
    );
    const cuquets = marked.find((item) => /cuquets/i.test(item.name));
    const plus = marked.find((item) => /plus/i.test(item.name));
    assert.equal(cuquets?.outlier, undefined);
    assert.equal(plus?.outlier, undefined);
    assert.equal(cuquets?.price, 691);
    assert.equal(plus?.price, 995);

    const cookies = markUnitPriceOutliers(
      [
        sugar("Galletitas surtidas 400 g", 4000, 0.4),
        sugar("Galletitas dulces 400 g", 4000, 0.4),
        sugar("Galletitas saladas 400 g", 4000, 0.4),
        sugar("Galletitas pepitos 400 g", 4000, 0.4),
        sugar("Galletitas rellenas 400 g", 11600, 0.4),
        sugar("Galletitas bañadas 400 g", 12000, 0.4),
      ].map((item) => ({ ...item, categories: ["/Almacén/Galletitas/"] })),
      "galletitas",
    );
    assert.equal(cookies.find((item) => /bañadas|banadas/i.test(item.name))?.outlier, true);
    assert.equal(cookies.find((item) => /rellenas/i.test(item.name))?.outlier, undefined);
  });

  it("sin azúcar no relaciona el producto y el grupo queda sin priceRange", () => {
    const terma = row({
      name: "Amargo Patagonico Sin Azucar Terma 1.35",
      price: 3209,
      brand: "TERMA",
      categories: ["/Bebidas/Amargos/"],
    });
    const comun = row({
      name: "Azúcar Ledesma 1 kg",
      price: 1635,
      categories: ["/Almacén/Desayuno/Azúcar/"],
    });
    const plus = row({
      name: "Azúcar común Plus 1 kg",
      price: 1500,
      categories: ["/Almacén/Desayuno/Azúcar/"],
    });
    const ranked = applyQueryRelevance("azucar", [terma, comun, plus]);
    assert.equal(ranked.find((item) => /terma/i.test(item.name))?.unrelated, true);
    assert.equal(ranked.find((item) => /ledesma/i.test(item.name))?.unrelated, undefined);
    const groups = groupOffers([
      {
        store: "dia",
        storeName: "Día",
        query: "azucar",
        products: ranked.filter((item) => /terma|ledesma/i.test(item.name)),
      },
    ]);
    const termaGroup = groups.find((group) => /terma/i.test(group.name));
    const sugarGroup = groups.find((group) => /ledesma/i.test(group.name));
    assert.equal(termaGroup?.priceRange, null);
    assert.equal(termaGroup?.cheapest, undefined);
    assert.deepEqual(sugarGroup?.priceRange, { minPrice: 1635, maxPrice: 1635 });
  });

  it("Ala Matic en polvo usa el kilo de la ficha cuando PrecioPorUnd cierra con el 800 del nombre", () => {
    const polvo = vtex("Jabon en Polvo ALA Matic Maxima Remocion 800 Ml.", 4180, {}, {
      UnidaddeMedida: ["1 Kg"],
      PrecioPorUnd: ["5225.00"],
    });
    assert.equal(polvo?.unit?.unit, "kg");
    assert.ok(polvo?.unit != null && Math.abs(polvo.unit.amount - 0.8) < 1e-6);
    assert.equal(polvo?.unit?.pricePerUnit, round2(4180 / 0.8));
    assert.equal(polvo?.specs?.kilograms?.value, polvo?.unit?.amount);
    assert.equal(polvo?.specs?.liters, undefined);

    const liquido = vtex("Jabon Liquido ALA Matic Maxima Remocion 800 Ml.", 4290, {}, {
      UnidaddeMedida: ["1 LT"],
      PrecioPorUnd: ["5362.50"],
    });
    assert.equal(liquido?.unit?.unit, "l");
    assert.equal(liquido?.unit?.amount, 0.8);

    const sinFicha = vtex("Jabon en Polvo ALA Matic Maxima Remocion 800 Ml.", 4180);
    assert.equal(sinFicha?.unit?.unit, "l");
    assert.equal(sinFicha?.unit?.amount, 0.8);
  });
});
