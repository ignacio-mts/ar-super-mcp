import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { applyQueryRelevance, priceUnlessUnrelated } from "../core/fallback.js";
import { parsePackSize, priceSpan, round2 } from "../core/money.js";
import type { Product, SearchResult } from "../core/types.js";
import { groupOffers } from "../stores/compare.js";
import { mapVtexProduct } from "../stores/vtex.js";

function expectPack(text: string, amount: number, unit: "kg" | "l" | "un") {
  const parsed = parsePackSize(text);
  assert.equal(parsed?.unit, unit, text);
  assert.ok(parsed != null && Math.abs(parsed.amount - amount) < 1e-6, `${text} → ${parsed?.amount}`);
}

function vtex(name: string, price: number, extra: Record<string, unknown> = {}) {
  return mapVtexProduct(
    {
      productId: name,
      productName: name,
      link: "https://example.test/p",
      categories: ["/Panadería/"],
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
        },
      ],
    },
    "changomas",
  );
}

function row(partial: Partial<Product> & Pick<Product, "name" | "price">): Product {
  return {
    store: partial.store || "dia",
    id: partial.id || `${partial.store || "dia"}-${partial.name}`,
    skuId: "1",
    url: "https://example.test/p",
    listPrice: partial.listPrice ?? partial.price,
    currency: "ARS",
    available: partial.available ?? true,
    stockReliable: true,
    priceReliable: partial.priceReliable ?? partial.available !== false,
    promos: [],
    ...partial,
  };
}

function results(query: string, products: Product[]): SearchResult[] {
  const byStore = new Map<string, Product[]>();
  for (const product of products) {
    const list = byStore.get(product.store) ?? [];
    list.push(product);
    byStore.set(product.store, list);
  }
  return [...byStore.entries()].map(([store, items]) => ({
    store,
    storeName: store,
    query,
    products: items,
  }));
}

