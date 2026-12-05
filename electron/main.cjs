const {
  app,
  BrowserWindow,
  globalShortcut,
  ipcMain,
  safeStorage,
  shell
} = require("electron");
const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const path = require("path");

require("dotenv").config();

const SPOTIFY_CLIENT_ID = process.env.SPOTIFY_CLIENT_ID;
const SPOTIFY_REDIRECT_URI = process.env.SPOTIFY_REDIRECT_URI;

console.log("Client ID:", SPOTIFY_CLIENT_ID);
console.log("Redirect URI:", SPOTIFY_REDIRECT_URI);
const SPOTIFY_API_URL = "https://api.spotify.com/v1/me/player";
const SPOTIFY_TOKEN_URL = "https://accounts.spotify.com/api/token";
const SPOTIFY_AUTH_URL = "https://accounts.spotify.com/authorize";
const SPOTIFY_SCOPES =
  "user-read-playback-state user-read-currently-playing";
const DEFAULT_POLL_INTERVAL_MS = 3500;

let mainWindow = null;
let spotifyModeActive = false;
let pollTimer = null;
let pollInFlight = false;
let accessToken = "";
let accessTokenExpiresAt = 0;
let authInProgress = false;
let authSession = null;
let spotifyClock = null;

function getRefreshTokenPath() {
  return path.join(app.getPath("userData"), "spotify-refresh-token.enc");
}

function sendToRenderer(channel, data) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, data);
  }
}

function publishStatus(state, message, extra = {}) {
  sendToRenderer("spotify:status", {
    state,
    message,
    ...extra
  });
}

function publishPlayback(data) {
  sendToRenderer("spotify:playback", data);
}

function readRefreshToken() {
  const tokenPath = getRefreshTokenPath();

  if (!fs.existsSync(tokenPath)) {
    return "";
  }

  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error(
      "Secure storage is unavailable; Spotify login cannot be read."
    );
  }

  try {
    return safeStorage.decryptString(fs.readFileSync(tokenPath));
  } catch (error) {
    throw new Error(
      `Could not decrypt the saved Spotify login: ${error.message}`
    );
  }
}

function writeRefreshToken(token) {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error(
      "Secure storage is unavailable; Spotify login cannot be saved."
    );
  }

  const tokenPath = getRefreshTokenPath();
  const temporaryPath = `${tokenPath}.tmp`;
  const encrypted = safeStorage.encryptString(token);

  fs.mkdirSync(path.dirname(tokenPath), { recursive: true });
  fs.writeFileSync(temporaryPath, encrypted);
  fs.renameSync(temporaryPath, tokenPath);
}

function clearRefreshToken() {
  const tokenPath = getRefreshTokenPath();

  if (fs.existsSync(tokenPath)) {
    fs.unlinkSync(tokenPath);
  }
}

function stopSpotifyPolling() {
  if (pollTimer !== null) {
    clearTimeout(pollTimer);
    pollTimer = null;
  }
}

function scheduleSpotifyPoll(delay = DEFAULT_POLL_INTERVAL_MS) {
  stopSpotifyPolling();

  if (!spotifyModeActive) {
    return;
  }

  pollTimer = setTimeout(() => {
    pollTimer = null;
    void pollSpotifyPlayback();
  }, delay);
}

function expireSpotifyLogin(message) {
  accessToken = "";
  accessTokenExpiresAt = 0;
  spotifyModeActive = false;
  spotifyClock = null;
  stopSpotifyPolling();
  clearRefreshToken();
  publishStatus("connect-required", message);
  publishPlayback({
    item: null,
    currently_playing_type: "none",
    is_playing: false,
    progress_ms: null,
    can_render: false,
    status: "connect-required",
    message
  });
}

