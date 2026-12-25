from __future__ import annotations

import base64
import hashlib
import json
import math
import os
import random
import re
import struct
from collections import Counter, defaultdict
from pathlib import Path

from kb_parse import (
    build_compact_qmap,
    extract_all_user_questions_from_chunk,
    extract_toc_chapters,
    match_known_chapter,
    normalize_comma_numbers,
    smart_truncate,
    strip_distiller_comments,
    strip_md_noise,
    strip_source_url_noise,
    tokenize_search_terms,
    utf8_len,
)

try:
    import numpy as np
except ImportError:
    np = None

from kb_build.constants import (
    FDE_BIN_VER_EF2,
    FDE_ROUTER_MAGIC,
    FDE_ROUTER_SLAB_FORMAT,
    FDE_SPARSE_ENCODING,
    FDE_SUCCINCT_ENCODING,
    MRL_DIM,
    MUVERA_FDE_DIM,
    MUVERA_KSIM,
    MUVERA_PROJ,
    MUVERA_REPS,
    MUVERA_SPARSE_K,
    SIDX_SHORT_WHITELIST,
    SIDX_STOPWORDS,
)
from kb_build.vectors import (
    _compute_doc_muvera_fde_unit,
    _decode_int8_b64_py,
    _infer_curriculum_profile_py,
    _extract_iso_date_py,
    _norm_exam_py,
    _norm_stage_py,
    _round_down_5,
    _round_up_5,
    apply_corpus_mean_centering,
    build_muvera_projections,
    compute_corpus_hubness_scores,
    compute_corpus_top_pcs_mrl256,
    decode_f16_to_mrl256,
    pack_binary_sign_b64,
    quantize_int8_b64,
)

def encode_succinct_sorted_array_py(sorted_idx: list[int], universe: int = MUVERA_FDE_DIM) -> tuple[int, bytes]:
    """
    SuccinctSortedArray (Elias-Fano, Dec 2026) magnitude-adaptive encoding for strictly
    non-decreasing coordinate indices `sorted_idx` in `[0, universe)`.
    Matches JS `encodeSuccinctSortedArray` byte-for-byte.
    """
    k = len(sorted_idx or ())
    u_val = max(1, int(universe or MUVERA_FDE_DIM))
    if k <= 0:
        return 0, b""
    ratio = u_val // k
    low_bits = min(15, ratio.bit_length() - 1) if ratio >= 1 else 0
    low_mask = (1 << low_bits) - 1
    low_byte_len = (k * low_bits + 7) >> 3
    last_val = min(u_val - 1, max(0, int(sorted_idx[-1])))
    max_upper_bit = (last_val >> low_bits) + k - 1
    upper_byte_len = (max_upper_bit >> 3) + 1
    out = bytearray(low_byte_len + upper_byte_len)

    if low_bits > 0:
        bit_buf = 0
        bit_count = 0
        out_pos = 0
        for raw_v in sorted_idx:
            v = min(u_val - 1, max(0, int(raw_v)))
            bit_buf |= (v & low_mask) << bit_count
            bit_count += low_bits
            while bit_count >= 8:
                out[out_pos] = bit_buf & 0xFF
                out_pos += 1
                bit_buf >>= 8
                bit_count -= 8
        if bit_count > 0 and out_pos < low_byte_len:
            out[out_pos] = bit_buf & 0xFF

    for p, raw_v in enumerate(sorted_idx):
        v = min(u_val - 1, max(0, int(raw_v)))
        bit_idx = (v >> low_bits) + p
        out[low_byte_len + (bit_idx >> 3)] |= 1 << (bit_idx & 7)

    return low_bits, bytes(out)


def decode_succinct_sorted_array_py(data: bytes, count: int, low_bits: int, offset: int = 0, byte_end: int = -1) -> list[int]:
    """Decode Elias-Fano SuccinctSortedArray bytes via LSB bitscan."""
    k = max(0, int(count or 0))
    if k == 0:
        return []
    lb = max(0, min(15, int(low_bits or 0)))
    low_byte_len = (k * lb + 7) >> 3
    low_start = offset
    upper_start = offset + low_byte_len
    end = min(len(data), byte_end) if byte_end > 0 else len(data)
    low_mask = (1 << lb) - 1

    bit_buf = 0
    bit_count = 0
    low_ptr = low_start
    out: list[int] = []
    for byte_ptr in range(upper_start, end):
        if len(out) >= k:
            break
        w = data[byte_ptr]
        if w == 0:
            continue
        base_bit = (byte_ptr - upper_start) << 3
        while w != 0 and len(out) < k:
            lsb = w & -w
            bit_in_byte = lsb.bit_length() - 1
            q = (base_bit | bit_in_byte) - len(out)
            low_val = 0
            if lb > 0:
                while bit_count < lb and low_ptr < upper_start:
                    bit_buf |= data[low_ptr] << bit_count
                    low_ptr += 1
                    bit_count += 8
                low_val = bit_buf & low_mask
                bit_buf >>= lb
                bit_count -= lb
            out.append((q << lb) | low_val)
            w ^= lsb
    return out


