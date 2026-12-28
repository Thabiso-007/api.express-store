/**
 * Flyway wrapper for the npm `db:*` scripts.
 *
 * Flyway is a JVM tool and does not read `.env` itself. This wrapper loads
 * `.env` with dotenv (same file the app uses), fills in sensible defaults for
 * any POSTGRES_* variables that are still missing, then spawns the Flyway CLI
 * with the connection passed as EXPLICIT command-line arguments (-url, -user,
 * -password). Command-line args take the highest precedence in Flyway, so the
 * values below always win — no reliance on ${VAR} substitution that can
 * silently resolve to empty strings.
 *
 * Usage: node scripts/flyway.js <command> [extra args...]
 *   node scripts/flyway.js migrate
 *   node scripts/flyway.js status
 *   node scripts/flyway.js validate
 */
require("dotenv").config();

const { spawn } = require("child_process");

// Defaults applied only when a variable is not present in the environment.
const DEFAULTS = {
  POSTGRES_HOST: "127.0.0.1",
  POSTGRES_PORT: "5432",
  POSTGRES_DB: "express-store",
  POSTGRES_USER: "express-store",
  POSTGRES_PASSWORD: "express-store",
};

for (const [key, value] of Object.entries(DEFAULTS)) {
  if (!process.env[key]) process.env[key] = value;
}

const host = process.env.POSTGRES_HOST;
const port = process.env.POSTGRES_PORT;
const db = process.env.POSTGRES_DB;
const user = process.env.POSTGRES_USER;
const password = process.env.POSTGRES_PASSWORD;

// Build the JDBC URL explicitly so an empty host/port/db can never happen.
const url = `jdbc:postgresql://${host}:${port}/${db}`;

// Show exactly what we are connecting to (password masked) so a wrong
// configuration is obvious before Flyway even runs.
console.log(`[flyway] connecting to ${url} as user "${user}"`);

const [command, ...extraArgs] = process.argv.slice(2);
if (!command) {
  console.error("Usage: node scripts/flyway.js <migrate|status|validate|...>");
  process.exit(1);
}

const args = [
  "-configFiles=flyway.conf",
  "-url=" + url,
  "-user=" + user,
  "-password=" + password,
  command,
  ...extraArgs,
];

try {
  const child = spawn("flyway", args, { stdio: "inherit", env: process.env });
  child.on("error", (error) => {
    if (error.code === "ENOENT") {
      console.error(
        "\nFlyway CLI was not found. Flyway is a JVM tool — install it with Java 11+:\n" +
          "\n" +
          "  npm install -g flyway   # or download from https://flywaydb.org\n" +
          "\n" +
          "Or run it without installing anything, using the official Docker image:\n" +
          "\n" +
          "  docker run --rm -v \"$PWD/db/migration:/db/migration\" flyway/flyway:10 migrate \\\n" +
          "    -url=jdbc:postgresql://$POSTGRES_HOST:$POSTGRES_PORT/$POSTGRES_DB \\\n" +
          "    -user=$POSTGRES_USER -password=$POSTGRES_PASSWORD \\\n" +
          "    -locations=filesystem:/db/migration\n"
      );
      process.exit(1);
    }
    throw error;
  });
  child.on("close", (code) => process.exit(code ?? 1));
} catch (error) {
  console.error(`Failed to start Flyway: ${error.message}`);
  process.exit(1);
}
