#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createCompareServer, createStoreServer } from "./mcp/create-server.js";
import { listenHttp } from "./mcp/http.js";
import { allStores, getStore } from "./stores/registry.js";

const DEFAULT_PORTS: Record<string, number> = {
  compare: 8780,
  coto: 8781,
  changomas: 8782,
  carrefour: 8783,
  jumbo: 8784,
  disco: 8785,
  vea: 8786,
  dia: 8787,
  toledo: 8788,
};

function usage(): string {
  return [
    "Uso: node dist/cli.js <cadena> [--http] [--port N] [--host 127.0.0.1]",
    `Cadenas: ${allStores().map((store) => store.id).join(", ")}, compare`,
    "Sin --http habla MCP por stdio.",
  ].join("\n");
}

function argValue(argv: string[], flag: string): string | undefined {
  const index = argv.indexOf(flag);
  if (index === -1) return undefined;
  return argv[index + 1];
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h") || argv.length === 0) {
    console.error(usage());
    process.exit(argv.length === 0 ? 1 : 0);
  }
  const id = argv.find((arg) => !arg.startsWith("--") && arg !== argValue(argv, "--port") && arg !== argValue(argv, "--host"));
  if (!id) {
    console.error(usage());
    process.exit(1);
  }
  const http = argv.includes("--http");
  const host = argValue(argv, "--host") || process.env.HOST || "127.0.0.1";
  const port = Number(argValue(argv, "--port") || process.env.PORT || DEFAULT_PORTS[id] || 8780);
  const create = () => (id === "compare" ? createCompareServer(allStores()) : createStoreServer(getStore(id)));
  if (!http) {
    const server = create();
    const transport = new StdioServerTransport();
    await server.connect(transport);
    return;
  }
  if (!Number.isFinite(port) || port <= 0) throw new Error("Puerto inválido");
  await listenHttp({ createServer: create, port, host });
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
