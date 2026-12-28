export {
  heuristicFieldMap,
  analyzeOfflineFormSlotsWithAI,
  applyPermanentOfflineFormRulesToSlots,
} from './offlineForm/fieldMapping.ts';
export { parseDocxFormStructure } from './offlineForm/docxParser.ts';
export { ensureWhiteBackgroundPhotoBuffer } from './offlineForm/docxXmlUtils.ts';
export {
  detectOfflineFormFormat,
  normalizeUploadedOfflineFormBuffer,
  extractYellowHighlightsFromPdf,
  enrichPdfHighlightSlotsWithText,
  autoDetectOfflineFormSpotsWithAI,
} from './offlineForm/pdfEngine.ts';
export {
  resolveOfflineFormValuesForStudent,
  createEmptyStudentFillContext,
  applyFieldOverridesToContext,
  inspectRequiredFieldsForBundle,
  parseQuickTextToOfflineFieldValues,
  normalizePortalScanToPortfolio,
  type StudentPortfolioFillContext,
} from './offlineForm/studentResolver.ts';
export { renderFilledOfflineFormBuffer } from './offlineForm/docxRenderer.ts';
export {
  CURRENT_DOCX_PARSER_VERSION,
  UNIVERSITY_TEMPLATE_PROFILES,
  shouldAutoReanalyzeDocxSlots,
} from './offlineForm/templates/index.ts';
export { runDeepFormAnalysis } from './offlineForm/deepFormAnalyzer.ts';
