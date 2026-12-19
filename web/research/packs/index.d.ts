import { type Kernel, type KernelOptions, type PackManifest } from '../kernel/index.js';
import { SBI_PO_PACK_MANIFEST, createSbiPoPackManifest } from './sbi-po.js';
import { CODE_PACK_MANIFEST, createCodePackManifest } from './code.js';
import { RESEARCH_PACK_MANIFEST, createResearchPackManifest } from './research.js';
export { SBI_PO_PACK_MANIFEST, CODE_PACK_MANIFEST, RESEARCH_PACK_MANIFEST, createSbiPoPackManifest, createCodePackManifest, createResearchPackManifest, };
export declare const BUILTIN_PACK_MANIFESTS: readonly PackManifest[];
export declare function resolvePackManifestById(packId?: string): PackManifest | null;
export declare function createDefaultKernel(options?: KernelOptions): Kernel;
//# sourceMappingURL=index.d.ts.map