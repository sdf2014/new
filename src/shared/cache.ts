import { DEFAULT_SETTINGS, SETTINGS_KEYS } from "./constants";
import type { CaptionTrackKind, ExtensionSettings, SubtitleCacheRecord } from "./types";

export function buildSubtitleCacheKey(videoId: string, sourceLang: string, targetLang: string, trackKind: CaptionTrackKind) {
  return `youtube-subtitles:${videoId}:${sourceLang}:${targetLang}:${trackKind}`;
}

export async function readSubtitleCache(
  videoId: string,
  sourceLang: string,
  targetLang: string,
  trackKind: CaptionTrackKind
): Promise<SubtitleCacheRecord | null> {
  const key = buildSubtitleCacheKey(videoId, sourceLang, targetLang, trackKind);
  const record = (await chrome.storage.local.get(key))[key] as SubtitleCacheRecord | undefined;
  if (!record || !Array.isArray(record.cues)) return null;
  return record;
}

export async function writeSubtitleCache(record: SubtitleCacheRecord) {
  const key = buildSubtitleCacheKey(record.videoId, record.sourceLang, record.targetLang, record.trackKind);
  await chrome.storage.local.set({ [key]: record });
}

export async function getSettings(): Promise<ExtensionSettings> {
  const stored = await chrome.storage.local.get(SETTINGS_KEYS);
  return normalizeSettings({ ...DEFAULT_SETTINGS, ...stored });
}

export async function saveSettings(settings: Partial<ExtensionSettings>) {
  const current = await getSettings();
  await chrome.storage.local.set(normalizeSettings({ ...current, ...settings }));
}

export function normalizeSettings(settings: ExtensionSettings): ExtensionSettings {
  return {
    enabled: settings.enabled !== false,
    apiBaseUrl: String(settings.apiBaseUrl || DEFAULT_SETTINGS.apiBaseUrl).trim(),
    apiKey: String(settings.apiKey || "").trim(),
    model: String(settings.model || DEFAULT_SETTINGS.model).trim(),
    targetLang: String(settings.targetLang || DEFAULT_SETTINGS.targetLang).trim(),
    sourceLang: String(settings.sourceLang || DEFAULT_SETTINGS.sourceLang).trim(),
    showOriginal: Boolean(settings.showOriginal),
    showTranslation: Boolean(settings.showTranslation),
    originalFirst: Boolean(settings.originalFirst),
    fontScale: clampNumber(settings.fontScale, 0.75, 1.6, DEFAULT_SETTINGS.fontScale),
    bottomOffsetPercent: clampNumber(settings.bottomOffsetPercent, 4, 24, DEFAULT_SETTINGS.bottomOffsetPercent),
    backgroundOpacity: clampNumber(settings.backgroundOpacity, 0, 0.9, DEFAULT_SETTINGS.backgroundOpacity),
    maxWidthPercent: clampNumber(settings.maxWidthPercent, 50, 100, DEFAULT_SETTINGS.maxWidthPercent),
    annotationsEnabled: settings.annotationsEnabled !== false,
    annotationFontScale: clampNumber(settings.annotationFontScale, 0.75, 1.6, DEFAULT_SETTINGS.annotationFontScale),
    annotationTopOffsetPercent: clampNumber(settings.annotationTopOffsetPercent, 4, 32, DEFAULT_SETTINGS.annotationTopOffsetPercent),
    annotationBackgroundOpacity: clampNumber(settings.annotationBackgroundOpacity, 0, 0.95, DEFAULT_SETTINGS.annotationBackgroundOpacity),
    annotationMaxWidthPercent: clampNumber(settings.annotationMaxWidthPercent, 40, 100, DEFAULT_SETTINGS.annotationMaxWidthPercent),
    tokenConsumptionStrategy: normalizeTokenConsumptionStrategy(settings.tokenConsumptionStrategy),
    translationConcurrency: Math.round(clampNumber(settings.translationConcurrency, 1, 20, DEFAULT_SETTINGS.translationConcurrency)),
    translationBatchSize: Math.round(clampNumber(settings.translationBatchSize, 5, 40, DEFAULT_SETTINGS.translationBatchSize)),
    contextWindowSize: Math.round(clampNumber(settings.contextWindowSize, 0, 20, DEFAULT_SETTINGS.contextWindowSize)),
    maxSubtitleLength: Math.round(clampNumber(settings.maxSubtitleLength, 12, 120, DEFAULT_SETTINGS.maxSubtitleLength)),
    tokenUsage: normalizeTokenUsage(settings.tokenUsage)
  };
}

function normalizeTokenConsumptionStrategy(value: unknown) {
  return value === "accurate" ? "accurate" : DEFAULT_SETTINGS.tokenConsumptionStrategy;
}

function normalizeTokenUsage(value: unknown) {
  const usage = value && typeof value === "object" ? value as Partial<ExtensionSettings["tokenUsage"]> : {};
  return {
    promptTokens: Math.max(0, Math.round(Number(usage.promptTokens || 0))),
    completionTokens: Math.max(0, Math.round(Number(usage.completionTokens || 0))),
    totalTokens: Math.max(0, Math.round(Number(usage.totalTokens || 0)))
  };
}

function clampNumber(value: unknown, min: number, max: number, fallback: number) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}
