import {
  loadImageFromFile,
  detectCardCorners,
  classifyQuad,
  warpAndEnhanceCard,
} from './card-detector.js';
import {
  PAPER_SIZES_MM,
  computePageLayout,
  renderPageCanvas,
} from './layout-engine.js';
import {
  buildPdfFromCanvas,
  triggerDownload,
} from './pdf-exporter.js';

const state = {
  cards: {
    front: null, // { img, corners, confidence, docType, rotationDeg, processedCanvas }
    back: null,
  },
  config: {
    docModeSelection: 'auto', // 'auto' | 'id_card' | 'paper_a4_a5'
    paper: 'A4',
    orientation: 'portrait',
    layout: 'vertical_center',
    scale: 1.0,
    gapMm: 12,
    filter: 'original',
    brightness: 0,
    contrast: 0,
    showBorder: true,
    showLabels: false,
    showCutGuides: true,
    showStampZone: true,
  },
  modal: {
    side: null,
    draftCorners: null,
    draftRotation: 0,
    draggingIdx: -1,
  },
};

const els = {
  multiInput: document.getElementById('multiInput'),
  btnSwapSides: document.getElementById('btnSwapSides'),
  btnPrint: document.getElementById('btnPrint'),
  btnDownloadPng: document.getElementById('btnDownloadPng'),
  btnDownloadPdf: document.getElementById('btnDownloadPdf'),
  btnMobilePrint: document.getElementById('btnMobilePrint'),
  btnMobilePng: document.getElementById('btnMobilePng'),
  btnMobilePdf: document.getElementById('btnMobilePdf'),
  btnMobileGoPreview: document.getElementById('btnMobileGoPreview'),
  mobileTabBadge: document.getElementById('mobileTabBadge'),
  workspace: document.querySelector('.workspace'),
  btnResetEnhance: document.getElementById('btnResetEnhance'),
  rangeBrightness: document.getElementById('rangeBrightness'),
  rangeContrast: document.getElementById('rangeContrast'),
  valBrightness: document.getElementById('valBrightness'),
  valContrast: document.getElementById('valContrast'),
  rangeGap: document.getElementById('rangeGap'),
  valGap: document.getElementById('valGap'),
  chkBorder: document.getElementById('chkBorder'),
  chkLabels: document.getElementById('chkLabels'),
  chkGuides: document.getElementById('chkGuides'),
  chkStampZone: document.getElementById('chkStampZone'),
  docTypeDetected: document.getElementById('docTypeDetected'),
  btnCertPreset: document.getElementById('btnCertPreset'),
  btnRulesGuide: document.getElementById('btnRulesGuide'),
  btnRulesGuideMobile: document.getElementById('btnRulesGuideMobile'),
  rulesModal: document.getElementById('rulesModal'),
  btnCloseRules: document.getElementById('btnCloseRules'),
  btnRulesOk: document.getElementById('btnRulesOk'),
  btnRulesApplyCert: document.getElementById('btnRulesApplyCert'),
  previewCanvas: document.getElementById('previewCanvas'),
  paperSheet: document.getElementById('paperSheet'),
  metaPaper: document.getElementById('metaPaper'),
  metaCardSize: document.getElementById('metaCardSize'),
  metaWarning: document.getElementById('metaWarning'),
  printImage: document.getElementById('printImage'),
  cornerModal: document.getElementById('cornerModal'),
  cornerStage: document.getElementById('cornerStage'),
  cornerCanvas: document.getElementById('cornerCanvas'),
  cornerPolygon: document.getElementById('cornerPolygon'),
  btnCloseModal: document.getElementById('btnCloseModal'),
  btnModalCancel: document.getElementById('btnModalCancel'),
  btnModalAuto: document.getElementById('btnModalAuto'),
  btnModalFull: document.getElementById('btnModalFull'),
  btnModalRotate: document.getElementById('btnModalRotate'),
  btnModalApply: document.getElementById('btnModalApply'),
};

function init() {
  bindUploadSlots();
  bindControls();
  bindModal();
  renderAll();
}

