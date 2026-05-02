import { getSettings, saveSettings } from "../shared/cache";
import { DEFAULT_SETTINGS } from "../shared/constants";
import type { ExtensionSettings, TokenUsage } from "../shared/types";

type FieldMap = {
  enabled: HTMLInputElement;
  apiBaseUrl: HTMLInputElement;
  apiKey: HTMLInputElement;
  model: HTMLInputElement;
  targetLang: HTMLInputElement;
  sourceLang: HTMLInputElement;
  showOriginal: HTMLInputElement;
  showTranslation: HTMLInputElement;
  originalFirst: HTMLInputElement;
  fontScale: HTMLInputElement;
  bottomOffsetPercent: HTMLInputElement;
  backgroundOpacity: HTMLInputElement;
  maxWidthPercent: HTMLInputElement;
  annotationsEnabled: HTMLInputElement;
  annotationFontScale: HTMLInputElement;
  annotationTopOffsetPercent: HTMLInputElement;
  annotationBackgroundOpacity: HTMLInputElement;
  annotationMaxWidthPercent: HTMLInputElement;
  tokenConsumptionStrategy: HTMLSelectElement;
  translationConcurrency: HTMLInputElement;
  translationBatchSize: HTMLInputElement;
  contextWindowSize: HTMLInputElement;
  maxSubtitleLength: HTMLInputElement;
  tokenUsageTotal: HTMLElement;
  tokenUsagePrompt: HTMLElement;
  tokenUsageCompletion: HTMLElement;
  tokenUsageDetail: HTMLElement;
  testApi: HTMLButtonElement;
  apiTestResult: HTMLElement;
  save: HTMLButtonElement;
  status: HTMLElement;
  preview: HTMLElement;
};

const fields = queryFields();
let currentSettings: ExtensionSettings = DEFAULT_SETTINGS;

void load();
fields.save.addEventListener("click", () => void save());
fields.testApi.addEventListener("click", () => void testApi());
chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local" || !changes.tokenUsage) return;
  currentSettings = {
    ...currentSettings,
    tokenUsage: changes.tokenUsage.newValue || DEFAULT_SETTINGS.tokenUsage
  };
  renderTokenUsage(currentSettings, calculateTokenUsageDelta(
    changes.tokenUsage.oldValue || DEFAULT_SETTINGS.tokenUsage,
    currentSettings.tokenUsage
  ));
});
for (const input of document.querySelectorAll("input, select")) input.addEventListener("input", () => {
  updatePreview();
  updateLanguageButtons();
});
for (const button of document.querySelectorAll<HTMLButtonElement>(".language-buttons button")) {
  button.addEventListener("click", () => {
    const group = button.closest<HTMLElement>(".language-group");
    const field = group?.dataset.field === "sourceLang" ? fields.sourceLang : fields.targetLang;
    field.value = button.dataset.lang || "";
    updatePreview();
    updateLanguageButtons();
  });
}

async function load() {
  const settings = await getSettings();
  currentSettings = settings;
  fields.enabled.checked = settings.enabled;
  fields.apiBaseUrl.value = settings.apiBaseUrl;
  fields.apiKey.value = settings.apiKey;
  fields.model.value = settings.model;
  fields.targetLang.value = settings.targetLang;
  fields.sourceLang.value = settings.sourceLang;
  fields.showOriginal.checked = settings.showOriginal;
  fields.showTranslation.checked = settings.showTranslation;
  fields.originalFirst.checked = settings.originalFirst;
  fields.fontScale.value = String(settings.fontScale);
  fields.bottomOffsetPercent.value = String(settings.bottomOffsetPercent);
  fields.backgroundOpacity.value = String(settings.backgroundOpacity);
  fields.maxWidthPercent.value = String(settings.maxWidthPercent);
  fields.annotationsEnabled.checked = settings.annotationsEnabled;
  fields.annotationFontScale.value = String(settings.annotationFontScale);
  fields.annotationTopOffsetPercent.value = String(settings.annotationTopOffsetPercent);
  fields.annotationBackgroundOpacity.value = String(settings.annotationBackgroundOpacity);
  fields.annotationMaxWidthPercent.value = String(settings.annotationMaxWidthPercent);
  fields.tokenConsumptionStrategy.value = settings.tokenConsumptionStrategy;
  fields.translationConcurrency.value = String(settings.translationConcurrency);
  fields.translationBatchSize.value = String(settings.translationBatchSize);
  fields.contextWindowSize.value = String(settings.contextWindowSize);
  fields.maxSubtitleLength.value = String(settings.maxSubtitleLength);
  renderTokenUsage(settings);
  updatePreview();
  updateLanguageButtons();
}

