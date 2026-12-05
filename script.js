
/* =========================================
   LYRIC CONSTELLATIONS
   Spotify track detection + LRCLIB lyrics
========================================= */

const constellation = document.getElementById("constellation");
const statusText = document.getElementById("status");

const albumArt = document.getElementById("album-art");
const trackTitle = document.getElementById("track-title");
const trackArtist = document.getElementById("track-artist");

const playbackIndicator = document.getElementById("playback-indicator");
const playbackLabel = document.getElementById("playback-label");
const audioFileInput = document.getElementById("audio-file");
const localTrackTitle = document.getElementById("local-track-title");
const localTrackArtist = document.getElementById("local-track-artist");
const loadLyricsButton = document.getElementById("load-lyrics");
const audioPlayer = document.getElementById("audio-player");

let currentTrackUri = "";
let currentLyrics = [];
let currentTimeline = [];
let currentSegmentIndex = -1;
let currentPlaybackStatus = "stopped";
let isLocalTrack = false;
let currentAudioUrl = "";
let trackDuration = 0;
let hasStartedPlayback = false;
let renderFrame = null;
let spotifyPosition = 0;
let spotifyPositionUpdatedAt = 0;
let currentLayer = null;
let previousLayer = null;
let trackChangeLayers = [];
let trackChangeStartPosition = 0;
let settledSeekSegment = -1;
let settledSeekThrough = -Infinity;

const MAX_WORDS_PER_CONSTELLATION = 8;
const BLOOM_DURATION = 1;
const BLOOM_PEAK_DURATION = 0.35;
const LINE_DRAW_DURATION = 0.33;
const LABEL_HOLD_DURATION = 0.45;
const TRANSITION_DURATION = 1;
const STAR_TINTS = [
  "198, 180, 255",
  "174, 193, 255",
  "238, 182, 255",
  "190, 165, 250",
  "186, 206, 255"
];

const CLIENT_HEADER = "LyricConstellations/1.0 (Desktop App)";

/* =========================================
   INITIALIZE
========================================= */

console.log("Lyric Constellations initialized.");

setStatus("");

/* =========================================
   STATUS
========================================= */

function setStatus(message) {
  if (statusText) {
    statusText.textContent = message;
  }
}

/* =========================================
   SPOTIFY METADATA EXTRACTION
========================================= */

function getTrackMetadata(item) {
  const decorations = item?.decorations || {};

  const title =
    decorations?.identity?.name || "";

  const creators = Array.isArray(decorations?.creators)
    ? decorations.creators
    : [];

  const artists = creators
    .map(creator =>
      creator?.entity?.decorations?.identity?.name ||
      creator?.entity?.name ||
      ""
    )
    .filter(Boolean);

  const artist = artists.join(", ");

  const album =
    decorations?.parent?.entity?.decorations?.identity?.name ||
    "";

  const durationMs =
    Number(item?.playback?.duration_ms || 0);

  const covers =
    decorations?.visual_identity?.cover || [];

  const artwork =
    covers.find(image => image.size === "large")?.url ||
    covers.find(image => image.size === "default")?.url ||
    covers[0]?.url ||
    "";

  return {
    title,
    artist,
    album,
    duration: durationMs / 1000,
    uri: item?.uri || "",
    artwork
  };
}

/* =========================================
   LRCLIB REQUEST
========================================= */

async function lrclibRequest(url) {
  const response = await fetch(url, {
    headers: {
      "X-User-Agent": CLIENT_HEADER
    }
  });

  if (!response.ok) {
    throw new Error(
      `LRCLIB returned HTTP ${response.status}`
    );
  }

  return response.json();
}

/* =========================================
   FIND BEST LYRIC RESULT
========================================= */

function chooseBestResult(results, track) {
  if (!Array.isArray(results)) {
    return null;
  }

  const normalize = value =>
    String(value || "")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]/gu, "");

  const targetTitle = normalize(track.title);

  const targetArtists = track.artist
    .split(",")
    .map(normalize)
    .filter(Boolean);

  const candidates = results.filter(result => {
    const titleMatches =
      normalize(result.trackName) === targetTitle;

    const resultArtist = normalize(result.artistName);

    const artistMatches =
      targetArtists.some(artist =>
        resultArtist.includes(artist) ||
        artist.includes(resultArtist)
      );

    return titleMatches && artistMatches;
  });

  candidates.sort((a, b) => {
    const durationA = Math.abs(
      Number(a.duration || 0) - track.duration
    );

    const durationB = Math.abs(
      Number(b.duration || 0) - track.duration
    );

    return durationA - durationB;
  });

  return candidates[0] || null;
}

/* =========================================
   FETCH LYRICS
========================================= */

async function fetchLyrics(track) {
  const query = encodeURIComponent(
    `${track.title} ${track.artist}`
  );

  const searchUrl =
    `https://lrclib.net/api/search?q=${query}`;

  const results = await lrclibRequest(searchUrl);

  const bestMatch = chooseBestResult(results, track);

  if (!bestMatch) {
    throw new Error("No matching lyrics found.");
  }

  const lyrics = await lrclibRequest(
    `https://lrclib.net/api/get/${bestMatch.id}`
  );

  if (!lyrics.syncedLyrics) {
    throw new Error(
      "This track does not have synced lyrics."
    );
  }

  return parseLRC(lyrics.syncedLyrics);
}

