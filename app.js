/**
 * PDF Toolkit — App Logic
 * Merge, Split, and Rotate PDFs in the browser.
 * Uses: pdf-lib (manipulation), PDF.js (rendering), JSZip, FileSaver
 */

// ============================================
// Initialize PDF.js worker
// ============================================
pdfjsLib.GlobalWorkerOptions.workerSrc = 'lib/pdf.worker.min.js';

// ============================================
// State
// ============================================
const state = {
    mode: 'merge', // 'merge' | 'split' | 'watermark'
    merge: {
        files: [],      // { id, name, size, arrayBuffer, pageCount, encrypted?, unlockedByVirtualPrint? }
        pages: [],      // { id, fileId, fileName, pageIndex, rotation, thumbCanvas }
        bookmarks: [],  // { id, title, pageIndex, level }
        history: [],    // Undo snapshots
    },
    split: {
        file: null,       // { name, size, arrayBuffer, pageCount, encrypted?, unlockedByVirtualPrint? }
        pages: [],        // { id, pageIndex, rotation, selected, thumbCanvas }
        format: 'pdf',
        scale: 2,
        chunkSize: 1,
        history: [],      // Undo snapshots
    },
    preview: {
        pages: null,      // reference to current pages array
        currentIndex: 0,
        pdfDoc: null,     // for rendering
        pdfDocs: null,    // for merge multi-doc
        zoomMode: 'fit',  // 'fit' | 'width' | 'custom'
        zoomScale: 1,
        cachedFileKey: null,
        cachedPdfDoc: null,
        cachedImgKey: null,
        cachedImg: null,
        renderToken: 0,
    }
};

const MAX_UNDO_HISTORY = 30;

let fileIdCounter = 0;
let pageIdCounter = 0;
let bookmarkIdCounter = 0;
let isRestoringSession = false;

function notifySessionChange(tab) {
    if (!isRestoringSession && window.SessionManager) {
        window.SessionManager.scheduleAutoSave(tab);
    }
}

function notifySessionClear(tab, silent = true) {
    if (!isRestoringSession && window.SessionManager) {
        window.SessionManager.clearTabSession(tab, silent);
    }
}

function readQualitySettings(prefix) {
    return {
        mode: dom[`${prefix}QualityMode`]?.value || 'original',
        dpi: dom[`${prefix}OutDpi`]?.value || '150',
        jpgQuality: dom[`${prefix}OutJpgQuality`]?.value || '82',
        targetSize: dom[`${prefix}TargetSize`]?.value || '5',
        targetUnit: dom[`${prefix}TargetUnit`]?.value || 'MB',
        targetPercent: dom[`${prefix}TargetPercent`]?.value || '50',
    };
}

function applyQualitySettings(prefix, q) {
    if (!q) return;
    if (dom[`${prefix}QualityMode`] && q.mode !== undefined) dom[`${prefix}QualityMode`].value = String(q.mode);
    if (dom[`${prefix}OutDpi`] && q.dpi !== undefined) dom[`${prefix}OutDpi`].value = String(q.dpi);
    if (dom[`${prefix}OutJpgQuality`] && q.jpgQuality !== undefined) dom[`${prefix}OutJpgQuality`].value = String(q.jpgQuality);
    if (dom[`${prefix}TargetSize`] && q.targetSize !== undefined) dom[`${prefix}TargetSize`].value = String(q.targetSize);
    if (dom[`${prefix}TargetUnit`] && q.targetUnit !== undefined) dom[`${prefix}TargetUnit`].value = String(q.targetUnit);
    if (dom[`${prefix}TargetPercent`] && q.targetPercent !== undefined) dom[`${prefix}TargetPercent`].value = String(q.targetPercent);
    updateQualityUI(prefix);
}

// ============================================
// DOM References
// ============================================
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

const dom = {
    // Tabs
    tabMerge: $('#tabMerge'),
    tabSplit: $('#tabSplit'),
    tabWatermark: $('#tabWatermark'),
    tabPrintConv: $('#tabPrintConv'),
    mergeSection: $('#mergeSection'),
    splitSection: $('#splitSection'),
    watermarkSection: $('#watermarkSection'),
    printConvSection: $('#printConvSection'),

    // Merge
    mergeDropZone: $('#mergeDropZone'),
    mergeFileInput: $('#mergeFileInput'),
    mergeSelectBtn: $('#mergeSelectBtn'),
    mergeEmptyUndoBanner: $('#mergeEmptyUndoBanner'),
    mergeEmptyUndoBtn: $('#mergeEmptyUndoBtn'),
    mergeFileList: $('#mergeFileList'),
    mergeFileItems: $('#mergeFileItems'),
    mergeFileCount: $('#mergeFileCount'),
    mergeFileUndoBtn: $('#mergeFileUndoBtn'),
    mergeSortAsc: $('#mergeSortAsc'),
    mergeSortDesc: $('#mergeSortDesc'),
    mergeAddMore: $('#mergeAddMore'),
    mergeClearAll: $('#mergeClearAll'),
    mergePagesSection: $('#mergePagesSection'),
    mergePagesGrid: $('#mergePagesGrid'),
    mergePageCount: $('#mergePageCount'),
    mergeUndoBtn: $('#mergeUndoBtn'),
    mergeRotateAngle: $('#mergeRotateAngle'),
    mergeRotateAllCCW: $('#mergeRotateAllCCW'),
    mergeRotateAll: $('#mergeRotateAll'),
    mergeRotateSelectedCCW: $('#mergeRotateSelectedCCW'),
    mergeRotateSelected: $('#mergeRotateSelected'),
    mergeBookmarkSection: $('#mergeBookmarkSection'),
    mergeBookmarkTree: $('#mergeBookmarkTree'),
    mergeBookmarkCount: $('#mergeBookmarkCount'),
    mergeBookmarkHint: $('#mergeBookmarkHint'),
    mergeAddBookmark: $('#mergeAddBookmark'),
    mergeAutoBookmark: $('#mergeAutoBookmark'),
    mergeClearBookmarks: $('#mergeClearBookmarks'),
    mergeQualityBar: $('#mergeQualityBar'),
    mergeQualityMode: $('#mergeQualityMode'),
    mergeDpiControls: $('#mergeDpiControls'),
    mergeOutDpi: $('#mergeOutDpi'),
    mergeOutJpgQuality: $('#mergeOutJpgQuality'),
    mergeTargetControls: $('#mergeTargetControls'),
    mergeTargetSize: $('#mergeTargetSize'),
    mergeTargetUnit: $('#mergeTargetUnit'),
    mergePercentControls: $('#mergePercentControls'),
    mergeTargetPercent: $('#mergeTargetPercent'),
    mergeQualityHint: $('#mergeQualityHint'),
    mergeActionBar: $('#mergeActionBar'),
    mergeActionInfo: $('#mergeActionInfo'),
    mergePdfBtn: $('#mergePdfBtn'),

    // Split
    splitDropZone: $('#splitDropZone'),
    splitFileInput: $('#splitFileInput'),
    splitSelectBtn: $('#splitSelectBtn'),
    splitEmptyUndoBanner: $('#splitEmptyUndoBanner'),
    splitEmptyUndoBtn: $('#splitEmptyUndoBtn'),
    splitFileInfo: $('#splitFileInfo'),
    splitFileName: $('#splitFileName'),
    splitFileMeta: $('#splitFileMeta'),
    splitRemoveFile: $('#splitRemoveFile'),
    splitPagesSection: $('#splitPagesSection'),
    splitPagesGrid: $('#splitPagesGrid'),
    splitPageCount: $('#splitPageCount'),
    splitUndoBtn: $('#splitUndoBtn'),
    splitSelectAll: $('#splitSelectAll'),
    splitRotateAngle: $('#splitRotateAngle'),
    splitRotateSelectedCCW: $('#splitRotateSelectedCCW'),
    splitRotateAll: $('#splitRotateAll'),
    splitRotateAllPagesCCW: $('#splitRotateAllPagesCCW'),
    splitRotateAllPagesCW: $('#splitRotateAllPagesCW'),
    splitQualityBar: $('#splitQualityBar'),
    splitQualityMode: $('#splitQualityMode'),
    splitDpiControls: $('#splitDpiControls'),
    splitOutDpi: $('#splitOutDpi'),
    splitOutJpgQuality: $('#splitOutJpgQuality'),
    splitTargetControls: $('#splitTargetControls'),
    splitTargetSize: $('#splitTargetSize'),
    splitTargetUnit: $('#splitTargetUnit'),
    splitPercentControls: $('#splitPercentControls'),
    splitTargetPercent: $('#splitTargetPercent'),
    splitQualityHint: $('#splitQualityHint'),
    splitActionBar: $('#splitActionBar'),
    splitFormatSelector: $('#splitFormatSelector'),
    splitScaleGroup: $('#splitScaleGroup'),
    splitScale: $('#splitScale'),
    splitChunkGroup: $('#splitChunkGroup'),
    splitChunkSize: $('#splitChunkSize'),
    splitChunkPreview: $('#splitChunkPreview'),
    splitMergeBtn: $('#splitMergeBtn'),
    splitMergeLabel: $('#splitMergeLabel'),
    splitDownloadBtn: $('#splitDownloadBtn'),
    splitDownloadLabel: $('#splitDownloadLabel'),

    // Preview modal
    previewModal: $('#previewModal'),
    previewTitle: $('#previewTitle'),
    previewClose: $('#previewClose'),
    previewPrev: $('#previewPrev'),
    previewNext: $('#previewNext'),
    previewCanvas: $('#previewCanvas'),
    previewCanvasWrap: $('#previewCanvasWrap'),
    previewPageInfo: $('#previewPageInfo'),
    previewZoomOut: $('#previewZoomOut'),
    previewZoomSelect: $('#previewZoomSelect'),
    previewZoomIn: $('#previewZoomIn'),
    previewZoomReset: $('#previewZoomReset'),
    previewRotateCCW: $('#previewRotateCCW'),
    previewRotateCW: $('#previewRotateCW'),
    previewRotationLabel: $('#previewRotationLabel'),

    // Loading
    loadingOverlay: $('#loadingOverlay'),
    loadingText: $('#loadingText'),
    loadingProgress: $('#loadingProgress'),
    loadingCancelBtn: $('#loadingCancelBtn'),

    // Toast
    toastContainer: $('#toastContainer'),
};

// ============================================
// Utilities
// ============================================
function formatFileSize(bytes) {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}

function zeroPad(num, totalPages) {
    const digits = Math.max(4, String(totalPages).length);
    return String(num).padStart(digits, '0');
}

function showToast(message, type = 'info', duration = 3000) {
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.innerHTML = `<span class="toast-message">${message}</span>`;
    dom.toastContainer.appendChild(toast);
    setTimeout(() => {
        toast.classList.add('toast-out');
        setTimeout(() => toast.remove(), 300);
    }, duration);
}

class OperationCancelledError extends Error {
    constructor(message = '사용자가 작업을 중지했습니다.') {
        super(message);
        this.name = 'OperationCancelledError';
    }
}

let currentOp = null;

function isCancelledError(err) {
    return !!err && (err.name === 'OperationCancelledError' || err.name === 'AbortError');
}

function beginOperation(text = '처리 중...', progress = -1, opts = {}) {
    const cancellable = opts.cancellable !== false;
    const op = {
        controller: typeof AbortController !== 'undefined' ? new AbortController() : null,
        cancelled: false,
        cancellable,
    };
    currentOp = op;
    showLoading(text, progress, { cancellable });
    return op;
}

function getOperationSignal(op = currentOp) {
    return op?.controller?.signal;
}

function throwIfCancelled(op = currentOp) {
    if (op && (op.cancelled || op.controller?.signal?.aborted)) {
        throw new OperationCancelledError();
    }
}

function cancelCurrentOperation() {
    if (!currentOp || currentOp.cancelled) return;
    currentOp.cancelled = true;
    try {
        currentOp.controller?.abort(new OperationCancelledError());
    } catch (_) {
        try { currentOp.controller?.abort(); } catch (__) {}
    }
    if (dom.loadingCancelBtn) {
        dom.loadingCancelBtn.disabled = true;
        dom.loadingCancelBtn.textContent = '중지 중...';
    }
    if (dom.loadingText) {
        dom.loadingText.textContent = '작업을 중지하는 중...';
    }
}

dom.loadingCancelBtn?.addEventListener('click', cancelCurrentOperation);

function showLoading(text = '처리 중...', progress = -1, opts = {}) {
    dom.loadingText.textContent = text;
    dom.loadingProgress.style.width = progress >= 0 ? `${progress}%` : '0%';
    if (dom.loadingCancelBtn) {
        const showCancel = !!(opts && opts.cancellable);
        dom.loadingCancelBtn.classList.toggle('hidden', !showCancel);
        dom.loadingCancelBtn.disabled = false;
        dom.loadingCancelBtn.textContent = '작업 중지';
    }
    dom.loadingOverlay.classList.remove('hidden');
}

function updateLoading(text, progress) {
    if (text) dom.loadingText.textContent = text;
    if (progress >= 0) dom.loadingProgress.style.width = `${progress}%`;
}

function hideLoading() {
    dom.loadingOverlay.classList.add('hidden');
    if (dom.loadingCancelBtn) {
        dom.loadingCancelBtn.classList.add('hidden');
        dom.loadingCancelBtn.disabled = false;
        dom.loadingCancelBtn.textContent = '작업 중지';
    }
    currentOp = null;
}

// ============================================
// Tab Switching
// ============================================
function switchTab(tab) {
    const prevTab = state.mode;
    state.mode = tab;
    $$('.tab-btn').forEach(b => b.classList.remove('active'));
    $$('.tab-content').forEach(s => s.classList.remove('active'));

    // HWP 서버가 필요한 탭(hwp, merge, redact)을 벗어날 때만 서버 종료
    if ((prevTab === 'hwp' || prevTab === 'merge' || prevTab === 'redact') && tab !== 'hwp' && tab !== 'merge' && tab !== 'redact' && window.shutdownHwpServer) {
        if (window.location.protocol === 'file:') {
            window.shutdownHwpServer();
        }
    }

    if (tab === 'merge') {
        dom.tabMerge.classList.add('active');
        dom.mergeSection.classList.add('active');
    } else if (tab === 'split') {
        dom.tabSplit.classList.add('active');
        dom.splitSection.classList.add('active');
    } else if (tab === 'watermark') {
        dom.tabWatermark.classList.add('active');
        dom.watermarkSection.classList.add('active');
    } else if (tab === 'printconv') {
        dom.tabPrintConv.classList.add('active');
        dom.printConvSection.classList.add('active');
    } else if (tab === 'hwp') {
        $('#tabHwp').classList.add('active');
        $('#hwpSection').classList.add('active');
        // HWP 탭 진입 시 서버 상태 확인 및 자동 켜기
        if (window.wakeHwpServer) window.wakeHwpServer();
    } else if (tab === 'redact') {
        $('#tabRedact').classList.add('active');
        $('#redactSection').classList.add('active');
        // OCR 프록시를 위해 로컬 서버 자동 깨우기
        if (window.wakeHwpServer) window.wakeHwpServer();
    } else if (tab === 'imgextract') {
        $('#tabImgExtract')?.classList.add('active');
        $('#imgExtractSection')?.classList.add('active');
    }
}

dom.tabMerge.addEventListener('click', () => switchTab('merge'));
dom.tabSplit.addEventListener('click', () => switchTab('split'));
dom.tabWatermark.addEventListener('click', () => switchTab('watermark'));
dom.tabPrintConv.addEventListener('click', () => switchTab('printconv'));
$('#tabHwp').addEventListener('click', () => switchTab('hwp'));
$('#tabRedact').addEventListener('click', () => switchTab('redact'));
$('#tabImgExtract')?.addEventListener('click', () => switchTab('imgextract'));

// ============================================
// Drag & Drop Setup
// ============================================
const SUPPORTED_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/bmp', 'image/gif', 'image/tiff', 'image/webp'];
const SUPPORTED_TYPES = ['application/pdf', ...SUPPORTED_IMAGE_TYPES];

const HWP_EXTS = ['.hwp', '.hwpx'];
const SPREADSHEET_EXTS = ['.xlsx', '.xls', '.cell'];
const TEXT_WEB_EXTS = ['.md', '.markdown', '.txt', '.html', '.htm'];
const IMAGE_EXTS = ['.png', '.jpg', '.jpeg', '.bmp', '.gif', '.tiff', '.tif', '.webp'];

function getFileExt(file) {
    const n = (file?.name || '').toLowerCase();
    const idx = n.lastIndexOf('.');
    return idx >= 0 ? n.slice(idx) : '';
}

function isPdfFile(file) {
    return file?.type === 'application/pdf' || getFileExt(file) === '.pdf';
}

function isImageFile(file) {
    return SUPPORTED_IMAGE_TYPES.includes(file?.type) || IMAGE_EXTS.includes(getFileExt(file));
}

function isHwpFile(file) {
    return HWP_EXTS.includes(getFileExt(file));
}

function isSpreadsheetFile(file) {
    return SPREADSHEET_EXTS.includes(getFileExt(file));
}

function isTextOrWebDocFile(file) {
    return TEXT_WEB_EXTS.includes(getFileExt(file));
}

function isConvertibleDocFile(file) {
    return isHwpFile(file) || isSpreadsheetFile(file) || isTextOrWebDocFile(file);
}

function isSupportedFile(file) {
    return isPdfFile(file) || isImageFile(file) || isConvertibleDocFile(file);
}

async function convertDocViaServer(file, { forceSinglePage = true, signal = undefined } = {}) {
    const rawBuffer = await file.arrayBuffer();
    if (signal?.aborted) throw new OperationCancelledError();

    const res = await fetch('http://localhost:8080/api/convert-doc', {
        method: 'POST',
        headers: {
            'X-File-Name': encodeURIComponent(file.name),
            'X-Force-Single-Page': forceSinglePage ? '1' : '0',
        },
        body: rawBuffer,
        signal,
    });

    if (!res.ok) {
        const errDetail = (await res.text().catch(() => '')).trim();
        throw new Error(errDetail || `변환 서버 에러 (${res.status})`);
    }
    const pdfArrayBuffer = await res.arrayBuffer();
    const engine = res.headers.get('X-Convert-Engine') || '';
    return { arrayBuffer: pdfArrayBuffer, engine };
}

// EXIF orientation 태그를 JPEG ArrayBuffer에서 추출 (경량 파서)
function getExifOrientation(arrayBuffer) {
    const view = new DataView(arrayBuffer);
    if (view.getUint16(0, false) !== 0xFFD8) return 1; // Not JPEG
    let offset = 2;
    while (offset < view.byteLength - 2) {
        const marker = view.getUint16(offset, false);
        offset += 2;
        if (marker === 0xFFE1) { // APP1 (EXIF)
            const length = view.getUint16(offset, false);
            const exifOffset = offset + 2;
            // Check 'Exif\0\0'
            if (view.getUint32(exifOffset, false) !== 0x45786966) return 1;
            const tiffOffset = exifOffset + 6;
            const littleEndian = view.getUint16(tiffOffset, false) === 0x4949;
            const ifdOffset = tiffOffset + view.getUint32(tiffOffset + 4, littleEndian);
            const entries = view.getUint16(ifdOffset, littleEndian);
            for (let i = 0; i < entries; i++) {
                const entryOffset = ifdOffset + 2 + i * 12;
                if (entryOffset + 12 > view.byteLength) break;
                if (view.getUint16(entryOffset, littleEndian) === 0x0112) { // Orientation tag
                    return view.getUint16(entryOffset + 8, littleEndian);
                }
            }
            return 1;
        } else if ((marker & 0xFF00) === 0xFF00) {
            offset += view.getUint16(offset, false);
        } else {
            break;
        }
    }
    return 1;
}

// EXIF orientation에 따라 이미지를 보정하여 canvas로 반환
function applyExifOrientation(img, orientation) {
    if (orientation <= 1 || orientation > 8) return { img, width: img.width, height: img.height, wasRotated: false };
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    const w = img.width, h = img.height;
    // orientations 5-8은 가로/세로가 바뀜
    if (orientation >= 5) { canvas.width = h; canvas.height = w; }
    else { canvas.width = w; canvas.height = h; }
    // Transform matrix for each orientation
    switch (orientation) {
        case 2: ctx.transform(-1, 0, 0, 1, w, 0); break;
        case 3: ctx.transform(-1, 0, 0, -1, w, h); break;
        case 4: ctx.transform(1, 0, 0, -1, 0, h); break;
        case 5: ctx.transform(0, 1, 1, 0, 0, 0); break;
        case 6: ctx.transform(0, 1, -1, 0, h, 0); break;
        case 7: ctx.transform(0, -1, -1, 0, h, w); break;
        case 8: ctx.transform(0, -1, 1, 0, 0, w); break;
    }
    ctx.drawImage(img, 0, 0);
    // 보정된 canvas를 Image로 변환하여 반환
    const correctedImg = new Image();
    correctedImg.src = canvas.toDataURL('image/png');
    return { canvas, width: canvas.width, height: canvas.height, wasRotated: true };
}

function setupDropZone(dropZone, fileInput, handler, acceptImages = false) {
    ['dragenter', 'dragover'].forEach(e => {
        dropZone.addEventListener(e, (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            dropZone.classList.add('drag-over');
        });
    });
    ['dragleave', 'drop'].forEach(e => {
        dropZone.addEventListener(e, (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            dropZone.classList.remove('drag-over');
        });
    });
    dropZone.addEventListener('drop', (ev) => {
        const filterFn = acceptImages ? isSupportedFile : (f => f.type === 'application/pdf');
        const files = [...ev.dataTransfer.files].filter(filterFn);
        if (files.length) handler(files);
        else showToast(acceptImages ? '지원되지 않는 파일 형식입니다.' : 'PDF 파일만 지원됩니다.', 'error');
    });
    dropZone.addEventListener('click', (ev) => {
        if (ev.target.closest('.btn-select') || ev.target === dropZone || ev.target.closest('.drop-zone-inner')) {
            fileInput.click();
        }
    });
    fileInput.addEventListener('change', () => {
        const filterFn = acceptImages ? isSupportedFile : (f => f.type === 'application/pdf');
        const files = [...fileInput.files].filter(filterFn);
        if (files.length) handler(files);
        fileInput.value = '';
    });
}

// ============================================
// Render page thumbnail to canvas
// ============================================
async function renderPageThumb(pdfDoc, pageIndex, rotation = 0, maxSize = 200) {
    const page = await pdfDoc.getPage(pageIndex + 1);
    const baseViewport = page.getViewport({ scale: 1, rotation });
    const scale = maxSize / Math.max(baseViewport.width, baseViewport.height);
    const viewport = page.getViewport({ scale, rotation });

    const canvas = document.createElement('canvas');
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    const ctx = canvas.getContext('2d');
    await page.render({ canvasContext: ctx, viewport }).promise;
    return canvas;
}

function computePreviewCssScale(baseW, baseH, zoomMode = 'fit', zoomScale = 1) {
    const wrap = dom.previewCanvasWrap;
    const rawW = (wrap && wrap.clientWidth > 80) ? wrap.clientWidth : Math.min(window.innerWidth * 0.88, 1140);
    const rawH = (wrap && wrap.clientHeight > 80) ? wrap.clientHeight : Math.max(window.innerHeight * 0.82 - 132, 420);
    const wrapW = Math.max(rawW - 28, 320);
    const wrapH = Math.max(rawH - 28, 360);
    if (zoomMode === 'fit') {
        return Math.min(wrapW / baseW, wrapH / baseH, 3.0);
    }
    if (zoomMode === 'width') {
        return Math.min(wrapW / baseW, 3.5);
    }
    return Math.max(0.25, Math.min(4.0, zoomScale));
}

async function renderPagePreview(pdfDoc, pageIndex, rotation = 0, zoomMode = 'fit', zoomScale = 1, token = null) {
    const page = await pdfDoc.getPage(pageIndex + 1);
    if (token !== null && token !== state.preview.renderToken) return;

    const baseViewport = page.getViewport({ scale: 1, rotation });
    const cssScale = computePreviewCssScale(baseViewport.width, baseViewport.height, zoomMode, zoomScale);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const maxDim = Math.max(baseViewport.width, baseViewport.height);
    const renderScale = Math.min(cssScale * dpr, 4096 / maxDim);
    const viewport = page.getViewport({ scale: renderScale, rotation });

    const canvas = dom.previewCanvas;
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    canvas.style.width = `${Math.round(baseViewport.width * cssScale)}px`;
    canvas.style.height = `${Math.round(baseViewport.height * cssScale)}px`;

    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport }).promise;
    return cssScale;
}

// ============================================
//  Image Utilities
// ============================================

function loadImage(arrayBuffer, mimeType) {
    return new Promise((resolve, reject) => {
        const blob = new Blob([arrayBuffer], { type: mimeType });
        const url = URL.createObjectURL(blob);
        const img = new Image();
        img.onload = () => { resolve(img); URL.revokeObjectURL(url); };
        img.onerror = () => { reject(new Error('이미지 로드 실패')); URL.revokeObjectURL(url); };
        img.src = url;
    });
}

function renderImageThumb(img, rotation = 0, maxSize = 200) {
    const rad = (rotation * Math.PI) / 180;
    const absS = Math.abs(Math.sin(rad)), absC = Math.abs(Math.cos(rad));
    const rotW = img.width * absC + img.height * absS;
    const rotH = img.width * absS + img.height * absC;
    const scale = maxSize / Math.max(rotW, rotH);
    const cw = Math.round(rotW * scale), ch = Math.round(rotH * scale);

    const canvas = document.createElement('canvas');
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext('2d');
    ctx.translate(cw / 2, ch / 2);
    ctx.rotate(rad);
    ctx.drawImage(img, -img.width * scale / 2, -img.height * scale / 2, img.width * scale, img.height * scale);
    return canvas;
}

function renderImagePreview(img, rotation = 0, zoomMode = 'fit', zoomScale = 1) {
    const rad = (rotation * Math.PI) / 180;
    const absS = Math.abs(Math.sin(rad)), absC = Math.abs(Math.cos(rad));
    const rotW = img.width * absC + img.height * absS;
    const rotH = img.width * absS + img.height * absC;
    const cssScale = computePreviewCssScale(rotW, rotH, zoomMode, zoomScale);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const renderScale = Math.min(cssScale * dpr, 4096 / Math.max(rotW, rotH));
    const cw = Math.max(1, Math.round(rotW * renderScale));
    const ch = Math.max(1, Math.round(rotH * renderScale));

    const canvas = dom.previewCanvas;
    canvas.width = cw;
    canvas.height = ch;
    canvas.style.width = `${Math.round(rotW * cssScale)}px`;
    canvas.style.height = `${Math.round(rotH * cssScale)}px`;

    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, cw, ch);
    ctx.translate(cw / 2, ch / 2);
    ctx.rotate(rad);
    ctx.drawImage(img, -img.width * renderScale / 2, -img.height * renderScale / 2, img.width * renderScale, img.height * renderScale);
    return cssScale;
}

// ============================================
//  UNDO / HISTORY ENGINE (Merge & Split)
// ============================================
function captureMergeSnapshot(label) {
    return {
        label,
        files: state.merge.files.map(f => ({ ...f })),
        pages: state.merge.pages.map(p => ({ ...p })),
        bookmarks: state.merge.bookmarks.map(b => ({ ...b })),
    };
}

function pushMergeSnapshot(snapshot) {
    if (!snapshot) return;
    state.merge.history.push(snapshot);
    if (state.merge.history.length > MAX_UNDO_HISTORY) {
        state.merge.history.shift();
    }
    updateUndoButtons();
}

function pushMergeHistory(label) {
    pushMergeSnapshot(captureMergeSnapshot(label));
}

function undoMerge() {
    if (state.merge.history.length === 0) {
        showToast('되돌릴 작업이 없습니다.', 'info');
        return;
    }
    const snap = state.merge.history.pop();
    state.merge.files = snap.files;
    state.merge.pages = snap.pages;
    state.merge.bookmarks = snap.bookmarks;
    renderMergeUI();
    if (!dom.previewModal.classList.contains('hidden') && state.preview.pages) {
        if (state.merge.pages.length === 0) {
            closePreview();
        } else {
            state.preview.pages = state.merge.pages;
            state.preview.currentIndex = Math.min(state.preview.currentIndex, state.merge.pages.length - 1);
            renderPreview();
        }
    }
    showToast(`↩ 되돌리기: ${snap.label}`, 'info');
}

function captureSplitSnapshot(label) {
    return {
        label,
        file: state.split.file ? { ...state.split.file } : null,
        pages: state.split.pages.map(p => ({ ...p })),
    };
}

function pushSplitSnapshot(snapshot) {
    if (!snapshot) return;
    state.split.history.push(snapshot);
    if (state.split.history.length > MAX_UNDO_HISTORY) {
        state.split.history.shift();
    }
    updateUndoButtons();
}

function pushSplitHistory(label) {
    pushSplitSnapshot(captureSplitSnapshot(label));
}

function undoSplit() {
    if (state.split.history.length === 0) {
        showToast('되돌릴 작업이 없습니다.', 'info');
        return;
    }
    const snap = state.split.history.pop();
    state.split.file = snap.file;
    state.split.pages = snap.pages;
    renderSplitUI();
    if (!dom.previewModal.classList.contains('hidden') && state.preview.pages) {
        if (state.split.pages.length === 0) {
            closePreview();
        } else {
            state.preview.pages = state.split.pages;
            state.preview.currentIndex = Math.min(state.preview.currentIndex, state.split.pages.length - 1);
            renderPreview();
        }
    }
    showToast(`↩ 되돌리기: ${snap.label}`, 'info');
}

function updateUndoButtons() {
    const mergeCount = state.merge.history.length;
    const mergeHasFiles = state.merge.files.length > 0;
    const mergeDisabled = mergeCount === 0;
    if (dom.mergeUndoBtn) {
        dom.mergeUndoBtn.disabled = mergeDisabled;
        const lbl = mergeCount > 0 ? `되돌리기 (${mergeCount})` : '되돌리기';
        const span = dom.mergeUndoBtn.querySelector('span');
        if (span) span.textContent = lbl;
    }
    if (dom.mergeFileUndoBtn) {
        dom.mergeFileUndoBtn.disabled = mergeDisabled;
        dom.mergeFileUndoBtn.title = mergeCount > 0
            ? `되돌리기: ${state.merge.history[mergeCount - 1].label} (Ctrl+Z)`
            : '되돌리기 (Ctrl+Z)';
    }
    if (dom.mergeEmptyUndoBanner) {
        dom.mergeEmptyUndoBanner.classList.toggle('hidden', mergeHasFiles || mergeCount === 0);
    }

    const splitCount = state.split.history.length;
    const splitHasFile = state.split.file !== null;
    const splitDisabled = splitCount === 0;
    if (dom.splitUndoBtn) {
        dom.splitUndoBtn.disabled = splitDisabled;
        const lbl = splitCount > 0 ? `되돌리기 (${splitCount})` : '되돌리기';
        const span = dom.splitUndoBtn.querySelector('span');
        if (span) span.textContent = lbl;
    }
    if (dom.splitEmptyUndoBanner) {
        dom.splitEmptyUndoBanner.classList.toggle('hidden', splitHasFile || splitCount === 0);
    }
}

// ============================================
//  ENCRYPTED PDF VIRTUAL PRINTER UNLOCK (Approach A)
// ============================================
async function virtualPrintPdfDocToUnencrypted(pdfDoc, dpi = 150, jpegQuality = 0.90, onProgress = null) {
    const outPdf = await PDFLib.PDFDocument.create();
    const total = pdfDoc.numPages;

    for (let p = 1; p <= total; p++) {
        throwIfCancelled();
        if (onProgress) onProgress(p, total);
        const page = await pdfDoc.getPage(p);
        const origVp = page.getViewport({ scale: 1.0 });
        const scale = Math.min(dpi / 72, 4096 / Math.max(origVp.width, origVp.height));
        const renderVp = page.getViewport({ scale });

        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(renderVp.width));
        canvas.height = Math.max(1, Math.round(renderVp.height));
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport: renderVp }).promise;

        const jpgBlob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', jpegQuality));
        const jpgBuf = await jpgBlob.arrayBuffer();
        const jpgImg = await outPdf.embedJpg(jpgBuf);

        const outPage = outPdf.addPage([origVp.width, origVp.height]);
        outPage.drawImage(jpgImg, { x: 0, y: 0, width: origVp.width, height: origVp.height });
    }

    const bytes = await outPdf.save();
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

async function openPdfJsWithPasswordPrompt(rawBuffer, fileName) {
    let password;
    let promptMsg = `"${fileName}" 파일에 열람 비밀번호가 설정되어 있습니다.\n비밀번호를 입력하면 가상 PDF 프린터로 암호를 해제합니다:`;

    while (true) {
        try {
            const opts = { data: rawBuffer.slice(0) };
            if (password !== undefined) opts.password = password;
            return await pdfjsLib.getDocument(opts).promise;
        } catch (err) {
            if (err && err.name === 'PasswordException') {
                if (err.code === 2) {
                    promptMsg = `"${fileName}"의 비밀번호가 올바르지 않습니다.\n다시 입력해주세요:`;
                }
                const entered = window.prompt(promptMsg);
                if (entered === null) {
                    throw new Error(`암호화된 PDF("${fileName}") 비밀번호 입력이 취소되었습니다.`);
                }
                password = entered;
            } else {
                throw err;
            }
        }
    }
}

async function inspectAndUnlockPdfBuffer(fileName, rawBuffer, onStatus = null) {
    try {
        await PDFLib.PDFDocument.load(rawBuffer);
        return { arrayBuffer: rawBuffer, encrypted: false, unlockedByVirtualPrint: false };
    } catch (loadErr) {
        const isEncErr = /encrypt|password/i.test(loadErr?.message || '');
        if (onStatus) {
            onStatus(isEncErr
                ? `"${fileName}" 암호화 감지 — 가상 PDF 프린터로 해제 중...`
                : `"${fileName}" 호환성 복구(가상 인쇄) 처리 중...`);
        }

        const pdfDoc = await openPdfJsWithPasswordPrompt(rawBuffer, fileName);
        let cleanBuffer;
        try {
            cleanBuffer = await virtualPrintPdfDocToUnencrypted(pdfDoc, 150, 0.90, (p, total) => {
                if (onStatus) onStatus(`"${fileName}" 가상 PDF 인쇄 중... (${p}/${total})`);
            });
        } finally {
            pdfDoc.destroy();
        }
        return { arrayBuffer: cleanBuffer, encrypted: true, unlockedByVirtualPrint: true };
    }
}