# ---------------------------------------------------------------------------
# RRRBitVec (15-bit binomial blocks) + FliX Flipped Shard Index (FLIX01)
# ---------------------------------------------------------------------------

RRR_BLOCK_SIZE = 15
FLIX_MAGIC_PY = b"FLIX01\x00\x00"
FLIX_BUCKET_SIZE_PY = 16

_RRR_BINOM: list[list[int]] = []
for _n in range(16):
    _row = [0] * 16
    _row[0] = 1
    for _k in range(1, _n + 1):
        _row[_k] = _RRR_BINOM[_n - 1][_k - 1] + _RRR_BINOM[_n - 1][_k]
    _RRR_BINOM.append(_row)

_RRR_CLASS_OFFSET_BITS: list[int] = [
    0 if _RRR_BINOM[15][_c] <= 1 else (_RRR_BINOM[15][_c] - 1).bit_length()
    for _c in range(16)
]


def _write_varuint_py(out: bytearray, val: int) -> None:
    v = max(0, int(val))
    while v >= 0x80:
        out.append((v & 0x7F) | 0x80)
        v >>= 7
    out.append(v & 0x7F)


def _read_varuint_py(data: bytes, pos: int) -> tuple[int, int]:
    val = 0
    shift = 0
    n = len(data)
    while pos < n:
        b = data[pos]
        pos += 1
        val |= (b & 0x7F) << shift
        if (b & 0x80) == 0:
            break
        shift += 7
    return val, pos


def _encode_rrr_block_15_py(block_val: int) -> tuple[int, int]:
    v = block_val & 0x7FFF
    c = v.bit_count() if hasattr(v, "bit_count") else bin(v).count("1")
    if c == 0 or c == 15:
        return c, 0
    o = 0
    rem = c
    for i in range(14, -1, -1):
        if rem <= 0:
            break
        if (v >> i) & 1:
            o += _RRR_BINOM[i][rem]
            rem -= 1
    return c, o


def _decode_rrr_block_15_py(c: int, o: int) -> int:
    if c <= 0:
        return 0
    if c >= 15:
        return 0x7FFF
    v = 0
    rem = c
    rank = o
    for i in range(14, -1, -1):
        if rem <= 0:
            break
        comb = _RRR_BINOM[i][rem]
        if rank >= comb:
            v |= 1 << i
            rank -= comb
            rem -= 1
    return v


def _read_bits_le_py(data: bytes, bit_pos: int, count: int) -> int:
    if count <= 0:
        return 0
    byte_idx = bit_pos >> 3
    bit_off = bit_pos & 7
    acc = 0
    shift = 0
    rem = count
    n_bytes = len(data)
    while rem > 0 and byte_idx < n_bytes:
        take = min(rem, 8 - bit_off)
        mask = (1 << take) - 1
        acc |= ((data[byte_idx] >> bit_off) & mask) << shift
        shift += take
        rem -= take
        byte_idx += 1
        bit_off = 0
    return acc


def encode_rrr_stream_py(num_bits: int, words: list[int]) -> bytes:
    """Encode raw 15-bit RRR `(class, offset)` bitstream matching JS `encodeRRRStreamBytes`."""
    n = max(0, int(num_bits or 0))
    if n == 0:
        return b""
    num_blocks = (n + RRR_BLOCK_SIZE - 1) // RRR_BLOCK_SIZE
    out = bytearray()
    bit_buf = 0
    bit_cnt = 0

    def push_bits(val: int, n_bits: int) -> None:
        nonlocal bit_buf, bit_cnt
        if n_bits <= 0:
            return
        bit_buf |= (val & ((1 << n_bits) - 1)) << bit_cnt
        bit_cnt += n_bits
        while bit_cnt >= 8:
            out.append(bit_buf & 0xFF)
            bit_buf >>= 8
            bit_cnt -= 8

    for b in range(num_blocks):
        start_bit = b * RRR_BLOCK_SIZE
        wi = start_bit >> 5
        bo = start_bit & 31
        val = (words[wi] if wi < len(words) else 0) >> bo
        if bo > 17 and wi + 1 < len(words):
            val |= words[wi + 1] << (32 - bo)
        rem_bits = min(RRR_BLOCK_SIZE, n - start_bit)
        raw_block = val & ((1 << rem_bits) - 1)
        c, o = _encode_rrr_block_15_py(raw_block)
        push_bits(c, 4)
        o_bits = _RRR_CLASS_OFFSET_BITS[c]
        if o_bits > 0:
            push_bits(o, o_bits)

    if bit_cnt > 0:
        out.append(bit_buf & 0xFF)
    return bytes(out)