/* =========================================
   PARSE LRC TIMESTAMPS
========================================= */

function parseLRC(lrc) {
  const lines = lrc.split(/\r?\n/);
  const parsed = [];

  const pattern =
    /^\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]\s*(.*)$/;
  const wordTimestampPattern =
    /<(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?>/g;

  function toSeconds(minutes, seconds, fraction) {
    const milliseconds = Number(
      String(fraction || "0").padEnd(3, "0").slice(0, 3)
    );

    return Number(minutes) * 60 +
      Number(seconds) +
      milliseconds / 1000;
  }

  for (const line of lines) {
    const match = line.match(pattern);

    if (!match) continue;

    const timestamp = toSeconds(match[1], match[2], match[3]);
    const rawText = match[4].trim();
    const markers = [...rawText.matchAll(wordTimestampPattern)];
    const words = [];

    if (markers.length) {
      const leadingText = rawText.slice(0, markers[0].index).trim();
      leadingText.split(/\s+/).filter(Boolean).forEach(text => {
        words.push({ text, timestamp });
      });

      markers.forEach((marker, index) => {
        const start = marker.index + marker[0].length;
        const end = markers[index + 1]?.index ?? rawText.length;
        const wordTimestamp = toSeconds(
          marker[1],
          marker[2],
          marker[3]
        );

        rawText.slice(start, end).trim().split(/\s+/)
          .filter(Boolean)
          .forEach(text => words.push({
            text,
            timestamp: wordTimestamp
          }));
      });
    } else {
      splitLineIntoWords(rawText).forEach(text => {
        words.push({ text, timestamp: null });
      });
    }

    if (!words.length) continue;

    parsed.push({
      timestamp,
      text: words.map(word => word.text).join(" "),
      words
    });
  }

  return parsed.sort(
    (a, b) => a.timestamp - b.timestamp
  );
}

/* =========================================
   SPLIT LYRIC LINE INTO WORDS
========================================= */

