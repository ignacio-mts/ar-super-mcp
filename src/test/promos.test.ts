import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { bestEffectivePrice, promoFromVtexTeaser, promosFromCoto, promosFromVtexProduct } from "../core/promos.js";

describe("promos", () => {
  it("lee el teaser de VTEX con campos de .NET", () => {
    const promo = promoFromVtexTeaser({
      "<Name>k__BackingField": "Tarjeta Carrefour 15%",
      "<Conditions>k__BackingField": {
        "<MinimumQuantity>k__BackingField": 0,
        "<Parameters>k__BackingField": [{ "<Name>k__BackingField": "RestrictionsBins", "<Value>k__BackingField": "507858" }],
      },
      "<Effects>k__BackingField": {
        "<Parameters>k__BackingField": [{ "<Name>k__BackingField": "PercentualDiscount", "<Value>k__BackingField": "15" }],
      },
    });
    assert.ok(promo);
    assert.equal(promo?.kind, "payment");
    assert.equal(promo?.percentOff, 15);
    assert.match(promo?.description || "", /no en el precio de góndola/);
  });

  it("lee un 2x1 de Coto", () => {
    const promos = promosFromCoto({
      discounts: [
        {
          comments: "No acumulable con otras promos",
          takingText: "Llevando 2",
          discountText: "2x1",
          discountPrice: "$6500.00",
          regularPriceText: "Precio Contado: $13000",
        },
      ],
      discounts_payment_methods: [
        {
          precioCuota: "$6500",
          cantidadCuotas: "1",
          imagenDescuento: "/content/images/cdigi/ofertas/pagando-con-todas-tarjetas.png",
        },
      ],
    });
    assert.equal(promos[0]?.label, "Llevando 2 · 2x1");
    assert.equal(promos[0]?.kind, "quantity");
    assert.equal(promos[0]?.promoPrice, 6500);
    assert.equal(promos[0]?.regularPrice, 13000);
    assert.equal(promos[1]?.kind, "payment");
    assert.equal(promos[1]?.affectsPrice, false);
    assert.match(promos[1]?.label || "", /tarjetas/);
  });

  it("calcula el 10% de Coto desde la etiqueta cuando el discountPrice no cierra", () => {
    const promos = promosFromCoto(
      {
        discounts: [
          {
            takingText: "Llevando 2",
            discountText: "10%Dto",
            discountPrice: "$1899.04",
            regularPriceText: "Precio Contado: $2225",
          },
        ],
      },
      2225,
    );
    assert.equal(promos[0]?.promoPrice, 2002.5);
    assert.equal(promos[0]?.percentOff, 10);
    assert.equal(promos[0]?.regularPrice, 2225);
    assert.equal(promos[0]?.affectsPrice, true);
    assert.equal(bestEffectivePrice(2225, promos), 2002.5);
  });

  it("no suma 2x1 y 2da al 70% del mismo SKU", () => {
    const offer = {
      Price: 2649,
      ListPrice: 2649,
      Teasers: [
        {
          "<Name>k__BackingField": "Tarjeta Carrefour 15%",
          "<Conditions>k__BackingField": {
            "<MinimumQuantity>k__BackingField": 0,
            "<Parameters>k__BackingField": [{ "<Name>k__BackingField": "RestrictionsBins", "<Value>k__BackingField": "507858" }],
          },
          "<Effects>k__BackingField": {
            "<Parameters>k__BackingField": [{ "<Name>k__BackingField": "PercentualDiscount", "<Value>k__BackingField": "15" }],
          },
        },
        {
          "<Name>k__BackingField": "PROMO-2do al 70% Max 8 unidades Combinable HIGIENOL-Reg-2-70",
          "<Conditions>k__BackingField": { "<MinimumQuantity>k__BackingField": 2, "<Parameters>k__BackingField": [] },
          "<Effects>k__BackingField": { "<Parameters>k__BackingField": [] },
        },
        {
          "<Name>k__BackingField": "PROMO-2x1 Iguales-Reg-2-100-Of Int",
          "<Conditions>k__BackingField": { "<MinimumQuantity>k__BackingField": 2, "<Parameters>k__BackingField": [] },
          "<Effects>k__BackingField": { "<Parameters>k__BackingField": [] },
        },
      ],
      PromotionTeasers: [
        { name: "PROMO-2x1 Iguales-Reg-2-100-Of Int", conditions: { MinimumQuantity: 2 }, effects: { Parameters: [] } },
      ],
    };
    const promos = promosFromVtexProduct(offer, {}, 2649);
    const labels = promos.map((promo) => promo.label);
    assert.equal(labels.filter((label) => label === "2x1").length, 1);
    assert.ok(labels.includes("2da al 70%"));
    assert.equal(promos.find((promo) => promo.kind === "payment")?.affectsPrice, false);
    const twoForOne = promos.find((promo) => promo.label === "2x1");
    const second = promos.find((promo) => promo.label === "2da al 70%");
    assert.equal(twoForOne?.effectiveUnitPrice, 1324.5);
    assert.equal(second?.effectiveUnitPrice, 2251.65);
    assert.equal(bestEffectivePrice(2649, promos), 1324.5);
  });

  it("marca los teasers genéricos como informativos", () => {
    const promos = promosFromVtexProduct(
      {
        teasers: [{ name: "Hasta 80% off" }, { name: "Cyber Monday" }],
      },
      [{ id: "1", name: "Hasta 2do al 70% en Almacén y Bebidas" }],
      6100,
    );
    assert.ok(promos.length >= 3);
    assert.ok(promos.every((promo) => promo.affectsPrice === false));
    assert.equal(bestEffectivePrice(6100, promos), 6100);
  });
});
