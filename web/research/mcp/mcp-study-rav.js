/**
 * Step 8: Closed-Loop Visual Verification & Self-Correction (RaV)
 *
 * Pure zero-dependency TypeScript (browser & server safe, DAG leaf module).
 * Implements the Writer -> Renderer -> Reviewer -> Reviser contract:
 * - AABB bounding-box overlap & overflow/clip diagnostics evaluator
 * - 5-point checklist-guided critic (layout_clarity, symbol_ledger_match,
 *   interactive_state_changed, pedagogical_flow, zero_console_errors)
 * - Optional multimodal VLM critic prompt builder & response parser
 * - Targeted code-patch reviser (max 2 revisions before serving ui://)
 */
export const STUDY_RAV_MAX_REVISIONS = 2;
export const STUDY_RAV_PHASES = [
    'writer',
    'renderer',
    'reviewer',
    'reviser',
];
const STUDY_RAV_CHECKLIST_LABELS = {
    layout_clarity: 'Layout Clarity (Zero Overflow, Clipping, or Overlaps)',
    symbol_ledger_match: 'Symbol Ledger Match (Colors, Units & Graph Parity)',
    interactive_state_changed: 'Interactive State Changed Across Temporal Captures',
    pedagogical_flow: 'Pedagogical Flow & Scaffolding Anti-Leak Guard',
    zero_console_errors: 'Zero Runtime Console or Page Exceptions',
};
export const DEFAULT_STUDY_RAV_VISUAL_OVERRIDES = {
    svgHeight: 124,
    chartHeight: 76,
    nodeGapScale: 1,
    paddingScale: 1,
    compactLabels: false,
    wrapTextCss: false,
    enforceLedgerSync: true,
};
function clampRavNumber(value, min, max, fallback) {
    const num = Number(value);
    if (!Number.isFinite(num))
        return fallback;
    return Math.max(min, Math.min(max, Number(num.toFixed(2))));
}
function cleanRavString(value, maxLen) {
    return String(value ?? '')
        .replace(/[\u0000-\u001f]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, maxLen);
}
export function sanitizeStudyRavVisualOverrides(raw, base = DEFAULT_STUDY_RAV_VISUAL_OVERRIDES) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    return {
        svgHeight: Math.round(clampRavNumber(src.svgHeight, 110, 280, base.svgHeight)),
        chartHeight: Math.round(clampRavNumber(src.chartHeight, 64, 180, base.chartHeight)),
        nodeGapScale: clampRavNumber(src.nodeGapScale, 1, 1.9, base.nodeGapScale),
        paddingScale: clampRavNumber(src.paddingScale, 1, 1.6, base.paddingScale),
        compactLabels: src.compactLabels !== undefined ? Boolean(src.compactLabels) : base.compactLabels,
        wrapTextCss: src.wrapTextCss !== undefined ? Boolean(src.wrapTextCss) : base.wrapTextCss,
        enforceLedgerSync: src.enforceLedgerSync !== undefined ? Boolean(src.enforceLedgerSync) : base.enforceLedgerSync,
    };
}
export function cloneStudyRavVisualOverrides(overrides) {
    return sanitizeStudyRavVisualOverrides(overrides, DEFAULT_STUDY_RAV_VISUAL_OVERRIDES);
}
/**
 * Pure geometric AABB overlap detector for rendered DOM/SVG bounding boxes.
 * Ignores parent/child containment if caller filters same-group boxes or compares
 * sibling labels/nodes by `kind`. Tolerance=1px avoids false-positives from subpixel rounding.
 */
