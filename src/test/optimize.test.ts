import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { optimizeBasket } from "../core/optimize.js";
import { round2 } from "../core/money.js";
import { parsePaymentPromos } from "../core/payment-quotes.js";
import type { NameSize, Product, SearchResult } from "../core/types.js";

function size(amount: number, unit: NameSize["unit"]): NameSize {
  return { amount, unit, source: "name" };
}

function product(partial: Partial<Product> & Pick<Product, "store" | "name" | "price">): Product {
  const price = partial.price;
  const named = partial.sizeFromName;
  return {
    id: partial.name,
    skuId: partial.name,
    url: "https://example.test/p",
    listPrice: price,
    currency: "ARS",
    available: true,
    stockReliable: true,
    promos: [],
    ...partial,
    ...(named && price != null
      ? { derivedUnitPrice: { pricePerUnit: round2(price / named.amount), unit: named.unit, source: "derived" as const } }
      : {}),
  };
}

function result(store: string, products: Product[]): SearchResult {
  return { store, storeName: store, query: "q", products };
}

describe("plan de la lista", () => {
  it("mantiene el tamaño pedido, descarta el lavarropas y deja el otro envase como alternativa", () => {
    const rules = parsePaymentPromos([
      {
        id: "half",
        paymentMethod: "modo",
        chains: ["carrefour"],
        kind: "percent",
        amount: 50,
        application: "at_register",
      },
    ]);
    const report = optimizeBasket(
      [
        {
          query: "arroz largo fino 1 kg",
          quantity: 1,
          results: [
            result("dia", [
              product({ store: "dia", name: "Lavarropas carga frontal 6.5 kg", price: 100, sizeFromName: size(6.5, "kg") }),
              product({ store: "dia", name: "Arroz largo fino Gallo 1 kg", brand: "Gallo", price: 2000, sizeFromName: size(1, "kg") }),
            ]),
            result("carrefour", [
              product({ store: "carrefour", name: "Arroz largo fino Gallo 1 kg", brand: "Gallo", price: 2200, sizeFromName: size(1, "kg") }),
            ]),
          ],
        },
        {
          query: "Skip concentrado 500 ml",
          quantity: 1,
          results: [
            result("dia", [
              product({ store: "dia", name: "Jabón líquido Skip concentrado 500 ml", brand: "Skip", price: 9000, sizeFromName: size(0.5, "l") }),
            ]),
            result("carrefour", [
              product({
                store: "carrefour",
                name: "Jabón líquido Skip concentrado 1 l",
                brand: "Skip",
                price: 8000,
                sizeFromName: size(1, "l"),
              }),
            ]),
          ],
        },
      ],
      rules,
      new Date("2026-12-16T15:00:00.000Z"),
    );
    const carrefour = report.plans.find((plan) => plan.id === "single:carrefour");
    const dia = report.plans.find((plan) => plan.id === "single:dia");
    const split = report.plans.find((plan) => plan.id === "split");
    assert.equal(dia?.lines.find((line) => line.query.startsWith("arroz"))?.product.name.includes("Lavarropas"), false);
    const carrefourSkip = carrefour?.lines.find((line) => line.query.startsWith("Skip"));
    assert.equal(carrefourSkip?.matchType, "same_product_different_size");
    assert.equal(carrefourSkip?.product.name.includes("1 l"), true);
    assert.equal(carrefour?.shelfTotal, 10200);
    assert.equal(carrefour?.bestNetTotal, 5100);
    const diaSkip = dia?.lines.find((line) => line.query.startsWith("Skip"));
    assert.equal(diaSkip?.matchType, "query_tokens");
    assert.equal(diaSkip?.product.name.includes("500 ml"), true);
    assert.equal(diaSkip?.alternatives?.[0]?.store, "carrefour");
    assert.equal(diaSkip?.alternatives?.[0]?.savingPerUnit, 10000);
    assert.equal(dia?.shelfTotal, 11000);
    assert.equal(dia?.bestNetTotal, 11000);
    assert.equal(split?.lines.every((line) => line.store === "dia"), true);
    assert.equal(split?.shelfTotal, 11000);
    assert.equal(report.plans.find((plan) => plan.recommended)?.id, "single:dia");
  });

  it("el mínimo no suma tickets de cadenas distintas", () => {
    const rules = parsePaymentPromos([
      {
        id: "ten",
        paymentMethod: "visa",
        kind: "percent",
        amount: 10,
        minPurchase: 10000,
        application: "at_register",
      },
    ]);
    const report = optimizeBasket(
      [
        {
          query: "arroz largo fino",
          quantity: 1,
          results: [
            result("dia", [product({ store: "dia", name: "Arroz largo fino 1 kg", price: 6000, sizeFromName: size(1, "kg") })]),
            result("vea", [product({ store: "vea", name: "Arroz largo fino 1 kg", price: 7000, sizeFromName: size(1, "kg") })]),
          ],
        },
        {
          query: "cafe molido",
          quantity: 1,
          results: [
            result("dia", [product({ store: "dia", name: "Cafe molido 500 g", price: 6000, sizeFromName: size(0.5, "kg") })]),
            result("vea", [product({ store: "vea", name: "Cafe molido 500 g", price: 5000, sizeFromName: size(0.5, "kg") })]),
          ],
        },
      ],
      rules,
      new Date("2026-12-16T15:00:00.000Z"),
    );
    const dia = report.plans.find((plan) => plan.id === "single:dia");
    const split = report.plans.find((plan) => plan.id === "split");
    assert.equal(dia?.shelfTotal, 12000);
    assert.equal(dia?.bestNetTotal, 10800);
    assert.equal(split?.shelfTotal, 11000);
    assert.equal(split?.bestNetTotal, 11000);
    assert.equal(split?.payment.quotes[0]?.skippedReason, "below_min_purchase");
    assert.equal(report.plans.find((plan) => plan.recommended)?.id, "single:dia");
  });

  it("crema encuentra cremoso", () => {
    const report = optimizeBasket(
      [
        {
          query: "Cif crema 500 ml",
          quantity: 1,
          results: [
            result("coto", [
              product({
                store: "coto",
                name: "Limpiador Cremoso Multiuso Original Cif 500 Ml",
                brand: "CIF",
                price: 4902,
                sizeFromName: size(0.5, "l"),
              }),
            ]),
          ],
        },
      ],
      [],
      new Date("2026-12-16T15:00:00.000Z"),
    );
    assert.equal(report.plans[0]?.lines[0]?.product.name.includes("Cremoso"), true);
    const lettuce = optimizeBasket(
      [
        {
          query: "leche",
          quantity: 1,
          results: [result("dia", [product({ store: "dia", name: "Lechuga criolla 1 kg", price: 2000, sizeFromName: size(1, "kg") })])],
        },
      ],
      [],
      new Date("2026-12-16T15:00:00.000Z"),
    );
    assert.equal(lettuce.plans.length, 0);
  });

  it("elige el 500 ml y publica el 800 ml solo como ahorro por litro", () => {
    const report = optimizeBasket(
      [
        {
          query: "Skip concentrado 500 ml",
          quantity: 2,
          results: [
            result("coto", [
              product({ store: "coto", name: "Jabón líquido Skip concentrado 500 ml", price: 9000, sizeFromName: size(0.5, "l") }),
              product({ store: "coto", name: "Jabón líquido Skip concentrado 800 ml", price: 11286.99, sizeFromName: size(0.8, "l") }),
              product({ store: "coto", name: "Jabón líquido Skip concentrado 1.5 l", price: 30000, sizeFromName: size(1.5, "l") }),
            ]),
          ],
        },
      ],
      [],
      new Date("2026-12-16T15:00:00.000Z"),
    );
    const line = report.plans[0]?.lines[0];
    assert.equal(line?.product.name.includes("500 ml"), true);
    assert.equal(line?.matchType, "query_tokens");
    assert.equal(line?.shelfTotal, 18000);
    assert.equal(line?.alternatives?.length, 1);
    assert.equal(line?.alternatives?.[0]?.product.name.includes("800 ml"), true);
    assert.equal(line?.alternatives?.[0]?.savingPerUnit, 3891.26);
    assert.equal(line?.alternatives?.[0]?.shelfTotal, 22573.98);
    assert.equal(report.plans[0]?.shelfTotal, 18000);
  });

  it("si no está el tamaño pedido, elige el más cercano y no el más barato por unidad", () => {
    const report = optimizeBasket(
      [
        {
          query: "Skip concentrado 500 ml",
          quantity: 1,
          results: [
            result("coto", [
              product({ store: "coto", name: "Jabón líquido Skip concentrado 800 ml", price: 12000, sizeFromName: size(0.8, "l") }),
              product({ store: "coto", name: "Jabón líquido Skip concentrado 3 l", price: 15000, sizeFromName: size(3, "l") }),
            ]),
          ],
        },
      ],
      [],
      new Date("2026-12-16T15:00:00.000Z"),
    );
    const line = report.plans[0]?.lines[0];
    assert.equal(line?.matchType, "same_product_different_size");
    assert.equal(line?.product.name.includes("800 ml"), true);
    assert.equal(line?.alternatives?.[0]?.product.name.includes("3 l"), true);
    assert.ok((line?.alternatives?.[0]?.savingPerUnit ?? 0) > 0);
  });
});
