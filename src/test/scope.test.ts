import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { repoRoot } from "../harness/paths.js";
import { mapVtexProduct } from "../stores/vtex.js";

const BANNED_FIELDS = ["outlier", "unrelated", "consensus", "relatedness", "specSource"];
const BANNED_FILES = ["fallback.ts", "specs.ts", "offer-unit.ts"];

function interfaceBody(source: string, name: string): string {
  const start = source.indexOf(`export interface ${name}`);
  assert.ok(start >= 0, name);
  const next = source.indexOf("export interface ", start + 10);
  return source.slice(start, next === -1 ? undefined : next);
}

describe("el alcance no vuelve atrás", () => {
  it("no están los módulos de heurística", () => {
    for (const name of BANNED_FILES) {
      assert.equal(existsSync(join(repoRoot(), "src/core", name)), false, name);
    }
  });

  it("Product y el grupo no declaran outlier, consensus ni relatedness", () => {
    const source = readFileSync(join(repoRoot(), "src/core/types.ts"), "utf8");
    const compare = readFileSync(join(repoRoot(), "src/stores/compare.ts"), "utf8");
    const product = interfaceBody(source, "Product");
    const search = interfaceBody(source, "SearchResult");
    const group = interfaceBody(compare, "CompareGroup");
    for (const word of BANNED_FIELDS) {
      assert.equal(product.includes(word), false, `Product.${word}`);
      assert.equal(search.includes(word), false, `SearchResult.${word}`);
      assert.equal(group.includes(word), false, `CompareGroup.${word}`);
    }
    assert.match(product, /sizeFromName\?: NameSize/);
    assert.match(product, /unitPrice\?: SiteUnitPrice/);
    assert.match(product, /derivedUnitPrice\?: DerivedUnitPrice/);
    assert.match(product, /raw\?: SiteRaw/);
  });

  it("un producto mapeado no emite esos campos", () => {
    const product = mapVtexProduct(
      {
        productId: "1",
        productName: "Leche 1 l",
        items: [
          {
            itemId: "2",
            sellers: [{ sellerId: "1", commertialOffer: { Price: 1000, ListPrice: 1000, AvailableQuantity: 1, IsAvailable: true } }],
          },
        ],
      },
      "dia",
    );
    const keys = new Set(Object.keys(product || {}));
    for (const word of [...BANNED_FIELDS, "specs", "specSheet", "bestEffectivePrice", "matchedVia"]) {
      assert.equal(keys.has(word), false, word);
    }
    assert.equal(JSON.stringify(product).includes('"verified"'), false);
  });
});