async function save() {
  await saveSettings(readSettings());
  showStatus("已保存。YouTube 视频页会自动应用新设置。");
}

async function testApi() {
  fields.testApi.disabled = true;
  fields.apiTestResult.className = "api-test-result is-loading";
  fields.apiTestResult.textContent = "正在测试 API 连接...";

  try {
    const result = await sendRuntimeMessage<{
      ok: boolean;
      data?: {
        message: string;
        usage: { promptTokens: number; completionTokens: number; totalTokens: number };
        latencyMs: number;
      };
      error?: string;
    }>({
      type: "TEST_API",
      payload: {
        apiBaseUrl: fields.apiBaseUrl.value.trim() || DEFAULT_SETTINGS.apiBaseUrl,
        apiKey: fields.apiKey.value.trim(),
        model: fields.model.value.trim() || DEFAULT_SETTINGS.model
      }
    });

    if (!result.ok || !result.data) throw new Error(result.error || "API 测试失败。");
    fields.apiTestResult.className = "api-test-result is-success";
    fields.apiTestResult.textContent = [
      `连接成功：${result.data.message}`,
      `耗时 ${result.data.latencyMs}ms`,
      `Token ${formatNumber(result.data.usage.totalTokens)}（输入 ${formatNumber(result.data.usage.promptTokens)} / 输出 ${formatNumber(result.data.usage.completionTokens)}）`
    ].join("；");
  } catch (error) {
    fields.apiTestResult.className = "api-test-result is-error";
    fields.apiTestResult.textContent = error instanceof Error ? error.message : String(error);
  } finally {
    fields.testApi.disabled = false;
  }
}

function readSettings(): ExtensionSettings {
  return {
    enabled: fields.enabled.checked,
    apiBaseUrl: fields.apiBaseUrl.value.trim() || DEFAULT_SETTINGS.apiBaseUrl,
    apiKey: fields.apiKey.value.trim(),
    model: fields.model.value.trim() || DEFAULT_SETTINGS.model,
    targetLang: fields.targetLang.value.trim() || DEFAULT_SETTINGS.targetLang,
    sourceLang: fields.sourceLang.value.trim() || DEFAULT_SETTINGS.sourceLang,
    showOriginal: fields.showOriginal.checked,
    showTranslation: fields.showTranslation.checked,
    originalFirst: fields.originalFirst.checked,
    fontScale: Number(fields.fontScale.value || DEFAULT_SETTINGS.fontScale),
    bottomOffsetPercent: Number(fields.bottomOffsetPercent.value || DEFAULT_SETTINGS.bottomOffsetPercent),
    backgroundOpacity: Number(fields.backgroundOpacity.value || DEFAULT_SETTINGS.backgroundOpacity),
    maxWidthPercent: Number(fields.maxWidthPercent.value || DEFAULT_SETTINGS.maxWidthPercent),
    annotationsEnabled: fields.annotationsEnabled.checked,
    annotationFontScale: Number(fields.annotationFontScale.value || DEFAULT_SETTINGS.annotationFontScale),
    annotationTopOffsetPercent: Number(fields.annotationTopOffsetPercent.value || DEFAULT_SETTINGS.annotationTopOffsetPercent),
    annotationBackgroundOpacity: Number(fields.annotationBackgroundOpacity.value || DEFAULT_SETTINGS.annotationBackgroundOpacity),
    annotationMaxWidthPercent: Number(fields.annotationMaxWidthPercent.value || DEFAULT_SETTINGS.annotationMaxWidthPercent),
    tokenConsumptionStrategy: fields.tokenConsumptionStrategy.value === "accurate" ? "accurate" : "fast",
    translationConcurrency: Number(fields.translationConcurrency.value || DEFAULT_SETTINGS.translationConcurrency),
    translationBatchSize: Number(fields.translationBatchSize.value || DEFAULT_SETTINGS.translationBatchSize),
    contextWindowSize: Number(fields.contextWindowSize.value || DEFAULT_SETTINGS.contextWindowSize),
    maxSubtitleLength: Number(fields.maxSubtitleLength.value || DEFAULT_SETTINGS.maxSubtitleLength),
    tokenUsage: currentSettings.tokenUsage
  };
}

