const { Octokit } = require("@octokit/rest");
const { HttpError } = require("../utils/httpError");
const config = require("../config");
const { withRetry } = require("../utils/retry");
const { withTimeout } = require("../utils/withTimeout");

const octokit = new Octokit({
  auth: config.githubToken || undefined,
});

const RETRYABLE_STATUS = new Set([408, 409, 425, 429, 500, 502, 503, 504]);

const isRetryableGitHubError = (error) =>
  RETRYABLE_STATUS.has(error?.status) ||
  ["ETIMEDOUT", "ECONNRESET", "EAI_AGAIN"].includes(error?.code);

const callGitHub = async (operation) =>
  withRetry(
    () => withTimeout(operation(), config.githubTimeoutMs, "GitHub request"),
    {
      retries: config.upstreamRetries,
      baseDelayMs: 250,
      shouldRetry: isRetryableGitHubError,
    }
  );

const decodeBase64 = (content) =>
  Buffer.from(content || "", "base64").toString("utf-8");

const median = (numbers) => {
  if (!numbers.length) {
    return null;
  }
  const sorted = [...numbers].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) {
    return Number(((sorted[mid - 1] + sorted[mid]) / 2).toFixed(2));
  }
  return Number(sorted[mid].toFixed(2));
};

const daysBetween = (fromIso, toIso = new Date().toISOString()) => {
  const from = new Date(fromIso).getTime();
  const to = new Date(toIso).getTime();
  return Math.max(0, Math.floor((to - from) / (1000 * 60 * 60 * 24)));
};

const hoursBetween = (fromIso, toIso) =>
  Number(((new Date(toIso).getTime() - new Date(fromIso).getTime()) / 3600000).toFixed(2));

const isCriticalIssue = (issue) => {
  const title = String(issue.title || "").toLowerCase();
  const labelNames = (issue.labels || [])
    .map((label) => String(label?.name || "").toLowerCase())
    .join(" ");

  const text = `${title} ${labelNames}`;
  return /(critical|sev[\s-]?1|severity[:\s-]?high|p0|priority[:\s-]?high)/.test(text);
};

const calcBusFactorEstimate = (commits) => {
  const counts = new Map();
  for (const commit of commits) {
    const key =
      commit.author?.login ||
      commit.commit?.author?.email ||
      commit.commit?.author?.name ||
      "unknown";
    counts.set(key, (counts.get(key) || 0) + 1);
  }

  const total = Array.from(counts.values()).reduce((sum, value) => sum + value, 0);
  if (total === 0) {
    return null;
  }

  const sorted = Array.from(counts.values()).sort((a, b) => b - a);
  let running = 0;
  for (let i = 0; i < sorted.length; i += 1) {
    running += sorted[i];
    if (running >= total * 0.5) {
      return i + 1;
    }
  }

  return sorted.length;
};

const getRepositoryMetadata = async (owner, repo) =>
  callGitHub(() => octokit.repos.get({ owner, repo }));

const getReadme = async (owner, repo) => {
  try {
    const { data } = await callGitHub(() => octokit.repos.getReadme({ owner, repo }));
    const fullReadme = decodeBase64(data.content);
    return fullReadme.slice(0, config.readmeMaxChars);
  } catch (error) {
    if (error.status === 404) {
      return "";
    }
    throw error;
  }
};

const getIssueComments = async (owner, repo) => {
  const { data } = await callGitHub(() =>
    octokit.issues.listForRepo({
      owner,
      repo,
      state: "all",
      sort: "updated",
      direction: "desc",
      per_page: 20,
    })
  );

  const comments = [];
  for (const issue of data) {
    if (issue.pull_request) {
      continue;
    }

    if (issue.body) {
      comments.push({
        type: "issue_body",
        number: issue.number,
        title: issue.title,
        author: issue.user?.login || "unknown",
        text: issue.body,
      });
    }

    if (comments.length >= config.issueCommentLimit) {
      break;
    }

    if (issue.comments > 0) {
      const issueComments = await callGitHub(() =>
        octokit.issues.listComments({
          owner,
          repo,
          issue_number: issue.number,
          per_page: Math.min(10, config.issueCommentLimit - comments.length),
        })
      );

      for (const comment of issueComments.data) {
        comments.push({
          type: "issue_comment",
          number: issue.number,
          title: issue.title,
          author: comment.user?.login || "unknown",
          text: comment.body || "",
        });

        if (comments.length >= config.issueCommentLimit) {
          break;
        }
      }
    }

    if (comments.length >= config.issueCommentLimit) {
      break;
    }
  }

  return comments;
};

const getReleaseSignals = async (owner, repo) => {
  try {
    const { data } = await callGitHub(() => octokit.repos.getLatestRelease({ owner, repo }));
    return {
      daysSinceLastRelease: daysBetween(data.published_at || data.created_at),
    };
  } catch (error) {
    if (error.status === 404) {
      return { daysSinceLastRelease: null };
    }
    throw error;
  }
};

const getCommitSignals = async (owner, repo) => {
  const now = Date.now();
  const since30 = new Date(now - 30 * 24 * 60 * 60 * 1000).toISOString();
  const since90 = new Date(now - 90 * 24 * 60 * 60 * 1000).toISOString();

  const [commits30, commits90] = await Promise.all([
    callGitHub(() =>
      octokit.repos.listCommits({ owner, repo, since: since30, per_page: 100 })
    ),
    callGitHub(() =>
      octokit.repos.listCommits({ owner, repo, since: since90, per_page: 100 })
    ),
  ]);

  return {
    commitsLast30Days: commits30.data.length,
    busFactorEstimate: calcBusFactorEstimate(commits90.data),
  };
};

