import { roundRectPath } from './card-detector.js';

export const PAPER_SIZES_MM = {
  A4: { w: 210, h: 297, label: 'A4 (210 × 297 mm)' },
  A5: { w: 148, h: 210, label: 'A5 (148 × 210 mm)' },
};

export const BASE_CARD_MM = {
  w: 85.6,
  h: 53.98,
};

export const LAYOUT_PRESETS = [
  {
    id: 'vertical_center',
    name: 'Trên – Dưới (Giữa trang)',
    desc: 'Chuẩn photo 2 mặt căn giữa trang, rõ ràng',
  },
  {
    id: 'vertical_top_half',
    name: 'Nửa trên trang (Chừa chỗ ký)',
    desc: 'Gọn nửa trên tờ giấy, chừa nửa dưới viết/ký tên',
  },
  {
    id: 'side_by_side',
    name: 'Song song (Trái – Phải)',
    desc: 'Mặt trước bên trái, mặt sau bên phải',
  },
  {
    id: 'two_sets',
    name: '2 bộ / trang (Tiết kiệm giấy)',
    desc: 'In 2 bản trên cùng 1 trang để cắt đôi',
  },
];

/**
 * Computes exact millimeter placement for cards on the selected page.
 */
export function computePageLayout(config) {
  const {
    paper = 'A4',
    orientation = 'portrait',
    layout = 'vertical_center',
    scale = 1.0,
    gapMm = 12,
    marginMm = 10,
  } = config;

  const basePaper = PAPER_SIZES_MM[paper] || PAPER_SIZES_MM.A4;
  const pageW = orientation === 'landscape' ? basePaper.h : basePaper.w;
  const pageH = orientation === 'landscape' ? basePaper.w : basePaper.h;

  const availW = pageW - marginMm * 2;
  const availH = pageH - marginMm * 2;

  const rawW = BASE_CARD_MM.w * scale;
  const rawH = BASE_CARD_MM.h * scale;

  let maxAllowedScale = scale;
  if (layout === 'vertical_center') {
    maxAllowedScale = Math.min(availW / BASE_CARD_MM.w, (availH - gapMm) / (BASE_CARD_MM.h * 2));
  } else if (layout === 'vertical_top_half') {
    const halfAvailH = pageH * 0.5 - marginMm * 1.5;
    maxAllowedScale = Math.min(availW / BASE_CARD_MM.w, (halfAvailH - gapMm) / (BASE_CARD_MM.h * 2));
  } else if (layout === 'side_by_side') {
    maxAllowedScale = Math.min((availW - gapMm) / (BASE_CARD_MM.w * 2), availH / BASE_CARD_MM.h);
  } else if (layout === 'two_sets') {
    // Prefer 2 rows of side-by-side if wide enough, else 2x2 grid
    maxAllowedScale = Math.min(
      (availW - gapMm) / (BASE_CARD_MM.w * 2),
      (availH - gapMm * 2.5) / (BASE_CARD_MM.h * 2)
    );
  }

  const effectiveScale = Math.min(scale, Math.max(0.4, maxAllowedScale));
  const wasClamped = effectiveScale < scale - 0.005;
  const cardW = BASE_CARD_MM.w * effectiveScale;
  const cardH = BASE_CARD_MM.h * effectiveScale;

  const items = [];
  let cutLineY = null;

  if (layout === 'vertical_center') {
    const totalH = cardH * 2 + gapMm;
    const startX = (pageW - cardW) / 2;
    const startY = (pageH - totalH) / 2;
    items.push({ side: 'front', label: 'MẶT TRƯỚC', x: startX, y: startY, w: cardW, h: cardH });
    items.push({ side: 'back', label: 'MẶT SAU', x: startX, y: startY + cardH + gapMm, w: cardW, h: cardH });
  } else if (layout === 'vertical_top_half') {
    const totalH = cardH * 2 + gapMm;
    const halfH = pageH / 2;
    const startX = (pageW - cardW) / 2;
    const startY = Math.max(marginMm, (halfH - totalH) / 2);
    items.push({ side: 'front', label: 'MẶT TRƯỚC', x: startX, y: startY, w: cardW, h: cardH });
    items.push({ side: 'back', label: 'MẶT SAU', x: startX, y: startY + cardH + gapMm, w: cardW, h: cardH });
    cutLineY = halfH;
  } else if (layout === 'side_by_side') {
    const totalW = cardW * 2 + gapMm;
    const startX = (pageW - totalW) / 2;
    const startY = (pageH - cardH) / 2;
    items.push({ side: 'front', label: 'MẶT TRƯỚC', x: startX, y: startY, w: cardW, h: cardH });
    items.push({ side: 'back', label: 'MẶT SAU', x: startX + cardW + gapMm, y: startY, w: cardW, h: cardH });
  } else if (layout === 'two_sets') {
    const totalW = cardW * 2 + gapMm;
    const startX = (pageW - totalW) / 2;
    const halfH = pageH / 2;
    const topY = (halfH - cardH) / 2;
    const botY = halfH + (halfH - cardH) / 2;
    items.push({ side: 'front', label: 'MẶT TRƯỚC', x: startX, y: topY, w: cardW, h: cardH });
    items.push({ side: 'back', label: 'MẶT SAU', x: startX + cardW + gapMm, y: topY, w: cardW, h: cardH });
    items.push({ side: 'front', label: 'MẶT TRƯỚC', x: startX, y: botY, w: cardW, h: cardH });
    items.push({ side: 'back', label: 'MẶT SAU', x: startX + cardW + gapMm, y: botY, w: cardW, h: cardH });
    cutLineY = halfH;
  }

  return {
    pageW,
    pageH,
    cardW,
    cardH,
    rawW,
    rawH,
    effectiveScale,
    wasClamped,
    items,
    cutLineY,
  };
}

