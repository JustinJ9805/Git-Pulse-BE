const { HttpError } = require("./httpError");

const stripGitHubUrl = (value) => {
  const cleaned = value.trim().replace(/^https?:\/\/github\.com\//i, "");
  return cleaned.replace(/\.git$/i, "").replace(/^\/+|\/+$/g, "");
};

const parseRepo = (input) => {
  if (!input || typeof input !== "string") {
    throw new HttpError(400, "repo is required. Use owner/repo or a GitHub URL.");
  }

  const normalized = stripGitHubUrl(input);
  const parts = normalized.split("/");

  if (parts.length < 2 || !parts[0] || !parts[1]) {
    throw new HttpError(400, "Invalid repo format. Expected owner/repo.");
  }

  return { owner: parts[0], repo: parts[1] };
};

module.exports = { parseRepo };