function splitLineIntoWords(text) {
  return text
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

/* =========================================
   CLEAR CURRENT VISUALS
========================================= */

function clearVisuals() {
  constellation.innerHTML = "";
  currentSegmentIndex = -1;
  currentLayer = null;
  previousLayer = null;
  trackChangeLayers = [];
  settledSeekSegment = -1;
  settledSeekThrough = -Infinity;
}

/* =========================================
   CREATE SVG LAYER
========================================= */

function createSvgLayer(parent) {
  const svg = document.createElementNS(
    "http://www.w3.org/2000/svg",
    "svg"
  );

  svg.setAttribute("class", "constellation-svg");

  svg.setAttribute(
    "viewBox",
    `0 0 ${window.innerWidth} ${window.innerHeight}`
  );

  svg.setAttribute("preserveAspectRatio", "none");

  parent.appendChild(svg);

  return svg;
}

/* =========================================
   NON-CROSSING CONSTELLATION PATH
========================================= */

function segmentsIntersect(firstStart, firstEnd, secondStart, secondEnd) {
  const orientation = (a, b, c) =>
    (b.x - a.x) * (c.y - a.y) -
    (b.y - a.y) * (c.x - a.x);
  const onSegment = (a, b, point) =>
    point.x >= Math.min(a.x, b.x) - 0.001 &&
    point.x <= Math.max(a.x, b.x) + 0.001 &&
    point.y >= Math.min(a.y, b.y) - 0.001 &&
    point.y <= Math.max(a.y, b.y) + 0.001;

  const first = orientation(firstStart, firstEnd, secondStart);
  const second = orientation(firstStart, firstEnd, secondEnd);
  const third = orientation(secondStart, secondEnd, firstStart);
  const fourth = orientation(secondStart, secondEnd, firstEnd);

  if (
    ((first > 0 && second < 0) || (first < 0 && second > 0)) &&
    ((third > 0 && fourth < 0) || (third < 0 && fourth > 0))
  ) {
    return true;
  }

  return (
    (Math.abs(first) < 0.001 && onSegment(firstStart, firstEnd, secondStart)) ||
    (Math.abs(second) < 0.001 && onSegment(firstStart, firstEnd, secondEnd)) ||
    (Math.abs(third) < 0.001 && onSegment(secondStart, secondEnd, firstStart)) ||
    (Math.abs(fourth) < 0.001 && onSegment(secondStart, secondEnd, firstEnd))
  );
}

function generateStarPositions(count) {
  if (count === 0) {
    return [];
  }

  const width = window.innerWidth;
  const height = window.innerHeight;
  const marginX = Math.min(width * 0.16, Math.max(48, width * 0.1));
  const marginY = Math.min(height * 0.16, Math.max(48, height * 0.1));
  const usableWidth = Math.max(1, width - marginX * 2);
  const usableHeight = Math.max(1, height - marginY * 2);
  const step = Math.min(180, Math.max(90, Math.min(width, height) * 0.22));
  const minimumSpacing = step * 0.68;
  let bestPath = null;
  let bestCoverage = -1;

  for (let trial = 0; trial < 24; trial++) {
    const positions = [{
      x: marginX + Math.random() * usableWidth,
      y: marginY + Math.random() * usableHeight
    }];
    let failed = false;

    while (positions.length < count) {
      const previous = positions[positions.length - 1];
      const beforePrevious = positions[positions.length - 2];
      let bestCandidate = null;
      let bestScore = Infinity;

      for (let attempt = 0; attempt < 120; attempt++) {
        const angle = Math.random() * Math.PI * 2;
        const distance = step * (0.82 + Math.random() * 0.36);
        const candidate = {
          x: previous.x + Math.cos(angle) * distance,
          y: previous.y + Math.sin(angle) * distance
        };

        if (
          candidate.x < marginX ||
          candidate.x > width - marginX ||
          candidate.y < marginY ||
          candidate.y > height - marginY
        ) {
          continue;
        }

        if (beforePrevious) {
          const previousDirection = {
            x: previous.x - beforePrevious.x,
            y: previous.y - beforePrevious.y
          };
          const previousLength = Math.hypot(
            previousDirection.x,
            previousDirection.y
          );
          const directionDot = (
            (candidate.x - previous.x) * previousDirection.x +
            (candidate.y - previous.y) * previousDirection.y
          ) / (distance * previousLength);

          if (directionDot < -0.25) {
            continue;
          }
        }

        let invalid = positions
          .slice(0, -1)
          .some(position =>
            Math.hypot(candidate.x - position.x, candidate.y - position.y) <
              minimumSpacing
          );

        for (let edge = 0; !invalid && edge < positions.length - 2; edge++) {
          invalid = segmentsIntersect(
            previous,
            candidate,
            positions[edge],
            positions[edge + 1]
          );
        }

        if (invalid) {
          continue;
        }

        const minX = Math.min(
          ...positions.map(position => position.x),
          candidate.x
        );
        const maxX = Math.max(
          ...positions.map(position => position.x),
          candidate.x
        );
        const minY = Math.min(
          ...positions.map(position => position.y),
          candidate.y
        );
        const maxY = Math.max(
          ...positions.map(position => position.y),
          candidate.y
        );
        const spreadX = (maxX - minX) / usableWidth;
        const spreadY = (maxY - minY) / usableHeight;
        const score =
          -(spreadX * spreadY) +
          Math.abs(spreadX - spreadY) * 0.08 +
          Math.random() * 0.025;

        if (score < bestScore) {
          bestScore = score;
          bestCandidate = candidate;
        }
      }

      if (!bestCandidate) {
        failed = true;
        break;
      }

      positions.push(bestCandidate);
    }

    if (!failed) {
      const spanX = Math.max(...positions.map(position => position.x)) -
        Math.min(...positions.map(position => position.x));
      const spanY = Math.max(...positions.map(position => position.y)) -
        Math.min(...positions.map(position => position.y));
      const coverage = spanX * spanY;

      if (coverage > bestCoverage) {
        bestPath = positions;
        bestCoverage = coverage;
      }
    }
  }

  if (bestPath) {
    return bestPath;
  }

  const columns = Math.ceil(count / 2);
  const rows = Math.ceil(count / columns);
  const fallbackStepX = Math.min(
    step * 1.1,
    usableWidth / Math.max(1, columns - 1)
  );
  const fallbackStepY = Math.min(
    step * 1.1,
    usableHeight / Math.max(1, rows - 1)
  );
  const startX = (width - fallbackStepX * (columns - 1)) / 2;
  const startY = (height - fallbackStepY * (rows - 1)) / 2;

  return Array.from({ length: count }, (_, index) => {
    const row = Math.floor(index / columns);
    const column = index % columns;

    return {
      x: startX + (row % 2 ? columns - 1 - column : column) * fallbackStepX,
      y: startY + row * fallbackStepY
    };
  });
}

/* =========================================
   CREATE STAR AND WORD
========================================= */

function createStar(position, word, index, parent, segment) {
  const container = document.createElement("div");

  container.className = "star-container";
  container.style.visibility = "hidden";

  container.style.left = `${position.x}px`;
  container.style.top = `${position.y}px`;

  const star = document.createElement("div");

  star.className = "star";

  const tintIndex = (segment.lineIndex * 3 + index) % STAR_TINTS.length;
  const tint = STAR_TINTS[tintIndex];
  const baseSize = Math.min(
    7.5,
    5 + Math.min(word.duration || 0.4, 1.2) * 0.7 +
      (index === 0 ? 0.55 : 0)
  );
  star.style.setProperty("--star-size", `${baseSize}px`);
  star.style.setProperty("--star-rgb", tint);
  star.style.setProperty("--spike-length", `${baseSize * 4}px`);
  star.style.setProperty("--spike-opacity", 0.18 + (tintIndex % 3) * 0.04);

  const halo = document.createElement("span");
  halo.className = "star-halo";

  const innerGlow = document.createElement("span");
  innerGlow.className = "star-inner-glow";

  const spikes = document.createElement("span");
  spikes.className = "star-spikes";

  const core = document.createElement("span");
  core.className = "star-core";

  star.append(halo, innerGlow, spikes, core);

  const label = document.createElement("span");

  label.className = "lyric-word";

  label.textContent = word.text;

  container.appendChild(star);
  container.appendChild(label);

  parent.appendChild(container);

  return {
    x: position.x,
    y: position.y,
    container,
    star,
    label,
    twinkleSpeed: 0.95 +
      ((segment.lineIndex * 3 + index) % 7) * 0.14,
    twinklePhase:
      index * 2.399 + segment.lineIndex * 1.237 + segment.start * 0.73
  };
}

function segmentIntersectsRect(first, second, rect) {
  const deltaX = second.x - first.x;
  const deltaY = second.y - first.y;
  let minimum = 0;
  let maximum = 1;
  const p = [-deltaX, deltaX, -deltaY, deltaY];
  const q = [
    first.x - rect.left,
    rect.right - first.x,
    first.y - rect.top,
    rect.bottom - first.y
  ];

  for (let index = 0; index < p.length; index++) {
    if (p[index] === 0) {
      if (q[index] < 0) return false;
      continue;
    }

    const ratio = q[index] / p[index];

    if (p[index] < 0) {
      if (ratio > maximum) return false;
      minimum = Math.max(minimum, ratio);
    } else {
      if (ratio < minimum) return false;
      maximum = Math.min(maximum, ratio);
    }
  }

  return true;
}

function positionWordLabels(stars, segment) {
  const occupied = [];
  const edges = stars.slice(1).map((star, index) => ({
    first: stars[index],
    second: star
  }));
  const placementOrder = stars.map((star, index) => ({
    star,
    index,
    width: Math.min(
      window.innerWidth * 0.65,
      Math.max(36, segment.words[index].text.length * 14 + 16)
    )
  })).sort((first, second) => second.width - first.width);

  placementOrder.forEach(({ star, index, width }) => {
    const previous = stars[index - 1];
    const next = stars[index + 1];
    const tangent = previous && next
      ? {
        x: next.x - previous.x,
        y: next.y - previous.y
      }
      : next
        ? { x: next.x - star.x, y: next.y - star.y }
        : previous
          ? { x: star.x - previous.x, y: star.y - previous.y }
          : { x: 1, y: 0 };
    const tangentLength = Math.hypot(tangent.x, tangent.y) || 1;
    tangent.x /= tangentLength;
    tangent.y /= tangentLength;

    const word = segment.words[index].text;
    const height = 44;
    const baseAngle = Math.atan2(-tangent.x, tangent.y);
    let best = null;

    for (let candidate = 0; candidate < 8; candidate++) {
      const angle = baseAngle + candidate * Math.PI / 4;
      const direction = {
        x: Math.cos(angle),
        y: Math.sin(angle)
      };
      const baseOffset = Math.abs(direction.x) * width / 2 +
        Math.abs(direction.y) * height / 2 + 14;

      for (const extraOffset of [0, 24, 48, 72, 96]) {
        const offset = baseOffset + extraOffset;
        const centerX = star.x + direction.x * offset;
        const centerY = star.y + direction.y * offset;
        const box = {
          left: centerX - width / 2,
          right: centerX + width / 2,
          top: centerY - height / 2,
          bottom: centerY + height / 2
        };
        let score =
          Math.abs(direction.x * tangent.x + direction.y * tangent.y) * 24;

        score += Math.max(0, 12 - box.left) * 24;
        score += Math.max(0, box.right - window.innerWidth + 12) * 24;
        score += Math.max(0, 12 - box.top) * 24;
        score += Math.max(0, box.bottom - window.innerHeight + 12) * 24;

        occupied.forEach(other => {
          const overlapX = Math.max(
            0,
            Math.min(box.right, other.right) - Math.max(box.left, other.left)
          );
          const overlapY = Math.max(
            0,
            Math.min(box.bottom, other.bottom) - Math.max(box.top, other.top)
          );

          score += overlapX * overlapY * 100;
        });

        const paddedBox = {
          left: box.left - 4,
          right: box.right + 4,
          top: box.top - 4,
          bottom: box.bottom + 4
        };

        edges.forEach(edge => {
          if (segmentIntersectsRect(edge.first, edge.second, paddedBox)) {
            score += 100000;
          }
        });

        if (!best || score < best.score) {
          best = { score, centerX, centerY, box };
        }
      }
    }

    star.label.style.setProperty(
      "--label-x",
      `${best.centerX - star.x}px`
    );
    star.label.style.setProperty(
      "--label-y",
      `${best.centerY - star.y}px`
    );
    occupied.push(best.box);
  });
}

/* =========================================
   CONNECT TWO STARS
========================================= */

function connectStars(svg, first, second, index) {
  const line = document.createElementNS(
    "http://www.w3.org/2000/svg",
    "line"
  );

  line.setAttribute("x1", first.x);
  line.setAttribute("y1", first.y);

  line.setAttribute("x2", second.x);
  line.setAttribute("y2", second.y);

  line.setAttribute("class", "constellation-line");
  line.style.visibility = "hidden";
  line.style.strokeDasharray = `${Math.hypot(
    second.x - first.x,
    second.y - first.y
  )}`;

  svg.appendChild(line);

  return line;
}

/* =========================================
   BUILD PLAYBACK TIMELINE
========================================= */

function buildTimeline(lyrics, duration) {
  const segments = [];

  lyrics.forEach((line, lineIndex) => {
    const words = line.words || splitLineIntoWords(line.text)
      .map(text => ({ text, timestamp: null }));

    const nextLine = lyrics[lineIndex + 1];
    const fallbackEnd = line.timestamp +
      Math.max(3, words.length * 0.4);
    const end = nextLine?.timestamp > line.timestamp
      ? nextLine.timestamp
      : duration > line.timestamp
        ? duration
        : fallbackEnd;
    const interval = Math.max(0, end - line.timestamp) /
      Math.max(1, words.length);

    let previousTimestamp = line.timestamp;
    const timedWords = words.map((word, index) => {
      const timestamp = word.timestamp === null
        ? line.timestamp + interval * index
        : Math.max(line.timestamp, word.timestamp);
      previousTimestamp = Math.max(previousTimestamp, timestamp);

      return {
        text: word.text,
        timestamp: previousTimestamp
      };
    });

    timedWords.forEach((word, index) => {
      const nextWord = timedWords[index + 1];
      word.duration = Math.max(
        0.15,
        nextWord
          ? nextWord.timestamp - word.timestamp
          : end - word.timestamp
      );
    });

    for (
      let start = 0;
      start < timedWords.length;
      start += MAX_WORDS_PER_CONSTELLATION
    ) {
      const chunk = timedWords.slice(
        start,
        start + MAX_WORDS_PER_CONSTELLATION
      );

      segments.push({
        lineIndex,
        start: start === 0 ? line.timestamp : chunk[0].timestamp,
        words: chunk
      });
    }
  });

  return segments;
}

/* =========================================
   CREATE CONSTELLATION FRAME
========================================= */

function createConstellationFrame(segment) {
  const frame = document.createElement("div");
  frame.className = "constellation-layer";
  constellation.appendChild(frame);

  if (!segment.positions) {
    segment.positions = generateStarPositions(segment.words.length);
  }

  const svg = createSvgLayer(frame);
  const stars = segment.words.map((word, index) =>
    createStar(
      segment.positions[index],
      word,
      index,
      frame,
      segment
    )
  );
  positionWordLabels(stars, segment);
  const lines = [];

  for (let index = 1; index < stars.length; index++) {
    lines.push(connectStars(svg, stars[index - 1], stars[index]));
  }

  return {
    element: frame,
    segment,
    stars,
    lines
  };
}

function updateConstellationFrame(
  frame,
  position,
  settled = false,
  settledThrough = -Infinity
) {
  frame.stars.forEach((star, index) => {
    const word = frame.segment.words[index];

    if (position < word.timestamp) {
      star.container.style.visibility = "hidden";
      return;
    }

    const age = settled || word.timestamp <= settledThrough
      ? BLOOM_DURATION
      : position - word.timestamp;

    star.container.style.visibility = "visible";

    const twinkle = (
      Math.sin(position * star.twinkleSpeed + star.twinklePhase) + 1
    ) / 2;
    let starScale;
    let haloSpread;
    let haloOpacity;
    let glow;

    if (age < BLOOM_PEAK_DURATION) {
      const progress = age / BLOOM_PEAK_DURATION;
      const ease = 1 - Math.pow(1 - progress, 3);
      starScale = 0.08 + ease * 1.47;
      haloSpread = 0.25 + ease * 1.1;
      haloOpacity = 0.08 + ease * 0.62;
      glow = 3.2 - ease * 0.35;
    } else if (age < BLOOM_DURATION) {
      const progress =
        (age - BLOOM_PEAK_DURATION) /
        (BLOOM_DURATION - BLOOM_PEAK_DURATION);
      const ease = progress * progress * (3 - 2 * progress);
      starScale = 1.55 - ease * 0.55;
      haloSpread = 1.35 - ease * 0.5;
      haloOpacity = 0.7 - ease * 0.42;
      glow = 2.85 - ease * 1.55;
    } else {
      starScale = 0.96 + twinkle * 0.1;
      haloSpread = 0.85 + twinkle * 0.12;
      haloOpacity = 0.24 + twinkle * 0.09;
      glow = 1.05 + twinkle * 0.2;
    }

    star.star.style.setProperty("--star-scale", starScale);
    star.star.style.setProperty(
      "--star-opacity",
      age < BLOOM_DURATION ? 1 : 0.76 + twinkle * 0.24
    );
    star.star.style.setProperty("--star-glow", glow);
    star.star.style.setProperty("--halo-scale", haloSpread);
    star.star.style.setProperty("--halo-opacity", haloOpacity);
    star.star.style.setProperty(
      "--inner-glow-scale",
      age < BLOOM_PEAK_DURATION
        ? 0.35 + (starScale / 1.55) * 1.65
        : age < BLOOM_DURATION
          ? 2 - ((age - BLOOM_PEAK_DURATION) /
            (BLOOM_DURATION - BLOOM_PEAK_DURATION))
          : 0.95 + twinkle * 0.08
    );
    star.star.style.setProperty(
      "--inner-glow-opacity",
      age < BLOOM_PEAK_DURATION
        ? 0.25 + (starScale / 1.55) * 0.75
        : age < BLOOM_DURATION
          ? 1 - ((age - BLOOM_PEAK_DURATION) /
            (BLOOM_DURATION - BLOOM_PEAK_DURATION)) * 0.76
          : 0.24 + twinkle * 0.09
    );
    star.star.style.setProperty(
      "--spike-opacity",
      age < BLOOM_DURATION ? 0.42 : 0.16 + twinkle * 0.1
    );

    let labelScale;
    let labelOpacity;
    let labelBlur;

    if (age < 0.25) {
      const progress = age / 0.25;
      labelScale = 1.5;
      labelOpacity = progress;
      labelBlur = (1 - progress) * 2;
    } else if (age < LABEL_HOLD_DURATION) {
      labelScale = 1.5;
      labelOpacity = 1;
      labelBlur = 0;
    } else if (age < BLOOM_DURATION) {
      const progress =
        (age - LABEL_HOLD_DURATION) /
        (BLOOM_DURATION - LABEL_HOLD_DURATION);
      const ease = progress * progress * (3 - 2 * progress);
      labelScale = 1.5 - ease * 0.7;
      labelOpacity = 1 - ease * 0.24;
      labelBlur = 0;
    } else {
      labelScale = 0.8;
      labelOpacity = 0.76;
      labelBlur = 0;
    }

    star.label.style.setProperty("--label-scale", labelScale);
    star.label.style.setProperty("--label-opacity", labelOpacity);
    star.label.style.setProperty("--label-blur", `${labelBlur}px`);
  });

  frame.lines.forEach((line, index) => {
    const wordIndex = index + 1;
    const wordStart = frame.segment.words[wordIndex].timestamp;
    const age = settled || wordStart <= settledThrough
      ? BLOOM_DURATION
      : position - wordStart;
    const progress = Math.max(
      0,
      Math.min(1, age / LINE_DRAW_DURATION)
    );
    const length = Number(line.style.strokeDasharray);

    line.style.visibility = position >= wordStart ? "visible" : "hidden";
    line.style.strokeDashoffset = `${length * (1 - progress)}`;

    if (age < LINE_DRAW_DURATION) {
      line.style.opacity = `${0.65 + progress * 0.35}`;
      line.style.strokeWidth = `${1.2 + progress * 0.6}`;
    } else {
      const soften = Math.min(
        1,
        (age - LINE_DRAW_DURATION) /
          (BLOOM_DURATION - LINE_DRAW_DURATION)
      );
      line.style.opacity = `${1 - soften * 0.5}`;
      line.style.strokeWidth = `${1.8 - soften}`;
    }
  });
}

function updateTrackChangeLayers(position) {
  const fade = Math.max(
    0,
    1 - (position - trackChangeStartPosition) / TRANSITION_DURATION
  );

  trackChangeLayers.forEach(layer => {
    layer.style.opacity = fade;

    if (fade === 0) {
      layer.remove();
    }
  });

  if (fade === 0) {
    trackChangeLayers = [];
  }
}

function renderConstellation(position, settlePast = false) {
  if (!hasStartedPlayback) {
    clearVisuals();
    return;
  }

  updateTrackChangeLayers(position);

  if (!currentTimeline.length) {
    return;
  }

  let segmentIndex = -1;

  for (let index = 0; index < currentTimeline.length; index++) {
    if (currentTimeline[index].start > position) {
      break;
    }

    segmentIndex = index;
  }

  if (segmentIndex < 0) {
    currentLayer?.element.remove();
    previousLayer?.element.remove();
    currentLayer = null;
    previousLayer = null;
    currentSegmentIndex = -1;
    settledSeekSegment = -1;
    settledSeekThrough = -Infinity;
    return;
  }

  if (settlePast) {
    settledSeekSegment = segmentIndex;
    settledSeekThrough = position;
  }

  const settleThrough = settledSeekSegment === segmentIndex
    ? settledSeekThrough
    : -Infinity;

  if (segmentIndex !== currentSegmentIndex) {
    currentLayer?.element.remove();
    previousLayer?.element.remove();
    currentSegmentIndex = segmentIndex;
    previousLayer = segmentIndex > 0
      ? createConstellationFrame(currentTimeline[segmentIndex - 1])
      : null;
    currentLayer = createConstellationFrame(currentTimeline[segmentIndex]);
  }

  const segment = currentTimeline[segmentIndex];

  if (previousLayer) {
    const fade = Math.max(
      0,
      1 - (position - segment.start) / TRANSITION_DURATION
    );
    previousLayer.element.style.opacity = fade;
    updateConstellationFrame(previousLayer, position, true);
  }

  currentLayer.element.style.opacity = 1;
  updateConstellationFrame(currentLayer, position, false, settleThrough);
}

/* =========================================
   LOAD TRACK LYRICS
========================================= */

async function loadTrackLyrics(track, local = false) {
  if (local) {
    clearVisuals();
  }

  currentLyrics = [];
  currentTimeline = [];
  isLocalTrack = local;
  trackDuration = track.duration || 0;

  setStatus("Finding lyrics...");
  loadLyricsButton.disabled = true;

  try {
    const lyrics = await fetchLyrics(track);

    if (track.uri !== currentTrackUri) {
      return;
    }

    currentLyrics = lyrics;

    if (!currentLyrics.length) {
      throw new Error("No lyric lines available.");
    }

    currentTimeline = buildTimeline(currentLyrics, trackDuration);
    setStatus(hasStartedPlayback ? "" : "Lyrics ready. Press play.");
    renderConstellation(getPlaybackPosition());
    startRenderLoop();

  } catch (error) {
    console.error("Lyrics error:", error);

    setStatus(error.message);
  } finally {
    loadLyricsButton.disabled = false;
  }
}

/* =========================================
   UPDATE MUSIC PLAYER
========================================= */

function updateSpotifyPlayer(track) {
  trackTitle.textContent =
    track.title || "Unknown track";

  trackArtist.textContent =
    track.artist || "Unknown artist";

  if (track.artwork) {
    albumArt.src = track.artwork;
    albumArt.hidden = false;
  } else {
    albumArt.removeAttribute("src");
    albumArt.hidden = true;
  }
}

function updatePlaybackState(label, color) {
  playbackLabel.textContent = label;
  playbackIndicator.style.background = color;
}

function playbackIsPlaying() {
  return isLocalTrack
    ? !audioPlayer.paused && !audioPlayer.ended
    : currentPlaybackStatus === "playing";
}

function getPlaybackPosition() {
  if (isLocalTrack) {
    return Number.isFinite(audioPlayer.currentTime)
      ? audioPlayer.currentTime
      : 0;
  }

  const elapsed = currentPlaybackStatus === "playing"
    ? (performance.now() - spotifyPositionUpdatedAt) / 1000
    : 0;

  return Math.max(0, spotifyPosition + elapsed);
}

function startRenderLoop() {
  if (
    renderFrame !== null ||
    !hasStartedPlayback ||
    !playbackIsPlaying() ||
    (!currentTimeline.length && !trackChangeLayers.length)
  ) {
    return;
  }

  const render = () => {
    renderFrame = null;
    renderConstellation(getPlaybackPosition());

    if (
      hasStartedPlayback &&
      playbackIsPlaying() &&
      (currentTimeline.length || trackChangeLayers.length)
    ) {
      renderFrame = requestAnimationFrame(render);
    }
  };

  renderFrame = requestAnimationFrame(render);
}

function stopRenderLoop() {
  if (renderFrame !== null) {
    cancelAnimationFrame(renderFrame);
    renderFrame = null;
  }

  if (hasStartedPlayback) {
    renderConstellation(getPlaybackPosition());
  } else {
    clearVisuals();
  }
}

function getPlaybackPositionFromData(data) {
  const candidates = [
    [data?.position_ms, true],
    [data?.progress_ms, true],
    [data?.playback?.position_ms, true],
    [data?.item?.playback?.position_ms, true],
    [data?.position, false],
    [data?.progress, false],
    [data?.playback?.position, false],
    [data?.item?.playback?.position, false]
  ];

  for (const [candidate, milliseconds] of candidates) {
    const value = typeof candidate === "object" && candidate !== null
      ? candidate.total_ms ?? candidate.milliseconds ?? candidate.seconds
      : candidate;
    const position = Number(value);

    if (Number.isFinite(position) && position >= 0) {
      return milliseconds
        ? position / 1000
        : position;
    }
  }

  return null;
}

function loadSelectedAudio() {
  const file = audioFileInput.files?.[0];

  if (!file) {
    setStatus("Choose an audio file first.");
    return;
  }

  currentTrackUri = "";
  currentLyrics = [];
  currentTimeline = [];
  trackDuration = 0;
  hasStartedPlayback = false;
  currentPlaybackStatus = "stopped";
  isLocalTrack = true;
  clearVisuals();

  if (currentAudioUrl) {
    URL.revokeObjectURL(currentAudioUrl);
  }

  currentAudioUrl = URL.createObjectURL(file);
  audioPlayer.src = currentAudioUrl;
  audioPlayer.load();

  const title = file.name.replace(/\.[^.]+$/, "");
  localTrackTitle.value = title;
  trackTitle.textContent = title;
  trackArtist.textContent = localTrackArtist.value.trim() || "Unknown artist";
  updatePlaybackState("Ready", "rgba(255, 255, 255, 0.45)");
  setStatus("Add the artist name, then find lyrics.");
}

function findLocalLyrics() {
  const file = audioFileInput.files?.[0];
  const title = localTrackTitle.value.trim();
  const artist = localTrackArtist.value.trim();

  if (!file) {
    setStatus("Choose an audio file first.");
    return;
  }

  if (!title || !artist) {
    setStatus("Enter both the song title and artist.");
    return;
  }

  const track = {
    title,
    artist,
    duration: Number.isFinite(audioPlayer.duration)
      ? audioPlayer.duration
      : trackDuration,
    uri: `local:${file.name}:${file.lastModified}`,
    artwork: ""
  };

  currentTrackUri = track.uri;
  updateSpotifyPlayer(track);
  loadTrackLyrics(track, true);
}

audioFileInput.addEventListener("change", loadSelectedAudio);
loadLyricsButton.addEventListener("click", findLocalLyrics);
audioPlayer.addEventListener("loadedmetadata", () => {
  trackDuration = Number.isFinite(audioPlayer.duration)
    ? audioPlayer.duration
    : 0;

  if (currentLyrics.length) {
    currentTimeline = buildTimeline(currentLyrics, trackDuration);
    currentLayer?.element.remove();
    previousLayer?.element.remove();
    currentLayer = null;
    previousLayer = null;
    currentSegmentIndex = -1;

    if (hasStartedPlayback) {
      renderConstellation(getPlaybackPosition());
    }
  }
});
audioPlayer.addEventListener("timeupdate", () => {
  if (hasStartedPlayback) {
    renderConstellation(getPlaybackPosition());
  }
});
audioPlayer.addEventListener("seeking", () => {
  if (hasStartedPlayback) {
    renderConstellation(getPlaybackPosition(), true);
  }
});
audioPlayer.addEventListener("seeked", () => {
  if (hasStartedPlayback) {
    renderConstellation(getPlaybackPosition(), true);
  }
});
audioPlayer.addEventListener("play", () => {
  hasStartedPlayback = true;
  currentPlaybackStatus = "playing";
  setStatus("");
  updatePlaybackState("Playing", "#8cffb2");
  startRenderLoop();
});
audioPlayer.addEventListener("pause", () => {
  if (!audioPlayer.ended && hasStartedPlayback) {
    currentPlaybackStatus = "paused";
    updatePlaybackState("Paused", "#f0c674");
    stopRenderLoop();
  }
});
audioPlayer.addEventListener("ended", () => {
  currentPlaybackStatus = "ended";
  stopRenderLoop();
  updatePlaybackState("Finished", "rgba(255, 255, 255, 0.45)");
});

/* =========================================
   HANDLE SOLOIST EVENTS
========================================= */

function handlePlaybackUpdate(data) {
  console.log("SOLOIST EVENT:", data);

  const item = data?.item;
  const previousStatus = currentPlaybackStatus;
  const expectedPosition = spotifyPosition +
    (previousStatus === "playing"
      ? (performance.now() - spotifyPositionUpdatedAt) / 1000
      : 0);
  let trackChanged = false;

  if (item?.entity_type === "track") {
    const track = getTrackMetadata(item);

    if (!track.title || !track.uri) {
      console.warn("Incomplete track metadata.");
      return;
    }

    isLocalTrack = false;
    updateSpotifyPlayer(track);

    if (track.uri !== currentTrackUri) {
      trackChanged = true;
      currentTrackUri = track.uri;
      currentLyrics = [];
      currentTimeline = [];
      trackDuration = track.duration;
      hasStartedPlayback = false;
      spotifyPosition = 0;
      spotifyPositionUpdatedAt = performance.now();
      trackChangeLayers = [
        ...constellation.querySelectorAll(".constellation-layer")
      ];
      trackChangeStartPosition = 0;
      currentSegmentIndex = -1;
      currentLayer = null;
      previousLayer = null;
      settledSeekSegment = -1;
      settledSeekThrough = -Infinity;
      loadTrackLyrics(track);
    }
  }

  const status = String(
    data?.status || data?.state || ""
  ).toLowerCase();
  const isPlaying = data?.is_playing === true ||
    status === "playing";
  currentPlaybackStatus = isPlaying
    ? "playing"
    : data?.is_playing === false || status === "paused"
      ? "paused"
      : status || "unknown";

  const position = getPlaybackPositionFromData(data);
  const positionJump = position !== null &&
    !trackChanged &&
    Math.abs(position - expectedPosition) > 1.25;

  if (position !== null) {
    spotifyPosition = position;
    spotifyPositionUpdatedAt = performance.now();
    if (trackChanged) {
      trackChangeStartPosition = position;
    }
    if (positionJump && hasStartedPlayback) {
      renderConstellation(position, true);
    }
  } else if (currentPlaybackStatus !== "playing") {
    spotifyPositionUpdatedAt = performance.now();
  }

  if (isPlaying) {
    hasStartedPlayback = true;
    setStatus("");
    updatePlaybackState("Playing", "#8cffb2");
    startRenderLoop();
  } else if (currentPlaybackStatus === "paused") {
    updatePlaybackState("Paused", "#f0c674");
    stopRenderLoop();
  } else {
    hasStartedPlayback = false;
    stopRenderLoop();
  }
}

/* =========================================
   RECEIVE SPOTIFY UPDATES
========================================= */

if (
  window.spotify &&
  typeof window.spotify.onPlaybackUpdate === "function"
) {
  window.spotify.onPlaybackUpdate(handlePlaybackUpdate);
} else {
  console.warn("Spotify bridge not available.");
}

/* =========================================
   WINDOW RESIZE
========================================= */

window.addEventListener("resize", () => {
  constellation.querySelectorAll(".constellation-svg").forEach(svg => {
    svg.setAttribute(
      "viewBox",
      `0 0 ${window.innerWidth} ${window.innerHeight}`
    );
  });
});
