/**
 * Pure helpers for chat attachments, temporary (incognito) chats, and safe chat deletion.
 * Zero DOM/Node dependencies so identical code runs in browser and Node/Worker runtimes.
 */

export const MAX_CHAT_ATTACHMENTS = 6;
export const MAX_TEXT_ATTACHMENT_BYTES = 512 * 1024;
export const MAX_TEXT_ATTACHMENT_CHARS = 60_000;
export const MAX_BINARY_ATTACHMENT_BYTES = 8 * 1024 * 1024;
export const MAX_TOTAL_ATTACHMENTS_BYTES = 20 * 1024 * 1024;

export type ChatAttachmentKind = 'text' | 'image' | 'pdf' | 'audio';

export interface ChatAttachmentMeta {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  kind: ChatAttachmentKind;
}

export interface StagedChatAttachment extends ChatAttachmentMeta {
  textContent?: string;
  base64Data?: string;
  truncated?: boolean;
}

const TEXT_EXTENSIONS = [
  'txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'jsonl', 'js', 'mjs', 'cjs',
  'ts', 'tsx', 'jsx', 'py', 'rb', 'go', 'rs', 'java', 'c', 'h', 'cpp', 'hpp',
  'cs', 'php', 'sh', 'bash', 'zsh', 'html', 'htm', 'css', 'scss', 'less',
  'xml', 'svg', 'yaml', 'yml', 'toml', 'ini', 'sql', 'log', 'tex', 'r',
];

const BINARY_IMAGE_MIMES = [
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'image/heic',
  'image/heif',
];

