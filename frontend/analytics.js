(() => {
  const EXCLUDE_KEY = "portfolio_exclude_analytics";
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const bootScreen = document.getElementById("boot-screen");
  const loginScreen = document.getElementById("login-screen");
  const dashboardShell = document.getElementById("dashboard-shell");

  const credentialsView = document.getElementById("credentials-view");
  const loginForm = document.getElementById("login-form");
  const loginEmailInput = document.getElementById("login-email");
  const loginPasswordInput = document.getElementById("login-password");
  const togglePasswordBtn = document.getElementById("toggle-password");
  const loginErrorEl = document.getElementById("login-error");
  const loginSubmitBtn = document.getElementById("login-submit");
  const loginSubmitLabel = document.getElementById("login-submit-label");

  const otpView = document.getElementById("otp-view");
  const otpForm = document.getElementById("otp-form");
  const otpMaskedEmailEl = document.getElementById("otp-masked-email");
  const otpLiquidStage = document.getElementById("otp-liquid-stage");
  const otpLiquidCanvas = document.getElementById("otp-liquid-canvas");
  const otpFallbackStage = document.getElementById("otp-fallback-stage");
  const otpFbSlots = Array.from(document.querySelectorAll(".otp-fb-slot"));
  const otpFbCircle = document.getElementById("otp-fb-circle");
  const otpFbBeam = document.getElementById("otp-fb-beam");
  const otpFbCursor = document.getElementById("otp-fb-cursor");
  const otpSlotCells = Array.from(document.querySelectorAll(".otp-slot-cell"));
  const otpHiddenInput = document.getElementById("otp-hidden-input");
  const otpCheckPath = document.getElementById("otp-check-path");
  const otpVerifiedLabel = document.getElementById("otp-verified-label");
  const otpExpiryTimerEl = document.getElementById("otp-expiry-timer");
  const otpStatusEl = document.getElementById("otp-status");
  const otpErrorEl = document.getElementById("otp-error");
  const otpResendBtn = document.getElementById("otp-resend");
  const otpBackBtn = document.getElementById("otp-back");

  const sidebar = document.getElementById("sidebar");
  const sidebarBackdrop = document.getElementById("sidebar-backdrop");
  const menuTrigger = document.getElementById("menu-trigger");
  const sidebarClose = document.getElementById("sidebar-close");
  const sidebarTabs = Array.from(document.querySelectorAll(".sidebar-tab"));
  const tabPanels = Array.from(document.querySelectorAll(".tab-panel"));

  const rangeSelect = document.getElementById("range-select");
  const searchInput = document.getElementById("search-input");
  const onlineCountText = document.getElementById("online-count-text");
  const pageMeta = document.getElementById("page-meta");

  let activeTab = "overview";
  let currentRange = "30d";
  let currentQuery = "";
  let currentLeadStatus = "";
  let currentAuditFilter = "";
  let liveRefreshTimer = null;
  let searchDebounceTimer = null;

  let cachedOverviewData = null;
  let cachedLiveData = null;
  let cachedProjectsData = null;
  let cachedReferrersData = null;
  let cachedLeadsData = null;
  let cachedFunnelData = null;
  let cachedUptimeData = null;
  let cachedSecurityData = null;

  const TAB_TITLES = {
    overview: { crumb: "Overview", accent: "ANALYTICS" },
    live: { crumb: "Live Visitors", accent: "LIVE TRAFFIC" },
    funnel: { crumb: "Funnel & Speed", accent: "FUNNEL & LCP" },
    projects: { crumb: "Projects", accent: "PROJECTS" },
    referrers: { crumb: "Referrers", accent: "REFERRERS" },
    utm: { crumb: "UTM Builder", accent: "UTM BUILDER" },
    leads: { crumb: "Leads", accent: "LEADS CRM" },
    uptime: { crumb: "Uptime", accent: "SITE UPTIME" },
    security: { crumb: "Security", accent: "SECURITY" },
    settings: { crumb: "Settings", accent: "SETTINGS" },
  };

  let otpChallengeId = "";
  let otpExpiresAtMs = 0;
  let resendAvailableAtMs = 0;
  let resendsRemaining = 3;
  let otpLockedOut = false;
  let isVerifyingOtp = false;
  let otpResending = false;
  let otpTimerInterval = null;
  let otpAutoVerifyTimer = null;
  let otpResetErrorTimer = null;
  let otpCheckDrawTimer = null;
  let otpVerifiedLabelTimer = null;
  let otpSuccessTimer = null;
  let otpRequestSeq = 0;
  let otpCode = "";
  let otpInputFocused = false;

  function clearEl(el) {
    while (el.firstChild) {
      el.removeChild(el.firstChild);
    }
  }

  function formatRelativeTime(isoDate) {
    const ts = new Date(isoDate).getTime();
    if (!Number.isFinite(ts)) return "Just now";
    const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (diffSec < 60) return `${diffSec}s ago`;
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin}m ago`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return `${diffHr}h ago`;
    const diffDays = Math.floor(diffHr / 24);
    return `${diffDays}d ago`;
  }

  function formatShortDate(isoDay) {
    const d = new Date(`${isoDay}T00:00:00Z`);
    if (Number.isNaN(d.getTime())) return isoDay;
    return d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  }

  function animateCounter(el, targetValue) {
    if (!el) return;
    const end = Number(targetValue) || 0;
    if (reduceMotion) {
      el.textContent = end.toLocaleString("en-US");
      return;
    }

    const duration = 550;
    const start = performance.now();
    const initial = Number(el.dataset.lastVal || "0") || 0;
    el.dataset.lastVal = String(end);

    function frame(now) {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      const val = Math.round(initial + (end - initial) * eased);
      el.textContent = val.toLocaleString("en-US");
      if (t < 1) requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }

  function setKpiPill(el, change, isNewPeriod = false) {
    if (!el) return;
    if (isNewPeriod) {
      el.textContent = "New";
      el.classList.add("is-new");
      return;
    }
    el.classList.remove("is-new");
    if (change === null || change === undefined) {
      el.textContent = "All time";
      return;
    }
    const prefix = change > 0 ? "+" : "";
    el.textContent = `${prefix}${change}%`;
  }

  async function apiFetch(url, options = {}) {
    const res = await fetch(url, {
      credentials: "same-origin",
      headers: {
        Accept: "application/json",
        ...(options.body ? { "Content-Type": "application/json" } : {}),
        ...(options.headers || {}),
      },
      ...options,
    });

    if (res.status === 401 && !url.startsWith("/api/admin/login")) {
      showLogin();
      throw new Error("Unauthorized");
    }

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || "Request failed");
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  class Spring {
    constructor(initial = 0, stiffness = 240, damping = 22) {
      this.value = initial;
      this.target = initial;
      this.velocity = 0;
      this.stiffness = stiffness;
      this.damping = damping;
    }

    snap(val) {
      this.value = val;
      this.target = val;
      this.velocity = 0;
    }

    step(dt) {
      const clampedDt = Math.min(0.05, Math.max(0.001, dt));
      const force = (this.target - this.value) * this.stiffness;
      const accel = force - this.velocity * this.damping;
      this.velocity += accel * clampedDt;
      this.value += this.velocity * clampedDt;
      return this.value;
    }
  }

  function createLiquidOtpEngine() {
    let rafId = null;
    let running = false;
    let lastTs = 0;
    let elapsed = 0;
    let visualState = "idle"; // "idle" | "verifying" | "success" | "error"
    let width = 340;
    let height = 84;
    let pitch = 52;
    let dpr = 1;

    const slotsX = Array.from({ length: 6 }, () => new Spring(0, 220, 22));
    const slotsExpand = Array.from({ length: 6 }, () => new Spring(0, 260, 21));
    const circleOpen = new Spring(0, 210, 22);
    const verifyAlpha = new Spring(0, 220, 24);
    const successAlpha = new Spring(0, 220, 24);
    const errorGlow = new Spring(0, 200, 18);
    const shakeX = new Spring(0, 520, 14);
    const beamX = new Spring(170, 220, 22);
    const beamAlpha = new Spring(0, 200, 22);
    const cursorX = new Spring(40, 280, 24);
    const cursorAlpha = new Spring(0, 240, 24);

    let gl = null;
    let program = null;
    let uniforms = null;
    let useFallback = false;

    const VS_SOURCE = `
      attribute vec2 a_pos;
      void main() {
        gl_Position = vec4(a_pos, 0.0, 1.0);
      }
    `;

    const FS_SOURCE = `
      #ifdef GL_FRAGMENT_PRECISION_HIGH
      precision highp float;
      #else
      precision mediump float;
      #endif

      uniform vec2 u_resolution;
      uniform vec2 u_cssSize;
      uniform float u_dpr;
      uniform float u_time;
      uniform float u_pitch;
      uniform float u_slotsX[6];
      uniform float u_slotsExpand[6];
      uniform float u_circleOpen;
      uniform float u_verifyAlpha;
      uniform float u_successAlpha;
      uniform float u_errorGlow;
      uniform float u_shakeX;
      uniform float u_beamX;
      uniform float u_beamAlpha;
      uniform float u_cursorX;
      uniform float u_cursorAlpha;

      float sdRoundedBox(vec2 p, vec2 b, float r) {
        vec2 q = abs(p) - b + r;
        return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
      }

      float smin(float a, float b, float k) {
        float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
        return mix(b, a, h) - k * h * (1.0 - h);
      }

      float sceneSDF(vec2 p) {
        float d = 10000.0;
        float cy = u_cssSize.y * 0.5;
        float targetHalfW = max(u_pitch * 0.48, 16.0);

        for (int i = 0; i < 6; i++) {
          float ex = clamp(u_slotsExpand[i], 0.0, 1.25);
          float halfW = mix(4.2, targetHalfW, ex);
          float halfH = mix(4.2, 25.0, ex);
          float radius = mix(4.2, 12.5, ex);
          vec2 center = vec2(u_slotsX[i] + u_shakeX, cy);
          float boxD = sdRoundedBox(p - center, vec2(halfW, halfH), radius);
          d = smin(d, boxD, 12.0);
        }

        if (u_circleOpen > 0.01) {
          float cRad = 27.0 * u_circleOpen;
          vec2 cCenter = vec2(u_cssSize.x * 0.5 + u_shakeX, cy);
          float cD = length(p - cCenter) - cRad;
          d = smin(d, cD, 12.0);
        }

        return d;
      }

      vec2 sdfNormal(vec2 p) {
        float eps = 1.0;
        return normalize(vec2(
          sceneSDF(p + vec2(eps, 0.0)) - sceneSDF(p - vec2(eps, 0.0)),
          sceneSDF(p + vec2(0.0, eps)) - sceneSDF(p - vec2(0.0, eps))
        ));
      }

      void main() {
        vec2 p = vec2(gl_FragCoord.x / u_dpr, (u_resolution.y - gl_FragCoord.y) / u_dpr);
        float cy = u_cssSize.y * 0.5;
        float d = sceneSDF(p);

        vec3 gold = vec3(0.84, 0.72, 0.49);
        vec3 goldBright = vec3(0.95, 0.88, 0.72);
        vec3 emerald = vec3(0.204, 0.827, 0.600);
        vec3 crimson = vec3(0.85, 0.34, 0.31);
        vec3 rimTint = mix(gold, emerald, clamp(u_successAlpha, 0.0, 1.0));
        rimTint = mix(rimTint, crimson, clamp(u_errorGlow, 0.0, 1.0));

        float fillMask = 1.0 - smoothstep(-0.75, 0.75, d);
        vec3 color = vec3(0.0);
        float alpha = 0.0;

        if (fillMask > 0.001) {
          vec2 n = sdfNormal(p);
          float edgeDist = abs(d);
          float topFresnel = clamp(-n.y, 0.0, 1.0) * exp(-edgeDist * 0.48);
          float borderGlow = exp(-edgeDist * 0.55);

          float gradY = clamp(1.0 - (p.y - (cy - 27.0)) / 54.0, 0.0, 1.0);
          vec3 glassBase = mix(vec3(0.06, 0.055, 0.048), vec3(0.115, 0.102, 0.086), gradY);

          // Subtle idle warm gold center luminance for compact dots
          float dotWarmth = smoothstep(10.0, 0.0, edgeDist) * (1.0 - clamp(u_circleOpen, 0.0, 1.0));
          glassBase += rimTint * dotWarmth * 0.08;

          // Glossy top-edge highlight + champagne-gold Fresnel rim
          vec3 glassCol = glassBase
            + goldBright * topFresnel * 0.34
            + rimTint * borderGlow * (0.28 + 0.34 * u_errorGlow);

          // Sliding bottom highlight beam under filled liquid bar
          if (u_beamAlpha > 0.01) {
            float dx = (p.x - (u_beamX + u_shakeX)) / 26.0;
            float dy = (p.y - (cy + 21.0)) / 2.2;
            float beam = exp(-(dx * dx + dy * dy)) * u_beamAlpha;
            glassCol += goldBright * beam * 0.68;
          }

          color += glassCol * fillMask;
          alpha = max(alpha, 0.76 * fillMask + 0.2 * borderGlow * fillMask);
        }

        // Soft outer champagne-gold halo around dots & liquid capsule (transitions softly to emerald on success)
        float outerHalo = exp(-max(d, 0.0) * 0.22) * smoothstep(-1.0, 1.0, d);
        float haloWeight = mix(0.24, 0.40, clamp(u_successAlpha, 0.0, 1.0)) + 0.28 * u_errorGlow;
        color += rimTint * outerHalo * haloWeight;
        alpha = max(alpha, outerHalo * (haloWeight * 0.92));

        // Verifying rotating champagne-gold ring
        vec2 cCenter = vec2(u_cssSize.x * 0.5 + u_shakeX, cy);
        vec2 rel = p - cCenter;
        float ringD = abs(length(rel) - 27.0);
        if (u_verifyAlpha > 0.01) {
          float ang = atan(rel.y, rel.x) - u_time * 3.8;
          float arc = 0.28 + 0.72 * pow(0.5 + 0.5 * cos(ang), 2.4);
          float pulse = 0.85 + 0.15 * sin(u_time * 4.5);
          float ringGlow = smoothstep(2.6, 0.25, ringD) * arc * pulse * u_verifyAlpha;
          color += goldBright * ringGlow * 0.95;
          alpha = max(alpha, ringGlow * 0.9);
        }

        // Success restrained emerald-green badge rim
        if (u_successAlpha > 0.01) {
          float sGlow = smoothstep(2.8, 0.25, ringD) * u_successAlpha;
          color += emerald * sGlow * 0.52;
          alpha = max(alpha, sGlow * 0.44);
        }

        // Active next empty slot underline cursor beam
        if (u_cursorAlpha > 0.01) {
          vec2 cp = p - vec2(u_cursorX + u_shakeX, cy + 12.0);
          float cDist = sdRoundedBox(cp, vec2(7.0, 1.05), 1.0);
          float cCore = 1.0 - smoothstep(-0.6, 0.8, cDist);
          float cHalo = exp(-max(cDist, 0.0) * 0.45);
          float blink = 0.52 + 0.48 * sin(u_time * 4.2);
          float cVal = (cCore * 0.9 + cHalo * 0.35) * blink * u_cursorAlpha;
          color += goldBright * cVal;
          alpha = max(alpha, cVal);
        }

        gl_FragColor = vec4(clamp(color, 0.0, 1.0), clamp(alpha, 0.0, 1.0));
      }
    `;

    function compileShader(type, source) {
      const s = gl.createShader(type);
      gl.shaderSource(s, source);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        gl.deleteShader(s);
        return null;
      }
      return s;
    }

    function initWebGL() {
      if (!otpLiquidCanvas) return false;
      try {
        gl =
          otpLiquidCanvas.getContext("webgl", { alpha: true, antialias: true, premultipliedAlpha: false }) ||
          otpLiquidCanvas.getContext("experimental-webgl", { alpha: true, antialias: true, premultipliedAlpha: false });
      } catch (_) {
        gl = null;
      }
      if (!gl) return false;

      const vs = compileShader(gl.VERTEX_SHADER, VS_SOURCE);
      const fs = compileShader(gl.FRAGMENT_SHADER, FS_SOURCE);
      if (!vs || !fs) return false;

      program = gl.createProgram();
      gl.attachShader(program, vs);
      gl.attachShader(program, fs);
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        gl.deleteProgram(program);
        program = null;
        return false;
      }

      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
        gl.STATIC_DRAW
      );

      const posLoc = gl.getAttribLocation(program, "a_pos");
      gl.enableVertexAttribArray(posLoc);
      gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

      uniforms = {
        u_resolution: gl.getUniformLocation(program, "u_resolution"),
        u_cssSize: gl.getUniformLocation(program, "u_cssSize"),
        u_dpr: gl.getUniformLocation(program, "u_dpr"),
        u_time: gl.getUniformLocation(program, "u_time"),
        u_pitch: gl.getUniformLocation(program, "u_pitch"),
        u_slotsX: gl.getUniformLocation(program, "u_slotsX"),
        u_slotsExpand: gl.getUniformLocation(program, "u_slotsExpand"),
        u_circleOpen: gl.getUniformLocation(program, "u_circleOpen"),
        u_verifyAlpha: gl.getUniformLocation(program, "u_verifyAlpha"),
        u_successAlpha: gl.getUniformLocation(program, "u_successAlpha"),
        u_errorGlow: gl.getUniformLocation(program, "u_errorGlow"),
        u_shakeX: gl.getUniformLocation(program, "u_shakeX"),
        u_beamX: gl.getUniformLocation(program, "u_beamX"),
        u_beamAlpha: gl.getUniformLocation(program, "u_beamAlpha"),
        u_cursorX: gl.getUniformLocation(program, "u_cursorX"),
        u_cursorAlpha: gl.getUniformLocation(program, "u_cursorAlpha"),
      };

      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      return true;
    }

    function slotCenterX(idx) {
      return width * 0.5 + (idx - 2.5) * pitch;
    }

    function measureStage(snapPositions = false) {
      if (!otpLiquidStage) return;
      const rect = otpLiquidStage.getBoundingClientRect();
      if (rect.width > 20) {
        width = rect.width;
        height = rect.height || 84;
      }
      pitch = Math.min(54, Math.max(40, (width - 20) / 6));
      dpr = Math.min(window.devicePixelRatio || 1, 2);

      if (otpLiquidCanvas && !useFallback) {
        const targetW = Math.round(width * dpr);
        const targetH = Math.round(height * dpr);
        if (otpLiquidCanvas.width !== targetW || otpLiquidCanvas.height !== targetH) {
          otpLiquidCanvas.width = targetW;
          otpLiquidCanvas.height = targetH;
        }
      }

      otpSlotCells.forEach((cell, idx) => {
        const cx = slotCenterX(idx);
        cell.style.left = `${cx}px`;
        if (snapPositions) {
          slotsX[idx].snap(visualState === "verifying" || visualState === "success" ? width * 0.5 : cx);
        }
      });

      if (snapPositions) {
        beamX.snap(otpCode.length > 0 ? slotCenterX(otpCode.length - 1) : width * 0.5);
        cursorX.snap(slotCenterX(Math.min(5, otpCode.length)));
      }
    }

    function syncTargets() {
      const len = otpCode.length;
      const collapsed = visualState === "verifying" || visualState === "success";

      for (let i = 0; i < 6; i += 1) {
        slotsX[i].target = collapsed ? width * 0.5 : slotCenterX(i);
        slotsExpand[i].target = !collapsed && i < len ? 1 : 0;
        if (reduceMotion) {
          slotsX[i].snap(slotsX[i].target);
          slotsExpand[i].snap(slotsExpand[i].target);
        }
      }

      circleOpen.target = collapsed ? 1 : 0;
      verifyAlpha.target = visualState === "verifying" ? 1 : 0;
      successAlpha.target = visualState === "success" ? 1 : 0;
      errorGlow.target = visualState === "error" ? 1 : 0;

      if (collapsed || len === 0) {
        beamAlpha.target = 0;
      } else {
        beamAlpha.target = 1;
        beamX.target = slotCenterX(len - 1);
      }

      const showCursor =
        visualState === "idle" &&
        otpInputFocused &&
        !otpLockedOut &&
        len < 6;
      cursorAlpha.target = showCursor ? 1 : 0;
      if (len < 6) {
        cursorX.target = slotCenterX(len);
      }

      if (reduceMotion) {
        circleOpen.snap(circleOpen.target);
        verifyAlpha.snap(verifyAlpha.target);
        successAlpha.snap(successAlpha.target);
        errorGlow.snap(errorGlow.target);
        beamAlpha.snap(beamAlpha.target);
        beamX.snap(beamX.target);
        cursorAlpha.snap(cursorAlpha.target);
        cursorX.snap(cursorX.target);
        shakeX.snap(0);
      }

      if (otpLiquidStage) {
        otpLiquidStage.classList.toggle("is-verifying", visualState === "verifying");
        otpLiquidStage.classList.toggle("is-success", visualState === "success");
        otpLiquidStage.classList.toggle("is-error", visualState === "error");
      }

      if (useFallback && otpFallbackStage) {
        otpFallbackStage.classList.toggle("is-verifying", visualState === "verifying");
        otpFallbackStage.classList.toggle("is-success", visualState === "success");
        otpFallbackStage.classList.toggle("is-error", visualState === "error");
      }
    }

    function renderWebGL() {
      if (!gl || !program || !uniforms) return;
      gl.viewport(0, 0, otpLiquidCanvas.width, otpLiquidCanvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(program);

      gl.uniform2f(uniforms.u_resolution, otpLiquidCanvas.width, otpLiquidCanvas.height);
      gl.uniform2f(uniforms.u_cssSize, width, height);
      gl.uniform1f(uniforms.u_dpr, dpr);
      gl.uniform1f(uniforms.u_time, elapsed);
      gl.uniform1f(uniforms.u_pitch, pitch);
      gl.uniform1fv(uniforms.u_slotsX, new Float32Array(slotsX.map((s) => s.value)));
      gl.uniform1fv(uniforms.u_slotsExpand, new Float32Array(slotsExpand.map((s) => s.value)));
      gl.uniform1f(uniforms.u_circleOpen, circleOpen.value);
      gl.uniform1f(uniforms.u_verifyAlpha, verifyAlpha.value);
      gl.uniform1f(uniforms.u_successAlpha, successAlpha.value);
      gl.uniform1f(uniforms.u_errorGlow, errorGlow.value);
      gl.uniform1f(uniforms.u_shakeX, shakeX.value);
      gl.uniform1f(uniforms.u_beamX, beamX.value);
      gl.uniform1f(uniforms.u_beamAlpha, beamAlpha.value);
      gl.uniform1f(uniforms.u_cursorX, cursorX.value);
      gl.uniform1f(uniforms.u_cursorAlpha, cursorAlpha.value);

      gl.drawArrays(gl.TRIANGLES, 0, 6);
    }

    function renderFallback() {
      const targetW = Math.max(pitch * 0.96, 34);
      const cy = height * 0.5;

      otpFbSlots.forEach((el, idx) => {
        const ex = Math.max(0, Math.min(1.2, slotsExpand[idx].value));
        const w = 8.4 + (targetW - 8.4) * ex;
        const h = 8.4 + (50 - 8.4) * ex;
        const r = 4.2 + (12.5 - 4.2) * ex;
        const x = slotsX[idx].value + shakeX.value;

        el.style.width = `${w.toFixed(1)}px`;
        el.style.height = `${h.toFixed(1)}px`;
        el.style.borderRadius = `${r.toFixed(1)}px`;
        el.style.left = `${x.toFixed(1)}px`;
        el.style.top = `${cy}px`;
        el.style.opacity = circleOpen.value > 0.7 ? String(Math.max(0, 1 - (circleOpen.value - 0.7) * 3.3)) : "1";
      });

      if (otpFbCircle) {
        const cSize = Math.max(0, 54 * circleOpen.value);
        otpFbCircle.style.width = `${cSize.toFixed(1)}px`;
        otpFbCircle.style.height = `${cSize.toFixed(1)}px`;
        otpFbCircle.style.left = `${(width * 0.5 + shakeX.value).toFixed(1)}px`;
        otpFbCircle.style.opacity = circleOpen.value > 0.04 ? "1" : "0";
      }

      if (otpFbBeam) {
        otpFbBeam.style.width = `${Math.round(pitch * 0.85)}px`;
        otpFbBeam.style.left = `${(beamX.value + shakeX.value - pitch * 0.425).toFixed(1)}px`;
        otpFbBeam.style.opacity = String(Math.max(0, Math.min(1, beamAlpha.value * 0.9)));
      }

      if (otpFbCursor) {
        const blink = 0.52 + 0.48 * Math.sin(elapsed * 4.2);
        otpFbCursor.style.left = `${(cursorX.value + shakeX.value - 7).toFixed(1)}px`;
        otpFbCursor.style.opacity = String(Math.max(0, cursorAlpha.value * blink));
      }
    }

    function tick(now) {
      if (!running) return;
      const dt = lastTs ? Math.min(0.05, (now - lastTs) / 1000) : 0.016;
      lastTs = now;
      elapsed += dt;

      for (let i = 0; i < 6; i += 1) {
        slotsX[i].step(dt);
        slotsExpand[i].step(dt);
      }
      circleOpen.step(dt);
      verifyAlpha.step(dt);
      successAlpha.step(dt);
      errorGlow.step(dt);
      shakeX.step(dt);
      beamX.step(dt);
      beamAlpha.step(dt);
      cursorX.step(dt);
      cursorAlpha.step(dt);

      if (useFallback) {
        renderFallback();
      } else {
        renderWebGL();
      }

      rafId = requestAnimationFrame(tick);
    }

    function ensureInitialized() {
      if (gl || useFallback) return;
      const ok = initWebGL();
      if (!ok) {
        useFallback = true;
        otpLiquidCanvas?.classList.add("is-hidden");
        otpFallbackStage?.classList.remove("is-hidden");
      } else {
        otpLiquidCanvas?.classList.remove("is-hidden");
        otpFallbackStage?.classList.add("is-hidden");
      }
    }

    return {
      start() {
        ensureInitialized();
        measureStage(true);
        syncTargets();
        if (!running) {
          running = true;
          lastTs = 0;
          rafId = requestAnimationFrame(tick);
        }
      },
      stop() {
        running = false;
        if (rafId !== null) {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
      },
      resize() {
        if (!running) return;
        measureStage(false);
        syncTargets();
      },
      setState(nextState) {
        visualState = nextState;
        if (nextState === "error" && !reduceMotion) {
          shakeX.snap(0);
          shakeX.velocity = 920;
        } else if (nextState !== "error") {
          shakeX.target = 0;
        }
        syncTargets();
      },
      syncDigits() {
        syncTargets();
      },
      resetToIdle() {
        visualState = "idle";
        shakeX.snap(0);
        circleOpen.target = 0;
        verifyAlpha.target = 0;
        successAlpha.target = 0;
        errorGlow.target = 0;
        syncTargets();
      },
    };
  }

  const liquidEngine = createLiquidOtpEngine();

  function formatCountdown(seconds) {
    const s = Math.max(0, Number(seconds) || 0);
    const mins = Math.floor(s / 60);
    const secs = s % 60;
    return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }

  function renderOtpOverlayChars() {
    otpSlotCells.forEach((cell, idx) => {
      const ch = otpCode[idx] || "";
      const span = cell.querySelector(".otp-char");
      if (span) span.textContent = ch;
      cell.classList.toggle("has-char", Boolean(ch));
    });
  }

  function setOtpCode(nextValue) {
    otpCode = String(nextValue || "").replace(/\D/g, "").slice(0, 6);
    if (otpHiddenInput && otpHiddenInput.value !== otpCode) {
      otpHiddenInput.value = otpCode;
    }
    renderOtpOverlayChars();
    liquidEngine.syncDigits();
  }

  function primeCheckmarkPath() {
    if (!otpCheckPath) return;
    const len = typeof otpCheckPath.getTotalLength === "function" ? otpCheckPath.getTotalLength() : 22;
    otpCheckPath.style.transition = "none";
    otpCheckPath.style.strokeDasharray = String(len);
    otpCheckPath.style.strokeDashoffset = String(len);
    void otpCheckPath.getBoundingClientRect();
  }

  function resetOtpState() {
    otpRequestSeq += 1;
    clearTimeout(otpAutoVerifyTimer);
    clearTimeout(otpResetErrorTimer);
    clearTimeout(otpCheckDrawTimer);
    clearTimeout(otpVerifiedLabelTimer);
    clearTimeout(otpSuccessTimer);
    otpAutoVerifyTimer = null;
    otpResetErrorTimer = null;
    otpCheckDrawTimer = null;
    otpVerifiedLabelTimer = null;
    otpSuccessTimer = null;

    if (otpTimerInterval) {
      clearInterval(otpTimerInterval);
      otpTimerInterval = null;
    }

    otpChallengeId = "";
    otpExpiresAtMs = 0;
    resendAvailableAtMs = 0;
    resendsRemaining = 3;
    otpLockedOut = false;
    isVerifyingOtp = false;
    otpResending = false;
    otpInputFocused = false;

    setOtpCode("");
    if (otpHiddenInput) otpHiddenInput.disabled = false;
    primeCheckmarkPath();
    if (otpVerifiedLabel) otpVerifiedLabel.classList.remove("is-visible");
    if (otpErrorEl) otpErrorEl.textContent = "";
    if (otpStatusEl) otpStatusEl.textContent = "";
    liquidEngine.resetToIdle();
  }

  function updateOtpTimersAndControls() {
    if (!otpView || otpView.classList.contains("is-hidden")) return;

    const now = Date.now();
    const expiryLeftSec = Math.max(0, Math.ceil((otpExpiresAtMs - now) / 1000));
    const isExpired = expiryLeftSec === 0;

    if (otpExpiryTimerEl) {
      if (otpLockedOut) {
        otpExpiryTimerEl.textContent = "Verification session closed";
        otpExpiryTimerEl.classList.add("is-expired");
      } else if (isExpired) {
        otpExpiryTimerEl.textContent = "Code expired — click Resend OTP";
        otpExpiryTimerEl.classList.add("is-expired");
      } else {
        otpExpiryTimerEl.textContent = `Code expires in ${formatCountdown(expiryLeftSec)}`;
        otpExpiryTimerEl.classList.remove("is-expired");
      }
    }

    if (otpResendBtn) {
      if (resendsRemaining <= 0) {
        otpResendBtn.disabled = true;
        otpResendBtn.classList.add("is-hidden");
      } else {
        otpResendBtn.classList.remove("is-hidden");
        if (otpLockedOut || isVerifyingOtp) {
          otpResendBtn.disabled = true;
          otpResendBtn.textContent = "Resend OTP";
        } else if (otpResending) {
          otpResendBtn.disabled = true;
          otpResendBtn.textContent = "Sending...";
        } else {
          const cooldownLeftSec = Math.max(0, Math.ceil((resendAvailableAtMs - now) / 1000));
          if (cooldownLeftSec > 0) {
            otpResendBtn.disabled = true;
            otpResendBtn.textContent = `Resend OTP in ${cooldownLeftSec}s`;
          } else {
            otpResendBtn.disabled = false;
            otpResendBtn.textContent = "Resend OTP";
          }
        }
      }
    }

    if (otpHiddenInput) {
      otpHiddenInput.disabled = otpLockedOut || isVerifyingOtp;
    }
  }

  function showBoot() {
    liquidEngine.stop();
    resetOtpState();
    bootScreen.classList.remove("is-hidden");
    loginScreen.classList.add("is-hidden");
    dashboardShell.classList.add("is-hidden");
  }

  function showLogin() {
    stopLivePolling();
    liquidEngine.stop();
    resetOtpState();
    bootScreen.classList.add("is-hidden");
    dashboardShell.classList.add("is-hidden");
    loginScreen.classList.remove("is-hidden");
    credentialsView?.classList.remove("is-hidden");
    otpView?.classList.add("is-hidden");
    loginErrorEl.textContent = "";
    loginPasswordInput.value = "";
  }

  function focusOtpInput() {
    if (!otpHiddenInput || otpHiddenInput.disabled) return;
    otpHiddenInput.focus();
    const end = otpHiddenInput.value.length;
    try {
      otpHiddenInput.setSelectionRange(end, end);
    } catch (_) {
      // Ignore on unsupported input types
    }
  }

  function showOtpStep(data) {
    resetOtpState();
    otpChallengeId = data.challengeId || "";
    otpExpiresAtMs = Date.now() + (Number(data.expiresInSeconds) || 300) * 1000;
    resendAvailableAtMs = Date.now() + (Number(data.resendCooldownSeconds) || 45) * 1000;
    resendsRemaining = Number.isFinite(Number(data.resendsRemaining))
      ? Number(data.resendsRemaining)
      : 3;

    if (otpMaskedEmailEl) {
      otpMaskedEmailEl.textContent = data.maskedEmail || "";
    }

    bootScreen.classList.add("is-hidden");
    dashboardShell.classList.add("is-hidden");
    loginScreen.classList.remove("is-hidden");
    credentialsView?.classList.add("is-hidden");
    otpView?.classList.remove("is-hidden");

    updateOtpTimersAndControls();
    otpTimerInterval = setInterval(updateOtpTimersAndControls, 250);

    requestAnimationFrame(() => {
      liquidEngine.start();
      focusOtpInput();
    });
  }

  function updateSidebarLeadsBadge(count) {
    const badge = document.getElementById("sidebar-leads-badge");
    if (!badge) return;
    const n = Number(count) || 0;
    badge.textContent = String(n);
    badge.classList.toggle("is-hidden", n <= 0);
  }

  function showDashboard(adminEmail, unreadLeadsCount = 0) {
    liquidEngine.stop();
    resetOtpState();
    bootScreen.classList.add("is-hidden");
    loginScreen.classList.add("is-hidden");
    dashboardShell.classList.remove("is-hidden");

    const emailEl = document.getElementById("settings-admin-email");
    if (emailEl) emailEl.textContent = adminEmail || "Admin";
    updateSidebarLeadsBadge(unreadLeadsCount);
    syncExcludeToggle();
    loadActiveTab();
  }

  function closeSidebar() {
    sidebar.classList.remove("is-open");
    sidebarBackdrop.classList.remove("is-open");
  }

  function openSidebar() {
    sidebar.classList.add("is-open");
    sidebarBackdrop.classList.add("is-open");
  }

  function stopLivePolling() {
    if (liveRefreshTimer) {
      clearInterval(liveRefreshTimer);
      liveRefreshTimer = null;
    }
  }

  function startLivePolling() {
    stopLivePolling();
    liveRefreshTimer = setInterval(() => {
      if (activeTab === "live" && document.visibilityState === "visible") {
        loadLiveTab();
      }
    }, 30000);
  }

  function renderBars(container, rows, suffixLabel, usePercentage) {
    clearEl(container);
    if (!rows || rows.length === 0 || rows.every((r) => r.count === 0)) {
      const empty = document.createElement("div");
      empty.className = "cell-muted";
      empty.style.padding = "1.25rem 0";
      empty.textContent = "No data yet";
      container.appendChild(empty);
      return;
    }

    const maxVal = Math.max(...rows.map((r) => r.count), 1);
    rows.forEach((row, idx) => {
      const wrap = document.createElement("div");
      wrap.className = "bar-row";

      const meta = document.createElement("div");
      meta.className = "bar-meta";

      const nameEl = document.createElement("span");
      nameEl.className = "bar-name";
      nameEl.textContent = row.label;

      const valEl = document.createElement("span");
      valEl.className = "bar-val";
      const strong = document.createElement("strong");
      strong.textContent = Number(row.count).toLocaleString("en-US");
      valEl.appendChild(strong);
      if (usePercentage && row.percentage !== undefined) {
        valEl.appendChild(document.createTextNode(` (${row.percentage}%)`));
      } else if (suffixLabel) {
        valEl.appendChild(document.createTextNode(` ${suffixLabel}`));
      }

      meta.appendChild(nameEl);
      meta.appendChild(valEl);

      const track = document.createElement("div");
      track.className = "bar-track";

      const fill = document.createElement("div");
      fill.className = idx === 0 ? "bar-fill" : "bar-fill bar-fill--muted";
      const targetWidth = row.count === 0 ? 0 : Math.max(4, Math.round((row.count / maxVal) * 100));
      track.appendChild(fill);

      wrap.appendChild(meta);
      wrap.appendChild(track);
      container.appendChild(wrap);

      requestAnimationFrame(() => {
        fill.style.width = `${targetWidth}%`;
      });
    });
  }

  function renderAreaChart(series) {
    const svg = document.getElementById("traffic-chart");
    const tooltip = document.getElementById("chart-tooltip");
    const emptyEl = document.getElementById("chart-empty");
    const subtitleEl = document.getElementById("chart-subtitle");
    clearEl(svg);
    tooltip.classList.add("is-hidden");

    if (!series || series.length === 0 || series.every((pt) => pt.pageviews === 0 && pt.visitors === 0)) {
      emptyEl.classList.remove("is-hidden");
      if (subtitleEl) subtitleEl.textContent = "Awaiting first visits";
      return;
    }

    emptyEl.classList.add("is-hidden");
    if (subtitleEl) {
      subtitleEl.textContent = `Daily volume (${formatShortDate(series[0].date)} – ${formatShortDate(
        series[series.length - 1].date
      )})`;
    }

    const W = 720;
    const H = 250;
    const padL = 42;
    const padR = 16;
    const padT = 18;
    const padB = 30;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    const maxY = Math.max(...series.map((d) => d.pageviews), 4);
    const niceMax = Math.ceil(maxY / 5) * 5 || 5;

    const ns = "http://www.w3.org/2000/svg";
    const defs = document.createElementNS(ns, "defs");
    const grad = document.createElementNS(ns, "linearGradient");
    grad.setAttribute("id", "goldAreaGrad");
    grad.setAttribute("x1", "0");
    grad.setAttribute("y1", "0");
    grad.setAttribute("x2", "0");
    grad.setAttribute("y2", "1");

    const stop1 = document.createElementNS(ns, "stop");
    stop1.setAttribute("offset", "0%");
    stop1.setAttribute("stop-color", "#d6b87c");
    stop1.setAttribute("stop-opacity", "0.34");
    const stop2 = document.createElementNS(ns, "stop");
    stop2.setAttribute("offset", "100%");
    stop2.setAttribute("stop-color", "#c9a96e");
    stop2.setAttribute("stop-opacity", "0");
    grad.appendChild(stop1);
    grad.appendChild(stop2);
    defs.appendChild(grad);
    svg.appendChild(defs);

    // Subtle horizontal gridlines + Y ticks
    const gridSteps = 4;
    for (let i = 0; i <= gridSteps; i++) {
      const y = padT + (plotH / gridSteps) * i;
      const val = Math.round(niceMax - (niceMax / gridSteps) * i);
      const line = document.createElementNS(ns, "line");
      line.setAttribute("x1", String(padL));
      line.setAttribute("x2", String(W - padR));
      line.setAttribute("y1", String(y));
      line.setAttribute("y2", String(y));
      line.setAttribute("stroke", "rgba(212, 184, 134, 0.1)");
      line.setAttribute("stroke-width", "1");
      svg.appendChild(line);

      const label = document.createElementNS(ns, "text");
      label.setAttribute("x", String(padL - 10));
      label.setAttribute("y", String(y + 4));
      label.setAttribute("text-anchor", "end");
      label.setAttribute("fill", "#9a9284");
      label.setAttribute("font-size", "11");
      label.textContent = String(val);
      svg.appendChild(label);
    }

    const coords = series.map((pt, idx) => {
      const x =
        series.length === 1 ? padL + plotW / 2 : padL + (idx / (series.length - 1)) * plotW;
      const y = padT + plotH - (pt.pageviews / niceMax) * plotH;
      return { x, y, pt };
    });

    // Smooth curve helper
    let lineD = `M ${coords[0].x.toFixed(2)} ${coords[0].y.toFixed(2)}`;
    for (let i = 1; i < coords.length; i++) {
      const prev = coords[i - 1];
      const curr = coords[i];
      const cx = ((prev.x + curr.x) / 2).toFixed(2);
      lineD += ` C ${cx} ${prev.y.toFixed(2)}, ${cx} ${curr.y.toFixed(2)}, ${curr.x.toFixed(2)} ${curr.y.toFixed(2)}`;
    }

    const areaD = `${lineD} L ${coords[coords.length - 1].x.toFixed(2)} ${(padT + plotH).toFixed(2)} L ${coords[0].x.toFixed(2)} ${(padT + plotH).toFixed(2)} Z`;

    const areaPath = document.createElementNS(ns, "path");
    areaPath.setAttribute("d", areaD);
    areaPath.setAttribute("fill", "url(#goldAreaGrad)");
    svg.appendChild(areaPath);

    const linePath = document.createElementNS(ns, "path");
    linePath.setAttribute("d", lineD);
    linePath.setAttribute("fill", "none");
    linePath.setAttribute("stroke", "#d6b87c");
    linePath.setAttribute("stroke-width", "2");
    linePath.setAttribute("class", "chart-line-path");
    svg.appendChild(linePath);

    // Date ticks along X axis (up to 5 ticks)
    const tickCount = Math.min(5, coords.length);
    for (let i = 0; i < tickCount; i++) {
      const index =
        tickCount === 1 ? 0 : Math.round((i / (tickCount - 1)) * (coords.length - 1));
      const { x, pt } = coords[index];
      const tickText = document.createElementNS(ns, "text");
      tickText.setAttribute("x", String(x));
      tickText.setAttribute("y", String(H - 6));
      tickText.setAttribute("text-anchor", i === 0 ? "start" : i === tickCount - 1 ? "end" : "middle");
      tickText.setAttribute("fill", "#9a9284");
      tickText.setAttribute("font-size", "11");
      tickText.textContent = formatShortDate(pt.date);
      svg.appendChild(tickText);
    }

    // Hover crosshair & point
    const crosshair = document.createElementNS(ns, "line");
    crosshair.setAttribute("y1", String(padT));
    crosshair.setAttribute("y2", String(padT + plotH));
    crosshair.setAttribute("stroke", "rgba(212, 184, 134, 0.35)");
    crosshair.setAttribute("stroke-width", "1");
    crosshair.style.display = "none";
    svg.appendChild(crosshair);

    const hoverDot = document.createElementNS(ns, "circle");
    hoverDot.setAttribute("r", "4.5");
    hoverDot.setAttribute("fill", "#f3ede0");
    hoverDot.setAttribute("stroke", "#c9a96e");
    hoverDot.setAttribute("stroke-width", "2");
    hoverDot.style.display = "none";
    svg.appendChild(hoverDot);

    const overlay = document.createElementNS(ns, "rect");
    overlay.setAttribute("x", String(padL));
    overlay.setAttribute("y", String(padT));
    overlay.setAttribute("width", String(plotW));
    overlay.setAttribute("height", String(plotH));
    overlay.setAttribute("fill", "transparent");
    overlay.style.cursor = "crosshair";
    svg.appendChild(overlay);

    overlay.addEventListener("mousemove", (event) => {
      const rect = svg.getBoundingClientRect();
      const relX = ((event.clientX - rect.left) / rect.width) * W;
      let nearest = coords[0];
      let bestDist = Infinity;
      for (const c of coords) {
        const dist = Math.abs(c.x - relX);
        if (dist < bestDist) {
          bestDist = dist;
          nearest = c;
        }
      }

      crosshair.setAttribute("x1", String(nearest.x));
      crosshair.setAttribute("x2", String(nearest.x));
      crosshair.style.display = "block";

      hoverDot.setAttribute("cx", String(nearest.x));
      hoverDot.setAttribute("cy", String(nearest.y));
      hoverDot.style.display = "block";

      tooltip.textContent = `${formatShortDate(nearest.pt.date)} — ${nearest.pt.visitors} visitors · ${nearest.pt.pageviews} views`;
      tooltip.style.left = `${Math.max(14, Math.min(86, (nearest.x / W) * 100))}%`;
      tooltip.classList.remove("is-hidden");
    });

    overlay.addEventListener("mouseleave", () => {
      crosshair.style.display = "none";
      hoverDot.style.display = "none";
      tooltip.classList.add("is-hidden");
    });
  }

  function renderRecentVisitors(visitors) {
    const tbody = document.getElementById("recent-visitors-body");
    clearEl(tbody);

    if (!visitors || visitors.length === 0) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = 5;
      td.className = "table-empty";
      td.textContent = "No data yet";
      tr.appendChild(td);
      tbody.appendChild(tr);
      return;
    }

    for (const v of visitors) {
      const tr = document.createElement("tr");

      const tdLoc = document.createElement("td");
      tdLoc.textContent = v.location || "Unknown";

      const tdSrc = document.createElement("td");
      tdSrc.textContent = v.source || "Direct";

      const tdDev = document.createElement("td");
      tdDev.className = "cell-muted";
      tdDev.textContent = v.device || "Other";

      const tdPage = document.createElement("td");
      tdPage.className = "cell-muted";
      tdPage.textContent = v.path || "/";

      const tdTime = document.createElement("td");
      tdTime.className = "col-right cell-muted";
      tdTime.textContent = formatRelativeTime(v.createdAt);

      tr.append(tdLoc, tdSrc, tdDev, tdPage, tdTime);
      tbody.appendChild(tr);
    }
  }

  function sanitizeCsvCell(val) {
    const str = String(val ?? "").replace(/\r?\n/g, " ");
    const neutralized = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
    return `"${neutralized.replace(/"/g, '""')}"`;
  }

  function downloadCsvFile(filename, headers, rows) {
    const lines = [headers.map(sanitizeCsvCell).join(",")];
    for (const row of rows) {
      lines.push(row.map(sanitizeCsvCell).join(","));
    }
    const blob = new Blob([lines.join("\r\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  async function copyText(text, btnEl, originalText) {
    try {
      await navigator.clipboard.writeText(text);
      if (btnEl) {
        btnEl.textContent = "Copied!";
        setTimeout(() => {
          if (btnEl.isConnected) btnEl.textContent = originalText;
        }, 1800);
      }
    } catch (_) {
      // Fallback for non-secure contexts
    }
  }

  function renderCompactEmptyState(container, message, actionLabel, onAction) {
    clearEl(container);
    const box = document.createElement("div");
    box.className = "compact-row";
    const span = document.createElement("span");
    span.className = "cell-muted";
    span.textContent = message;
    box.appendChild(span);

    if (actionLabel && typeof onAction === "function") {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "subtle-btn";
      btn.textContent = actionLabel;
      btn.addEventListener("click", onAction);
      box.appendChild(btn);
    }
    container.appendChild(box);
  }

  async function loadOverviewTab() {
    const params = new URLSearchParams({ range: currentRange });
    if (currentQuery) params.set("q", currentQuery);
    const data = await apiFetch(`/api/admin/overview?${params.toString()}`);
    cachedOverviewData = data;

    onlineCountText.textContent = `${data.onlineCount || 0} online`;
    updateSidebarLeadsBadge(data.unreadLeadsCount || 0);
    pageMeta.textContent = `Updated ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;

    animateCounter(document.getElementById("kpi-total"), data.kpis.totalVisitors);
    animateCounter(document.getElementById("kpi-unique"), data.kpis.uniqueVisitors);
    animateCounter(document.getElementById("kpi-projects"), data.kpis.projectClicks);
    animateCounter(document.getElementById("kpi-leads"), data.kpis.contactAndWhatsapp);

    setKpiPill(document.getElementById("kpi-total-change"), data.kpis.changes.totalVisitors, data.kpis.isNew?.totalVisitors);
    setKpiPill(document.getElementById("kpi-unique-change"), data.kpis.changes.uniqueVisitors, data.kpis.isNew?.uniqueVisitors);
    setKpiPill(document.getElementById("kpi-projects-change"), data.kpis.changes.projectClicks, data.kpis.isNew?.projectClicks);
    setKpiPill(document.getElementById("kpi-leads-change"), data.kpis.changes.contactAndWhatsapp, data.kpis.isNew?.contactAndWhatsapp);

    renderAreaChart(data.series);
    renderBars(
      document.getElementById("referrers-bars"),
      data.topReferrers.map((r) => ({ label: r.source, count: r.count, percentage: r.percentage })),
      "",
      true
    );

    const activityEl = document.getElementById("overview-recent-activity");
    if (activityEl) {
      if (!data.recentActivity || data.recentActivity.length === 0) {
        renderCompactEmptyState(activityEl, "No visitor interactions yet", "Copy Portfolio URL", (e) =>
          copyText("https://sukirat-portfolio.vercel.app/", e.currentTarget, "Copy Portfolio URL")
        );
      } else {
        clearEl(activityEl);
        data.recentActivity.slice(0, 5).forEach((item) => {
          const row = document.createElement("div");
          row.className = "compact-row";
          const main = document.createElement("div");
          main.className = "compact-row-main";
          const title = document.createElement("span");
          title.className = "compact-row-title";
          title.textContent = item.actionText;
          const sub = document.createElement("span");
          sub.className = "compact-row-sub";
          sub.textContent = `${item.location} · ${item.deviceType}`;
          main.append(title, sub);
          const meta = document.createElement("span");
          meta.className = "compact-row-meta";
          meta.textContent = formatRelativeTime(item.createdAt);
          row.append(main, meta);
          activityEl.appendChild(row);
        });
      }
    }

    const healthEl = document.getElementById("overview-projects-health");
    if (healthEl) {
      clearEl(healthEl);
      (data.projectsHealth || []).forEach((proj) => {
        const row = document.createElement("div");
        row.className = "compact-row";
        const main = document.createElement("div");
        main.className = "compact-row-main";
        const title = document.createElement("span");
        title.className = "compact-row-title";
        title.textContent = proj.name;
        const sub = document.createElement("span");
        sub.className = "compact-row-sub";
        sub.textContent = `${proj.clicks} clicks${proj.latencyMs ? ` · ${proj.latencyMs}ms` : ""}`;
        main.append(title, sub);

        const badge = document.createElement("span");
        badge.className =
          proj.status === "up"
            ? "status-badge is-up"
            : proj.status === "slow"
              ? "status-badge is-slow"
              : proj.status === "down"
                ? "status-badge is-down"
                : "status-badge is-read";
        badge.textContent =
          proj.status === "up"
            ? "Online"
            : proj.status === "slow"
              ? "Slow"
              : proj.status === "down"
                ? "Down"
                : "Ready";
        row.append(main, badge);
        healthEl.appendChild(row);
      });
    }
  }

  async function loadLiveTab() {
    const params = new URLSearchParams();
    if (currentQuery) params.set("q", currentQuery);
    const data = await apiFetch(`/api/admin/live?${params.toString()}`);
    cachedLiveData = data;
    onlineCountText.textContent = `${data.onlineCount || 0} online`;

    const sessions = data.sessions || [];
    document.getElementById("live-kpi-count").textContent = String(sessions.length);

    const mobileCount = sessions.filter((s) => s.deviceType === "Mobile").length;
    const desktopCount = sessions.length - mobileCount;
    document.getElementById("live-kpi-devices").textContent =
      sessions.length > 0 ? `${desktopCount}D / ${mobileCount}M` : "—";

    const srcCounts = new Map();
    sessions.forEach((s) => srcCounts.set(s.source || "Direct", (srcCounts.get(s.source || "Direct") || 0) + 1));
    const topLiveSource = Array.from(srcCounts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] || "—";
    document.getElementById("live-kpi-source").textContent = topLiveSource;

    const tbody = document.getElementById("live-visitors-body");
    clearEl(tbody);

    if (sessions.length === 0) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = 5;
      td.className = "table-empty";
      td.textContent = "No active visitors in the last 5 minutes";
      tr.appendChild(td);
      tbody.appendChild(tr);
    } else {
      for (const s of sessions) {
        const tr = document.createElement("tr");
        const tdLoc = document.createElement("td");
        tdLoc.textContent = s.location || "Unknown";
        const tdSrc = document.createElement("td");
        tdSrc.textContent = s.source || "Direct";
        const tdDev = document.createElement("td");
        tdDev.className = "cell-muted";
        tdDev.textContent = s.device || "Other";
        const tdPath = document.createElement("td");
        tdPath.className = "cell-muted";
        tdPath.textContent = s.path || "/";
        const tdPing = document.createElement("td");
        tdPing.className = "col-right cell-muted";
        tdPing.textContent = formatRelativeTime(s.lastSeenAt);
        tr.append(tdLoc, tdSrc, tdDev, tdPath, tdPing);
        tbody.appendChild(tr);
      }
    }

    const timelineEl = document.getElementById("live-timeline-list");
    if (timelineEl) {
      const events = data.timeline || [];
      if (events.length === 0) {
        renderCompactEmptyState(timelineEl, "No events in the last hour", "Copy Portfolio URL", (e) =>
          copyText("https://sukirat-portfolio.vercel.app/", e.currentTarget, "Copy Portfolio URL")
        );
      } else {
        clearEl(timelineEl);
        events.slice(0, 10).forEach((ev) => {
          const row = document.createElement("div");
          row.className = "compact-row";
          const main = document.createElement("div");
          main.className = "compact-row-main";
          const title = document.createElement("span");
          title.className = "compact-row-title";
          title.textContent = ev.actionText;
          const sub = document.createElement("span");
          sub.className = "compact-row-sub";
          sub.textContent = `${ev.location} · ${ev.source} · ${ev.device}`;
          main.append(title, sub);
          const meta = document.createElement("span");
          meta.className = "compact-row-meta";
          meta.textContent = formatRelativeTime(ev.createdAt);
          row.append(main, meta);
          timelineEl.appendChild(row);
        });
      }
    }
  }

  async function loadFunnelTab() {
    const data = await apiFetch(`/api/admin/funnel?range=${encodeURIComponent(currentRange)}`);
    cachedFunnelData = data;

    renderBars(
      document.getElementById("funnel-steps-list"),
      (data.funnel || []).map((f) => ({ label: f.step, count: f.count })),
      "sessions",
      false
    );

    const lcp = data.lcp || {};
    const pill = document.getElementById("lcp-rating-pill");
    pill.textContent = lcp.rating || "No data";
    pill.className =
      lcp.rating === "Good"
        ? "status-badge is-up"
        : lcp.rating === "Needs Improvement"
          ? "status-badge is-slow"
          : lcp.rating === "Poor"
            ? "status-badge is-down"
            : "status-badge is-read";

    document.getElementById("lcp-p75").textContent = lcp.p75Ms ? `${lcp.p75Ms}ms` : "—";
    document.getElementById("lcp-avg").textContent = lcp.avgMs ? `${lcp.avgMs}ms` : "—";
    document.getElementById("lcp-samples-meta").textContent = `${lcp.sampleCount || 0} real-visitor LCP samples`;
    document.getElementById("resume-downloads-count").textContent = String(data.resume?.downloads || 0);
    document.getElementById("resume-views-count").textContent = String(data.resume?.views || 0);

    renderBars(
      document.getElementById("scroll-depth-bars"),
      (data.scrollDepth || []).map((s) => ({
        label: `Reached ${s.milestone}% Depth`,
        count: s.count,
        percentage: s.rate,
      })),
      "",
      true
    );

    const dwellBody = document.getElementById("section-dwell-body");
    clearEl(dwellBody);
    (data.sectionStats || []).forEach((sec) => {
      const tr = document.createElement("tr");
      const tdSec = document.createElement("td");
      tdSec.textContent = `#${sec.sectionId}`;
      const tdViews = document.createElement("td");
      tdViews.className = "col-right";
      tdViews.textContent = String(sec.views);
      const tdDwell = document.createElement("td");
      tdDwell.className = "col-right cell-muted";
      tdDwell.textContent = sec.avgDwellSec ? `${sec.avgDwellSec}s` : "—";
      tr.append(tdSec, tdViews, tdDwell);
      dwellBody.appendChild(tr);
    });

    const devCombined = [...(data.devices || []), ...(data.browsers || []).slice(0, 4)];
    renderBars(document.getElementById("funnel-devices-bars"), devCombined, "views", false);
    renderBars(document.getElementById("funnel-os-bars"), data.oses || [], "views", false);

    const locBody = document.getElementById("funnel-locations-body");
    clearEl(locBody);
    if (!data.locations || data.locations.length === 0) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = 2;
      td.className = "table-empty";
      td.textContent = "No location data yet";
      tr.appendChild(td);
      locBody.appendChild(tr);
    } else {
      data.locations.forEach((loc) => {
        const tr = document.createElement("tr");
        const tdL = document.createElement("td");
        tdL.textContent = loc.label || "Unknown";
        const tdV = document.createElement("td");
        tdV.className = "col-right";
        tdV.textContent = String(loc.views || 0);
        tr.append(tdL, tdV);
        locBody.appendChild(tr);
      });
    }
  }

  async function loadProjectsTab() {
    const data = await apiFetch(`/api/admin/projects?range=${encodeURIComponent(currentRange)}`);
    cachedProjectsData = data;
    const grid = document.getElementById("projects-breakdown-grid");
    clearEl(grid);

    data.projects.forEach((proj, idx) => {
      const card = document.createElement("article");
      card.className = "glass-card project-stat-card reveal-item";
      card.style.setProperty("--stagger", String(idx));

      const head = document.createElement("div");
      head.className = "project-stat-head";

      const title = document.createElement("h3");
      title.className = "card-title";
      title.textContent = proj.name;

      const total = document.createElement("span");
      total.className = "project-stat-total";
      total.textContent = String(proj.total);
      head.append(title, total);

      const metaRow = document.createElement("div");
      metaRow.className = "compact-row";
      const shareText = document.createElement("span");
      shareText.className = "compact-row-sub";
      shareText.textContent = `Share: ${proj.conversionShare || 0}% · Last: ${
        proj.lastClickedAt ? formatRelativeTime(proj.lastClickedAt) : "Never"
      }`;
      const uptimeBtn = document.createElement("button");
      uptimeBtn.type = "button";
      uptimeBtn.className =
        proj.uptimeStatus === "up"
          ? "status-badge is-up"
          : proj.uptimeStatus === "down"
            ? "status-badge is-down"
            : "status-badge is-read";
      uptimeBtn.textContent =
        proj.uptimeStatus === "up"
          ? `Online · ${proj.latencyMs}ms`
          : proj.uptimeStatus === "down"
            ? "Down"
            : "Check Uptime";
      uptimeBtn.style.cursor = "pointer";
      uptimeBtn.addEventListener("click", () => switchTab("uptime"));
      metaRow.append(shareText, uptimeBtn);

      const split = document.createElement("div");
      split.className = "project-split";

      const demoBox = document.createElement("div");
      demoBox.className = "split-box";
      const demoLbl = document.createElement("span");
      demoLbl.className = "split-label";
      demoLbl.textContent = "Live Demo";
      const demoNum = document.createElement("span");
      demoNum.className = "split-num";
      demoNum.textContent = String(proj.liveDemo);
      demoBox.append(demoLbl, demoNum);

      const ghBox = document.createElement("div");
      ghBox.className = "split-box";
      const ghLbl = document.createElement("span");
      ghLbl.className = "split-label";
      ghLbl.textContent = "GitHub";
      const ghNum = document.createElement("span");
      ghNum.className = "split-num";
      ghNum.textContent = String(proj.github);
      ghBox.append(ghLbl, ghNum);

      split.append(demoBox, ghBox);
      card.append(head, metaRow, split);
      grid.appendChild(card);
    });

    const eng = data.engagement || {};
    renderBars(
      document.getElementById("engagement-bars"),
      [
        { label: "WhatsApp (Hero)", count: eng.whatsappHero || 0 },
        { label: "WhatsApp (Contact)", count: eng.whatsappContact || 0 },
        { label: "CV Downloads", count: eng.cvDownload || 0 },
        { label: "CV Views", count: eng.cvView || 0 },
        { label: "Contact Form Leads", count: eng.contactForm || 0 },
      ],
      "events",
      false
    );
  }

  async function loadReferrersTab() {
    const params = new URLSearchParams({ range: currentRange });
    if (currentQuery) params.set("q", currentQuery);
    const data = await apiFetch(`/api/admin/referrers?${params.toString()}`);
    cachedReferrersData = data;

    renderBars(
      document.getElementById("ref-sources-bars"),
      (data.topReferrers || []).map((r) => ({ label: r.source, count: r.count, percentage: r.percentage })),
      "",
      true
    );

    renderBars(document.getElementById("ref-channels-bars"), data.channelGroups || [], "visits", false);
    const socialPrompt = document.getElementById("ref-social-prompt");
    if (socialPrompt) {
      socialPrompt.classList.toggle("is-hidden", Boolean(data.hasSocialTraffic));
    }

    const utmBody = document.getElementById("utm-campaigns-body");
    clearEl(utmBody);
    const campaigns = data.utmCampaigns || [];
    if (campaigns.length === 0) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = 5;
      td.className = "table-empty";
      td.textContent = "No UTM campaign visits yet — build tagged links in UTM Builder";
      tr.appendChild(td);
      utmBody.appendChild(tr);
    } else {
      campaigns.forEach((c) => {
        const tr = document.createElement("tr");
        const cells = [c.utmSource || "—", c.utmMedium || "—", c.utmCampaign || "—", String(c.visits || 0), String(c.uniqueVisitors || 0)];
        cells.forEach((txt, i) => {
          const td = document.createElement("td");
          if (i >= 3) td.className = "col-right";
          else if (i > 0) td.className = "cell-muted";
          td.textContent = txt;
          tr.appendChild(td);
        });
        utmBody.appendChild(tr);
      });
    }

    const tbody = document.getElementById("referrers-full-body");
    clearEl(tbody);

    if (!data.referrers || data.referrers.length === 0) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = 7;
      td.className = "table-empty";
      td.textContent = "No data yet";
      tr.appendChild(td);
      tbody.appendChild(tr);
      return;
    }

    for (const r of data.referrers) {
      const tr = document.createElement("tr");
      const vals = [
        r.source || "Direct",
        r.host || "—",
        r.utmSource || "—",
        r.utmMedium || "—",
        r.utmCampaign || "—",
        String(r.views || 0),
        String(r.uniqueVisitors || 0),
      ];
      vals.forEach((txt, idx) => {
        const td = document.createElement("td");
        if (idx >= 5) td.className = idx === 6 ? "col-right cell-muted" : "col-right";
        else if (idx > 0) td.className = "cell-muted";
        td.textContent = txt;
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    }
  }

  function updateUtmPreview() {
    const base = document.getElementById("utm-base-url")?.value || "https://sukirat-portfolio.vercel.app/";
    const src = (document.getElementById("utm-source-input")?.value || "").trim();
    const med = (document.getElementById("utm-medium-input")?.value || "").trim();
    const camp = (document.getElementById("utm-campaign-input")?.value || "").trim();
    const previewEl = document.getElementById("utm-preview-url");
    if (!previewEl) return;

    try {
      const u = new URL(base);
      const qp = new URLSearchParams();
      if (src) qp.set("utm_source", src);
      if (med) qp.set("utm_medium", med);
      if (camp) qp.set("utm_campaign", camp);
      const qStr = qp.toString();
      const hash = u.hash || "";
      u.hash = "";
      u.search = qStr ? `?${qStr}` : "";
      previewEl.textContent = `${u.toString()}${hash}`;
    } catch (_) {
      previewEl.textContent = base;
    }
  }

  function loadUtmTab() {
    updateUtmPreview();
    const list = document.getElementById("utm-presets-list");
    if (!list) return;
    clearEl(list);

    const presets = [
      {
        title: "LinkedIn Featured Section",
        url: "https://sukirat-portfolio.vercel.app/?utm_source=linkedin&utm_medium=social&utm_campaign=featured_2026",
      },
      {
        title: "GitHub Profile README",
        url: "https://sukirat-portfolio.vercel.app/?utm_source=github&utm_medium=profile&utm_campaign=bio_link",
      },
      {
        title: "Instagram Bio",
        url: "https://sukirat-portfolio.vercel.app/?utm_source=instagram&utm_medium=social&utm_campaign=bio_2026",
      },
      {
        title: "Resume / CV PDF Link",
        url: "https://sukirat-portfolio.vercel.app/?utm_source=resume&utm_medium=pdf&utm_campaign=cv_2026",
      },
    ];

    presets.forEach((p) => {
      const item = document.createElement("div");
      item.className = "preset-item";
      const head = document.createElement("div");
      head.className = "preset-item-head";
      const title = document.createElement("span");
      title.className = "preset-item-title";
      title.textContent = p.title;
      const copyBtn = document.createElement("button");
      copyBtn.type = "button";
      copyBtn.className = "subtle-btn";
      copyBtn.textContent = "Copy Link";
      copyBtn.addEventListener("click", () => copyText(p.url, copyBtn, "Copy Link"));
      head.append(title, copyBtn);

      const urlSpan = document.createElement("span");
      urlSpan.className = "preset-item-url";
      urlSpan.textContent = p.url;
      item.append(head, urlSpan);
      list.appendChild(item);
    });
  }

  let activeReplyLead = null;

  function syncReplyExternalLinks() {
    const gmailLink = document.getElementById("reply-gmail-link");
    const mailtoLink = document.getElementById("reply-mailto-link");
    const subjEl = document.getElementById("reply-subject");
    const bodyEl = document.getElementById("reply-body");
    if (!gmailLink || !mailtoLink || !activeReplyLead) return;

    const to = (activeReplyLead.email || "").trim();
    const subject = (subjEl?.value || "").trim();
    const body = (bodyEl?.value || "").trim();

    gmailLink.href = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(
      to
    )}&su=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    mailtoLink.href = `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(
      subject
    )}&body=${encodeURIComponent(body)}`;
  }

  function openReplyModal(lead) {
    activeReplyLead = lead;
    const modal = document.getElementById("reply-modal");
    const recEl = document.getElementById("reply-modal-recipient");
    const subjEl = document.getElementById("reply-subject");
    const bodyEl = document.getElementById("reply-body");
    const errEl = document.getElementById("reply-modal-error");
    const hintEl = document.getElementById("reply-modal-hint");
    const disabledNote = document.getElementById("reply-modal-disabled-note");
    const submitBtn = document.getElementById("reply-modal-submit");
    const gmailLink = document.getElementById("reply-gmail-link");
    const mailtoLink = document.getElementById("reply-mailto-link");
    if (!modal) return;

    recEl.textContent = `To: ${lead.name} <${lead.email}>`;
    subjEl.value = `Re: ${lead.subject || "Your Portfolio Enquiry"}`;
    bodyEl.value = "";
    errEl.textContent = "";
    if (hintEl) hintEl.textContent = "";

    const repliesEnabled = Boolean(cachedLeadsData?.emailRepliesEnabled);
    disabledNote?.classList.toggle("is-hidden", repliesEnabled);
    submitBtn?.classList.toggle("is-hidden", !repliesEnabled);
    if (submitBtn) submitBtn.disabled = !repliesEnabled;

    gmailLink?.classList.toggle("is-hidden", repliesEnabled);
    mailtoLink?.classList.toggle("is-hidden", repliesEnabled);
    syncReplyExternalLinks();

    modal.classList.remove("is-hidden");
    bodyEl.focus();
  }

  function closeReplyModal() {
    activeReplyLead = null;
    document.getElementById("reply-modal")?.classList.add("is-hidden");
  }

  async function loadLeadsTab() {
    const params = new URLSearchParams();
    if (currentQuery) params.set("q", currentQuery);
    if (currentLeadStatus) params.set("status", currentLeadStatus);

    const data = await apiFetch(`/api/admin/leads?${params.toString()}`);
    cachedLeadsData = data;

    const counts = data.counts || {};
    document.getElementById("leads-stat-all").textContent = String(counts.all || 0);
    document.getElementById("leads-stat-new").textContent = String(counts.new || 0);
    document.getElementById("leads-stat-replied").textContent = String(counts.replied || 0);
    document.getElementById("leads-stat-discussion").textContent = String(counts.in_discussion || 0);
    document.getElementById("leads-stat-closed").textContent = String(counts.closed || 0);
    updateSidebarLeadsBadge(counts.new || 0);

    const listEl = document.getElementById("leads-cards-list");
    clearEl(listEl);

    if (!data.leads || data.leads.length === 0) {
      const card = document.createElement("article");
      card.className = "glass-card settings-card";
      const emptyMsg = document.createElement("p");
      emptyMsg.className = "cell-muted";
      emptyMsg.textContent = currentLeadStatus
        ? `No leads matching "${currentLeadStatus}" status.`
        : "No contact form leads yet.";
      card.appendChild(emptyMsg);
      listEl.appendChild(card);
      return;
    }

    for (const lead of data.leads) {
      const card = document.createElement("article");
      card.className = "glass-card lead-card";

      const top = document.createElement("div");
      top.className = "lead-card-top";

      const info = document.createElement("div");
      const sender = document.createElement("div");
      sender.className = "lead-card-sender";
      sender.textContent = lead.name;
      const meta = document.createElement("div");
      meta.className = "lead-card-meta";
      const mEmail = document.createElement("span");
      mEmail.textContent = lead.email;
      const mPhone = document.createElement("span");
      mPhone.className = lead.phone ? "lead-phone-pill" : "";
      mPhone.textContent = lead.phone ? `+${lead.phone}` : "No phone saved";
      const mDate = document.createElement("span");
      mDate.textContent = formatRelativeTime(lead.createdAt);
      const mSource = document.createElement("span");
      mSource.textContent = `Source: ${lead.source || "Direct"}`;
      meta.append(mEmail, mPhone, mDate, mSource);
      info.append(sender, meta);

      const statusSel = document.createElement("select");
      statusSel.className = "lead-status-select";
      statusSel.setAttribute("aria-label", `Lead status for ${lead.name}`);
      [
        { val: "new", label: "New" },
        { val: "replied", label: "Replied" },
        { val: "in_discussion", label: "In Discussion" },
        { val: "closed", label: "Closed" },
      ].forEach((opt) => {
        const o = document.createElement("option");
        o.value = opt.val;
        o.textContent = opt.label;
        if (lead.status === opt.val) o.selected = true;
        statusSel.appendChild(o);
      });
      statusSel.addEventListener("change", async () => {
        statusSel.disabled = true;
        try {
          await apiFetch(`/api/admin/leads/${encodeURIComponent(lead.id)}`, {
            method: "PATCH",
            body: JSON.stringify({ status: statusSel.value }),
          });
          await loadLeadsTab();
        } finally {
          statusSel.disabled = false;
        }
      });

      top.append(info, statusSel);

      const subj = document.createElement("div");
      subj.className = "lead-card-subject";
      subj.textContent = lead.subject;

      const msgBody = document.createElement("p");
      msgBody.className = "lead-card-body";
      msgBody.textContent = lead.message;

      const crmRow = document.createElement("div");
      crmRow.className = "lead-card-crm";

      const crmFieldsCol = document.createElement("div");
      crmFieldsCol.className = "lead-crm-fields";

      const phoneWrap = document.createElement("div");
      phoneWrap.className = "lead-phone-wrap";
      const phoneInput = document.createElement("input");
      phoneInput.type = "tel";
      phoneInput.className = "lead-phone-input";
      phoneInput.placeholder = "Add / edit WhatsApp phone (+91 98765 43210)...";
      phoneInput.value = lead.phone ? `+${lead.phone}` : "";
      phoneInput.maxLength = 20;
      phoneInput.setAttribute("aria-label", `Phone number for ${lead.name}`);
      const savePhoneBtn = document.createElement("button");
      savePhoneBtn.type = "button";
      savePhoneBtn.className = "subtle-btn";
      savePhoneBtn.textContent = lead.phone ? "Save Phone" : "Add Phone";
      const phoneErrEl = document.createElement("span");
      phoneErrEl.className = "lead-inline-error";
      phoneErrEl.setAttribute("role", "alert");

      phoneWrap.append(phoneInput, savePhoneBtn);

      const notesWrap = document.createElement("div");
      notesWrap.className = "lead-notes-wrap";
      const notesInput = document.createElement("textarea");
      notesInput.className = "lead-notes-input";
      notesInput.placeholder = "Private CRM notes...";
      notesInput.value = lead.notes || "";
      const saveNoteBtn = document.createElement("button");
      saveNoteBtn.type = "button";
      saveNoteBtn.className = "subtle-btn";
      saveNoteBtn.textContent = "Save Note";
      saveNoteBtn.addEventListener("click", async () => {
        saveNoteBtn.disabled = true;
        saveNoteBtn.textContent = "Saving...";
        try {
          await apiFetch(`/api/admin/leads/${encodeURIComponent(lead.id)}`, {
            method: "PATCH",
            body: JSON.stringify({ notes: notesInput.value }),
          });
          saveNoteBtn.textContent = "Saved";
          setTimeout(() => {
            if (saveNoteBtn.isConnected) saveNoteBtn.textContent = "Save Note";
          }, 1500);
        } finally {
          saveNoteBtn.disabled = false;
        }
      });
      notesWrap.append(notesInput, saveNoteBtn);
      crmFieldsCol.append(phoneWrap, phoneErrEl, notesWrap);

      const actions = document.createElement("div");
      actions.className = "lead-actions";

      const waLink = document.createElement("a");
      waLink.className = "subtle-btn";
      waLink.style.textDecoration = "none";
      const waMsg = `Hi ${lead.name}, following up on your portfolio enquiry regarding "${lead.subject}".`;

      function syncLeadWaButton(normalizedPhone) {
        if (normalizedPhone) {
          waLink.href = `https://wa.me/${encodeURIComponent(normalizedPhone)}?text=${encodeURIComponent(waMsg)}`;
          waLink.textContent = "WhatsApp";
          waLink.title = `Open WhatsApp chat with +${normalizedPhone}`;
        } else {
          waLink.href = `https://wa.me/?text=${encodeURIComponent(waMsg)}`;
          waLink.textContent = "Pick Contact on WhatsApp";
          waLink.title = "No phone saved yet — add number or pick contact in WhatsApp";
        }
        waLink.target = "_blank";
        waLink.rel = "noopener noreferrer";
      }

      syncLeadWaButton(lead.phone);

      savePhoneBtn.addEventListener("click", async () => {
        phoneErrEl.textContent = "";
        savePhoneBtn.disabled = true;
        savePhoneBtn.textContent = "Saving...";
        try {
          const updated = await apiFetch(`/api/admin/leads/${encodeURIComponent(lead.id)}`, {
            method: "PATCH",
            body: JSON.stringify({ phone: phoneInput.value }),
          });
          lead.phone = updated.phone || "";
          phoneInput.value = lead.phone ? `+${lead.phone}` : "";
          mPhone.className = lead.phone ? "lead-phone-pill" : "";
          mPhone.textContent = lead.phone ? `+${lead.phone}` : "No phone saved";
          syncLeadWaButton(lead.phone);
          savePhoneBtn.textContent = "Saved";
          setTimeout(() => {
            if (savePhoneBtn.isConnected) {
              savePhoneBtn.textContent = lead.phone ? "Save Phone" : "Add Phone";
            }
          }, 1500);
        } catch (err) {
          phoneErrEl.textContent = err.message || "Invalid phone number.";
          savePhoneBtn.textContent = lead.phone ? "Save Phone" : "Add Phone";
        } finally {
          savePhoneBtn.disabled = false;
        }
      });

      const replyBtn = document.createElement("button");
      replyBtn.type = "button";
      replyBtn.className = "subtle-btn";
      replyBtn.textContent = "Email Reply";
      replyBtn.addEventListener("click", () => openReplyModal(lead));

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "danger-btn";
      delBtn.textContent = "Delete";
      delBtn.addEventListener("click", async () => {
        if (delBtn.dataset.armed !== "1") {
          delBtn.dataset.armed = "1";
          delBtn.textContent = "Confirm?";
          setTimeout(() => {
            if (delBtn.isConnected) {
              delBtn.dataset.armed = "";
              delBtn.textContent = "Delete";
            }
          }, 3000);
          return;
        }
        delBtn.disabled = true;
        await apiFetch(`/api/admin/leads/${encodeURIComponent(lead.id)}`, { method: "DELETE" });
        await loadLeadsTab();
      });

      actions.append(waLink, replyBtn, delBtn);
      crmRow.append(crmFieldsCol, actions);
      card.append(top, subj, msgBody, crmRow);
      listEl.appendChild(card);
    }
  }

  async function loadUptimeTab(force = false) {
    const checkBtn = document.getElementById("uptime-check-now");
    if (checkBtn) {
      checkBtn.disabled = true;
      checkBtn.textContent = "Checking...";
    }

    try {
      const data = await apiFetch(`/api/admin/projects/uptime${force ? "?force=1" : ""}`);
      cachedUptimeData = data;
      const sum = data.summary || {};

      document.getElementById("uptime-total").textContent = String(sum.monitoredSites || 4);
      document.getElementById("uptime-healthy").textContent = `${sum.healthyCount || 0}/${sum.monitoredSites || 4}`;
      document.getElementById("uptime-avg-latency").textContent = sum.avgLatencyMs ? `${sum.avgLatencyMs}ms` : "—";

      const statusPill = document.getElementById("uptime-status-pill");
      if (sum.downCount > 0) {
        statusPill.textContent = `${sum.downCount} Down`;
        statusPill.className = "kpi-pill";
      } else {
        statusPill.textContent = "All Operational";
        statusPill.className = "kpi-pill";
      }

      document.getElementById("uptime-last-checked").textContent = `Last checked ${formatRelativeTime(sum.checkedAt)}${
        data.cached ? " (cached 2m)" : ""
      }`;

      const grid = document.getElementById("uptime-sites-grid");
      clearEl(grid);
      (data.sites || []).forEach((site) => {
        const card = document.createElement("article");
        card.className = "glass-card uptime-site-card";
        const head = document.createElement("div");
        head.className = "project-stat-head";
        const nameEl = document.createElement("h3");
        nameEl.className = "card-title";
        nameEl.textContent = site.name;
        const badge = document.createElement("span");
        badge.className =
          site.status === "up"
            ? "status-badge is-up"
            : site.status === "slow"
              ? "status-badge is-slow"
              : "status-badge is-down";
        badge.textContent = site.status.toUpperCase();
        head.append(nameEl, badge);

        const urlLink = document.createElement("a");
        urlLink.className = "uptime-site-url";
        urlLink.href = site.url;
        urlLink.target = "_blank";
        urlLink.rel = "noopener noreferrer";
        urlLink.textContent = site.url;

        const split = document.createElement("div");
        split.className = "project-split";
        const b1 = document.createElement("div");
        b1.className = "split-box";
        const l1 = document.createElement("span");
        l1.className = "split-label";
        l1.textContent = "HTTP Status";
        const n1 = document.createElement("span");
        n1.className = "split-num";
        n1.textContent = site.httpCode ? String(site.httpCode) : site.error || "ERR";
        b1.append(l1, n1);

        const b2 = document.createElement("div");
        b2.className = "split-box";
        const l2 = document.createElement("span");
        l2.className = "split-label";
        l2.textContent = "Latency";
        const n2 = document.createElement("span");
        n2.className = "split-num";
        n2.textContent = `${site.latencyMs || 0}ms`;
        b2.append(l2, n2);

        split.append(b1, b2);
        card.append(head, urlLink, split);
        grid.appendChild(card);
      });

      const histBody = document.getElementById("uptime-history-body");
      clearEl(histBody);
      (data.history || []).forEach((h) => {
        const tr = document.createElement("tr");
        const tdSite = document.createElement("td");
        tdSite.textContent = h.name;
        const tdSt = document.createElement("td");
        const b = document.createElement("span");
        b.className = h.status === "up" ? "status-badge is-up" : h.status === "slow" ? "status-badge is-slow" : "status-badge is-down";
        b.textContent = h.status.toUpperCase();
        tdSt.appendChild(b);
        const tdCode = document.createElement("td");
        tdCode.className = "cell-muted";
        tdCode.textContent = String(h.httpCode || "ERR");
        const tdLat = document.createElement("td");
        tdLat.className = "col-right";
        tdLat.textContent = `${h.latencyMs}ms`;
        const tdTime = document.createElement("td");
        tdTime.className = "col-right cell-muted";
        tdTime.textContent = formatRelativeTime(h.checkedAt);
        tr.append(tdSite, tdSt, tdCode, tdLat, tdTime);
        histBody.appendChild(tr);
      });
    } finally {
      if (checkBtn) {
        checkBtn.disabled = false;
        checkBtn.textContent = "Check All Now";
      }
    }
  }

  async function loadSecurityTab() {
    const params = new URLSearchParams();
    if (currentAuditFilter) params.set("action", currentAuditFilter);
    const data = await apiFetch(`/api/admin/security?${params.toString()}`);
    cachedSecurityData = data;

    document.getElementById("sec-otp-status").textContent = data.otpEnabled ? "Active" : "Bypass (Dev)";
    document.getElementById("sec-sessions-count").textContent = String((data.activeSessions || []).length);
    document.getElementById("sec-token-version").textContent = `v${data.tokenVersion || 1}`;

    const sessList = document.getElementById("security-sessions-list");
    clearEl(sessList);
    if (!data.activeSessions || data.activeSessions.length === 0) {
      renderCompactEmptyState(sessList, "No active session rows recorded");
    } else {
      data.activeSessions.forEach((s) => {
        const row = document.createElement("div");
        row.className = "compact-row";
        const main = document.createElement("div");
        main.className = "compact-row-main";
        const title = document.createElement("span");
        title.className = "compact-row-title";
        title.textContent = `${s.browser} (${s.device})`;
        const sub = document.createElement("span");
        sub.className = "compact-row-sub";
        sub.textContent = `Created ${formatRelativeTime(s.createdAt)} · Last seen ${formatRelativeTime(s.lastSeenAt)}`;
        main.append(title, sub);
        const badge = document.createElement("span");
        badge.className = s.isCurrent ? "status-badge is-up" : "status-badge is-read";
        badge.textContent = s.isCurrent ? "Current" : "Active";
        row.append(main, badge);
        sessList.appendChild(row);
      });
    }

    const auditBody = document.getElementById("security-audit-body");
    clearEl(auditBody);
    const logs = data.auditLogs || [];
    if (logs.length === 0) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = 3;
      td.className = "table-empty";
      td.textContent = "No audit events recorded yet";
      tr.appendChild(td);
      auditBody.appendChild(tr);
    } else {
      logs.forEach((log) => {
        const tr = document.createElement("tr");
        const tdAct = document.createElement("td");
        tdAct.textContent = log.action;
        const tdDev = document.createElement("td");
        tdDev.className = "cell-muted";
        tdDev.textContent = log.device || "Unknown";
        const tdTime = document.createElement("td");
        tdTime.className = "col-right cell-muted";
        tdTime.textContent = formatRelativeTime(log.timestamp);
        tr.append(tdAct, tdDev, tdTime);
        auditBody.appendChild(tr);
      });
    }
  }

  async function loadSettingsTab() {
    syncExcludeToggle();
    const data = await apiFetch("/api/admin/settings");
    const tgBtn = document.getElementById("toggle-telegram-alerts");
    const autoBtn = document.getElementById("toggle-auto-thankyou");
    const noteEl = document.getElementById("email-replies-env-note");

    tgBtn?.setAttribute("aria-checked", String(Boolean(data.telegramLeadAlertsEnabled)));
    autoBtn?.setAttribute("aria-checked", String(Boolean(data.autoThankYouEmailEnabled)));
    if (noteEl && data.emailRepliesEnvEnabled) {
      noteEl.textContent = "Custom domain email replies are enabled (LEAD_EMAIL_REPLIES_ENABLED=true).";
    }
  }

  function loadActiveTab() {
    stopLivePolling();
    if (activeTab === "overview") {
      loadOverviewTab().catch(() => {});
    } else if (activeTab === "live") {
      loadLiveTab().catch(() => {});
      startLivePolling();
    } else if (activeTab === "funnel") {
      loadFunnelTab().catch(() => {});
    } else if (activeTab === "projects") {
      loadProjectsTab().catch(() => {});
    } else if (activeTab === "referrers") {
      loadReferrersTab().catch(() => {});
    } else if (activeTab === "utm") {
      loadUtmTab();
    } else if (activeTab === "leads") {
      loadLeadsTab().catch(() => {});
    } else if (activeTab === "uptime") {
      loadUptimeTab(false).catch(() => {});
    } else if (activeTab === "security") {
      loadSecurityTab().catch(() => {});
    } else if (activeTab === "settings") {
      loadSettingsTab().catch(() => {});
    }
  }

  function switchTab(nextTab) {
    activeTab = nextTab;
    const meta = TAB_TITLES[nextTab] || TAB_TITLES.overview;
    const crumbEl = document.getElementById("breadcrumb-current");
    const titleAccentEl = document.getElementById("page-title-accent");
    if (crumbEl) crumbEl.textContent = meta.crumb;
    if (titleAccentEl) titleAccentEl.textContent = meta.accent;

    sidebarTabs.forEach((btn) => {
      btn.classList.toggle("is-active", btn.getAttribute("data-tab") === nextTab);
    });
    tabPanels.forEach((panel) => {
      panel.classList.toggle("is-active", panel.id === `tab-${nextTab}`);
    });
    closeSidebar();
    loadActiveTab();
  }

  function exportCurrentViewCsv() {
    if (activeTab === "leads" || cachedLeadsData?.leads?.length) {
      if (activeTab === "leads" && cachedLeadsData?.leads) {
        downloadCsvFile(
          `portfolio-leads-${new Date().toISOString().slice(0, 10)}.csv`,
          ["Name", "Email", "Phone", "Subject", "Message", "Status", "Notes", "Source", "Submitted"],
          cachedLeadsData.leads.map((l) => [
            l.name,
            l.email,
            l.phone ? `+${l.phone}` : "",
            l.subject,
            l.message,
            l.status,
            l.notes,
            l.source,
            l.createdAt,
          ])
        );
        return;
      }
    }

    if (activeTab === "referrers" && cachedReferrersData?.referrers) {
      downloadCsvFile(
        `portfolio-referrers-${currentRange}.csv`,
        ["Source", "Host", "UTM Source", "UTM Medium", "UTM Campaign", "Views", "Unique Visitors"],
        cachedReferrersData.referrers.map((r) => [
          r.source,
          r.host,
          r.utmSource,
          r.utmMedium,
          r.utmCampaign,
          r.views,
          r.uniqueVisitors,
        ])
      );
      return;
    }

    const visitors = cachedOverviewData?.recentVisitors || [];
    downloadCsvFile(
      `portfolio-overview-${currentRange}.csv`,
      ["Location", "Source", "Device", "Page", "Time"],
      visitors.map((v) => [v.location, v.source, v.device, v.path, v.createdAt])
    );
  }

  let cmdSelectedIdx = 0;
  function getCommandItems(query) {
    const base = [
      ...Object.entries(TAB_TITLES).map(([id, m]) => ({
        label: `Go to ${m.crumb}`,
        hint: "Tab",
        run: () => switchTab(id),
      })),
      { label: "Set Range: Last 7 days", hint: "Filter", run: () => { rangeSelect.value = "7d"; currentRange = "7d"; loadActiveTab(); } },
      { label: "Set Range: Last 30 days", hint: "Filter", run: () => { rangeSelect.value = "30d"; currentRange = "30d"; loadActiveTab(); } },
      { label: "Set Range: All time", hint: "Filter", run: () => { rangeSelect.value = "all"; currentRange = "all"; loadActiveTab(); } },
      { label: "Export Current View CSV", hint: "Action", run: exportCurrentViewCsv },
      { label: "Run Uptime Health Check Now", hint: "Action", run: () => { switchTab("uptime"); loadUptimeTab(true); } },
    ];
    const q = String(query || "").trim().toLowerCase();
    return q ? base.filter((item) => item.label.toLowerCase().includes(q)) : base;
  }

  function renderCommandResults() {
    const resultsEl = document.getElementById("cmd-palette-results");
    const inputEl = document.getElementById("cmd-palette-input");
    if (!resultsEl) return;
    const items = getCommandItems(inputEl?.value || "");
    cmdSelectedIdx = Math.max(0, Math.min(cmdSelectedIdx, Math.max(0, items.length - 1)));
    clearEl(resultsEl);

    items.forEach((item, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = idx === cmdSelectedIdx ? "cmd-item is-selected" : "cmd-item";
      const lbl = document.createElement("span");
      lbl.textContent = item.label;
      const hint = document.createElement("span");
      hint.className = "cmd-item-hint";
      hint.textContent = item.hint;
      btn.append(lbl, hint);
      btn.addEventListener("click", () => {
        closeCommandPalette();
        item.run();
      });
      resultsEl.appendChild(btn);
    });
  }

  function openCommandPalette() {
    const modal = document.getElementById("cmd-palette-modal");
    const inputEl = document.getElementById("cmd-palette-input");
    if (!modal || !inputEl) return;
    inputEl.value = "";
    cmdSelectedIdx = 0;
    modal.classList.remove("is-hidden");
    renderCommandResults();
    inputEl.focus();
  }

  function closeCommandPalette() {
    document.getElementById("cmd-palette-modal")?.classList.add("is-hidden");
  }

  function syncExcludeToggle() {
    const btn = document.getElementById("exclude-browser-toggle");
    const statusText = document.getElementById("exclude-status-text");
    if (!btn || !statusText) return;

    let excluded = false;
    try {
      excluded = localStorage.getItem(EXCLUDE_KEY) === "1";
    } catch (_) {
      excluded = false;
    }

    btn.setAttribute("aria-checked", String(excluded));
    statusText.textContent = excluded
      ? "Excluded: this browser will not trigger tracking events"
      : "Active: this browser is tracked normally";
  }

  async function handleLogout() {
    try {
      await apiFetch("/api/admin/logout", { method: "POST" });
    } catch (_) {
      // Clear local UI state regardless
    }
    showLogin();
  }

  function wireEvents() {
    sidebarTabs.forEach((btn) => {
      btn.addEventListener("click", () => {
        const next = btn.getAttribute("data-tab");
        if (next) switchTab(next);
      });
    });

    document.querySelectorAll("[data-jump-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = btn.getAttribute("data-jump-tab");
        if (target) switchTab(target);
      });
    });

    menuTrigger?.addEventListener("click", openSidebar);
    sidebarClose?.addEventListener("click", closeSidebar);
    sidebarBackdrop?.addEventListener("click", closeSidebar);

    rangeSelect?.addEventListener("change", () => {
      currentRange = rangeSelect.value;
      loadActiveTab();
    });

    searchInput?.addEventListener("input", () => {
      clearTimeout(searchDebounceTimer);
      searchDebounceTimer = setTimeout(() => {
        currentQuery = searchInput.value.trim();
        loadActiveTab();
      }, 280);
    });

    document.getElementById("topbar-export-csv")?.addEventListener("click", exportCurrentViewCsv);
    document.getElementById("leads-export-csv-btn")?.addEventListener("click", () => {
      activeTab = "leads";
      exportCurrentViewCsv();
    });
    document.getElementById("cmd-palette-trigger")?.addEventListener("click", openCommandPalette);
    document.getElementById("cmd-palette-close")?.addEventListener("click", closeCommandPalette);
    document.getElementById("cmd-palette-modal")?.addEventListener("click", (e) => {
      if (e.target.id === "cmd-palette-modal") closeCommandPalette();
    });
    document.getElementById("cmd-palette-input")?.addEventListener("input", () => {
      cmdSelectedIdx = 0;
      renderCommandResults();
    });
    document.getElementById("cmd-palette-input")?.addEventListener("keydown", (e) => {
      const items = getCommandItems(e.currentTarget.value);
      if (e.key === "ArrowDown") {
        e.preventDefault();
        cmdSelectedIdx = Math.min(items.length - 1, cmdSelectedIdx + 1);
        renderCommandResults();
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        cmdSelectedIdx = Math.max(0, cmdSelectedIdx - 1);
        renderCommandResults();
      } else if (e.key === "Enter" && items[cmdSelectedIdx]) {
        e.preventDefault();
        closeCommandPalette();
        items[cmdSelectedIdx].run();
      } else if (e.key === "Escape") {
        closeCommandPalette();
      }
    });

    document.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k" && !dashboardShell.classList.contains("is-hidden")) {
        e.preventDefault();
        openCommandPalette();
      } else if (e.key === "Escape") {
        closeCommandPalette();
        closeReplyModal();
      }
    });

    document.getElementById("refresh-live-btn")?.addEventListener("click", () => loadLiveTab());
    document.getElementById("uptime-check-now")?.addEventListener("click", () => loadUptimeTab(true));
    document.getElementById("sidebar-logout")?.addEventListener("click", handleLogout);

    // UTM builder interactive wiring
    document.querySelectorAll("#utm-source-chips .chip-btn").forEach((chip) => {
      chip.addEventListener("click", () => {
        document.querySelectorAll("#utm-source-chips .chip-btn").forEach((c) => c.classList.remove("is-active"));
        chip.classList.add("is-active");
        const srcInput = document.getElementById("utm-source-input");
        if (srcInput) srcInput.value = chip.getAttribute("data-utm-src") || "linkedin";
        updateUtmPreview();
      });
    });
    ["utm-base-url", "utm-source-input", "utm-medium-input", "utm-campaign-input"].forEach((id) => {
      document.getElementById(id)?.addEventListener("input", updateUtmPreview);
      document.getElementById(id)?.addEventListener("change", updateUtmPreview);
    });
    document.getElementById("utm-copy-btn")?.addEventListener("click", (e) => {
      const url = document.getElementById("utm-preview-url")?.textContent || "";
      copyText(url, e.currentTarget, "Copy Tagged URL");
    });

    // Leads status filter pills
    document.querySelectorAll("#leads-status-filters .chip-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#leads-status-filters .chip-btn").forEach((b) => b.classList.remove("is-active"));
        btn.classList.add("is-active");
        currentLeadStatus = btn.getAttribute("data-lead-filter") || "";
        loadLeadsTab().catch(() => {});
      });
    });

    // Reply modal wiring
    document.getElementById("reply-modal-close")?.addEventListener("click", closeReplyModal);
    document.getElementById("reply-modal-cancel")?.addEventListener("click", closeReplyModal);
    document.getElementById("reply-subject")?.addEventListener("input", syncReplyExternalLinks);
    document.getElementById("reply-body")?.addEventListener("input", syncReplyExternalLinks);

    function handleExternalReplyClick(event, channelName) {
      if (!activeReplyLead) {
        event.preventDefault();
        return;
      }
      const errEl = document.getElementById("reply-modal-error");
      const hintEl = document.getElementById("reply-modal-hint");
      const subjEl = document.getElementById("reply-subject");
      const bodyEl = document.getElementById("reply-body");

      const to = (activeReplyLead.email || "").trim();
      const subject = (subjEl?.value || "").trim();
      const body = (bodyEl?.value || "").trim();

      if (!to || !subject || !body) {
        event.preventDefault();
        if (errEl) {
          errEl.textContent = !subject
            ? "Please enter a subject before opening your email client."
            : !body
              ? "Please enter a message before opening your email client."
              : "Missing recipient email address.";
        }
        (!subject ? subjEl : bodyEl)?.focus();
        return;
      }

      if (errEl) errEl.textContent = "";
      syncReplyExternalLinks();
      if (hintEl) {
        hintEl.textContent = `${channelName} opened — switch lead status to Replied after sending.`;
      }
    }

    document.getElementById("reply-gmail-link")?.addEventListener("click", (e) =>
      handleExternalReplyClick(e, "Gmail compose")
    );
    document.getElementById("reply-mailto-link")?.addEventListener("click", (e) =>
      handleExternalReplyClick(e, "Mail App")
    );

    document.getElementById("reply-modal-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!activeReplyLead) return;

      if (!cachedLeadsData?.emailRepliesEnabled) {
        document.getElementById("reply-gmail-link")?.click();
        return;
      }

      const errEl = document.getElementById("reply-modal-error");
      const btn = document.getElementById("reply-modal-submit");
      errEl.textContent = "";
      btn.disabled = true;
      btn.textContent = "Sending...";
      try {
        await apiFetch(`/api/admin/leads/${encodeURIComponent(activeReplyLead.id)}/reply`, {
          method: "POST",
          body: JSON.stringify({
            subject: document.getElementById("reply-subject").value,
            message: document.getElementById("reply-body").value,
          }),
        });
        closeReplyModal();
        await loadLeadsTab();
      } catch (err) {
        errEl.textContent = err.message || "Failed to send reply.";
      } finally {
        btn.disabled = false;
        btn.textContent = "Send Reply";
      }
    });

    // Security tab wiring
    document.querySelectorAll("#security-audit-filters .chip-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#security-audit-filters .chip-btn").forEach((b) => b.classList.remove("is-active"));
        btn.classList.add("is-active");
        currentAuditFilter = btn.getAttribute("data-audit-filter") || "";
        loadSecurityTab().catch(() => {});
      });
    });
    document.getElementById("logout-all-btn")?.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      if (btn.dataset.armed !== "1") {
        btn.dataset.armed = "1";
        btn.textContent = "Confirm Logout All?";
        setTimeout(() => {
          if (btn.isConnected) {
            btn.dataset.armed = "";
            btn.textContent = "Logout All Devices";
          }
        }, 3500);
        return;
      }
      btn.disabled = true;
      await apiFetch("/api/admin/security/logout-all", { method: "POST" }).catch(() => {});
      showLogin();
    });

    // Settings toggles, digest, and clear test data
    document.getElementById("exclude-browser-toggle")?.addEventListener("click", () => {
      let current = false;
      try {
        current = localStorage.getItem(EXCLUDE_KEY) === "1";
        localStorage.setItem(EXCLUDE_KEY, current ? "0" : "1");
      } catch (_) {
        // Ignore storage error
      }
      syncExcludeToggle();
    });

    document.getElementById("toggle-telegram-alerts")?.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      const next = btn.getAttribute("aria-checked") !== "true";
      btn.setAttribute("aria-checked", String(next));
      await apiFetch("/api/admin/settings", {
        method: "PATCH",
        body: JSON.stringify({ telegramLeadAlertsEnabled: next }),
      }).catch(() => {});
    });

    document.getElementById("toggle-auto-thankyou")?.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      const next = btn.getAttribute("aria-checked") !== "true";
      btn.setAttribute("aria-checked", String(next));
      await apiFetch("/api/admin/settings", {
        method: "PATCH",
        body: JSON.stringify({ autoThankYouEmailEnabled: next }),
      }).catch(() => {});
    });

    async function sendTestDigest(statusEl) {
      if (statusEl) statusEl.textContent = "Sending weekly digest test...";
      try {
        await apiFetch("/api/admin/digest/send-test", { method: "POST" });
        if (statusEl) statusEl.textContent = "Test digest email sent to your admin inbox.";
      } catch (err) {
        if (statusEl) statusEl.textContent = err.message || "Unable to send test digest.";
      }
    }

    document.getElementById("quick-send-digest")?.addEventListener("click", () =>
      sendTestDigest(document.getElementById("quick-action-status"))
    );
    document.getElementById("send-test-digest-btn")?.addEventListener("click", () =>
      sendTestDigest(document.getElementById("digest-status-msg"))
    );

    document.getElementById("clear-analytics-btn")?.addEventListener("click", async () => {
      const input = document.getElementById("clear-data-confirm-input");
      const statusEl = document.getElementById("clear-data-status");
      if (!input || input.value.trim() !== "CLEAR") {
        if (statusEl) statusEl.textContent = 'Type "CLEAR" in the box first to confirm.';
        return;
      }
      if (statusEl) statusEl.textContent = "Clearing analytics telemetry...";
      try {
        const res = await apiFetch("/api/admin/maintenance/clear-analytics", {
          method: "POST",
          body: JSON.stringify({ confirm: "CLEAR" }),
        });
        input.value = "";
        if (statusEl) {
          statusEl.textContent = `Cleared ${res.deletedEvents || 0} events and ${res.deletedSessions || 0} sessions. Leads & audit logs preserved.`;
        }
      } catch (err) {
        if (statusEl) statusEl.textContent = err.message || "Unable to clear data.";
      }
    });

    togglePasswordBtn?.addEventListener("click", () => {
      const showing = loginPasswordInput.type === "text";
      loginPasswordInput.type = showing ? "password" : "text";
      togglePasswordBtn.setAttribute("aria-pressed", String(!showing));
      togglePasswordBtn.setAttribute("aria-label", showing ? "Show password" : "Hide password");
    });

    loginForm?.addEventListener("submit", async (event) => {
      event.preventDefault();
      loginErrorEl.textContent = "";
      loginSubmitBtn.disabled = true;
      loginSubmitLabel.textContent = "Authenticating...";

      try {
        const data = await apiFetch("/api/admin/login", {
          method: "POST",
          body: JSON.stringify({
            email: loginEmailInput.value.trim(),
            password: loginPasswordInput.value,
          }),
        });
        if (data.requiresOtp) {
          showOtpStep(data);
        } else if (data.authenticated) {
          showDashboard(data.email);
        }
      } catch (err) {
        loginErrorEl.textContent = err.message || "Invalid credentials";
      } finally {
        loginSubmitBtn.disabled = false;
        loginSubmitLabel.textContent = "Sign In";
      }
    });

    async function verifySubmittedOtp(code) {
      const seq = ++otpRequestSeq;
      otpErrorEl.textContent = "";
      otpStatusEl.textContent = "";
      liquidEngine.setState("verifying");
      updateOtpTimersAndControls();

      try {
        const data = await apiFetch("/api/admin/login/verify-otp", {
          method: "POST",
          body: JSON.stringify({
            challengeId: otpChallengeId,
            otp: code,
          }),
        });

        if (seq !== otpRequestSeq) return;

        if (data.authenticated) {
          primeCheckmarkPath();
          liquidEngine.setState("success");

          if (reduceMotion) {
            if (otpCheckPath) {
              otpCheckPath.style.strokeDashoffset = "0";
            }
            otpVerifiedLabel?.classList.add("is-visible");
            otpSuccessTimer = setTimeout(() => {
              if (seq !== otpRequestSeq) return;
              showDashboard(data.email);
            }, 450);
          } else {
            // Brief 200ms settle while circle stabilizes, then smooth 1000ms checkmark draw
            otpCheckDrawTimer = setTimeout(() => {
              if (seq !== otpRequestSeq || !otpCheckPath) return;
              otpCheckPath.style.transition = "stroke-dashoffset 1000ms cubic-bezier(0.22, 1, 0.36, 1)";
              otpCheckPath.style.strokeDashoffset = "0";
            }, 200);

            // Fade in "Verified" gently around halfway through the tick draw
            otpVerifiedLabelTimer = setTimeout(() => {
              if (seq !== otpRequestSeq) return;
              otpVerifiedLabel?.classList.add("is-visible");
            }, 550);

            // Hold finished green tick before unlocking dashboard (~2000ms total)
            otpSuccessTimer = setTimeout(() => {
              if (seq !== otpRequestSeq) return;
              showDashboard(data.email);
            }, 2000);
          }
        }
      } catch (err) {
        if (seq !== otpRequestSeq) return;

        const errCode = err.data?.code;
        if (errCode === "CHALLENGE_EXPIRED" || errCode === "MAX_ATTEMPTS") {
          otpLockedOut = true;
          isVerifyingOtp = false;
          otpErrorEl.textContent = err.message || "Verification session closed. Please sign in again.";
          liquidEngine.setState("error");
          otpResetErrorTimer = setTimeout(() => {
            if (seq !== otpRequestSeq) return;
            setOtpCode("");
            liquidEngine.resetToIdle();
            updateOtpTimersAndControls();
          }, reduceMotion ? 260 : 650);
          updateOtpTimersAndControls();
          return;
        }

        if (errCode === "OTP_EXPIRED") {
          otpExpiresAtMs = Date.now();
          isVerifyingOtp = false;
          otpErrorEl.textContent = err.message || "Code expired. Click Resend OTP to get a new code.";
          setOtpCode("");
          liquidEngine.resetToIdle();
          updateOtpTimersAndControls();
          return;
        }

        if (err.status === 401) {
          const remaining = err.data?.remainingAttempts;
          otpErrorEl.textContent =
            typeof remaining === "number"
              ? `Incorrect code · ${remaining} attempt${remaining === 1 ? "" : "s"} left`
              : "Incorrect code";
          liquidEngine.setState("error");

          otpResetErrorTimer = setTimeout(() => {
            if (seq !== otpRequestSeq) return;
            setOtpCode("");
            isVerifyingOtp = false;
            liquidEngine.resetToIdle();
            updateOtpTimersAndControls();
            requestAnimationFrame(() => focusOtpInput());
          }, reduceMotion ? 260 : 720);
          return;
        }

        // Rate-limited / transient network or server error
        isVerifyingOtp = false;
        otpErrorEl.textContent = err.message || "Unable to verify code. Please try again.";
        setOtpCode("");
        liquidEngine.resetToIdle();
        updateOtpTimersAndControls();
        requestAnimationFrame(() => focusOtpInput());
      }
    }

    function scheduleAutoVerifyIfReady() {
      if (otpCode.length !== 6 || isVerifyingOtp || otpLockedOut) return;

      if (Date.now() >= otpExpiresAtMs) {
        otpErrorEl.textContent = "Code expired — click Resend OTP to get a new code.";
        setOtpCode("");
        updateOtpTimersAndControls();
        return;
      }

      isVerifyingOtp = true;
      otpErrorEl.textContent = "";
      otpStatusEl.textContent = "";
      if (otpHiddenInput) otpHiddenInput.disabled = true;
      updateOtpTimersAndControls();

      const capturedCode = otpCode;
      clearTimeout(otpAutoVerifyTimer);
      otpAutoVerifyTimer = setTimeout(() => {
        verifySubmittedOtp(capturedCode);
      }, reduceMotion ? 80 : 220);
    }

    window.addEventListener("resize", () => {
      liquidEngine.resize();
    });

    otpLiquidStage?.addEventListener("click", () => {
      focusOtpInput();
    });

    otpHiddenInput?.addEventListener("focus", () => {
      otpInputFocused = true;
      const end = otpHiddenInput.value.length;
      try {
        otpHiddenInput.setSelectionRange(end, end);
      } catch (_) {
        // Ignore
      }
      liquidEngine.syncDigits();
    });

    otpHiddenInput?.addEventListener("blur", () => {
      otpInputFocused = false;
      liquidEngine.syncDigits();
    });

    otpHiddenInput?.addEventListener("input", () => {
      if (isVerifyingOtp || otpLockedOut) {
        otpHiddenInput.value = otpCode;
        return;
      }
      otpErrorEl.textContent = "";
      setOtpCode(otpHiddenInput.value);
      scheduleAutoVerifyIfReady();
    });

    otpHiddenInput?.addEventListener("paste", (event) => {
      if (isVerifyingOtp || otpLockedOut) {
        event.preventDefault();
        return;
      }
      event.preventDefault();
      const pasted = (event.clipboardData?.getData("text") || "").replace(/\D/g, "").slice(0, 6);
      if (!pasted) return;
      otpErrorEl.textContent = "";
      setOtpCode(pasted);
      scheduleAutoVerifyIfReady();
    });

    otpHiddenInput?.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        if (!isVerifyingOtp && otpCode.length === 6) {
          scheduleAutoVerifyIfReady();
        }
      }
    });

    otpForm?.addEventListener("submit", (event) => {
      event.preventDefault();
      if (!isVerifyingOtp && otpCode.length === 6) {
        scheduleAutoVerifyIfReady();
      }
    });

    otpResendBtn?.addEventListener("click", async () => {
      if (otpResending || isVerifyingOtp || otpLockedOut || resendsRemaining <= 0) return;

      otpResending = true;
      otpErrorEl.textContent = "";
      otpStatusEl.textContent = "";
      updateOtpTimersAndControls();

      try {
        const data = await apiFetch("/api/admin/login/resend-otp", {
          method: "POST",
          body: JSON.stringify({ challengeId: otpChallengeId }),
        });

        setOtpCode("");
        liquidEngine.resetToIdle();
        otpExpiresAtMs = Date.now() + (Number(data.expiresInSeconds) || 300) * 1000;
        resendAvailableAtMs = Date.now() + (Number(data.resendCooldownSeconds) || 45) * 1000;
        resendsRemaining = Number.isFinite(Number(data.resendsRemaining))
          ? Number(data.resendsRemaining)
          : Math.max(0, resendsRemaining - 1);

        otpStatusEl.textContent = "New code sent.";
        requestAnimationFrame(() => focusOtpInput());
      } catch (err) {
        otpErrorEl.textContent = err.message || "Unable to resend verification code.";
        const retrySec = Number(err.data?.retryAfterSeconds);
        if (Number.isFinite(retrySec) && retrySec > 0) {
          resendAvailableAtMs = Date.now() + retrySec * 1000;
        }
        const errCode = err.data?.code;
        if (errCode === "CHALLENGE_EXPIRED" || errCode === "MAX_RESENDS") {
          otpLockedOut = true;
        }
      } finally {
        otpResending = false;
        updateOtpTimersAndControls();
      }
    });

    document.querySelectorAll('[data-action="copy-portfolio"]').forEach((btn) => {
      btn.addEventListener("click", () =>
        copyText("https://sukirat-portfolio.vercel.app/", btn, "Copy Portfolio URL")
      );
    });

    otpBackBtn?.addEventListener("click", () => {
      showLogin();
      requestAnimationFrame(() => loginEmailInput?.focus());
    });
  }

  async function init() {
    showBoot();
    wireEvents();

    try {
      const session = await apiFetch("/api/admin/me");
      if (session?.authenticated) {
        showDashboard(session.email, session.unreadLeadsCount || 0);
      } else {
        showLogin();
      }
    } catch (_) {
      showLogin();
    }
  }

  init();
})();

