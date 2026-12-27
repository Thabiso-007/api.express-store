const { Pool } = require("pg");

const config = require("../config/env");

/**
 * PostgreSQL connection pool.
 *
 * The pool is created lazily so that requiring the app (tests, serverless
 * cold starts) never opens a connection until the first query. UUID primary
 * keys are generated in the application layer (crypto.randomUUID), so no
 * pgcrypto extension is required.
 */
let pool = null;

const getPool = () => {
  if (!config.db_connection) {
    throw new Error(
      "DATABASE_URL is not configured. Set it in your .env file (see .env.example)."
    );
  }
  if (!pool) {
    pool = new Pool({
      connectionString: config.db_connection,
      max: 10,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000,
    });
    pool.on("error", (error) => {
      console.error("Unexpected error on idle PostgreSQL client:", error.message);
    });
  }
  return pool;
};

/** Run a parameterised query. */
const query = (text, params) => getPool().query(text, params);

/**
 * Verify the database is reachable. Used by the readiness probe; the result
 * is cached so the sync status endpoint can report the last known state.
 */
let lastPing = { ok: null, at: null, error: null };

const ping = async () => {
  try {
    const result = await query("SELECT 1");
    lastPing = { ok: true, at: new Date(), error: null };
    return result.rows;
  } catch (error) {
    lastPing = { ok: false, at: new Date(), error: error.message };
    throw error;
  }
};

/**
 * Sync snapshot of the database state for the health endpoint.
 * `state` is one of disconnected | connecting | connected.
 */
const getDatabaseStatus = () => {
  const configured = Boolean(config.db_connection);
  if (!configured) {
    return { state: "disconnected", readyState: 0, connected: false, host: null, name: null };
  }
  const connected = lastPing.ok === true;
  const state = lastPing.ok === null ? "connecting" : connected ? "connected" : "disconnected";
  return {
    state,
    readyState: connected ? 1 : 0,
    connected,
    host: config.db_host || null,
    name: config.db_name || null,
  };
};

const disconnect = async () => {
  if (pool) {
    await pool.end();
    pool = null;
  }
};

/** Wrap a callback in a PostgreSQL transaction. */
const withTransaction = async (callback) => {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const result = await callback(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
};

module.exports = {
  getPool,
  query,
  ping,
  getDatabaseStatus,
  disconnect,
  withTransaction,
};
