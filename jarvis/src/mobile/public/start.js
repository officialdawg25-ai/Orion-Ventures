// Runs before everything else. When a new version is being put online, the page and its parts can be from different versions for a short while.
// Instead of staying blank, the page says so and loads again, a few times, with growing pauses.
(function () {
  var KEY = "jarvis.retry", MAX = 6, state = "", box;
  function tries() { try { return Number(sessionStorage.getItem(KEY)) || 0; } catch (e) { return MAX; } }
  function show() {
    if (!document.body) return addEventListener("DOMContentLoaded", show);
    var n = tries(), again = n < MAX; box = document.createElement("div"); box.setAttribute("role", "status"); box.style.cssText = "position:fixed;inset:0;display:flex;flex-direction:column;gap:16px;align-items:center;justify-content:center;padding:24px;text-align:center;background:#05080c;color:#dfe9f0;font:17px/1.5 sans-serif;z-index:99";
    var p = document.createElement("p"); p.textContent = again ? "JARVIS is being updated. One moment." : "JARVIS couldn't load completely. Check your connection, then try again."; box.append(p);
    if (!again) { var b = document.createElement("button"); b.textContent = "Try again"; b.onclick = function () { try { sessionStorage.removeItem(KEY); } catch (e) {} location.reload(); }; box.append(b); }
    document.body.append(box);
    if (again) { try { sessionStorage.setItem(KEY, String(n + 1)); } catch (e) {} setTimeout(function () { location.reload(); }, Math.min(15000, 1500 * Math.pow(2, n))); }
  }
  function failed() { if (state) return; state = "failed"; show(); }
  addEventListener("error", function (e) { if (e.target && e.target.tagName === "SCRIPT") failed(); }, true);
  addEventListener("vite:preloadError", failed);
  addEventListener("unhandledrejection", function (e) { if (/dynamically imported module|importing a module script/i.test(String(e.reason))) failed(); });
  addEventListener("jarvis:ready", function () { state = "ready"; try { sessionStorage.removeItem(KEY); } catch (e) {} });
})();
