(() => {
  const FRAME_COUNT = 192;
  const FRAME_DIR = "frames";
  const SMOOTHING_SPEED = 14; // Higher = tighter tracking, lower = heavier inertia
  const MAX_DPR = 2;

  const sequenceEl = document.querySelector(".scroll-sequence");
  const canvas = document.getElementById("frame-canvas");
  const ctx = canvas.getContext("2d", { alpha: false });
  const beatEls = Array.from(document.querySelectorAll(".hero-beat"));
  const scrollHintEl = document.getElementById("scroll-hint");

  const reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");

  // Scroll windows [fadeInStart, fullStart, fullEnd, fadeOutEnd] synchronized with video progress [0..1]
  const BEAT_WINDOWS = [
    [0.0, 0.0, 0.21, 0.265],
    [0.245, 0.30, 0.46, 0.515],
    [0.495, 0.55, 0.71, 0.765],
    [0.745, 0.80, 1.0, 1.0],
  ];

  const frames = new Array(FRAME_COUNT);
  const loaded = new Array(FRAME_COUNT).fill(false);

  let viewportWidth = 0;
  let viewportHeight = 0;
  let targetFrame = 0;
  let currentFrame = 0;
  let lastDrawnIndex = -1;
  let lastTextProgress = -1;
  let lastTimestamp = performance.now();
  let rafId = 0;

  function frameSrc(index) {
    const num = String(index + 1).padStart(4, "0");
    return `${FRAME_DIR}/frame_${num}.jpg`;
  }

  function resizeCanvas() {
    const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
    viewportWidth = window.innerWidth;
    viewportHeight = window.innerHeight;

    canvas.width = Math.round(viewportWidth * dpr);
    canvas.height = Math.round(viewportHeight * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";

    // Force redraw of the current frame at the new dimensions.
    lastDrawnIndex = -1;
    renderFrame(Math.round(currentFrame));
  }

  function getNearestLoadedIndex(desiredIndex) {
    if (loaded[desiredIndex]) return desiredIndex;
    for (let offset = 1; offset < FRAME_COUNT; offset++) {
      const prev = desiredIndex - offset;
      if (prev >= 0 && loaded[prev]) return prev;
      const next = desiredIndex + offset;
      if (next < FRAME_COUNT && loaded[next]) return next;
    }
    return -1;
  }

  function drawImageCover(img) {
    const imgWidth = img.naturalWidth;
    const imgHeight = img.naturalHeight;
    if (!imgWidth || !imgHeight) return;

    const scale = Math.max(viewportWidth / imgWidth, viewportHeight / imgHeight);
    const drawWidth = imgWidth * scale;
    const drawHeight = imgHeight * scale;
    const offsetX = (viewportWidth - drawWidth) * 0.5;
    const offsetY = (viewportHeight - drawHeight) * 0.5;

    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, viewportWidth, viewportHeight);
    ctx.drawImage(img, offsetX, offsetY, drawWidth, drawHeight);
  }

  function smoothstep(edge0, edge1, x) {
    if (edge1 <= edge0) return x >= edge1 ? 1 : 0;
    const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
    return t * t * (3 - 2 * t);
  }

  function renderHeroBeats(progress) {
    if (Math.abs(progress - lastTextProgress) < 0.0002) return;
    lastTextProgress = progress;

    const reduceMotion = reducedMotionQuery.matches;

    for (let i = 0; i < beatEls.length; i++) {
      const el = beatEls[i];
      const [inStart, fullStart, fullEnd, outEnd] = BEAT_WINDOWS[i];

      let opacity = 0;
      let translateY = 0;

      if (progress >= inStart && progress <= outEnd) {
        const enter = inStart === fullStart ? 1 : smoothstep(inStart, fullStart, progress);
        const leave = fullEnd === outEnd ? 1 : 1 - smoothstep(fullEnd, outEnd, progress);
        opacity = Math.min(enter, leave);

        if (!reduceMotion) {
          if (enter < 1) {
            translateY = (1 - enter) * 16;
          } else if (leave < 1) {
            translateY = -(1 - leave) * 12;
          }
        }
      }

      el.style.opacity = opacity.toFixed(4);
      el.style.visibility = opacity > 0.005 ? "visible" : "hidden";
      if (!reduceMotion) {
        el.style.transform = `translate3d(0, ${translateY.toFixed(2)}px, 0)`;
      }
    }

    if (scrollHintEl) {
      const hintOpacity = 1 - smoothstep(0.015, 0.1, progress);
      scrollHintEl.style.opacity = hintOpacity.toFixed(3);
    }
  }

  function renderFrame(index) {
    const clamped = Math.max(0, Math.min(FRAME_COUNT - 1, index));
    const readyIndex = getNearestLoadedIndex(clamped);
    if (readyIndex === -1) return;

    if (readyIndex === lastDrawnIndex) return;
    drawImageCover(frames[readyIndex]);
    lastDrawnIndex = readyIndex;
  }

  function scheduleTick() {
    if (rafId) return;
    lastTimestamp = performance.now();
    rafId = requestAnimationFrame(tick);
  }

  function updateTargetFromScroll() {
    const rect = sequenceEl.getBoundingClientRect();
    const scrollable = sequenceEl.offsetHeight - window.innerHeight;
    if (scrollable <= 0) {
      targetFrame = 0;
    } else {
      const progress = Math.max(0, Math.min(1, -rect.top / scrollable));
      targetFrame = progress * (FRAME_COUNT - 1);
    }
    scheduleTick();
  }

  function tick(now) {
    rafId = 0;
    const dt = Math.min((now - lastTimestamp) / 1000, 0.1);
    lastTimestamp = now;

    if (reducedMotionQuery.matches) {
      currentFrame = targetFrame;
    } else {
      const factor = 1 - Math.exp(-SMOOTHING_SPEED * dt);
      currentFrame += (targetFrame - currentFrame) * factor;
      if (Math.abs(targetFrame - currentFrame) < 0.001) {
        currentFrame = targetFrame;
      }
    }

    renderFrame(Math.round(currentFrame));
    renderHeroBeats(currentFrame / (FRAME_COUNT - 1));

    if (currentFrame !== targetFrame) {
      rafId = requestAnimationFrame(tick);
    }
  }

  function loadFrame(index) {
    if (frames[index]) return Promise.resolve();
    return new Promise((resolve) => {
      const img = new Image();
      img.decoding = "async";
      img.src = frameSrc(index);

      const markReady = () => {
        loaded[index] = true;
        if (index === Math.round(currentFrame) || lastDrawnIndex === -1) {
          lastDrawnIndex = -1;
          renderFrame(Math.round(currentFrame));
        }
        resolve();
      };

      img.addEventListener("load", () => {
        if (typeof img.decode === "function") {
          img.decode().then(markReady, markReady);
        } else {
          markReady();
        }
      });

      img.addEventListener("error", () => resolve());
      frames[index] = img;
    });
  }

  async function preloadAllFrames() {
    // Load first frame immediately for instant first paint.
    await loadFrame(0);

    // Build priority order: coarse stride first (every 8th frame), then remaining frames.
    const order = [];
    const seen = new Set([0]);
    for (let step = 8; step >= 1; step = Math.floor(step / 2)) {
      for (let i = 0; i < FRAME_COUNT; i += step) {
        if (!seen.has(i)) {
          seen.add(i);
          order.push(i);
        }
      }
    }

    // Load in bounded concurrent batches so the browser decodes smoothly without stalling.
    const CONCURRENCY = 8;
    let cursor = 0;

    async function worker() {
      while (cursor < order.length) {
        const nextIndex = order[cursor++];
        await loadFrame(nextIndex);
      }
    }

    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  }

  function initNavigation() {
    const navbar = document.getElementById("navbar");
    const homeSection = document.getElementById("home");
    const navToggle = document.getElementById("nav-toggle");
    const mobileMenu = document.getElementById("mobile-menu");
    const navLinks = Array.from(document.querySelectorAll("[data-nav-section]"));

    function closeMobileMenu() {
      if (!navToggle || !mobileMenu) return;
      navToggle.setAttribute("aria-expanded", "false");
      mobileMenu.classList.remove("is-open");
      mobileMenu.setAttribute("aria-hidden", "true");
    }

    if (navToggle && mobileMenu) {
      navToggle.addEventListener("click", () => {
        const isOpen = navToggle.getAttribute("aria-expanded") === "true";
        navToggle.setAttribute("aria-expanded", String(!isOpen));
        mobileMenu.classList.toggle("is-open", !isOpen);
        mobileMenu.setAttribute("aria-hidden", String(isOpen));
      });

      window.addEventListener("keydown", (event) => {
        if (event.key === "Escape") closeMobileMenu();
      });
    }

    function scrollToSection(selector) {
      const behavior = reducedMotionQuery.matches ? "auto" : "smooth";
      if (selector === "#home") {
        window.scrollTo({ top: 0, behavior });
        return;
      }
      const target = document.querySelector(selector);
      if (target) {
        target.scrollIntoView({ behavior, block: "start" });
      }
    }

    document.querySelectorAll("[data-nav-section], [data-scroll-target]").forEach((el) => {
      el.addEventListener("click", (event) => {
        const selector = el.getAttribute("data-scroll-target") || el.getAttribute("href");
        if (!selector || !selector.startsWith("#")) return;
        event.preventDefault();
        closeMobileMenu();
        scrollToSection(selector);
      });
    });

    // Section-based scroll spy using actual section container boundaries (#home treated as one full section)
    const sectionIds = ["home", "about", "skills", "projects", "journey", "contact"];
    const sections = sectionIds
      .map((id) => document.getElementById(id))
      .filter(Boolean);

    let lastActiveId = "";
    let lastPastHome = null;

    function syncNavbarBackground() {
      if (!navbar || !homeSection) return;
      const navbarHeight = navbar.offsetHeight || 72;
      const pastHome = homeSection.getBoundingClientRect().bottom <= navbarHeight;
      if (pastHome === lastPastHome) return;
      lastPastHome = pastHome;
      navbar.classList.toggle("is-past-home", pastHome);
    }

    function setActiveNav(id) {
      if (id === lastActiveId) return;
      lastActiveId = id;
      navLinks.forEach((link) => {
        link.classList.toggle("is-active", link.getAttribute("data-nav-section") === id);
      });
    }

    function updateActiveSectionFromBounds() {
      syncNavbarBackground();

      const anchorY = window.innerHeight * 0.42;
      let currentId = "home";

      const atBottom =
        window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 4;
      if (atBottom) {
        setActiveNav("contact");
        return;
      }

      for (const sec of sections) {
        const rect = sec.getBoundingClientRect();
        if (rect.top <= anchorY) {
          currentId = sec.id;
        }
      }

      setActiveNav(currentId);
    }

    if ("IntersectionObserver" in window) {
      const spyObserver = new IntersectionObserver(
        () => {
          updateActiveSectionFromBounds();
        },
        {
          root: null,
          rootMargin: "-40% 0px -45% 0px",
          threshold: [0, 0.05, 0.25],
        }
      );

      sections.forEach((sec) => spyObserver.observe(sec));
    }

    window.addEventListener("scroll", updateActiveSectionFromBounds, { passive: true });
    window.addEventListener("resize", updateActiveSectionFromBounds, { passive: true });
    updateActiveSectionFromBounds();
  }

  function initSectionReveals() {
    const revealEls = Array.from(document.querySelectorAll("[data-reveal]"));
    if (!revealEls.length) return;

    if (reducedMotionQuery.matches || !("IntersectionObserver" in window)) {
      revealEls.forEach((el) => el.classList.add("is-visible"));
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        let stagger = 0;
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          entry.target.style.setProperty("--reveal-delay", `${Math.min(stagger * 70, 280)}ms`);
          entry.target.classList.add("is-visible");
          observer.unobserve(entry.target);
          stagger++;
        });
      },
      { threshold: 0.12, rootMargin: "0px 0px -40px 0px" }
    );

    revealEls.forEach((el) => observer.observe(el));
  }

  function initScrollDecor() {
    const timelineEl = document.getElementById("journey-timeline");
    const timelineFillEl = document.getElementById("timeline-fill");
    const parallaxEls = Array.from(document.querySelectorAll("[data-parallax]"));

    function updateDecor() {
      if (timelineEl && timelineFillEl) {
        const rect = timelineEl.getBoundingClientRect();
        const triggerY = window.innerHeight * 0.72;
        const progress = Math.max(0, Math.min(1, (triggerY - rect.top) / rect.height));
        timelineFillEl.style.height = `${(progress * 100).toFixed(1)}%`;
      }

      if (!reducedMotionQuery.matches) {
        const vh = window.innerHeight;
        for (const el of parallaxEls) {
          const parent = el.parentElement;
          if (!parent) continue;
          const rect = parent.getBoundingClientRect();
          if (rect.bottom < 0 || rect.top > vh) continue;
          const factor = parseFloat(el.getAttribute("data-parallax") || "0");
          const centerOffset = rect.top + rect.height * 0.5 - vh * 0.5;
          el.style.transform = `translate3d(0, ${(centerOffset * factor).toFixed(1)}px, 0)`;
        }
      }
    }

    window.addEventListener("scroll", updateDecor, { passive: true });
    window.addEventListener("resize", updateDecor, { passive: true });
    updateDecor();
  }

  function initInteractiveCards() {
    const projectToast = document.getElementById("project-toast");
    document.querySelectorAll("[data-placeholder-action]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!projectToast) return;
        const message = btn.getAttribute("data-placeholder-action");
        projectToast.textContent = `${message} — update this placeholder card in index.html when ready.`;
      });
    });

    if (reducedMotionQuery.matches || !window.matchMedia("(pointer: fine)").matches) {
      return;
    }

    document.querySelectorAll("[data-tilt]").forEach((card) => {
      card.addEventListener("mousemove", (event) => {
        const rect = card.getBoundingClientRect();
        const px = (event.clientX - rect.left) / rect.width - 0.5;
        const py = (event.clientY - rect.top) / rect.height - 0.5;
        const rotateX = (-py * 5).toFixed(2);
        const rotateY = (px * 5).toFixed(2);
        card.style.transform = `perspective(900px) rotateX(${rotateX}deg) rotateY(${rotateY}deg) translateY(-3px)`;
      });

      card.addEventListener("mouseleave", () => {
        card.style.transform = "";
      });
    });
  }

  function initContactForm() {
    const form = document.getElementById("contact-form");
    const statusEl = document.getElementById("form-status");
    const submitBtn = document.getElementById("contact-submit");
    const submitLabel = submitBtn?.querySelector(".btn-label");
    const honeypotInput = document.getElementById("contact-website");
    if (!form || !statusEl || !submitBtn) return;

    let isSubmitting = false;

    const fields = [
      {
        key: "name",
        input: document.getElementById("contact-name"),
        error: document.getElementById("error-name"),
        validate: (val) => (val.trim().length >= 2 ? "" : "Please enter your name (at least 2 characters)."),
      },
      {
        key: "email",
        input: document.getElementById("contact-email"),
        error: document.getElementById("error-email"),
        validate: (val) =>
          /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val.trim()) ? "" : "Please enter a valid email address.",
      },
      {
        key: "phone",
        input: document.getElementById("contact-phone"),
        error: document.getElementById("error-phone"),
        validate: (val) => {
          const trimmed = val.trim();
          if (!trimmed) {
            return "Please enter a valid WhatsApp / phone number.";
          }
          const digits = trimmed.replace(/\D/g, "").replace(/^0+/, "");
          return digits.length >= 10 && digits.length <= 15
            ? ""
            : "Please enter a valid WhatsApp / phone number.";
        },
      },
      {
        key: "subject",
        input: document.getElementById("contact-subject"),
        error: document.getElementById("error-subject"),
        validate: (val) => (val.trim().length >= 3 ? "" : "Please enter a subject (at least 3 characters)."),
      },
      {
        key: "message",
        input: document.getElementById("contact-message"),
        error: document.getElementById("error-message"),
        validate: (val) => (val.trim().length >= 10 ? "" : "Please enter a message (at least 10 characters)."),
      },
    ];

    function setStatus(text, type) {
      statusEl.classList.remove("is-info", "is-error");
      if (type) statusEl.classList.add(type);
      statusEl.textContent = text;
    }

    function setLoading(loading) {
      isSubmitting = loading;
      submitBtn.disabled = loading;
      submitBtn.classList.toggle("is-loading", loading);
      if (submitLabel) {
        submitLabel.textContent = loading ? "Sending..." : "Send Message";
      }
    }

    fields.forEach(({ input, error }) => {
      if (!input || !error) return;
      input.addEventListener("input", () => {
        input.closest(".form-field")?.classList.remove("has-error");
        error.textContent = "";
      });
    });

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (isSubmitting) return;

      let isValid = true;
      for (const { input, error, validate } of fields) {
        if (!input || !error) continue;
        const message = validate(input.value);
        const wrapper = input.closest(".form-field");
        if (message) {
          isValid = false;
          wrapper?.classList.add("has-error");
          error.textContent = message;
        } else {
          wrapper?.classList.remove("has-error");
          error.textContent = "";
        }
      }

      if (!isValid) {
        setStatus("Please fix the highlighted fields before submitting.", "is-error");
        return;
      }

      setLoading(true);
      setStatus("Sending your enquiry...", "is-info");

      try {
        const phoneInput = document.getElementById("contact-phone");
        const payload = {
          name: fields[0].input.value.trim(),
          email: fields[1].input.value.trim(),
          phone: phoneInput ? phoneInput.value.trim() : "",
          subject: fields[3].input.value.trim(),
          message: fields[4].input.value.trim(),
          website: honeypotInput ? honeypotInput.value : "",
          source: window.__portfolioAttribution?.getSourceLabel?.() || "",
        };

        const response = await fetch("/api/contact", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify(payload),
        });

        const data = await response.json().catch(() => ({}));

        if (!response.ok || !data.ok) {
          if (data?.errors && typeof data.errors === "object") {
            for (const { key, input, error } of fields) {
              if (data.errors[key] && input && error) {
                input.closest(".form-field")?.classList.add("has-error");
                error.textContent = data.errors[key];
              }
            }
          }
          setStatus(
            data?.error || "Unable to submit your enquiry right now. Please try again later.",
            "is-error"
          );
          return;
        }

        form.reset();
        setStatus("Thank you! Your message has been received and saved.", "is-info");
        window.dispatchEvent(new CustomEvent("portfolio:contact-submitted"));
      } catch (_) {
        setStatus(
          "Could not reach the server. Please verify the Express backend is running and try again.",
          "is-error"
        );
      } finally {
        setLoading(false);
      }
    });
  }

  function initThemeToggle() {
    const toggleBtn = document.getElementById("theme-toggle");
    const root = document.documentElement;
    const STORAGE_KEY = "portfolio-theme";

    function applyTheme(theme) {
      const next = theme === "light" ? "light" : "dark";
      root.setAttribute("data-theme", next);

      if (toggleBtn) {
        const label = next === "light" ? "Switch to dark mode" : "Switch to light mode";
        toggleBtn.setAttribute("aria-label", label);
        toggleBtn.setAttribute("title", label);
        toggleBtn.setAttribute("aria-pressed", String(next === "light"));
      }

      try {
        localStorage.setItem(STORAGE_KEY, next);
      } catch (_) {
        // Ignore storage restrictions in private browsing
      }
    }

    let initialTheme = root.getAttribute("data-theme") || "dark";
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      if (stored === "light" || stored === "dark") {
        initialTheme = stored;
      }
    } catch (_) {
      // Ignore storage errors
    }

    applyTheme(initialTheme);

    if (toggleBtn) {
      toggleBtn.addEventListener("click", () => {
        const current = root.getAttribute("data-theme") === "light" ? "light" : "dark";
        applyTheme(current === "light" ? "dark" : "light");
      });
    }
  }

  function initPreloader() {
    const preloader = document.getElementById("preloader");
    if (!preloader) {
      document.documentElement.classList.remove("is-preloading");
      document.body.classList.remove("is-preloading");
      return;
    }

    const counterEl = document.getElementById("preloader-counter");
    const barFillEl = document.getElementById("preloader-bar-fill");
    const subEl = document.getElementById("preloader-sub");
    const statusBadgeEl = document.getElementById("preloader-status-badge");
    const statusWrapEl = document.getElementById("preloader-status-wrap");

    const DURATION_MS = reducedMotionQuery.matches ? 250 : 2000;
    const HOLD_AT_COMPLETE_MS = 250;
    const CURTAIN_DURATION_MS = 950;
    const startTime = performance.now();
    let finished = false;

    function finishReveal() {
      if (finished) return;
      finished = true;
      document.documentElement.classList.remove("is-preloading");
      document.body.classList.remove("is-preloading");
      preloader.style.display = "none";
      preloader.style.pointerEvents = "none";
    }

    function updateProgress(now) {
      const elapsed = now - startTime;
      const raw = Math.max(0, Math.min(1, elapsed / DURATION_MS));
      const eased = raw < 1 ? 1 - Math.pow(1 - raw, 2.2) : 1;
      const pct = Math.round(eased * 100);

      if (counterEl) counterEl.textContent = `${pct}%`;
      if (barFillEl) barFillEl.style.width = `${(eased * 100).toFixed(2)}%`;
      if (subEl) {
        subEl.textContent = `LOADING ASSETS • ESTABLISHING SECURE CONNECTION • ${pct}%`;
      }

      if (raw < 1) {
        requestAnimationFrame(updateProgress);
        return;
      }

      if (statusBadgeEl) statusBadgeEl.textContent = "STATUS: READY";
      if (statusWrapEl) statusWrapEl.classList.add("is-ready");

      setTimeout(() => {
        preloader.classList.add("is-leaving");
        preloader.addEventListener(
          "transitionend",
          (event) => {
            if (event.target === preloader && event.propertyName === "transform") {
              finishReveal();
            }
          },
          { once: true }
        );
        // Safety fallback in case transitionend doesn't fire (e.g. reduced motion)
        setTimeout(finishReveal, CURTAIN_DURATION_MS);
      }, HOLD_AT_COMPLETE_MS);
    }

    requestAnimationFrame(updateProgress);
  }

  function init() {
    initPreloader();
    resizeCanvas();
    updateTargetFromScroll();
    currentFrame = targetFrame;
    renderHeroBeats(currentFrame / (FRAME_COUNT - 1));
    initThemeToggle();
    initNavigation();
    initSectionReveals();
    initScrollDecor();
    initInteractiveCards();
    initContactForm();

    window.addEventListener("scroll", updateTargetFromScroll, { passive: true });
    window.addEventListener("resize", () => {
      resizeCanvas();
      updateTargetFromScroll();
    }, { passive: true });

    preloadAllFrames();
    scheduleTick();
  }

  window.addEventListener("pagehide", () => {
    if (rafId) cancelAnimationFrame(rafId);
  });

  init();
})();