def decode_rrr_stream_to_words_py(num_bits: int, stream: bytes) -> list[int]:
    """Decode raw 15-bit RRR bitstream into uint32 words matching JS `decodeRRRStreamToWords`."""
    n = max(0, int(num_bits or 0))
    nw = (n + 31) >> 5
    words = [0] * nw
    if n == 0:
        return words
    num_blocks = (n + RRR_BLOCK_SIZE - 1) // RRR_BLOCK_SIZE
    bit_pos = 0
    for b in range(num_blocks):
        c = _read_bits_le_py(stream, bit_pos, 4)
        bit_pos += 4
        o_bits = _RRR_CLASS_OFFSET_BITS[c]
        o = _read_bits_le_py(stream, bit_pos, o_bits) if o_bits > 0 else 0
        bit_pos += o_bits
        if c == 0:
            continue
        b_val = _decode_rrr_block_15_py(c, o)
        start_bit = b * RRR_BLOCK_SIZE
        wi = start_bit >> 5
        bo = start_bit & 31
        words[wi] = (words[wi] | ((b_val << bo) & 0xFFFFFFFF)) & 0xFFFFFFFF
        if bo > 17 and wi + 1 < nw:
            words[wi + 1] = (words[wi + 1] | (b_val >> (32 - bo))) & 0xFFFFFFFF
    rem = n & 31
    if nw > 0 and rem != 0:
        words[nw - 1] &= (1 << rem) - 1
    return words


def encode_rrr_bitvec_py(num_bits: int, indices: list[int] | set[int]) -> bytes:
    """Encode `(varuint numBits + RRR stream)` matching JS `RRRBitVec.fromIndices().encodeBytes()`."""
    n = max(0, int(num_bits or 0))
    nw = (n + 31) >> 5
    words = [0] * nw
    for raw_idx in indices or ():
        idx = int(raw_idx)
        if 0 <= idx < n:
            words[idx >> 5] |= 1 << (idx & 31)
    out = bytearray()
    _write_varuint_py(out, n)
    out.extend(encode_rrr_stream_py(n, words))
    return bytes(out)


def decode_rrr_bitvec_py(data: bytes) -> tuple[int, list[int]]:
    """Decode `RRRBitVec` bytes to `(num_bits, set_indices)`."""
    n, pos = _read_varuint_py(data, 0)
    words = decode_rrr_stream_to_words_py(n, data[pos:])
    idxs: list[int] = []
    for wi, w in enumerate(words):
        cur = w
        base = wi << 5
        while cur:
            lsb = cur & -cur
            idx = base + (lsb.bit_length() - 1)
            if idx < n:
                idxs.append(idx)
            cur ^= lsb
    return n, idxs


_COMMA_NUM_RE_PY = re.compile(r"\b\d{1,3}(?:,\d{2})*,\d{3}\b")
_LEX_SPLIT_RE_PY = re.compile(r"[^a-z0-9_.\-%]+")
_HYPHEN_ALPHA_RE_PY = re.compile(r"[a-z]-[a-z]")
_BODY_TF_MULT_RE_PY = re.compile(r"\*\d+")
_L1_WORD_RE_PY = re.compile(r"\bl1\b|mastery", re.I)
_L2_WORD_RE_PY = re.compile(r"\bl2\b|digest", re.I)


def _flix_normalize_comma_nums_py(s: str) -> str:
    return _COMMA_NUM_RE_PY.sub(lambda m: m.group(0).replace(",", ""), str(s or ""))


