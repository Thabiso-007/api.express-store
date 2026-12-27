const config = require("../env");
const pool = require("../../db/pool");

/**
 * Initialise the PostgreSQL connection pool. The pool itself is lazy (see
 * db/pool.js), so this only verifies the database is reachable and caches
 * the result for the health endpoint. The promise is memoised so serverless
 * invocations that reuse the same process do not re-verify on every call.
 */
let connectionPromise = null;

const dbConnection = async () => {
  if (!config.db_connection) {
    throw new Error(
      "DATABASE_URL is not configured. Set it in your .env file (see .env.example)."
    );
  }

  if (connectionPromise) {
    return connectionPromise;
  }

  connectionPromise = pool
    .ping()
    .then(() => {
      console.log(`Database connected: ${config.db_host || config.db_connection}`);
      return true;
    })
    .catch((error) => {
      connectionPromise = null; // allow a later retry
      console.error(`Database not connected: ${error.message}`);
      throw error;
    });

  return connectionPromise;
};

const disconnect = async () => {
  connectionPromise = null;
  await pool.disconnect();
};

module.exports = dbConnection;
module.exports.dbConnection = dbConnection;
module.exports.disconnect = disconnect;
