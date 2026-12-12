import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { basketCases, round13Cases, type RecordedCase } from "../harness/basket.js";
import { fixturesDir } from "../harness/paths.js";
import { recordSearch, writeFixture } from "../harness/tape.js";
import { allStores } from "../stores/registry.js";

const stores = allStores();
const byId = new Map(stores.map((store) => [store.id, store]));
const cases = [...round13Cases(), ...basketCases(stores.map((store) => store.id))];

async function recordStore(storeId: string, jobs: RecordedCase[]): Promise<Array<{ id: string; error?: string; products: number }>> {
  const store = byId.get(storeId);
  if (!store) return jobs.map((job) => ({ id: job.id, error: "cadena desconocida", products: 0 }));
  const done: Array<{ id: string; error?: string; products: number }> = [];
  for (const job of jobs) {
    process.stdout.write(`grabando ${job.id}\n`);
    const fixture = await recordSearch(store, {
      id: job.id,
      store: job.store,
      query: job.query,
      limit: job.limit,
      postalCode: job.postalCode,
    });
    writeFixture(fixture);
    done.push({ id: job.id, ...(fixture.error ? { error: fixture.error } : {}), products: fixture.products.length });
  }
  return done;
}

const grouped = new Map<string, RecordedCase[]>();
for (const job of cases) {
  const list = grouped.get(job.store) ?? [];
  list.push(job);
  grouped.set(job.store, list);
}

const results = (await Promise.all([...grouped.entries()].map(([storeId, jobs]) => recordStore(storeId, jobs)))).flat();
mkdirSync(fixturesDir(), { recursive: true });
writeFileSync(join(fixturesDir(), "index.json"), `${JSON.stringify({ cases: results }, null, 2)}\n`);

const round13 = results.filter((item) => item.id.startsWith("r13-"));
const basket = results.filter((item) => !item.id.startsWith("r13-"));
const basketOk = basket.filter((item) => !item.error && item.products > 0).length;
const round13Bad = round13.filter((item) => item.error || item.products === 0);
console.log(`canasta ${basketOk}/${basket.length}, ronda 13 fallidas ${round13Bad.length}`);
for (const item of results.filter((row) => row.error)) console.log(`  ${item.id}: ${item.error}`);
if (round13Bad.length || basketOk * 2 < basket.length) process.exit(1);
