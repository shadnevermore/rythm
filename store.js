// Optional PostgreSQL storage. Without DATABASE_URL habits stay in the browser.
const { Pool } = require("pg");

const CLIENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_HABITS = 200;

const SCHEMA = `CREATE TABLE IF NOT EXISTS habit_lists (
  client_id uuid PRIMARY KEY,
  habits jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
)`;

function isClientId(value) {
  return typeof value === "string" && CLIENT_ID.test(value);
}

function isText(value, maxLength) {
  return typeof value === "string" && value.length > 0 && value.length <= maxLength;
}

// Returns a clean copy of the habit list, or null if the payload is not one.
function parseHabits(text) {
  let habits;
  try {
    habits = JSON.parse(text)?.habits;
  } catch {
    return null;
  }
  const valid = Array.isArray(habits) && habits.length <= MAX_HABITS && habits.every((habit) =>
    habit && isText(habit.id, 64) && isText(habit.name, 48) && isText(habit.icon, 16)
    && typeof habit.done === "boolean");
  return valid ? habits.map(({ id, name, icon, done }) => ({ id, name, icon, done })) : null;
}

function isPostgresUrl(value) {
  try {
    return ["postgres:", "postgresql:"].includes(new URL(value).protocol);
  } catch {
    return false;
  }
}

function createStore(connectionString) {
  if (!connectionString) return null;
  if (!isPostgresUrl(connectionString)) {
    // Never print the value: it usually carries a password.
    console.error(JSON.stringify({ level: "error", msg: "DATABASE_URL is not a postgres URL, sync is off" }));
    return null;
  }

  const pool = new Pool({
    connectionString,
    max: 5,
    connectionTimeoutMillis: 2_000,
    query_timeout: 3_000,
  });
  // An idle connection that drops must not take the process down.
  pool.on("error", (error) => {
    console.error(JSON.stringify({ level: "error", msg: "database connection lost", code: error.code }));
  });

  // The table is created on first use, so the app starts even before the database does.
  let schema;
  function ready() {
    schema ??= pool.query(SCHEMA).catch((error) => {
      schema = undefined;
      throw error;
    });
    return schema;
  }

  return {
    async load(clientId) {
      await ready();
      const { rows } = await pool.query("SELECT habits FROM habit_lists WHERE client_id = $1", [clientId]);
      return rows[0]?.habits ?? null;
    },
    async save(clientId, habits) {
      await ready();
      await pool.query(
        `INSERT INTO habit_lists (client_id, habits) VALUES ($1, $2)
         ON CONFLICT (client_id) DO UPDATE SET habits = EXCLUDED.habits, updated_at = now()`,
        [clientId, JSON.stringify(habits)],
      );
    },
    close: () => pool.end().catch(() => {}),
  };
}

module.exports = { createStore, isClientId, parseHabits };
