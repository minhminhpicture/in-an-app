/**
 * Universal client-side document boundary detector, perspective warp (homography),
 * document type classifier (ID-1 card vs A4/A5/Passport/Custom), and print filters.
 */

export const CARD_ASPECT_RATIO = 85.6 / 53.98; // ISO/IEC 7810 ID-1 (~1.58577)

/**
 * Loads an image File or URL into an HTMLImageElement.
 */
export function loadImageFromFile(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = (err) => {
      URL.revokeObjectURL(url);
      reject(err);
    };
    img.src = url;
  });
}

/**
 * Automatically detects the 4 corners of ANY rectangular document/card in normalized [0..1] coords.
 * Uses a dual-cue approach:
 *   1) Border-median color & luminance contrast (handles dark/wood/colored desks)
 *   2) Sobel edge loop + exterior flood-fill (handles white paper on light desks & shadows)
 * Picks the highest-scoring quadrilateral by rectangularity + edge gradient support.
 */
export function detectCardCorners(img) {
  const natW = img.naturalWidth || img.width;
  const natH = img.naturalHeight || img.height;
  const maxDim = 320;
  const scale = Math.min(1, maxDim / Math.max(natW, natH));
  const w = Math.max(32, Math.round(natW * scale));
  const h = Math.max(32, Math.round(natH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, w, h);
  const { data } = ctx.getImageData(0, 0, w, h);

  // Grayscale & Sobel gradient magnitude (used both for Candidate 2 and for scoring)
  const gray = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const idx = i * 4;
    gray[i] = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
  }
  const grad = computeSobelGradient(gray, w, h);

  const candidates = [];

  // Candidate A: Border color/luminance distance
  const maskA = buildBorderDistanceMask(data, gray, w, h);
  if (maskA) {
    const candA = extractQuadCandidate(maskA, grad, w, h);
    if (candA) candidates.push(candA);
  }

  // Candidate B: Sobel-edge enclosed document mask (handles white-on-white paper / shadows)
  const maskB = buildSobelEnclosedMask(grad, w, h);
  if (maskB) {
    const candB = extractQuadCandidate(maskB, grad, w, h);
    if (candB) candidates.push(candB);
  }

  if (candidates.length === 0) {
    return buildFallbackResult(natW, natH);
  }

  candidates.sort((a, b) => b.score - a.score);
  const best = candidates[0];

  if (best.score < 0.28) {
    return buildFallbackResult(natW, natH);
  }

  const normalized = best.corners.map((p) => ({
    x: clamp(p.x / w, 0, 1),
    y: clamp(p.y / h, 0, 1),
  }));

  const classified = classifyQuad(normalized, natW, natH);
  return {
    corners: normalized,
    confidence: best.score >= 0.55 ? 'high' : 'medium',
    ...classified,
  };
}

/**
 * Classifies a normalized quad [TL, TR, BR, BL] into document type & true aspect ratio.
 */
export function classifyQuad(corners, natW, natH) {
  const pts = corners.map((c) => ({ x: c.x * natW, y: c.y * natH }));
  const topW = dist(pts[0], pts[1]);
  const botW = dist(pts[3], pts[2]);
  const leftH = dist(pts[0], pts[3]);
  const rightH = dist(pts[1], pts[2]);
  const avgW = Math.max(1, (topW + botW) / 2);
  const avgH = Math.max(1, (leftH + rightH) / 2);

  const isPortraitOriented = avgH > avgW * 1.05;
  const longOverShort = Math.max(avgW, avgH) / Math.min(avgW, avgH);

  let docType = 'custom';
  if (longOverShort >= 1.46 && longOverShort <= 1.74) {
    docType = 'id_card'; // CCCD, CMND, GPLX, BHYT (ID-1 ~1.586)
  } else if (longOverShort >= 1.24 && longOverShort < 1.46) {
    docType = 'paper_a4_a5'; // A4/A5 (~1.414), Passport spread (~1.42), Dang ky xe
  }

  return {
    docType,
    aspectRatio: avgW / avgH, // width / height as currently oriented in image
    longOverShort,
    isPortraitCard: docType === 'id_card' && isPortraitOriented,
    isPortraitDoc: isPortraitOriented,
  };
}

