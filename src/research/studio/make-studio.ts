export {
  MAKE_DELIVERABLE_CATEGORIES,
  MAKE_FORMAT_STARTERS,
  buildMakeDeliverablesCatalog,
  classifyDeliverableCategory,
  filterMakeDeliverables,
  normalizeDeliverableItem,
  normalizeDeliverableType,
  summarizeMakeDeliverableCounts,
  type DeliverableVersionGroup,
  type MakeDeliverableCategory,
  type MakeFormatStarter,
  type NormalizedDeliverableItem,
} from './make-studio/catalog.js';

export {
  MAKE_REFINE_PRESETS,
  buildMakeCreationPrompt,
  buildMakeRefinementPrompt,
  buildPrintableDeliverableHtml,
  computeDeliverableLineDiff,
  extractMarkdownTableToCsv,
  extractStreamingDeliverablePreview,
  normalizeMakeAttachment,
  prepareNextDeliverableVersion,
  type DiffLineEntry,
  type MakeRefinePreset,
} from './make-studio/prompts-diff.js';

export {
  addDeliverableComment,
  buildCommentGroundedRefinePrompt,
  columnIndexToLetters,
  columnLettersToIndex,
  deleteDeliverableComment,
  evaluateSheetFormulas,
  extractDeliverableBlocks,
  normalizeDeliverableComments,
  parseDashboardData,
  parseSheetData,
  parseSlideDeck,
  serializeSheetData,
  serializeSlideDeck,
  sheetToCsv,
  toggleResolveDeliverableComment,
  type DeliverableComment,
} from './make-studio/structured-formats.js';

export {
  buildDocxBytes,
  buildPptxBytes,
  buildXlsxBytes,
  buildZipArchive,
  type ZipEntryInput,
} from './make-studio/ooxml-zip.js';
