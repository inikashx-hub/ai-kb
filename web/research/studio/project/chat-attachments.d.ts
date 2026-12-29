/**
 * Pure helpers for chat attachments, temporary (incognito) chats, and safe chat deletion.
 * Zero DOM/Node dependencies so identical code runs in browser and Node/Worker runtimes.
 */
export declare const MAX_CHAT_ATTACHMENTS = 6;
export declare const MAX_TEXT_ATTACHMENT_BYTES: number;
export declare const MAX_TEXT_ATTACHMENT_CHARS = 60000;
export declare const MAX_BINARY_ATTACHMENT_BYTES: number;
export declare const MAX_TOTAL_ATTACHMENTS_BYTES: number;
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
export declare function formatAttachmentSize(bytes?: number): string;
export declare function classifyChatAttachmentFile({ name, mimeType, sizeBytes, }?: {
    name?: string;
    mimeType?: string;
    sizeBytes?: number;
}): {
    ok: true;
    kind: ChatAttachmentKind;
    normalizedMime: string;
    badge: string;
} | {
    ok: false;
    error: string;
};
export declare function normalizeThreadAttachmentsList(raw: any): ChatAttachmentMeta[];
export declare function buildChatTurnAttachmentEnvelope({ userText, attachments, }?: {
    userText?: string;
    attachments?: StagedChatAttachment[];
}): {
    effectiveText: string;
    displayText: string;
    attachmentMeta: ChatAttachmentMeta[];
    inlineParts: Array<{
        inlineData: {
            mimeType: string;
            data: string;
        };
    }>;
    droppedAttachments: Array<{
        name: string;
        reason: string;
        sizeBytes: number;
    }>;
};
export declare function filterPersistableThreads<T extends {
    temporary?: boolean;
}>(threads?: T[]): T[];
export declare function deleteChatThreadFromList<T extends {
    id?: string;
    role?: string;
    isCoordinator?: boolean;
}>(threads?: T[], targetId?: string, activeId?: string): {
    nextThreads: T[];
    deletedThread: T | null;
    deletedIndex: number;
    nextActiveId: string;
};
//# sourceMappingURL=chat-attachments.d.ts.map