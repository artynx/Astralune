(function () {
  "use strict";

  let source = "spotify";
  let audioElement = null;
  const externalPlayback = {
    spotify: null,
    "spotify-app": null,
    "spotify-web": null,
    youtube: null
  };
  const lastSnapshots = {
    spotify: null,
    "spotify-app": null,
    "spotify-web": null,
    youtube: null
  };

  function setSource(nextSource) {
    if (!["spotify", "spotify-app", "spotify-web", "youtube", "local"].includes(nextSource)) {
      throw new TypeError(`Unsupported playback source: ${nextSource}`);
    }
    source = nextSource;
    Object.keys(lastSnapshots).forEach(key => {
      lastSnapshots[key] = null;
      externalPlayback[key] = null;
    });
  }

  function setLocalAudio(audio) {
    if (!(audio instanceof HTMLAudioElement)) {
      throw new TypeError("A local HTML audio element is required.");
    }
    audioElement = audio;
    source = "local";
    return read();
  }

  function updateSpotify(playback) {
    return updateExternalPlayback("spotify", playback);
  }

  function updateYouTube(playback) {
    return updateExternalPlayback("youtube", playback);
  }

  function updateSpotifyWeb(playback) {
    return updateExternalPlayback("spotify-web", playback);
  }

  function updateSpotifyApp(playback) {
    return updateExternalPlayback("spotify-app", playback);
  }

  function updateExternalPlayback(nextSource, playback) {
    externalPlayback[nextSource] = playback || null;
    source = nextSource;
    const trackId = String(playback?.item?.id || "");
    const position = typeof playback?.progress_ms === "number"
      ? playback.progress_ms / 1000
      : null;
    const receivedAt = Number(playback?.received_at);
    const lastSnapshot = lastSnapshots[nextSource];
    let seeked = true;

    if (
      position !== null &&
      Number.isFinite(receivedAt) &&
      lastSnapshot?.trackId === trackId
    ) {
      const elapsed = lastSnapshot.isPlaying
        ? Math.max(0, receivedAt - lastSnapshot.receivedAt) / 1000
        : 0;
      const predicted = lastSnapshot.position + elapsed;
      seeked = Math.abs(position - predicted) > 1.5;
    }

    lastSnapshots[nextSource] = position !== null && Number.isFinite(receivedAt)
      ? {
        trackId,
        position,
        receivedAt,
        isPlaying: Boolean(playback.is_playing)
      }
      : null;

    return { seeked, trackId };
  }

  function read() {
    if (source === "local") {
      return {
        source,
        valid: Boolean(audioElement && Number.isFinite(audioElement.currentTime)),
        playing: Boolean(audioElement && !audioElement.paused && !audioElement.ended),
        position: audioElement && Number.isFinite(audioElement.currentTime)
          ? audioElement.currentTime
          : 0,
        trackId: audioElement?.dataset.trackId || ""
      };
    }

    const playback = externalPlayback[source];
    const valid = Boolean(
      playback?.can_render &&
      typeof playback.progress_ms === "number" &&
      Number.isFinite(playback.progress_ms)
    );
    const playing = Boolean(valid && playback.is_playing);
    const receivedAt = Number(playback?.received_at);
    const elapsed = playing && Number.isFinite(receivedAt)
      ? Math.max(0, Date.now() - receivedAt)
      : 0;
    const position = valid
      ? (playback.progress_ms + elapsed) / 1000
      : 0;

    return {
      source,
      valid,
      playing,
      position,
      trackId: String(playback?.item?.id || ""),
      playback
    };
  }

  function currentTrack() {
    if (
      source === "spotify" ||
      source === "spotify-app" ||
      source === "spotify-web" ||
      source === "youtube"
    ) {
      return externalPlayback[source]?.item || null;
    }
    return audioElement?.dataset.track || null;
  }

  window.PlaybackClock = Object.freeze({
    currentTrack,
    read,
    setLocalAudio,
    setSource,
    updateSpotify,
    updateSpotifyApp,
    updateSpotifyWeb,
    updateYouTube
  });
})();
