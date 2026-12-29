// MUVERA FDE sparse/succinct codecs, Elias-Fano sorted arrays, QuadRankBitVec, RRRBitVec, and FLIX shard index.
import { BM25_BODY_MAX_WEIGHT, simpleStem, editDistLE, prepItemBm25, } from "./lexical.js";
import { dotFloat, decodeInt8B64, } from "./vectors-predicates.js";
import { inferItemHierarchyProfile } from "./hierarchy.js";
import { resolveItemCurriculumProfile } from "./curriculum.js";
export function buildMuveraProjectionTables(cfg = {}) {
    const dim = cfg.mrl_dim || 256;
    const reps = cfg.reps || 8;
    const ksim = cfg.ksim || 4;
    const proj = cfg.proj || 8;
    let state = (cfg.seed || 0x9E3779B9) >>> 0;
    function nextU32() {
        state = (state ^ ((state << 13) >>> 0)) >>> 0;
        state = (state ^ (state >>> 17)) >>> 0;
        state = (state ^ ((state << 5) >>> 0)) >>> 0;
        return state >>> 0;
    }
    const mask = proj - 1;
    const useMask = (proj & mask) === 0;
    const hMats = [];
    const sVecs = [];
    const pMaps = [];
    for (let r = 0; r < reps; r++) {
        const hr = [];
        for (let k = 0; k < ksim; k++) {
            const row = new Float32Array(dim);
            for (let j = 0; j < dim; j++)
                row[j] = nextU32() & 1 ? 1.0 : -1.0;
            hr.push(row);
        }
        hMats.push(hr);
        const sv = new Float32Array(dim);
        for (let j = 0; j < dim; j++)
            sv[j] = nextU32() & 1 ? 1.0 : -1.0;
        sVecs.push(sv);
        const pm = new Uint8Array(dim);
        for (let j = 0; j < dim; j++) {
            const rv = nextU32();
            pm[j] = useMask ? rv & mask : rv % proj;
        }
        pMaps.push(pm);
    }
    let meanVec = null;
    if (Array.isArray(cfg.mean_vec) && cfg.mean_vec.length === dim) {
        const mv = new Float32Array(dim);
        let hasNonZero = false;
        let allFinite = true;
        for (let j = 0; j < dim; j++) {
            const val = Number(cfg.mean_vec[j]);
            if (!Number.isFinite(val)) {
                allFinite = false;
                break;
            }
            if (Math.abs(val) > 1e-12)
                hasNonZero = true;
            mv[j] = val;
        }
        if (allFinite && hasNonZero)
            meanVec = mv;
    }
    const topPcs = [];
    if (Array.isArray(cfg.top_pcs)) {
        for (const rawPc of cfg.top_pcs) {
            if (!Array.isArray(rawPc) || rawPc.length !== dim)
                continue;
            const pc = new Float32Array(dim);
            let allFinite = true;
            let normSq = 0;
            for (let j = 0; j < dim; j++) {
                const val = Number(rawPc[j]);
                if (!Number.isFinite(val)) {
                    allFinite = false;
                    break;
                }
                pc[j] = val;
                normSq += val * val;
            }
            if (allFinite && normSq > 1e-12) {
                const inv = 1.0 / Math.sqrt(normSq);
                for (let j = 0; j < dim; j++)
                    pc[j] *= inv;
                topPcs.push(pc);
            }
        }
    }
    return { dim, reps, ksim, proj, nBuckets: 1 << ksim, fdeDim: reps * (1 << ksim) * proj, hMats, sVecs, pMaps, meanVec, topPcs };
}
export const MUVERA_SPARSE_K = 192;
export const FDE_SPARSE_ENCODING = "sparse_topk_i8_v1";
export const FDE_SUCCINCT_ENCODING = "sparse_ef_i8_v2";
export const FDE_ROUTER_SLAB_FORMAT = "fder_ef_i8_v2";
const FDE_ROUTER_MAGIC = [0x46, 0x44, 0x45, 0x52, 0x30, 0x32, 0x00, 0x00];
const FDE_BIN_VER_MASK = 0xf0;
const FDE_BIN_VER_EF2 = 0x20;
function base64ToBytes(b64) {
    const bin = atob(String(b64 || ""));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++)
        out[i] = bin.charCodeAt(i);
    return out;
}
function bytesToBase64(bytes) {
    let bin = "";
    for (let i = 0; i < bytes.length; i++)
        bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
}
export function encodeSuccinctSortedArray(sortedIdx, universe = 1024) {
    const k = sortedIdx?.length || 0;
    const U = Math.max(1, Math.floor(Number(universe) || 1024));
    if (k <= 0) {
        return { lowBits: 0, lowByteLen: 0, upperByteLen: 0, bytes: new Uint8Array(0) };
    }
    const ratio = Math.floor(U / k);
    const lowBits = ratio >= 1 ? Math.min(15, 31 - Math.clz32(ratio)) : 0;
    const lowMask = (1 << lowBits) - 1;
    const lowByteLen = (k * lowBits + 7) >>> 3;
    const lastVal = Math.min(U - 1, Math.max(0, Math.floor(Number(sortedIdx[k - 1]) || 0)));
    const maxUpperBit = (lastVal >>> lowBits) + k - 1;
    const upperByteLen = (maxUpperBit >>> 3) + 1;
    const out = new Uint8Array(lowByteLen + upperByteLen);
    if (lowBits > 0) {
        let bitBuf = 0;
        let bitCount = 0;
        let outPos = 0;
        for (let p = 0; p < k; p++) {
            const v = Math.min(U - 1, Math.max(0, Math.floor(Number(sortedIdx[p]) || 0)));
            bitBuf |= (v & lowMask) << bitCount;
            bitCount += lowBits;
            while (bitCount >= 8) {
                out[outPos++] = bitBuf & 0xff;
                bitBuf >>>= 8;
                bitCount -= 8;
            }
        }
        if (bitCount > 0 && outPos < lowByteLen) {
            out[outPos] = bitBuf & 0xff;
        }
    }
    for (let p = 0; p < k; p++) {
        const v = Math.min(U - 1, Math.max(0, Math.floor(Number(sortedIdx[p]) || 0)));
        const bitIdx = (v >>> lowBits) + p;
        out[lowByteLen + (bitIdx >>> 3)] |= 1 << (bitIdx & 7);
    }
    return { lowBits, lowByteLen, upperByteLen, bytes: out };
}
export function decodeSuccinctSortedArray(bytes, count, lowBits, offset = 0, maxByteEnd = -1, outArr = null) {
    const k = Math.max(0, Math.floor(Number(count) || 0));
    const out = outArr && outArr.length >= k ? outArr : new Uint16Array(k);
    if (k === 0)
        return out;
    const lb = Math.max(0, Math.min(15, Math.floor(Number(lowBits) || 0)));
    const lowByteLen = (k * lb + 7) >>> 3;
    const lowStart = offset;
    const upperStart = offset + lowByteLen;
    const byteEnd = maxByteEnd >= 0 ? Math.min(bytes.length, maxByteEnd) : bytes.length;
    const lowMask = (1 << lb) - 1;
    let bitBuf = 0;
    let bitCount = 0;
    let lowPtr = lowStart;
    let p = 0;
    for (let bytePtr = upperStart; bytePtr < byteEnd && p < k; bytePtr++) {
        let w = bytes[bytePtr];
        if (w === 0)
            continue;
        const baseBit = (bytePtr - upperStart) << 3;
        while (w !== 0 && p < k) {
            const lsb = w & -w;
            const bitInByte = 31 - Math.clz32(lsb);
            const q = (baseBit | bitInByte) - p;
            let lowVal = 0;
            if (lb > 0) {
                while (bitCount < lb && lowPtr < upperStart) {
                    bitBuf |= bytes[lowPtr++] << bitCount;
                    bitCount += 8;
                }
                lowVal = bitBuf & lowMask;
                bitBuf >>>= lb;
                bitCount -= lb;
            }
            out[p++] = (q << lb) | lowVal;
            w ^= lsb;
        }
    }
    return out;
}
function selectTopKSparseCoords(fdeVec, topK = MUVERA_SPARSE_K) {
    const n = fdeVec?.length || 0;
    if (!n)
        return null;
    const kCap = Math.max(1, Math.min(n, Math.floor(Number(topK) || MUVERA_SPARSE_K)));
    const heapAv = new Float64Array(kCap);
    const heapIdx = new Int32Array(kCap);
    const heapVal = new Float64Array(kCap);
    let count = 0;
    let heapified = false;
    const isWorseAt = (a, b) => (heapAv[a] < heapAv[b] || (heapAv[a] === heapAv[b] && heapIdx[a] > heapIdx[b]));
    const siftDown = (start, len) => {
        let i = start;
        const av = heapAv[i];
        const idx = heapIdx[i];
        const val = heapVal[i];
        const half = len >>> 1;
        while (i < half) {
            let minChild = (i << 1) + 1;
            const right = minChild + 1;
            if (right < len && isWorseAt(right, minChild))
                minChild = right;
            if (av < heapAv[minChild] || (av === heapAv[minChild] && idx >= heapIdx[minChild]))
                break;
            heapAv[i] = heapAv[minChild];
            heapIdx[i] = heapIdx[minChild];
            heapVal[i] = heapVal[minChild];
            i = minChild;
        }
        heapAv[i] = av;
        heapIdx[i] = idx;
        heapVal[i] = val;
    };
    for (let i = 0; i < n; i++) {
        const v = Number(fdeVec[i]) || 0;
        const av = Math.abs(v);
        if (av <= 1e-8)
            continue;
        if (count < kCap) {
            heapAv[count] = av;
            heapIdx[count] = i;
            heapVal[count] = v;
            count++;
        }
        else {
            if (!heapified) {
                for (let s = (kCap >>> 1) - 1; s >= 0; s--)
                    siftDown(s, kCap);
                heapified = true;
            }
            if (av > heapAv[0]) {
                heapAv[0] = av;
                heapIdx[0] = i;
                heapVal[0] = v;
                siftDown(0, kCap);
            }
        }
    }
    if (count === 0) {
        return {
            pickedIdx: new Int32Array([0]),
            qVals: new Int8Array([0]),
            scale: 0.0,
            dim: n,
        };
    }
    let pickedIdx;
    let pickedVal;
    if (!heapified) {
        pickedIdx = count === kCap ? heapIdx : heapIdx.subarray(0, count);
        pickedVal = count === kCap ? heapVal : heapVal.subarray(0, count);
    }
    else if (n <= 8192) {
        const nMaskWords = (n + 31) >>> 5;
        const mask = new Uint32Array(nMaskWords);
        for (let p = 0; p < kCap; p++) {
            const idx = heapIdx[p];
            mask[idx >>> 5] |= 1 << (idx & 31);
        }
        pickedIdx = new Int32Array(kCap);
        pickedVal = new Float64Array(kCap);
        let outPos = 0;
        for (let w = 0; w < nMaskWords; w++) {
            let word = mask[w] | 0;
            const base = w << 5;
            while (word !== 0) {
                const lsb = word & -word;
                const bit = 31 - Math.clz32(lsb);
                const idx = base | bit;
                pickedIdx[outPos] = idx;
                pickedVal[outPos] = Number(fdeVec[idx]) || 0;
                outPos++;
                word ^= lsb;
            }
        }
    }
    else {
        const order = new Int32Array(kCap);
        for (let p = 0; p < kCap; p++)
            order[p] = heapIdx[p];
        order.sort();
        pickedIdx = order;
        pickedVal = new Float64Array(kCap);
        for (let p = 0; p < kCap; p++)
            pickedVal[p] = Number(fdeVec[order[p]]) || 0;
    }
    const pickedLen = pickedIdx.length;
    let normSq = 0;
    for (let p = 0; p < pickedLen; p++) {
        const v = pickedVal[p];
        normSq += v * v;
    }
    const invNrm = 1 / (Math.sqrt(normSq) || 1.0);
    let maxAbs = 0;
    const unitVals = new Float32Array(pickedLen);
    for (let p = 0; p < pickedLen; p++) {
        const uv = pickedVal[p] * invNrm;
        unitVals[p] = uv;
        const au = Math.abs(uv);
        if (au > maxAbs)
            maxAbs = au;
    }
    const scale = maxAbs > 1e-12 ? maxAbs / 127.0 : 1.0 / 127.0;
    const qVals = new Int8Array(pickedLen);
    for (let p = 0; p < pickedLen; p++) {
        let q = Math.round(unitVals[p] / scale);
        if (q > 127)
            q = 127;
        else if (q < -127)
            q = -127;
        qVals[p] = q;
    }
    return { pickedIdx, qVals, scale, dim: n };
}
export function encodeSparseFde(fdeVec, topK = MUVERA_SPARSE_K) {
    const sel = selectTopKSparseCoords(fdeVec, topK);
    if (!sel)
        return null;
    const { pickedIdx, qVals, scale, dim } = sel;
    const pickedLen = pickedIdx.length;
    const idxBytes = new Uint8Array(pickedLen * 2);
    const idxView = new DataView(idxBytes.buffer);
    const valBytes = new Uint8Array(pickedLen);
    for (let p = 0; p < pickedLen; p++) {
        idxView.setUint16(p * 2, pickedIdx[p], true);
        valBytes[p] = qVals[p] & 0xff;
    }
    return {
        si: bytesToBase64(idxBytes),
        sv: bytesToBase64(valBytes),
        s: scale === 0 ? 0.0 : Number(scale.toFixed(8)),
        k: pickedLen,
        dim,
    };
}
export function packSparseFdeBinary(input, topK = MUVERA_SPARSE_K) {
    let pickedIdx;
    let qVals;
    let scale;
    let dim;
    if (input && typeof input === "object" && !Array.isArray(input) && !(input instanceof Float32Array) && !(input instanceof Float64Array)) {
        const parsed = input.idx && input.vals ? input : getParsedSparseEntry(input);
        if (!parsed)
            return null;
        pickedIdx = parsed.idx;
        qVals = parsed.vals;
        scale = Number(parsed.scale ?? 0);
        dim = Math.max(1, Math.floor(Number(parsed.dim || 1024)));
    }
    else {
        const sel = selectTopKSparseCoords(input, topK);
        if (!sel)
            return null;
        pickedIdx = sel.pickedIdx;
        qVals = sel.qVals;
        scale = sel.scale;
        dim = sel.dim;
    }
    if (!Number.isFinite(scale) || !Number.isFinite(dim) || dim <= 0 || dim > 0xffff)
        return null;
    const k = pickedIdx.length;
    const ef = encodeSuccinctSortedArray(pickedIdx, dim);
    const out = new Uint8Array(9 + k + ef.bytes.length);
    const view = new DataView(out.buffer);
    out[0] = FDE_BIN_VER_EF2 | (ef.lowBits & 0x0f);
    view.setUint16(1, k, true);
    view.setUint16(3, dim, true);
    view.setFloat32(5, scale, true);
    for (let p = 0; p < k; p++) {
        out[9 + p] = qVals[p] & 0xff;
    }
    out.set(ef.bytes, 9 + k);
    return out;
}
export function unpackSparseFdeBinary(rawBytes, offset = 0, byteLength = -1) {
    if (!rawBytes)
        return null;
    const bytes = rawBytes instanceof Uint8Array
        ? rawBytes
        : new Uint8Array(rawBytes.buffer || rawBytes, rawBytes.byteOffset || 0, rawBytes.byteLength || rawBytes.length || 0);
    const end = byteLength >= 0 ? Math.min(bytes.length, offset + byteLength) : bytes.length;
    if (end - offset < 9)
        return null;
    const flags = bytes[offset];
    if ((flags & FDE_BIN_VER_MASK) !== FDE_BIN_VER_EF2)
        return null;
    const lowBits = flags & 0x0f;
    const view = new DataView(bytes.buffer, bytes.byteOffset + offset, end - offset);
    const k = view.getUint16(1, true);
    const dim = Math.max(1, view.getUint16(3, true));
    const scale = view.getFloat32(5, true);
    if (!Number.isFinite(scale))
        return null;
    if (offset + 9 + k > end)
        return null;
    const vals = new Int8Array(k);
    for (let p = 0; p < k; p++) {
        const b = bytes[offset + 9 + p];
        vals[p] = b > 127 ? b - 256 : b;
    }
    const idx = decodeSuccinctSortedArray(bytes, k, lowBits, offset + 9 + k, end);
    return { idx, vals, scale, dim };
}
export function encodeSuccinctSparseFde(fdeVec, topK = MUVERA_SPARSE_K) {
    const bin = packSparseFdeBinary(fdeVec, topK);
    if (!bin)
        return null;
    const view = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
    return {
        sf: bytesToBase64(bin),
        k: view.getUint16(1, true),
        dim: view.getUint16(3, true),
    };
}
export function hydrateFdeRouterBinarySlab(fdeRouter, slabRawBytes) {
    if (!fdeRouter || !slabRawBytes)
        return { vectorsLoaded: 0, entriesHydrated: 0, error: "missing_input" };
    const bytes = slabRawBytes instanceof Uint8Array
        ? slabRawBytes
        : slabRawBytes?.bytes instanceof Uint8Array
            ? slabRawBytes.bytes
            : new Uint8Array(slabRawBytes);
    if (bytes.byteLength < 16)
        return { vectorsLoaded: 0, entriesHydrated: 0, error: "truncated_header" };
    for (let i = 0; i < FDE_ROUTER_MAGIC.length; i++) {
        if (bytes[i] !== FDE_ROUTER_MAGIC[i])
            return { vectorsLoaded: 0, entriesHydrated: 0, error: "invalid_magic" };
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const vecCount = view.getUint32(8, true);
    const dirBytes = 16 + (vecCount + 1) * 4;
    if (vecCount === 0 || bytes.byteLength < dirBytes) {
        fdeRouter._slabVectors = [];
        return { vectorsLoaded: 0, entriesHydrated: 0, error: vecCount === 0 ? "empty_slab" : "truncated_directory" };
    }
    const vectors = new Array(vecCount);
    for (let i = 0; i < vecCount; i++) {
        const start = view.getUint32(16 + i * 4, true);
        const end = view.getUint32(16 + (i + 1) * 4, true);
        vectors[i] = start >= dirBytes && end > start && end <= bytes.byteLength
            ? unpackSparseFdeBinary(bytes, start, end - start)
            : null;
    }
    fdeRouter._slabVectors = vectors;
    let entriesHydrated = 0;
    const attachList = (list) => {
        if (!Array.isArray(list))
            return;
        for (const e of list) {
            if (!e || typeof e !== "object")
                continue;
            if (Number.isInteger(e.fv) && e.fv >= 0 && e.fv < vecCount && vectors[e.fv]) {
                e._sparseParsed = vectors[e.fv];
                e._slabVectors = vectors;
                entriesHydrated++;
            }
        }
    };
    attachList(fdeRouter.entries);
    if (fdeRouter.facet_indexes && typeof fdeRouter.facet_indexes === "object") {
        for (const bucket of Object.values(fdeRouter.facet_indexes)) {
            attachList(bucket);
        }
    }
    return { vectorsLoaded: vecCount, entriesHydrated };
}
function popcnt32Fast(x) {
    x = x - ((x >>> 1) & 0x55555555);
    x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
    return (Math.imul(x + (x >>> 4) & 0x0f0f0f0f, 0x01010101) >>> 24) & 0x3f;
}
function selectInWord32(w, k) {
    let rem = k | 0;
    let cur = w >>> 0;
    while (cur !== 0) {
        const lsb = (cur & -cur) >>> 0;
        if (rem === 0)
            return 31 - Math.clz32(lsb);
        cur = (cur ^ lsb) >>> 0;
        rem--;
    }
    return -1;
}
function writeVarUint(outArr, val) {
    let v = val >>> 0;
    while (v >= 0x80) {
        outArr.push((v & 0x7f) | 0x80);
        v >>>= 7;
    }
    outArr.push(v & 0x7f);
}
function readVarUint(bytes, state) {
    let val = 0;
    let shift = 0;
    while (state.pos < bytes.length && shift <= 28) {
        const b = bytes[state.pos++];
        val |= (b & 0x7f) << shift;
        if ((b & 0x80) === 0)
            break;
        shift += 7;
    }
    return val >>> 0;
}
export class QuadRankBitVec {
    numBits;
    numWords;
    words;
    numSuperblocks;
    superPrefix;
    quadHeaders;
    totalOnes;
    constructor(numBits = 0, words = null) {
        this.numBits = Math.max(0, Math.floor(Number(numBits) || 0));
        this.numWords = (this.numBits + 31) >>> 5;
        if (words instanceof Uint32Array) {
            this.words = words.length === this.numWords ? words : words.slice(0, this.numWords);
        }
        else if (Array.isArray(words)) {
            this.words = new Uint32Array(this.numWords);
            for (let i = 0; i < Math.min(this.numWords, words.length); i++)
                this.words[i] = words[i] >>> 0;
        }
        else {
            this.words = new Uint32Array(this.numWords);
        }
        const remBits = this.numBits & 31;
        if (this.numWords > 0 && remBits !== 0) {
            this.words[this.numWords - 1] &= ((1 << remBits) - 1) >>> 0;
        }
        this.numSuperblocks = Math.max(1, (this.numWords + 15) >>> 4);
        this.superPrefix = new Uint32Array(this.numSuperblocks + 1);
        this.quadHeaders = new Uint32Array(this.numSuperblocks);
        this.totalOnes = 0;
        this.rebuildDirectory();
    }
    rebuildDirectory() {
        let total = 0;
        for (let sb = 0; sb < this.numSuperblocks; sb++) {
            this.superPrefix[sb] = total;
            const wBase = sb << 4;
            let qh = 0;
            for (let q = 0; q < 4; q++) {
                const qBase = wBase + (q << 2);
                let qPop = 0;
                const limit = Math.min(this.numWords, qBase + 4);
                for (let wi = qBase; wi < limit; wi++) {
                    qPop += popcnt32Fast(this.words[wi]);
                }
                qh |= (qPop & 0xff) << (q << 3);
                total += qPop;
            }
            this.quadHeaders[sb] = qh >>> 0;
        }
        this.superPrefix[this.numSuperblocks] = total;
        this.totalOnes = total;
        return this;
    }
    get popcount() {
        return this.totalOnes;
    }
    test(idx) {
        if (idx < 0 || idx >= this.numBits)
            return false;
        return ((this.words[idx >>> 5] >>> (idx & 31)) & 1) !== 0;
    }
    rank1(idx) {
        if (idx <= 0)
            return 0;
        if (idx >= this.numBits)
            return this.totalOnes;
        const sb = idx >>> 9;
        let sum = this.superPrefix[sb];
        const q = (idx >>> 7) & 3;
        const qh = this.quadHeaders[sb];
        if (q >= 1)
            sum += qh & 0xff;
        if (q >= 2)
            sum += (qh >>> 8) & 0xff;
        if (q >= 3)
            sum += (qh >>> 16) & 0xff;
        const qWordBase = (sb << 4) | (q << 2);
        const targetWord = idx >>> 5;
        for (let wi = qWordBase; wi < targetWord; wi++) {
            sum += popcnt32Fast(this.words[wi]);
        }
        const bitOff = idx & 31;
        if (bitOff > 0) {
            const mask = (1 << bitOff) - 1;
            sum += popcnt32Fast((this.words[targetWord] & mask) >>> 0);
        }
        return sum;
    }
    rank0(idx) {
        const clamped = idx <= 0 ? 0 : idx >= this.numBits ? this.numBits : idx;
        return clamped - this.rank1(clamped);
    }
    select1(k) {
        const target = Math.floor(Number(k));
        if (target < 0 || target >= this.totalOnes)
            return -1;
        let lo = 0;
        let hi = this.numSuperblocks - 1;
        while (lo < hi) {
            const mid = (lo + hi + 1) >>> 1;
            if (this.superPrefix[mid] <= target)
                lo = mid;
            else
                hi = mid - 1;
        }
        const sb = lo;
        let rem = target - this.superPrefix[sb];
        const qh = this.quadHeaders[sb];
        let q = 0;
        for (; q < 3; q++) {
            const qPop = (qh >>> (q << 3)) & 0xff;
            if (rem < qPop)
                break;
            rem -= qPop;
        }
        const wBase = (sb << 4) | (q << 2);
        const wLimit = Math.min(this.numWords, wBase + 4);
        for (let wi = wBase; wi < wLimit; wi++) {
            const w = this.words[wi];
            const pc = popcnt32Fast(w);
            if (rem < pc) {
                return (wi << 5) + selectInWord32(w, rem);
            }
            rem -= pc;
        }
        return -1;
    }
    countRange(lo, hi) {
        if (hi <= lo)
            return 0;
        return this.rank1(hi) - this.rank1(lo);
    }
    andWith(other) {
        if (!other)
            return new QuadRankBitVec(this.numBits);
        const n = Math.min(this.numBits, other.numBits);
        const nw = (n + 31) >>> 5;
        const out = new Uint32Array(nw);
        for (let i = 0; i < nw; i++)
            out[i] = (this.words[i] & other.words[i]) >>> 0;
        return new QuadRankBitVec(n, out);
    }
    andCount(other) {
        if (!other)
            return 0;
        const nw = Math.min(this.numWords, other.numWords);
        let cnt = 0;
        for (let i = 0; i < nw; i++) {
            cnt += popcnt32Fast((this.words[i] & other.words[i]) >>> 0);
        }
        return cnt;
    }
    orWith(other) {
        if (!other)
            return new QuadRankBitVec(this.numBits, this.words.slice());
        const n = Math.max(this.numBits, other.numBits);
        const nw = (n + 31) >>> 5;
        const out = new Uint32Array(nw);
        for (let i = 0; i < this.numWords; i++)
            out[i] = this.words[i];
        for (let i = 0; i < other.numWords; i++)
            out[i] = (out[i] | other.words[i]) >>> 0;
        return new QuadRankBitVec(n, out);
    }
    orInPlace(other) {
        if (!other)
            return this;
        const nw = Math.min(this.numWords, other.numWords);
        for (let i = 0; i < nw; i++)
            this.words[i] = (this.words[i] | other.words[i]) >>> 0;
        return this.rebuildDirectory();
    }
    andInPlace(other) {
        if (!other)
            return this;
        const nw = Math.min(this.numWords, other.numWords);
        for (let i = 0; i < nw; i++)
            this.words[i] = (this.words[i] & other.words[i]) >>> 0;
        for (let i = nw; i < this.numWords; i++)
            this.words[i] = 0;
        return this.rebuildDirectory();
    }
    forEachSetBit(fn) {
        for (let wi = 0; wi < this.numWords; wi++) {
            let w = this.words[wi];
            if (w === 0)
                continue;
            const base = wi << 5;
            while (w !== 0) {
                const lsb = (w & -w) >>> 0;
                const idx = base + (31 - Math.clz32(lsb));
                if (idx < this.numBits)
                    fn(idx);
                w = (w ^ lsb) >>> 0;
            }
        }
    }
    toIndices() {
        const out = new Array(this.totalOnes);
        let p = 0;
        for (let wi = 0; wi < this.numWords; wi++) {
            let w = this.words[wi];
            if (w === 0)
                continue;
            const base = wi << 5;
            while (w !== 0) {
                const lsb = (w & -w) >>> 0;
                const idx = base + (31 - Math.clz32(lsb));
                if (idx < this.numBits)
                    out[p++] = idx;
                w = (w ^ lsb) >>> 0;
            }
        }
        if (p < out.length)
            out.length = p;
        return out;
    }
    static fromIndices(numBits, indices) {
        const n = Math.max(0, Math.floor(Number(numBits) || 0));
        const words = new Uint32Array((n + 31) >>> 5);
        if (indices) {
            for (const rawIdx of indices) {
                const idx = rawIdx | 0;
                if (idx >= 0 && idx < n) {
                    words[idx >>> 5] |= 1 << (idx & 31);
                }
            }
        }
        return new QuadRankBitVec(n, words);
    }
    static fromWords(numBits, words) {
        return new QuadRankBitVec(numBits, words);
    }
    static allOnes(numBits) {
        const n = Math.max(0, Math.floor(Number(numBits) || 0));
        const nw = (n + 31) >>> 5;
        const words = new Uint32Array(nw);
        words.fill(0xffffffff);
        const rem = n & 31;
        if (nw > 0 && rem !== 0)
            words[nw - 1] = ((1 << rem) - 1) >>> 0;
        return new QuadRankBitVec(n, words);
    }
    encodeB64() {
        const hdr = [];
        writeVarUint(hdr, this.numBits);
        const wordBytes = new Uint8Array(this.words.buffer, this.words.byteOffset, this.numWords * 4);
        const packed = new Uint8Array(hdr.length + wordBytes.length);
        packed.set(hdr, 0);
        packed.set(wordBytes, hdr.length);
        return bytesToBase64(packed);
    }
    static decodeB64(b64) {
        let raw;
        try {
            raw = base64ToBytes(b64);
        }
        catch {
            return new QuadRankBitVec(0);
        }
        if (!raw.length)
            return new QuadRankBitVec(0);
        const st = { pos: 0 };
        const decodedBits = readVarUint(raw, st);
        const maxPossibleBits = Math.max(0, (raw.length - st.pos) * 8);
        const n = Math.min(decodedBits, maxPossibleBits);
        const nw = (n + 31) >>> 5;
        const words = new Uint32Array(nw);
        const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
        for (let i = 0; i < nw && st.pos + i * 4 + 4 <= raw.length; i++) {
            words[i] = dv.getUint32(st.pos + i * 4, true);
        }
        return new QuadRankBitVec(n, words);
    }
}
const RRR_BLOCK_SIZE = 15;
const RRR_SUPER_BLOCKS = 16;
const RRR_BINOM = (() => {
    const tri = Array.from({ length: 16 }, () => new Uint16Array(16));
    for (let n = 0; n <= 15; n++) {
        tri[n][0] = 1;
        for (let k = 1; k <= n; k++) {
            tri[n][k] = tri[n - 1][k - 1] + tri[n - 1][k];
        }
    }
    return tri;
})();
const RRR_CLASS_OFFSET_BITS = (() => {
    const bits = new Uint8Array(16);
    for (let c = 0; c <= 15; c++) {
        const comb = RRR_BINOM[15][c];
        bits[c] = comb <= 1 ? 0 : 32 - Math.clz32(comb - 1);
    }
    return bits;
})();
function encodeRRRBlock15(blockVal) {
    const v = blockVal & 0x7fff;
    const c = popcnt32Fast(v);
    if (c === 0 || c === 15)
        return { c, o: 0 };
    let o = 0;
    let rem = c;
    for (let i = 14; i >= 0 && rem > 0; i--) {
        if ((v >>> i) & 1) {
            o += RRR_BINOM[i][rem];
            rem--;
        }
    }
    return { c, o };
}
function decodeRRRBlock15(c, o) {
    if (c <= 0)
        return 0;
    if (c >= 15)
        return 0x7fff;
    let v = 0;
    let rem = c;
    let rank = o;
    for (let i = 14; i >= 0 && rem > 0; i--) {
        const comb = RRR_BINOM[i][rem];
        if (rank >= comb) {
            v |= 1 << i;
            rank -= comb;
            rem--;
        }
    }
    return v;
}
function readBitsLE(bytes, bitPos, count) {
    if (count <= 0)
        return 0;
    let byteIdx = bitPos >>> 3;
    let bitOff = bitPos & 7;
    let acc = 0;
    let shift = 0;
    let rem = count;
    while (rem > 0 && byteIdx < bytes.length) {
        const take = Math.min(rem, 8 - bitOff);
        const mask = (1 << take) - 1;
        acc |= ((bytes[byteIdx] >>> bitOff) & mask) << shift;
        shift += take;
        rem -= take;
        byteIdx++;
        bitOff = 0;
    }
    return acc;
}
function getBlock15FromWords(words, blockIdx, numBits) {
    const startBit = blockIdx * RRR_BLOCK_SIZE;
    if (startBit >= numBits)
        return 0;
    const wi = startBit >>> 5;
    const bo = startBit & 31;
    let val = (words[wi] || 0) >>> bo;
    if (bo > 17 && wi + 1 < words.length) {
        val |= (words[wi + 1] || 0) << (32 - bo);
    }
    const remBits = Math.min(RRR_BLOCK_SIZE, numBits - startBit);
    return val & ((1 << remBits) - 1);
}
export function encodeRRRStreamBytes(numBits, words) {
    const n = Math.max(0, Math.floor(Number(numBits) || 0));
    if (n === 0)
        return new Uint8Array(0);
    const numBlocks = Math.ceil(n / RRR_BLOCK_SIZE);
    const out = [];
    let bitBuf = 0;
    let bitCnt = 0;
    const pushBits = (val, nBits) => {
        if (nBits <= 0)
            return;
        bitBuf |= (val & ((1 << nBits) - 1)) << bitCnt;
        bitCnt += nBits;
        while (bitCnt >= 8) {
            out.push(bitBuf & 0xff);
            bitBuf >>>= 8;
            bitCnt -= 8;
        }
    };
    for (let b = 0; b < numBlocks; b++) {
        const rawBlock = getBlock15FromWords(words, b, n);
        const { c, o } = encodeRRRBlock15(rawBlock);
        pushBits(c, 4);
        const oBits = RRR_CLASS_OFFSET_BITS[c];
        if (oBits > 0)
            pushBits(o, oBits);
    }
    if (bitCnt > 0)
        out.push(bitBuf & 0xff);
    return new Uint8Array(out);
}
export function decodeRRRStreamToWords(numBits, bytes, byteStart = 0, byteEnd = -1) {
    const n = Math.max(0, Math.floor(Number(numBits) || 0));
    const nw = (n + 31) >>> 5;
    const words = new Uint32Array(nw);
    if (n === 0)
        return words;
    const end = byteEnd >= 0 ? Math.min(bytes.length, byteEnd) : bytes.length;
    if (end <= byteStart)
        return words;
    const slice = byteStart === 0 && end === bytes.length ? bytes : bytes.subarray(byteStart, end);
    const numBlocks = Math.ceil(n / RRR_BLOCK_SIZE);
    let bitPos = 0;
    for (let b = 0; b < numBlocks; b++) {
        const c = readBitsLE(slice, bitPos, 4);
        bitPos += 4;
        const oBits = RRR_CLASS_OFFSET_BITS[c];
        const o = oBits > 0 ? readBitsLE(slice, bitPos, oBits) : 0;
        bitPos += oBits;
        if (c === 0)
            continue;
        const bVal = decodeRRRBlock15(c, o);
        const startBit = b * RRR_BLOCK_SIZE;
        const wi = startBit >>> 5;
        const bo = startBit & 31;
        words[wi] = (words[wi] | (bVal << bo)) >>> 0;
        if (bo > 17 && wi + 1 < nw) {
            words[wi + 1] = (words[wi + 1] | (bVal >>> (32 - bo))) >>> 0;
        }
    }
    const rem = n & 31;
    if (nw > 0 && rem !== 0)
        words[nw - 1] &= ((1 << rem) - 1) >>> 0;
    return words;
}
export class RRRBitVec {
    numBits;
    numBlocks;
    stream;
    numSuperblocks;
    superPop;
    superBitPos;
    totalOnes;
    constructor(numBits, streamBytes, superPop = null, superBitPos = null, totalOnes = -1) {
        this.numBits = Math.max(0, Math.floor(Number(numBits) || 0));
        this.numBlocks = Math.ceil(this.numBits / RRR_BLOCK_SIZE);
        this.stream = streamBytes instanceof Uint8Array
            ? streamBytes
            : new Uint8Array(streamBytes || []);
        this.numSuperblocks = Math.max(1, Math.ceil(this.numBlocks / RRR_SUPER_BLOCKS));
        if (superPop && superBitPos && totalOnes >= 0) {
            this.superPop = superPop;
            this.superBitPos = superBitPos;
            this.totalOnes = totalOnes;
        }
        else {
            this.superPop = new Uint32Array(this.numSuperblocks + 1);
            this.superBitPos = new Uint32Array(this.numSuperblocks + 1);
            let pop = 0;
            let bitPos = 0;
            for (let b = 0; b < this.numBlocks; b++) {
                if (b % RRR_SUPER_BLOCKS === 0) {
                    const sb = (b / RRR_SUPER_BLOCKS) | 0;
                    this.superPop[sb] = pop;
                    this.superBitPos[sb] = bitPos;
                }
                const c = readBitsLE(this.stream, bitPos, 4);
                bitPos += 4 + RRR_CLASS_OFFSET_BITS[c];
                pop += c;
            }
            this.superPop[this.numSuperblocks] = pop;
            this.superBitPos[this.numSuperblocks] = bitPos;
            this.totalOnes = pop;
        }
    }
    get popcount() {
        return this.totalOnes;
    }
    get byteLength() {
        return this.stream.byteLength;
    }
    test(idx) {
        if (idx < 0 || idx >= this.numBits)
            return false;
        const bIdx = Math.floor(idx / RRR_BLOCK_SIZE);
        const sb = Math.floor(bIdx / RRR_SUPER_BLOCKS);
        let bitPos = this.superBitPos[sb];
        const bStart = sb * RRR_SUPER_BLOCKS;
        for (let b = bStart; b < bIdx; b++) {
            const c = readBitsLE(this.stream, bitPos, 4);
            bitPos += 4 + RRR_CLASS_OFFSET_BITS[c];
        }
        const c = readBitsLE(this.stream, bitPos, 4);
        if (c === 0)
            return false;
        if (c === 15)
            return true;
        const oBits = RRR_CLASS_OFFSET_BITS[c];
        const o = oBits > 0 ? readBitsLE(this.stream, bitPos + 4, oBits) : 0;
        const bVal = decodeRRRBlock15(c, o);
        const inBlock = idx - bIdx * RRR_BLOCK_SIZE;
        return ((bVal >>> inBlock) & 1) !== 0;
    }
    rank1(idx) {
        if (idx <= 0)
            return 0;
        if (idx >= this.numBits)
            return this.totalOnes;
        const bIdx = Math.floor(idx / RRR_BLOCK_SIZE);
        const sb = Math.floor(bIdx / RRR_SUPER_BLOCKS);
        let sum = this.superPop[sb];
        let bitPos = this.superBitPos[sb];
        const bStart = sb * RRR_SUPER_BLOCKS;
        for (let b = bStart; b < bIdx; b++) {
            const c = readBitsLE(this.stream, bitPos, 4);
            sum += c;
            bitPos += 4 + RRR_CLASS_OFFSET_BITS[c];
        }
        const inBlock = idx - bIdx * RRR_BLOCK_SIZE;
        if (inBlock > 0) {
            const c = readBitsLE(this.stream, bitPos, 4);
            if (c === 15) {
                sum += inBlock;
            }
            else if (c > 0) {
                const oBits = RRR_CLASS_OFFSET_BITS[c];
                const o = oBits > 0 ? readBitsLE(this.stream, bitPos + 4, oBits) : 0;
                const bVal = decodeRRRBlock15(c, o);
                sum += popcnt32Fast(bVal & ((1 << inBlock) - 1));
            }
        }
        return sum;
    }
    rank0(idx) {
        const clamped = idx <= 0 ? 0 : idx >= this.numBits ? this.numBits : idx;
        return clamped - this.rank1(clamped);
    }
    select1(k) {
        const target = Math.floor(Number(k));
        if (target < 0 || target >= this.totalOnes)
            return -1;
        let lo = 0;
        let hi = this.numSuperblocks - 1;
        while (lo < hi) {
            const mid = (lo + hi + 1) >>> 1;
            if (this.superPop[mid] <= target)
                lo = mid;
            else
                hi = mid - 1;
        }
        const sb = lo;
        let rem = target - this.superPop[sb];
        let bitPos = this.superBitPos[sb];
        const bStart = sb * RRR_SUPER_BLOCKS;
        const bEnd = Math.min(this.numBlocks, bStart + RRR_SUPER_BLOCKS);
        for (let b = bStart; b < bEnd; b++) {
            const c = readBitsLE(this.stream, bitPos, 4);
            const oBits = RRR_CLASS_OFFSET_BITS[c];
            if (rem < c) {
                const o = oBits > 0 ? readBitsLE(this.stream, bitPos + 4, oBits) : 0;
                const bVal = decodeRRRBlock15(c, o);
                return b * RRR_BLOCK_SIZE + selectInWord32(bVal, rem);
            }
            rem -= c;
            bitPos += 4 + oBits;
        }
        return -1;
    }
    toQuadRankBitVec() {
        const words = decodeRRRStreamToWords(this.numBits, this.stream);
        return new QuadRankBitVec(this.numBits, words);
    }
    toIndices() {
        const out = new Array(this.totalOnes);
        let p = 0;
        let bitPos = 0;
        for (let b = 0; b < this.numBlocks; b++) {
            const c = readBitsLE(this.stream, bitPos, 4);
            bitPos += 4;
            const oBits = RRR_CLASS_OFFSET_BITS[c];
            if (c > 0) {
                const o = oBits > 0 ? readBitsLE(this.stream, bitPos, oBits) : 0;
                let bVal = decodeRRRBlock15(c, o);
                const base = b * RRR_BLOCK_SIZE;
                while (bVal !== 0) {
                    const lsb = bVal & -bVal;
                    const idx = base + (31 - Math.clz32(lsb));
                    if (idx < this.numBits)
                        out[p++] = idx;
                    bVal ^= lsb;
                }
            }
            bitPos += oBits;
        }
        if (p < out.length)
            out.length = p;
        return out;
    }
    static fromWords(numBits, words) {
        const stream = encodeRRRStreamBytes(numBits, words);
        return new RRRBitVec(numBits, stream);
    }
    static fromIndices(numBits, indices) {
        const n = Math.max(0, Math.floor(Number(numBits) || 0));
        const words = new Uint32Array((n + 31) >>> 5);
        if (indices) {
            for (const rawIdx of indices) {
                const idx = rawIdx | 0;
                if (idx >= 0 && idx < n)
                    words[idx >>> 5] |= 1 << (idx & 31);
            }
        }
        return RRRBitVec.fromWords(n, words);
    }
    encodeBytes() {
        const out = [];
        writeVarUint(out, this.numBits);
        const outBuf = new Uint8Array(out.length + this.stream.length);
        outBuf.set(out, 0);
        outBuf.set(this.stream, out.length);
        return outBuf;
    }
    encodeB64() {
        return bytesToBase64(this.encodeBytes());
    }
    static decodeBytes(bytes, offset = 0, byteEnd = -1) {
        const end = byteEnd > 0 ? Math.min(bytes.length, byteEnd) : bytes.length;
        const slice = offset === 0 && end === bytes.length ? bytes : bytes.subarray(offset, end);
        const st = { pos: 0 };
        const n = readVarUint(slice, st);
        const stream = slice.slice(st.pos);
        return new RRRBitVec(n, stream);
    }
    static decodeB64(b64) {
        return RRRBitVec.decodeBytes(base64ToBytes(b64));
    }
}
const FLIX_MAGIC = [0x46, 0x4c, 0x49, 0x58, 0x30, 0x31, 0x00, 0x00];
const FLIX_BUCKET_SIZE = 16;
const FLIX_TEXT_ENCODER = typeof TextEncoder !== "undefined" ? new TextEncoder() : null;
const FLIX_TEXT_DECODER = typeof TextDecoder !== "undefined" ? new TextDecoder("utf-8") : null;
function utf8EncodeStr(str) {
    if (FLIX_TEXT_ENCODER)
        return FLIX_TEXT_ENCODER.encode(str);
    const buf = Buffer.from(str, "utf8");
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}
function utf8DecodeSlice(bytes, start, end) {
    const sub = bytes.subarray(start, end);
    if (FLIX_TEXT_DECODER)
        return FLIX_TEXT_DECODER.decode(sub);
    return Buffer.from(sub.buffer, sub.byteOffset, sub.byteLength).toString("utf8");
}
function encodeFlixBinaryV1(numDocs, sortedTerms, postingWordsByTerm) {
    const nTerms = sortedTerms.length;
    const bSize = FLIX_BUCKET_SIZE;
    const nBuckets = nTerms > 0 ? Math.ceil(nTerms / bSize) : 0;
    const headerLen = 20 + nBuckets * 4;
    const bucketOffsets = new Uint32Array(nBuckets);
    const body = [];
    for (let b = 0; b < nBuckets; b++) {
        bucketOffsets[b] = headerLen + body.length;
        const tStart = b * bSize;
        const tEnd = Math.min(nTerms, tStart + bSize);
        let prevBytes = new Uint8Array(0);
        for (let ti = tStart; ti < tEnd; ti++) {
            const term = sortedTerms[ti];
            const curBytes = utf8EncodeStr(term);
            let lcp = 0;
            if (ti > tStart) {
                const lim = Math.min(255, prevBytes.length, curBytes.length);
                while (lcp < lim && prevBytes[lcp] === curBytes[lcp])
                    lcp++;
            }
            const sufLen = curBytes.length - lcp;
            body.push(lcp & 0xff);
            writeVarUint(body, sufLen);
            for (let i = lcp; i < curBytes.length; i++)
                body.push(curBytes[i]);
            const postBytes = encodeRRRStreamBytes(numDocs, postingWordsByTerm.get(term));
            writeVarUint(body, postBytes.length);
            for (let i = 0; i < postBytes.length; i++)
                body.push(postBytes[i]);
            prevBytes = curBytes;
        }
    }
    const out = new Uint8Array(headerLen + body.length);
    for (let i = 0; i < FLIX_MAGIC.length; i++)
        out[i] = FLIX_MAGIC[i];
    const dv = new DataView(out.buffer);
    dv.setUint32(8, numDocs >>> 0, true);
    dv.setUint32(12, nTerms >>> 0, true);
    dv.setUint16(16, bSize, true);
    dv.setUint16(18, nBuckets, true);
    for (let b = 0; b < nBuckets; b++) {
        dv.setUint32(20 + b * 4, bucketOffsets[b], true);
    }
    out.set(body, headerLen);
    return out;
}
class FlixRuntimeIndex {
    numDocs;
    avgDocLen;
    docLens;
    fullVocab;
    bm25pDelta;
    bm25pScale;
    bm25pWeights;
    predMasks;
    corruptPredKeys;
    vbin;
    numTerms;
    bucketSize;
    numBuckets;
    bucketOffsets;
    bucketHeads;
    decodedBuckets;
    allVocab;
    constructor(flixObj) {
        this.numDocs = Math.max(0, Number(flixObj?.n) || 0);
        this.avgDocLen = Number(flixObj?.avg_dl) || 280;
        this.docLens = Array.isArray(flixObj?.dl) ? flixObj.dl : [];
        this.fullVocab = flixObj?.full_vocab !== false;
        this.bm25pDelta = Number.isFinite(Number(flixObj?.bm25p_delta)) ? Math.max(0, Number(flixObj.bm25p_delta)) : 0;
        this.bm25pScale = Number.isFinite(Number(flixObj?.bm25p_scale)) && Number(flixObj.bm25p_scale) > 0
            ? Number(flixObj.bm25p_scale)
            : BM25_BODY_MAX_WEIGHT;
        this.bm25pWeights = new Map();
        const rawBm25p = flixObj?.bm25p_w;
        if (rawBm25p && typeof rawBm25p === "object") {
            for (const [term, pairs] of Object.entries(rawBm25p)) {
                if (Array.isArray(pairs) && pairs.length >= 2) {
                    this.bm25pWeights.set(term, pairs);
                }
            }
        }
        this.predMasks = new Map();
        this.corruptPredKeys = new Set();
        const rawPred = flixObj?.pred || {};
        for (const [key, b64] of Object.entries(rawPred)) {
            if (typeof b64 === "string" && b64) {
                try {
                    this.predMasks.set(key, RRRBitVec.decodeB64(b64).toQuadRankBitVec());
                }
                catch {
                    // Track corrupt predicate masks so queryFlixShard fails closed to item-level filtering.
                    this.corruptPredKeys.add(key);
                }
            }
        }
        let vbinBytes = new Uint8Array(0);
        if (typeof flixObj?.vbin === "string" && flixObj.vbin) {
            try {
                vbinBytes = base64ToBytes(flixObj.vbin);
            }
            catch {
                vbinBytes = new Uint8Array(0);
            }
        }
        this.vbin = vbinBytes;
        this.numTerms = 0;
        this.bucketSize = FLIX_BUCKET_SIZE;
        this.numBuckets = 0;
        this.bucketOffsets = new Uint32Array(0);
        this.bucketHeads = [];
        this.decodedBuckets = [];
        this.allVocab = null;
        if (this.vbin.byteLength >= 20) {
            let magicOk = true;
            for (let i = 0; i < FLIX_MAGIC.length; i++) {
                if (this.vbin[i] !== FLIX_MAGIC[i]) {
                    magicOk = false;
                    break;
                }
            }
            if (magicOk) {
                const dv = new DataView(this.vbin.buffer, this.vbin.byteOffset, this.vbin.byteLength);
                this.numDocs = dv.getUint32(8, true) || this.numDocs;
                this.numTerms = dv.getUint32(12, true);
                this.bucketSize = Math.max(1, dv.getUint16(16, true));
                this.numBuckets = dv.getUint16(18, true);
                if (20 + this.numBuckets * 4 <= this.vbin.byteLength) {
                    this.bucketOffsets = new Uint32Array(this.numBuckets);
                    for (let b = 0; b < this.numBuckets; b++) {
                        this.bucketOffsets[b] = dv.getUint32(20 + b * 4, true);
                    }
                    this.bucketHeads = new Array(this.numBuckets);
                    this.decodedBuckets = new Array(this.numBuckets);
                }
            }
        }
    }
    getBucketHead(bIdx) {
        if (bIdx < 0 || bIdx >= this.numBuckets)
            return "";
        if (this.bucketHeads[bIdx] !== undefined)
            return this.bucketHeads[bIdx];
        const st = { pos: this.bucketOffsets[bIdx] };
        st.pos++;
        const sufLen = readVarUint(this.vbin, st);
        const head = utf8DecodeSlice(this.vbin, st.pos, st.pos + sufLen);
        this.bucketHeads[bIdx] = head;
        return head;
    }
    decodeBucket(bIdx) {
        if (bIdx < 0 || bIdx >= this.numBuckets)
            return [];
        if (this.decodedBuckets[bIdx])
            return this.decodedBuckets[bIdx];
        const startOff = this.bucketOffsets[bIdx];
        const endOff = bIdx + 1 < this.numBuckets ? this.bucketOffsets[bIdx + 1] : this.vbin.byteLength;
        const st = { pos: startOff };
        let prevBytes = new Uint8Array(0);
        const entries = [];
        while (st.pos < endOff) {
            const lcp = this.vbin[st.pos++];
            const sufLen = readVarUint(this.vbin, st);
            const curBytes = new Uint8Array(lcp + sufLen);
            if (lcp > 0)
                curBytes.set(prevBytes.subarray(0, lcp), 0);
            curBytes.set(this.vbin.subarray(st.pos, st.pos + sufLen), lcp);
            st.pos += sufLen;
            const term = FLIX_TEXT_DECODER
                ? FLIX_TEXT_DECODER.decode(curBytes)
                : Buffer.from(curBytes.buffer, curBytes.byteOffset, curBytes.byteLength).toString("utf8");
            prevBytes = curBytes;
            const postLen = readVarUint(this.vbin, st);
            const postStart = st.pos;
            const postEnd = postStart + postLen;
            st.pos = postEnd;
            entries.push({ term, postStart, postEnd, words: null });
        }
        this.decodedBuckets[bIdx] = entries;
        return entries;
    }
    findBucketForKey(target) {
        if (this.numBuckets === 0)
            return -1;
        let lo = 0;
        let hi = this.numBuckets - 1;
        while (lo < hi) {
            const mid = (lo + hi + 1) >>> 1;
            if (this.getBucketHead(mid) <= target)
                lo = mid;
            else
                hi = mid - 1;
        }
        return lo;
    }
    getPostingWords(entry) {
        if (!entry)
            return null;
        if (!entry.words) {
            entry.words = decodeRRRStreamToWords(this.numDocs, this.vbin, entry.postStart, entry.postEnd);
        }
        return entry.words;
    }
    lookupExactWords(term) {
        if (!term || this.numBuckets === 0)
            return null;
        const bIdx = this.findBucketForKey(term);
        if (bIdx < 0)
            return null;
        const bucket = this.decodeBucket(bIdx);
        let lo = 0;
        let hi = bucket.length - 1;
        while (lo <= hi) {
            const mid = (lo + hi) >>> 1;
            const mt = bucket[mid].term;
            if (mt === term)
                return this.getPostingWords(bucket[mid]);
            if (mt < term)
                lo = mid + 1;
            else
                hi = mid - 1;
        }
        return null;
    }
    collectPrefixWords(prefix, outWords, maxTermLen = Infinity, minTermLen = 3) {
        if (!prefix || this.numBuckets === 0)
            return false;
        let bIdx = this.findBucketForKey(prefix);
        if (bIdx < 0)
            bIdx = 0;
        let matchedAny = false;
        for (let b = bIdx; b < this.numBuckets; b++) {
            if (b > bIdx && this.getBucketHead(b) > `${prefix}\uffff`)
                break;
            const bucket = this.decodeBucket(b);
            let pastPrefix = false;
            for (let i = 0; i < bucket.length; i++) {
                const e = bucket[i];
                if (e.term < prefix)
                    continue;
                if (!e.term.startsWith(prefix)) {
                    pastPrefix = true;
                    break;
                }
                if (e.term.length >= minTermLen && e.term.length <= maxTermLen) {
                    matchedAny = true;
                    const pw = this.getPostingWords(e);
                    for (let wi = 0; wi < pw.length; wi++)
                        outWords[wi] = (outWords[wi] | pw[wi]) >>> 0;
                }
            }
            if (pastPrefix)
                break;
        }
        return matchedAny;
    }
    ensureAllVocab() {
        if (this.allVocab)
            return this.allVocab;
        const vocab = [];
        for (let b = 0; b < this.numBuckets; b++) {
            const bucket = this.decodeBucket(b);
            for (let i = 0; i < bucket.length; i++) {
                vocab.push(bucket[i]);
            }
        }
        this.allVocab = vocab;
        return vocab;
    }
    collectSubstringOrFuzzyWords(tok, outWords, { allowSubstring = false, maxEditDist = 0, minTermLen = 3 } = {}) {
        const vocab = this.ensureAllVocab();
        const tLen = tok.length;
        for (let i = 0; i < vocab.length; i++) {
            const e = vocab[i];
            const w = e.term;
            if (w.length < minTermLen)
                continue;
            let hit = false;
            if (allowSubstring && w.includes(tok)) {
                hit = true;
            }
            else if (maxEditDist > 0 && Math.abs(w.length - tLen) <= maxEditDist && editDistLE(tok, w, maxEditDist)) {
                hit = true;
            }
            if (hit) {
                const pw = this.getPostingWords(e);
                for (let wi = 0; wi < pw.length; wi++)
                    outWords[wi] = (outWords[wi] | pw[wi]) >>> 0;
            }
        }
    }
    get hasEagerBm25p() {
        return this.bm25pWeights.size > 0;
    }
    /**
     * Sums eager quantized BM25+ body weights across matched query terms (arXiv:2407.03618).
     * Unmatched terms remain strictly 0 (BM25+ score-shift property).
     */
    scoreEagerBm25pBody(tokens, idfMap = {}, mask = null) {
        const scores = new Float32Array(this.numDocs);
        if (!this.bm25pWeights.size || !Array.isArray(tokens) || !tokens.length)
            return scores;
        const invQuant = this.bm25pScale / 255;
        for (const tok of tokens) {
            if (!tok)
                continue;
            const pairs = this.bm25pWeights.get(tok);
            if (!pairs)
                continue;
            const idf = Number.isFinite(Number(idfMap[tok])) ? Number(idfMap[tok]) : 1.2;
            const scale = invQuant * idf;
            for (let p = 0; p + 1 < pairs.length; p += 2) {
                const docIdx = pairs[p];
                if (docIdx < 0 || docIdx >= this.numDocs)
                    continue;
                if (mask && ((mask.words[docIdx >>> 5] >>> (docIdx & 31)) & 1) === 0)
                    continue;
                scores[docIdx] += pairs[p + 1] * scale;
            }
        }
        return scores;
    }
}
export function buildFlixShardIndex(shardData) {
    const items = Array.isArray(shardData?.items) ? shardData.items : [];
    const n = items.length;
    const docLens = new Array(n);
    let sumDl = 0;
    const termSets = new Map();
    const predSets = new Map();
    const addPred = (key, idx) => {
        let arr = predSets.get(key);
        if (!arr) {
            arr = [];
            predSets.set(key, arr);
        }
        arr.push(idx);
    };
    for (let i = 0; i < n; i++) {
        const it = items[i] || {};
        const bm = prepItemBm25(it);
        docLens[i] = bm.docLen;
        sumDl += bm.docLen;
        const allDocTerms = new Set([...bm.titleWords, ...bm.qWords, ...bm.metaWords, ...bm.bodyWords]);
        for (const tok of allDocTerms) {
            if (!tok)
                continue;
            let arr = termSets.get(tok);
            if (!arr) {
                arr = [];
                termSets.set(tok, arr);
            }
            arr.push(i);
        }
        const subj = String(it.subject || "").trim().toLowerCase();
        const srcSubj = String(it.source_subject || "").trim().toLowerCase();
        if (subj)
            addPred(`s:${subj}`, i);
        if (srcSubj)
            addPred(`ss:${srcSubj}`, i);
        if (subj === "miscellaneous" || (subj === "distilled" && srcSubj === "miscellaneous")) {
            addPred("misc_eff", i);
        }
        if (it.outcome)
            addPred(`o:${String(it.outcome).trim().toLowerCase()}`, i);
        if (it.kind)
            addPred(`k:${String(it.kind).trim().toLowerCase()}`, i);
        if (it.is_kb_pattern)
            addPred("pat", i);
        const hier = inferItemHierarchyProfile(it);
        if (hier?.granularity)
            addPred(`g:${hier.granularity}`, i);
        const curProf = resolveItemCurriculumProfile(it);
        if (curProf.exams.length > 0) {
            addPred("e_tagged", i);
            for (const ex of curProf.exams)
                addPred(`e:${ex}`, i);
        }
        if (curProf.stages.length > 0) {
            addPred("st_tagged", i);
            for (const st of curProf.stages)
                addPred(`st:${st}`, i);
        }
        if (curProf.syllabusNodes.length > 0) {
            addPred("sn_tagged", i);
            for (const sn of curProf.syllabusNodes)
                addPred(`sn:${sn}`, i);
        }
    }
    const nw = (n + 31) >>> 5;
    const sortedTerms = Array.from(termSets.keys()).sort();
    const postingWordsByTerm = new Map();
    for (const term of sortedTerms) {
        const words = new Uint32Array(nw);
        for (const idx of termSets.get(term)) {
            words[idx >>> 5] |= 1 << (idx & 31);
        }
        postingWordsByTerm.set(term, words);
    }
    const predObj = {};
    for (const [k, idxs] of predSets.entries()) {
        predObj[k] = RRRBitVec.fromIndices(n, idxs).encodeB64();
    }
    const avgDl = n > 0 ? Number((sumDl / n).toFixed(2)) : 280;
    const vbinBytes = encodeFlixBinaryV1(n, sortedTerms, postingWordsByTerm);
    const flix = {
        v: 1,
        n,
        avg_dl: avgDl,
        dl: docLens,
        full_vocab: true,
        pred: predObj,
        vbin: bytesToBase64(vbinBytes),
    };
    if (shardData && typeof shardData === "object") {
        shardData._flix = flix;
        Object.defineProperty(shardData, "_flixRuntime", {
            value: new FlixRuntimeIndex(flix),
            writable: true,
            enumerable: false,
            configurable: true,
        });
    }
    return flix;
}
export function getFlixRuntime(shardData) {
    if (!shardData || !shardData._flix)
        return null;
    const expectedDocs = Array.isArray(shardData.items) ? shardData.items.length : null;
    if (expectedDocs !== null && Number(shardData._flix.n ?? -1) !== expectedDocs) {
        return null;
    }
    if (!shardData._flixRuntime) {
        const rt = new FlixRuntimeIndex(shardData._flix);
        Object.defineProperty(shardData, "_flixRuntime", {
            value: rt,
            writable: true,
            enumerable: false,
            configurable: true,
        });
    }
    if (expectedDocs !== null && shardData._flixRuntime.numDocs !== expectedDocs) {
        return null;
    }
    return shardData._flixRuntime;
}
export function queryFlixShard(shardData, { qTokObj = { origTokens: [], synTokens: [], allTokens: [] }, rawQ = "", predicates = null, subjectSpec = null, includeMisc = undefined, extraTokens = [], } = {}) {
    const rt = getFlixRuntime(shardData);
    if (!rt || rt.corruptPredKeys.size > 0)
        return null;
    const n = rt.numDocs;
    const nw = (n + 31) >>> 5;
    let subjectMask = QuadRankBitVec.allOnes(n);
    const effSubjSpec = subjectSpec || predicates?.subjectSpec || null;
    const hasExplicitIncludeMisc = predicates?.includeMisc !== undefined || includeMisc !== undefined;
    const effIncludeMisc = predicates?.includeMisc !== undefined
        ? Boolean(predicates.includeMisc)
        : (includeMisc !== undefined ? Boolean(includeMisc) : effSubjSpec?.mode !== "all-study");
    if (!effIncludeMisc || (!hasExplicitIncludeMisc && effSubjSpec?.mode === "all-study")) {
        const miscMask = rt.predMasks.get("misc_eff") || rt.predMasks.get("s:miscellaneous");
        if (miscMask) {
            const nonMiscWords = new Uint32Array(nw);
            for (let i = 0; i < nw; i++)
                nonMiscWords[i] = (~miscMask.words[i]) >>> 0;
            subjectMask = subjectMask.andWith(new QuadRankBitVec(n, nonMiscWords));
        }
    }
    if (effSubjSpec && effSubjSpec.mode !== "all" && effSubjSpec.mode !== "all-study" && effSubjSpec.subjects?.size > 0) {
        const subUnion = new QuadRankBitVec(n);
        for (const rawSub of effSubjSpec.subjects) {
            const sub = String(rawSub || "").trim().toLowerCase();
            const sMask = rt.predMasks.get(`s:${sub}`);
            const ssMask = rt.predMasks.get(`ss:${sub}`);
            if (sMask)
                subUnion.orInPlace(sMask);
            if (ssMask)
                subUnion.orInPlace(ssMask);
        }
        subjectMask = subjectMask.andWith(subUnion);
    }
    let outcomeMask = QuadRankBitVec.allOnes(n);
    const outcomeTargets = predicates?.outcomeSet;
    if (outcomeTargets instanceof Set && outcomeTargets.size > 0) {
        const outUnion = new QuadRankBitVec(n);
        for (const oc of outcomeTargets) {
            const om = rt.predMasks.get(`o:${String(oc).trim().toLowerCase()}`);
            if (om)
                outUnion.orInPlace(om);
        }
        outcomeMask = outUnion;
    }
    const resolveCurriculumMask = (targets, prefix, taggedKey, strict) => {
        const tArr = targets ? Array.from(targets).filter(Boolean) : [];
        if (!tArr.length)
            return QuadRankBitVec.allOnes(n);
        const matchUnion = new QuadRankBitVec(n);
        for (const val of tArr) {
            const m = rt.predMasks.get(`${prefix}${String(val).trim().toLowerCase()}`);
            if (m)
                matchUnion.orInPlace(m);
        }
        let taggedMask = rt.predMasks.get(taggedKey) || null;
        if (!taggedMask) {
            const inferredUnion = new QuadRankBitVec(n);
            let foundAnyPrefix = false;
            for (const [k, bv] of rt.predMasks.entries()) {
                if (k.startsWith(prefix)) {
                    foundAnyPrefix = true;
                    inferredUnion.orInPlace(bv);
                }
            }
            taggedMask = foundAnyPrefix ? inferredUnion : null;
        }
        if (!taggedMask) {
            return strict ? new QuadRankBitVec(n) : QuadRankBitVec.allOnes(n);
        }
        if (!strict) {
            const untaggedWords = new Uint32Array(nw);
            for (let wi = 0; wi < nw; wi++)
                untaggedWords[wi] = (~taggedMask.words[wi]) >>> 0;
            const untagged = new QuadRankBitVec(n, untaggedWords);
            matchUnion.orInPlace(untagged);
        }
        return matchUnion;
    };
    const curStrict = Boolean(predicates?.curriculumStrict);
    const examMask = resolveCurriculumMask(predicates?.examTargets || predicates?.examSet, "e:", "e_tagged", curStrict);
    const stageMask = resolveCurriculumMask(predicates?.stageTargets || predicates?.stageSet, "st:", "st_tagged", curStrict);
    const syllabusMask = resolveCurriculumMask(predicates?.syllabusNodes || predicates?.syllabusSet, "sn:", "sn_tagged", curStrict);
    const predMask = subjectMask
        .andWith(outcomeMask)
        .andWith(examMask)
        .andWith(stageMask)
        .andWith(syllabusMask);
    const origTokens = qTokObj?.origTokens || [];
    const synTokens = qTokObj?.synTokens || [];
    const dfWordsByTok = new Map();
    if ((!origTokens.length && !extraTokens?.length) || !rt.fullVocab) {
        return {
            subjectMask,
            outcomeMask,
            examMask,
            stageMask,
            syllabusMask,
            predMask,
            lexMatchMask: predMask,
            docLens: rt.docLens,
            avgDocLen: rt.avgDocLen,
            bm25pDelta: rt.bm25pDelta,
            hasEagerBm25p: rt.hasEagerBm25p,
            scoreEagerBm25pBody: (tokens, idfMap) => rt.scoreEagerBm25pBody(tokens, idfMap, predMask),
            dfWordsByTok,
            termMaskForToken: (t) => {
                const w = rt.lookupExactWords(t);
                return w ? new QuadRankBitVec(n, w) : null;
            },
            stats: { flixUsed: true, vocabTerms: rt.numTerms, vbinBytes: rt.vbin.byteLength, predMatched: predMask.popcount },
        };
    }
    const lexWords = new Uint32Array(nw);
    const processToken = (t, allowPrefixAndFuzzy) => {
        if (!t)
            return;
        const exactW = rt.lookupExactWords(t);
        if (exactW) {
            dfWordsByTok.set(t, exactW);
            for (let wi = 0; wi < nw; wi++)
                lexWords[wi] = (lexWords[wi] | exactW[wi]) >>> 0;
        }
        if (!allowPrefixAndFuzzy || t.length < 4)
            return;
        const maxLen = t.length === 4 ? 8 : Infinity;
        rt.collectPrefixWords(t, lexWords, maxLen, 3);
        const tRoot = simpleStem(t);
        if (t.length >= 5 && tRoot.length >= 4 && tRoot !== t) {
            rt.collectPrefixWords(tRoot, lexWords, Infinity, 3);
        }
        if (t.length >= 6) {
            rt.collectSubstringOrFuzzyWords(t, lexWords, { allowSubstring: true, maxEditDist: 0, minTermLen: 3 });
        }
        if (t.length >= 5) {
            const maxD = t.length >= 7 ? 2 : 1;
            rt.collectSubstringOrFuzzyWords(t, lexWords, { allowSubstring: false, maxEditDist: maxD, minTermLen: 3 });
        }
    };
    for (const t of origTokens)
        processToken(t, true);
    for (const st of synTokens)
        processToken(st, true);
    const rawClean = String(rawQ || "").trim().toLowerCase();
    if (rawClean.length >= 4 && rawClean.length < 6 && !/\s/.test(rawClean)) {
        rt.collectSubstringOrFuzzyWords(rawClean, lexWords, { allowSubstring: true, maxEditDist: 0, minTermLen: 3 });
    }
    for (const bt of extraTokens || []) {
        if (!bt)
            continue;
        processToken(bt, false);
        if (bt.includes("-") || bt.includes("_")) {
            for (const sp of bt.split(/[_\-]+/)) {
                if (sp)
                    processToken(sp, false);
            }
        }
    }
    const rawLexMask = new QuadRankBitVec(n, lexWords);
    const lexMatchMask = predMask.andWith(rawLexMask);
    return {
        subjectMask,
        outcomeMask,
        examMask,
        stageMask,
        syllabusMask,
        predMask,
        lexMatchMask,
        docLens: rt.docLens,
        avgDocLen: rt.avgDocLen,
        bm25pDelta: rt.bm25pDelta,
        hasEagerBm25p: rt.hasEagerBm25p,
        scoreEagerBm25pBody: (tokens, idfMap) => rt.scoreEagerBm25pBody(tokens, idfMap, predMask),
        dfWordsByTok,
        termMaskForToken: (t) => {
            const cached = dfWordsByTok.get(t);
            if (cached)
                return new QuadRankBitVec(n, cached);
            const w = rt.lookupExactWords(t);
            return w ? new QuadRankBitVec(n, w) : null;
        },
        stats: {
            flixUsed: true,
            vocabTerms: rt.numTerms,
            vbinBytes: rt.vbin.byteLength,
            predMatched: predMask.popcount,
            lexMatched: lexMatchMask.popcount,
        },
    };
}
function getParsedSparseEntry(entry, slabVectors = null) {
    if (!entry)
        return null;
    if (entry._sparseParsed)
        return entry._sparseParsed;
    const effSlab = slabVectors || entry._slabVectors || null;
    if (Number.isInteger(entry.fv) && effSlab && effSlab[entry.fv]) {
        entry._sparseParsed = effSlab[entry.fv];
        return entry._sparseParsed;
    }
    if (entry.sf) {
        try {
            const parsedSf = unpackSparseFdeBinary(base64ToBytes(entry.sf));
            if (parsedSf) {
                entry._sparseParsed = parsedSf;
                return parsedSf;
            }
        }
        catch {
            return null;
        }
    }
    const siStr = entry.si || entry.sp_i;
    const svStr = entry.sv || entry.sp_v;
    if (!siStr || !svStr)
        return null;
    const s = Number(entry.s ?? entry.sp_s ?? 0);
    let iBytes;
    let vBytes;
    try {
        iBytes = base64ToBytes(siStr);
        vBytes = base64ToBytes(svStr);
    }
    catch {
        return null;
    }
    const count = Math.min(Math.floor(iBytes.length / 2), vBytes.length);
    const view = new DataView(iBytes.buffer, iBytes.byteOffset, count * 2);
    const idx = new Uint16Array(count);
    const vals = new Int8Array(count);
    for (let p = 0; p < count; p++) {
        idx[p] = view.getUint16(p * 2, true);
        const b = vBytes[p];
        vals[p] = b > 127 ? b - 256 : b;
    }
    const parsed = { idx, vals, scale: s, dim: Number(entry.dim || 1024) };
    entry._sparseParsed = parsed;
    return parsed;
}
export function decodeSparseFde(entry, dim = 1024, slabVectors = null) {
    if (!entry)
        return null;
    const hasSparse = Boolean(entry.sf || entry.si || entry.sp_i || Number.isInteger(entry.fv));
    if (entry.b && !hasSparse) {
        return decodeInt8B64(entry.b, entry.s);
    }
    const parsed = getParsedSparseEntry(entry, slabVectors);
    if (!parsed)
        return entry.b ? decodeInt8B64(entry.b, entry.s) : null;
    const effDim = Math.max(1, Number(parsed.dim || dim) || 1024);
    const out = new Float32Array(effDim);
    const { idx, vals, scale } = parsed;
    for (let p = 0; p < idx.length; p++) {
        const pos = idx[p];
        if (pos < effDim)
            out[pos] = vals[p] * scale;
    }
    return out;
}
export function dotSparseFde(fq, entry, slabVectors = null) {
    if (!fq || !entry)
        return 0;
    const parsed = getParsedSparseEntry(entry, slabVectors);
    if (!parsed) {
        if (!entry._decoded && entry.b)
            entry._decoded = decodeInt8B64(entry.b, entry.s);
        return entry._decoded ? dotFloat(fq, entry._decoded) : 0;
    }
    const { idx, vals, scale } = parsed;
    let acc = 0;
    for (let p = 0; p < idx.length; p++) {
        const pos = idx[p];
        if (pos < fq.length)
            acc += fq[pos] * vals[p];
    }
    return acc * scale;
}
export function sparsifyQueryFde(fq, topK = 256) {
    const sp = encodeSparseFde(fq, topK);
    if (!sp)
        return null;
    return getParsedSparseEntry({ ...sp });
}
export function dotSparseQueryAndDoc(fqSparse, docEntry, slabVectors = null) {
    const dp = getParsedSparseEntry(docEntry, slabVectors);
    if (!fqSparse || !dp)
        return 0;
    const aIdx = fqSparse.idx;
    const aVal = fqSparse.vals;
    const bIdx = dp.idx;
    const bVal = dp.vals;
    let i = 0;
    let j = 0;
    let acc = 0;
    while (i < aIdx.length && j < bIdx.length) {
        const ai = aIdx[i];
        const bj = bIdx[j];
        if (ai === bj) {
            acc += aVal[i] * bVal[j];
            i++;
            j++;
        }
        else if (ai < bj) {
            i++;
        }
        else {
            j++;
        }
    }
    return acc * fqSparse.scale * dp.scale;
}
export function buildQueryMuveraFDE(queryVecs256, mt, weights = null) {
    if (!mt || !Number.isFinite(Number(mt.fdeDim)) || Number(mt.fdeDim) <= 0 || !Array.isArray(queryVecs256)) {
        return new Float32Array(0);
    }
    const fde = new Float32Array(mt.fdeDim);
    const useWeights = Array.isArray(weights) && weights.length === queryVecs256.length;
    for (let r = 0; r < mt.reps; r++) {
        const hr = mt.hMats[r];
        const sr = mt.sVecs[r];
        const pr = mt.pMaps[r];
        const base = r * mt.nBuckets * mt.proj;
        for (let qi = 0; qi < queryVecs256.length; qi++) {
            const q = queryVecs256[qi];
            if (!q || q.length !== mt.dim)
                continue;
            let validQ = true;
            for (let j = 0; j < mt.dim; j++) {
                if (!Number.isFinite(Number(q[j]))) {
                    validQ = false;
                    break;
                }
            }
            if (!validQ)
                continue;
            const qw = useWeights && Number.isFinite(Number(weights[qi])) && Number(weights[qi]) > 0
                ? Number(weights[qi])
                : 1.0;
            let b = 0;
            for (let k = 0; k < mt.ksim; k++) {
                if (dotFloat(hr[k], q) >= 0)
                    b |= 1 << k;
            }
            const bucketBase = base + b * mt.proj;
            for (let j = 0; j < mt.dim; j++) {
                fde[bucketBase + pr[j]] += qw * sr[j] * q[j];
            }
        }
    }
    let nrm = 0;
    for (let i = 0; i < fde.length; i++)
        nrm += fde[i] * fde[i];
    nrm = Math.sqrt(nrm) || 1.0;
    for (let i = 0; i < fde.length; i++)
        fde[i] /= nrm;
    return fde;
}
//# sourceMappingURL=succinct-flix.js.map