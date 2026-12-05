(function () {
  "use strict";

  const API_ROOT = "https://lrclib.net/api";
  const CACHE_PREFIX = "lyric-constellations:lyrics:v1:";
  const OFFSET_PREFIX = "lyric-constellations:offset:v1:";
  const CLIENT_HEADER = "LyricConstellations/1.0 (Desktop App)";
  const memoryCache = new Map();

  function cleanTrackName(value) {
    return String(value || "")
      .replace(/\s*[\[(]\s*(?:remaster(?:ed)?(?:\s+\d{4})?|live|radio edit|feat\.?[^)\]]*|featuring[^)\]]*)[^)\]]*[\])]\s*/gi, " ")
      .replace(/\s*[-–—]\s*(?:live|radio edit|remaster(?:ed)?(?:\s+\d{4})?|feat\.?\s+.+|featuring\s+.+)$/i, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function normalize(value) {
    return String(value || "")
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]/gu, "");
  }

  function firstArtist(track) {
    if (Array.isArray(track.artists)) {
      return String(track.artists[0] || "");
    }

    return String(track.artist || "").split(/[,;&]/, 1)[0].trim();
  }

  function normalizedTrack(track) {
    return {
      id: String(track.id || track.cacheId || ""),
      title: cleanTrackName(track.title || track.name),
      artist: cleanTrackName(firstArtist(track)),
      album: String(track.album || ""),
      duration: Math.max(0, Number(track.duration || track.duration_ms / 1000 || 0))
    };
  }

  function toSeconds(minutes, seconds, fraction) {
    const milliseconds = Number(
      String(fraction || "0").padEnd(3, "0").slice(0, 3)
    );

    return Number(minutes) * 60 + Number(seconds) + milliseconds / 1000;
  }

  function parseLRC(source) {
    const lines = [];
    const timestampPattern =
      /^\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]\s*(.*)$/;
    const wordPattern = /<(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?>/g;

    String(source || "").split(/\r?\n/).forEach(rawLine => {
      const match = rawLine.match(timestampPattern);
      if (!match) return;

      const timestamp = toSeconds(match[1], match[2], match[3]);
      const text = match[4].trim();
      const markers = [...text.matchAll(wordPattern)];
      const words = [];

      if (markers.length) {
        const leadingText = text.slice(0, markers[0].index).trim();
        leadingText.split(/\s+/).filter(Boolean).forEach(word => {
          words.push({ text: word, timestamp });
        });

        markers.forEach((marker, index) => {
          const start = marker.index + marker[0].length;
          const end = markers[index + 1]?.index ?? text.length;
          const wordTimestamp = toSeconds(marker[1], marker[2], marker[3]);
          text.slice(start, end).trim().split(/\s+/).filter(Boolean)
            .forEach(word => words.push({ text: word, timestamp: wordTimestamp }));
        });
      } else {
        text.split(/\s+/).filter(Boolean).forEach(word => {
          words.push({ text: word, timestamp: null });
        });
      }

      if (words.length) {
        lines.push({
          timestamp,
          text: words.map(word => word.text).join(" "),
          hasWordTimestamps: markers.length > 0,
          words
        });
      }
    });

    return lines.sort((first, second) => first.timestamp - second.timestamp);
  }

  async function requestJson(url, allowNotFound) {
    const response = await fetch(url, {
      headers: { "X-User-Agent": CLIENT_HEADER },
      cache: "no-store"
    });

    if (allowNotFound && response.status === 404) return null;
    if (!response.ok) {
      throw new Error(`LRCLIB returned HTTP ${response.status}.`);
    }

    try {
      return await response.json();
    } catch {
      throw new Error("LRCLIB returned an invalid response.");
    }
  }

  function editDistance(first, second) {
    if (!first.length) return second.length;
    if (!second.length) return first.length;

    let previous = Array.from({ length: second.length + 1 }, (_, index) => index);
    for (let row = 1; row <= first.length; row++) {
      const current = [row];
      for (let column = 1; column <= second.length; column++) {
        current[column] = Math.min(
          current[column - 1] + 1,
          previous[column] + 1,
          previous[column - 1] + (first[row - 1] === second[column - 1] ? 0 : 1)
        );
      }
      previous = current;
    }
    return previous[second.length];
  }

  function similarity(first, second) {
    if (!first || !second) return 0;
    return 1 - editDistance(first, second) / Math.max(first.length, second.length);
  }

  function rankMatches(results, track) {
    const targetTitle = normalize(track.title);
    const targetArtist = normalize(track.artist);

    return (Array.isArray(results) ? results : [])
      .map(result => {
        const title = normalize(cleanTrackName(result.trackName));
        const artist = normalize(result.artistName);
        const titleScore = similarity(targetTitle, title);
        const artistScore = artist.includes(targetArtist) || targetArtist.includes(artist)
          ? 1
          : similarity(targetArtist, artist);
        const duration = Number(result.duration || 0);
        const durationDifference = track.duration > 0 && duration > 0
          ? Math.abs(duration - track.duration)
          : Infinity;

        return {
          result,
          titleScore,
          artistScore,
          durationDifference,
          synced: Boolean(result.syncedLyrics)
        };
      })
      .filter(match =>
        match.synced &&
        match.titleScore >= 0.72 &&
        match.artistScore >= 0.7 &&
        (match.durationDifference === Infinity || match.durationDifference <= 5)
      )
      .sort((first, second) =>
        Number(second.synced) - Number(first.synced) ||
        first.durationDifference - second.durationDifference ||
        (second.titleScore + second.artistScore) -
          (first.titleScore + first.artistScore)
      )
      .map(match => match.result);
  }

  function getCacheKey(track) {
    return `${CACHE_PREFIX}${track.id || `${normalize(track.title)}:${normalize(track.artist)}`}`;
  }

  function readCache(track) {
    const key = getCacheKey(track);
    if (memoryCache.has(key)) return memoryCache.get(key);

    try {
      const stored = localStorage.getItem(key);
      if (!stored) return null;
      const value = JSON.parse(stored);
      if (value && typeof value === "object") {
        memoryCache.set(key, value);
        return value;
      }
      localStorage.removeItem(key);
    } catch (error) {
      console.warn("Could not read the cached lyrics:", error);
    }
    return null;
  }

  function writeCache(track, value) {
    const key = getCacheKey(track);
    memoryCache.set(key, value);
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (error) {
      console.warn("Could not save the lyrics cache:", error);
    }
  }

  function lyricBundle(data, matches) {
    if (!data || !data.syncedLyrics) {
      return {
        status: data?.plainLyrics ? "unsynced" : "not-found",
        message: data?.plainLyrics
          ? "Synced lyrics not found."
          : "Synced lyrics not found.",
        lines: [],
        matches: matches || [],
        match: data || null,
        hasWordTimestamps: false
      };
    }

    const lines = parseLRC(data.syncedLyrics);
    if (!lines.length) {
      return {
        status: "not-found",
        message: "No usable synced lyric lines were returned.",
        lines: [],
        matches: matches || [],
        match: data,
        hasWordTimestamps: false
      };
    }

    return {
      status: "found",
      message: "",
      lines,
      matches: matches || [],
      match: data,
      hasWordTimestamps: lines.some(line => line.hasWordTimestamps)
    };
  }

  function getEndpoint(track) {
    const query = new URLSearchParams({
      track_name: track.title,
      artist_name: track.artist,
      album_name: track.album,
      duration: String(Math.round(track.duration))
    });
    return `${API_ROOT}/get?${query.toString()}`;
  }

  async function searchMatches(track) {
    const query = encodeURIComponent(`${track.title} ${track.artist}`);
    const results = await requestJson(`${API_ROOT}/search?q=${query}`, false);
    return rankMatches(results, track);
  }

  async function getMatchById(id) {
    return requestJson(`${API_ROOT}/get/${encodeURIComponent(id)}`, false);
  }

  async function fetchLyrics(rawTrack, options) {
    const track = normalizedTrack(rawTrack);
    const settings = options || {};

    if (!settings.matchId && !settings.forceSearch) {
      const cached = readCache(track);
      if (cached) return cached;

      const exact = await requestJson(getEndpoint(track), true);
      if (exact?.syncedLyrics) {
        const bundle = lyricBundle(exact, []);
        writeCache(track, bundle);
        return bundle;
      }
    }

    const matches = await searchMatches(track);
    const selected = settings.matchId
      ? matches.find(match => String(match.id) === String(settings.matchId))
      : matches[0];

    if (!selected) {
      const bundle = lyricBundle(null, matches);
      writeCache(track, bundle);
      return bundle;
    }

    const detail = await getMatchById(selected.id);
    const alternatives = matches.filter(match =>
      String(match.id) !== String(selected.id)
    );
    const bundle = lyricBundle(detail, alternatives);
    writeCache(track, bundle);
    return bundle;
  }

  function getOffset(trackId) {
    if (!trackId) return 0;
    try {
      const value = Number(localStorage.getItem(`${OFFSET_PREFIX}${trackId}`));
      return Number.isFinite(value) ? Math.round(value / 100) * 100 : 0;
    } catch (error) {
      console.warn("Could not read the saved lyric offset:", error);
      return 0;
    }
  }

  function setOffset(trackId, offsetMs) {
    if (!trackId) return 0;
    const normalized = Math.round(Number(offsetMs) / 100) * 100;
    try {
      localStorage.setItem(`${OFFSET_PREFIX}${trackId}`, String(normalized));
    } catch (error) {
      console.warn("Could not save the lyric offset:", error);
    }
    return normalized;
  }

  window.LyricService = Object.freeze({
    cleanTrackName,
    fetchLyrics,
    getOffset,
    normalizeTrack: normalizedTrack,
    parseLRC,
    searchMatches,
    setOffset
  });
})();
