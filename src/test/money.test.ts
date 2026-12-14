import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatArs, normalizePostal, parseMoney, priceSpan, round2 } from "../core/money.js";
import { parseNameSize } from "../core/name-size.js";

describe("precios", () => {
  it("formatea pesos y lee importes del sitio", () => {
    assert.equal(formatArs(2590), "$2.590");
    assert.equal(formatArs(2590.5), "$2.590,50");
    assert.equal(parseMoney("$1.234,50"), 1234.5);
    assert.equal(parseMoney(3031), 3031);
    assert.equal(round2(1.005), 1);
  });

  it("normaliza el código postal y el rango de góndola", () => {
    assert.equal(normalizePostal("CP 1425"), "1425");
    assert.equal(normalizePostal(""), "1425");
    assert.deepEqual(priceSpan([null, 10, 4, 0]), { minPrice: 4, maxPrice: 10 });
    assert.equal(priceSpan([null, 0]), null);
  });
});

describe("tamaño del nombre", () => {
  it("lee un peso, un volumen o un largo y no multiplica el pack", () => {
    assert.deepEqual(parseNameSize("Yerba Mate Suave PLAYADITO 500 Gr"), { amount: 0.5, unit: "kg", source: "name" });
    assert.deepEqual(parseNameSize("Leche Larga Vida 1l"), { amount: 1, unit: "l", source: "name" });
    assert.deepEqual(parseNameSize("Agua 2,25 lts"), { amount: 2.25, unit: "l", source: "name" });
    assert.deepEqual(parseNameSize("Gaseosa 6 x 500 ml"), { amount: 0.5, unit: "l", count: 6, source: "name" });
    assert.deepEqual(parseNameSize("Jugo 200 cc"), { amount: 0.2, unit: "l", source: "name" });
    assert.deepEqual(parseNameSize("Papel higiénico Higienol Fresh 30 mts"), { amount: 30, unit: "m", source: "name" });
    assert.equal(parseNameSize("Yerba sin gramaje"), undefined);
  });

  it("un conteo pelado es unidad, no un peso", () => {
    assert.deepEqual(parseNameSize("Salchichas Vienissima flow pack 6 uni"), { amount: 6, unit: "un", source: "name" });
    assert.deepEqual(parseNameSize("Cerveza Rubia X 6 Un"), { amount: 6, unit: "un", source: "name" });
    assert.deepEqual(parseNameSize("Kesitas X 3 Un"), { amount: 3, unit: "un", source: "name" });
    assert.deepEqual(parseNameSize("Té de Tilo x 25 uni"), { amount: 25, unit: "un", source: "name" });
  });

  it("un volumen explícito se queda en el envase y el conteo va aparte", () => {
    const pack = parseNameSize("Cerveza Stella Artois Pack Latas 473 CC 6 Unidades");
    assert.equal(pack?.amount, 0.473);
    assert.equal(pack?.unit, "l");
    assert.equal(pack?.count, 6);
    assert.equal(pack?.source, "name");
    const can = parseNameSize("Cerveza Vintage Stella Artois 473 Ml.");
    assert.equal(can?.amount, 0.473);
    assert.equal(can?.unit, "l");
    assert.equal(can?.count, undefined);
    assert.equal(parseNameSize("Café molido clásico La Virginia bolsa x 250 g.")?.count, undefined);
    assert.equal(parseNameSize("Café molido clásico La Virginia bolsa x 250 g.")?.amount, 0.25);
    assert.equal(parseNameSize("Shampoo Esencia Hidratacion Profunda X 700 Ml Plusbelle")?.count, undefined);
    assert.equal(parseNameSize("Shampoo Esencia Hidratacion Profunda X 700 Ml Plusbelle")?.amount, 0.7);
  });

  it("lee Ud. como conteo y no como peso", () => {
    assert.deepEqual(parseNameSize("Huevo Blanco Grande 6 Ud."), { amount: 6, unit: "un", source: "name" });
    assert.deepEqual(parseNameSize("Huevo Blanco Grande 12 Ud."), { amount: 12, unit: "un", source: "name" });
    assert.deepEqual(parseNameSize("Huevos Blancos 30u"), { amount: 30, unit: "un", source: "name" });
  });
});
