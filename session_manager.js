/* ============================================
   PDF Toolkit - Hybrid Session Persistence
   100% Offline: IndexedDB Auto-Save + .pdftk (JSZip)
   ============================================ */
(function initSessionManager() {
    'use strict';

    const DB_NAME = 'PDFToolkitSessionDB';
    const DB_VERSION = 1;
    const STORE_NAME = 'tab_sessions';
    const SUPPORTED_TABS = ['merge', 'split', 'redact'];
    const TAB_LABELS = {
        merge: 'PDF 병합',
        split: 'PDF 분할',
        redact: '개인정보 가리기',
    };
    const AUTOSAVE_DEBOUNCE_MS = 1500;

    const ui = {
        statusEl: document.getElementById('sessionSaveStatus'),
        saveNowBtn: document.getElementById('sessionSaveNowBtn'),
        exportBtn: document.getElementById('sessionExportBtn'),
        importBtn: document.getElementById('sessionImportBtn'),
        clearAllBtn: document.getElementById('sessionClearAllBtn'),
        importInput: document.getElementById('sessionImportInput'),
        recoveryBanner: document.getElementById('sessionRecoveryBanner'),
        recoverySummary: document.getElementById('sessionRecoverySummary'),
        restoreBtn: document.getElementById('sessionRestoreBtn'),
        discardBtn: document.getElementById('sessionDiscardBtn'),
    };

    const debounceTimers = new Map();
    let dbPromise = null;
    let cachedSavedTabs = new Set();

    function getBridge() {
        return window.__pdfToolkitBridge || null;
    }

    function setStatus(text, stateClass = '') {
        if (!ui.statusEl) return;
        ui.statusEl.textContent = text;
        ui.statusEl.classList.remove('saving', 'saved', 'error');
        if (stateClass) ui.statusEl.classList.add(stateClass);
    }

    function formatClockTime(ts) {
        try {
            const d = new Date(ts || Date.now());
            const hh = String(d.getHours()).padStart(2, '0');
            const mm = String(d.getMinutes()).padStart(2, '0');
            return `${hh}:${mm}`;
        } catch (_) {
            return '';
        }
    }

    function formatFileStamp() {
        const d = new Date();
        const pad = n => String(n).padStart(2, '0');
        return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
    }

    // ---- IndexedDB Helpers ----
    function openDB() {
        if (dbPromise) return dbPromise;
        if (!window.indexedDB) {
            return Promise.reject(new Error('IndexedDB를 지원하지 않는 환경입니다.'));
        }
        dbPromise = new Promise((resolve, reject) => {
            const req = window.indexedDB.open(DB_NAME, DB_VERSION);
            req.onupgradeneeded = (e) => {
                const db = e.target.result;
                if (!db.objectStoreNames.contains(STORE_NAME)) {
                    db.createObjectStore(STORE_NAME, { keyPath: 'tab' });
                }
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => {
                dbPromise = null;
                reject(req.error || new Error('IndexedDB 열기 실패'));
            };
        });
        return dbPromise;
    }

    async function idbPutRecord(record) {
        const db = await openDB();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(STORE_NAME, 'readwrite');
            const store = tx.objectStore(STORE_NAME);
            store.put(record);
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error || new Error('IndexedDB 저장 실패'));
            tx.onabort = () => reject(tx.error || new Error('IndexedDB 트랜잭션 중단'));
        });
    }

    async function idbDeleteRecord(tab) {
        const db = await openDB();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(STORE_NAME, 'readwrite');
            const store = tx.objectStore(STORE_NAME);
            store.delete(tab);
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error || new Error('IndexedDB 삭제 실패'));
        });
    }

    async function idbClearAll() {
        const db = await openDB();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(STORE_NAME, 'readwrite');
            const store = tx.objectStore(STORE_NAME);
            store.clear();
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error || new Error('IndexedDB 전체 삭제 실패'));
        });
    }

    async function idbGetAllRecords() {
        const db = await openDB();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(STORE_NAME, 'readonly');
            const store = tx.objectStore(STORE_NAME);
            const req = store.getAll();
            req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
            req.onerror = () => reject(req.error || new Error('IndexedDB 조회 실패'));
        });
    }

    // ---- Serialization & Save ----
    function buildRecordForTab(tab) {
        const bridge = getBridge();
        const mod = bridge?.[tab];
        if (!mod || !mod.hasData()) return null;
        const payload = mod.serialize();
        if (!payload || !payload.meta) return null;
        return {
            tab,
            updatedAt: Date.now(),
            meta: payload.meta,
            binaryEntries: (payload.binaryFiles || []).map(bf => ({
                key: bf.key,
                buffer: bf.arrayBuffer,
            })),
        };
    }

    async function saveTabNow(tab, { quiet = true } = {}) {
        if (!SUPPORTED_TABS.includes(tab)) return false;
        const timer = debounceTimers.get(tab);
        if (timer) {
            clearTimeout(timer);
            debounceTimers.delete(tab);
        }

        const record = buildRecordForTab(tab);
        if (!record) {
            await clearTabSession(tab, true);
            return false;
        }

        try {
            await idbPutRecord(record);
            cachedSavedTabs.add(tab);
            setStatus(`자동저장됨 (${formatClockTime(record.updatedAt)})`, 'saved');
            if (!quiet) {
                getBridge()?.showToast(`${TAB_LABELS[tab]} 작업이 브라우저에 임시저장되었습니다.`, 'success');
            }
            return true;
        } catch (err) {
            console.warn('[SessionManager] IDB save error:', err);
            const isQuota = err && (err.name === 'QuotaExceededError' || String(err).includes('Quota'));
            setStatus(isQuota ? '저장 공간 부족 (.pdftk 권장)' : '자동저장 오류', 'error');
            if (!quiet || isQuota) {
                getBridge()?.showToast(
                    isQuota
                        ? '브라우저 저장 공간이 부족합니다. 상단 "작업 파일 저장"(.pdftk)을 이용해주세요.'
                        : '임시저장 중 오류가 발생했습니다.',
                    'warning',
                    5000
                );
            }
            return false;
        }
    }

    function scheduleAutoSave(tab) {
        if (!SUPPORTED_TABS.includes(tab)) return;
        const bridge = getBridge();
        if (!bridge?.[tab]?.hasData()) return;

        const existing = debounceTimers.get(tab);
        if (existing) clearTimeout(existing);

        setStatus('변경사항 저장 중...', 'saving');
        const timer = setTimeout(() => {
            debounceTimers.delete(tab);
            saveTabNow(tab, { quiet: true });
        }, AUTOSAVE_DEBOUNCE_MS);
        debounceTimers.set(tab, timer);
    }

    async function saveAllNow({ quiet = false } = {}) {
        let savedCount = 0;
        for (const tab of SUPPORTED_TABS) {
            const bridge = getBridge();
            if (bridge?.[tab]?.hasData()) {
                const ok = await saveTabNow(tab, { quiet: true });
                if (ok) savedCount++;
            } else {
                await clearTabSession(tab, true);
            }
        }
        if (savedCount === 0) {
            setStatus('자동저장 대기', '');
            if (!quiet) {
                getBridge()?.showToast('임시저장할 작업 내역이 없습니다.', 'info');
            }
        } else if (!quiet) {
            getBridge()?.showToast(`${savedCount}개 탭의 작업을 브라우저에 임시저장했습니다.`, 'success');
        }
        return savedCount;
    }

    async function clearTabSession(tab, silent = true) {
        const timer = debounceTimers.get(tab);
        if (timer) {
            clearTimeout(timer);
            debounceTimers.delete(tab);
        }
        cachedSavedTabs.delete(tab);
        try {
            await idbDeleteRecord(tab);
        } catch (err) {
            console.warn('[SessionManager] IDB delete error:', err);
        }
        if (cachedSavedTabs.size === 0 && !hasAnyActiveWork()) {
            setStatus('자동저장 대기', '');
        }
        if (!silent) {
            getBridge()?.showToast(`${TAB_LABELS[tab] || tab} 임시저장이 삭제되었습니다.`, 'info');
        }
    }

    async function clearAllSessions({ silent = false } = {}) {
        for (const timer of debounceTimers.values()) {
            clearTimeout(timer);
        }
        debounceTimers.clear();
        cachedSavedTabs.clear();
        try {
            await idbClearAll();
        } catch (err) {
            console.warn('[SessionManager] IDB clearAll error:', err);
        }
        ui.recoveryBanner?.classList.add('hidden');
        setStatus('임시저장 삭제됨', '');
        if (!silent) {
            getBridge()?.showToast('브라우저 임시저장 데이터를 모두 삭제했습니다.', 'info');
        }
    }

    function hasAnyActiveWork() {
        const bridge = getBridge();
        if (!bridge) return false;
        return SUPPORTED_TABS.some(tab => bridge[tab]?.hasData());
    }

    function flushPendingSaves() {
        for (const [tab, timer] of debounceTimers.entries()) {
            clearTimeout(timer);
            debounceTimers.delete(tab);
            void saveTabNow(tab, { quiet: true });
        }
    }

    // ---- Recovery Summary & Restore ----
    function describeRecord(rec) {
        const label = TAB_LABELS[rec.tab] || rec.tab;
        const m = rec.meta || {};
        if (rec.tab === 'merge') {
            const fc = Array.isArray(m.files) ? m.files.length : 0;
            const pc = Array.isArray(m.pages) ? m.pages.length : 0;
            return `${label} (${fc}파일·${pc}페이지)`;
        }
        if (rec.tab === 'split') {
            const name = m.file?.name || '파일';
            const sel = Array.isArray(m.pages) ? m.pages.filter(p => p.selected !== false).length : 0;
            return `${label} (${name}·${sel}선택)`;
        }
        if (rec.tab === 'redact') {
            const name = m.file?.name || '파일';
            const mc = Array.isArray(m.masks) ? m.masks.length : 0;
            return `${label} (${name}·마스크 ${mc}건)`;
        }
        return label;
    }

    async function restoreFromRecords(records) {
        const bridge = getBridge();
        if (!bridge || !Array.isArray(records) || records.length === 0) return 0;

        bridge.setRestoring(true);
        bridge.showLoading('저장된 작업을 복구하는 중...');
        let restoredCount = 0;
        let latestTab = null;
        let latestTs = 0;

        try {
            const byTab = new Map(records.map(r => [r.tab, r]));
            for (const tab of SUPPORTED_TABS) {
                const rec = byTab.get(tab);
                const mod = bridge[tab];
                if (!rec || !mod) continue;

                bridge.updateLoading(`${TAB_LABELS[tab]} 복구 중...`, 20);
                const binaryMap = new Map();
                for (const entry of (rec.binaryEntries || [])) {
                    if (entry && entry.key && entry.buffer) {
                        binaryMap.set(entry.key, entry.buffer);
                    }
                }
                const ok = await mod.restore(rec.meta, binaryMap, (cur, tot) => {
                    const pct = tot > 0 ? Math.round((cur / tot) * 100) : 100;
                    bridge.updateLoading(`${TAB_LABELS[tab]} 복구 중... (${cur}/${tot})`, pct);
                });
                if (ok) {
                    restoredCount++;
                    if ((rec.updatedAt || 0) >= latestTs) {
                        latestTs = rec.updatedAt || 0;
                        latestTab = tab;
                    }
                }
            }

            if (latestTab) {
                bridge.switchTab(latestTab);
            }
            ui.recoveryBanner?.classList.add('hidden');
            if (restoredCount > 0) {
                setStatus(`복구 완료 (${formatClockTime(Date.now())})`, 'saved');
                bridge.showToast(`${restoredCount}개 탭의 작업을 이어서 진행할 수 있도록 복구했습니다.`, 'success', 4000);
            } else {
                bridge.showToast('복구할 수 있는 유효한 데이터가 없습니다.', 'warning');
            }
        } catch (err) {
            console.error('[SessionManager] restoreFromRecords error:', err);
            bridge.showToast('작업 복구 중 오류가 발생했습니다: ' + (err.message || err), 'error', 5000);
        } finally {
            bridge.hideLoading();
            bridge.setRestoring(false);
        }
        return restoredCount;
    }

    async function checkStartupRecovery() {
        try {
            const records = await idbGetAllRecords();
            if (!records.length) {
                ui.recoveryBanner?.classList.add('hidden');
                return;
            }
            records.forEach(r => cachedSavedTabs.add(r.tab));
            const maxTs = records.reduce((acc, r) => Math.max(acc, r.updatedAt || 0), 0);
            const parts = records.map(describeRecord);
            if (ui.recoverySummary) {
                ui.recoverySummary.textContent = `${parts.join(' · ')} (${formatClockTime(maxTs)} 임시저장)`;
            }
            ui.recoveryBanner?.classList.remove('hidden');
            setStatus(`임시저장 있음 (${formatClockTime(maxTs)})`, 'saved');
        } catch (err) {
            console.warn('[SessionManager] startup check failed:', err);
        }
    }

    // ---- .pdftk Portable Project Export / Import ----
    async function exportPdftk({ download = true } = {}) {
        const bridge = getBridge();
        if (!bridge) return null;
        if (!hasAnyActiveWork()) {
            bridge.showToast('내보낼 작업 내용이 없습니다. 파일을 먼저 불러와 작업해주세요.', 'warning');
            return null;
        }
        if (typeof JSZip === 'undefined') {
            bridge.showToast('JSZip 라이브러리를 찾을 수 없습니다.', 'error');
            return null;
        }

        bridge.showLoading('작업 파일(.pdftk) 패키징 중...');
        try {
            const zip = new JSZip();
            const manifest = {
                format: 'pdftk-session',
                version: 1,
                createdAt: new Date().toISOString(),
                activeTab: bridge.getCurrentTab(),
                tabs: {},
            };

            let fileCount = 0;
            for (const tab of SUPPORTED_TABS) {
                const payload = bridge[tab]?.hasData() ? bridge[tab].serialize() : null;
                if (!payload || !payload.meta) continue;
                manifest.tabs[tab] = payload.meta;
                for (const bf of (payload.binaryFiles || [])) {
                    zip.file(`files/${bf.key}.bin`, bf.arrayBuffer, { compression: 'STORE' });
                    fileCount++;
                }
            }

            zip.file('manifest.json', JSON.stringify(manifest), {
                compression: 'DEFLATE',
                compressionOptions: { level: 6 },
            });

            bridge.updateLoading('작업 파일(.pdftk) 생성 중...', 80);
            const blob = await zip.generateAsync({ type: 'blob' });
            const filename = `pdf_toolkit_work_${formatFileStamp()}.pdftk`;
            if (download && typeof saveAs === 'function') {
                saveAs(blob, filename);
            }

            // Sync IDB state silently as well
            await saveAllNow({ quiet: true });
            bridge.showToast(`작업 파일(${filename}, 첨부 ${fileCount}개)을 저장했습니다.`, 'success', 4500);
            return { blob, filename, manifest };
        } catch (err) {
            console.error('[SessionManager] exportPdftk error:', err);
            bridge.showToast('작업 파일 저장 실패: ' + (err.message || err), 'error');
            return null;
        } finally {
            bridge.hideLoading();
        }
    }

    async function importPdftkFile(file, { skipConfirm = false } = {}) {
        const bridge = getBridge();
        if (!bridge || !file) return false;
        if (typeof JSZip === 'undefined') {
            bridge.showToast('JSZip 라이브러리를 찾을 수 없습니다.', 'error');
            return false;
        }

        if (!skipConfirm && hasAnyActiveWork()) {
            const ok = confirm('현재 작업 중인 내용을 덮어쓰고 선택한 작업 파일(.pdftk)을 불러오시겠습니까?');
            if (!ok) return false;
        }

        bridge.setRestoring(true);
        bridge.showLoading('작업 파일(.pdftk) 읽는 중...');
        try {
            const zip = await JSZip.loadAsync(file);
            const manifestFile = zip.file('manifest.json');
            if (!manifestFile) {
                throw new Error('올바른 .pdftk 작업 파일이 아닙니다 (manifest.json 누락).');
            }
            const manifest = JSON.parse(await manifestFile.async('string'));
            if (!manifest || manifest.version !== 1 || !manifest.tabs) {
                throw new Error('지원하지 않는 작업 파일 형식 또는 버전입니다.');
            }

            // Clear tabs that aren't in the imported project
            for (const tab of SUPPORTED_TABS) {
                if (!manifest.tabs[tab]) {
                    bridge[tab]?.clear();
                    await idbDeleteRecord(tab).catch(() => {});
                    cachedSavedTabs.delete(tab);
                }
            }

            let restoredCount = 0;
            for (const tab of SUPPORTED_TABS) {
                const tabMeta = manifest.tabs[tab];
                if (!tabMeta || !bridge[tab]) continue;

                bridge.updateLoading(`${TAB_LABELS[tab]} 파일 복구 중...`, 20);
                const keys = [];
                if (tab === 'merge' && Array.isArray(tabMeta.files)) {
                    tabMeta.files.forEach(f => f?.key && keys.push(f.key));
                } else if (tabMeta.file?.key) {
                    keys.push(tabMeta.file.key);
                }

                const binaryMap = new Map();
                for (const key of keys) {
                    const entry = zip.file(`files/${key}.bin`);
                    if (entry) {
                        const buf = await entry.async('arraybuffer');
                        binaryMap.set(key, buf);
                    }
                }

                const ok = await bridge[tab].restore(tabMeta, binaryMap, (cur, tot) => {
                    const pct = tot > 0 ? Math.round((cur / tot) * 100) : 100;
                    bridge.updateLoading(`${TAB_LABELS[tab]} 복구 중... (${cur}/${tot})`, pct);
                });
                if (ok) restoredCount++;
            }

            if (manifest.activeTab && manifest.tabs[manifest.activeTab]) {
                bridge.switchTab(manifest.activeTab);
            } else {
                const firstTab = SUPPORTED_TABS.find(t => manifest.tabs[t]);
                if (firstTab) bridge.switchTab(firstTab);
            }

            ui.recoveryBanner?.classList.add('hidden');
            if (restoredCount > 0) {
                // Temporarily release restoring lock only after restoring finishes to sync IDB
                bridge.setRestoring(false);
                await saveAllNow({ quiet: true });
                setStatus(`불러오기 완료 (${formatClockTime(Date.now())})`, 'saved');
                bridge.showToast(`작업 파일에서 ${restoredCount}개 탭의 작업을 복구했습니다.`, 'success', 4500);
            } else {
                bridge.showToast('작업 파일에 복구 가능한 데이터가 없습니다.', 'warning');
            }
            return restoredCount > 0;
        } catch (err) {
            console.error('[SessionManager] importPdftkFile error:', err);
            bridge.showToast('작업 파일 불러오기 실패: ' + (err.message || err), 'error', 6000);
            return false;
        } finally {
            bridge.hideLoading();
            bridge.setRestoring(false);
        }
    }

    // ---- UI Bindings ----
    ui.saveNowBtn?.addEventListener('click', () => {
        saveAllNow({ quiet: false });
    });

    ui.exportBtn?.addEventListener('click', () => {
        exportPdftk({ download: true });
    });

    ui.importBtn?.addEventListener('click', () => {
        ui.importInput?.click();
    });

    ui.importInput?.addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        if (file) {
            await importPdftkFile(file);
        }
        e.target.value = '';
    });

    ui.clearAllBtn?.addEventListener('click', () => {
        clearAllSessions({ silent: false });
    });

    ui.restoreBtn?.addEventListener('click', async () => {
        try {
            const records = await idbGetAllRecords();
            await restoreFromRecords(records);
        } catch (err) {
            getBridge()?.showToast('임시저장 데이터를 읽을 수 없습니다.', 'error');
        }
    });

    ui.discardBtn?.addEventListener('click', () => {
        clearAllSessions({ silent: false });
    });

    window.addEventListener('beforeunload', (e) => {
        if (!hasAnyActiveWork()) return;
        flushPendingSaves();
        e.preventDefault();
        e.returnValue = '';
    });

    // Expose public API for app hooks and diagnostics
    window.SessionManager = {
        scheduleAutoSave,
        saveTabNow,
        saveAllNow,
        clearTabSession,
        clearAllSessions,
        exportPdftk,
        importPdftkFile,
        hasAnyActiveWork,
        getSavedSummary: async () => {
            const recs = await idbGetAllRecords();
            return recs.map(r => ({
                tab: r.tab,
                updatedAt: r.updatedAt,
                summary: describeRecord(r),
                filesCount: (r.binaryEntries || []).length,
            }));
        },
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', checkStartupRecovery);
    } else {
        checkStartupRecovery();
    }
})();
