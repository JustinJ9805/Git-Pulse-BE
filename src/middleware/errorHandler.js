const { HttpError } = require("../utils/httpError");

const notFound = (req, res) => {
  res.status(404).json({
    error: "Route not found",
    path: req.originalUrl,
  });
};

const errorHandler = (err, req, res, next) => {
  if (res.headersSent) {
    return next(err);
  }

  const statusCode = err instanceof HttpError ? err.statusCode : 500;
  const payload = {
    error: err.message || "Unexpected server error.",
    requestId: req.requestId,
  };

  if (err.details) {
    payload.details = err.details;
  }

  return res.status(statusCode).json(payload);
};

module.exports = { notFound, errorHandler };
