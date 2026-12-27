"use strict";
(() => {
  const KEY = "neon-subway-v1";
  const NEXT = { undefined: "passed", passed: "been", been: undefined };
  const STATE_NAME = { undefined: "Not at all", passed: "Passed through", been: "Been to" };
  const TAP_SCALE = 0.62;   // below this, stations are too close to tap: zoom in instead
  const LABEL_SCALE = 0.6;
  const MAX_SCALE = 3;
  const DOT = 8.5;

  const $ = id => document.getElementById(id);
  const svgEl = (tag, attrs = {}, parent) => {
    const e = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.append(e);
    return e;
  };
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const calm = matchMedia("(prefers-reduced-motion: reduce)");

  const cities = window.CITIES;
  const stage = $("stage"), track = $("track");

  /* ---------- saved progress ---------- */
  // Keeps only known cities, known station IDs and the two valid states.
  function clean(raw) {
    const out = { city: 0, marks: {} };
    for (const c of cities) {
      const src = raw?.marks?.[c.id] ?? {};
      out.marks[c.id] = {};
      for (const s of c.stations)
        if (src[s.id] === "passed" || src[s.id] === "been") out.marks[c.id][s.id] = src[s.id];
    }
    if (cities[raw?.city]) out.city = raw.city;
    return out;
  }
  let data;
  try { data = clean(JSON.parse(localStorage.getItem(KEY))); } catch { data = clean(null); }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(data)); return true; }
    catch { toast("Couldn't save", "This phone is blocking storage or is full"); return false; }
  }

  /* ---------- drawing ---------- */
  const ANGLE = { r: 0, l: Math.PI, u: -Math.PI / 4, d: Math.PI / 4 };
  // Every place a station's name could go, clearest of lines first.
  function labelSpots(s, segments) {
    const spots = [];
    s.p.forEach(([px, py], node) => {
      for (const side of "rlud") {
        const a = ANGLE[side];
        let cost = side === s.s ? 0 : .5;
        for (let d = 18; d <= 90; d += 12) {
          const x = px + Math.cos(a) * d, y = py + Math.sin(a) * d;
          if (segments.some(([x1, y1, x2, y2]) => {
            const vx = x2 - x1, vy = y2 - y1;
            const t = clamp(((x - x1) * vx + (y - y1) * vy) / (vx * vx + vy * vy), 0, 1);
            return Math.hypot(x1 + t * vx - x, y1 + t * vy - y) < 9;
          })) cost++;
        }
        spots.push({ px, py, side, a, cost: cost + node * .1 });
      }
    });
    return spots.sort((p, q) => p.cost - q.cost);
  }
  // Splits each line at its stations, so track can light up between two cleared neighbors.
  function cutLines(c, color) {
    const out = [];
    for (const l of c.lines) {
      const pts = l.d.slice(1).split("L").map(q => q.split(" ").map(Number));
      const at = [0];
      for (let i = 1; i < pts.length; i++)
        at.push(at[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
      const end = at[at.length - 1], stops = [];
      for (const s of c.stations) {
        if (!s.r.some(r => color[r] === l.c)) continue;
        for (const [x, y] of s.p) {
          let best = null;
          for (let i = 1; i < pts.length; i++) {
            const [x1, y1] = pts[i - 1], vx = pts[i][0] - x1, vy = pts[i][1] - y1;
            const t = clamp(((x - x1) * vx + (y - y1) * vy) / (vx * vx + vy * vy), 0, 1);
            const d = Math.hypot(x1 + t * vx - x, y1 + t * vy - y);
            if (d <= 13 && (!best || d < best.d)) best = { d, pos: at[i - 1] + t * (at[i] - at[i - 1]) };
          }
          if (best) stops.push({ id: s.id, pos: best.pos });
        }
      }
      stops.sort((a, b) => a.pos - b.pos);
      const point = pos => {
        let i = 1;
        while (i < at.length - 1 && at[i] < pos) i++;
        const t = (pos - at[i - 1]) / (at[i] - at[i - 1]);
        return [0, 1].map(k => +(pts[i - 1][k] + (pts[i][k] - pts[i - 1][k]) * t).toFixed(1));
      };
      const add = (a, b, ids) => {
        if (b - a < 1) return;
        const mid = pts.filter((_, i) => at[i] > a && at[i] < b);
        out.push({ col: l.c, ids, d: "M" + [point(a), ...mid, point(b)].map(p => p.join(" ")).join("L") });
      };
      if (!stops.length) continue;
      add(0, stops[0].pos, [stops[0].id]);
      for (let i = 1; i < stops.length; i++) add(stops[i - 1].pos, stops[i].pos, [stops[i - 1].id, stops[i].id]);
      add(stops[stops.length - 1].pos, end, [stops[stops.length - 1].id]);
    }
    return out;
  }

  const views = cities.map((c, i) => {
    const svg = svgEl("svg", { class: "city", role: "img", "aria-label": `${c.name} subway map` }, track);
    svg.style.left = i * 100 + "%";
    const root = svgEl("g", {}, svg);
    // One soft round glow per line color, shared by all its stations.
    const defs = svgEl("defs", {}, svg);
    const glowId = col => `glow-${c.id}-${col.slice(1)}`;
    for (const col of new Set(c.routes.map(r => r.c))) {
      const grad = svgEl("radialGradient", { id: glowId(col) }, defs);
      for (const [at, o] of [[0, 1], [.3, .75], [.5, .32], [.75, .09], [1, 0]])
        svgEl("stop", { offset: at, "stop-color": col, "stop-opacity": o }, grad);
    }
    // Every line is drawn as unlit track; the glowing layers cover only cleared stretches.
    const lines = svgEl("g", { class: "ln" }, root);
    for (const l of c.lines) svgEl("path", { class: "off", d: l.d, stroke: l.c }, lines);
    const lit = [];
    for (const layer of ["g1", "g2", "g3", "g4", "tube", "core"])
      for (const col of new Set(c.lines.map(l => l.c)))
        lit.push({ col, path: svgEl("path", { class: layer, stroke: col }, lines) });
    const color = Object.fromEntries(c.routes.map(r => [r.id, r.c]));
    const segments = c.lines.flatMap(l => {
      const p = l.d.slice(1).split("L").map(q => q.split(" ").map(Number));
      return p.slice(1).map((q, j) => [...p[j], ...q]);
    });
    const stations = c.stations.map(s => {
      const g = svgEl("g", { class: "st" }, root);
      g.style.setProperty("--c", color[s.r[0]]);
      for (let k = 1; k < s.p.length; k++) {
        // join each extra platform to its nearest already-drawn one
        const [x, y] = s.p[k];
        const [nx, ny] = s.p.slice(0, k).reduce((a, b) =>
          Math.hypot(a[0] - x, a[1] - y) <= Math.hypot(b[0] - x, b[1] - y) ? a : b);
        svgEl("line", { class: "link", x1: x, y1: y, x2: nx, y2: ny }, g);
      }
      for (const [x, y] of s.p) {
        svgEl("circle", { class: "halo", cx: x, cy: y, r: DOT * 3.6, fill: `url(#${glowId(color[s.r[0]])})` }, g);
        svgEl("circle", { class: "dot", cx: x, cy: y, r: DOT }, g);
      }
      return { ...s, g, color: color[s.r[0]], spots: labelSpots(s, segments) };
    });
    const labels = svgEl("g", { class: "lb" }, svg);
    return { c, svg, root, labels, stations, lit, stretches: cutLines(c, color), x: 0, y: 0, k: 1, fit: 1 };
  });

  let W = 0, H = 0, area = { top: 0, bottom: 0 }, cur = data.city;
  const view = () => views[cur];
  const isFit = v => v.k <= v.fit * 1.02;

  function measure() {
    W = stage.clientWidth; H = stage.clientHeight;
    area.top = document.querySelector("header").offsetHeight - 14;
    area.bottom = document.querySelector("footer").offsetHeight + 12;
    for (const v of views) {
      const wasFit = !v.ready || isFit(v);
      const [x0, y0, x1, y1] = v.c.box;
      v.fit = Math.min((W - 36) / (x1 - x0), (H - area.top - area.bottom) / (y1 - y0));
      v.ready = true;
      if (wasFit) fitView(v); else limit(v);
      paint(v);
    }
    slide(0, false);
  }
  function fitView(v) {
    const [x0, y0, x1, y1] = v.c.box;
    v.k = v.fit;
    v.x = W / 2 - (x0 + x1) / 2 * v.k;
    v.y = (area.top + H - area.bottom) / 2 - (y0 + y1) / 2 * v.k;
  }
  // Keep the map from being dragged off screen.
  function limit(v) {
    const [x0, y0, x1, y1] = v.c.box, pad = 60;
    const axis = (pos, a, b, lo, hi) => {
      const min = hi - pad - b * v.k, max = lo + pad - a * v.k;
      return min > max ? (min + max) / 2 : clamp(pos, min, max);
    };
    v.x = axis(v.x, x0, x1, 0, W);
    v.y = axis(v.y, y0, y1, area.top, H - area.bottom);
  }
  function paint(v) {
    v.root.setAttribute("transform", `translate(${v.x} ${v.y}) scale(${v.k})`);
    const w = Math.max(6, 1.7 / v.k).toFixed(1);
    if (w !== v.w) { v.w = w; v.svg.style.setProperty("--w", w + "px"); }
    // From far away, cleared stations keep a readable size and unvisited ones shrink back.
    v.svg.classList.toggle("far", v.k < LABEL_SCALE);
    v.svg.style.setProperty("--px", (1 / v.k).toFixed(2) + "px");
    paintLabels(v);
  }

  // Labels stay the same size on screen; any that would overlap are left out until you zoom in.
  const ruler = document.createElement("canvas").getContext("2d");
  const widths = new Map();
  function textWidth(t) {
    if (!widths.has(t)) {
      ruler.font = `500 11.5px ${getComputedStyle(document.body).fontFamily}`;
      widths.set(t, ruler.measureText(t).width);
    }
    return widths.get(t);
  }
  function paintLabels(v) {
    if (v.k < LABEL_SCALE) {
      if (v.labels.childNodes.length) v.labels.replaceChildren();
      return;
    }
    const taken = new Map(), CELL = 24;
    const hits = (x, y, r, own) => {
      const cx = Math.floor(x / CELL), cy = Math.floor(y / CELL);
      for (let i = cx - 1; i <= cx + 1; i++) for (let j = cy - 1; j <= cy + 1; j++)
        for (const t of taken.get(i + "," + j) ?? [])
          if (t.own !== own && Math.hypot(t.x - x, t.y - y) < t.r + r) return true;
      return false;
    };
    const take = (x, y, r, own) => {
      const key = Math.floor(x / CELL) + "," + Math.floor(y / CELL);
      if (!taken.has(key)) taken.set(key, []);
      taken.get(key).push({ x, y, r, own });
    };
    const onScreen = [];
    for (const s of v.stations) {
      let seen = false;
      for (const [px, py] of s.p) {
        const x = px * v.k + v.x, y = py * v.k + v.y;
        if (x > -160 && x < W + 160 && y > -100 && y < H + 100) { take(x, y, DOT * v.k, s.id); seen = true; }
      }
      if (seen) onScreen.push(s);
    }
    onScreen.sort((a, b) => b.r.length - a.r.length);   // busiest stations get their names first
    const marks = data.marks[v.c.id], frag = document.createDocumentFragment();
    for (const s of onScreen) {
      const len = textWidth(s.l), gap = DOT * v.k + 6;
      for (const { px, py, side, a } of s.spots) {
        const x = px * v.k + v.x + Math.cos(a) * gap, y = py * v.k + v.y + Math.sin(a) * gap;
        const pts = [];
        for (let d = 4; d < len + 4; d += 7) pts.push([x + Math.cos(a) * d, y + Math.sin(a) * d]);
        if (pts.some(p => hits(p[0], p[1], 6, s.id))) continue;
        for (const p of pts) take(p[0], p[1], 6, null);
        const t = svgEl("text", {
          x, y, "text-anchor": side === "l" ? "end" : "start",
          ...(side === "u" || side === "d" ? { transform: `rotate(${side === "u" ? -45 : 45} ${x} ${y})` } : {})
        }, frag);
        if (marks[s.id]) t.setAttribute("class", "on");
        t.textContent = s.l;
        break;
      }
    }
    v.labels.replaceChildren(frag);
  }

  let queued = false;
  function repaint() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; paint(view()); });
  }
  let anim = 0;
  function flyTo(v, to) {
    cancelAnimationFrame(anim);
    const from = { x: v.x, y: v.y, k: v.k }, t0 = performance.now(), ms = calm.matches ? 1 : 300;
    const step = now => {
      const t = clamp((now - t0) / ms, 0, 1), e = 1 - (1 - t) ** 3;
      // interpolate the zoom evenly and keep the path straight on screen
      v.k = from.k * (to.k / from.k) ** e;
      const f = to.k === from.k ? e : (v.k - from.k) / (to.k - from.k);
      v.x = from.x + (to.x - from.x) * f;
      v.y = from.y + (to.y - from.y) * f;
      paint(v);
      if (t < 1) anim = requestAnimationFrame(step);
    };
    anim = requestAnimationFrame(step);
  }
  function target(v, change) {
    const old = { x: v.x, y: v.y, k: v.k };
    change();
    const to = { x: v.x, y: v.y, k: v.k };
    Object.assign(v, old);
    return to;
  }
  function zoomAt(v, x, y, k) {
    k = clamp(k, v.fit, Math.max(MAX_SCALE, v.fit));
    v.x = x - (x - v.x) * k / v.k;
    v.y = y - (y - v.y) * k / v.k;
    v.k = k;
    if (isFit(v)) fitView(v); else limit(v);
  }

  /* ---------- progress ---------- */
  function percent(done, total) {
    if (done === total) return "100%";
    const p = done / total * 100;
    if (p > 0 && p < 1) return "<1%";
    return Math.floor(p) + "%";     // never rounds up to 100
  }
  function tally(c, list) {
    const m = data.marks[c.id];
    let any = 0, been = 0;
    for (const s of list) { if (m[s.id]) any++; if (m[s.id] === "been") been++; }
    return { any, been, total: list.length };
  }
  function showScore() {
    const c = view().c, t = tally(c, c.stations);
    $("pct").textContent = percent(t.any, t.total);
    document.body.style.setProperty("--lit", t.any / t.total);
    $("count").textContent = `${t.any} / ${t.total} cleared`;
    $("been").textContent = `${percent(t.been, t.total)} been to`;
    for (const b of $("tabs").children) {
      const on = +b.dataset.i === cur;
      b.setAttribute("aria-selected", on);
    }
  }
  function showMarks(v) {
    const m = data.marks[v.c.id];
    for (const s of v.stations) {
      s.g.classList.toggle("passed", m[s.id] === "passed");
      s.g.classList.toggle("been", m[s.id] === "been");
    }
    const d = {};
    for (const p of v.stretches) if (p.ids.every(id => m[id])) d[p.col] = (d[p.col] ?? "") + p.d;
    for (const { col, path } of v.lit) path.setAttribute("d", d[col] ?? "");
  }
  function cycle(v, s) {
    const m = data.marks[v.c.id], next = NEXT[m[s.id]];
    if (next) m[s.id] = next; else delete m[s.id];
    s.g.classList.remove("pulse");
    if (next === "been") { s.g.getBoundingClientRect(); s.g.classList.add("pulse"); }
    showMarks(v); showScore(); paintLabels(v);
    if (save()) toast(s.n, STATE_NAME[next], next && s.color);
  }

  let toastTimer;
  function toast(title, sub, color) {
    const t = $("toast");
    t.textContent = title;
    if (sub) t.append(Object.assign(document.createElement("small"), { textContent: sub }));
    t.style.setProperty("--tc", color || "var(--edge)");
    t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove("show"), 2200);
  }

  /* ---------- cities ---------- */
  function slide(dx, glide) {
    track.classList.toggle("glide", glide);
    track.style.transform = `translateX(${-cur * W + dx}px)`;
  }
  function goTo(i) {
    i = clamp(i, 0, cities.length - 1);
    if (i !== cur) { cur = data.city = i; save(); $("toast").classList.remove("show"); }
    slide(0, true);
    showScore();
  }
  cities.forEach((c, i) => {
    const b = document.createElement("button");
    b.textContent = c.name; b.dataset.i = i; b.setAttribute("role", "tab");
    b.onclick = () => goTo(i);
    $("tabs").append(b);
  });

  /* ---------- touch ---------- */
  const fingers = new Map();
  let start = null;       // where the first finger went down
  let mode = null;        // "tap" | "pan" | "swipe" | "pinch" | "idle"

  stage.addEventListener("pointerdown", e => {
    if (e.pointerType === "mouse" && e.button) return;
    cancelAnimationFrame(anim);
    try { stage.setPointerCapture(e.pointerId); } catch {}
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (fingers.size === 1) {
      start = { x: e.clientX, y: e.clientY, t: performance.now() };
      mode = "tap";
    } else {
      if (mode === "swipe") slide(0, true);
      mode = fingers.size === 2 ? "pinch" : "idle";
    }
  });
  stage.addEventListener("pointermove", e => {
    const f = fingers.get(e.pointerId);
    if (!f) return;
    const v = view(), before = [...fingers.values()].map(p => ({ ...p }));
    const dx = e.clientX - f.x, dy = e.clientY - f.y;
    f.x = e.clientX; f.y = e.clientY;
    if (mode === "pinch") {
      const [a, b] = before, [c, d] = [...fingers.values()];
      const was = Math.hypot(a.x - b.x, a.y - b.y) || 1, is = Math.hypot(c.x - d.x, c.y - d.y);
      v.x += (c.x + d.x - a.x - b.x) / 2;
      v.y += (c.y + d.y - a.y - b.y) / 2;
      zoomAt(v, (c.x + d.x) / 2, (c.y + d.y) / 2, v.k * is / was);
      repaint();
      return;
    }
    const mx = e.clientX - start.x, my = e.clientY - start.y;
    if (mode === "tap" && Math.hypot(mx, my) > 8)
      mode = !isFit(v) ? "pan" : Math.abs(mx) > Math.abs(my) ? "swipe" : "idle";
    if (mode === "pan") { v.x += dx; v.y += dy; limit(v); repaint(); }
    if (mode === "swipe") {
      const edge = (cur === 0 && mx > 0) || (cur === cities.length - 1 && mx < 0);
      slide(edge ? mx / 4 : mx, false);
    }
  });
  function lift(e, cancelled) {
    if (!fingers.delete(e.pointerId)) return;
    if (mode === "swipe") {
      const mx = e.clientX - start.x, speed = Math.abs(mx) / (performance.now() - start.t);
      const far = !cancelled && (Math.abs(mx) > W * .25 || (Math.abs(mx) > 30 && speed > .4));
      goTo(cur + (far ? -Math.sign(mx) : 0));
    } else if (mode === "tap" && !cancelled) tap(e.clientX, e.clientY);
    if (fingers.size === 0) mode = null;
    else if (fingers.size === 1) {        // one finger left after a pinch: keep dragging
      const [p] = fingers.values();
      start = { ...p, t: performance.now() };
      mode = isFit(view()) ? "idle" : "pan";
    }
  }
  stage.addEventListener("pointerup", e => lift(e, false));
  stage.addEventListener("pointercancel", e => lift(e, true));
  stage.addEventListener("wheel", e => {
    e.preventDefault();
    zoomAt(view(), e.clientX, e.clientY, view().k * Math.exp(-e.deltaY * .0016));
    repaint();
  }, { passive: false });
  // Safari's own page zoom would fight the map's pinch.
  document.addEventListener("gesturestart", e => e.preventDefault());

  function tap(x, y) {
    const v = view();
    if (v.k < TAP_SCALE) {
      flyTo(v, target(v, () => zoomAt(v, x, y, 1)));
      return;
    }
    let hit = null, near = Math.max(22, DOT * v.k + 6);
    for (const s of v.stations) for (const [px, py] of s.p) {
      const d = Math.hypot(px * v.k + v.x - x, py * v.k + v.y - y);
      if (d < near) { near = d; hit = s; }
    }
    if (hit) cycle(v, hit);
  }
  $("fitBtn").onclick = () => { const v = view(); flyTo(v, target(v, () => fitView(v))); };

  /* ---------- sheets ---------- */
  for (const d of document.querySelectorAll("dialog")) {
    d.querySelector(".close").onclick = () => d.close();
    d.addEventListener("click", e => { if (e.target === d) d.close(); });
  }
  $("linesBtn").onclick = () => {
    const c = view().c, box = $("lineRows");
    $("linesTitle").textContent = `${c.name} lines`;
    box.className = c.routes.some(r => r.id.length > 1) ? "wide" : "";
    box.replaceChildren(...c.routes.map(r => {
      const t = tally(c, c.stations.filter(s => s.r.includes(r.id)));
      const row = document.createElement("div");
      row.className = "lineRow";
      row.style.setProperty("--c", r.c);
      const badge = Object.assign(document.createElement("span"), { className: "badge", textContent: r.id });
      const meter = Object.assign(document.createElement("div"), { className: "meter" });
      for (const [cls, n] of [["any", t.any], ["full", t.been]]) {
        const i = Object.assign(document.createElement("i"), { className: cls });
        i.style.width = n / t.total * 100 + "%";
        meter.append(i);
      }
      const num = Object.assign(document.createElement("span"), { textContent: `${t.any} / ${t.total}` });
      row.append(badge, meter, num);
      return row;
    }));
    $("linesSheet").showModal();
  };
  $("menuBtn").onclick = () => {
    $("resetBtn").textContent = `Reset ${view().c.name}`;
    $("menuSheet").showModal();
  };

  /* ---------- backup ---------- */
  $("exportBtn").onclick = async () => {
    const name = "neon-subway-backup.json";
    const text = JSON.stringify({ app: "neon-subway", version: 1, marks: data.marks }, null, 1);
    const file = new File([text], name, { type: "application/json" });
    if (matchMedia("(pointer: coarse)").matches && navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file] }); return; }
      catch (err) { if (err.name === "AbortError") return; }
    }
    const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(file), download: name });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
  $("importBtn").onclick = () => $("importFile").click();
  $("importFile").onchange = async e => {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    let raw;
    try { raw = JSON.parse(await file.text()); } catch {}
    $("menuSheet").close();
    if (raw?.app !== "neon-subway" || typeof raw.marks !== "object" || !raw.marks) {
      toast("That isn't a Neon Subway backup", "Nothing was changed");
      return;
    }
    const next = clean({ marks: raw.marks, city: cur });
    const n = cities.map(c => `${c.name}: ${Object.keys(next.marks[c.id]).length}`).join(", ");
    if (!confirm(`Replace your current progress with this backup?\n${n}`)) return;
    data = next;
    refresh();
    if (save()) toast("Backup restored");
  };
  $("resetBtn").onclick = () => {
    const c = view().c, n = Object.keys(data.marks[c.id]).length;
    if (!confirm(`Clear all ${n} marked ${c.name} stations? This can't be undone.`)) return;
    data.marks[c.id] = {};
    $("menuSheet").close();
    refresh();
    if (save()) toast(`${c.name} reset`);
  };

  function refresh() {
    views.forEach(v => { showMarks(v); paintLabels(v); });
    showScore();
  }

  showScore();
  measure();
  refresh();
  addEventListener("resize", measure);

  navigator.storage?.persist?.().catch(() => {});
  if ("serviceWorker" in navigator && window.isSecureContext)
    navigator.serviceWorker.register("sw.js").catch(() => {});
})();
