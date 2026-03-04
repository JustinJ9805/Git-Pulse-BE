const { GoogleGenerativeAI } = require("@google/generative-ai");
const config = require("../config");
const { HttpError } = require("../utils/httpError");
const { withRetry } = require("../utils/retry");
const { withTimeout } = require("../utils/withTimeout");

if (!config.geminiApiKey) {
  // Defers hard failure until endpoint usage while keeping startup simple.
  console.warn("GEMINI_API_KEY is not set. /api/analyze will return an error.");
}

const genAI = new GoogleGenerativeAI(config.geminiApiKey || "missing-key");
const RETRYABLE_STATUS = new Set([408, 409, 425, 429, 500, 502, 503, 504]);

const isRetryableGeminiError = (error) =>
  RETRYABLE_STATUS.has(error?.status) ||
  ["ETIMEDOUT", "ECONNRESET", "EAI_AGAIN"].includes(error?.code);

const normalizeAnalysis = (value) => {
  const fallback = {
    sentimentScore: 50,
    communityVibe: "Mixed signal from available repository text.",
    technicalClarity: "Moderate clarity from README and issue context.",
    topThreeConcerns: [
      "Insufficient signal in sampled issue text.",
      "Sentiment can vary with issue sampling.",
      "Automated analysis may miss important context.",
    ],
    confidence: 0.5,
    productionDecision: {
      decision: "caution",
      riskLevel: "medium",
      blockers: ["Insufficient data to form a confident production recommendation."],
      reasons: ["Automated analysis fallback was used."],
      minConfidenceRequired: 0.75,
    },
  };

  const sentiment = Number.parseInt(value?.sentimentScore, 10);
  const confidence = Number.parseFloat(value?.confidence);
  const concerns = Array.isArray(value?.topThreeConcerns)
    ? value.topThreeConcerns.filter(Boolean).slice(0, 3)
    : [];

  while (concerns.length < 3) {
    concerns.push(fallback.topThreeConcerns[concerns.length]);
  }

  const blockers = Array.isArray(value?.productionDecision?.blockers)
    ? value.productionDecision.blockers.filter(Boolean).slice(0, 5)
    : [];
  const reasons = Array.isArray(value?.productionDecision?.reasons)
    ? value.productionDecision.reasons.filter(Boolean).slice(0, 5)
    : [];
  const rawDecision = String(value?.productionDecision?.decision || "").toLowerCase();
  const rawRiskLevel = String(value?.productionDecision?.riskLevel || "").toLowerCase();
  const minConfidenceRequired = Number.parseFloat(
    value?.productionDecision?.minConfidenceRequired
  );

  return {
    sentimentScore: Number.isNaN(sentiment)
      ? fallback.sentimentScore
      : Math.max(1, Math.min(100, sentiment)),
    communityVibe:
      typeof value?.communityVibe === "string" && value.communityVibe.trim()
        ? value.communityVibe.trim()
        : fallback.communityVibe,
    technicalClarity:
      typeof value?.technicalClarity === "string" && value.technicalClarity.trim()
        ? value.technicalClarity.trim()
        : fallback.technicalClarity,
    topThreeConcerns: concerns,
    confidence: Number.isNaN(confidence)
      ? fallback.confidence
      : Math.max(0, Math.min(1, confidence)),
    productionDecision: {
      decision: ["go", "caution", "no_go"].includes(rawDecision)
        ? rawDecision
        : fallback.productionDecision.decision,
      riskLevel: ["low", "medium", "high"].includes(rawRiskLevel)
        ? rawRiskLevel
        : fallback.productionDecision.riskLevel,
      blockers: blockers.length > 0 ? blockers : fallback.productionDecision.blockers,
      reasons: reasons.length > 0 ? reasons : fallback.productionDecision.reasons,
      minConfidenceRequired: Number.isNaN(minConfidenceRequired)
        ? fallback.productionDecision.minConfidenceRequired
        : Math.max(0, Math.min(1, minConfidenceRequired)),
    },
  };
};