describe("ronda 13", () => {
  it("210 g 4 u y x4 220 grs son el peso del paquete; N x tamaño y el volumen x N sí multiplican", () => {
    expectPack("Pan Lactal Para Panchos 210 G 4 U", 0.21, "kg");
    expectPack("Pan Lactal Para Hamburguesas 210 G 4 U", 0.21, "kg");
    expectPack("Obleas Opera clásicas x4 220 grs", 0.22, "kg");
    expectPack("Lomitos De Atún Check Al Natural 80 G 3 U", 0.08, "kg");
    expectPack("Lomitos De Atún Check En Aceite Y Agua 240 G 3u", 0.24, "kg");
    expectPack("6 x 210 g", 1.26, "kg");
    expectPack("Cerveza Quilmes Clásica Lata 473mlx6", 2.838, "l");
    expectPack("Cerveza Rubia 710ml X 4u", 2.84, "l");
    expectPack("Cerveza x6 473 ml", 2.838, "l");

    const pan = vtex("Pan Lactal Para Panchos 210 G 4 U", 1869, {
      "Gramaje factor de conversión": ["0.21"],
      "Gramaje de unidad de medida": ["KG"],
      "Gramaje descripción de medida": ["Kilos a 1Kg"],
    });
    assert.equal(pan?.unit?.amount, 0.21);
    assert.equal(pan?.unit?.unit, "kg");
    assert.equal(pan?.unit?.pricePerUnit, round2(1869 / 0.21));
    assert.notEqual(pan?.unit?.amount, 0.84);

    const hamburguesa = vtex("Pan Lactal Para Hamburguesas 210 G 4 U", 1869, {
      "Gramaje factor de conversión": ["0.21"],
      "Gramaje de unidad de medida": ["KG"],
    });
    assert.equal(hamburguesa?.unit?.amount, 0.21);
    assert.equal(hamburguesa?.unit?.pricePerUnit, round2(1869 / 0.21));

    const opera = vtex("Obleas Opera clásicas x4 220 grs", 2900, {
      "Gramaje factor de conversión": ["0.001"],
      "Gramaje de unidad de medida": ["GRM"],
      "Gramaje de unidad de consumo": ["220"],
    });
    assert.equal(opera?.unit?.amount, 0.22);
    assert.equal(opera?.unit?.unit, "kg");
    assert.equal(opera?.unit?.pricePerUnit, round2(2900 / 0.22));
    assert.notEqual(opera?.unit?.amount, 0.88);
  });

  it("80 g 3 u queda en 240 g solo si el gramaje lo confirma; 240 g 3 u no se triplica", () => {
    const chico = vtex("Lomitos De Atún Check Al Natural 80 G 3 U", 5999, {
      "Gramaje factor de conversión": ["0,24"],
      "Gramaje de unidad de medida": ["KG"],
    });
    assert.equal(chico?.unit?.amount, 0.24);
    assert.equal(chico?.unit?.specSource, "vtex:gramaje");
    assert.equal(chico?.unit?.pricePerUnit, round2(5999 / 0.24));

    const grande = vtex("Lomitos De Atún Check En Aceite Y Agua 240 G 3u", 6999, {
      "Gramaje factor de conversión": ["0,24"],
      "Gramaje de unidad de medida": ["KG"],
    });
    assert.equal(grande?.unit?.amount, 0.24);
    assert.notEqual(grande?.unit?.amount, 0.72);
  });

  it("una oferta sin stock no elige la unidad comparable", () => {
    const ean = "7790000002222";
    const groups = groupOffers(
      results("leche", [
        row({
          store: "dia",
          name: "Leche Casanto 1% 1 L",
          price: 1500,
          ean,
          unit: { amount: 1, unit: "l", pricePerUnit: 1500, label: "1 l" },
        }),
        row({
          store: "changomas",
          name: "Leche Casanto 1% 1 L",
          price: null,
          available: false,
          priceReliable: false,
          ean,
          unit: undefined,
        }),
        row({
          store: "jumbo",
          name: "Leche Casanto 1% 1 L",
          price: 1600,
          ean,
          unit: { amount: 1, unit: "l", pricePerUnit: 1600, label: "1 l" },
        }),
      ]),
    );
    const group = groups.find((item) => item.ean === ean);
    assert.equal(group?.comparableUnit, "l");
    assert.equal(group?.alerts.some((alert) => /unidad en común/i.test(alert)), false);
    assert.ok(group?.priceRange);
    assert.equal(group?.priceRange?.minPrice, 1500);
    assert.equal(group?.priceRange?.maxPrice, 1600);
  });

  it("galletita, sabor queso y arroz yamaní quedan relacionados; el rango no incluye lo que no lo está", () => {
    const cookies = applyQueryRelevance("galletitas", [
      row({ name: "Galletitas Dulces Oreo 118 g", price: 2000, categories: ["/Desayuno y Merienda/Galletitas/Galletitas dulces/"] }),
      row({ name: "Galletitas Dulces Melba 360 g", price: 3000, categories: ["/Desayuno y Merienda/Galletitas/Galletitas dulces/"] }),
      row({ name: "Galletitas Dulces Rumba 100 g", price: 1800, categories: ["/Desayuno y Merienda/Galletitas/Galletitas dulces/"] }),
      row({ name: "Galletitas Saladas Sabor Queso Traviata 96g", price: 1063, categories: ["/Desayuno y Merienda/Galletitas/Galletitas saladas/"] }),
      row({ name: "Galletita Rellena OPERA 220g", price: 2900, categories: ["/Desayuno y Merienda/Galletitas/Galletitas dulces/"] }),
      row({ name: "Chips Galletitas Snacks Sabor Queso 100 Grs", price: 4300, categories: ["/Almacén/Snacks/Snacks/"] }),
    ]);
    assert.equal(cookies.find((item) => /sabor queso traviata/i.test(item.name))?.unrelated, undefined);
    assert.equal(cookies.find((item) => /galletita rellena opera/i.test(item.name))?.unrelated, undefined);
    assert.equal(cookies.find((item) => /snacks/i.test(item.name))?.unrelated, true);

    const rice = applyQueryRelevance("arroz", [
      row({ name: "Arroz Gallo Oro 1 kg", price: 2000, categories: ["/Almacén/Pastas y arroces/Arroces/"] }),
      row({ name: "Arroz Integral Gallo 1 kg", price: 2500, categories: ["/Almacén/Pastas y arroces/Arroces/"] }),
      row({ name: "Arroz Largo Fino 1 kg", price: 1800, categories: ["/Almacén/Arroz y Legumbres/Arroz/"] }),
      row({ name: "Yamani Integral Molinos Ala 500 Grm", price: 3559, categories: ["/Almacén/Pastas y arroces/Arroces/"] }),
      row({ name: "Yamaní Primavera Dia 185 Gr.", price: 3650, categories: ["/Almacén/Pastas y arroces/Arroces/"] }),
      row({ name: "Harina de Arroz Integral Yamani 500 g", price: 2800, categories: ["/Almacén/Harinas/"] }),
    ]);
    assert.equal(rice.find((item) => /yamani integral molinos/i.test(item.name))?.unrelated, undefined);
    assert.equal(rice.find((item) => /primavera/i.test(item.name))?.unrelated, undefined);
    assert.equal(rice.find((item) => /harina/i.test(item.name))?.unrelated, true);

    const groups = groupOffers(results("galletitas", cookies));
    const snack = groups.find((group) => /snacks/i.test(group.name));
    assert.equal(snack?.priceRange, null);
    assert.equal(snack?.cheapest, undefined);
    const traviata = groups.find((group) => /traviata/i.test(group.name));
    assert.ok(traviata?.priceRange);
    const root = priceSpan(groups.flatMap((group) => group.offers.map((offer) => priceUnlessUnrelated(offer.product))));
    assert.equal(root?.maxPrice, 3000);
    assert.notEqual(root?.maxPrice, 4300);
  });

  it("nuggets y bocaditos de pollo en congelados siguen siendo pollo", () => {
    const ranked = applyQueryRelevance("pollo", [
      row({ name: "Pollo Entero Fresco X Kg", price: 4000, categories: ["/Frescos/Aves/Pollo/"] }),
      row({ name: "Pollo Fresco x Kg", price: 4200, categories: ["/Frescos/Aves/Pollo/"] }),
      row({ name: "Suprema de Pollo x Kg", price: 5000, categories: ["/Frescos/Aves/Pollo/"] }),
      row({
        name: "Nuggets Pollo Crocante Naahguets Grangy's 400 Gr.",
        price: 6250,
        categories: ["/Congelados/Comidas Preparadas y Rebozados/Nuggets, Patitas y Bocaditos/"],
      }),
      row({
        name: "Bocaditos de Pollo DIA 800 Gr.",
        price: 11290,
        categories: ["/Congelados/Comidas Preparadas y Rebozados/Nuggets, Patitas y Bocaditos/"],
      }),
      row({ name: "Sidra de Manzana 750 ml", price: 3000, categories: ["/Bebidas/Sidras/"] }),
    ]);
    assert.equal(ranked.find((item) => /naahguets/i.test(item.name))?.unrelated, undefined);
    assert.equal(ranked.find((item) => /bocaditos/i.test(item.name))?.unrelated, undefined);

    const fruit = applyQueryRelevance("manzana", [
      row({ name: "Manzana Roja x Kg", price: 2000, categories: ["/Frescos/Frutas/Manzana/"] }),
      row({ name: "Manzana Verde x Kg", price: 2200, categories: ["/Frescos/Frutas/Manzana/"] }),
      row({ name: "Sidra de Manzana 750 ml", price: 3000, categories: ["/Bebidas/Sidras/"] }),
    ]);
    assert.equal(fruit.find((item) => /sidra/i.test(item.name))?.unrelated, true);
  });

  it("un grupo de una oferta no es outlier si está en línea con los otros grupos del mismo tipo", () => {
    const oil = (name: string, price: number, store: string, outlier = false): Product =>
      row({
        store,
        name,
        price,
        outlier,
        categories: ["/Almacén/Aceites/Aceite de oliva/"],
        unit: { amount: 1, unit: "l", pricePerUnit: price, label: "1 l" },
      });
    const groups = groupOffers(
      results("aceite", [
        oil("Aceite Oliva Extra Virgen Clásico", 25800, "dia", true),
        oil("Aceite Oliva Extra Virgen 500 ml", 27000, "jumbo"),
        oil("Aceite Oliva Extra Virgen Lata", 30000, "disco"),
        oil("Aceite Oliva Extra Virgen Suave", 33700, "vea"),
      ]),
    );
    const alone = groups.find((group) => /clásico/i.test(group.name));
    assert.equal(alone?.offers[0]?.outlier, undefined);
    assert.equal(alone?.priceRange?.minPrice, 25800);
    assert.equal(alone?.priceRange?.maxPrice, 25800);
    const root = priceSpan(groups.flatMap((group) => group.offers.map((offer) => (offer.outlier ? null : priceUnlessUnrelated(offer.product)))));
    assert.equal(root?.minPrice, 25800);
    assert.equal(root?.maxPrice, 33700);
  });

  it("el gramaje de los saquitos de té se publica como viene en la ficha", () => {
    const anis = vtex("Te Hrb Manzanilla Anis La Virginia 25 Saq", 1800, {
      "Gramaje factor de conversión": ["0.025"],
      "Gramaje de unidad de medida": ["KG"],
    });
    const comun = vtex("Te Común La Virginia 25saq", 1600, {
      "Gramaje factor de conversión": ["0.05"],
      "Gramaje de unidad de medida": ["KG"],
    });
    assert.equal(anis?.unit?.amount, 0.025);
    assert.equal(anis?.unit?.unit, "kg");
    assert.equal(comun?.unit?.amount, 0.05);
    assert.equal(comun?.unit?.unit, "kg");
    assert.notEqual(anis?.unit?.amount, comun?.unit?.amount);
  });
});