def _flix_split_lex_words_py(s: str) -> list[str]:
    norm = _flix_normalize_comma_nums_py(s).lower()
    raw_parts = [p for p in _LEX_SPLIT_RE_PY.split(norm) if p]
    out: list[str] = []
    for tok in raw_parts:
        out.append(tok)
        if "_" in tok or _HYPHEN_ALPHA_RE_PY.search(tok):
            subs = [sp for sp in re.split(r"[_\-]+", tok) if sp]
            if len(subs) > 1:
                for sp in subs:
                    if sp and sp != tok:
                        out.append(sp)
    return out


def _flix_infer_granularity_py(it: dict) -> str:
    raw_doc_type = str(it.get("doc_type") or "").strip().lower()
    kind = str(it.get("kind") or "").strip().lower()
    title = str(it.get("title") or "").strip().lower()
    doc_id = str(it.get("doc_id") or "").strip().lower()
    doc_type = raw_doc_type
    if not doc_type:
        if it.get("is_topic_mastery") or (
            kind == "topic_rollup"
            and not it.get("is_l2_digest")
            and (_L1_WORD_RE_PY.search(title) or "topic-mastery" in doc_id)
        ):
            doc_type = "topic_mastery"
        elif kind == "core":
            doc_type = "core"
        elif it.get("is_l2_digest") or kind == "distilled" or (
            kind == "topic_rollup" and (_L2_WORD_RE_PY.search(title) or "topic-mastery" not in doc_id)
        ):
            doc_type = "l2_digest"
        elif it.get("is_kb_pattern"):
            doc_type = "kb_pattern"
        elif kind == "semantic":
            doc_type = "cluster"
        elif it.get("is_compendium") or doc_id.startswith("kb/"):
            doc_type = "compendium"
        else:
            doc_type = "study_part"
    gran = str(it.get("granularity") or "").strip().upper()
    if gran not in ("L1", "L2", "L3"):
        if doc_type in ("topic_mastery", "core"):
            gran = "L1"
        elif doc_type in ("l2_digest", "kb_pattern", "cluster"):
            gran = "L2"
        else:
            gran = "L3"
    return gran


def encode_flix_binary_v1_py(num_docs: int, sorted_terms: list[str], posting_words_by_term: dict[str, list[int]]) -> bytes:
    """Pack FLIX01 front-coded vocabulary + headerless 15-bit RRR postings matching JS `encodeFlixBinaryV1`."""
    n_terms = len(sorted_terms)
    b_size = FLIX_BUCKET_SIZE_PY
    n_buckets = (n_terms + b_size - 1) // b_size if n_terms > 0 else 0
    header_len = 20 + n_buckets * 4
    bucket_offsets: list[int] = [0] * n_buckets
    body = bytearray()

    for b in range(n_buckets):
        bucket_offsets[b] = header_len + len(body)
        t_start = b * b_size
        t_end = min(n_terms, t_start + b_size)
        prev_bytes = b""
        for ti in range(t_start, t_end):
            term = sorted_terms[ti]
            cur_bytes = term.encode("utf-8")
            lcp = 0
            if ti > t_start:
                lim = min(255, len(prev_bytes), len(cur_bytes))
                while lcp < lim and prev_bytes[lcp] == cur_bytes[lcp]:
                    lcp += 1
            suf_len = len(cur_bytes) - lcp
            body.append(lcp & 0xFF)
            _write_varuint_py(body, suf_len)
            body.extend(cur_bytes[lcp:])
            post_bytes = encode_rrr_stream_py(num_docs, posting_words_by_term[term])
            _write_varuint_py(body, len(post_bytes))
            body.extend(post_bytes)
            prev_bytes = cur_bytes

    hdr = bytearray(header_len)
    struct.pack_into("<8sIIHH", hdr, 0, FLIX_MAGIC_PY, num_docs & 0xFFFFFFFF, n_terms & 0xFFFFFFFF, b_size, n_buckets)
    for b, off in enumerate(bucket_offsets):
        struct.pack_into("<I", hdr, 20 + b * 4, off & 0xFFFFFFFF)
    hdr.extend(body)
    return bytes(hdr)


