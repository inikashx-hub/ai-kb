import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildChatTurnAttachmentEnvelope,
  classifyChatAttachmentFile,
  deleteChatThreadFromList,
  filterPersistableThreads,
  formatAttachmentSize,
} from './chat-attachments.js';
import { assembleTokenBudgetedMessages } from '../../agents/agent-loop.js';
import { appendTurnPairToThread, ensureThreadSchema } from './thread-dag.js';

test('classifyChatAttachmentFile accepts text, code, images, PDFs, audio and rejects unsupported/oversized', () => {
  const tsRes = classifyChatAttachmentFile({ name: 'notes.ts', mimeType: 'text/plain', sizeBytes: 1024 });
  assert.equal(tsRes.ok, true);
  if (tsRes.ok) assert.equal(tsRes.kind, 'text');

  const imgRes = classifyChatAttachmentFile({ name: 'diagram.png', mimeType: 'image/png', sizeBytes: 256_000 });
  assert.equal(imgRes.ok, true);
  if (imgRes.ok) assert.equal(imgRes.kind, 'image');

  const pdfRes = classifyChatAttachmentFile({ name: 'syllabus.pdf', mimeType: 'application/pdf', sizeBytes: 500_000 });
  assert.equal(pdfRes.ok, true);
  if (pdfRes.ok) assert.equal(pdfRes.kind, 'pdf');

  const tooBigImg = classifyChatAttachmentFile({ name: 'huge.png', mimeType: 'image/png', sizeBytes: 12 * 1024 * 1024 });
  assert.equal(tooBigImg.ok, false);

  const unsupported = classifyChatAttachmentFile({ name: 'binary.exe', mimeType: 'application/x-msdownload', sizeBytes: 1024 });
  assert.equal(unsupported.ok, false);
});

test('buildChatTurnAttachmentEnvelope builds text prompt context and inlineData parts separately from lightweight meta', () => {
  const env = buildChatTurnAttachmentEnvelope({
    userText: 'Summarize both files',
    attachments: [
      {
        id: 'att_1',
        name: 'data.csv',
        mimeType: 'text/csv',
        sizeBytes: 32,
        kind: 'text',
        textContent: 'col1,col2\n1,2',
      },
      {
        id: 'att_2',
        name: 'chart.png',
        mimeType: 'image/png',
        sizeBytes: 2048,
        kind: 'image',
        base64Data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      },
    ],
  });

  assert.match(env.effectiveText, /Summarize both files/);
  assert.match(env.effectiveText, /<attached_file name="data\.csv"/);
  assert.match(env.effectiveText, /col1,col2/);
  assert.equal(env.inlineParts.length, 1);
  assert.equal(env.inlineParts[0].inlineData.mimeType, 'image/png');
  assert.equal(env.attachmentMeta.length, 2);
  assert.equal((env.attachmentMeta[1] as any).base64Data, undefined);
});

test('assembleTokenBudgetedMessages preserves multimodal inlineData parts for Gemini API', () => {
  const b64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const budgeted = assembleTokenBudgetedMessages([
    {
      role: 'user',
      parts: [
        { text: 'Explain this image' },
        { inlineData: { mimeType: 'image/png', data: b64 } },
      ],
    },
  ]);

  assert.equal(budgeted.contents.length, 1);
  assert.equal(budgeted.contents[0].parts.length, 2);
  assert.equal(budgeted.contents[0].parts[0].text, 'Explain this image');
  assert.equal(budgeted.contents[0].parts[1].inlineData?.mimeType, 'image/png');
  assert.equal(budgeted.contents[0].parts[1].inlineData?.data, b64);
});

test('filterPersistableThreads omits temporary chats while deleteChatThreadFromList protects Coordinator', () => {
  const list = [
    { id: 'thread-coordinator', role: 'coordinator', title: 'Coordinator' },
    { id: 'chat-1', role: 'worker', title: 'Chat 1' },
    { id: 'temp-1', role: 'worker', title: 'Temporary Chat', temporary: true },
  ];

  const saved = filterPersistableThreads(list);
  assert.deepEqual(saved.map(t => t.id), ['thread-coordinator', 'chat-1']);

  const delTemp = deleteChatThreadFromList(list, 'temp-1', 'temp-1');
  assert.equal(delTemp.deletedThread?.id, 'temp-1');
  assert.equal(delTemp.nextActiveId, 'thread-coordinator');
  assert.deepEqual(delTemp.nextThreads.map(t => t.id), ['thread-coordinator', 'chat-1']);

  const delCoord = deleteChatThreadFromList(list, 'thread-coordinator', 'thread-coordinator');
  assert.equal(delCoord.deletedThread, null);
  assert.equal(delCoord.nextThreads.length, 3);
});

test('ensureThreadSchema preserves temporary flag and appendTurnPairToThread preserves attachments meta', () => {
  const temp = ensureThreadSchema({ id: 'temp-abc', title: 'Temp Chat', role: 'worker', temporary: true });
  assert.equal(temp.temporary, true);

  const appended = appendTurnPairToThread(temp, {
    userText: 'Look at this doc',
    attachments: [{ id: 'a1', name: 'doc.pdf', mimeType: 'application/pdf', sizeBytes: 4096, kind: 'pdf' }],
  });
  assert.equal(appended.userNode.attachments?.length, 1);
  assert.equal(appended.userNode.attachments?.[0]?.name, 'doc.pdf');
  assert.equal(formatAttachmentSize(1536), '1.5 KB');
});