function buildFallbackResult(natW, natH) {
  // Check if the uploaded image itself already matches ID-1 or A4/A5 proportions closely
  const imgRatio = Math.max(natW, natH) / Math.max(1, Math.min(natW, natH));
  const corners = [
    { x: 0.02, y: 0.02 },
    { x: 0.98, y: 0.02 },
    { x: 0.98, y: 0.98 },
    { x: 0.02, y: 0.98 },
  ];
  const classified = classifyQuad(corners, natW, natH);
  return {
    corners,
    confidence: imgRatio >= 1.25 && imgRatio <= 1.72 ? 'medium' : 'fallback',
    ...classified,
  };
}

function buildBorderDistanceMask(data, gray, w, h) {
  const borderR = [];
  const borderG = [];
  const borderB = [];
  const marginX = Math.max(2, Math.floor(w * 0.04));
  const marginY = Math.max(2, Math.floor(h * 0.04));

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (x < marginX || x >= w - marginX || y < marginY || y >= h - marginY) {
        const idx = (y * w + x) * 4;
        borderR.push(data[idx]);
        borderG.push(data[idx + 1]);
        borderB.push(data[idx + 2]);
      }
    }
  }

  const medR = median(borderR);
  const medG = median(borderG);
  const medB = median(borderB);
  const bgLum = 0.299 * medR + 0.587 * medG + 0.114 * medB;

  const distMap = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const idx = i * 4;
    const colorDist = Math.abs(data[idx] - medR) + Math.abs(data[idx + 1] - medG) + Math.abs(data[idx + 2] - medB);
    const lumDist = Math.abs(gray[i] - bgLum) * 1.5;
    distMap[i] = colorDist * 0.6 + lumDist * 0.4;
  }

  const smooth = boxBlur3x3(distMap, w, h);
  let maxVal = 1;
  for (let i = 0; i < smooth.length; i++) {
    if (smooth[i] > maxVal) maxVal = smooth[i];
  }
  const quant = new Uint8Array(w * h);
  for (let i = 0; i < smooth.length; i++) {
    quant[i] = Math.min(255, Math.round((smooth[i] / maxVal) * 255));
  }
  const otsuBin = otsuThreshold(quant);
  const threshold = Math.max(20, (otsuBin / 255) * maxVal);

  let mask = new Uint8Array(w * h);
  let fgCount = 0;
  for (let i = 0; i < smooth.length; i++) {
    if (smooth[i] > threshold) {
      mask[i] = 1;
      fgCount++;
    }
  }
  const fgRatio = fgCount / (w * h);
  if (fgRatio < 0.08 || fgRatio > 0.95) return null;

  mask = morphDilate(mask, w, h, 3);
  mask = morphErode(mask, w, h, 3);
  mask = morphErode(mask, w, h, 1);
  mask = morphDilate(mask, w, h, 1);
  return mask;
}

function buildSobelEnclosedMask(grad, w, h) {
  // Compute adaptive gradient threshold (82nd percentile)
  const hist = new Uint32Array(256);
  let maxG = 1;
  for (let i = 0; i < grad.length; i++) {
    if (grad[i] > maxG) maxG = grad[i];
  }
  for (let i = 0; i < grad.length; i++) {
    hist[Math.min(255, Math.round((grad[i] / maxG) * 255))]++;
  }
  const target = grad.length * 0.84;
  let acc = 0;
  let bin = 60;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc >= target) {
      bin = v;
      break;
    }
  }
  const thresh = Math.max(18, (bin / 255) * maxG);

  let edges = new Uint8Array(w * h);
  for (let i = 0; i < grad.length; i++) {
    if (grad[i] >= thresh) edges[i] = 1;
  }
  // Dilate edges to seal small gaps on document borders
  edges = morphDilate(edges, w, h, 2);

  // Flood-fill exterior starting from the 4 corners & border edges
  const visited = new Uint8Array(w * h);
  const stack = new Int32Array(w * h);
  let sp = 0;

  const tryPush = (idx) => {
    if (!edges[idx] && !visited[idx]) {
      visited[idx] = 1;
      stack[sp++] = idx;
    }
  };

  for (let x = 0; x < w; x++) {
    tryPush(x);
    tryPush((h - 1) * w + x);
  }
  for (let y = 0; y < h; y++) {
    tryPush(y * w);
    tryPush(y * w + (w - 1));
  }

  while (sp > 0) {
    const idx = stack[--sp];
    const x = idx % w;
    const y = (idx / w) | 0;
    if (x > 0) tryPush(idx - 1);
    if (x < w - 1) tryPush(idx + 1);
    if (y > 0) tryPush(idx - w);
    if (y < h - 1) tryPush(idx + w);
  }

  // Interior = not visited by exterior flood
  let interior = new Uint8Array(w * h);
  let count = 0;
  for (let i = 0; i < w * h; i++) {
    if (!visited[i]) {
      interior[i] = 1;
      count++;
    }
  }
  const ratio = count / (w * h);
  if (ratio < 0.1 || ratio > 0.95) return null;

  interior = morphErode(interior, w, h, 2);
  interior = morphDilate(interior, w, h, 2);
  return interior;
}

