/* Mockup renderer: one invented, consistent data set for every screen. Source IPs come from the
   documentation ranges of RFC 5737, so no real host is named. */
(function () {
  "use strict";

  const SVGNS = "http://www.w3.org/2000/svg";

  const ICONS = {
    clock: [16, "M8 1a7 7 0 1 0 0 14A7 7 0 0 0 8 1zm0 2a5 5 0 1 1 0 10A5 5 0 0 1 8 3zm-1 1v4.4l3.3 2 1-1.6L9 7.6V4z", 1],
    layers: [16, "M8 1.8L1.5 5.2 8 8.6l6.5-3.4zM1.5 8.2L8 11.6l6.5-3.4M1.5 11.2L8 14.6l6.5-3.4"],
    chevron: [12, "M2.5 4.5L6 8l3.5-3.5"],
    check: [16, "M3 8.5l3 3 7-7"],
    sound: [16, "M2 6h2.5L8 3v10L4.5 10H2zM10.5 5.5a3.5 3.5 0 0 1 0 5M12.5 3.5a6.3 6.3 0 0 1 0 9"],
    mute: [16, "M2 6h2.5L8 3v10L4.5 10H2zM10.5 6l4 4M14.5 6l-4 4"],
    drawer: [16, "M2 2.5h12v11H2zM9.5 2.5v11M11.2 5.5h1.3M11.2 8h1.3"],
    wall: [16, "M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4"],
    sliders: [16, "M2 4.5h6M11 4.5h3M2 11.5h3M8 11.5h6M9.5 2.8v3.4M6.5 9.8v3.4"],
    plus: [16, "M8 3v10M3 8h10"],
    minus: [16, "M3 8h10"],
    target: [16, "M8 1.5v3M8 11.5v3M1.5 8h3M11.5 8h3M12 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0z"],
    globe: [16, "M14.5 8a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0zM1.5 8h13M8 1.5c1.9 1.8 2.8 4 2.8 6.5S9.9 12.7 8 14.5C6.1 12.7 5.2 10.5 5.2 8S6.1 3.3 8 1.5z"],
    flat: [16, "M1.5 3.5l4-1.5 5 1.5 4-1.5v10.5l-4 1.5-5-1.5-4 1.5zM5.5 2v10.5M10.5 3.5V14"],
    pause: [16, "M4 3h3v10H4zM9 3h3v10H9z", 1],
    play: [16, "M4.5 2.5l9 5.5-9 5.5z", 1],
    close: [16, "M4 4l8 8M12 4l-8 8"],
    ext: [12, "M5 2H2v8h8V7M7 1.5h3.5V5M10.5 1.5L5.5 6.5"],
    filter: [16, "M2 3h12L9.5 8.5V13l-3 1.5V8.5z"],
    copy: [16, "M5.5 5.5h8v8h-8zM10.5 5.5v-3h-8v8h3"],
    search: [16, "M11.5 7a4.5 4.5 0 1 1-9 0 4.5 4.5 0 0 1 9 0zM10.3 10.3L14 14"],
    up: [16, "M4 10l4-4 4 4"],
    down: [16, "M4 6l4 4 4-4"],
    left: [16, "M10 3.5L5.5 8l4.5 4.5"],
    trend: [20, "M4 15L15 4M8 4h7v7"],
    bolt: [20, "M11.5 1L3 11.5h5.5L7.5 19 16 8.5h-5.5z", 1],
    pin: [20, "M10 1a6.5 6.5 0 0 0-6.5 6.5C3.5 12.4 10 19 10 19s6.5-6.6 6.5-11.5A6.5 6.5 0 0 0 10 1zm0 9a2.5 2.5 0 1 1 0-5 2.5 2.5 0 0 1 0 5z", 1],
    hex: [20, "M10 1l8 4.5v9L10 19l-8-4.5v-9zm0 4L5.5 7.5v5L10 15l4.5-2.5v-5z", 1],
    book: [16, "M2 2.5C2 2.2 2.2 2 2.5 2H6c.9 0 1.6.4 2 1 .4-.6 1.1-1 2-1h3.5c.3 0 .5.2.5.5v10c0 .3-.2.5-.5.5H10c-.8 0-1.5.4-1.5 1h-1C7.5 13.4 6.8 13 6 13H2.5c-.3 0-.5-.2-.5-.5zM7.4 4.5C7.4 3.7 6.8 3 6 3H3v9h3c.5 0 1 .1 1.4.4zm1.2 7.9c.4-.3.9-.4 1.4-.4h3V3h-3c-.8 0-1.4.7-1.4 1.5z", 1],
    keyboard: [16, "M1.5 4h13v8h-13zM4 6.5h1M7 6.5h1M10 6.5h1M4 9.5h8"],
  };

  const FAMILIES = [
    { id: "shell", name: "Remote shell", css: "--f-shell", hex: "#E20074", share: 47.2, protos: "SSH, Telnet, ADB" },
    { id: "web", name: "Web", css: "--f-web", hex: "#5B9CC4", share: 17.8, protos: "HTTP, HTTPS" },
    { id: "files", name: "Files & directory", css: "--f-files", hex: "#ECEFF9", share: 11.3, protos: "SMB, FTP, TFTP, NFS, LDAP, RPC" },
    { id: "desktop", name: "Remote desktop", css: "--f-desktop", hex: "#E89BC2", share: 6.1, protos: "RDP, VNC" },
    { id: "data", name: "Databases", css: "--f-data", hex: "#F4B400", share: 4.9, protos: "MySQL, MSSQL, PostgreSQL, Redis, MongoDB, Elasticsearch, Memcached, Oracle" },
    { id: "ics", name: "ICS, IoT & medical", css: "--f-ics", hex: "#3FA34D", share: 2.6, protos: "IEC 104, SCADA, Modbus, MQTT, DICOM, HL7, IPMI, printers" },
    { id: "other", name: "Other", css: "--f-other", hex: "#7A7A85", share: 10.1, protos: "Mail (SMTP, POP3, IMAP), SIP, DNS, NTP, SNMP, VPN, IRC, …" },
  ];
  const FAM = Object.fromEntries(FAMILIES.map((f) => [f.id, f]));

  const GEO = {
    US: ["United States", 39, -98], CN: ["China", 33, 108], NL: ["Netherlands", 52.2, 5.3],
    RU: ["Russia", 56, 40], DE: ["Germany", 51, 10], BR: ["Brazil", -12, -50], IN: ["India", 21, 78],
    VN: ["Viet Nam", 16, 107], ID: ["Indonesia", -3, 115], RO: ["Romania", 45.9, 25],
    KR: ["South Korea", 36.5, 127.8], IR: ["Iran", 32, 53], TR: ["Türkiye", 39, 35],
    NG: ["Nigeria", 9, 8], GB: ["United Kingdom", 53, -1.5], SG: ["Singapore", 1.35, 103.8],
    FR: ["France", 46.6, 2.2], UA: ["Ukraine", 49, 32], HK: ["Hong Kong", 22.3, 114.2],
    JP: ["Japan", 36, 138], AR: ["Argentina", -34, -64], BG: ["Bulgaria", 42.7, 25.5],
  };

  const COUNTRIES = [
    ["US", 61204], ["CN", 48930], ["NL", 31877], ["RU", 27450], ["DE", 22118], ["BR", 18902],
    ["IN", 16330], ["VN", 12770], ["ID", 10115], ["RO", 9604], ["KR", 8822], ["SG", 8104],
    ["GB", 7311], ["FR", 6902], ["HK", 6230], ["IR", 5101], ["TR", 4880], ["UA", 4102],
    ["JP", 3890], ["BG", 3211], ["AR", 2250], ["NG", 1904],
  ];
  const TOTAL = 412857;

  const SOURCES = [
    ["203.0.113.47", "CN", "known attacker", 9412],
    ["198.51.100.23", "NL", "mass scanner", 7880],
    ["192.0.2.181", "US", "mass scanner", 6305],
    ["203.0.113.209", "RU", "known attacker", 4977],
    ["198.51.100.140", "BR", "bot, crawler", 3612],
    ["192.0.2.66", "DE", "tor exit node", 2904],
    ["203.0.113.12", "IN", "", 2480],
    ["198.51.100.77", "VN", "known attacker", 2116],
    ["192.0.2.250", "RO", "mass scanner", 1987],
    ["203.0.113.98", "ID", "", 1744],
  ];

  const SERVICES = [
    ["SSH", 22, "shell", 171402], ["HTTP", 80, "web", 45113], ["SMB", 445, "files", 39775],
    ["TELNET", 23, "shell", 23410], ["HTTPS", 443, "web", 18330], ["RDP", 3389, "desktop", 17904],
    ["SIP", 5060, "other", 14002], ["VNC", 5900, "desktop", 7310], ["REDIS", 6379, "data", 6812],
    ["MYSQL", 3306, "data", 5227],
  ];

  const HONEYPOTS = [
    ["Cowrie", 168204, 1210], ["Honeytrap", 84117, 642], ["Dionaea", 51930, 401],
    ["Sentrypeer", 27446, 233], ["Galah", 19880, 190], ["H0neytr4p", 15302, 141],
    ["Ciscoasa", 11875, 102], ["ConPot", 6420, 77], ["Redishoneypot", 6012, 66], ["Mailoney", 4950, 51],
  ];

  const SENSORS = [
    { name: "tpot-hive", lat: 50.11, lon: 8.68, count: 309640, seen: "now" },
    { name: "sensor-nyc", lat: 40.71, lon: -74.0, count: 103217, seen: "1 s ago" },
  ];

  const FEED = [
    ["13:42:07", "CN", "203.0.113.47", "SSH", 22, "shell", "Cowrie", "tpot-hive"],
    ["13:42:07", "US", "192.0.2.181", "HTTP", 80, "web", "Galah", "sensor-nyc"],
    ["13:42:06", "NL", "198.51.100.23", "SMB", 445, "files", "Dionaea", "tpot-hive"],
    ["13:42:06", "BR", "198.51.100.140", "TELNET", 23, "shell", "Cowrie", "tpot-hive"],
    ["13:42:05", "RU", "203.0.113.209", "RDP", 3389, "desktop", "Honeytrap", "tpot-hive"],
    ["13:42:05", "IN", "203.0.113.12", "SIP", 5060, "other", "Sentrypeer", "sensor-nyc"],
    ["13:42:04", "VN", "198.51.100.77", "REDIS", 6379, "data", "Redishoneypot", "tpot-hive"],
    ["13:42:04", "DE", "192.0.2.66", "IEC104", 2404, "ics", "ConPot", "tpot-hive"],
    ["13:42:03", "KR", "203.0.113.150", "SMTP", 25, "other", "Mailoney", "tpot-hive"],
    ["13:42:03", "RO", "192.0.2.250", "SSH", 22, "shell", "Cowrie", "sensor-nyc"],
    ["13:42:02", "ID", "203.0.113.98", "TELNET", 2323, "shell", "Cowrie", "tpot-hive"],
    ["13:42:02", "SG", "198.51.100.61", "ADB", 5555, "shell", "Adbhoney", "tpot-hive"],
    ["13:42:01", "US", "192.0.2.34", "SSH", 22, "shell", "Cowrie", "tpot-hive"],
  ];

  const fmt = (n) => n.toLocaleString("en-US");
  const pct = (n, of) => ((100 * n) / of).toFixed(1) + " %";

  function rng(seed) {
    let s = seed >>> 0;
    return () => {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function el(tag, attrs, parent, ns) {
    const e = ns ? document.createElementNS(SVGNS, tag) : document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === "text") e.textContent = v;
      else if (k === "html") e.innerHTML = v;
      else e.setAttribute(k, v);
    }
    if (parent) parent.appendChild(e);
    return e;
  }
  const sv = (tag, attrs, parent) => el(tag, attrs, parent, true);

  function icon(name, cls) {
    const [vb, , solid] = ICONS[name];
    const c = ["i", solid ? "solid" : "", cls || ""].join(" ").trim();
    return `<svg class="${c}" viewBox="0 0 ${vb} ${vb}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
  }

  function sprite() {
    const s = sv("svg", { width: 0, height: 0, style: "position:absolute", "aria-hidden": "true" });
    for (const [name, [vb, d]] of Object.entries(ICONS)) {
      const sym = sv("symbol", { id: "i-" + name, viewBox: `0 0 ${vb} ${vb}` }, s);
      sv("path", { d, "fill-rule": name === "hex" ? "evenodd" : "nonzero" }, sym);
    }
    document.body.prepend(s);
    document.querySelectorAll("[data-i]").forEach((n) => {
      n.insertAdjacentHTML("afterbegin", icon(n.dataset.i, n.dataset.ic));
    });
  }

  const flag = (iso, cls) => `<img class="flag ${cls || ""}" src="/static/flags/${iso}.svg" alt="">`;
  const proto = (name, port, fam) =>
    `<span class="proto" style="--fc:var(${FAM[fam].css})">${name}${port ? ` <span class="port">${port}</span>` : ""}</span>`;

  /* ---------- the world ---------- */

  const X = (lon) => ((lon + 180) / 360) * 1000;
  const Y = (lat) => {
    const l = Math.max(Math.min(lat, 84), -84);
    return ((1 - Math.log(Math.tan(Math.PI / 4 + (l * Math.PI) / 360)) / Math.PI) / 2) * 1000;
  };

  function mix(a, b, t) {
    const pa = a.match(/\w\w/g).map((h) => parseInt(h, 16));
    const pb = b.match(/\w\w/g).map((h) => parseInt(h, 16));
    return "#" + pa.map((v, i) => Math.round(v + (pb[i] - v) * t).toString(16).padStart(2, "0")).join("");
  }

  function ramp(t) {
    const stops = ["#010E15", "#1C000E", "#38001D", "#55002F", "#73003F"];
    const p = Math.min(Math.max(t, 0), 1) * (stops.length - 1);
    const i = Math.min(Math.floor(p), stops.length - 2);
    return mix(stops[i], stops[i + 1], p - i);
  }

  function hexPoints(cx, cy, r) {
    const pts = [];
    for (let k = 0; k < 6; k++) {
      const a = Math.PI / 6 + (k * Math.PI) / 3 - Math.PI / 2;
      pts.push((cx + r * Math.cos(a)).toFixed(2) + "," + (cy + r * Math.sin(a)).toFixed(2));
    }
    return pts.join(" ");
  }

  function world(svg, opt) {
    opt = Object.assign({ seed: 7, arcs: 46, choro: true, select: null, centerLat: 20, dim: false, solo: null, off: [] }, opt);
    const box = svg.getBoundingClientRect();
    const w = box.width, h = box.height;
    const top = Y(80), bottom = Y(-58), span = bottom - top;
    const pad = opt.padRight || 0;
    const s = Math.max((w - pad) / 1000, h / span);
    const vbw = w / s, vbh = h / s, avail = (w - pad) / s;
    const vbx = avail >= 1000 ? -(avail - 1000) / 2 : Math.min(Math.max(X(opt.centerLon ?? 10) - avail / 2, 0), 1000 - avail);
    const vby = vbh >= span ? top - (vbh - span) / 2 : Math.min(Math.max(Y(opt.centerLat) - vbh / 2, top), bottom - vbh);
    svg.setAttribute("viewBox", `${vbx} ${vby} ${vbw} ${vbh}`);
    svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
    svg.innerHTML = "";

    const defs = sv("defs", {}, svg);
    const hr = 9 / s;
    const pat = sv("pattern", { id: "comb", patternUnits: "userSpaceOnUse", width: (hr * Math.sqrt(3)).toFixed(3), height: (hr * 3).toFixed(3) }, defs);
    const hw = hr * Math.sqrt(3);
    sv("path", {
      d: `M0,${hr / 2} L${hw / 2},0 L${hw},${hr / 2} L${hw},${hr * 1.5} L${hw / 2},${hr * 2} L0,${hr * 1.5} Z M${hw / 2},${hr * 2} L${hw / 2},${hr * 3}`,
      fill: "none", stroke: "#38001D", "stroke-width": 0.8 / s, opacity: 0.55,
    }, pat);
    const glow = sv("filter", { id: "glow", x: "-50%", y: "-50%", width: "200%", height: "200%" }, defs);
    sv("feGaussianBlur", { stdDeviation: 2.2 / s, result: "b" }, glow);
    const m = sv("feMerge", {}, glow);
    sv("feMergeNode", { in: "b" }, m);
    sv("feMergeNode", { in: "SourceGraphic" }, m);

    sv("rect", { x: vbx - 10, y: vby - 10, width: vbw + 20, height: vbh + 20, fill: "#000" }, svg);
    sv("rect", { x: vbx - 10, y: vby - 10, width: vbw + 20, height: vbh + 20, fill: "url(#comb)" }, svg);

    const counts = Object.fromEntries(COUNTRIES);
    const max = COUNTRIES[0][1];
    const r0 = rng(99);
    const land = sv("g", { class: "land" }, svg);
    land.setAttribute("stroke-width", 0.5 / s);
    let selD = null;
    for (const c of window.WORLD) {
      let fill = "#010E15";
      if (opt.choro) {
        const n = counts[c.iso] || (r0() < 0.5 ? Math.floor(r0() * 900) + 20 : 0);
        if (n) fill = ramp(0.08 + 0.92 * Math.sqrt(n / max));
      }
      if (opt.solo && c.iso !== opt.solo) fill = mix(fill.slice(1), "000000", 0.55);
      sv("path", { d: c.d, fill }, land);
      if (c.iso === opt.select) selD = c.d;
    }
    if (selD) sv("path", { d: selD, class: "sel-outline", "stroke-width": 1.6 / s, filter: "url(#glow)" }, svg);

    const r = rng(opt.seed);
    const weights = COUNTRIES.map((c) => c[1]);
    const wsum = weights.reduce((a, b) => a + b, 0);
    const pick = (arr, ws, sum) => {
      let x = r() * sum;
      for (let i = 0; i < arr.length; i++) { x -= ws[i]; if (x <= 0) return arr[i]; }
      return arr[arr.length - 1];
    };
    const fws = FAMILIES.map((f) => f.share);
    const arcs = sv("g", {}, svg);
    const dots = sv("g", {}, svg);
    const placed = [];
    for (let k = 0; k < opt.arcs; k++) {
      const iso = opt.solo || pick(COUNTRIES, weights, wsum)[0];
      const g = GEO[iso];
      let fam = pick(FAMILIES, fws, 100);
      if (opt.off.includes(fam.id)) continue;
      const lat = g[1] + (r() - 0.5) * (iso === "US" || iso === "CN" || iso === "RU" || iso === "BR" ? 14 : 4);
      const lon = g[2] + (r() - 0.5) * (iso === "US" || iso === "CN" || iso === "RU" || iso === "BR" ? 26 : 5);
      const dst = r() < 0.72 ? SENSORS[0] : SENSORS[1];
      const x0 = X(lon), y0 = Y(lat), x2 = X(dst.lon), y2 = Y(dst.lat);
      const dx = x2 - x0, dy = y2 - y0, dist = Math.hypot(dx, dy) || 1;
      const bend = Math.min(dist * 0.28, 90);
      const x1 = (x0 + x2) / 2 + (dy / dist) * bend * (dx > 0 ? 1 : -1), y1 = (y0 + y2) / 2 - Math.abs(dx / dist) * bend;
      const t = 0.3 + r() * 0.7;
      const q = (a, b, c) => (1 - t) * (1 - t) * a + 2 * (1 - t) * t * b + t * t * c;
      const cx1 = x0 + t * (x1 - x0), cy1 = y0 + t * (y1 - y0);
      const hx = q(x0, x1, x2), hy = q(y0, y1, y2);
      const gid = "g" + k;
      const lg = sv("linearGradient", { id: gid, gradientUnits: "userSpaceOnUse", x1: x0, y1: y0, x2: hx, y2: hy }, defs);
      sv("stop", { offset: 0, "stop-color": fam.hex, "stop-opacity": 0 }, lg);
      sv("stop", { offset: 0.7, "stop-color": fam.hex, "stop-opacity": fam.id === "other" ? 0.45 : 0.55 }, lg);
      sv("stop", { offset: 1, "stop-color": fam.hex, "stop-opacity": fam.id === "other" ? 0.85 : 1 }, lg);
      sv("path", { d: `M${x0},${y0} Q${cx1},${cy1} ${hx},${hy}`, class: "arc", stroke: `url(#${gid})`, "stroke-width": 1.5 / s }, arcs);
      sv("circle", { cx: hx, cy: hy, r: 2.6 / s, fill: fam.hex, filter: "url(#glow)", class: "arc-head" }, arcs);
      sv("circle", { cx: x0, cy: y0, r: 4.5 / s, fill: "none", stroke: fam.hex, "stroke-opacity": 0.35, "stroke-width": 1 / s }, dots);
      sv("circle", { cx: x0, cy: y0, r: 1.8 / s, fill: fam.hex, "fill-opacity": 0.9 }, dots);
      placed.push({ iso, lat, lon, fam: fam.id });
    }

    for (const sn of SENSORS) {
      const cx = X(sn.lon), cy = Y(sn.lat);
      const g = sv("g", {}, svg);
      sv("polygon", { points: hexPoints(cx, cy, 26 / s), class: "hive-ring", "stroke-width": 1 / s, "stroke-opacity": 0.14 }, g);
      sv("polygon", { points: hexPoints(cx, cy, 17 / s), class: "hive-ring", "stroke-width": 1.2 / s, "stroke-opacity": 0.4 }, g);
      sv("polygon", { points: hexPoints(cx, cy, 8.5 / s), class: "hive-shell", "stroke-width": 1.8 / s, filter: "url(#glow)" }, g);
      sv("polygon", { points: hexPoints(cx, cy, 3.6 / s), class: "hive-core" }, g);
      const fs = 12.5 / s, lw = (sn.name.length * 7.2 + 18) / s, lh = 22 / s;
      const lx = cx + 22 / s, ly = cy - lh / 2;
      const lab = sv("g", { class: "hive-label" }, g);
      sv("rect", { x: lx, y: ly, width: lw, height: lh, rx: lh / 2, "stroke-width": 1 / s }, lab);
      sv("text", { x: lx + 9 / s, y: cy + fs * 0.36, "font-size": fs, text: sn.name }, lab);
    }

    return {
      at(lon, lat) { return [(X(lon) - vbx) * s, (Y(lat) - vby) * s]; },
      placed,
    };
  }

  /* ---------- curves ---------- */

  function series(seed, n, base, amp, noise, phase) {
    const r = rng(seed);
    const out = [];
    let drift = 0;
    for (let i = 0; i < n; i++) {
      drift = drift * 0.7 + (r() - 0.5) * noise;
      out.push(Math.max(0.05, base + amp * Math.sin((i / n) * Math.PI * 2 + (phase || 0)) + drift + (r() < 0.06 ? noise * 1.5 : 0)));
    }
    return out;
  }

  let gradN = 0;
  function curve(svg, cur, prev, opt) {
    opt = Object.assign({ line: 2, fill: true, dot: true, peak: false }, opt);
    const box = svg.getBoundingClientRect();
    const w = Math.max(box.width, 10), h = Math.max(box.height, 10);
    svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
    svg.setAttribute("preserveAspectRatio", "none");
    svg.innerHTML = "";
    const all = cur.concat(prev || []);
    const mx = Math.max(...all) * 1.06, lo = Math.min(...all) * 0.55;
    const px = (i, n) => (i / (n - 1)) * (w - 4) + 1;
    const py = (v) => h - 2 - ((v - lo) / (mx - lo)) * (h - 6);
    const path = (arr) => arr.map((v, i) => (i ? "L" : "M") + px(i, arr.length).toFixed(1) + "," + py(v).toFixed(1)).join("");
    const id = "cg" + gradN++;
    const defs = sv("defs", {}, svg);
    const lg = sv("linearGradient", { id, x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
    sv("stop", { offset: 0, "stop-color": "#67003A", "stop-opacity": 0.75 }, lg);
    sv("stop", { offset: 1, "stop-color": "#1C000E", "stop-opacity": 0.5 }, lg);
    if (opt.fill) sv("path", { d: path(cur) + `L${px(cur.length - 1, cur.length)},${h}L${px(0, cur.length)},${h}Z`, fill: `url(#${id})` }, svg);
    if (prev) sv("path", { d: path(prev), fill: "none", stroke: "#97B4D3", "stroke-width": 1.2, "stroke-opacity": 0.75 }, svg);
    sv("path", { d: path(cur), fill: "none", stroke: opt.color || "#E20074", "stroke-width": opt.line, "stroke-linejoin": "round" }, svg);
    if (opt.peak) {
      const i = cur.indexOf(Math.max(...cur));
      sv("circle", { cx: px(i, cur.length), cy: py(cur[i]), r: 2.4, fill: "#E20074" }, svg);
    }
    if (opt.dot) sv("circle", { cx: px(cur.length - 1, cur.length), cy: py(cur[cur.length - 1]), r: 2.4, fill: "#ECEFF9" }, svg);
  }

  /* ---------- lists ---------- */

  const fills = {
    countries(ul, o) {
      ul.innerHTML = COUNTRIES.slice(0, o.n || 10).map(([iso, n], i) =>
        `<li class="${o.hover === i ? "hover" : ""}${o.match === iso ? " match" : ""}">${flag(iso)}<span class="name">${GEO[iso][0]}</span><span class="bar"><i style="--w:${((100 * n) / COUNTRIES[0][1]).toFixed(0)}%"></i></span><span class="count">${fmt(n)}</span><span class="share">${pct(n, TOTAL)}</span></li>`).join("");
    },
    services(ul, o) {
      ul.classList.add("no-flag");
      ul.innerHTML = SERVICES.slice(0, o.n || 10).map(([p, port, fam, n]) =>
        `<li><span class="name">${proto(p, port, fam)}</span><span class="bar"><i style="--w:${((100 * n) / SERVICES[0][3]).toFixed(0)}%;background:var(${FAM[fam].css})"></i></span><span class="count">${fmt(n)}</span><span class="share">${pct(n, TOTAL)}</span></li>`).join("");
    },
    feed(ul, o) {
      const rows = FEED.filter((r) => !o.only || r[5] === o.only).slice(0, o.n || 6);
      ul.innerHTML = rows.map(([t, iso, ip, p, port, fam, hp, sn], i) =>
        o.compact
          ? `<li class="${i === 0 ? "fresh" : ""}"><span class="t">${t}</span>${flag(iso)}<span class="c ipk">${ip}</span>${proto(p, port, fam)}</li>`
          : `<li class="${i === 0 ? "fresh" : ""}${o.hover === i ? " hover" : ""}"><span class="t">${t}</span>${flag(iso)}<span class="c">${GEO[iso][0]}</span><span class="ipk">${ip}</span>${proto(p, port, fam)}<span class="hp"><b>${hp}</b> ${sn}</span></li>`).join("");
    },
    chips(div, o) {
      div.innerHTML = FAMILIES.map((f) => {
        const off = (o.off || []).includes(f.id);
        return `<button class="chip${o.solo === f.id ? " solo" : ""}" style="--fc:var(${f.css})" aria-pressed="${off ? "false" : "true"}">${f.name} <span class="pct">${f.share.toFixed(1)} %</span></button>`;
      }).join("");
    },
    sources(ul, o) {
      ul.innerHTML = SOURCES.slice(0, o.n || 10).map(([ip, iso, rep, n], i) =>
        `<li class="${o.hover === i ? "hover" : ""}"><span class="ip">${ip}</span><span class="where">${GEO[iso][0]}</span><span class="rep"${rep ? "" : ' style="visibility:hidden"'}>${rep || "–"}</span><span class="count">${fmt(n)}</span>${icon("ext", "away")}</li>`).join("");
    },
    srcmini(ul, o) {
      const list = SOURCES.filter((s) => !o.iso || s[1] === o.iso);
      const extra = o.iso === "CN" ? [["203.0.113.5", "CN", "mass scanner", 2377], ["203.0.113.88", "CN", "", 1406]] : [];
      ul.innerHTML = list.concat(extra).slice(0, o.n || 3).map(([ip, , rep, n]) =>
        `<li><span class="ip">${ip}</span><span>${rep ? `<span class="rep">${rep}</span>` : ""}</span><span class="count">${fmt(n)}</span></li>`).join("");
    },
    honeypots(ul, o) {
      ul.innerHTML = `<li class="series-head"><span>Honeypot</span><span></span><span class="r">peak / 30 min</span><span class="r">total</span></li>` +
        HONEYPOTS.slice(0, o.n || 7).map(([name, total, peak], i) =>
          `<li><span class="name">${name}</span><span class="spark"><svg data-spark="${i}"></svg></span><span class="r peak">${fmt(peak)}</span><span class="r">${fmt(total)}</span></li>`).join("");
      ul.querySelectorAll("[data-spark]").forEach((s) => {
        const i = +s.dataset.spark;
        curve(s, series(200 + i, 48, 5, 1.4, 2.2, i), null, { line: 1.5, dot: true, peak: true });
      });
    },
    hpanel(ul, o) {
      ul.classList.add("no-flag");
      ul.innerHTML = HONEYPOTS.slice(0, o.n || 10).map(([name, n]) =>
        `<li><span class="name">${name}</span><span class="bar"><i style="--w:${((100 * n) / HONEYPOTS[0][1]).toFixed(0)}%"></i></span><span class="count">${fmt(n)}</span><span class="share">${pct(n, TOTAL)}</span></li>`).join("");
    },
  };

  function fillAll(root) {
    (root || document).querySelectorAll("[data-fill]").forEach((n) => {
      const o = n.dataset.opt ? JSON.parse(n.dataset.opt) : {};
      fills[n.dataset.fill](n, o);
    });
  }

  function band(root) {
    const svg = (root || document).querySelector(".band-chart > svg");
    if (svg) curve(svg, series(11, 48, 9, 2.2, 2.4, 0.4), series(12, 48, 8.4, 2, 2, 0.6), { line: 2 });
  }

  window.Mock = { sprite, world, curve, series, fillAll, band, icon, flag, proto, FAMILIES, FAM, GEO, SENSORS, fmt };
})();
