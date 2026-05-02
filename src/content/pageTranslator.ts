export {};

type PageTranslationStatus = "idle" | "running" | "done" | "error";

type PageTranslationBlock = {
  id: string;
  element: HTMLElement;
  text: string;
  top: number;
  visible: boolean;
};

type RuntimeResponse<T> = {
  ok: boolean;
  data?: T;
  error?: string;
};

const TRANSLATION_CLASS = "ai-web-page-translation";
const TRANSLATING_CLASS = "is-translating";
const BATCH_SIZE = 8;
const MAX_BLOCKS = 180;

let status: PageTranslationStatus = "idle";
let activeRunId = 0;
let lastError = "";
let translatedCount = 0;
let totalCount = 0;

installStyles();

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "START_PAGE_TRANSLATION") {
    void startPageTranslation().then(sendResponse);
    return true;
  }

  if (message?.type === "CLEAR_PAGE_TRANSLATION") {
    clearPageTranslations(true);
    sendResponse({ ok: true, data: getStatus() });
    return false;
  }

  if (message?.type === "GET_PAGE_TRANSLATION_STATUS") {
    sendResponse({ ok: true, data: getStatus() });
    return false;
  }

  return false;
});

async function startPageTranslation() {
  const runId = activeRunId + 1;
  activeRunId = runId;
  lastError = "";
  translatedCount = 0;
  clearPageTranslations(false);
  status = "running";

  try {
    const settings = await sendRuntimeMessage<{
      targetLang: string;
      sourceLang: string;
      enabled: boolean;
    }>({ type: "GET_SETTINGS" });
    if (runId !== activeRunId) return { ok: false, error: "翻译已被新的任务替换。" };
    if (!settings.enabled) throw new Error("插件当前未启用，请先在弹窗中启用。");

    const blocks = collectPageBlocks();
    totalCount = blocks.length;
    if (!blocks.length) {
      status = "done";
      return { ok: true, data: getStatus() };
    }

    for (const block of blocks) insertTranslationBox(block, "正在翻译...");

    for (let index = 0; index < blocks.length; index += BATCH_SIZE) {
      if (runId !== activeRunId) return { ok: false, error: "翻译已取消。" };
      const batch = blocks.slice(index, index + BATCH_SIZE);
      const response = await sendRuntimeMessage<RuntimeResponse<{
        translations: Array<{ id?: string; text?: string; translation?: string; t?: string }>;
      }>>({
        type: "TRANSLATE_WEB_PAGE_TEXTS",
        payload: {
          sourceLang: settings.sourceLang || "auto",
          targetLang: settings.targetLang || "zh-CN",
          items: batch.map((block) => ({ id: block.id, text: block.text }))
        }
      });

      if (!response.ok || !response.data) throw new Error(response.error || "网页翻译失败。");
      const translatedById = new Map(
        response.data.translations.map((item) => [
          String(item.id || ""),
          String(item.t || item.translation || item.text || "").trim()
        ])
      );
      for (const block of batch) {
        updateTranslationBox(block, translatedById.get(block.id) || block.text);
        translatedCount += 1;
      }
    }

    status = "done";
    return { ok: true, data: getStatus() };
  } catch (error) {
    status = "error";
    lastError = error instanceof Error ? error.message : String(error);
    markPendingBoxesFailed(lastError);
    return { ok: false, error: lastError, data: getStatus() };
  }
}

function collectPageBlocks() {
  const body = document.body;
  if (!body) return [];

  const elements = new Map<HTMLElement, number>();
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const text = cleanText(node.textContent || "");
      const parent = node.parentElement;
      if (!parent || text.length < 2) return NodeFilter.FILTER_REJECT;
      if (parent.closest(`.${TRANSLATION_CLASS}, script, style, noscript, textarea, input, select, option, svg, canvas`)) {
        return NodeFilter.FILTER_REJECT;
      }
      const block = findParagraphBlock(parent);
      if (!block || !isRenderable(block)) return NodeFilter.FILTER_REJECT;
      elements.set(block, elements.size);
      return NodeFilter.FILTER_ACCEPT;
    }
  });

  while (walker.nextNode()) {
    // The acceptNode callback records blocks as a side effect.
  }

  return Array.from(elements.entries())
    .map(([element, order], index) => {
      const rect = element.getBoundingClientRect();
      return {
        id: String(index),
        element,
        text: cleanText(element.innerText || element.textContent || ""),
        top: rect.top + window.scrollY,
        visible: isInViewport(rect),
        order
      };
    })
    .filter((block) => isUsefulText(block.text))
    .sort((left, right) => {
      if (left.visible !== right.visible) return left.visible ? -1 : 1;
      return left.top - right.top || left.order - right.order;
    })
    .slice(0, MAX_BLOCKS)
    .map((block) => ({
      id: block.id,
      element: block.element,
      text: block.text,
      top: block.top,
      visible: block.visible
    }));
}