async function requestSpotifyToken(parameters) {
  const response = await fetch(SPOTIFY_TOKEN_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body: new URLSearchParams(parameters)
  });
  const responseText = await response.text();
  let body;

  try {
    body = responseText ? JSON.parse(responseText) : {};
  } catch {
    throw new Error(
      "Spotify returned an invalid token response."
    );
  }

  if (!response.ok) {
    const error = new Error(
      `Spotify token request failed with HTTP ${response.status}.`
    );
    error.status = response.status;
    error.body = body;
    throw error;
  }

  return body;
}

async function refreshAccessToken() {
  let refreshToken;

  try {
    refreshToken = readRefreshToken();
  } catch (error) {
    publishStatus("error", error.message);
    throw error;
  }

  if (!refreshToken) {
    publishStatus("connect-required", "Connect Spotify to begin.");
    spotifyModeActive = false;
    stopSpotifyPolling();
    return "";
  }

  let tokenResponse;

  try {
    tokenResponse = await requestSpotifyToken({
      client_id: SPOTIFY_CLIENT_ID,
      grant_type: "refresh_token",
      refresh_token: refreshToken
    });
  } catch (error) {
    if (error.body?.error === "invalid_grant") {
      expireSpotifyLogin(
        "Spotify login expired or was revoked. Connect Spotify again."
      );
      return "";
    }

    throw error;
  }

  if (tokenResponse.refresh_token) {
    writeRefreshToken(tokenResponse.refresh_token);
  }

  accessToken = tokenResponse.access_token;
  accessTokenExpiresAt =
    Date.now() + Number(tokenResponse.expires_in || 3600) * 1000;

  return accessToken;
}

async function getAccessToken() {
  if (
    accessToken &&
    accessTokenExpiresAt - Date.now() > 60_000
  ) {
    return accessToken;
  }

  return refreshAccessToken();
}

function createAuthCallbackServer(expectedState) {
  return new Promise((resolveServer, rejectServer) => {
    let resolveCode;
    let rejectCode;
    let timeout = null;
    let closed = false;

    const codePromise = new Promise((resolve, reject) => {
      resolveCode = resolve;
      rejectCode = reject;
    });

    codePromise.catch(() => {});

    const server = http.createServer((request, response) => {
      let callbackUrl;

      try {
        callbackUrl = new URL(request.url, SPOTIFY_REDIRECT_URI);
      } catch {
        response.writeHead(400, { "Content-Type": "text/plain" });
        response.end("Invalid Spotify callback request.");
        return;
      }

      if (callbackUrl.pathname !== "/callback") {
        response.writeHead(404);
        response.end("Not found");
        return;
      }

      const close = () => {
        if (timeout !== null) {
          clearTimeout(timeout);
          timeout = null;
        }

        if (!closed && server.listening) {
          closed = true;
          server.close();
        }
      };

      const callbackError = callbackUrl.searchParams.get("error");

      if (callbackError) {
        response.writeHead(400, { "Content-Type": "text/plain" });
        response.end("Spotify authorization was not completed.");
        rejectCode(new Error(`Spotify authorization failed: ${callbackError}`));
        close();
        return;
      }

      const receivedState = Buffer.from(
        callbackUrl.searchParams.get("state") || ""
      );
      const expectedStateBuffer = Buffer.from(expectedState);
      const stateMatches =
        receivedState.length === expectedStateBuffer.length &&
        crypto.timingSafeEqual(receivedState, expectedStateBuffer);

      if (!stateMatches) {
        response.writeHead(400, { "Content-Type": "text/plain" });
        response.end("Invalid Spotify authorization state.");
        rejectCode(new Error("Spotify authorization state did not match."));
        close();
        return;
      }

      const code = callbackUrl.searchParams.get("code");

      if (!code) {
        response.writeHead(400, { "Content-Type": "text/plain" });
        response.end("Spotify did not return an authorization code.");
        rejectCode(new Error("Spotify authorization code is missing."));
        close();
        return;
      }

      response.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store"
      });
      response.end(
        "<!doctype html><title>Spotify connected</title>" +
        "<p>Spotify connected. You can close this tab.</p>"
      );
      resolveCode(code);
      close();
    });

    const close = () => {
      if (timeout !== null) {
        clearTimeout(timeout);
        timeout = null;
      }

      if (!closed && server.listening) {
        closed = true;
        server.close();
      }
    };

    server.on("error", error => {
      rejectCode(error);
      rejectServer(error);
      close();
    });

    server.listen(8888, "127.0.0.1", () => {
      timeout = setTimeout(() => {
        rejectCode(new Error("Spotify login timed out."));
        close();
      }, 180_000);

      resolveServer({
        server,
        codePromise,
        close
      });
    });
  });
}

