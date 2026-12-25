(function () {
  "use strict";

  const isId = value => /^[A-Za-z0-9_-]{11}$/.test(value);
  let context = null;
  let playing = null;

  function videoId(value) {
    const text = String(value || "").trim();
    if (isId(text)) return text;
    try {
      const url = new URL(text);
      if (url.protocol !== "https:" || url.port || url.username || url.password) return "";
      const host = url.hostname;
      const path = url.pathname.split("/").filter(Boolean);
      let id = "";
      if (host === "youtu.be" && path.length === 1) id = path[0];
      if (["youtube.com", "www.youtube.com", "m.youtube.com"].includes(host)) {
        if (url.pathname === "/watch") id = url.searchParams.get("v") || "";
        else if (path.length === 2 && ["live", "embed"].includes(path[0])) id = path[1];
      } else if (host === "www.youtube-nocookie.com" && path[0] === "embed" && path.length === 2) {
        id = path[1];
      }
      return isId(id) ? id : "";
    } catch {
      return "";
    }
  }

  function watchUrl(id) {
    return isId(id) ? "https://www.youtube.com/watch?v=" + id : "";
  }

  function sameStream(first, second) {
    return first && second && first.tournament === second.tournament && first.id === second.id;
  }

  function dialog() {
    return document.getElementById("poolLivestreamDialog");
  }

  function stop(dialogElement) {
    if (dialogElement.open) return;
    const previous = playing;
    playing = null;
    document.getElementById("poolLivestreamPlayer").replaceChildren();
    document.getElementById("poolLivestreamExternal").removeAttribute("href");
    if (sameStream(previous, context)) {
      window.scrollTo(previous.x, previous.y);
      document.querySelector("[data-pool-livestream-open]")?.focus({ preventScroll: true });
    }
  }

  function start() {
    const panel = dialog();
    if (!context || !panel || panel.open) return;
    playing = { ...context, x: window.scrollX, y: window.scrollY };
    const player = document.createElement("iframe");
    player.title = "POOL LIVE – livestream";
    player.referrerPolicy = "strict-origin-when-cross-origin";
    player.allow = "encrypted-media; picture-in-picture; fullscreen";
    player.allowFullscreen = true;
    player.src = "https://www.youtube-nocookie.com/embed/" + context.id + "?playsinline=1";
    document.getElementById("poolLivestreamExternal").href = watchUrl(context.id);
    panel.onclose = () => stop(panel);
    document.getElementById("poolLivestreamBack").onclick = () => panel.close();
    document.getElementById("poolLivestreamPlayer").replaceChildren(player);
    panel.showModal();
  }

  function render({ main, tournament, value, enabled }) {
    const panel = dialog();
    const id = enabled && panel?.showModal ? videoId(value) : "";
    context = id && tournament ? { tournament, id } : null;
    if (panel?.open && !sameStream(playing, context)) panel.close();
    if (!main || !context || main.querySelector("[data-pool-livestream-open]")) return;
    const toolbar = document.createElement("div");
    toolbar.className = "pool-livestream-toolbar noprint";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn sec sm";
    button.setAttribute("data-pool-livestream-open", "");
    button.setAttribute("aria-haspopup", "dialog");
    button.setAttribute("aria-controls", "poolLivestreamDialog");
    button.textContent = "▷ Livestream";
    button.addEventListener("click", start);
    toolbar.append(button);
    main.prepend(toolbar);
  }

  window.POOL_LIVESTREAM = { videoId, watchUrl, render };
})();