const buildPrompt = ({
  owner,
  repo,
  readme,
  issueComments,
  repositoryStats,
  healthSignals,
  securityCompliance,
}) => {
  const commentsText =
    issueComments.length === 0
      ? "No issue text was found."
      : issueComments
          .map(
            (item, index) =>
              `${index + 1}. [${item.type}] #${item.number} "${item.title}" by ${
                item.author
              }\n${item.text}`
          )
          .join("\n\n");

  return `
You are an engineering analyst. Evaluate repository community health from README and issue discussions.
Return strict JSON with exactly these keys:
- sentimentScore (integer 1-100, where higher is healthier)
- communityVibe (string, max 20 words)
- technicalClarity (string, max 20 words)
- topThreeConcerns (array of exactly 3 short strings)
- confidence (number 0-1)
- productionDecision (object with keys: decision [go|caution|no_go], riskLevel [low|medium|high], blockers [array], reasons [array], minConfidenceRequired [0-1])
Scoring rubric for sentimentScore (apply this exactly):
- Start at 50
- Add up to +20 for constructive, respectful collaboration evidence
- Add up to +15 for fast issue resolution signals
- Add up to +15 for clear docs and reproducible reports
- Subtract up to -20 for recurring critical regressions
- Subtract up to -20 for unresolved or stale high-impact issues
- Clamp final score to 1..100
Return integers only. Be conservative: do not swing more than 10 points without strong evidence.
For productionDecision, prioritize objective operational risk signals over tone.
Set decision=no_go if high-risk blockers exist and confidence >= minConfidenceRequired.
Set decision=go only when riskLevel=low and blockers is empty.

Repository: ${owner}/${repo}

Repository stats:
${JSON.stringify(repositoryStats)}

Objective health signals:
${JSON.stringify(healthSignals)}

Security and compliance:
${JSON.stringify(securityCompliance)}

README (truncated):
${readme || "README unavailable."}

Issues and comments:
${commentsText}
`;
};

const analyzeCommunityHealth = async ({
  owner,
  repo,
  readme,
  issueComments,
  repositoryStats,
  healthSignals,
  securityCompliance,
}) => {
  if (!config.geminiApiKey) {
    throw new HttpError(500, "Server is missing GEMINI_API_KEY.");
  }

  const prompt = buildPrompt({
    owner,
    repo,
    readme,
    issueComments,
    repositoryStats,
    healthSignals,
    securityCompliance,
  });
  try {
    const model = genAI.getGenerativeModel({
      model: config.geminiModel,
      generationConfig: {
        responseMimeType: "application/json",
        temperature: 0,
        topP: 0.1,
        topK: 1,
      },
    });

    const result = await withRetry(
      () =>
        withTimeout(
          model.generateContent({
            contents: [{ role: "user", parts: [{ text: prompt }] }],
          }),
          config.geminiTimeoutMs,
          "Gemini request"
        ),
      {
        retries: config.upstreamRetries,
        baseDelayMs: 300,
        shouldRetry: isRetryableGeminiError,
      }
    );

    const responseText = result.response.text();
    const parsed = JSON.parse(responseText);
    return normalizeAnalysis(parsed);
  } catch (error) {
    if (error.status === 429) {
      const retryMatch =
        typeof error.message === "string"
          ? error.message.match(/retry in ([\d.]+)s/i)
          : null;
      const retrySeconds = retryMatch?.[1]
        ? Math.ceil(Number.parseFloat(retryMatch[1]))
        : null;

      throw new HttpError(
        429,
        "Gemini quota exceeded for the configured API key/project.",
        retrySeconds
          ? `Retry in about ${retrySeconds}s, or enable billing/increase Gemini API quota.`
          : "Retry later, or enable billing/increase Gemini API quota."
      );
    }
    if (error.status === 404) {
      throw new HttpError(
        502,
        `Configured Gemini model is unavailable: ${config.geminiModel}.`,
        "Set GEMINI_MODEL to a supported model and restart the backend."
      );
    }
    if (error.status === 504) {
      throw new HttpError(504, "Gemini request timed out.", error.message);
    }
    throw new HttpError(
      502,
      "Failed to analyze repository with Gemini.",
      error.message
    );
  }
};

module.exports = { analyzeCommunityHealth };
