/**
 * Environment configuration, validated at startup.
 *
 * Ponder reads these while building the config, long before any indexing
 * happens, so a missing variable should fail immediately with a message that
 * names it -- not surface later as an unexplained RPC or connection error.
 */

function required(name: string): string {
  const value = process.env[name];
  if (value === undefined || value.trim() === "") {
    throw new Error(
      `Missing required environment variable ${name}. ` +
        "Copy .env.example to .env.local and fill it in.",
    );
  }
  return value;
}

function optional(name: string): string | undefined {
  const value = process.env[name];
  return value === undefined || value.trim() === "" ? undefined : value;
}

export const env = {
  /** Mainnet RPC. Must be an archive node with trace_transaction support. */
  rpcUrl: required("PONDER_RPC_URL_1"),
  /** Optional websocket endpoint; enables block subscriptions over polling. */
  wsRpcUrl: optional("PONDER_WS_RPC_URL_1"),
  /** Optional Postgres URL. Without it Ponder falls back to local PGlite. */
  databaseUrl: optional("DATABASE_URL"),
} as const;