async function authorizeSpotify() {
  if (
    !SPOTIFY_CLIENT_ID ||
    SPOTIFY_CLIENT_ID === "REPLACE_WITH_SPOTIFY_CLIENT_ID"
  ) {
    throw new Error(
      "Set SPOTIFY_CLIENT_ID in electron/main.cjs before connecting Spotify."
    );
  }

  const verifier = crypto.randomBytes(64).toString("base64url");
  const challenge = crypto
    .createHash("sha256")
    .update(verifier)
    .digest("base64url");
  const state = crypto.randomBytes(32).toString("hex");
  const session = await createAuthCallbackServer(state);
  authSession = session;

  try {
    const authorizationUrl = new URL(SPOTIFY_AUTH_URL);
    authorizationUrl.search = new URLSearchParams({
      client_id: SPOTIFY_CLIENT_ID,
      response_type: "code",
      redirect_uri: SPOTIFY_REDIRECT_URI,
      scope: SPOTIFY_SCOPES,
      state,
      code_challenge_method: "S256",
      code_challenge: challenge,
      show_dialog: "true"
    }).toString();

    await shell.openExternal(authorizationUrl.toString());
    const code = await session.codePromise;
    const tokenResponse = await requestSpotifyToken({
      client_id: SPOTIFY_CLIENT_ID,
      grant_type: "authorization_code",
      code,
      redirect_uri: SPOTIFY_REDIRECT_URI,
      code_verifier: verifier
    });

    if (!tokenResponse.refresh_token) {
      throw new Error(
        "Spotify did not return a refresh token. Please connect again."
      );
    }

    writeRefreshToken(tokenResponse.refresh_token);
    accessToken = tokenResponse.access_token;
    accessTokenExpiresAt =
      Date.now() + Number(tokenResponse.expires_in || 3600) * 1000;
  } finally {
    session.close();
    if (authSession === session) {
      authSession = null;
    }
  }
}

function getRetryDelay(response) {
  const retryAfter = response.headers.get("retry-after");

  if (!retryAfter) {
    return DEFAULT_POLL_INTERVAL_MS;
  }

  const seconds = Number(retryAfter);
  const delay = Number.isFinite(seconds)
    ? seconds * 1000
    : Date.parse(retryAfter) - Date.now();

  return Number.isFinite(delay) && delay > 0
    ? Math.max(DEFAULT_POLL_INTERVAL_MS, delay)
    : DEFAULT_POLL_INTERVAL_MS;
}

function makePlaybackItem(item) {
  return {
    id: item.id || "",
    type: item.type || "track",
    name: item.name || "",
    artists: Array.isArray(item.artists)
      ? item.artists.map(artist => artist.name).filter(Boolean)
      : [],
    album: item.album?.name || "",
    duration_ms: Number(item.duration_ms || 0)
  };
}

function handleNoPlayback(message, state = "waiting") {
  spotifyClock = null;
  publishStatus(state, message);
  publishPlayback({
    item: null,
    currently_playing_type: "none",
    is_playing: false,
    progress_ms: null,
    can_render: false,
    status: state,
    message
  });
}