function bindUploadSlots() {
  for (const side of ['front', 'back']) {
    const cap = side === 'front' ? 'Front' : 'Back';
    const dropEl = document.getElementById(`drop${cap}`);
    const inputEl = document.getElementById(`input${cap}`);
    const emptyEl = document.getElementById(`empty${cap}`);

    emptyEl.addEventListener('click', () => inputEl.click());
    inputEl.addEventListener('change', async (e) => {
      const files = Array.from(e.target.files || []);
      if (files.length >= 2) {
        await handleFileUpload('front', files[0]);
        await handleFileUpload('back', files[1]);
      } else if (files.length === 1) {
        await handleFileUpload(side, files[0]);
      }
      inputEl.value = '';
    });

    dropEl.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropEl.classList.add('dragover');
    });
    dropEl.addEventListener('dragleave', () => {
      dropEl.classList.remove('dragover');
    });
    dropEl.addEventListener('drop', async (e) => {
      e.preventDefault();
      dropEl.classList.remove('dragover');
      const files = Array.from(e.dataTransfer?.files || []).filter((f) => f.type.startsWith('image/'));
      if (files.length >= 2) {
        await handleFileUpload('front', files[0]);
        await handleFileUpload('back', files[1]);
      } else if (files.length === 1) {
        await handleFileUpload(side, files[0]);
      }
    });
  }

  // Action buttons inside filled slots
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('.mini-btn');
    if (!btn) return;
    const { action, side } = btn.dataset;
    if (!side) return;
    if (action === 'replace') {
      const cap = side === 'front' ? 'Front' : 'Back';
      document.getElementById(`input${cap}`).click();
    } else if (action === 'rotate') {
      if (!state.cards[side]) return;
      state.cards[side].rotationDeg = (state.cards[side].rotationDeg + 90) % 360;
      reprocessSide(side);
      renderAll();
    } else if (action === 'edit') {
      openCornerModal(side);
    }
  });

  els.multiInput.addEventListener('change', async (e) => {
    const files = Array.from(e.target.files || []);
    if (files[0]) await handleFileUpload('front', files[0]);
    if (files[1]) await handleFileUpload('back', files[1]);
    els.multiInput.value = '';
  });

  els.btnSwapSides.addEventListener('click', () => {
    const tmp = state.cards.front;
    state.cards.front = state.cards.back;
    state.cards.back = tmp;
    renderAll();
  });
}

async function handleFileUpload(side, file) {
  try {
    const img = await loadImageFromFile(file);
    const detection = detectCardCorners(img);
    // If ID card was photographed vertically, rotate 90deg automatically to landscape
    const initialRotation = detection.isPortraitCard ? 90 : 0;

    state.cards[side] = {
      img,
      corners: detection.corners,
      confidence: detection.confidence,
      docType: detection.docType,
      rotationDeg: initialRotation,
      processedCanvas: null,
    };

    // Smart auto-layout suggestion when uploading A4/A5/Passport single sheet
    if (state.config.docModeSelection === 'auto') {
      const effectiveDocMode = getEffectiveDocMode();
      if (effectiveDocMode !== 'id_card' && (!state.cards.front || !state.cards.back)) {
        state.config.layout = 'fit_single';
        syncLayoutButtons();
      } else if (effectiveDocMode === 'id_card' && state.config.layout === 'fit_single') {
        state.config.layout = 'vertical_center';
        syncLayoutButtons();
      }
    }

    reprocessSide(side);
    renderAll();
  } catch (err) {
    console.error('Không đọc được tệp ảnh:', err);
    alert('Không thể đọc tệp ảnh này. Vui lòng thử ảnh JPG hoặc PNG.');
  }
}

function getEffectiveDocMode() {
  if (state.config.docModeSelection !== 'auto') {
    return state.config.docModeSelection;
  }
  const fType = state.cards.front?.docType;
  const bType = state.cards.back?.docType;
  if (fType === 'id_card' || bType === 'id_card') return 'id_card';
  if (fType === 'paper_a4_a5' || bType === 'paper_a4_a5') return 'paper_a4_a5';
  if (fType === 'custom' || bType === 'custom') return 'custom';
  return 'id_card';
}

