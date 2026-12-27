const config = require("../config/env");
const pkg = require("../package.json");
const pool = require("../db/pool");

const DB_STATES = ["disconnected", "connected", "connecting", "disconnecting"];
const DEFAULT_DB_PING_TIMEOUT_MS = 2000;

/** Resolve/reject a promise within a deadline, without leaking timers. */
const withTimeout = (promise, ms) => {
  let timer;
  const timeout = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error("Database ping timed out")), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
};

const getDatabaseStatus = () => pool.getDatabaseStatus();

const getServiceStatus = () => ({
  name: pkg.name,
  version: pkg.version,
  environment: config.node_env,
  uptime: Math.floor(process.uptime()),
  timestamp: new Date().toISOString(),
});

/**
 * Readiness = the process can serve useful traffic, i.e. PostgreSQL is
 * reachable. Liveness (`/api/health`, `/api/health/live`) only says the
 * process is alive.
 */
const checkReadiness = async () => {
  const database = getDatabaseStatus();
  if (!database.connected && database.state !== "connecting") {
    return { ready: false, database };
  }

  // A pooled connection can go stale; a `SELECT 1` proves the socket really
  // works. The ping result is cached by the pool for the status endpoint.
  try {
    await withTimeout(pool.ping(), DEFAULT_DB_PING_TIMEOUT_MS);
    database.ping = "ok";
    return { ready: true, database };
  } catch (error) {
    database.ping = "failed";
    return { ready: false, database, error: error.message };
  }
};

module.exports = {
  DB_STATES,
  getDatabaseStatus,
  getServiceStatus,
  checkReadiness,
  withTimeout,
};