def build_flix_shard_index_py(items: list[dict]) -> dict:
    """
    Build FliX flipped shard index (`_flix`) for any idx shard `items` list.
    Stores exact BM25F doc lengths, RRRBitVec predicate masks, and FLIX01 vocab+postings.
    """
    n = len(items or ())
    doc_lens: list[int] = [20] * n
    sum_dl = 0
    term_sets: dict[str, list[int]] = defaultdict(list)
    pred_sets: dict[str, list[int]] = defaultdict(list)

    for i, it in enumerate(items or ()):
        it = it or {}
        title_str = " ".join([
            str(it.get("title") or ""),
            " ".join(str(x) for x in (it.get("subtypes") or ())),
            " ".join(str(x) for x in (it.get("archetypes") or ())),
            " ".join(str(x) for x in (it.get("hooks") or ())),
        ])
        q_str = " | ".join(str(x) for x in (it.get("questions") or ()))
        meta_str = " ".join([
            " ".join(str(x) for x in (it.get("shifts") or ())),
            " ".join(str(x) for x in (it.get("concepts") or ())),
            " ".join(str(x) for x in (it.get("keywords") or ())),
            " ".join(str(x) for x in (it.get("sections") or ())),
            str(it.get("outcome") or ""),
        ])
        body_tf_plain = _BODY_TF_MULT_RE_PY.sub("", str(it.get("body_tf") or ""))
        body_str = " ".join([
            " ".join(str(x) for x in (it.get("numbers") or ())),
            str(it.get("body_vocab") or ""),
            body_tf_plain,
            str(it.get("summary") or ""),
        ])

        title_w = set(_flix_split_lex_words_py(title_str))
        q_w = set(_flix_split_lex_words_py(q_str))
        meta_w = set(_flix_split_lex_words_py(meta_str))
        body_w = set(_flix_split_lex_words_py(body_str))

        dl = max(20, len(body_w) + len(meta_w))
        doc_lens[i] = dl
        sum_dl += dl

        for tok in (title_w | q_w | meta_w | body_w):
            if tok:
                term_sets[tok].append(i)

        subj = str(it.get("subject") or "").strip().lower()
        src_subj = str(it.get("source_subject") or "").strip().lower()
        if subj:
            pred_sets[f"s:{subj}"].append(i)
        if src_subj:
            pred_sets[f"ss:{src_subj}"].append(i)
        if subj == "miscellaneous" or (subj == "distilled" and src_subj == "miscellaneous"):
            pred_sets["misc_eff"].append(i)
        if it.get("outcome"):
            pred_sets[f"o:{str(it.get('outcome')).strip().lower()}"].append(i)
        if it.get("kind"):
            pred_sets[f"k:{str(it.get('kind')).strip().lower()}"].append(i)
        if it.get("is_kb_pattern"):
            pred_sets["pat"].append(i)
        gran = _flix_infer_granularity_py(it)
        if gran:
            pred_sets[f"g:{gran}"].append(i)
        cprof = _infer_curriculum_profile_py(it)
        if cprof["exams"]:
            pred_sets["e_tagged"].append(i)
            for ex in cprof["exams"]:
                pred_sets[f"e:{ex}"].append(i)
        if cprof["stages"]:
            pred_sets["st_tagged"].append(i)
            for st in cprof["stages"]:
                pred_sets[f"st:{st}"].append(i)
        if cprof["syllabus_nodes"]:
            pred_sets["sn_tagged"].append(i)
            for sn in cprof["syllabus_nodes"]:
                pred_sets[f"sn:{sn}"].append(i)

    nw = (n + 31) >> 5
    sorted_terms = sorted(term_sets.keys())
    posting_words_by_term: dict[str, list[int]] = {}
    for term in sorted_terms:
        words = [0] * nw
        for idx in term_sets[term]:
            words[idx >> 5] |= 1 << (idx & 31)
        posting_words_by_term[term] = words

    pred_obj = {
        k: base64.b64encode(encode_rrr_bitvec_py(n, idxs)).decode("ascii")
        for k, idxs in sorted(pred_sets.items())
    }
    avg_dl = round(sum_dl / n, 2) if n > 0 else 280
    vbin_bytes = encode_flix_binary_v1_py(n, sorted_terms, posting_words_by_term)
    return {
        "v": 1,
        "n": n,
        "avg_dl": avg_dl,
        "dl": doc_lens,
        "full_vocab": True,
        "pred": pred_obj,
        "vbin": base64.b64encode(vbin_bytes).decode("ascii"),
    }



