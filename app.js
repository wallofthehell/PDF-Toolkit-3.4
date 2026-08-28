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
        files: [],      // { id, name, size, arrayBuffer, pageCount }
        pages: [],      // { id, fileId, fileName, pageIndex, rotation, thumbCanvas }
        bookmarks: [],  // { id, title, pageIndex, level }
    },
    split: {
        file: null,       // { name, size, arrayBuffer, pageCount }
        pages: [],        // { id, pageIndex, rotation, selected, thumbCanvas }
        format: 'pdf',
        scale: 2,
    },
    preview: {
        pages: null,      // reference to current pages array
        currentIndex: 0,
        pdfDoc: null,     // for rendering
        pdfDocs: null,    // for merge multi-doc
    }
};

let fileIdCounter = 0;
let pageIdCounter = 0;
let bookmarkIdCounter = 0;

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
    mergeFileList: $('#mergeFileList'),
    mergeFileItems: $('#mergeFileItems'),
    mergeFileCount: $('#mergeFileCount'),
    mergeAddMore: $('#mergeAddMore'),
    mergeSortAsc: $('#mergeSortAsc'),
    mergeSortDesc: $('#mergeSortDesc'),
    mergeClearAll: $('#mergeClearAll'),
    mergePagesSection: $('#mergePagesSection'),
    mergePagesGrid: $('#mergePagesGrid'),
    mergePageCount: $('#mergePageCount'),
    mergeRotateAll: $('#mergeRotateAll'),
    mergeRotateSelected: $('#mergeRotateSelected'),
    mergeBookmarkSection: $('#mergeBookmarkSection'),
    mergeBookmarkTree: $('#mergeBookmarkTree'),
    mergeBookmarkCount: $('#mergeBookmarkCount'),
    mergeBookmarkHint: $('#mergeBookmarkHint'),
    mergeAddBookmark: $('#mergeAddBookmark'),
    mergeAutoBookmark: $('#mergeAutoBookmark'),
    mergeClearBookmarks: $('#mergeClearBookmarks'),
    mergeActionBar: $('#mergeActionBar'),
    mergeActionInfo: $('#mergeActionInfo'),
    mergePdfBtn: $('#mergePdfBtn'),

    // Split
    splitDropZone: $('#splitDropZone'),
    splitFileInput: $('#splitFileInput'),
    splitSelectBtn: $('#splitSelectBtn'),
    splitFileInfo: $('#splitFileInfo'),
    splitFileName: $('#splitFileName'),
    splitFileMeta: $('#splitFileMeta'),
    splitRemoveFile: $('#splitRemoveFile'),
    splitPagesSection: $('#splitPagesSection'),
    splitPagesGrid: $('#splitPagesGrid'),
    splitPageCount: $('#splitPageCount'),
    splitSelectAll: $('#splitSelectAll'),
    splitRotateAll: $('#splitRotateAll'),
    splitActionBar: $('#splitActionBar'),
    splitFormatSelector: $('#splitFormatSelector'),
    splitScaleGroup: $('#splitScaleGroup'),
    splitScale: $('#splitScale'),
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
    previewRotateCCW: $('#previewRotateCCW'),
    previewRotateCW: $('#previewRotateCW'),
    previewRotationLabel: $('#previewRotationLabel'),

    // Loading
    loadingOverlay: $('#loadingOverlay'),
    loadingText: $('#loadingText'),
    loadingProgress: $('#loadingProgress'),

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

function showLoading(text = '처리 중...', progress = -1) {
    dom.loadingText.textContent = text;
    dom.loadingProgress.style.width = progress >= 0 ? `${progress}%` : '0%';
    dom.loadingOverlay.classList.remove('hidden');
}

function updateLoading(text, progress) {
    if (text) dom.loadingText.textContent = text;
    if (progress >= 0) dom.loadingProgress.style.width = `${progress}%`;
}

function hideLoading() {
    dom.loadingOverlay.classList.add('hidden');
}

// ============================================
// Tab Switching
// ============================================
function switchTab(tab) {
    const prevTab = state.mode;
    state.mode = tab;
    $$('.tab-btn').forEach(b => b.classList.remove('active'));
    $$('.tab-content').forEach(s => s.classList.remove('active'));

    // HWP 탭 또는 merge 탭 이탈 시 백그라운드 서버 자동 종료 (file:// 모드일 때만)
    if ((prevTab === 'hwp' || prevTab === 'merge') && tab !== 'hwp' && tab !== 'merge' && window.shutdownHwpServer) {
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
    }
}

dom.tabMerge.addEventListener('click', () => switchTab('merge'));
dom.tabSplit.addEventListener('click', () => switchTab('split'));
dom.tabWatermark.addEventListener('click', () => switchTab('watermark'));
dom.tabPrintConv.addEventListener('click', () => switchTab('printconv'));
$('#tabHwp').addEventListener('click', () => switchTab('hwp'));
$('#tabRedact').addEventListener('click', () => switchTab('redact'));

// ============================================
// Drag & Drop Setup
// ============================================
const SUPPORTED_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/bmp', 'image/gif', 'image/tiff', 'image/webp'];
const SUPPORTED_TYPES = ['application/pdf', ...SUPPORTED_IMAGE_TYPES];

function isImageFile(file) {
    return SUPPORTED_IMAGE_TYPES.includes(file.type);
}

function isHwpFile(file) {
    const n = file.name.toLowerCase();
    return n.endsWith('.hwp') || n.endsWith('.hwpx');
}

function isSupportedFile(file) {
    return SUPPORTED_TYPES.includes(file.type) || isHwpFile(file);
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

async function renderPagePreview(pdfDoc, pageIndex, rotation = 0, maxSize = 800) {
    const page = await pdfDoc.getPage(pageIndex + 1);
    const baseViewport = page.getViewport({ scale: 1, rotation });
    const scale = maxSize / Math.max(baseViewport.width, baseViewport.height);
    const viewport = page.getViewport({ scale, rotation });

    const canvas = dom.previewCanvas;
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport }).promise;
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

function renderImagePreview(img, rotation = 0, maxSize = 800) {
    const rad = (rotation * Math.PI) / 180;
    const absS = Math.abs(Math.sin(rad)), absC = Math.abs(Math.cos(rad));
    const rotW = img.width * absC + img.height * absS;
    const rotH = img.width * absS + img.height * absC;
    const scale = maxSize / Math.max(rotW, rotH);
    const cw = Math.round(rotW * scale), ch = Math.round(rotH * scale);

    const canvas = dom.previewCanvas;
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, cw, ch);
    ctx.translate(cw / 2, ch / 2);
    ctx.rotate(rad);
    ctx.drawImage(img, -img.width * scale / 2, -img.height * scale / 2, img.width * scale, img.height * scale);
}

// ============================================
//  MERGE Logic
// ============================================

