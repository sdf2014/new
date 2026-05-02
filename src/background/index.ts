import { getSettings, saveSettings } from "../shared/cache";
import type { RuntimeMessage } from "../shared/types";
import {
  refineSourceCues,
  summarizeSubtitleContext,
  testApiConnection,
  translateSubtitles,
  translateWebPageTexts
} from "./translator";

chrome.runtime.onInstalled.addListener(() => {
  void getSettings();
});

chrome.runtime.onMessage.addListener((message: RuntimeMessage, _sender, sendResponse) => {
  if (message?.type === "GET_SETTINGS") {
    getSettings().then(sendResponse);
    return true;
  }

  if (message?.type === "SAVE_SETTINGS") {
    saveSettings(message.settings).then(() => sendResponse({ ok: true }));
    return true;
  }

  if (message?.type === "TRANSLATE_SUBTITLES") {
    translateSubtitles(message.payload)
      .then((data) => sendResponse({ ok: true, data }))
      .catch((error) => sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) }));
    return true;
  }

  if (message?.type === "SUMMARIZE_CONTEXT") {
    summarizeSubtitleContext(message.payload)
      .then((data) => sendResponse({ ok: true, data }))
      .catch((error) => sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) }));
    return true;
  }

  if (message?.type === "REFINE_SOURCE_CUES") {
    refineSourceCues(message.payload)
      .then((data) => sendResponse({ ok: true, data }))
      .catch((error) => sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) }));
    return true;
  }

  if (message?.type === "TEST_API") {
    testApiConnection(message.payload)
      .then((data) => sendResponse({ ok: true, data }))
      .catch((error) => sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) }));
    return true;
  }

  if (message?.type === "TRANSLATE_WEB_PAGE_TEXTS") {
    translateWebPageTexts(message.payload)
      .then((data) => sendResponse({ ok: true, data }))
      .catch((error) => sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) }));
    return true;
  }

  return false;
});