// ============================================
//  QUALITY / SIZE OPTIMIZATION (DPI, Target Size, %)
// ============================================
function getQualityOptions(prefix) {
    const mode = dom[`${prefix}QualityMode`]?.value || 'original';
    const dpi = parseInt(dom[`${prefix}OutDpi`]?.value || '150', 10);
    const quality = parseInt(dom[`${prefix}OutJpgQuality`]?.value || '82', 10) / 100;
    const rawSize = parseFloat(dom[`${prefix}TargetSize`]?.value || '5');
    const unit = dom[`${prefix}TargetUnit`]?.value || 'MB';
    const mult = unit === 'KB' ? 1024 : 1024 * 1024;
    const targetBytes = Math.max(10240, Math.round((Number.isFinite(rawSize) && rawSize > 0 ? rawSize : 1) * mult));
    const rawPct = parseFloat(dom[`${prefix}TargetPercent`]?.value || '50');
    const percent = Math.max(5, Math.min(95, Number.isFinite(rawPct) ? rawPct : 50));
    return { mode, dpi, quality, targetBytes, percent };
}

function updateQualityUI(prefix) {
    const bar = dom[`${prefix}QualityBar`];
    if (!bar) return;

    const showBar = prefix === 'merge'
        ? state.merge.files.length > 0
        : (state.split.file !== null && state.split.format === 'pdf');
    bar.classList.toggle('hidden', !showBar);
    if (!showBar) return;

    const opts = getQualityOptions(prefix);
    dom[`${prefix}DpiControls`]?.classList.toggle('hidden', opts.mode !== 'dpi');
    dom[`${prefix}TargetControls`]?.classList.toggle('hidden', opts.mode !== 'target');
    dom[`${prefix}PercentControls`]?.classList.toggle('hidden', opts.mode !== 'percent');

    const hintEl = dom[`${prefix}QualityHint`];
    if (!hintEl) return;

    if (opts.mode === 'original') {
        hintEl.textContent = prefix === 'merge'
            ? '원본 벡터·텍스트 품질 그대로 병합합니다.'
            : '원본 벡터·텍스트 품질 그대로 PDF를 추출합니다.';
    } else if (opts.mode === 'dpi') {
        hintEl.textContent = `${opts.dpi} DPI · 화질 ${Math.round(opts.quality * 100)}%로 재구성해 용량을 줄입니다.`;
    } else if (opts.mode === 'target') {
        const unitLabel = dom[`${prefix}TargetUnit`]?.value || 'MB';
        const val = dom[`${prefix}TargetSize`]?.value || '5';
        hintEl.textContent = prefix === 'split'
            ? `목표 ${val} ${unitLabel} 이하에 맞춰 자동 압축합니다 (개별 ZIP 시 총합 기준).`
            : `최종 PDF가 ${val} ${unitLabel} 이하가 되도록 DPI·화질을 자동 탐색합니다.`;
    } else if (opts.mode === 'percent') {
        let estBytes = 0;
        if (prefix === 'merge') {
            estBytes = state.merge.files.reduce((acc, f) => acc + (f.size || 0), 0);
        } else if (state.split.file) {
            const sel = state.split.pages.filter(p => p.selected).length;
            const tot = Math.max(1, state.split.pages.length);
            estBytes = Math.round(state.split.file.size * (sel / tot));
        }
        const estTarget = Math.max(10240, Math.round(estBytes * (opts.percent / 100)));
        hintEl.textContent = estBytes > 0
            ? `생성 용량 대비 ${opts.percent}% 목표 (예상 약 ${formatFileSize(estTarget)})`
            : `생성 결과의 ${opts.percent}% 용량에 맞춰 자동 압축합니다.`;
    }
    notifySessionChange(prefix);
}

async function rasterizePdfDocAt(pdfDoc, dpi, jpegQuality, bookmarks = [], onPageProgress = null) {
    const outPdf = await PDFLib.PDFDocument.create();
    const total = pdfDoc.numPages;

    for (let p = 1; p <= total; p++) {
        throwIfCancelled();
        if (onPageProgress) onPageProgress(p, total);
        const page = await pdfDoc.getPage(p);
        const origVp = page.getViewport({ scale: 1.0 });
        const scale = Math.min(dpi / 72, 4096 / Math.max(origVp.width, origVp.height));
        const renderVp = page.getViewport({ scale });

        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(renderVp.width));
        canvas.height = Math.max(1, Math.round(renderVp.height));
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport: renderVp }).promise;

        const jpgBlob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', jpegQuality));
        const jpgBuf = await jpgBlob.arrayBuffer();
        const jpgImg = await outPdf.embedJpg(jpgBuf);

        const outPage = outPdf.addPage([origVp.width, origVp.height]);
        outPage.drawImage(jpgImg, { x: 0, y: 0, width: origVp.width, height: origVp.height });
    }

    if (bookmarks && bookmarks.length > 0) {
        embedBookmarks(outPdf, bookmarks);
    }

    return await outPdf.save();
}

async function optimizePdfBytes(rawPdfBytes, options, bookmarks = [], onProgress = null) {
    const originalSize = rawPdfBytes.byteLength;
    if (!options || options.mode === 'original') {
        return { bytes: rawPdfBytes, compressed: false, originalSize, finalSize: originalSize };
    }

    const pdfDoc = await pdfjsLib.getDocument({ data: rawPdfBytes.slice(0) }).promise;
    try {
        if (options.mode === 'dpi') {
            const outBytes = await rasterizePdfDocAt(pdfDoc, options.dpi, options.quality, bookmarks, (p, tot) => {
                if (onProgress) onProgress(`${options.dpi} DPI 압축 중... (${p}/${tot})`, (p / tot) * 100);
            });
            return {
                bytes: outBytes,
                compressed: true,
                originalSize,
                finalSize: outBytes.byteLength,
                dpiUsed: options.dpi,
                qualityUsed: options.quality,
            };
        }

        const targetBytes = options.mode === 'target'
            ? options.targetBytes
            : Math.max(10240, Math.round(originalSize * (options.percent / 100)));

        if (originalSize <= targetBytes) {
            return {
                bytes: rawPdfBytes,
                compressed: false,
                alreadyUnderTarget: true,
                originalSize,
                finalSize: originalSize,
                targetBytes,
            };
        }

        const ratio = targetBytes / originalSize;
        const dpiSteps = ratio >= 0.45
            ? [150, 120, 96, 72, 56]
            : ratio >= 0.2
                ? [120, 96, 72, 56]
                : [96, 72, 56];

        let bestUnder = null;
        let smallestEver = null;

        for (let dIdx = 0; dIdx < dpiSteps.length; dIdx++) {
            throwIfCancelled();
            const dpi = dpiSteps[dIdx];
            if (onProgress) {
                onProgress(`목표 용량(${formatFileSize(targetBytes)}) 최적화 탐색... (${dpi} DPI)`, 20 + (dIdx / dpiSteps.length) * 60);
            }

            const hiBytes = await rasterizePdfDocAt(pdfDoc, dpi, 0.88, bookmarks);
            if (!smallestEver || hiBytes.byteLength < smallestEver.bytes.byteLength) {
                smallestEver = { bytes: hiBytes, dpiUsed: dpi, qualityUsed: 0.88 };
            }
            if (hiBytes.byteLength <= targetBytes) {
                bestUnder = { bytes: hiBytes, dpiUsed: dpi, qualityUsed: 0.88 };
                break;
            }

            const loBytes = await rasterizePdfDocAt(pdfDoc, dpi, 0.25, bookmarks);
            if (loBytes.byteLength < smallestEver.bytes.byteLength) {
                smallestEver = { bytes: loBytes, dpiUsed: dpi, qualityUsed: 0.25 };
            }
            if (loBytes.byteLength > targetBytes) {
                continue;
            }

            // Binary search quality between 0.25 and 0.88 for highest visual quality <= targetBytes
            let loQ = 0.25;
            let hiQ = 0.88;
            bestUnder = { bytes: loBytes, dpiUsed: dpi, qualityUsed: loQ };

            for (let step = 0; step < 3; step++) {
                throwIfCancelled();
                const midQ = Number(((loQ + hiQ) / 2).toFixed(2));
                if (onProgress) {
                    onProgress(`화질 미세 조정 중... (${dpi} DPI · ${Math.round(midQ * 100)}%)`, 45 + step * 15);
                }
                const midBytes = await rasterizePdfDocAt(pdfDoc, dpi, midQ, bookmarks);
                if (midBytes.byteLength < smallestEver.bytes.byteLength) {
                    smallestEver = { bytes: midBytes, dpiUsed: dpi, qualityUsed: midQ };
                }
                if (midBytes.byteLength <= targetBytes) {
                    bestUnder = { bytes: midBytes, dpiUsed: dpi, qualityUsed: midQ };
                    loQ = midQ;
                } else {
                    hiQ = midQ;
                }
            }
            break;
        }

        const chosen = bestUnder || smallestEver;
        return {
            bytes: chosen.bytes,
            compressed: true,
            hitTarget: !!bestUnder,
            originalSize,
            finalSize: chosen.bytes.byteLength,
            targetBytes,
            dpiUsed: chosen.dpiUsed,
            qualityUsed: chosen.qualityUsed,
        };
    } finally {
        pdfDoc.destroy();
    }
}

// ============================================
//  MERGE Logic
// ============================================

async function handleMergeFiles(files) {
    const op = beginOperation('파일을 읽는 중...');
    const preLoadSnapshot = captureMergeSnapshot('파일 추가');
    let addedCount = 0;
    let userCancelled = false;
    const unlockedFiles = [];
    const cancelledFiles = [];

    // HWP/문서 변환 파일이 섞여 있으면 로컬 변환 서버를 미리 깨움
    const hasDocs = Array.from(files).some(f => isConvertibleDocFile(f));
    if (hasDocs && window.wakeHwpServer) {
        updateLoading('문서 변환 서버 시작 중... (최대 10초 대기)', 0);
        const serverReady = await window.wakeHwpServer();
        if (op.cancelled) {
            hideLoading();
            showToast('파일 불러오기 작업이 중지되었습니다.', 'warning');
            return;
        }
        if (!serverReady) {
            hideLoading();
            showToast('로컬 변환 서버를 시작할 수 없습니다. 문서·HWP 변환 탭에서 서버 상태를 확인해주세요.', 'error');
            return;
        }
        showToast('로컬 문서 변환 서버 준비 완료!', 'success');
    }

    for (let i = 0; i < files.length; i++) {
        const file = files[i];
        try {
            throwIfCancelled(op);
            updateLoading(`${file.name} 로드 중...`, ((i + 1) / files.length) * 50);

            if (isConvertibleDocFile(file)) {
                // ===== HWP/XLSX/CELL/MD/TXT/HTML → 인쇄형 PDF 변환 후 처리 =====
                updateLoading(`${file.name} PDF로 변환 중...`, ((i + 1) / files.length) * 50);
                const forceSinglePage = $('#hwpForceSinglePage')?.checked !== false;
                const conv = await convertDocViaServer(file, {
                    forceSinglePage,
                    signal: getOperationSignal(op),
                });
                const pdfArrayBuffer = conv.arrayBuffer;

                // 변환된 PDF를 일반 PDF처럼 처리
                const pdfDoc = await pdfjsLib.getDocument({ data: pdfArrayBuffer.slice(0) }).promise;
                const fileId = ++fileIdCounter;
                const pdfName = file.name.replace(/\.[^.]+$/, '.pdf');
                const extLabel = getFileExt(file).replace(/^\./, '').toLowerCase();
                const fileEntry = {
                    id: fileId,
                    name: pdfName,
                    originalName: file.name,
                    size: pdfArrayBuffer.byteLength,
                    arrayBuffer: pdfArrayBuffer,
                    pageCount: pdfDoc.numPages,
                    type: 'pdf',
                    convertedFrom: extLabel,
                    encrypted: false,
                    unlockedByVirtualPrint: false,
                };
                state.merge.files.push(fileEntry);
                addedCount++;

                try {
                    for (let p = 0; p < pdfDoc.numPages; p++) {
                        throwIfCancelled(op);
                        updateLoading(`${file.name} - 페이지 ${p + 1}/${pdfDoc.numPages}`, 50 + ((i * pdfDoc.numPages + p) / (files.length * pdfDoc.numPages)) * 50);
                        const pdfPageObj = await pdfDoc.getPage(p + 1);
                        const inherentRotation = pdfPageObj.rotate || 0;
                        const thumbCanvas = await renderPageThumb(pdfDoc, p, inherentRotation);
                        state.merge.pages.push({
                            id: ++pageIdCounter,
                            fileId,
                            fileName: pdfName,
                            pageIndex: p,
                            rotation: inherentRotation,
                            initialRotation: inherentRotation,
                            thumbCanvas,
                        });
                    }
                } finally {
                    pdfDoc.destroy();
                }

            } else if (isImageFile(file)) {
                // ===== 이미지 처리 (EXIF 회전 보정 포함) =====
                const arrayBuffer = await file.arrayBuffer();
                let img = await loadImage(arrayBuffer, file.type);

                // JPEG의 EXIF orientation 보정
                let correctedArrayBuffer = arrayBuffer;
                let correctedWidth = img.width;
                let correctedHeight = img.height;
                let correctedMimeType = file.type;

                if (file.type === 'image/jpeg') {
                    const orientation = getExifOrientation(arrayBuffer);
                    if (orientation > 1) {
                        const result = applyExifOrientation(img, orientation);
                        // EXIF 보정된 이미지를 PNG로 변환하여 저장 (EXIF 정보 제거)
                        const pngBlob = await new Promise(r => result.canvas.toBlob(r, 'image/png'));
                        correctedArrayBuffer = await pngBlob.arrayBuffer();
                        correctedWidth = result.width;
                        correctedHeight = result.height;
                        correctedMimeType = 'image/png';
                        // 보정된 이미지로 다시 로드
                        img = await loadImage(correctedArrayBuffer, 'image/png');
                    }
                }

                const fileId = ++fileIdCounter;
                const fileEntry = {
                    id: fileId,
                    name: file.name,
                    size: file.size,
                    arrayBuffer: correctedArrayBuffer,
                    pageCount: 1,
                    type: 'image',
                    mimeType: correctedMimeType,
                    imgWidth: correctedWidth,
                    imgHeight: correctedHeight,
                };
                state.merge.files.push(fileEntry);
                addedCount++;

                const thumbCanvas = renderImageThumb(img, 0);
                state.merge.pages.push({
                    id: ++pageIdCounter,
                    fileId,
                    fileName: file.name,
                    pageIndex: 0,
                    rotation: 0,
                    thumbCanvas,
                });

            } else {
                // ===== PDF 처리 (암호화 감지 및 가상 PDF 프린터 자동 해제 포함) =====
                const rawBuffer = await file.arrayBuffer();
                const unlockRes = await inspectAndUnlockPdfBuffer(file.name, rawBuffer, (msg) => {
                    updateLoading(msg, ((i + 0.5) / files.length) * 50);
                });
                const arrayBuffer = unlockRes.arrayBuffer;
                if (unlockRes.unlockedByVirtualPrint) {
                    unlockedFiles.push(file.name);
                }

                const pdfDoc = await pdfjsLib.getDocument({ data: arrayBuffer.slice(0) }).promise;
                const fileId = ++fileIdCounter;
                const fileEntry = {
                    id: fileId,
                    name: file.name,
                    size: arrayBuffer.byteLength,
                    originalSize: file.size,
                    arrayBuffer: arrayBuffer,
                    pageCount: pdfDoc.numPages,
                    type: 'pdf',
                    encrypted: unlockRes.encrypted,
                    unlockedByVirtualPrint: unlockRes.unlockedByVirtualPrint,
                };
                state.merge.files.push(fileEntry);
                addedCount++;

                try {
                    for (let p = 0; p < pdfDoc.numPages; p++) {
                        throwIfCancelled(op);
                        updateLoading(`${file.name} - 페이지 ${p + 1}/${pdfDoc.numPages}`, 50 + ((i * pdfDoc.numPages + p) / (files.length * pdfDoc.numPages)) * 50);
                        const pdfPageObj = await pdfDoc.getPage(p + 1);
                        const inherentRotation = pdfPageObj.rotate || 0;
                        const thumbCanvas = await renderPageThumb(pdfDoc, p, inherentRotation);
                        state.merge.pages.push({
                            id: ++pageIdCounter,
                            fileId,
                            fileName: file.name,
                            pageIndex: p,
                            rotation: inherentRotation,
                            initialRotation: inherentRotation,
                            thumbCanvas,
                        });
                    }
                } finally {
                    pdfDoc.destroy();
                }
            }
        } catch (err) {
            if (isCancelledError(err)) {
                userCancelled = true;
                break;
            }
            console.error(err);
            if ((err?.message || '').includes('비밀번호 입력이 취소')) {
                cancelledFiles.push(file.name);
            }
            showToast(`"${file.name}" 로드 실패: ${err.message}`, 'error', 5000);
        }
    }

    if (addedCount > 0) {
        pushMergeSnapshot(preLoadSnapshot);
    }

    hideLoading();
    renderMergeUI();
    if (userCancelled) {
        showToast(addedCount > 0 ? `작업이 중지되었습니다. (${addedCount}개 파일은 유지됨)` : '파일 불러오기 작업이 중지되었습니다.', 'warning', 4500);
    } else if (addedCount > 0) {
        showToast(`${addedCount}개 파일이 추가되었습니다.`, 'success');
    }
    if (unlockedFiles.length > 0) {
        showToast(`🔓 암호화된 PDF 감지 및 가상 프린터 해제 완료: ${unlockedFiles.join(', ')}`, 'warning', 7000);
    }
    if (cancelledFiles.length > 0) {
        showToast(`🔒 암호 해제 취소로 제외된 파일: ${cancelledFiles.join(', ')}`, 'error', 6000);
    }
}

function renderMergeUI() {
    const { files, pages } = state.merge;
    const hasFiles = files.length > 0;

    // Toggle sections
    dom.mergeDropZone.classList.toggle('hidden', hasFiles);
    dom.mergeFileList.classList.toggle('hidden', !hasFiles);
    dom.mergePagesSection.classList.toggle('hidden', !hasFiles);
    dom.mergeBookmarkSection.classList.toggle('hidden', !hasFiles);
    dom.mergeActionBar.classList.toggle('hidden', !hasFiles);
    updateQualityUI('merge');
    updateUndoButtons();
    if (hasFiles) notifySessionChange('merge');
    else notifySessionClear('merge', true);

    // File count
    dom.mergeFileCount.textContent = files.length;
    dom.mergePageCount.textContent = pages.length;
    dom.mergeActionInfo.textContent = `${files.length}개 파일, ${pages.length}개 페이지`;

    // Render bookmarks
    renderBookmarkTree();

    // Render file list
    dom.mergeFileItems.innerHTML = '';
    files.forEach((file, index) => {
        const el = document.createElement('div');
        el.className = `file-item${file._selected ? ' file-selected' : ''}`;
        el.draggable = true;
        el.dataset.fileId = file.id;

        const encBadge = file.unlockedByVirtualPrint
            ? '<span class="file-enc-badge unlocked" title="암호화된 PDF를 가상 PDF 프린터로 자동 해제하여 병합 가능 상태로 변환했습니다">🔓 암호화→가상인쇄 해제</span>'
            : (file.encrypted ? '<span class="file-enc-badge encrypted">🔒 암호화됨</span>' : '');
        const convBadge = file.convertedFrom
            ? `<span class="file-conv-badge" title="${file.originalName || file.name}에서 인쇄형 PDF로 변환됨">${String(file.convertedFrom).toUpperCase()}→PDF</span>`
            : '';

        el.innerHTML = `
            <div class="file-drag-handle">
                <span></span><span></span><span></span>
            </div>
            <div class="file-icon-sm">${file.type === 'image'
                ? `<svg width="20" height="20" viewBox="0 0 20 20" fill="none">
                    <rect x="3" y="1" width="14" height="18" rx="2" fill="#8EC8FF" opacity="0.15" stroke="#8EC8FF" stroke-width="1.2"/>
                    <text x="10" y="13" text-anchor="middle" fill="#8EC8FF" font-size="5" font-weight="700">IMG</text>
                   </svg>`
                : `<svg width="20" height="20" viewBox="0 0 20 20" fill="none">
                    <rect x="3" y="1" width="14" height="18" rx="2" fill="#ef4444" opacity="0.15" stroke="#ef4444" stroke-width="1.2"/>
                    <text x="10" y="13" text-anchor="middle" fill="#ef4444" font-size="6" font-weight="700">PDF</text>
                   </svg>`}
            </div>
            <div class="file-details">
                <div class="file-name">${file.name}${convBadge}${encBadge}</div>
                <div class="file-meta">${formatFileSize(file.size)} · ${file.type === 'image' ? '이미지 1장' : file.pageCount + '페이지'}</div>
            </div>
            <div class="file-actions">
                <button class="btn-icon btn-danger" title="삭제" data-action="remove">
                    <svg width="14" height="14" viewBox="0 0 14 14" fill="none"><path d="M3 3L11 11M11 3L3 11" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>
                </button>
            </div>
        `;

        // File item actions
        el.querySelector('[data-action="remove"]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            removeFile(file.id);
        });

        // Multi-select on click
        el.addEventListener('click', (e) => {
            if (e.target.closest('[data-action]')) return;
            if (e.shiftKey && fileLastSelectedIdx >= 0) {
                const start = Math.min(fileLastSelectedIdx, index);
                const end = Math.max(fileLastSelectedIdx, index);
                for (let i = start; i <= end; i++) {
                    state.merge.files[i]._selected = true;
                }
            } else if (e.ctrlKey || e.metaKey) {
                file._selected = !file._selected;
            } else {
                const wasSelected = file._selected;
                state.merge.files.forEach(f => f._selected = false);
                file._selected = !wasSelected;
            }
            fileLastSelectedIdx = index;
            updateFileSelections();
        });

        // Multi-drag reorder
        el.addEventListener('dragstart', (e) => {
            if (!file._selected) {
                state.merge.files.forEach(f => f._selected = false);
                file._selected = true;
                updateFileSelections();
            }
            const selectedIds = state.merge.files.filter(f => f._selected).map(f => f.id);
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('application/x-merge-files', JSON.stringify(selectedIds));
            el.classList.add('dragging');

            if (selectedIds.length > 1) {
                const ghost = document.createElement('div');
                ghost.textContent = `${selectedIds.length}개 파일 이동`;
                ghost.style.cssText = 'position:absolute;top:-9999px;padding:6px 14px;background:rgba(124,165,255,0.9);color:#fff;border-radius:6px;font-size:13px;font-weight:600;white-space:nowrap;pointer-events:none;';
                document.body.appendChild(ghost);
                e.dataTransfer.setDragImage(ghost, ghost.offsetWidth / 2, ghost.offsetHeight / 2);
                setTimeout(() => ghost.remove(), 0);
            }
        });
        el.addEventListener('dragend', () => {
            el.classList.remove('dragging');
            dom.mergeFileItems.querySelectorAll('.drag-target').forEach(x => x.classList.remove('drag-target'));
        });
        el.addEventListener('dragover', (e) => {
            if (e.dataTransfer.types.includes('application/x-merge-files')) {
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                el.classList.add('drag-target');
            }
        });
        el.addEventListener('dragleave', () => el.classList.remove('drag-target'));
        el.addEventListener('drop', (e) => {
            el.classList.remove('drag-target');
            if (!e.dataTransfer.types.includes('application/x-merge-files')) return;
            e.preventDefault();
            e.stopPropagation();

            const selectedIds = JSON.parse(e.dataTransfer.getData('application/x-merge-files'));
            pushMergeHistory('파일 순서 변경');
            const movedFiles = [];
            const remaining = [];
            state.merge.files.forEach(f => {
                if (selectedIds.includes(f.id)) movedFiles.push(f);
                else remaining.push(f);
            });
            let insertIdx = remaining.findIndex(f => f.id === file.id);
            if (insertIdx === -1) insertIdx = remaining.length;
            remaining.splice(insertIdx, 0, ...movedFiles);
            state.merge.files = remaining;

            rebuildMergePages();
            renderMergeUI();
            showToast(`${movedFiles.length}개 파일이 이동되었습니다.`, 'success');
        });

        dom.mergeFileItems.appendChild(el);
    });

    // Render pages grid
    renderMergePagesGrid();
}

function renderMergePagesGrid() {
    dom.mergePagesGrid.innerHTML = '';
    if (state.merge.files.length > 0) notifySessionChange('merge');
    state.merge.pages.forEach((page, idx) => {
        const card = createPageCard(page, idx, 'merge');

        // Thumbnail click -> open zoomable preview; Ctrl/Shift/Footer click -> multi-select
        card.addEventListener('click', (e) => {
            if (e.target.closest('[data-action]')) return;
            if (e.target.closest('.page-thumb-wrap, .page-overlay') && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
                openPreview('merge', idx);
                return;
            }
            if (e.shiftKey && mergeLastSelectedIdx >= 0) {
                // Shift+click: range select
                const start = Math.min(mergeLastSelectedIdx, idx);
                const end = Math.max(mergeLastSelectedIdx, idx);
                for (let i = start; i <= end; i++) {
                    state.merge.pages[i]._selected = true;
                }
            } else if (e.ctrlKey || e.metaKey) {
                // Ctrl+click: toggle single
                page._selected = !page._selected;
            } else {
                // Plain click: toggle single, clear others
                const wasSelected = page._selected;
                state.merge.pages.forEach(p => p._selected = false);
                page._selected = !wasSelected;
            }
            mergeLastSelectedIdx = idx;
            updateMergePageSelections();
        });

        // Drag for reorder (supports multi)
        card.draggable = true;
        card.addEventListener('dragstart', (e) => {
            // If the dragged page is not selected, select only it
            if (!page._selected) {
                state.merge.pages.forEach(p => p._selected = false);
                page._selected = true;
                updateMergePageSelections();
            }
            const selectedIds = state.merge.pages.filter(p => p._selected).map(p => p.id);
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('application/x-merge-pages', JSON.stringify(selectedIds));
            card.classList.add('dragging');
            mergeDragSourceIds = selectedIds;

            // Ghost label showing count
            if (selectedIds.length > 1) {
                const ghost = document.createElement('div');
                ghost.textContent = `${selectedIds.length}페이지 이동`;
                ghost.style.cssText = 'position:absolute;top:-9999px;padding:6px 14px;background:rgba(124,165,255,0.9);color:#fff;border-radius:6px;font-size:13px;font-weight:600;white-space:nowrap;pointer-events:none;';
                document.body.appendChild(ghost);
                e.dataTransfer.setDragImage(ghost, ghost.offsetWidth / 2, ghost.offsetHeight / 2);
                setTimeout(() => ghost.remove(), 0);
            }
        });
        card.addEventListener('dragend', () => {
            card.classList.remove('dragging');
            mergeDragSourceIds = null;
            dom.mergePagesGrid.querySelectorAll('.drag-target').forEach(el => el.classList.remove('drag-target'));
        });
        card.addEventListener('dragover', (e) => {
            // Only accept page reorder drags, not file drops
            if (e.dataTransfer.types.includes('application/x-merge-pages')) {
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                card.classList.add('drag-target');
            }
        });
        card.addEventListener('dragleave', () => card.classList.remove('drag-target'));
        card.addEventListener('drop', (e) => {
            card.classList.remove('drag-target');
            if (!e.dataTransfer.types.includes('application/x-merge-pages')) return;
            e.preventDefault();
            e.stopPropagation();

            const selectedIds = JSON.parse(e.dataTransfer.getData('application/x-merge-pages'));
            const targetIdx = state.merge.pages.findIndex(p => p.id === page.id);
            if (targetIdx === -1) return;

            pushMergeHistory('페이지 순서 변경');
            // Extract selected pages (in order)
            const movedPages = [];
            const remaining = [];
            state.merge.pages.forEach(p => {
                if (selectedIds.includes(p.id)) movedPages.push(p);
                else remaining.push(p);
            });

            // Find insertion point in remaining array
            let insertIdx = remaining.findIndex(p => p.id === page.id);
            if (insertIdx === -1) insertIdx = remaining.length;

            // Insert moved pages at target position
            remaining.splice(insertIdx, 0, ...movedPages);
            state.merge.pages = remaining;

            renderMergePagesGrid();
            showToast(`${movedPages.length}페이지가 이동되었습니다.`, 'success');
        });

        dom.mergePagesGrid.appendChild(card);
    });
}

// Multi-select state for merge pages
let mergeLastSelectedIdx = -1;
let mergeDragSourceIds = null;

function updateMergePageSelections() {
    const cards = dom.mergePagesGrid.querySelectorAll('.page-card');
    cards.forEach((card, idx) => {
        card.classList.toggle('multi-selected', !!state.merge.pages[idx]?._selected);
    });
}

function moveFile(fileId, direction) {
    const idx = state.merge.files.findIndex(f => f.id === fileId);
    const newIdx = idx + direction;
    if (newIdx < 0 || newIdx >= state.merge.files.length) return;

    pushMergeHistory('파일 이동');
    // Swap files
    [state.merge.files[idx], state.merge.files[newIdx]] = [state.merge.files[newIdx], state.merge.files[idx]];

    // Rebuild pages in file order
    rebuildMergePages();
    renderMergeUI();
}

function reorderFiles(draggedId, targetId) {
    const dragIdx = state.merge.files.findIndex(f => f.id === draggedId);
    const targetIdx = state.merge.files.findIndex(f => f.id === targetId);
    if (dragIdx === -1 || targetIdx === -1) return;

    pushMergeHistory('파일 순서 변경');
    const [file] = state.merge.files.splice(dragIdx, 1);
    state.merge.files.splice(targetIdx, 0, file);
    rebuildMergePages();
    renderMergeUI();
}

// File list multi-select state
let fileLastSelectedIdx = -1;

function updateFileSelections() {
    const items = dom.mergeFileItems.querySelectorAll('.file-item');
    items.forEach((item, idx) => {
        item.classList.toggle('file-selected', !!state.merge.files[idx]?._selected);
    });
}

// Sort files
function sortFiles(direction) {
    if (state.merge.files.length < 2) return;
    pushMergeHistory(direction === 'asc' ? '파일 오름차순 정렬' : '파일 내림차순 정렬');
    state.merge.files.sort((a, b) => {
        const nameA = a.name.toLowerCase();
        const nameB = b.name.toLowerCase();
        return direction === 'asc'
            ? nameA.localeCompare(nameB, 'ko')
            : nameB.localeCompare(nameA, 'ko');
    });
    rebuildMergePages();
    renderMergeUI();
    showToast(direction === 'asc' ? '이름 오름차순으로 정렬되었습니다.' : '이름 내림차순으로 정렬되었습니다.', 'success');
}

function rebuildMergePages() {
    // Keep rotation info by fileId + pageIndex
    const rotationMap = {};
    const initRotationMap = {};
    state.merge.pages.forEach(p => {
        rotationMap[`${p.fileId}-${p.pageIndex}`] = p.rotation;
        initRotationMap[`${p.fileId}-${p.pageIndex}`] = p.initialRotation;
    });

    const newPages = [];
    state.merge.files.forEach(file => {
        const filePages = state.merge.pages.filter(p => p.fileId === file.id);
        filePages.sort((a, b) => a.pageIndex - b.pageIndex);
        filePages.forEach(p => {
            p.rotation = rotationMap[`${p.fileId}-${p.pageIndex}`] || 0;
            p.initialRotation = initRotationMap[`${p.fileId}-${p.pageIndex}`] || 0;
            newPages.push(p);
        });
    });
    state.merge.pages = newPages;
}

function removeFile(fileId) {
    const target = state.merge.files.find(f => f.id === fileId);
    pushMergeHistory(`파일 삭제(${target?.name || '파일'})`);
    state.merge.files = state.merge.files.filter(f => f.id !== fileId);
    state.merge.pages = state.merge.pages.filter(p => p.fileId !== fileId);
    renderMergeUI();
    showToast('파일이 제거되었습니다.', 'info');
}

