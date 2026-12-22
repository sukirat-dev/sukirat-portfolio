(() => {
  const EXCLUDE_KEY = "portfolio_exclude_analytics";
  const TRACK_ENDPOINT = "/api/analytics/track";
  const HEARTBEAT_MS = 60000;

  if (window.location.pathname.startsWith("/studio-analytics")) {
    return;
  }

  try {
    if (localStorage.getItem(EXCLUDE_KEY) === "1") {
      return;
    }
  } catch (_) {
    // Ignore storage access errors
  }

  if (
    navigator.webdriver ||
    /bot|crawler|spider|headless|puppeteer|playwright|lighthouse/i.test(navigator.userAgent || "")
  ) {
    return;
  }

  function getDailySessionId() {
    const dayKey = new Date().toISOString().slice(0, 10);
    const storageKey = `portfolio_sid_${dayKey}`;
    try {
      let existing = sessionStorage.getItem(storageKey);
      if (existing && /^[A-Za-z0-9_-]{8,64}$/.test(existing)) {
        return existing;
      }
      if (window.crypto && typeof window.crypto.randomUUID === "function") {
        existing = window.crypto.randomUUID().replace(/[^A-Za-z0-9_-]/g, "");
      } else {
        existing = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
      }
      sessionStorage.setItem(storageKey, existing);
      return existing;
    } catch (_) {
      return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
    }
  }

  function getUtmParams() {
    try {
      const params = new URLSearchParams(window.location.search);
      return {
        utmSource: (params.get("utm_source") || "").slice(0, 80),
        utmMedium: (params.get("utm_medium") || "").slice(0, 80),
        utmCampaign: (params.get("utm_campaign") || "").slice(0, 80),
      };
    } catch (_) {
      return { utmSource: "", utmMedium: "", utmCampaign: "" };
    }
  }

  function getCurrentPath() {
    const path = window.location.pathname || "/";
    const hash = window.location.hash || "";
    return `${path}${hash}`.slice(0, 120);
  }

  const sessionId = getDailySessionId();
  const utms = getUtmParams();

  function sendEvent(eventType, extra = {}, preferBeacon = false) {
    try {
      if (localStorage.getItem(EXCLUDE_KEY) === "1") return;
    } catch (_) {
      // Ignore storage access errors
    }

    const payload = JSON.stringify({
      eventType,
      sessionId,
      path: extra.path || getCurrentPath(),
      referrer: document.referrer || "",
      utmSource: utms.utmSource,
      utmMedium: utms.utmMedium,
      utmCampaign: utms.utmCampaign,
      projectName: extra.projectName || "",
      clickTarget: extra.clickTarget || "",
    });

    if (preferBeacon && typeof navigator.sendBeacon === "function") {
      try {
        const blob = new Blob([payload], { type: "application/json" });
        if (navigator.sendBeacon(TRACK_ENDPOINT, blob)) {
          return;
        }
      } catch (_) {
        // Fallback to keepalive fetch
      }
    }

    fetch(TRACK_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: payload,
      keepalive: true,
    }).catch(() => {});
  }

  function classifyAnchorClick(anchor) {
    const href = anchor.getAttribute("href") || "";
    if (!href) return null;

    if (href.includes("rudra-dance-school.vercel.app")) {
      return { eventType: "project_click", projectName: "Rudra Dance School", clickTarget: "live_demo" };
    }
    if (href.includes("RUDRA-DANCE-SCHOOL-")) {
      return { eventType: "project_click", projectName: "Rudra Dance School", clickTarget: "github" };
    }
    if (href.includes("sodhi-growth-hub.vercel.app")) {
      return { eventType: "project_click", projectName: "Sodhi Growth Hub", clickTarget: "live_demo" };
    }
    if (href.includes("sodhi-growth-hub-")) {
      return { eventType: "project_click", projectName: "Sodhi Growth Hub", clickTarget: "github" };
    }
    if (href.includes("life-drop-blood-donation-system.vercel.app")) {
      return { eventType: "project_click", projectName: "LifeDrop", clickTarget: "live_demo" };
    }
    if (href.includes("LifeDrop-Blood-Donation-System")) {
      return { eventType: "project_click", projectName: "LifeDrop", clickTarget: "github" };
    }
    if (href.includes("wa.me/")) {
      const inHero = Boolean(anchor.closest("#home"));
      return {
        eventType: "whatsapp_click",
        clickTarget: inHero ? "whatsapp_hero" : "whatsapp_contact",
      };
    }
    if (href.includes("Sukirat_Singh_Full_Stack_CV.pdf")) {
      return {
        eventType: "cv_click",
        clickTarget: anchor.hasAttribute("download") ? "cv_download" : "cv_view",
      };
    }
    return null;
  }

  // Initial pageview
  sendEvent("pageview");

  // Track navigation clicks within sections & external CTA/project clicks
  document.addEventListener("click", (event) => {
    const anchor = event.target?.closest?.("a");
    if (!anchor) return;

    const tracked = classifyAnchorClick(anchor);
    if (tracked) {
      sendEvent(tracked.eventType, tracked, true);
      return;
    }

    const navTarget = anchor.getAttribute("data-nav-section") || anchor.getAttribute("data-scroll-target");
    if (navTarget) {
      const nextPath = navTarget.startsWith("#") ? `/${navTarget}` : `/#${navTarget}`;
      sendEvent("heartbeat", { path: nextPath });
    }
  });

  window.addEventListener("portfolio:contact-submitted", () => {
    sendEvent("contact_submit", { clickTarget: "contact_form", path: "/#contact" }, true);
  });

  // Periodic heartbeat while tab is visible for Live Visitors
  setInterval(() => {
    if (document.visibilityState === "visible") {
      sendEvent("heartbeat");
    }
  }, HEARTBEAT_MS);
})();