/**
 * Renders the full page layout onto a canvas at specified DPI (e.g. 120 for preview, 300 for PDF/Print).
 */
export function renderPageCanvas(config, cards, dpi = 150) {
  const layoutInfo = computePageLayout(config);
  const pxPerMm = dpi / 25.4;

  const canvasW = Math.round(layoutInfo.pageW * pxPerMm);
  const canvasH = Math.round(layoutInfo.pageH * pxPerMm);

  const canvas = document.createElement('canvas');
  canvas.width = canvasW;
  canvas.height = canvasH;
  const ctx = canvas.getContext('2d');

  // Pure white paper background
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvasW, canvasH);

  const {
    showLabels = false,
    showBorder = true,
    showCutGuides = true,
    isExport = false,
  } = config;

  // Optional dashed fold/cut line at half page
  if (showCutGuides && layoutInfo.cutLineY !== null) {
    const yPx = layoutInfo.cutLineY * pxPerMm;
    ctx.save();
    ctx.strokeStyle = isExport ? '#cbd5e1' : '#94a3b8';
    ctx.lineWidth = Math.max(1, 0.25 * pxPerMm);
    ctx.setLineDash([4 * pxPerMm, 3 * pxPerMm]);
    ctx.beginPath();
    ctx.moveTo(8 * pxPerMm, yPx);
    ctx.lineTo(canvasW - 8 * pxPerMm, yPx);
    ctx.stroke();
    ctx.restore();
  }

  for (const item of layoutInfo.items) {
    const x = item.x * pxPerMm;
    const y = item.y * pxPerMm;
    const w = item.w * pxPerMm;
    const h = item.h * pxPerMm;
    const radius = w * 0.037; // ID-1 rounded corner

    const cardCanvas = item.side === 'front' ? cards.front : cards.back;

    if (showLabels) {
      ctx.save();
      ctx.fillStyle = '#475569';
      ctx.font = `600 ${Math.round(2.9 * pxPerMm)}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText(item.label, x + w / 2, y - 1.5 * pxPerMm);
      ctx.restore();
    }

    if (cardCanvas) {
      ctx.save();
      roundRectPath(ctx, x, y, w, h, radius);
      ctx.clip();
      ctx.drawImage(cardCanvas, x, y, w, h);
      ctx.restore();

      if (showBorder) {
        ctx.save();
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = Math.max(1, 0.22 * pxPerMm);
        roundRectPath(ctx, x, y, w, h, radius);
        ctx.stroke();
        ctx.restore();
      }
    } else if (!isExport) {
      // Preview placeholder when side hasn't been uploaded yet
      ctx.save();
      ctx.fillStyle = '#f8fafc';
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = Math.max(1.5, 0.35 * pxPerMm);
      ctx.setLineDash([3 * pxPerMm, 2.5 * pxPerMm]);
      roundRectPath(ctx, x, y, w, h, radius);
      ctx.fill();
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = '#64748b';
      ctx.font = `600 ${Math.round(3.6 * pxPerMm)}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(item.label, x + w / 2, y + h / 2 - 2.5 * pxPerMm);

      ctx.fillStyle = '#94a3b8';
      ctx.font = `400 ${Math.round(2.7 * pxPerMm)}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
      ctx.fillText('Chưa tải ảnh lên', x + w / 2, y + h / 2 + 3.2 * pxPerMm);
      ctx.restore();
    }

    // Subtle corner crop marks if cut guides enabled and card exists
    if (showCutGuides && cardCanvas) {
      drawCropMarks(ctx, x, y, w, h, pxPerMm);
    }
  }

  return { canvas, layoutInfo };
}

function drawCropMarks(ctx, x, y, w, h, pxPerMm) {
  const offset = 1.2 * pxPerMm;
  const len = 2.6 * pxPerMm;
  ctx.save();
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = Math.max(1, 0.18 * pxPerMm);

  const corners = [
    [x, y, -1, -1],
    [x + w, y, 1, -1],
    [x + w, y + h, 1, 1],
    [x, y + h, -1, 1],
  ];

  ctx.beginPath();
  for (const [cx, cy, sx, sy] of corners) {
    ctx.moveTo(cx + sx * offset, cy);
    ctx.lineTo(cx + sx * (offset + len), cy);
    ctx.moveTo(cx, cy + sy * offset);
    ctx.lineTo(cx, cy + sy * (offset + len));
  }
  ctx.stroke();
  ctx.restore();
}
