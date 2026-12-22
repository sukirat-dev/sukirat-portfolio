const ALLOWLISTED_SITES = [
  {
    id: "portfolio",
    name: "Sukirat Portfolio",
    url: "https://sukirat-portfolio.vercel.app/",
    kind: "Portfolio",
  },
  {
    id: "rudra",
    name: "Rudra Dance School",
    url: "https://rudra-dance-school.vercel.app/",
    kind: "Project",
  },
  {
    id: "sodhi",
    name: "Sodhi Growth Hub",
    url: "https://sodhi-growth-hub.vercel.app/",
    kind: "Project",
  },
  {
    id: "lifedrop",
    name: "LifeDrop",
    url: "https://life-drop-blood-donation-system.vercel.app/",
    kind: "Project",
  },
];

const CACHE_TTL_MS = 2 * 60 * 1000;
const MAX_HISTORY_ENTRIES = 24;

let cachedCheck = null;
let cachedAtMs = 0;
const historyEntries = [];

async function checkSingleSite(site) {
  const checkedAt = new Date().toISOString();
  const started = performance.now();

  try {
    let response = await fetch(site.url, {
      method: "HEAD",
      redirect: "follow",
      signal: AbortSignal.timeout(5000),
    });

    if (response.status === 405 || response.status === 403) {
      response = await fetch(site.url, {
        method: "GET",
        redirect: "follow",
        signal: AbortSignal.timeout(5000),
      });
    }

    const latencyMs = Math.max(1, Math.round(performance.now() - started));
    const httpCode = response.status;
    let status = "up";
    if (httpCode >= 400) {
      status = "down";
    } else if (latencyMs >= 2500) {
      status = "slow";
    }

    return {
      id: site.id,
      name: site.name,
      url: site.url,
      kind: site.kind,
      status,
      httpCode,
      latencyMs,
      checkedAt,
    };
  } catch (err) {
    const latencyMs = Math.max(1, Math.round(performance.now() - started));
    return {
      id: site.id,
      name: site.name,
      url: site.url,
      kind: site.kind,
      status: "down",
      httpCode: 0,
      latencyMs,
      error: err?.name === "TimeoutError" ? "Timeout" : "Unreachable",
      checkedAt,
    };
  }
}

async function checkAllowlistedUptime({ force = false } = {}) {
  const now = Date.now();
  if (!force && cachedCheck && now - cachedAtMs < CACHE_TTL_MS) {
    return {
      ...cachedCheck,
      cached: true,
      history: historyEntries.slice(0, MAX_HISTORY_ENTRIES),
    };
  }

  const sites = await Promise.all(ALLOWLISTED_SITES.map(checkSingleSite));
  const healthyCount = sites.filter((s) => s.status === "up").length;
  const slowCount = sites.filter((s) => s.status === "slow").length;
  const downCount = sites.filter((s) => s.status === "down").length;
  const responding = sites.filter((s) => s.httpCode > 0);
  const avgLatencyMs =
    responding.length > 0
      ? Math.round(responding.reduce((acc, s) => acc + s.latencyMs, 0) / responding.length)
      : 0;

  const summary = {
    monitoredSites: sites.length,
    healthyCount,
    slowCount,
    downCount,
    avgLatencyMs,
    checkedAt: new Date().toISOString(),
  };

  for (const s of sites) {
    historyEntries.unshift({
      name: s.name,
      status: s.status,
      httpCode: s.httpCode,
      latencyMs: s.latencyMs,
      checkedAt: s.checkedAt,
    });
  }
  if (historyEntries.length > MAX_HISTORY_ENTRIES) {
    historyEntries.length = MAX_HISTORY_ENTRIES;
  }

  cachedCheck = { summary, sites };
  cachedAtMs = Date.now();

  return {
    summary,
    sites,
    cached: false,
    history: historyEntries.slice(0, MAX_HISTORY_ENTRIES),
  };
}

function getCachedUptimeSummary() {
  return cachedCheck
    ? {
        summary: cachedCheck.summary,
        sites: cachedCheck.sites,
        cached: true,
      }
    : null;
}

module.exports = {
  ALLOWLISTED_SITES,
  checkAllowlistedUptime,
  getCachedUptimeSummary,
};

