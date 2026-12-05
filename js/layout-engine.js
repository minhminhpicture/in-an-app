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
    name: 'Trên – Dưới (Giữa)',
    desc: 'Chuẩn hồ sơ photo',
  },
  {
    id: 'vertical_top_half',
    name: 'Nửa trên (Chứng thực)',
    desc: 'Chừa chỗ lời chứng & dấu',
  },
  {
    id: 'side_by_side',
    name: 'Song song Trái–Phải',
    desc: 'Hợp A5 ngang / A4',
  },
  {
    id: 'two_sets',
    name: '2 bộ / trang',
    desc: 'Tiết kiệm giấy cắt đôi',
  },
];

function getBaseMmForCanvas(canvas, docMode) {
  if (!canvas) {
    return { w: BASE_CARD_MM.w, h: BASE_CARD_MM.h };
  }
  const ratio = canvas.width / Math.max(1, canvas.height);
  if (docMode === 'id_card') {
    return ratio >= 1
      ? { w: BASE_CARD_MM.w, h: BASE_CARD_MM.w / ratio }
      : { w: BASE_CARD_MM.w * ratio, h: BASE_CARD_MM.w };
  }
  // For A4/A5/Passport/Custom documents, use A5-ish base width/height so 1:1 fits cleanly,
  // or fit_single scales automatically to full printable page.
  const baseLong = docMode === 'paper_a4_a5' ? 148 : 110;
  return ratio >= 1
    ? { w: baseLong, h: baseLong / ratio }
    : { w: baseLong * ratio, h: baseLong };
}

/**
 * Computes exact millimeter placement for cards or documents on the selected page.
 */
