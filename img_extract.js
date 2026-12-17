/**
 * PDF Image Extractor — UI Controller & Fast ZIP Packager
 * Mirrors PDF-Toolkit-3.4 layout, operation lifecycle, and interaction patterns.
 */
(function () {
    'use strict';

    const $ = (sel) => document.querySelector(sel);
    const $$ = (sel) => document.querySelectorAll(sel);

    const state = {
        sources: [],          // { id, name, baseName, size, kind: 'pdf'|'zip', totalPages, itemCount }
        items: [],            // Extracted items across all sources
        typeFilter: 'all',    // 'all' | 'jpg' | 'png' | 'jp2' | 'tif' | 'other'
        minSizeFilter: 'all', // 'all' | 'px100' | 'px300' | 'kb100' | 'mb1'
        sortMode: 'order',    // 'order' | 'size' | 'res' | 'name'
        viewMode: 'grid',     // 'grid' | 'list'
        naming: {
            inferNames: true,
            useBookmarks: true,
            deduplicate: true,
            serialFormat: 'full',
        },
        useSubfolders: false,
        includeStrippedPdf: false,
        lastClickedVisibleIndex: -1,
        preview: {
            visibleIds: [],
            currentIndex: -1,
            zoomMode: 'fit',
            zoomScale: 1,
            objectUrl: null,
        },
    };

    let sourceIdCounter = 0;
    let itemIdCounter = 0;

    const dom = {
        sectionRoot: $('#imgExtractSection'),
        headerStatsText: $('#ieHeaderStatsText'),
        dropZone: $('#ieDropZone'),
        selectFileBtn: $('#ieSelectFileBtn'),
        fileInput: $('#ieFileInput'),
        fileListSection: $('#ieFileListSection'),
        sourceFileCount: $('#ieSourceFileCount'),
        sourceFileItems: $('#ieSourceFileItems'),
        addMoreBtn: $('#ieAddMoreBtn'),
        clearAllBtn: $('#ieClearAllBtn'),
        controlsStack: $('#ieControlsStack'),
        typeFilterChips: $('#ieTypeFilterChips'),
        countAll: $('#ieCountAll'),
        countJpg: $('#ieCountJpg'),
        countPng: $('#ieCountPng'),
        countJp2: $('#ieCountJp2'),
        countTif: $('#ieCountTif'),
        countOther: $('#ieCountOther'),
        minSizeFilter: $('#ieMinSizeFilter'),
        optInferNames: $('#ieOptInferNames'),
        optUseBookmarks: $('#ieOptUseBookmarks'),
        optDeduplicate: $('#ieOptDeduplicate'),
        serialFormatSelect: $('#ieSerialFormatSelect'),
        itemsSection: $('#ieItemsSection'),
        visibleItemCount: $('#ieVisibleItemCount'),
        sortSelect: $('#ieSortSelect'),
        viewToggle: $('#ieViewToggle'),
        toggleSelectAllBtn: $('#ieToggleSelectAllBtn'),
        toggleSelectAllText: $('#ieToggleSelectAllText'),
        itemsGrid: $('#ieItemsGrid'),
        itemsTableWrap: $('#ieItemsTableWrap'),
        tableSelectAllCheck: $('#ieTableSelectAllCheck'),
        itemsTableBody: $('#ieItemsTableBody'),
        emptyFilterState: $('#ieEmptyFilterState'),
        actionBar: $('#ieActionBar'),
        actionInfoText: $('#ieActionInfoText'),
        subfolderOptWrap: $('#ieSubfolderOptWrap'),
        optSubfolders: $('#ieOptSubfolders'),
        includeStrippedOptWrap: $('#ieIncludeStrippedOptWrap'),
        optIncludeStrippedPdf: $('#ieOptIncludeStrippedPdf'),
        downloadStrippedPdfBtn: $('#ieDownloadStrippedPdfBtn'),
        saveDirBtn: $('#ieSaveDirBtn'),
        downloadZipBtn: $('#ieDownloadZipBtn'),
        downloadZipLabel: $('#ieDownloadZipLabel'),
        previewModal: $('#iePreviewModal'),
        previewSourceBadge: $('#iePreviewSourceBadge'),
        previewNameInput: $('#iePreviewNameInput'),
        previewClose: $('#iePreviewClose'),
        previewPrev: $('#iePreviewPrev'),
        previewNext: $('#iePreviewNext'),
        previewWrap: $('#iePreviewWrap'),
        previewImg: $('#iePreviewImg'),
        previewFallbackCard: $('#iePreviewFallbackCard'),
        previewFallbackExt: $('#iePreviewFallbackExt'),
        previewFallbackMsg: $('#iePreviewFallbackMsg'),
        previewIndexInfo: $('#iePreviewIndexInfo'),
        previewTechMeta: $('#iePreviewTechMeta'),
        previewZoomOut: $('#iePreviewZoomOut'),
        previewZoomSelect: $('#iePreviewZoomSelect'),
        previewZoomIn: $('#iePreviewZoomIn'),
        previewSingleDownloadBtn: $('#iePreviewSingleDownloadBtn'),
    };

    // ============================================
    // Utilities & Operation Lifecycle (PDF-Toolkit-3.4 pattern)
    // ============================================
    function formatFileSize(bytes) {
        if (!bytes || bytes < 0) return '0 B';
        if (bytes < 1024) return bytes + ' B';
        if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
        if (bytes < 1024 * 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
        return (bytes / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
    }

    function getOps() {
        return window.__pdfToolkitBridge?.ops;
    }

    function showToast(message, type = 'info', duration = 3200) {
        const ops = getOps();
        if (ops?.showToast) ops.showToast(message, type, duration);
    }

    function isCancelledError(err) {
        const ops = getOps();
        if (ops?.isCancelledError) return ops.isCancelledError(err);
        return !!err && (err.name === 'OperationCancelledError' || err.name === 'AbortError');
    }

    function beginOperation(text = '처리 중...', progress = -1, opts = {}) {
        return getOps().beginOperation(text, progress, opts);
    }

    function throwIfCancelled(op) {
        getOps().throwIfCancelled(op);
    }

    function updateLoading(text, progress) {
        getOps().updateLoading(text, progress);
    }

    function hideLoading() {
        getOps().hideLoading();
    }

    function escapeHtml(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    // ============================================
    // Lazy Thumbnail Queue (Concurrency-limited + IntersectionObserver)
    // ============================================
    const BROWSER_RENDERABLE_EXTS = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'svg']);
    const thumbQueue = [];
    let activeThumbWorkers = 0;
    const MAX_CONCURRENT_THUMBS = 4;

    const thumbObserver = typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver((entries) => {
            for (const entry of entries) {
                if (!entry.isIntersecting) continue;
                const container = entry.target;
                thumbObserver.unobserve(container);
                const itemId = Number(container.dataset.thumbItemId);
                const item = state.items.find(it => it.id === itemId);
                if (item) enqueueThumbRender(item, container);
            }
        }, { rootMargin: '250px' })
        : null;

    function isBrowserPreviewable(item) {
        return BROWSER_RENDERABLE_EXTS.has((item.ext || '').toLowerCase());
    }

    function enqueueThumbRender(item, container) {
        if (item.thumbDataUrl) {
            applyThumbToContainer(item, container);
            return;
        }
        if (!isBrowserPreviewable(item)) return;
        thumbQueue.push({ item, container });
        drainThumbQueue();
    }

    function drainThumbQueue() {
        while (activeThumbWorkers < MAX_CONCURRENT_THUMBS && thumbQueue.length > 0) {
            const task = thumbQueue.shift();
            if (!task.container.isConnected) continue;
            activeThumbWorkers++;
            generateThumbnailDataUrl(task.item)
                .then((url) => {
                    if (url && task.container.isConnected) {
                        applyThumbToContainer(task.item, task.container);
                    }
                })
                .catch(() => {})
                .finally(() => {
                    activeThumbWorkers--;
                    drainThumbQueue();
                });
        }
    }

    function applyThumbToContainer(item, container) {
        if (!item.thumbDataUrl || !container) return;
        container.innerHTML = '';
        const img = document.createElement('img');
        img.src = item.thumbDataUrl;
        img.alt = item.outputName;
        img.decoding = 'async';
        container.appendChild(img);
    }

    async function generateThumbnailDataUrl(item) {
        if (item.thumbDataUrl) return item.thumbDataUrl;
        if (!isBrowserPreviewable(item)) return null;

        try {
            const targetMax = 300;
            if (typeof createImageBitmap === 'function') {
                const bmp = await createImageBitmap(item.blob);
                try {
                    if (!item.width && bmp.width) item.width = bmp.width;
                    if (!item.height && bmp.height) item.height = bmp.height;
                    const scale = Math.min(1, targetMax / Math.max(bmp.width || 1, bmp.height || 1));
                    const w = Math.max(1, Math.round((bmp.width || 100) * scale));
                    const h = Math.max(1, Math.round((bmp.height || 100) * scale));
                    const canvas = document.createElement('canvas');
                    canvas.width = w;
                    canvas.height = h;
                    const ctx = canvas.getContext('2d');
                    ctx.drawImage(bmp, 0, 0, w, h);
                    item.thumbDataUrl = canvas.toDataURL('image/webp', 0.8) || canvas.toDataURL('image/png');
                    return item.thumbDataUrl;
                } finally {
                    bmp.close();
                }
            }
        } catch (_) {
            // Fallback to Image element
        }

        const objUrl = URL.createObjectURL(item.blob);
        try {
            const img = await new Promise((resolve, reject) => {
                const el = new Image();
                el.onload = () => resolve(el);
                el.onerror = reject;
                el.src = objUrl;
            });
            if (!item.width && img.naturalWidth) item.width = img.naturalWidth;
            if (!item.height && img.naturalHeight) item.height = img.naturalHeight;
            const scale = Math.min(1, 300 / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round((img.naturalWidth || 100) * scale));
            canvas.height = Math.max(1, Math.round((img.naturalHeight || 100) * scale));
            canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
            item.thumbDataUrl = canvas.toDataURL('image/png');
            return item.thumbDataUrl;
        } catch (_) {
            return null;
        } finally {
            URL.revokeObjectURL(objUrl);
        }
    }

    // ============================================
    // Filtering, Sorting & Filename Resolution
    // ============================================
    function getDeduplicatedPool() {
        if (!state.naming.deduplicate) return state.items;
        return state.items.filter(it => !it.isDuplicateRef);
    }

    function recomputeOutputFilenames() {
        const pool = getDeduplicatedPool();
        for (const it of state.items) {
            it._folderPrefix = (state.useSubfolders && state.sources.length > 1) ? it.sourceBaseName : '';
        }
        window.PdfExtractor.resolveFilenames(pool, state.naming);
        // For duplicate-ref items when deduplicate is OFF, resolve them too
        if (!state.naming.deduplicate) {
            // already included in pool
        } else {
            for (const it of state.items) {
                if (it.isDuplicateRef && !it.outputName) {
                    it.outputName = `${it.sourceBaseName}_p${String(it.pageNum || 1).padStart(3, '0')}_${String(it.orderInPage || 1).padStart(2, '0')}.${it.ext}`;
                }
            }
        }
    }

    function passesMinSizeFilter(item) {
        const f = state.minSizeFilter;
        if (f === 'all') return true;
        if (f === 'px100') return Math.max(item.width || 0, item.height || 0) >= 100 || item.kind === 'attachment';
        if (f === 'px300') return Math.max(item.width || 0, item.height || 0) >= 300 || item.kind === 'attachment';
        if (f === 'kb100') return item.size >= 100 * 1024;
        if (f === 'mb1') return item.size >= 1024 * 1024;
        return true;
    }

    function getVisibleItems() {
        const pool = getDeduplicatedPool();
        const filtered = pool.filter((it) => {
            if (state.typeFilter !== 'all' && it.category !== state.typeFilter) return false;
            if (!passesMinSizeFilter(it)) return false;
            return true;
        });

        const sorted = filtered.slice();
        if (state.sortMode === 'size') {
            sorted.sort((a, b) => b.size - a.size || a.globalOrder - b.globalOrder);
        } else if (state.sortMode === 'res') {
            sorted.sort((a, b) => ((b.width || 0) * (b.height || 0)) - ((a.width || 0) * (a.height || 0)) || b.size - a.size);
        } else if (state.sortMode === 'name') {
            sorted.sort((a, b) => a.outputName.localeCompare(b.outputName, 'ko'));
        } else {
            sorted.sort((a, b) => a.globalOrder - b.globalOrder);
        }
        return sorted;
    }

    function updateTypeCounts() {
        const pool = getDeduplicatedPool();
        const counts = { all: pool.length, jpg: 0, png: 0, jp2: 0, tif: 0, other: 0 };
        for (const it of pool) {
            if (counts[it.category] !== undefined) counts[it.category]++;
            else counts.other++;
        }
        dom.countAll.textContent = counts.all;
        dom.countJpg.textContent = counts.jpg;
        dom.countPng.textContent = counts.png;
        dom.countJp2.textContent = counts.jp2;
        dom.countTif.textContent = counts.tif;
        dom.countOther.textContent = counts.other;
    }

    // ============================================
    // File Handling
    // ============================================
    async function handleFiles(fileList) {
        const files = Array.from(fileList || []).filter(f => /\.(pdf|zip)$/i.test(f.name));
        if (files.length === 0) {
            showToast('PDF 또는 ZIP 파일만 선택할 수 있습니다.', 'warning');
            return;
        }

        const tStart = performance.now();
        const op = beginOperation('파일 분석 준비 중...', 0);
        let addedItemsTotal = 0;

        try {
            for (let i = 0; i < files.length; i++) {
                throwIfCancelled(op);
                const file = files[i];
                const isZip = /\.zip$/i.test(file.name);
                const baseName = window.PdfExtractor.sanitizeFilenamePart(file.name.replace(/\.(pdf|zip)$/i, '')) || 'document';
                const sourceId = ++sourceIdCounter;

                const hooks = {
                    throwIfCancelled: () => throwIfCancelled(op),
                    onProgress: (msg, pct) => {
                        const overall = Math.round(((i + (pct / 100)) / files.length) * 100);
                        updateLoading(msg, overall);
                    },
                };

                const result = isZip
                    ? await window.PdfExtractor.extractFromZip(file, hooks)
                    : await window.PdfExtractor.extractFromPdf(file, {}, hooks);

                const sourceObj = {
                    id: sourceId,
                    name: file.name,
                    baseName,
                    size: file.size,
                    kind: isZip ? 'zip' : 'pdf',
                    totalPages: result.totalPages || 0,
                    itemCount: result.items.length,
                    file,
                };
                state.sources.push(sourceObj);

                for (const raw of result.items) {
                    const id = ++itemIdCounter;
                    state.items.push({
                        ...raw,
                        id,
                        globalOrder: id,
                        sourceId,
                        sourceName: file.name,
                        sourceBaseName: baseName,
                        sourceTotalPages: result.totalPages || 0,
                        selected: true,
                        customName: null,
                        outputName: '',
                        activeSource: '일련번호',
                        isInferred: false,
                        thumbDataUrl: null,
                    });
                    if (!raw.isDuplicateRef) addedItemsTotal++;
                }
            }

            recomputeOutputFilenames();
            renderAll();

            const elapsed = ((performance.now() - tStart) / 1000).toFixed(2);
            if (addedItemsTotal === 0) {
                showToast('추출할 수 있는 이미지나 첨부파일을 찾지 못했습니다.', 'warning', 4000);
            } else {
                showToast(`${addedItemsTotal}개 항목을 ${elapsed}초 만에 추출했습니다!`, 'success');
            }
        } catch (err) {
            if (isCancelledError(err)) {
                showToast('추출 작업이 중지되었습니다.', 'warning');
                recomputeOutputFilenames();
                renderAll();
            } else {
                console.error(err);
                showToast(err.message || '파일 처리 중 오류가 발생했습니다.', 'error', 5000);
            }
        } finally {
            hideLoading();
        }
    }

    function removeSource(sourceId) {
        state.sources = state.sources.filter(s => s.id !== sourceId);
        state.items = state.items.filter(it => it.sourceId !== sourceId);
        recomputeOutputFilenames();
        renderAll();
        showToast('선택한 원본 파일을 목록에서 제거했습니다.', 'info');
    }

    function clearAll() {
        closePreview();
        state.sources = [];
        state.items = [];
        state.typeFilter = 'all';
        state.minSizeFilter = 'all';
        state.lastClickedVisibleIndex = -1;
        dom.minSizeFilter.value = 'all';
        $$('#ieTypeFilterChips .chip-btn').forEach(b => b.classList.toggle('active', b.dataset.type === 'all'));
        renderAll();
        showToast('목록을 초기화했습니다.', 'info');
    }

    // ============================================
    // Rendering
    // ============================================
    function renderAll() {
        const hasSources = state.sources.length > 0;
        const hasPdfSource = state.sources.some(s => s.kind === 'pdf');
        dom.dropZone.classList.toggle('hidden', hasSources);
        dom.fileListSection.classList.toggle('hidden', !hasSources);
        dom.controlsStack.classList.toggle('hidden', !hasSources);
        dom.itemsSection.classList.toggle('hidden', !hasSources);
        dom.actionBar.classList.toggle('hidden', !hasSources);
        dom.subfolderOptWrap.classList.toggle('hidden', state.sources.length < 2);
        dom.includeStrippedOptWrap.classList.toggle('hidden', !hasPdfSource);
        dom.downloadStrippedPdfBtn.classList.toggle('hidden', !hasPdfSource);

        if (!hasSources) {
            dom.headerStatsText.textContent = '100% 로컬 처리 · 원본 화질 무손실 추출';
            return;
        }

        renderSourceList();
        updateTypeCounts();
        renderItems();
        updateActionSummary();
    }

    function renderSourceList() {
        dom.sourceFileCount.textContent = state.sources.length;
        dom.sourceFileItems.innerHTML = '';

        for (const src of state.sources) {
            const el = document.createElement('div');
            el.className = 'file-item';
            const iconLabel = src.kind === 'zip' ? 'ZIP' : 'PDF';
            const iconColor = src.kind === 'zip' ? '#7ca5ff' : '#ef4444';
            const pagePart = src.kind === 'pdf' ? `${src.totalPages}쪽 · ` : '';

            const stripBtnHtml = src.kind === 'pdf'
                ? `<button type="button" class="btn-file-strip" title="텍스트·표·책갈피는 유지하고 이미지만 제거한 경량 PDF로 저장합니다">이미지 제거 PDF</button>`
                : '';

            el.innerHTML = `
                <div class="file-icon-sm ${src.kind === 'zip' ? 'is-zip' : ''}">
                    <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
                        <rect x="3" y="1" width="14" height="18" rx="2" fill="${iconColor}" opacity="0.16" stroke="${iconColor}" stroke-width="1.2"/>
                        <text x="10" y="13" text-anchor="middle" fill="${iconColor}" font-size="6" font-weight="700">${iconLabel}</text>
                    </svg>
                </div>
                <div class="file-details">
                    <div class="file-name" title="${escapeHtml(src.name)}">${escapeHtml(src.name)}</div>
                    <div class="file-meta">${pagePart}${formatFileSize(src.size)} · 추출 ${src.itemCount}개</div>
                </div>
                <div class="file-item-actions">
                    ${stripBtnHtml}
                    <button type="button" class="btn-icon btn-danger btn-remove-source" title="파일 제거">
                        <svg width="16" height="16" viewBox="0 0 18 18" fill="none">
                            <path d="M5 5L13 13M13 5L5 13" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
                        </svg>
                    </button>
                </div>
            `;
            const stripBtn = el.querySelector('.btn-file-strip');
            if (stripBtn) {
                stripBtn.addEventListener('click', () => downloadStrippedPdfForSource(src));
            }
            el.querySelector('.btn-remove-source').addEventListener('click', () => removeSource(src.id));
            dom.sourceFileItems.appendChild(el);
        }
    }

    function formatLocationLabel(item) {
        if (item.pageNum) return `${item.pageNum}쪽 #${item.orderInPage}`;
        return `첨부 #${item.orderInPage || 1}`;
    }

    function formatResLabel(item) {
        if (item.width > 0 && item.height > 0) return `${item.width}×${item.height}`;
        return item.kind === 'attachment' ? '첨부파일' : '—';
    }

    function renderItems() {
        const visible = getVisibleItems();
        dom.visibleItemCount.textContent = visible.length;

        const allSelected = visible.length > 0 && visible.every(it => it.selected);
        dom.toggleSelectAllText.textContent = allSelected ? '전체 해제' : '전체 선택';
        dom.tableSelectAllCheck.checked = allSelected;

        dom.emptyFilterState.classList.toggle('hidden', visible.length > 0);
        dom.itemsGrid.classList.toggle('hidden', visible.length === 0 || state.viewMode !== 'grid');
        dom.itemsTableWrap.classList.toggle('hidden', visible.length === 0 || state.viewMode !== 'list');

        if (state.viewMode === 'grid') {
            renderGridView(visible);
        } else {
            renderListView(visible);
        }
    }

    function renderGridView(visible) {
        dom.itemsGrid.innerHTML = '';
        const frag = document.createDocumentFragment();

        visible.forEach((item, idx) => {
            const card = document.createElement('div');
            card.className = `page-card${item.selected ? ' selected' : ''}`;
            card.dataset.itemId = item.id;

            const fmtClass = `fmt-${item.category || 'other'}`;
            const badgeText = item.ext.toUpperCase();
            const sourceClass = item.isInferred ? 'inferred' : 'serial';
            const dupBadge = (state.naming.deduplicate && item.occurrenceCount > 1)
                ? `<span class="dup-pill" title="등장 페이지: ${item.pages.join(', ')}쪽">×${item.occurrenceCount}회</span>`
                : '';

            card.innerHTML = `
                <div class="select-check" title="선택/해제">
                    <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
                        <path d="M2.5 6L5 8.5L9.5 3.5" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
                    </svg>
                </div>
                <span class="format-badge ${fmtClass}">${escapeHtml(badgeText)}</span>
                <div class="page-thumb-wrap" data-thumb-item-id="${item.id}">
                    <div class="thumb-placeholder">
                        <span class="thumb-placeholder-ext">${escapeHtml(badgeText)}</span>
                        <span>${isBrowserPreviewable(item) ? '로딩 중...' : '원본 포맷'}</span>
                    </div>
                </div>
                <div class="page-overlay">
                    <div class="page-overlay-actions">
                        <button type="button" class="btn-icon btn-preview-item" title="크게 보기 / 파일명 수정">
                            <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                                <circle cx="7" cy="7" r="4.5" stroke="white" stroke-width="1.4"/>
                                <path d="M10.5 10.5L14 14" stroke="white" stroke-width="1.5" stroke-linecap="round"/>
                            </svg>
                        </button>
                        <button type="button" class="btn-icon btn-dl-item" title="이 파일만 바로 저장">
                            <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                                <path d="M8 2.5V10.5M5 7.5L8 10.5L11 7.5M3 13.5H13" stroke="white" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
                            </svg>
                        </button>
                    </div>
                </div>
                <div class="card-body">
                    <div class="card-name-row">
                        <span class="card-filename" title="${escapeHtml(item.outputName)}">${escapeHtml(item.outputName)}</span>
                    </div>
                    <div class="card-badges-row">
                        <span class="inference-pill ${sourceClass}">${escapeHtml(item.activeSource)}</span>
                        ${dupBadge}
                    </div>
                    <div class="card-meta-row">
                        <span>${escapeHtml(formatLocationLabel(item))} · ${escapeHtml(formatResLabel(item))}</span>
                        <span>${escapeHtml(formatFileSize(item.size))}</span>
                    </div>
                </div>
            `;

            const thumbWrap = card.querySelector('.page-thumb-wrap');
            if (item.thumbDataUrl) {
                applyThumbToContainer(item, thumbWrap);
            } else if (isBrowserPreviewable(item)) {
                if (thumbObserver) thumbObserver.observe(thumbWrap);
                else enqueueThumbRender(item, thumbWrap);
            }

            card.addEventListener('click', (e) => {
                if (e.target.closest('.btn-preview-item')) {
                    e.stopPropagation();
                    openPreview(item.id);
                    return;
                }
                if (e.target.closest('.btn-dl-item')) {
                    e.stopPropagation();
                    saveSingleItem(item);
                    return;
                }
                handleCardSelectClick(item, idx, visible, e);
            });

            frag.appendChild(card);
        });

        dom.itemsGrid.appendChild(frag);
    }

    function renderListView(visible) {
        dom.itemsTableBody.innerHTML = '';
        const frag = document.createDocumentFragment();

        visible.forEach((item) => {
            const tr = document.createElement('tr');
            if (!item.selected) tr.classList.add('is-unchecked');

            const sourceClass = item.isInferred ? 'inferred' : 'serial';
            const dupText = (state.naming.deduplicate && item.occurrenceCount > 1)
                ? ` <span class="dup-pill">×${item.occurrenceCount}</span>` : '';

            tr.innerHTML = `
                <td><input type="checkbox" class="row-check" ${item.selected ? 'checked' : ''}></td>
                <td><div class="table-mini-thumb" data-thumb-item-id="${item.id}">${escapeHtml(item.ext.toUpperCase())}</div></td>
                <td><input type="text" class="table-name-input" value="${escapeHtml(item.outputName)}"></td>
                <td><span class="inference-pill ${sourceClass}">${escapeHtml(item.activeSource)}</span>${dupText}</td>
                <td>${escapeHtml(item.ext.toUpperCase())}</td>
                <td>${escapeHtml(formatLocationLabel(item))}</td>
                <td>${escapeHtml(formatResLabel(item))}</td>
                <td>${escapeHtml(formatFileSize(item.size))}</td>
                <td>
                    <div style="display:flex;gap:4px">
                        <button type="button" class="btn-icon btn-row-preview" title="미리보기" style="width:28px;height:28px">
                            <svg width="14" height="14" viewBox="0 0 16 16" fill="none"><circle cx="7" cy="7" r="4.5" stroke="currentColor" stroke-width="1.4"/><path d="M10.5 10.5L14 14" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>
                        </button>
                        <button type="button" class="btn-icon btn-row-dl" title="저장" style="width:28px;height:28px">
                            <svg width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M8 2.5V10.5M5 7.5L8 10.5L11 7.5M3 13.5H13" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
                        </button>
                    </div>
                </td>
            `;

            const miniThumb = tr.querySelector('.table-mini-thumb');
            if (item.thumbDataUrl) {
                applyThumbToContainer(item, miniThumb);
            } else if (isBrowserPreviewable(item)) {
                if (thumbObserver) thumbObserver.observe(miniThumb);
                else enqueueThumbRender(item, miniThumb);
            }

            tr.querySelector('.row-check').addEventListener('change', (e) => {
                item.selected = e.target.checked;
                tr.classList.toggle('is-unchecked', !item.selected);
                updateActionSummary();
            });

            const nameInput = tr.querySelector('.table-name-input');
            nameInput.addEventListener('change', () => {
                const v = window.PdfExtractor.sanitizeFilenamePart(nameInput.value);
                item.customName = v || null;
                recomputeOutputFilenames();
                nameInput.value = item.outputName;
                renderItems();
                updateActionSummary();
            });

            tr.querySelector('.btn-row-preview').addEventListener('click', () => openPreview(item.id));
            tr.querySelector('.btn-row-dl').addEventListener('click', () => saveSingleItem(item));

            frag.appendChild(tr);
        });

        dom.itemsTableBody.appendChild(frag);
    }

    function handleCardSelectClick(item, idx, visible, e) {
        if (e.shiftKey && state.lastClickedVisibleIndex >= 0 && state.lastClickedVisibleIndex < visible.length) {
            const start = Math.min(state.lastClickedVisibleIndex, idx);
            const end = Math.max(state.lastClickedVisibleIndex, idx);
            const targetState = !item.selected;
            for (let i = start; i <= end; i++) {
                visible[i].selected = targetState;
            }
        } else {
            item.selected = !item.selected;
            state.lastClickedVisibleIndex = idx;
        }
        renderItems();
        updateActionSummary();
    }

    function updateActionSummary() {
        const visible = getVisibleItems();
        const selectedVisible = visible.filter(it => it.selected);
        const totalBytes = selectedVisible.reduce((sum, it) => sum + (it.size || 0), 0);

        const inferredCount = visible.filter(it => it.isInferred).length;
        dom.headerStatsText.textContent = `추출 ${visible.length}개 (원본명 추정 ${inferredCount}개) · ${formatFileSize(visible.reduce((s, it) => s + it.size, 0))}`;

        dom.actionInfoText.textContent = `선택 ${selectedVisible.length} / 표시 ${visible.length}개 · 총 ${formatFileSize(totalBytes)}`;
        dom.downloadZipBtn.disabled = selectedVisible.length === 0;
        dom.saveDirBtn.disabled = selectedVisible.length === 0;

        const hasPdfTarget = state.sources.some(src => src.kind === 'pdf' && state.items.some(it => it.sourceId === src.id));
        const hasSelectedPdfItems = selectedVisible.some(it => {
            const src = state.sources.find(s => s.id === it.sourceId);
            return src && src.kind === 'pdf';
        });
        dom.downloadStrippedPdfBtn.disabled = !hasPdfTarget || (selectedVisible.length > 0 && !hasSelectedPdfItems && state.sources.every(s => s.kind !== 'pdf'));

        if (selectedVisible.length === 1 && !(state.includeStrippedPdf && hasSelectedPdfItems)) {
            dom.downloadZipLabel.textContent = '선택 파일 다운로드';
        } else {
            dom.downloadZipLabel.textContent = `ZIP 일괄 다운로드 (${selectedVisible.length}개)`;
        }
    }

    // ============================================
    // Download & Fast ZIP / Directory Save
    // ============================================
    function saveSingleItem(item) {
        saveAs(item.blob, item.outputName);
        showToast(`"${item.outputName}" 다운로드를 시작했습니다.`, 'success', 2200);
    }

    const ALREADY_COMPRESSED_EXTS = new Set(['jpg', 'jpeg', 'png', 'jp2', 'j2k', 'jpx', 'webp', 'gif', 'zip', 'gz', 'mp4', 'mp3']);

    function getTargetItemsForPdfSource(src, selectedVisible) {
        const selectedForSrc = selectedVisible.filter(it => it.sourceId === src.id);
        if (selectedForSrc.length > 0) return selectedForSrc;
        return state.items.filter(it => it.sourceId === src.id);
    }

    async function downloadStrippedPdfForSource(src) {
        if (!src || src.kind !== 'pdf' || !src.file) return;
        const selectedVisible = getVisibleItems().filter(it => it.selected);
        const targets = getTargetItemsForPdfSource(src, selectedVisible);
        if (targets.length === 0) {
            showToast(`"${src.name}"에서 제거할 이미지가 없습니다.`, 'warning');
            return;
        }

        const op = beginOperation(`${src.name} 이미지 제거 PDF 생성 중...`, 0);
        try {
            const res = await window.PdfExtractor.stripImagesFromPdf(src.file, targets, {
                throwIfCancelled: () => throwIfCancelled(op),
                onProgress: (msg, pct) => updateLoading(msg, pct),
            });
            throwIfCancelled(op);
            const outName = `${src.baseName}_이미지제거.pdf`;
            saveAs(res.blob, outName);
            const savedPct = res.originalSize > 0
                ? Math.max(0, Math.round((1 - res.strippedSize / res.originalSize) * 100))
                : 0;
            showToast(
                `${outName} 저장 완료! (${formatFileSize(res.originalSize)} → ${formatFileSize(res.strippedSize)}, ${savedPct}% 절감 · ${res.removedCount}개 제거)`,
                'success',
                4500
            );
        } catch (err) {
            if (isCancelledError(err)) {
                showToast('이미지 제거 PDF 생성이 중지되었습니다.', 'warning');
            } else {
                console.error(err);
                showToast('이미지 제거 PDF 생성 실패: ' + (err.message || err), 'error', 5000);
            }
        } finally {
            hideLoading();
        }
    }

    async function downloadAllStrippedPdfs() {
        const selectedVisible = getVisibleItems().filter(it => it.selected);
        let pdfSources = state.sources.filter(src => src.kind === 'pdf' && selectedVisible.some(it => it.sourceId === src.id));
        if (pdfSources.length === 0) {
            pdfSources = state.sources.filter(src => src.kind === 'pdf' && state.items.some(it => it.sourceId === src.id));
        }
        if (pdfSources.length === 0) {
            showToast('대상 PDF 파일이 없습니다.', 'warning');
            return;
        }
        if (pdfSources.length === 1) {
            await downloadStrippedPdfForSource(pdfSources[0]);
            return;
        }

        const op = beginOperation('이미지 제거 PDF 일괄 생성 중...', 0);
        try {
            const zip = new JSZip();
            let origTotal = 0;
            let stripTotal = 0;
            let removedTotal = 0;

            for (let i = 0; i < pdfSources.length; i++) {
                throwIfCancelled(op);
                const src = pdfSources[i];
                const targets = getTargetItemsForPdfSource(src, selectedVisible);
                const res = await window.PdfExtractor.stripImagesFromPdf(src.file, targets, {
                    throwIfCancelled: () => throwIfCancelled(op),
                    onProgress: (msg, pct) => updateLoading(msg, Math.round(((i + pct / 100) / pdfSources.length) * 85)),
                });
                origTotal += res.originalSize;
                stripTotal += res.strippedSize;
                removedTotal += res.removedCount;
                zip.file(`${src.baseName}_이미지제거.pdf`, res.blob, { compression: 'DEFLATE' });
            }

            const zipBlob = await zip.generateAsync(
                { type: 'blob', compression: 'DEFLATE' },
                (meta) => {
                    if (!op.cancelled) updateLoading(`ZIP 패키징 중... ${Math.round(meta.percent)}%`, 85 + Math.round(meta.percent * 0.15));
                }
            );
            throwIfCancelled(op);
            saveAs(zipBlob, `이미지제거_PDF모음_${pdfSources.length}개.zip`);
            const savedPct = origTotal > 0 ? Math.max(0, Math.round((1 - stripTotal / origTotal) * 100)) : 0;
            showToast(
                `${pdfSources.length}개 경량 PDF 저장 완료! (${formatFileSize(origTotal)} → ${formatFileSize(stripTotal)}, ${savedPct}% 절감 · ${removedTotal}개 제거)`,
                'success',
                4500
            );
        } catch (err) {
            if (isCancelledError(err)) {
                showToast('이미지 제거 PDF 생성이 중지되었습니다.', 'warning');
            } else {
                console.error(err);
                showToast('이미지 제거 PDF 생성 실패: ' + (err.message || err), 'error', 5000);
            }
        } finally {
            hideLoading();
        }
    }

    async function downloadSelectedAsZip() {
        const selected = getVisibleItems().filter(it => it.selected);
        if (selected.length === 0) return;

        const pdfSourcesToStrip = state.includeStrippedPdf
            ? state.sources.filter(src => src.kind === 'pdf' && selected.some(it => it.sourceId === src.id))
            : [];

        if (selected.length === 1 && pdfSourcesToStrip.length === 0) {
            saveSingleItem(selected[0]);
            return;
        }

        const tStart = performance.now();
        const op = beginOperation('ZIP 파일 구성 중...', 0);

        try {
            const zip = new JSZip();
            const useFolders = state.useSubfolders && state.sources.length > 1;

            for (let i = 0; i < selected.length; i++) {
                throwIfCancelled(op);
                const item = selected[i];
                const pathInZip = useFolders ? `${item.sourceBaseName}/${item.outputName}` : item.outputName;
                const compression = ALREADY_COMPRESSED_EXTS.has(item.ext.toLowerCase()) ? 'STORE' : 'DEFLATE';

                zip.file(pathInZip, item.blob, { compression });
                if (i % 10 === 0) {
                    updateLoading(`ZIP에 파일 담는 중 (${i + 1}/${selected.length})...`, Math.round(((i + 1) / selected.length) * 30));
                    await new Promise(r => setTimeout(r, 0));
                }
            }

            if (pdfSourcesToStrip.length > 0) {
                for (let i = 0; i < pdfSourcesToStrip.length; i++) {
                    throwIfCancelled(op);
                    const src = pdfSourcesToStrip[i];
                    const targets = selected.filter(it => it.sourceId === src.id);
                    const res = await window.PdfExtractor.stripImagesFromPdf(src.file, targets, {
                        throwIfCancelled: () => throwIfCancelled(op),
                        onProgress: (msg, pct) => updateLoading(msg, 30 + Math.round(((i + pct / 100) / pdfSourcesToStrip.length) * 20)),
                    });
                    const pdfPath = useFolders ? `${src.baseName}/${src.baseName}_이미지제거.pdf` : `${src.baseName}_이미지제거.pdf`;
                    zip.file(pdfPath, res.blob, { compression: 'DEFLATE' });
                }
            }

            const zipBlob = await zip.generateAsync(
                { type: 'blob', compression: 'STORE' },
                (meta) => {
                    if (op.cancelled) return;
                    updateLoading(`ZIP 패키지 생성 중... ${Math.round(meta.percent)}%`, 50 + Math.round(meta.percent * 0.50));
                }
            );
            throwIfCancelled(op);

            const zipName = state.sources.length === 1
                ? `${state.sources[0].baseName}_extracted_images.zip`
                : `PDF_Extracted_Images_${selected.length}files.zip`;

            saveAs(zipBlob, zipName);
            const elapsed = ((performance.now() - tStart) / 1000).toFixed(2);
            const extraMsg = pdfSourcesToStrip.length > 0 ? ` + 이미지 제거 PDF ${pdfSourcesToStrip.length}개` : '';
            showToast(`${selected.length}개 파일${extraMsg}를 ${elapsed}초 만에 ZIP으로 저장했습니다!`, 'success');
        } catch (err) {
            if (isCancelledError(err)) {
                showToast('ZIP 생성이 중지되었습니다.', 'warning');
            } else {
                console.error(err);
                showToast('ZIP 생성 실패: ' + (err.message || err), 'error');
            }
        } finally {
            hideLoading();
        }
    }

    async function saveSelectedToDirectory() {
        const selected = getVisibleItems().filter(it => it.selected);
        if (selected.length === 0 || typeof window.showDirectoryPicker !== 'function') return;

        let dirHandle;
        try {
            dirHandle = await window.showDirectoryPicker({ mode: 'readwrite' });
        } catch (_) {
            return; // User cancelled picker
        }

        const tStart = performance.now();
        const op = beginOperation('폴더에 직접 저장 중...', 0);
        const subDirCache = new Map();

        try {
            const useFolders = state.useSubfolders && state.sources.length > 1;
            const resolveDir = async (baseName) => {
                if (!useFolders) return dirHandle;
                if (!subDirCache.has(baseName)) {
                    subDirCache.set(baseName, await dirHandle.getDirectoryHandle(baseName, { create: true }));
                }
                return subDirCache.get(baseName);
            };

            for (let i = 0; i < selected.length; i++) {
                throwIfCancelled(op);
                const item = selected[i];
                updateLoading(`저장 중 (${i + 1}/${selected.length}): ${item.outputName}`, Math.round(((i + 1) / selected.length) * 85));
                const targetDir = await resolveDir(item.sourceBaseName);
                const fh = await targetDir.getFileHandle(item.outputName, { create: true });
                const writable = await fh.createWritable();
                await writable.write(item.blob);
                await writable.close();
            }

            if (state.includeStrippedPdf) {
                const pdfSourcesToStrip = state.sources.filter(src => src.kind === 'pdf' && selected.some(it => it.sourceId === src.id));
                for (let i = 0; i < pdfSourcesToStrip.length; i++) {
                    throwIfCancelled(op);
                    const src = pdfSourcesToStrip[i];
                    const targets = selected.filter(it => it.sourceId === src.id);
                    const res = await window.PdfExtractor.stripImagesFromPdf(src.file, targets, {
                        throwIfCancelled: () => throwIfCancelled(op),
                        onProgress: (msg, pct) => updateLoading(msg, 85 + Math.round(((i + pct / 100) / pdfSourcesToStrip.length) * 15)),
                    });
                    const targetDir = await resolveDir(src.baseName);
                    const fh = await targetDir.getFileHandle(`${src.baseName}_이미지제거.pdf`, { create: true });
                    const writable = await fh.createWritable();
                    await writable.write(res.blob);
                    await writable.close();
                }
            }

            const elapsed = ((performance.now() - tStart) / 1000).toFixed(2);
            showToast(`${selected.length}개 파일을 ${elapsed}초 만에 폴더에 저장했습니다!`, 'success');
        } catch (err) {
            if (isCancelledError(err)) {
                showToast('폴더 저장이 중지되었습니다.', 'warning');
            } else {
                console.error(err);
                showToast('폴더 저장 실패: ' + (err.message || err), 'error');
            }
        } finally {
            hideLoading();
        }
    }

    // ============================================
    // Full-Size Preview Modal
    // ============================================
    function revokePreviewUrl() {
        if (state.preview.objectUrl) {
            URL.revokeObjectURL(state.preview.objectUrl);
            state.preview.objectUrl = null;
        }
    }

    function openPreview(itemId) {
        const visible = getVisibleItems();
        const idx = visible.findIndex(it => it.id === itemId);
        if (idx < 0) return;

        state.preview.visibleIds = visible.map(it => it.id);
        state.preview.currentIndex = idx;
        state.preview.zoomMode = 'fit';
        state.preview.zoomScale = 1;
        dom.previewZoomSelect.value = 'fit';
        dom.previewModal.classList.remove('hidden');
        renderPreviewItem();
    }

    function closePreview() {
        dom.previewModal.classList.add('hidden');
        revokePreviewUrl();
        dom.previewImg.removeAttribute('src');
    }

    function getCurrentPreviewItem() {
        const id = state.preview.visibleIds[state.preview.currentIndex];
        return state.items.find(it => it.id === id) || null;
    }

    function applyPreviewZoom() {
        const img = dom.previewImg;
        if (img.classList.contains('hidden')) return;

        const wrap = dom.previewWrap;
        const mode = state.preview.zoomMode;
        if (mode === 'fit') {
            img.style.maxWidth = '100%';
            img.style.maxHeight = '100%';
            img.style.width = 'auto';
            img.style.height = 'auto';
        } else if (mode === 'width') {
            img.style.maxWidth = 'none';
            img.style.maxHeight = 'none';
            img.style.width = Math.max(200, wrap.clientWidth - 28) + 'px';
            img.style.height = 'auto';
        } else {
            const natW = img.naturalWidth || 600;
            img.style.maxWidth = 'none';
            img.style.maxHeight = 'none';
            img.style.width = Math.round(natW * state.preview.zoomScale) + 'px';
            img.style.height = 'auto';
        }
    }

    function renderPreviewItem() {
        const item = getCurrentPreviewItem();
        if (!item) return;

        revokePreviewUrl();
        const total = state.preview.visibleIds.length;
        dom.previewIndexInfo.textContent = `${state.preview.currentIndex + 1} / ${total}`;
        dom.previewNameInput.value = item.outputName;
        dom.previewSourceBadge.textContent = item.activeSource;
        dom.previewSourceBadge.className = `inference-pill ${item.isInferred ? 'inferred' : 'serial'}`;
        dom.previewTechMeta.textContent =
            `${formatLocationLabel(item)} · ${formatResLabel(item)} · ${item.colorSpace} · ${item.filterLabel} · ${formatFileSize(item.size)}`;

        dom.previewPrev.style.visibility = state.preview.currentIndex > 0 ? 'visible' : 'hidden';
        dom.previewNext.style.visibility = state.preview.currentIndex < total - 1 ? 'visible' : 'hidden';

        if (isBrowserPreviewable(item)) {
            const url = URL.createObjectURL(item.blob);
            state.preview.objectUrl = url;
            dom.previewFallbackCard.classList.add('hidden');
            dom.previewImg.classList.remove('hidden');
            dom.previewImg.onload = () => applyPreviewZoom();
            dom.previewImg.src = url;
        } else {
            dom.previewImg.classList.add('hidden');
            dom.previewFallbackCard.classList.remove('hidden');
            dom.previewFallbackExt.textContent = item.ext.toUpperCase();
            dom.previewFallbackMsg.textContent =
                `${item.ext.toUpperCase()} 포맷(${item.filterLabel})은 브라우저 기본 뷰어에서 직접 렌더링되지 않지만, 원본 파일 손실 없이 그대로 다운로드됩니다.`;
        }
    }

    // ============================================
    // Event Listeners
    // ============================================
    function setupDropZone() {
        dom.selectFileBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            dom.fileInput.click();
        });
        dom.dropZone.addEventListener('click', () => dom.fileInput.click());
        dom.fileInput.addEventListener('change', (e) => {
            if (e.target.files.length > 0) handleFiles(e.target.files);
            e.target.value = '';
        });

        ['dragenter', 'dragover'].forEach(evt => {
            dom.dropZone.addEventListener(evt, (e) => {
                e.preventDefault();
                dom.dropZone.classList.add('drag-over');
            });
        });
        ['dragleave', 'drop'].forEach(evt => {
            dom.dropZone.addEventListener(evt, (e) => {
                e.preventDefault();
                dom.dropZone.classList.remove('drag-over');
            });
        });
        dom.dropZone.addEventListener('drop', (e) => {
            if (e.dataTransfer?.files?.length) handleFiles(e.dataTransfer.files);
        });

        // Section-scoped drag & drop when files are already loaded
        let dragCounter = 0;
        const isSectionActive = () => !!dom.sectionRoot?.classList.contains('active');
        window.addEventListener('dragenter', (e) => {
            if (!isSectionActive()) return;
            if (e.dataTransfer?.types?.includes('Files')) {
                dragCounter++;
                if (state.sources.length > 0) dom.sectionRoot.classList.add('section-drag-active');
            }
        });
        window.addEventListener('dragover', (e) => {
            if (!isSectionActive()) return;
            e.preventDefault();
        });
        window.addEventListener('dragleave', () => {
            if (!isSectionActive()) {
                dragCounter = 0;
                dom.sectionRoot?.classList.remove('section-drag-active');
                return;
            }
            dragCounter = Math.max(0, dragCounter - 1);
            if (dragCounter === 0) dom.sectionRoot.classList.remove('section-drag-active');
        });
        window.addEventListener('drop', (e) => {
            if (!isSectionActive()) return;
            e.preventDefault();
            dragCounter = 0;
            dom.sectionRoot.classList.remove('section-drag-active');
            if (e.target.closest('#ieDropZone')) return;
            if (e.dataTransfer?.files?.length) handleFiles(e.dataTransfer.files);
        });
    }

    function init() {
        // Show "폴더에 바로 저장" only when File System Access API is available in a secure context
        if (typeof window.showDirectoryPicker === 'function' && window.isSecureContext) {
            dom.saveDirBtn.classList.remove('hidden');
        }

        setupDropZone();

        dom.addMoreBtn.addEventListener('click', () => dom.fileInput.click());
        dom.clearAllBtn.addEventListener('click', clearAll);

        // Type filter chips
        dom.typeFilterChips.addEventListener('click', (e) => {
            const btn = e.target.closest('.chip-btn');
            if (!btn) return;
            state.typeFilter = btn.dataset.type;
            $$('#ieTypeFilterChips .chip-btn').forEach(b => b.classList.toggle('active', b === btn));
            renderItems();
            updateActionSummary();
        });

        dom.minSizeFilter.addEventListener('change', () => {
            state.minSizeFilter = dom.minSizeFilter.value;
            renderItems();
            updateActionSummary();
        });

        // Naming & Deduplication controls
        const onNamingChange = () => {
            state.naming.inferNames = dom.optInferNames.checked;
            state.naming.useBookmarks = dom.optUseBookmarks.checked;
            state.naming.deduplicate = dom.optDeduplicate.checked;
            state.naming.serialFormat = dom.serialFormatSelect.value;
            dom.optUseBookmarks.disabled = !state.naming.inferNames;
            recomputeOutputFilenames();
            updateTypeCounts();
            renderItems();
            updateActionSummary();
        };

        dom.optInferNames.addEventListener('change', onNamingChange);
        dom.optUseBookmarks.addEventListener('change', onNamingChange);
        dom.optDeduplicate.addEventListener('change', onNamingChange);
        dom.serialFormatSelect.addEventListener('change', onNamingChange);

        dom.sortSelect.addEventListener('change', () => {
            state.sortMode = dom.sortSelect.value;
            renderItems();
        });

        dom.viewToggle.addEventListener('click', (e) => {
            const btn = e.target.closest('.format-btn');
            if (!btn) return;
            state.viewMode = btn.dataset.view;
            $$('#ieViewToggle .format-btn').forEach(b => b.classList.toggle('active', b === btn));
            renderItems();
        });

        const toggleAllVisible = () => {
            const visible = getVisibleItems();
            const allSel = visible.length > 0 && visible.every(it => it.selected);
            visible.forEach(it => { it.selected = !allSel; });
            renderItems();
            updateActionSummary();
        };
        dom.toggleSelectAllBtn.addEventListener('click', toggleAllVisible);
        dom.tableSelectAllCheck.addEventListener('change', (e) => {
            const visible = getVisibleItems();
            visible.forEach(it => { it.selected = e.target.checked; });
            renderItems();
            updateActionSummary();
        });

        dom.optSubfolders.addEventListener('change', () => {
            state.useSubfolders = dom.optSubfolders.checked;
            recomputeOutputFilenames();
            renderItems();
        });

        dom.optIncludeStrippedPdf.addEventListener('change', () => {
            state.includeStrippedPdf = dom.optIncludeStrippedPdf.checked;
            updateActionSummary();
        });

        dom.downloadStrippedPdfBtn.addEventListener('click', downloadAllStrippedPdfs);
        dom.downloadZipBtn.addEventListener('click', downloadSelectedAsZip);
        dom.saveDirBtn.addEventListener('click', saveSelectedToDirectory);

        // Preview Modal events
        dom.previewClose.addEventListener('click', closePreview);
        dom.previewModal.addEventListener('click', (e) => {
            if (e.target === dom.previewModal) closePreview();
        });
        dom.previewPrev.addEventListener('click', () => {
            if (state.preview.currentIndex > 0) {
                state.preview.currentIndex--;
                renderPreviewItem();
            }
        });
        dom.previewNext.addEventListener('click', () => {
            if (state.preview.currentIndex < state.preview.visibleIds.length - 1) {
                state.preview.currentIndex++;
                renderPreviewItem();
            }
        });
        dom.previewNameInput.addEventListener('change', () => {
            const item = getCurrentPreviewItem();
            if (!item) return;
            const v = window.PdfExtractor.sanitizeFilenamePart(dom.previewNameInput.value);
            item.customName = v || null;
            recomputeOutputFilenames();
            dom.previewNameInput.value = item.outputName;
            dom.previewSourceBadge.textContent = item.activeSource;
            dom.previewSourceBadge.className = `inference-pill ${item.isInferred ? 'inferred' : 'serial'}`;
            renderItems();
        });
        dom.previewZoomSelect.addEventListener('change', () => {
            const val = dom.previewZoomSelect.value;
            if (val === 'fit' || val === 'width') {
                state.preview.zoomMode = val;
            } else {
                state.preview.zoomMode = 'custom';
                state.preview.zoomScale = parseFloat(val) || 1;
            }
            applyPreviewZoom();
        });
        dom.previewZoomIn.addEventListener('click', () => {
            const levels = [0.5, 1, 1.5, 2, 3];
            const cur = state.preview.zoomMode === 'custom' ? state.preview.zoomScale : 1;
            const next = levels.find(l => l > cur + 0.05) || 3;
            state.preview.zoomMode = 'custom';
            state.preview.zoomScale = next;
            dom.previewZoomSelect.value = String(next);
            applyPreviewZoom();
        });
        dom.previewZoomOut.addEventListener('click', () => {
            const levels = [0.5, 1, 1.5, 2, 3];
            const cur = state.preview.zoomMode === 'custom' ? state.preview.zoomScale : 1;
            const prev = [...levels].reverse().find(l => l < cur - 0.05) || 0.5;
            state.preview.zoomMode = 'custom';
            state.preview.zoomScale = prev;
            dom.previewZoomSelect.value = String(prev);
            applyPreviewZoom();
        });
        dom.previewSingleDownloadBtn.addEventListener('click', () => {
            const item = getCurrentPreviewItem();
            if (item) saveSingleItem(item);
        });

        window.addEventListener('keydown', (e) => {
            if (dom.previewModal.classList.contains('hidden')) return;
            if (document.activeElement === dom.previewNameInput) return;
            if (e.key === 'Escape') closePreview();
            else if (e.key === 'ArrowLeft') dom.previewPrev.click();
            else if (e.key === 'ArrowRight') dom.previewNext.click();
        });
    }

    init();
})();