function renderTokenUsage(settings: ExtensionSettings, delta?: TokenUsage) {
  fields.tokenUsageTotal.textContent = formatNumber(settings.tokenUsage.totalTokens);
  fields.tokenUsagePrompt.textContent = formatNumber(settings.tokenUsage.promptTokens);
  fields.tokenUsageCompletion.textContent = formatNumber(settings.tokenUsage.completionTokens);
  fields.tokenUsageDetail.textContent = [
    `最近增加 ${formatSignedNumber(delta?.totalTokens || 0)}`,
    `输入 ${formatSignedNumber(delta?.promptTokens || 0)}`,
    `输出 ${formatSignedNumber(delta?.completionTokens || 0)}`,
    `最后更新 ${delta ? formatTime(new Date()) : "--"}`
  ].join(" · ");
}

function calculateTokenUsageDelta(previous: TokenUsage, next: TokenUsage): TokenUsage {
  return {
    promptTokens: Math.max(0, next.promptTokens - previous.promptTokens),
    completionTokens: Math.max(0, next.completionTokens - previous.completionTokens),
    totalTokens: Math.max(0, next.totalTokens - previous.totalTokens)
  };
}

function formatNumber(value: number) {
  return new Intl.NumberFormat("zh-CN").format(value || 0);
}

function formatSignedNumber(value: number) {
  return value > 0 ? `+${formatNumber(value)}` : "0";
}

function formatTime(date: Date) {
  return new Intl.DateTimeFormat("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false
  }).format(date);
}

function updateLanguageButtons() {
  updateLanguageGroup("sourceLang", fields.sourceLang.value.trim());
  updateLanguageGroup("targetLang", fields.targetLang.value.trim());
}

function updateLanguageGroup(fieldName: "sourceLang" | "targetLang", value: string) {
  const group = document.querySelector<HTMLElement>(`.language-group[data-field="${fieldName}"]`);
  for (const button of group?.querySelectorAll<HTMLButtonElement>(".language-buttons button") || []) {
    button.classList.toggle("active", button.dataset.lang === value);
  }
}

function updatePreview() {
  const settings = readSettings();
  fields.preview.style.setProperty("--preview-font-scale", String(settings.fontScale));
  fields.preview.style.setProperty("--preview-bottom", `${settings.bottomOffsetPercent}%`);
  fields.preview.style.setProperty("--preview-bg-opacity", String(settings.backgroundOpacity));
  fields.preview.style.setProperty("--preview-max-width", `${settings.maxWidthPercent}%`);
  fields.preview.style.setProperty("--preview-annotation-font-scale", String(settings.annotationFontScale));
  fields.preview.style.setProperty("--preview-annotation-top", `${settings.annotationTopOffsetPercent}%`);
  fields.preview.style.setProperty("--preview-annotation-bg-opacity", String(settings.annotationBackgroundOpacity));
  fields.preview.style.setProperty("--preview-annotation-max-width", `${settings.annotationMaxWidthPercent}%`);

  const original = fields.preview.querySelector(".preview-original");
  const translation = fields.preview.querySelector(".preview-translation");
  const annotation = fields.preview.querySelector(".preview-annotation");
  if (original instanceof HTMLElement) original.hidden = !settings.showOriginal;
  if (translation instanceof HTMLElement) translation.hidden = !settings.showTranslation;
  if (annotation instanceof HTMLElement) annotation.hidden = !settings.annotationsEnabled;
  const first = settings.originalFirst ? original : translation;
  const second = settings.originalFirst ? translation : original;
  const box = fields.preview.querySelector(".preview-box");
  if (box && first && second) box.append(first, second);
}

