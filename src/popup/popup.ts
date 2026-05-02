import { getSettings, saveSettings } from "../shared/cache";
import { DEFAULT_SETTINGS } from "../shared/constants";
import type { ExtensionSettings } from "../shared/types";

type PopupFields = {
  enabled: HTMLInputElement;
  sourceLang: HTMLSelectElement;
  targetLang: HTMLSelectElement;
  apiBaseUrl: HTMLInputElement;
  model: HTMLInputElement;
  apiKey: HTMLInputElement;
  showOriginal: HTMLInputElement;
  showTranslation: HTMLInputElement;
  translatePage: HTMLButtonElement;
  clearPageTranslation: HTMLButtonElement;
  save: HTMLButtonElement;
  openOptions: HTMLButtonElement;
  status: HTMLElement;
};

const fields = queryFields();

void load();
fields.save.addEventListener("click", () => void save());
fields.openOptions.addEventListener("click", () => chrome.runtime.openOptionsPage());
fields.translatePage.addEventListener("click", () => void translateCurrentPage());
fields.clearPageTranslation.addEventListener("click", () => void clearCurrentPageTranslation());

async function load() {
  const settings = await getSettings();
  fields.enabled.checked = settings.enabled;
  setSelectValue(fields.sourceLang, settings.sourceLang);
  setSelectValue(fields.targetLang, settings.targetLang);
  fields.apiBaseUrl.value = settings.apiBaseUrl;
  fields.model.value = settings.model;
  fields.apiKey.value = settings.apiKey;
  fields.showOriginal.checked = settings.showOriginal;
  fields.showTranslation.checked = settings.showTranslation;
}

async function save() {
  await saveSettings(readSettings());
  showStatus("已保存，视频页会自动应用。");
}

async function translateCurrentPage() {
  await saveSettings(readSettings());
  fields.translatePage.disabled = true;
  showStatus("正在提取当前网页文字...");
  try {
    const response = await sendActiveTabMessage<{
      ok: boolean;
      data?: { translatedCount: number; totalCount: number; status: string };
      error?: string;
    }>({ type: "START_PAGE_TRANSLATION" });
    if (!response.ok) throw new Error(response.error || "网页翻译失败。");
    const total = response.data?.totalCount || 0;
    const translated = response.data?.translatedCount || 0;
    showStatus(total ? `网页翻译完成：${translated}/${total} 段。` : "当前网页没有可翻译文字。");
  } catch (error) {
    showStatus(error instanceof Error ? error.message : String(error));
  } finally {
    fields.translatePage.disabled = false;
  }
}

async function clearCurrentPageTranslation() {
  try {
    await sendActiveTabMessage({ type: "CLEAR_PAGE_TRANSLATION" });
    showStatus("已清除当前网页译文。");
  } catch (error) {
    showStatus(error instanceof Error ? error.message : String(error));
  }
}

function readSettings(): Partial<ExtensionSettings> {
  return {
    enabled: fields.enabled.checked,
    sourceLang: fields.sourceLang.value || DEFAULT_SETTINGS.sourceLang,
    targetLang: fields.targetLang.value || DEFAULT_SETTINGS.targetLang,
    apiBaseUrl: fields.apiBaseUrl.value.trim() || DEFAULT_SETTINGS.apiBaseUrl,
    model: fields.model.value.trim() || DEFAULT_SETTINGS.model,
    apiKey: fields.apiKey.value.trim(),
    showOriginal: fields.showOriginal.checked,
    showTranslation: fields.showTranslation.checked
  };
}

function setSelectValue(select: HTMLSelectElement, value: string) {
  if (Array.from(select.options).some((option) => option.value === value)) {
    select.value = value;
  }
}

function showStatus(text: string) {
  fields.status.textContent = text;
  window.setTimeout(() => {
    fields.status.textContent = "";
  }, 2200);
}

function queryFields(): PopupFields {
  return {
    enabled: mustQuery<HTMLInputElement>("#enabled"),
    sourceLang: mustQuery<HTMLSelectElement>("#sourceLang"),
    targetLang: mustQuery<HTMLSelectElement>("#targetLang"),
    apiBaseUrl: mustQuery<HTMLInputElement>("#apiBaseUrl"),
    model: mustQuery<HTMLInputElement>("#model"),
    apiKey: mustQuery<HTMLInputElement>("#apiKey"),
    showOriginal: mustQuery<HTMLInputElement>("#showOriginal"),
    showTranslation: mustQuery<HTMLInputElement>("#showTranslation"),
    translatePage: mustQuery<HTMLButtonElement>("#translatePage"),
    clearPageTranslation: mustQuery<HTMLButtonElement>("#clearPageTranslation"),
    save: mustQuery<HTMLButtonElement>("#save"),
    openOptions: mustQuery<HTMLButtonElement>("#openOptions"),
    status: mustQuery<HTMLElement>("#status")
  };
}

async function sendActiveTabMessage<T = unknown>(message: unknown): Promise<T> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) throw new Error("未找到当前标签页。");
  return new Promise((resolve, reject) => {
    chrome.tabs.sendMessage(tab.id as number, message, (response) => {
      const error = chrome.runtime.lastError;
      if (error) {
        reject(new Error("当前页面暂不支持网页翻译，请刷新页面后重试。"));
        return;
      }
      resolve(response as T);
    });
  });
}

function mustQuery<T extends Element>(selector: string): T {
  const element = document.querySelector(selector);
  if (!element) throw new Error(`缺少弹窗元素：${selector}`);
  return element as T;
}
