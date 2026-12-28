export declare function buildMuveraProjectionTables(cfg?: any): {
    dim: any;
    reps: any;
    ksim: any;
    proj: any;
    nBuckets: number;
    fdeDim: number;
    hMats: Float32Array<ArrayBufferLike>[][];
    sVecs: Float32Array<ArrayBufferLike>[];
    pMaps: Uint8Array<ArrayBufferLike>[];
    meanVec: Float32Array<ArrayBufferLike> | null;
    topPcs: Float32Array<ArrayBufferLike>[];
};
export declare const MUVERA_SPARSE_K = 192;
export declare const FDE_SPARSE_ENCODING = "sparse_topk_i8_v1";
export declare const FDE_SUCCINCT_ENCODING = "sparse_ef_i8_v2";
export declare const FDE_ROUTER_SLAB_FORMAT = "fder_ef_i8_v2";
export declare function encodeSuccinctSortedArray(sortedIdx: ArrayLike<number>, universe?: number): {
    lowBits: number;
    lowByteLen: number;
    upperByteLen: number;
    bytes: Uint8Array<ArrayBuffer>;
};
export declare function decodeSuccinctSortedArray(bytes: Uint8Array, count: number, lowBits: number, offset?: number, maxByteEnd?: number, outArr?: Uint16Array | null): Uint16Array;
export declare function encodeSparseFde(fdeVec: ArrayLike<number>, topK?: number): {
    si: string;
    sv: string;
    s: number;
    k: number;
    dim: number;
} | null;
export declare function packSparseFdeBinary(input: any, topK?: number): Uint8Array | null;
export declare function unpackSparseFdeBinary(rawBytes: any, offset?: number, byteLength?: number): {
    idx: Uint16Array<ArrayBufferLike>;
    vals: Int8Array<ArrayBuffer>;
    scale: number;
    dim: number;
} | null;
export declare function encodeSuccinctSparseFde(fdeVec: ArrayLike<number>, topK?: number): {
    sf: string;
    k: number;
    dim: number;
} | null;
export declare function hydrateFdeRouterBinarySlab(fdeRouter: any, slabRawBytes: any): {
    vectorsLoaded: number;
    entriesHydrated: number;
    error: string;
} | {
    error?: undefined;
    vectorsLoaded: number;
    entriesHydrated: number;
};
export declare class QuadRankBitVec {
    numBits: number;
    numWords: number;
    words: Uint32Array;
    numSuperblocks: number;
    superPrefix: Uint32Array;
    quadHeaders: Uint32Array;
    totalOnes: number;
    constructor(numBits?: number, words?: Uint32Array | number[] | null);
    rebuildDirectory(): this;
    get popcount(): number;
    test(idx: number): boolean;
    rank1(idx: number): number;
    rank0(idx: number): number;
    select1(k: number): number;
    countRange(lo: number, hi: number): number;
    andWith(other: QuadRankBitVec | null): QuadRankBitVec;
    andCount(other: QuadRankBitVec | null): number;
    orWith(other: QuadRankBitVec | null): QuadRankBitVec;
    orInPlace(other: QuadRankBitVec | null): this;
    andInPlace(other: QuadRankBitVec | null): this;
    forEachSetBit(fn: (idx: number) => void): void;
    toIndices(): number[];
    static fromIndices(numBits: number, indices?: Iterable<number>): QuadRankBitVec;
    static fromWords(numBits: number, words: Uint32Array | number[] | null): QuadRankBitVec;
    static allOnes(numBits: number): QuadRankBitVec;
    encodeB64(): string;
    static decodeB64(b64: string): QuadRankBitVec;
}
export declare function encodeRRRStreamBytes(numBits: number, words: Uint32Array): Uint8Array;
export declare function decodeRRRStreamToWords(numBits: number, bytes: Uint8Array, byteStart?: number, byteEnd?: number): Uint32Array;
export declare class RRRBitVec {
    numBits: number;
    numBlocks: number;
    stream: Uint8Array;
    numSuperblocks: number;
    superPop: Uint32Array;
    superBitPos: Uint32Array;
    totalOnes: number;
    constructor(numBits: number, streamBytes: Uint8Array | ArrayLike<number>, superPop?: Uint32Array | null, superBitPos?: Uint32Array | null, totalOnes?: number);
    get popcount(): number;
    get byteLength(): number;
    test(idx: number): boolean;
    rank1(idx: number): number;
    rank0(idx: number): number;
    select1(k: number): number;
    toQuadRankBitVec(): QuadRankBitVec;
    toIndices(): number[];
    static fromWords(numBits: number, words: Uint32Array): RRRBitVec;
    static fromIndices(numBits: number, indices?: Iterable<number>): RRRBitVec;
    encodeBytes(): Uint8Array;
    encodeB64(): string;
    static decodeBytes(bytes: Uint8Array, offset?: number, byteEnd?: number): RRRBitVec;
    static decodeB64(b64: string): RRRBitVec;
}
declare class FlixRuntimeIndex {
    numDocs: number;
    avgDocLen: number;
    docLens: number[];
    fullVocab: boolean;
    bm25pDelta: number;
    bm25pScale: number;
    bm25pWeights: Map<string, number[]>;
    predMasks: Map<string, QuadRankBitVec>;
    corruptPredKeys: Set<string>;
    vbin: Uint8Array;
    numTerms: number;
    bucketSize: number;
    numBuckets: number;
    bucketOffsets: Uint32Array;
    bucketHeads: string[];
    decodedBuckets: any[][];
    allVocab: any[] | null;
    constructor(flixObj: any);
    getBucketHead(bIdx: number): string;
    decodeBucket(bIdx: number): any[];
    findBucketForKey(target: string): number;
    getPostingWords(entry: any): Uint32Array | null;
    lookupExactWords(term: string): Uint32Array | null;
    collectPrefixWords(prefix: string, outWords: Uint32Array, maxTermLen?: number, minTermLen?: number): boolean;
    ensureAllVocab(): any[];
    collectSubstringOrFuzzyWords(tok: string, outWords: Uint32Array, { allowSubstring, maxEditDist, minTermLen }?: {
        allowSubstring?: boolean | undefined;
        maxEditDist?: number | undefined;
        minTermLen?: number | undefined;
    }): void;
    get hasEagerBm25p(): boolean;
    /**
     * Sums eager quantized BM25+ body weights across matched query terms (arXiv:2407.03618).
     * Unmatched terms remain strictly 0 (BM25+ score-shift property).
     */
    scoreEagerBm25pBody(tokens: string[], idfMap?: Record<string, number>, mask?: QuadRankBitVec | null): Float32Array;
}
export declare function buildFlixShardIndex(shardData: any): {
    v: number;
    n: any;
    avg_dl: number;
    dl: number[];
    full_vocab: boolean;
    pred: Record<string, string>;
    vbin: string;
};
export declare function getFlixRuntime(shardData: any): FlixRuntimeIndex | null;
export declare function queryFlixShard(shardData: any, { qTokObj, rawQ, predicates, subjectSpec, includeMisc, extraTokens, }?: any): {
    subjectMask: QuadRankBitVec;
    outcomeMask: QuadRankBitVec;
    examMask: QuadRankBitVec;
    stageMask: QuadRankBitVec;
    syllabusMask: QuadRankBitVec;
    predMask: QuadRankBitVec;
    lexMatchMask: QuadRankBitVec;
    docLens: number[];
    avgDocLen: number;
    bm25pDelta: number;
    hasEagerBm25p: boolean;
    scoreEagerBm25pBody: (tokens: string[], idfMap?: Record<string, number>) => Float32Array<ArrayBufferLike>;
    dfWordsByTok: Map<string, Uint32Array<ArrayBufferLike>>;
    termMaskForToken: (t: string) => QuadRankBitVec | null;
    stats: {
        flixUsed: boolean;
        vocabTerms: number;
        vbinBytes: number;
        predMatched: number;
        lexMatched?: undefined;
    };
} | {
    subjectMask: QuadRankBitVec;
    outcomeMask: QuadRankBitVec;
    examMask: QuadRankBitVec;
    stageMask: QuadRankBitVec;
    syllabusMask: QuadRankBitVec;
    predMask: QuadRankBitVec;
    lexMatchMask: QuadRankBitVec;
    docLens: number[];
    avgDocLen: number;
    bm25pDelta: number;
    hasEagerBm25p: boolean;
    scoreEagerBm25pBody: (tokens: string[], idfMap?: Record<string, number>) => Float32Array<ArrayBufferLike>;
    dfWordsByTok: Map<string, Uint32Array<ArrayBufferLike>>;
    termMaskForToken: (t: string) => QuadRankBitVec | null;
    stats: {
        flixUsed: boolean;
        vocabTerms: number;
        vbinBytes: number;
        predMatched: number;
        lexMatched: number;
    };
} | null;
export declare function decodeSparseFde(entry: any, dim?: number, slabVectors?: any[] | null): Float32Array | null;
export declare function dotSparseFde(fq: ArrayLike<number>, entry: any, slabVectors?: any[] | null): number;
export declare function sparsifyQueryFde(fq: ArrayLike<number>, topK?: number): any;
export declare function dotSparseQueryAndDoc(fqSparse: any, docEntry: any, slabVectors?: any[] | null): number;
export declare function buildQueryMuveraFDE(queryVecs256: any[], mt: any, weights?: number[] | null): Float32Array;
export {};
//# sourceMappingURL=succinct-flix.d.ts.map