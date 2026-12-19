import { DEFAULT_DOMAIN_PACK_ID } from '../studio/domain-packs.js';
import { createKernel, type Kernel, type KernelOptions, type PackManifest } from '../kernel/index.js';
import { SBI_PO_PACK_MANIFEST, createSbiPoPackManifest } from './sbi-po.js';
import { CODE_PACK_MANIFEST, createCodePackManifest } from './code.js';
import { RESEARCH_PACK_MANIFEST, createResearchPackManifest } from './research.js';

export {
  SBI_PO_PACK_MANIFEST,
  CODE_PACK_MANIFEST,
  RESEARCH_PACK_MANIFEST,
  createSbiPoPackManifest,
  createCodePackManifest,
  createResearchPackManifest,
};

export const BUILTIN_PACK_MANIFESTS: readonly PackManifest[] = Object.freeze([
  SBI_PO_PACK_MANIFEST,
  CODE_PACK_MANIFEST,
  RESEARCH_PACK_MANIFEST,
]);

export function resolvePackManifestById(packId = DEFAULT_DOMAIN_PACK_ID): PackManifest | null {
  const clean = String(packId || '').trim().toLowerCase();
  return BUILTIN_PACK_MANIFESTS.find(m => m.id === clean) ?? null;
}

export function createDefaultKernel(options: KernelOptions = {}): Kernel {
  const kernel = createKernel({
    ...options,
    initialPackId: options.initialPackId || DEFAULT_DOMAIN_PACK_ID,
  });
  for (const manifest of BUILTIN_PACK_MANIFESTS) {
    kernel.registerPack(manifest);
  }
  return kernel;
}