function reprocessSide(side) {
  const card = state.cards[side];
  if (!card) return;
  const effectiveDocMode = getEffectiveDocMode();
  card.processedCanvas = warpAndEnhanceCard(card.img, card.corners, {
    rotationDeg: card.rotationDeg,
    filter: state.config.filter,
    brightness: state.config.brightness,
    contrast: state.config.contrast,
    docMode: effectiveDocMode,
    targetWidth: 1284,
  });
}

function reprocessAllCards() {
  if (state.cards.front) reprocessSide('front');
  if (state.cards.back) reprocessSide('back');
}

function bindControls() {
  // Filter segmented buttons
  document.querySelectorAll('[data-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-filter]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.config.filter = btn.dataset.filter;
      reprocessAllCards();
      renderAll();
    });
  });

  els.rangeBrightness.addEventListener('input', () => {
    state.config.brightness = Number(els.rangeBrightness.value);
    els.valBrightness.textContent = String(state.config.brightness);
    reprocessAllCards();
    renderAll();
  });

  els.rangeContrast.addEventListener('input', () => {
    state.config.contrast = Number(els.rangeContrast.value);
    els.valContrast.textContent = String(state.config.contrast);
    reprocessAllCards();
    renderAll();
  });

  els.btnResetEnhance.addEventListener('click', () => {
    state.config.filter = 'original';
    state.config.brightness = 0;
    state.config.contrast = 0;
    els.rangeBrightness.value = '0';
    els.rangeContrast.value = '0';
    els.valBrightness.textContent = '0';
    els.valContrast.textContent = '0';
    document.querySelectorAll('[data-filter]').forEach((b) => {
      b.classList.toggle('active', b.dataset.filter === 'original');
    });
    reprocessAllCards();
    renderAll();
  });

  // Paper size
  document.querySelectorAll('[data-paper]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-paper]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.config.paper = btn.dataset.paper;
      // Helpful smart default: A5 works great horizontally for side-by-side, keep user's choice
      renderAll();
    });
  });

  // Orientation
  document.querySelectorAll('[data-orient]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-orient]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.config.orientation = btn.dataset.orient;
      renderAll();
    });
  });

  // Layout presets
  document.querySelectorAll('[data-layout]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-layout]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.config.layout = btn.dataset.layout;
      renderAll();
    });
  });

  // Card scale
  document.querySelectorAll('[data-scale]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-scale]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.config.scale = Number(btn.dataset.scale);
      renderAll();
    });
  });

  els.rangeGap.addEventListener('input', () => {
    state.config.gapMm = Number(els.rangeGap.value);
    els.valGap.textContent = `${state.config.gapMm} mm`;
    renderAll();
  });

  els.chkBorder.addEventListener('change', () => {
    state.config.showBorder = els.chkBorder.checked;
    renderAll();
  });

  els.chkLabels.addEventListener('change', () => {
    state.config.showLabels = els.chkLabels.checked;
    renderAll();
  });

  els.chkGuides.addEventListener('change', () => {
    state.config.showCutGuides = els.chkGuides.checked;
    renderAll();
  });

  els.chkStampZone?.addEventListener('change', () => {
    state.config.showStampZone = els.chkStampZone.checked;
    renderAll();
  });

  // Document type mode selector
  document.querySelectorAll('[data-doc-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-doc-mode]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.config.docModeSelection = btn.dataset.docMode;
      reprocessAllCards();
      renderAll();
    });
  });

  // 1-click Vietnam Certification Preset (NĐ 23/2015 & 07/2025)
  els.btnCertPreset?.addEventListener('click', applyCertA4Preset);

  // Vietnam Rules Modal
  const openRules = () => els.rulesModal?.classList.remove('hidden');
  const closeRules = () => els.rulesModal?.classList.add('hidden');
  els.btnRulesGuide?.addEventListener('click', openRules);
  els.btnRulesGuideMobile?.addEventListener('click', openRules);
  els.btnCloseRules?.addEventListener('click', closeRules);
  els.btnRulesOk?.addEventListener('click', closeRules);
  els.rulesModal?.querySelector('.modal-backdrop')?.addEventListener('click', closeRules);
  els.btnRulesApplyCert?.addEventListener('click', () => {
    applyCertA4Preset();
    closeRules();
  });

  // Exports (Desktop + Mobile Sticky Bar)
  els.btnDownloadPdf.addEventListener('click', handleDownloadPdf);
  els.btnDownloadPng.addEventListener('click', handleDownloadPng);
  els.btnPrint.addEventListener('click', handlePrint);
  els.btnMobilePdf?.addEventListener('click', handleDownloadPdf);
  els.btnMobilePng?.addEventListener('click', handleDownloadPng);
  els.btnMobilePrint?.addEventListener('click', handlePrint);

  // Mobile Tab Switcher (edit <-> preview)
  document.querySelectorAll('[data-mobile-tab]').forEach((tab) => {
    tab.addEventListener('click', () => setMobileTab(tab.dataset.mobileTab));
  });
  els.btnMobileGoPreview?.addEventListener('click', () => setMobileTab('preview'));
}

