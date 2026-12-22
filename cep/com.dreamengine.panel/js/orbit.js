/* CEP 11 / ES5. 复用原标签的点击事件，所有页面切换仍由 library.js 处理。 */
var AEV_Orbit = (function () {
  var root = document.documentElement;
  var tabs = document.querySelectorAll(".view-switch .view-tab");
  var paths = {
    tabEffects: "M10 3C9 10 8 11 2 12c6 1 7 2 8 9 1-7 2-8 8-9-6-1-7-2-8-9ZM19 2v6m-3-3h6M19 16v5m-2.5-2.5h5",
    tabPresets: "m12 2 10 5-10 5L2 7zM2 12l10 5 10-5M2 17l10 5 10-5",
    tabCurve: "M5 19C15 19 9 5 19 5M2 17h4v4H2zM18 3h4v4h-4z",
    tabMaterials: "M2 7V6a2 2 0 0 1 2-2h5l3 3h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7ZM2 10h20"
  };
  var nav = document.createElement("nav");
  nav.className = "orbit";
  document.body.insertBefore(nav, document.querySelector(".topbar"));
  var trigger = button("orbit-trigger");
  var options = [button("orbit-option"), button("orbit-option"), button("orbit-option")];
  var timer;
  var bearing = 45;

  function button(className) {
    var el = document.createElement("button");
    el.type = "button";
    el.className = className;
    el.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path/></svg>';
    nav.appendChild(el);
    return el;
  }

  function sync() {
    close();
    nav.setAttribute("aria-label", document.querySelector(".view-switch").getAttribute("aria-label"));
    var slot = 0;
    for (var i = 0; i < tabs.length; i++) {
      var tab = tabs[i];
      var el = tab.classList.contains("active") ? trigger : options[slot++];
      el.setAttribute("data-tab", tab.id);
      el.setAttribute("aria-label", tab.textContent);
      el.querySelector("path").setAttribute("d", paths[tab.id]);
    }
  }

  function setLayout(layout) {
    var value = layout === "classic" ? "classic" : "orbit";
    if (root.getAttribute("data-panel-nav") === value) return;
    root.setAttribute("data-panel-nav", value);
    sync();
  }

  function aim(degrees) {
    // 跨过 ±180° 时沿最短方向转动。
    bearing += ((degrees - bearing) % 360 + 540) % 360 - 180;
    trigger.style.setProperty("--ray", bearing + "deg");
  }

  function open() {
    clearTimeout(timer);
    nav.classList.add("open");
    trigger.setAttribute("aria-expanded", "true");
    options.forEach(function (el) { el.tabIndex = 0; });
  }

  function close() {
    clearTimeout(timer);
    nav.classList.remove("open");
    trigger.setAttribute("aria-expanded", "false");
    options.forEach(function (el) { el.tabIndex = -1; });
    aim(45);
  }

  options.forEach(function (el) {
    el.addEventListener("click", function () {
      document.getElementById(el.getAttribute("data-tab")).click();
      trigger.focus();
    });
  });
  trigger.addEventListener("mouseenter", open);
  trigger.addEventListener("click", function (event) {
    if (!event.detail && nav.classList.contains("open")) close();
    else open();
  });
  nav.addEventListener("mouseenter", function () { clearTimeout(timer); });
  nav.addEventListener("mouseleave", function () { timer = setTimeout(close, 175); });
  nav.addEventListener("mousemove", function (event) {
    if (!nav.classList.contains("open")) return;
    var rect = trigger.getBoundingClientRect();
    var x = event.clientX - rect.left - rect.width / 2;
    var y = event.clientY - rect.top - rect.height / 2;
    if (x * x + y * y > 49) aim(Math.atan2(y, x) * 180 / Math.PI);
  });
  nav.addEventListener("keydown", function (event) {
    if (event.key === "Escape") {
      close();
      trigger.focus();
    } else if (/^Arrow(Left|Right|Up|Down)$/.test(event.key)) {
      event.preventDefault();
      open();
      var back = event.key === "ArrowLeft" || event.key === "ArrowUp";
      var index = options.indexOf(document.activeElement);
      if (index < 0 && back) index = 0;
      options[(index + (back ? 2 : 1)) % 3].focus();
    }
  });
  nav.addEventListener("focusout", function (event) {
    if (!nav.contains(event.relatedTarget)) close();
  });
  window.addEventListener("blur", close);
  setLayout("orbit");
  return { setLayout: setLayout, sync: sync };
})();
