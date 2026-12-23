const BRIDGE_ROOT = "http://127.0.0.1:38124";
const EXTENSION_ID = "mjdfomdajanacpmfjbpiipggfaagajgh";
let bridgeAvailable = true;

function getBrowserSource(sender) {
  if (!sender.url) return "";

  try {
    const url = new URL(sender.url);
    if (url.protocol !== "https:") return "";
    if (["www.youtube.com", "music.youtube.com"].includes(url.hostname)) {
      return "youtube";
    }
    return url.hostname === "open.spotify.com" ? "spotify-web" : "";
  } catch {
    return "";
  }
}

chrome.runtime.onMessage.addListener((message, sender) => {
  const source = getBrowserSource(sender);
  const expectedType = source === "youtube"
    ? "youtube-playback"
    : "spotify-web-playback";
  if (!source || message?.type !== expectedType || sender.id !== EXTENSION_ID) return;

  const endpoint = source === "youtube" ? "/playback" : "/spotify-playback";
  fetch(`${BRIDGE_ROOT}${endpoint}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify(message.playback)
  }).then(response => {
    if (!response.ok) {
      throw new Error(`Local bridge returned HTTP ${response.status}.`);
    }
    bridgeAvailable = true;
  }).catch(error => {
    if (bridgeAvailable) {
      console.warn("Could not reach Lyric Constellations:", error.message);
    }
    bridgeAvailable = false;
  });
});