function setMobileTab(tabName) {
  if (!els.workspace) return;
  els.workspace.dataset.mobileView = tabName;
  document.querySelectorAll('[data-mobile-tab]').forEach((t) => {
    t.classList.toggle('active', t.dataset.mobileTab === tabName);
  });
  if (tabName === 'preview') {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
}

function syncLayoutButtons() {
  document.querySelectorAll('[data-layout]').forEach((b) => {
    b.classList.toggle('active', b.dataset.layout === state.config.layout);
  });
}

function applyCertA4Preset() {
  state.config.paper = 'A4';
  state.config.orientation = 'portrait';
  state.config.layout = 'vertical_top_half';
  state.config.scale = 1.0;
  state.config.gapMm = 12;
  state.config.showBorder = true;
  state.config.showLabels = false;
  state.config.showStampZone = true;

  document.querySelectorAll('[data-paper]').forEach((b) => b.classList.toggle('active', b.dataset.paper === 'A4'));
  document.querySelectorAll('[data-orient]').forEach((b) => b.classList.toggle('active', b.dataset.orient === 'portrait'));
  syncLayoutButtons();
  document.querySelectorAll('[data-scale]').forEach((b) => b.classList.toggle('active', Number(b.dataset.scale) === 1));
  els.rangeGap.value = '12';
  els.valGap.textContent = '12 mm';
  els.chkBorder.checked = true;
  els.chkLabels.checked = false;
  if (els.chkStampZone) els.chkStampZone.checked = true;

  renderAll();
}

function renderAll() {
  renderDocTypeBadge();
  renderSlotThumbnails();
  renderPreviewPage();
  updateExportButtons();
}

function renderDocTypeBadge() {
  if (!els.docTypeDetected) return;
  const hasCards = state.cards.front || state.cards.back;
  const mode = getEffectiveDocMode();
  if (!hasCards && state.config.docModeSelection === 'auto') {
    els.docTypeDetected.textContent = 'Nhận diện tự động';
    return;
  }
  const labels = {
    id_card: 'Thẻ ID-1 (85.6 × 54 mm)',
    paper_a4_a5: 'Giấy tờ A4/A5 / Hộ chiếu',
    custom: 'Tài liệu tỷ lệ tự do',
  };
  const prefix = state.config.docModeSelection === 'auto' ? 'Tự nhận diện: ' : 'Đang chọn: ';
  els.docTypeDetected.textContent = prefix + (labels[mode] || 'Thẻ ID-1');
}

function renderSlotThumbnails() {
  for (const side of ['front', 'back']) {
    const cap = side === 'front' ? 'Front' : 'Back';
    const dropEl = document.getElementById(`drop${cap}`);
    const emptyEl = document.getElementById(`empty${cap}`);
    const filledEl = document.getElementById(`filled${cap}`);
    const thumbEl = document.getElementById(`thumb${cap}`);
    const badgeEl = document.getElementById(`badge${cap}`);

    const card = state.cards[side];
    if (!card || !card.processedCanvas) {
      dropEl.classList.remove('has-file');
      emptyEl.classList.remove('hidden');
      filledEl.classList.add('hidden');
    } else {
      dropEl.classList.add('has-file');
      emptyEl.classList.add('hidden');
      filledEl.classList.remove('hidden');
      thumbEl.src = card.processedCanvas.toDataURL('image/jpeg', 0.85);
      if (card.confidence === 'fallback') {
        badgeEl.textContent = 'Cần kiểm tra góc';
        badgeEl.classList.add('warn');
      } else {
        badgeEl.textContent = 'Đã tự căn khung';
        badgeEl.classList.remove('warn');
      }
    }
  }
}

function renderPreviewPage() {
  const cardsForRender = {
    front: state.cards.front?.processedCanvas || null,
    back: state.cards.back?.processedCanvas || null,
  };
  const docMode = getEffectiveDocMode();

  const { canvas, layoutInfo } = renderPageCanvas(
    { ...state.config, docMode, isExport: false },
    cardsForRender,
    120
  );

  const preview = els.previewCanvas;
  preview.width = canvas.width;
  preview.height = canvas.height;
  preview.getContext('2d').drawImage(canvas, 0, 0);

  // Size paper sheet nicely within viewport while keeping true aspect ratio
  const isLandscape = layoutInfo.pageW > layoutInfo.pageH;
  const maxWidthPx = isLandscape ? 780 : 540;
  els.paperSheet.style.width = `${maxWidthPx}px`;
  els.paperSheet.style.aspectRatio = `${layoutInfo.pageW} / ${layoutInfo.pageH}`;

  const orientLabel = state.config.orientation === 'landscape' ? 'Ngang' : 'Dọc';
  els.metaPaper.textContent = `${state.config.paper} ${orientLabel} (${layoutInfo.pageW} × ${layoutInfo.pageH} mm)`;
  if (els.mobileTabBadge) {
    els.mobileTabBadge.textContent = `${state.config.paper} ${orientLabel}`;
  }

  const pct = Math.round(layoutInfo.effectiveScale * 100);
  els.metaCardSize.textContent = `Mỗi mặt: ${layoutInfo.cardW.toFixed(1)} × ${layoutInfo.cardH.toFixed(1)} mm (${pct}%)`;

  if (layoutInfo.wasClamped) {
    els.metaWarning.textContent = `Đã tự thu còn ${pct}% để vừa lề giấy`;
    els.metaWarning.classList.remove('hidden');
  } else {
    els.metaWarning.classList.add('hidden');
  }
}

function updateExportButtons() {
  const hasAny = Boolean(state.cards.front || state.cards.back);
  els.btnDownloadPdf.disabled = !hasAny;
  els.btnDownloadPng.disabled = !hasAny;
  els.btnPrint.disabled = !hasAny;
  if (els.btnMobilePdf) els.btnMobilePdf.disabled = !hasAny;
  if (els.btnMobilePng) els.btnMobilePng.disabled = !hasAny;
  if (els.btnMobilePrint) els.btnMobilePrint.disabled = !hasAny;
}

function renderExportCanvas(dpi = 300) {
  const cardsForRender = {
    front: state.cards.front?.processedCanvas || null,
    back: state.cards.back?.processedCanvas || null,
  };
  const docMode = getEffectiveDocMode();
  return renderPageCanvas({ ...state.config, docMode, isExport: true }, cardsForRender, dpi);
}

function handleDownloadPdf() {
  const { canvas, layoutInfo } = renderExportCanvas(300);
  const blob = buildPdfFromCanvas(canvas, layoutInfo.pageW, layoutInfo.pageH);
  const filename = `cccd-${state.config.paper.toLowerCase()}-${state.config.orientation}.pdf`;
  triggerDownload(blob, filename);
}

function handleDownloadPng() {
  const { canvas } = renderExportCanvas(300);
  canvas.toBlob((blob) => {
    if (!blob) return;
    const filename = `cccd-${state.config.paper.toLowerCase()}-${state.config.orientation}.png`;
    triggerDownload(blob, filename);
  }, 'image/png');
}

function handlePrint() {
  const { canvas } = renderExportCanvas(300);
  const dataUrl = canvas.toDataURL('image/png');

  // Inject dynamic @page rule matching selected paper size & orientation
  let styleTag = document.getElementById('dynamicPrintPageStyle');
  if (!styleTag) {
    styleTag = document.createElement('style');
    styleTag.id = 'dynamicPrintPageStyle';
    document.head.appendChild(styleTag);
  }
  const sizeSpec = `${state.config.paper} ${state.config.orientation}`;
  styleTag.textContent = `@media print { @page { size: ${sizeSpec}; margin: 0; } }`;

  let printed = false;
  const triggerPrint = () => {
    if (printed) return;
    printed = true;
    window.print();
  };
  els.printImage.onload = triggerPrint;
  els.printImage.src = dataUrl;
  if (els.printImage.complete && typeof els.printImage.decode === 'function') {
    els.printImage.decode().then(triggerPrint).catch(() => {});
  }
}

// --- 4-Corner Perspective Editor Modal ---

function openCornerModal(side) {
  const card = state.cards[side];
  if (!card) return;
  state.modal.side = side;
  state.modal.draftCorners = card.corners.map((c) => ({ ...c }));
  state.modal.draftRotation = card.rotationDeg;

  const canvas = els.cornerCanvas;
  const img = card.img;
  const maxW = 760;
  const maxH = 500;
  const scale = Math.min(1, maxW / img.naturalWidth, maxH / img.naturalHeight);
  canvas.width = Math.round(img.naturalWidth * scale);
  canvas.height = Math.round(img.naturalHeight * scale);
  canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);

  els.cornerModal.classList.remove('hidden');
  updateModalOverlay();
}

