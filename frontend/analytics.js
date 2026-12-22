(() => {
  const EXCLUDE_KEY = "portfolio_exclude_analytics";
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const bootScreen = document.getElementById("boot-screen");
  const loginScreen = document.getElementById("login-screen");
  const dashboardShell = document.getElementById("dashboard-shell");

  const loginForm = document.getElementById("login-form");
  const loginEmailInput = document.getElementById("login-email");
  const loginPasswordInput = document.getElementById("login-password");
  const togglePasswordBtn = document.getElementById("toggle-password");
  const loginErrorEl = document.getElementById("login-error");
  const loginSubmitBtn = document.getElementById("login-submit");
  const loginSubmitLabel = document.getElementById("login-submit-label");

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

    if (res.status === 401 && url !== "/api/admin/login") {
      showLogin();
      throw new Error("Unauthorized");
    }

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || "Request failed");
    }
    return data;
  }

  function showBoot() {
    bootScreen.classList.remove("is-hidden");
    loginScreen.classList.add("is-hidden");
    dashboardShell.classList.add("is-hidden");
  }

  function showLogin() {
    stopLivePolling();
    bootScreen.classList.add("is-hidden");
    dashboardShell.classList.add("is-hidden");
    loginScreen.classList.remove("is-hidden");
    loginErrorEl.textContent = "";
    loginPasswordInput.value = "";
  }

  function showDashboard(adminEmail) {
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
        showDashboard(data.email);
      } catch (err) {
        loginErrorEl.textContent = err.message || "Invalid credentials";
      } finally {
        loginSubmitBtn.disabled = false;
        loginSubmitLabel.textContent = "Sign In";
      }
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

