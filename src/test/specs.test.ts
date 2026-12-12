import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { enrichComparedProducts, resolveProductWithPeers, resolveSpecs, unitFromSpecs } from "../core/specs.js";
import { groupOffers } from "../stores/compare.js";
import type { Product, SearchResult } from "../core/types.js";

describe("ficha de contenido", () => {
  it("Elegante 4u toma 120 m de la ficha y los rollos del nombre", () => {
    const specs = resolveSpecs({
      store: "changomas",
      name: "Papel Higienico Elegante Blanco Hoja Simple 4u",
      brand: "Elegante",
      sheet: {
        "Gramaje factor de conversión": "120",
        "Gramaje de unidad de medida": "M",
      },
    });
    assert.equal(specs.meters?.value, 120);
    assert.equal(specs.meters?.confidence, "verified");
    assert.equal(specs.meters?.specSource, "changomas:Gramaje factor de conversión");
    assert.equal(specs.rolls?.value, 4);
    assert.equal(specs.rolls?.confidence, "inferred");
    assert.equal(specs.metersPerRoll?.value, 30);
    assert.equal(specs.metersPerRoll?.specSource, "derivado:changomas:Gramaje factor de conversión/changomas:nombre");
    const unit = unitFromSpecs(specs, 2669);
    assert.equal(unit?.amount, 120);
    assert.equal(unit?.unit, "m");
    assert.equal(unit?.rolls, 4);
    assert.equal(unit?.pricePerRoll, 667.25);
    assert.equal(unit?.pricePerUnit, 22.24);
  });

  it("no inventa 30 m cuando la ficha solo dice 4 unidades", () => {
    const specs = resolveSpecs({
      store: "dia",
      name: "Papel Higiénico Doble Hoja Fusion Higienol 4 Ud.",
      brand: "HIGIENOL",
      sheet: { UnidaddeMedida: "1 UD" },
    });
    assert.equal(specs.meters, undefined);
    assert.equal(specs.rolls?.value, 4);
    const unit = unitFromSpecs(specs, 4939);
    assert.equal(unit?.unit, "un");
    assert.equal(unit?.rolls, 4);
    assert.equal(unit?.pricePerRoll, 1234.75);
  });

  it("completa los metros del mismo EAN en otra cadena", () => {
    const subject: Product = {
      store: "dia",
      id: "1",
      skuId: "1",
      name: "Papel Higiénico Doble Hoja Fusion Higienol 4 Ud.",
      brand: "HIGIENOL",
      ean: "7790250015536",
      url: "https://dia.example/p",
      price: 4939,
      listPrice: 4939,
      currency: "ARS",
      available: true,
      stockReliable: true,
      promos: [],
      specSheet: { UnidaddeMedida: "1 UD" },
    };
    const peer: Product = {
      store: "coto",
      id: "2",
      skuId: "2",
      name: "Papel Higiénico HIGIENOL Plus Fusión Doble Hoja 30 M 4 Un",
      brand: "HIGIENOL",
      ean: "7790250015536",
      url: "https://coto.example/p",
      price: 4936.99,
      listPrice: 4936.99,
      currency: "ARS",
      available: true,
      stockReliable: true,
      promos: [],
      specSheet: {},
    };
    const resolved = resolveProductWithPeers(subject, [peer], []);
    assert.equal(resolved.specs?.meters?.value, 120);
    assert.equal(resolved.specs?.meters?.confidence, "inferred");
    assert.match(resolved.specs?.meters?.specSource || "", /coto:nombre/);
    assert.equal(resolved.unit?.amount, 120);
    assert.equal(resolved.unit?.rolls, 4);
    assert.equal(resolved.unit?.metersPerRoll, 30);
    assert.equal(resolved.unit?.pricePerRoll, 1234.75);
  });

  it("si los metros siguen desconocidos compara por rollo", () => {
    const offer = (store: string, unit: "m" | "un", amount: number, price: number, rolls: number): SearchResult => ({
      store,
      storeName: store,
      query: "papel",
      products: [
        {
          store,
          id: store,
          skuId: store,
          name: "Papel",
          ean: "7790250015536",
          url: "https://example.test/p",
          price,
          listPrice: price,
          currency: "ARS",
          available: true,
          stockReliable: true,
          priceReliable: true,
          promos: [],
          unit: {
            amount,
            unit,
            pricePerUnit: Math.round((price / amount) * 100) / 100,
            label: "",
            rolls,
            pricePerRoll: Math.round((price / rolls) * 100) / 100,
          },
        },
      ],
    });
    const results = [offer("dia", "un", 4, 4939, 4), offer("jumbo", "m", 120, 4900, 4), offer("vea", "m", 120, 4690, 4)];
    const groups = groupOffers(results);
    assert.equal(groups[0]?.comparableUnit, "un");
    assert.match(groups[0]?.alerts.join(" ") || "", /no es una comparación metro a metro/);
    assert.equal(groups[0]?.cheapest?.store, "vea");
    assert.equal(groups[0]?.cheapest?.unitPrice, 1172.5);
  });

  it("en el compare copia los metros del mismo EAN antes de agrupar", () => {
    const dia: Product = {
      store: "dia",
      id: "1",
      skuId: "1",
      name: "Papel Higiénico Doble Hoja Fusion Higienol 4 Ud.",
      brand: "HIGIENOL",
      ean: "7790250015536",
      url: "https://dia.example/p",
      price: 4939,
      listPrice: 4939,
      currency: "ARS",
      available: true,
      stockReliable: true,
      priceReliable: true,
      promos: [],
      specSheet: {},
    };
    const coto: Product = {
      store: "coto",
      id: "2",
      skuId: "2",
      name: "Papel Higiénico HIGIENOL Plus Fusión Doble Hoja 30 M 4 Un",
      brand: "HIGIENOL",
      ean: "7790250015536",
      url: "https://coto.example/p",
      price: 4936.99,
      listPrice: 4936.99,
      currency: "ARS",
      available: true,
      stockReliable: true,
      priceReliable: true,
      promos: [],
      specSheet: {},
    };
    const results: SearchResult[] = [
      { store: "dia", storeName: "Día", query: "papel", products: [dia] },
      { store: "coto", storeName: "Coto", query: "papel", products: [coto] },
    ];
    enrichComparedProducts(results);
    const groups = groupOffers(results);
    assert.equal(results[0]?.products[0]?.unit?.amount, 120);
    assert.equal(results[0]?.products[0]?.unit?.unit, "m");
    assert.equal(groups[0]?.comparableUnit, "m");
    assert.equal(groups[0]?.alerts.some((alert) => /metro a metro/.test(alert)), false);
  });
});
