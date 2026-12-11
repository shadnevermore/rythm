const fs = require("node:fs");
const { timingSafeEqual } = require("node:crypto");
const http = require("node:http");
const path = require("node:path");
const metrics = require("./metrics");
const { createStore, isClientId, parseHabits } = require("./store");

const projectRoot = __dirname;
const logLevel = process.env.LOG_LEVEL || "info";
if (!["info", "silent"].includes(logLevel)) {
  console.error("LOG_LEVEL must be info or silent");
  process.exit(1);
}
const adminAuthorization = process.env.API_KEY
  ? Buffer.from(`Bearer ${process.env.API_KEY}`)
  : null;
const store = createStore(process.env.DATABASE_URL);
const MAX_BODY_BYTES = 64 * 1024;
const staticFiles = new Map([
  ["/", ["index.html", "text/html; charset=utf-8"]],
  ["/index.html", ["index.html", "text/html; charset=utf-8"]],
  ["/app.js", ["app.js", "text/javascript; charset=utf-8"]],
  ["/styles.css", ["styles.css", "text/css; charset=utf-8"]],
]);

const securityHeaders = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Content-Security-Policy": "default-src 'self'; frame-ancestors 'none'; base-uri 'none'",
};

function send(response, statusCode, contentType, body) {
  response.writeHead(statusCode, {
    "Content-Type": contentType,
    "Content-Length": Buffer.byteLength(body),
    ...securityHeaders,
  });
  response.end(body);
}

function sendText(response, statusCode, text) {
  send(response, statusCode, "text/plain; charset=utf-8", `${text}\n`);
}

function sendJson(response, statusCode, value) {
  send(response, statusCode, "application/json; charset=utf-8", `${JSON.stringify(value)}\n`);
}

// The request target is client input: "//" and friends are not valid URLs.
function parsePathname(target) {
  try {
    const url = target.startsWith("/") ? `http://localhost${target}` : target;
    return new URL(url).pathname;
  } catch {
    return null;
  }
}

function readBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    request.on("data", (chunk) => {
      size += chunk.length;
      // Keep draining an oversized body so the client can still read the 413.
      if (size <= MAX_BODY_BYTES) chunks.push(chunk);
    });
    request.once("end", () => resolve(size > MAX_BODY_BYTES ? null : Buffer.concat(chunks)));
    request.once("error", reject);
  });
}

// Habit lists are keyed by a random ID that the browser generates and keeps.
async function handleHabits(request, response) {
  if (!store) {
    if (request.method === "GET") sendJson(response, 200, { sync: false });
    else sendText(response, 404, "Sync is not configured");
    return;
  }

  const clientId = request.headers["x-client-id"];
  if (!isClientId(clientId)) {
    sendText(response, 400, "X-Client-Id must be a UUID");
    return;
  }

  let habits;
  if (request.method === "PUT") {
    const body = await readBody(request);
    if (!body) {
      sendText(response, 413, "Request body is too large");
      return;
    }
    habits = parseHabits(body.toString("utf8"));
    if (!habits) {
      sendText(response, 400, "Invalid habit list");
      return;
    }
  }

  try {
    if (request.method === "GET") {
      sendJson(response, 200, { sync: true, habits: await store.load(clientId) });
    } else {
      await store.save(clientId, habits);
      response.writeHead(204, securityHeaders);
      response.end();
    }
  } catch (error) {
    console.error(JSON.stringify({ level: "error", msg: "database request failed", code: error.code }));
    sendText(response, 503, "Storage unavailable");
  }
}

async function handle(request, response) {
  const pathname = parsePathname(request.url);
  // Only known routes become labels; arbitrary URLs share one bounded label.
  const route = staticFiles.has(pathname)
    || ["/healthz", "/metrics", "/admin/status", "/api/habits"].includes(pathname)
    ? pathname : "unmatched";
  metrics.observe(request, response, route, logLevel === "info");

  if (pathname === null) {
    sendText(response, 400, "Bad request");
    return;
  }

  const writesHabits = pathname === "/api/habits" && request.method === "PUT";
  if (request.method !== "GET" && !writesHabits) {
    sendText(response, 405, "Method not allowed");
    return;
  }

  if (pathname === "/api/habits") {
    await handleHabits(request, response);
    return;
  }

  if (pathname === "/metrics") {
    try {
      send(response, 200, metrics.contentType, await metrics.getMetrics());
    } catch {
      send(response, 500, "text/plain; charset=utf-8", "Metrics unavailable\n");
    }
    return;
  }

  if (pathname === "/healthz") {
    send(response, 200, "application/json; charset=utf-8", '{"status":"ok"}\n');
    return;
  }

  if (pathname === "/admin/status") {
    if (!adminAuthorization) {
      send(response, 503, "text/plain; charset=utf-8", "Admin access is not configured\n");
      return;
    }
    const authorization = Buffer.from(request.headers.authorization || "");
    if (authorization.length !== adminAuthorization.length
        || !timingSafeEqual(authorization, adminAuthorization)) {
      send(response, 401, "text/plain; charset=utf-8", "Unauthorized\n");
      return;
    }
    send(response, 200, "application/json; charset=utf-8", JSON.stringify({ status: "ok", logLevel }) + "\n");
    return;
  }

  const staticFile = staticFiles.get(pathname);
  if (!staticFile) {
    send(response, 404, "text/plain; charset=utf-8", "Not found\n");
    return;
  }

  const [filename, contentType] = staticFile;
  fs.readFile(path.join(projectRoot, filename), (error, body) => {
    if (error) {
      send(response, 500, "text/plain; charset=utf-8", "Internal server error\n");
      return;
    }

    send(response, 200, contentType, body);
  });
}

const server = http.createServer((request, response) => {
  handle(request, response).catch((error) => {
    console.error(JSON.stringify({ level: "error", msg: "request failed", error: error.message }));
    if (response.headersSent) response.destroy();
    else sendText(response, 500, "Internal server error");
  });
});

const portValue = process.env.PORT || "8080";
if (!/^\d+$/.test(portValue)) {
  console.error(`Invalid PORT: ${portValue}`);
  process.exit(1);
}

const port = Number(portValue);
if (port < 1 || port > 65535) {
  console.error(`PORT must be between 1 and 65535: ${portValue}`);
  process.exit(1);
}

server.listen(port, "0.0.0.0", () => {
  console.log(JSON.stringify({ level: "info", msg: "listening", port }));
});

function shutDown() {
  server.close(async () => {
    await store?.close();
    process.exit(0);
  });
}

process.on("SIGINT", shutDown);
process.on("SIGTERM", shutDown);
