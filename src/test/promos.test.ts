import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { promoFromVtexTeaser, promosFromCoto } from "../core/promos.js";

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
    assert.match(promos[1]?.label || "", /tarjetas/);
  });
});
