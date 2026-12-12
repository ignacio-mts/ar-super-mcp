import { AsyncLocalStorage } from "node:async_hooks";

export class StoreRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly url: string,
  ) {
    super(message);
    this.name = "StoreRequestError";
  }
}

export interface PoliteOptions {
  minIntervalMs?: number;
  cacheTtlMs?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

interface CacheEntry {
  expires: number;
  body: unknown;
}

const DEFAULT_HEADERS: Record<string, string> = {
  "User-Agent":
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  Accept: "application/json, text/plain, */*",
  "Accept-Language": "es-AR,es;q=0.9,en;q=0.8",
};

export class PoliteClient {
  private readonly minIntervalMs: number;
  private readonly cacheTtlMs: number;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly cache = new Map<string, CacheEntry>();
  private readonly tails = new Map<string, Promise<unknown>>();
  private readonly lastAt = new Map<string, number>();

  constructor(options: PoliteOptions = {}) {
    this.minIntervalMs = options.minIntervalMs ?? Number(process.env.AR_SUPER_MIN_INTERVAL_MS ?? 350);
    this.cacheTtlMs = options.cacheTtlMs ?? Number(process.env.AR_SUPER_CACHE_TTL_MS ?? 180_000);
    this.timeoutMs = options.timeoutMs ?? 20_000;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async json<T>(url: string, init: RequestInit & { cacheable?: boolean } = {}): Promise<T> {
    const method = (init.method || "GET").toUpperCase();
    const headers = { ...DEFAULT_HEADERS, ...headersToRecord(init.headers) };
    const cacheable = init.cacheable !== false && method === "GET";
    const cacheKey = `${method} ${url} cookie=${headers.Cookie || headers.cookie || ""}`;
    if (cacheable) {
      const hit = this.cache.get(cacheKey);
      if (hit && hit.expires > Date.now()) return hit.body as T;
    }
    const host = new URL(url).host;
    const body = await this.schedule(host, async () => {
      let lastError: unknown;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          const response = await this.fetchImpl(url, {
            ...init,
            method,
            headers,
            signal: AbortSignal.timeout(this.timeoutMs),
          });
          if (response.status === 429 || response.status === 503 || response.status === 502) {
            if (attempt === 0) {
              const retryAfter = Number(response.headers.get("retry-after"));
              await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 800);
              continue;
            }
          }
          const text = await response.text();
          if (!response.ok) {
            throw new StoreRequestError(
              `HTTP ${response.status} en ${host}: ${text.slice(0, 180).replace(/\s+/g, " ")}`,
              response.status,
              url,
            );
          }
          if (!text) return null;
          try {
            return JSON.parse(text) as unknown;
          } catch {
            throw new StoreRequestError(`Respuesta no JSON de ${host}`, response.status, url);
          }
        } catch (error) {
          lastError = error;
          if (error instanceof StoreRequestError && error.status < 500 && error.status !== 429) throw error;
          if (attempt === 1) throw error;
          await sleep(400);
        }
      }
      throw lastError instanceof Error ? lastError : new Error("request failed");
    });
    if (cacheable) this.cache.set(cacheKey, { expires: Date.now() + this.cacheTtlMs, body });
    return body as T;
  }

  private schedule<T>(host: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.tails.get(host) ?? Promise.resolve();
    const run = prev.catch(() => undefined).then(async () => {
      const elapsed = Date.now() - (this.lastAt.get(host) ?? 0);
      if (elapsed < this.minIntervalMs) await sleep(this.minIntervalMs - elapsed);
      this.lastAt.set(host, Date.now());
      return fn();
    });
    this.tails.set(
      host,
      run.then(
        () => undefined,
        () => undefined,
      ),
    );
    return run;
  }
}

function headersToRecord(headers: RequestInit["headers"]): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headers) return out;
  if (headers instanceof Headers) {
    headers.forEach((value, key) => {
      out[key] = value;
    });
    return out;
  }
  if (Array.isArray(headers)) {
    for (const [key, value] of headers) out[key] = Array.isArray(value) ? value.join(", ") : String(value);
    return out;
  }
  for (const [key, value] of Object.entries(headers)) {
    if (value == null) continue;
    out[key] = Array.isArray(value) ? value.join(", ") : String(value);
  }
  return out;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const scoped = new AsyncLocalStorage<PoliteClient>();
let shared: PoliteClient | undefined;

export function httpClient(): PoliteClient {
  const current = scoped.getStore();
  if (current) return current;
  if (!shared) shared = new PoliteClient();
  return shared;
}

/** Reemplaza el cliente compartido. Los tests lo usan para no salir a la red. */
export function useHttpClient(client: PoliteClient | undefined): void {
  shared = client;
}

export function resetHttpClient(): void {
  shared = undefined;
}

/** Un cliente por tarea async, para grabar varias cadenas a la vez. */
export function withHttpClient<T>(client: PoliteClient, run: () => Promise<T>): Promise<T> {
  return scoped.run(client, run);
}