export function computePageLayout(config, cards = {}) {
  const {
    paper = 'A4',
    orientation = 'portrait',
    layout = 'vertical_center',
    scale = 1.0,
    gapMm = 12,
    marginMm = 10,
    docMode = 'id_card',
  } = config;

  const basePaper = PAPER_SIZES_MM[paper] || PAPER_SIZES_MM.A4;
  const pageW = orientation === 'landscape' ? basePaper.h : basePaper.w;
  const pageH = orientation === 'landscape' ? basePaper.w : basePaper.h;

  const availW = pageW - marginMm * 2;
  const availH = pageH - marginMm * 2;

  const frontBase = getBaseMmForCanvas(cards.front, docMode);
  const backBase = getBaseMmForCanvas(cards.back || cards.front, docMode);

  // If non-ID document and only 1 image uploaded, or layout is 'fit_single', fit full page cleanly
  const isSingleDoc = (docMode !== 'id_card' && (!cards.front || !cards.back)) || layout === 'fit_single';

  if (isSingleDoc) {
    const activeCanvas = cards.front || cards.back;
    const base = getBaseMmForCanvas(activeCanvas, docMode);
    const maxScale = Math.min(availW / base.w, availH / base.h);
    const effectiveScale = maxScale;
    const docW = base.w * effectiveScale;
    const docH = base.h * effectiveScale;
    const side = cards.front ? 'front' : 'back';
    const label = side === 'front' ? 'MẶT TRƯỚC' : 'MẶT SAU';

    return {
      pageW,
      pageH,
      cardW: docW,
      cardH: docH,
      effectiveScale,
      wasClamped: false,
      isSingleDoc: true,
      items: [
        {
          side,
          label,
          x: (pageW - docW) / 2,
          y: (pageH - docH) / 2,
          w: docW,
          h: docH,
          isRounded: docMode === 'id_card',
        },
      ],
      cutLineY: null,
    };
  }

  let maxAllowedScale = scale;
  if (layout === 'vertical_center') {
    maxAllowedScale = Math.min(
      availW / Math.max(frontBase.w, backBase.w),
      (availH - gapMm) / (frontBase.h + backBase.h)
    );
  } else if (layout === 'vertical_top_half') {
    // Keep top region clean and leave >= 75mm bottom space on A4 for certification stamp (5x7 cm)
    const reservedBottom = pageH >= 250 ? 85 : pageH * 0.44;
    const topRegionH = pageH - reservedBottom - marginMm;
    maxAllowedScale = Math.min(
      availW / Math.max(frontBase.w, backBase.w),
      (topRegionH - gapMm) / (frontBase.h + backBase.h)
    );
  } else if (layout === 'side_by_side') {
    maxAllowedScale = Math.min(
      (availW - gapMm) / (frontBase.w + backBase.w),
      availH / Math.max(frontBase.h, backBase.h)
    );
  } else if (layout === 'two_sets') {
    maxAllowedScale = Math.min(
      (availW - gapMm) / (frontBase.w + backBase.w),
      (availH - gapMm * 2.5) / (Math.max(frontBase.h, backBase.h) * 2)
    );
  }

  const effectiveScale = Math.min(scale, Math.max(0.35, maxAllowedScale));
  const wasClamped = effectiveScale < scale - 0.005;

  const fw = frontBase.w * effectiveScale;
  const fh = frontBase.h * effectiveScale;
  const bw = backBase.w * effectiveScale;
  const bh = backBase.h * effectiveScale;
  const isRounded = docMode === 'id_card';

  const items = [];
  let cutLineY = null;

  if (layout === 'vertical_center') {
    const totalH = fh + bh + gapMm;
    const startY = (pageH - totalH) / 2;
    items.push({ side: 'front', label: 'MẶT TRƯỚC', x: (pageW - fw) / 2, y: startY, w: fw, h: fh, isRounded });
    items.push({ side: 'back', label: 'MẶT SAU', x: (pageW - bw) / 2, y: startY + fh + gapMm, w: bw, h: bh, isRounded });
  } else if (layout === 'vertical_top_half') {
    const totalH = fh + bh + gapMm;
    const reservedBottom = pageH >= 250 ? 85 : pageH * 0.44;
    const topZoneH = pageH - reservedBottom;
    const startY = Math.max(marginMm + 4, (topZoneH - totalH) / 2);
    items.push({ side: 'front', label: 'MẶT TRƯỚC', x: (pageW - fw) / 2, y: startY, w: fw, h: fh, isRounded });
    items.push({ side: 'back', label: 'MẶT SAU', x: (pageW - bw) / 2, y: startY + fh + gapMm, w: bw, h: bh, isRounded });
    cutLineY = pageH / 2;
  } else if (layout === 'side_by_side') {
    const totalW = fw + bw + gapMm;
    const rowH = Math.max(fh, bh);
    const startX = (pageW - totalW) / 2;
    const baseY = (pageH - rowH) / 2;
    items.push({ side: 'front', label: 'MẶT TRƯỚC', x: startX, y: baseY + (rowH - fh) / 2, w: fw, h: fh, isRounded });
    items.push({ side: 'back', label: 'MẶT SAU', x: startX + fw + gapMm, y: baseY + (rowH - bh) / 2, w: bw, h: bh, isRounded });
  } else if (layout === 'two_sets') {
    const totalW = fw + bw + gapMm;
    const rowH = Math.max(fh, bh);
    const startX = (pageW - totalW) / 2;
    const halfH = pageH / 2;
    const topY = (halfH - rowH) / 2;
    const botY = halfH + (halfH - rowH) / 2;
    items.push({ side: 'front', label: 'MẶT TRƯỚC', x: startX, y: topY + (rowH - fh) / 2, w: fw, h: fh, isRounded });
    items.push({ side: 'back', label: 'MẶT SAU', x: startX + fw + gapMm, y: topY + (rowH - bh) / 2, w: bw, h: bh, isRounded });
    items.push({ side: 'front', label: 'MẶT TRƯỚC', x: startX, y: botY + (rowH - fh) / 2, w: fw, h: fh, isRounded });
    items.push({ side: 'back', label: 'MẶT SAU', x: startX + fw + gapMm, y: botY + (rowH - bh) / 2, w: bw, h: bh, isRounded });
    cutLineY = halfH;
  }

  return {
    pageW,
    pageH,
    cardW: fw,
    cardH: fh,
    effectiveScale,
    wasClamped,
    isSingleDoc: false,
    items,
    cutLineY,
  };
}

