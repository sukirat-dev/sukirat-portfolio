(() => {
  const EXCLUDE_KEY = "portfolio_exclude_analytics";
  const FIRST_UTM_KEY = "portfolio_first_utm";
  const TRACK_ENDPOINT = "/api/analytics/track";
  const HEARTBEAT_MS = 60000;
  const WHATSAPP_NUMBER = "917814947110";
  const SECTION_IDS = ["home", "about", "skills", "projects", "journey", "certifications", "contact"];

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
    /bot|crawler|spider|headless|puppeteer|playwright|lighthouse|pagespeed/i.test(navigator.userAgent || "")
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

  function getFirstTouchUtms() {
    let urlUtms = { utmSource: "", utmMedium: "", utmCampaign: "" };
    try {
      const params = new URLSearchParams(window.location.search);
      urlUtms = {
        utmSource: (params.get("utm_source") || "").trim().slice(0, 80),
        utmMedium: (params.get("utm_medium") || "").trim().slice(0, 80),
        utmCampaign: (params.get("utm_campaign") || "").trim().slice(0, 80),
      };
    } catch (_) {
      // Ignore query parse error
    }

    try {
      const savedRaw = sessionStorage.getItem(FIRST_UTM_KEY);
      if (savedRaw) {
        const saved = JSON.parse(savedRaw);
        if (saved && (saved.utmSource || saved.utmMedium || saved.utmCampaign)) {
          return {
            utmSource: String(saved.utmSource || "").slice(0, 80),
            utmMedium: String(saved.utmMedium || "").slice(0, 80),
            utmCampaign: String(saved.utmCampaign || "").slice(0, 80),
          };
        }
      }
      if (urlUtms.utmSource || urlUtms.utmMedium || urlUtms.utmCampaign) {
        sessionStorage.setItem(FIRST_UTM_KEY, JSON.stringify(urlUtms));
      }
    } catch (_) {
      // Ignore storage error
    }
    return urlUtms;
  }

  function formatSourceLabel(raw) {
    const clean = String(raw || "").trim();
    if (!clean) return "";
    const lower = clean.toLowerCase();
    if (lower === "linkedin") return "LinkedIn";
    if (lower === "github") return "GitHub";
    if (lower === "instagram") return "Instagram";
    if (lower === "resume") return "Resume";
    if (lower === "google") return "Google";
    return clean.charAt(0).toUpperCase() + clean.slice(1);
  }

  function getCurrentPath() {
    const path = window.location.pathname || "/";
    const hash = window.location.hash || "";
    return `${path}${hash}`.slice(0, 120);
  }

  const sessionId = getDailySessionId();
  const utms = getFirstTouchUtms();

  window.__portfolioAttribution = {
    utms,
    getSourceLabel() {
      if (utms.utmSource) {
        return utms.utmCampaign
          ? `${formatSourceLabel(utms.utmSource)} (${utms.utmCampaign})`
          : formatSourceLabel(utms.utmSource);
      }
      if (document.referrer) {
        try {
          return new URL(document.referrer).hostname;
        } catch (_) {
          return "";
        }
      }
      return "Direct";
    },
  };

  function updateSmartWhatsappLinks() {
    const viaName = formatSourceLabel(utms.utmSource);
    const text = viaName
      ? `Hi Sukirat! I visited your portfolio (via ${viaName}) and would like to discuss a project.`
      : "Hi Sukirat! I visited your portfolio and would like to discuss a project.";
    const waUrl = `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(text)}`;
    document.querySelectorAll('a[href*="wa.me/"]').forEach((link) => {
      link.setAttribute("href", waUrl);
    });
  }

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
      sectionId: extra.sectionId || "",
      scrollMilestone: extra.scrollMilestone,
      dwellMs: extra.dwellMs,
      lcpMs: extra.lcpMs,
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
        eventType: "resume_download",
        clickTarget: anchor.hasAttribute("download") ? "cv_download" : "cv_view",
      };
    }
    return null;
  }

  // Adapt WhatsApp pre-filled links & fire initial pageview
  updateSmartWhatsappLinks();
  sendEvent("pageview");

  // Scroll depth milestones (once per session per milestone)
  const sentScrollMilestones = new Set();
  function checkScrollMilestones() {
    const doc = document.documentElement;
    const maxScroll = Math.max(1, doc.scrollHeight - window.innerHeight);
    const pct = Math.min(100, Math.round((window.scrollY / maxScroll) * 100));
    for (const milestone of [25, 50, 75, 100]) {
      if (pct >= milestone && !sentScrollMilestones.has(milestone)) {
        sentScrollMilestones.add(milestone);
        sendEvent("scroll_depth", { scrollMilestone: milestone });
      }
    }
  }
  window.addEventListener("scroll", checkScrollMilestones, { passive: true });

  // Section visibility & approximate dwell time via IntersectionObserver
  const seenSections = new Set();
  const activeSectionStarts = new Map();

  function flushSectionDwell(sectionId) {
    const started = activeSectionStarts.get(sectionId);
    if (!started) return;
    activeSectionStarts.delete(sectionId);
    const dwellMs = Math.round(Date.now() - started);
    if (dwellMs >= 1000) {
      sendEvent("section_dwell", { sectionId, dwellMs: Math.min(3600000, dwellMs), path: `/#${sectionId}` }, true);
    }
  }

  if (typeof IntersectionObserver === "function") {
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const secId = entry.target?.id;
          if (!secId) continue;
          if (entry.isIntersecting) {
            if (!seenSections.has(secId)) {
              seenSections.add(secId);
              sendEvent("section_view", { sectionId: secId, path: `/#${secId}` });
            }
            if (!activeSectionStarts.has(secId)) {
              activeSectionStarts.set(secId, Date.now());
            }
          } else {
            flushSectionDwell(secId);
          }
        }
      },
      { threshold: 0.35 }
    );

    SECTION_IDS.forEach((id) => {
      const el = document.getElementById(id);
      if (el) observer.observe(el);
    });
  }

  // Track contact form start (first focus) & submission
  let formStartedSent = false;
  const contactForm = document.getElementById("contact-form");
  contactForm?.addEventListener("focusin", () => {
    if (formStartedSent) return;
    formStartedSent = true;
    sendEvent("form_start", { sectionId: "contact", path: "/#contact" });
  });

  window.addEventListener("portfolio:contact-submitted", () => {
    sendEvent("form_submit", { clickTarget: "contact_form", sectionId: "contact", path: "/#contact" }, true);
  });

  // Track outbound project, WhatsApp, CV, and nav anchor clicks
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

  // Feature-guarded Largest Contentful Paint (LCP)
  let latestLcpMs = 0;
  let lcpSent = false;
  if (typeof PerformanceObserver === "function") {
    try {
      const po = new PerformanceObserver((list) => {
        const entries = list.getEntries();
        const last = entries[entries.length - 1];
        if (last && Number.isFinite(last.startTime) && last.startTime > 0) {
          latestLcpMs = Math.round(last.startTime);
        }
      });
      po.observe({ type: "largest-contentful-paint", buffered: true });
    } catch (_) {
      // Browser does not support LCP entry type
    }
  }

  function flushExitTelemetry() {
    for (const secId of Array.from(activeSectionStarts.keys())) {
      flushSectionDwell(secId);
    }
    if (!lcpSent && latestLcpMs > 0) {
      lcpSent = true;
      sendEvent("lcp_metric", { lcpMs: latestLcpMs }, true);
    }
  }

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      flushExitTelemetry();
    }
  });
  window.addEventListener("pagehide", flushExitTelemetry);

  // Periodic heartbeat while tab is visible for Live Visitors
  setInterval(() => {
    if (document.visibilityState === "visible") {
      sendEvent("heartbeat");
    }
  }, HEARTBEAT_MS);
})();
