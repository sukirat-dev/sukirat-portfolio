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
  let liveRefreshTimer = null;
  let searchDebounceTimer = null;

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

  function setKpiPill(el, change) {
    if (!el) return;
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

  function showDashboard(adminEmail) {
    liquidEngine.stop();
    resetOtpState();
    bootScreen.classList.add("is-hidden");
    loginScreen.classList.add("is-hidden");
    dashboardShell.classList.remove("is-hidden");

    const emailEl = document.getElementById("settings-admin-email");
    if (emailEl) emailEl.textContent = adminEmail || "Admin";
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

  async function loadOverviewTab() {
    const params = new URLSearchParams({ range: currentRange });
    if (currentQuery) params.set("q", currentQuery);
    const data = await apiFetch(`/api/admin/overview?${params.toString()}`);

    onlineCountText.textContent = `${data.onlineCount || 0} online`;
    pageMeta.textContent = `Updated ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;

    animateCounter(document.getElementById("kpi-total"), data.kpis.totalVisitors);
    animateCounter(document.getElementById("kpi-unique"), data.kpis.uniqueVisitors);
    animateCounter(document.getElementById("kpi-projects"), data.kpis.projectClicks);
    animateCounter(document.getElementById("kpi-leads"), data.kpis.contactAndWhatsapp);

    setKpiPill(document.getElementById("kpi-total-change"), data.kpis.changes.totalVisitors);
    setKpiPill(document.getElementById("kpi-unique-change"), data.kpis.changes.uniqueVisitors);
    setKpiPill(document.getElementById("kpi-projects-change"), data.kpis.changes.projectClicks);
    setKpiPill(document.getElementById("kpi-leads-change"), data.kpis.changes.contactAndWhatsapp);

    renderAreaChart(data.series);
    renderBars(
      document.getElementById("referrers-bars"),
      data.topReferrers.map((r) => ({ label: r.source, count: r.count, percentage: r.percentage })),
      "",
      true
    );
    renderRecentVisitors(data.recentVisitors);
    renderBars(
      document.getElementById("clicks-bars"),
      data.clicksBreakdown.map((c) => ({ label: c.label, count: c.count })),
      "clicks",
      false
    );
  }

  async function loadLiveTab() {
    const params = new URLSearchParams();
    if (currentQuery) params.set("q", currentQuery);
    const data = await apiFetch(`/api/admin/live?${params.toString()}`);
    onlineCountText.textContent = `${data.onlineCount || 0} online`;

    const tbody = document.getElementById("live-visitors-body");
    clearEl(tbody);

    if (!data.sessions || data.sessions.length === 0) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = 5;
      td.className = "table-empty";
      td.textContent = "No active visitors in the last 5 minutes";
      tr.appendChild(td);
      tbody.appendChild(tr);
      return;
    }

    for (const s of data.sessions) {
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

  async function loadProjectsTab() {
    const data = await apiFetch(`/api/admin/projects?range=${encodeURIComponent(currentRange)}`);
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
      card.append(head, split);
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

      const tdSrc = document.createElement("td");
      tdSrc.textContent = r.source || "Direct";

      const tdHost = document.createElement("td");
      tdHost.className = "cell-muted";
      tdHost.textContent = r.host || "—";

      const tdUtmS = document.createElement("td");
      tdUtmS.className = "cell-muted";
      tdUtmS.textContent = r.utmSource || "—";

      const tdUtmM = document.createElement("td");
      tdUtmM.className = "cell-muted";
      tdUtmM.textContent = r.utmMedium || "—";

      const tdUtmC = document.createElement("td");
      tdUtmC.className = "cell-muted";
      tdUtmC.textContent = r.utmCampaign || "—";

      const tdViews = document.createElement("td");
      tdViews.className = "col-right";
      tdViews.textContent = String(r.views || 0);

      const tdUnique = document.createElement("td");
      tdUnique.className = "col-right cell-muted";
      tdUnique.textContent = String(r.uniqueVisitors || 0);

      tr.append(tdSrc, tdHost, tdUtmS, tdUtmM, tdUtmC, tdViews, tdUnique);
      tbody.appendChild(tr);
    }
  }

  async function loadLeadsTab() {
    const params = new URLSearchParams();
    if (currentQuery) params.set("q", currentQuery);
    const data = await apiFetch(`/api/admin/leads?${params.toString()}`);

    const tbody = document.getElementById("leads-body");
    clearEl(tbody);

    if (!data.leads || data.leads.length === 0) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = 5;
      td.className = "table-empty";
      td.textContent = "No data yet";
      tr.appendChild(td);
      tbody.appendChild(tr);
      return;
    }

    for (const lead of data.leads) {
      const tr = document.createElement("tr");

      const tdVisitor = document.createElement("td");
      const nameSpan = document.createElement("span");
      nameSpan.textContent = lead.name;
      const emailSpan = document.createElement("span");
      emailSpan.className = "lead-email";
      emailSpan.textContent = lead.email;
      tdVisitor.append(nameSpan, emailSpan);

      const tdMsg = document.createElement("td");
      const subj = document.createElement("strong");
      subj.textContent = lead.subject;
      const body = document.createElement("p");
      body.className = "lead-msg";
      body.textContent = lead.message;
      tdMsg.append(subj, body);

      const tdStatus = document.createElement("td");
      const badge = document.createElement("span");
      badge.className = lead.read ? "status-badge is-read" : "status-badge";
      badge.textContent = lead.read ? "Read" : "Unread";
      tdStatus.appendChild(badge);

      const tdDate = document.createElement("td");
      tdDate.className = "cell-muted";
      tdDate.textContent = formatRelativeTime(lead.createdAt);

      const tdActions = document.createElement("td");
      tdActions.className = "col-right";
      const actWrap = document.createElement("div");
      actWrap.className = "lead-actions";

      const readBtn = document.createElement("button");
      readBtn.type = "button";
      readBtn.className = "subtle-btn";
      readBtn.textContent = lead.read ? "Mark Unread" : "Mark Read";
      readBtn.addEventListener("click", async () => {
        readBtn.disabled = true;
        try {
          await apiFetch(`/api/admin/leads/${encodeURIComponent(lead.id)}`, {
            method: "PATCH",
            body: JSON.stringify({ read: !lead.read }),
          });
          await loadLeadsTab();
        } finally {
          readBtn.disabled = false;
        }
      });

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
        await apiFetch(`/api/admin/leads/${encodeURIComponent(lead.id)}`, {
          method: "DELETE",
        });
        await loadLeadsTab();
      });

      actWrap.append(readBtn, delBtn);
      tdActions.appendChild(actWrap);

      tr.append(tdVisitor, tdMsg, tdStatus, tdDate, tdActions);
      tbody.appendChild(tr);
    }
  }

  function loadActiveTab() {
    stopLivePolling();
    if (activeTab === "overview") {
      loadOverviewTab().catch(() => {});
    } else if (activeTab === "live") {
      loadLiveTab().catch(() => {});
      startLivePolling();
    } else if (activeTab === "projects") {
      loadProjectsTab().catch(() => {});
    } else if (activeTab === "referrers") {
      loadReferrersTab().catch(() => {});
    } else if (activeTab === "leads") {
      loadLeadsTab().catch(() => {});
    }
  }

  function switchTab(nextTab) {
    activeTab = nextTab;
    sidebarTabs.forEach((btn) => {
      btn.classList.toggle("is-active", btn.getAttribute("data-tab") === nextTab);
    });
    tabPanels.forEach((panel) => {
      panel.classList.toggle("is-active", panel.id === `tab-${nextTab}`);
    });
    closeSidebar();
    loadActiveTab();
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

    document.getElementById("refresh-live-btn")?.addEventListener("click", () => loadLiveTab());
    document.getElementById("sidebar-logout")?.addEventListener("click", handleLogout);
    document.getElementById("settings-logout")?.addEventListener("click", handleLogout);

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
        showDashboard(session.email);
      } else {
        showLogin();
      }
    } catch (_) {
      showLogin();
    }
  }

  init();
})();

