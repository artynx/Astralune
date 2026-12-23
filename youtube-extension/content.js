(() => {
  "use strict";

  let lastVideoId = "";
  let unavailableSent = false;

  function getVideoId() {
    const url = new URL(location.href);
    return url.searchParams.get("v") ||
      url.pathname.match(/^\/(?:shorts|live)\/([\w-]+)/)?.[1] ||
      "";
  }

  function getPlayerVideoId() {
    const playerBar = document.querySelector("ytmusic-player-bar");
    const player = document.querySelector("ytmusic-player");
    const metadata = document.querySelector('meta[itemprop="videoId"]');
    const candidates = [
      playerBar?.getAttribute("video-id"),
      playerBar?.getAttribute("data-video-id"),
      player?.getAttribute("video-id"),
      player?.getAttribute("data-video-id"),
      metadata?.content
    ];
    return candidates.find(value => /^[\w-]{1,128}$/.test(value || "")) || "";
  }

  function getPlayerElement() {
    return document.querySelector("video.html5-main-video") ||
      document.querySelector("ytmusic-player video") ||
      document.querySelector("ytmusic-player audio") ||
      document.querySelector("audio") ||
      document.querySelector("video");
  }

  function getText(selectors) {
    for (const selector of selectors) {
      const element = document.querySelector(selector);
      const value = element?.content || element?.textContent;
      if (value?.trim()) return value.trim();
    }
    return "";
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
      type: "youtube-playback",
      playback
    }, () => {
      void chrome.runtime.lastError;
    });
  }

  function reportPlayback() {
    const player = getPlayerElement();
    const mediaMetadata = navigator.mediaSession?.metadata;

    const title = getText([
      "ytmusic-player-bar .title",
      "h1.ytd-watch-metadata yt-formatted-string",
      'meta[name="title"]'
    ]) || mediaMetadata?.title ||
      document.title.replace(/\s+-\s+YouTube(?: Music)?$/, "").trim();
    const artist = mediaMetadata?.artist || getText([
      "ytmusic-player-bar .byline",
      "ytd-channel-name #text",
      "#owner #channel-name a",
      'meta[name="author"]'
    ]);
    const duration = player && Number.isFinite(player.duration)
      ? player.duration
      : 0;
    const videoId = getVideoId() ||
      getPlayerVideoId() ||
      (player && title ? makeMetadataId(title, artist) : "");

    if (!player || !title || !videoId) {
      if (!unavailableSent || lastVideoId) {
        send({ state: "unavailable" });
        unavailableSent = true;
        lastVideoId = "";
      }
      return;
    }

    unavailableSent = false;
    lastVideoId = videoId;

    send({
      videoId,
      title: title.slice(0, 500),
      artist: String(artist || "").slice(0, 300),
      currentTime: Number.isFinite(player.currentTime) ? player.currentTime : 0,
      duration,
      isPlaying: !player.paused && !player.ended
    });
  }

  reportPlayback();
  setInterval(reportPlayback, 1000);
})();