export function formatAttachmentSize(bytes = 0): string {
  const n = Math.max(0, Number(bytes) || 0);
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

const SECRET_ATTACHMENT_NAME_RE =
  /(?:^\.env(?:\.|$)|\.env$|^\.(?:npmrc|netrc|pypirc|git-credentials|htpasswd)$|^id_(?:rsa|dsa|ecdsa|ed25519)$|\.(?:pem|key|p12|pfx|jks|keystore)(?:\.|$)|^(?:credentials?|secrets?|tokens?)\.txt$|(?:^|[_.-])(?:aws|gcp|azure)?[_-]?credentials?(?:[_.-][a-z0-9-]+)*(?:\.(?:txt|bak|old|log|csv))?$|(?:^|[_.-])(?:secret[_-]?access[_-]?key|secret[_-]?key|access[_-]?key|private[_-]?key)(?:[_.-][a-z0-9-]+)*(?:\.[a-z0-9]+)?$|(?:^|[_.-])(?:oauth|access|auth|refresh|bearer|session|api|csrf)[_-]tokens?(?:[_.-][a-z0-9-]+)*(?:\.[a-z0-9]+)?$|(?:^|[_.-])(?:my[_-])?secrets?[_-](?:backup|dump|export|prod|staging|dev|local|keys?|env|file|store|values?)(?:[_.-][a-z0-9-]+)*(?:\.[a-z0-9]+)?$|(?:^|[_.-])api[_-]?keys?(?:[_.-][a-z0-9-]+)*(?:\.(?:txt|bak|old|log|csv))?$|(?:^|[_.-])(?:service[_-]?account|adminsdk|client[_-]?secret|google-services|credentials?|secrets?|tokens?|api[_-]?keys?)(?:[_.-][a-z0-9-]+)*\.(?:json|ya?ml|toml|ini|env|conf|cfg)$)/i;

function stripControlChars(raw: string): string {
  return String(raw || '').replace(/[\u0000-\u001f\u007f]+/g, '');
}

function estimatePayloadBytes(att: StagedChatAttachment): number {
  const declaredBytes = Math.max(0, Math.round(Number(att.sizeBytes) || 0));
  let actualBytes = 0;
  if (typeof att.textContent === 'string' && att.textContent.length > 0) {
    actualBytes +=
      typeof TextEncoder === 'function'
        ? new TextEncoder().encode(att.textContent).length
        : att.textContent.length;
  }
  if (typeof att.base64Data === 'string' && att.base64Data.length > 0) {
    const cleanB64 = att.base64Data.replace(/\s+/g, '');
    const padding = cleanB64.endsWith('==') ? 2 : cleanB64.endsWith('=') ? 1 : 0;
    actualBytes += Math.max(0, Math.ceil((cleanB64.length * 3) / 4) - padding);
  }
  return Math.max(declaredBytes, actualBytes);
}

function getFileExtension(name = ''): string {
  const clean = String(name || '').trim().toLowerCase();
  const idx = clean.lastIndexOf('.');
  return idx >= 0 && idx < clean.length - 1 ? clean.slice(idx + 1) : '';
}

export function classifyChatAttachmentFile({
  name = '',
  mimeType = '',
  sizeBytes = 0,
}: {
  name?: string;
  mimeType?: string;
  sizeBytes?: number;
} = {}):
  | { ok: true; kind: ChatAttachmentKind; normalizedMime: string; badge: string }
  | { ok: false; error: string } {
  const cleanName = String(name || 'file').trim() || 'file';
  const baseName = cleanName.split(/[/\\]/).pop()?.toLowerCase() || '';
  if (SECRET_ATTACHMENT_NAME_RE.test(baseName)) {
    return {
      ok: false,
      error: `"${cleanName}" looks like a secrets or key file and cannot be attached to chat prompts.`,
    };
  }
  const rawMime = String(mimeType || '').split(';')[0].trim().toLowerCase();
  const ext = getFileExtension(cleanName);
  const bytes = Math.max(0, Number(sizeBytes) || 0);

  if (BINARY_IMAGE_MIMES.includes(rawMime) || ['png', 'jpg', 'jpeg', 'webp', 'gif', 'heic', 'heif'].includes(ext)) {
    if (bytes > MAX_BINARY_ATTACHMENT_BYTES) {
      return {
        ok: false,
        error: `"${cleanName}" exceeds the ${formatAttachmentSize(MAX_BINARY_ATTACHMENT_BYTES)} image limit.`,
      };
    }
    const fallbackImgMime =
      ext === 'png'
        ? 'image/png'
        : ext === 'webp'
          ? 'image/webp'
          : ext === 'gif'
            ? 'image/gif'
            : ext === 'heic'
              ? 'image/heic'
              : ext === 'heif'
                ? 'image/heif'
                : 'image/jpeg';
    const normMime =
      rawMime === 'image/jpg'
        ? 'image/jpeg'
        : BINARY_IMAGE_MIMES.includes(rawMime)
          ? rawMime
          : fallbackImgMime;
    return { ok: true, kind: 'image', normalizedMime: normMime, badge: 'IMG' };
  }

  if (rawMime === 'application/pdf' || ext === 'pdf') {
    if (bytes > MAX_BINARY_ATTACHMENT_BYTES) {
      return {
        ok: false,
        error: `"${cleanName}" exceeds the ${formatAttachmentSize(MAX_BINARY_ATTACHMENT_BYTES)} PDF limit.`,
      };
    }
    return { ok: true, kind: 'pdf', normalizedMime: 'application/pdf', badge: 'PDF' };
  }

  if (rawMime.startsWith('audio/') || ['mp3', 'wav', 'ogg', 'm4a', 'aac', 'flac', 'webm'].includes(ext)) {
    if (bytes > MAX_BINARY_ATTACHMENT_BYTES) {
      return {
        ok: false,
        error: `"${cleanName}" exceeds the ${formatAttachmentSize(MAX_BINARY_ATTACHMENT_BYTES)} audio limit.`,
      };
    }
    const fallbackAudioMime =
      ext === 'wav'
        ? 'audio/wav'
        : ext === 'ogg'
          ? 'audio/ogg'
          : ext === 'm4a'
            ? 'audio/mp4'
            : ext === 'aac'
              ? 'audio/aac'
              : ext === 'flac'
                ? 'audio/flac'
                : ext === 'webm'
                  ? 'audio/webm'
                  : 'audio/mpeg';
    const normMime = rawMime.startsWith('audio/') ? rawMime : fallbackAudioMime;
    return { ok: true, kind: 'audio', normalizedMime: normMime, badge: 'AUD' };
  }

  const isTextMime =
    rawMime.startsWith('text/') ||
    rawMime === 'application/json' ||
    rawMime === 'application/xml' ||
    rawMime === 'application/javascript' ||
    rawMime === 'application/typescript' ||
    rawMime === 'application/x-sh';
  if (isTextMime || TEXT_EXTENSIONS.includes(ext)) {
    if (bytes > MAX_TEXT_ATTACHMENT_BYTES) {
      return {
        ok: false,
        error: `"${cleanName}" exceeds the ${formatAttachmentSize(MAX_TEXT_ATTACHMENT_BYTES)} text file limit.`,
      };
    }
    return {
      ok: true,
      kind: 'text',
      normalizedMime: rawMime || 'text/plain',
      badge: ext ? ext.toUpperCase().slice(0, 4) : 'TXT',
    };
  }

  return {
    ok: false,
    error: `Unsupported file type for "${cleanName}". Attach images, PDFs, audio, or text/code/data files.`,
  };
}

export function normalizeThreadAttachmentsList(raw: any): ChatAttachmentMeta[] {
  if (!Array.isArray(raw)) return [];
  const out: ChatAttachmentMeta[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const name = stripControlChars(String(item.name || '')).trim().slice(0, 140);
    if (!name) continue;
    const rawKind = String(item.kind || '').trim().toLowerCase();
    const kind: ChatAttachmentKind =
      rawKind === 'image' || rawKind === 'pdf' || rawKind === 'audio' ? rawKind : 'text';
    out.push({
      id: stripControlChars(String(item.id || `att_${out.length + 1}`)).trim().slice(0, 64) || `att_${out.length + 1}`,
      name,
      mimeType: stripControlChars(String(item.mimeType || 'application/octet-stream')).trim().slice(0, 96) || 'application/octet-stream',
      sizeBytes: Math.max(0, Math.round(Number(item.sizeBytes) || 0)),
      kind,
    });
    if (out.length >= MAX_CHAT_ATTACHMENTS) break;
  }
  return out;
}

export function buildChatTurnAttachmentEnvelope({
  userText = '',
  attachments = [],
}: {
  userText?: string;
  attachments?: StagedChatAttachment[];
} = {}): {
  effectiveText: string;
  displayText: string;
  attachmentMeta: ChatAttachmentMeta[];
  inlineParts: Array<{ inlineData: { mimeType: string; data: string } }>;
  droppedAttachments: Array<{ name: string; reason: string; sizeBytes: number }>;
} {
  const cleanPrompt = String(userText || '').trim();
  const list = Array.isArray(attachments) ? attachments.slice(0, MAX_CHAT_ATTACHMENTS) : [];
  if (!list.length) {
    return {
      effectiveText: cleanPrompt,
      displayText: cleanPrompt,
      attachmentMeta: [],
      inlineParts: [],
      droppedAttachments: [],
    };
  }

  const acceptedList: Array<{ att: StagedChatAttachment; bytes: number }> = [];
  const droppedAttachments: Array<{ name: string; reason: string; sizeBytes: number }> = [];
  let runningBytes = 0;
  for (const att of list) {
    if (!att || typeof att !== 'object') continue;
    const itemBytes = estimatePayloadBytes(att);
    if (runningBytes + itemBytes > MAX_TOTAL_ATTACHMENTS_BYTES) {
      droppedAttachments.push({
        name: stripControlChars(String(att.name || 'file')).trim().slice(0, 140) || 'file',
        reason: 'total_size_limit_exceeded',
        sizeBytes: itemBytes,
      });
      continue;
    }
    runningBytes += itemBytes;
    acceptedList.push({ att, bytes: itemBytes });
  }

  const attachmentMeta: ChatAttachmentMeta[] = acceptedList.map(({ att, bytes }, idx) => ({
    id: stripControlChars(String(att.id || `att_${idx + 1}`)).trim().slice(0, 64) || `att_${idx + 1}`,
    name: stripControlChars(String(att.name || `file_${idx + 1}`)).trim().slice(0, 140) || `file_${idx + 1}`,
    mimeType: stripControlChars(String(att.mimeType || 'application/octet-stream')).trim().slice(0, 96) || 'application/octet-stream',
    sizeBytes: bytes,
    kind: att.kind,
  }));

  const textBlocks: string[] = [];
  const inlineParts: Array<{ inlineData: { mimeType: string; data: string } }> = [];
  const nonTextNames: string[] = [];

  for (const { att, bytes } of acceptedList) {
    if (att.kind === 'text') {
      const rawTxt = String(att.textContent || '');
      const clipped =
        rawTxt.length > MAX_TEXT_ATTACHMENT_CHARS
          ? `${rawTxt.slice(0, MAX_TEXT_ATTACHMENT_CHARS)}\n... [truncated]`
          : rawTxt;
      const safeName = String(att.name || 'file').replace(/["<>]/g, "'").replace(/[\r\n]/g, ' ');
      const safeMime = String(att.mimeType || 'text/plain').replace(/["<>]/g, '');
      const safeClipped = clipped.replace(/<\/?\s*attached_file\b[^>]*>/gi, '[attached_file_tag]');
      textBlocks.push(
        `<attached_file name="${safeName}" mime="${safeMime}" size="${formatAttachmentSize(att.sizeBytes)}">\n${safeClipped}\n</attached_file>`
      );
    } else if (att.base64Data) {
      const rawMime = String(att.mimeType || '').split(';')[0].trim().toLowerCase();
      const allowedBinaryMime =
        (att.kind === 'image' && BINARY_IMAGE_MIMES.includes(rawMime)) ||
        (att.kind === 'pdf' && rawMime === 'application/pdf') ||
        (att.kind === 'audio' && /^audio\/[a-z0-9.+-]+$/i.test(rawMime));
      if (!allowedBinaryMime) {
        droppedAttachments.push({
          name: stripControlChars(String(att.name || 'file')).trim().slice(0, 140) || 'file',
          reason: 'disallowed_binary_mime',
          sizeBytes: bytes,
        });
        continue;
      }
      const normalizedMime = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
      inlineParts.push({
        inlineData: {
          mimeType: normalizedMime,
          data: att.base64Data,
        },
      });
      nonTextNames.push(`${att.name} (${normalizedMime})`);
    }
  }

  const promptBase =
    cleanPrompt ||
    `Please analyze ${attachmentMeta.length === 1 ? `the attached file (${attachmentMeta[0].name})` : `the ${attachmentMeta.length} attached files`}.`;
  const partsOut: string[] = [promptBase];
  if (nonTextNames.length) {
    partsOut.push(`Attached binary files: ${nonTextNames.join(', ')}`);
  }
  if (textBlocks.length) {
    partsOut.push(textBlocks.join('\n\n'));
  }

  return {
    effectiveText: partsOut.join('\n\n'),
    displayText: cleanPrompt || `Attached ${attachmentMeta.map(a => a.name).join(', ')}`,
    attachmentMeta,
    inlineParts,
    droppedAttachments,
  };
}

export function filterPersistableThreads<T extends { temporary?: boolean }>(threads: T[] = []): T[] {
  return (Array.isArray(threads) ? threads : []).filter(t => t && !t.temporary);
}

export function deleteChatThreadFromList<T extends { id?: string; role?: string; isCoordinator?: boolean }>(
  threads: T[] = [],
  targetId = '',
  activeId = ''
): {
  nextThreads: T[];
  deletedThread: T | null;
  deletedIndex: number;
  nextActiveId: string;
} {
  const list = Array.isArray(threads) ? [...threads] : [];
  const cleanId = String(targetId || '').trim();
  const idx = list.findIndex(t => t && t.id === cleanId);
  if (idx < 0) {
    return {
      nextThreads: list,
      deletedThread: null,
      deletedIndex: -1,
      nextActiveId: String(activeId || list[0]?.id || ''),
    };
  }
  const target = list[idx];
  if (target.role === 'coordinator' || target.isCoordinator) {
    return {
      nextThreads: list,
      deletedThread: null,
      deletedIndex: -1,
      nextActiveId: String(activeId || target.id || ''),
    };
  }
  const nextThreads = list.filter((_, i) => i !== idx);
  let nextActiveId = String(activeId || '');
  if (!nextThreads.some(t => t.id === nextActiveId)) {
    const coord = nextThreads.find(t => t.role === 'coordinator' || t.isCoordinator);
    const neighbor = nextThreads[Math.min(idx, nextThreads.length - 1)];
    nextActiveId = String(coord?.id || neighbor?.id || '');
  }
  return {
    nextThreads,
    deletedThread: target,
    deletedIndex: idx,
    nextActiveId,
  };
}
