const express = require("express");
const cors = require("cors");
const analyzeRouter = require("./routes/analyze");
const { notFound, errorHandler } = require("./middleware/errorHandler");
const { requestContext } = require("./middleware/requestContext");
const { apiAuth } = require("./middleware/auth");
const { rateLimit } = require("./middleware/rateLimit");
const config = require("./config");
const { getMetricsSnapshot } = require("./services/metricsService");

const app = express();

app.use(
  cors({
    origin: true,
    credentials: false,
  })
);
app.use(requestContext);
app.use(express.json({ limit: "1mb" }));

app.get("/health", (req, res) => {
  res.status(200).json({ status: "ok", requestId: req.requestId });
});

app.get("/ready", (req, res) => {
  const checks = {
    githubTokenConfigured: Boolean(config.githubToken),
    geminiApiKeyConfigured: Boolean(config.geminiApiKey),
    apiKeyMode: config.requireApiKey ? "required" : "disabled",
  };
  const ready = checks.githubTokenConfigured && checks.geminiApiKeyConfigured;

  res.status(ready ? 200 : 503).json({
    status: ready ? "ready" : "degraded",
    checks,
    requestId: req.requestId,
  });
});

app.get("/metrics", (_req, res) => {
  res.status(200).json(getMetricsSnapshot());
});

app.use("/api", apiAuth, rateLimit);
app.use("/api/v1/analyze", analyzeRouter);
app.use("/api/analyze", analyzeRouter);

app.use(notFound);
app.use(errorHandler);

module.exports = app;
