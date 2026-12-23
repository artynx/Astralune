const http = require("http");

const EXTENSION_ORIGIN =
  "chrome-extension://mjdfomdajanacpmfjbpiipggfaagajgh";
const MAX_BODY_SIZE = 8192;

function respond(response, status, body = "") {
  response.writeHead(status, {
    "Content-Type": "text/plain; charset=utf-8",
    "Cache-Control": "no-store"
  });
  response.end(body);
}

function validPlayback(payload) {
  return payload &&
    typeof payload === "object" &&
    typeof payload.videoId === "string" &&
    /^[\w-]{1,128}$/.test(payload.videoId) &&
    typeof payload.title === "string" &&
    payload.title.trim().length > 0 &&
    payload.title.length <= 500 &&
    typeof payload.artist === "string" &&
    payload.artist.length <= 300 &&
    Number.isFinite(payload.currentTime) &&
    payload.currentTime >= 0 &&
    Number.isFinite(payload.duration) &&
    payload.duration >= 0 &&
    typeof payload.isPlaying === "boolean";
}

function createYouTubeBridge(onPlayback) {
  if (typeof onPlayback !== "function") {
    throw new TypeError("A YouTube playback handler is required.");
  }

  return http.createServer((request, response) => {
    if (request.headers.origin !== EXTENSION_ORIGIN) {
      respond(response, 403);
      return;
    }

    response.setHeader("Access-Control-Allow-Origin", EXTENSION_ORIGIN);
    response.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    response.setHeader("Vary", "Origin");

    if (request.method === "OPTIONS") {
      respond(response, 204);
      return;
    }

    const source = request.url === "/playback"
      ? "youtube"
      : request.url === "/spotify-playback"
        ? "spotify-web"
        : "";
    if (request.method !== "POST" || !source) {
      respond(response, 404);
      return;
    }

    const chunks = [];
    let bodySize = 0;
    let tooLarge = false;

    request.on("data", chunk => {
      bodySize += chunk.length;
      if (bodySize > MAX_BODY_SIZE) {
        tooLarge = true;
        respond(response, 413, "Request body is too large.");
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });

    request.on("end", () => {
      if (tooLarge) return;

      let payload;
      try {
        payload = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch {
        respond(response, 400, "Invalid JSON.");
        return;
      }

      if (payload?.state === "unavailable") {
        onPlayback(null, source);
        respond(response, 204);
        return;
      }

      if (!validPlayback(payload)) {
        respond(response, 400, "Invalid playback data.");
        return;
      }

      onPlayback(payload, source);
      respond(response, 204);
    });
  });
}

module.exports = { createYouTubeBridge };
