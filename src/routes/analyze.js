const express = require("express");
const { parseRepo } = require("../utils/parseRepo");
const { fetchGitHubContext } = require("../services/githubService");
const { analyzeCommunityHealth } = require("../services/geminiService");
const {
  buildAnalysisCacheKey,
  getCachedAnalysis,
  setCachedAnalysis,
} = require("../services/analysisCache");
const { buildProductionDecision } = require("../services/productionDecisionService");
const { HttpError } = require("../utils/httpError");
const config = require("../config");

const router = express.Router();
const RULES_VERSION = "2026-03-04.v1";

router.post("/", async (req, res, next) => {
  try {
    const { repo } = req.body || {};
    const { owner, repo: repoName } = parseRepo(repo);
    const refreshRequested =
      req.query?.refresh === "1" || req.query?.refresh === "true";

    const source = await fetchGitHubContext({ owner, repo: repoName });
    const cacheKey = buildAnalysisCacheKey({ owner, repo: repoName, ...source });

    const cached = refreshRequested ? null : getCachedAnalysis(cacheKey);
    const analyzedAt = cached?.analyzedAt || new Date().toISOString();
    const analysis =
      cached?.analysis ||
      (await analyzeCommunityHealth({
        owner,
        repo: repoName,
        ...source,
      }));

    const productionDecision = buildProductionDecision({
      analysis,
      healthSignals: source.healthSignals,
      securityCompliance: source.securityCompliance,
    });
    const finalAnalysis = {
      ...analysis,
      productionDecision,
    };

    if (!cached) {
      setCachedAnalysis(cacheKey, { analyzedAt, analysis: finalAnalysis });
    }

    return res.status(200).json({
      apiVersion: "v1",
      modelVersion: config.geminiModel,
      rulesVersion: RULES_VERSION,
      repository: `${owner}/${repoName}`,
      analyzedAt,
      repositoryStats: source.repositoryStats,
      healthSignals: source.healthSignals,
      securityCompliance: source.securityCompliance,
      inputStats: {
        readmeChars: source.readme.length,
        issueSnippets: source.issueComments.length,
      },
      analysis: finalAnalysis,
    });
  } catch (error) {
    if (error instanceof SyntaxError) {
      return next(new HttpError(400, "Invalid JSON request body."));
    }
    return next(error);
  }
});

module.exports = router;