function extractQuadCandidate(mask, grad, w, h) {
  const comp = findLargestComponent(mask, w, h);
  if (!comp || comp.area < w * h * 0.12) return null;

  const boundary = [];
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = y * w + x;
      if (comp.mask[idx]) {
        if (!comp.mask[idx - 1] || !comp.mask[idx + 1] || !comp.mask[idx - w] || !comp.mask[idx + w]) {
          boundary.push({ x, y });
        }
      }
    }
  }
  if (boundary.length < 24) return null;

  const hull = convexHull(boundary);
  if (hull.length < 4) return null;

  const rect = minAreaRect(hull);
  const refined = refineQuadFromEdges(rect, boundary, Math.min(w, h) * 0.045);
  const ordered = orderCorners(refined || rect);

  const qArea = polygonArea(ordered);
  const areaRatio = qArea / (w * h);
  if (areaRatio < 0.12 || areaRatio > 0.96) return null;

  const topW = dist(ordered[0], ordered[1]);
  const botW = dist(ordered[3], ordered[2]);
  const leftH = dist(ordered[0], ordered[3]);
  const rightH = dist(ordered[1], ordered[2]);
  const avgW = (topW + botW) / 2;
  const avgH = (leftH + rightH) / 2;
  const ratio = Math.max(avgW, avgH) / Math.max(1, Math.min(avgW, avgH));
  if (ratio > 2.35) return null;

  // Rectangularity: how tightly the component fills its fitted quadrilateral
  const rectangularity = Math.min(1, comp.area / Math.max(1, qArea));
  if (rectangularity < 0.72) return null;

  // Edge support: average Sobel gradient sampled along the 4 edges of the quad
  const edgeScore = sampleQuadEdgeSupport(ordered, grad, w, h);

  // Bonus if border isn't mostly touching image perimeter
  let touchesPerimeter = 0;
  for (const p of ordered) {
    if (p.x <= 2 || p.x >= w - 3 || p.y <= 2 || p.y >= h - 3) touchesPerimeter++;
  }
  const perimeterPenalty = touchesPerimeter >= 3 ? 0.18 : 0;

  const score = rectangularity * 0.55 + Math.min(1, edgeScore / 45) * 0.45 - perimeterPenalty;
  return { corners: ordered, score };
}

function sampleQuadEdgeSupport(corners, grad, w, h) {
  let sum = 0;
  let samples = 0;
  for (let e = 0; e < 4; e++) {
    const a = corners[e];
    const b = corners[(e + 1) % 4];
    const steps = 24;
    for (let s = 2; s < steps - 2; s++) {
      const t = s / steps;
      const cx = Math.round(a.x + (b.x - a.x) * t);
      const cy = Math.round(a.y + (b.y - a.y) * t);
      // Max gradient in small 3x3 neighborhood
      let localMax = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const xx = clamp(cx + dx, 0, w - 1);
          const yy = clamp(cy + dy, 0, h - 1);
          const g = grad[yy * w + xx];
          if (g > localMax) localMax = g;
        }
      }
      sum += localMax;
      samples++;
    }
  }
  return samples ? sum / samples : 0;
}

/**
 * Warps the input image from its 4 normalized corners onto a straightened canvas.
 * Supports ID-1 fixed ratio (85.6:53.98) OR preserving true document aspect ratio (A4/A5/Passport/Custom).
 */
