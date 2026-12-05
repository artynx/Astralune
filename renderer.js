(function () {
  "use strict";

  const bridge = window.musicBridge;
  const audio = document.getElementById("audio-player");
  const tab = document.getElementById("music-tab");
  const togglePanelButton = document.getElementById("toggle-panel");
  const panel = document.getElementById("music-panel");
  const statusText = document.getElementById("status");
  const spotifyLyricsStatus = document.getElementById("spotify-lyrics-status");
  const localLyricsStatus = document.getElementById("local-lyrics-status");
  const spotifyMatches = document.getElementById("spotify-match-list");
  const localMatches = document.getElementById("local-match-list");

  let mode = "spotify";
  let spotifyTrack = null;
  let localTrack = null;
  let spotifyBundle = null;
  let spotifyRequestedTrackId = "";
  let localBundle = null;
  let spotifyLookup = 0;
  let localLookup = 0;
  let localObjectUrl = "";
  let renderRequest = null;
  let localSeeked = false;
  let hoverTimer = null;
  let panelOpen = false;
  let pointerNearTop = false;
  let pointerX = null;
  let pointerY = null;
  let mouseInteractive = false;
  let spotifyStatusState = "disconnected";

  function setStatus(message) {
    statusText.textContent = "";
    if (message) console.info(message);
  }

  function formatTime(seconds) {
    const time = Math.max(0, Math.floor(Number(seconds) || 0));
    const minutes = Math.floor(time / 60);
    return `${minutes}:${String(time % 60).padStart(2, "0")}`;
  }

  function updateOffset(source) {
    const track = source === "spotify" ? spotifyTrack : localTrack;
    const id = track?.id || track?.cacheId || "";
    const offset = LyricService.getOffset(id);
    document.getElementById(`${source}-offset`).textContent =
      `${offset > 0 ? "+" : ""}${offset} ms`;
  }

  function currentBundle() {
    return mode === "spotify" ? spotifyBundle : localBundle;
  }

  function currentTrack() {
    return mode === "spotify" ? spotifyTrack : localTrack;
  }

  function currentLyricsStatus() {
    return mode === "spotify" ? spotifyLyricsStatus : localLyricsStatus;
  }

  function currentMatchList() {
    return mode === "spotify" ? spotifyMatches : localMatches;
  }

  function updateLyricsStatus(source, bundle, fallback) {
    const target = source === "spotify" ? spotifyLyricsStatus : localLyricsStatus;
    const wrongLink = document.getElementById(
      source === "spotify" ? "wrong-lyrics" : "wrong-local-lyrics"
    );
    const retry = document.getElementById(
      source === "spotify" ? "spotify-retry" : "local-retry"
    );

    if (!bundle) {
      target.textContent = fallback || "Waiting for playback.";
      wrongLink.hidden = true;
      retry.hidden = true;
      return;
    }

    if (bundle.status === "found") {
      target.textContent = bundle.hasWordTimestamps
        ? "Synced by word"
        : "Synced by line, word timing estimated";
      wrongLink.hidden = false;
      retry.hidden = true;
      return;
    }

    target.textContent = bundle.status === "unsynced"
      ? "Synced lyrics not found"
      : bundle.message || "Not found";
    wrongLink.hidden = false;
    retry.hidden = false;
  }

  function setSourceLyrics(source, bundle) {
    const track = source === "spotify" ? spotifyTrack : localTrack;
    if (source === "spotify") spotifyBundle = bundle;
    else localBundle = bundle;

    const duration = source === "spotify"
      ? Number(track?.duration_ms || 0) / 1000
      : Number.isFinite(audio.duration) ? audio.duration : 0;
    if (bundle.status === "found") {
      Constellation.setLyrics(bundle.lines, duration);
      updateOffset(source);
      const clock = PlaybackClock.read();
      const offset = LyricService.getOffset(track?.id || track?.cacheId) / 1000;
      Constellation.render(clock.position + offset, { seeked: true });
    } else {
      Constellation.setLyrics([], duration);
    }

    updateLyricsStatus(source, bundle);
    updateAnimationState();
    renderPausedFrame();
  }

  function lyricTrack(source) {
    if (source === "spotify") {
      if (!spotifyTrack) return null;
      return {
        id: spotifyTrack.id,
        title: spotifyTrack.name,
        artists: spotifyTrack.artists,
        album: spotifyTrack.album,
        duration_ms: spotifyTrack.duration_ms
      };
    }

    if (!localTrack) return null;
    return {
      id: localTrack.cacheId,
      cacheId: localTrack.cacheId,
      title: localTrack.title,
      artists: [localTrack.artist],
      album: "",
      duration: Number.isFinite(audio.duration) ? audio.duration : 0
    };
  }

  async function loadLyrics(source, options) {
    const track = lyricTrack(source);
    if (!track?.title || !LyricService.normalizeTrack(track).artist) {
      updateLyricsStatus(source, null, "Enter a song title and artist.");
      return;
    }

    const requestId = source === "spotify" ? ++spotifyLookup : ++localLookup;
    const status = source === "spotify" ? spotifyLyricsStatus : localLyricsStatus;
    status.textContent = "Finding synced lyrics…";
    try {
      const bundle = await LyricService.fetchLyrics(track, options || {});
      const latestRequest = source === "spotify" ? spotifyLookup : localLookup;
      const activeId = source === "spotify"
        ? spotifyTrack?.id
        : localTrack?.cacheId;
      if (requestId !== latestRequest || activeId !== (track.id || track.cacheId)) {
        return;
      }
      if (mode !== source) {
        if (source === "spotify") spotifyBundle = bundle;
        else localBundle = bundle;
        updateLyricsStatus(source, bundle);
        return;
      }
      setSourceLyrics(source, bundle);
    } catch (error) {
      console.error("Could not find lyrics:", error);
      const bundle = {
        status: "not-found",
        message: error.message || "Could not reach LRCLIB.",
        lines: [],
        matches: [],
        hasWordTimestamps: false
      };
      setSourceLyrics(source, bundle);
    }
  }

  function renderMatches(source, matches) {
    const list = source === "spotify" ? spotifyMatches : localMatches;
    list.replaceChildren();
    (matches || []).forEach(match => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "match-option";
      const title = document.createElement("strong");
      title.textContent = match.trackName || "Untitled";
      const detail = document.createElement("span");
      const duration = Number(match.duration || 0);
      detail.textContent = `${match.artistName || "Unknown artist"}${
        duration ? ` · ${formatTime(duration)}` : ""
      }`;
      button.append(title, detail);
      button.addEventListener("click", async () => {
        list.hidden = true;
        await loadLyrics(source, { matchId: match.id });
      });
      list.appendChild(button);
    });
    list.hidden = !list.childElementCount;
  }

  async function showOtherMatches(source) {
    const track = lyricTrack(source);
    if (!track) return;
    const status = source === "spotify" ? spotifyLyricsStatus : localLyricsStatus;
    status.textContent = "Searching other synced matches…";
    try {
      const matches = await LyricService.searchMatches(track);
      const currentMatchId = (source === "spotify" ? spotifyBundle : localBundle)
        ?.match?.id;
      const alternatives = matches.filter(match =>
        String(match.id) !== String(currentMatchId)
      );
      renderMatches(source, alternatives);
      status.textContent = alternatives.length
        ? "Choose the correct synced match."
        : "No other synced matches found.";
    } catch (error) {
      console.error("Could not search alternate lyrics:", error);
      status.textContent = `Could not search LRCLIB: ${error.message}`;
    }
  }

  function updateAnimationState() {
    const clock = PlaybackClock.read();
    const lyricsActive = clock.valid && clock.playing &&
      currentBundle()?.status === "found";
    document.body.classList.toggle("lyrics-active", Boolean(lyricsActive));

    if (lyricsActive) {
      startRenderLoop();
    } else {
      stopRenderLoop();
    }
  }

  function renderFrame() {
    renderRequest = null;
    const clock = PlaybackClock.read();
    if (!clock.valid) return;

    const track = currentTrack();
    const offset = LyricService.getOffset(track?.id || track?.cacheId) / 1000;
    const seeked = mode === "local" ? localSeeked : false;
    localSeeked = false;
    if (currentBundle()?.status === "found") {
      Constellation.render(clock.position + offset, { seeked });
    }
    updateSpotifyProgress(clock);
    if (clock.playing) {
      renderRequest = requestAnimationFrame(renderFrame);
    } else {
      updateAnimationState();
    }
  }

  function startRenderLoop() {
    if (renderRequest === null) {
      renderRequest = requestAnimationFrame(renderFrame);
    }
  }

  function stopRenderLoop() {
    if (renderRequest !== null) {
      cancelAnimationFrame(renderRequest);
      renderRequest = null;
    }
  }

  function renderPausedFrame(seeked) {
    const clock = PlaybackClock.read();
    if (!clock.valid || clock.playing) return;
    const track = currentTrack();
    const offset = LyricService.getOffset(track?.id || track?.cacheId) / 1000;
    if (currentBundle()?.status === "found") {
      Constellation.render(clock.position + offset, { seeked: Boolean(seeked) });
    }
    updateSpotifyProgress(clock);
  }

  function updateSpotifyProgress(clock) {
    if (mode !== "spotify" || !spotifyTrack) return;
    const duration = Number(spotifyTrack.duration_ms || 0) / 1000;
    const position = clock.valid ? Math.min(clock.position, duration || clock.position) : 0;
    document.getElementById("spotify-current-time").textContent = formatTime(position);
    document.getElementById("spotify-duration").textContent = formatTime(duration);
    document.getElementById("spotify-progress-fill").style.width =
      `${duration > 0 ? Math.max(0, Math.min(100, position / duration * 100)) : 0}%`;
  }

  function updateSpotifyTrackCard(item) {
    document.getElementById("spotify-track-title").textContent =
      item?.name || "No track playing";
    document.getElementById("spotify-track-artist").textContent =
      Array.isArray(item?.artists) ? item.artists.join(", ") : "";
    document.getElementById("spotify-track-album").textContent =
      item?.album || "";
    document.getElementById("spotify-playback-state").textContent =
      item ? (item.is_playing ? "Playing" : "Paused") : "Waiting";
  }

  function updateSpotifyStatus(data) {
    spotifyStatusState = data?.state || spotifyStatusState;
    const connected = spotifyStatusState === "connected";
    const connecting = spotifyStatusState === "connecting";
    document.getElementById("connect-spotify").hidden = connected;
    document.getElementById("connect-spotify").disabled = connecting;
    document.getElementById("connect-spotify").textContent = connecting
      ? "Connecting…"
      : "Connect Spotify";
    document.getElementById("disconnect-spotify").hidden =
      !connected && spotifyStatusState !== "rate-limited";

    const message = String(data?.message || "");
    if (message && (
      !spotifyTrack ||
      ["connect-required", "error", "forbidden", "rate-limited", "position-unavailable"]
        .includes(spotifyStatusState)
    )) {
      spotifyLyricsStatus.textContent = message;
    }
  }

  function handleSpotifyPlayback(data) {
    if (mode !== "spotify") return;
    const item = data?.item || null;

    if (!item || data.currently_playing_type !== "track" || !data.can_render) {
      if (item) {
        spotifyTrack = {
          ...item,
          is_playing: Boolean(data.is_playing)
        };
        updateSpotifyTrackCard(spotifyTrack);
      } else {
        spotifyTrack = null;
        updateSpotifyTrackCard(null);
      }
      spotifyBundle = null;
      spotifyRequestedTrackId = "";
      spotifyLookup++;
      Constellation.clear();
      PlaybackClock.updateSpotify(data);
      document.body.classList.remove("lyrics-active");
      stopRenderLoop();
      const message = data?.message || "Playback position unavailable.";
      updateLyricsStatus("spotify", null, message);
      updateSpotifyProgress({ valid: false, position: 0 });
      return;
    }

    const changed = spotifyTrack?.id !== item.id;
    spotifyTrack = {
      ...item,
      is_playing: Boolean(data.is_playing)
    };
    updateSpotifyTrackCard(spotifyTrack);
    const clockResult = PlaybackClock.updateSpotify(data);

    if (changed) {
      spotifyBundle = null;
      spotifyRequestedTrackId = "";
      spotifyLookup++;
      Constellation.beginTrackChange(Number(data.progress_ms || 0) / 1000);
      updateOffset("spotify");
      updateLyricsStatus("spotify", null, "Finding synced lyrics…");
    }

    if (
      spotifyBundle?.status !== "found" &&
      spotifyRequestedTrackId !== item.id
    ) {
      spotifyRequestedTrackId = item.id;
      void loadLyrics("spotify");
    }

    if (data.is_playing) {
      updateAnimationState();
      if (clockResult.seeked && currentBundle()?.status === "found") {
        const clock = PlaybackClock.read();
        const offset = LyricService.getOffset(spotifyTrack.id) / 1000;
        Constellation.render(clock.position + offset, { seeked: true });
      }
    } else {
      stopRenderLoop();
      updateAnimationState();
      renderPausedFrame(clockResult.seeked);
    }
  }

  function makeLocalTrackId(file) {
    return `local:${file.name}:${file.size}:${file.lastModified}`;
  }

  function updateLocalTrackCard() {
    document.getElementById("local-track-display").textContent =
      localTrack?.title || "No local file selected";
    document.getElementById("local-artist-display").textContent =
      localTrack?.artist || (localTrack ? "Artist not specified" : "Choose an audio file to begin");
  }

  function setLocalTrackFromInputs() {
    const title = document.getElementById("local-track-title").value.trim();
    const artist = document.getElementById("local-track-artist").value.trim();
    if (!title && !artist && !localTrack) return;
    const previousId = localTrack?.cacheId || "";
    const selectedFile = document.getElementById("audio-file").files[0];
    const cacheId = selectedFile
      ? makeLocalTrackId(selectedFile)
      : `local:${LyricService.normalizeTrack({ title, artist }).title}:${
        LyricService.normalizeTrack({ title, artist }).artist
      }`;
    localTrack = {
      cacheId,
      title: title || localTrack?.title || "",
      artist: artist || localTrack?.artist || ""
    };
    updateLocalTrackCard();
    updateOffset("local");
    if (previousId && previousId !== cacheId) {
      localBundle = null;
      localLookup++;
      Constellation.clear();
      updateLyricsStatus("local", null, "Find synced lyrics for this track.");
    }
  }

  function onAudioReady() {
    if (localBundle?.status === "found") {
      Constellation.setLyrics(localBundle.lines, Number(audio.duration) || 0);
      renderPausedFrame(true);
    }
  }

  function setInteractive(interactive) {
    if (!bridge) return;
    const next = Boolean(interactive);
    if (mouseInteractive === next) return;
    mouseInteractive = next;
    void bridge.setInteractive(next).catch(error => {
      console.error("Could not update overlay mouse interaction:", error);
    });
  }

  function containsPoint(element, x, y) {
    const rect = element.getBoundingClientRect();
    return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
  }

  function isTextInputFocused() {
    return panel.contains(document.activeElement) &&
      document.activeElement.matches("input, textarea, select");
  }

  function scheduleCollapse() {
    if (hoverTimer !== null) clearTimeout(hoverTimer);
    hoverTimer = setTimeout(() => {
      hoverTimer = null;
      if (pointerNearTop || isTextInputFocused()) return;
      panelOpen = false;
      panel.hidden = true;
      tab.classList.remove("force-visible");
      setInteractive(false);
    }, 3000);
  }

  function openPanel() {
    if (hoverTimer !== null) clearTimeout(hoverTimer);
    hoverTimer = null;
    panelOpen = true;
    panel.hidden = false;
    tab.classList.add("force-visible");
    const overControls = pointerX !== null &&
      (containsPoint(tab, pointerX, pointerY) ||
        containsPoint(panel, pointerX, pointerY));
    setInteractive(overControls);
  }

  function closePanel() {
    panelOpen = false;
    panel.hidden = true;
    setInteractive(false);
    scheduleCollapse();
  }

  function togglePanel() {
    if (panelOpen) closePanel();
    else openPanel();
  }

  async function setMode(nextMode) {
    if (nextMode !== "spotify" && nextMode !== "local") return;
    mode = nextMode;
    document.querySelectorAll(".mode-tab").forEach(button => {
      const selected = button.dataset.mode === mode;
      button.classList.toggle("selected", selected);
      button.setAttribute("aria-pressed", String(selected));
    });
    document.getElementById("spotify-mode-panel").hidden = mode !== "spotify";
    document.getElementById("local-mode-panel").hidden = mode !== "local";
    stopRenderLoop();
    document.body.classList.remove("lyrics-active");
    Constellation.clear();

    if (mode === "spotify") {
      audio.pause();
      PlaybackClock.setSource("spotify");
      try {
        const result = await bridge.setSpotifyActive(true);
        if (result?.needsAuthentication) {
          spotifyLyricsStatus.textContent = "Connect Spotify to begin.";
        }
      } catch (error) {
        console.error("Could not activate Spotify mode:", error);
        spotifyLyricsStatus.textContent = error.message;
      }
      const clock = PlaybackClock.read();
      if (clock.valid && spotifyBundle?.status === "found") {
        Constellation.setLyrics(spotifyBundle.lines, Number(spotifyTrack.duration_ms) / 1000);
        updateAnimationState();
        renderPausedFrame(true);
      }
    } else {
      try {
        await bridge.setSpotifyActive(false);
      } catch (error) {
        console.error("Could not stop Spotify polling:", error);
      }
      PlaybackClock.setLocalAudio(audio);
      if (localTrack && localBundle?.status === "found") {
        Constellation.setLyrics(localBundle.lines, Number(audio.duration) || 0);
        updateAnimationState();
        renderPausedFrame(true);
      }
    }
    scheduleCollapse();
  }

  document.querySelectorAll(".mode-tab").forEach(button => {
    button.addEventListener("click", () => {
      void setMode(button.dataset.mode);
    });
  });

  togglePanelButton.addEventListener("click", togglePanel);
  document.getElementById("close-panel").addEventListener("click", closePanel);
  document.getElementById("connect-spotify").addEventListener("click", async () => {
    const button = document.getElementById("connect-spotify");
    button.disabled = true;
    spotifyLyricsStatus.textContent = "Opening Spotify login…";
    try {
      await bridge.connectSpotify();
    } catch (error) {
      console.error("Spotify connection failed:", error);
      spotifyLyricsStatus.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });
  document.getElementById("disconnect-spotify").addEventListener("click", async () => {
    try {
      await bridge.disconnectSpotify();
    } catch (error) {
      console.error("Spotify disconnect failed:", error);
      spotifyLyricsStatus.textContent = error.message;
    }
  });

  document.getElementById("find-local-lyrics").addEventListener("click", () => {
    setLocalTrackFromInputs();
    void loadLyrics("local");
  });
  document.getElementById("audio-file").addEventListener("change", event => {
    const file = event.target.files[0];
    if (!file) return;
    if (localObjectUrl) URL.revokeObjectURL(localObjectUrl);
    localObjectUrl = URL.createObjectURL(file);
    audio.src = localObjectUrl;
    const titleInput = document.getElementById("local-track-title");
    if (!titleInput.value.trim()) {
      titleInput.value = file.name.replace(/\.[^.]+$/, "");
    }
    setLocalTrackFromInputs();
    PlaybackClock.setLocalAudio(audio);
  });
  document.getElementById("local-track-title").addEventListener("change", setLocalTrackFromInputs);
  document.getElementById("local-track-artist").addEventListener("change", setLocalTrackFromInputs);

  document.getElementById("wrong-lyrics").addEventListener("click", () => {
    void showOtherMatches("spotify");
  });
  document.getElementById("wrong-local-lyrics").addEventListener("click", () => {
    void showOtherMatches("local");
  });
  document.getElementById("spotify-retry").addEventListener("click", () => {
    void loadLyrics("spotify", { forceSearch: true });
  });
  document.getElementById("local-retry").addEventListener("click", () => {
    void loadLyrics("local", { forceSearch: true });
  });

  function changeOffset(source, delta) {
    const track = source === "spotify" ? spotifyTrack : localTrack;
    const id = track?.id || track?.cacheId;
    if (!id) return;
    const next = LyricService.setOffset(id, LyricService.getOffset(id) + delta);
    document.getElementById(`${source}-offset`).textContent =
      `${next > 0 ? "+" : ""}${next} ms`;
    renderPausedFrame(true);
  }

  document.getElementById("spotify-earlier").addEventListener("click", () =>
    changeOffset("spotify", -100)
  );
  document.getElementById("spotify-later").addEventListener("click", () =>
    changeOffset("spotify", 100)
  );
  document.getElementById("local-earlier").addEventListener("click", () =>
    changeOffset("local", -100)
  );
  document.getElementById("local-later").addEventListener("click", () =>
    changeOffset("local", 100)
  );

  audio.addEventListener("loadedmetadata", onAudioReady);
  audio.addEventListener("play", () => {
    if (mode !== "local") void setMode("local");
    PlaybackClock.setLocalAudio(audio);
    document.getElementById("local-playback-state").textContent = "Playing";
    updateAnimationState();
  });
  audio.addEventListener("pause", () => {
    document.getElementById("local-playback-state").textContent = "Paused";
    updateAnimationState();
    renderPausedFrame();
  });
  audio.addEventListener("ended", () => {
    document.getElementById("local-playback-state").textContent = "Ended";
    updateAnimationState();
    renderPausedFrame();
  });
  audio.addEventListener("seeking", () => {
    localSeeked = true;
  });
  audio.addEventListener("seeked", () => {
    renderPausedFrame(true);
    updateAnimationState();
  });
  audio.addEventListener("error", () => {
    localLyricsStatus.textContent = "The selected audio file could not be played.";
  });

  tab.addEventListener("mouseenter", () => {
    tab.classList.add("force-visible");
    setInteractive(true);
  });
  tab.addEventListener("mouseleave", scheduleCollapse);
  panel.addEventListener("mouseenter", () => {
    if (hoverTimer !== null) clearTimeout(hoverTimer);
    hoverTimer = null;
    setInteractive(true);
  });
  panel.addEventListener("mouseleave", scheduleCollapse);
  panel.addEventListener("focusin", () => {
    if (hoverTimer !== null) clearTimeout(hoverTimer);
    hoverTimer = null;
  });
  panel.addEventListener("focusout", () => {
    setTimeout(() => {
      if (!isTextInputFocused()) scheduleCollapse();
    }, 0);
  });

  window.addEventListener("mousemove", event => {
    pointerX = event.clientX;
    pointerY = event.clientY;
    pointerNearTop = event.clientY <= 30;
    if (pointerNearTop) {
      tab.classList.add("force-visible");
    }

    const overTab = containsPoint(tab, event.clientX, event.clientY);
    const overPanel = !panel.hidden &&
      containsPoint(panel, event.clientX, event.clientY);
    const overControls = overTab || overPanel;
    if (overControls) {
      setInteractive(true);
      if (hoverTimer !== null) clearTimeout(hoverTimer);
      hoverTimer = null;
      return;
    }
    setInteractive(false);
    scheduleCollapse();
  });
  window.addEventListener("mouseleave", () => {
    pointerNearTop = false;
    setInteractive(false);
    scheduleCollapse();
  });

  if (bridge) {
    bridge.onPlayback(handleSpotifyPlayback);
    bridge.onSpotifyStatus(updateSpotifyStatus);
    bridge.onToggleTab(togglePanel);
  } else {
    console.error("Electron preload bridge is unavailable; Spotify controls are disabled.");
    document.getElementById("connect-spotify").disabled = true;
    spotifyLyricsStatus.textContent = "Spotify controls require the Electron app.";
  }

  window.addEventListener("resize", () => {
    const clock = PlaybackClock.read();
    if (clock.valid) {
      const track = currentTrack();
      const offset = LyricService.getOffset(track?.id || track?.cacheId) / 1000;
      Constellation.resize(clock.position + offset);
    }
  });

  PlaybackClock.setLocalAudio(audio);
  setStatus("");
  updateLocalTrackCard();
  updateLyricsStatus("spotify", null, "Connect Spotify to begin.");
  void setMode("spotify");
})();
