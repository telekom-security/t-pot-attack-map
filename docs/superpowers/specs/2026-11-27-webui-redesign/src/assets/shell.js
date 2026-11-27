/* Header and band of the map, shared by every screen. */
(function () {
  "use strict";
  const I = (n, c) => window.Mock.icon(n, c);

  function rangeMenu(open) {
    const item = (v, name, note, on) =>
      `<li><button class="mi" aria-checked="${on}">${I("clock", "glyph")}<span class="item-name">${name}</span><span class="item-note">${note}</span>${I("check", "check")}</button></li>`;
    return `<div class="menu${open ? " open" : ""}">
      <button class="menu-button range-button">${I("clock", "glyph")}<span class="menu-label">Last 24 hours</span>${I("chevron", "chevron")}</button>
      <div class="menu-panel"><ul>
        ${item("24h", "Last 24 hours", "a point every 30 minutes", true)}
        ${item("1h", "Last hour", "a point every minute", false)}
        ${item("1m", "Last minute", "a point every 2 seconds", false)}
      </ul></div></div>`;
  }

  function layersMenu(open) {
    const item = (name, note, on) =>
      `<li><button class="mi" aria-checked="${on}">${I("layers", "glyph")}<span class="item-name">${name}</span><span class="item-note">${note}</span>${I("check", "check")}</button></li>`;
    return `<div class="menu${open ? " open" : ""}">
      <button class="menu-button layers-button">${I("layers", "glyph")}<span class="menu-label">Mixed</span>${I("chevron", "chevron")}</button>
      <div class="menu-panel"><ul>
        ${item("Mixed", "countries far out, heat up close", true)}
        ${item("Countries", "countries glow with their attacks", false)}
        ${item("Heatmap", "a heat cloud where attacks come from", false)}
        ${item("Lines only", "no shading, only the attacks", false)}
      </ul></div></div>`;
  }

  function header(o) {
    o = o || {};
    if (o.kiosk) {
      return `<header class="top">
        <h1 class="brand"><a href="/">T-Pot</a><span class="app-name">Attack Map</span></h1>
        <span class="range-text">Last 24 hours</span><span></span>
        <p class="clock">Fri, 27 Nov 2026 <span class="time">13:42</span></p></header>`;
    }
    if (o.phone) {
      return `<header class="top">
        <h1 class="brand"><a href="/">T-Pot</a><span class="app-name">Attack Map</span></h1>
        <p class="clock"><span class="time">13:42</span></p>
        <nav class="menus">${rangeMenu()}${layersMenu()}<button class="icon-button" title="More">${I("sliders")}</button></nav></header>`;
    }
    return `<header class="top">
      <h1 class="brand"><a href="/" title="Back to the T-Pot landing page">T-Pot</a><span class="app-name">Attack Map</span><span class="version">24.04.2</span></h1>
      <nav class="menus">${rangeMenu(o.rangeOpen)}${layersMenu(o.layersOpen)}</nav>
      <div class="tools">
        <button class="icon-button" title="Sound (off)">${I("mute")}</button>
        <button class="icon-button" title="Analysis (d)" aria-pressed="${o.drawer ? "true" : "false"}">${I("drawer")}</button>
        <button class="icon-button" title="Wall mode (f)">${I("wall")}</button>
        <button class="icon-button" title="Settings">${I("sliders")}</button>
      </div>
      <p class="clock">Fri, 27 Nov 2026 <span class="time">13:42</span></p></header>`;
  }

  function band(o) {
    o = o || {};
    const fact = (ic, v, l) =>
      `<li class="fact"><span class="fact-icon">${I(ic, "i-20" + (ic === "trend" ? "" : " solid"))}</span><span class="fact-value">${v}</span><span class="fact-label">${l}</span></li>`;
    const state = o.state || "live";
    const label = { live: "live", wait: "connecting", down: "offline", paused: "paused" }[state];
    return `<section class="band" data-state="${state}"><div class="band-in">
      <div class="band-head"><h2>Attacks in the last 24 hours</h2>
        <span class="live" data-state="${state}"><svg class="ring" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><circle class="ring-track" cx="8" cy="8" r="6.5"/><circle class="ring-fill" cx="8" cy="8" r="6.5"/><path class="ring-dot" d="M8 4.5l3 1.75v3.5L8 11.5 5 9.75v-3.5z"/></svg>${label}</span></div>
      <p class="big">412,857</p>
      <ul class="facts">
        ${fact("trend", "+6.1 %", "vs previous 24 h")}
        ${fact("bolt", "2 s ago", "latest attack")}
        ${fact("pin", "18,402", "sources")}
        ${fact("hex", "21", "honeypots hit")}
      </ul>
      <div class="band-chart"><p class="band-read"><span class="key-now">last 24 hours</span><span class="key-before">24 h before</span><span class="spacer"></span><button class="mini-button fold" title="Fold the band (b)">${I("up")}</button></p>
        <svg aria-hidden="true"></svg>
        <div class="band-axis"><span class="tick" style="left:23%">19:00</span><span class="tick" style="left:48%">01:00</span><span class="tick" style="left:73%">07:00</span><span class="tick now">now</span></div></div>
    </div></section>`;
  }

  function ctl(o) {
    o = o || {};
    if (o.phone) {
      return `<div class="ctl"><div class="ctl-group"><button title="Reset view">${I("target")}</button><button title="Globe (g)" aria-pressed="true">${I("globe")}</button></div></div>`;
    }
    return `<div class="ctl">
      <div class="ctl-group"><button title="Zoom in">${I("plus")}</button><button title="Zoom out">${I("minus")}</button></div>
      <div class="ctl-group"><button title="Reset view">${I("target")}</button><button title="Globe (g)" aria-pressed="false">${I("globe")}</button></div></div>`;
  }

  window.Shell = { header, band, ctl, rangeMenu, layersMenu };
})();
