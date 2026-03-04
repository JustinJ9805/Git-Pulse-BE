const THRESHOLDS = {
  staleIssuesWarning: 10,
  firstResponseHoursSlow: 48,
  closeDaysSlow: 60,
  minCommits30Days: 5,
  releaseDaysStale: 365,
  lowBusFactor: 2,
  riskMediumMin: 20,
  riskHighMin: 45,
  minConfidenceRequired: 0.75,
};

const DEFAULTS = {
  confidence: 0.5,
  maxListItems: 5,
  noSignalReason: "No major objective risk indicators were detected in sampled signals.",
};

const createRiskAccumulator = () => {
  const blockers = [];
  const reasons = [];
  let score = 0;

  return {
    add(points, reason, blocker) {
      score += points;
      if (reason) reasons.push(reason);
      if (blocker) blockers.push(blocker);
    },
    getScore() {
      return score;
    },
    getBlockers() {
      return blockers;
    },
    getReasons() {
      return reasons;
    },
  };
};

// Rule set for repository activity and issue-management behavior.
const applyHealthSignalRules = (risk, healthSignals) => {
  if ((healthSignals.openCriticalBugCount || 0) >= 1) {
    risk.add(
      20,
      `${healthSignals.openCriticalBugCount} critical open issues detected.`,
      "Critical open issues should be addressed before production rollout."
    );
  }

  if ((healthSignals.staleIssueCount || 0) >= THRESHOLDS.staleIssuesWarning) {
    risk.add(
      12,
      `${healthSignals.staleIssueCount} stale issues suggest maintenance lag.`,
      "High stale issue volume indicates unresolved backlog risk."
    );
  }

  if (
    healthSignals.medianIssueFirstResponseHours != null &&
    healthSignals.medianIssueFirstResponseHours > THRESHOLDS.firstResponseHoursSlow
  ) {
    risk.add(
      10,
      `Median first response is ${healthSignals.medianIssueFirstResponseHours}h.`,
      "Slow first response time may increase incident triage risk."
    );
  }

  if (
    healthSignals.medianIssueCloseDays != null &&
    healthSignals.medianIssueCloseDays > THRESHOLDS.closeDaysSlow
  ) {
    risk.add(
      12,
      `Median issue close time is ${healthSignals.medianIssueCloseDays} days.`,
      "Issue resolution speed is slow for production-critical adoption."
    );
  }

  if ((healthSignals.commitsLast30Days || 0) < THRESHOLDS.minCommits30Days) {
    risk.add(10, "Low recent commit activity.");
  }

  if (
    healthSignals.daysSinceLastRelease != null &&
    healthSignals.daysSinceLastRelease > THRESHOLDS.releaseDaysStale
  ) {
    risk.add(10, `Last release was ${healthSignals.daysSinceLastRelease} days ago.`);
  }

  if (
    healthSignals.busFactorEstimate != null &&
    healthSignals.busFactorEstimate <= THRESHOLDS.lowBusFactor
  ) {
    risk.add(8, `Bus factor estimate is ${healthSignals.busFactorEstimate}.`);
  }
};

// Rule set for governance, security posture, and compliance signals.
const applySecurityComplianceRules = (risk, securityCompliance) => {
  if (securityCompliance.branchProtectionEnabled === false) {
    risk.add(
      15,
      "Default branch is not protected.",
      "Enable branch protection and required checks before production use."
    );
  }

  if (securityCompliance.requiredStatusChecksEnabled === false) {
    risk.add(8, "Required status checks are not enforced.");
  }

  if ((securityCompliance.dependabotOpenAlerts || 0) > 0) {
    risk.add(10, `${securityCompliance.dependabotOpenAlerts} open Dependabot alerts.`);
  }

  if ((securityCompliance.codeScanningOpenAlerts || 0) > 0) {
    risk.add(
      20,
      `${securityCompliance.codeScanningOpenAlerts} code scanning alerts.`,
      "Resolve open code scanning alerts before production use."
    );
  }

  if ((securityCompliance.secretScanningOpenAlerts || 0) > 0) {
    risk.add(
      25,
      `${securityCompliance.secretScanningOpenAlerts} secret scanning alerts.`,
      "Potential exposed secrets detected; rotate and remediate before production."
    );
  }

  if (!securityCompliance.licenseSpdx || securityCompliance.licenseSpdx === "NOASSERTION") {
    risk.add(8, "License could not be confidently identified.");
  }
};

const getRiskLevel = (score) => {
  if (score >= THRESHOLDS.riskHighMin) return "high";
  if (score >= THRESHOLDS.riskMediumMin) return "medium";
  return "low";
};

const getDecision = ({ riskLevel, blockers, confidence }) => {
  if (
    riskLevel === "low" &&
    blockers.length === 0 &&
    confidence >= THRESHOLDS.minConfidenceRequired
  ) {
    return "go";
  }

  if (riskLevel === "high" && confidence >= THRESHOLDS.minConfidenceRequired) {
    return "no_go";
  }

  return "caution";
};

const buildProductionDecision = ({ analysis, healthSignals, securityCompliance }) => {
  const risk = createRiskAccumulator();

  applyHealthSignalRules(risk, healthSignals);
  applySecurityComplianceRules(risk, securityCompliance);

  const confidence = Number.isFinite(analysis.confidence)
    ? analysis.confidence
    : DEFAULTS.confidence;
  const riskLevel = getRiskLevel(risk.getScore());
  const blockers = risk.getBlockers();
  const reasons = risk.getReasons();

  if (reasons.length === 0) {
    reasons.push(DEFAULTS.noSignalReason);
  }

  return {
    decision: getDecision({ riskLevel, blockers, confidence }),
    riskLevel,
    blockers: blockers.slice(0, DEFAULTS.maxListItems),
    reasons: reasons.slice(0, DEFAULTS.maxListItems),
    minConfidenceRequired: THRESHOLDS.minConfidenceRequired,
  };
};

module.exports = { buildProductionDecision };
