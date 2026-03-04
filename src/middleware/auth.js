const config = require("../config");
const { HttpError } = require("../utils/httpError");

const apiAuth = (req, _res, next) => {
  if (!config.requireApiKey) {
    return next();
  }

  const key = req.header("x-api-key");
  if (!key) {
    return next(new HttpError(401, "Missing x-api-key header."));
  }

  if (!config.apiKeys.includes(key)) {
    return next(new HttpError(403, "Invalid API key."));
  }

  return next();
};

module.exports = { apiAuth };
