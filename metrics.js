const client = require("prom-client");

const registry = new client.Registry();
client.collectDefaultMetrics({ register: registry });

const requests = new client.Counter({
  name: "http_requests_total",
  help: "Completed HTTP requests by method, route and status code.",
  labelNames: ["method", "route", "code"],
  registers: [registry],
});

const duration = new client.Histogram({
  name: "http_request_duration_seconds",
  help: "HTTP request duration in seconds.",
  labelNames: ["method", "route"],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  registers: [registry],
});

function observe(request, response, route, logRequests) {
  const stop = duration.startTimer();
  response.once("finish", () => {
    const seconds = stop({ method: request.method, route });
    requests.inc({ method: request.method, route, code: String(response.statusCode) });
    if (logRequests) {
      console.log(JSON.stringify({
        level: "info",
        msg: "request",
        method: request.method,
        route,
        status: response.statusCode,
        duration_s: Number(seconds.toFixed(6)),
      }));
    }
  });
}

module.exports = {
  observe,
  contentType: registry.contentType,
  getMetrics: () => registry.metrics(),
};
