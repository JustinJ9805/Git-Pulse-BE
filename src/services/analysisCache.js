const crypto = require("crypto");
const config = require("../config");

const cache = new Map();

const buildAnalysisCacheKey = ({
  owner,
  repo,
  readme,
  issueComments,
  repositoryStats,
  healthSignals,
  securityCompliance,
}) => {
  const hash = crypto
    .createHash("sha256")
    .update(
      JSON.stringify({
        readme,
        issueComments,
        repositoryStats,
        healthSignals,
        securityCompliance,
      })
    )
    .digest("hex");

  return `${owner}/${repo}:${hash}`;
};

const getCachedAnalysis = (key) => {
  const entry = cache.get(key);
  if (!entry) {
    return null;
  }

  if (Date.now() >= entry.expiresAt) {
    cache.delete(key);
    return null;
  }

  return entry.value;
};

const setCachedAnalysis = (key, value) => {
  const ttlMs = Math.max(0, config.analysisCacheTtlSeconds) * 1000;
  cache.set(key, {
    value,
    expiresAt: Date.now() + ttlMs,
  });
};

module.exports = {
  buildAnalysisCacheKey,
  getCachedAnalysis,
  setCachedAnalysis,
};
