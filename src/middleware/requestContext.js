const crypto = require("crypto");
const { recordRequestMetric } = require("../services/metricsService");

const requestContext = (req, res, next) => {
  const startedAt = Date.now();
  const requestId = req.header("x-request-id") || crypto.randomUUID();
  req.requestId = requestId;
  res.setHeader("x-request-id", requestId);

  res.on("finish", () => {
    const durationMs = Date.now() - startedAt;
    const routeKey = req.route?.path
      ? `${req.method} ${req.baseUrl || ""}${req.route.path}`
      : `${req.method} ${req.path}`;

    recordRequestMetric({ routeKey, statusCode: res.statusCode, durationMs });

    console.log(
      JSON.stringify({
        level: res.statusCode >= 500 ? "error" : "info",
        message: "request_complete",
        requestId,
        method: req.method,
        path: req.originalUrl,
        statusCode: res.statusCode,
        durationMs,
      })
    );
  });

  next();
};

module.exports = { requestContext };
