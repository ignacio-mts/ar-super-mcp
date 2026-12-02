import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  formatArs,
  normalizePostal,
  normalizeShelfPrices,
  parseMoney,
  parsePackSize,
  unitPriceFromFactor,
  unitPriceFromGramaje,
  unitPriceFromPack,
} from "../core/money.js";

describe("precios y unidades", () => {
  it("normaliza el precio de lista inflado de Cencosud", () => {
    assert.deepEqual(normalizeShelfPrices(3031, 303100), { price: 3031, listPrice: 3031 });
    assert.deepEqual(normalizeShelfPrices(2660, 266000), { price: 2660, listPrice: 2660 });
    assert.deepEqual(normalizeShelfPrices(2200, 2200), { price: 2200, listPrice: 2200 });
    assert.deepEqual(normalizeShelfPrices(2000, 300000), { price: 2000, listPrice: 3000 });
  });

  it("lee el contenido del nombre", () => {
    assert.deepEqual(parsePackSize("Yerba Mate Suave PLAYADITO 500 Gr"), { amount: 0.5, unit: "kg" });
    assert.deepEqual(parsePackSize("Leche Larga Vida 1l"), { amount: 1, unit: "l" });
    assert.deepEqual(parsePackSize("Agua 2,25 lts"), { amount: 2.25, unit: "l" });
    assert.deepEqual(parsePackSize("Gaseosa 6 x 500 ml"), { amount: 3, unit: "l" });
    assert.equal(parsePackSize("Yerba sin gramaje"), null);
    assert.deepEqual(parsePackSize("Jugo 200 cc"), { amount: 0.2, unit: "l" });
    assert.deepEqual(parsePackSize("Papel higiénico Higienol Fresh 30 mts"), { amount: 30, unit: "m" });
    assert.deepEqual(parsePackSize("Papel higiénico hoja simple Higienol Fresh x18 30 mts"), { amount: 540, unit: "m" });
    assert.deepEqual(parsePackSize("Papel higiénico Higienol Fresh hoja simple 30 mts 4 uni"), { amount: 120, unit: "m" });
    assert.deepEqual(parsePackSize("Papel higiénico 4 x 80 metros"), { amount: 320, unit: "m" });
    assert.deepEqual(parsePackSize("Papel higiénico 12 rollos"), { amount: 12, unit: "un" });
  });

  it("calcula precio por kilo", () => {
    const unit = unitPriceFromPack("Yerba 500 gr", 2800);
    assert.equal(unit?.unit, "kg");
    assert.equal(unit?.pricePerUnit, 5600);
    const gramaje = unitPriceFromFactor("0,3", "KG", 4999);
    assert.equal(gramaje?.amount, 0.3);
    assert.equal(gramaje?.pricePerUnit, 16663.33);
    const chango = unitPriceFromGramaje({ factor: "0,3", consumo: "1", unit: "KG" }, 4999);
    assert.equal(chango?.amount, 0.3);
    const carrefour = unitPriceFromGramaje({ factor: "0.001", consumo: "273", unit: "GRM" }, 2300);
    assert.equal(carrefour?.amount, 0.273);
    assert.equal(carrefour?.pricePerUnit, 8424.91);
    const paper = unitPriceFromPack("Papel higiénico x18 30 mts", 10300);
    assert.equal(paper?.unit, "m");
    assert.equal(paper?.amount, 540);
    assert.equal(paper?.pricePerUnit, 19.07);
  });

  it("lee importes de Coto con punto decimal o miles", () => {
    assert.equal(parseMoney("$6500.00"), 6500);
    assert.equal(parseMoney("Precio Contado: $13000"), 13000);
    assert.equal(parseMoney("$1.999,50"), 1999.5);
    assert.equal(parseMoney("$2.200"), 2200);
  });

  it("formatea pesos y normaliza el CP", () => {
    const previous = process.env.AR_SUPER_POSTAL_CODE;
    delete process.env.AR_SUPER_POSTAL_CODE;
    try {
      assert.equal(formatArs(2200), "$2.200");
      assert.equal(formatArs(1999.5), "$1.999,50");
      assert.equal(normalizePostal("C1425CBA"), "1425");
      assert.equal(normalizePostal(undefined), "1425");
    } finally {
      if (previous === undefined) delete process.env.AR_SUPER_POSTAL_CODE;
      else process.env.AR_SUPER_POSTAL_CODE = previous;
    }
  });
});