/**
 * Renders the full page layout onto a canvas at specified DPI (e.g. 120 for preview, 300 for PDF/Print).
 */
export function renderPageCanvas(config, cards, dpi = 150) {
  const layoutInfo = computePageLayout(config, cards);
  const pxPerMm = dpi / 25.4;

  const canvasW = Math.round(layoutInfo.pageW * pxPerMm);
  const canvasH = Math.round(layoutInfo.pageH * pxPerMm);

  const canvas = document.createElement('canvas');
  canvas.width = canvasW;
  canvas.height = canvasH;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvasW, canvasH);

  const {
    showLabels = false,
    showBorder = true,
    showCutGuides = true,
    showStampZone = false,
    isExport = false,
    docMode = 'id_card',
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

  // Preview-only certification stamp box (50x70 mm bottom-right guide per NĐ 23/2015)
  if (!isExport && showStampZone && config.layout === 'vertical_top_half' && layoutInfo.pageH >= 250) {
    const stampW = 70 * pxPerMm;
    const stampH = 50 * pxPerMm;
    const sx = (layoutInfo.pageW - 18) * pxPerMm - stampW;
    const sy = (layoutInfo.pageH - 18) * pxPerMm - stampH;
    ctx.save();
    ctx.fillStyle = 'rgba(37, 99, 235, 0.04)';
    ctx.strokeStyle = '#93c5fd';
    ctx.lineWidth = Math.max(1, 0.3 * pxPerMm);
    ctx.setLineDash([3 * pxPerMm, 2 * pxPerMm]);
    ctx.fillRect(sx, sy, stampW, stampH);
    ctx.strokeRect(sx, sy, stampW, stampH);
    ctx.setLineDash([]);
    ctx.fillStyle = '#3b82f6';
    ctx.font = `600 ${Math.round(3.0 * pxPerMm)}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Vùng lời chứng & đóng dấu (~5×7 cm)', sx + stampW / 2, sy + stampH / 2 - 2.4 * pxPerMm);
    ctx.font = `400 ${Math.round(2.5 * pxPerMm)}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
    ctx.fillText('(Chỉ hiển thị xem trước, không in ra)', sx + stampW / 2, sy + stampH / 2 + 2.8 * pxPerMm);
    ctx.restore();
  }

  for (const item of layoutInfo.items) {
    const x = item.x * pxPerMm;
    const y = item.y * pxPerMm;
    const w = item.w * pxPerMm;
    const h = item.h * pxPerMm;
    const radius = item.isRounded ? w * 0.037 : 0;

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
      if (radius > 0) {
        roundRectPath(ctx, x, y, w, h, radius);
        ctx.clip();
      }
      ctx.drawImage(cardCanvas, x, y, w, h);
      ctx.restore();

      if (showBorder) {
        ctx.save();
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = Math.max(1, 0.22 * pxPerMm);
        if (radius > 0) {
          roundRectPath(ctx, x, y, w, h, radius);
          ctx.stroke();
        } else {
          ctx.strokeRect(x, y, w, h);
        }
        ctx.restore();
      }
    } else if (!isExport) {
      ctx.save();
      ctx.fillStyle = '#f8fafc';
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = Math.max(1.5, 0.35 * pxPerMm);
      ctx.setLineDash([3 * pxPerMm, 2.5 * pxPerMm]);
      if (radius > 0) {
        roundRectPath(ctx, x, y, w, h, radius);
        ctx.fill();
        ctx.stroke();
      } else {
        ctx.fillRect(x, y, w, h);
        ctx.strokeRect(x, y, w, h);
      }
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

    if (showCutGuides && cardCanvas && docMode === 'id_card') {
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
