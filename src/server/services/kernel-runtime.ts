import { createMicroKernel } from '../../../web/lib/kernel-core.mjs';

export function createKernelRuntime() {
  const kernels = new Map<string, ReturnType<typeof createMicroKernel>>();

  const getOrCreate = (workspaceId = 'default') => {
    const ws = String(workspaceId || 'default').trim() || 'default';
    let k = kernels.get(ws);
    if (!k) {
      k = createMicroKernel({ workspaceId: ws });
      kernels.set(ws, k);
    }
    return k;
  };

  return {
    syncWorkspacePacks(workspaceId: string, state: any) {
      const k = getOrCreate(workspaceId);
      k.syncPacks(state);
      return k;
    },
    getWorkspaceKernelSummary(workspaceId: string, state?: any) {
      const k = getOrCreate(workspaceId);
      if (state) k.syncPacks(state);
      return k.getSummary();
    },
    evaluateToolWithKernel: async (opts: {
      workspaceId?: string;
      packId?: string;
      runId?: string;
      toolName?: string;
      args?: any;
      authorRole?: string;
    } = {}) => {
      const k = getOrCreate(opts.workspaceId || 'default');
      return k.evaluateTool({
        packId: opts.packId || '',
        runId: opts.runId || '',
        toolName: opts.toolName || '',
        authorRole: opts.authorRole || 'worker',
      });
    },
  };
}