async function handleMergeFiles(files) {
    showLoading('파일을 읽는 중...');

    // HWP 파일이 섞여 있으면 HWP 서버를 미리 깨움
    const hasHwp = Array.from(files).some(f => isHwpFile(f));
    if (hasHwp && window.wakeHwpServer) {
        updateLoading('HWP 변환 서버 시작 중... (최대 10초 대기)', 0);
        const serverReady = await window.wakeHwpServer();
        if (!serverReady) {
            hideLoading();
            showToast('HWP 변환 서버를 시작할 수 없습니다. HWP 변환 탭에서 서버 상태를 확인해주세요.', 'error');
            return;
        }
        showToast('HWP 변환 서버 준비 완료!', 'success');
    }

    for (let i = 0; i < files.length; i++) {
        const file = files[i];
        try {
            updateLoading(`${file.name} 로드 중...`, ((i + 1) / files.length) * 50);

            if (isHwpFile(file)) {
                // ===== HWP/HWPX → PDF 변환 후 처리 =====
                updateLoading(`${file.name} HWP→PDF 변환 중...`, ((i + 1) / files.length) * 50);
                const hwpBuffer = await file.arrayBuffer();
                const res = await fetch('http://localhost:8080/api/convert-hwp', {
                    method: 'POST',
                    headers: { 'X-File-Name': encodeURIComponent(file.name) },
                    body: hwpBuffer
                });
                if (!res.ok) throw new Error(`HWP 변환 서버 에러: ${res.status}`);
                const pdfArrayBuffer = await res.arrayBuffer();

                // 변환된 PDF를 일반 PDF처럼 처리
                const pdfDoc = await pdfjsLib.getDocument({ data: pdfArrayBuffer.slice(0) }).promise;
                const fileId = ++fileIdCounter;
                const pdfName = file.name.replace(/\.(hwp|hwpx)$/i, '.pdf');
                const fileEntry = {
                    id: fileId,
                    name: pdfName,
                    originalName: file.name,
                    size: pdfArrayBuffer.byteLength,
                    arrayBuffer: pdfArrayBuffer,
                    pageCount: pdfDoc.numPages,
                    type: 'pdf',
                    convertedFrom: 'hwp',
                };
                state.merge.files.push(fileEntry);

                for (let p = 0; p < pdfDoc.numPages; p++) {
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
                pdfDoc.destroy();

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
                // ===== PDF 처리 =====
                const arrayBuffer = await file.arrayBuffer();
                const pdfDoc = await pdfjsLib.getDocument({ data: arrayBuffer.slice(0) }).promise;
                const fileId = ++fileIdCounter;
                const fileEntry = {
                    id: fileId,
                    name: file.name,
                    size: file.size,
                    arrayBuffer: arrayBuffer,
                    pageCount: pdfDoc.numPages,
                    type: 'pdf',
                };
                state.merge.files.push(fileEntry);

                for (let p = 0; p < pdfDoc.numPages; p++) {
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
                pdfDoc.destroy();
            }
        } catch (err) {
            console.error(err);
            showToast(`"${file.name}" 로드 실패: ${err.message}`, 'error');
        }
    }
    hideLoading();
    renderMergeUI();
    showToast(`${files.length}개 파일이 추가되었습니다.`, 'success');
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
                <div class="file-name">${file.name}</div>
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
    state.merge.pages.forEach((page, idx) => {
        const card = createPageCard(page, idx, 'merge');

        // Multi-select on click
        card.addEventListener('click', (e) => {
            // Don't toggle if clicking on an action button
            if (e.target.closest('[data-action]')) return;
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
            page.selected = !page.selected;
            card.classList.toggle('selected', page.selected);
            updateSplitUI();
        });

        card.addEventListener('click', () => {
            page.selected = !page.selected;
            card.classList.toggle('selected', page.selected);
            updateSplitUI();
        });
    }

    return card;
}

async function rotatePage(page, degrees, mode) {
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

function addBookmark(title = '새 북마크', pageIndex = 0, level = 0) {
    state.merge.bookmarks.push({
        id: ++bookmarkIdCounter,
        title,
        pageIndex,
        level,
    });
    renderBookmarkTree();
}

function removeBookmark(id) {
    state.merge.bookmarks = state.merge.bookmarks.filter(b => b.id !== id);
    renderBookmarkTree();
}

function moveBookmark(id, direction) {
    const idx = state.merge.bookmarks.findIndex(b => b.id === id);
    const newIdx = idx + direction;
    if (newIdx < 0 || newIdx >= state.merge.bookmarks.length) return;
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

    bm.level = newLevel;
    renderBookmarkTree();
}

function autoGenerateBookmarks() {
    state.merge.bookmarks = [];
    let pageOffset = 0;
    state.merge.files.forEach(file => {
        const baseName = file.name.replace(/\.pdf$/i, '');
        addBookmark(baseName, pageOffset, 0);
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

        // Event: title change
        item.querySelector('.bookmark-title-input').addEventListener('input', (e) => {
            bm.title = e.target.value;
        });

        // Event: page change
        item.querySelector('.bookmark-page-select').addEventListener('change', (e) => {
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

    showLoading('PDF 병합 중...');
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
                // PDF page
                const srcPdf = await PDFLib.PDFDocument.load(fileBufferMap[page.fileId]);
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

        const pdfBytes = await mergedPdf.save();
        const blob = new Blob([pdfBytes], { type: 'application/pdf' });
        saveAs(blob, 'merged.pdf');
        showToast('PDF가 성공적으로 병합되었습니다!', 'success');
    } catch (err) {
        console.error(err);
        showToast('병합 실패: ' + err.message, 'error');
    }
    hideLoading();
}

// ============================================
//  SPLIT Logic
// ============================================

async function handleSplitFile(files) {
    if (files.length === 0) return;
    const file = files[0];

    showLoading('PDF 파일을 읽는 중...');
    try {
        const arrayBuffer = await file.arrayBuffer();
        const pdfDoc = await pdfjsLib.getDocument({ data: arrayBuffer.slice(0) }).promise;

        state.split.file = {
            name: file.name,
            size: file.size,
            arrayBuffer: arrayBuffer,
            pageCount: pdfDoc.numPages,
        };

        state.split.pages = [];

        for (let p = 0; p < pdfDoc.numPages; p++) {
            updateLoading(`페이지 ${p + 1}/${pdfDoc.numPages} 렌더링 중...`, ((p + 1) / pdfDoc.numPages) * 100);
            const pdfPageObj = await pdfDoc.getPage(p + 1);
            const inherentRotation = pdfPageObj.rotate || 0;
            const thumbCanvas = await renderPageThumb(pdfDoc, p, inherentRotation);
            state.split.pages.push({
                id: ++pageIdCounter,
                pageIndex: p,
                rotation: inherentRotation,
                initialRotation: inherentRotation,
                selected: true,
                thumbCanvas,
            });
        }
        pdfDoc.destroy();

        renderSplitUI();
        showToast(`${pdfDoc.numPages}페이지가 로드되었습니다.`, 'success');
    } catch (err) {
        console.error(err);
        showToast(`파일 로드 실패: ${err.message}`, 'error');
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
        dom.splitFileMeta.textContent = `${formatFileSize(state.split.file.size)} · ${state.split.file.pageCount}페이지`;
        dom.splitPageCount.textContent = state.split.pages.length;
    }

    renderSplitPagesGrid();
    updateSplitUI();
}

function renderSplitPagesGrid() {
    dom.splitPagesGrid.innerHTML = '';
    state.split.pages.forEach((page, idx) => {
        const card = createPageCard(page, idx, 'split');
        dom.splitPagesGrid.appendChild(card);
    });
}

function updateSplitUI() {
    const selectedCount = state.split.pages.filter(p => p.selected).length;
    const totalCount = state.split.pages.length;

    // Update merge button label
    dom.splitMergeLabel.textContent =
        selectedCount === totalCount
            ? `전체 ${totalCount}페이지 → 하나의 PDF`
            : `선택한 ${selectedCount}페이지 → 하나의 PDF`;
    dom.splitMergeBtn.disabled = selectedCount === 0;

    // Update split download button label
    dom.splitDownloadLabel.textContent =
        selectedCount === totalCount
            ? `전체 ${totalCount}페이지 개별 분할`
            : `선택한 ${selectedCount}페이지 개별 분할`;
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
}

function removeSplitFile() {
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

    showLoading('분할 중...');
    try {
        if (selectedPages.length === 1 && format === 'pdf') {
            // Single page PDF
            const page = selectedPages[0];
            const srcPdf = await PDFLib.PDFDocument.load(state.split.file.arrayBuffer);
            const newPdf = await PDFLib.PDFDocument.create();
            const [copiedPage] = await newPdf.copyPages(srcPdf, [page.pageIndex]);
            const userRotation1 = page.rotation - (page.initialRotation || 0);
            if (userRotation1 !== 0) {
                const cur = copiedPage.getRotation().angle;
                copiedPage.setRotation(PDFLib.degrees(cur + userRotation1));
            }
            newPdf.addPage(copiedPage);
            const pdfBytes = await newPdf.save();
            const blob = new Blob([pdfBytes], { type: 'application/pdf' });
            const baseName = state.split.file.name.replace(/\.pdf$/i, '');
            saveAs(blob, `${baseName}_page${zeroPad(page.pageIndex + 1, totalPages)}.pdf`);
        } else if (format === 'pdf') {
            // Multiple pages as separate PDFs in a zip
            const zip = new JSZip();
            const srcPdf = await PDFLib.PDFDocument.load(state.split.file.arrayBuffer);
            const baseName = state.split.file.name.replace(/\.pdf$/i, '');

            for (let i = 0; i < selectedPages.length; i++) {
                const page = selectedPages[i];
                updateLoading(`페이지 ${i + 1}/${selectedPages.length}`, ((i + 1) / selectedPages.length) * 100);
                const newPdf = await PDFLib.PDFDocument.create();
                const [copiedPage] = await newPdf.copyPages(srcPdf, [page.pageIndex]);
                const userRotation2 = page.rotation - (page.initialRotation || 0);
                if (userRotation2 !== 0) {
                    const cur = copiedPage.getRotation().angle;
                    copiedPage.setRotation(PDFLib.degrees(cur + userRotation2));
                }
                newPdf.addPage(copiedPage);
                const pdfBytes = await newPdf.save();
                zip.file(`${baseName}_page${zeroPad(page.pageIndex + 1, totalPages)}.pdf`, pdfBytes);
            }

            const zipBlob = await zip.generateAsync({ type: 'blob' });
            saveAs(zipBlob, `${baseName}_pages.zip`);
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
    } catch (err) {
        console.error(err);
        showToast('분할 실패: ' + err.message, 'error');
    }
    hideLoading();
}

// ============================================
//  SPLIT: Merge selected into single PDF
// ============================================
async function executeSplitMerge() {
    const selectedPages = state.split.pages.filter(p => p.selected);
    if (selectedPages.length === 0) return;

    showLoading('선택 페이지를 하나의 PDF로 추출 중...');
    try {
        const srcPdf = await PDFLib.PDFDocument.load(state.split.file.arrayBuffer);
        const newPdf = await PDFLib.PDFDocument.create();
        const baseName = state.split.file.name.replace(/\.pdf$/i, '');

        for (let i = 0; i < selectedPages.length; i++) {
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

        const pdfBytes = await newPdf.save();
        const blob = new Blob([pdfBytes], { type: 'application/pdf' });
        saveAs(blob, `${baseName}_extracted_${selectedPages.length}pages.pdf`);
        showToast(`${selectedPages.length}페이지가 하나의 PDF로 추출되었습니다!`, 'success');
    } catch (err) {
        console.error(err);
        showToast('추출 실패: ' + err.message, 'error');
    }
    hideLoading();
}

// ============================================
//  Preview Modal
// ============================================
async function openPreview(mode, pageIndex) {
    const pages = mode === 'merge' ? state.merge.pages : state.split.pages;
    state.preview.pages = pages;
    state.preview.currentIndex = pageIndex;

    dom.previewModal.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    await renderPreview();
}

function closePreview() {
    dom.previewModal.classList.add('hidden');
    document.body.style.overflow = '';
    if (state.preview.pdfDoc) {
        state.preview.pdfDoc.destroy();
        state.preview.pdfDoc = null;
    }
    state.preview.pdfDocs = null;
}

async function renderPreview() {
    const pages = state.preview.pages;
    const idx = state.preview.currentIndex;
    if (!pages || idx < 0 || idx >= pages.length) return;

    const page = pages[idx];
    dom.previewPageInfo.textContent = `${idx + 1} / ${pages.length}`;
    dom.previewRotationLabel.textContent = `${page.rotation}°`;
    dom.previewTitle.textContent = `페이지 ${idx + 1}${page.fileName ? ' — ' + page.fileName : ''}`;

    // Nav buttons
    dom.previewPrev.style.visibility = idx > 0 ? 'visible' : 'hidden';
    dom.previewNext.style.visibility = idx < pages.length - 1 ? 'visible' : 'hidden';

    try {
        const maxSize = Math.min(window.innerWidth * 0.8, window.innerHeight * 0.7, 900);

        if (state.mode === 'merge') {
            const file = state.merge.files.find(f => f.id === page.fileId);
            if (file.type === 'image') {
                const img = await loadImage(file.arrayBuffer, file.mimeType);
                renderImagePreview(img, page.rotation, maxSize);
            } else {
                const pdfDoc = await pdfjsLib.getDocument({ data: file.arrayBuffer.slice(0) }).promise;
                await renderPagePreview(pdfDoc, page.pageIndex, page.rotation, maxSize);
                pdfDoc.destroy();
            }
        } else {
            const pdfDoc = await pdfjsLib.getDocument({ data: state.split.file.arrayBuffer.slice(0) }).promise;
            await renderPagePreview(pdfDoc, page.pageIndex, page.rotation, maxSize);
            pdfDoc.destroy();
        }
    } catch (err) {
        console.error('Preview render error:', err);
    }
}

async function previewRotate(degrees) {
    const pages = state.preview.pages;
    const idx = state.preview.currentIndex;
    if (!pages || !pages[idx]) return;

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
    state.merge.files = [];
    state.merge.pages = [];
    state.merge.bookmarks = [];
    renderMergeUI();
    dom.mergeDropZone.classList.remove('hidden');
    showToast('전체 파일이 제거되었습니다.', 'info');
});
dom.mergeRotateSelected.addEventListener('click', async () => {
    const selectedPages = state.merge.pages.filter(p => p._selected);
    if (selectedPages.length === 0) {
        showToast('회전할 페이지를 Ctrl+클릭으로 선택해주세요.', 'error');
        return;
    }
    showLoading('선택 페이지 회전 중...');
    for (let i = 0; i < selectedPages.length; i++) {
        const page = selectedPages[i];
        page.rotation = (page.rotation + 90) % 360;
        updateLoading(`${i + 1}/${selectedPages.length}`, ((i + 1) / selectedPages.length) * 100);
        try {
            const file = state.merge.files.find(f => f.id === page.fileId);
            if (file.type === 'image') {
                const img = await loadImage(file.arrayBuffer, file.mimeType);
                page.thumbCanvas = renderImageThumb(img, page.rotation);
            } else {
                const pdfDoc = await pdfjsLib.getDocument({ data: file.arrayBuffer.slice(0) }).promise;
                page.thumbCanvas = await renderPageThumb(pdfDoc, page.pageIndex, page.rotation);
                pdfDoc.destroy();
            }
        } catch (err) { /* skip */ }
    }
    renderMergePagesGrid();
    hideLoading();
    showToast(`${selectedPages.length}개 페이지가 90° 회전되었습니다.`, 'success');
});
dom.mergeRotateAll.addEventListener('click', async () => {
    if (state.merge.pages.length === 0) return;
    showLoading('전체 페이지 회전 중...');
    for (let i = 0; i < state.merge.pages.length; i++) {
        const page = state.merge.pages[i];
        page.rotation = (page.rotation + 90) % 360;
        updateLoading(`${i + 1}/${state.merge.pages.length}`, ((i + 1) / state.merge.pages.length) * 100);
        try {
            const file = state.merge.files.find(f => f.id === page.fileId);
            if (file.type === 'image') {
                const img = await loadImage(file.arrayBuffer, file.mimeType);
                page.thumbCanvas = renderImageThumb(img, page.rotation);
            } else {
                const pdfDoc = await pdfjsLib.getDocument({ data: file.arrayBuffer.slice(0) }).promise;
                page.thumbCanvas = await renderPageThumb(pdfDoc, page.pageIndex, page.rotation);
                pdfDoc.destroy();
            }
        } catch (err) { /* skip */ }
    }
    renderMergePagesGrid();
    hideLoading();
    showToast('전체 페이지가 90° 회전되었습니다.', 'success');
});
dom.mergePdfBtn.addEventListener('click', executeMerge);

// Bookmark controls
dom.mergeAddBookmark.addEventListener('click', () => {
    addBookmark('새 북마크', 0, 0);
});
dom.mergeAutoBookmark.addEventListener('click', autoGenerateBookmarks);
dom.mergeClearBookmarks.addEventListener('click', () => {
    state.merge.bookmarks = [];
    renderBookmarkTree();
    showToast('북마크가 전체 삭제되었습니다.', 'info');
});

// Split
setupDropZone(dom.splitDropZone, dom.splitFileInput, handleSplitFile);
dom.splitSelectBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    dom.splitFileInput.click();
});
dom.splitRemoveFile.addEventListener('click', removeSplitFile);

dom.splitSelectAll.addEventListener('click', () => {
    const allSelected = state.split.pages.every(p => p.selected);
    state.split.pages.forEach(p => p.selected = !allSelected);
    renderSplitPagesGrid();
    updateSplitUI();
});

dom.splitRotateAll.addEventListener('click', async () => {
    const selectedPages = state.split.pages.filter(p => p.selected);
    if (selectedPages.length === 0) {
        showToast('회전할 페이지를 선택해주세요.', 'error');
        return;
    }
    showLoading('선택 페이지 회전 중...');
    const pdfDoc = await pdfjsLib.getDocument({ data: state.split.file.arrayBuffer.slice(0) }).promise;
    for (let i = 0; i < selectedPages.length; i++) {
        const page = selectedPages[i];
        page.rotation = (page.rotation + 90) % 360;
        updateLoading(`${i + 1}/${selectedPages.length}`, ((i + 1) / selectedPages.length) * 100);
        try {
            page.thumbCanvas = await renderPageThumb(pdfDoc, page.pageIndex, page.rotation);
        } catch (err) { /* skip */ }
    }
    pdfDoc.destroy();
    renderSplitPagesGrid();
    hideLoading();
    showToast(`${selectedPages.length}개 페이지가 90° 회전되었습니다.`, 'success');
});

// Split format buttons
dom.splitFormatSelector.addEventListener('click', (e) => {
    const btn = e.target.closest('.format-btn');
    if (!btn) return;
    dom.splitFormatSelector.querySelectorAll('.format-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    state.split.format = btn.dataset.format;

    // Show/hide scale options for image formats
    dom.splitScaleGroup.classList.toggle('hidden', state.split.format === 'pdf');
});

dom.splitScale.addEventListener('change', () => {
    state.split.scale = parseInt(dom.splitScale.value);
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

// Keyboard navigation
document.addEventListener('keydown', (e) => {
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
    }
});

// Window resize => recalculate preview
window.addEventListener('resize', () => {
    if (!dom.previewModal.classList.contains('hidden')) {
        renderPreview();
    }
});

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
        const files = [...ev.dataTransfer.files].filter(f => {
            const n = f.name.toLowerCase();
            return n.endsWith('.hwp') || n.endsWith('.hwpx');
        });
        if (files.length) handleFiles(files);
        else showToast('HWP/HWPX 파일만 지원됩니다.', 'error');
    }, { capture: true });
    el.fileInput.addEventListener('change', (ev) => {
        ev.stopPropagation();
        const files = [...el.fileInput.files].filter(f => {
            const n = f.name.toLowerCase();
            return n.endsWith('.hwp') || n.endsWith('.hwpx');
        });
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

    async function convertHwp(fileObj, idx, total) {
        updateLoading(`(${idx}/${total}) ${fileObj.name} 변환 중...`, (idx / total) * 100);
        try {
            const arrayBuffer = await fileObj.file.arrayBuffer();
            const res = await fetch('http://localhost:8080/api/convert-hwp', {
                method: 'POST',
                headers: { 'X-File-Name': encodeURIComponent(fileObj.name) },
                body: arrayBuffer
            });
            if (!res.ok) throw new Error(`서버 에러: ${res.status}`);
            return await res.arrayBuffer();
        } catch (err) {
            throw new Error(`[${fileObj.name}] 변환 실패: ` + err.message);
        }
    }

    el.separateBtn.addEventListener('click', async () => {
        if (!hState.files.length) return;
        showLoading('HWP 파일 변환 시작...', 0);
        const zip = new JSZip();
        let successCount = 0;
        
        for (let i = 0; i < hState.files.length; i++) {
            const f = hState.files[i];
            try {
                const pdfBuffer = await convertHwp(f, i + 1, hState.files.length);
                const pdfName = f.name.replace(/\.hwpx?$/i, '.pdf');
                zip.file(pdfName, pdfBuffer);
                successCount++;
            } catch (err) {
                console.error(err);
                showToast(err.message, 'error');
            }
        }
        
        if (successCount > 0) {
            updateLoading('ZIP 압축 중...', 100);
            const content = await zip.generateAsync({ type: 'blob' });
            saveAs(content, 'Converted_PDFs.zip');
            showToast(`${successCount}개 파일 변환 완료!`, 'success');
        }
        hideLoading();
    });

    el.mergeBtn.addEventListener('click', async () => {
        if (!hState.files.length) return;
        showLoading('HWP 파일 변환 및 병합 시작...', 0);
        const mergedPdf = await PDFLib.PDFDocument.create();
        let successCount = 0;

        for (let i = 0; i < hState.files.length; i++) {
            const f = hState.files[i];
            try {
                const pdfBuffer = await convertHwp(f, i + 1, hState.files.length);
                const pdfDoc = await PDFLib.PDFDocument.load(pdfBuffer);
                const pages = await mergedPdf.copyPages(pdfDoc, pdfDoc.getPageIndices());
                pages.forEach(p => mergedPdf.addPage(p));
                successCount++;
            } catch (err) {
                console.error(err);
                showToast(err.message, 'error');
            }
        }

        if (successCount > 0) {
            updateLoading('최종 PDF 생성 중...', 100);
            const pdfBytes = await mergedPdf.save();
            const blob = new Blob([pdfBytes], { type: 'application/pdf' });
            saveAs(blob, 'Merged_HWP_Converted.pdf');
            showToast(`${successCount}개 파일 병합 완료!`, 'success');
        }
        hideLoading();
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
        renderScale: 1.5      // 화면 프리뷰용 스케일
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
        // LLM settings
        ocrDetectBtn:   $('#rdOcrDetectBtn'),
        llmToggle:      $('#rdLlmToggle'),
        llmBody:        $('#rdLlmBody'),
        llmUrl:         $('#rdLlmUrl'),
        llmEndpoint:    $('#rdLlmEndpoint'),
        llmModelSelect: $('#rdLlmModelSelect'),
        llmModelCustom: $('#rdLlmModelCustom'),
        llmApiKey:      $('#rdLlmApiKey'),
        llmTestBtn:     $('#rdLlmTestBtn'),
        llmSaveBtn:     $('#rdLlmSaveBtn'),
        llmStatus:      $('#rdLlmStatus'),
    };

    // ---- Checksum Validators ----
    function validateKoreanRRN(raw) {
        const digits = raw.replace(/[-\s–]/g, '');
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

    function validateLuhn(raw) {
        const digits = raw.replace(/[-\s]/g, '');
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

    // ---- PII Rules (22 rules, 10 groups) ----
    // Each rule: { id, regex, label, group, validate? }
    // validate: optional function(matchStr) => bool; if returns false, skip the match
    const rules = [
        // ── 신분증·식별번호 ──
        { id: 'R65',  group: 'rrn',      label: '주민등록번호',       regex: /(?<!\d)\d{6}[-\s]?[1-4]\d{6}(?!\d)/g,    validate: validateKoreanRRN },
        { id: 'R66',  group: 'rrn',      label: '외국인등록번호',      regex: /(?<!\d)\d{6}[-\s]?[5-8]\d{6}(?!\d)/g,    validate: validateKoreanRRN },
        { id: 'R68',  group: 'passport', label: '여권번호',          regex: /(?<![A-Z0-9])[A-Z]\d{8}(?![A-Z0-9])/g },
        { id: 'R69',  group: 'passport', label: '여권번호(키워드)',    regex: /(?:여권번호|여권\s*No\.?|passport\s*(?:no\.?|number)?)\s*[:=]?\s*[A-Z0-9]{6,12}/gi },
        { id: 'R70',  group: 'license',  label: '운전면허번호',       regex: /(?<!\d)\d{2}[-\s]?\d{2}[-\s]?\d{6}[-\s]?\d{2}(?!\d)/g },

        // ── 연락처 ──
        { id: 'R71',  group: 'phone', label: '휴대전화번호',         regex: /(?<!\d)01[016789][-\s]?\d{3,4}[-\s]?\d{4}(?!\d)/g },
        { id: 'R73',  group: 'phone', label: '서울 유선전화',        regex: /(?<!\d)02[-\s]?\d{3,4}[-\s]?\d{4}(?!\d)/g },
        { id: 'R74',  group: 'phone', label: '지역번호 유선전화',     regex: /(?<!\d)0(?:3[1-3]|4[1-4]|5[1-5]|6[1-4])[-\s]?\d{3,4}[-\s]?\d{4}(?!\d)/g },
        { id: 'R75',  group: 'phone', label: '인터넷전화(070)',      regex: /(?<!\d)070[-\s]?\d{3,4}[-\s]?\d{4}(?!\d)/g },
        { id: 'R76',  group: 'phone', label: '국제형 전화번호',       regex: /(?<!\d)(?:\+82|0082)[-\s]?(?:0?1[016789]|0?2|0?[3-6][1-5]|0?70|0?50[2-8]?)[-\s]?\d{3,4}[-\s]?\d{4}(?!\d)/g },
        { id: 'R77',  group: 'phone', label: '전화번호(키워드)',      regex: /(?:전화|전화번호|연락처|휴대폰|핸드폰|mobile|phone|tel)\s*[:=]?\s*(?:\+82[-\s]?)?0?\d{1,2}[-\s]?\d{3,4}[-\s]?\d{4}/gi },
        { id: 'R78',  group: 'phone', label: 'E.164 국제번호',      regex: /(?<!\d)\+[1-9]\d{7,14}(?!\d)/g },
        { id: 'R79',  group: 'email', label: '이메일',              regex: /(?<![A-Za-z0-9._%+\-])[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,63}(?![A-Za-z0-9._%+\-])/g },
        { id: 'R80',  group: 'email', label: '이메일(키워드)',        regex: /(?:이메일|메일|email|e-mail|mail)\s*[:=]?\s*[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,63}/gi },

        // ── 인적사항 ──
        { id: 'R82',  group: 'person', label: '한국 이름(키워드)',     regex: /(?:성\s*명|이름|고객명|회원명|예금주|수취인|보호자|담당자|신청인)\s*[:=]\s*[가-힣]{2,5}/g },
        { id: 'R83',  group: 'person', label: '영문 이름(키워드)',     regex: /(?:name|full\s*name|first\s*name|last\s*name)\s*[:=]\s*[A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,3}/gi },

        // ── 주소 ──
        { id: 'R88',  group: 'address', label: '주소(키워드)',        regex: /(?:주소|거주지|배송지|수령지|address)\s*[:=]\s*(?=[^\n\r]{5,120}(?:로|길|동|읍|면|리|아파트|빌라|오피스텔|호))[^\n\r,;]{5,120}/gi },
        { id: 'R89',  group: 'address', label: '도로명주소',         regex: /(?:서울특별시|서울시|부산광역시|부산시|대구광역시|대구시|인천광역시|인천시|광주광역시|광주시|대전광역시|대전시|울산광역시|울산시|세종특별자치시|세종시|경기도|강원도|충청북도|충북|충청남도|충남|전라북도|전북|전라남도|전남|경상북도|경북|경상남도|경남|제주특별자치도|제주도)\s+[가-힣0-9\s]+(?:대로|로|길)\s*\d+(?:-\d+)?/g },
        { id: 'R90',  group: 'address', label: '상세주소(동호)',      regex: /\d{1,4}\s*동\s*\d{1,4}\s*호/g },

        // ── 금융 ──
        { id: 'R92',  group: 'card',    label: '카드번호',           regex: /(?<!\d)(?:\d[ \-]?){13,19}(?!\d)/g,       validate: validateLuhn },
        { id: 'R95',  group: 'account', label: '계좌번호(키워드)',     regex: /(?:계좌번호|계좌|입금계좌|출금계좌|환불계좌|account|acct)\s*[:=]?\s*(?:\d{2,6}[-\s]){1,4}\d{2,8}/gi },
        { id: 'R96',  group: 'account', label: '계좌번호(은행명)',     regex: /(?:국민|신한|우리|하나|농협|기업|카카오뱅크|케이뱅크|토스뱅크|SC제일|씨티|수협|신협|새마을금고|우체국|부산|대구|경남|광주|전북|제주)\s*(?:은행)?\s*(?:\d{2,6}[-\s]){1,4}\d{2,8}/g },

        // ── 의료 ──
        { id: 'R112', group: 'health',  label: '건강보험번호',        regex: /(?:건강보험증?\s*번호|건강보험\s*번호|의료보험증?\s*번호|의료보험\s*번호|보험증\s*번호)\s*[:=]?\s*(\d{11})(?![A-Za-z0-9])/g }
    ];

    // group → [rules] 매핑 (체크박스 value 기준)
    function getRulesByGroups(groups) {
        return rules.filter(r => groups.includes(r.group));
    }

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

            rdDom.fileName.textContent = file.name;
            rdDom.filePages.textContent = `${rdState.numPages} 페이지`;

            rdDom.dropZone.classList.add('hidden');
            rdDom.workspace.classList.remove('hidden');

            await renderPage(rdState.currentPage);
            updateResultUI();
            hideLoading();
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
        rdState.masks = [];
        rdState.maskIdCounter = 0;
        rdDom.dropZone.classList.remove('hidden');
        rdDom.workspace.classList.add('hidden');
    });

    // ============== Page Render ==============
    async function renderPage(pageNum) {
        if (!rdState.pdfDoc) return;
        rdDom.pageInfo.textContent = `${pageNum} / ${rdState.numPages}`;

        const page = await rdState.pdfDoc.getPage(pageNum);
        const viewport = page.getViewport({ scale: rdState.renderScale });

        rdDom.canvasBase.width = viewport.width;
        rdDom.canvasBase.height = viewport.height;
        rdDom.canvasInner.style.width = `${viewport.width}px`;
        rdDom.canvasInner.style.height = `${viewport.height}px`;

        const ctx = rdDom.canvasBase.getContext('2d');
        await page.render({ canvasContext: ctx, viewport }).promise;

        renderMasks();
    }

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
        const pageMasks = rdState.masks.filter(m => m.page === rdState.currentPage);

        pageMasks.forEach(mask => {
            const div = document.createElement('div');
            div.className = `rd-mask-box ${mask.type}`;
            div.style.left   = `${mask.rect.x}px`;
            div.style.top    = `${mask.rect.y}px`;
            div.style.width  = `${mask.rect.w}px`;
            div.style.height = `${mask.rect.h}px`;
            div.style.backgroundColor = rdState.maskColor === 'black' ? 'rgba(0, 0, 0, 0.45)' : 'rgba(255, 255, 255, 0.5)';
            div.style.pointerEvents = 'auto';
            div.title = mask.label;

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
        showLoading('개인정보 자동 검출 중...');
        let foundCount = 0;

        for (let p = 1; p <= rdState.numPages; p++) {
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

            // 각 룰 적용
            activeRules.forEach(rule => {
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

                    rdState.masks.push({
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

        // 현재 페이지 마스크 갱신
        renderMasks();
        updateResultUI();
        hideLoading();
        showToast(`총 ${foundCount}건의 개인정보가 자동 검출되었습니다.`, foundCount > 0 ? 'success' : 'info');
    });

    // ============== Manual Drawing ==============
    function setMode(mode) {
        rdState.mode = mode;
        rdDom.modeSelectBtn.classList.toggle('active', mode === 'select');
        rdDom.modeDrawBtn.classList.toggle('active', mode === 'draw');
        rdDom.canvasWrap.classList.toggle('drawing', mode === 'draw');
    }
    rdDom.modeSelectBtn.addEventListener('click', () => setMode('select'));
    rdDom.modeDrawBtn.addEventListener('click', () => setMode('draw'));

    let drawingBox = null;

    rdDom.canvasInner.addEventListener('mousedown', e => {
        if (rdState.mode !== 'draw') return;
        // 마스크 박스나 삭제 버튼 위에서는 드로잉 시작하지 않음
        if (e.target.closest('.rd-mask-box, .rd-mask-delete')) return;
        const rect = rdDom.canvasInner.getBoundingClientRect();
        rdState.drawing = true;
        rdState.drawStart = { x: e.clientX - rect.left, y: e.clientY - rect.top };

        drawingBox = document.createElement('div');
        drawingBox.id = 'rdDrawingBox';
        drawingBox.style.left   = `${rdState.drawStart.x}px`;
        drawingBox.style.top    = `${rdState.drawStart.y}px`;
        drawingBox.style.width  = '0px';
        drawingBox.style.height = '0px';
        rdDom.maskLayer.appendChild(drawingBox);
    });

    rdDom.canvasInner.addEventListener('mousemove', e => {
        if (!rdState.drawing || !drawingBox) return;
        const rect = rdDom.canvasInner.getBoundingClientRect();
        const curX = e.clientX - rect.left;
        const curY = e.clientY - rect.top;

        const x = Math.min(curX, rdState.drawStart.x);
        const y = Math.min(curY, rdState.drawStart.y);
        const w = Math.abs(curX - rdState.drawStart.x);
        const h = Math.abs(curY - rdState.drawStart.y);

        drawingBox.style.left   = `${x}px`;
        drawingBox.style.top    = `${y}px`;
        drawingBox.style.width  = `${w}px`;
        drawingBox.style.height = `${h}px`;
    });

    rdDom.canvasInner.addEventListener('mouseup', () => {
        if (!rdState.drawing) return;
        rdState.drawing = false;

        if (drawingBox) {
            const w = parseFloat(drawingBox.style.width);
            const h = parseFloat(drawingBox.style.height);
            if (w > 10 && h > 10) {
                rdState.masks.push({
                    id: `m_${++rdState.maskIdCounter}`,
                    type: 'manual',
                    page: rdState.currentPage,
                    rect: {
                        x: parseFloat(drawingBox.style.left),
                        y: parseFloat(drawingBox.style.top),
                        w, h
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
    function updateResultUI() {
        rdDom.maskCount.textContent = `${rdState.masks.length}건`;
        rdDom.actionDesc.textContent = `총 ${rdState.masks.length}건의 마스킹이 적용됩니다.`;

        if (rdState.masks.length === 0) {
            rdDom.resultList.innerHTML = '<div class="rd-empty-msg">자동 검출을 실행하거나 수동으로 영역을 지정하세요.</div>';
            return;
        }

        rdDom.resultList.innerHTML = '';
        rdState.masks.forEach(mask => {
            const item = document.createElement('div');
            item.className = 'rd-result-item';
            item.addEventListener('click', () => {
                if (rdState.currentPage !== mask.page) {
                    rdState.currentPage = mask.page;
                    renderPage(mask.page);
                }
            });

            item.innerHTML = `
                <div class="rd-info">
                    <div class="rd-type">${mask.label}</div>
                    <div class="rd-text">${mask.originalText}</div>
                    <div class="rd-page">페이지 ${mask.page}</div>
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

        const dpi = parseInt(rdDom.saveDpi.value, 10);
        const exportScale = dpi / 72; // PDF 기본 72ppi
        showLoading('비식별화 PDF 생성 중 (플래튼 처리)...');

        try {
            const newPdf = await PDFLib.PDFDocument.create();

            for (let p = 1; p <= rdState.numPages; p++) {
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
                const pageMasks = rdState.masks.filter(m => m.page === p);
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

            hideLoading();
            showToast('비식별화가 완료되었습니다. 원본 텍스트가 완전히 제거되었습니다.', 'success');
        } catch (err) {
            hideLoading();
            showToast('저장 중 오류가 발생했습니다.', 'error');
            console.error('[Redact] flatten save error:', err);
        }
    });

    // ============== LLM Settings & OCR Integration ==============
    const LLM_STORAGE_KEY = 'pdfToolkit_llmSettings';

    // Load saved LLM settings from localStorage
    function loadLlmSettings() {
        try {
            const saved = localStorage.getItem(LLM_STORAGE_KEY);
            if (saved) {
                const s = JSON.parse(saved);
                if (s.url) rdDom.llmUrl.value = s.url;
                if (s.endpoint) rdDom.llmEndpoint.value = s.endpoint;
                if (s.apiKey) rdDom.llmApiKey.value = s.apiKey;
                if (s.model) {
                    // 기본 모델 목록에 있는지 확인
                    const opts = Array.from(rdDom.llmModelSelect.options).map(o => o.value);
                    if (opts.includes(s.model)) {
                        rdDom.llmModelSelect.value = s.model;
                    } else {
                        rdDom.llmModelSelect.value = '__custom__';
                        rdDom.llmModelCustom.value = s.model;
                        rdDom.llmModelCustom.classList.remove('hidden');
                        rdDom.llmModelCustom.style.display = '';
                    }
                }
                if (s.apiKey) {
                    rdDom.llmStatus.textContent = '설정 저장됨';
                    rdDom.llmStatus.style.background = '#22c55e';
                }
            }
        } catch (e) { console.warn('[LLM] loadSettings error:', e); }
    }

    function saveLlmSettings() {
        const model = rdDom.llmModelSelect.value === '__custom__'
            ? rdDom.llmModelCustom.value
            : rdDom.llmModelSelect.value;
        const settings = {
            url: rdDom.llmUrl.value.trim(),
            endpoint: rdDom.llmEndpoint.value.trim(),
            model,
            apiKey: rdDom.llmApiKey.value.trim(),
        };
        localStorage.setItem(LLM_STORAGE_KEY, JSON.stringify(settings));
        rdDom.llmStatus.textContent = '설정 저장됨';
        rdDom.llmStatus.style.background = '#22c55e';
        showToast('LLM 설정이 저장되었습니다.', 'success');
    }

    function getLlmConfig() {
        const model = rdDom.llmModelSelect.value === '__custom__'
            ? rdDom.llmModelCustom.value
            : rdDom.llmModelSelect.value;
        return {
            url: (rdDom.llmUrl.value.trim().replace(/\/+$/, '')) + rdDom.llmEndpoint.value.trim(),
            model,
            apiKey: rdDom.llmApiKey.value.trim(),
        };
    }

    // Toggle LLM settings panel
    rdDom.llmToggle.addEventListener('click', () => {
        const body = rdDom.llmBody;
        const isHidden = body.style.display === 'none';
        body.style.display = isHidden ? 'flex' : 'none';
        body.classList.toggle('hidden', !isHidden);
        rdDom.llmToggle.querySelector('span:last-child').textContent = isHidden ? '▲ 접기' : '▼ 펼치기';
    });

    // Model select → custom input toggle
    rdDom.llmModelSelect.addEventListener('change', () => {
        const isCustom = rdDom.llmModelSelect.value === '__custom__';
        rdDom.llmModelCustom.classList.toggle('hidden', !isCustom);
        rdDom.llmModelCustom.style.display = isCustom ? '' : 'none';
    });

    // Save & Test buttons
    rdDom.llmSaveBtn.addEventListener('click', saveLlmSettings);

    rdDom.llmTestBtn.addEventListener('click', async () => {
        const cfg = getLlmConfig();
        if (!cfg.apiKey) { showToast('API 키를 입력하세요.', 'warning'); return; }
        rdDom.llmStatus.textContent = '테스트 중...';
        rdDom.llmStatus.style.background = '#eab308';
        try {
            const res = await fetch(cfg.url, {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${cfg.apiKey}`,
                    'Content-Type': 'application/json; charset=utf-8',
                },
                body: JSON.stringify({
                    model: cfg.model,
                    messages: [{ role: 'user', content: '테스트입니다. 짧게 응답하세요.' }],
                    stream: false,
                    max_model_len: 256,
                }),
            });
            if (res.ok) {
                const data = await res.json();
                if (data.choices && data.choices[0]) {
                    rdDom.llmStatus.textContent = '연결 성공 ✓';
                    rdDom.llmStatus.style.background = '#22c55e';
                    showToast('LLM 연결 성공!', 'success');
                }
            } else {
                throw new Error(`HTTP ${res.status}`);
            }
        } catch (err) {
            rdDom.llmStatus.textContent = '연결 실패';
            rdDom.llmStatus.style.background = '#ef4444';
            showToast(`LLM 연결 실패: ${err.message}`, 'error');
        }
    });

    // Initialize settings on load
    loadLlmSettings();

    // ============== AI OCR Detection ==============
    rdDom.ocrDetectBtn.addEventListener('click', async () => {
        if (!rdState.pdfDoc) return;
        const cfg = getLlmConfig();
        if (!cfg.apiKey) {
            showToast('LLM 설정에서 API 키를 입력하고 저장하세요.', 'warning');
            // 자동으로 LLM 패널 펼치기
            if (rdDom.llmBody.style.display === 'none') rdDom.llmToggle.click();
            return;
        }

        const cats = Array.from(rdDom.categoryChecks).filter(c => c.checked).map(c => c.value);
        if (!cats.length) { showToast('검출할 항목을 선택해주세요.', 'warning'); return; }

        const activeRules = getRulesByGroups(cats);
        showLoading('AI OCR로 개인정보 검출 중...');
        let totalFound = 0;

        try {
            for (let p = 1; p <= rdState.numPages; p++) {
                updateLoading(`페이지 ${p}/${rdState.numPages} OCR 분석 중...`, (p / rdState.numPages) * 100);

                // 페이지를 이미지로 렌더링
                const page = await rdState.pdfDoc.getPage(p);
                const ocrScale = 2.0; // 고해상도로 OCR 정확도 향상
                const viewport = page.getViewport({ scale: ocrScale });

                const canvas = document.createElement('canvas');
                canvas.width = viewport.width;
                canvas.height = viewport.height;
                const ctx = canvas.getContext('2d');
                await page.render({ canvasContext: ctx, viewport }).promise;

                // Canvas → Base64 PNG
                const base64 = canvas.toDataURL('image/png').split(',')[1];

                // LLM API 호출 (멀티모달 이미지 분석)
                const ocrPrompt = `이 이미지의 모든 텍스트를 정확히 추출해주세요. 표, 머리글, 바닥글, 수기 작성 내용 포함 모든 텍스트를 빠짐없이 추출하세요. 추출된 텍스트만 출력하고 다른 설명은 하지 마세요.`;

                const res = await fetch(cfg.url, {
                    method: 'POST',
                    headers: {
                        'Authorization': `Bearer ${cfg.apiKey}`,
                        'Content-Type': 'application/json; charset=utf-8',
                    },
                    body: JSON.stringify({
                        model: cfg.model,
                        messages: [{
                            role: 'user',
                            content: [
                                { type: 'text', text: ocrPrompt },
                                { type: 'image_url', image_url: { url: `data:image/png;base64,${base64}` } }
                            ]
                        }],
                        stream: false,
                        max_model_len: 131072,
                    }),
                });

                if (!res.ok) {
                    showToast(`페이지 ${p} OCR 실패: HTTP ${res.status}`, 'error');
                    continue;
                }

                const data = await res.json();
                const ocrText = data.choices?.[0]?.message?.content || '';

                if (!ocrText.trim()) continue;

                // OCR 텍스트에 정규식 적용
                for (const rule of activeRules) {
                    const regex = new RegExp(rule.regex.source, rule.regex.flags);
                    let match;
                    while ((match = regex.exec(ocrText)) !== null) {
                        const matchedText = match[0];
                        // 체크섬 검증이 필요한 경우
                        if (rule.validate && !rule.validate(matchedText)) continue;

                        totalFound++;
                        // OCR에서 추출한 텍스트의 정확한 좌표를 모르므로 페이지 전체에 표시
                        // 페이지의 PDF.js 텍스트 레이어에서 해당 텍스트를 찾아 좌표 매칭 시도
                        let matched = false;

                        try {
                            const textContent = await page.getTextContent();
                            const items = textContent.items;
                            const displayViewport = page.getViewport({ scale: rdState.renderScale });

                            for (const item of items) {
                                if (item.str && item.str.includes(matchedText.replace(/[-\s]/g, '').substring(0, 4))) {
                                    const tx = pdfjsLib.Util.transform(displayViewport.transform, item.transform);
                                    const x = tx[4];
                                    const y = tx[5] - item.height;
                                    const w = item.width;
                                    const h = item.height;

                                    rdState.masks.push({
                                        id: ++rdState.maskIdCounter,
                                        page: p,
                                        type: 'auto',
                                        label: `[OCR/${rule.label}] ${matchedText}`,
                                        rect: { x, y, w: Math.max(w, 60), h: Math.max(h, 14) },
                                    });
                                    matched = true;
                                    break;
                                }
                            }
                        } catch (e) { /* 텍스트 레이어 없는 스캔 PDF */ }

                        // 텍스트 레이어에서 못 찾으면 결과 목록에만 표시 (수동 마스킹 필요)
                        if (!matched) {
                            rdState.masks.push({
                                id: ++rdState.maskIdCounter,
                                page: p,
                                type: 'auto',
                                label: `[OCR/${rule.label}] ${matchedText} (위치 수동 확인 필요)`,
                                rect: { x: 10, y: 10 + (totalFound * 20) % 400, w: 200, h: 16 },
                            });
                        }
                    }
                }
            }
        } catch (err) {
            console.error('[Redact OCR] error:', err);
            showToast(`AI OCR 검출 오류: ${err.message}`, 'error');
        }

        hideLoading();
        renderMasks();
        updateResultUI();
        showToast(`AI OCR 검출 완료: 총 ${totalFound}건의 개인정보가 발견되었습니다.`, totalFound > 0 ? 'success' : 'info');
    });
})();