export function warpAndEnhanceCard(img, corners, options = {}) {
  const {
    rotationDeg = 0, // 0, 90, 180, 270
    filter = 'original', // 'original' | 'bw' | 'scan'
    brightness = 0, // -50..50
    contrast = 0, // -50..50
    docMode = 'id_card', // 'id_card' | 'paper_a4_a5' | 'custom'
    cornerRadiusRatio = docMode === 'id_card' ? 0.037 : 0,
    targetWidth = 1284,
  } = options;

  const natW = img.naturalWidth || img.width;
  const natH = img.naturalHeight || img.height;

  const srcPts = corners.map((c) => ({ x: c.x * natW, y: c.y * natH }));

  const rotSteps = (((Math.round(rotationDeg / 90) % 4) + 4) % 4);
  const rotatedSrc = [];
  for (let i = 0; i < 4; i++) {
    rotatedSrc.push(srcPts[(i - rotSteps + 4) % 4]);
  }

  let outW = targetWidth;
  let outH;
  if (docMode === 'id_card') {
    outH = Math.round(targetWidth / CARD_ASPECT_RATIO);
  } else {
    // Preserve true aspect ratio of the rotated quad
    const topW = dist(rotatedSrc[0], rotatedSrc[1]);
    const botW = dist(rotatedSrc[3], rotatedSrc[2]);
    const leftH = dist(rotatedSrc[0], rotatedSrc[3]);
    const rightH = dist(rotatedSrc[1], rotatedSrc[2]);
    const wAvg = Math.max(1, (topW + botW) / 2);
    const hAvg = Math.max(1, (leftH + rightH) / 2);
    const ratio = wAvg / hAvg;
    if (ratio >= 1) {
      outW = targetWidth;
      outH = Math.max(200, Math.round(targetWidth / ratio));
    } else {
      outH = targetWidth;
      outW = Math.max(200, Math.round(targetWidth * ratio));
    }
  }

  const maxSrcDim = 2400;
  const srcScale = Math.min(1, maxSrcDim / Math.max(natW, natH));
  const sw = Math.round(natW * srcScale);
  const sh = Math.round(natH * srcScale);

  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = sw;
  srcCanvas.height = sh;
  const sCtx = srcCanvas.getContext('2d', { willReadFrequently: true });
  sCtx.drawImage(img, 0, 0, sw, sh);
  const srcData = sCtx.getImageData(0, 0, sw, sh).data;

  const scaledSrcPts = rotatedSrc.map((p) => ({ x: p.x * srcScale, y: p.y * srcScale }));
  const dstPts = [
    { x: 0, y: 0 },
    { x: outW, y: 0 },
    { x: outW, y: outH },
    { x: 0, y: outH },
  ];

  const H = computeHomography(dstPts, scaledSrcPts);

  const outCanvas = document.createElement('canvas');
  outCanvas.width = outW;
  outCanvas.height = outH;
  const oCtx = outCanvas.getContext('2d');
  const outImg = oCtx.createImageData(outW, outH);
  const dst = outImg.data;

  const h0 = H[0], h1 = H[1], h2 = H[2];
  const h3 = H[3], h4 = H[4], h5 = H[5];
  const h6 = H[6], h7 = H[7], h8 = H[8];

  for (let y = 0; y < outH; y++) {
    for (let x = 0; x < outW; x++) {
      const denom = h6 * x + h7 * y + h8;
      const u = (h0 * x + h1 * y + h2) / denom;
      const v = (h3 * x + h4 * y + h5) / denom;

      const outIdx = (y * outW + x) * 4;
      if (u < 0 || u >= sw - 1 || v < 0 || v >= sh - 1) {
        dst[outIdx] = 255;
        dst[outIdx + 1] = 255;
        dst[outIdx + 2] = 255;
        dst[outIdx + 3] = 255;
        continue;
      }

      const x0 = u | 0;
      const y0 = v | 0;
      const fx = u - x0;
      const fy = v - y0;
      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;

      const i00 = (y0 * sw + x0) * 4;
      const i10 = i00 + 4;
      const i01 = i00 + sw * 4;
      const i11 = i01 + 4;

      dst[outIdx] = srcData[i00] * w00 + srcData[i10] * w10 + srcData[i01] * w01 + srcData[i11] * w11;
      dst[outIdx + 1] = srcData[i00 + 1] * w00 + srcData[i10 + 1] * w10 + srcData[i01 + 1] * w01 + srcData[i11 + 1] * w11;
      dst[outIdx + 2] = srcData[i00 + 2] * w00 + srcData[i10 + 2] * w10 + srcData[i01 + 2] * w01 + srcData[i11 + 2] * w11;
      dst[outIdx + 3] = 255;
    }
  }

  applyImageFilters(dst, outW, outH, filter, brightness, contrast);
  oCtx.putImageData(outImg, 0, 0);

  if (cornerRadiusRatio > 0) {
    const rounded = document.createElement('canvas');
    rounded.width = outW;
    rounded.height = outH;
    const rCtx = rounded.getContext('2d');
    rCtx.fillStyle = '#ffffff';
    rCtx.fillRect(0, 0, outW, outH);
    const r = Math.round(outW * cornerRadiusRatio);
    rCtx.save();
    roundRectPath(rCtx, 0, 0, outW, outH, r);
    rCtx.clip();
    rCtx.drawImage(outCanvas, 0, 0);
    rCtx.restore();
    return rounded;
  }

  return outCanvas;
}

