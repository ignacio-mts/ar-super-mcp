import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BASKET_QUERIES } from "../harness/basket.js";
import { repoRoot } from "../harness/paths.js";
import { checkCompare, checkSearch, type Violation } from "../invariants/check.js";
import { priceSpan } from "../core/money.js";
import { priceUnlessUnrelated } from "../core/fallback.js";
import type { SearchResult } from "../core/types.js";
import { groupOffers } from "../stores/compare.js";
import { allStores } from "../stores/registry.js";
import { PoliteClient, useHttpClient } from "../core/http.js";

useHttpClient(new PoliteClient({ minIntervalMs: 180, cacheTtlMs: 0, timeoutMs: 25_000 }));

interface Row {
  query: string;
  store: string;
  products: number;
  error?: string;
  violations: Violation[];
}

const stores = allStores();
const rows: Row[] = [];

for (const query of BASKET_QUERIES) {
  const results: SearchResult[] = [];
  await Promise.all(
    stores.map(async (store) => {
      try {
        const result = await store.search(query, { postalCode: "1425", limit: 8 });
        results.push(result);
        rows.push({ query, store: store.id, products: result.products.length, violations: checkSearch(result) });
      } catch (error) {
        rows.push({
          query,
          store: store.id,
          products: 0,
          error: error instanceof Error ? error.message : "error",
          violations: [],
        });
      }
    }),
  );
  const groups = groupOffers(results);
  const root = priceSpan(groups.flatMap((group) => group.offers.map((offer) => (offer.outlier ? null : priceUnlessUnrelated(offer.product)))));
  const compareViolations = checkCompare(query, groups, root);
  if (compareViolations.length) {
    rows.push({ query, store: "compare", products: groups.length, violations: compareViolations });
  }
}

const seen = new Set<string>();
const violations = rows.flatMap((row) =>
  row.violations.flatMap((violation) => {
    const item = { ...violation, query: row.query, store: violation.store || row.store };
    const key = `${item.query}|${item.store}|${item.code}|${item.name}|${item.detail}`;
    if (seen.has(key)) return [];
    seen.add(key);
    return [item];
  }),
);
const byCode = new Map<string, number>();
for (const violation of violations) byCode.set(violation.code, (byCode.get(violation.code) ?? 0) + 1);

const lines = [
  "# smoke:live",
  "",
  `Búsquedas: ${BASKET_QUERIES.length} en ${stores.length} cadenas.`,
  `Violaciones: ${violations.length}.`,
  "",
  "## Por código",
  "",
  ...[...byCode.entries()].sort((a, b) => b[1] - a[1]).map(([code, count]) => `- ${code}: ${count}`),
  "",
  "## Detalle",
  "",
];
const printed = new Set<string>();
for (const row of rows) {
  if (row.error) lines.push(`- ${row.query} / ${row.store}: ERROR ${row.error}`);
  for (const violation of row.violations) {
    const line = `- ${row.query} / ${violation.store || row.store} / ${violation.code}: ${violation.name || ""} ${violation.detail}`.trim();
    if (printed.has(line)) continue;
    printed.add(line);
    lines.push(line);
  }
}

const reports = join(repoRoot(), "reports");
mkdirSync(reports, { recursive: true });
writeFileSync(join(reports, "smoke-live.md"), `${lines.join("\n")}\n`);
writeFileSync(join(reports, "smoke-live.json"), `${JSON.stringify({ violations, rows }, null, 2)}\n`);
console.log(lines.slice(0, 24).join("\n"));
if (violations.length) process.exit(1);