function updateSpotifyClock(trackId, reportedProgress, isPlaying, receivedAt) {
  let progress = reportedProgress;

  if (spotifyClock?.trackId === trackId) {
    if (spotifyClock.isPlaying !== isPlaying) {
      spotifyClock = {
        trackId,
        progressMs: reportedProgress,
        receivedAt,
        isPlaying
      };
      return reportedProgress;
    }

    const elapsed = spotifyClock.isPlaying
      ? receivedAt - spotifyClock.receivedAt
      : 0;
    const predicted = spotifyClock.progressMs + elapsed;
    const correction = reportedProgress - predicted;

    progress = Math.abs(correction) > 1500
      ? reportedProgress
      : predicted + correction * 0.35;
  }

  spotifyClock = {
    trackId,
    progressMs: progress,
    receivedAt,
    isPlaying
  };

  return progress;
}

function handlePlaybackResponse(body, receivedAt) {
  const item = body.item;
  const playingType = body.currently_playing_type || item?.type || "unknown";

  if (!item) {
    handleNoPlayback("Open Spotify and press play.");
    return;
  }

  if (playingType !== "track" || item.type && item.type !== "track") {
    handleNoPlayback(
      "Spotify ads and podcasts are not supported; waiting for a track.",
      "unsupported"
    );
    return;
  }

  const playbackItem = makePlaybackItem(item);

  if (
    typeof body.progress_ms !== "number" ||
    !Number.isFinite(body.progress_ms)
  ) {
    spotifyClock = null;
    const message = "Playback position unavailable.";
    publishStatus("position-unavailable", message);
    publishPlayback({
      item: playbackItem,
      currently_playing_type: playingType,
      is_playing: Boolean(body.is_playing),
      progress_ms: null,
      can_render: false,
      status: "position-unavailable",
      message
    });
    return;
  }

  const isPlaying = Boolean(body.is_playing);
  const progressMs = updateSpotifyClock(
    playbackItem.id,
    body.progress_ms,
    isPlaying,
    receivedAt
  );
  const status = isPlaying ? "playing" : "paused";

  publishStatus("connected", "Spotify connected.");
  publishPlayback({
    item: playbackItem,
    currently_playing_type: playingType,
    is_playing: isPlaying,
    progress_ms: progressMs,
    received_at: receivedAt,
    can_render: true,
    status
  });
}

async function pollSpotifyPlayback() {
  if (!spotifyModeActive || pollInFlight) {
    return;
  }

  pollInFlight = true;
  let nextDelay = DEFAULT_POLL_INTERVAL_MS;

  try {
    let token = await getAccessToken();

    if (!token || !spotifyModeActive) {
      return;
    }

    let requestStartedAt = Date.now();
    let response = await fetch(SPOTIFY_API_URL, {
      headers: {
        Authorization: `Bearer ${token}`
      },
      cache: "no-store"
    });

    if (response.status === 401) {
      accessToken = "";
      accessTokenExpiresAt = 0;
      token = await refreshAccessToken();

      if (!token || !spotifyModeActive) {
        return;
      }

      requestStartedAt = Date.now();
      response = await fetch(SPOTIFY_API_URL, {
        headers: {
          Authorization: `Bearer ${token}`
        },
        cache: "no-store"
      });

      if (response.status === 401) {
        expireSpotifyLogin(
          "Spotify login expired or was revoked. Connect Spotify again."
        );
        return;
      }
    }

    if (response.status === 204) {
      handleNoPlayback("Open Spotify and press play.");
      return;
    }

    if (response.status === 429) {
      nextDelay = getRetryDelay(response);
      publishStatus(
        "rate-limited",
        `Spotify rate limit reached. Retrying in ${Math.ceil(nextDelay / 1000)} seconds.`
      );
      return;
    }

    if (response.status === 403) {
      handleNoPlayback(
        "Spotify API access was denied. Development Mode requires the app owner to have Premium and the listener to be one of the authorized users.",
        "forbidden"
      );
      return;
    }

    if (!response.ok) {
      throw new Error(
        `Spotify playback request failed with HTTP ${response.status}.`
      );
    }

    let body;

    try {
      body = await response.json();
    } catch {
      throw new Error("Spotify returned an invalid playback response.");
    }

    const roundTrip = Date.now() - requestStartedAt;
    const receivedAt = requestStartedAt + roundTrip / 2;
    handlePlaybackResponse(body, receivedAt);
  } catch (error) {
    console.error("Spotify polling failed:", error);
    publishStatus("error", `Spotify polling failed: ${error.message}`);
    nextDelay = 5000;
  } finally {
    pollInFlight = false;
    if (spotifyModeActive) {
      scheduleSpotifyPoll(nextDelay);
    }
  }
}