function applyImageFilters(data, w, h, filter, brightness, contrast) {
  const bOffset = (brightness / 100) * 110;
  const cVal = (contrast / 100) * 100;
  const cFactor = (259 * (cVal + 255)) / (255 * (259 - cVal));

  let lowP = 0;
  let highP = 255;
  if (filter === 'bw' || filter === 'scan') {
    const hist = new Uint32Array(256);
    const step = 4;
    let count = 0;
    for (let i = 0; i < w * h; i += step) {
      const idx = i * 4;
      const lum = Math.round(0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2]);
      hist[lum]++;
      count++;
    }
    const lowTarget = count * 0.02;
    const highTarget = count * 0.90;
    let acc = 0;
    for (let v = 0; v < 256; v++) {
      acc += hist[v];
      if (acc >= lowTarget) {
        lowP = v;
        break;
      }
    }
    acc = 0;
    for (let v = 0; v < 256; v++) {
      acc += hist[v];
      if (acc >= highTarget) {
        highP = v;
        break;
      }
    }
    if (highP - lowP < 40) {
      lowP = 20;
      highP = 225;
    }
  }

  for (let i = 0; i < data.length; i += 4) {
    let r = data[i];
    let g = data[i + 1];
    let b = data[i + 2];

    if (filter === 'bw') {
      let lum = 0.299 * r + 0.587 * g + 0.114 * b;
      lum = ((lum - lowP) / (highP - lowP)) * 255;
      lum = clamp(lum, 0, 255);
      lum = 255 * Math.pow(lum / 255, 0.85);
      r = g = b = lum;
    } else if (filter === 'scan') {
      const scale = 255 / Math.max(120, highP);
      r = clamp((r - lowP * 0.25) * scale, 0, 255);
      g = clamp((g - lowP * 0.25) * scale, 0, 255);
      b = clamp((b - lowP * 0.25) * scale, 0, 255);
    }

    if (brightness !== 0 || contrast !== 0) {
      r = clamp(cFactor * (r + bOffset - 128) + 128, 0, 255);
      g = clamp(cFactor * (g + bOffset - 128) + 128, 0, 255);
      b = clamp(cFactor * (b + bOffset - 128) + 128, 0, 255);
    }

    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
  }
}

export function roundRectPath(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

// --- Math & Image Processing Helpers ---

function computeSobelGradient(gray, w, h) {
  const grad = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const gx =
        -gray[i - w - 1] + gray[i - w + 1] +
        -2 * gray[i - 1] + 2 * gray[i + 1] +
        -gray[i + w - 1] + gray[i + w + 1];
      const gy =
        -gray[i - w - 1] - 2 * gray[i - w] - gray[i - w + 1] +
        gray[i + w - 1] + 2 * gray[i + w] + gray[i + w + 1];
      grad[i] = Math.hypot(gx, gy) * 0.25;
    }
  }
  return grad;
}

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function median(arr) {
  if (!arr.length) return 0;
  const sorted = arr.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function boxBlur3x3(src, w, h) {
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - 1);
    const y1 = Math.min(h - 1, y + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - 1);
      const x1 = Math.min(w - 1, x + 1);
      let sum = 0;
      let cnt = 0;
      for (let yy = y0; yy <= y1; yy++) {
        for (let xx = x0; xx <= x1; xx++) {
          sum += src[yy * w + xx];
          cnt++;
        }
      }
      out[y * w + x] = sum / cnt;
    }
  }
  return out;
}

