const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { spawn } = require("node:child_process");
const http = require("node:http");
const net = require("node:net");
const path = require("node:path");
const { after, describe, test } = require("node:test");

const projectRoot = path.resolve(__dirname, "..");
const services = [];

function getFreePort() {
  return new Promise((resolve, reject) => {
    const socket = net.createServer();
    socket.once("error", reject);
    socket.listen(0, "127.0.0.1", () => {
      const { port } = socket.address();
      socket.close(() => resolve(port));
    });
  });
}

function send(port, pathname, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const request = http.request(
      { host: "127.0.0.1", port, path: pathname, method, headers, timeout: 8_000 },
      (response) => {
        const chunks = [];
        response.on("data", (chunk) => chunks.push(chunk));
        response.on("end", () => resolve({
          status: response.statusCode,
          headers: response.headers,
          body: Buffer.concat(chunks).toString("utf8"),
        }));
      },
    );
    request.once("timeout", () => request.destroy(new Error("Request timed out")));
    request.once("error", reject);
    request.end(body);
  });
}

async function start(databaseUrl) {
  const port = await getFreePort();
  const service = spawn(process.execPath, ["server.js"], {
    cwd: projectRoot,
    env: { ...process.env, PORT: String(port), LOG_LEVEL: "silent", DATABASE_URL: databaseUrl },
    stdio: "ignore",
  });
  services.push(service);
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      if ((await send(port, "/healthz")).status === 200) return port;
    } catch {
      // Not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("Service did not become ready");
}

after(() => services.forEach((service) => service.kill()));

const habit = { id: "a1", name: "Читать", icon: "📖", done: false };
const put = (port, clientId, body) => send(port, "/api/habits", {
  method: "PUT", headers: { "X-Client-Id": clientId }, body,
});

describe("without a database", () => {
  test("odd request targets are answered and the server stays up", async () => {
    const port = await start("");
    assert.equal((await send(port, "//")).status, 404);
    assert.equal((await send(port, "http://[")).status, 400);
    assert.equal((await send(port, "/healthz")).status, 200);
  });

  test("sync is reported as off and writes are refused", async () => {
    const port = await start("");
    assert.deepEqual(JSON.parse((await send(port, "/api/habits")).body), { sync: false });
    assert.equal((await put(port, randomUUID(), "{}")).status, 404);
    assert.equal((await send(port, "/healthz", { method: "PUT" })).status, 405);
  });

  test("responses carry security headers", async () => {
    const port = await start("");
    const { headers } = await send(port, "/");
    assert.match(headers["content-security-policy"], /default-src 'self'/);
    assert.equal(headers["x-frame-options"], "DENY");
  });

  test("a DATABASE_URL that is not a URL only turns sync off", async () => {
    const port = await start("0123456789abcdef0123456789abcdef");
    assert.deepEqual(JSON.parse((await send(port, "/api/habits")).body), { sync: false });
  });
});

describe("with an unreachable database", () => {
  test("the app stays healthy, the API answers 503 and bad input is rejected", async () => {
    const port = await start("postgres://rythm@127.0.0.1:1/rythm");
    const clientId = randomUUID();
    assert.equal((await send(port, "/api/habits", { headers: { "X-Client-Id": clientId } })).status, 503);
    assert.equal((await put(port, clientId, JSON.stringify({ habits: [habit] }))).status, 503);
    assert.equal((await put(port, "not-a-uuid", "{}")).status, 400);
    assert.equal((await put(port, clientId, "{broken")).status, 400);
    assert.equal((await put(port, clientId, JSON.stringify({ habits: [{ id: 1 }] }))).status, 400);
    assert.equal((await put(port, clientId, "x".repeat(70_000))).status, 413);
    assert.equal((await send(port, "/healthz")).status, 200);
  });
});

const databaseUrl = process.env.TEST_DATABASE_URL;

describe("with PostgreSQL", { skip: !databaseUrl && "set TEST_DATABASE_URL to run" }, () => {
  test("a saved list survives a restart and is private to its client", async () => {
    const clientId = randomUUID();
    const headers = { "X-Client-Id": clientId };
    const first = await start(databaseUrl);
    assert.equal(JSON.parse((await send(first, "/api/habits", { headers })).body).habits, null);
    assert.equal((await put(first, clientId, JSON.stringify({ habits: [habit] }))).status, 204);

    const second = await start(databaseUrl);
    assert.deepEqual(JSON.parse((await send(second, "/api/habits", { headers })).body),
      { sync: true, habits: [habit] });
    const other = await send(second, "/api/habits", { headers: { "X-Client-Id": randomUUID() } });
    assert.equal(JSON.parse(other.body).habits, null);
  });
});
