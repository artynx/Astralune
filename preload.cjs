const { contextBridge, ipcRenderer } = require("electron");

function subscribe(channel, callback) {
  if (typeof callback !== "function") {
    throw new TypeError("An event callback is required.");
  }

  const listener = (_event, data) => callback(data);
  ipcRenderer.on(channel, listener);

  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld("musicBridge", Object.freeze({
  connectSpotify() {
    return ipcRenderer.invoke("spotify:connect");
  },
  disconnectSpotify() {
    return ipcRenderer.invoke("spotify:disconnect");
  },
  setSpotifyActive(active) {
    return ipcRenderer.invoke("spotify:set-active", Boolean(active));
  },
  setInteractive(interactive) {
    return ipcRenderer.invoke("music:set-interactive", Boolean(interactive));
  },
  onPlayback(callback) {
    return subscribe("spotify:playback", callback);
  },
  onSpotifyStatus(callback) {
    return subscribe("spotify:status", callback);
  },
  onToggleTab(callback) {
    return subscribe("music:toggle-tab", callback);
  }
}));

contextBridge.exposeInMainWorld("spotify", Object.freeze({
  onPlaybackUpdate(callback) {
    return subscribe("spotify:playback", callback);
  }
}));