function otsuThreshold(gray) {
  const hist = new Uint32Array(256);
  for (let i = 0; i < gray.length; i++) hist[gray[i]]++;
  const total = gray.length;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];

  let sumB = 0;
  let wB = 0;
  let maxVar = 0;
  let thresh = 128;

  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const varBetween = wB * wF * (mB - mF) * (mB - mF);
    if (varBetween > maxVar) {
      maxVar = varBetween;
      thresh = t;
    }
  }
  return thresh;
}

function morphDilate(src, w, h, radius) {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(h - 1, y + radius);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(w - 1, x + radius);
      let found = 0;
      for (let yy = y0; yy <= y1 && !found; yy++) {
        for (let xx = x0; xx <= x1; xx++) {
          if (src[yy * w + xx]) {
            found = 1;
            break;
          }
        }
      }
      out[y * w + x] = found;
    }
  }
  return out;
}

function morphErode(src, w, h, radius) {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(h - 1, y + radius);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(w - 1, x + radius);
      let all = 1;
      for (let yy = y0; yy <= y1 && all; yy++) {
        for (let xx = x0; xx <= x1; xx++) {
          if (!src[yy * w + xx]) {
            all = 0;
            break;
          }
        }
      }
      out[y * w + x] = all;
    }
  }
  return out;
}

function findLargestComponent(mask, w, h) {
  const labels = new Int32Array(w * h);
  const stack = new Int32Array(w * h);
  let bestLabel = 0;
  let bestArea = 0;
  let currentLabel = 0;

  for (let i = 0; i < w * h; i++) {
    if (mask[i] && labels[i] === 0) {
      currentLabel++;
      let sp = 0;
      stack[sp++] = i;
      labels[i] = currentLabel;
      let area = 0;

      while (sp > 0) {
        const idx = stack[--sp];
        area++;
        const x = idx % w;
        const y = (idx / w) | 0;

        if (x > 0 && mask[idx - 1] && labels[idx - 1] === 0) {
          labels[idx - 1] = currentLabel;
          stack[sp++] = idx - 1;
        }
        if (x < w - 1 && mask[idx + 1] && labels[idx + 1] === 0) {
          labels[idx + 1] = currentLabel;
          stack[sp++] = idx + 1;
        }
        if (y > 0 && mask[idx - w] && labels[idx - w] === 0) {
          labels[idx - w] = currentLabel;
          stack[sp++] = idx - w;
        }
        if (y < h - 1 && mask[idx + w] && labels[idx + w] === 0) {
          labels[idx + w] = currentLabel;
          stack[sp++] = idx + w;
        }
      }

      if (area > bestArea) {
        bestArea = area;
        bestLabel = currentLabel;
      }
    }
  }

  if (!bestLabel) return null;
  const outMask = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    if (labels[i] === bestLabel) outMask[i] = 1;
  }
  return { mask: outMask, area: bestArea };
}

function convexHull(points) {
  const pts = points.slice().sort((a, b) => (a.x === b.x ? a.y - b.y : a.x - b.x));
  const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

  const lower = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }

  const upper = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }

  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

function minAreaRect(hull) {
  let minArea = Infinity;
  let bestCorners = null;

  for (let i = 0; i < hull.length; i++) {
    const p1 = hull[i];
    const p2 = hull[(i + 1) % hull.length];
    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) continue;

    const ux = dx / len;
    const uy = dy / len;
    const vx = -uy;
    const vy = ux;

    let minU = Infinity, maxU = -Infinity;
    let minV = Infinity, maxV = -Infinity;

    for (const p of hull) {
      const pu = p.x * ux + p.y * uy;
      const pv = p.x * vx + p.y * vy;
      if (pu < minU) minU = pu;
      if (pu > maxU) maxU = pu;
      if (pv < minV) minV = pv;
      if (pv > maxV) maxV = pv;
    }

    const area = (maxU - minU) * (maxV - minV);
    if (area < minArea) {
      minArea = area;
      bestCorners = [
        { x: minU * ux + minV * vx, y: minU * uy + minV * vy },
        { x: maxU * ux + minV * vx, y: maxU * uy + minV * vy },
        { x: maxU * ux + maxV * vx, y: maxU * uy + maxV * vy },
        { x: minU * ux + maxV * vx, y: minU * uy + maxV * vy },
      ];
    }
  }
  return bestCorners;
}