function showStatus(text: string) {
  fields.status.textContent = text;
  window.setTimeout(() => {
    fields.status.textContent = "";
  }, 2600);
}

function queryFields(): FieldMap {
  return {
    enabled: mustQuery<HTMLInputElement>("#enabled"),
    apiBaseUrl: mustQuery<HTMLInputElement>("#apiBaseUrl"),
    apiKey: mustQuery<HTMLInputElement>("#apiKey"),
    model: mustQuery<HTMLInputElement>("#model"),
    targetLang: mustQuery<HTMLInputElement>("#targetLang"),
    sourceLang: mustQuery<HTMLInputElement>("#sourceLang"),
    showOriginal: mustQuery<HTMLInputElement>("#showOriginal"),
    showTranslation: mustQuery<HTMLInputElement>("#showTranslation"),
    originalFirst: mustQuery<HTMLInputElement>("#originalFirst"),
    fontScale: mustQuery<HTMLInputElement>("#fontScale"),
    bottomOffsetPercent: mustQuery<HTMLInputElement>("#bottomOffsetPercent"),
    backgroundOpacity: mustQuery<HTMLInputElement>("#backgroundOpacity"),
    maxWidthPercent: mustQuery<HTMLInputElement>("#maxWidthPercent"),
    annotationsEnabled: mustQuery<HTMLInputElement>("#annotationsEnabled"),
    annotationFontScale: mustQuery<HTMLInputElement>("#annotationFontScale"),
    annotationTopOffsetPercent: mustQuery<HTMLInputElement>("#annotationTopOffsetPercent"),
    annotationBackgroundOpacity: mustQuery<HTMLInputElement>("#annotationBackgroundOpacity"),
    annotationMaxWidthPercent: mustQuery<HTMLInputElement>("#annotationMaxWidthPercent"),
    tokenConsumptionStrategy: mustQuery<HTMLSelectElement>("#tokenConsumptionStrategy"),
    translationConcurrency: mustQuery<HTMLInputElement>("#translationConcurrency"),
    translationBatchSize: mustQuery<HTMLInputElement>("#translationBatchSize"),
    contextWindowSize: mustQuery<HTMLInputElement>("#contextWindowSize"),
    maxSubtitleLength: mustQuery<HTMLInputElement>("#maxSubtitleLength"),
    tokenUsageTotal: mustQuery<HTMLElement>("#tokenUsageTotal"),
    tokenUsagePrompt: mustQuery<HTMLElement>("#tokenUsagePrompt"),
    tokenUsageCompletion: mustQuery<HTMLElement>("#tokenUsageCompletion"),
    tokenUsageDetail: mustQuery<HTMLElement>("#tokenUsageDetail"),
    testApi: mustQuery<HTMLButtonElement>("#testApi"),
    apiTestResult: mustQuery<HTMLElement>("#apiTestResult"),
    save: mustQuery<HTMLButtonElement>("#save"),
    status: mustQuery<HTMLElement>("#status"),
    preview: mustQuery<HTMLElement>("#preview")
  };
}

function mustQuery<T extends Element>(selector: string): T {
  const element = document.querySelector(selector);
  if (!element) throw new Error(`缺少页面元素：${selector}`);
  return element as T;
}

function sendRuntimeMessage<T>(message: unknown): Promise<T> {
  return new Promise((resolve) => chrome.runtime.sendMessage(message, resolve));
}
