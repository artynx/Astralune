(() => {
  "use strict";

  let lastTrackId = "";
  let unavailableSent = false;

  function getText(selectors) {
    for (const selector of selectors) {
      const element = document.querySelector(selector);
      const value = element?.textContent;
      if (value?.trim()) return value.trim();
    }
    return "";
  }

  function getTrackId() {
    const urlMatch = location.pathname.match(/\/track\/([\w-]+)/);
    if (urlMatch) return urlMatch[1];

    const trackLink = document.querySelector(
      '[data-testid="now-playing-widget"] a[href*="/track/"]'
    );
    const linkMatch = trackLink?.href.match(/\/track\/([\w-]+)/);
    return linkMatch?.[1] || "";
  }

  function makeMetadataId(title, artist) {
    const value = `${title}\u0000${artist}`;
    let hash = 2166136261;
    for (let index = 0; index < value.length; index++) {
      hash ^= value.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    return `meta-${(hash >>> 0).toString(36)}`;
  }

  function send(playback) {
    chrome.runtime.sendMessage({
      type: "spotify-web-playback",
      playback
    }, () => {
      void chrome.runtime.lastError;
    });
  }

  function reportPlayback() {
    const player = document.querySelector("audio");
    const metadata = navigator.mediaSession?.metadata;
    const title = getText([
      '[data-testid="now-playing-widget"] [data-testid="context-item-info-title"]',
      '[data-testid="context-item-info-title"]',
      ".main-trackInfo-name"
    ]) || metadata?.title || "";
    const artist = metadata?.artist || getText([
      '[data-testid="now-playing-widget"] [data-testid="context-item-info-artist"]',
      '[data-testid="context-item-info-artist"]',
      ".main-trackInfo-artists"
    ]);

    if (!player || !title) {
      if (!unavailableSent || lastTrackId) {
        send({ state: "unavailable" });
        unavailableSent = true;
        lastTrackId = "";
      }
      return;
    }

    const trackId = getTrackId() || makeMetadataId(title, artist);
    unavailableSent = false;
    lastTrackId = trackId;

    send({
      videoId: trackId,
      title: title.slice(0, 500),
      artist: String(artist || "").slice(0, 300),
      currentTime: Number.isFinite(player.currentTime) ? player.currentTime : 0,
      duration: Number.isFinite(player.duration) ? player.duration : 0,
      isPlaying: !player.paused && !player.ended
    });
  }

  reportPlayback();
  setInterval(reportPlayback, 1000);
})();