function findParagraphBlock(element: HTMLElement) {
  const block = element.closest<HTMLElement>(
    "p, li, blockquote, figcaption, dd, dt, summary, h1, h2, h3, h4, h5, h6, td, th, article, section, main, div"
  );
  if (!block || block === document.body || block === document.documentElement) return null;
  if (block.closest("[aria-hidden='true'], [hidden]")) return null;
  return block;
}

function isRenderable(element: HTMLElement) {
  const style = window.getComputedStyle(element);
  if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) return false;
  return element.getClientRects().length > 0;
}

function isInViewport(rect: DOMRect) {
  return rect.bottom > 0 && rect.right > 0 && rect.top < window.innerHeight && rect.left < window.innerWidth;
}

function isUsefulText(text: string) {
  if (text.length < 2 || text.length > 2400) return false;
  return /[\p{L}\p{N}]/u.test(text);
}

function cleanText(text: string) {
  return text.replace(/\s+/g, " ").trim();
}

function insertTranslationBox(block: PageTranslationBlock, text: string) {
  const box = document.createElement("div");
  box.className = `${TRANSLATION_CLASS} ${TRANSLATING_CLASS}`;
  box.dataset.translationId = block.id;
  box.textContent = text;
  placeBox(block.element, box);
}

function updateTranslationBox(block: PageTranslationBlock, text: string) {
  const box = findBox(block.id);
  if (!box) return;
  box.classList.remove(TRANSLATING_CLASS);
  box.textContent = text;
}

function placeBox(target: HTMLElement, box: HTMLElement) {
  if (/^(LI|TD|TH|DD|DT)$/.test(target.tagName)) {
    target.appendChild(box);
    return;
  }
  target.insertAdjacentElement("afterend", box);
}

function findBox(id: string) {
  return document.querySelector<HTMLElement>(`.${TRANSLATION_CLASS}[data-translation-id="${CSS.escape(id)}"]`);
}

function markPendingBoxesFailed(message: string) {
  for (const box of document.querySelectorAll<HTMLElement>(`.${TRANSLATION_CLASS}.${TRANSLATING_CLASS}`)) {
    box.classList.remove(TRANSLATING_CLASS);
    box.classList.add("is-error");
    box.textContent = message || "翻译失败";
  }
}

function clearPageTranslations(cancelActive = false) {
  if (cancelActive) activeRunId += 1;
  for (const box of document.querySelectorAll(`.${TRANSLATION_CLASS}`)) box.remove();
  status = "idle";
  lastError = "";
  translatedCount = 0;
  totalCount = 0;
}

function getStatus() {
  return {
    status,
    translatedCount,
    totalCount,
    error: lastError
  };
}

function installStyles() {
  if (document.getElementById("ai-web-page-translation-style")) return;
  const style = document.createElement("style");
  style.id = "ai-web-page-translation-style";
  style.textContent = `
    .${TRANSLATION_CLASS} {
      margin: 0.45em 0 0.75em;
      padding: 0.65em 0.85em;
      border: 1px solid rgba(15, 139, 141, 0.28);
      border-left: 4px solid rgba(15, 139, 141, 0.92);
      border-radius: 8px;
      background: rgba(225, 245, 244, 0.96);
      color: #0f4f54;
      font: 500 0.96em/1.55 Arial, "Microsoft YaHei", sans-serif;
      box-sizing: border-box;
      white-space: pre-wrap;
      overflow-wrap: anywhere;
      box-shadow: 0 6px 18px rgba(23, 32, 42, 0.08);
    }

    .${TRANSLATION_CLASS}.${TRANSLATING_CLASS} {
      border-color: rgba(246, 180, 87, 0.36);
      border-left-color: rgba(246, 180, 87, 0.95);
      background: rgba(255, 247, 224, 0.96);
      color: #7a520d;
    }

    .${TRANSLATION_CLASS}.is-error {
      border-color: rgba(190, 18, 60, 0.28);
      border-left-color: rgba(190, 18, 60, 0.9);
      background: rgba(255, 241, 242, 0.96);
      color: #8f1239;
    }
  `;
  document.documentElement.appendChild(style);
}

function sendRuntimeMessage<T>(message: unknown): Promise<T> {
  return new Promise((resolve) => chrome.runtime.sendMessage(message, resolve));
}
