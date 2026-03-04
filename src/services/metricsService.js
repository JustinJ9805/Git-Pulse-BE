const metrics = {
  processStartedAt: new Date().toISOString(),
  requestsTotal: 0,
  errorsTotal: 0,
  routeStatusCounts: {},
  routeLatencyMs: {},
};

const recordRequestMetric = ({ routeKey, statusCode, durationMs }) => {
  metrics.requestsTotal += 1;
  if (statusCode >= 400) {
    metrics.errorsTotal += 1;
  }

  const statusKey = `${routeKey}:${statusCode}`;
  metrics.routeStatusCounts[statusKey] =
    (metrics.routeStatusCounts[statusKey] || 0) + 1;

  const latency = metrics.routeLatencyMs[routeKey] || { total: 0, count: 0, p50Hint: 0 };
  latency.total += durationMs;
  latency.count += 1;
  latency.p50Hint = Math.round(latency.total / latency.count);
  metrics.routeLatencyMs[routeKey] = latency;
};

const getMetricsSnapshot = () => ({
  ...metrics,
  uptimeSeconds: Math.round(process.uptime()),
});

module.exports = { recordRequestMetric, getMetricsSnapshot };
