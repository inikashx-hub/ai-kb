export declare const CALC_STORE_KEY = "ai_kb_rapid_calc_v1";
export type CalcOp = '+' | '-' | '*' | '/';
export interface CalcSettings {
    presetId: string;
    mode: 'flash' | 'chain';
    operations: CalcOp[];
    numbersPerQuestion: number;
    digitsPerNumber: number;
    maxMultiplier: number;
    allowNegative: boolean;
    flashSpeedMs: number;
    questionsPerSession: number;
    timeLimitSec: number;
    theme?: 'slate' | 'oled' | 'paper';
    accent?: 'blue' | 'emerald' | 'amber' | 'violet';
    numberFont?: 'mono' | 'sans';
    numberSize?: number;
    soundEffects?: boolean;
    onScreenKeypad?: boolean;
}
export interface CalcPreset {
    id: string;
    label: string;
    subtitle: string;
    kind: 'chain' | 'di-percent' | 'powers-sprint';
    settings: Omit<CalcSettings, 'presetId' | 'theme' | 'accent' | 'numberFont' | 'numberSize' | 'soundEffects' | 'onScreenKeypad'> | null;
}
export declare const CALC_PRESETS: CalcPreset[];
export declare const DEFAULT_CALC_SETTINGS: Required<CalcSettings>;
export declare const OP_GLYPHS: Record<CalcOp, string>;
export declare function createSeededRng(seed?: number): () => number;
export declare function clampCalcSettings(raw?: Partial<CalcSettings> | any): Required<CalcSettings>;
export declare function applyCalcPreset(currentSettings: Partial<CalcSettings> | any, presetId: string): Required<CalcSettings>;
export declare function getPresetMeta(presetId?: string): CalcPreset;
export declare function generateChainQuestion(rawSettings?: Partial<CalcSettings> | any, rng?: () => number): {
    kind: string;
    mode: "chain" | "flash";
    prompt: string;
    shortPrompt: string;
    answer: number;
    steps: any[];
    opsUsed: CalcOp[];
    shortcutTip: string;
};
export declare function generateDiPercentQuestion(rng?: () => number): {
    kind: string;
    mode: string;
    prompt: string;
    shortPrompt: string;
    answer: number;
    opsUsed: CalcOp[];
    steps: {
        token: string;
        runningTotal: number;
    }[];
    shortcutTip: string;
};
export declare function generatePowersSprintQuestion(rng?: () => number): {
    kind: string;
    mode: string;
    prompt: string;
    shortPrompt: string;
    answer: number;
    opsUsed: CalcOp[];
    steps: {
        token: string;
        runningTotal: number;
    }[];
    shortcutTip: string;
};
export declare function generateCalcQuestion(rawSettings?: Partial<CalcSettings> | any, rng?: () => number): {
    kind: string;
    mode: "chain" | "flash";
    prompt: string;
    shortPrompt: string;
    answer: number;
    steps: any[];
    opsUsed: CalcOp[];
    shortcutTip: string;
} | {
    kind: string;
    mode: string;
    prompt: string;
    shortPrompt: string;
    answer: number;
    opsUsed: CalcOp[];
    steps: {
        token: string;
        runningTotal: number;
    }[];
    shortcutTip: string;
};
export declare function evaluateCalcAnswer(rawInput: any, expectedAnswer: number): {
    isValid: boolean;
    parsed: number | null;
    isCorrect: boolean;
};
export declare function summarizeCalcSession(results?: any[], meta?: any): {
    id: any;
    date: any;
    presetId: any;
    presetLabel: any;
    mode: "chain" | "flash";
    total: number;
    correct: number;
    accuracyPct: number;
    bestStreak: number;
    totalSec: number;
    avgSec: number;
    opStats: Record<string, {
        op: string;
        attempts: number;
        correct: number;
        pct?: number;
    }>;
    weakestOp: string | null;
    results: Record<string, any>[];
};
export declare function normalizeCalcStore(raw: any): {
    settings: Required<CalcSettings>;
    stats: {
        sessions: number;
        bestStreak: number;
        bestAccuracy: number;
    };
    recentSessions: any;
};
export declare function updateCalcStoreAfterSession(prevStore: any, sessionSummary: any): {
    settings: Required<CalcSettings>;
    stats: {
        sessions: number;
        bestStreak: number;
        bestAccuracy: number;
    };
    recentSessions: any;
};
export declare function formatCalcTrackLog(summary: any): string;
//# sourceMappingURL=calc-core.d.ts.map