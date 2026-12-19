/**
 * Declarative PackManifest for the Code / Software Engineering pack.
 * Derives its slash commands directly from CODE_ONLY_SLASH_COMMANDS so the
 * kernel replaces hardcoded `isCodePack` branches with manifest declarations.
 */
import type { PackManifest } from '../kernel/types.js';
export declare function createCodePackManifest(): PackManifest;
export declare const CODE_PACK_MANIFEST: PackManifest;
//# sourceMappingURL=code.d.ts.map