def _select_topk_sparse_coords_py(fde_vec: list[float], top_k: int = MUVERA_SPARSE_K) -> tuple[list[int], list[int], float, int] | None:
    n = len(fde_vec or [])
    if not n:
        return None
    k_cap = max(1, min(n, int(top_k or MUVERA_SPARSE_K)))
    active = [(abs(float(v)), i, float(v)) for i, v in enumerate(fde_vec) if abs(float(v)) > 1e-8]
    if not active:
        return [0], [0], 0.0, n
    active.sort(key=lambda t: (-t[0], t[1]))
    picked = sorted(active[:k_cap], key=lambda t: t[1])
    norm = math.sqrt(sum(t[2] * t[2] for t in picked)) or 1.0
    unit_vals = [t[2] / norm for t in picked]
    max_abs = max((abs(v) for v in unit_vals), default=0.0)
    scale = (max_abs / 127.0) if max_abs > 1e-12 else (1.0 / 127.0)
    q_vals = [max(-127, min(127, int(round(v / scale)))) for v in unit_vals]
    return [t[1] for t in picked], q_vals, scale, n


def encode_sparse_fde(fde_vec: list[float], top_k: int = MUVERA_SPARSE_K) -> dict | None:
    """
    Single-Stage Sparse Coding for MUVERA FDE (SSR-style Top-K sparsification, ICML 2026):
    Retains the Top-K largest-magnitude non-zero FDE coordinates, L2-renormalizes,
    and packs (uint16 index array, int8 quantized value array, float scale).
    """
    sel = _select_topk_sparse_coords_py(fde_vec, top_k=top_k)
    if sel is None:
        return None
    idxs, q_vals, scale, n = sel
    si_b64 = base64.b64encode(struct.pack(f"<{len(idxs)}H", *idxs)).decode("ascii")
    sv_b64 = base64.b64encode(struct.pack(f"<{len(q_vals)}b", *q_vals)).decode("ascii")
    return {
        "si": si_b64,
        "sv": sv_b64,
        "s": 0.0 if scale == 0.0 else round(scale, 8),
        "k": len(idxs),
        "dim": n,
    }


