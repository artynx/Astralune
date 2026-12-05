(function () {
  "use strict";

  const root = document.getElementById("constellation");
  const MAX_WORDS = 8;
  const BLOOM = 1.05;
  const PEAK = 0.38;
  const SPARK = 0.06;
  const LINE_DRAW = 0.33;
  const LABEL_HOLD = 0.45;
  const TRANSITION = 1;
  const TINTS = [
    "198, 180, 255",
    "174, 193, 255",
    "238, 182, 255",
    "190, 165, 250",
    "186, 206, 255"
  ];
  const FUNCTION_WORDS = new Set([
    "a", "an", "and", "as", "at", "but", "for", "from", "i", "in",
    "is", "it", "of", "on", "or", "the", "to", "was", "with", "you"
  ]);

  let timeline = [];
  let currentIndex = -1;
  let currentFrame = null;
  let previousFrame = null;
  let fadingFrames = [];
  let fadeStart = 0;
  let settledIndex = -1;
  let settledThrough = -Infinity;

  function splitWords(text) {
    return String(text || "").trim().split(/\s+/).filter(Boolean);
  }

  function wordEmphasis(word, index, lineLength) {
    const text = String(word.text || "");
    const clean = text.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
    let score = 0.45;

    if (word.duration > 0.5) score += Math.min(0.28, (word.duration - 0.5) * 0.18);
    if (/[!?]$/.test(text)) score += 0.18;
    else if (/[,;:]$/.test(text)) score += 0.06;
    if (/[A-Z]/.test(text) && text === text.toLocaleUpperCase() && text.length > 1) {
      score += 0.12;
    }
    if (index === 0 || index === lineLength - 1) score += 0.06;
    if (FUNCTION_WORDS.has(clean)) score -= 0.1;
    return Math.max(0.25, Math.min(1, score));
  }

  function buildTimeline(lines, duration) {
    const segments = [];
    lines.forEach((line, lineIndex) => {
      const sourceWords = Array.isArray(line.words) && line.words.length
        ? line.words
        : splitWords(line.text).map(text => ({ text, timestamp: null }));
      const nextLine = lines[lineIndex + 1];
      const fallbackEnd = line.timestamp + Math.max(3, sourceWords.length * 0.4);
      const lineEnd = nextLine?.timestamp > line.timestamp
        ? nextLine.timestamp
        : fallbackEnd;
      const end = duration > line.timestamp
        ? Math.min(lineEnd, duration)
        : lineEnd;
      const interval = Math.max(0, end - line.timestamp) /
        Math.max(1, sourceWords.length);
      let previousTimestamp = line.timestamp;

      const words = sourceWords.map((word, index) => {
        const proposed = Number.isFinite(word.timestamp)
          ? Math.max(line.timestamp, word.timestamp)
          : line.timestamp + interval * index;
        previousTimestamp = Math.max(previousTimestamp, proposed);
        return {
          text: word.text,
          timestamp: previousTimestamp,
          duration: 0
        };
      });

      words.forEach((word, index) => {
        word.duration = Math.max(
          0.15,
          (words[index + 1]?.timestamp ?? end) - word.timestamp
        );
        word.emphasis = wordEmphasis(word, index, words.length);
      });

      for (let start = 0; start < words.length; start += MAX_WORDS) {
        const chunk = words.slice(start, start + MAX_WORDS);
        segments.push({
          lineIndex,
          seedText: String(line.text || sourceWords.map(word => word.text).join(" "))
            .trim()
            .replace(/\s+/g, " "),
          wordOffset: start,
          start: start === 0 ? line.timestamp : chunk[0].timestamp,
          words: chunk
        });
      }
    });
    return segments;
  }

  const PATH_STYLES = ["arc", "wave", "zigzag", "drift"];
  const SIZE_VARIATION = [-0.75, 0.65, -0.25, 0.9, 0.15, -0.55, 0.45, -0.1];

  function hashText(value) {
    let hash = 2166136261;
    for (const character of String(value || "")) {
      hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
    }
    return hash >>> 0;
  }

  function seededRandom(seed) {
    let state = seed >>> 0;
    return function () {
      state += 0x6D2B79F5;
      let value = state;
      value = Math.imul(value ^ (value >>> 15), value | 1);
      value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
      return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    };
  }

  function desiredTurn(style, turnIndex, sign, random) {
    if (style === "arc") {
      return sign * (7 + random() * 5);
    }
    if (style === "wave") {
      const turns = [18, 20, 10, -10, -20, -18, 0];
      return sign * turns[(turnIndex - 1) % turns.length];
    }
    if (style === "zigzag") {
      return (turnIndex % 2 ? 1 : -1) * sign * (58 + random() * 7);
    }
    return sign * 4 + (random() - 0.5) * 24;
  }

  function generateRawPath(count, style, random, minStep, maxStep, baseAngle, directionRange) {
    if (!count) return [];
    let heading = baseAngle + (random() - 0.5) * 0.28;
    const trend = random() < 0.5 ? -1 : 1;
    const points = [{ x: 0, y: 0 }];

    for (let index = 1; index < count; index++) {
      if (index > 1) {
        const patternTurn = desiredTurn(style, index - 1, trend, random);
        const turn = Math.max(-70, Math.min(
          70,
          patternTurn + (random() * 2 - 1) * directionRange
        ));
        heading += turn * Math.PI / 180;
      }
      const distance = minStep + random() * Math.max(0, maxStep - minStep);
      const previous = points[points.length - 1];
      points.push({
        x: previous.x + Math.cos(heading) * distance,
        y: previous.y + Math.sin(heading) * distance
      });
    }
    return points;
  }

  function validPath(points) {
    for (let index = 1; index < points.length; index++) {
      const current = points[index];
      for (let previous = 0; previous < index; previous++) {
        if (Math.hypot(current.x - points[previous].x, current.y - points[previous].y) < 90) {
          return false;
        }
      }
      if (index > 1) {
        const previous = points[index - 1];
        const before = points[index - 2];
        const firstX = previous.x - before.x;
        const firstY = previous.y - before.y;
        const secondX = current.x - previous.x;
        const secondY = current.y - previous.y;
        const cosine = (firstX * secondX + firstY * secondY) /
          (Math.hypot(firstX, firstY) * Math.hypot(secondX, secondY));
        if (Math.acos(Math.max(-1, Math.min(1, cosine))) * 180 / Math.PI > 70) {
          return false;
        }
      }
      for (let edge = 0; edge < index - 2; edge++) {
        if (intersects(points[index - 1], current, points[edge], points[edge + 1])) {
          return false;
        }
      }
    }
    return true;
  }

  function orientation(a, b, c) {
    return (b.x - a.x) * (c.y - a.y) -
      (b.y - a.y) * (c.x - a.x);
  }

  function intersects(a, b, c, d) {
    const o1 = orientation(a, b, c);
    const o2 = orientation(a, b, d);
    const o3 = orientation(c, d, a);
    const o4 = orientation(c, d, b);
    return ((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) &&
      ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0));
  }

  function fitPath(
    points,
    width,
    height,
    marginX,
    marginY,
    anchorX,
    anchorY,
    tiltRadians,
    jitter
  ) {
    const availableWidth = Math.max(1, width - marginX * 2);
    const availableHeight = Math.max(1, height - marginY * 2);
    let bestFit = null;

    for (let angle = 0; angle < Math.PI; angle += Math.PI / 36) {
      const rotation = angle + tiltRadians;
      const rotated = points.map(point => ({
        x: point.x * Math.cos(rotation) - point.y * Math.sin(rotation),
        y: point.x * Math.sin(rotation) + point.y * Math.cos(rotation)
      }));
      rotated.forEach((point, index) => {
        point.x += jitter[index].x;
        point.y += jitter[index].y;
      });
      if (!validPath(rotated)) continue;
      const xs = rotated.map(point => point.x);
      const ys = rotated.map(point => point.y);
      const bounds = {
        minX: Math.min(...xs),
        maxX: Math.max(...xs),
        minY: Math.min(...ys),
        maxY: Math.max(...ys)
      };
      const spanX = bounds.maxX - bounds.minX;
      const spanY = bounds.maxY - bounds.minY;
      const overflow = Math.max(spanX / availableWidth, spanY / availableHeight);
      const candidate = {
        points: rotated,
        bounds,
        area: spanX * spanY
      };

      if (overflow <= 1 && (!bestFit || candidate.area > bestFit.area)) {
        bestFit = candidate;
      }
    }

    if (!bestFit) return null;
    const best = bestFit;
    const spanX = best.bounds.maxX - best.bounds.minX;
    const spanY = best.bounds.maxY - best.bounds.minY;
    const centerX = (width / 2) - (best.bounds.minX + best.bounds.maxX) / 2 +
      Math.max(0, availableWidth - spanX) * (anchorX - 0.5);
    const centerY = (height / 2) - (best.bounds.minY + best.bounds.maxY) / 2 +
      Math.max(0, availableHeight - spanY) * (anchorY - 0.5);
    return {
      positions: best.points.map(point => ({
        x: point.x + centerX,
        y: point.y + centerY
      })),
      fits: Boolean(bestFit),
      overflow: best.overflow
    };
  }

  function generatePositions(count, segment) {
    if (!count) return { positions: [], style: "arc" };
    const width = window.innerWidth;
    const height = window.innerHeight;
    const marginX = Math.min(64, Math.max(16, width * 0.06));
    const marginY = Math.min(64, Math.max(16, height * 0.06));
    const seedText = segment.seedText || segment.words.map(word => word.text).join(" ");
    const style = PATH_STYLES[hashText(seedText) % PATH_STYLES.length];
    const seed = hashText(`${seedText}|${segment.wordOffset || 0}`);
    const anchorRandom = seededRandom(seed ^ 0xA511E9B3);
    const anchorX = 0.08 + anchorRandom() * 0.84;
    const anchorY = 0.08 + anchorRandom() * 0.84;
    const baseAngle = width >= height ? 0 : Math.PI / 2;
    const heightScale = Math.max(0.85, Math.min(1.15, height / 1080));
    const minStep = 140 * heightScale;
    const availableWidth = Math.max(1, width - marginX * 2);
    const availableHeight = Math.max(1, height - marginY * 2);
    const maxReachPerStep = count > 1
      ? Math.hypot(availableWidth, availableHeight) / (count - 1)
      : 190 * heightScale;
    const maxStep = Math.max(90, Math.min(190 * heightScale, maxReachPerStep));
    const stepFloor = Math.min(minStep, maxStep);
    let best = null;

    for (let trial = 0; trial < 12; trial++) {
      const random = seededRandom(seed ^ Math.imul(trial + 1, 0x9E3779B1));
      const directionRange = 10 + (trial / 11) * 15;
      let path = generateRawPath(
        count,
        style,
        random,
        stepFloor,
        maxStep,
        baseAngle,
        directionRange
      );
      const flipX = random() < 0.5 ? -1 : 1;
      const flipY = random() < 0.5 ? -1 : 1;
      path = path.map(point => ({ x: point.x * flipX, y: point.y * flipY }));
      const tiltRadians = (random() * 24 - 12) * Math.PI / 180;
      const jitter = Array.from({ length: count }, () => {
        const angle = random() * Math.PI * 2;
        const distance = random() * 12;
        return { x: Math.cos(angle) * distance, y: Math.sin(angle) * distance };
      });

      const fitted = fitPath(
        path,
        width,
        height,
        marginX,
        marginY,
        anchorX,
        anchorY,
        tiltRadians,
        jitter
      );
      if (!fitted) continue;
      const xs = fitted.positions.map(point => point.x);
      const ys = fitted.positions.map(point => point.y);
      const area = (Math.max(...xs) - Math.min(...xs)) *
        (Math.max(...ys) - Math.min(...ys));
      if (!best || (fitted.fits && !best.fits) ||
        (fitted.fits && best.fits && area > best.area) ||
        (!fitted.fits && !best.fits && fitted.overflow < best.overflow)) {
        best = { ...fitted, area };
      }
    }

    if (!best) {
      const turn = count > 1 ? Math.min(65, 360 / count) * Math.PI / 180 : 0;
      const radius = count > 1 ? 90 / (2 * Math.sin(turn / 2)) : 0;
      const path = Array.from({ length: count }, (_, index) => ({
        x: radius * Math.cos(index * turn),
        y: radius * Math.sin(index * turn)
      }));
      best = fitPath(
        path,
        width,
        height,
        marginX,
        marginY,
        anchorX,
        anchorY,
        0,
        Array.from({ length: count }, () => ({ x: 0, y: 0 }))
      );
    }
    return { positions: best.positions, style };
  }

  function createStar(position, word, index, segment) {
    const container = document.createElement("div");
    container.className = "star-container";
    container.style.visibility = "hidden";
    container.style.left = `${position.x}px`;
    container.style.top = `${position.y}px`;

    const star = document.createElement("div");
    star.className = "star";
    const tintIndex = (segment.lineIndex * 3 + index) % TINTS.length;
    const wordIndex = segment.wordOffset + index;
    const sizeVariation = SIZE_VARIATION[
      (wordIndex + hashText(segment.seedText)) % SIZE_VARIATION.length
    ];
    const emphasis = word.emphasis ?? 0.5;
    const size = (4.1 + sizeVariation * 0.65 + emphasis * 2 +
      (wordIndex === 0 ? 0.15 : 0)) * 0.88;
    star.style.setProperty("--star-size", `${size}px`);
    star.style.setProperty("--star-rgb", TINTS[tintIndex]);
    star.style.setProperty("--spike-length", `${size * 4}px`);

    const layers = {};
    ["star-halo", "star-ring", "star-inner-glow", "star-flare", "star-spikes", "star-core"]
      .forEach(name => {
      const layer = document.createElement("span");
      layer.className = name;
      star.appendChild(layer);
      layers[name] = layer;
    });

    const fragments = Array.from({ length: 8 }, (_, fragmentIndex) => {
      const fragment = document.createElement("i");
      fragment.className = "star-fragment";
      fragment.style.setProperty(
        "--spark-angle",
        `${fragmentIndex * 45 + tintIndex * 13}deg`
      );
      star.appendChild(fragment);
      return fragment;
    });

    const label = document.createElement("span");
    label.className = "lyric-word";
    label.textContent = word.text;
    container.append(star, label);
    return {
      x: position.x,
      y: position.y,
      container,
      star,
      label,
      flare: layers["star-flare"],
      ring: layers["star-ring"],
      spikes: layers["star-spikes"],
      fragments,
      baseSize: size,
      twinkleSpeed: 0.95 + ((segment.lineIndex * 3 + index) % 7) * 0.14,
      twinklePhase: index * 2.399 + segment.lineIndex * 1.237 + segment.start * 0.73
    };
  }

  function segmentIntersectsRect(first, second, rect) {
    const dx = second.x - first.x;
    const dy = second.y - first.y;
    let minimum = 0;
    let maximum = 1;
    const p = [-dx, dx, -dy, dy];
    const q = [
      first.x - rect.left,
      rect.right - first.x,
      first.y - rect.top,
      rect.bottom - first.y
    ];
    for (let index = 0; index < 4; index++) {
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

  function buildLinks(stars, segment) {
    const links = stars.slice(1).map((star, index) => ({
      from: index,
      to: index + 1,
      cross: false
    }));
    if (stars.length < 4) return links;

    const random = seededRandom(hashText(
      `${segment.seedText}|${segment.wordOffset}|cross-links`
    ));
    const candidates = [];
    for (let from = 0; from < stars.length; from++) {
      for (let to = from + 2; to < stars.length; to++) {
        if (from === 0 && to === stars.length - 1) continue;
        const crossings = links.reduce((count, link) => {
          if (link.from === from || link.to === from ||
            link.from === to || link.to === to) return count;
          return intersects(
            stars[from],
            stars[to],
            stars[link.from],
            stars[link.to]
          ) ? count + 1 : count;
        }, 0);
        candidates.push({ from, to, crossings, tieBreak: random() });
      }
    }
    candidates.sort((first, second) =>
      second.crossings - first.crossings || first.tieBreak - second.tieBreak
    );

    const selected = new Set();
    const maxCrossLinks = Math.min(2, Math.floor(stars.length / 3));
    for (const candidate of candidates) {
      if (selected.has(candidate.from) || selected.has(candidate.to)) continue;
      links.push({ from: candidate.from, to: candidate.to, cross: true });
      selected.add(candidate.from);
      selected.add(candidate.to);
      if (selected.size / 2 >= maxCrossLinks) break;
    }
    return links;
  }

  function placeLabels(stars, segment, links) {
    const occupied = [];
    const edges = links.map(link => ({
      first: stars[link.from],
      second: stars[link.to]
    }));
    const order = stars.map((star, index) => ({
      star,
      index,
      width: Math.min(window.innerWidth * 0.65,
        Math.max(36, segment.words[index].text.length * 14 + 16))
    })).sort((first, second) => second.width - first.width);

    order.forEach(({ star, index, width }) => {
      const previous = stars[index - 1];
      const next = stars[index + 1];
      const tangent = previous && next
        ? { x: next.x - previous.x, y: next.y - previous.y }
        : next
          ? { x: next.x - star.x, y: next.y - star.y }
          : previous
            ? { x: star.x - previous.x, y: star.y - previous.y }
            : { x: 1, y: 0 };
      const length = Math.hypot(tangent.x, tangent.y) || 1;
      tangent.x /= length;
      tangent.y /= length;
      let best = null;

      for (let candidate = 0; candidate < 8; candidate++) {
        const angle = Math.atan2(-tangent.x, tangent.y) + candidate * Math.PI / 4;
        const dx = Math.cos(angle);
        const dy = Math.sin(angle);
        const base = Math.abs(dx) * width / 2 + Math.abs(dy) * 22 + 14;
        for (const extra of [0, 24, 48, 72, 96]) {
          const centerX = star.x + dx * (base + extra);
          const centerY = star.y + dy * (base + extra);
          const box = {
            left: centerX - width / 2,
            right: centerX + width / 2,
            top: centerY - 22,
            bottom: centerY + 22
          };
          let score = Math.abs(dx * tangent.x + dy * tangent.y) * 24;
          score += Math.max(0, 12 - box.left) * 24;
          score += Math.max(0, box.right - window.innerWidth + 12) * 24;
          score += Math.max(0, 12 - box.top) * 24;
          score += Math.max(0, box.bottom - window.innerHeight + 12) * 24;
          occupied.forEach(other => {
            const overlapX = Math.max(0,
              Math.min(box.right, other.right) - Math.max(box.left, other.left));
            const overlapY = Math.max(0,
              Math.min(box.bottom, other.bottom) - Math.max(box.top, other.top));
            score += overlapX * overlapY * 100;
          });
          edges.forEach(edge => {
            if (segmentIntersectsRect(edge.first, edge.second, {
              left: box.left - 4,
              right: box.right + 4,
              top: box.top - 4,
              bottom: box.bottom + 4
            })) score += 100000;
          });
          if (!best || score < best.score) best = { score, centerX, centerY, box };
        }
      }

      star.label.style.setProperty("--label-x", `${best.centerX - star.x}px`);
      star.label.style.setProperty("--label-y", `${best.centerY - star.y}px`);
      occupied.push(best.box);
    });
  }

  function createFrame(segment) {
    const element = document.createElement("div");
    element.className = "constellation-layer";
    root.appendChild(element);
    const generated = generatePositions(segment.words.length, segment);
    const positions = generated.positions;
    element.dataset.pathStyle = generated.style;
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", "constellation-svg");
    svg.setAttribute("viewBox", `0 0 ${window.innerWidth} ${window.innerHeight}`);
    svg.setAttribute("preserveAspectRatio", "none");
    element.appendChild(svg);
    const stars = segment.words.map((word, index) => {
      const star = createStar(positions[index], word, index, segment);
      element.appendChild(star.container);
      return star;
    });
    const links = buildLinks(stars, segment);
    placeLabels(stars, segment, links);
    const lines = [];
    links.forEach(link => {
      const first = stars[link.from];
      const second = stars[link.to];
      const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
      line.setAttribute("x1", first.x);
      line.setAttribute("y1", first.y);
      line.setAttribute("x2", second.x);
      line.setAttribute("y2", second.y);
      line.setAttribute(
        "class",
        link.cross ? "constellation-line constellation-cross-link" : "constellation-line"
      );
      line.dataset.from = String(link.from);
      line.dataset.to = String(link.to);
      line.style.visibility = "hidden";
      line.style.strokeDasharray = String(Math.hypot(second.x - first.x, second.y - first.y));
      svg.appendChild(line);
      lines.push({ element: line, from: link.from, to: link.to, cross: link.cross });
    });
    return { element, segment, stars, lines };
  }

  function updateFrame(frame, position, settledThrough) {
    frame.stars.forEach((star, index) => {
      const word = frame.segment.words[index];
      if (position < word.timestamp) {
        star.container.style.visibility = "hidden";
        return;
      }
      const age = word.timestamp <= settledThrough
        ? BLOOM
        : Math.max(0, position - word.timestamp);
      const emphasis = word.emphasis ?? 0.5;
      const emphasisScale = 0.82 + emphasis * 0.35;
      star.container.style.visibility = "visible";
      const twinkle = (Math.sin(position * star.twinkleSpeed + star.twinklePhase) + 1) / 2;
      let scale;
      let haloScale;
      let haloOpacity;
      let glow;
      let flareScale;
      let flareOpacity;
      let ringScale;
      let ringOpacity;
      let fragmentOpacity;
      let fragmentDistance;
      let spikeScale;

      if (age < PEAK) {
        const progress = Math.max(0, (age - SPARK) / (PEAK - SPARK));
        const ease = 1 - Math.pow(1 - progress, 3);
        scale = age < SPARK ? 0.08 + age / SPARK * 0.08 : 0.16 + ease * 1.39;
        haloScale = 0.25 + ease * 1.1;
        haloOpacity = 0.08 + ease * 0.62;
        glow = age < SPARK ? 3.8 : 3.2 - ease * 0.35;
        flareScale = age < SPARK ? 0.04 : 0.15 + ease * 1.4;
        flareOpacity = age < SPARK ? 0.05 + age / SPARK * 0.3 : 0.35 + ease * 0.65;
        ringScale = 0.25 + progress * 0.25;
        ringOpacity = 0;
        fragmentOpacity = 0;
        fragmentDistance = 0;
        spikeScale = 0.1 + ease * 1.1;
      } else if (age < BLOOM) {
        const progress = (age - PEAK) / (BLOOM - PEAK);
        const ease = progress * progress * (3 - 2 * progress);
        scale = 1.55 - ease * 0.59;
        haloScale = 1.35 - ease * 0.5 + ease * 0.08;
        haloOpacity = 0.7 - ease * 0.42;
        glow = 2.85 - ease * 1.55;
        flareScale = 1.55 - ease * 1.28;
        flareOpacity = 1 - ease * 0.9;
        ringScale = 0.5 + ease * 1.3;
        ringOpacity = 0.52 * (1 - ease);
        fragmentOpacity = ease * (1 - ease * 0.55);
        fragmentDistance = star.baseSize * (0.4 + ease * 7.5);
        spikeScale = 1.2 - ease * 0.85;
      } else {
        scale = 0.96 + twinkle * 0.1;
        haloScale = 0.85 + twinkle * 0.12;
        haloOpacity = 0.24 + twinkle * 0.09;
        glow = 1.05 + twinkle * 0.2;
        flareScale = 0.2 + twinkle * 0.035;
        flareOpacity = 0.12 + twinkle * 0.06;
        ringScale = 1;
        ringOpacity = 0;
        fragmentOpacity = 0;
        fragmentDistance = star.baseSize * 8;
        spikeScale = 0.32 + twinkle * 0.08;
      }

      star.star.style.setProperty("--star-scale", scale * (0.84 + emphasis * 0.32));
      star.star.style.setProperty("--star-opacity", age < BLOOM ? 1 : 0.76 + twinkle * 0.24);
      star.star.style.setProperty("--star-glow", glow);
      star.star.style.setProperty("--halo-scale", haloScale);
      star.star.style.setProperty("--halo-opacity", haloOpacity);
      star.flare.style.setProperty("--flare-scale", flareScale * emphasisScale);
      star.flare.style.setProperty("--flare-opacity", flareOpacity);
      star.ring.style.setProperty("--ring-scale", ringScale);
      star.ring.style.setProperty("--ring-opacity", ringOpacity);
      star.spikes.style.setProperty("--spike-scale", spikeScale * emphasisScale);
      star.fragments.forEach(fragment => {
        fragment.style.setProperty("--fragment-opacity", fragmentOpacity);
        fragment.style.setProperty("--fragment-distance", `${fragmentDistance}px`);
      });
      star.star.style.setProperty("--inner-glow-scale",
        age < PEAK
          ? 0.35 + (scale / 1.55) * 1.65
          : age < BLOOM
            ? 2 - (age - PEAK) / (BLOOM - PEAK)
            : 0.95 + twinkle * 0.08);
      star.star.style.setProperty("--inner-glow-opacity",
        age < PEAK
          ? 0.25 + (scale / 1.55) * 0.75
          : age < BLOOM
            ? 1 - (age - PEAK) / (BLOOM - PEAK) * 0.76
            : 0.24 + twinkle * 0.09);
      star.star.style.setProperty("--spike-opacity", age < BLOOM ? 0.42 : 0.16 + twinkle * 0.1);

      let labelScale;
      let labelOpacity;
      let blur;
      if (age < 0.25) {
        const progress = age / 0.25;
        labelScale = 1.5;
        labelOpacity = progress;
        blur = (1 - progress) * 2;
      } else if (age < LABEL_HOLD) {
        labelScale = 1.5;
        labelOpacity = 1;
        blur = 0;
      } else if (age < BLOOM) {
        const progress = (age - LABEL_HOLD) / (BLOOM - LABEL_HOLD);
        const ease = progress * progress * (3 - 2 * progress);
        labelScale = 1.5 - ease * 0.7;
        labelOpacity = 1 - ease * 0.24;
        blur = 0;
      } else {
        labelScale = 0.8;
        labelOpacity = 0.76;
        blur = 0;
      }
      star.label.style.setProperty("--label-scale", labelScale * (0.82 + emphasis * 0.4));
      star.label.style.setProperty("--label-opacity", labelOpacity);
      star.label.style.setProperty("--label-blur", `${blur}px`);
    });

    frame.lines.forEach(link => {
      const line = link.element;
      const wordStart = Math.max(
        frame.segment.words[link.from].timestamp,
        frame.segment.words[link.to].timestamp
      );
      const age = wordStart <= settledThrough ? BLOOM : Math.max(0, position - wordStart);
      const progress = Math.max(0, Math.min(1, age / LINE_DRAW));
      const length = Number(line.style.strokeDasharray);
      line.style.visibility = position >= wordStart ? "visible" : "hidden";
      line.style.strokeDashoffset = String(length * (1 - progress));
      if (age < LINE_DRAW) {
        line.style.opacity = String(link.cross
          ? 0.4 + progress * 0.3
          : 0.65 + progress * 0.35);
        line.style.strokeWidth = `${link.cross
          ? 0.8 + progress * 0.35
          : 1.2 + progress * 0.6}`;
      } else {
        const soften = Math.min(1, (age - LINE_DRAW) / (BLOOM - LINE_DRAW));
        line.style.opacity = String(link.cross
          ? 0.42 - soften * 0.18
          : 1 - soften * 0.5);
        line.style.strokeWidth = String(link.cross
          ? 1.15 - soften * 0.35
          : 1.8 - soften);
      }
    });
  }

  function updateFadingFrames(position) {
    const opacity = Math.max(0, 1 - (position - fadeStart) / TRANSITION);
    fadingFrames = fadingFrames.filter(frame => {
      frame.element.style.opacity = String(opacity);
      if (opacity === 0) {
        frame.element.remove();
        return false;
      }
      return true;
    });
  }

  function setLyrics(lines, duration) {
    timeline = buildTimeline(lines || [], Number(duration) || 0);
    currentIndex = -1;
    currentFrame = null;
    previousFrame = null;
    settledIndex = -1;
    settledThrough = -Infinity;
  }

  function beginTrackChange(startPosition) {
    [currentFrame, previousFrame].forEach(frame => {
      if (frame && !fadingFrames.includes(frame)) fadingFrames.push(frame);
    });
    fadeStart = Number(startPosition) || 0;
    timeline = [];
    currentIndex = -1;
    currentFrame = null;
    previousFrame = null;
    settledIndex = -1;
    settledThrough = -Infinity;
  }

  function clear() {
    root.replaceChildren();
    timeline = [];
    currentIndex = -1;
    currentFrame = null;
    previousFrame = null;
    fadingFrames = [];
    settledIndex = -1;
    settledThrough = -Infinity;
  }

  function render(position, options) {
    const settings = options || {};
    const time = Math.max(0, Number(position) || 0);
    updateFadingFrames(time);
    if (!timeline.length) return;

    let index = -1;
    for (let current = 0; current < timeline.length; current++) {
      if (timeline[current].start > time) break;
      index = current;
    }

    if (index < 0) {
      currentFrame?.element.remove();
      previousFrame?.element.remove();
      currentFrame = null;
      previousFrame = null;
      currentIndex = -1;
      settledIndex = -1;
      settledThrough = -Infinity;
      return;
    }

    if (settings.seeked) {
      settledIndex = index;
      settledThrough = time;
    }
    const settled = settledIndex === index ? settledThrough : -Infinity;

    if (index !== currentIndex) {
      currentFrame?.element.remove();
      previousFrame?.element.remove();
      currentIndex = index;
      previousFrame = index > 0 ? createFrame(timeline[index - 1]) : null;
      currentFrame = createFrame(timeline[index]);
    }

    if (previousFrame) {
      const opacity = Math.max(0, 1 - (time - timeline[index].start) / TRANSITION);
      previousFrame.element.style.opacity = String(opacity);
      updateFrame(previousFrame, time, Infinity);
    }
    currentFrame.element.style.opacity = "1";
    updateFrame(currentFrame, time, settled);
  }

  function resize(position) {
    if (currentFrame) currentFrame.element.remove();
    if (previousFrame) previousFrame.element.remove();
    currentFrame = null;
    previousFrame = null;
    currentIndex = -1;
    render(position, { seeked: true });
  }

  window.Constellation = Object.freeze({
    beginTrackChange,
    clear,
    render,
    resize,
    setLyrics
  });
})();
