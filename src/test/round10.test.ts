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
  available = true,
) {
  return mapVtexProduct(
    {
      productId: "1",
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
              commertialOffer: {
                Price: price,
                ListPrice: price,
                AvailableQuantity: available ? 8 : 0,
                IsAvailable: available,
              },
            },
          ],
          ...item,
        },
      ],
    },
    "disco",
  );
}

function coto(name: string, price: number, data: Record<string, unknown> = {}, available = true) {
  return mapCotoHit(
    {
      value: name,
      data: {
        id: "prod1",
        price: [{ store: "200", listPrice: price }],
        store_availability: available ? ["200"] : [],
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

describe("ronda 10", () => {
  it("pack x N es el total; x Nu de un volumen multiplica; x N unidad no se cuenta dos veces", () => {
    const rows: Array<[string, number, "kg" | "l"]> = [
      ["Galletitas Pepitos 357 Gr Pack X 3 U De 119 Gr", 0.357, "kg"],
      ["Pepitos 357g Pack X3", 0.357, "kg"],
      ["Pepitos 357 g paquete x 3", 0.357, "kg"],
      ["Galletitas Pepitos 354 Gr X 3", 1.062, "kg"],
      ["Pan de Pancho Lactal 210 Grs x 6 Un", 0.21, "kg"],
      ["Cerveza Rubia 710ml X 4u Stella Artois", 2.84, "l"],
      ["Cerveza Rubia 710 ml X 4 u", 2.84, "l"],
      ["Cerveza Quilmes Clásica Lata 473mlx6", 2.838, "l"],
      ["Cerveza Quilmes pack x 6 473 ml", 2.838, "l"],
      ["Agua Lavandina concentrada JC x 5 lts", 5, "l"],
      ["Agua lavandina común X-5 2 l.", 2, "l"],
      ["Lavandina Ayudín 2 l", 2, "l"],
    ];
    for (const [text, amount, unit] of rows) expectPack(text, amount, unit);

    const pepitos = vtex("Galletitas Pepitos Con Chips De Chocolate 357 Gr Pack X 3 U De 119 Gr", 6700);
    assert.equal(pepitos?.unit?.amount, 0.357);
    assert.equal(pepitos?.unit?.pricePerUnit, round2(6700 / 0.357));
    assert.notEqual(pepitos?.unit?.amount, 0.119);

    const stella = vtex("Cerveza Rubia 710ml X 4u Stella Artois", 25450);
    assert.equal(stella?.unit?.amount, 2.84);
    assert.equal(stella?.unit?.pricePerUnit, round2(25450 / 2.84));
    assert.ok(Math.abs((stella?.unit?.pricePerUnit ?? 0) - 8961.27) < 0.02);

    const lavandina = vtex("Agua Lavandina concentrada JC x 5 lts", 16190);
    assert.equal(lavandina?.unit?.amount, 5);
    assert.equal(lavandina?.unit?.pricePerUnit, round2(16190 / 5));
    assert.notEqual(lavandina?.unit?.amount, 25);
  });

  it("sin tamaño en el nombre no inventa 1 kg; la ficha en gramos sí manda", () => {
    const caja = vtex(
      "Edulcorante HILERET Stevia Caja Sobres",
      6895,
      { measurementUnit: "un", unitMultiplier: 1 },
      { properties: [{ name: "UnidaddeMedida", values: ["1 Kg"] }] },
    );
    assert.equal(caja?.unit, undefined);
    assert.match(caja?.alerts?.join(" ") || "", /no se compara por kilo/i);
    assert.equal(caja?.price, 6895);

    const cotoCaja = coto("Edulcorante HILERET Stevia Caja Sobres", 6895, {
      product_format: "Kilogramo",
      product_format_quantity: 1,
    });
    assert.equal(cotoCaja?.unit, undefined);
    assert.match(cotoCaja?.alerts?.join(" ") || "", /no se compara por kilo/i);

    const sobres = vtex("Edulcorante Stevia x 100 Un 80 Grs Hileret", 6590);
    assert.equal(sobres?.unit?.amount, 0.08);
    assert.equal(sobres?.unit?.unit, "kg");

    const measured = vtex("Edulcorante HILERET Stevia Caja Sobres", 6590, {
      measurementUnit: "g",
      unitMultiplier: 80,
    });
    assert.equal(measured?.unit?.unit, "kg");
    assert.equal(measured?.unit?.amount, 0.08);

    const polvoMl = vtex("Jabon en Polvo ALA Matic 800 Ml.", 4180);
    assert.equal(polvoMl?.unit?.unit, "l");
    assert.equal(polvoMl?.unit?.amount, 0.8);

    const polvoGr = vtex("Jabon en Polvo ALA Matic 800 Ml.", 4180, { measurementUnit: "g", unitMultiplier: 800 });
    assert.equal(polvoGr?.unit?.unit, "kg");
    assert.equal(polvoGr?.unit?.amount, 0.8);
    assert.equal(polvoGr?.unit?.pricePerUnit, round2(4180 / 0.8));
  });

  it("sin precio publicado no hay precio por unidad ni etiqueta $0", () => {
    const azucel = coto("Azucar Azucel 1 Kg", 0, {}, false);
    assert.equal(azucel?.price, null);
    assert.equal(azucel?.unit, undefined);

    const providencia = vtex("Azucar La Providencia 1 Kg", 0, {}, {}, false);
    assert.equal(providencia?.price, null);
    assert.equal(providencia?.unit, undefined);

    const listed = vtex("Azucar La Providencia 1 Kg", 1800, {}, {}, false);
    assert.equal(listed?.price, null);
    assert.equal(listed?.unit, undefined);
    assert.equal(listed?.listPrice, null);
  });

  it("la mediana del outlier es por tipo y no saca el producto principal", () => {
    const chicken = (price: number, name = "Pollo Fresco x Kg."): Product =>
      row({
        name,
        price,
        categories: ["/Carnicería/Pollo/"],
        unit: { amount: 1, unit: "kg", pricePerUnit: price, label: `${price}/kg` },
      });
    const nugget = (price: number): Product =>
      row({
        name: "Nuggets De Pollo 1 Kg",
        price,
        categories: ["/Carnicería/Pollo/"],
        unit: { amount: 1, unit: "kg", pricePerUnit: price, label: `${price}/kg` },
      });
    const marked = markUnitPriceOutliers(
      [chicken(4000), chicken(4200, "Pollo Congelado x Kg."), chicken(4390, "Pollo Entero x Kg."), nugget(18000), nugget(17500), nugget(19000), nugget(16000), nugget(18500)],
      "pollo",
    );
    for (const product of marked.filter((item) => /^pollo /i.test(item.name))) {
      assert.equal(product.outlier, undefined, product.name);
      assert.equal(product.price, product.unit?.pricePerUnit);
    }
    const span = marked.filter((item) => item.available && !item.unrelated && !item.outlier).map((item) => item.price);
    assert.equal(Math.min(...(span as number[])), 4000);
    assert.ok(span.includes(18000));

    const sugar = (name: string, shelf: number, amount: number, per: number): Product =>
      row({
        name,
        price: shelf,
        categories: ["/Almacén/Azúcar y Edulcorantes/"],
        unit: { amount, unit: "kg", pricePerUnit: per, label: "" },
      });
    const sugars = markUnitPriceOutliers(
      [
        sugar("Azúcar común Bulnez 1 kg", 1390, 1, 1390),
        sugar("Azúcar Plus 1 Kg", 1500, 1, 1500),
        sugar("Azúcar Ledesma 1 kg", 1634, 1, 1634),
        sugar("Azúcar molida 1 kg", 1700, 1, 1700),
        sugar("Azúcar light 500 g", 2500, 0.5, 5000),
        sugar("Azúcar light 500 g", 2600, 0.5, 5200),
        sugar("Azúcar impalpable 250 g", 1500, 0.25, 6000),
        sugar("Azúcar impalpable 250 g", 1600, 0.25, 6400),
        sugar("Azúcar impalpable 250 g", 1700, 0.25, 6800),
      ],
      "azucar",
    );
    const comun = sugars.find((item) => /bulnez/i.test(item.name));
    assert.equal(comun?.outlier, undefined);
    assert.equal(comun?.price, 1390);

    const broken = markUnitPriceOutliers(
      [
        sugar("Azúcar común 1 kg", 1500, 1, 1500),
        sugar("Azúcar común 1 kg", 1600, 1, 1600),
        sugar("Azúcar común 1 kg", 1550, 1, 1550),
        sugar("Azúcar común 1 kg", 50, 1, 50),
      ],
      "azucar",
    );
    assert.equal(broken.find((item) => item.unit?.pricePerUnit === 50)?.outlier, true);
    assert.equal(broken.find((item) => item.unit?.pricePerUnit === 1500)?.outlier, undefined);

    const pair = markUnitPriceOutliers(
      [chicken(4000), chicken(20000, "Pollo Fresco x Kg.")],
      "pollo",
    );
    assert.ok(pair.every((item) => item.outlier !== true));
  });

  it("edulcorante no entra al rango de azúcar; impalpable sí; el grupo no relacionado no tiene priceRange", () => {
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
    const bulnez = row({
      name: "Azúcar común Bulnez 1 kg",
      price: 1390,
      categories: ["/Almacén/Desayuno/Azúcar/"],
    });
    const impalpable = row({
      name: "Azucar Impalpable La Parmesana 250 g",
      price: 1099,
      brand: "La Parmesana",
      categories: ["/Almacén/Para Preparar/Pastelería/"],
    });
    const stevia = row({
      name: "Edulcorante HILERET Stevia Caja Sobres",
      price: 6895,
      categories: ["/Almacén/Desayuno/Azúcar y Edulcorantes/"],
    });
    const terma = row({
      name: "Yerba Mate TERMA 1 kg",
      price: 3209,
      brand: "TERMA",
      categories: ["/Almacén/Infusiones/Yerba/"],
    });
    const ranked = applyQueryRelevance("azucar", [stevia, terma, impalpable, comun, plus, bulnez]);
    assert.equal(ranked.find((item) => /impalpable/i.test(item.name))?.unrelated, undefined);
    assert.equal(ranked.find((item) => /edulcorante|stevia/i.test(item.name))?.unrelated, true);
    assert.equal(ranked.find((item) => /terma/i.test(item.name))?.unrelated, true);
    const prices = ranked.filter((item) => !item.unrelated).map((item) => item.price);
    assert.ok(prices.includes(1099));
    assert.equal(prices.includes(6895), false);
    assert.equal(prices.includes(3209), false);

    const groups = groupOffers([
      {
        store: "dia",
        storeName: "Día",
        query: "azucar",
        products: ranked.filter((item) => /terma|parmesana|ledesma/i.test(item.name)),
      },
    ]);
    const termaGroup = groups.find((group) => /terma/i.test(group.name));
    const sugarGroup = groups.find((group) => /ledesma/i.test(group.name));
    const impalpableGroup = groups.find((group) => /parmesana/i.test(group.name));
    assert.equal(termaGroup?.priceRange, null);
    assert.equal(termaGroup?.cheapest, undefined);
    assert.equal(impalpableGroup?.offers[0]?.product.unrelated, undefined);
    assert.deepEqual(sugarGroup?.priceRange, { minPrice: 1635, maxPrice: 1635 });
    assert.notEqual(impalpableGroup?.priceRange, null);
  });
});