def pack_sparse_fde_binary_py(
    fde_or_sparse: list[float] | dict,
    top_k: int = MUVERA_SPARSE_K,
    dim: int = MUVERA_FDE_DIM,
) -> bytes | None:
    """
    Pack a float FDE vector or sparse dict (`si`/`sv` or `sf`) into compact binary:
    [flags(u8)][k(u16_le)][dim(u16_le)][scale(f32_le)][int8[k]][SuccinctSortedArray].
    """
    if isinstance(fde_or_sparse, dict):
        if fde_or_sparse.get("sf"):
            raw = base64.b64decode(str(fde_or_sparse["sf"]).encode("ascii"))
            if unpack_sparse_fde_binary_py(raw) is not None:
                return raw
        si_str = fde_or_sparse.get("si") or fde_or_sparse.get("sp_i") or ""
        sv_str = fde_or_sparse.get("sv") or fde_or_sparse.get("sp_v") or ""
        if si_str and sv_str:
            idx_bytes = base64.b64decode(si_str.encode("ascii"))
            val_bytes = base64.b64decode(sv_str.encode("ascii"))
            count = min(len(idx_bytes) // 2, len(val_bytes))
            idxs = list(struct.unpack(f"<{count}H", idx_bytes[: count * 2]))
            q_vals = list(struct.unpack(f"<{count}b", val_bytes[:count]))
            scale = float(fde_or_sparse.get("s") or fde_or_sparse.get("sp_s") or 0.0)
            eff_dim = max(1, int(fde_or_sparse.get("dim") or dim or MUVERA_FDE_DIM))
        elif fde_or_sparse.get("b"):
            dense = _decode_int8_b64_py(fde_or_sparse["b"], float(fde_or_sparse.get("s", 0.0) or 0.0))
            sel = _select_topk_sparse_coords_py(dense, top_k=top_k)
            if sel is None:
                return None
            idxs, q_vals, scale, eff_dim = sel
        else:
            return None
    else:
        sel = _select_topk_sparse_coords_py(fde_or_sparse, top_k=top_k)
        if sel is None:
            return None
        idxs, q_vals, scale, eff_dim = sel

    k = len(idxs)
    low_bits, ef_bytes = encode_succinct_sorted_array_py(idxs, universe=eff_dim)
    flags = FDE_BIN_VER_EF2 | (low_bits & 0x0F)
    hdr = struct.pack("<BHHf", flags, k, eff_dim, float(scale))
    vals_bytes = struct.pack(f"<{k}b", *q_vals) if k > 0 else b""
    return hdr + vals_bytes + ef_bytes


def unpack_sparse_fde_binary_py(raw_bytes: bytes) -> dict | None:
    if not raw_bytes or len(raw_bytes) < 9:
        return None
    flags, k, eff_dim, scale = struct.unpack_from("<BHHf", raw_bytes, 0)
    if (flags & 0xF0) != FDE_BIN_VER_EF2:
        return None
    if 9 + k > len(raw_bytes):
        return None
    low_bits = flags & 0x0F
    vals = list(struct.unpack_from(f"<{k}b", raw_bytes, 9)) if k > 0 else []
    idxs = decode_succinct_sorted_array_py(raw_bytes, k, low_bits, offset=9 + k)
    return {
        "idx": idxs,
        "vals": vals,
        "scale": float(scale),
        "dim": max(1, int(eff_dim)),
        "k": k,
    }


def encode_succinct_sparse_fde_py(fde_vec: list[float], top_k: int = MUVERA_SPARSE_K) -> dict | None:
    raw = pack_sparse_fde_binary_py(fde_vec, top_k=top_k)
    if raw is None:
        return None
    _flags, k, eff_dim, _scale = struct.unpack_from("<BHHf", raw, 0)
    return {
        "sf": base64.b64encode(raw).decode("ascii"),
        "k": k,
        "dim": eff_dim,
    }


def emit_split_fde_router_py(router_rel: str, router_payload: dict) -> dict:
    """
    Pack router vector payloads (from `entries` & `facet_indexes`) into a deduplicated
    contiguous `FDER02` binary slab (`fde-router.bin`) using SuccinctSortedArray (Elias-Fano)
    coordinate compression, leaving lightweight integer `"fv"` references in `fde-router.json`.
    """
    router_path = Path(router_rel)
    slab_rel = re.sub(r"\.json$", ".bin", router_rel)
    slab_path = Path(slab_rel)
    default_dim = int(router_payload.get("fde_dim") or MUVERA_FDE_DIM)
    default_k = int(router_payload.get("sparse_k") or MUVERA_SPARSE_K)

    vec_records: list[bytes] = []
    rec_dedup: dict[bytes, int] = {}

    def _compact_entry_list(items: list[dict] | None) -> list[dict]:
        out_items: list[dict] = []
        for entry in (items or ()):
            if not isinstance(entry, dict):
                continue
            packed = pack_sparse_fde_binary_py(entry, top_k=default_k, dim=default_dim)
            clean = {k: v for k, v in entry.items() if k not in {"b", "s", "si", "sv", "sp_i", "sp_v", "sp_s", "sf", "k", "fv"}}
            if packed is not None:
                vid = rec_dedup.get(packed)
                if vid is None:
                    vid = len(vec_records)
                    rec_dedup[packed] = vid
                    vec_records.append(packed)
                clean["fv"] = vid
            else:
                for copy_k in ("b", "s", "si", "sv", "sf", "k"):
                    if copy_k in entry:
                        clean[copy_k] = entry[copy_k]
            out_items.append(clean)
        return out_items

    out_payload = dict(router_payload)
    out_payload["entries"] = _compact_entry_list(router_payload.get("entries"))
    raw_facets = router_payload.get("facet_indexes") or {}
    if isinstance(raw_facets, dict):
        out_facets: dict[str, list[dict]] = {}
        for bucket, lst in raw_facets.items():
            out_facets[bucket] = _compact_entry_list(lst if isinstance(lst, list) else [])
        out_payload["facet_indexes"] = out_facets

    vec_count = len(vec_records)
    dir_end = 16 + (vec_count + 1) * 4
    offsets: list[int] = [dir_end]
    cur = dir_end
    for rec in vec_records:
        cur += len(rec)
        offsets.append(cur)

    slab_buf = bytearray(FDE_ROUTER_MAGIC)
    slab_buf.extend(struct.pack("<II", vec_count, 0))
    slab_buf.extend(struct.pack(f"<{vec_count + 1}I", *offsets))
    for rec in vec_records:
        slab_buf.extend(rec)

    slab_path.parent.mkdir(parents=True, exist_ok=True)
    slab_path.write_bytes(bytes(slab_buf))

    out_payload["version"] = max(9, int(router_payload.get("version") or 0))
    out_payload["fde_encoding"] = FDE_SUCCINCT_ENCODING
    out_payload["fde_slab"] = slab_rel
    out_payload["fde_slab_format"] = FDE_ROUTER_SLAB_FORMAT
    out_payload["fde_slab_count"] = vec_count
    out_payload["fde_slab_bytes"] = len(slab_buf)

    router_path.parent.mkdir(parents=True, exist_ok=True)
    router_path.write_text(json.dumps(out_payload, ensure_ascii=False), encoding="utf-8")
    return out_payload


def decode_sparse_fde_py(sp_obj: dict, dim: int = MUVERA_FDE_DIM) -> list[float]:
    if not isinstance(sp_obj, dict):
        return [0.0] * dim
    if sp_obj.get("sf"):
        raw = base64.b64decode(str(sp_obj["sf"]).encode("ascii"))
        unpacked = unpack_sparse_fde_binary_py(raw)
        if unpacked is not None:
            eff_dim = int(unpacked.get("dim") or dim or MUVERA_FDE_DIM)
            out = [0.0] * eff_dim
            sc = unpacked["scale"]
            for pos, qv in zip(unpacked["idx"], unpacked["vals"]):
                if 0 <= pos < eff_dim:
                    out[pos] = qv * sc
            return out
    if sp_obj.get("b") and not (sp_obj.get("si") or sp_obj.get("sp_i")):
        return _decode_int8_b64_py(sp_obj["b"], float(sp_obj.get("s", 0.0) or 0.0))
    si_str = sp_obj.get("si") or sp_obj.get("sp_i") or ""
    sv_str = sp_obj.get("sv") or sp_obj.get("sp_v") or ""
    if not si_str or not sv_str:
        return [0.0] * dim
    eff_dim = int(sp_obj.get("dim") or dim or MUVERA_FDE_DIM)
    idx_bytes = base64.b64decode(si_str.encode("ascii"))
    val_bytes = base64.b64decode(sv_str.encode("ascii"))
    count = min(len(idx_bytes) // 2, len(val_bytes))
    idxs = struct.unpack(f"<{count}H", idx_bytes[: count * 2])
    vals = struct.unpack(f"<{count}b", val_bytes[:count])
    scale = float(sp_obj.get("s") or sp_obj.get("sp_s") or 0.0)
    out = [0.0] * eff_dim
    for pos, qv in zip(idxs, vals):
        if 0 <= pos < eff_dim:
            out[pos] = qv * scale
    return out


def compute_doc_muvera_fde(vecs_256: list[list[float]], proj_tables) -> tuple[str, float] | None:
    fde_unit = _compute_doc_muvera_fde_unit(vecs_256, proj_tables)
    if fde_unit is None:
        return None
    return quantize_int8_b64(fde_unit)


def compute_doc_muvera_sparse_fde(
    vecs_256: list[list[float]],
    proj_tables,
    top_k: int = MUVERA_SPARSE_K,
) -> dict | None:
    fde_unit = _compute_doc_muvera_fde_unit(vecs_256, proj_tables)
    if fde_unit is None:
        return None
    return encode_sparse_fde(fde_unit, top_k=top_k)


FDE_FACET_BUCKETS = ("concept", "trap", "problems")


def normalize_fde_facet_bucket(raw_facet: str | None) -> str:
    low = str(raw_facet or "").strip().lower()
    if low in {"trap", "mistake", "mistakes", "weak", "shift", "bottleneck"}:
        return "trap"
    if low in {"problems", "problem", "question", "questions", "drill", "example"}:
        return "problems"
    return "concept"


def compute_facet_muvera_fdes(
    vecs_with_facets: list[tuple[str, list[float]]],
    proj_tables,
    include_sparse: bool = False,
    sparse_k: int = MUVERA_SPARSE_K,
) -> dict[str, dict]:
    if not vecs_with_facets:
        return {}
    by_bucket: dict[str, list[list[float]]] = defaultdict(list)
    for raw_f, vec in vecs_with_facets:
        if not vec or sum(x * x for x in vec) <= 1e-12:
            continue
        by_bucket[normalize_fde_facet_bucket(raw_f)].append(vec)
    out: dict[str, dict] = {}
    for bucket in FDE_FACET_BUCKETS:
        b_vecs = by_bucket.get(bucket)
        if not b_vecs:
            continue
        fde_unit = _compute_doc_muvera_fde_unit(b_vecs, proj_tables)
        if fde_unit is None:
            continue
        b64, sc = quantize_int8_b64(fde_unit)
        rec = {"b": b64, "s": sc, "count": len(b_vecs)}
        if include_sparse:
            sp = encode_sparse_fde(fde_unit, top_k=sparse_k)
            if sp:
                rec["sparse"] = sp
                rec["si"] = sp["si"]
                rec["sv"] = sp["sv"]
                rec["k"] = sp["k"]
        out[bucket] = rec
    return out
