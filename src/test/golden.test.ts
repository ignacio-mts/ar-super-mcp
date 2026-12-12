import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { join } from "node:path";
import { round2 } from "../core/money.js";
import { fixturesDir } from "../harness/paths.js";
import { compareSnapshots, keysOf, readFixture, replaySearch, snapshotOf, type FixtureFile } from "../harness/tape.js";
import { checkSearch } from "../invariants/check.js";
import { padStore } from "../stores/coto.js";
import { allStores } from "../stores/registry.js";

interface IndexFile {
  cases: Array<{ id: string; error?: string; products: number }>;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

function vtexRows(fixture: FixtureFile): Record<string, unknown>[] {
  for (const entry of fixture.http) {
    const body = asRecord(entry.body);
    const products = body && Array.isArray(body.products) ? body.products : null;
    if (products?.length) return products.filter((row): row is Record<string, unknown> => !!asRecord(row));
  }
  for (const entry of fixture.http) {
    if (Array.isArray(entry.body) && entry.body.some((row) => asRecord(row)?.productName)) {
      return entry.body.filter((row): row is Record<string, unknown> => !!asRecord(row));
    }
  }
  return [];
}

function positive(value: number): number | null {
  return Number.isFinite(value) && value > 0 ? value : null;
}

function offerOf(row: Record<string, unknown>): Record<string, unknown> | null {
  const items = Array.isArray(row.items) ? row.items : [];
  const item = asRecord(items[0]);
  const sellers = Array.isArray(item?.sellers) ? item.sellers : [];
  return asRecord(asRecord(sellers[0])?.commertialOffer);
}

/** Precio de lista que muestra el sitio, en pesos. */
function payloadDisplayedList(row: Record<string, unknown>, store: string): number | null {
  const range = asRecord(row.priceRange);
  const rangeList = positive(Number(asRecord(range?.listPrice)?.lowPrice));
  const offer = offerOf(row);
  const offerList = positive(Number(offer?.ListPrice));
  const withoutDiscount = positive(Number(offer?.PriceWithoutDiscount));
  const shelf = payloadShelf(row);
  if (store === "jumbo" || store === "disco" || store === "vea") {
    const onScale = (value: number) => shelf == null || (value + 0.009 >= shelf && value <= shelf * 10);
    if (withoutDiscount != null && onScale(withoutDiscount)) return round2(withoutDiscount);
    const cents = rangeList ?? offerList;
    if (cents != null && onScale(round2(cents / 100))) return round2(cents / 100);
    return shelf;
  }
  const listed = rangeList ?? offerList;
  return listed == null ? null : round2(listed);
}

function payloadShelf(row: Record<string, unknown>): number | null {
  const range = asRecord(row.priceRange);
  const selling = asRecord(range?.sellingPrice);
  const low = Number(selling?.lowPrice);
  if (Number.isFinite(low) && low > 0) return round2(low);
  const items = Array.isArray(row.items) ? row.items : [];
  const item = asRecord(items[0]);
  const sellers = Array.isArray(item?.sellers) ? item.sellers : [];
  const offer = asRecord(asRecord(sellers[0])?.commertialOffer);
  const price = Number(offer?.Price);
  if (Number.isFinite(price) && price > 0) return round2(price);
  return null;
}

function cotoRows(fixture: FixtureFile): Record<string, unknown>[] {
  for (const entry of fixture.http) {
    const response = asRecord(asRecord(entry.body)?.response);
    if (Array.isArray(response?.results)) return response.results.filter((row): row is Record<string, unknown> => !!asRecord(row));
  }
  return [];
}

function cotoShelf(hit: Record<string, unknown>): number | null {
  const data = asRecord(hit.data) || {};
  const prices = Array.isArray(data.price) ? data.price : [];
  const selected = prices
    .map((price) => asRecord(price))
    .find((price) => price && padStore(String(price.store || "")) === "200");
  const shelf = Number(selected?.listPrice);
  return Number.isFinite(shelf) && shelf > 0 ? round2(shelf) : null;
}

function rowName(row: Record<string, unknown>, store: string): string {
  if (store === "coto") {
    const data = asRecord(row.data) || {};
    return String(row.value || data.sku_display_name || "");
  }
  const items = Array.isArray(row.items) ? row.items : [];
  const item = asRecord(items[0]);
  return String(row.productName || item?.nameComplete || item?.name || "");
}

describe("cinta dorada", () => {
  it("repite las búsquedas grabadas y el precio publicado es el del payload", async () => {
    const indexPath = join(fixturesDir(), "index.json");
    assert.equal(existsSync(indexPath), true, "Faltan las cintas. Corré npm run fixtures:record");
    const index = JSON.parse(readFileSync(indexPath, "utf8")) as IndexFile;
    const stores = new Map(allStores().map((store) => [store.id, store]));
    for (const entry of index.cases) {
      const fixture = readFixture(entry.id);
      const store = stores.get(fixture.store);
      assert.ok(store, fixture.store);
      if (fixture.error) {
        await assert.rejects(() => replaySearch(store, fixture));
        continue;
      }
      const result = await replaySearch(store, fixture);
      const diffs = compareSnapshots(snapshotOf(result), fixture.products);
      assert.deepEqual(diffs, [], `${fixture.id}\n${diffs.join("\n")}`);
      assert.deepEqual(result.priceRange ?? null, fixture.priceRange);
      assert.deepEqual(keysOf(checkSearch(result)).sort(), [...fixture.violations].sort());

      const rows = fixture.store === "coto" ? cotoRows(fixture) : vtexRows(fixture);
      const used = new Set<number>();
      for (const product of result.products) {
        const indexOf = rows.findIndex((row, position) => !used.has(position) && rowName(row, fixture.store) === product.name);
        assert.ok(indexOf >= 0, `${fixture.id} no tiene en el payload ${product.name}`);
        used.add(indexOf);
        const expected = fixture.store === "coto" ? cotoShelf(rows[indexOf]) : payloadShelf(rows[indexOf]);
        assert.equal(product.price, expected, `${fixture.id} ${product.name}`);
        if (fixture.store !== "coto") {
          const expectedList = payloadDisplayedList(rows[indexOf], fixture.store);
          if (expectedList != null) {
            assert.equal(product.listPrice, expectedList, `${fixture.id} ${product.name} listPrice`);
          }
        }
      }
    }
  });
});