export function detectDomBoundingBoxOverlaps(rects, tolerancePx = 1) {
    const valid = (Array.isArray(rects) ? rects : []).filter(r => r &&
        Number.isFinite(r.x) &&
        Number.isFinite(r.y) &&
        Number.isFinite(r.width) &&
        Number.isFinite(r.height) &&
        r.width > 2 &&
        r.height > 2);
    const pairs = [];
    for (let i = 0; i < valid.length; i += 1) {
        const a = valid[i];
        for (let j = i + 1; j < valid.length; j += 1) {
            const b = valid[j];
            if (a.id === b.id)
                continue;
            // Only compare elements within peer classes that shouldn't collide visually
            const sameTier = a.kind === b.kind ||
                ((a.kind === 'svg_node' || a.kind === 'svg_label') &&
                    (b.kind === 'svg_node' || b.kind === 'svg_label') &&
                    !a.id.startsWith(`${b.id}::`) &&
                    !b.id.startsWith(`${a.id}::`));
            if (!sameTier)
                continue;
            const overlapX = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
            const overlapY = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
            if (overlapX > tolerancePx && overlapY > tolerancePx) {
                pairs.push({
                    a: a.id,
                    b: b.id,
                    aLabel: cleanRavString(a.label, 48),
                    bLabel: cleanRavString(b.label, 48),
                    overlapWidth: Math.round(overlapX),
                    overlapHeight: Math.round(overlapY),
                });
            }
        }
    }
    return pairs.slice(0, 16);
}
export function evaluateStudyRavChecklist(input) {
    const captures = Array.isArray(input.captures) ? input.captures : [];
    const overrides = sanitizeStudyRavVisualOverrides(input.visualOverrides);
    const defects = [];
    let maxOverflowPx = 0;
    let overlapCount = 0;
    let clippedCount = 0;
    let consoleErrorCount = 0;
    let interactiveStagesChanged = 0;
    for (const cap of captures) {
        const diag = cap.domDiagnostics;
        if (diag.overflowPx > maxOverflowPx)
            maxOverflowPx = diag.overflowPx;
        overlapCount += diag.overlappingPairs.length;
        clippedCount += diag.clippedElements.length;
        consoleErrorCount += diag.consoleErrors.length;
        if (cap.stage !== 'initial' && cap.stateChanged) {
            interactiveStagesChanged += 1;
        }
        if (diag.overflowPx > 2) {
            defects.push({
                code: 'overflow_detected',
                severity: 'high',
                stage: cap.stage,
                message: `${cap.label}: horizontal overflow of ${diag.overflowPx}px (scrollWidth=${diag.scrollWidth} > viewport=${diag.viewportWidth}).`,
                repairHint: 'Enable wrapTextCss and compactLabels in visualOverrides to prevent horizontal overflow.',
            });
        }
        if (diag.overlappingPairs.length > 0) {
            const first = diag.overlappingPairs[0];
            defects.push({
                code: 'overlap_detected',
                severity: 'high',
                stage: cap.stage,
                message: `${cap.label}: ${diag.overlappingPairs.length} bounding-box overlap(s) (e.g. "${first.aLabel}" vs "${first.bLabel}").`,
                repairHint: 'Increase svgHeight, nodeGapScale, and enable compactLabels to separate SVG nodes and labels.',
            });
        }
        if (diag.clippedElements.length > 0) {
            const first = diag.clippedElements[0];
            defects.push({
                code: 'clipped_text',
                severity: 'medium',
                stage: cap.stage,
                message: `${cap.label}: ${diag.clippedElements.length} clipped text element(s) (e.g. ${first.selector} "${first.text}").`,
                repairHint: 'Enable wrapTextCss and increase chartHeight/paddingScale so labels wrap instead of clipping.',
            });
        }
        if (diag.consoleErrors.length > 0) {
            defects.push({
                code: 'console_error',
                severity: 'high',
                stage: cap.stage,
                message: `${cap.label}: ${diag.consoleErrors.length} runtime error(s) — ${cleanRavString(diag.consoleErrors[0], 140)}.`,
                repairHint: 'Repair runtime DOM script handler or malformed artifact state binding.',
            });
        }
    }
    // Structural SVG crowding detection (e.g. >4 concepts packed into single-row 124px SVG)
    if (input.conceptCount > 4 && overrides.svgHeight < 170) {
        defects.push({
            code: 'svg_crowding',
            severity: 'medium',
            stage: 'initial',
            message: `Knowledge graph packs ${input.conceptCount} concepts into ${overrides.svgHeight}px height.`,
            repairHint: 'Expand svgHeight to >= 184px with multi-row layout and increased nodeGapScale.',
        });
    }
    // 1. Layout clarity score
    let layoutScore = 100;
    if (maxOverflowPx > 2)
        layoutScore -= 40;
    if (overlapCount > 0)
        layoutScore -= Math.min(45, overlapCount * 22);
    if (clippedCount > 0)
        layoutScore -= Math.min(30, clippedCount * 15);
    if (input.conceptCount > 4 && overrides.svgHeight < 170)
        layoutScore -= 18;
    layoutScore = Math.max(0, layoutScore);
    // 2. Symbol ledger match
    const ledgerErrors = input.symbolConsistency.issues.filter(i => i.severity === 'error');
    const firstCap = captures[0];
    const renderedLedgerCount = firstCap ? firstCap.domDiagnostics.renderedLedgerCount : 0;
    const ledgerOk = input.symbolConsistency.ok &&
        input.symbolConsistency.coveragePct >= 100 &&
        (captures.length === 0 || renderedLedgerCount > 0);
    if (!ledgerOk) {
        defects.push({
            code: 'symbol_ledger_drift',
            severity: ledgerErrors.length > 0 ? 'high' : 'medium',
            stage: 'initial',
            message: `Symbol Ledger consistency ${input.symbolConsistency.coveragePct}% (${input.symbolConsistency.issues.length} issue(s), rendered=${renderedLedgerCount}).`,
            repairHint: 'Rehydrate Symbol Ledger and enforce colorToken + series hex parity across SVG and chart.',
        });
    }
    const ledgerScore = ledgerOk
        ? 100
        : Math.max(25, Math.min(90, Math.round(input.symbolConsistency.coveragePct * 0.8)));
    // 3. Interactive state changed across temporal captures
    const duringAfterCount = captures.filter(c => c.stage !== 'initial').length;
    const interactiveOk = duringAfterCount > 0
        ? interactiveStagesChanged >= Math.min(2, duringAfterCount)
        : true;
    if (!interactiveOk) {
        defects.push({
            code: 'dead_interaction',
            severity: 'high',
            stage: 'during',
            message: `Only ${interactiveStagesChanged}/${duringAfterCount} simulated user interactions changed DOM state.`,
            repairHint: 'Verify click/tab/trace/quiz handlers mutate active DOM view cleanly.',
        });
    }
    const interactiveScore = interactiveOk ? 100 : interactiveStagesChanged > 0 ? 60 : 20;
    // 4. Pedagogical flow
    const pedagogyOk = input.hasPedagogyPlan && input.hasTrace && input.hasQuestion;
    if (!pedagogyOk) {
        defects.push({
            code: 'pedagogical_gap',
            severity: 'medium',
            stage: 'all',
            message: `Pedagogical flow incomplete (plan=${input.hasPedagogyPlan}, trace=${input.hasTrace}, question=${input.hasQuestion}).`,
            repairHint: 'Ensure Symbol Ledger plan, pre-computed trace, and formative quiz scaffolding ladder are present.',
        });
    }
    const pedagogyScore = pedagogyOk ? 100 : 65;
    // 5. Console errors
    const consoleOk = consoleErrorCount === 0;
    const consoleScore = consoleOk ? 100 : 0;
    const checklist = [
        {
            id: 'layout_clarity',
            label: STUDY_RAV_CHECKLIST_LABELS.layout_clarity,
            passed: layoutScore >= 80 && maxOverflowPx <= 2 && overlapCount === 0 && clippedCount === 0,
            score: layoutScore,
            details: `overflow=${maxOverflowPx}px · overlaps=${overlapCount} · clipped=${clippedCount}`,
        },
        {
            id: 'symbol_ledger_match',
            label: STUDY_RAV_CHECKLIST_LABELS.symbol_ledger_match,
            passed: ledgerOk,
            score: ledgerScore,
            details: `coverage=${input.symbolConsistency.coveragePct}% · rendered=${renderedLedgerCount} symbols · issues=${input.symbolConsistency.issues.length}`,
        },
        {
            id: 'interactive_state_changed',
            label: STUDY_RAV_CHECKLIST_LABELS.interactive_state_changed,
            passed: interactiveOk,
            score: interactiveScore,
            details: `${interactiveStagesChanged}/${Math.max(1, duringAfterCount)} temporal interaction stages mutated visible DOM state`,
        },
        {
            id: 'pedagogical_flow',
            label: STUDY_RAV_CHECKLIST_LABELS.pedagogical_flow,
            passed: pedagogyOk,
            score: pedagogyScore,
            details: `ledgerPlan=${input.hasPedagogyPlan ? 'yes' : 'no'} · trace=${input.hasTrace ? 'yes' : 'no'} · quizScaffold=${input.hasQuestion ? 'yes' : 'no'}`,
        },
        {
            id: 'zero_console_errors',
            label: STUDY_RAV_CHECKLIST_LABELS.zero_console_errors,
            passed: consoleOk,
            score: consoleScore,
            details: `${consoleErrorCount} runtime/console error(s)`,
        },
    ];
    // Merge optional multimodal VLM critic findings if available
    const vlm = input.vlmReview || null;
    if (vlm && vlm.used && Array.isArray(vlm.findings)) {
        for (const f of vlm.findings) {
            if (f.severity === 'high' || f.severity === 'medium') {
                defects.push({
                    code: 'vlm_flagged_issue',
                    severity: f.severity,
                    stage: 'all',
                    message: `VLM critic (${f.checklistId}): ${f.issue}`,
                    repairHint: f.fixSuggestion || 'Apply layout & wrapping overrides.',
                });
                const item = checklist.find(c => c.id === f.checklistId);
                if (item && f.severity === 'high') {
                    item.passed = false;
                    item.score = Math.min(item.score, 65);
                    item.details = `${item.details} · VLM: ${cleanRavString(f.issue, 90)}`;
                }
            }
        }
    }
    const rawAvg = checklist.reduce((sum, item) => sum + item.score, 0) / Math.max(1, checklist.length);
    const blendedScore = vlm && vlm.used && Number.isFinite(vlm.visualScore)
        ? Math.round(rawAvg * 0.75 + vlm.visualScore * 0.25)
        : Math.round(rawAvg);
    const highDefects = defects.filter(d => d.severity === 'high');
    const allPassed = checklist.every(c => c.passed) && highDefects.length === 0;
    return {
        ok: true,
        passed: allPassed,
        overallScore: blendedScore,
        source: vlm && vlm.used ? 'vlm_hybrid' : 'deterministic',
        summary: allPassed
            ? `Passed 5/5 RaV checks (${blendedScore}/100) · 0 overflow · 0 overlaps · 0 console errors`
            : `Flagged ${defects.length} issue(s) (${blendedScore}/100): ${defects[0]?.message || 'needs revision'}`,
        checklist,
        defects: defects.sort((a, b) => {
            const rank = { high: 0, medium: 1, low: 2 };
            return rank[a.severity] - rank[b.severity];
        }),
        ...(vlm ? { vlmReview: vlm } : {}),
    };
}
export function planStudyRavRevisionPatch(input) {
    const attempt = Math.max(1, Math.min(STUDY_RAV_MAX_REVISIONS, Math.round(input.attempt)));
    const cur = sanitizeStudyRavVisualOverrides(input.currentOverrides);
    const defects = Array.isArray(input.defects) ? input.defects : [];
    if (defects.length === 0) {
        return {
            shouldRevise: false,
            nextOverrides: cur,
            appliedDelta: {},
            repairLedger: false,
            rationale: 'No visual or pedagogical defects remaining.',
            targetDefects: [],
        };
    }
    const next = { ...cur };
    const delta = {};
    const codes = Array.from(new Set(defects.map(d => d.code)));
    let repairLedger = false;
    const hasOverlapOrCrowd = codes.includes('overlap_detected') ||
        codes.includes('svg_crowding') ||
        codes.includes('vlm_flagged_issue');
    const hasOverflowOrClip = codes.includes('overflow_detected') ||
        codes.includes('clipped_text') ||
        codes.includes('vlm_flagged_issue');
    const hasLedgerDrift = codes.includes('symbol_ledger_drift');
    if (hasOverflowOrClip) {
        if (!next.wrapTextCss) {
            next.wrapTextCss = true;
            delta.wrapTextCss = true;
        }
        if (!next.compactLabels || attempt >= 2) {
            next.compactLabels = true;
            delta.compactLabels = true;
        }
        const targetPadding = attempt === 1 ? 1.2 : 1.38;
        if (next.paddingScale < targetPadding) {
            next.paddingScale = targetPadding;
            delta.paddingScale = targetPadding;
        }
    }
    if (hasOverlapOrCrowd) {
        const targetSvgHeight = attempt === 1 ? (Number(input.conceptCount || 0) > 4 ? 204 : 176) : 232;
        if (next.svgHeight < targetSvgHeight) {
            next.svgHeight = targetSvgHeight;
            delta.svgHeight = targetSvgHeight;
        }
        const targetChartHeight = attempt === 1 ? 108 : 132;
        if (next.chartHeight < targetChartHeight) {
            next.chartHeight = targetChartHeight;
            delta.chartHeight = targetChartHeight;
        }
        const targetGap = attempt === 1 ? 1.35 : 1.65;
        if (next.nodeGapScale < targetGap) {
            next.nodeGapScale = targetGap;
            delta.nodeGapScale = targetGap;
        }
        if (!next.compactLabels) {
            next.compactLabels = true;
            delta.compactLabels = true;
        }
        if (!next.wrapTextCss) {
            next.wrapTextCss = true;
            delta.wrapTextCss = true;
        }
    }
    if (hasLedgerDrift) {
        next.enforceLedgerSync = true;
        delta.enforceLedgerSync = true;
        repairLedger = true;
    }
    const changed = Object.keys(delta).length > 0 || repairLedger;
    const reasons = [];
    if (delta.svgHeight)
        reasons.push(`expand SVG height -> ${delta.svgHeight}px`);
    if (delta.chartHeight)
        reasons.push(`expand chart -> ${delta.chartHeight}px`);
    if (delta.nodeGapScale)
        reasons.push(`node spacing ×${delta.nodeGapScale}`);
    if (delta.compactLabels)
        reasons.push('compact SVG labels');
    if (delta.wrapTextCss)
        reasons.push('enforce wrapping CSS');
    if (repairLedger)
        reasons.push('rehydrate Symbol Ledger & color parity');
    return {
        shouldRevise: changed,
        nextOverrides: sanitizeStudyRavVisualOverrides(next, cur),
        appliedDelta: delta,
        repairLedger,
        rationale: reasons.length
            ? `Revision #${attempt}: ${reasons.join(', ')}.`
            : `Revision #${attempt}: tighten layout overrides.`,
        targetDefects: codes,
    };
}
export function buildRavVlmCriticPrompt(artifactSummary, captures) {
    const capSummary = captures
        .map(c => {
        const d = c.domDiagnostics;
        return `- Stage "${c.stage}" (${c.label}, view=${c.activeView}, stateChanged=${c.stateChanged}): overflow=${d.overflowPx}px, overlaps=${d.overlappingPairs.length}, clipped=${d.clippedElements.length}, consoleErrors=${d.consoleErrors.length}, ledgerCount=${d.renderedLedgerCount}`;
    })
        .join('\n');
    return [
        'You are a strict visual QA critic evaluating temporal screenshots (Before / During / After interaction) of an interactive HTML/SVG study artifact.',
        `Artifact: "${artifactSummary.title}" (${artifactSummary.uri}), topic="${artifactSummary.topic}", concepts=${artifactSummary.conceptCount}, symbolLedger=[${artifactSummary.ledgerSymbols.join(', ')}].`,
        'DOM & Interaction Telemetry:',
        capSummary || '- No telemetry captured',
        'Inspect the attached temporal PNG screenshot(s) alongside telemetry across 4 criteria:',
        '1. layout_clarity: zero clipped text, zero overlapping SVG labels/nodes, zero horizontal cut-offs.',
        '2. symbol_ledger_match: color swatches and symbol notation match between the Symbol Ledger, graph, and chart.',
        '3. interactive_state_changed: visible UI progression across initial, during, and after screenshots.',
        '4. pedagogical_flow: clear visual hierarchy guiding concept map -> trace/timeline -> scaffolded quiz.',
        'Respond with JSON matching the schema.',
    ].join('\n');
}
export function parseRavVlmCriticResponse(rawText, modelName = 'gemini-helium') {
    try {
        const clean = String(rawText || '')
            .trim()
            .replace(/^```json\s*/i, '')
            .replace(/^```\s*/i, '')
            .replace(/\s*```$/i, '');
        const parsedRaw = JSON.parse(clean);
        if (!parsedRaw || typeof parsedRaw !== 'object' || Array.isArray(parsedRaw)) {
            return {
                used: false,
                model: modelName,
                verdict: 'revise',
                visualScore: 0,
                summary: 'VLM output was not a JSON object; relied on deterministic DOM & bounding-box critic.',
                findings: [],
            };
        }
        const parsed = parsedRaw;
        const rawVerdict = typeof parsed.verdict === 'string' ? parsed.verdict.trim().toLowerCase() : '';
        if (rawVerdict !== 'pass' && rawVerdict !== 'revise' && rawVerdict !== 'fail' && rawVerdict !== 'reject') {
            return {
                used: false,
                model: modelName,
                verdict: 'revise',
                visualScore: 0,
                summary: 'VLM output omitted or returned an unrecognized verdict; relied on deterministic DOM & bounding-box critic.',
                findings: [],
            };
        }
        const rawFindings = Array.isArray(parsed.findings) ? parsed.findings : [];
        const findings = [];
        const validChecklist = new Set([
            'layout_clarity',
            'symbol_ledger_match',
            'interactive_state_changed',
            'pedagogical_flow',
            'zero_console_errors',
        ]);
        for (const item of rawFindings.slice(0, 6)) {
            if (!item || typeof item !== 'object')
                continue;
            const obj = item;
            const cid = String(obj.checklistId || 'layout_clarity');
            const sev = String(obj.severity || 'low');
            findings.push({
                checklistId: validChecklist.has(cid) ? cid : 'layout_clarity',
                severity: sev === 'high' || sev === 'medium' ? sev : 'low',
                issue: cleanRavString(obj.issue || 'Visual observation', 180),
                fixSuggestion: cleanRavString(obj.fixSuggestion || 'Adjust layout spacing', 140),
            });
        }
        const verdict = rawVerdict === 'pass' ? 'pass' : 'revise';
        const visualScore = Math.round(clampRavNumber(parsed.visualScore, 0, 100, verdict === 'pass' ? 92 : 68));
        return {
            used: true,
            model: modelName,
            verdict,
            visualScore,
            summary: cleanRavString(parsed.summary || 'VLM visual check complete.', 220),
            findings,
        };
    }
    catch {
        return {
            used: false,
            model: modelName,
            verdict: 'pass',
            visualScore: 90,
            summary: 'VLM output could not be parsed cleanly; relied on deterministic DOM & bounding-box critic.',
            findings: [],
        };
    }
}
export function summarizeStudyRavReport(report) {
    return {
        verified: Boolean(report.verified),
        passed: Boolean(report.passed),
        runner: report.runner,
        vlmUsed: Boolean(report.vlmUsed),
        revisionCount: Number(report.revisionCount || 0),
        maxRevisions: Number(report.maxRevisions || STUDY_RAV_MAX_REVISIONS),
        overallScore: Number(report.overallScore || 0),
        domSummary: { ...report.domSummary },
        checklist: report.checklist.map(c => ({ ...c })),
        revisions: report.revisions.map(r => ({
            ...r,
            targetDefects: [...r.targetDefects],
            appliedOverrides: { ...r.appliedOverrides },
        })),
        verifiedAt: String(report.verifiedAt || new Date().toISOString()),
    };
}
//# sourceMappingURL=mcp-study-rav.js.map