function refineQuadFromEdges(rect, boundary, tol) {
  if (!rect) return null;
  const lines = [];

  for (let i = 0; i < 4; i++) {
    const a = rect[i];
    const b = rect[(i + 1) % 4];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len < 10) return null;
    const ux = dx / len;
    const uy = dy / len;

    const pts = [];
    for (const p of boundary) {
      const rx = p.x - a.x;
      const ry = p.y - a.y;
      const proj = rx * ux + ry * uy;
      if (proj < len * 0.14 || proj > len * 0.86) continue;
      const perp = Math.abs(rx * -uy + ry * ux);
      if (perp <= tol) {
        pts.push(p);
      }
    }

    if (pts.length >= 6) {
      lines.push(fitLinePCA(pts));
    } else {
      lines.push({ px: a.x, py: a.y, dx: ux, dy: uy });
    }
  }

  const corners = [];
  for (let i = 0; i < 4; i++) {
    const l1 = lines[(i + 3) % 4];
    const l2 = lines[i];
    const inter = intersectLines(l1, l2);
    if (!inter) return null;
    corners.push(inter);
  }
  return corners;
}

function fitLinePCA(pts) {
  let mx = 0, my = 0;
  for (const p of pts) {
    mx += p.x;
    my += p.y;
  }
  mx /= pts.length;
  my /= pts.length;

  let sxx = 0, syy = 0, sxy = 0;
  for (const p of pts) {
    const dx = p.x - mx;
    const dy = p.y - my;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }

  const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  return { px: mx, py: my, dx: Math.cos(angle), dy: Math.sin(angle) };
}

function intersectLines(l1, l2) {
  const det = l1.dx * -l2.dy - l1.dy * -l2.dx;
  if (Math.abs(det) < 1e-6) return null;
  const rx = l2.px - l1.px;
  const ry = l2.py - l1.py;
  const t = (rx * -l2.dy - ry * -l2.dx) / det;
  return { x: l1.px + t * l1.dx, y: l1.py + t * l1.dy };
}

function orderCorners(pts) {
  let cx = 0, cy = 0;
  for (const p of pts) {
    cx += p.x;
    cy += p.y;
  }
  cx /= pts.length;
  cy /= pts.length;

  const sorted = pts.slice().sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx));
  let bestIdx = 0;
  let bestSum = Infinity;
  for (let i = 0; i < sorted.length; i++) {
    const s = sorted[i].x + sorted[i].y;
    if (s < bestSum) {
      bestSum = s;
      bestIdx = i;
    }
  }
  const out = [];
  for (let i = 0; i < 4; i++) {
    out.push(sorted[(bestIdx + i) % 4]);
  }
  return out;
}

function polygonArea(pts) {
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const j = (i + 1) % pts.length;
    area += pts[i].x * pts[j].y - pts[j].x * pts[i].y;
  }
  return Math.abs(area) / 2;
}

function dist(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function computeHomography(src, dst) {
  const A = [];
  const B = [];
  for (let i = 0; i < 4; i++) {
    const sx = src[i].x;
    const sy = src[i].y;
    const dx = dst[i].x;
    const dy = dst[i].y;
    A.push([sx, sy, 1, 0, 0, 0, -dx * sx, -dx * sy]);
    B.push(dx);
    A.push([0, 0, 0, sx, sy, 1, -dy * sx, -dy * sy]);
    B.push(dy);
  }
  const h = solveLinear8(A, B);
  return [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
}

function solveLinear8(A, b) {
  const n = 8;
  const M = A.map((row, i) => [...row, b[i]]);

  for (let col = 0; col < n; col++) {
    let maxRow = col;
    for (let row = col + 1; row < n; row++) {
      if (Math.abs(M[row][col]) > Math.abs(M[maxRow][col])) {
        maxRow = row;
      }
    }
    [M[col], M[maxRow]] = [M[maxRow], M[col]];

    const pivot = M[col][col] || 1e-12;
    for (let j = col; j <= n; j++) M[col][j] /= pivot;

    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const factor = M[row][col];
      for (let j = col; j <= n; j++) {
        M[row][j] -= factor * M[col][j];
      }
    }
  }
  return M.map((row) => row[n]);
}