const getIssueHealthSignals = async (owner, repo) => {
  const { data } = await callGitHub(() =>
    octokit.issues.listForRepo({
      owner,
      repo,
      state: "all",
      sort: "updated",
      direction: "desc",
      per_page: 30,
    })
  );

  const issues = data.filter((item) => !item.pull_request);
  const nowIso = new Date().toISOString();
  const openIssues = issues.filter((item) => item.state === "open");
  const closedIssues = issues.filter((item) => item.closed_at);

  const staleIssueCount = openIssues.filter(
    (item) => daysBetween(item.updated_at, nowIso) >= 90
  ).length;
  const openCriticalBugCount = openIssues.filter(isCriticalIssue).length;

  const closeDurations = closedIssues
    .map((item) => daysBetween(item.created_at, item.closed_at))
    .filter((value) => Number.isFinite(value));

  const firstResponseHours = [];
  for (const issue of issues.slice(0, 15)) {
    if (!issue.comments || issue.comments <= 0) {
      continue;
    }

    try {
      const { data: comments } = await callGitHub(() =>
        octokit.issues.listComments({
          owner,
          repo,
          issue_number: issue.number,
          per_page: 1,
          page: 1,
        })
      );

      if (comments.length > 0 && comments[0].created_at) {
        firstResponseHours.push(hoursBetween(issue.created_at, comments[0].created_at));
      }
    } catch (error) {
      if (!isRetryableGitHubError(error)) {
        throw error;
      }
    }
  }

  return {
    medianIssueFirstResponseHours: median(firstResponseHours),
    medianIssueCloseDays: median(closeDurations),
    staleIssueCount,
    openCriticalBugCount,
  };
};

const getBranchProtection = async (owner, repo, branch) => {
  try {
    const { data } = await callGitHub(() =>
      octokit.repos.getBranch({ owner, repo, branch })
    );
    return {
      branchProtectionEnabled: !!data.protected,
      requiredStatusChecksEnabled: !!data.protection?.required_status_checks,
    };
  } catch (error) {
    if ([403, 404].includes(error.status)) {
      return {
        branchProtectionEnabled: null,
        requiredStatusChecksEnabled: null,
      };
    }
    throw error;
  }
};

const getAlertCount = async (route, owner, repo) => {
  try {
    const { data } = await callGitHub(() =>
      octokit.request(route, { owner, repo, state: "open", per_page: 100 })
    );
    return Array.isArray(data) ? data.length : null;
  } catch (error) {
    if (error.status >= 400 && error.status < 500) {
      return null;
    }
    throw error;
  }
};

const getSecurityCompliance = async (owner, repo, metadata) => {
  const [branchProtection, dependabotOpenAlerts, codeScanningOpenAlerts, secretScanningOpenAlerts] =
    await Promise.all([
      getBranchProtection(owner, repo, metadata.defaultBranch),
      getAlertCount("GET /repos/{owner}/{repo}/dependabot/alerts", owner, repo),
      getAlertCount("GET /repos/{owner}/{repo}/code-scanning/alerts", owner, repo),
      getAlertCount("GET /repos/{owner}/{repo}/secret-scanning/alerts", owner, repo),
    ]);

  return {
    licenseSpdx: metadata.licenseSpdx || "NOASSERTION",
    ...branchProtection,
    dependabotOpenAlerts,
    codeScanningOpenAlerts,
    secretScanningOpenAlerts,
  };
};

const fetchGitHubContext = async ({ owner, repo }) => {
  let metadata;
  try {
    const { data } = await getRepositoryMetadata(owner, repo);
    metadata = {
      stars: data.stargazers_count ?? 0,
      forks: data.forks_count ?? 0,
      openIssues: data.open_issues_count ?? 0,
      defaultBranch: data.default_branch,
      licenseSpdx: data.license?.spdx_id || "NOASSERTION",
    };
  } catch (error) {
    if (error.status === 401) {
      throw new HttpError(
        401,
        "Invalid or expired GITHUB_TOKEN. Update backend .env and restart the server."
      );
    }
    if (error.status === 404) {
      throw new HttpError(404, `Repository ${owner}/${repo} was not found.`);
    }
    if (error.status === 403) {
      throw new HttpError(403, "GitHub API rate limited or access denied.");
    }
    throw new HttpError(502, "Failed to validate repository with GitHub API.");
  }

  try {
    const [readme, issueComments, releaseSignals, commitSignals, issueHealthSignals, securityCompliance] =
      await Promise.all([
      getReadme(owner, repo),
      getIssueComments(owner, repo),
      getReleaseSignals(owner, repo),
      getCommitSignals(owner, repo),
      getIssueHealthSignals(owner, repo),
      getSecurityCompliance(owner, repo, metadata),
    ]);

    return {
      readme,
      issueComments,
      repositoryStats: {
        stars: metadata.stars,
        forks: metadata.forks,
        openIssues: metadata.openIssues,
      },
      healthSignals: {
        ...releaseSignals,
        ...commitSignals,
        ...issueHealthSignals,
      },
      securityCompliance,
    };
  } catch (error) {
    if (error instanceof HttpError) {
      throw error;
    }
    if (error.status === 401) {
      throw new HttpError(
        401,
        "Invalid or expired GITHUB_TOKEN. Update backend .env and restart the server."
      );
    }
    if (error.status === 403) {
      throw new HttpError(403, "GitHub API rate limited or access denied.");
    }
    throw new HttpError(502, "Failed to fetch repository context from GitHub.");
  }
};

module.exports = { fetchGitHubContext };
