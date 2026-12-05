(function () {
  "use strict";

  let source = "spotify";
  let audioElement = null;
  let spotifyPlayback = null;
  let lastSpotifySnapshot = null;

  function setSource(nextSource) {
    if (nextSource !== "spotify" && nextSource !== "local") {
      throw new TypeError(`Unsupported playback source: ${nextSource}`);
    }
    source = nextSource;
    lastSpotifySnapshot = null;
    spotifyPlayback = null;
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
    spotifyPlayback = playback || null;
    source = "spotify";

    const trackId = String(playback?.item?.id || "");
    const position = typeof playback?.progress_ms === "number"
      ? playback.progress_ms / 1000
      : null;
    const receivedAt = Number(playback?.received_at);
    let seeked = true;

    if (
      position !== null &&
      Number.isFinite(receivedAt) &&
      lastSpotifySnapshot?.trackId === trackId
    ) {
      const elapsed = lastSpotifySnapshot.isPlaying
        ? Math.max(0, receivedAt - lastSpotifySnapshot.receivedAt) / 1000
        : 0;
      const predicted = lastSpotifySnapshot.position + elapsed;
      seeked = Math.abs(position - predicted) > 1.5;
    }

    lastSpotifySnapshot = position !== null && Number.isFinite(receivedAt)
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

    const playback = spotifyPlayback;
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
    if (source === "spotify") return spotifyPlayback?.item || null;
    return audioElement?.dataset.track || null;
  }

  window.PlaybackClock = Object.freeze({
    currentTrack,
    read,
    setLocalAudio,
    setSource,
    updateSpotify
  });
})();
