const config = require("../config");
const { HttpError } = require("../utils/httpError");

const buckets = new Map();

const getIdentity = (req) =>
  req.header("x-api-key") || req.ip || req.socket?.remoteAddress || "unknown";

const rateLimit = (req, _res, next) => {
  const key = getIdentity(req);
  const now = Date.now();
  const windowMs = Math.max(1, config.rateLimitWindowSeconds) * 1000;

  const current = buckets.get(key);
  if (!current || now >= current.resetAt) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return next();
  }

  if (current.count >= config.rateLimitMaxRequests) {
    const retryAfterSeconds = Math.ceil((current.resetAt - now) / 1000);
    return next(
      new HttpError(
        429,
        "Rate limit exceeded.",
        `Retry in about ${retryAfterSeconds}s.`
      )
    );
  }

  current.count += 1;
  return next();
};

module.exports = { rateLimit };
