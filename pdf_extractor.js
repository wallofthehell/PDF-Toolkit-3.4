/**
 * PDF Image & File Extractor Engine
 * 100% Client-side lossless stream extraction, metadata-based filename inference,
 * PNG/TIFF lossless packaging, and fast ZIP entry extraction.
 * Depends on: PDFLib (pdf-lib.min.js), JSZip (jszip.min.js)
 */
(function (global) {
    'use strict';

    const yieldToUI = () => new Promise(resolve => setTimeout(resolve, 0));

    // ============================================
    // CRC32 & Zlib Helpers (for pure-JS PNG encoding)
    // ============================================
    const CRC_TABLE = (() => {
        const tbl = new Uint32Array(256);
        for (let n = 0; n < 256; n++) {
            let c = n;
            for (let k = 0; k < 8; k++) {
                c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
            }
            tbl[n] = c >>> 0;
        }
        return tbl;
    })();

    function crc32(bytes, offset = 0, length = bytes.length - offset) {
        let c = 0xffffffff;
        const end = offset + length;
        for (let i = offset; i < end; i++) {
            c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
        }
        return (c ^ 0xffffffff) >>> 0;
    }

    function adler32(bytes) {
        let a = 1;
        let b = 0;
        const MOD = 65521;
        for (let i = 0; i < bytes.length; i++) {
            a = (a + bytes[i]) % MOD;
            b = (b + a) % MOD;
        }
        return ((b << 16) | a) >>> 0;
    }

    function zlibStoreUncompressed(rawBytes) {
        const MAX_BLOCK = 65535;
        const numBlocks = Math.max(1, Math.ceil(rawBytes.length / MAX_BLOCK));
        const out = new Uint8Array(2 + rawBytes.length + numBlocks * 5 + 4);
        let p = 0;
        out[p++] = 0x78; // CMF
        out[p++] = 0x01; // FLG (no dict, fastest)
        let offset = 0;
        for (let b = 0; b < numBlocks; b++) {
            const len = Math.min(MAX_BLOCK, rawBytes.length - offset);
            const isFinal = (b === numBlocks - 1) ? 1 : 0;
            out[p++] = isFinal;
            out[p++] = len & 0xff;
            out[p++] = (len >>> 8) & 0xff;
            const nlen = (~len) & 0xffff;
            out[p++] = nlen & 0xff;
            out[p++] = (nlen >>> 8) & 0xff;
            if (len > 0) {
                out.set(rawBytes.subarray(offset, offset + len), p);
                p += len;
                offset += len;
            }
        }
        const adler = adler32(rawBytes);
        out[p++] = (adler >>> 24) & 0xff;
        out[p++] = (adler >>> 16) & 0xff;
        out[p++] = (adler >>> 8) & 0xff;
        out[p++] = adler & 0xff;
        return out.subarray(0, p);
    }

    async function zlibCompress(rawBytes) {
        if (typeof CompressionStream === 'function') {
            try {
                const cs = new CompressionStream('deflate');
                const writer = cs.writable.getWriter();
                const readPromise = new Response(cs.readable).arrayBuffer();
                await writer.write(rawBytes);
                await writer.close();
                const compressed = await readPromise;
                return new Uint8Array(compressed);
            } catch (_) {
                // Fallback to uncompressed zlib store
            }
        }
        return zlibStoreUncompressed(rawBytes);
    }

    async function inflateBytes(rawBytes) {
        if (typeof DecompressionStream === 'function') {
            try {
                const ds = new DecompressionStream('deflate');
                const writer = ds.writable.getWriter();
                const readPromise = new Response(ds.readable).arrayBuffer();
                await writer.write(rawBytes);
                await writer.close();
                const ab = await readPromise;
                return new Uint8Array(ab);
            } catch (_) {
                // Some PDFs omit zlib header (raw deflate) or have trailing bytes
                try {
                    const dsRaw = new DecompressionStream('deflate-raw');
                    const writer = dsRaw.writable.getWriter();
                    const readPromise = new Response(dsRaw.readable).arrayBuffer();
                    await writer.write(rawBytes);
                    await writer.close();
                    const ab = await readPromise;
                    return new Uint8Array(ab);
                } catch (__) {
                    // Fallback to pdf-lib
                }
            }
        }
        return null;
    }

    // ============================================
    // PDFLib Helpers
    // ============================================
    function refKey(ref) {
        if (!ref) return null;
        if (ref instanceof PDFLib.PDFRef) {
            return `${ref.objectNumber}:${ref.generationNumber}`;
        }
        return null;
    }

    function lookup(ctx, val) {
        if (val === undefined || val === null) return undefined;
        return ctx.lookup(val);
    }

    function getNumber(ctx, dict, name, defaultVal = undefined) {
        if (!dict || typeof dict.get !== 'function') return defaultVal;
        const v = lookup(ctx, dict.get(PDFLib.PDFName.of(name)));
        if (v instanceof PDFLib.PDFNumber) return v.asNumber();
        return defaultVal;
    }

    function getBool(ctx, dict, name, defaultVal = false) {
        if (!dict || typeof dict.get !== 'function') return defaultVal;
        const v = lookup(ctx, dict.get(PDFLib.PDFName.of(name)));
        if (v instanceof PDFLib.PDFBool) return v.asBoolean();
        return defaultVal;
    }

    function getNameStr(ctx, dict, name) {
        if (!dict || typeof dict.get !== 'function') return null;
        const v = lookup(ctx, dict.get(PDFLib.PDFName.of(name)));
        if (v instanceof PDFLib.PDFName) return v.decodeText();
        return null;
    }

    // PDFDocEncoding high-byte table (0x80..0xFF)
    const PDF_DOC_HIGH = {
        0x80: 0x2022, 0x81: 0x2020, 0x82: 0x2021, 0x83: 0x2026, 0x84: 0x2014, 0x85: 0x2013, 0x86: 0x0192, 0x87: 0x2044,
        0x88: 0x2039, 0x89: 0x203a, 0x8a: 0x2212, 0x8b: 0x2030, 0x8c: 0x201e, 0x8d: 0x201c, 0x8e: 0x201d, 0x8f: 0x2018,
        0x90: 0x2019, 0x91: 0x201a, 0x92: 0x2122, 0x93: 0xfb01, 0x94: 0xfb02, 0x95: 0x0141, 0x96: 0x0152, 0x97: 0x0160,
        0x98: 0x0178, 0x99: 0x017d, 0x9a: 0x0131, 0x9b: 0x0142, 0x9c: 0x0153, 0x9d: 0x0161, 0x9e: 0x017e, 0xa0: 0x20ac
    };

    function decodePdfBytesToText(bytes) {
        if (!bytes || bytes.length === 0) return '';
        // UTF-16BE BOM
        if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
            let out = '';
            for (let i = 2; i + 1 < bytes.length; i += 2) {
                const code = (bytes[i] << 8) | bytes[i + 1];
                if (code === 0) break;
                out += String.fromCharCode(code);
            }
            return out;
        }
        // UTF-16LE BOM (non-standard but seen in wild)
        if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
            let out = '';
            for (let i = 2; i + 1 < bytes.length; i += 2) {
                const code = bytes[i] | (bytes[i + 1] << 8);
                if (code === 0) break;
                out += String.fromCharCode(code);
            }
            return out;
        }
        // UTF-8 BOM
        if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
            return new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(3));
        }
        // Try strict UTF-8 first if high bytes exist (many modern generators emit raw UTF-8)
        let hasHigh = false;
        for (let i = 0; i < bytes.length; i++) {
            if (bytes[i] >= 0x80) {
                hasHigh = true;
                break;
            }
        }
        if (hasHigh) {
            try {
                return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
            } catch (_) {
                // Fallback to PDFDocEncoding
            }
        }
        let s = '';
        for (let i = 0; i < bytes.length; i++) {
            const b = bytes[i];
            if (b < 0x80) {
                s += String.fromCharCode(b);
            } else if (PDF_DOC_HIGH[b] !== undefined) {
                s += String.fromCharCode(PDF_DOC_HIGH[b]);
            } else {
                s += String.fromCharCode(b);
            }
        }
        return s;
    }

    function decodePdfStringObj(ctx, val) {
        const obj = lookup(ctx, val);
        if (!obj) return null;
        if (obj instanceof PDFLib.PDFString || obj instanceof PDFLib.PDFHexString) {
            if (typeof obj.asBytes === 'function') {
                return decodePdfBytesToText(obj.asBytes()).trim();
            }
            if (typeof obj.decodeText === 'function') {
                return obj.decodeText().trim();
            }
        }
        if (obj instanceof PDFLib.PDFName) {
            return obj.decodeText().trim();
        }
        return null;
    }

    // ============================================
    // Stream Filter Decoding & Predictor Unfiltering
    // ============================================
    const IMAGE_CODEC_FILTERS = new Set(['DCTDecode', 'JPXDecode', 'CCITTFaxDecode', 'JBIG2Decode']);

    function normalizeFilterList(ctx, stream) {
        const filterObj = lookup(ctx, stream.dict.get(PDFLib.PDFName.of('Filter')));
        const parmsObj = lookup(ctx, stream.dict.get(PDFLib.PDFName.of('DecodeParms')));
        const filters = [];
        const parmsList = [];

        if (filterObj instanceof PDFLib.PDFName) {
            filters.push(filterObj.decodeText());
            parmsList.push(parmsObj instanceof PDFLib.PDFDict ? parmsObj : null);
        } else if (filterObj instanceof PDFLib.PDFArray) {
            for (let i = 0; i < filterObj.size(); i++) {
                const fn = lookup(ctx, filterObj.get(i));
                if (fn instanceof PDFLib.PDFName) {
                    filters.push(fn.decodeText());
                    let p = null;
                    if (parmsObj instanceof PDFLib.PDFArray) {
                        const item = lookup(ctx, parmsObj.get(i));
                        if (item instanceof PDFLib.PDFDict) p = item;
                    } else if (parmsObj instanceof PDFLib.PDFDict && i === 0) {
                        p = parmsObj;
                    }
                    parmsList.push(p);
                }
            }
        }
        return { filters, parmsList };
    }

    function unfilterPngRows(data, predictor, colors, bpc, columns) {
        const bytesPerPixel = Math.max(1, Math.ceil((colors * bpc) / 8));
        const rowDataBytes = Math.ceil((columns * colors * bpc) / 8);
        const stride = rowDataBytes + 1;
        const rows = Math.floor(data.length / stride);
        if (rows <= 0) return data;

        const out = new Uint8Array(rows * rowDataBytes);
        for (let r = 0; r < rows; r++) {
            const srcOff = r * stride;
            const dstOff = r * rowDataBytes;
            const filterType = data[srcOff];
            const prevRowOff = (r - 1) * rowDataBytes;

            if (filterType === 0) {
                out.set(data.subarray(srcOff + 1, srcOff + 1 + rowDataBytes), dstOff);
            } else if (filterType === 1) {
                for (let x = 0; x < rowDataBytes; x++) {
                    const left = x >= bytesPerPixel ? out[dstOff + x - bytesPerPixel] : 0;
                    out[dstOff + x] = (data[srcOff + 1 + x] + left) & 0xff;
                }
            } else if (filterType === 2) {
                for (let x = 0; x < rowDataBytes; x++) {
                    const up = r > 0 ? out[prevRowOff + x] : 0;
                    out[dstOff + x] = (data[srcOff + 1 + x] + up) & 0xff;
                }
            } else if (filterType === 3) {
                for (let x = 0; x < rowDataBytes; x++) {
                    const left = x >= bytesPerPixel ? out[dstOff + x - bytesPerPixel] : 0;
                    const up = r > 0 ? out[prevRowOff + x] : 0;
                    out[dstOff + x] = (data[srcOff + 1 + x] + ((left + up) >>> 1)) & 0xff;
                }
            } else if (filterType === 4) {
                for (let x = 0; x < rowDataBytes; x++) {
                    const a = x >= bytesPerPixel ? out[dstOff + x - bytesPerPixel] : 0;
                    const b = r > 0 ? out[prevRowOff + x] : 0;
                    const c = (r > 0 && x >= bytesPerPixel) ? out[prevRowOff + x - bytesPerPixel] : 0;
                    const p = a + b - c;
                    const pa = Math.abs(p - a);
                    const pb = Math.abs(p - b);
                    const pc = Math.abs(p - c);
                    const pr = (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c);
                    out[dstOff + x] = (data[srcOff + 1 + x] + pr) & 0xff;
                }
            } else {
                // Unknown predictor row type: copy raw
                out.set(data.subarray(srcOff + 1, srcOff + 1 + rowDataBytes), dstOff);
            }
        }
        return out;
    }

    function unfilterTiffDiff(data, colors, bpc, columns) {
        if (bpc !== 8 && bpc !== 16) return data;
        const rowBytes = Math.ceil((columns * colors * bpc) / 8);
        const rows = Math.floor(data.length / rowBytes);
        const out = new Uint8Array(data);
        if (bpc === 8) {
            for (let r = 0; r < rows; r++) {
                const rowOff = r * rowBytes;
                for (let x = colors; x < rowBytes; x++) {
                    out[rowOff + x] = (out[rowOff + x] + out[rowOff + x - colors]) & 0xff;
                }
            }
        } else if (bpc === 16) {
            const stride = colors * 2;
            for (let r = 0; r < rows; r++) {
                const rowOff = r * rowBytes;
                for (let x = stride; x + 1 < rowBytes; x += 2) {
                    const prev = (out[rowOff + x - stride] << 8) | out[rowOff + x - stride + 1];
                    const diff = (out[rowOff + x] << 8) | out[rowOff + x + 1];
                    const val = (prev + diff) & 0xffff;
                    out[rowOff + x] = (val >>> 8) & 0xff;
                    out[rowOff + x + 1] = val & 0xff;
                }
            }
        }
        return out;
    }

    function applyPredictor(ctx, bytes, parmsDict) {
        if (!parmsDict) return bytes;
        const predictor = getNumber(ctx, parmsDict, 'Predictor', 1);
        if (predictor <= 1) return bytes;
        const colors = getNumber(ctx, parmsDict, 'Colors', 1);
        const bpc = getNumber(ctx, parmsDict, 'BitsPerComponent', 8);
        const columns = getNumber(ctx, parmsDict, 'Columns', 1);
        if (predictor >= 10 && predictor <= 15) {
            return unfilterPngRows(bytes, predictor, colors, bpc, columns);
        }
        if (predictor === 2) {
            return unfilterTiffDiff(bytes, colors, bpc, columns);
        }
        return bytes;
    }

    async function decodeSingleTransportFilter(ctx, bytes, filterName, parmsDict) {
        let out = null;
        if (filterName === 'FlateDecode') {
            out = await inflateBytes(bytes);
        }
        if (!out) {
            const tempDict = PDFLib.PDFDict.withContext(ctx);
            tempDict.set(PDFLib.PDFName.of('Filter'), PDFLib.PDFName.of(filterName));
            if (parmsDict) tempDict.set(PDFLib.PDFName.of('DecodeParms'), parmsDict);
            const rawStream = PDFLib.PDFRawStream.of(tempDict, bytes);
            out = PDFLib.decodePDFRawStream(rawStream).decode();
        }
        return applyPredictor(ctx, out, parmsDict);
    }

    async function peelTransportFilters(ctx, stream) {
        const { filters, parmsList } = normalizeFilterList(ctx, stream);
        let bytes = stream.contents;
        let codec = null;
        let codecParms = null;

        for (let i = 0; i < filters.length; i++) {
            const f = filters[i];
            if (IMAGE_CODEC_FILTERS.has(f)) {
                codec = f;
                codecParms = parmsList[i] || null;
                break;
            }
            bytes = await decodeSingleTransportFilter(ctx, bytes, f, parmsList[i]);
        }

        return { bytes, codec, codecParms, filters };
    }

    async function decodeNonImageStream(ctx, stream) {
        if (!stream) return new Uint8Array(0);
        if (!(stream instanceof PDFLib.PDFRawStream)) {
            if (typeof stream.getContents === 'function') return stream.getContents();
            return new Uint8Array(0);
        }
        const { filters, parmsList } = normalizeFilterList(ctx, stream);
        let bytes = stream.contents;
        for (let i = 0; i < filters.length; i++) {
            bytes = await decodeSingleTransportFilter(ctx, bytes, filters[i], parmsList[i]);
        }
        return bytes;
    }

    // ============================================
    // Filename Sanitization & Inference Helpers
    // ============================================
    const AUTO_GEN_NAME_REGEX = /^(?:im|img|image|img_?|x|xi|xo|xf|i|r|obj|pic|fig|figure|fzimg|fx|g|p|page|bg|mask|smask|thumb|pattern|font)[-_#]?\d*$/i;
    const HEX_OR_UUID_REGEX = /^(?:[0-9a-f]{8,}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
    const KNOWN_EXT_REGEX = /\.(jpe?g|png|gif|webp|bmp|tiff?|jp2|j2k|jpx|jb2|psd|raw|cr2|nef|arw|dng|heic|avif|svg|pdf)$/i;

    function stripPath(raw) {
        if (!raw) return '';
        const cleaned = String(raw).trim().replace(/^file:\/\//i, '');
        const parts = cleaned.split(/[\\/]+/).filter(Boolean);
        return parts.length > 0 ? parts[parts.length - 1] : '';
    }

    function sanitizeFilenamePart(name) {
        if (!name) return '';
        let s = String(name)
            .replace(/[\x00-\x1f\x7f]/g, '')
            .replace(/[<>:"/\\|?*]/g, '_')
            .replace(/\s+/g, ' ')
            .trim()
            .replace(/^\.+|\.+$/g, '');
        if (s.length > 140) {
            s = s.slice(0, 140).trim();
        }
        return s;
    }

    function isMeaningfulImageName(rawName, strictAutoGen = true) {
        if (!rawName) return false;
        const baseOnly = stripPath(rawName);
        if (!baseOnly || baseOnly.length < 2 || baseOnly.length > 180) return false;
        const stem = baseOnly.replace(/\.[^.]{1,6}$/, '');
        if (!stem || stem.length < 2) return false;
        if (/^\d+$/.test(stem)) return false;
        if (HEX_OR_UUID_REGEX.test(stem)) return false;
        if (strictAutoGen && AUTO_GEN_NAME_REGEX.test(stem)) return false;
        // Reject obvious descriptive sentences (too many spaces or sentence punctuation)
        if ((stem.match(/\s/g) || []).length > 5 && !KNOWN_EXT_REGEX.test(baseOnly)) return false;
        return true;
    }

    function looksLikeFilenameOrPath(text) {
        if (!text) return false;
        const t = String(text).trim();
        if (!t || t.length > 200 || t.includes('\n') || t.includes('\r')) return false;
        if (KNOWN_EXT_REGEX.test(t)) return true;
        if (/[\\/]/.test(t) && !/^https?:\/\//i.test(t)) {
            const tail = stripPath(t);
            return isMeaningfulImageName(tail, true);
        }
        return false;
    }

    function alignExtension(inferredName, actualExt) {
        const clean = sanitizeFilenamePart(stripPath(inferredName));
        if (!clean) return '';
        const dotIdx = clean.lastIndexOf('.');
        if (dotIdx > 0) {
            const curExt = clean.slice(dotIdx + 1).toLowerCase();
            if (curExt === actualExt.toLowerCase()) {
                return `${clean.slice(0, dotIdx)}.${actualExt}`;
            }
            // Keep stem, align extension to actual output format
            if (curExt === 'jpeg' && actualExt === 'jpg') {
                return `${clean.slice(0, dotIdx)}.jpg`;
            }
            if (KNOWN_EXT_REGEX.test(clean) || curExt.length <= 5) {
                return `${clean.slice(0, dotIdx)}.${actualExt}`;
            }
        }
        return `${clean}.${actualExt}`;
    }

    function decodeXmlEntities(str) {
        return str
            .replace(/&amp;/g, '&')
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
            .replace(/&quot;/g, '"')
            .replace(/&apos;/g, "'")
            .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(parseInt(d, 10)))
            .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
    }

    function inferFromXmpXml(xmlText) {
        if (!xmlText || typeof xmlText !== 'string') return null;

        const tagPatterns = [
            /<crs:RawFileName>([^<]+)<\/crs:RawFileName>/i,
            /crs:RawFileName="([^"]+)"/i,
            /<stRef:filePath>([^<]+)<\/stRef:filePath>/i,
            /stRef:filePath="([^"]+)"/i,
            /<pdf:SourceFile>([^<]+)<\/pdf:SourceFile>/i,
            /pdf:SourceFile="([^"]+)"/i,
            /<xmpMM:OriginalDocumentName>([^<]+)<\/xmpMM:OriginalDocumentName>/i,
            /xmpMM:OriginalDocumentName="([^"]+)"/i,
            /<photoshop:Source>([^<]+)<\/photoshop:Source>/i,
            /photoshop:Source="([^"]+)"/i,
            /<dc:title>\s*<rdf:Alt>\s*<rdf:li[^>]*>([^<]+)<\/rdf:li>/i,
            /<dc:title>([^<]+)<\/dc:title>/i,
            /<tiff:ImageDescription>([^<]+)<\/tiff:ImageDescription>/i,
        ];

        for (let i = 0; i < tagPatterns.length; i++) {
            const m = xmlText.match(tagPatterns[i]);
            if (m && m[1]) {
                const candidate = decodeXmlEntities(m[1]).trim();
                // For ImageDescription / photoshop:Source, require filename-like structure
                if (i >= 4) {
                    if (isMeaningfulImageName(candidate, true) && (KNOWN_EXT_REGEX.test(candidate) || !/\s/.test(candidate))) {
                        return stripPath(candidate);
                    }
                } else if (isMeaningfulImageName(candidate, true)) {
                    return stripPath(candidate);
                }
            }
        }
        return null;
    }

    function readAscii(bytes, start, len) {
        let s = '';
        const end = Math.min(bytes.length, start + len);
        for (let i = start; i < end; i++) {
            if (bytes[i] === 0) break;
            s += String.fromCharCode(bytes[i]);
        }
        return s;
    }

    function parseExifDocumentName(tiffBytes) {
        if (tiffBytes.length < 8) return null;
        const le = tiffBytes[0] === 0x49 && tiffBytes[1] === 0x49;
        const be = tiffBytes[0] === 0x4d && tiffBytes[1] === 0x4d;
        if (!le && !be) return null;

        const u16 = (off) => off + 2 <= tiffBytes.length
            ? (le ? (tiffBytes[off] | (tiffBytes[off + 1] << 8)) : ((tiffBytes[off] << 8) | tiffBytes[off + 1]))
            : 0;
        const u32 = (off) => off + 4 <= tiffBytes.length
            ? (le
                ? ((tiffBytes[off] | (tiffBytes[off + 1] << 8) | (tiffBytes[off + 2] << 16) | (tiffBytes[off + 3] << 24)) >>> 0)
                : (((tiffBytes[off] << 24) | (tiffBytes[off + 1] << 16) | (tiffBytes[off + 2] << 8) | tiffBytes[off + 3]) >>> 0))
            : 0;

        if (u16(2) !== 42) return null;
        const ifd0Off = u32(4);
        if (ifd0Off + 2 > tiffBytes.length) return null;
        const count = u16(ifd0Off);

        let descCandidate = null;
        for (let i = 0; i < count; i++) {
            const entry = ifd0Off + 2 + i * 12;
            if (entry + 12 > tiffBytes.length) break;
            const tag = u16(entry);
            const type = u16(entry + 2);
            const cnt = u32(entry + 4);
            if ((tag === 0x010d || tag === 0x010e) && type === 2 && cnt > 1 && cnt < 512) {
                const strOff = cnt <= 4 ? (entry + 8) : u32(entry + 8);
                if (strOff + cnt <= tiffBytes.length) {
                    const rawSlice = tiffBytes.subarray(strOff, strOff + cnt);
                    // Trim trailing NULs
                    let len = rawSlice.length;
                    while (len > 0 && rawSlice[len - 1] === 0) len--;
                    const text = new TextDecoder('utf-8', { fatal: false }).decode(rawSlice.subarray(0, len)).trim();
                    if (tag === 0x010d && isMeaningfulImageName(text, true)) {
                        return stripPath(text);
                    }
                    if (tag === 0x010e && looksLikeFilenameOrPath(text)) {
                        descCandidate = stripPath(text);
                    }
                }
            }
        }
        return descCandidate;
    }

    function parseIptcObjectName(app13Bytes) {
        // Starts with "Photoshop 3.0\0"
        const header = readAscii(app13Bytes, 0, 14);
        if (!header.startsWith('Photoshop 3.0')) return null;
        let pos = 14;
        while (pos + 12 <= app13Bytes.length) {
            if (app13Bytes[pos] !== 0x38 || app13Bytes[pos + 1] !== 0x42 ||
                app13Bytes[pos + 2] !== 0x49 || app13Bytes[pos + 3] !== 0x4d) {
                break;
            }
            const resId = (app13Bytes[pos + 4] << 8) | app13Bytes[pos + 5];
            pos += 6;
            const nameLen = app13Bytes[pos++];
            pos += nameLen;
            if ((1 + nameLen) % 2 !== 0) pos++;
            if (pos + 4 > app13Bytes.length) break;
            const size = ((app13Bytes[pos] << 24) | (app13Bytes[pos + 1] << 16) | (app13Bytes[pos + 2] << 8) | app13Bytes[pos + 3]) >>> 0;
            pos += 4;
            if (resId === 0x0404 && pos + size <= app13Bytes.length) {
                // Parse IPTC-IIM datasets
                let ip = pos;
                const iEnd = pos + size;
                while (ip + 5 <= iEnd) {
                    if (app13Bytes[ip] !== 0x1c) break;
                    const rec = app13Bytes[ip + 1];
                    const ds = app13Bytes[ip + 2];
                    const dlen = (app13Bytes[ip + 3] << 8) | app13Bytes[ip + 4];
                    ip += 5;
                    if (rec === 2 && ds === 5 && dlen > 0 && ip + dlen <= iEnd) {
                        const objName = new TextDecoder('utf-8', { fatal: false }).decode(app13Bytes.subarray(ip, ip + dlen)).trim();
                        if (isMeaningfulImageName(objName, true)) {
                            return stripPath(objName);
                        }
                    }
                    ip += dlen;
                }
            }
            pos += size + (size % 2);
        }
        return null;
    }

    function inferFromJpegHeaders(jpegBytes) {
        if (!jpegBytes || jpegBytes.length < 4) return null;
        if (jpegBytes[0] !== 0xff || jpegBytes[1] !== 0xd8) return null;

        let pos = 2;
        const limit = Math.min(jpegBytes.length, 512 * 1024); // Scan up to 512KB of headers
        let xmpResult = null;
        let exifResult = null;
        let iptcResult = null;

        while (pos + 4 <= limit) {
            if (jpegBytes[pos] !== 0xff) {
                pos++;
                continue;
            }
            while (pos < limit && jpegBytes[pos] === 0xff) pos++;
            if (pos >= limit) break;
            const marker = jpegBytes[pos++];
            if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
            if (marker === 0xda || marker === 0xd9) break; // SOS or EOI
            if (pos + 2 > limit) break;
            const segLen = (jpegBytes[pos] << 8) | jpegBytes[pos + 1];
            if (segLen < 2 || pos + segLen > jpegBytes.length) break;
            const payload = jpegBytes.subarray(pos + 2, pos + segLen);

            if (marker === 0xe1) {
                const sig = readAscii(payload, 0, 32);
                if (sig.startsWith('http://ns.adobe.com/xap/1.0/')) {
                    const xmlStr = new TextDecoder('utf-8', { fatal: false }).decode(payload.subarray(29));
                    xmpResult = xmpResult || inferFromXmpXml(xmlStr);
                } else if (payload.length > 6 && payload[0] === 0x45 && payload[1] === 0x78 && payload[2] === 0x69 && payload[3] === 0x66) {
                    exifResult = exifResult || parseExifDocumentName(payload.subarray(6));
                }
            } else if (marker === 0xed) {
                iptcResult = iptcResult || parseIptcObjectName(payload);
            }

            pos += segLen;
        }
        return xmpResult || exifResult || iptcResult || null;
    }

    // ============================================
    // PDF Structure / Outlines / Content Stream Parsers
    // ============================================
    function buildPageRefMap(pdfDoc) {
        const map = new Map();
        const pages = pdfDoc.getPages();
        for (let i = 0; i < pages.length; i++) {
            const k = refKey(pages[i].ref);
            if (k) map.set(k, i + 1);
        }
        return map;
    }

    function resolveDestPageNum(ctx, destObj, pageRefMap, nameTreeCache) {
        let target = lookup(ctx, destObj);
        if (target instanceof PDFLib.PDFString || target instanceof PDFLib.PDFHexString || target instanceof PDFLib.PDFName) {
            const nameKey = decodePdfStringObj(ctx, target) || (target instanceof PDFLib.PDFName ? target.decodeText() : null);
            if (nameKey && nameTreeCache.has(nameKey)) {
                target = lookup(ctx, nameTreeCache.get(nameKey));
            }
        }
        if (target instanceof PDFLib.PDFDict) {
            target = lookup(ctx, target.get(PDFLib.PDFName.of('D')));
        }
        if (target instanceof PDFLib.PDFArray && target.size() > 0) {
            const first = target.get(0);
            const k = refKey(first);
            if (k && pageRefMap.has(k)) return pageRefMap.get(k);
        }
        return null;
    }

    function collectNamedDests(ctx, catalog) {
        const destMap = new Map();
        // Legacy /Dests dictionary
        const legacyDests = lookup(ctx, catalog.get(PDFLib.PDFName.of('Dests')));
        if (legacyDests instanceof PDFLib.PDFDict) {
            for (const [k, v] of legacyDests.entries()) {
                destMap.set(k.decodeText(), v);
            }
        }
        // /Names -> /Dests tree
        const namesDict = lookup(ctx, catalog.get(PDFLib.PDFName.of('Names')));
        if (namesDict instanceof PDFLib.PDFDict) {
            const destsTree = lookup(ctx, namesDict.get(PDFLib.PDFName.of('Dests')));
            if (destsTree instanceof PDFLib.PDFDict) {
                walkNameTree(ctx, destsTree, (name, val) => destMap.set(name, val));
            }
        }
        return destMap;
    }

    function walkNameTree(ctx, node, onEntry, visited = new Set()) {
        if (!(node instanceof PDFLib.PDFDict)) return;
        const namesArr = lookup(ctx, node.get(PDFLib.PDFName.of('Names')));
        if (namesArr instanceof PDFLib.PDFArray) {
            for (let i = 0; i + 1 < namesArr.size(); i += 2) {
                const name = decodePdfStringObj(ctx, namesArr.get(i));
                const val = namesArr.get(i + 1);
                if (name !== null) onEntry(name, val);
            }
        }
        const kids = lookup(ctx, node.get(PDFLib.PDFName.of('Kids')));
        if (kids instanceof PDFLib.PDFArray) {
            for (let i = 0; i < kids.size(); i++) {
                const kidRef = kids.get(i);
                const rk = refKey(kidRef);
                if (rk) {
                    if (visited.has(rk)) continue;
                    visited.add(rk);
                }
                const kidObj = lookup(ctx, kidRef);
                walkNameTree(ctx, kidObj, onEntry, visited);
            }
        }
    }

    function extractOutlinesMap(pdfDoc, pageRefMap) {
        const pageBookmarks = new Map(); // pageNum -> title
        const ctx = pdfDoc.context;
        const catalog = pdfDoc.catalog;
        const outlinesRef = catalog.get(PDFLib.PDFName.of('Outlines'));
        const outlines = lookup(ctx, outlinesRef);
        if (!(outlines instanceof PDFLib.PDFDict)) return pageBookmarks;

        const namedDests = collectNamedDests(ctx, catalog);
        const visited = new Set();
        const stack = [];
        const first = outlines.get(PDFLib.PDFName.of('First'));
        if (first) stack.push(first);

        let steps = 0;
        while (stack.length > 0 && steps < 5000) {
            steps++;
            const itemRef = stack.pop();
            const rk = refKey(itemRef);
            if (rk) {
                if (visited.has(rk)) continue;
                visited.add(rk);
            }
            const item = lookup(ctx, itemRef);
            if (!(item instanceof PDFLib.PDFDict)) continue;

            // Push Next first so First (child) is processed before sibling, maintaining document order
            const nextRef = item.get(PDFLib.PDFName.of('Next'));
            if (nextRef) stack.push(nextRef);
            const childRef = item.get(PDFLib.PDFName.of('First'));
            if (childRef) stack.push(childRef);

            const title = decodePdfStringObj(ctx, item.get(PDFLib.PDFName.of('Title')));
            if (title) {
                let pageNum = null;
                const dest = item.get(PDFLib.PDFName.of('Dest'));
                if (dest) {
                    pageNum = resolveDestPageNum(ctx, dest, pageRefMap, namedDests);
                } else {
                    const action = lookup(ctx, item.get(PDFLib.PDFName.of('A')));
                    if (action instanceof PDFLib.PDFDict) {
                        const s = getNameStr(ctx, action, 'S');
                        if (s === 'GoTo') {
                            pageNum = resolveDestPageNum(ctx, action.get(PDFLib.PDFName.of('D')), pageRefMap, namedDests);
                        }
                    }
                }
                if (pageNum && !pageBookmarks.has(pageNum)) {
                    pageBookmarks.set(pageNum, title);
                }
            }
        }
        return pageBookmarks;
    }

    function extractFigureAltMap(pdfDoc, pageRefMap) {
        const altMap = new Map(); // `${pageNum}:${mcid}` -> altText
        const ctx = pdfDoc.context;
        const structRoot = lookup(ctx, pdfDoc.catalog.get(PDFLib.PDFName.of('StructTreeRoot')));
        if (!(structRoot instanceof PDFLib.PDFDict)) return altMap;

        const visited = new Set();
        const stack = [];
        const rootK = structRoot.get(PDFLib.PDFName.of('K'));
        if (rootK) stack.push({ node: rootK, parentPageNum: null });

        let visitedCount = 0;
        const MAX_NODES = 12000;

        while (stack.length > 0 && visitedCount < MAX_NODES) {
            visitedCount++;
            const { node: rawNode, parentPageNum } = stack.pop();
            const rk = refKey(rawNode);
            if (rk) {
                if (visited.has(rk)) continue;
                visited.add(rk);
            }
            const node = lookup(ctx, rawNode);
            if (!node) continue;

            if (node instanceof PDFLib.PDFArray) {
                for (let i = node.size() - 1; i >= 0; i--) {
                    stack.push({ node: node.get(i), parentPageNum });
                }
                continue;
            }
            if (!(node instanceof PDFLib.PDFDict)) continue;

            let curPageNum = parentPageNum;
            const pgRef = node.get(PDFLib.PDFName.of('Pg'));
            if (pgRef) {
                const pk = refKey(pgRef);
                if (pk && pageRefMap.has(pk)) curPageNum = pageRefMap.get(pk);
            }

            const role = getNameStr(ctx, node, 'S');
            if (role === 'Figure') {
                const alt = decodePdfStringObj(ctx, node.get(PDFLib.PDFName.of('Alt')))
                    || decodePdfStringObj(ctx, node.get(PDFLib.PDFName.of('ActualText')));
                if (alt && looksLikeFilenameOrPath(alt)) {
                    const kVal = lookup(ctx, node.get(PDFLib.PDFName.of('K')));
                    const registerMcid = (item) => {
                        const obj = lookup(ctx, item);
                        if (obj instanceof PDFLib.PDFNumber && curPageNum) {
                            const key = `${curPageNum}:${obj.asNumber()}`;
                            if (!altMap.has(key)) altMap.set(key, alt);
                        } else if (obj instanceof PDFLib.PDFDict) {
                            const mcid = getNumber(ctx, obj, 'MCID');
                            const mcrPg = refKey(obj.get(PDFLib.PDFName.of('Pg')));
                            const pNum = (mcrPg && pageRefMap.has(mcrPg)) ? pageRefMap.get(mcrPg) : curPageNum;
                            if (mcid !== undefined && pNum) {
                                const key = `${pNum}:${mcid}`;
                                if (!altMap.has(key)) altMap.set(key, alt);
                            }
                        }
                    };
                    if (kVal instanceof PDFLib.PDFArray) {
                        for (let i = 0; i < kVal.size(); i++) registerMcid(kVal.get(i));
                    } else if (kVal) {
                        registerMcid(kVal);
                    }
                }
            }

            const childK = node.get(PDFLib.PDFName.of('K'));
            if (childK) {
                stack.push({ node: childK, parentPageNum: curPageNum });
            }
        }
        return altMap;
    }

    // Content stream tokenizer to recover true appearance order & MCID stack
    function parseContentDoEvents(bytes) {
        const events = [];
        const len = bytes.length;
        let i = 0;
        let lastToken = null;
        let prevToken = null;
        const mcidStack = [];

        const isWhitespace = (b) => b === 0x20 || b === 0x09 || b === 0x0a || b === 0x0d || b === 0x0c || b === 0x00;
        const isDelimiter = (b) => b === 0x28 || b === 0x29 || b === 0x3c || b === 0x3e || b === 0x5b || b === 0x5d || b === 0x7b || b === 0x7d || b === 0x2f || b === 0x25;

        while (i < len) {
            const b = bytes[i];
            if (isWhitespace(b)) {
                i++;
                continue;
            }
            // Comment
            if (b === 0x25) {
                while (i < len && bytes[i] !== 0x0a && bytes[i] !== 0x0d) i++;
                continue;
            }
            // Literal string (...)
            if (b === 0x28) {
                i++;
                let depth = 1;
                while (i < len && depth > 0) {
                    if (bytes[i] === 0x5c) { // '\'
                        i += 2;
                        continue;
                    }
                    if (bytes[i] === 0x28) depth++;
                    else if (bytes[i] === 0x29) depth--;
                    i++;
                }
                prevToken = lastToken;
                lastToken = { type: 'str' };
                continue;
            }
            // Dict << ... >> or Hex string <...>
            if (b === 0x3c) {
                if (i + 1 < len && bytes[i + 1] === 0x3c) {
                    const start = i;
                    i += 2;
                    let depth = 1;
                    while (i < len && depth > 0) {
                        if (bytes[i] === 0x28) {
                            i++;
                            let sd = 1;
                            while (i < len && sd > 0) {
                                if (bytes[i] === 0x5c) { i += 2; continue; }
                                if (bytes[i] === 0x28) sd++;
                                else if (bytes[i] === 0x29) sd--;
                                i++;
                            }
                            continue;
                        }
                        if (bytes[i] === 0x3c && i + 1 < len && bytes[i + 1] === 0x3c) { depth++; i += 2; continue; }
                        if (bytes[i] === 0x3e && i + 1 < len && bytes[i + 1] === 0x3e) { depth--; i += 2; continue; }
                        i++;
                    }
                    const dictSlice = new TextDecoder('latin1').decode(bytes.subarray(start, i));
                    const mcidMatch = dictSlice.match(/\/MCID\s+(\d+)/);
                    prevToken = lastToken;
                    lastToken = { type: 'dict', mcid: mcidMatch ? parseInt(mcidMatch[1], 10) : null };
                } else {
                    i++;
                    while (i < len && bytes[i] !== 0x3e) i++;
                    if (i < len) i++;
                    prevToken = lastToken;
                    lastToken = { type: 'hex' };
                }
                continue;
            }
            // Array [...]
            if (b === 0x5b || b === 0x5d || b === 0x7b || b === 0x7d) {
                i++;
                prevToken = lastToken;
                lastToken = { type: 'delim' };
                continue;
            }
            // Name /...
            if (b === 0x2f) {
                i++;
                const start = i;
                while (i < len && !isWhitespace(bytes[i]) && !isDelimiter(bytes[i])) i++;
                const rawName = new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(start, i));
                // Decode #XX hex escapes in PDF Name
                const name = rawName.replace(/#([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
                prevToken = lastToken;
                lastToken = { type: 'name', value: name };
                continue;
            }

            // Regular word / operator / number
            const start = i;
            while (i < len && !isWhitespace(bytes[i]) && !isDelimiter(bytes[i])) i++;
            const word = new TextDecoder('latin1').decode(bytes.subarray(start, i));

            if (word === 'BI') {
                // Skip inline image data until whitespace + EI + whitespace
                while (i < len) {
                    if (isWhitespace(bytes[i]) && i + 3 < len && bytes[i + 1] === 0x45 && bytes[i + 2] === 0x49 &&
                        (i + 3 >= len || isWhitespace(bytes[i + 3]) || isDelimiter(bytes[i + 3]))) {
                        i += 3;
                        break;
                    }
                    i++;
                }
                prevToken = lastToken;
                lastToken = { type: 'op', value: 'EI' };
                continue;
            }

            if (word === 'Do' && lastToken && lastToken.type === 'name') {
                let activeMcid = null;
                for (let m = mcidStack.length - 1; m >= 0; m--) {
                    if (mcidStack[m] !== null) {
                        activeMcid = mcidStack[m];
                        break;
                    }
                }
                events.push({ resName: lastToken.value, mcid: activeMcid });
            } else if (word === 'BDC') {
                const mcid = (lastToken && lastToken.type === 'dict') ? lastToken.mcid : null;
                mcidStack.push(mcid);
            } else if (word === 'BMC') {
                mcidStack.push(null);
            } else if (word === 'EMC') {
                if (mcidStack.length > 0) mcidStack.pop();
            }

            prevToken = lastToken;
            lastToken = { type: 'word', value: word };
        }
        return events;
    }

    // ============================================
    // Image Decoding -> Lossless PNG / TIFF / Raw
    // ============================================
    function getBitsPerComponent(ctx, dict) {
        return getNumber(ctx, dict, 'BitsPerComponent', 8);
    }

    function resolveColorSpace(ctx, csObj) {
        const cs = lookup(ctx, csObj);
        if (cs instanceof PDFLib.PDFName) {
            const name = cs.decodeText();
            if (name === 'DeviceRGB' || name === 'RGB') return { kind: 'RGB', channels: 3 };
            if (name === 'DeviceGray' || name === 'G') return { kind: 'Gray', channels: 1 };
            if (name === 'DeviceCMYK' || name === 'CMYK') return { kind: 'CMYK', channels: 4 };
            return { kind: name, channels: 1 };
        }
        if (cs instanceof PDFLib.PDFArray && cs.size() >= 1) {
            const head = lookup(ctx, cs.get(0));
            if (!(head instanceof PDFLib.PDFName)) return { kind: 'Unknown', channels: 1 };
            const kind = head.decodeText();

            if (kind === 'ICCBased' && cs.size() >= 2) {
                const iccStream = lookup(ctx, cs.get(1));
                const n = (iccStream && iccStream.dict) ? getNumber(ctx, iccStream.dict, 'N', 3) : 3;
                if (n === 1) return { kind: 'Gray', channels: 1, icc: true };
                if (n === 4) return { kind: 'CMYK', channels: 4, icc: true };
                return { kind: 'RGB', channels: 3, icc: true };
            }
            if (kind === 'CalRGB') return { kind: 'RGB', channels: 3 };
            if (kind === 'CalGray') return { kind: 'Gray', channels: 1 };
            if (kind === 'Separation' || kind === 'DeviceN') {
                return { kind: 'Gray', channels: 1 };
            }
            if (kind === 'Indexed' && cs.size() >= 4) {
                const base = resolveColorSpace(ctx, cs.get(1));
                const hivalObj = lookup(ctx, cs.get(2));
                const hival = hivalObj instanceof PDFLib.PDFNumber ? hivalObj.asNumber() : 255;
                const lookupObj = lookup(ctx, cs.get(3));
                return {
                    kind: 'Indexed',
                    channels: 1,
                    base,
                    hival,
                    lookupObj,
                };
            }
        }
        return { kind: 'Unknown', channels: 1 };
    }

    function getDecodeArray(ctx, dict, channels, defaultMax = 1) {
        const arr = lookup(ctx, dict.get(PDFLib.PDFName.of('Decode')));
        if (!(arr instanceof PDFLib.PDFArray)) return null;
        const out = [];
        for (let i = 0; i < arr.size(); i++) {
            const v = lookup(ctx, arr.get(i));
            out.push(v instanceof PDFLib.PDFNumber ? v.asNumber() : 0);
        }
        return out.length >= channels * 2 ? out : null;
    }

    function unpackRowSamples(rawBytes, rowOffset, width, channels, bpc) {
        const count = width * channels;
        const out = new Uint8Array(count);
        if (bpc === 8) {
            out.set(rawBytes.subarray(rowOffset, rowOffset + count));
            return out;
        }
        if (bpc === 16) {
            for (let i = 0; i < count; i++) {
                out[i] = rawBytes[rowOffset + i * 2] ?? 0;
            }
            return out;
        }
        const mask = (1 << bpc) - 1;
        const scale = 255 / mask;
        const samplesPerByte = 8 / bpc;
        for (let i = 0; i < count; i++) {
            const byteIdx = rowOffset + Math.floor(i / samplesPerByte);
            const bitShift = 8 - bpc * ((i % samplesPerByte) + 1);
            const val = ((rawBytes[byteIdx] ?? 0) >>> bitShift) & mask;
            out[i] = Math.round(val * scale);
        }
        return out;
    }

    function unpackRawIndices(rawBytes, rowOffset, width, bpc) {
        const out = new Uint8Array(width);
        if (bpc === 8) {
            out.set(rawBytes.subarray(rowOffset, rowOffset + width));
            return out;
        }
        const mask = (1 << bpc) - 1;
        const samplesPerByte = 8 / bpc;
        for (let i = 0; i < width; i++) {
            const byteIdx = rowOffset + Math.floor(i / samplesPerByte);
            const bitShift = 8 - bpc * ((i % samplesPerByte) + 1);
            out[i] = ((rawBytes[byteIdx] ?? 0) >>> bitShift) & mask;
        }
        return out;
    }

    function cmykToRgb(c, m, y, k) {
        const r = Math.round(255 * (1 - c / 255) * (1 - k / 255));
        const g = Math.round(255 * (1 - m / 255) * (1 - k / 255));
        const b = Math.round(255 * (1 - y / 255) * (1 - k / 255));
        return [r, g, b];
    }

    async function decodeSMaskGray(ctx, smaskStream, targetW, targetH) {
        const dict = smaskStream.dict;
        const w = getNumber(ctx, dict, 'Width', targetW);
        const h = getNumber(ctx, dict, 'Height', targetH);
        const bpc = getBitsPerComponent(ctx, dict);
        const { bytes } = await peelTransportFilters(ctx, smaskStream);
        const decodeArr = getDecodeArray(ctx, dict, 1);
        const invert = decodeArr && decodeArr[0] > decodeArr[1];

        const srcRowBytes = Math.ceil((w * bpc) / 8);
        const alphaSrc = new Uint8Array(w * h);
        for (let y = 0; y < h; y++) {
            const row = unpackRowSamples(bytes, y * srcRowBytes, w, 1, bpc);
            if (invert) {
                for (let x = 0; x < w; x++) row[x] = 255 - row[x];
            }
            alphaSrc.set(row, y * w);
        }

        if (w === targetW && h === targetH) return alphaSrc;

        // Nearest-neighbor resize to match parent image dimensions
        const resized = new Uint8Array(targetW * targetH);
        for (let y = 0; y < targetH; y++) {
            const sy = Math.min(h - 1, Math.floor((y * h) / targetH));
            for (let x = 0; x < targetW; x++) {
                const sx = Math.min(w - 1, Math.floor((x * w) / targetW));
                resized[y * targetW + x] = alphaSrc[sy * w + sx];
            }
        }
        return resized;
    }

    function makePngChunk(typeStr, dataBytes) {
        const len = dataBytes.length;
        const chunk = new Uint8Array(12 + len);
        chunk[0] = (len >>> 24) & 0xff;
        chunk[1] = (len >>> 16) & 0xff;
        chunk[2] = (len >>> 8) & 0xff;
        chunk[3] = len & 0xff;
        for (let i = 0; i < 4; i++) chunk[4 + i] = typeStr.charCodeAt(i);
        chunk.set(dataBytes, 8);
        const crc = crc32(chunk, 4, 4 + len);
        const end = 8 + len;
        chunk[end] = (crc >>> 24) & 0xff;
        chunk[end + 1] = (crc >>> 16) & 0xff;
        chunk[end + 2] = (crc >>> 8) & 0xff;
        chunk[end + 3] = crc & 0xff;
        return chunk;
    }

    async function encodePng(width, height, bitDepth, colorType, rawScanlines, paletteBytes = null, trnsBytes = null) {
        const ihdr = new Uint8Array(13);
        ihdr[0] = (width >>> 24) & 0xff;
        ihdr[1] = (width >>> 16) & 0xff;
        ihdr[2] = (width >>> 8) & 0xff;
        ihdr[3] = width & 0xff;
        ihdr[4] = (height >>> 24) & 0xff;
        ihdr[5] = (height >>> 16) & 0xff;
        ihdr[6] = (height >>> 8) & 0xff;
        ihdr[7] = height & 0xff;
        ihdr[8] = bitDepth;
        ihdr[9] = colorType;
        ihdr[10] = 0; // compression
        ihdr[11] = 0; // filter
        ihdr[12] = 0; // interlace

        const compressedIdat = await zlibCompress(rawScanlines);

        const parts = [
            new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
            makePngChunk('IHDR', ihdr),
        ];
        if (paletteBytes) parts.push(makePngChunk('PLTE', paletteBytes));
        if (trnsBytes) parts.push(makePngChunk('tRNS', trnsBytes));
        parts.push(makePngChunk('IDAT', compressedIdat));
        parts.push(makePngChunk('IEND', new Uint8Array(0)));

        const totalLen = parts.reduce((sum, p) => sum + p.length, 0);
        const png = new Uint8Array(totalLen);
        let pos = 0;
        for (const p of parts) {
            png.set(p, pos);
            pos += p.length;
        }
        return new Blob([png], { type: 'image/png' });
    }

    async function buildPngFromRawImage(ctx, stream, rawBytes, smaskStream) {
        const dict = stream.dict;
        const width = getNumber(ctx, dict, 'Width', 0);
        const height = getNumber(ctx, dict, 'Height', 0);
        if (width <= 0 || height <= 0) throw new Error('유효하지 않은 이미지 크기');

        const bpc = getBitsPerComponent(ctx, dict);
        const isImageMask = getBool(ctx, dict, 'ImageMask', false);
        const csInfo = isImageMask
            ? { kind: 'Gray', channels: 1 }
            : resolveColorSpace(ctx, dict.get(PDFLib.PDFName.of('ColorSpace')));
        const decodeArr = getDecodeArray(ctx, dict, csInfo.channels);

        let alpha = null;
        if (smaskStream) {
            try {
                alpha = await decodeSMaskGray(ctx, smaskStream, width, height);
            } catch (_) {
                alpha = null;
            }
        }

        // Color-key /Mask array [min0 max0 ...]
        let colorKeyMask = null;
        const maskObj = lookup(ctx, dict.get(PDFLib.PDFName.of('Mask')));
        if (maskObj instanceof PDFLib.PDFArray) {
            colorKeyMask = [];
            for (let i = 0; i < maskObj.size(); i++) {
                const v = lookup(ctx, maskObj.get(i));
                if (v instanceof PDFLib.PDFNumber) colorKeyMask.push(v.asNumber());
            }
        }

        // Handle Indexed color space
        if (csInfo.kind === 'Indexed') {
            let palRaw = new Uint8Array(0);
            if (csInfo.lookupObj instanceof PDFLib.PDFRawStream || csInfo.lookupObj instanceof PDFLib.PDFStream) {
                palRaw = await decodeNonImageStream(ctx, csInfo.lookupObj);
            } else if (csInfo.lookupObj instanceof PDFLib.PDFString || csInfo.lookupObj instanceof PDFLib.PDFHexString) {
                palRaw = csInfo.lookupObj.asBytes();
            }

            const entryCount = csInfo.hival + 1;
            const paletteRgb = new Uint8Array(entryCount * 3);
            const baseCh = csInfo.base.channels;
            for (let idx = 0; idx < entryCount; idx++) {
                const baseOff = idx * baseCh;
                if (csInfo.base.kind === 'Gray') {
                    const g = palRaw[baseOff] ?? 0;
                    paletteRgb[idx * 3] = g;
                    paletteRgb[idx * 3 + 1] = g;
                    paletteRgb[idx * 3 + 2] = g;
                } else if (csInfo.base.kind === 'CMYK') {
                    const [r, g, b] = cmykToRgb(
                        palRaw[baseOff] ?? 0,
                        palRaw[baseOff + 1] ?? 0,
                        palRaw[baseOff + 2] ?? 0,
                        palRaw[baseOff + 3] ?? 0
                    );
                    paletteRgb[idx * 3] = r;
                    paletteRgb[idx * 3 + 1] = g;
                    paletteRgb[idx * 3 + 2] = b;
                } else {
                    paletteRgb[idx * 3] = palRaw[baseOff] ?? 0;
                    paletteRgb[idx * 3 + 1] = palRaw[baseOff + 1] ?? 0;
                    paletteRgb[idx * 3 + 2] = palRaw[baseOff + 2] ?? 0;
                }
            }

            const rowBytes = Math.ceil((width * bpc) / 8);

            if (!alpha && !colorKeyMask && (bpc === 1 || bpc === 2 || bpc === 4 || bpc === 8)) {
                // Direct lossless Indexed PNG (colorType 3)
                const scanlines = new Uint8Array(height * (1 + rowBytes));
                for (let y = 0; y < height; y++) {
                    const dst = y * (1 + rowBytes);
                    scanlines[dst] = 0; // filter None
                    const srcOff = y * rowBytes;
                    if (srcOff < rawBytes.length) {
                        const copyLen = Math.min(rowBytes, rawBytes.length - srcOff);
                        scanlines.set(rawBytes.subarray(srcOff, srcOff + copyLen), dst + 1);
                    }
                }
                return encodePng(width, height, bpc, 3, scanlines, paletteRgb, null);
            }

            // Expand Indexed + SMask/ColorKey to RGBA (colorType 6)
            const stride = 1 + width * 4;
            const scanlines = new Uint8Array(height * stride);
            for (let y = 0; y < height; y++) {
                const dst = y * stride;
                scanlines[dst] = 0;
                const indices = unpackRawIndices(rawBytes, y * rowBytes, width, bpc);
                for (let x = 0; x < width; x++) {
                    const idx = indices[x];
                    const p = dst + 1 + x * 4;
                    scanlines[p] = paletteRgb[idx * 3] ?? 0;
                    scanlines[p + 1] = paletteRgb[idx * 3 + 1] ?? 0;
                    scanlines[p + 2] = paletteRgb[idx * 3 + 2] ?? 0;
                    let a = alpha ? alpha[y * width + x] : 255;
                    if (colorKeyMask && colorKeyMask.length >= 2 && idx >= colorKeyMask[0] && idx <= colorKeyMask[1]) {
                        a = 0;
                    }
                    scanlines[p + 3] = a;
                }
            }
            return encodePng(width, height, 8, 6, scanlines);
        }

        // Grayscale or ImageMask
        if (csInfo.kind === 'Gray') {
            const invert = decodeArr && decodeArr[0] > decodeArr[1];
            const srcRowBytes = Math.ceil((width * bpc) / 8);

            // Fast lossless 1/2/4/8-bit Grayscale without alpha/mask
            if (!alpha && !colorKeyMask && (bpc === 1 || bpc === 2 || bpc === 4 || bpc === 8)) {
                const scanlines = new Uint8Array(height * (1 + srcRowBytes));
                for (let y = 0; y < height; y++) {
                    const dst = y * (1 + srcRowBytes);
                    scanlines[dst] = 0;
                    const srcOff = y * srcRowBytes;
                    if (srcOff < rawBytes.length) {
                        const copyLen = Math.min(srcRowBytes, rawBytes.length - srcOff);
                        if (invert) {
                            for (let k = 0; k < copyLen; k++) {
                                scanlines[dst + 1 + k] = (~rawBytes[srcOff + k]) & 0xff;
                            }
                        } else {
                            scanlines.set(rawBytes.subarray(srcOff, srcOff + copyLen), dst + 1);
                        }
                    }
                }
                return encodePng(width, height, bpc, 0, scanlines);
            }

            // Grayscale + Alpha (colorType 4, 8-bit)
            const stride = 1 + width * 2;
            const scanlines = new Uint8Array(height * stride);
            for (let y = 0; y < height; y++) {
                const dst = y * stride;
                scanlines[dst] = 0;
                const row = unpackRowSamples(rawBytes, y * srcRowBytes, width, 1, bpc);
                for (let x = 0; x < width; x++) {
                    const g = invert ? (255 - row[x]) : row[x];
                    const p = dst + 1 + x * 2;
                    scanlines[p] = g;
                    let a = alpha ? alpha[y * width + x] : 255;
                    if (colorKeyMask && colorKeyMask.length >= 2) {
                        const rawSample = row[x];
                        if (rawSample >= colorKeyMask[0] && rawSample <= colorKeyMask[1]) a = 0;
                    }
                    scanlines[p + 1] = a;
                }
            }
            return encodePng(width, height, 8, 4, scanlines);
        }

        // CMYK -> RGB or RGBA
        if (csInfo.kind === 'CMYK') {
            const srcRowBytes = Math.ceil((width * 4 * bpc) / 8);
            const invC = decodeArr && decodeArr[0] > decodeArr[1];
            const invM = decodeArr && decodeArr[2] > decodeArr[3];
            const invY = decodeArr && decodeArr[4] > decodeArr[5];
            const invK = decodeArr && decodeArr[6] > decodeArr[7];
            const outCh = alpha ? 4 : 3;
            const stride = 1 + width * outCh;
            const scanlines = new Uint8Array(height * stride);

            for (let y = 0; y < height; y++) {
                const dst = y * stride;
                scanlines[dst] = 0;
                const row = unpackRowSamples(rawBytes, y * srcRowBytes, width, 4, bpc);
                for (let x = 0; x < width; x++) {
                    const s = x * 4;
                    const c = invC ? (255 - row[s]) : row[s];
                    const m = invM ? (255 - row[s + 1]) : row[s + 1];
                    const yy = invY ? (255 - row[s + 2]) : row[s + 2];
                    const k = invK ? (255 - row[s + 3]) : row[s + 3];
                    const [r, g, b] = cmykToRgb(c, m, yy, k);
                    const p = dst + 1 + x * outCh;
                    scanlines[p] = r;
                    scanlines[p + 1] = g;
                    scanlines[p + 2] = b;
                    if (alpha) scanlines[p + 3] = alpha[y * width + x];
                }
            }
            return encodePng(width, height, 8, alpha ? 6 : 2, scanlines);
        }

        // Default: RGB (3 channels)
        const ch = csInfo.channels === 3 ? 3 : 3;
        const srcRowBytes = Math.ceil((width * ch * bpc) / 8);
        const invR = decodeArr && decodeArr[0] > decodeArr[1];
        const invG = decodeArr && decodeArr[2] > decodeArr[3];
        const invB = decodeArr && decodeArr[4] > decodeArr[5];

        if (!alpha && !colorKeyMask && bpc === 8 && !invR && !invG && !invB) {
            const stride = 1 + width * 3;
            const scanlines = new Uint8Array(height * stride);
            for (let y = 0; y < height; y++) {
                const dst = y * stride;
                scanlines[dst] = 0;
                const srcOff = y * srcRowBytes;
                if (srcOff < rawBytes.length) {
                    const copyLen = Math.min(width * 3, rawBytes.length - srcOff);
                    scanlines.set(rawBytes.subarray(srcOff, srcOff + copyLen), dst + 1);
                }
            }
            return encodePng(width, height, 8, 2, scanlines);
        }

        const outCh = (alpha || colorKeyMask) ? 4 : 3;
        const stride = 1 + width * outCh;
        const scanlines = new Uint8Array(height * stride);
        for (let y = 0; y < height; y++) {
            const dst = y * stride;
            scanlines[dst] = 0;
            const row = unpackRowSamples(rawBytes, y * srcRowBytes, width, 3, bpc);
            for (let x = 0; x < width; x++) {
                const s = x * 3;
                const r = invR ? (255 - row[s]) : row[s];
                const g = invG ? (255 - row[s + 1]) : row[s + 1];
                const b = invB ? (255 - row[s + 2]) : row[s + 2];
                const p = dst + 1 + x * outCh;
                scanlines[p] = r;
                scanlines[p + 1] = g;
                scanlines[p + 2] = b;
                if (outCh === 4) {
                    let a = alpha ? alpha[y * width + x] : 255;
                    if (colorKeyMask && colorKeyMask.length >= 6) {
                        if (row[s] >= colorKeyMask[0] && row[s] <= colorKeyMask[1] &&
                            row[s + 1] >= colorKeyMask[2] && row[s + 1] <= colorKeyMask[3] &&
                            row[s + 2] >= colorKeyMask[4] && row[s + 2] <= colorKeyMask[5]) {
                            a = 0;
                        }
                    }
                    scanlines[p + 3] = a;
                }
            }
        }
        return encodePng(width, height, 8, outCh === 4 ? 6 : 2, scanlines);
    }

    async function compositeJpegWithSMask(ctx, jpegBytes, smaskStream, width, height) {
        const jpegBlob = new Blob([jpegBytes], { type: 'image/jpeg' });
        const alpha = await decodeSMaskGray(ctx, smaskStream, width, height);

        let imgSource = null;
        let objUrl = null;
        try {
            if (typeof createImageBitmap === 'function') {
                imgSource = await createImageBitmap(jpegBlob);
            } else {
                objUrl = URL.createObjectURL(jpegBlob);
                imgSource = await new Promise((resolve, reject) => {
                    const img = new Image();
                    img.onload = () => resolve(img);
                    img.onerror = reject;
                    img.src = objUrl;
                });
            }

            const canvas = document.createElement('canvas');
            canvas.width = width;
            canvas.height = height;
            const c2d = canvas.getContext('2d');
            c2d.drawImage(imgSource, 0, 0, width, height);
            const imgData = c2d.getImageData(0, 0, width, height);
            const data = imgData.data;
            for (let i = 0; i < width * height; i++) {
                data[i * 4 + 3] = alpha[i];
            }
            c2d.putImageData(imgData, 0, 0);

            const pngBlob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
            if (!pngBlob) throw new Error('Canvas toBlob failed');
            return pngBlob;
        } finally {
            if (imgSource && typeof imgSource.close === 'function') imgSource.close();
            if (objUrl) URL.revokeObjectURL(objUrl);
        }
    }

    function wrapCcittAsTiff(ccittBytes, ctx, width, height, parmsDict) {
        const k = parmsDict ? getNumber(ctx, parmsDict, 'K', 0) : 0;
        const blackIs1 = parmsDict ? getBool(ctx, parmsDict, 'BlackIs1', false) : false;
        const compression = k < 0 ? 4 : 3; // Group 4 or Group 3
        const photometric = blackIs1 ? 1 : 0;

        // 8-byte header + IFD (2 + 9*12 + 4 = 114 bytes) = 122 bytes offset for strip data
        const numEntries = 9;
        const ifdOffset = 8;
        const dataOffset = ifdOffset + 2 + numEntries * 12 + 4;
        const out = new Uint8Array(dataOffset + ccittBytes.length);
        const dv = new DataView(out.buffer);

        // Little-endian TIFF header
        out[0] = 0x49; out[1] = 0x49; // 'II'
        dv.setUint16(2, 42, true);
        dv.setUint32(4, ifdOffset, true);

        let p = ifdOffset;
        dv.setUint16(p, numEntries, true);
        p += 2;

        const writeTag = (tag, type, count, val) => {
            dv.setUint16(p, tag, true);
            dv.setUint16(p + 2, type, true);
            dv.setUint32(p + 4, count, true);
            if (type === 3 && count === 1) {
                dv.setUint16(p + 8, val, true);
            } else {
                dv.setUint32(p + 8, val, true);
            }
            p += 12;
        };

        // Tags MUST be sorted ascending by tag ID
        writeTag(256, 4, 1, width);              // ImageWidth (LONG)
        writeTag(257, 4, 1, height);             // ImageLength (LONG)
        writeTag(258, 3, 1, 1);                  // BitsPerSample (SHORT)
        writeTag(259, 3, 1, compression);        // Compression (SHORT)
        writeTag(262, 3, 1, photometric);        // PhotometricInterpretation (SHORT)
        writeTag(273, 4, 1, dataOffset);         // StripOffsets (LONG)
        writeTag(277, 3, 1, 1);                  // SamplesPerPixel (SHORT)
        writeTag(278, 4, 1, height);             // RowsPerStrip (LONG)
        writeTag(279, 4, 1, ccittBytes.length);  // StripByteCounts (LONG)

        dv.setUint32(p, 0, true); // Next IFD = 0
        out.set(ccittBytes, dataOffset);
        return new Blob([out], { type: 'image/tiff' });
    }

    function detectJpxExt(bytes) {
        if (bytes.length >= 8 &&
            bytes[0] === 0x00 && bytes[1] === 0x00 && bytes[2] === 0x00 && bytes[3] === 0x0c &&
            bytes[4] === 0x6a && bytes[5] === 0x50 && bytes[6] === 0x20 && bytes[7] === 0x20) {
            return 'jp2';
        }
        if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0x4f && bytes[2] === 0xff && bytes[3] === 0x51) {
            return 'j2k';
        }
        return 'jp2';
    }

    // ============================================
    // Embedded Files Extraction (/Annots & /Names)
    // ============================================
    function guessExtAndCategory(filename, mimeHint = '') {
        const clean = stripPath(filename || '');
        const m = clean.match(/\.([a-zA-Z0-9]{1,8})$/);
        const ext = m ? m[1].toLowerCase() : '';
        if (ext === 'jpeg') return { ext: 'jpg', category: 'jpg', mime: 'image/jpeg' };
        if (ext === 'jpg') return { ext: 'jpg', category: 'jpg', mime: 'image/jpeg' };
        if (ext === 'png') return { ext: 'png', category: 'png', mime: 'image/png' };
        if (ext === 'jp2' || ext === 'j2k' || ext === 'jpx') return { ext, category: 'jp2', mime: 'image/jp2' };
        if (ext === 'tif' || ext === 'tiff') return { ext: 'tif', category: 'tif', mime: 'image/tiff' };
        if (ext === 'webp') return { ext: 'webp', category: 'other', mime: 'image/webp' };
        if (ext === 'gif') return { ext: 'gif', category: 'other', mime: 'image/gif' };
        if (ext === 'bmp') return { ext: 'bmp', category: 'other', mime: 'image/bmp' };
        return { ext: ext || 'bin', category: 'other', mime: mimeHint || 'application/octet-stream' };
    }

    async function extractEmbeddedFileSpec(ctx, fsObj, pageNum, orderInPage, seenStreamRefs) {
        const fsDict = lookup(ctx, fsObj);
        if (!(fsDict instanceof PDFLib.PDFDict)) return null;

        const efDict = lookup(ctx, fsDict.get(PDFLib.PDFName.of('EF')));
        if (!(efDict instanceof PDFLib.PDFDict)) return null;

        const streamRef = efDict.get(PDFLib.PDFName.of('UF')) || efDict.get(PDFLib.PDFName.of('F'));
        const stream = lookup(ctx, streamRef);
        if (!stream) return null;

        const rk = refKey(streamRef);
        if (rk && seenStreamRefs.has(rk)) return null;
        if (rk) seenStreamRefs.add(rk);

        const rawName = decodePdfStringObj(ctx, fsDict.get(PDFLib.PDFName.of('UF')))
            || decodePdfStringObj(ctx, fsDict.get(PDFLib.PDFName.of('F')))
            || null;

        const bytes = await decodeNonImageStream(ctx, stream);
        const info = guessExtAndCategory(rawName || 'attachment.bin');
        const blob = new Blob([bytes], { type: info.mime });

        return {
            kind: 'attachment',
            ext: info.ext,
            category: info.category,
            mime: info.mime,
            blob,
            size: blob.size,
            width: 0,
            height: 0,
            colorSpace: '첨부파일',
            filterLabel: 'EmbeddedFile',
            pageNum,
            orderInPage,
            inferredBaseName: rawName ? sanitizeFilenamePart(stripPath(rawName)) : null,
            inferenceSource: rawName ? '첨부파일명' : null,
            refKey: rk,
            isDuplicateRef: false,
            occurrenceCount: 1,
            pages: pageNum ? [pageNum] : [],
        };
    }

    // ============================================
    // Main PDF Extractor
    // ============================================
    async function extractFromPdf(file, options = {}, hooks = {}) {
        const arrayBuffer = await file.arrayBuffer();
        let pdfDoc;
        try {
            pdfDoc = await PDFLib.PDFDocument.load(arrayBuffer, {
                updateMetadata: false,
                ignoreEncryption: false,
            });
        } catch (err) {
            const msg = String(err?.message || err || '');
            if (/encrypted/i.test(msg)) {
                throw new Error(`"${file.name}" 파일은 암호화되어 있어 이미지 스트림을 직접 추출할 수 없습니다. 암호를 해제한 뒤 다시 시도해 주세요.`);
            }
            throw new Error(`"${file.name}" PDF 분석 실패: ${msg}`);
        }

        if (pdfDoc.isEncrypted) {
            throw new Error(`"${file.name}" 파일은 암호화되어 있어 추출할 수 없습니다.`);
        }

        const ctx = pdfDoc.context;
        const pages = pdfDoc.getPages();
        const totalPages = pages.length;
        const pageRefMap = buildPageRefMap(pdfDoc);
        const pageBookmarks = extractOutlinesMap(pdfDoc, pageRefMap);
        const figureAltMap = extractFigureAltMap(pdfDoc, pageRefMap);

        const rawItems = [];
        const consumedMaskRefs = new Set();
        const seenAttachmentStreamRefs = new Set();

        const collectContentStreamsBytes = async (contentsVal) => {
            const resolved = lookup(ctx, contentsVal);
            if (!resolved) return new Uint8Array(0);
            if (resolved instanceof PDFLib.PDFArray) {
                const chunks = [];
                for (let i = 0; i < resolved.size(); i++) {
                    const s = lookup(ctx, resolved.get(i));
                    if (s) {
                        chunks.push(await decodeNonImageStream(ctx, s));
                        chunks.push(new Uint8Array([0x20])); // space separator
                    }
                }
                const total = chunks.reduce((a, c) => a + c.length, 0);
                const merged = new Uint8Array(total);
                let p = 0;
                for (const c of chunks) {
                    merged.set(c, p);
                    p += c.length;
                }
                return merged;
            }
            return decodeNonImageStream(ctx, resolved);
        };

        const walkResourcesAndContents = async (contentsBytes, resourcesDict, pageNum, pageEntries, seenKeyInPage, visitedForms) => {
            const xobjectDict = resourcesDict
                ? lookup(ctx, resourcesDict.get(PDFLib.PDFName.of('XObject')))
                : null;

            if (contentsBytes && contentsBytes.length > 0 && xobjectDict instanceof PDFLib.PDFDict) {
                const events = parseContentDoEvents(contentsBytes);
                for (const ev of events) {
                    const xRef = xobjectDict.get(PDFLib.PDFName.of(ev.resName));
                    const xObj = lookup(ctx, xRef);
                    if (!xObj || !xObj.dict) continue;

                    const subtype = getNameStr(ctx, xObj.dict, 'Subtype');
                    const rk = refKey(xRef);

                    if (subtype === 'Form') {
                        if (rk && visitedForms.has(rk)) continue;
                        if (rk) visitedForms.add(rk);
                        const formRes = lookup(ctx, xObj.dict.get(PDFLib.PDFName.of('Resources'))) || resourcesDict;
                        const formBytes = await decodeNonImageStream(ctx, xObj);
                        await walkResourcesAndContents(formBytes, formRes, pageNum, pageEntries, seenKeyInPage, visitedForms);
                    } else if (subtype === 'Image') {
                        const pageLocalKey = rk ? `ref:${rk}` : `name:${ev.resName}:${pageEntries.length}`;
                        if (rk) seenKeyInPage.add(rk);
                        pageEntries.push({
                            refKey: rk,
                            stream: xObj,
                            resName: ev.resName,
                            mcid: ev.mcid,
                            pageNum,
                            localKey: pageLocalKey,
                        });
                    }
                }
            }

            // Fallback: check any Image XObjects in dictionary not referenced via parsed Do
            if (xobjectDict instanceof PDFLib.PDFDict) {
                for (const [nameKey, xRef] of xobjectDict.entries()) {
                    const rk = refKey(xRef);
                    if (rk && seenKeyInPage.has(rk)) continue;
                    const xObj = lookup(ctx, xRef);
                    if (!xObj || !xObj.dict) continue;
                    const subtype = getNameStr(ctx, xObj.dict, 'Subtype');
                    if (subtype === 'Image') {
                        if (rk) seenKeyInPage.add(rk);
                        pageEntries.push({
                            refKey: rk,
                            stream: xObj,
                            resName: nameKey.decodeText(),
                            mcid: null,
                            pageNum,
                            localKey: rk || `dict:${nameKey.decodeText()}`,
                        });
                    } else if (subtype === 'Form' && (!rk || !visitedForms.has(rk))) {
                        if (rk) visitedForms.add(rk);
                        const formRes = lookup(ctx, xObj.dict.get(PDFLib.PDFName.of('Resources'))) || resourcesDict;
                        const formBytes = await decodeNonImageStream(ctx, xObj);
                        await walkResourcesAndContents(formBytes, formRes, pageNum, pageEntries, seenKeyInPage, visitedForms);
                    }
                }
            }
        };

        // Pass 1: Collect image entries & attachments per page
        const perPageCandidates = [];
        for (let pIdx = 0; pIdx < totalPages; pIdx++) {
            if (hooks.throwIfCancelled) hooks.throwIfCancelled();
            const pageNum = pIdx + 1;
            if (hooks.onProgress) {
                hooks.onProgress(`${file.name} — ${pageNum}/${totalPages}쪽 스캔 중...`, Math.round((pageNum / totalPages) * 45));
            }
            if (pIdx % 3 === 0) await yieldToUI();

            const page = pages[pIdx];
            const pageNode = page.node;
            const resources = lookup(ctx, pageNode.get(PDFLib.PDFName.of('Resources')));
            const contentsBytes = await collectContentStreamsBytes(pageNode.get(PDFLib.PDFName.of('Contents')));

            const pageEntries = [];
            const seenKeyInPage = new Set();
            const visitedForms = new Set();
            await walkResourcesAndContents(contentsBytes, resources, pageNum, pageEntries, seenKeyInPage, visitedForms);

            // Track SMask / Mask stream refs so we don't emit them as standalone images
            for (const entry of pageEntries) {
                const sDict = entry.stream.dict;
                const smRef = sDict.get(PDFLib.PDFName.of('SMask'));
                const smKey = refKey(smRef);
                if (smKey) consumedMaskRefs.add(smKey);
                const mRef = sDict.get(PDFLib.PDFName.of('Mask'));
                const mKey = refKey(mRef);
                if (mKey) consumedMaskRefs.add(mKey);
            }

            // Page /Annots FileAttachment
            const pageAttachments = [];
            const annots = lookup(ctx, pageNode.get(PDFLib.PDFName.of('Annots')));
            if (annots instanceof PDFLib.PDFArray) {
                for (let a = 0; a < annots.size(); a++) {
                    const annot = lookup(ctx, annots.get(a));
                    if (!(annot instanceof PDFLib.PDFDict)) continue;
                    if (getNameStr(ctx, annot, 'Subtype') === 'FileAttachment') {
                        const att = await extractEmbeddedFileSpec(
                            ctx,
                            annot.get(PDFLib.PDFName.of('FS')),
                            pageNum,
                            pageEntries.length + pageAttachments.length + 1,
                            seenAttachmentStreamRefs
                        );
                        if (att) pageAttachments.push(att);
                    }
                }
            }

            perPageCandidates.push({ pageNum, pageEntries, pageAttachments });
        }

        // Pass 2: Extract image payloads & infer names
        const firstSeenByRef = new Map(); // refKey -> item
        const totalEst = perPageCandidates.reduce((s, p) => s + p.pageEntries.length + p.pageAttachments.length, 0) || 1;
        let processedCount = 0;

        for (const pageBundle of perPageCandidates) {
            const { pageNum, pageEntries, pageAttachments } = pageBundle;
            // Filter out streams that are strictly used as SMask/Mask for another image
            const primaryEntries = pageEntries.filter(e => !(e.refKey && consumedMaskRefs.has(e.refKey)));
            const nonMaskCountOnPage = primaryEntries.length;
            let orderInPage = 0;

            for (const entry of primaryEntries) {
                if (hooks.throwIfCancelled) hooks.throwIfCancelled();
                processedCount++;
                if (hooks.onProgress) {
                    hooks.onProgress(
                        `${file.name} — 이미지 추출 중 (${processedCount}/${totalEst})...`,
                        45 + Math.round((processedCount / totalEst) * 50)
                    );
                }
                if (processedCount % 4 === 0) await yieldToUI();

                orderInPage++;

                // If same indirect PDFRef already extracted, clone lightweight metadata reference or skip
                if (entry.refKey && firstSeenByRef.has(entry.refKey)) {
                    const orig = firstSeenByRef.get(entry.refKey);
                    orig.occurrenceCount += 1;
                    if (!orig.pages.includes(pageNum)) orig.pages.push(pageNum);

                    rawItems.push({
                        ...orig,
                        pageNum,
                        orderInPage,
                        isDuplicateRef: true,
                        duplicateOfPage: orig.pageNum,
                        occurrenceCount: 1,
                        pages: [pageNum],
                    });
                    continue;
                }

                const stream = entry.stream;
                const dict = stream.dict;
                const width = getNumber(ctx, dict, 'Width', 0);
                const height = getNumber(ctx, dict, 'Height', 0);
                const smaskObj = lookup(ctx, dict.get(PDFLib.PDFName.of('SMask')));
                const smaskStream = (smaskObj && smaskObj.dict && getNameStr(ctx, smaskObj.dict, 'Subtype') === 'Image')
                    ? smaskObj : null;

                let { bytes, codec, codecParms, filters } = await peelTransportFilters(ctx, stream);
                let blob = null;
                let ext = 'png';
                let category = 'png';
                let mime = 'image/png';
                let filterLabel = filters.length > 0 ? filters.join(' → ') : 'Raw';

                if (codec === 'DCTDecode') {
                    if (smaskStream) {
                        try {
                            blob = await compositeJpegWithSMask(ctx, bytes, smaskStream, width, height);
                            ext = 'png';
                            category = 'png';
                            mime = 'image/png';
                            filterLabel = 'DCT+SMask → PNG';
                        } catch (_) {
                            blob = new Blob([bytes], { type: 'image/jpeg' });
                            ext = 'jpg';
                            category = 'jpg';
                            mime = 'image/jpeg';
                        }
                    } else {
                        blob = new Blob([bytes], { type: 'image/jpeg' });
                        ext = 'jpg';
                        category = 'jpg';
                        mime = 'image/jpeg';
                        filterLabel = 'DCTDecode (무손실 원본)';
                    }
                } else if (codec === 'JPXDecode') {
                    ext = detectJpxExt(bytes);
                    category = 'jp2';
                    mime = 'image/jp2';
                    blob = new Blob([bytes], { type: mime });
                    filterLabel = 'JPXDecode (원본)';
                } else if (codec === 'CCITTFaxDecode') {
                    ext = 'tif';
                    category = 'tif';
                    mime = 'image/tiff';
                    blob = wrapCcittAsTiff(bytes, ctx, width, height, codecParms);
                    filterLabel = 'CCITTFax → TIFF';
                } else if (codec === 'JBIG2Decode') {
                    ext = 'jb2';
                    category = 'other';
                    mime = 'application/octet-stream';
                    blob = new Blob([bytes], { type: mime });
                    filterLabel = 'JBIG2Decode';
                } else {
                    blob = await buildPngFromRawImage(ctx, stream, bytes, smaskStream);
                    ext = 'png';
                    category = 'png';
                    mime = 'image/png';
                    filterLabel = smaskStream ? `${filterLabel}+SMask → PNG` : `${filterLabel} → PNG`;
                }

                // Filename Inference Priority
                let inferredBaseName = null;
                let inferenceSource = null;
                let inferredFromBookmark = null;

                // 2. /OPI
                const opiDict = lookup(ctx, dict.get(PDFLib.PDFName.of('OPI')));
                if (opiDict instanceof PDFLib.PDFDict) {
                    const vDict = lookup(ctx, opiDict.get(PDFLib.PDFName.of('1.3')))
                        || lookup(ctx, opiDict.get(PDFLib.PDFName.of('2.0')));
                    if (vDict instanceof PDFLib.PDFDict) {
                        const opiF = decodePdfStringObj(ctx, vDict.get(PDFLib.PDFName.of('F')));
                        if (opiF && isMeaningfulImageName(opiF, true)) {
                            inferredBaseName = stripPath(opiF);
                            inferenceSource = 'OPI 메타';
                        }
                    }
                }

                // 3. XObject /Metadata XMP
                if (!inferredBaseName) {
                    const metaStream = lookup(ctx, dict.get(PDFLib.PDFName.of('Metadata')));
                    if (metaStream && metaStream.dict) {
                        try {
                            const metaBytes = await decodeNonImageStream(ctx, metaStream);
                            const xmlText = new TextDecoder('utf-8', { fatal: false }).decode(metaBytes);
                            const xmpName = inferFromXmpXml(xmlText);
                            if (xmpName) {
                                inferredBaseName = xmpName;
                                inferenceSource = 'XMP 메타';
                            }
                        } catch (_) {}
                    }
                }

                // 4. Raw JPEG APP1 EXIF / APP1 XMP / APP13 IPTC
                if (!inferredBaseName && codec === 'DCTDecode') {
                    const jpgMetaName = inferFromJpegHeaders(bytes);
                    if (jpgMetaName) {
                        inferredBaseName = jpgMetaName;
                        inferenceSource = 'EXIF/XMP';
                    }
                }

                // 5. StructTree <Figure> /Alt
                if (!inferredBaseName && entry.mcid !== null) {
                    const altName = figureAltMap.get(`${pageNum}:${entry.mcid}`);
                    if (altName) {
                        inferredBaseName = stripPath(altName);
                        inferenceSource = '구조태그';
                    }
                }

                // 6. Meaningful XObject /Name or Resource Key
                if (!inferredBaseName) {
                    const objName = getNameStr(ctx, dict, 'Name');
                    const candidates = [objName, entry.resName].filter(Boolean);
                    for (const cand of candidates) {
                        if (isMeaningfulImageName(cand, true)) {
                            inferredBaseName = stripPath(cand);
                            inferenceSource = '리소스명';
                            break;
                        }
                    }
                }

                // 7. Page /Outlines Bookmark (stored separately so "북마크 추정 포함" toggle works dynamically!)
                const bmTitle = pageBookmarks.get(pageNum);
                if (bmTitle && (KNOWN_EXT_REGEX.test(bmTitle) || nonMaskCountOnPage === 1)) {
                    const cleanBm = sanitizeFilenamePart(stripPath(bmTitle));
                    if (cleanBm && cleanBm.length >= 2) {
                        inferredFromBookmark = cleanBm;
                    }
                }

                const csInfo = getBool(ctx, dict, 'ImageMask', false)
                    ? { kind: 'Mask (1-bit)' }
                    : resolveColorSpace(ctx, dict.get(PDFLib.PDFName.of('ColorSpace')));

                const item = {
                    kind: 'image',
                    ext,
                    category,
                    mime,
                    blob,
                    size: blob.size,
                    width,
                    height,
                    colorSpace: smaskStream ? `${csInfo.kind}+Alpha` : csInfo.kind,
                    filterLabel,
                    pageNum,
                    orderInPage,
                    inferredBaseName: inferredBaseName ? sanitizeFilenamePart(inferredBaseName) : null,
                    inferenceSource,
                    inferredFromBookmark,
                    refKey: entry.refKey,
                    isDuplicateRef: false,
                    occurrenceCount: 1,
                    pages: [pageNum],
                };

                if (entry.refKey) firstSeenByRef.set(entry.refKey, item);
                rawItems.push(item);
            }

            // Append page FileAttachment items
            for (const att of pageAttachments) {
                orderInPage++;
                att.orderInPage = orderInPage;
                rawItems.push(att);
            }
        }

        // Document-level /Names -> /EmbeddedFiles
        const namesDict = lookup(ctx, pdfDoc.catalog.get(PDFLib.PDFName.of('Names')));
        if (namesDict instanceof PDFLib.PDFDict) {
            const efTree = lookup(ctx, namesDict.get(PDFLib.PDFName.of('EmbeddedFiles')));
            if (efTree instanceof PDFLib.PDFDict) {
                const docFiles = [];
                walkNameTree(ctx, efTree, (treeName, fsRef) => {
                    docFiles.push({ treeName, fsRef });
                });
                let attachSeq = 0;
                for (const df of docFiles) {
                    if (hooks.throwIfCancelled) hooks.throwIfCancelled();
                    attachSeq++;
                    const att = await extractEmbeddedFileSpec(ctx, df.fsRef, null, attachSeq, seenAttachmentStreamRefs);
                    if (att) {
                        if (!att.inferredBaseName && df.treeName) {
                            att.inferredBaseName = sanitizeFilenamePart(stripPath(df.treeName));
                            att.inferenceSource = '첨부파일명';
                        }
                        rawItems.push(att);
                    }
                }
            }
        }

        return {
            totalPages,
            items: rawItems,
        };
    }

    // ============================================
    // Fast ZIP Archive Extraction Support
    // ============================================
    async function extractFromZip(file, hooks = {}) {
        const arrayBuffer = await file.arrayBuffer();
        const zip = await JSZip.loadAsync(arrayBuffer);
        const entries = [];
        zip.forEach((relativePath, zipEntry) => {
            if (!zipEntry.dir) entries.push({ relativePath, zipEntry });
        });

        const items = [];
        for (let i = 0; i < entries.length; i++) {
            if (hooks.throwIfCancelled) hooks.throwIfCancelled();
            const { relativePath, zipEntry } = entries[i];
            if (hooks.onProgress) {
                hooks.onProgress(`${file.name} — ZIP 항목 추출 중 (${i + 1}/${entries.length})...`, Math.round(((i + 1) / Math.max(1, entries.length)) * 100));
            }
            if (i % 5 === 0) await yieldToUI();

            const rawName = stripPath(relativePath);
            const info = guessExtAndCategory(rawName);
            const u8 = await zipEntry.async('uint8array');
            const blob = new Blob([u8], { type: info.mime });

            items.push({
                kind: info.category === 'other' ? 'attachment' : 'image',
                ext: info.ext,
                category: info.category,
                mime: info.mime,
                blob,
                size: blob.size,
                width: 0,
                height: 0,
                colorSpace: 'ZIP 원본',
                filterLabel: 'ZIP Entry',
                pageNum: null,
                orderInPage: i + 1,
                inferredBaseName: sanitizeFilenamePart(rawName),
                inferenceSource: 'ZIP 원본명',
                inferredFromBookmark: null,
                refKey: null,
                isDuplicateRef: false,
                occurrenceCount: 1,
                pages: [],
            });
        }

        return {
            totalPages: 0,
            items,
        };
    }

    // ============================================
    // Naming & Deduplication Resolver
    // ============================================
    function resolveFilenames(items, namingOpts = {}) {
        const {
            inferNames = true,
            useBookmarks = true,
            serialFormat = 'full', // 'full' | 'short'
        } = namingOpts;

        // Calculate padding widths per source file
        const maxPerFile = new Map();
        for (const item of items) {
            const st = maxPerFile.get(item.sourceId) || { maxPage: 1, maxOrder: 1 };
            if (item.pageNum && item.pageNum > st.maxPage) st.maxPage = item.pageNum;
            if (item.orderInPage && item.orderInPage > st.maxOrder) st.maxOrder = item.orderInPage;
            maxPerFile.set(item.sourceId, st);
        }

        const pad = (n, maxVal, minDigits) => String(n).padStart(Math.max(minDigits, String(maxVal).length), '0');

        const usedNamesLower = new Set();

        for (const item of items) {
            const st = maxPerFile.get(item.sourceId) || { maxPage: 1, maxOrder: 1 };
            const pageDigits = Math.max(3, String(Math.max(item.sourceTotalPages || 1, st.maxPage)).length);
            const orderDigits = Math.max(2, String(st.maxOrder).length);
            const pageStr = item.pageNum ? pad(item.pageNum, Math.max(item.sourceTotalPages || 1, st.maxPage), pageDigits) : null;
            const orderStr = pad(item.orderInPage || 1, st.maxOrder, orderDigits);

            const serialFilename = (() => {
                if (item.pageNum) {
                    return serialFormat === 'short'
                        ? `p${pageStr}_${orderStr}.${item.ext}`
                        : `${item.sourceBaseName}_p${pageStr}_${orderStr}.${item.ext}`;
                }
                return serialFormat === 'short'
                    ? `attach_${orderStr}.${item.ext}`
                    : `${item.sourceBaseName}_attach_${orderStr}.${item.ext}`;
            })();

            let candidateName = serialFilename;
            let activeSource = '일련번호';
            let isInferred = false;

            if (item.customName) {
                candidateName = sanitizeFilenamePart(item.customName);
                if (!/\.[a-zA-Z0-9]{1,8}$/.test(candidateName)) {
                    candidateName += `.${item.ext}`;
                }
                activeSource = '직접 수정';
                isInferred = true;
            } else if (inferNames) {
                if (item.inferredBaseName) {
                    candidateName = item.kind === 'attachment'
                        ? (/\.[a-zA-Z0-9]{1,8}$/.test(item.inferredBaseName) ? item.inferredBaseName : `${item.inferredBaseName}.${item.ext}`)
                        : alignExtension(item.inferredBaseName, item.ext);
                    activeSource = item.inferenceSource || '메타데이터';
                    isInferred = true;
                } else if (useBookmarks && item.inferredFromBookmark) {
                    candidateName = alignExtension(item.inferredFromBookmark, item.ext);
                    activeSource = '북마크';
                    isInferred = true;
                }
            }

            // Collision disambiguation (case-insensitive for Windows/ZIP safety)
            const folderPrefix = item._folderPrefix ? `${item._folderPrefix}/` : '';
            const splitExt = (fn) => {
                const idx = fn.lastIndexOf('.');
                return idx > 0 ? [fn.slice(0, idx), fn.slice(idx)] : [fn, ''];
            };

            let finalName = candidateName;
            if (usedNamesLower.has((folderPrefix + finalName).toLowerCase())) {
                const [stem, extDot] = splitExt(candidateName);
                const tag = item.pageNum ? `_p${pageStr}_${orderStr}` : `_a${orderStr}`;
                const withLoc = `${stem}${tag}${extDot}`;
                if (!usedNamesLower.has((folderPrefix + withLoc).toLowerCase())) {
                    finalName = withLoc;
                } else {
                    let dupIdx = 2;
                    while (usedNamesLower.has((folderPrefix + `${stem}${tag}_(${dupIdx})${extDot}`).toLowerCase())) {
                        dupIdx++;
                    }
                    finalName = `${stem}${tag}_(${dupIdx})${extDot}`;
                }
            }

            usedNamesLower.add((folderPrefix + finalName).toLowerCase());
            item.outputName = finalName;
            item.activeSource = activeSource;
            item.isInferred = isInferred;
        }
    }

    // ============================================
    // Strip Selected Images & Attachments from PDF
    // ============================================
    async function stripImagesFromPdf(file, targetItems = [], hooks = {}) {
        if (hooks.onProgress) hooks.onProgress(`${file.name} — PDF 원본 읽는 중...`, 10);
        const arrayBuffer = await file.arrayBuffer();
        let pdfDoc;
        try {
            pdfDoc = await PDFLib.PDFDocument.load(arrayBuffer, {
                updateMetadata: false,
                ignoreEncryption: false,
            });
        } catch (err) {
            const msg = String(err?.message || err || '');
            if (/encrypted/i.test(msg)) {
                throw new Error(`"${file.name}" 파일은 암호화되어 있어 이미지를 제거할 수 없습니다.`);
            }
            throw new Error(`"${file.name}" PDF 로드 실패: ${msg}`);
        }

        if (pdfDoc.isEncrypted) {
            throw new Error(`"${file.name}" 파일은 암호화되어 있어 처리할 수 없습니다.`);
        }

        const ctx = pdfDoc.context;
        const imageRefKeys = new Set();
        const attachRefKeys = new Set();
        for (const it of targetItems) {
            if (!it || !it.refKey) continue;
            if (it.kind === 'attachment') attachRefKeys.add(it.refKey);
            else imageRefKeys.add(it.refKey);
        }

        if (hooks.throwIfCancelled) hooks.throwIfCancelled();
        if (hooks.onProgress) hooks.onProgress(`${file.name} — 이미지 리소스 정리 중...`, 35);

        // Index actual indirect PDFRef instances by key
        const refByKey = new Map();
        for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
            const rk = refKey(ref);
            if (rk) refByKey.set(rk, { ref, obj });
        }

        // Collect SMask / Mask / Metadata refs still used by kept images
        const keptDependencyRefs = new Set();
        for (const [rk, entry] of refByKey.entries()) {
            const obj = entry.obj;
            if (!obj || !obj.dict) continue;
            if (getNameStr(ctx, obj.dict, 'Subtype') !== 'Image') continue;
            if (imageRefKeys.has(rk)) continue;

            for (const depName of ['SMask', 'Mask', 'Metadata']) {
                const depVal = obj.dict.get(PDFLib.PDFName.of(depName));
                const depRk = refKey(depVal);
                if (depRk) keptDependencyRefs.add(depRk);
            }
        }

        let strippedCount = 0;
        const candidateDeleteRefs = new Set();

        for (const rk of imageRefKeys) {
            if (hooks.throwIfCancelled) hooks.throwIfCancelled();
            const entry = refByKey.get(rk);
            if (!entry || !entry.obj || !entry.obj.dict) continue;

            for (const depName of ['SMask', 'Mask', 'Metadata']) {
                const depVal = entry.obj.dict.get(PDFLib.PDFName.of(depName));
                const depRk = refKey(depVal);
                if (depRk) candidateDeleteRefs.add(depRk);
            }

            // Replace image XObject in-place with an empty 0-byte Form XObject
            // so page /Contents ('/ImX Do'), layout, text, tables, and page numbers stay intact.
            const emptyForm = ctx.stream(new Uint8Array(0), {
                Type: 'XObject',
                Subtype: 'Form',
                BBox: [0, 0, 1, 1],
            });
            ctx.assign(entry.ref, emptyForm);
            strippedCount++;
        }

        // Delete unreferenced SMask / Mask / Metadata objects
        for (const depRk of candidateDeleteRefs) {
            if (keptDependencyRefs.has(depRk) || imageRefKeys.has(depRk)) continue;
            const depEntry = refByKey.get(depRk);
            if (depEntry) ctx.delete(depEntry.ref);
        }

        // Strip selected embedded attachments from page /Annots and catalog /Names -> /EmbeddedFiles
        if (attachRefKeys.size > 0) {
            const pages = pdfDoc.getPages();
            for (const page of pages) {
                const annotsVal = page.node.get(PDFLib.PDFName.of('Annots'));
                const annots = lookup(ctx, annotsVal);
                if (!(annots instanceof PDFLib.PDFArray)) continue;

                const keptAnnots = [];
                let changed = false;
                for (let i = 0; i < annots.size(); i++) {
                    const annotItem = annots.get(i);
                    const annotDict = lookup(ctx, annotItem);
                    let removeThis = false;
                    if (annotDict instanceof PDFLib.PDFDict && getNameStr(ctx, annotDict, 'Subtype') === 'FileAttachment') {
                        const fsRef = annotDict.get(PDFLib.PDFName.of('FS'));
                        const fsDict = lookup(ctx, fsRef);
                        if (fsDict instanceof PDFLib.PDFDict) {
                            const efDict = lookup(ctx, fsDict.get(PDFLib.PDFName.of('EF')));
                            if (efDict instanceof PDFLib.PDFDict) {
                                const streamRef = efDict.get(PDFLib.PDFName.of('UF')) || efDict.get(PDFLib.PDFName.of('F'));
                                const streamRk = refKey(streamRef);
                                if (streamRk && attachRefKeys.has(streamRk)) {
                                    removeThis = true;
                                    changed = true;
                                    strippedCount++;
                                    const sEntry = refByKey.get(streamRk);
                                    if (sEntry) ctx.delete(sEntry.ref);
                                    const fsRk = refKey(fsRef);
                                    if (fsRk && refByKey.has(fsRk)) ctx.delete(refByKey.get(fsRk).ref);
                                    const aRk = refKey(annotItem);
                                    if (aRk && refByKey.has(aRk)) ctx.delete(refByKey.get(aRk).ref);
                                }
                            }
                        }
                    }
                    if (!removeThis) keptAnnots.push(annotItem);
                }

                if (changed) {
                    if (keptAnnots.length === 0) {
                        page.node.delete(PDFLib.PDFName.of('Annots'));
                    } else {
                        const newArr = PDFLib.PDFArray.withContext(ctx);
                        for (const a of keptAnnots) newArr.push(a);
                        page.node.set(PDFLib.PDFName.of('Annots'), newArr);
                    }
                }
            }

            const namesDict = lookup(ctx, pdfDoc.catalog.get(PDFLib.PDFName.of('Names')));
            if (namesDict instanceof PDFLib.PDFDict) {
                const efTree = lookup(ctx, namesDict.get(PDFLib.PDFName.of('EmbeddedFiles')));
                if (efTree instanceof PDFLib.PDFDict) {
                    const pruneEfTree = (node, visited = new Set()) => {
                        if (!(node instanceof PDFLib.PDFDict)) return;
                        const namesArr = lookup(ctx, node.get(PDFLib.PDFName.of('Names')));
                        if (namesArr instanceof PDFLib.PDFArray) {
                            const newNames = PDFLib.PDFArray.withContext(ctx);
                            let changed = false;
                            for (let i = 0; i + 1 < namesArr.size(); i += 2) {
                                const nameObj = namesArr.get(i);
                                const fsRef = namesArr.get(i + 1);
                                const fsDict = lookup(ctx, fsRef);
                                let removeEntry = false;
                                if (fsDict instanceof PDFLib.PDFDict) {
                                    const efDict = lookup(ctx, fsDict.get(PDFLib.PDFName.of('EF')));
                                    if (efDict instanceof PDFLib.PDFDict) {
                                        const streamRef = efDict.get(PDFLib.PDFName.of('UF')) || efDict.get(PDFLib.PDFName.of('F'));
                                        const streamRk = refKey(streamRef);
                                        if (streamRk && attachRefKeys.has(streamRk)) {
                                            removeEntry = true;
                                            changed = true;
                                            strippedCount++;
                                            const sEntry = refByKey.get(streamRk);
                                            if (sEntry) ctx.delete(sEntry.ref);
                                            const fsRk = refKey(fsRef);
                                            if (fsRk && refByKey.has(fsRk)) ctx.delete(refByKey.get(fsRk).ref);
                                        }
                                    }
                                }
                                if (!removeEntry) {
                                    newNames.push(nameObj);
                                    newNames.push(fsRef);
                                }
                            }
                            if (changed) {
                                node.set(PDFLib.PDFName.of('Names'), newNames);
                            }
                        }
                        const kids = lookup(ctx, node.get(PDFLib.PDFName.of('Kids')));
                        if (kids instanceof PDFLib.PDFArray) {
                            for (let i = 0; i < kids.size(); i++) {
                                const kr = kids.get(i);
                                const krk = refKey(kr);
                                if (krk) {
                                    if (visited.has(krk)) continue;
                                    visited.add(krk);
                                }
                                pruneEfTree(lookup(ctx, kr), visited);
                            }
                        }
                    };
                    pruneEfTree(efTree);
                }
            }
        }

        if (hooks.throwIfCancelled) hooks.throwIfCancelled();
        if (hooks.onProgress) hooks.onProgress(`${file.name} — 경량 PDF 저장 중...`, 80);
        await yieldToUI();

        const outBytes = await pdfDoc.save({ useObjectStreams: true });
        const blob = new Blob([outBytes], { type: 'application/pdf' });
        return {
            blob,
            originalSize: file.size,
            strippedSize: outBytes.byteLength,
            removedCount: strippedCount,
        };
    }

    global.PdfExtractor = {
        extractFromPdf,
        extractFromZip,
        stripImagesFromPdf,
        resolveFilenames,
        sanitizeFilenamePart,
    };
})(window);
