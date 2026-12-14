import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { matchEquivalents } from "../core/equivalents.js";
import { round2 } from "../core/money.js";
import type { NameSize, Product, SearchResult } from "../core/types.js";
import { groupByEan } from "../stores/compare.js";

function size(amount: number, unit: NameSize["unit"]): NameSize {
  return { amount, unit, source: "name" };
}

function product(partial: Partial<Product> & Pick<Product, "store" | "name" | "price">): Product {
  const price = partial.price;
  const named = partial.sizeFromName;
  return {
    id: partial.id || partial.name,
    skuId: partial.skuId || partial.name,
    url: "https://example.test/p",
    listPrice: price,
    currency: "ARS",
    available: partial.available ?? true,
    stockReliable: true,
    promos: [],
    ...partial,
    ...(named && price != null
      ? { derivedUnitPrice: { pricePerUnit: round2(price / named.amount), unit: named.unit, source: "derived" as const } }
      : {}),
  };
}

function search(store: string, products: Product[]): SearchResult {
  return { store, storeName: store, query: "q", products };
}

describe("equivalentes por marca y tamaño", () => {
  it("junta dos tamaños de Skip y no los trata como EAN", () => {
    const small = product({
      store: "carrefour",
      name: "Jabón Líquido Skip Concentrado 500 ml",
      brand: "Skip",
      ean: "7790000000001",
      price: 8000,
      sizeFromName: size(0.5, "l"),
    });
    const big = product({
      store: "dia",
      name: "Jabon liquido Skip concentrado 1 l",
      brand: "Skip",
      ean: "7790000000002",
      price: 10000,
      sizeFromName: size(1, "l"),
    });
    const groups = matchEquivalents([search("carrefour", [small]), search("dia", [big])]);
    assert.equal(groups.length, 1);
    assert.equal(groups[0].matchType, "same_product_different_size");
    assert.equal(groups[0].confidence, 0.7);
    assert.equal(groups[0].unit, "l");
    assert.deepEqual(groups[0].unitPriceRange, { minPrice: 10000, maxPrice: 16000, unit: "l", source: "derived" });
    const eanGroups = groupByEan([search("carrefour", [small]), search("dia", [big])]);
    assert.equal(eanGroups.length, 2);
  });

  it("el mismo tamaño queda en normalized_name y el mismo EAN no se duplica", () => {
    const left = product({
      store: "jumbo",
      name: "Arroz largo fino Lucchetti 1 kg",
      brand: "Lucchetti",
      ean: "779",
      price: 2000,
      sizeFromName: size(1, "kg"),
    });
    const right = product({
      store: "vea",
      name: "Arroz largo fino Lucchetti bolsa 1 kg",
      brand: "Lucchetti",
      ean: "779",
      price: 2100,
      sizeFromName: size(1, "kg"),
    });
    const other = product({
      store: "dia",
      name: "Arroz largo fino Lucchetti 1 kg",
      brand: "Lucchetti",
      ean: "780",
      price: 1900,
      sizeFromName: size(1, "kg"),
    });
    const sameEan = matchEquivalents([search("jumbo", [left]), search("vea", [right])]);
    assert.equal(sameEan.length, 0);
    const mixed = matchEquivalents([search("jumbo", [left]), search("dia", [other])]);
    assert.equal(mixed[0]?.matchType, "normalized_name");
    assert.equal(mixed[0]?.confidence, 0.9);
  });

  it("no junta otra marca ni un lavarropas", () => {
    const skip = product({
      store: "dia",
      name: "Jabón Líquido Skip Concentrado 500 ml",
      brand: "Skip",
      price: 8000,
      sizeFromName: size(0.5, "l"),
    });
    const ariel = product({
      store: "vea",
      name: "Jabón Líquido Ariel Concentrado 500 ml",
      brand: "Ariel",
      price: 7000,
      sizeFromName: size(0.5, "l"),
    });
    const washer = product({
      store: "changomas",
      name: "Lavarropas 6.5 kg",
      brand: "Drean",
      price: 500000,
      sizeFromName: size(6.5, "kg"),
    });
    const rice = product({
      store: "dia",
      name: "Arroz largo fino 1 kg",
      brand: "Gallo",
      price: 1800,
      sizeFromName: size(1, "kg"),
    });
    assert.equal(matchEquivalents([search("dia", [skip, rice]), search("vea", [ariel]), search("changomas", [washer])]).length, 0);
  });
});