// ============================================
// Page Card Component
// ============================================
function createPageCard(page, index, mode) {
    const card = document.createElement('div');
    card.className = `page-card${page.selected ? ' selected' : ''}`;
    card.dataset.pageId = page.id;

    const checkSvg = `<svg width="12" height="12" viewBox="0 0 12 12" fill="none"><path d="M2 6L5 9L10 3" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

    card.innerHTML = `
        ${mode === 'split' ? `<div class="select-check">${checkSvg}</div>` : ''}
        <div class="page-thumb-wrap"></div>
        <div class="page-overlay">
            <div class="page-overlay-actions">
                <button class="btn-icon" title="반시계 90° 회전" data-action="rotate-ccw">
                    <svg width="14" height="14" viewBox="0 0 14 14" fill="none"><path d="M4 6C4 4 5.8 2.5 8 2.5C10.2 2.5 12 4 12 6C12 8 10.2 9.5 8 9.5H4.5" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/><path d="M6.5 8L4.5 9.5L6.5 11" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>
                </button>
                <button class="btn-icon" title="시계 90° 회전" data-action="rotate-cw">
                    <svg width="14" height="14" viewBox="0 0 14 14" fill="none"><path d="M10 6C10 4 8.2 2.5 6 2.5C3.8 2.5 2 4 2 6C2 8 3.8 9.5 6 9.5H9.5" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/><path d="M7.5 8L9.5 9.5L7.5 11" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>
                </button>
                <button class="btn-icon" title="미리보기" data-action="preview">
                    <svg width="14" height="14" viewBox="0 0 14 14" fill="none"><path d="M1 7C1 7 3.5 3 7 3C10.5 3 13 7 13 7C13 7 10.5 11 7 11C3.5 11 1 7 1 7Z" stroke="currentColor" stroke-width="1.3"/><circle cx="7" cy="7" r="2" stroke="currentColor" stroke-width="1.3"/></svg>
                </button>
            </div>
        </div>
        <div class="page-info">
            <span class="page-label">페이지 ${index + 1}</span>
            <span class="page-rotation-badge ${page.rotation !== 0 ? 'visible' : ''}">${page.rotation}°</span>
        </div>
        ${mode === 'merge' ? `<div class="page-source-label" title="${page.fileName}">${page.fileName}</div>` : ''}
    `;

    // Insert thumbnail
    const thumbWrap = card.querySelector('.page-thumb-wrap');
    if (page.thumbCanvas) {
        thumbWrap.appendChild(page.thumbCanvas);
    }

    // Events
    card.querySelector('[data-action="rotate-ccw"]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        rotatePage(page, -90, mode);
    });

    card.querySelector('[data-action="rotate-cw"]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        rotatePage(page, 90, mode);
    });

    card.querySelector('[data-action="preview"]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        openPreview(mode, index);
    });

    if (mode === 'split') {
        card.querySelector('.select-check')?.addEventListener('click', (e) => {
            e.stopPropagation();
            pushSplitHistory('페이지 선택 변경');
            page.selected = !page.selected;
            card.classList.toggle('selected', page.selected);
            updateSplitUI();
        });

        card.addEventListener('click', () => {
            pushSplitHistory('페이지 선택 변경');
            page.selected = !page.selected;
            card.classList.toggle('selected', page.selected);
            updateSplitUI();
        });
    }

    return card;
}

async function rotatePage(page, degrees, mode) {
    if (mode === 'merge') pushMergeHistory('페이지 회전');
    else pushSplitHistory('페이지 회전');
    page.rotation = ((page.rotation + degrees) % 360 + 360) % 360;

    // Re-render thumbnail
    showLoading('회전 중...');
    try {
        if (mode === 'merge') {
            const file = state.merge.files.find(f => f.id === page.fileId);
            if (file.type === 'image') {
                const img = await loadImage(file.arrayBuffer, file.mimeType);
                page.thumbCanvas = renderImageThumb(img, page.rotation);
            } else {
                const pdfDoc = await pdfjsLib.getDocument({ data: file.arrayBuffer.slice(0) }).promise;
                page.thumbCanvas = await renderPageThumb(pdfDoc, page.pageIndex, page.rotation);
                pdfDoc.destroy();
            }
            renderMergePagesGrid();
        } else {
            const pdfDoc = await pdfjsLib.getDocument({ data: state.split.file.arrayBuffer.slice(0) }).promise;
            page.thumbCanvas = await renderPageThumb(pdfDoc, page.pageIndex, page.rotation);
            pdfDoc.destroy();
            renderSplitPagesGrid();
        }
    } catch (err) {
        showToast('회전 실패: ' + err.message, 'error');
    }
    hideLoading();
}

// ============================================
//  BOOKMARK Logic
// ============================================

function addBookmark(title = '새 북마크', pageIndex = 0, level = 0, skipHistory = false) {
    if (!skipHistory) pushMergeHistory('북마크 추가');
    state.merge.bookmarks.push({
        id: ++bookmarkIdCounter,
        title,
        pageIndex,
        level,
    });
    renderBookmarkTree();
}

function removeBookmark(id) {
    pushMergeHistory('북마크 삭제');
    state.merge.bookmarks = state.merge.bookmarks.filter(b => b.id !== id);
    renderBookmarkTree();
}

function moveBookmark(id, direction) {
    const idx = state.merge.bookmarks.findIndex(b => b.id === id);
    const newIdx = idx + direction;
    if (newIdx < 0 || newIdx >= state.merge.bookmarks.length) return;
    pushMergeHistory('북마크 순서 이동');
    [state.merge.bookmarks[idx], state.merge.bookmarks[newIdx]] =
        [state.merge.bookmarks[newIdx], state.merge.bookmarks[idx]];
    renderBookmarkTree();
}

function indentBookmark(id, direction) {
    const bm = state.merge.bookmarks.find(b => b.id === id);
    if (!bm) return;
    const newLevel = bm.level + direction;
    if (newLevel < 0 || newLevel > 2) return;

    // Can only indent if there's a parent above
    if (direction > 0) {
        const idx = state.merge.bookmarks.indexOf(bm);
        let hasParent = false;
        for (let i = idx - 1; i >= 0; i--) {
            if (state.merge.bookmarks[i].level < newLevel) { hasParent = true; break; }
        }
        if (!hasParent) return;
    }

    pushMergeHistory('북마크 수준 변경');
    bm.level = newLevel;
    renderBookmarkTree();
}

function autoGenerateBookmarks() {
    pushMergeHistory('파일별 북마크 자동 생성');
    state.merge.bookmarks = [];
    let pageOffset = 0;
    state.merge.files.forEach(file => {
        const baseName = file.name.replace(/\.pdf$/i, '');
        addBookmark(baseName, pageOffset, 0, true);
        pageOffset += file.pageCount;
    });
    showToast('파일별 북마크가 자동 생성되었습니다.', 'success');
}

function renderBookmarkTree() {
    const bookmarks = state.merge.bookmarks;
    const totalPages = state.merge.pages.length;
    dom.mergeBookmarkCount.textContent = bookmarks.length;
    dom.mergeBookmarkHint.classList.toggle('hidden', bookmarks.length > 0);

    dom.mergeBookmarkTree.innerHTML = '';
    if (state.merge.files.length > 0) notifySessionChange('merge');

    if (bookmarks.length === 0) {
        return;
    }

    bookmarks.forEach((bm, idx) => {
        const item = document.createElement('div');
        item.className = `bookmark-item level-${bm.level}`;
        item.dataset.bmId = bm.id;

        // Bookmark icon (different per level)
        const iconSvgs = [
            '<svg width="16" height="16" viewBox="0 0 16 16" fill="none"><path d="M4 1.5h8a1 1 0 011 1v12l-5-2.5L3 14.5v-12a1 1 0 011-1z" stroke="currentColor" stroke-width="1.2" fill="none"/></svg>',
            '<svg width="16" height="16" viewBox="0 0 16 16" fill="none"><path d="M3 4h10M3 8h7M3 12h8" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>',
            '<svg width="16" height="16" viewBox="0 0 16 16" fill="none"><circle cx="5" cy="8" r="1.5" fill="currentColor"/><path d="M8 8h5" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>',
        ];

        // Page select options
        let pageOptions = '';
        for (let p = 0; p < totalPages; p++) {
            const sel = p === bm.pageIndex ? ' selected' : '';
            pageOptions += `<option value="${p}"${sel}>p.${p + 1}</option>`;
        }

        item.innerHTML = `
            <div class="bookmark-icon">${iconSvgs[bm.level] || iconSvgs[0]}</div>
            <input class="bookmark-title-input" value="${bm.title.replace(/"/g, '&quot;')}" placeholder="제목 입력" />
            <select class="bookmark-page-select">${pageOptions}</select>
            <div class="bookmark-controls">
                <button class="bm-btn" title="들여쓰기 (하위)" data-action="indent">
                    <svg width="12" height="12" viewBox="0 0 12 12" fill="none"><path d="M4 2L8 6L4 10" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
                </button>
                <button class="bm-btn" title="내어쓰기 (상위)" data-action="outdent">
                    <svg width="12" height="12" viewBox="0 0 12 12" fill="none"><path d="M8 2L4 6L8 10" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
                </button>
                <button class="bm-btn" title="위로" data-action="up">
                    <svg width="12" height="12" viewBox="0 0 12 12" fill="none"><path d="M6 9V3M3 5.5L6 3L9 5.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
                </button>
                <button class="bm-btn" title="아래로" data-action="down">
                    <svg width="12" height="12" viewBox="0 0 12 12" fill="none"><path d="M6 3V9M3 6.5L6 9L9 6.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
                </button>
                <button class="bm-btn bm-btn-danger" title="삭제" data-action="delete">
                    <svg width="12" height="12" viewBox="0 0 12 12" fill="none"><path d="M3 3L9 9M9 3L3 9" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>
                </button>
            </div>
        `;

        // Event: title change (capture pre-edit snapshot on focus, push only if modified on change)
        const titleInput = item.querySelector('.bookmark-title-input');
        let pendingBmSnap = null;
        titleInput.addEventListener('focus', () => {
            pendingBmSnap = captureMergeSnapshot('북마크 이름 수정');
            titleInput.dataset.origTitle = bm.title;
        });
        titleInput.addEventListener('input', (e) => {
            bm.title = e.target.value;
        });
        titleInput.addEventListener('change', () => {
            if (pendingBmSnap && bm.title !== titleInput.dataset.origTitle) {
                pushMergeSnapshot(pendingBmSnap);
            }
            pendingBmSnap = null;
        });

        // Event: page change
        item.querySelector('.bookmark-page-select').addEventListener('change', (e) => {
            pushMergeHistory('북마크 페이지 변경');
            bm.pageIndex = parseInt(e.target.value);
        });

        // Event: controls
        item.querySelector('[data-action="indent"]').addEventListener('click', () => indentBookmark(bm.id, 1));
        item.querySelector('[data-action="outdent"]').addEventListener('click', () => indentBookmark(bm.id, -1));
        item.querySelector('[data-action="up"]').addEventListener('click', () => moveBookmark(bm.id, -1));
        item.querySelector('[data-action="down"]').addEventListener('click', () => moveBookmark(bm.id, 1));
        item.querySelector('[data-action="delete"]').addEventListener('click', () => removeBookmark(bm.id));

        dom.mergeBookmarkTree.appendChild(item);
    });
}

// Convert flat bookmark list to nested tree for PDF outline generation
function bookmarksToTree(bookmarks) {
    const tree = [];
    const stack = [{ children: tree, level: -1 }];

    for (const bm of bookmarks) {
        const node = { title: bm.title, pageIndex: bm.pageIndex, children: [] };
        while (stack.length > 1 && stack[stack.length - 1].level >= bm.level) {
            stack.pop();
        }
        stack[stack.length - 1].children.push(node);
        stack.push({ ...node, level: bm.level });
    }
    return tree;
}

// Embed PDF outlines (bookmarks) into a PDFDocument using pdf-lib low-level API
function embedBookmarks(pdfDoc, bookmarks) {
    if (!bookmarks || bookmarks.length === 0) return;

    const tree = bookmarksToTree(bookmarks);
    const context = pdfDoc.context;

    function countDescendants(nodes) {
        let count = 0;
        for (const n of nodes) {
            count++;
            count += countDescendants(n.children);
        }
        return count;
    }

    function createItems(items, parentRef) {
        const entries = items.map(item => {
            const pageIndex = Math.min(item.pageIndex, pdfDoc.getPageCount() - 1);
            const pageRef = pdfDoc.getPage(pageIndex).ref;

            const dict = context.obj({
                Title: PDFLib.PDFHexString.fromText(item.title),
                Parent: parentRef,
                Dest: [pageRef, PDFLib.PDFName.of('Fit')],
            });
            const ref = context.register(dict);
            return { ref, dict, item };
        });

        // Link siblings
        for (let i = 0; i < entries.length; i++) {
            if (i > 0) entries[i].dict.set(PDFLib.PDFName.of('Prev'), entries[i - 1].ref);
            if (i < entries.length - 1) entries[i].dict.set(PDFLib.PDFName.of('Next'), entries[i + 1].ref);

            // Recurse children
            if (entries[i].item.children.length > 0) {
                const childEntries = createItems(entries[i].item.children, entries[i].ref);
                entries[i].dict.set(PDFLib.PDFName.of('First'), childEntries[0].ref);
                entries[i].dict.set(PDFLib.PDFName.of('Last'), childEntries[childEntries.length - 1].ref);
                // Positive count = open by default
                const desc = countDescendants(entries[i].item.children);
                entries[i].dict.set(PDFLib.PDFName.of('Count'), PDFLib.PDFNumber.of(desc));
            }
        }

        return entries;
    }

    // Create root outline dictionary
    const outlineDict = context.obj({});
    const outlineRef = context.register(outlineDict);

    const topEntries = createItems(tree, outlineRef);

    if (topEntries.length > 0) {
        outlineDict.set(PDFLib.PDFName.of('Type'), PDFLib.PDFName.of('Outlines'));
        outlineDict.set(PDFLib.PDFName.of('First'), topEntries[0].ref);
        outlineDict.set(PDFLib.PDFName.of('Last'), topEntries[topEntries.length - 1].ref);
        const totalCount = countDescendants(tree);
        outlineDict.set(PDFLib.PDFName.of('Count'), PDFLib.PDFNumber.of(totalCount));

        pdfDoc.catalog.set(PDFLib.PDFName.of('Outlines'), outlineRef);
        // Open bookmark panel by default
        pdfDoc.catalog.set(PDFLib.PDFName.of('PageMode'), PDFLib.PDFName.of('UseOutlines'));
    }
}

// ============================================
//  MERGE: Execute
// ============================================
async function executeMerge() {
    if (state.merge.pages.length === 0) return;

    const op = beginOperation('PDF 병합 중...');
    try {
        const mergedPdf = await PDFLib.PDFDocument.create();
        const total = state.merge.pages.length;

        // Group pages by file
        const fileBufferMap = {};
        state.merge.files.forEach(f => {
            fileBufferMap[f.id] = f.arrayBuffer;
        });

        // Build file type map
        const fileTypeMap = {};
        state.merge.files.forEach(f => { fileTypeMap[f.id] = f; });

        for (let i = 0; i < total; i++) {
            throwIfCancelled(op);
            const page = state.merge.pages[i];
            updateLoading(`페이지 ${i + 1}/${total} 처리 중...`, ((i + 1) / total) * 100);

            const fileInfo = fileTypeMap[page.fileId];

            if (fileInfo.type === 'image') {
                // Embed image as a PDF page
                const imgBytes = new Uint8Array(fileInfo.arrayBuffer);
                let embeddedImg;
                const mime = fileInfo.mimeType;
                if (mime === 'image/png') {
                    embeddedImg = await mergedPdf.embedPng(imgBytes);
                } else if (mime === 'image/jpeg') {
                    embeddedImg = await mergedPdf.embedJpg(imgBytes);
                } else {
                    // For BMP, GIF, TIFF, WebP: convert to PNG via canvas
                    const img = await loadImage(fileInfo.arrayBuffer, mime);
                    const cvs = document.createElement('canvas');
                    cvs.width = img.width; cvs.height = img.height;
                    cvs.getContext('2d').drawImage(img, 0, 0);
                    const pngBlob = await new Promise(r => cvs.toBlob(r, 'image/png'));
                    const pngBuf = await pngBlob.arrayBuffer();
                    embeddedImg = await mergedPdf.embedPng(new Uint8Array(pngBuf));
                }

                // Create page at original image dimensions, draw image, then apply rotation
                const newPage = mergedPdf.addPage([embeddedImg.width, embeddedImg.height]);
                newPage.drawImage(embeddedImg, {
                    x: 0, y: 0,
                    width: embeddedImg.width,
                    height: embeddedImg.height,
                });
                const rot = ((page.rotation % 360) + 360) % 360;
                if (rot !== 0) {
                    newPage.setRotation(PDFLib.degrees(rot));
                }
            } else {
                // PDF page (auto-unlock fallback if somehow encrypted buffer remained)
                let srcPdf;
                try {
                    srcPdf = await PDFLib.PDFDocument.load(fileBufferMap[page.fileId]);
                } catch (pdfErr) {
                    if (/encrypt|password/i.test(pdfErr?.message || '')) {
                        const unlockRes = await inspectAndUnlockPdfBuffer(
                            fileInfo.name,
                            fileBufferMap[page.fileId],
                            (msg) => updateLoading(msg, ((i + 1) / total) * 100)
                        );
                        fileInfo.arrayBuffer = unlockRes.arrayBuffer;
                        fileInfo.unlockedByVirtualPrint = true;
                        fileBufferMap[page.fileId] = unlockRes.arrayBuffer;
                        srcPdf = await PDFLib.PDFDocument.load(unlockRes.arrayBuffer);
                    } else {
                        throw new Error(`"${fileInfo.name}" 처리 실패: ${pdfErr.message}`);
                    }
                }
                const [copiedPage] = await mergedPdf.copyPages(srcPdf, [page.pageIndex]);

                const userRotation = page.rotation - (page.initialRotation || 0);
                if (userRotation !== 0) {
                    const currentRotation = copiedPage.getRotation().angle;
                    copiedPage.setRotation(PDFLib.degrees(currentRotation + userRotation));
                }

                mergedPdf.addPage(copiedPage);
            }
        }

        // Embed bookmarks/outlines
        if (state.merge.bookmarks.length > 0) {
            updateLoading('북마크 삽입 중...', 100);
            embedBookmarks(mergedPdf, state.merge.bookmarks);
        }

        const rawPdfBytes = await mergedPdf.save();
        const qualityOpts = getQualityOptions('merge');
        const optResult = await optimizePdfBytes(
            rawPdfBytes,
            qualityOpts,
            state.merge.bookmarks,
            (msg, pct) => updateLoading(msg, pct)
        );

        const blob = new Blob([optResult.bytes], { type: 'application/pdf' });
        saveAs(blob, 'merged.pdf');
        notifySessionClear('merge', true);

        if (optResult.compressed) {
            const pct = Math.round((optResult.finalSize / Math.max(1, optResult.originalSize)) * 100);
            const extra = optResult.targetBytes && !optResult.hitTarget
                ? ` · 최소 용량(${optResult.dpiUsed} DPI)`
                : ` · ${optResult.dpiUsed} DPI`;
            showToast(
                `병합 및 용량 조절 완료! (${formatFileSize(optResult.originalSize)} → ${formatFileSize(optResult.finalSize)}, ${pct}%${extra})`,
                'success',
                5000
            );
        } else if (optResult.alreadyUnderTarget) {
            showToast(
                `병합 완료! 원본 크기(${formatFileSize(optResult.finalSize)})가 이미 목표 이하입니다.`,
                'success',
                4500
            );
        } else {
            showToast('PDF가 성공적으로 병합되었습니다!', 'success');
        }
    } catch (err) {
        if (isCancelledError(err)) {
            showToast('PDF 병합 작업이 중지되었습니다.', 'warning');
        } else {
            console.error(err);
            showToast('병합 실패: ' + err.message, 'error', 5000);
        }
    }
    hideLoading();
}

// ============================================
//  SPLIT Logic
// ============================================

async function handleSplitFile(files) {
    if (files.length === 0) return;
    const file = files[0];
    const prevSnapshot = state.split.file ? captureSplitSnapshot('파일 교체') : null;

    const op = beginOperation('PDF 파일을 읽는 중...');
    try {
        const rawBuffer = await file.arrayBuffer();
        throwIfCancelled(op);
        const unlockRes = await inspectAndUnlockPdfBuffer(file.name, rawBuffer, (msg) => updateLoading(msg, 20));
        const arrayBuffer = unlockRes.arrayBuffer;
        const pdfDoc = await pdfjsLib.getDocument({ data: arrayBuffer.slice(0) }).promise;

        const nextPages = [];
        try {
            for (let p = 0; p < pdfDoc.numPages; p++) {
                throwIfCancelled(op);
                updateLoading(`페이지 ${p + 1}/${pdfDoc.numPages} 렌더링 중...`, ((p + 1) / pdfDoc.numPages) * 100);
                const pdfPageObj = await pdfDoc.getPage(p + 1);
                const inherentRotation = pdfPageObj.rotate || 0;
                const thumbCanvas = await renderPageThumb(pdfDoc, p, inherentRotation);
                nextPages.push({
                    id: ++pageIdCounter,
                    pageIndex: p,
                    rotation: inherentRotation,
                    initialRotation: inherentRotation,
                    selected: true,
                    thumbCanvas,
                });
            }
        } finally {
            pdfDoc.destroy();
        }

        if (prevSnapshot) pushSplitSnapshot(prevSnapshot);

        state.split.file = {
            name: file.name,
            size: arrayBuffer.byteLength,
            originalSize: file.size,
            arrayBuffer: arrayBuffer,
            pageCount: nextPages.length,
            encrypted: unlockRes.encrypted,
            unlockedByVirtualPrint: unlockRes.unlockedByVirtualPrint,
        };
        state.split.pages = nextPages;

        renderSplitUI();
        if (unlockRes.unlockedByVirtualPrint) {
            showToast(`🔓 암호화된 PDF("${file.name}") 감지 — 가상 PDF 프린터로 해제 완료`, 'warning', 6000);
        } else {
            showToast(`${nextPages.length}페이지가 로드되었습니다.`, 'success');
        }
    } catch (err) {
        if (isCancelledError(err)) {
            showToast('파일 불러오기 작업이 중지되었습니다.', 'warning');
        } else {
            console.error(err);
            showToast(`파일 로드 실패: ${err.message}`, 'error', 5000);
        }
    }
    hideLoading();
}

function renderSplitUI() {
    const hasFile = state.split.file !== null;
    dom.splitDropZone.classList.toggle('hidden', hasFile);
    dom.splitFileInfo.classList.toggle('hidden', !hasFile);
    dom.splitPagesSection.classList.toggle('hidden', !hasFile);
    dom.splitActionBar.classList.toggle('hidden', !hasFile);

    if (hasFile) {
        dom.splitFileName.textContent = state.split.file.name;
        const encTag = state.split.file.unlockedByVirtualPrint
            ? ' · 🔓 암호화→가상인쇄 해제됨'
            : '';
        dom.splitFileMeta.textContent = `${formatFileSize(state.split.file.size)} · ${state.split.file.pageCount}페이지${encTag}`;
        dom.splitPageCount.textContent = state.split.pages.length;
    }

    renderSplitPagesGrid();
    updateSplitUI();
    updateQualityUI('split');
    updateUndoButtons();
    if (hasFile) notifySessionChange('split');
    else notifySessionClear('split', true);
}

function renderSplitPagesGrid() {
    dom.splitPagesGrid.innerHTML = '';
    if (state.split.file) notifySessionChange('split');
    state.split.pages.forEach((page, idx) => {
        const card = createPageCard(page, idx, 'split');
        dom.splitPagesGrid.appendChild(card);
    });
}

function getSplitChunkSize() {
    const raw = parseInt(state.split.chunkSize, 10);
    return Number.isFinite(raw) && raw >= 1 ? Math.min(999, raw) : 1;
}

function buildSplitChunks(selectedPages, chunkSize) {
    const size = Math.max(1, parseInt(chunkSize, 10) || 1);
    const chunks = [];
    for (let i = 0; i < selectedPages.length; i += size) {
        chunks.push(selectedPages.slice(i, i + size));
    }
    return chunks;
}

function updateSplitUI() {
    const selectedPages = state.split.pages.filter(p => p.selected);
    const selectedCount = selectedPages.length;
    const totalCount = state.split.pages.length;
    const chunkSize = getSplitChunkSize();
    const chunks = buildSplitChunks(selectedPages, chunkSize);

    // Update merge button label
    dom.splitMergeLabel.textContent =
        selectedCount === totalCount
            ? `전체 ${totalCount}페이지 → 하나의 PDF`
            : `선택한 ${selectedCount}페이지 → 하나의 PDF`;
    dom.splitMergeBtn.disabled = selectedCount === 0;

    // Show/hide N-page chunk controls (PDF output only)
    dom.splitChunkGroup?.classList.toggle('hidden', state.split.format !== 'pdf');
    if (dom.splitChunkSize && document.activeElement !== dom.splitChunkSize) {
        dom.splitChunkSize.value = String(chunkSize);
    }
    document.querySelectorAll('[data-split-chunk]').forEach(btn => {
        btn.classList.toggle('active', parseInt(btn.getAttribute('data-split-chunk'), 10) === chunkSize);
    });
    if (dom.splitChunkPreview) {
        if (selectedCount === 0 || state.split.format !== 'pdf') {
            dom.splitChunkPreview.textContent = '';
        } else if (chunkSize === 1) {
            dom.splitChunkPreview.textContent = `→ ${selectedCount}개 파일`;
        } else {
            const counts = chunks.slice(0, 4).map(c => c.length).join('·');
            const tail = chunks.length > 4 ? '…' : '';
            dom.splitChunkPreview.textContent = `→ ${chunks.length}개 파일 (${counts}${tail}쪽)`;
        }
    }

    // Update split download button label
    if (state.split.format === 'pdf' && chunkSize > 1) {
        if (selectedCount === 0) {
            dom.splitDownloadLabel.textContent = `${chunkSize}쪽씩 묶어 추출`;
        } else if (chunks.length <= 1) {
            dom.splitDownloadLabel.textContent = `${selectedCount}페이지 → 1개 PDF (${chunkSize}쪽씩)`;
        } else {
            dom.splitDownloadLabel.textContent = `${selectedCount}페이지 → ${chunkSize}쪽씩 ${chunks.length}개 PDF (ZIP)`;
        }
    } else {
        dom.splitDownloadLabel.textContent =
            selectedCount === totalCount
                ? `전체 ${totalCount}페이지 개별 분할`
                : `선택한 ${selectedCount}페이지 개별 분할`;
    }
    dom.splitDownloadBtn.disabled = selectedCount === 0;

    // Show/hide format options based on mode
    // (merge always outputs PDF, split can output PDF/PNG/JPEG)

    // Update select all button text
    dom.splitSelectAll.querySelector('span')?.remove();
    const span = document.createElement('span');
    span.textContent = selectedCount === totalCount ? '전체 해제' : '전체 선택';
    dom.splitSelectAll.appendChild(span);
    // Remove old text nodes
    dom.splitSelectAll.childNodes.forEach(n => {
        if (n.nodeType === Node.TEXT_NODE) n.remove();
    });
    updateQualityUI('split');
    if (state.split.file) notifySessionChange('split');
}

function removeSplitFile() {
    if (state.split.file) {
        pushSplitHistory(`파일 제거(${state.split.file.name})`);
    }
    state.split.file = null;
    state.split.pages = [];
    renderSplitUI();
    dom.splitDropZone.classList.remove('hidden');
    dom.splitFileInfo.classList.add('hidden');
    dom.splitPagesSection.classList.add('hidden');
    dom.splitActionBar.classList.add('hidden');
}

// ============================================
//  SPLIT: Execute (individual split)
// ============================================
async function executeSplit() {
    const selectedPages = state.split.pages.filter(p => p.selected);
    if (selectedPages.length === 0) return;

    const format = state.split.format;
    const scale = state.split.scale;
    const totalPages = state.split.file.pageCount;
    const qualityOpts = getQualityOptions('split');

    const op = beginOperation('분할 중...');
    try {
        if (format === 'pdf') {
            const srcPdf = await PDFLib.PDFDocument.load(state.split.file.arrayBuffer);
            const baseName = state.split.file.name.replace(/\.pdf$/i, '');
            const chunkSize = getSplitChunkSize();
            const chunks = buildSplitChunks(selectedPages, chunkSize);

            if (chunks.length === 1) {
                const chunk = chunks[0];
                const newPdf = await PDFLib.PDFDocument.create();
                for (let k = 0; k < chunk.length; k++) {
                    throwIfCancelled(op);
                    const page = chunk[k];
                    const [copiedPage] = await newPdf.copyPages(srcPdf, [page.pageIndex]);
                    const userRotation = page.rotation - (page.initialRotation || 0);
                    if (userRotation !== 0) {
                        const cur = copiedPage.getRotation().angle;
                        copiedPage.setRotation(PDFLib.degrees(cur + userRotation));
                    }
                    newPdf.addPage(copiedPage);
                }
                const rawBytes = await newPdf.save();
                const optRes = await optimizePdfBytes(rawBytes, qualityOpts, [], (msg, pct) => updateLoading(msg, pct));
                const blob = new Blob([optRes.bytes], { type: 'application/pdf' });
                const firstNum = zeroPad(chunk[0].pageIndex + 1, totalPages);
                const lastNum = zeroPad(chunk[chunk.length - 1].pageIndex + 1, totalPages);
                const outName = chunk.length === 1
                    ? `${baseName}_page${firstNum}.pdf`
                    : `${baseName}_p${firstNum}-p${lastNum}.pdf`;
                saveAs(blob, outName);
            } else {
                const zip = new JSZip();
                const perChunkOpts = qualityOpts.mode === 'target'
                    ? { ...qualityOpts, targetBytes: Math.max(10240, Math.round(qualityOpts.targetBytes / chunks.length)) }
                    : qualityOpts;

                for (let cIdx = 0; cIdx < chunks.length; cIdx++) {
                    throwIfCancelled(op);
                    const chunk = chunks[cIdx];
                    updateLoading(
                        chunkSize > 1
                            ? `묶음 ${cIdx + 1}/${chunks.length} 분할 중... (${chunk.length}쪽)`
                            : `페이지 ${cIdx + 1}/${chunks.length} 분할 중...`,
                        ((cIdx + 1) / chunks.length) * 100
                    );
                    const newPdf = await PDFLib.PDFDocument.create();
                    for (let k = 0; k < chunk.length; k++) {
                        throwIfCancelled(op);
                        const page = chunk[k];
                        const [copiedPage] = await newPdf.copyPages(srcPdf, [page.pageIndex]);
                        const userRotation = page.rotation - (page.initialRotation || 0);
                        if (userRotation !== 0) {
                            const cur = copiedPage.getRotation().angle;
                            copiedPage.setRotation(PDFLib.degrees(cur + userRotation));
                        }
                        newPdf.addPage(copiedPage);
                    }
                    const rawBytes = await newPdf.save();
                    const optRes = await optimizePdfBytes(rawBytes, perChunkOpts);
                    const firstNum = zeroPad(chunk[0].pageIndex + 1, totalPages);
                    const lastNum = zeroPad(chunk[chunk.length - 1].pageIndex + 1, totalPages);
                    const entryName = chunk.length === 1
                        ? `${baseName}_page${firstNum}.pdf`
                        : `${baseName}_part${String(cIdx + 1).padStart(3, '0')}_p${firstNum}-p${lastNum}.pdf`;
                    zip.file(entryName, optRes.bytes);
                }

                const zipBlob = await zip.generateAsync({ type: 'blob' });
                const zipName = chunkSize > 1
                    ? `${baseName}_split_${chunkSize}pages_each.zip`
                    : `${baseName}_pages.zip`;
                saveAs(zipBlob, zipName);
            }
        } else {
            // Image format (png / jpeg)
            const pdfDoc = await pdfjsLib.getDocument({ data: state.split.file.arrayBuffer.slice(0) }).promise;
            const baseName = state.split.file.name.replace(/\.pdf$/i, '');

            if (selectedPages.length === 1) {
                const page = selectedPages[0];
                const pdfPage = await pdfDoc.getPage(page.pageIndex + 1);
                const viewport = pdfPage.getViewport({ scale: scale, rotation: page.rotation });
                const canvas = document.createElement('canvas');
                canvas.width = viewport.width;
                canvas.height = viewport.height;
                const ctx = canvas.getContext('2d');
                await pdfPage.render({ canvasContext: ctx, viewport }).promise;

                canvas.toBlob((blob) => {
                    saveAs(blob, `${baseName}_page${zeroPad(page.pageIndex + 1, totalPages)}.${format}`);
                }, format === 'png' ? 'image/png' : 'image/jpeg', 0.92);
            } else {
                const zip = new JSZip();
                for (let i = 0; i < selectedPages.length; i++) {
                    throwIfCancelled(op);
                    const page = selectedPages[i];
                    updateLoading(`페이지 ${i + 1}/${selectedPages.length}`, ((i + 1) / selectedPages.length) * 100);
                    const pdfPage = await pdfDoc.getPage(page.pageIndex + 1);
                    const viewport = pdfPage.getViewport({ scale: scale, rotation: page.rotation });
                    const canvas = document.createElement('canvas');
                    canvas.width = viewport.width;
                    canvas.height = viewport.height;
                    const ctx = canvas.getContext('2d');
                    await pdfPage.render({ canvasContext: ctx, viewport }).promise;

                    const blob = await new Promise(resolve => {
                        canvas.toBlob(resolve, format === 'png' ? 'image/png' : 'image/jpeg', 0.92);
                    });
                    zip.file(`${baseName}_page${zeroPad(page.pageIndex + 1, totalPages)}.${format}`, blob);
                }
                const zipBlob = await zip.generateAsync({ type: 'blob' });
                saveAs(zipBlob, `${baseName}_pages.zip`);
            }
            pdfDoc.destroy();
        }
        showToast('다운로드가 완료되었습니다!', 'success');
        notifySessionClear('split', true);
    } catch (err) {
        if (isCancelledError(err)) {
            showToast('분할 작업이 중지되었습니다.', 'warning');
        } else {
            console.error(err);
            showToast('분할 실패: ' + err.message, 'error');
        }
    }
    hideLoading();
}

// ============================================
//  SPLIT: Merge selected into single PDF
// ============================================
async function executeSplitMerge() {
    const selectedPages = state.split.pages.filter(p => p.selected);
    if (selectedPages.length === 0) return;

    const op = beginOperation('선택 페이지를 하나의 PDF로 추출 중...');
    try {
        const srcPdf = await PDFLib.PDFDocument.load(state.split.file.arrayBuffer);
        const newPdf = await PDFLib.PDFDocument.create();
        const baseName = state.split.file.name.replace(/\.pdf$/i, '');

        for (let i = 0; i < selectedPages.length; i++) {
            throwIfCancelled(op);
            const page = selectedPages[i];
            updateLoading(`페이지 ${i + 1}/${selectedPages.length}`, ((i + 1) / selectedPages.length) * 100);
            const [copiedPage] = await newPdf.copyPages(srcPdf, [page.pageIndex]);
            const userRotation3 = page.rotation - (page.initialRotation || 0);
            if (userRotation3 !== 0) {
                const cur = copiedPage.getRotation().angle;
                copiedPage.setRotation(PDFLib.degrees(cur + userRotation3));
            }
            newPdf.addPage(copiedPage);
        }

        const rawPdfBytes = await newPdf.save();
        const qualityOpts = getQualityOptions('split');
        const optResult = await optimizePdfBytes(
            rawPdfBytes,
            qualityOpts,
            [],
            (msg, pct) => updateLoading(msg, pct)
        );

        const blob = new Blob([optResult.bytes], { type: 'application/pdf' });
        saveAs(blob, `${baseName}_extracted_${selectedPages.length}pages.pdf`);
        notifySessionClear('split', true);
        if (optResult.compressed) {
            const pct = Math.round((optResult.finalSize / Math.max(1, optResult.originalSize)) * 100);
            showToast(
                `${selectedPages.length}페이지 추출 및 압축 완료! (${formatFileSize(optResult.originalSize)} → ${formatFileSize(optResult.finalSize)}, ${pct}% · ${optResult.dpiUsed} DPI)`,
                'success',
                5000
            );
        } else {
            showToast(`${selectedPages.length}페이지가 하나의 PDF로 추출되었습니다!`, 'success');
        }
    } catch (err) {
        if (isCancelledError(err)) {
            showToast('추출 작업이 중지되었습니다.', 'warning');
        } else {
            console.error(err);
            showToast('추출 실패: ' + err.message, 'error');
        }
    }
    hideLoading();
}

// ============================================
//  Preview Modal (with Zoom & Caching)
// ============================================
function syncPreviewZoomSelect() {
    if (!dom.previewZoomSelect) return;
    if (state.preview.zoomMode === 'fit') {
        dom.previewZoomSelect.value = 'fit';
        return;
    }
    if (state.preview.zoomMode === 'width') {
        dom.previewZoomSelect.value = 'width';
        return;
    }
    const valStr = String(Number(state.preview.zoomScale.toFixed(2)));
    let opt = Array.from(dom.previewZoomSelect.options).find(o => o.value === valStr);
    if (!opt) {
        // Remove any prior temporary custom option
        dom.previewZoomSelect.querySelectorAll('option[data-custom-zoom="1"]').forEach(o => o.remove());
        opt = document.createElement('option');
        opt.value = valStr;
        opt.textContent = `${Math.round(state.preview.zoomScale * 100)}%`;
        opt.dataset.customZoom = '1';
        dom.previewZoomSelect.appendChild(opt);
    }
    dom.previewZoomSelect.value = valStr;
}

function clearPreviewCache() {
    if (state.preview.cachedPdfDoc) {
        try { state.preview.cachedPdfDoc.destroy(); } catch (e) {}
        state.preview.cachedPdfDoc = null;
    }
    state.preview.cachedFileKey = null;
    state.preview.cachedImgKey = null;
    state.preview.cachedImg = null;
}

async function openPreview(mode, pageIndex) {
    const pages = mode === 'merge' ? state.merge.pages : state.split.pages;
    state.preview.pages = pages;
    state.preview.currentIndex = pageIndex;
    state.preview.zoomMode = 'fit';
    state.preview.zoomScale = 1;
    syncPreviewZoomSelect();

    dom.previewModal.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    await renderPreview();
}

function closePreview() {
    state.preview.renderToken++;
    dom.previewModal.classList.add('hidden');
    document.body.style.overflow = '';
    if (state.preview.pdfDoc) {
        state.preview.pdfDoc.destroy();
        state.preview.pdfDoc = null;
    }
    clearPreviewCache();
    state.preview.pdfDocs = null;
}

async function renderPreview() {
    const pages = state.preview.pages;
    const idx = state.preview.currentIndex;
    if (!pages || idx < 0 || idx >= pages.length) return;

    const token = ++state.preview.renderToken;
    const page = pages[idx];
    dom.previewPageInfo.textContent = `${idx + 1} / ${pages.length}`;
    dom.previewRotationLabel.textContent = `${page.rotation}°`;
    dom.previewTitle.textContent = `페이지 ${idx + 1}${page.fileName ? ' — ' + page.fileName : ''}`;

    // Nav buttons
    dom.previewPrev.style.visibility = idx > 0 ? 'visible' : 'hidden';
    dom.previewNext.style.visibility = idx < pages.length - 1 ? 'visible' : 'hidden';

    try {
        let appliedScale = 1;
        if (state.mode === 'merge') {
            const file = state.merge.files.find(f => f.id === page.fileId);
            if (!file) return;
            if (file.type === 'image') {
                const imgKey = `merge-img-${file.id}`;
                if (state.preview.cachedImgKey !== imgKey || !state.preview.cachedImg) {
                    state.preview.cachedImg = await loadImage(file.arrayBuffer, file.mimeType);
                    state.preview.cachedImgKey = imgKey;
                }
                if (token !== state.preview.renderToken) return;
                appliedScale = renderImagePreview(state.preview.cachedImg, page.rotation, state.preview.zoomMode, state.preview.zoomScale);
            } else {
                const fileKey = `merge-pdf-${file.id}`;
                if (state.preview.cachedFileKey !== fileKey || !state.preview.cachedPdfDoc) {
                    clearPreviewCache();
                    state.preview.cachedPdfDoc = await pdfjsLib.getDocument({ data: file.arrayBuffer.slice(0) }).promise;
                    state.preview.cachedFileKey = fileKey;
                }
                if (token !== state.preview.renderToken) return;
                appliedScale = await renderPagePreview(
                    state.preview.cachedPdfDoc,
                    page.pageIndex,
                    page.rotation,
                    state.preview.zoomMode,
                    state.preview.zoomScale,
                    token
                );
            }
        } else {
            const fileKey = `split-pdf-${state.split.file.name}-${state.split.file.size}`;
            if (state.preview.cachedFileKey !== fileKey || !state.preview.cachedPdfDoc) {
                clearPreviewCache();
                state.preview.cachedPdfDoc = await pdfjsLib.getDocument({ data: state.split.file.arrayBuffer.slice(0) }).promise;
                state.preview.cachedFileKey = fileKey;
            }
            if (token !== state.preview.renderToken) return;
            appliedScale = await renderPagePreview(
                state.preview.cachedPdfDoc,
                page.pageIndex,
                page.rotation,
                state.preview.zoomMode,
                state.preview.zoomScale,
                token
            );
        }
        if (token === state.preview.renderToken && appliedScale) {
            state.preview.lastRenderedCssScale = appliedScale;
        }
    } catch (err) {
        console.error('Preview render error:', err);
    }
}

function stepPreviewZoom(delta) {
    const base = state.preview.zoomMode === 'custom'
        ? state.preview.zoomScale
        : (state.preview.lastRenderedCssScale || 1);
    const next = Math.max(0.25, Math.min(3.5, Math.round((base + delta) * 20) / 20));
    state.preview.zoomMode = 'custom';
    state.preview.zoomScale = next;
    syncPreviewZoomSelect();
    renderPreview();
}

async function previewRotate(degrees) {
    const pages = state.preview.pages;
    const idx = state.preview.currentIndex;
    if (!pages || !pages[idx]) return;

    if (state.mode === 'merge') pushMergeHistory('미리보기 회전');
    else pushSplitHistory('미리보기 회전');

    const page = pages[idx];
    page.rotation = ((page.rotation + degrees) % 360 + 360) % 360;

    // Re-render thumb and preview
    try {
        if (state.mode === 'merge') {
            const file = state.merge.files.find(f => f.id === page.fileId);
            if (file.type === 'image') {
                const img = await loadImage(file.arrayBuffer, file.mimeType);
                page.thumbCanvas = renderImageThumb(img, page.rotation);
            } else {
                const pdfDoc = await pdfjsLib.getDocument({ data: file.arrayBuffer.slice(0) }).promise;
                page.thumbCanvas = await renderPageThumb(pdfDoc, page.pageIndex, page.rotation);
                pdfDoc.destroy();
            }
            renderMergePagesGrid();
        } else {
            const pdfDoc = await pdfjsLib.getDocument({ data: state.split.file.arrayBuffer.slice(0) }).promise;
            page.thumbCanvas = await renderPageThumb(pdfDoc, page.pageIndex, page.rotation);
            pdfDoc.destroy();
            renderSplitPagesGrid();
        }
    } catch (err) {
        // silent
    }

    await renderPreview();
}

// ============================================
//  Event Bindings
// ============================================

// Merge
setupDropZone(dom.mergeDropZone, dom.mergeFileInput, handleMergeFiles, true);
dom.mergeSelectBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    dom.mergeFileInput.click();
});
dom.mergeAddMore.addEventListener('click', () => dom.mergeFileInput.click());
dom.mergeSortAsc.addEventListener('click', () => sortFiles('asc'));
dom.mergeSortDesc.addEventListener('click', () => sortFiles('desc'));

// --- Section-wide drag & drop for adding more files ---
(function setupMergeSectionDragDrop() {
    const section = dom.mergeSection;
    let dragCounter = 0;

    section.addEventListener('dragenter', (e) => {
        // Only respond to external file drops, not internal reorder
        if (e.dataTransfer.types.includes('application/x-merge-pages')) return;
        if (e.dataTransfer.types.includes('application/x-merge-files')) return;
        if (!e.dataTransfer.types.includes('Files')) return;
        dragCounter++;
        if (dragCounter === 1) {
            section.classList.add('section-drag-active');
        }
    });

    section.addEventListener('dragover', (e) => {
        if (e.dataTransfer.types.includes('application/x-merge-pages')) return;
        if (e.dataTransfer.types.includes('application/x-merge-files')) return;
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
    });

    section.addEventListener('dragleave', (e) => {
        if (e.dataTransfer.types.includes('application/x-merge-pages')) return;
        if (e.dataTransfer.types.includes('application/x-merge-files')) return;
        if (!e.dataTransfer.types.includes('Files')) return;
        dragCounter--;
        if (dragCounter <= 0) {
            dragCounter = 0;
            section.classList.remove('section-drag-active');
        }
    });

    section.addEventListener('drop', (e) => {
        // Don't intercept internal reorder
        if (e.dataTransfer.types.includes('application/x-merge-pages')) return;
        if (e.dataTransfer.types.includes('application/x-merge-files')) return;

        dragCounter = 0;
        section.classList.remove('section-drag-active');

        // Don't intercept if the initial drop zone handled it
        if (!dom.mergeDropZone.classList.contains('hidden')) return;

        e.preventDefault();
        e.stopPropagation();
        const files = [...e.dataTransfer.files].filter(isSupportedFile);
        if (files.length) {
            handleMergeFiles(files);
        } else {
            showToast('지원되지 않는 파일 형식입니다.', 'error');
        }
    });
})();
dom.mergeClearAll.addEventListener('click', () => {
    if (state.merge.files.length > 0) pushMergeHistory('전체 파일 삭제');
    state.merge.files = [];
    state.merge.pages = [];
    state.merge.bookmarks = [];
    renderMergeUI();
    dom.mergeDropZone.classList.remove('hidden');
    showToast('전체 파일이 제거되었습니다.', 'info');
});

[dom.mergeUndoBtn, dom.mergeFileUndoBtn, dom.mergeEmptyUndoBtn].forEach(btn => {
    btn?.addEventListener('click', undoMerge);
});
function getSelectedRotateAngle(selectEl) {
    const val = parseInt(selectEl?.value, 10);
    return (val === 90 || val === 180 || val === 270) ? val : 90;
}

function formatRotateLabel(deltaDegrees) {
    const dir = deltaDegrees < 0 ? '반시계' : '시계';
    return `${dir} ${Math.abs(deltaDegrees)}°`;
}

async function rotateMergePages(targetPages, deltaDegrees, scopeLabel) {
    if (!targetPages || targetPages.length === 0) return;
    const rotText = formatRotateLabel(deltaDegrees);
    pushMergeHistory(`${scopeLabel} ${rotText} 회전`);
    const op = beginOperation(`${scopeLabel} ${rotText} 회전 중...`);
    let cancelled = false;
    const pdfCache = new Map();
    const imgCache = new Map();

    try {
        for (let i = 0; i < targetPages.length; i++) {
            throwIfCancelled(op);
            const page = targetPages[i];
            page.rotation = ((page.rotation + deltaDegrees) % 360 + 360) % 360;
            updateLoading(`${i + 1}/${targetPages.length}`, ((i + 1) / targetPages.length) * 100);
            try {
                const file = state.merge.files.find(f => f.id === page.fileId);
                if (!file) continue;
                if (file.type === 'image') {
                    if (!imgCache.has(file.id)) {
                        imgCache.set(file.id, await loadImage(file.arrayBuffer, file.mimeType));
                    }
                    page.thumbCanvas = renderImageThumb(imgCache.get(file.id), page.rotation);
                } else {
                    if (!pdfCache.has(file.id)) {
                        pdfCache.set(file.id, await pdfjsLib.getDocument({ data: file.arrayBuffer.slice(0) }).promise);
                    }
                    page.thumbCanvas = await renderPageThumb(pdfCache.get(file.id), page.pageIndex, page.rotation);
                }
            } catch (err) { /* skip */ }
        }
    } catch (err) {
        if (isCancelledError(err)) cancelled = true;
        else throw err;
    } finally {
        for (const doc of pdfCache.values()) {
            try { doc.destroy(); } catch (_) { /* ignore */ }
        }
    }
    renderMergePagesGrid();
    hideLoading();
    showToast(cancelled ? '회전 작업이 중지되었습니다.' : `${scopeLabel}가 ${rotText} 회전되었습니다.`, cancelled ? 'warning' : 'success');
}

dom.mergeRotateSelectedCCW?.addEventListener('click', () => {
    const selectedPages = state.merge.pages.filter(p => p._selected);
    if (selectedPages.length === 0) {
        showToast('회전할 페이지를 Ctrl+클릭으로 선택해주세요.', 'error');
        return;
    }
    const angle = getSelectedRotateAngle(dom.mergeRotateAngle);
    rotateMergePages(selectedPages, -angle, `선택 ${selectedPages.length}페이지`);
});
dom.mergeRotateSelected?.addEventListener('click', () => {
    const selectedPages = state.merge.pages.filter(p => p._selected);
    if (selectedPages.length === 0) {
        showToast('회전할 페이지를 Ctrl+클릭으로 선택해주세요.', 'error');
        return;
    }
    const angle = getSelectedRotateAngle(dom.mergeRotateAngle);
    rotateMergePages(selectedPages, angle, `선택 ${selectedPages.length}페이지`);
});
dom.mergeRotateAllCCW?.addEventListener('click', () => {
    if (state.merge.pages.length === 0) return;
    const angle = getSelectedRotateAngle(dom.mergeRotateAngle);
    rotateMergePages(state.merge.pages, -angle, '전체 페이지');
});
dom.mergeRotateAll?.addEventListener('click', () => {
    if (state.merge.pages.length === 0) return;
    const angle = getSelectedRotateAngle(dom.mergeRotateAngle);
    rotateMergePages(state.merge.pages, angle, '전체 페이지');
});
dom.mergePdfBtn.addEventListener('click', executeMerge);

// Bookmark controls
dom.mergeAddBookmark.addEventListener('click', () => {
    addBookmark('새 북마크', 0, 0);
});
dom.mergeAutoBookmark.addEventListener('click', autoGenerateBookmarks);
dom.mergeClearBookmarks.addEventListener('click', () => {
    if (state.merge.bookmarks.length > 0) pushMergeHistory('북마크 전체 삭제');
    state.merge.bookmarks = [];
    renderBookmarkTree();
    showToast('북마크가 전체 삭제되었습니다.', 'info');
});

// Quality / size optimization controls (shared helper for merge & split)
function bindQualityControls(prefix) {
    dom[`${prefix}QualityMode`]?.addEventListener('change', () => updateQualityUI(prefix));
    dom[`${prefix}OutDpi`]?.addEventListener('change', () => updateQualityUI(prefix));
    dom[`${prefix}OutJpgQuality`]?.addEventListener('change', () => updateQualityUI(prefix));
    dom[`${prefix}TargetSize`]?.addEventListener('input', () => updateQualityUI(prefix));
    dom[`${prefix}TargetUnit`]?.addEventListener('change', () => updateQualityUI(prefix));
    dom[`${prefix}TargetPercent`]?.addEventListener('input', () => updateQualityUI(prefix));
    document.querySelectorAll(`[data-${prefix}-pct]`).forEach(btn => {
        btn.addEventListener('click', () => {
            const pctInput = dom[`${prefix}TargetPercent`];
            if (pctInput) {
                pctInput.value = btn.getAttribute(`data-${prefix}-pct`);
                updateQualityUI(prefix);
            }
        });
    });
}
bindQualityControls('merge');
bindQualityControls('split');

// Split
setupDropZone(dom.splitDropZone, dom.splitFileInput, handleSplitFile);
dom.splitSelectBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    dom.splitFileInput.click();
});
dom.splitRemoveFile.addEventListener('click', removeSplitFile);

[dom.splitUndoBtn, dom.splitEmptyUndoBtn].forEach(btn => {
    btn?.addEventListener('click', undoSplit);
});

dom.splitSelectAll.addEventListener('click', () => {
    if (state.split.pages.length === 0) return;
    pushSplitHistory('전체 선택/해제');
    const allSelected = state.split.pages.every(p => p.selected);
    state.split.pages.forEach(p => p.selected = !allSelected);
    renderSplitPagesGrid();
    updateSplitUI();
});

async function rotateSplitPages(targetPages, deltaDegrees, scopeLabel) {
    if (!state.split.file || !targetPages || targetPages.length === 0) return;
    const rotText = formatRotateLabel(deltaDegrees);
    pushSplitHistory(`${scopeLabel} ${rotText} 회전`);
    const op = beginOperation(`${scopeLabel} ${rotText} 회전 중...`);
    let cancelled = false;
    const pdfDoc = await pdfjsLib.getDocument({ data: state.split.file.arrayBuffer.slice(0) }).promise;
    try {
        for (let i = 0; i < targetPages.length; i++) {
            throwIfCancelled(op);
            const page = targetPages[i];
            page.rotation = ((page.rotation + deltaDegrees) % 360 + 360) % 360;
            updateLoading(`${i + 1}/${targetPages.length}`, ((i + 1) / targetPages.length) * 100);
            try {
                page.thumbCanvas = await renderPageThumb(pdfDoc, page.pageIndex, page.rotation);
            } catch (err) { /* skip */ }
        }
    } catch (err) {
        if (isCancelledError(err)) cancelled = true;
        else throw err;
    } finally {
        try { pdfDoc.destroy(); } catch (_) { /* ignore */ }
    }
    renderSplitPagesGrid();
    hideLoading();
    showToast(cancelled ? '회전 작업이 중지되었습니다.' : `${scopeLabel}가 ${rotText} 회전되었습니다.`, cancelled ? 'warning' : 'success');
}

dom.splitRotateSelectedCCW?.addEventListener('click', () => {
    const selectedPages = state.split.pages.filter(p => p.selected);
    if (selectedPages.length === 0) {
        showToast('회전할 페이지를 선택해주세요.', 'error');
        return;
    }
    const angle = getSelectedRotateAngle(dom.splitRotateAngle);
    rotateSplitPages(selectedPages, -angle, `선택 ${selectedPages.length}페이지`);
});
dom.splitRotateAll?.addEventListener('click', () => {
    const selectedPages = state.split.pages.filter(p => p.selected);
    if (selectedPages.length === 0) {
        showToast('회전할 페이지를 선택해주세요.', 'error');
        return;
    }
    const angle = getSelectedRotateAngle(dom.splitRotateAngle);
    rotateSplitPages(selectedPages, angle, `선택 ${selectedPages.length}페이지`);
});
dom.splitRotateAllPagesCCW?.addEventListener('click', () => {
    if (state.split.pages.length === 0) return;
    const angle = getSelectedRotateAngle(dom.splitRotateAngle);
    rotateSplitPages(state.split.pages, -angle, '전체 페이지');
});
dom.splitRotateAllPagesCW?.addEventListener('click', () => {
    if (state.split.pages.length === 0) return;
    const angle = getSelectedRotateAngle(dom.splitRotateAngle);
    rotateSplitPages(state.split.pages, angle, '전체 페이지');
});

// Split format buttons
dom.splitFormatSelector.addEventListener('click', (e) => {
    const btn = e.target.closest('.format-btn');
    if (!btn) return;
    dom.splitFormatSelector.querySelectorAll('.format-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    state.split.format = btn.dataset.format;

    // Show/hide scale options for image formats & quality/chunk bar for PDF
    dom.splitScaleGroup.classList.toggle('hidden', state.split.format === 'pdf');
    dom.splitChunkGroup?.classList.toggle('hidden', state.split.format !== 'pdf');
    updateQualityUI('split');
    updateSplitUI();
});

dom.splitScale.addEventListener('change', () => {
    state.split.scale = parseInt(dom.splitScale.value);
    if (state.split.file) notifySessionChange('split');
});

dom.splitChunkSize?.addEventListener('input', () => {
    const val = parseInt(dom.splitChunkSize.value, 10);
    if (Number.isFinite(val) && val >= 1) {
        state.split.chunkSize = Math.min(999, val);
        updateSplitUI();
    }
});

dom.splitChunkSize?.addEventListener('change', () => {
    state.split.chunkSize = getSplitChunkSize();
    dom.splitChunkSize.value = String(state.split.chunkSize);
    updateSplitUI();
});

document.querySelectorAll('[data-split-chunk]').forEach(btn => {
    btn.addEventListener('click', () => {
        const val = parseInt(btn.getAttribute('data-split-chunk'), 10);
        if (Number.isFinite(val) && val >= 1) {
            state.split.chunkSize = Math.min(999, val);
            if (dom.splitChunkSize) dom.splitChunkSize.value = String(state.split.chunkSize);
            updateSplitUI();
        }
    });
});

dom.splitMergeBtn.addEventListener('click', executeSplitMerge);
dom.splitDownloadBtn.addEventListener('click', executeSplit);

// Preview modal
dom.previewClose.addEventListener('click', closePreview);
dom.previewModal.addEventListener('click', (e) => {
    if (e.target === dom.previewModal) closePreview();
});
dom.previewPrev.addEventListener('click', () => {
    if (state.preview.currentIndex > 0) {
        state.preview.currentIndex--;
        renderPreview();
    }
});
dom.previewNext.addEventListener('click', () => {
    if (state.preview.currentIndex < state.preview.pages.length - 1) {
        state.preview.currentIndex++;
        renderPreview();
    }
});
dom.previewRotateCCW.addEventListener('click', () => previewRotate(-90));
dom.previewRotateCW.addEventListener('click', () => previewRotate(90));

// Preview Modal Zoom Controls
dom.previewZoomOut?.addEventListener('click', () => stepPreviewZoom(-0.25));
dom.previewZoomIn?.addEventListener('click', () => stepPreviewZoom(0.25));
dom.previewZoomReset?.addEventListener('click', () => {
    state.preview.zoomMode = 'fit';
    state.preview.zoomScale = 1;
    syncPreviewZoomSelect();
    renderPreview();
});
dom.previewZoomSelect?.addEventListener('change', () => {
    const v = dom.previewZoomSelect.value;
    if (v === 'fit' || v === 'width') {
        state.preview.zoomMode = v;
        state.preview.zoomScale = 1;
    } else {
        state.preview.zoomMode = 'custom';
        state.preview.zoomScale = parseFloat(v) || 1;
    }
    renderPreview();
});
dom.previewCanvasWrap?.addEventListener('wheel', (e) => {
    if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        stepPreviewZoom(e.deltaY < 0 ? 0.15 : -0.15);
    }
}, { passive: false });

// Keyboard navigation & Undo shortcuts
document.addEventListener('keydown', (e) => {
    const activeTag = (document.activeElement?.tagName || '').toUpperCase();
    const isTyping = activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT' || document.activeElement?.isContentEditable;

    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && !isTyping) {
        if (state.mode === 'merge') {
            e.preventDefault();
            undoMerge();
            return;
        }
        if (state.mode === 'split') {
            e.preventDefault();
            undoSplit();
            return;
        }
    }

    if (!dom.previewModal.classList.contains('hidden')) {
        if (e.key === 'Escape') closePreview();
        if (e.key === 'ArrowLeft') {
            if (state.preview.currentIndex > 0) {
                state.preview.currentIndex--;
                renderPreview();
            }
        }
        if (e.key === 'ArrowRight') {
            if (state.preview.currentIndex < state.preview.pages.length - 1) {
                state.preview.currentIndex++;
                renderPreview();
            }
        }
        if (e.key === '+' || e.key === '=') {
            e.preventDefault();
            stepPreviewZoom(0.25);
        } else if (e.key === '-' || e.key === '_') {
            e.preventDefault();
            stepPreviewZoom(-0.25);
        } else if (e.key === '0') {
            e.preventDefault();
            state.preview.zoomMode = 'fit';
            state.preview.zoomScale = 1;
            syncPreviewZoomSelect();
            renderPreview();
        }
    }
});

// Window resize => recalculate preview
window.addEventListener('resize', () => {
    if (!dom.previewModal.classList.contains('hidden')) {
        renderPreview();
    }
});

// ============================================
//  Session Persistence Bridge (IndexedDB & .pdftk)
// ============================================
window.__pdfToolkitBridge = {
    getCurrentTab: () => state.mode,
    switchTab: (tab) => switchTab(tab),
    showLoading,
    updateLoading,
    hideLoading,
    showToast,
    ops: {
        beginOperation,
        throwIfCancelled,
        isCancelledError,
        getOperationSignal,
        updateLoading,
        hideLoading,
        showToast,
    },
    setRestoring: (flag) => {
        isRestoringSession = !!flag;
    },
    merge: {
        hasData: () => state.merge.files.length > 0,
        serialize: () => {
            if (state.merge.files.length === 0) return null;
            const binaryFiles = [];
            const fileKeyById = new Map();
            const serializedFiles = state.merge.files.map((f, idx) => {
                const key = `merge_file_${idx}`;
                fileKeyById.set(f.id, key);
                binaryFiles.push({
                    key,
                    arrayBuffer: f.arrayBuffer.slice(0),
                });
                return {
                    key,
                    id: f.id,
                    name: f.name,
                    size: f.size,
                    type: f.type,
                    mimeType: f.mimeType || '',
                    pageCount: f.pageCount,
                    encrypted: !!f.encrypted,
                    unlockedByVirtualPrint: !!f.unlockedByVirtualPrint,
                    convertedFrom: f.convertedFrom || '',
                    originalName: f.originalName || '',
                    _selected: !!f._selected,
                };
            });
            const serializedPages = state.merge.pages.map(p => ({
                id: p.id,
                fileId: p.fileId,
                fileKey: fileKeyById.get(p.fileId) || null,
                fileName: p.fileName,
                type: p.type,
                pageIndex: p.pageIndex,
                rotation: p.rotation || 0,
                initialRotation: p.initialRotation || 0,
                _selected: !!p._selected,
            }));
            const serializedBookmarks = state.merge.bookmarks.map(b => ({
                id: b.id,
                title: b.title,
                pageIndex: b.pageIndex,
                level: b.level,
            }));
            return {
                meta: {
                    files: serializedFiles,
                    pages: serializedPages,
                    bookmarks: serializedBookmarks,
                    quality: readQualitySettings('merge'),
                },
                binaryFiles,
            };
        },
        restore: async (meta, binaryMap, onProgress = null) => {
            if (!meta || !Array.isArray(meta.files) || meta.files.length === 0) return false;
            const restoredFiles = [];
            const fileObjById = new Map();
            let maxFileId = fileIdCounter;
            for (const fm of meta.files) {
                const rawBuf = binaryMap.get(fm.key);
                if (!rawBuf) continue;
                const copyBuf = rawBuf.slice(0);
                maxFileId = Math.max(maxFileId, fm.id || 0);
                const fileObj = {
                    id: fm.id,
                    name: fm.name,
                    size: fm.size || copyBuf.byteLength,
                    type: fm.type || 'pdf',
                    mimeType: fm.mimeType || '',
                    arrayBuffer: copyBuf,
                    pageCount: fm.pageCount || 1,
                    encrypted: !!fm.encrypted,
                    unlockedByVirtualPrint: !!fm.unlockedByVirtualPrint,
                    convertedFrom: fm.convertedFrom || '',
                    originalName: fm.originalName || '',
                    _selected: !!fm._selected,
                };
                restoredFiles.push(fileObj);
                fileObjById.set(fileObj.id, fileObj);
            }
            if (restoredFiles.length === 0) return false;
            fileIdCounter = Math.max(fileIdCounter, maxFileId);

            // Cache decoded PDF docs / images by fileId so multi-page PDFs open once per file
            const pdfCache = new Map();
            const imgCache = new Map();
            const restoredPages = [];
            let maxPageId = pageIdCounter;
            const rawPages = Array.isArray(meta.pages) ? meta.pages : [];
            try {
                for (let i = 0; i < rawPages.length; i++) {
                    const pm = rawPages[i];
                    const fileObj = fileObjById.get(pm.fileId);
                    if (!fileObj) continue;
                    if (onProgress) onProgress(i + 1, rawPages.length);
                    maxPageId = Math.max(maxPageId, pm.id || 0);
                    let thumbCanvas = null;
                    if (fileObj.type === 'image') {
                        if (!imgCache.has(fileObj.id)) {
                            imgCache.set(fileObj.id, await loadImage(fileObj.arrayBuffer, fileObj.mimeType));
                        }
                        thumbCanvas = renderImageThumb(imgCache.get(fileObj.id), pm.rotation || 0);
                    } else {
                        if (!pdfCache.has(fileObj.id)) {
                            pdfCache.set(fileObj.id, await pdfjsLib.getDocument({ data: fileObj.arrayBuffer.slice(0) }).promise);
                        }
                        thumbCanvas = await renderPageThumb(pdfCache.get(fileObj.id), pm.pageIndex, pm.rotation || 0);
                    }
                    restoredPages.push({
                        id: pm.id,
                        fileId: pm.fileId,
                        fileName: pm.fileName || fileObj.name,
                        type: pm.type || fileObj.type,
                        pageIndex: pm.pageIndex,
                        rotation: pm.rotation || 0,
                        initialRotation: pm.initialRotation || 0,
                        thumbCanvas,
                        _selected: !!pm._selected,
                    });
                }
            } finally {
                for (const doc of pdfCache.values()) {
                    try { doc.destroy(); } catch (_) { /* ignore */ }
                }
            }
            pageIdCounter = Math.max(pageIdCounter, maxPageId);

            let maxBmId = bookmarkIdCounter;
            const restoredBookmarks = (Array.isArray(meta.bookmarks) ? meta.bookmarks : []).map(b => {
                maxBmId = Math.max(maxBmId, b.id || 0);
                return {
                    id: b.id,
                    title: b.title || '북마크',
                    pageIndex: typeof b.pageIndex === 'number' ? b.pageIndex : 0,
                    level: typeof b.level === 'number' ? b.level : 0,
                };
            });
            bookmarkIdCounter = Math.max(bookmarkIdCounter, maxBmId);

            state.merge.files = restoredFiles;
            state.merge.pages = restoredPages;
            state.merge.bookmarks = restoredBookmarks;
            state.merge.history = [];
            applyQualitySettings('merge', meta.quality);
            renderMergeUI();
            renderMergePagesGrid();
            return true;
        },
        clear: () => {
            state.merge.files = [];
            state.merge.pages = [];
            state.merge.bookmarks = [];
            state.merge.history = [];
            renderMergeUI();
            renderMergePagesGrid();
        },
    },
    split: {
        hasData: () => state.split.file !== null,
        serialize: () => {
            if (!state.split.file) return null;
            const f = state.split.file;
            const key = 'split_file_0';
            return {
                meta: {
                    file: {
                        key,
                        name: f.name,
                        size: f.size,
                        pageCount: f.pageCount,
                        encrypted: !!f.encrypted,
                        unlockedByVirtualPrint: !!f.unlockedByVirtualPrint,
                    },
                    pages: state.split.pages.map(p => ({
                        id: p.id,
                        pageIndex: p.pageIndex,
                        rotation: p.rotation || 0,
                        initialRotation: p.initialRotation || 0,
                        selected: p.selected !== false,
                    })),
                    format: state.split.format || 'pdf',
                    scale: state.split.scale || 2,
                    chunkSize: getSplitChunkSize(),
                    quality: readQualitySettings('split'),
                },
                binaryFiles: [{ key, arrayBuffer: f.arrayBuffer.slice(0) }],
            };
        },
        restore: async (meta, binaryMap, onProgress = null) => {
            if (!meta || !meta.file) return false;
            const rawBuf = binaryMap.get(meta.file.key);
            if (!rawBuf) return false;
            const copyBuf = rawBuf.slice(0);
            const restoredFile = {
                name: meta.file.name,
                size: meta.file.size || copyBuf.byteLength,
                arrayBuffer: copyBuf,
                pageCount: meta.file.pageCount || 1,
                encrypted: !!meta.file.encrypted,
                unlockedByVirtualPrint: !!meta.file.unlockedByVirtualPrint,
            };

            const pdfDoc = await pdfjsLib.getDocument({ data: copyBuf.slice(0) }).promise;
            const restoredPages = [];
            let maxPageId = pageIdCounter;
            const rawPages = Array.isArray(meta.pages) ? meta.pages : [];
            try {
                for (let i = 0; i < rawPages.length; i++) {
                    const pm = rawPages[i];
                    if (onProgress) onProgress(i + 1, rawPages.length);
                    maxPageId = Math.max(maxPageId, pm.id || 0);
                    const thumbCanvas = await renderPageThumb(pdfDoc, pm.pageIndex, pm.rotation || 0);
                    restoredPages.push({
                        id: pm.id,
                        pageIndex: pm.pageIndex,
                        rotation: pm.rotation || 0,
                        initialRotation: pm.initialRotation || 0,
                        selected: pm.selected !== false,
                        thumbCanvas,
                    });
                }
            } finally {
                try { pdfDoc.destroy(); } catch (_) { /* ignore */ }
            }
            pageIdCounter = Math.max(pageIdCounter, maxPageId);

            state.split.file = restoredFile;
            state.split.pages = restoredPages;
            state.split.format = meta.format || 'pdf';
            state.split.scale = meta.scale || 2;
            state.split.chunkSize = Math.max(1, Math.min(999, parseInt(meta.chunkSize, 10) || 1));
            state.split.history = [];

            dom.splitFormatSelector?.querySelectorAll('.format-btn').forEach(b => {
                b.classList.toggle('active', b.dataset.format === state.split.format);
            });
            dom.splitScaleGroup?.classList.toggle('hidden', state.split.format === 'pdf');
            dom.splitChunkGroup?.classList.toggle('hidden', state.split.format !== 'pdf');
            if (dom.splitScale) dom.splitScale.value = String(state.split.scale);
            if (dom.splitChunkSize) dom.splitChunkSize.value = String(state.split.chunkSize);

            applyQualitySettings('split', meta.quality);
            renderSplitUI();
            return true;
        },
        clear: () => {
            state.split.file = null;
            state.split.pages = [];
            state.split.history = [];
            renderSplitUI();
        },
    },
    redact: null, // populated inside initRedact()
};

console.log('PDF Toolkit initialized.');

// ============================================
// Watermark Module
// ============================================
(function initWatermark() {
    // State
    const wmState = {
        pdfBytes: null,
        pdfPageCount: 0,
        wmBytes: null,
        wmMime: '',
        wmType: 'image', // 'image' | 'pdf'
        previewPage: 1,
    };

    // DOM refs
    const wmDom = {
        pdfInput: $('#wmPdfInput'),
        wmInput: $('#wmWmInput'),
        pdfZone: $('#wmPdfZone'),
        wmZone: $('#wmWmZone'),
        pdfInfo: $('#wmPdfInfo'),
        wmInfo: $('#wmWmInfo'),
        opacitySlider: $('#wmOpacitySlider'),
        scaleSlider: $('#wmScaleSlider'),
        rotateSlider: $('#wmRotateSlider'),
        marginXSlider: $('#wmMarginXSlider'),
        marginYSlider: $('#wmMarginYSlider'),
        posSelect: $('#wmPosSelect'),
        opacityVal: $('#wmOpacityVal'),
        scaleVal: $('#wmScaleVal'),
        rotateVal: $('#wmRotateVal'),
        marginXVal: $('#wmMarginXVal'),
        marginYVal: $('#wmMarginYVal'),
        processBtn: $('#wmProcessBtn'),
        previewBtn: $('#wmPreviewBtn'),
        previewArea: $('#wmPreviewArea'),
        previewPlaceholder: $('#wmPreviewPlaceholder'),
        progressBar: $('#wmProgressBar'),
        progressFill: $('#wmProgressFill'),
        statusMsg: $('#wmStatusMsg'),
        prevPage: $('#wmPrevPage'),
        nextPage: $('#wmNextPage'),
        pageInfo: $('#wmPageInfo'),
    };

    // Slider labels
    wmDom.opacitySlider.addEventListener('input', () => wmDom.opacityVal.textContent = wmDom.opacitySlider.value + '%');
    wmDom.scaleSlider.addEventListener('input', () => wmDom.scaleVal.textContent = wmDom.scaleSlider.value + '%');
    wmDom.rotateSlider.addEventListener('input', () => wmDom.rotateVal.textContent = wmDom.rotateSlider.value + '°');
    wmDom.marginXSlider.addEventListener('input', () => wmDom.marginXVal.textContent = wmDom.marginXSlider.value + 'px');
    wmDom.marginYSlider.addEventListener('input', () => wmDom.marginYVal.textContent = wmDom.marginYSlider.value + 'px');

    // File reading
    function readFileAsBytes(file) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = e => resolve(new Uint8Array(e.target.result));
            reader.onerror = reject;
            reader.readAsArrayBuffer(file);
        });
    }

    // Drag & drop setup
    function setupWmDrop(zone, input) {
        zone.addEventListener('dragover', e => { e.preventDefault(); zone.classList.add('dragover'); });
        zone.addEventListener('dragleave', () => zone.classList.remove('dragover'));
        zone.addEventListener('drop', e => {
            e.preventDefault();
            zone.classList.remove('dragover');
            const file = e.dataTransfer.files[0];
            if (file) {
                const dt = new DataTransfer();
                dt.items.add(file);
                input.files = dt.files;
                input.dispatchEvent(new Event('change'));
            }
        });
    }

    setupWmDrop(wmDom.pdfZone, wmDom.pdfInput);
    setupWmDrop(wmDom.wmZone, wmDom.wmInput);

    // PDF file load
    wmDom.pdfInput.addEventListener('change', async () => {
        const file = wmDom.pdfInput.files[0];
        if (!file) return;
        wmState.pdfBytes = await readFileAsBytes(file);
        try {
            const doc = await PDFLib.PDFDocument.load(wmState.pdfBytes, { ignoreEncryption: true });
            wmState.pdfPageCount = doc.getPageCount();
            wmState.previewPage = 1;
        } catch (e) {
            wmState.pdfPageCount = 0;
            setWmStatus('PDF 파일 읽기 오류: ' + e.message, 'error');
            return;
        }
        wmDom.pdfInfo.textContent = `✓ ${file.name}  (${wmState.pdfPageCount}페이지, ${(file.size / 1024).toFixed(1)}KB)`;
        wmDom.pdfInfo.classList.add('show');
        wmDom.pdfZone.classList.add('has-file');
        checkWmReady();
    });

    // Watermark file load
    wmDom.wmInput.addEventListener('change', async () => {
        const file = wmDom.wmInput.files[0];
        if (!file) return;
        wmState.wmBytes = await readFileAsBytes(file);
        wmState.wmMime = file.type || detectMime(file.name);
        wmState.wmType = (wmState.wmMime === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf'))
            ? 'pdf' : 'image';
        wmDom.wmInfo.textContent = `✓ ${file.name}  (${wmState.wmType === 'pdf' ? 'PDF' : '이미지'}, ${(file.size / 1024).toFixed(1)}KB)`;
        wmDom.wmInfo.classList.add('show');
        wmDom.wmZone.classList.add('has-file');
        checkWmReady();
    });

    function detectMime(name) {
        const ext = name.split('.').pop().toLowerCase();
        return { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' }[ext] || 'image/jpeg';
    }

    function checkWmReady() {
        wmDom.processBtn.disabled = !(wmState.pdfBytes && wmState.wmBytes);
        setWmStatus(wmDom.processBtn.disabled ? '파일을 선택하면 변환을 시작할 수 있습니다' : '준비 완료 — 아래 버튼을 눌러 다운로드');
    }

    // Options
    function getWmOptions() {
        return {
            opacity: parseFloat(wmDom.opacitySlider.value) / 100,
            scale: parseFloat(wmDom.scaleSlider.value) / 100,
            rotate: parseFloat(wmDom.rotateSlider.value) * Math.PI / 180,
            position: wmDom.posSelect.value,
            marginX: parseInt(wmDom.marginXSlider.value),
            marginY: parseInt(wmDom.marginYSlider.value),
        };
    }

    // Core watermark logic
    async function applyWatermark(onProgress) {
        const { PDFDocument, degrees, PDFName, PDFOperator } = PDFLib;
        const opts = getWmOptions();

        const srcDoc = await PDFDocument.load(wmState.pdfBytes, { ignoreEncryption: true });
        const dstDoc = await PDFDocument.create();

        const pageIndices = srcDoc.getPageIndices();
        const embeddedSrcPages = await dstDoc.embedPdf(srcDoc, pageIndices);

        // Prepare watermark embed
        let wmEmbed = null;

        if (wmState.wmType === 'image') {
            let img;
            const mime = wmState.wmMime;
            if (mime === 'image/png') {
                img = await dstDoc.embedPng(wmState.wmBytes);
            } else {
                img = await dstDoc.embedJpg(wmState.wmBytes);
            }
            wmEmbed = { type: 'img', obj: img, width: img.width, height: img.height };
        } else {
            const wmPdf = await PDFDocument.load(wmState.wmBytes, { ignoreEncryption: true });
            const [wmPage] = await dstDoc.embedPdf(wmPdf, [0]);
            const origPage = wmPdf.getPage(0);
            wmEmbed = { type: 'page', obj: wmPage, width: origPage.getWidth(), height: origPage.getHeight() };
        }

        // Multiply blend ExtGState
        const multiplyGs = dstDoc.context.obj({ BM: 'Multiply' });
        const gsMultiplyKey = PDFName.of('GS_Multiply');

        const total = pageIndices.length;

        for (let i = 0; i < total; i++) {
            const srcPage = srcDoc.getPage(i);
            const pw = srcPage.getWidth();
            const ph = srcPage.getHeight();
            const page = dstDoc.addPage([pw, ph]);

            // Scale calc
            const wmAR = wmEmbed.width / wmEmbed.height;
            let drawW, drawH;

            if (opts.position === 'diagonal') {
                const targetW = pw * opts.scale * 0.5;
                drawW = targetW;
                drawH = drawW / wmAR;
            } else {
                if (wmAR >= 1) {
                    drawW = pw * opts.scale;
                    drawH = drawW / wmAR;
                } else {
                    drawH = ph * opts.scale;
                    drawW = drawH * wmAR;
                }
            }

            // Position calc
            let positions = [];
            if (opts.position === 'diagonal') {
                const cols = 3, rows = 3;
                for (let r = 0; r < rows; r++) {
                    for (let c = 0; c < cols; c++) {
                        positions.push({
                            x: (pw / cols) * (c + 0.5) - drawW / 2,
                            y: (ph / rows) * (r + 0.5) - drawH / 2,
                        });
                    }
                }
            } else {
                const margin = 30;
                const posMap = {
                    center: { x: pw / 2 - drawW / 2, y: ph / 2 - drawH / 2 },
                    centerbottom: { x: pw / 2 - drawW / 2, y: margin },
                    topcenter: { x: pw / 2 - drawW / 2, y: ph - drawH - margin },
                    topleft: { x: margin, y: ph - drawH - margin },
                    topright: { x: pw - drawW - margin, y: ph - drawH - margin },
                    bottomleft: { x: margin, y: margin },
                    bottomright: { x: pw - drawW - margin, y: margin },
                };
                const pos = posMap[opts.position] || posMap.center;
                positions.push({ x: pos.x + opts.marginX, y: pos.y - opts.marginY });
            }

            // Step 1: Draw watermark (background layer)
            for (const pos of positions) {
                const drawOpts = {
                    x: pos.x,
                    y: pos.y,
                    width: drawW,
                    height: drawH,
                    rotate: degrees(opts.rotate * 180 / Math.PI),
                    opacity: opts.opacity,
                    xSkew: degrees(0),
                    ySkew: degrees(0),
                };

                if (wmEmbed.type === 'img') {
                    page.drawImage(wmEmbed.obj, drawOpts);
                } else {
                    page.drawPage(wmEmbed.obj, drawOpts);
                }
            }

            // Step 2: Multiply blend mode for original page on top
            const resDict = page.node.get(PDFName.of('Resources'));
            if (resDict) {
                let extGState = resDict.get(PDFName.of('ExtGState'));
                if (!extGState) {
                    extGState = dstDoc.context.obj({});
                    resDict.set(PDFName.of('ExtGState'), extGState);
                }
                extGState.set(gsMultiplyKey, multiplyGs);
            }
            page.pushOperators(PDFOperator.of('gs', [gsMultiplyKey]));

            page.drawPage(embeddedSrcPages[i], {
                x: 0,
                y: 0,
                width: pw,
                height: ph,
            });

            if (onProgress) onProgress((i + 1) / total);
        }

        return await dstDoc.save();
    }

    // Preview
    wmDom.previewBtn.addEventListener('click', () => renderWmPreview(wmState.previewPage));

    wmDom.prevPage.addEventListener('click', () => {
        if (wmState.previewPage > 1) {
            wmState.previewPage--;
            renderWmPreview(wmState.previewPage);
        }
    });

    wmDom.nextPage.addEventListener('click', () => {
        if (wmState.previewPage < wmState.pdfPageCount) {
            wmState.previewPage++;
            renderWmPreview(wmState.previewPage);
        }
    });

    async function renderWmPreview(pageNum) {
        if (!wmState.pdfBytes || !wmState.wmBytes) {
            setWmStatus('미리보기를 생성하려면 두 파일 모두 선택하세요', 'error');
            return;
        }

        wmDom.previewBtn.disabled = true;
        wmDom.previewBtn.textContent = '처리 중...';
        setWmStatus('미리보기 생성 중...');

        try {
            const { PDFDocument } = PDFLib;
            const srcDoc = await PDFDocument.load(wmState.pdfBytes, { ignoreEncryption: true });
            const cnt = srcDoc.getPageCount();
            const idx = Math.min(pageNum - 1, cnt - 1);

            const singleDoc = await PDFDocument.create();
            const [p] = await singleDoc.copyPages(srcDoc, [idx]);
            singleDoc.addPage(p);
            const singleBytes = await singleDoc.save();

            // Temporarily swap state for single page
            const savedPdf = wmState.pdfBytes;
            const savedCnt = wmState.pdfPageCount;
            wmState.pdfBytes = singleBytes;
            wmState.pdfPageCount = 1;

            const resultBytes = await applyWatermark(null);

            wmState.pdfBytes = savedPdf;
            wmState.pdfPageCount = savedCnt;

            // Show via object element
            const blob = new Blob([resultBytes], { type: 'application/pdf' });
            const url = URL.createObjectURL(blob);

            let obj = wmDom.previewArea.querySelector('object');
            if (!obj) {
                obj = document.createElement('object');
                obj.style.cssText = 'width:100%;height:500px;border-radius:6px;border:none;';
                wmDom.previewArea.appendChild(obj);
            }

            obj.data = url + '#toolbar=0&navpanes=0&scrollbar=0';
            obj.type = 'application/pdf';
            wmDom.previewPlaceholder.style.display = 'none';

            updateWmPageNav(pageNum, cnt);
            setWmStatus('미리보기 생성 완료');

            setTimeout(() => URL.revokeObjectURL(url), 60000);
        } catch (e) {
            setWmStatus('미리보기 오류: ' + e.message, 'error');
            console.error(e);
        }

        wmDom.previewBtn.disabled = false;
        wmDom.previewBtn.textContent = '미리보기 생성';
    }

    function updateWmPageNav(current, total) {
        wmDom.pageInfo.textContent = `${current} / ${total}`;
        wmDom.prevPage.disabled = current <= 1;
        wmDom.nextPage.disabled = current >= total;
    }

    // Process & download
    wmDom.processBtn.addEventListener('click', async () => {
        if (!wmState.pdfBytes || !wmState.wmBytes) return;

        wmDom.processBtn.disabled = true;
        wmDom.progressBar.classList.add('show');
        setWmStatus('처리 중...');

        try {
            const resultBytes = await applyWatermark((prog) => {
                wmDom.progressFill.style.width = (prog * 100).toFixed(1) + '%';
                setWmStatus(`처리 중... ${Math.round(prog * wmState.pdfPageCount)} / ${wmState.pdfPageCount} 페이지`);
            });

            wmDom.progressFill.style.width = '100%';
            setWmStatus('다운로드 준비 완료!', 'success');

            const blob = new Blob([resultBytes], { type: 'application/pdf' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = 'watermarked_output.pdf';
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            setTimeout(() => URL.revokeObjectURL(url), 5000);

            setTimeout(() => {
                wmDom.progressBar.classList.remove('show');
                wmDom.progressFill.style.width = '0%';
            }, 2000);

        } catch (e) {
            setWmStatus('처리 오류: ' + e.message, 'error');
            console.error(e);
            wmDom.progressBar.classList.remove('show');
        }

        wmDom.processBtn.disabled = !(wmState.pdfBytes && wmState.wmBytes);
    });

    // Status message
    function setWmStatus(msg, type) {
        wmDom.statusMsg.textContent = msg;
        wmDom.statusMsg.className = 'wm-status-msg' + (type ? ' ' + type : '');
    }

    console.log('Watermark module initialized.');
})();

// ============================================
// Print Conversion Module (Long Screenshot → A4 PDF)
// ============================================
(function initPrintConv() {
    // Paper sizes in mm
    const PAPER_SIZES = {
        a4: { w: 210, h: 297 },
        letter: { w: 216, h: 279 },
        legal: { w: 216, h: 356 },
    };
    const MM_TO_PT = 72 / 25.4; // 1mm = ~2.835pt

    // State
    const pcState = {
        imageData: null,   // data URL
        imageEl: null,     // HTMLImageElement
        fileName: '',
        fileSize: 0,
        slices: [],        // canvas elements for preview
    };

    // DOM refs
    const pcDom = {
        dropZone: $('#pcDropZone'),
        fileInput: $('#pcFileInput'),
        selectBtn: $('#pcSelectBtn'),
        fileInfo: $('#pcFileInfo'),
        fileName: $('#pcFileName'),
        fileMeta: $('#pcFileMeta'),
        removeFile: $('#pcRemoveFile'),
        optionsCard: $('#pcOptionsCard'),
        paperSize: $('#pcPaperSize'),
        orientation: $('#pcOrientation'),
        marginSlider: $('#pcMarginSlider'),
        marginVal: $('#pcMarginVal'),
        overlapSlider: $('#pcOverlapSlider'),
        overlapVal: $('#pcOverlapVal'),
        previewCard: $('#pcPreviewCard'),
        pageCount: $('#pcPageCount'),
        previewInfo: $('#pcPreviewInfo'),
        pagesGrid: $('#pcPagesGrid'),
        actionBar: $('#pcActionBar'),
        actionInfo: $('#pcActionInfo'),
        downloadBtn: $('#pcDownloadBtn'),
        downloadLabel: $('#pcDownloadLabel'),
    };

    // Slider labels
    pcDom.marginSlider.addEventListener('input', () => {
        pcDom.marginVal.textContent = pcDom.marginSlider.value + 'mm';
        if (pcState.imageEl) generatePreview();
    });
    pcDom.overlapSlider.addEventListener('input', () => {
        pcDom.overlapVal.textContent = pcDom.overlapSlider.value + 'mm';
        if (pcState.imageEl) generatePreview();
    });
    pcDom.paperSize.addEventListener('change', () => { if (pcState.imageEl) generatePreview(); });
    pcDom.orientation.addEventListener('change', () => { if (pcState.imageEl) generatePreview(); });

    // Drag & drop
    pcDom.dropZone.addEventListener('dragover', e => { e.preventDefault(); pcDom.dropZone.classList.add('drag-over'); });
    pcDom.dropZone.addEventListener('dragleave', () => pcDom.dropZone.classList.remove('drag-over'));
    pcDom.dropZone.addEventListener('drop', e => {
        e.preventDefault();
        pcDom.dropZone.classList.remove('drag-over');
        const file = e.dataTransfer.files[0];
        if (file && file.type.startsWith('image/')) handlePcFile(file);
    });
    pcDom.dropZone.addEventListener('click', () => pcDom.fileInput.click());
    pcDom.selectBtn.addEventListener('click', e => { e.stopPropagation(); pcDom.fileInput.click(); });
    pcDom.fileInput.addEventListener('change', () => {
        if (pcDom.fileInput.files[0]) handlePcFile(pcDom.fileInput.files[0]);
    });
    pcDom.removeFile.addEventListener('click', removePcFile);

    function handlePcFile(file) {
        pcState.fileName = file.name;
        pcState.fileSize = file.size;

        const reader = new FileReader();
        reader.onload = e => {
            const img = new Image();
            img.onload = () => {
                pcState.imageEl = img;
                pcState.imageData = e.target.result;

                // Show UI
                pcDom.dropZone.classList.add('hidden');
                pcDom.fileInfo.classList.remove('hidden');
                pcDom.optionsCard.classList.remove('hidden');
                pcDom.previewCard.classList.remove('hidden');
                pcDom.actionBar.classList.remove('hidden');

                pcDom.fileName.textContent = file.name;
                pcDom.fileMeta.textContent = `${formatFileSize(file.size)} · ${img.naturalWidth} × ${img.naturalHeight}px`;

                generatePreview();
            };
            img.src = e.target.result;
        };
        reader.readAsDataURL(file);
    }

    function removePcFile() {
        pcState.imageEl = null;
        pcState.imageData = null;
        pcState.slices = [];
        pcDom.dropZone.classList.remove('hidden');
        pcDom.fileInfo.classList.add('hidden');
        pcDom.optionsCard.classList.add('hidden');
        pcDom.previewCard.classList.add('hidden');
        pcDom.actionBar.classList.add('hidden');
        pcDom.pagesGrid.innerHTML = '';
        pcDom.fileInput.value = '';
    }

    function getOptions() {
        const paperKey = pcDom.paperSize.value;
        const orientation = pcDom.orientation.value;
        const paper = PAPER_SIZES[paperKey];
        const marginMm = parseInt(pcDom.marginSlider.value);
        const overlapMm = parseInt(pcDom.overlapSlider.value);

        let pageWmm, pageHmm;
        if (orientation === 'portrait') {
            pageWmm = paper.w;
            pageHmm = paper.h;
        } else {
            pageWmm = paper.h;
            pageHmm = paper.w;
        }

        return { pageWmm, pageHmm, marginMm, overlapMm };
    }

    function generatePreview() {
        const img = pcState.imageEl;
        if (!img) return;

        const { pageWmm, pageHmm, marginMm, overlapMm } = getOptions();

        // Content area in mm
        const contentWmm = pageWmm - 2 * marginMm;
        const contentHmm = pageHmm - 2 * marginMm;

        if (contentWmm <= 0 || contentHmm <= 0) {
            pcDom.previewInfo.textContent = '여백이 너무 큽니다. 여백을 줄여주세요.';
            pcDom.pagesGrid.innerHTML = '';
            pcDom.pageCount.textContent = '0';
            return;
        }

        // Scale factor: map image width to content area width
        // DPI reference: 72pt = 1inch, we work in mm then convert to pt for pdf-lib
        const scale = contentWmm / img.naturalWidth; // mm per pixel
        const scaledHeightMm = img.naturalHeight * scale; // total image height in mm

        // How much image height fits in one page's content area
        const sliceHeightMm = contentHmm;
        const overlapPx = overlapMm / scale; // overlap in image pixels
        const sliceHeightPx = sliceHeightMm / scale; // content height in image pixels

        // Calculate slices
        const slices = [];
        let srcY = 0;
        while (srcY < img.naturalHeight) {
            const remainingPx = img.naturalHeight - srcY;
            const thisSlicePx = Math.min(sliceHeightPx, remainingPx);
            slices.push({ srcY: Math.round(srcY), srcH: Math.round(thisSlicePx) });
            srcY += thisSlicePx - overlapPx;
            if (thisSlicePx >= remainingPx) break; // last slice
        }

        pcState.slices = slices;

        // Update info
        pcDom.pageCount.textContent = slices.length;
        pcDom.previewInfo.textContent = `원본 ${img.naturalWidth}×${img.naturalHeight}px → ${slices.length}페이지 (${pageWmm}×${pageHmm}mm, 여백 ${marginMm}mm, 겹침 ${overlapMm}mm)`;
        pcDom.actionInfo.textContent = `${slices.length}페이지 PDF 생성 준비 완료`;
        pcDom.downloadLabel.textContent = `${slices.length}페이지 PDF 다운로드`;

        // Render preview thumbnails
        pcDom.pagesGrid.innerHTML = '';
        const thumbScale = 0.3; // preview scale

        slices.forEach((slice, idx) => {
            // Create thumbnail canvas
            const canvas = document.createElement('canvas');
            const aspectW = img.naturalWidth;
            const aspectH = slice.srcH;
            // Fit into page aspect ratio for visual accuracy
            const pageAspect = (pageWmm) / (pageHmm);
            const thumbW = 160;
            const thumbH = thumbW / pageAspect;
            canvas.width = thumbW;
            canvas.height = thumbH;
            const ctx = canvas.getContext('2d');

            // Background (paper)
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, thumbW, thumbH);

            // Content area dimensions
            const marginRatio = marginMm / pageWmm;
            const cX = thumbW * marginRatio;
            const cY = thumbH * (marginMm / pageHmm);
            const cW = thumbW * (1 - 2 * marginRatio);
            const cH = thumbH * (1 - 2 * (marginMm / pageHmm));

            // Calculate proportional draw height for this slice (preserve aspect ratio)
            const drawCH = cW * (slice.srcH / img.naturalWidth);
            const actualCH = Math.min(drawCH, cH);

            // Draw the image slice into content area (top-aligned, proportional)
            ctx.drawImage(img, 0, slice.srcY, img.naturalWidth, slice.srcH, cX, cY, cW, actualCH);

            // Draw margin guides (subtle)
            ctx.strokeStyle = 'rgba(124, 165, 255, 0.3)';
            ctx.lineWidth = 0.5;
            ctx.setLineDash([3, 3]);
            ctx.strokeRect(cX, cY, cW, cH);

            // Create card
            const card = document.createElement('div');
            card.className = 'page-card';
            card.style.cursor = 'default';

            const thumbWrap = document.createElement('div');
            thumbWrap.className = 'page-thumb-wrap';
            thumbWrap.style.aspectRatio = `${pageWmm} / ${pageHmm}`;
            thumbWrap.style.background = '#1e293b';
            thumbWrap.appendChild(canvas);
            canvas.style.width = '100%';
            canvas.style.height = '100%';
            canvas.style.objectFit = 'contain';

            const info = document.createElement('div');
            info.className = 'page-info';
            info.innerHTML = `<span class="page-label">페이지 ${idx + 1}</span>`;

            card.appendChild(thumbWrap);
            card.appendChild(info);
            pcDom.pagesGrid.appendChild(card);
        });
    }

    // PDF generation
    pcDom.downloadBtn.addEventListener('click', async () => {
        if (!pcState.imageEl || pcState.slices.length === 0) return;

        showLoading('프린트용 PDF 생성 중...');
        try {
            const { PDFDocument } = PDFLib;
            const img = pcState.imageEl;
            const { pageWmm, pageHmm, marginMm } = getOptions();
            const slices = pcState.slices;

            // Page dimensions in points
            const pageWpt = pageWmm * MM_TO_PT;
            const pageHpt = pageHmm * MM_TO_PT;
            const marginPt = marginMm * MM_TO_PT;
            const contentWpt = pageWpt - 2 * marginPt;
            const contentHpt = pageHpt - 2 * marginPt;

            const pdfDoc = await PDFDocument.create();

            for (let i = 0; i < slices.length; i++) {
                const slice = slices[i];
                updateLoading(`페이지 ${i + 1}/${slices.length}`, ((i + 1) / slices.length) * 100);

                // Render slice to canvas at high resolution
                const renderCanvas = document.createElement('canvas');
                renderCanvas.width = img.naturalWidth;
                renderCanvas.height = slice.srcH;
                const ctx = renderCanvas.getContext('2d');
                ctx.drawImage(img, 0, slice.srcY, img.naturalWidth, slice.srcH, 0, 0, img.naturalWidth, slice.srcH);

                // Convert to PNG bytes
                const pngBlob = await new Promise(resolve => renderCanvas.toBlob(resolve, 'image/png'));
                const pngBytes = new Uint8Array(await pngBlob.arrayBuffer());
                const pngImage = await pdfDoc.embedPng(pngBytes);

                // Add page
                const page = pdfDoc.addPage([pageWpt, pageHpt]);

                // Calculate draw dimensions to fit content area width (preserve aspect ratio)
                const drawW = contentWpt;
                const drawH = Math.min((slice.srcH / img.naturalWidth) * contentWpt, contentHpt);

                // Draw image (PDF y-axis is bottom-up)
                page.drawImage(pngImage, {
                    x: marginPt,
                    y: pageHpt - marginPt - drawH,
                    width: drawW,
                    height: drawH,
                });
            }

            const pdfBytes = await pdfDoc.save();
            const blob = new Blob([pdfBytes], { type: 'application/pdf' });
            const baseName = pcState.fileName.replace(/\.[^.]+$/, '');
            saveAs(blob, `${baseName}_print_${slices.length}pages.pdf`);
            showToast(`${slices.length}페이지 프린트용 PDF가 생성되었습니다!`, 'success');
        } catch (err) {
            console.error(err);
            showToast('PDF 생성 실패: ' + err.message, 'error');
        }
        hideLoading();
    });

    console.log('Print Conversion module initialized.');
})();

// ============================================
// HWP to PDF Module
// ============================================
(() => {
    const hState = {
        files: [],
        lastSelectedIdx: -1
    };
    let hIdCounter = 0;

    const el = {
        dropZone: $('#hwpDropZone'),
        fileInput: $('#hwpFileInput'),
        selectBtn: $('#hwpSelectBtn'),
        fileList: $('#hwpFileList'),
        fileItems: $('#hwpFileItems'),
        fileCount: $('#hwpFileCount'),
        addMore: $('#hwpAddMore'),
        sortAsc: $('#hwpSortAsc'),
        sortDesc: $('#hwpSortDesc'),
        forceSinglePage: $('#hwpForceSinglePage'),
        clearAll: $('#hwpClearAll'),
        actionBar: $('#hwpActionBar'),
        actionInfo: $('#hwpActionInfo'),
        mergeBtn: $('#hwpMergeBtn'),
        separateBtn: $('#hwpSeparateBtn'),
    };

    function renderUI() {
        const hasFiles = hState.files.length > 0;
        el.dropZone.classList.toggle('hidden', hasFiles);
        el.fileList.classList.toggle('hidden', !hasFiles);
        el.actionBar.classList.toggle('hidden', !hasFiles);

        el.fileCount.textContent = hState.files.length;
        el.actionInfo.textContent = `${hState.files.length}개 파일 대기 중`;

        el.fileItems.innerHTML = '';
        hState.files.forEach((file, index) => {
            const item = document.createElement('div');
            item.className = `file-item${file._selected ? ' file-selected' : ''}`;
            item.draggable = true;
            item.dataset.id = file.id;
            item.innerHTML = `
                <div class="file-drag-handle">
                    <span></span><span></span><span></span>
                </div>
                <div class="file-icon-sm">
                    <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
                        <rect x="3" y="1" width="14" height="18" rx="2" fill="#3b82f6" opacity="0.15" stroke="#3b82f6" stroke-width="1.2"/>
                        <text x="10" y="13" text-anchor="middle" fill="#3b82f6" font-size="6" font-weight="700">HWP</text>
                    </svg>
                </div>
                <div class="file-details">
                    <div class="file-name">${file.name}</div>
                    <div class="file-meta">${formatFileSize(file.size)}</div>
                </div>
                <div class="file-actions">
                    <button class="btn-icon btn-danger" title="삭제" data-action="remove">
                        <svg width="14" height="14" viewBox="0 0 14 14" fill="none"><path d="M3 3L11 11M11 3L3 11" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>
                    </button>
                </div>
            `;

            item.querySelector('[data-action="remove"]').addEventListener('click', (e) => {
                e.stopPropagation();
                hState.files = hState.files.filter(f => f.id !== file.id);
                renderUI();
            });

            item.addEventListener('click', (e) => {
                if (e.target.closest('[data-action]')) return;
                if (e.shiftKey && hState.lastSelectedIdx >= 0) {
                    const start = Math.min(hState.lastSelectedIdx, index);
                    const end = Math.max(hState.lastSelectedIdx, index);
                    for (let i = start; i <= end; i++) hState.files[i]._selected = true;
                } else if (e.ctrlKey || e.metaKey) {
                    file._selected = !file._selected;
                } else {
                    const was = file._selected;
                    hState.files.forEach(f => f._selected = false);
                    file._selected = !was;
                }
                hState.lastSelectedIdx = index;
                renderUI();
            });

            item.addEventListener('dragstart', (e) => {
                if (!file._selected) {
                    hState.files.forEach(f => f._selected = false);
                    file._selected = true;
                    renderUI();
                }
                const selectedIds = hState.files.filter(f => f._selected).map(f => f.id);
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('application/x-hwp-files', JSON.stringify(selectedIds));
                item.classList.add('dragging');
            });
            item.addEventListener('dragend', () => {
                item.classList.remove('dragging');
                el.fileItems.querySelectorAll('.drag-target').forEach(x => x.classList.remove('drag-target'));
            });
            item.addEventListener('dragover', (e) => {
                if (e.dataTransfer.types.includes('application/x-hwp-files')) {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                    item.classList.add('drag-target');
                }
            });
            item.addEventListener('dragleave', () => item.classList.remove('drag-target'));
            item.addEventListener('drop', (e) => {
                item.classList.remove('drag-target');
                if (!e.dataTransfer.types.includes('application/x-hwp-files')) return;
                e.preventDefault();
                e.stopPropagation();

                const selectedIds = JSON.parse(e.dataTransfer.getData('application/x-hwp-files'));
                const moved = [];
                const remaining = [];
                hState.files.forEach(f => selectedIds.includes(f.id) ? moved.push(f) : remaining.push(f));
                
                let insertIdx = remaining.findIndex(f => f.id === file.id);
                if (insertIdx === -1) insertIdx = remaining.length;
                remaining.splice(insertIdx, 0, ...moved);
                hState.files = remaining;
                renderUI();
            });

            el.fileItems.appendChild(item);
        });
    }

    function handleFiles(files) {
        fetch('http://localhost:8080/api/keep-alive').catch(() => {});
        files.forEach(f => {
            hState.files.push({
                id: ++hIdCounter,
                name: f.name,
                size: f.size,
                file: f,
                _selected: false
            });
        });
        renderUI();
        showToast(`${files.length}개 파일 추가됨`, 'success');
    }

    setupDropZone(el.dropZone, el.fileInput, handleFiles, false);
    // override setupDropZone filter
    el.dropZone.addEventListener('drop', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        el.dropZone.classList.remove('drag-over');
        const files = [...ev.dataTransfer.files].filter(isConvertibleDocFile);
        if (files.length) handleFiles(files);
        else showToast('지원되는 문서(HWP/HWPX, XLSX/XLS/CELL, MD, TXT, HTML) 파일만 추가할 수 있습니다.', 'error');
    }, { capture: true });
    el.fileInput.addEventListener('change', (ev) => {
        ev.stopPropagation();
        const files = [...el.fileInput.files].filter(isConvertibleDocFile);
        if (files.length) handleFiles(files);
        el.fileInput.value = '';
    }, { capture: true });

    el.addMore.addEventListener('click', () => el.fileInput.click());
    el.clearAll.addEventListener('click', () => {
        if (!confirm('모든 HWP 파일을 목록에서 삭제하시겠습니까?')) return;
        hState.files = [];
        renderUI();
    });

    el.sortAsc.addEventListener('click', () => {
        hState.files.sort((a, b) => a.name.localeCompare(b.name, 'ko'));
        renderUI();
    });
    el.sortDesc.addEventListener('click', () => {
        hState.files.sort((a, b) => b.name.localeCompare(a.name, 'ko'));
        renderUI();
    });

    async function convertHwp(fileObj, idx, total, op = currentOp) {
        throwIfCancelled(op);
        updateLoading(`(${idx}/${total}) ${fileObj.name} 변환 중...`, (idx / total) * 100);
        try {
            const forceSinglePage = el.forceSinglePage ? !!el.forceSinglePage.checked : true;
            const conv = await convertDocViaServer(fileObj.file, {
                forceSinglePage,
                signal: getOperationSignal(op),
            });
            return conv.arrayBuffer;
        } catch (err) {
            if (isCancelledError(err)) throw err;
            throw new Error(`[${fileObj.name}] 변환 실패: ` + err.message);
        }
    }

    el.separateBtn.addEventListener('click', async () => {
        if (!hState.files.length) return;
        const op = beginOperation('문서 → PDF 변환 시작...', 0);
        const zip = new JSZip();
        let successCount = 0;
        let userCancelled = false;

        try {
            for (let i = 0; i < hState.files.length; i++) {
                throwIfCancelled(op);
                const f = hState.files[i];
                try {
                    const pdfBuffer = await convertHwp(f, i + 1, hState.files.length, op);
                    const pdfName = f.name.replace(/\.[^.]+$/, '.pdf');
                    zip.file(pdfName, pdfBuffer);
                    successCount++;
                } catch (err) {
                    if (isCancelledError(err)) throw err;
                    console.error(err);
                    showToast(err.message, 'error');
                }
            }

            throwIfCancelled(op);
            if (successCount > 0) {
                updateLoading('ZIP 압축 중...', 100);
                const content = await zip.generateAsync({ type: 'blob' });
                saveAs(content, 'Converted_PDFs.zip');
                showToast(`${successCount}개 파일 변환 완료!`, 'success');
            }
        } catch (err) {
            if (isCancelledError(err)) {
                userCancelled = true;
            } else {
                console.error(err);
                showToast('변환 실패: ' + err.message, 'error');
            }
        } finally {
            hideLoading();
            if (userCancelled) showToast('변환 작업이 중지되었습니다.', 'warning');
        }
    });

    el.mergeBtn.addEventListener('click', async () => {
        if (!hState.files.length) return;
        const op = beginOperation('문서 변환 및 병합 시작...', 0);
        let successCount = 0;
        let userCancelled = false;

        try {
            const mergedPdf = await PDFLib.PDFDocument.create();

            for (let i = 0; i < hState.files.length; i++) {
                throwIfCancelled(op);
                const f = hState.files[i];
                try {
                    const pdfBuffer = await convertHwp(f, i + 1, hState.files.length, op);
                    const pdfDoc = await PDFLib.PDFDocument.load(pdfBuffer);
                    const pages = await mergedPdf.copyPages(pdfDoc, pdfDoc.getPageIndices());
                    pages.forEach(p => mergedPdf.addPage(p));
                    successCount++;
                } catch (err) {
                    if (isCancelledError(err)) throw err;
                    console.error(err);
                    showToast(err.message, 'error');
                }
            }

            throwIfCancelled(op);
            if (successCount > 0) {
                updateLoading('최종 PDF 생성 중...', 100);
                const pdfBytes = await mergedPdf.save();
                const blob = new Blob([pdfBytes], { type: 'application/pdf' });
                saveAs(blob, 'Merged_Documents.pdf');
                showToast(`${successCount}개 파일 병합 완료!`, 'success');
            }
        } catch (err) {
            if (isCancelledError(err)) {
                userCancelled = true;
            } else {
                console.error(err);
                showToast('변환·병합 실패: ' + err.message, 'error');
            }
        } finally {
            hideLoading();
            if (userCancelled) showToast('변환·병합 작업이 중지되었습니다.', 'warning');
        }
    });

    // ============================================
    // HWP Background Server Controller & UI Badge
    // ============================================
    const badgeEl = $('#hwpServerBadge');
    const statusTextEl = $('#hwpServerStatusText');
    const noticeEl = $('#hwpServerOffNotice');
    const retryBtn = $('#hwpRetryConnectBtn');
    let isServerOnline = false;
    let toastShownOnce = false;

    function setServerBadge(online, text = null) {
        const wasOffline = !isServerOnline;
        isServerOnline = online;
        if (!badgeEl || !statusTextEl) return;
        badgeEl.classList.remove('status-on', 'status-off');
        if (online) {
            badgeEl.classList.add('status-on');
            statusTextEl.textContent = text || '변환서버 ON';
            if (noticeEl) noticeEl.classList.add('hidden');

            if (wasOffline && !toastShownOnce && state.mode === 'hwp') {
                toastShownOnce = true;
                showToast('🎉 HWP 변환 로컬 엔진 연동 성공! (100% 오프라인 무소음 모드)', 'success');
            }
        } else {
            badgeEl.classList.add('status-off');
            statusTextEl.textContent = text || '변환서버 OFF (안내)';
            if (noticeEl && state.mode === 'hwp') noticeEl.classList.remove('hidden');
            toastShownOnce = false;
        }
    }

    async function checkServerStatus() {
        try {
            const res = await fetch('http://localhost:8080/api/status', { signal: AbortSignal.timeout(1200) });
            if (res.ok) {
                setServerBadge(true, '변환서버 ON');
                return true;
            }
        } catch (e) {}
        setServerBadge(false, '변환서버 OFF (클릭/안내)');
        return false;
    }

    async function wakeServer() {
        const alive = await checkServerStatus();
        if (alive) return true;

        setServerBadge(false, '서버 연결 중...');
        // Custom Protocol 호출로 숨겨진 백엔드 자동 가동 시도
        try {
            const iframe = document.createElement('iframe');
            iframe.style.display = 'none';
            iframe.src = 'pdftoolkit://start';
            document.body.appendChild(iframe);
            setTimeout(() => iframe.remove(), 2000);
        } catch(e) {}

        // 최대 10회 주기적 확인 (1초 간격) — Promise로 감싸서 await 가능
        return new Promise((resolve) => {
            let tries = 0;
            const interval = setInterval(async () => {
                tries++;
                const ok = await checkServerStatus();
                if (ok) {
                    clearInterval(interval);
                    showToast('🎉 한글 백그라운드 변환 서버가 준비되었습니다!', 'success');
                    resolve(true);
                } else if (tries >= 10) {
                    clearInterval(interval);
                    setServerBadge(false, '변환서버 OFF (클릭/안내)');
                    resolve(false);
                }
            }, 1000);
        });
    }

    function shutdownServer() {
        if (!isServerOnline) return;
        fetch('http://localhost:8080/api/shutdown', { method: 'POST' }).catch(() => {});
        setServerBadge(false, '변환서버 OFF');
    }

    window.wakeHwpServer = wakeServer;
    window.shutdownHwpServer = shutdownServer;

    if (badgeEl) {
        badgeEl.addEventListener('click', () => {
            if (!isServerOnline) {
                showToast('백그라운드 서버 구동을 시도합니다...', 'info');
                wakeServer();
            } else {
                showToast('변환 서버가 정상 구동 중입니다.', 'success');
                fetch('http://localhost:8080/api/keep-alive').catch(() => {});
            }
        });
    }

    if (retryBtn) {
        retryBtn.addEventListener('click', () => {
            showToast('서버 접속 상태를 확인하는 중입니다...', 'info');
            wakeServer();
        });
    }

    // 스마트 감지 타이머 (꺼져있을 때는 2초마다 쾌속 감지, 켜져있을 때는 10초마다 워치독 감지)
    setInterval(() => {
        if (state.mode === 'hwp') {
            checkServerStatus();
        }
    }, isServerOnline ? 10000 : 2000);

    // URL 파라미터나 해시에 hwp가 있으면 초기 탭으로 HWP 선택
    if (window.location.search.includes('tab=hwp') || window.location.hash.includes('hwp')) {
        setTimeout(() => switchTab('hwp'), 50);
    } else if (state.mode === 'hwp') {
        wakeServer();
    }

})();

// ============================================
// Redact (개인정보 보호 / 비식별화) Module
// ============================================
(function initRedact() {
    'use strict';

    // ---- Private State ----
    const rdState = {
        file: null,           // { name, arrayBuffer }
        pdfDoc: null,         // pdfjsLib document
        numPages: 0,
        currentPage: 1,
        masks: [],            // { id, type:'auto'|'manual', page, rect:{x,y,w,h}, label, originalText }
        maskColor: 'black',
        mode: 'select',       // 'select' | 'draw'
        maskIdCounter: 0,
        drawing: false,
        drawStart: { x: 0, y: 0 },
        renderScale: 1.5,     // 정규 좌표계 기준 스케일 (auto-detect/OCR/save 공유)
        zoom: 1.0,            // 미리보기 표시 배율
        zoomMode: 'custom',   // 'fit' | 'custom'
        baseWidth: 0,
        baseHeight: 0,
        renderToken: 0,
    };

    // ---- DOM Cache ----
    const rdDom = {
        dropZone:       $('#rdDropZone'),
        fileInput:      $('#rdFileInput'),
        workspace:      $('#rdWorkspace'),
        fileName:       $('#rdFileName'),
        filePages:      $('#rdFilePages'),
        clearBtn:       $('#rdClearBtn'),
        colorRadios:    $$('input[name="rdColor"]'),
        detectBtn:      $('#rdDetectBtn'),
        categoryChecks: $$('#rdCategoryChecks input[type="checkbox"]'),
        prevPageBtn:    $('#rdPrevPage'),
        nextPageBtn:    $('#rdNextPage'),
        pageInfo:       $('#rdPageInfo'),
        zoomOutBtn:     $('#rdZoomOut'),
        zoomSelect:     $('#rdZoomSelect'),
        zoomInBtn:      $('#rdZoomIn'),
        zoomResetBtn:   $('#rdZoomReset'),
        modeSelectBtn:  $('#rdModeSelect'),
        modeDrawBtn:    $('#rdModeDraw'),
        canvasWrap:     $('#rdCanvasWrap'),
        canvasInner:    $('#rdCanvasInner'),
        canvasBase:     $('#rdCanvasBase'),
        maskLayer:      $('#rdMaskLayer'),
        maskCount:      $('#rdMaskCount'),
        resultList:     $('#rdResultList'),
        actionBar:      $('#rdActionBar'),
        actionTitle:    $('#rdActionTitle'),
        actionDesc:     $('#rdActionDesc'),
        saveDpi:        $('#rdSaveDpi'),
        saveBtn:        $('#rdSaveBtn'),
        // Windows Local OCR controls
        localOcrBtn:    $('#rdLocalOcrBtn'),
        ocrScope:       $('#rdOcrScope'),
        ocrPreset:      $('#rdOcrPreset'),
        ocrRelaxed:     $('#rdOcrRelaxed'),
        ocrEngineBadge: $('#rdOcrEngineBadge'),
    };

    // ---- Checksum & Domain Validators ----
    function validateKoreanRRN(raw) {
        const digits = raw.replace(/[-.\s–—一二]/g, '');
        if (digits.length !== 13) return false;
        // 월·일 범위 검증
        const mm = parseInt(digits.substring(2, 4), 10);
        const dd = parseInt(digits.substring(4, 6), 10);
        if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return false;
        // 가중치 체크섬
        const weights = [2, 3, 4, 5, 6, 7, 8, 9, 2, 3, 4, 5];
        let sum = 0;
        for (let i = 0; i < 12; i++) sum += parseInt(digits[i], 10) * weights[i];
        const check = (11 - (sum % 11)) % 10;
        return check === parseInt(digits[12], 10);
    }

    function isDummyNumeric(raw) {
        const digits = String(raw || '').replace(/\D/g, '');
        if (!digits) return true;
        if (/^0+$/.test(digits)) return true;
        const zeroCount = (digits.match(/0/g) || []).length;
        if (digits.length >= 4 && (zeroCount / digits.length) >= 0.8) return true;
        if (/00000/.test(digits) && (digits.length - zeroCount) <= 3) return true;
        return false;
    }

    function containsDateLikeSegment(raw) {
        const s = String(raw || '').normalize('NFKC').trim();
        if (!s) return false;
        // 1) 완전한 연월일 (예: 2025-07-24, 20250624, 2018-08-24)
        if (/(?:19|20)\d{2}[-.\s]?(?:0[1-9]|1[0-2])[-.\s]?(?:0[1-9]|[12]\d|3[01])/.test(s)) return true;
        // 2) 하이픈 연월 패턴 (예: 2025-05, 2008-03-201)
        if (/(?:19|20)\d{2}-(?:0[1-9]|1[0-2])(?:-|$|\D)/.test(s)) return true;
        // 3) 앞자리 1자가 잘린 연월일 OCR 오인식 (예: 007-11-13, 014-03-22, 025-07-24, 980-07-24)
        if (/(?:^|[^\d])(?:0[0-2]\d|9[7-9]\d)-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])(?:$|[^\d])/.test(s)) return true;
        return false;
    }

    function validateDriverLicense(raw) {
        const s = String(raw || '').normalize('NFKC').trim();
        if (!/\d{2}[-.\s]\d{2}[-.\s]\d{6}[-.\s]\d{2}/.test(s)) return false;
        const digits = s.replace(/\D/g, '');
        if (digits.length !== 12) return false;
        if (isDummyNumeric(s) || containsDateLikeSegment(s)) return false;
        const region = parseInt(digits.substring(0, 2), 10);
        return region >= 11 && region <= 28;
    }

    const KOREAN_COMMON_SURNAMES = new Set(
        '김이박최정강조윤장임한오서신권황안송전홍유고문양손배조백허남심노하곽성차주우구신임전민류나진지엄채원천방공현함변염여추노도소석선설마길연위표명기반왕금옥육인맹제모탁국어은편용'.split('')
    );
    const COMPOUND_SURNAMES = ['남궁', '선우', '제갈', '황보', '사공', '서문', '독고'];
    const FORM_LABEL_STOPWORDS = new Set([
        '성명', '이름', '주민', '주민번호', '주민등록', '주민등록번호', '외국인번호', '외국인등록번호',
        '전화', '전화번호', '연락처', '휴대폰', '휴대전화', '핸드폰', '유선전화', '번호', '연락',
        '주소', '거주지', '배송지', '수령지', '현주소', '도로명', '상세주소', '번지', '건물번지',
        '이메일', '메일', '전자우편', '계좌', '계좌번호', '은행', '입금계좌', '출금계좌', '환불계좌',
        '예금주', '신청인', '근로자', '사업주', '대표자', '담당자', '작성자', '민원인', '피보험자',
        '보호자', '수취인', '고객명', '회원명', '대상자', '수급자', '대리인', '참여자', '본인',
        '서명', '날인', '인장', '도장', '확인', '확인자', '내용', '사실', '사실확인', '사실확인내용',
        '형식', '예시', '참고', '작성', '주세요', '기입', '기재', '해당', '해당없음', '없음',
        '합계', '소계', '총계', '관계', '구분', '항목', '직위', '직책', '부서', '소속', '근무',
        '기간', '일자', '날짜', '연월일', '생년월일', '성별', '국적', '여권', '여권번호', '면허',
        '운전면허', '건강보험', '보험증', '카드', '카드번호', '지급', '금액', '원결', '결재',
        '접수', '처리', '발급', '발행', '통장', '사본', '첨부', '제출', '동의', '거부', '동의함',
        '미동의', '비고', '기타', '내역', '목록', '서식', '양식', '문서', '안내', '주의', '경고',
        '김치', '이상', '박수', '정리', '조치', '강조', '장소', '임시', '한글', '신규', '전달',
        '고용', '배달', '백지', '심사', '하단', '차량', '진행', '원본', '공고', '현황', '변동',
        '여부', '선정', '위반', '기한', '금지', '인정', '최종', '최소', '최대', '강원', '전남',
        '전북', '경남', '경북', '충남', '충북', '제주', '서울', '부산', '대구', '인천', '광주',
        '대전', '울산', '세종', '경기', '오전', '오후', '이내', '이후', '이전', '남성', '여성',
        '한식', '중식', '양식', '간식', '일시', '일정', '정원', '조항', '강제', '장기', '단기',
        '신고', '신분', '권리', '안건', '송부', '홍보', '유지', '고지', '문의', '양해', '손실',
        '배상', '조사', '백분', '허가', '남녀', '심의', '노무', '노사', '하고', '성격', '차이',
        '주관', '주요', '주간', '우편', '우대', '구체', '구비', '민원', '나열', '진술', '지급액',
        '채용', '원서', '천원', '방문', '방식', '공통', '공사', '현장', '함께', '변경', '추진',
        '도착', '소재', '소재지', '석식', '선임', '설치', '연장', '연봉', '위원', '위탁', '표준',
        '명단', '명칭', '기준', '기본', '기초', '반려', '반환', '금일', '금전', '인적', '인원',
        '계약', '제외', '제도', '국세', '진단', '어려', '은닉', '편의', '용도', '전화번'
    ]);

    function validateKoreanNameValue(raw) {
        const s = String(raw || '').normalize('NFKC').trim();
        if (!s) return false;
        // 괄호/설명/구두점 섞인 문장 배제
        if (/[()\[\]{}?!.,;:/\\0-9A-Za-z]/.test(s)) return false;
        const compact = s.replace(/\s+/g, '');
        if (!/^[가-힣]{2,5}$/.test(compact)) return false;
        if (FORM_LABEL_STOPWORDS.has(compact)) return false;
        if (/(?:성명|전화|번호|주민|주소|연락|이메일|계좌|확인|기재|형식|내용|주세요|서명|날인|없음|해당|합계|비고|생년|월일|사실|접수|발급|동의)/.test(compact)) {
            return false;
        }
        if (compact.length === 5) {
            return COMPOUND_SURNAMES.some(cs => compact.startsWith(cs));
        }
        return KOREAN_COMMON_SURNAMES.has(compact[0]);
    }

    function isFormNoiseText(text) {
        const s = String(text || '').normalize('NFKC').trim();
        if (!s) return true;
        const compact = s.replace(/\s+/g, '');
        if (FORM_LABEL_STOPWORDS.has(compact)) return true;
        // 괄호로 둘러싸인 양식 안내문 (예: (휴대 전화), (성명))
        if (/^\([^()]{1,20}\)$/.test(s)) return true;
        if (/^(?:번\s*호|성\s*명|이\s*름|주\s*소|연\s*락\s*처|주\s*민\s*번\s*호)$/i.test(s)) return true;
        if (/(?:기재하여|형식으로|작성하여|해당하는|사실확인|좀\s*주세요|주세요|입력하세요|적어주세요|기입하세요)/.test(s)) return true;
        return false;
    }

    function validateLuhn(raw) {
        const digits = raw.replace(/[-.\s]/g, '');
        if (digits.length < 13 || digits.length > 19) return false;
        let sum = 0;
        let alt = false;
        for (let i = digits.length - 1; i >= 0; i--) {
            let n = parseInt(digits[i], 10);
            if (isNaN(n)) return false;
            if (alt) { n *= 2; if (n > 9) n -= 9; }
            sum += n;
            alt = !alt;
        }
        return sum % 10 === 0;
    }

    // ---- PII Rules (22+ rules, 10 groups) ----
    // Each rule: { id, regex, label, group, validate? }
    // validate: optional function(matchStr) => bool; if returns false, skip the match
    const rules = [
        // ── 신분증·식별번호 ──
        { id: 'R65',  group: 'rrn',      label: '주민등록번호',       regex: /(?<!\d)\d{6}[-.\s一二]?[1-4]\s?\d{3}\s?\d{3}(?!\d)/g,    validate: validateKoreanRRN },
        { id: 'R66',  group: 'rrn',      label: '외국인등록번호',      regex: /(?<!\d)\d{6}[-.\s一二]?[5-8]\s?\d{3}\s?\d{3}(?!\d)/g,    validate: validateKoreanRRN },
        { id: 'R68',  group: 'passport', label: '여권번호',          regex: /(?<![A-Z0-9])[A-Z]\d{8}(?![A-Z0-9])/g },
        { id: 'R68B', group: 'passport', label: '여권번호(신형)',     regex: /(?<![A-Z0-9])[MGSDR]\d{3}[A-Z]\d{4}(?![A-Z0-9])/g },
        { id: 'R69',  group: 'passport', label: '여권번호(키워드)',    regex: /(?:여권\s*번호|여권\s*No\.?|passport\s*(?:no\.?|num(?:ber)?|#)?|document\s*no\.?)\s*[:=.]?\s*[A-Z0-9]{6,12}/gi },
        { id: 'R69M1',group: 'passport', label: '여권 MRZ(1줄)',     regex: /P<[A-Z]{3}[A-Z0-9<]{8,42}/g },
        { id: 'R69M2',group: 'passport', label: '여권 MRZ(2줄)',     regex: /(?<![A-Z0-9])[A-Z0-9<]{7,10}[0-9<][A-Z]{3}\d{6}[0-9][MF<]\d{6}[0-9]/g },
        { id: 'R70',  group: 'license',  label: '운전면허번호',       regex: /(?<!\d)\d{2}[-.\s]\d{2}[-.\s]\d{6}[-.\s]\d{2}(?!\d)/g, validate: validateDriverLicense },

        // ── 연락처 ──
        { id: 'R71',  group: 'phone', label: '휴대전화번호',         regex: /(?<!\d)01[016789][-.\s)]?\d{3,4}[-.\s]?\d{4}(?!\d)/g },
        { id: 'R73',  group: 'phone', label: '서울 유선전화',        regex: /(?<!\d)\(?02[-.\s)]+\d{3,4}[-.\s]?\d{4}(?!\d)/g },
        { id: 'R74',  group: 'phone', label: '지역번호 유선전화',     regex: /(?<!\d)\(?0(?:3[1-3]|4[1-4]|5[1-5]|6[1-4])[-.\s)]+\d{3,4}[-.\s]?\d{4}(?!\d)/g },
        { id: 'R75',  group: 'phone', label: '인터넷전화(070)',      regex: /(?<!\d)070[-.\s)]?\d{3,4}[-.\s]?\d{4}(?!\d)/g },
        { id: 'R76',  group: 'phone', label: '국제형 전화번호',       regex: /(?<!\d)(?:\+82|0082)[-.\s]?(?:0?1[016789]|0?2|0?[3-6][1-5]|0?70|0?50[2-8]?)[-.\s)]?\d{3,4}[-.\s]?\d{4}(?!\d)/g },
        { id: 'R77',  group: 'phone', label: '전화번호(키워드)',      regex: /(?:전화|전화번호|연락처|휴대폰|핸드폰|mobile|phone|tel)\s*[:=]?\s*(?:\+82[-.\s]?)?\(?0?\d{1,2}[-.\s)]?\d{3,4}[-.\s]?\d{4}/gi },
        { id: 'R78',  group: 'phone', label: 'E.164 국제번호',      regex: /(?<!\d)\+[1-9]\d{7,14}(?!\d)/g },
        { id: 'R79',  group: 'email', label: '이메일',              regex: /(?<![A-Za-z0-9._%+\-])[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,63}(?![A-Za-z0-9._%+\-])/g },
        { id: 'R80',  group: 'email', label: '이메일(키워드)',        regex: /(?:이메일|메일|email|e-mail|mail)\s*[:=]?\s*[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,63}/gi },

        // ── 인적사항 ──
        {
            id: 'R82',
            group: 'person',
            label: '한국 이름(키워드)',
            regex: /(?:성\s*명|이\s*름|고객명|회원명|예금주|수취인|보호자|담당자|신청인|근로자|민원인)\s*[:=：]?\s*[가-힣](?:\s*[가-힣]){1,3}(?![가-힣])/g,
            validate: raw => {
                const val = raw.replace(/^(?:성\s*명|이\s*름|고객명|회원명|예금주|수취인|보호자|담당자|신청인|근로자|민원인)\s*[:=：]?\s*/, '');
                return validateKoreanNameValue(val);
            }
        },
        { id: 'R83',  group: 'person', label: '영문 이름(키워드)',     regex: /(?:name|full\s*name|first\s*name|last\s*name)\s*[:=]\s*[A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,3}/gi },

        // ── 주소 ──
        { id: 'R88',  group: 'address', label: '주소(키워드)',        regex: /(?:주소|거주지|배송지|수령지|address)\s*[:=]\s*(?=[^\n\r]{5,120}(?:로|길|동|읍|면|리|아파트|빌라|오피스텔|호))[^\n\r,;]{5,120}/gi, validate: raw => !isFormNoiseText(raw) },
        { id: 'R89',  group: 'address', label: '도로명/지번주소',      regex: /(?:서울특별시|서울시|서울|부산광역시|부산시|부산|대구광역시|대구시|대구|인천광역시|인천시|인천|광주광역시|광주시|광주|대전광역시|대전시|대전|울산광역시|울산시|울산|세종특별자치시|세종시|경기도|경기|강원특별자치도|강원도|강원|충청북도|충북|충청남도|충남|전북특별자치도|전라북도|전북|전라남도|전남|경상북도|경북|경상남도|경남|제주특별자치도|제주도|제주)\s+[가-힣]{1,5}(?:시|군|구)\s+[가-힣0-9\s\-]{2,40}(?:대로|로|길|동|읍|면|리)\s*\d+(?:-\d+)?/g },
        { id: 'R90',  group: 'address', label: '상세주소(동호)',      regex: /\d{1,4}\s*동\s*\d{1,4}\s*호/g, validate: raw => !/^0+동\s*0+호$/.test(raw.replace(/\s+/g, '')) },

        // ── 금융 ──
        { id: 'R92',  group: 'card',    label: '카드번호',           regex: /(?<!\d)(?:\d{4}[-.\s]?\d{4}[-.\s]?\d{4}[-.\s]?\d{2,4}|\d{4}[-.\s]?\d{6}[-.\s]?\d{5})(?!\d)/g, validate: validateLuhn },
        { id: 'R95',  group: 'account', label: '계좌번호(키워드)',     regex: /(?:계좌번호|계좌|입금계좌|출금계좌|환불계좌|account|acct)\s*[:=]?\s*(?:\d{2,6}[-.\s]){1,4}\d{2,8}/gi, validate: raw => !isDummyNumeric(raw) && !containsDateLikeSegment(raw) },
        { id: 'R96',  group: 'account', label: '계좌번호(은행명)',     regex: /(?:국민|신한|우리|하나|농협|기업|카카오뱅크|케이뱅크|토스뱅크|SC제일|씨티|수협|신협|새마을금고|우체국|부산|대구|경남|광주|전북|제주)\s*(?:은행)?\s*(?:\d{2,6}[-.\s]){1,4}\d{2,8}/g, validate: raw => !isDummyNumeric(raw) && !containsDateLikeSegment(raw) },

        // ── 의료 ──
        { id: 'R112', group: 'health',  label: '건강보험번호',        regex: /(?:건강보험증?\s*번호|건강보험\s*번호|의료보험증?\s*번호|의료보험\s*번호|보험증\s*번호)\s*[:=]?\s*(\d{11})(?![A-Za-z0-9])/g }
    ];

    // group → [rules] 매핑 (체크박스 value 기준)
    function getRulesByGroups(groups) {
        return rules.filter(r => groups.includes(r.group));
    }

    // 페이지 문맥 기반 다국적 여권 확장 규칙 ('여권'/'Passport'/'P<' 검출 시 활성)
    const PASSPORT_CONTEXT_REGEX = /여\s*권|p\s*a\s*s\s*s\s*p\s*[o0]\s*r\s*t|p<[a-z]{3}/i;
    const INTERNATIONAL_PASSPORT_RULES = [
        { id: 'INTL_PASS_ALPHA', group: 'passport', label: '외국 여권번호', regex: /(?<![A-Z0-9])[A-Z]{1,2}\d{6,8}[A-Z]?(?![A-Z0-9])/g },
        { id: 'INTL_PASS_MIXED', group: 'passport', label: '여권번호(혼합형)', regex: /(?<![A-Z0-9])[A-Z]\d{3}[A-Z]\d{4}(?![A-Z0-9])/g },
        { id: 'INTL_PASS_KW_NUM', group: 'passport', label: '여권번호(키워드)', regex: /(?:passport|여권|document|no\.?|number|번호)\s*[:=.]?\s*(?:\d{2}\s*\d{7}|\d{8,10}|[A-Z0-9]{6,10})/gi },
        { id: 'INTL_MRZ_CHEVRON', group: 'passport', label: '여권 MRZ(후보)', regex: /[A-Z0-9<]{12,}<<[A-Z0-9<]{4,}/g },
    ];

    // ============== File Load ==============
    async function loadRedactFile(file) {
        if (!file || file.type !== 'application/pdf') {
            showToast('PDF 파일만 지원됩니다.', 'error');
            return;
        }
        showLoading('PDF 불러오는 중...');
        try {
            const arrayBuffer = await file.arrayBuffer();
            rdState.file = { name: file.name, arrayBuffer };
            rdState.pdfDoc = await pdfjsLib.getDocument({ data: arrayBuffer.slice(0) }).promise;
            rdState.numPages = rdState.pdfDoc.numPages;
            rdState.currentPage = 1;
            rdState.masks = [];
            rdState.maskIdCounter = 0;
            rdState.zoom = 1.0;
            rdState.zoomMode = 'custom';
            syncRdZoomSelect();

            rdDom.fileName.textContent = file.name;
            rdDom.filePages.textContent = `${rdState.numPages} 페이지`;

            rdDom.dropZone.classList.add('hidden');
            rdDom.workspace.classList.remove('hidden');

            await renderPage(rdState.currentPage);
            updateResultUI();
            hideLoading();
            notifySessionChange('redact');
        } catch (err) {
            hideLoading();
            showToast('PDF 파일을 읽을 수 없습니다.', 'error');
            console.error('[Redact] loadRedactFile error:', err);
        }
    }

    // Drop zone & file input wiring
    setupDropZone(rdDom.dropZone, rdDom.fileInput, files => loadRedactFile(files[0]), false);

    // Clear button
    rdDom.clearBtn.addEventListener('click', () => {
        rdState.file = null;
        if (rdState.pdfDoc) { rdState.pdfDoc.destroy(); rdState.pdfDoc = null; }
        rdState.numPages = 0;
        rdState.currentPage = 1;
        rdState.masks = [];
        rdState.maskIdCounter = 0;
        rdDom.dropZone.classList.remove('hidden');
        rdDom.workspace.classList.add('hidden');
        notifySessionClear('redact', true);
    });

    // ============== Zoom & Page Render ==============
    function computeRdZoomScale(baseWidth) {
        if (rdState.zoomMode === 'fit') {
            const availW = Math.max((rdDom.canvasWrap?.clientWidth || 700) - 40, 220);
            return Math.max(0.35, Math.min(3.0, availW / baseWidth));
        }
        return Math.max(0.35, Math.min(3.0, rdState.zoom || 1.0));
    }

    function syncRdZoomSelect() {
        if (!rdDom.zoomSelect) return;
        if (rdState.zoomMode === 'fit') {
            rdDom.zoomSelect.value = 'fit';
            return;
        }
        const valStr = String(Number(rdState.zoom.toFixed(2)));
        let opt = Array.from(rdDom.zoomSelect.options).find(o => o.value === valStr);
        if (!opt) {
            rdDom.zoomSelect.querySelectorAll('option[data-custom-zoom="1"]').forEach(o => o.remove());
            opt = document.createElement('option');
            opt.value = valStr;
            opt.textContent = `${Math.round(rdState.zoom * 100)}%`;
            opt.dataset.customZoom = '1';
            rdDom.zoomSelect.appendChild(opt);
        }
        rdDom.zoomSelect.value = valStr;
    }

    function stepRdZoom(delta) {
        if (!rdState.pdfDoc) return;
        const base = rdState.zoom || 1.0;
        const next = Math.max(0.4, Math.min(3.0, Math.round((base + delta) * 20) / 20));
        rdState.zoomMode = 'custom';
        rdState.zoom = next;
        syncRdZoomSelect();
        renderPage(rdState.currentPage);
    }

    async function renderPage(pageNum) {
        if (!rdState.pdfDoc) return;
        const token = ++rdState.renderToken;
        rdDom.pageInfo.textContent = `${pageNum} / ${rdState.numPages}`;

        const page = await rdState.pdfDoc.getPage(pageNum);
        if (token !== rdState.renderToken) return;

        const baseViewport = page.getViewport({ scale: rdState.renderScale });
        rdState.baseWidth = baseViewport.width;
        rdState.baseHeight = baseViewport.height;

        const z = computeRdZoomScale(baseViewport.width);
        rdState.zoom = z;
        syncRdZoomSelect();

        const dispW = Math.max(1, Math.round(baseViewport.width * z));
        const dispH = Math.max(1, Math.round(baseViewport.height * z));
        const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
        const backingScale = Math.min(rdState.renderScale * z * dpr, 4.5);
        const renderViewport = page.getViewport({ scale: backingScale });

        rdDom.canvasBase.width = Math.max(1, Math.round(renderViewport.width));
        rdDom.canvasBase.height = Math.max(1, Math.round(renderViewport.height));
        rdDom.canvasBase.style.width = `${dispW}px`;
        rdDom.canvasBase.style.height = `${dispH}px`;
        rdDom.canvasInner.style.width = `${dispW}px`;
        rdDom.canvasInner.style.height = `${dispH}px`;

        const ctx = rdDom.canvasBase.getContext('2d');
        ctx.clearRect(0, 0, rdDom.canvasBase.width, rdDom.canvasBase.height);
        await page.render({ canvasContext: ctx, viewport: renderViewport }).promise;
        if (token !== rdState.renderToken) return;

        renderMasks();
        if (rdState.file) notifySessionChange('redact');
    }

    // Zoom toolbar & Ctrl+Wheel bindings
    rdDom.zoomOutBtn?.addEventListener('click', () => stepRdZoom(-0.25));
    rdDom.zoomInBtn?.addEventListener('click', () => stepRdZoom(0.25));
    rdDom.zoomResetBtn?.addEventListener('click', () => {
        rdState.zoomMode = 'custom';
        rdState.zoom = 1.0;
        syncRdZoomSelect();
        renderPage(rdState.currentPage);
    });
    rdDom.zoomSelect?.addEventListener('change', () => {
        const v = rdDom.zoomSelect.value;
        if (v === 'fit') {
            rdState.zoomMode = 'fit';
        } else {
            rdState.zoomMode = 'custom';
            rdState.zoom = parseFloat(v) || 1.0;
        }
        renderPage(rdState.currentPage);
    });
    rdDom.canvasWrap?.addEventListener('wheel', (e) => {
        if ((e.ctrlKey || e.metaKey) && rdState.pdfDoc) {
            e.preventDefault();
            stepRdZoom(e.deltaY < 0 ? 0.15 : -0.15);
        }
    }, { passive: false });
    window.addEventListener('resize', () => {
        if (rdState.pdfDoc && rdState.zoomMode === 'fit' && !rdDom.workspace.classList.contains('hidden')) {
            renderPage(rdState.currentPage);
        }
    });

    // Page navigation
    rdDom.prevPageBtn.addEventListener('click', () => {
        if (rdState.currentPage > 1) { rdState.currentPage--; renderPage(rdState.currentPage); }
    });
    rdDom.nextPageBtn.addEventListener('click', () => {
        if (rdState.currentPage < rdState.numPages) { rdState.currentPage++; renderPage(rdState.currentPage); }
    });

    // ============== Mask Overlay Render ==============
    function renderMasks() {
        rdDom.maskLayer.innerHTML = '';
        if (rdState.file) notifySessionChange('redact');
        // rect 가 없는 항목(OCR이 위치를 못 찾은 검출)은 그릴 것이 없으므로 제외한다.
        // 결과 목록에는 남아서 사용자가 직접 영역을 지정할 수 있다.
        const pageMasks = rdState.masks.filter(m => m.page === rdState.currentPage && m.rect);
        const z = rdState.zoom || 1.0;

        pageMasks.forEach(mask => {
            const div = document.createElement('div');
            div.className = `rd-mask-box ${mask.type}`;
            div.style.left   = `${mask.rect.x * z}px`;
            div.style.top    = `${mask.rect.y * z}px`;
            div.style.width  = `${mask.rect.w * z}px`;
            div.style.height = `${mask.rect.h * z}px`;
            if (mask.type === 'ocr') {
                div.style.backgroundColor = 'rgba(245, 158, 11, 0.28)';
                div.title = `[OCR 후보] ${mask.label} (저장 시 선택 색상으로 가려집니다)`;
            } else {
                div.style.backgroundColor = rdState.maskColor === 'black' ? 'rgba(0, 0, 0, 0.45)' : 'rgba(255, 255, 255, 0.5)';
                div.title = mask.label;
            }
            div.style.pointerEvents = 'auto';

            const del = document.createElement('div');
            del.className = 'rd-mask-delete';
            del.textContent = '×';
            del.addEventListener('click', e => { e.stopPropagation(); removeMask(mask.id); });
            div.appendChild(del);
            rdDom.maskLayer.appendChild(div);
        });
    }

    function removeMask(id) {
        rdState.masks = rdState.masks.filter(m => m.id !== id);
        renderMasks();
        updateResultUI();
    }

    // ============== Mask Color Toggle ==============
    rdDom.colorRadios.forEach(radio => {
        radio.addEventListener('change', e => {
            rdState.maskColor = e.target.value;
            renderMasks();
        });
    });

    // ============== Auto-Detection ==============
    rdDom.detectBtn.addEventListener('click', async () => {
        if (!rdState.pdfDoc) return;
        const cats = Array.from(rdDom.categoryChecks).filter(c => c.checked).map(c => c.value);
        if (!cats.length) { showToast('검출할 항목을 선택해주세요.', 'warning'); return; }

        const activeRules = getRulesByGroups(cats);
        const op = beginOperation('개인정보 자동 검출 중...');
        let foundCount = 0;
        const newMasks = [];

        try {
            for (let p = 1; p <= rdState.numPages; p++) {
                throwIfCancelled(op);
                updateLoading(`페이지 ${p}/${rdState.numPages} 검출 중...`, (p / rdState.numPages) * 100);
                const page = await rdState.pdfDoc.getPage(p);
                const viewport = page.getViewport({ scale: rdState.renderScale });
                const textContent = await page.getTextContent();

                // 페이지의 전체 텍스트를 하나로 결합 (키워드 기반 패턴이 item 경계를 넘을 수 있으므로)
                // 동시에 각 문자의 좌표를 추적하는 charMap 구축
                let fullText = '';
                const charMap = []; // charMap[charIndex] = { tx, ty, fontSize, charW }

                textContent.items.forEach(item => {
                    if (!item.str) return;
                    const strW = item.width || 0;
                    const charW = item.str.length > 0 ? strW / item.str.length : 0;
                    const tx = item.transform[4];
                    const ty = item.transform[5];
                    const fontSize = Math.abs(item.transform[0]);

                    for (let ci = 0; ci < item.str.length; ci++) {
                        charMap.push({ tx: tx + ci * charW, ty, fontSize, charW });
                    }
                    fullText += item.str;
                });

                // 각 룰 적용 (페이지 내 여권 문맥 감지 시 다국적 여권 규칙 자동 포함)
                const pageRules = (cats.includes('passport') && PASSPORT_CONTEXT_REGEX.test(fullText))
                    ? [...activeRules, ...INTERNATIONAL_PASSPORT_RULES]
                    : activeRules;
                pageRules.forEach(rule => {
                    const rx = new RegExp(rule.regex.source, rule.regex.flags);
                    let m;
                    while ((m = rx.exec(fullText)) !== null) {
                        const matchStr = m[0];

                        // 체크섬 검증이 필요한 룰: 실패 시 건너뛰기
                        if (rule.validate && !rule.validate(matchStr)) continue;

                        // 매치된 범위의 좌표 계산
                        const startIdx = m.index;
                        const endIdx = m.index + matchStr.length - 1;
                        if (startIdx >= charMap.length) continue;

                        const startChar = charMap[startIdx];
                        const endChar = charMap[Math.min(endIdx, charMap.length - 1)];

                        const S = rdState.renderScale;
                        const xPx = startChar.tx * S;
                        const yPx = viewport.height - (startChar.ty * S) - (startChar.fontSize * S);
                        const wPx = ((endChar.tx + endChar.charW) - startChar.tx) * S;
                        const hPx = startChar.fontSize * S + 4;

                        newMasks.push({
                            id: `m_${++rdState.maskIdCounter}`,
                            type: 'auto',
                            page: p,
                            rect: { x: xPx, y: yPx, w: Math.max(wPx, 20), h: hPx },
                            label: rule.label,
                            originalText: matchStr.length > 40 ? matchStr.substring(0, 37) + '…' : matchStr
                        });
                        foundCount++;
                    }
                });
            }

            rdState.masks.push(...newMasks);
            renderMasks();
            updateResultUI();
            hideLoading();
            showToast(`총 ${foundCount}건의 개인정보가 자동 검출되었습니다.`, foundCount > 0 ? 'success' : 'info');
        } catch (err) {
            hideLoading();
            if (isCancelledError(err)) {
                showToast('개인정보 자동 검출 작업이 중지되었습니다.', 'warning');
            } else {
                console.error('[Redact] detect error:', err);
                showToast('자동 검출 중 오류가 발생했습니다.', 'error');
            }
        }
    });

    // ============== Manual Drawing ==============
    function setMode(mode) {
        rdState.mode = mode;
        rdDom.modeSelectBtn.classList.toggle('active', mode === 'select');
        rdDom.modeDrawBtn.classList.toggle('active', mode === 'draw');
        rdDom.canvasWrap.classList.toggle('drawing', mode === 'draw');
        if (rdState.file) notifySessionChange('redact');
    }
    rdDom.modeSelectBtn.addEventListener('click', () => setMode('select'));
    rdDom.modeDrawBtn.addEventListener('click', () => setMode('draw'));

    let drawingBox = null;

    rdDom.canvasInner.addEventListener('mousedown', e => {
        if (rdState.mode !== 'draw') return;
        // 마스크 박스나 삭제 버튼 위에서는 드로잉 시작하지 않음
        if (e.target.closest('.rd-mask-box, .rd-mask-delete')) return;
        const rect = rdDom.canvasInner.getBoundingClientRect();
        const startX = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
        const startY = Math.max(0, Math.min(rect.height, e.clientY - rect.top));
        rdState.drawing = true;
        rdState.drawStart = { x: startX, y: startY };

        drawingBox = document.createElement('div');
        drawingBox.id = 'rdDrawingBox';
        drawingBox.style.left   = `${rdState.drawStart.x}px`;
        drawingBox.style.top    = `${rdState.drawStart.y}px`;
        drawingBox.style.width  = '0px';
        drawingBox.style.height = '0px';
        rdDom.maskLayer.appendChild(drawingBox);
    });

    window.addEventListener('mousemove', e => {
        if (!rdState.drawing || !drawingBox) return;
        const rect = rdDom.canvasInner.getBoundingClientRect();
        const curX = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
        const curY = Math.max(0, Math.min(rect.height, e.clientY - rect.top));

        const x = Math.min(curX, rdState.drawStart.x);
        const y = Math.min(curY, rdState.drawStart.y);
        const w = Math.abs(curX - rdState.drawStart.x);
        const h = Math.abs(curY - rdState.drawStart.y);

        drawingBox.style.left   = `${x}px`;
        drawingBox.style.top    = `${y}px`;
        drawingBox.style.width  = `${w}px`;
        drawingBox.style.height = `${h}px`;
    });

    window.addEventListener('mouseup', () => {
        if (!rdState.drawing) return;
        rdState.drawing = false;

        if (drawingBox) {
            const dispX = parseFloat(drawingBox.style.left);
            const dispY = parseFloat(drawingBox.style.top);
            const dispW = parseFloat(drawingBox.style.width);
            const dispH = parseFloat(drawingBox.style.height);
            if (dispW > 8 && dispH > 8) {
                const z = rdState.zoom || 1.0;
                rdState.masks.push({
                    id: `m_${++rdState.maskIdCounter}`,
                    type: 'manual',
                    page: rdState.currentPage,
                    rect: {
                        x: dispX / z,
                        y: dispY / z,
                        w: dispW / z,
                        h: dispH / z
                    },
                    label: '수동 마스킹',
                    originalText: '사용자 지정 영역'
                });
            }
            drawingBox.remove();
            drawingBox = null;
            renderMasks();
            updateResultUI();
        }
    });

    // ============== Result List UI ==============
    // 라벨·원문은 문서에서 읽어온 값이므로 그대로 innerHTML에 넣지 않는다.
    function escapeHtml(s) {
        return String(s == null ? '' : s)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    function updateResultUI() {
        const total = rdState.masks.length;
        const applicable = rdState.masks.filter(m => m.rect).length;
        const pending = total - applicable;

        rdDom.maskCount.textContent = `${total}건`;
        rdDom.actionDesc.textContent = pending > 0
            ? `${applicable}건이 마스킹됩니다. ${pending}건은 위치 미확인 — 직접 영역을 지정해야 가려집니다.`
            : `총 ${applicable}건의 마스킹이 적용됩니다.`;
        if (rdState.file) notifySessionChange('redact');

        if (total === 0) {
            rdDom.resultList.innerHTML = '<div class="rd-empty-msg">자동 검출을 실행하거나 수동으로 영역을 지정하세요.</div>';
            return;
        }

        rdDom.resultList.innerHTML = '';
        rdState.masks.forEach(mask => {
            const item = document.createElement('div');
            const isOcr = mask.type === 'ocr';
            item.className = 'rd-result-item' + (mask.rect ? '' : ' rd-unlocated') + (isOcr ? ' rd-ocr-candidate' : '');
            if (!mask.rect) {
                item.style.opacity = '0.75';
                item.style.borderLeft = '3px solid #eab308';
            }
            item.addEventListener('click', () => {
                if (rdState.currentPage !== mask.page) {
                    rdState.currentPage = mask.page;
                    renderPage(mask.page);
                }
            });

            const ocrBadgeHtml = isOcr ? '<span class="rd-ocr-tag">OCR 후보</span>' : '';
            item.innerHTML = `
                <div class="rd-info">
                    <div class="rd-type">${ocrBadgeHtml}${escapeHtml(mask.label)}</div>
                    <div class="rd-text">${escapeHtml(mask.originalText)}</div>
                    <div class="rd-page">페이지 ${escapeHtml(mask.page)}${mask.rect ? '' : ' · 위치 미확인'}</div>
                </div>
                <button class="rd-del-btn" title="삭제">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M3 6h18M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
                </button>`;
            item.querySelector('.rd-del-btn').addEventListener('click', e => {
                e.stopPropagation();
                removeMask(mask.id);
            });
            rdDom.resultList.appendChild(item);
        });
    }

    // ============== Flatten & Save ==============
    rdDom.saveBtn.addEventListener('click', async () => {
        if (!rdState.file || !rdState.pdfDoc) return;
        if (rdState.masks.length === 0) {
            showToast('마스킹된 항목이 없습니다.', 'warning');
            return;
        }

        // 위치를 못 찾은 검출만 남아 있으면 실제로 가려지는 것이 없다.
        // 가려졌다고 오해한 채 배포되는 것이 가장 위험하므로 여기서 막는다.
        const applicable = rdState.masks.filter(m => m.rect);
        if (applicable.length === 0) {
            showToast('위치가 확인된 마스킹이 없습니다. 목록의 항목을 보고 직접 영역을 지정한 뒤 저장하세요.', 'error', 6000);
            return;
        }
        const pendingCount = rdState.masks.length - applicable.length;
        if (pendingCount > 0) {
            const ok = confirm(
                `위치를 찾지 못한 검출이 ${pendingCount}건 있습니다.\n` +
                `이 항목들은 가려지지 않은 채로 저장됩니다.\n\n` +
                `그래도 계속하시겠습니까?`
            );
            if (!ok) return;
        }

        const dpi = parseInt(rdDom.saveDpi.value, 10);
        const exportScale = dpi / 72; // PDF 기본 72ppi
        const op = beginOperation('비식별화 PDF 생성 중 (플래튼 처리)...');

        try {
            const newPdf = await PDFLib.PDFDocument.create();

            for (let p = 1; p <= rdState.numPages; p++) {
                throwIfCancelled(op);
                updateLoading(`페이지 ${p}/${rdState.numPages} 렌더링 중...`, (p / rdState.numPages) * 100);

                const page = await rdState.pdfDoc.getPage(p);
                const viewport = page.getViewport({ scale: exportScale });

                // 오프스크린 캔버스에 원본 렌더링
                const canvas = document.createElement('canvas');
                canvas.width = viewport.width;
                canvas.height = viewport.height;
                const ctx = canvas.getContext('2d');
                await page.render({ canvasContext: ctx, viewport }).promise;

                // 마스크를 캔버스 위에 직접 그리기 (스케일 보정)
                const pageMasks = rdState.masks.filter(m => m.page === p && m.rect);
                const scaleRatio = exportScale / rdState.renderScale;
                ctx.fillStyle = rdState.maskColor === 'black' ? '#000000' : '#FFFFFF';
                pageMasks.forEach(mask => {
                    ctx.fillRect(
                        mask.rect.x * scaleRatio,
                        mask.rect.y * scaleRatio,
                        mask.rect.w * scaleRatio,
                        mask.rect.h * scaleRatio
                    );
                });

                // PNG blob → pdf-lib 이미지 임베딩
                const blob = await new Promise(res => canvas.toBlob(res, 'image/png'));
                const arrBuf = await blob.arrayBuffer();
                const pdfImage = await newPdf.embedPng(arrBuf);

                // 원래 페이지 크기(72ppi 기준)로 새 페이지 추가
                const origVp = page.getViewport({ scale: 1.0 });
                const newPage = newPdf.addPage([origVp.width, origVp.height]);
                newPage.drawImage(pdfImage, {
                    x: 0, y: 0,
                    width: origVp.width,
                    height: origVp.height
                });
            }

            updateLoading('파일 저장 중...', 100);
            const pdfBytes = await newPdf.save();
            const blob = new Blob([pdfBytes], { type: 'application/pdf' });

            let baseName = rdState.file.name;
            if (baseName.toLowerCase().endsWith('.pdf')) baseName = baseName.slice(0, -4);
            saveAs(blob, `${baseName}_redacted.pdf`);
            notifySessionClear('redact', true);

            hideLoading();
            showToast('비식별화가 완료되었습니다. 원본 텍스트가 완전히 제거되었습니다.', 'success');
        } catch (err) {
            hideLoading();
            if (isCancelledError(err)) {
                showToast('비식별화 PDF 저장이 중지되었습니다.', 'warning');
            } else {
                showToast('저장 중 오류가 발생했습니다.', 'error');
                console.error('[Redact] flatten save error:', err);
            }
        }
    });

    // ============== Windows 내장 로컬 OCR (WinRT OcrEngine + 좌표 매핑) ==============
    async function ensureLocalOcrServer() {
        let statusData = null;
        try {
            const res = await fetch('http://localhost:8080/api/status', { signal: AbortSignal.timeout(2000) });
            if (res.ok) statusData = await res.json();
        } catch {
            statusData = null;
        }

        if (!statusData && window.wakeHwpServer) {
            showToast('로컬 OCR 서버를 시작하는 중입니다...', 'info');
            const ready = await window.wakeHwpServer();
            if (ready) {
                try {
                    const res2 = await fetch('http://localhost:8080/api/status', { signal: AbortSignal.timeout(2500) });
                    if (res2.ok) statusData = await res2.json();
                } catch {}
            }
        }

        if (!statusData) {
            if (rdDom.ocrEngineBadge) rdDom.ocrEngineBadge.textContent = '서버 오프라인';
            showToast('로컬 서버(localhost:8080)에 연결할 수 없습니다. server.ps1 또는 전용 바로가기로 실행해 주세요.', 'error', 6000);
            return null;
        }

        if (!statusData.localOcr) {
            if (rdDom.ocrEngineBadge) rdDom.ocrEngineBadge.textContent = '서버 재시작 필요';
            showToast('이전 버전의 로컬 서버가 실행 중입니다. 서버를 종료한 뒤 다시 시작해 주세요.', 'warning', 7000);
            return null;
        }

        if (!statusData.localOcr.available) {
            if (rdDom.ocrEngineBadge) rdDom.ocrEngineBadge.textContent = 'OCR 언어 팩 없음';
            showToast(
                '이 PC에 Windows OCR 언어 팩이 설치되어 있지 않습니다. [Windows 설정 > 시간 및 언어 > 언어]에서 한국어 필기/광학 문자 인식 기능을 추가하세요.',
                'error',
                8000
            );
            return null;
        }

        if (rdDom.ocrEngineBadge) {
            const langLabel = statusData.localOcr.language || 'winrt';
            rdDom.ocrEngineBadge.textContent = `로컬 OCR 준비 (${langLabel})`;
        }
        return statusData.localOcr;
    }

    async function renderPageToPngBlob(page, dpi, maxDim) {
        let scale = dpi / 72;
        const cap = Math.min(Number(maxDim) || 4500, 4500);
        const testVp = page.getViewport({ scale });
        const maxSide = Math.max(testVp.width, testVp.height);
        if (maxSide > cap && maxSide > 0) {
            scale = scale * (cap / maxSide);
        }
        const viewport = page.getViewport({ scale });
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(viewport.width));
        canvas.height = Math.max(1, Math.round(viewport.height));
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport }).promise;

        const blob = await new Promise((resolve, reject) => {
            canvas.toBlob(b => (b ? resolve(b) : reject(new Error('PNG 변환 실패'))), 'image/png');
        });
        return blob;
    }

    // 1:1 문자 길이 보존 OCR 유사 문자 정규화 (문자-단어 인덱스 매핑 유지)
    function normalizeOcrNumericLookalikes(str) {
        if (!str) return '';
        let out = str.replace(/[~_–—·•‐‑‒一二ㅡ]/g, '-');
        // 숫자 사이의 마침표(.)도 구분자(-)로 통일 (이메일 @뒤 도메인은 보호)
        out = out.replace(/(?<=\d)\.(?=\d)/g, '-');
        return out.replace(/[A-Za-z0-9|!\-]{5,}/g, token => {
            const digitCount = (token.match(/\d/g) || []).length;
            if (digitCount < 2) return token;
            return token
                .replace(/[OoDQ]/g, '0')
                .replace(/[lI|!]/g, '1')
                .replace(/[Zz]/g, '2')
                .replace(/[Ss]/g, '5')
                .replace(/B/g, '8');
        });
    }

    function validateRelaxedRRN(raw) {
        const digits = raw.replace(/[-.\s–—一二]/g, '');
        if (digits.length !== 13) return false;
        const mm = parseInt(digits.substring(2, 4), 10);
        const dd = parseInt(digits.substring(4, 6), 10);
        const gender = parseInt(digits[6], 10);
        if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return false;
        return gender >= 1 && gender <= 8;
    }

    function validateRelaxedCard(raw) {
        const s = String(raw || '').normalize('NFKC').trim();
        const digits = s.replace(/[-.\s]/g, '');
        if (digits.length < 14 || digits.length > 16) return false;
        if (isDummyNumeric(s) || containsDateLikeSegment(s)) return false;
        // 주민등록번호 형식과 겹치면 카드번호로 오인하지 않음
        if (/^\d{6}[-.\s一二]?[1-8]\s?\d{3}\s?\d{3,4}/.test(s)) return false;
        const hasCardPrefix = /^[34569]/.test(digits);
        if (!hasCardPrefix) return false;
        return /\d{4}[-.\s]\d{4}[-.\s]\d{4}/.test(s) || digits.length === 16;
    }

    function buildOcrLineIndex(line) {
        const rawWords = Array.isArray(line?.words)
            ? line.words
            : (line?.words ? [line.words] : []);
        const words = rawWords.filter(w => w && typeof w.text === 'string' && w.text.length > 0);

        let joined = '';
        const joinedCharMap = [];
        let compact = '';
        const compactCharMap = [];

        words.forEach((word, wordIdx) => {
            const txt = word.text.normalize('NFKC');
            if (joined.length > 0) {
                joined += ' ';
                joinedCharMap.push({ wordIdx, charOffset: 0, wordLen: txt.length, isSpace: true });
            }
            for (let ci = 0; ci < txt.length; ci++) {
                const ch = txt[ci];
                const entry = { wordIdx, charOffset: ci, wordLen: txt.length, isSpace: false };
                joined += ch;
                joinedCharMap.push(entry);
                if (!/\s/.test(ch)) {
                    compact += ch;
                    compactCharMap.push(entry);
                }
            }
        });

        const fuzzyCompact = normalizeOcrNumericLookalikes(compact);
        return { words, joined, joinedCharMap, compact, compactCharMap, fuzzyCompact };
    }

    function computeUnionRect(words, charMap, startIdx, endIdx, scaleX, scaleY, angle = 0) {
        if (!words.length || !charMap.length) return null;
        const sIdx = Math.max(0, Math.min(startIdx, charMap.length - 1));
        const eIdx = Math.max(sIdx, Math.min(endIdx, charMap.length - 1));

        const firstWordIdx = charMap[sIdx].wordIdx;
        const lastWordIdx = charMap[eIdx].wordIdx;

        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;

        if (firstWordIdx === lastWordIdx) {
            const w = words[firstWordIdx];
            const wordLen = Math.max(1, charMap[sIdx].wordLen || w.text.length);
            const matchSpan = Math.max(1, (charMap[eIdx].charOffset - charMap[sIdx].charOffset + 1));
            let wx = Number(w.x) || 0;
            let wy = Number(w.y) || 0;
            let ww = Number(w.w) || 0;
            let wh = Number(w.h) || 0;
            if (wordLen >= matchSpan + 2) {
                const startFrac = Math.max(0, charMap[sIdx].charOffset / wordLen);
                const spanFrac = Math.min(1 - startFrac, matchSpan / wordLen);
                if (angle === 90) {
                    const newY = wy + wh * (1 - startFrac - spanFrac);
                    const newH = Math.max(wh * spanFrac, 12);
                    wy = newY;
                    wh = newH;
                } else if (angle === 180) {
                    const newX = wx + ww * (1 - startFrac - spanFrac);
                    const newW = Math.max(ww * spanFrac, 12);
                    wx = newX;
                    ww = newW;
                } else if (angle === 270) {
                    const newY = wy + wh * startFrac;
                    const newH = Math.max(wh * spanFrac, 12);
                    wy = newY;
                    wh = newH;
                } else if (ww > 0) {
                    wx = wx + ww * startFrac;
                    ww = Math.max(ww * spanFrac, 12);
                }
            }
            minX = wx;
            minY = wy;
            maxX = wx + ww;
            maxY = wy + wh;
        } else {
            for (let wi = firstWordIdx; wi <= lastWordIdx; wi++) {
                const w = words[wi];
                if (!w) continue;
                const wx = Number(w.x) || 0;
                const wy = Number(w.y) || 0;
                const ww = Number(w.w) || 0;
                const wh = Number(w.h) || 0;
                if (wx < minX) minX = wx;
                if (wy < minY) minY = wy;
                if (wx + ww > maxX) maxX = wx + ww;
                if (wy + wh > maxY) maxY = wy + wh;
            }
        }

        if (!Number.isFinite(minX) || !Number.isFinite(minY)) return null;
        const pad = 2;
        const x = Math.max(0, minX * scaleX - pad);
        const y = Math.max(0, minY * scaleY - pad);
        const w = Math.max(16, (maxX - minX) * scaleX + pad * 2);
        const h = Math.max(12, (maxY - minY) * scaleY + pad * 2);
        return { x, y, w, h };
    }

    function getLineReadingBounds(line, idx) {
        if (Number.isFinite(Number(line?.rx)) && Number.isFinite(Number(line?.rw)) && Number(line?.rw) > 0) {
            return {
                rx: Number(line.rx),
                ry: Number(line.ry),
                rw: Number(line.rw),
                rh: Number(line.rh),
            };
        }
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const w of idx.words) {
            const x = Number(w.rx ?? w.x) || 0;
            const y = Number(w.ry ?? w.y) || 0;
            const ww = Number(w.rw ?? w.w) || 0;
            const hh = Number(w.rh ?? w.h) || 0;
            if (x < minX) minX = x;
            if (y < minY) minY = y;
            if (x + ww > maxX) maxX = x + ww;
            if (y + hh > maxY) maxY = y + hh;
        }
        return {
            rx: Number.isFinite(minX) ? minX : 0,
            ry: Number.isFinite(minY) ? minY : 0,
            rw: Number.isFinite(maxX - minX) ? Math.max(1, maxX - minX) : 1,
            rh: Number.isFinite(maxY - minY) ? Math.max(1, maxY - minY) : 12,
        };
    }

    function isLineWrapPair(lineA, lineB) {
        const bA = lineA.rbox;
        const bB = lineB.rbox;
        const refH = Math.max(12, Math.min(bA.rh, bB.rh), (bA.rh + bB.rh) * 0.5);
        const dy = bB.ry - (bA.ry + bA.rh);
        if (dy < -refH * 0.35 || dy > refH * 2.5) return false;

        // 조건 1: 표 칸 / 같은 열 수직 줄바꿈 (가로 범위가 겹치거나 시작 X가 인접)
        const overlapX = Math.min(bA.rx + bA.rw, bB.rx + bB.rw) - Math.max(bA.rx, bB.rx);
        const alignedLeft = Math.abs(bA.rx - bB.rx) <= refH * 3.0;
        if (overlapX >= -refH * 1.5 || alignedLeft) return true;

        // 조건 2: 본문 문단 줄 끝 -> 다음 줄 시작 줄바꿈 (A 끝과 B 시작이 모두 이어지는 토큰 문자)
        const aTrim = lineA.idx.compact;
        const bTrim = lineB.idx.compact;
        if (aTrim && bTrim && bB.rx < bA.rx && /[\dA-Za-z\-~_@.]/.test(aTrim[aTrim.length - 1]) && /[\dA-Za-z\-~_@.]/.test(bTrim[0])) {
            return true;
        }
        return false;
    }

    function buildMultiLineIndex(lineObjs) {
        let joined = '';
        const joinedCharMap = [];
        let compact = '';
        const compactCharMap = [];

        lineObjs.forEach((lo, lineSlot) => {
            if (joined.length > 0 && lo.idx.joined.length > 0) {
                joined += ' ';
                joinedCharMap.push({ lineSlot, wordIdx: 0, charOffset: 0, wordLen: 1, isSpace: true });
            }
            for (const c of lo.idx.joinedCharMap) {
                joinedCharMap.push({ lineSlot, wordIdx: c.wordIdx, charOffset: c.charOffset, wordLen: c.wordLen, isSpace: c.isSpace });
            }
            joined += lo.idx.joined;

            for (const c of lo.idx.compactCharMap) {
                compactCharMap.push({ lineSlot, wordIdx: c.wordIdx, charOffset: c.charOffset, wordLen: c.wordLen, isSpace: false });
            }
            compact += lo.idx.compact;
        });

        return {
            joined,
            joinedCharMap,
            compact,
            compactCharMap,
            fuzzyCompact: normalizeOcrNumericLookalikes(compact),
        };
    }

    function isOverlappingMask(rect, maskList, pageNum, originalText = '') {
        if (!rect) return false;
        const areaA = Math.max(1, rect.w * rect.h);
        const cxA = rect.x + rect.w * 0.5;
        const cyA = rect.y + rect.h * 0.5;
        const cleanA = String(originalText || '').normalize('NFKC').replace(/[^0-9A-Za-z가-힣]/g, '');

        for (const m of maskList) {
            if (m.page !== pageNum || !m.rect) continue;
            const r = m.rect;
            const ix = Math.max(0, Math.min(rect.x + rect.w, r.x + r.w) - Math.max(rect.x, r.x));
            const iy = Math.max(0, Math.min(rect.y + rect.h, r.y + r.h) - Math.max(rect.y, r.y));
            const inter = ix * iy;
            if (inter <= 0) continue;
            const areaB = Math.max(1, r.w * r.h);
            if (inter / Math.min(areaA, areaB) >= 0.45) return true;

            const insideA = cxA >= r.x && cxA <= r.x + r.w && cyA >= r.y && cyA <= r.y + r.h;
            const cxB = r.x + r.w * 0.5;
            const cyB = r.y + r.h * 0.5;
            const insideB = cxB >= rect.x && cxB <= rect.x + rect.w && cyB >= rect.y && cyB <= rect.y + rect.h;
            if (insideA || insideB) {
                const cleanB = String(m.originalText || '').normalize('NFKC').replace(/[^0-9A-Za-z가-힣]/g, '');
                if (!cleanA || !cleanB || cleanA === cleanB || cleanA.includes(cleanB) || cleanB.includes(cleanA)) {
                    return true;
                }
            }
        }
        return false;
    }

    const OCR_RELAXED_NUMERIC_RULES = [
        {
            id: 'OCR_RRN',
            group: 'rrn',
            label: '주민/외국인번호(후보)',
            regex: /(?<!\d)\d{6}[-.\s一二]?[1-8]\s?\d{3}\s?\d{3}(?!\d)/g,
            validate: validateRelaxedRRN,
        },
        {
            id: 'OCR_PHONE',
            group: 'phone',
            label: '전화번호(후보)',
            regex: /(?<!\d)\(?0(?:1[016789]|2|[3-6][1-5]|70|50[2-8]?)[-.\s)]?\d{3,4}[-.\s]?\d{4}(?!\d)/g,
            validate: raw => {
                const s = String(raw || '').normalize('NFKC').trim();
                const d = s.replace(/\D/g, '');
                if (/^02/.test(d) && !/^02[-.\s)]/.test(s) && /^\(?020/.test(s)) return false;
                return d.length >= 9 && d.length <= 12;
            },
        },
        {
            id: 'OCR_ACCOUNT',
            group: 'account',
            label: '계좌번호(후보)',
            regex: /(?<!\d)\d{3,6}[-.]\d{2,6}(?:[-.]\d{2,7}){1,2}(?!\d)/g,
            validate: raw => {
                const s = String(raw || '').normalize('NFKC').trim();
                const d = s.replace(/\D/g, '');
                if (d.length < 10 || d.length > 15) return false;
                if (isDummyNumeric(s) || containsDateLikeSegment(s)) return false;
                // 050x 안심번호는 전화번호로 분류하므로 제외
                if (/^050\d[-.]/.test(s)) return false;
                // 공문서·사건·접수연번 형태 (예: 2025-310-002338, 2000-310-006801) 제외
                if (/^(?:19|20)\d{2}[-.]\d{2,4}[-.]\d{4,6}$/.test(s)) return false;
                return true;
            },
        },
    ];

    const OCR_KEYWORD_HINTS = [
        { group: 'person',   label: '이름(키워드 인접)',     regex: /^(?:성명|이름|고객명|회원명|예금주|수취인|보호자|담당자|신청인|작성자|민원인|근로자)[:：=]?$/i },
        { group: 'rrn',      label: '주민번호(키워드 인접)',  regex: /^(?:주민번호|주민등록번호|생년월일|외국인등록번호)[:：=]?$/i },
        { group: 'phone',    label: '연락처(키워드 인접)',   regex: /^(?:전화|전화번호|연락처|휴대폰|핸드폰|휴대전화|tel|phone|mobile)[:：=]?$/i },
        { group: 'address',  label: '주소(키워드 인접)',     regex: /^(?:주소|거주지|배송지|수령지|현주소|도로명주소|address)[:：=]?$/i },
        { group: 'account',  label: '계좌번호(키워드 인접)',  regex: /^(?:계좌|계좌번호|입금계좌|출금계좌|환불계좌|은행계좌|account)[:：=]?$/i },
        { group: 'email',    label: '이메일(키워드 인접)',   regex: /^(?:이메일|메일|전자우편|email|e-mail)[:：=]?$/i },
        { group: 'passport', label: '여권번호(키워드 인접)',  regex: /^(?:여권|여권번호)[:：=]?$/i },
        { group: 'license',  label: '운전면허(키워드 인접)',  regex: /^(?:면허번호|운전면허|운전면허번호)[:：=]?$/i },
        { group: 'health',   label: '건강보험(키워드 인접)',  regex: /^(?:건강보험|건강보험번호|보험증번호)[:：=]?$/i },
    ];

    function isValidKeywordAdjacentValue(group, valueText) {
        const val = String(valueText || '').normalize('NFKC').trim();
        if (!val || isFormNoiseText(val)) return false;
        const digits = val.replace(/\D/g, '');

        switch (group) {
            case 'person':
                return validateKoreanNameValue(val) || /^[A-Z][a-zA-Z]+(?:\s+[A-Z][a-zA-Z]+){1,2}$/.test(val);
            case 'rrn':
                return digits.length >= 4 && !containsDateLikeSegment(val) && !isDummyNumeric(val);
            case 'phone':
                return digits.length >= 4;
            case 'account':
                return digits.length >= 6 && !isDummyNumeric(val) && !containsDateLikeSegment(val);
            case 'email':
                return /@/.test(val) || /[A-Za-z0-9._%+-]+\s*@\s*[A-Za-z]/.test(val);
            case 'address':
                if (/(?:기재|형식|예시|작성|확인|주세요|참고|내용)/.test(val)) return false;
                return /(?:시|도|구|군|읍|면|동|리|로|길|번지|호|층|아파트|빌라|오피스텔|\d+-\d+)/.test(val) && !/^0+동\s*0+호$/.test(val.replace(/\s+/g, ''));
            case 'passport':
                return digits.length >= 4 && /[A-Z0-9]{6,}/i.test(val.replace(/\s+/g, ''));
            case 'license':
            case 'health':
                return digits.length >= 4 && !isDummyNumeric(val);
            default:
                return true;
        }
    }

    function extractSpacedKoreanNameRuns(words) {
        const runs = [];
        let i = 0;
        while (i < words.length) {
            const w = words[i];
            const txt = String(w.text || '').normalize('NFKC').trim();
            // Case 1: 단어 1개 자체가 2~4음절 한글 (예: 홍길동)
            if (/^[가-힣]{2,4}$/.test(txt) && validateKoreanNameValue(txt)) {
                runs.push({ text: txt, words: [w] });
                i++;
                continue;
            }
            // Case 2: 1글자 한글 단어들이 연속 (예: 홍 길 동 / 홍   길   동)
            if (/^[가-힣]$/.test(txt)) {
                const seg = [w];
                let j = i + 1;
                while (j < words.length && seg.length < 4) {
                    const prev = seg[seg.length - 1];
                    const cur = words[j];
                    const curTxt = String(cur.text || '').normalize('NFKC').trim();
                    if (!/^[가-힣]$/.test(curTxt)) break;
                    const prevRx = Number(prev.rx ?? prev.x) || 0;
                    const prevRw = Number(prev.rw ?? prev.w) || 0;
                    const prevRh = Number(prev.rh ?? prev.h) || 12;
                    const curRx = Number(cur.rx ?? cur.x) || 0;
                    const gap = curRx - (prevRx + prevRw);
                    if (gap > Math.max(prevRh * 5.5, 160) || gap < -prevRh * 0.5) break;
                    seg.push(cur);
                    j++;
                }
                if (seg.length >= 2) {
                    const joinedName = seg.map(s => String(s.text || '').normalize('NFKC').trim()).join(' ');
                    if (validateKoreanNameValue(joinedName)) {
                        runs.push({ text: joinedName, words: seg });
                        i = j;
                        continue;
                    }
                }
            }
            i++;
        }
        return runs;
    }

    const TABLE_NAME_COLUMN_HEADER_RE = /^(?:성\s*명|이\s*름|신청인|근로자|민원인|예금주|피보험자|대상자|작성자|대표자)[:：]?$/i;

    function matchOcrPage(ocrData, baseViewport, activeRules, activeGroups, isRelaxed, existingMasks, pageNum) {
        const linesRaw = Array.isArray(ocrData?.lines)
            ? ocrData.lines
            : (ocrData?.lines ? [ocrData.lines] : []);
        const imgW = Number(ocrData?.width) || baseViewport.width;
        const imgH = Number(ocrData?.height) || baseViewport.height;
        const scaleX = baseViewport.width / imgW;
        const scaleY = baseViewport.height / imgH;

        // 페이지 전체에서 여권 문맥('여권', 'Passport', 'P<...') 존재 여부 확인 -> 다국적 여권 규칙 확장
        const pageHasPassportCtx = activeGroups.includes('passport') &&
            linesRaw.some(l => PASSPORT_CONTEXT_REGEX.test(String(l?.text || '').normalize('NFKC')));
        const effectiveRules = pageHasPassportCtx
            ? [...activeRules, ...INTERNATIONAL_PASSPORT_RULES]
            : activeRules;

        const created = [];
        const combined = [...existingMasks];
        const anchorBoxes = []; // Pass E(표 행 인접 이름)용 주민번호/전화번호 앵커 목록

        function computeWordsPixelRect(wordSlice) {
            let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
            for (const vw of wordSlice) {
                const x = Number(vw.x) || 0;
                const y = Number(vw.y) || 0;
                const w = Number(vw.w) || 0;
                const h = Number(vw.h) || 0;
                if (x < minX) minX = x;
                if (y < minY) minY = y;
                if (x + w > maxX) maxX = x + w;
                if (y + h > maxY) maxY = y + h;
            }
            if (!Number.isFinite(minX)) return null;
            const pad = 2;
            return {
                x: Math.max(0, minX * scaleX - pad),
                y: Math.max(0, minY * scaleY - pad),
                w: Math.max(16, (maxX - minX) * scaleX + pad * 2),
                h: Math.max(12, (maxY - minY) * scaleY + pad * 2),
            };
        }

        function tryAddMask(rect, label, originalText) {
            if (!rect) return null;
            if (isOverlappingMask(rect, combined, pageNum, originalText)) return null;
            const mask = {
                id: `m_${++rdState.maskIdCounter}`,
                type: 'ocr',
                page: pageNum,
                rect,
                label,
                originalText: originalText.length > 40 ? originalText.substring(0, 37) + '…' : originalText,
                located: true,
            };
            created.push(mask);
            combined.push(mask);
            return mask;
        }

        function recordAnchorFromWords(wordsSlice, angle, source) {
            let minRx = Infinity, minRy = Infinity, maxRx = -Infinity, maxRy = -Infinity;
            for (const vw of wordsSlice) {
                const rx = Number(vw.rx ?? vw.x) || 0;
                const ry = Number(vw.ry ?? vw.y) || 0;
                const rw = Number(vw.rw ?? vw.w) || 0;
                const rh = Number(vw.rh ?? vw.h) || 0;
                if (rx < minRx) minRx = rx;
                if (ry < minRy) minRy = ry;
                if (rx + rw > maxRx) maxRx = rx + rw;
                if (ry + rh > maxRy) maxRy = ry + rh;
            }
            if (!Number.isFinite(minRx)) return;
            anchorBoxes.push({
                angle,
                source,
                rx: minRx,
                ry: minRy,
                rw: Math.max(1, maxRx - minRx),
                rh: Math.max(10, maxRy - minRy),
            });
        }

        function isRuleMatchValid(rule, matchStr, relaxedMode) {
            if (relaxedMode) {
                if (rule.group === 'rrn') return validateRelaxedRRN(matchStr);
                if (rule.group === 'card') return validateRelaxedCard(matchStr);
                if (rule.validate) return rule.validate(matchStr);
                return true;
            }
            return !rule.validate || rule.validate(matchStr);
        }

        function runRulesOnTarget(ruleList, targetStr, charMap, words, angle, source, relaxedMode, labelSuffix) {
            for (const rule of ruleList) {
                const rx = new RegExp(rule.regex.source, rule.regex.flags);
                let m;
                while ((m = rx.exec(targetStr)) !== null) {
                    const matchStr = m[0];
                    if (matchStr.length === 0) { rx.lastIndex++; continue; }
                    if (!isRuleMatchValid(rule, matchStr, relaxedMode)) continue;

                    const startIdx = m.index;
                    const endIdx = m.index + matchStr.length - 1;
                    const rect = computeUnionRect(words, charMap, startIdx, endIdx, scaleX, scaleY, angle);
                    if (!rect) continue;
                    const lbl = labelSuffix ? `${rule.label}${labelSuffix}` : rule.label;
                    const added = tryAddMask(rect, lbl, matchStr);
                    if (added && (rule.group === 'rrn' || rule.group === 'phone')) {
                        const sEntry = charMap[Math.max(0, Math.min(startIdx, charMap.length - 1))];
                        const eEntry = charMap[Math.max(0, Math.min(endIdx, charMap.length - 1))];
                        if (sEntry && eEntry) {
                            const lo = Math.min(sEntry.wordIdx, eEntry.wordIdx);
                            const hi = Math.max(sEntry.wordIdx, eEntry.wordIdx);
                            recordAnchorFromWords(words.slice(lo, hi + 1), angle, source);
                        }
                    }
                }
            }
        }

        // 모든 라인 사전 인덱싱 + 패스/각도별 그룹핑
        const indexedLines = [];
        const passGroups = new Map();

        for (const line of linesRaw) {
            const idx = buildOcrLineIndex(line);
            if (!idx.words.length) continue;
            const angle = Number(line?.angle) || 0;
            const source = String(line?.source || `full_${angle}`);
            const rbox = getLineReadingBounds(line, idx);
            const lo = { line, idx, angle, source, rbox };
            indexedLines.push(lo);

            const gKey = `${source}::${angle}`;
            if (!passGroups.has(gKey)) passGroups.set(gKey, []);
            passGroups.get(gKey).push(lo);

            // Pass A: 단일 줄 표준 정규식 (공백 유지 / 공백 제거)
            runRulesOnTarget(effectiveRules, idx.joined, idx.joinedCharMap, idx.words, angle, source, isRelaxed, '');
            runRulesOnTarget(effectiveRules, idx.compact, idx.compactCharMap, idx.words, angle, source, isRelaxed, '');

            if (isRelaxed) {
                // Pass A2: 유사 문자 보정본 (O->0, l->1, .->-, 一/二->- 등)
                const activeRelaxedExtras = OCR_RELAXED_NUMERIC_RULES.filter(r => activeGroups.includes(r.group));
                runRulesOnTarget(effectiveRules, idx.fuzzyCompact, idx.compactCharMap, idx.words, angle, source, true, ' (유사문자 보정)');
                runRulesOnTarget(activeRelaxedExtras, idx.fuzzyCompact, idx.compactCharMap, idx.words, angle, source, true, '');

                // Pass B: 키워드 오른쪽 인접 텍스트 후보 검출 (1~3단어 분리 키워드 지원 + 타입 검증)
                const activeHints = OCR_KEYWORD_HINTS.filter(h => activeGroups.includes(h.group));
                if (activeHints.length > 0 && idx.words.length >= 2) {
                    for (let wi = 0; wi < idx.words.length - 1; wi++) {
                        let matchedHint = null;
                        let valueStartWi = wi + 1;

                        // 최대 3단어 결합 키워드 확인 (예: 전 화 번 호 / 성 명)
                        for (let kwSpan = 1; kwSpan <= Math.min(3, idx.words.length - wi - 1); kwSpan++) {
                            const combinedKw = idx.words
                                .slice(wi, wi + kwSpan)
                                .map(w => w.text.normalize('NFKC').replace(/\s+/g, ''))
                                .join('');
                            const found = activeHints.find(h => h.regex.test(combinedKw));
                            if (found) {
                                matchedHint = found;
                                valueStartWi = wi + kwSpan;
                            }
                        }
                        if (!matchedHint || valueStartWi >= idx.words.length) continue;

                        let valueEndWi = valueStartWi;
                        for (let vj = valueStartWi + 1; vj < idx.words.length; vj++) {
                            const candClean = idx.words[vj].text.normalize('NFKC').replace(/\s+/g, '');
                            if (OCR_KEYWORD_HINTS.some(h => h.regex.test(candClean))) break;
                            const prevWord = idx.words[vj - 1];
                            const curWord = idx.words[vj];
                            const prevRx = Number(prevWord.rx ?? prevWord.x) || 0;
                            const prevRw = Number(prevWord.rw ?? prevWord.w) || 0;
                            const prevRh = Number(prevWord.rh ?? prevWord.h) || 12;
                            const curRx = Number(curWord.rx ?? curWord.x) || 0;
                            const gap = curRx - (prevRx + prevRw);

                            const bothSingleHangul =
                                matchedHint.group === 'person' &&
                                /^[가-힣]$/.test(prevWord.text.normalize('NFKC').trim()) &&
                                /^[가-힣]$/.test(curWord.text.normalize('NFKC').trim());
                            const maxGap = bothSingleHangul
                                ? Math.max(prevRh * 5.5, 160)
                                : Math.max(prevRh * 3.5, 90);
                            if (gap > maxGap) break;
                            valueEndWi = vj;
                        }

                        const valueWords = idx.words.slice(valueStartWi, valueEndWi + 1);
                        const valueText = valueWords.map(w => w.text).join(' ').trim();
                        if (!isValidKeywordAdjacentValue(matchedHint.group, valueText)) continue;

                        const rect = computeWordsPixelRect(valueWords);
                        tryAddMask(rect, matchedHint.label, valueText);
                        if (matchedHint.group === 'rrn' || matchedHint.group === 'phone') {
                            recordAnchorFromWords(valueWords, angle, source);
                        }
                        wi = valueEndWi;
                    }
                }
            }
        }

        // Pass C: 줄바꿈 결합 검출 (표 칸 수직 줄바꿈 + 본문 줄 끝->다음 줄 시작, 각 줄별 개별 박스 생성)
        const wrapRuleList = isRelaxed
            ? [...effectiveRules, ...OCR_RELAXED_NUMERIC_RULES.filter(r => activeGroups.includes(r.group))]
            : effectiveRules;

        function isWrappedMatchSane(rule, seqLines, slots, matchStr) {
            if (isFormNoiseText(matchStr)) return false;

            const segTexts = [];
            for (const [slotIdx, entries] of slots.entries()) {
                const lo = seqLines[slotIdx];
                if (!lo) continue;
                segTexts.push(entries.map(e => {
                    const wd = lo.idx.words[e.wordIdx];
                    return wd ? wd.text.charAt(e.charOffset) : '';
                }).join(''));
            }
            const segDigitCounts = segTexts.map(t => (t.replace(/\D/g, '')).length);

            if (rule.group === 'card' || rule.group === 'account' || rule.group === 'license') {
                if (containsDateLikeSegment(matchStr) || isDummyNumeric(matchStr)) return false;
                // 첫 줄 이미 완성형(11자리 이상)에 다음 줄 꼬리 1~3자리 붙은 우연 결합 차단
                if (segDigitCounts.some(c => c >= 11) && segDigitCounts.some(c => c <= 3)) return false;
            }
            if (rule.group === 'rrn') {
                if (segDigitCounts.length < 2) return false;
                if (segDigitCounts[0] < 4 || segDigitCounts[0] > 8 || segDigitCounts[1] < 5 || segDigitCounts[1] > 8) return false;
            }
            if (rule.group === 'phone') {
                const firstCompact = (segTexts[0] || '').replace(/\s+/g, '');
                if (!/^0(?:1[016789]|2[-.)]|[3-6][1-5]|70|50)/.test(firstCompact) && !/전화|연락|휴대/i.test(firstCompact)) {
                    return false;
                }
                if (segDigitCounts.some(c => c >= 10) && segDigitCounts.some(c => c <= 2)) return false;
            }
            if (rule.group === 'passport') {
                const firstClean = (segTexts[0] || '').replace(/\s+/g, '');
                if (firstClean.length < 3) return false;
            }
            return true;
        }

        function runWrappedSequence(seqLines) {
            const mIdx = buildMultiLineIndex(seqLines);
            // joined(공백 유지)는 도로명주소/띄어쓰기 패턴을 위해 항상 포함
            const variants = [
                { str: mIdx.joined, map: mIdx.joinedCharMap, suffix: ' (줄바꿈)' },
                { str: mIdx.compact, map: mIdx.compactCharMap, suffix: ' (줄바꿈)' },
            ];
            if (isRelaxed) {
                variants.push({ str: mIdx.fuzzyCompact, map: mIdx.compactCharMap, suffix: ' (줄바꿈)' });
            }

            for (const v of variants) {
                if (!v.str || v.str.length < 6) continue;
                for (const rule of wrapRuleList) {
                    const rx = new RegExp(rule.regex.source, rule.regex.flags);
                    let m;
                    while ((m = rx.exec(v.str)) !== null) {
                        const matchStr = m[0];
                        if (matchStr.length === 0) { rx.lastIndex++; continue; }
                        if (!isRuleMatchValid(rule, matchStr, isRelaxed)) continue;

                        const startIdx = m.index;
                        const endIdx = Math.min(m.index + matchStr.length - 1, v.map.length - 1);
                        if (startIdx >= v.map.length) continue;

                        // 실제로 2줄 이상에 걸쳐 매치된 경우만 줄바꿈 후보로 채택
                        const slots = new Map();
                        for (let ci = startIdx; ci <= endIdx; ci++) {
                            const entry = v.map[ci];
                            if (!entry || entry.isSpace) continue;
                            if (!slots.has(entry.lineSlot)) {
                                slots.set(entry.lineSlot, []);
                            }
                            slots.get(entry.lineSlot).push(entry);
                        }
                        if (slots.size < 2) continue;
                        if (!isWrappedMatchSane(rule, seqLines, slots, matchStr)) continue;

                        for (const [slotIdx, charEntries] of slots.entries()) {
                            const lineObj = seqLines[slotIdx];
                            if (!lineObj || !charEntries.length) continue;
                            const lineRect = computeUnionRect(
                                lineObj.idx.words,
                                charEntries,
                                0,
                                charEntries.length - 1,
                                scaleX,
                                scaleY,
                                lineObj.angle
                            );
                            if (lineRect) {
                                tryAddMask(lineRect, `${rule.label}${v.suffix}`, matchStr);
                                if ((rule.group === 'rrn' || rule.group === 'phone') && slotIdx === 0) {
                                    const sW = charEntries[0].wordIdx;
                                    const eW = charEntries[charEntries.length - 1].wordIdx;
                                    recordAnchorFromWords(
                                        lineObj.idx.words.slice(Math.min(sW, eW), Math.max(sW, eW) + 1),
                                        lineObj.angle,
                                        lineObj.source
                                    );
                                }
                            }
                        }
                    }
                }
            }
        }

        for (const [, gLines] of passGroups.entries()) {
            if (gLines.length < 2) continue;
            const sorted = [...gLines].sort((a, b) => (a.rbox.ry - b.rbox.ry) || (a.rbox.rx - b.rbox.rx));

            for (let i = 0; i < sorted.length; i++) {
                const lineA = sorted[i];
                const bA = lineA.rbox;
                const refH = Math.max(12, bA.rh);
                let pairedCount = 0;

                for (let j = i + 1; j < sorted.length; j++) {
                    const lineB = sorted[j];
                    const dy = lineB.rbox.ry - (bA.ry + bA.rh);
                    if (dy > refH * 2.5) break;
                    if (!isLineWrapPair(lineA, lineB)) continue;

                    runWrappedSequence([lineA, lineB]);
                    pairedCount++;

                    // 좁은 표 칸 3줄 분할(예: 010- / 1234- / 5678) 지원
                    if (lineA.idx.compact.length <= 12 && lineB.idx.compact.length <= 12) {
                        for (let k = j + 1; k < sorted.length; k++) {
                            const lineC = sorted[k];
                            const dy2 = lineC.rbox.ry - (lineB.rbox.ry + lineB.rbox.rh);
                            if (dy2 > Math.max(12, lineB.rbox.rh) * 2.5) break;
                            if (lineC.idx.compact.length <= 12 && isLineWrapPair(lineB, lineC)) {
                                runWrappedSequence([lineA, lineB, lineC]);
                                break;
                            }
                        }
                    }
                    if (pairedCount >= 2) break;
                }
            }
        }

        // Pass D & Pass E: 표 칸 안의 성명 검출 ('홍길동', '홍 길 동', '홍   길   동')
        if (activeGroups.includes('person') && indexedLines.length > 0) {
            // Pass D: '성명 / 이름 / 신청인 / 근로자' 헤더 아래 세로 열(column) 탐색
            for (const [, gLines] of passGroups.entries()) {
                const sorted = [...gLines].sort((a, b) => (a.rbox.ry - b.rbox.ry) || (a.rbox.rx - b.rbox.rx));
                for (let li = 0; li < sorted.length; li++) {
                    const hdrLine = sorted[li];
                    const hWords = hdrLine.idx.words;
                    for (let wi = 0; wi < hWords.length; wi++) {
                        let matchedCol = null;
                        for (const span of [1, 2]) {
                            if (wi + span > hWords.length) break;
                            const slice = hWords.slice(wi, wi + span);
                            const txt = slice.map(w => w.text.normalize('NFKC').replace(/\s+/g, '')).join('');
                            if (TABLE_NAME_COLUMN_HEADER_RE.test(txt)) {
                                if (span === 2) {
                                    const p0 = slice[0], p1 = slice[1];
                                    const g = (Number(p1.rx ?? p1.x) || 0) - ((Number(p0.rx ?? p0.x) || 0) + (Number(p0.rw ?? p0.w) || 0));
                                    if (g > Math.max(Number(p0.rh ?? p0.h) || 12, 14) * 3.5) continue;
                                }
                                let minRx = Infinity, minRy = Infinity, maxRx = -Infinity, maxRy = -Infinity;
                                for (const sw of slice) {
                                    const rx = Number(sw.rx ?? sw.x) || 0;
                                    const ry = Number(sw.ry ?? sw.y) || 0;
                                    const rw = Number(sw.rw ?? sw.w) || 0;
                                    const rh = Number(sw.rh ?? sw.h) || 0;
                                    if (rx < minRx) minRx = rx;
                                    if (ry < minRy) minRy = ry;
                                    if (rx + rw > maxRx) maxRx = rx + rw;
                                    if (ry + rh > maxRy) maxRy = ry + rh;
                                }
                                matchedCol = {
                                    rx: minRx,
                                    ry: minRy,
                                    rw: maxRx - minRx,
                                    rh: Math.max(12, maxRy - minRy),
                                };
                                break;
                            }
                        }
                        if (!matchedCol) continue;

                        const bandLeft = matchedCol.rx - matchedCol.rh * 2.5;
                        const bandRight = matchedCol.rx + matchedCol.rw + matchedCol.rh * 3.5;

                        // 같은 열(bandLeft..bandRight) 아래쪽 단어들을 모두 모은 뒤 Y행별로 병합 ('홍   길   동'이 3개의 OcrLine으로 쪼개져도 결합)
                        const colRowEntries = [];
                        for (let lj = li + 1; lj < sorted.length; lj++) {
                            const candLine = sorted[lj];
                            const dy = candLine.rbox.ry - (matchedCol.ry + matchedCol.rh);
                            if (dy <= 0) continue;
                            if (dy > matchedCol.rh * 28) break;

                            for (const cw of candLine.idx.words) {
                                const crx = Number(cw.rx ?? cw.x) || 0;
                                const cry = Number(cw.ry ?? cw.y) || 0;
                                const crw = Number(cw.rw ?? cw.w) || 0;
                                const crh = Number(cw.rh ?? cw.h) || 12;
                                const cx = crx + crw * 0.5;
                                const cy = cry + crh * 0.5;
                                if (cx >= bandLeft && cx <= bandRight) {
                                    colRowEntries.push({ word: cw, cy, rh: crh });
                                }
                            }
                        }

                        // Y행 클러스터링 후 좌->우 정렬해 이름 추출
                        colRowEntries.sort((a, b) => a.cy - b.cy);
                        const rowClusters = [];
                        for (const entry of colRowEntries) {
                            const lastCluster = rowClusters[rowClusters.length - 1];
                            if (lastCluster && Math.abs(entry.cy - lastCluster.cy) <= Math.max(lastCluster.rh, entry.rh) * 0.85) {
                                lastCluster.words.push(entry.word);
                            } else {
                                rowClusters.push({ cy: entry.cy, rh: entry.rh, words: [entry.word] });
                            }
                        }
                        for (const rc of rowClusters) {
                            rc.words.sort((a, b) => (Number(a.rx ?? a.x) || 0) - (Number(b.rx ?? b.x) || 0));
                            const colCompact = rc.words.map(cw => cw.text.normalize('NFKC').replace(/\s+/g, '')).join('');
                            if (TABLE_NAME_COLUMN_HEADER_RE.test(colCompact)) break;

                            const nameRuns = extractSpacedKoreanNameRuns(rc.words);
                            for (const run of nameRuns) {
                                const rect = computeWordsPixelRect(run.words);
                                tryAddMask(rect, '이름(표 열)', run.text);
                            }
                        }
                    }
                }
            }

            // Pass E: 주민번호·전화번호와 같은 가로 행 바로 왼쪽 칸의 성명 검출
            for (const anchor of anchorBoxes) {
                const aKey = `${anchor.source}::${anchor.angle}`;
                const gLines = passGroups.get(aKey) || [];
                const anchorCy = anchor.ry + anchor.rh * 0.5;
                const rowTol = Math.max(anchor.rh * 1.4, 18);

                const leftRowWords = [];
                for (const lo of gLines) {
                    const lineCy = lo.rbox.ry + lo.rbox.rh * 0.5;
                    if (Math.abs(lineCy - anchorCy) > rowTol) continue;
                    for (const cw of lo.idx.words) {
                        const crx = Number(cw.rx ?? cw.x) || 0;
                        const cry = Number(cw.ry ?? cw.y) || 0;
                        const crw = Number(cw.rw ?? cw.w) || 0;
                        const crh = Number(cw.rh ?? cw.h) || 0;
                        const wCy = cry + crh * 0.5;
                        if (Math.abs(wCy - anchorCy) > rowTol) continue;
                        if (crx + crw <= anchor.rx + anchor.rh * 0.8 && (anchor.rx - crx) <= imgW * 0.5) {
                            leftRowWords.push(cw);
                        }
                    }
                }
                if (!leftRowWords.length) continue;
                leftRowWords.sort((a, b) => (Number(a.rx ?? a.x) || 0) - (Number(b.rx ?? b.x) || 0));

                const nameRuns = extractSpacedKoreanNameRuns(leftRowWords);
                for (const run of nameRuns) {
                    const rect = computeWordsPixelRect(run.words);
                    tryAddMask(rect, '이름(표 인접)', run.text);
                }
            }
        }

        return created;
    }

    if (rdDom.localOcrBtn) {
        rdDom.localOcrBtn.addEventListener('click', async () => {
            if (!rdState.pdfDoc) {
                showToast('먼저 PDF 파일을 열어주세요.', 'warning');
                return;
            }
            const cats = Array.from(rdDom.categoryChecks).filter(c => c.checked).map(c => c.value);
            if (!cats.length) {
                showToast('검출할 항목을 선택해주세요.', 'warning');
                return;
            }

            const ocrInfo = await ensureLocalOcrServer();
            if (!ocrInfo) return;

            const activeRules = getRulesByGroups(cats);
            const scope = rdDom.ocrScope ? rdDom.ocrScope.value : 'all';
            const preset = rdDom.ocrPreset ? rdDom.ocrPreset.value : 'ultra';
            const dpi = preset === 'fast' ? 200 : 300;
            const presetLabel = preset === 'ultra'
                ? '초정밀 4방향+분할'
                : (preset === 'standard' ? '표준 분할' : '빠름 200 DPI');
            const isRelaxed = rdDom.ocrRelaxed ? rdDom.ocrRelaxed.checked : true;

            const pages = scope === 'current'
                ? [rdState.currentPage]
                : Array.from({ length: rdState.numPages }, (_, idx) => idx + 1);

            const op = beginOperation(`윈도우 OCR 로컬 검출 중 (${presetLabel}, ${isRelaxed ? '완화' : '엄격'})...`, 2);
            let totalAdded = 0;
            const newlyAddedAll = [];

            try {
                for (let i = 0; i < pages.length; i++) {
                    throwIfCancelled(op);
                    const pageNum = pages[i];
                    updateLoading(
                        `페이지 ${pageNum}/${rdState.numPages} 윈도우 OCR 분석 중 (${presetLabel}, ${i + 1}/${pages.length})...`,
                        ((i + 0.3) / pages.length) * 100
                    );

                    const page = await rdState.pdfDoc.getPage(pageNum);
                    const baseViewport = page.getViewport({ scale: rdState.renderScale });
                    const pngBlob = await renderPageToPngBlob(page, dpi, ocrInfo.maxImageDimension);
                    throwIfCancelled(op);

                    const res = await fetch('http://localhost:8080/api/local-ocr', {
                        method: 'POST',
                        headers: {
                            'Content-Type': 'image/png',
                            'X-OCR-Mode': preset,
                        },
                        body: pngBlob,
                        signal: getOperationSignal(op),
                    });

                    if (!res.ok) {
                        let detail = '';
                        try {
                            const errJson = await res.json();
                            detail = errJson?.error || '';
                        } catch {
                            detail = await res.text().catch(() => '');
                        }
                        throw new Error(`HTTP ${res.status}${detail ? ': ' + detail : ''}`);
                    }

                    const ocrData = await res.json();
                    const pageMasks = matchOcrPage(
                        ocrData,
                        baseViewport,
                        activeRules,
                        cats,
                        isRelaxed,
                        [...rdState.masks, ...newlyAddedAll],
                        pageNum
                    );
                    newlyAddedAll.push(...pageMasks);
                    totalAdded += pageMasks.length;

                    updateLoading(
                        `페이지 ${pageNum}/${rdState.numPages} 완료 (누적 후보 ${totalAdded}건)`,
                        ((i + 1) / pages.length) * 100
                    );
                }

                rdState.masks.push(...newlyAddedAll);
                renderMasks();
                updateResultUI();
                hideLoading();

                if (totalAdded > 0) {
                    showToast(
                        `윈도우 OCR 검출 완료: ${totalAdded}건의 후보를 찾았습니다. 주황 점선 박스를 확인하고 필요 없는 항목은 삭제하세요.`,
                        'success',
                        6500
                    );
                } else {
                    showToast('윈도우 OCR 검출 완료: 선택한 항목에 해당하는 후보가 없습니다.', 'info', 4500);
                }
            } catch (err) {
                if (newlyAddedAll.length > 0) {
                    rdState.masks.push(...newlyAddedAll);
                    renderMasks();
                    updateResultUI();
                }
                hideLoading();
                if (isCancelledError(err)) {
                    showToast(
                        newlyAddedAll.length > 0
                            ? `윈도우 OCR 검출이 중지되었습니다. 중지 전까지 찾은 ${newlyAddedAll.length}건은 유지됩니다.`
                            : '윈도우 OCR 검출이 중지되었습니다.',
                        'warning'
                    );
                } else {
                    console.error('[Redact LocalOCR] error:', err);
                    showToast(`윈도우 OCR 오류: ${err.message}`, 'error', 7000);
                }
            }
        });
    }

    rdDom.saveDpi?.addEventListener('change', () => {
        if (rdState.file) notifySessionChange('redact');
    });

    if (window.__pdfToolkitBridge) {
        window.__pdfToolkitBridge.redact = {
            hasData: () => rdState.file !== null,
            serialize: () => {
                if (!rdState.file) return null;
                const key = 'redact_file_0';
                return {
                    meta: {
                        file: {
                            key,
                            name: rdState.file.name,
                            numPages: rdState.numPages,
                        },
                        currentPage: rdState.currentPage,
                        masks: rdState.masks.map(m => ({
                            id: m.id,
                            type: m.type,
                            page: m.page,
                            rect: m.rect ? {
                                x: m.rect.x,
                                y: m.rect.y,
                                w: m.rect.w,
                                h: m.rect.h,
                            } : null,
                            label: m.label || '',
                            originalText: m.originalText || '',
                            located: m.located !== false,
                        })),
                        maskColor: rdState.maskColor,
                        mode: rdState.mode,
                        saveDpi: rdDom.saveDpi ? rdDom.saveDpi.value : '200',
                        zoom: rdState.zoom,
                        zoomMode: rdState.zoomMode,
                        maskIdCounter: rdState.maskIdCounter,
                    },
                    binaryFiles: [{ key, arrayBuffer: rdState.file.arrayBuffer.slice(0) }],
                };
            },
            restore: async (meta, binaryMap) => {
                if (!meta || !meta.file) return false;
                const rawBuf = binaryMap.get(meta.file.key);
                if (!rawBuf) return false;
                const copyBuf = rawBuf.slice(0);
                if (rdState.pdfDoc) {
                    try { rdState.pdfDoc.destroy(); } catch (_) { /* ignore */ }
                }
                rdState.file = { name: meta.file.name, arrayBuffer: copyBuf };
                rdState.pdfDoc = await pdfjsLib.getDocument({ data: copyBuf.slice(0) }).promise;
                rdState.numPages = rdState.pdfDoc.numPages;
                rdState.currentPage = Math.max(1, Math.min(rdState.numPages, meta.currentPage || 1));

                let maxMaskId = meta.maskIdCounter || 0;
                rdState.masks = (Array.isArray(meta.masks) ? meta.masks : []).map(m => {
                    maxMaskId = Math.max(maxMaskId, m.id || 0);
                    return {
                        id: m.id,
                        type: m.type || 'manual',
                        page: m.page || 1,
                        rect: m.rect ? { ...m.rect } : null,
                        label: m.label || '',
                        originalText: m.originalText || '',
                        located: m.located !== false,
                    };
                });
                rdState.maskIdCounter = maxMaskId;
                rdState.maskColor = meta.maskColor === 'white' ? 'white' : 'black';
                rdDom.colorRadios.forEach(r => {
                    r.checked = (r.value === rdState.maskColor);
                });

                rdState.zoom = meta.zoom || 1.0;
                rdState.zoomMode = meta.zoomMode || 'custom';
                syncRdZoomSelect();

                if (rdDom.saveDpi && meta.saveDpi) {
                    rdDom.saveDpi.value = String(meta.saveDpi);
                }
                setMode(meta.mode === 'draw' ? 'draw' : 'select');

                rdDom.fileName.textContent = meta.file.name;
                rdDom.filePages.textContent = `${rdState.numPages} 페이지`;
                rdDom.dropZone.classList.add('hidden');
                rdDom.workspace.classList.remove('hidden');

                await renderPage(rdState.currentPage);
                updateResultUI();
                return true;
            },
            clear: () => {
                rdState.file = null;
                if (rdState.pdfDoc) {
                    try { rdState.pdfDoc.destroy(); } catch (_) { /* ignore */ }
                    rdState.pdfDoc = null;
                }
                rdState.numPages = 0;
                rdState.currentPage = 1;
                rdState.masks = [];
                rdState.maskIdCounter = 0;
                rdDom.dropZone.classList.remove('hidden');
                rdDom.workspace.classList.add('hidden');
            },
        };
    }
})();

