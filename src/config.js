const dotenv = require("dotenv");

dotenv.config();

const toInt = (value, fallback) => {
  const parsed = Number.parseInt(value, 10);
  return Number.isNaN(parsed) ? fallback : parsed;
};

const toBool = (value, fallback = false) => {
  if (value == null) {
    return fallback;
  }
  return String(value).toLowerCase() === "true";
};

const toArray = (value) =>
  String(value || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);

module.exports = {
  port: toInt(process.env.PORT, 4000),
  nodeEnv: process.env.NODE_ENV || "development",
  githubToken: process.env.GITHUB_TOKEN || "",
  geminiApiKey: process.env.GEMINI_API_KEY || "",
  geminiModel: process.env.GEMINI_MODEL || "models/gemini-2.5-flash",
  readmeMaxChars: toInt(process.env.README_MAX_CHARS, 5000),
  issueCommentLimit: toInt(process.env.ISSUE_COMMENT_LIMIT, 20),
  analysisCacheTtlSeconds: toInt(process.env.ANALYSIS_CACHE_TTL_SECONDS, 3600),
  requireApiKey: toBool(process.env.REQUIRE_API_KEY, false),
  apiKeys: toArray(process.env.API_KEYS),
  rateLimitWindowSeconds: toInt(process.env.RATE_LIMIT_WINDOW_SECONDS, 60),
  rateLimitMaxRequests: toInt(process.env.RATE_LIMIT_MAX_REQUESTS, 30),
  githubTimeoutMs: toInt(process.env.GITHUB_TIMEOUT_MS, 12000),
  geminiTimeoutMs: toInt(process.env.GEMINI_TIMEOUT_MS, 20000),
  upstreamRetries: toInt(process.env.UPSTREAM_RETRIES, 2),
};
