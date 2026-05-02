import type { ExtensionSettings } from "./types";

export const DEFAULT_SETTINGS: ExtensionSettings = {
  enabled: true,
  apiBaseUrl: "https://api.openai.com/v1",
  apiKey: "",
  model: "gpt-4o-mini",
  targetLang: "zh-CN",
  sourceLang: "auto",
  showOriginal: true,
  showTranslation: true,
  originalFirst: true,
  fontScale: 1,
  bottomOffsetPercent: 9,
  backgroundOpacity: 0.58,
  maxWidthPercent: 90,
  annotationsEnabled: true,
  annotationFontScale: 1,
  annotationTopOffsetPercent: 10,
  annotationBackgroundOpacity: 0.72,
  annotationMaxWidthPercent: 76,
  tokenConsumptionStrategy: "fast",
  translationConcurrency: 4,
  translationBatchSize: 20,
  contextWindowSize: 5,
  maxSubtitleLength: 36,
  tokenUsage: {
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0
  }
};

export const SETTINGS_KEYS = Object.keys(DEFAULT_SETTINGS) as Array<keyof ExtensionSettings>;

export const NO_SUBTITLE_MESSAGE = "当前视频没有可用字幕轨道";
export const TRANSLATION_STRATEGY_VERSION = 7;