function closeCornerModal() {
  els.cornerModal.classList.add('hidden');
  state.modal.side = null;
  state.modal.draggingIdx = -1;
}

function updateModalOverlay() {
  const corners = state.modal.draftCorners;
  if (!corners) return;
  const ptsStr = corners.map((c) => `${(c.x * 100).toFixed(2)},${(c.y * 100).toFixed(2)}`).join(' ');
  els.cornerPolygon.setAttribute('points', ptsStr);

  document.querySelectorAll('.corner-handle').forEach((handle) => {
    const idx = Number(handle.dataset.idx);
    const c = corners[idx];
    handle.style.left = `${c.x * 100}%`;
    handle.style.top = `${c.y * 100}%`;
  });
}

function bindModal() {
  els.btnCloseModal.addEventListener('click', closeCornerModal);
  els.btnModalCancel.addEventListener('click', closeCornerModal);
  els.cornerModal.querySelector('.modal-backdrop').addEventListener('click', closeCornerModal);

  document.querySelectorAll('.corner-handle').forEach((handle) => {
    handle.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      state.modal.draggingIdx = Number(handle.dataset.idx);
      handle.setPointerCapture(e.pointerId);
    });

    handle.addEventListener('pointermove', (e) => {
      if (state.modal.draggingIdx < 0) return;
      const rect = els.cornerCanvas.getBoundingClientRect();
      const nx = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
      const ny = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));
      state.modal.draftCorners[state.modal.draggingIdx] = { x: nx, y: ny };
      updateModalOverlay();
    });

    handle.addEventListener('pointerup', () => {
      state.modal.draggingIdx = -1;
    });
    handle.addEventListener('pointercancel', () => {
      state.modal.draggingIdx = -1;
    });
  });

  els.btnModalAuto.addEventListener('click', () => {
    const card = state.cards[state.modal.side];
    if (!card) return;
    const det = detectCardCorners(card.img);
    state.modal.draftCorners = det.corners;
    updateModalOverlay();
  });

  els.btnModalFull.addEventListener('click', () => {
    state.modal.draftCorners = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 0, y: 1 },
    ];
    updateModalOverlay();
  });

  els.btnModalRotate.addEventListener('click', () => {
    state.modal.draftRotation = (state.modal.draftRotation + 90) % 360;
    const oldText = els.btnModalRotate.textContent;
    els.btnModalRotate.textContent = `Xoay 90° (${state.modal.draftRotation}°)`;
    setTimeout(() => {
      els.btnModalRotate.textContent = oldText;
    }, 900);
  });

  els.btnModalApply.addEventListener('click', () => {
    const side = state.modal.side;
    if (!side || !state.cards[side]) return;
    const card = state.cards[side];
    card.corners = state.modal.draftCorners.map((c) => ({ ...c }));
    card.rotationDeg = state.modal.draftRotation;
    card.confidence = 'high';
    const natW = card.img.naturalWidth || card.img.width;
    const natH = card.img.naturalHeight || card.img.height;
    card.docType = classifyQuad(card.corners, natW, natH).docType;
    reprocessSide(side);
    renderAll();
    closeCornerModal();
  });
}

init();
