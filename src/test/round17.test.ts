import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkCompare } from "../invariants/check.js";
import { round2 } from "../core/money.js";
import type { Product, SearchResult } from "../core/types.js";
import { groupOffers, type CompareGroup, type CompareOffer } from "../stores/compare.js";

function priced(partial: Partial<Product> & Pick<Product, "name" | "price">): Product {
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

function result(store: string, products: Product[]): SearchResult {
  return { store, storeName: store, query: "cerveza", products };
}

function liters(store: string, name: string, price: number, amount: number, ean: string): SearchResult {
  return result(store, [
    priced({
      store,
      name,
      ean,
      price,
      unit: {
        amount,
        unit: "l",
        pricePerUnit: round2(price / amount),
        label: "",
        specSource: `${store}:nombre`,
      },
    }),
  ]);
}

function kilos(store: string, name: string, price: number, amount: number, ean: string): SearchResult {
  return result(store, [
    priced({
      store,
      name,
      ean,
      price,
      unit: {
        amount,
        unit: "kg",
        pricePerUnit: round2(price / amount),
        label: "",
        specSource: `${store}:nombre`,
      },
    }),
  ]);
}

function countOffer(store: string, name: string, price: number, count: number, ean: string): SearchResult {
  return result(store, [
    priced({
      store,
      name,
      ean,
      price,
      unit: { amount: count, unit: "un", pricePerUnit: round2(price / count), label: "", specSource: `${store}:nombre` },
    }),
  ]);
}

describe("ronda 17", () => {
  it("el rango del six-pack no incluye la lata de otro tamaño aunque el $/l se parezca", () => {
    const ean = "7790000000473";
    const pack = "Cerveza Stella Artois Pack Latas 473 CC 6 Unidades";
    const groups = groupOffers([
      liters("coto", pack, 24690, 2.838, ean),
      liters("jumbo", pack, 25100, 2.838, ean),
      liters("vea", pack, 25750, 2.838, ean),
      liters("disco", pack, 24900, 2.838, ean),
      liters("dia", "Cerveza Vintage Stella Artois 473 Ml.", 2705, 0.473, ean),
    ]);
    const group = groups.find((item) => item.ean === ean);
    const dia = group?.offers.find((offer) => offer.store === "dia");
    assert.equal(dia?.product.unit?.amount, 0.473);
    assert.equal(dia?.product.unit?.unit, "l");
    assert.equal(dia?.product.price, 2705);
    assert.equal(group?.priceRange?.minPrice, 24690);
    assert.equal(group?.priceRange?.maxPrice, 25750);
    assert.notEqual(group?.cheapest?.price, 2705);
    assert.notEqual(group?.cheapest?.store, "dia");
    const codes = checkCompare("cerveza", groups, group?.priceRange ?? null).map((item) => item.code);
    assert.equal(codes.includes("outlier-sets-range"), false);
  });

  it("una oferta marcada outlier no puede fijar el mínimo ni el máximo del grupo", () => {
    const outlier: CompareOffer = {
      store: "dia",
      storeName: "Día",
      outlier: true,
      product: priced({
        store: "dia",
        name: "Yerba 1 kg",
        price: 1000,
        unit: { amount: 1, unit: "kg", pricePerUnit: 1000, label: "" },
      }),
    };
    const mid: CompareOffer = {
      store: "jumbo",
      storeName: "Jumbo",
      product: priced({
        store: "jumbo",
        name: "Yerba 1 kg",
        price: 5000,
        unit: { amount: 1, unit: "kg", pricePerUnit: 5000, label: "" },
      }),
    };
    const high: CompareOffer = {
      store: "vea",
      storeName: "Vea",
      product: priced({
        store: "vea",
        name: "Yerba 1 kg",
        price: 5200,
        unit: { amount: 1, unit: "kg", pricePerUnit: 5200, label: "" },
      }),
    };
    const group: CompareGroup = {
      ean: "7790000001001",
      name: "Yerba 1 kg",
      offers: [outlier, mid, high],
      comparableUnit: "kg",
      alerts: [],
      priceRange: { minPrice: 1000, maxPrice: 5200 },
    };
    const codes = checkCompare("yerba", [group], group.priceRange ?? null).map((item) => item.code);
    assert.ok(codes.includes("outlier-sets-range"));
  });

  it("un conteo suelto no es un peso: la mayoría completa el tamaño y la lata explícita queda", () => {
    const sausages = "7790000000230";
    const sausageName = "Salchichas Vienissima 230 g";
    const bareSausage = "Salchichas Vienissima flow pack 6 uni";
    const sausageGroups = groupOffers([
      kilos("jumbo", sausageName, 3600, 0.23, sausages),
      kilos("disco", sausageName, 3700, 0.23, sausages),
      kilos("vea", sausageName, 3650, 0.23, sausages),
      kilos("dia", sausageName, 3550, 0.23, sausages),
      kilos("coto", sausageName, 3580, 0.23, sausages),
      kilos("changomas", sausageName, 3620, 0.23, sausages),
      countOffer("carrefour", bareSausage, 3500, 6, sausages),
    ]);
    const carrefour = sausageGroups.find((group) => group.ean === sausages)?.offers.find((offer) => offer.store === "carrefour");
    assert.equal(carrefour?.product.unit?.amount, 0.23);
    assert.equal(carrefour?.product.unit?.unit, "kg");
    assert.equal(carrefour?.product.unit?.pricePerUnit, round2(3500 / 0.23));
    assert.equal(carrefour?.product.unit?.specSource, "ean:consenso");
    assert.equal(carrefour?.product.price, 3500);
    assert.match(carrefour?.product.name || "", /6 uni/);

    const beer = "7790000000473";
    const pack = "Cerveza Stella Artois Pack Latas 473 CC 6 Unidades";
    const beerGroups = groupOffers([
      liters("coto", pack, 24690, 2.838, beer),
      liters("carrefour", pack, 25000, 2.838, beer),
      countOffer("vea", "Cerveza Rubia X 6 Un", 24900, 6, beer),
      countOffer("jumbo", "Cerveza Rubia X 6 Un", 25200, 6, beer),
      countOffer("disco", "Cerveza Rubia X 6 Un", 25500, 6, beer),
      liters("dia", "Cerveza Vintage Stella Artois 473 Ml.", 2705, 0.473, beer),
    ]);
    const beerGroup = beerGroups.find((group) => group.ean === beer);
    for (const store of ["vea", "jumbo", "disco"]) {
      const offer = beerGroup?.offers.find((item) => item.store === store);
      assert.equal(offer?.product.unit?.amount, 2.838, store);
      assert.equal(offer?.product.unit?.unit, "l", store);
      assert.equal(offer?.product.unit?.specSource, "ean:consenso", store);
      assert.match(offer?.product.name || "", /6 Un/);
    }
    const dia = beerGroup?.offers.find((offer) => offer.store === "dia");
    assert.equal(dia?.product.unit?.amount, 0.473);
    assert.equal(dia?.product.unit?.unit, "l");
    assert.notEqual(dia?.product.unit?.specSource, "ean:consenso");
    const six = beerGroup?.offers.find((offer) => offer.store === "coto");
    assert.ok(Math.abs((six?.product.unit?.amount || 0) - 2.838) < 1e-6);

    const kesitas = "7790000000288";
    const kesitasGroups = groupOffers([
      kilos("coto", "Kesitas 288 g", 1800, 0.288, kesitas),
      kilos("carrefour", "Kesitas 288 g", 1850, 0.288, kesitas),
      kilos("dia", "Kesitas 288 g", 1900, 0.288, kesitas),
      kilos("changomas", "Kesitas 288 g", 1820, 0.288, kesitas),
      countOffer("vea", "Kesitas X 3 Un", 1750, 3, kesitas),
      countOffer("jumbo", "Kesitas X 3 Un", 1780, 3, kesitas),
      countOffer("disco", "Kesitas X 3 Un", 1760, 3, kesitas),
    ]);
    for (const store of ["vea", "jumbo", "disco"]) {
      const offer = kesitasGroups.find((group) => group.ean === kesitas)?.offers.find((item) => item.store === store);
      assert.equal(offer?.product.unit?.amount, 0.288, store);
      assert.equal(offer?.product.unit?.unit, "kg", store);
      assert.equal(offer?.product.unit?.specSource, "ean:consenso", store);
    }

    const tea = "7790000000025";
    const teaGroups = groupOffers([
      kilos("jumbo", "Té de Tilo 50 g", 900, 0.05, tea),
      kilos("disco", "Té de Tilo 50 g", 920, 0.05, tea),
      kilos("vea", "Té de Tilo 50 g", 910, 0.05, tea),
      countOffer("carrefour", "Té de Tilo x 25 uni", 880, 25, tea),
    ]);
    const tilo = teaGroups.find((group) => group.ean === tea)?.offers.find((offer) => offer.store === "carrefour");
    assert.equal(tilo?.product.unit?.amount, 0.05);
    assert.equal(tilo?.product.unit?.unit, "kg");
    assert.equal(tilo?.product.unit?.specSource, "ean:consenso");
    assert.equal(tilo?.product.unit?.pricePerUnit, round2(880 / 0.05));
    assert.match(tilo?.product.name || "", /25 uni/);
  });
});
