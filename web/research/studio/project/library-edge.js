/**
 * Project Unified Library Hub, workspace backup snapshots, cloud sync merge,
 * Cloudflare Edge API endpoint resolution, reminders, and notifications.
 */
import { makeThreadUid, normalizeMemoryEntries } from '../project-helpers.js';
import { mergeProjectMemory, normalizeArtifactKey, normalizeArtifactType, } from './threads-synthesis.js';
import { normalizeRoleRouting } from './routing-tools.js';
import { ensureCoordinatorThread, ensureThreadSchema, normalizeEdgeRelayUrl, } from './threads-synthesis.js';
export const WORKSPACE_BACKUP_SCHEMA = 'ai-kb-project-backup-v1';
export const LIBRARY_FILTER_GROUPS = ['all', 'chats', 'mastery', 'b2', 'clusters', 'artifacts', 'connectors', 'custom'];
export const LIBRARY_ORIGIN_META = {
    local: { key: 'local', label: 'Local', tagClass: 'hit' },
    github: { key: 'github', label: 'GitHub Pages', tagClass: 'accent' },
    b2: { key: 'b2', label: 'Cloudflare · B2', tagClass: 'warn' },
    mcp: { key: 'mcp', label: 'MCP Connector', tagClass: 'accent' },
};
export function classifyLibraryStorageOrigin({ url = '', b2Url = '', relPath = '', storage = '', originHint = '', urls = [], } = {}) {
    if (originHint && LIBRARY_ORIGIN_META[originHint])
        return originHint;
    const cleanStorage = String(storage || '').trim().toLowerCase();
    const urlList = [url, b2Url, relPath, ...(Array.isArray(urls) ? urls : [])]
        .map(u => String(u || '').trim())
        .filter(Boolean);
    if (cleanStorage === 'b2' || String(b2Url || '').trim())
        return 'b2';
    if (urlList.some(u => /_ai_bundles\/cold\/|workers\.dev\/|backblazeb2\.com/i.test(u)))
        return 'b2';
    if (urlList.length > 0)
        return 'github';
    return 'local';
}
export function normalizeCustomLibraryNote(rawNote, fallbackIso = '') {
    if (!rawNote || typeof rawNote !== 'object')
        return null;
    const content = String(rawNote.content || '').trim().slice(0, 16000);
    if (!content)
        return null;
    const title = String(rawNote.title || 'Custom Study Note').trim().slice(0, 120) || 'Custom Study Note';
    const subject = String(rawNote.subject || 'General').trim().slice(0, 48) || 'General';
    const now = String(fallbackIso || new Date().toISOString().slice(0, 10));
    return {
        id: String(rawNote.id || makeThreadUid('lib-note')).slice(0, 80),
        title,
        subject,
        content,
        createdAt: String(rawNote.createdAt || now).slice(0, 40),
        updatedAt: String(rawNote.updatedAt || now).slice(0, 40),
    };
}
export function buildWorkspaceBackupSnapshot({ threads = [], activeThreadId = '', instructions = '', projectMemory = '', pinnedIds = [], customArtifacts = [], artifactStates = null, btwEphemeral = false, roleRouting = null, edgeRelayUrl = '', customLibraryNotes = [], memoryEntries = [], outboxItems = [], followups = [], companionNode = null, exportedAt = '', } = {}) {
    const safeThreads = ensureCoordinatorThread(threads, '', { normalizeInterrupted: true }).slice(0, 24);
    const validActive = safeThreads.some(t => t.id === activeThreadId) ? activeThreadId : safeThreads[0]?.id || 'thread-coordinator';
    const cleanArtStates = artifactStates && typeof artifactStates === 'object' && !Array.isArray(artifactStates)
        ? Object.fromEntries(Object.entries(artifactStates).slice(0, 40).map(([k, v]) => [String(k).slice(0, 80), v]))
        : undefined;
    return {
        schema: WORKSPACE_BACKUP_SCHEMA,
        version: 1,
        exportedAt: String(exportedAt || new Date().toISOString()),
        btwEphemeral: Boolean(btwEphemeral),
        roleRouting: normalizeRoleRouting(roleRouting),
        edgeRelayUrl: normalizeEdgeRelayUrl(edgeRelayUrl),
        instructions: String(instructions || '').slice(0, 8000),
        projectMemory: String(projectMemory || '').slice(0, 6000),
        memoryEntries: normalizeMemoryEntries(memoryEntries, 80),
        pinnedIds: Array.from(new Set((Array.isArray(pinnedIds) ? pinnedIds : []).map((x) => String(x || '').trim()).filter(Boolean))),
        activeThreadId: validActive,
        threads: safeThreads,
        customArtifacts: (Array.isArray(customArtifacts) ? customArtifacts : [])
            .filter(a => a && typeof a === 'object' && a.id && a.content)
            .slice(0, 30)
            .map(a => ({
            id: String(a.id),
            title: String(a.title || 'Study Artifact').slice(0, 120),
            type: normalizeArtifactType(a.type, a.content),
            ...(a.artifactKey ? { artifactKey: normalizeArtifactKey(a.artifactKey, a.title) } : {}),
            version: Number.isFinite(Number(a.version)) && Number(a.version) >= 1 ? Number(a.version) : 1,
            sourceLabel: String(a.sourceLabel || 'Restored').slice(0, 80),
            createdAt: String(a.createdAt || ''),
            content: String(a.content),
        })),
        ...(cleanArtStates ? { artifactStates: cleanArtStates } : {}),
        customLibraryNotes: (Array.isArray(customLibraryNotes) ? customLibraryNotes : [])
            .map(n => normalizeCustomLibraryNote(n))
            .filter(Boolean)
            .slice(0, 40),
        outboxItems: (Array.isArray(outboxItems) ? outboxItems : []).slice(0, 50),
        followups: (Array.isArray(followups) ? followups : []).slice(0, 50),
        companionNode: companionNode && typeof companionNode === 'object' ? companionNode : null,
    };
}
export function parseWorkspaceBackupSnapshot(rawInput) {
    let obj = rawInput;
    if (typeof rawInput === 'string') {
        try {
            obj = JSON.parse(rawInput);
        }
        catch {
            return { ok: false, error: 'Invalid JSON file. Choose a valid Project workspace backup JSON.' };
        }
    }
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
        return { ok: false, error: 'Backup payload must be a JSON object.' };
    }
    const hasWorkspaceFields = obj.schema === WORKSPACE_BACKUP_SCHEMA ||
        Array.isArray(obj.threads) ||
        typeof obj.projectMemory === 'string' ||
        typeof obj.instructions === 'string';
    if (!hasWorkspaceFields) {
        return { ok: false, error: 'JSON file does not match the Project workspace backup format.' };
    }
    const threads = ensureCoordinatorThread(Array.isArray(obj.threads) ? obj.threads : [], '', {
        normalizeInterrupted: true,
    }).slice(0, 24);
    const activeThreadId = threads.some(t => t.id === obj.activeThreadId)
        ? String(obj.activeThreadId)
        : threads[0]?.id || 'thread-coordinator';
    const customArtifacts = (Array.isArray(obj.customArtifacts) ? obj.customArtifacts : [])
        .filter((a) => a && typeof a === 'object' && a.id && a.content)
        .slice(0, 30)
        .map((a) => ({
        id: String(a.id),
        title: String(a.title || 'Study Artifact').slice(0, 120),
        type: normalizeArtifactType(a.type, a.content),
        ...(a.artifactKey ? { artifactKey: normalizeArtifactKey(a.artifactKey, a.title) } : {}),
        version: Number.isFinite(Number(a.version)) && Number(a.version) >= 1 ? Number(a.version) : 1,
        sourceLabel: String(a.sourceLabel || 'Restored').slice(0, 80),
        createdAt: String(a.createdAt || ''),
        content: String(a.content),
    }));
    const pinnedIds = Array.isArray(obj.pinnedIds)
        ? Array.from(new Set(obj.pinnedIds.map((x) => String(x || '').trim()).filter(Boolean)))
        : null;
    const artifactStates = obj.artifactStates && typeof obj.artifactStates === 'object' && !Array.isArray(obj.artifactStates) ? obj.artifactStates : null;
    return {
        ok: true,
        data: {
            schema: WORKSPACE_BACKUP_SCHEMA,
            version: 1,
            exportedAt: String(obj.exportedAt || ''),
            btwEphemeral: Boolean(obj.btwEphemeral),
            roleRouting: obj.roleRouting && typeof obj.roleRouting === 'object' ? normalizeRoleRouting(obj.roleRouting) : null,
            edgeRelayUrl: normalizeEdgeRelayUrl(obj.edgeRelayUrl || ''),
            instructions: typeof obj.instructions === 'string' ? obj.instructions.slice(0, 8000) : '',
            projectMemory: typeof obj.projectMemory === 'string' ? obj.projectMemory.slice(0, 6000) : '',
            memoryEntries: normalizeMemoryEntries(obj.memoryEntries, 80),
            outboxItems: Array.isArray(obj.outboxItems) ? obj.outboxItems.slice(0, 50) : [],
            followups: Array.isArray(obj.followups) ? obj.followups.slice(0, 50) : [],
            companionNode: obj.companionNode && typeof obj.companionNode === 'object' ? obj.companionNode : null,
            pinnedIds,
            activeThreadId,
            threads,
            customArtifacts,
            ...(artifactStates ? { artifactStates } : {}),
            customLibraryNotes: (Array.isArray(obj.customLibraryNotes) ? obj.customLibraryNotes : [])
                .map((n) => normalizeCustomLibraryNote(n))
                .filter(Boolean)
                .slice(0, 40),
        },
    };
}
function buildAudioTranscriptMarkdown(track) {
    if (!track || typeof track !== 'object')
        return '';
    const lines = [`# ${track.title || track.label || 'Audio Briefing'}`, `Date: ${track.date || ''} | Kind: ${track.kind || 'briefing'}`];
    if (Array.isArray(track.topics) && track.topics.length) {
        lines.push(`Topics: ${track.topics.join(', ')}`);
    }
    lines.push('');
    if (Array.isArray(track.transcript) && track.transcript.length) {
        for (const seg of track.transcript) {
            if (!seg)
                continue;
            if (typeof seg === 'string') {
                lines.push(seg);
            }
            else {
                const speaker = seg.speaker || seg.role || '';
                const txt = seg.text || seg.line || '';
                if (txt)
                    lines.push(speaker ? `**${speaker}:** ${txt}` : txt);
            }
        }
    }
    return lines.join('\n').trim();
}
export function buildUnifiedLibraryCatalog({ builtInPinned = [], topics = [], packs = [], semanticClusters = [], sidxShards = [], audioTracks = [], artifacts = [], mcpResources = [], customNotes = [], b2BaseUrl = '', } = {}) {
    const items = [];
    const seenIds = new Set();
    const cleanB2 = String(b2BaseUrl || '').trim().replace(/\/+$/, '');
    const pushItem = (entry) => {
        if (!entry || !entry.id || seenIds.has(entry.id))
            return;
        seenIds.add(entry.id);
        const originMeta = LIBRARY_ORIGIN_META[entry.origin] || LIBRARY_ORIGIN_META.local;
        const sizeKb = Math.max(1, Math.round(Number(entry.sizeKb || 0) || Math.ceil(String(entry.inlineText || '').length / 1024) || 1));
        const searchText = [
            entry.title,
            entry.kindLabel,
            originMeta.label,
            entry.subject,
            entry.summary,
            String(entry.inlineText || '').slice(0, 800),
            entry.url,
            entry.relPath,
            entry.mcpUri,
        ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
        items.push({
            ...entry,
            originLabel: originMeta.label,
            sizeKb,
            searchText,
        });
    };
    for (const rawNote of Array.isArray(customNotes) ? customNotes : []) {
        const note = normalizeCustomLibraryNote(rawNote);
        if (!note)
            continue;
        pushItem({
            id: note.id.startsWith('lib-note-') ? note.id : `lib-note-${note.id}`,
            noteId: note.id,
            title: note.title,
            filterGroup: 'custom',
            kindLabel: 'Custom Note',
            origin: 'local',
            subject: note.subject,
            sizeKb: Math.max(1, Math.round(note.content.length / 1024)),
            summary: note.content.replace(/\s+/g, ' ').slice(0, 150),
            url: '',
            b2Url: '',
            relPath: '',
            inlineText: `# ${note.title}\n\n${note.content}`,
            pinnable: true,
            deletable: true,
            artifactId: '',
        });
    }
    for (const art of Array.isArray(artifacts) ? artifacts : []) {
        if (!art || !art.id || !art.content)
            continue;
        const typeLabel = art.type === 'table'
            ? 'Table Artifact'
            : art.type === 'html' || art.type === 'svg'
                ? 'HTML Interactive'
                : art.type === 'quiz'
                    ? 'Quiz Artifact'
                    : 'Markdown Artifact';
        pushItem({
            id: `lib-art-${art.id}`,
            artifactId: art.id,
            title: art.title || 'Study Artifact',
            filterGroup: 'artifacts',
            kindLabel: typeLabel,
            origin: 'local',
            subject: art.sourceLabel || 'Workspace',
            sizeKb: Math.max(1, Math.round(String(art.content || '').length / 1024)),
            summary: String(art.content || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 140),
            url: '',
            b2Url: '',
            relPath: '',
            inlineText: `# ${art.title || 'Artifact'}\n\n${String(art.content || '')}`,
            pinnable: true,
            deletable: false,
        });
    }
    for (const res of Array.isArray(mcpResources) ? mcpResources : []) {
        if (!res || (!res.uri && !res.id))
            continue;
        const serverId = String(res.serverId || 'mcp').slice(0, 48);
        const uri = String(res.uri || res.id || '').trim();
        const id = `lib-mcp-${serverId}-${normalizeArtifactKey(uri, res.name || 'res')}`;
        pushItem({
            id,
            title: String(res.name || res.title || uri || 'MCP Resource').slice(0, 140),
            filterGroup: 'connectors',
            kindLabel: res.serverName ? `MCP · ${res.serverName}` : 'MCP Resource',
            origin: 'mcp',
            subject: String(res.mimeType || 'Connector').slice(0, 48),
            sizeKb: Math.max(1, Math.round(Number(res.sizeKb || 0) || Math.ceil(String(res.inlineText || '').length / 1024) || 2)),
            summary: String(res.description || uri || '').slice(0, 150),
            url: '',
            b2Url: '',
            relPath: '',
            mcpServerId: serverId,
            mcpServerName: String(res.serverName || serverId),
            mcpUri: uri,
            mcpRuntime: String(res.runtime || 'express'),
            inlineText: String(res.inlineText || ''),
            pinnable: true,
            deletable: false,
            artifactId: '',
        });
    }
    for (const pin of Array.isArray(builtInPinned) ? builtInPinned : []) {
        if (!pin || !pin.id)
            continue;
        pushItem({
            id: pin.id,
            title: pin.title || 'Core Study Document',
            filterGroup: 'mastery',
            kindLabel: pin.category || 'Core Doc',
            origin: 'local',
            subject: 'core',
            sizeKb: Math.max(1, Math.round(String(pin.text || '').length / 1024)),
            summary: String(pin.text || '').replace(/\s+/g, ' ').slice(0, 140),
            url: '',
            b2Url: '',
            relPath: '',
            inlineText: String(pin.text || ''),
            pinnable: true,
            deletable: false,
            artifactId: '',
        });
    }
    for (const t of Array.isArray(topics) ? topics : []) {
        if (!t || !t.topic_key)
            continue;
        const primaryUrl = t.l1_url || (Array.isArray(t.l2_urls) && t.l2_urls[0]) || (Array.isArray(t.resume_urls) && t.resume_urls[0]) || '';
        const origin = classifyLibraryStorageOrigin({ url: primaryUrl, relPath: t.l1_rel_path || '', urls: t.resume_urls });
        pushItem({
            id: `lib-topic-${t.topic_key}`,
            title: `${t.title || t.topic_slug} (L1 Mastery + L2 Digest)`,
            filterGroup: 'mastery',
            kindLabel: 'L1 + L2 Topic',
            origin,
            subject: t.subject_label || t.subject || 'Study',
            sizeKb: Math.max(1, Math.round(Number(t.est_tokens_k || 2) * 4)),
            summary: `${t.sessions_count || 0} session(s) · ${t.parts_count || 0} part(s) · ~${t.est_tokens_k || 1}K tok`,
            url: primaryUrl,
            b2Url: '',
            relPath: t.l1_rel_path || '',
            inlineText: '',
            pinnable: Boolean(primaryUrl || t.l1_rel_path),
            deletable: false,
            artifactId: '',
        });
    }
    for (const p of Array.isArray(packs) ? packs : []) {
        if (!p)
            continue;
        const primaryUrl = (Array.isArray(p.urls) && p.urls[0]) || p.index_url || p.url || '';
        const b2Url = p.b2_url ||
            (cleanB2 && /_ai_bundles\/cold\//i.test(primaryUrl)
                ? `${cleanB2}/${primaryUrl.replace(/^.*\/(_ai_bundles\/.+)$/, '$1')}`
                : '');
        const origin = classifyLibraryStorageOrigin({
            url: primaryUrl,
            b2Url,
            storage: p.storage,
            urls: p.urls,
        });
        const isB2 = origin === 'b2';
        const kindLabel = isB2 ? 'Cold Pack (B2)' : p.subject === 'distilled' ? 'L2 Digest' : 'KB Study Pack';
        const topicsPreview = Array.isArray(p.file_titles) && p.file_titles.length
            ? p.file_titles.slice(0, 3).join(', ') + (p.file_titles.length > 3 ? ` (+${p.file_titles.length - 3} more)` : '')
            : `${(p.urls || []).length} URL(s) · ${(p.files || []).length} file(s)`;
        const relMatch = String(primaryUrl || '').match(/\/(_ai_bundles\/.+)$/);
        pushItem({
            id: `lib-pack-${p.id || p.title || items.length}`,
            title: p.title || 'Study Pack',
            filterGroup: isB2 ? 'b2' : 'mastery',
            kindLabel,
            origin,
            subject: p.subject || 'Study',
            sizeKb: Math.max(1, Math.round(Number(p.kb || 1))),
            summary: topicsPreview,
            url: primaryUrl,
            b2Url,
            relPath: relMatch ? relMatch[1] : '',
            inlineText: '',
            pinnable: Boolean(primaryUrl || b2Url),
            deletable: false,
            artifactId: '',
        });
    }
    for (const tr of Array.isArray(audioTracks) ? audioTracks : []) {
        if (!tr || !tr.id)
            continue;
        const origin = classifyLibraryStorageOrigin({
            url: tr.raw_url || tr.pages_path || '',
            b2Url: tr.b2_url || '',
            relPath: tr.rel_path || '',
            storage: tr.storage || 'b2',
        });
        const transcriptMd = buildAudioTranscriptMarkdown(tr);
        pushItem({
            id: `lib-audio-${tr.id}`,
            title: tr.title || tr.label || 'Audio Briefing',
            filterGroup: 'b2',
            kindLabel: 'Audio Transcript',
            origin,
            subject: tr.kind === 'interview' ? 'Interview' : 'Daily Briefing',
            sizeKb: Math.max(1, Math.round(Number(tr.size_kb || 1))),
            summary: `${tr.date || ''} · ${Array.isArray(tr.transcript) ? `${tr.transcript.length} transcript turns` : tr.label || 'Audio briefing'}`.replace(/^ · /, ''),
            url: tr.b2_url || tr.raw_url || '',
            b2Url: tr.b2_url || '',
            relPath: tr.rel_path || tr.pages_path || '',
            inlineText: transcriptMd,
            pinnable: Boolean(transcriptMd),
            deletable: false,
            artifactId: '',
        });
    }
    for (const cl of Array.isArray(semanticClusters) ? semanticClusters : []) {
        if (!cl || !cl.cluster_id)
            continue;
        const primaryUrl = cl.url || (Array.isArray(cl.urls) && cl.urls[0]) || '';
        const origin = classifyLibraryStorageOrigin({ url: primaryUrl, urls: cl.urls });
        const relMatch = String(primaryUrl || '').match(/\/(_ai_bundles\/.+)$/);
        const concepts = Array.isArray(cl.concepts) ? cl.concepts.slice(0, 6).join(', ') : '';
        const inlineFallback = `# Semantic Cluster: ${cl.label || cl.cluster_id}\nSubjects: ${(cl.subjects || []).join(', ')}\nConcepts: ${(cl.concepts || []).join(', ')}\nDocs:\n${(cl.doc_ids || []).map((d) => `- ${d}`).join('\n')}`;
        pushItem({
            id: `lib-cluster-${cl.cluster_id}`,
            title: cl.label || `Cluster ${cl.cluster_id}`,
            filterGroup: 'clusters',
            kindLabel: 'Semantic Cluster',
            origin,
            subject: Array.isArray(cl.subjects) && cl.subjects[0] ? cl.subjects[0] : 'Semantic',
            sizeKb: Math.max(1, Number(cl.size || 1) * 2),
            summary: concepts || `${cl.size || 0} linked doc(s)`,
            url: primaryUrl,
            b2Url: '',
            relPath: relMatch ? relMatch[1] : '',
            inlineText: inlineFallback,
            pinnable: true,
            deletable: false,
            artifactId: '',
        });
    }
    for (const sh of Array.isArray(sidxShards) ? sidxShards : []) {
        if (!sh || (!sh.url && !sh.label))
            continue;
        const origin = classifyLibraryStorageOrigin({ url: sh.url || '' });
        const relMatch = String(sh.url || '').match(/\/(_ai_bundles\/.+)$/);
        pushItem({
            id: `lib-sidx-${String(sh.id || sh.label || 'shard').toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
            title: `sidx Mini Catalog: ${sh.label || sh.id}`,
            filterGroup: 'clusters',
            kindLabel: 'sidx Catalog',
            origin,
            subject: sh.label || 'Catalog',
            sizeKb: Math.max(1, Math.round(Number(sh.kb || 1))),
            summary: `${sh.range || 'Topic index'} · 20-URL router catalog`,
            url: sh.url || '',
            b2Url: '',
            relPath: relMatch ? relMatch[1] : '',
            inlineText: '',
            pinnable: Boolean(sh.url),
            deletable: false,
            artifactId: '',
        });
    }
    return items;
}
export function filterUnifiedLibrary(items = [], { filterGroup = 'all', origin = 'all', query = '' } = {}) {
    const list = Array.isArray(items) ? items : [];
    const g = LIBRARY_FILTER_GROUPS.includes(filterGroup) ? filterGroup : 'all';
    const o = origin && LIBRARY_ORIGIN_META[origin] ? origin : 'all';
    const tokens = String(query || '')
        .trim()
        .toLowerCase()
        .split(/\s+/)
        .filter(Boolean);
    return list.filter(it => {
        if (!it)
            return false;
        if (g !== 'all' && it.filterGroup !== g)
            return false;
        if (o !== 'all' && it.origin !== o)
            return false;
        if (tokens.length) {
            const hay = it.searchText || `${it.title || ''} ${it.kindLabel || ''} ${it.subject || ''} ${it.summary || ''}`.toLowerCase();
            for (const tok of tokens) {
                if (!hay.includes(tok))
                    return false;
            }
        }
        return true;
    });
}
export function formatLibraryOriginStats(items = []) {
    const list = Array.isArray(items) ? items : [];
    const stats = {
        total: list.length,
        local: 0,
        github: 0,
        b2: 0,
        mcp: 0,
        chats: 0,
        mastery: 0,
        clusters: 0,
        artifacts: 0,
        connectors: 0,
        custom: 0,
    };
    for (const it of list) {
        if (!it)
            continue;
        if (it.origin === 'local')
            stats.local += 1;
        else if (it.origin === 'b2')
            stats.b2 += 1;
        else if (it.origin === 'github')
            stats.github += 1;
        else if (it.origin === 'mcp')
            stats.mcp += 1;
        if (it.filterGroup === 'chats')
            stats.chats += 1;
        else if (it.filterGroup === 'mastery')
            stats.mastery += 1;
        if (it.filterGroup === 'clusters')
            stats.clusters += 1;
        else if (it.filterGroup === 'artifacts')
            stats.artifacts += 1;
        else if (it.filterGroup === 'connectors')
            stats.connectors += 1;
        else if (it.filterGroup === 'custom')
            stats.custom += 1;
    }
    stats.b2Group = list.filter(it => it?.filterGroup === 'b2').length;
    return stats;
}
export function isWorkersDevOrigin(originOrUrl = '') {
    const s = String(originOrUrl || '').trim();
    if (!s)
        return false;
    try {
        const parsed = new URL(s.includes('://') ? s : `https://${s}`);
        return parsed.protocol === 'https:' && /\.workers\.dev$/i.test(parsed.hostname);
    }
    catch {
        return false;
    }
}
export function resolveEdgeApiEndpoints(rawRelayUrl = '', locationOrigin = '') {
    const explicit = normalizeEdgeRelayUrl(rawRelayUrl);
    const autoDetected = Boolean(!explicit && isWorkersDevOrigin(locationOrigin));
    const candidate = explicit || (autoDetected ? normalizeEdgeRelayUrl(locationOrigin) : '');
    if (!candidate)
        return null;
    const base = candidate.replace(/\/(?:api\/(?:project|edge))$/i, '');
    let parsed;
    try {
        parsed = new URL(base);
    }
    catch {
        return null;
    }
    const origin = parsed.origin;
    const wsOrigin = origin.replace(/^http/i, 'ws');
    return {
        origin,
        wsOrigin,
        autoDetected,
        healthUrl: `${origin}/api/edge/health`,
        stateUrl: `${origin}/api/edge/state`,
        syncUrl: `${origin}/api/edge/sync`,
        wsTicketUrl: `${origin}/api/edge/ws-ticket`,
        wsUrl: (ticket, clientId = '') => {
            const qs = new URLSearchParams({ ticket: String(ticket || '') });
            if (clientId)
                qs.set('clientId', String(clientId));
            return `${wsOrigin}/api/edge/ws?${qs.toString()}`;
        },
        pinThreadUrl: (threadId) => `${origin}/api/edge/threads/${encodeURIComponent(String(threadId || ''))}/pin`,
        notificationsReadUrl: `${origin}/api/edge/notifications/read`,
        remindersUrl: `${origin}/api/edge/reminders`,
        reminderDeleteUrl: (reminderId) => `${origin}/api/edge/reminders/${encodeURIComponent(String(reminderId || ''))}`,
        sharesUrl: `${origin}/api/edge/shares`,
        shareDeleteUrl: (token) => `${origin}/api/edge/shares/${encodeURIComponent(String(token || ''))}`,
        vaultSnapshotUrl: `${origin}/api/edge/vault/snapshot`,
        vaultNotesUrl: `${origin}/api/edge/vault/notes`,
        vaultTracksUrl: `${origin}/api/edge/vault/tracks`,
        mcpConnectorsUrl: `${origin}/api/edge/mcp/connectors`,
        mcpRefreshUrl: (id) => `${origin}/api/edge/mcp/connectors/${encodeURIComponent(String(id || ''))}/refresh`,
        mcpToggleUrl: (id) => `${origin}/api/edge/mcp/connectors/${encodeURIComponent(String(id || ''))}/toggle`,
        mcpDeleteUrl: (id) => `${origin}/api/edge/mcp/connectors/${encodeURIComponent(String(id || ''))}`,
        mcpAttestUrl: (id) => `${origin}/api/edge/mcp/connectors/${encodeURIComponent(String(id || ''))}/attest`,
        mcpExtensionPolicyUrl: (id) => `${origin}/api/edge/mcp/connectors/${encodeURIComponent(String(id || ''))}/extension-policy`,
        mcpTasksUrl: (id) => `${origin}/api/edge/mcp/tasks${id ? `?serverId=${encodeURIComponent(String(id))}` : ''}`,
        mcpCancelTaskUrl: (taskId) => `${origin}/api/edge/mcp/tasks/${encodeURIComponent(String(taskId || ''))}/cancel`,
        mcpReadResourceUrl: `${origin}/api/edge/mcp/resources/read`,
        mcpEcosystemUrl: `${origin}/api/edge/mcp/ecosystem`,
        mcpRoutingConfigUrl: `${origin}/api/edge/mcp/routing-config`,
        mcpRoutingSimulateUrl: `${origin}/api/edge/mcp/routing/simulate`,
        mcpPoolUrl: (id) => `${origin}/api/edge/mcp/pool${id ? `?serverId=${encodeURIComponent(String(id))}` : ''}`,
        mcpReconnectUrl: (id) => `${origin}/api/edge/mcp/connectors/${encodeURIComponent(String(id || ''))}/reconnect`,
        mcpPoolResetUrl: `${origin}/api/edge/mcp/pool/reset`,
        jobResolveToolUrl: (jobId) => `${origin}/api/edge/jobs/${encodeURIComponent(String(jobId || ''))}/resolve-tool`,
        jobsUrl: `${origin}/api/project/jobs`,
        quotaUrl: `${origin}/api/edge/quota`,
        outboxUrl: `${origin}/api/edge/outbox`,
        outboxItemUrl: (id) => `${origin}/api/edge/outbox/${encodeURIComponent(String(id || ''))}`,
        followupsUrl: `${origin}/api/edge/followups`,
        followupItemUrl: (id) => `${origin}/api/edge/followups/${encodeURIComponent(String(id || ''))}`,
        standingRulesUrl: `${origin}/api/edge/standing-rules`,
        standingRuleItemUrl: (id) => `${origin}/api/edge/standing-rules/${encodeURIComponent(String(id || ''))}`,
        standingRulesEvaluateUrl: `${origin}/api/edge/standing-rules/evaluate`,
        chatsUrl: `${origin}/api/edge/chats`,
        chatOrganizeUrl: `${origin}/api/edge/chats/organize`,
        chatSearchUrl: `${origin}/api/edge/chats/search`,
        chatEmbedUrl: `${origin}/api/edge/chats/embed`,
        chatItemUrl: (id) => `${origin}/api/edge/chats/${encodeURIComponent(String(id || ''))}`,
        nodeStatusUrl: `${origin}/api/node/status`,
        nodePairUrl: `${origin}/api/node/pair`,
        nodeRenewUrl: `${origin}/api/node/renew-lease`,
        nodeRevokeUrl: `${origin}/api/node/revoke`,
        routineRunsUrl: (id) => `${origin}/api/edge/routines/${encodeURIComponent(String(id || ''))}/runs`,
        routineRunItemUrl: (id, runId) => `${origin}/api/edge/routines/${encodeURIComponent(String(id || ''))}/runs/${encodeURIComponent(String(runId || ''))}`,
        knowledgeGraphUrl: `${origin}/api/edge/knowledge-graph`,
        knowledgeGraphQueryUrl: `${origin}/api/edge/knowledge-graph/query`,
        knowledgeGraphCompareUrl: `${origin}/api/edge/knowledge-graph/compare`,
        knowledgeGraphHistoryUrl: `${origin}/api/edge/knowledge-graph/history`,
        knowledgeGraphResolveUrl: `${origin}/api/edge/knowledge-graph/resolve`,
        knowledgeGraphConsolidateUrl: `${origin}/api/edge/knowledge-graph/consolidate`,
        indexMvccUrl: `${origin}/api/edge/index/mvcc`,
        indexMvccConsolidateUrl: `${origin}/api/edge/index/mvcc/consolidate`,
        indexMvccDeltaUrl: `${origin}/api/edge/index/mvcc/delta`,
    };
}
export function mergeCloudAndLocalWorkspaceState(localState = {}, cloudState = {}) {
    const local = localState && typeof localState === 'object' ? localState : {};
    const cloud = cloudState && typeof cloudState === 'object' ? cloudState : {};
    const localThreads = (Array.isArray(local.threads) ? local.threads : []).map(ensureThreadSchema);
    const cloudThreads = (Array.isArray(cloud.threads) ? cloud.threads : []).map(ensureThreadSchema);
    const mergedById = new Map();
    for (const th of cloudThreads) {
        mergedById.set(th.id, th);
    }
    for (const lth of localThreads) {
        const cth = mergedById.get(lth.id);
        if (!cth) {
            mergedById.set(lth.id, lth);
            continue;
        }
        const lNodes = Array.isArray(lth.nodes) ? lth.nodes.length : 0;
        const cNodes = Array.isArray(cth.nodes) ? cth.nodes.length : 0;
        const lUpdated = String(lth.updatedAt || '');
        const cUpdated = String(cth.updatedAt || '');
        if (lUpdated > cUpdated || (lUpdated === cUpdated && lNodes > cNodes)) {
            mergedById.set(lth.id, lth);
        }
        else if (lNodes === cNodes && lUpdated === cUpdated) {
            mergedById.set(lth.id, { ...cth, pinned: Boolean(cth.pinned || lth.pinned), org: cth.org || lth.org });
        }
    }
    const threads = ensureCoordinatorThread(Array.from(mergedById.values())).slice(0, 24);
    const activeCandidate = String(local.activeThreadId || cloud.activeThreadId || '');
    const activeThreadId = threads.some(t => t.id === activeCandidate) ? activeCandidate : threads[0]?.id || 'thread-coordinator';
    const pinnedIds = Array.from(new Set([...(Array.isArray(cloud.pinnedIds) ? cloud.pinnedIds : []), ...(Array.isArray(local.pinnedIds) ? local.pinnedIds : [])]
        .map(x => String(x || '').trim())
        .filter(Boolean)));
    const cloudNotes = Array.isArray(cloud.customNotes) ? cloud.customNotes : [];
    const localNotes = Array.isArray(local.customNotes) ? local.customNotes : [];
    const noteMap = new Map();
    for (const raw of [...cloudNotes, ...localNotes]) {
        const clean = normalizeCustomLibraryNote(raw);
        if (clean && !noteMap.has(clean.id)) {
            noteMap.set(clean.id, clean);
        }
    }
    const customNotes = Array.from(noteMap.values()).slice(0, 40);
    const localMemLines = String(local.projectMemory || '')
        .split('\n')
        .map(s => s.trim())
        .filter(Boolean);
    const cloudMem = String(cloud.projectMemory || '').trim();
    const projectMemory = cloudMem ? mergeProjectMemory(cloudMem, localMemLines) : String(local.projectMemory || '').trim();
    const instructions = String(cloud.instructions || '').trim() || String(local.instructions || '').trim();
    const roleRouting = cloud.roleRouting && typeof cloud.roleRouting === 'object'
        ? normalizeRoleRouting(cloud.roleRouting)
        : local.roleRouting && typeof local.roleRouting === 'object'
            ? normalizeRoleRouting(local.roleRouting)
            : null;
    const memoryEntries = normalizeMemoryEntries([...(Array.isArray(cloud.memoryEntries) ? cloud.memoryEntries : []), ...(Array.isArray(local.memoryEntries) ? local.memoryEntries : [])], 80);
    const outboxMap = new Map();
    for (const raw of [...(Array.isArray(cloud.outboxItems) ? cloud.outboxItems : []), ...(Array.isArray(local.outboxItems) ? local.outboxItems : [])]) {
        if (raw?.id && !outboxMap.has(raw.id)) {
            outboxMap.set(raw.id, raw);
        }
    }
    const outboxItems = Array.from(outboxMap.values())
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
        .slice(0, 50);
    const followupMap = new Map();
    for (const raw of [...(Array.isArray(cloud.followups) ? cloud.followups : []), ...(Array.isArray(local.followups) ? local.followups : [])]) {
        if (raw?.id && !followupMap.has(raw.id)) {
            followupMap.set(raw.id, raw);
        }
    }
    const followups = Array.from(followupMap.values())
        .sort((a, b) => Number(a.dueAtMs || 0) - Number(b.dueAtMs || 0))
        .slice(0, 50);
    const companionNode = cloud.companionNode && typeof cloud.companionNode === 'object' && cloud.companionNode.status === 'active'
        ? cloud.companionNode
        : local.companionNode && typeof local.companionNode === 'object'
            ? local.companionNode
            : cloud.companionNode || null;
    return {
        threads,
        activeThreadId,
        pinnedIds,
        customNotes,
        projectMemory,
        memoryEntries,
        outboxItems,
        followups,
        companionNode,
        instructions,
        roleRouting,
        btwEphemeral: typeof cloud.btwEphemeral === 'boolean' ? cloud.btwEphemeral : Boolean(local.btwEphemeral),
    };
}
export function parseReminderPresetMs(presetKey = '15m', nowMs = Date.now()) {
    const now = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
    const key = String(presetKey || '').trim().toLowerCase();
    if (key === '15m') {
        const delayMs = 15 * 60_000;
        return { delayMs, fireAtMs: now + delayMs, label: 'In 15 min' };
    }
    if (key === '1h') {
        const delayMs = 60 * 60_000;
        return { delayMs, fireAtMs: now + delayMs, label: 'In 1 hour' };
    }
    if (key === '3h') {
        const delayMs = 3 * 60 * 60_000;
        return { delayMs, fireAtMs: now + delayMs, label: 'In 3 hours' };
    }
    if (key === 'tomorrow_7am') {
        const d = new Date(now);
        d.setHours(7, 0, 0, 0);
        if (d.getTime() <= now + 60_000) {
            d.setDate(d.getDate() + 1);
        }
        const fireAtMs = d.getTime();
        return { delayMs: Math.max(60_000, fireAtMs - now), fireAtMs, label: 'Next 7:00 AM' };
    }
    const mins = Number.parseInt(key, 10);
    if (Number.isFinite(mins) && mins >= 1 && mins <= 10_080) {
        const delayMs = mins * 60_000;
        return { delayMs, fireAtMs: now + delayMs, label: `In ${mins} min` };
    }
    const fallback = 15 * 60_000;
    return { delayMs: fallback, fireAtMs: now + fallback, label: 'In 15 min' };
}
export function sortNotificationsNewestFirst(list = []) {
    return (Array.isArray(list) ? list : [])
        .filter(n => n && typeof n === 'object' && n.id)
        .slice()
        .sort((a, b) => {
        const ta = Date.parse(a.createdAt || '') || 0;
        const tb = Date.parse(b.createdAt || '') || 0;
        return tb - ta;
    });
}
export function formatNotificationTimeLabel(isoStr = '', nowMs = Date.now()) {
    const ts = Date.parse(String(isoStr || ''));
    if (!Number.isFinite(ts))
        return '';
    const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
    if (diffSec < 45)
        return 'Just now';
    if (diffSec < 3600)
        return `${Math.floor(diffSec / 60)}m ago`;
    if (diffSec < 86_400)
        return `${Math.floor(diffSec / 3600)}h ago`;
    return String(isoStr).slice(0, 10);
}
const VALID_WORKERS_DEV_HOST_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.workers\.dev$/i;
const VALID_EDGE_RELAY_PATH_RE = /^\/api\/(?:edge\/|project\/jobs(?:\/[a-zA-Z0-9_-]{4,64}(?:\/(?:cancel|resolve-tool))?)?$|project\/health$)/;
export function validateEdgeRelayTargetUrl(rawUrl = '', opts = {}) {
    const s = String(rawUrl || '').trim();
    if (!s)
        return { ok: false, error: 'Target URL is required.' };
    if (/[\0\r\n\\]/.test(s) || /%(?:2e|2f|5c|00)/i.test(s)) {
        return { ok: false, error: 'Encoded path traversal or invalid characters are not allowed.' };
    }
    let parsed;
    try {
        parsed = new URL(s);
    }
    catch {
        return { ok: false, error: 'Invalid target URL.' };
    }
    if (parsed.protocol !== 'https:') {
        return { ok: false, error: 'Edge relay only permits https:// URLs.' };
    }
    if (parsed.username || parsed.password) {
        return { ok: false, error: 'Credentials in URL are not allowed.' };
    }
    if (parsed.port && parsed.port !== '443') {
        return { ok: false, error: 'Custom ports are not allowed on Edge relay.' };
    }
    const host = String(parsed.hostname || '').toLowerCase();
    if (!VALID_WORKERS_DEV_HOST_RE.test(host)) {
        return { ok: false, error: 'Edge relay only permits *.workers.dev destinations.' };
    }
    const allowedOrigins = Array.isArray(opts.allowedOrigins)
        ? opts.allowedOrigins.map(o => String(o || '').trim().toLowerCase().replace(/\/+$/, '')).filter(Boolean)
        : [];
    if (allowedOrigins.length > 0 && !allowedOrigins.includes(parsed.origin.toLowerCase())) {
        return { ok: false, error: 'Destination origin is not on the configured Edge relay allowlist.' };
    }
    const rawPath = parsed.pathname || '';
    if (rawPath.includes('..') || rawPath.includes('//') || !VALID_EDGE_RELAY_PATH_RE.test(rawPath)) {
        return { ok: false, error: 'Target path must be an Edge Workspace or Background Jobs API route.' };
    }
    return { ok: true, url: parsed.toString(), origin: parsed.origin, pathname: rawPath };
}
//# sourceMappingURL=library-edge.js.map