function startSpotifyPolling() {
  if (!spotifyModeActive) {
    return;
  }

  stopSpotifyPolling();
  void pollSpotifyPlayback();
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    hasShadow: false,
    resizable: true,
    webPreferences: {
      preload: path.join(__dirname, "../preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  mainWindow.maximize();
  mainWindow.setIgnoreMouseEvents(true, { forward: true });
  mainWindow.loadFile(path.join(__dirname, "../index.html"))
    .catch(error => {
      console.error("Could not load the application window:", error);
    });

  mainWindow.on("closed", () => {
    mainWindow = null;
    spotifyModeActive = false;
    stopSpotifyPolling();
  });
}

ipcMain.handle("spotify:connect", async event => {
  if (!mainWindow || event.sender !== mainWindow.webContents) {
    throw new Error("Spotify login was requested by an unknown renderer.");
  }

  if (authInProgress) {
    throw new Error("Spotify login is already in progress.");
  }

  authInProgress = true;

  try {
    spotifyModeActive = true;
    publishStatus("connecting", "Opening Spotify login.");
    await authorizeSpotify();
    publishStatus("connected", "Spotify connected.");
    startSpotifyPolling();
    return { connected: true };
  } catch (error) {
    publishStatus("error", `Spotify connection failed: ${error.message}`);
    throw error;
  } finally {
    authInProgress = false;
    if (authSession) {
      authSession.close();
      authSession = null;
    }
  }
});

ipcMain.handle("spotify:disconnect", event => {
  if (!mainWindow || event.sender !== mainWindow.webContents) {
    throw new Error("Spotify disconnect was requested by an unknown renderer.");
  }

  spotifyModeActive = false;
  stopSpotifyPolling();
  accessToken = "";
  accessTokenExpiresAt = 0;
  spotifyClock = null;
  clearRefreshToken();
  publishStatus("disconnected", "Spotify disconnected.");
  handleNoPlayback("Connect Spotify to begin.", "disconnected");

  return { connected: false };
});

ipcMain.handle("spotify:set-active", async (event, active) => {
  if (!mainWindow || event.sender !== mainWindow.webContents) {
    throw new Error("Spotify mode was changed by an unknown renderer.");
  }

  spotifyModeActive = Boolean(active);

  if (!spotifyModeActive) {
    stopSpotifyPolling();
    spotifyClock = null;
    return { active: false };
  }

  try {
    const token = await getAccessToken();

    if (!token) {
      return { active: false, needsAuthentication: true };
    }

    startSpotifyPolling();
    return { active: true };
  } catch (error) {
    publishStatus("error", `Could not start Spotify mode: ${error.message}`);
    throw error;
  }
});

ipcMain.handle("music:set-interactive", (event, interactive) => {
  if (!mainWindow || event.sender !== mainWindow.webContents) {
    throw new Error("Mouse interaction was requested by an unknown renderer.");
  }

  mainWindow.setIgnoreMouseEvents(!Boolean(interactive), {
    forward: true
  });
  return true;
});

app.whenReady().then(() => {
  createWindow();

  const registered = globalShortcut.register(
    "CommandOrControl+Shift+L",
    () => sendToRenderer("music:toggle-tab")
  );

  if (!registered) {
    console.error("Could not register Ctrl+Shift+L for the music tab.");
  }

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
}).catch(error => {
  console.error("Electron failed to initialize:", error);
  app.quit();
});

app.on("will-quit", () => {
  spotifyModeActive = false;
  stopSpotifyPolling();
  authSession?.close();
  globalShortcut.unregisterAll();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});
