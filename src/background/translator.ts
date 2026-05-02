import { getSettings, saveSettings } from "../shared/cache";
import type {
  SourceRefinementResult,
  TokenUsage,
  TranslationResponse,
  TranslationResult,
  TranslatorCueInput,
  WebPageTextInput,
  WebPageTranslationResult
} from "../shared/types";

const MAX_RETRIES = 2;
const EMPTY_USAGE: TokenUsage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
let tokenUsageUpdateQueue = Promise.resolve();

export async function translateSubtitles(payload: {
  videoId: string;
  sourceLang: string;
  targetLang: string;
  cues: TranslatorCueInput[];
  contextCues?: TranslatorCueInput[];
  contextBefore?: TranslatorCueInput[];
  contextAfter?: TranslatorCueInput[];
  contextSummary?: string;
  maxSubtitleLength?: number;
  annotationsEnabled?: boolean;
}): Promise<TranslationResponse> {
  const settings = await getSettings();
  if (!settings.apiKey) return { translations: mockTranslate(payload.cues), usage: EMPTY_USAGE };

  try {
    const result = await translateBatch(
      payload.cues,
      payload.contextBefore || [],
      payload.contextAfter || [],
      payload.contextSummary || "",
      payload.sourceLang,
      payload.targetLang,
      Boolean(payload.annotationsEnabled),
      payload.maxSubtitleLength || settings.maxSubtitleLength,
      settings.apiBaseUrl,
      settings.apiKey,
      settings.model
    );
    await addTokenUsage(result.usage);
    return result;
  } catch (error) {
    console.warn("[YT Bilingual Subtitle] 批量翻译失败，使用原文兜底", error);
    throw error;
  }
}

export async function summarizeSubtitleContext(payload: {
  videoId: string;
  sourceLang: string;
  targetLang: string;
  cues: TranslatorCueInput[];
}): Promise<{ summary: string; usage: TokenUsage }> {
  const settings = await getSettings();
  if (!settings.apiKey || !payload.cues.length) return { summary: "", usage: EMPTY_USAGE };

  const requestBody = {
    model: settings.model,
    messages: [
      {
        role: "system",
        content: [
          "你是视频字幕全文理解助手。",
          `源语言：${payload.sourceLang || "auto"}。目标语言：${payload.targetLang || "zh-CN"}。`,
          "阅读全部字幕，输出目标语言摘要，供后续逐批翻译反复参考。",
          "摘要应包含主题、人物/组织、术语、代词指代、时间线和翻译风格提示。",
          "控制在 900 个目标语言字符以内，只输出摘要文本。"
        ].join("\n")
      },
      {
        role: "user",
        content: JSON.stringify({
          transcript: payload.cues.map(toCompactCue)
        })
      }
    ],
    temperature: 0.1,
    stream: false
  };

  const response = await fetch(normalizeChatCompletionsUrl(settings.apiBaseUrl), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${settings.apiKey}`
    },
    body: JSON.stringify(requestBody)
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`摘要生成失败：${response.status} ${text.slice(0, 240)}`);

  const body = JSON.parse(text) as {
    choices?: Array<{ message?: { content?: string }; text?: string }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
  };
  const usage = normalizeUsage(body.usage);
  await addTokenUsage(usage);
  return {
    summary: (body.choices?.[0]?.message?.content || body.choices?.[0]?.text || "").trim(),
    usage
  };
}

export async function refineSourceCues(payload: {
  videoId: string;
  sourceLang: string;
  targetLang: string;
  cues: TranslatorCueInput[];
  maxSubtitleLength?: number;
}): Promise<{ cues: SourceRefinementResult[]; usage: TokenUsage }> {
  const settings = await getSettings();
  if (!settings.apiKey || !payload.cues.length) return { cues: mockRefineSource(payload.cues), usage: EMPTY_USAGE };

  const result = await refineSourceCueBatch(
    payload.cues,
    payload.sourceLang,
    payload.targetLang,
    payload.maxSubtitleLength || settings.maxSubtitleLength,
    settings.apiBaseUrl,
    settings.apiKey,
    settings.model
  );
  await addTokenUsage(result.usage);
  return result;
}

export async function translateWebPageTexts(payload: {
  sourceLang: string;
  targetLang: string;
  items: WebPageTextInput[];
}): Promise<{ translations: WebPageTranslationResult[]; usage: TokenUsage }> {
  const settings = await getSettings();
  const items = payload.items.filter((item) => item.text.trim());
  if (!items.length) return { translations: [], usage: EMPTY_USAGE };
  if (!settings.apiKey) {
    return {
      translations: items.map((item) => ({ id: item.id, text: `[译] ${item.text}` })),
      usage: EMPTY_USAGE
    };
  }

  const result = await translateWebPageBatch(
    items,
    payload.sourceLang,
    payload.targetLang,
    settings.apiBaseUrl,
    settings.apiKey,
    settings.model
  );
  await addTokenUsage(result.usage);
  return result;
}

export async function testApiConnection(payload: { apiBaseUrl: string; apiKey: string; model: string }) {
  const apiBaseUrl = String(payload.apiBaseUrl || "").trim();
  const apiKey = String(payload.apiKey || "").trim();
  const model = String(payload.model || "").trim();
  if (!apiBaseUrl) throw new Error("请填写 API Base URL。");
  if (!apiKey) throw new Error("请填写 API Key。");
  if (!model) throw new Error("请填写模型名称。");

  const requestBody = {
    model,
    messages: [
      {
        role: "system",
        content: "你是 API 连通性测试助手。只返回一句中文短句。"
      },
      {
        role: "user",
        content: "请回复：连接成功"
      }
    ],
    temperature: 0,
    stream: false
  };

  const startedAt = Date.now();
  const response = await fetch(normalizeChatCompletionsUrl(apiBaseUrl), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${apiKey}`
    },
    body: JSON.stringify(requestBody)
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`API 测试失败：${response.status} ${redactSensitiveText(text).slice(0, 300)}`);
  }

  let body: {
    choices?: Array<{ message?: { content?: string }; text?: string }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
  };
  try {
    body = JSON.parse(text);
  } catch (_) {
    throw new Error("API 返回内容不是有效 JSON。");
  }

  return {
    message: (body.choices?.[0]?.message?.content || body.choices?.[0]?.text || "").trim() || "连接成功",
    usage: normalizeUsage(body.usage),
    latencyMs: Date.now() - startedAt
  };
}

function mockTranslate(cues: TranslatorCueInput[]) {
  return cues.map((cue) => ({
    sourceIds: [cue.id],
    translation: `[译] ${cue.text}`,
    annotation: ""
  }));
}

function mockRefineSource(cues: TranslatorCueInput[]) {
  return cues.map((cue) => ({
    sourceIds: [cue.id],
    text: cue.text
  }));
}

async function translateWebPageBatch(
  items: WebPageTextInput[],
  sourceLang: string,
  targetLang: string,
  apiBaseUrl: string,
  apiKey: string,
  model: string
): Promise<{ translations: WebPageTranslationResult[]; usage: TokenUsage }> {
  const requestBody = {
    model,
    messages: [
      {
        role: "system",
        content: [
          "你是网页正文翻译助手。",
          `源语言：${sourceLang || "auto"}。目标语言：${targetLang || "zh-CN"}。`,
          "逐段翻译用户提供的网页文本，保留原意、数字、专有名词和链接文字含义。",
          "不要总结，不要增删事实，不要输出原文。",
          "每个输入 id 必须返回一条对应译文；不得合并、拆分、重排或遗漏。",
          "仅返回严格 JSON 数组，无 markdown。",
          "格式：[{\"id\":\"0\",\"t\":\"译文\"}]"
        ].join("\n")
      },
      {
        role: "user",
        content: JSON.stringify({
          paragraphs: items.map((item) => ({ id: item.id, t: item.text }))
        })
      }
    ],
    temperature: 0.2,
    stream: false
  };

  let lastError: unknown = null;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
    try {
      const response = await fetch(normalizeChatCompletionsUrl(apiBaseUrl), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${apiKey}`
        },
        body: JSON.stringify(requestBody)
      });
      const text = await response.text();
      if (!response.ok) {
        lastError = new Error(`网页翻译失败：${response.status} ${redactSensitiveText(text).slice(0, 240)}`);
        if (!isTransientStatus(response.status)) break;
        await delay(600 * (attempt + 1));
        continue;
      }

      const body = JSON.parse(text) as {
        choices?: Array<{ message?: { content?: string }; text?: string }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
      };
      const content = body.choices?.[0]?.message?.content || body.choices?.[0]?.text || "";
      return {
        translations: normalizeWebPageTranslations(parseJsonArray<WebPageTranslationResult>(content), items),
        usage: normalizeUsage(body.usage)
      };
    } catch (error) {
      lastError = error;
      await delay(600 * (attempt + 1));
    }
  }

  throw lastError instanceof Error ? lastError : new Error("网页翻译请求失败。");
}

async function refineSourceCueBatch(
  cues: TranslatorCueInput[],
  sourceLang: string,
  targetLang: string,
  maxSubtitleLength: number,
  apiBaseUrl: string,
  apiKey: string,
  model: string
): Promise<{ cues: SourceRefinementResult[]; usage: TokenUsage }> {
  const requestBody = {
    model,
    messages: [
      {
        role: "system",
        content: [
          "你是视频字幕原文整理引擎，不做翻译。",
          `源语言：${sourceLang || "auto"}。后续目标语言：${targetLang || "zh-CN"}。`,
          "任务：参考每条字幕的开始/结束时间，把 YouTube 碎片字幕整理成带标点、适合显示和翻译的句子级字幕。",
          "必须保持源语言输出，绝不能输出目标语言译文；如果源语言是英文，t 必须仍是英文；如果源语言是中文，t 必须仍是中文。",
          "只允许给原文补必要标点、修正常见 ASR 大小写和自然断句；优先合并相邻 id 形成完整句子。",
          "标点必须放在原句自然停顿或句末位置；不要把句末标点提前到句中，也不要把上一句标点放到下一句开头。",
          `每条整理后原文尽量不超过 ${Math.max(12, Math.round(maxSubtitleLength || 36))} 个非空白字符；如果单个完整句子超过长度限制，仍必须保持完整，不得在句子内部断开。`,
          "如果一组内容包含多个完整句子，必须在 . ! ? 。！？ 等句末标点处拆成多条相邻 id 组。",
          "不要改写含义，不要总结，不要删除信息，不要翻译。",
          "只能合并相邻 id；不能拆分、重排、遗漏或重复 id。",
          "仅返回严格 JSON 数组，无 markdown。",
          "短格式：[{\"ids\":[\"0\",\"1\"],\"t\":\"补标点后的原文\"}]"
        ].join("\n")
      },
      {
        role: "user",
        content: JSON.stringify({
          cues: cues.map(toCompactCue)
        })
      }
    ],
    temperature: 0.1,
    stream: false
  };

  let lastError: unknown = null;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
    try {
      const response = await fetch(normalizeChatCompletionsUrl(apiBaseUrl), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${apiKey}`
        },
        body: JSON.stringify(requestBody)
      });
      const text = await response.text();
      if (!response.ok) {
        lastError = new Error(`原文整理失败：${response.status} ${text.slice(0, 240)}`);
        if (!isTransientStatus(response.status)) break;
        await delay(600 * (attempt + 1));
        continue;
      }
      const body = JSON.parse(text) as {
        choices?: Array<{ message?: { content?: string }; text?: string }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
      };
      const content = body.choices?.[0]?.message?.content || body.choices?.[0]?.text || "";
      return {
        cues: normalizeSourceRefinements(parseJsonArray<SourceRefinementResult>(content), cues, sourceLang, targetLang),
        usage: normalizeUsage(body.usage)
      };
    } catch (error) {
      lastError = error;
      await delay(600 * (attempt + 1));
    }
  }

  throw lastError instanceof Error ? lastError : new Error("原文整理请求失败。");
}

async function translateBatch(
  cues: TranslatorCueInput[],
  contextBefore: TranslatorCueInput[],
  contextAfter: TranslatorCueInput[],
  contextSummary: string,
  sourceLang: string,
  targetLang: string,
  annotationsEnabled: boolean,
  maxSubtitleLength: number,
  apiBaseUrl: string,
  apiKey: string,
  model: string
): Promise<TranslationResponse> {
  const requestBody = {
    model,
    messages: [
      {
        role: "system",
        content: [
          `字幕翻译。${sourceLang || "auto"} -> ${targetLang || "zh-CN"}。`,
          contextSummary ? "先参考 summary 理解全文；只翻译 batch。" : "先参考 before/after 理解前后句、代词、术语和语气；只翻译 batch，不能输出 before/after。",
          "batch 已经是整理后的句子级原文；必须按整理后的文本翻译，不要回到碎片字幕的断句方式。",
          "每个 batch id 必须返回一条对应译文，ids 只能包含这个单个 id；不得合并多个 id，也不得把一个 id 拆成多条。",
          `如果单个 id 的译文超过 ${Math.max(12, Math.round(maxSubtitleLength || 36))} 个非空白字符，仍必须保持这个 id 一条记录；不要为了长度拆分 id。`,
          "不可拆分、合并、重排、遗漏、重复或新增含义。",
          "完整翻译 batch 原意，不主动概括或省略信息。",
          annotationsEnabled
            ? "冷门人物、地名、术语、典故、梗等可给 60 字内注解；无必要则空。"
            : "不要输出注解内容。",
          "仅返回严格 JSON 数组，无 markdown。",
          annotationsEnabled ? "短格式：[{\"ids\":[\"0\"],\"t\":\"译文\",\"a\":\"注解或空\"}]" : "短格式：[{\"ids\":[\"0\"],\"t\":\"译文\"}]"
        ].join("\n")
      },
      {
        role: "user",
        content: JSON.stringify({
          ...(contextSummary ? { summary: contextSummary } : { before: contextBefore.map(toCompactCue) }),
          batch: cues.map(toCompactCue),
          ...(contextSummary ? {} : { after: contextAfter.map(toCompactCue) })
        })
      }
    ],
    temperature: 0.2,
    stream: false
  };

  let lastError: unknown = null;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
    try {
      const response = await fetch(normalizeChatCompletionsUrl(apiBaseUrl), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${apiKey}`
        },
        body: JSON.stringify(requestBody)
      });

      const text = await response.text();
      if (!response.ok) {
        lastError = new Error(`API 请求失败：${response.status} ${text.slice(0, 240)}`);
        if (!isTransientStatus(response.status)) break;
        await delay(600 * (attempt + 1));
        continue;
      }

      const body = JSON.parse(text) as {
        choices?: Array<{ message?: { content?: string }; text?: string }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
      };
      const content = body.choices?.[0]?.message?.content || body.choices?.[0]?.text || "";
      return {
        translations: normalizeTranslations(parseTranslationArray(content), cues),
        usage: normalizeUsage(body.usage)
      };
    } catch (error) {
      lastError = error;
      await delay(600 * (attempt + 1));
    }
  }

  throw lastError instanceof Error ? lastError : new Error("翻译请求失败。");
}

function parseTranslationArray(content: string) {
  return parseJsonArray<TranslationResult>(content);
}

function parseJsonArray<T>(content: string) {
  const text = String(content || "").trim();
  try {
    return JSON.parse(text) as T[];
  } catch (_) {
    const start = text.indexOf("[");
    const end = text.lastIndexOf("]");
    if (start >= 0 && end > start) return JSON.parse(text.slice(start, end + 1)) as T[];
    throw new Error("AI API 返回内容不是 JSON 数组。");
  }
}

function normalizeSourceRefinements(
  items: SourceRefinementResult[],
  cues: TranslatorCueInput[],
  sourceLang: string,
  targetLang: string
) {
  if (!Array.isArray(items)) throw new Error("AI API 返回 JSON 不是数组。");
  const cueIds = new Set(cues.map((cue) => cue.id));
  const expectedIndex = new Map(cues.map((cue, index) => [cue.id, index]));
  let lastIndex = -1;
  const used = new Set<string>();
  const normalized: SourceRefinementResult[] = [];

  for (const item of items) {
    const sourceIds = normalizeSourceIds(item, cueIds);
    if (!sourceIds.length) continue;
    const firstIndex = expectedIndex.get(sourceIds[0]) ?? -1;
    const lastSourceIndex = expectedIndex.get(sourceIds[sourceIds.length - 1]) ?? -1;
    if (firstIndex <= lastIndex || lastSourceIndex < firstIndex) throw new Error("AI API 返回原文顺序无效。");
    for (let index = 0; index < sourceIds.length; index += 1) {
      const id = sourceIds[index];
      if (used.has(id)) throw new Error("AI API 返回重复 sourceIds。");
      const expected = cues[firstIndex + index]?.id;
      if (expected !== id) throw new Error("AI API 返回 sourceIds 不连续。");
      used.add(id);
    }
    lastIndex = lastSourceIndex;
    const originalText = sourceIds.map((id) => cues[expectedIndex.get(id) || 0]?.text || "").join(" ");
    const refinedText = String(item.t || item.text || "").trim() || originalText;
    normalized.push({
      sourceIds,
      text: isLikelyTranslatedSourceRefinement(refinedText, originalText, sourceLang, targetLang)
        ? originalText
        : refinedText
    });
  }

  if (used.size !== cues.length) throw new Error("AI API 返回原文覆盖不完整。");
  return normalized;
}

function normalizeTranslations(items: TranslationResult[], cues: TranslatorCueInput[]) {
  if (!Array.isArray(items)) throw new Error("AI API 返回 JSON 不是数组。");
  const cueIds = new Set(cues.map((cue) => cue.id));
  const expectedIndex = new Map(cues.map((cue, index) => [cue.id, index]));
  let lastIndex = -1;
  const used = new Set<string>();
  const normalized: TranslationResult[] = [];

  for (const item of items) {
    const sourceIds = normalizeSourceIds(item, cueIds);
    if (!sourceIds.length) continue;
    const firstIndex = expectedIndex.get(sourceIds[0]) ?? -1;
    const lastSourceIndex = expectedIndex.get(sourceIds[sourceIds.length - 1]) ?? -1;
    if (firstIndex <= lastIndex || lastSourceIndex < firstIndex) throw new Error("AI API 返回字幕顺序无效。");
    for (let index = 0; index < sourceIds.length; index += 1) {
      const id = sourceIds[index];
      if (used.has(id)) throw new Error("AI API 返回重复 sourceIds。");
      const expected = cues[firstIndex + index]?.id;
      if (expected !== id) throw new Error("AI API 返回 sourceIds 不连续。");
      used.add(id);
    }
    lastIndex = lastSourceIndex;
    const translation = String(item.t || item.translation || "").trim();
    const annotation = String(item.a || item.annotation || "").trim();
    const fallbackText = sourceIds.map((id) => cues[expectedIndex.get(id) || 0]?.text || "").join(" ");
    const pieces = sourceIds.length > 1 ? splitCompleteSentences(translation) : [];
    if (sourceIds.length > 1 && pieces.length === sourceIds.length) {
      for (let index = 0; index < sourceIds.length; index += 1) {
        normalized.push({
          sourceIds: [sourceIds[index]],
          translation: pieces[index],
          annotation: index === 0 ? annotation : ""
        });
      }
    } else if (sourceIds.length > 1) {
      throw new Error("AI API 合并了多个整理后字幕，无法保证原文和译文匹配。");
    } else {
      normalized.push({
        sourceIds,
        translation: translation || fallbackText,
        annotation
      });
    }
  }

  if (used.size !== cues.length) throw new Error("AI API 返回字幕覆盖不完整。");
  return normalized;
}

function normalizeWebPageTranslations(items: WebPageTranslationResult[], sourceItems: WebPageTextInput[]) {
  if (!Array.isArray(items)) throw new Error("AI API 返回 JSON 不是数组。");
  const expectedIds = new Set(sourceItems.map((item) => item.id));
  const used = new Set<string>();
  const normalized: WebPageTranslationResult[] = [];

  for (const item of items) {
    const id = String(item.id ?? "");
    if (!expectedIds.has(id) || used.has(id)) continue;
    used.add(id);
    normalized.push({
      id,
      text: String(item.t || item.translation || item.text || "").trim()
    });
  }

  if (used.size !== sourceItems.length) throw new Error("AI API 返回网页译文覆盖不完整。");
  return normalized;
}

function splitCompleteSentences(text: string) {
  const normalized = String(text || "").replace(/\s+/g, " ").trim();
  if (!normalized) return [];
  const matches = normalized.match(/[^.!?。！？]+[.!?。！？]+["')\]）】』」”’]*|[^.!?。！？]+$/g);
  return (matches || [normalized]).map((part) => part.trim()).filter(Boolean);
}

function normalizeSourceIds(item: TranslationResult, cueIds: Set<string>) {
  const sourceIds = Array.isArray(item.ids)
    ? item.ids.map(String)
    : Array.isArray(item.sourceIds)
      ? item.sourceIds.map(String)
      : [];
  if (!sourceIds.length && item.id !== undefined) sourceIds.push(String(item.id));
  return sourceIds.filter((id) => cueIds.has(id));
}

function toCompactCue(cue: TranslatorCueInput) {
  return { id: cue.id, s: cue.start, e: cue.end, t: cue.text };
}

function isLikelyTranslatedSourceRefinement(
  refinedText: string,
  originalText: string,
  sourceLang: string,
  targetLang: string
) {
  if (!refinedText || !originalText || sameBaseLanguage(sourceLang, targetLang)) return false;

  const originalCjk = cjkRatio(originalText);
  const refinedCjk = cjkRatio(refinedText);
  const refinedLatin = latinRatio(refinedText);
  const targetIsCjk = isCjkLanguage(targetLang);
  const sourceIsCjk = isCjkLanguage(sourceLang);

  if (targetIsCjk && !sourceIsCjk && originalCjk < 0.15 && refinedCjk > 0.35) return true;
  if (!targetIsCjk && sourceIsCjk && originalCjk > 0.25 && refinedCjk < 0.12 && refinedLatin > 0.35) return true;

  if (!sourceLang || sourceLang === "auto" || sourceLang === "unknown") {
    if (targetIsCjk && originalCjk < 0.08 && refinedCjk > Math.max(0.35, originalCjk + 0.25)) return true;
    if (!targetIsCjk && originalCjk > 0.3 && refinedCjk < originalCjk * 0.5 && refinedLatin > 0.35) return true;
  }

  return false;
}

function sameBaseLanguage(first: string, second: string) {
  const left = baseLanguage(first);
  const right = baseLanguage(second);
  return Boolean(left && right && left === right);
}

function baseLanguage(language: string) {
  return String(language || "").toLowerCase().split(/[-_]/)[0];
}

function isCjkLanguage(language: string) {
  return /^(zh|ja|ko|cmn|yue)$/.test(baseLanguage(language));
}

function cjkRatio(text: string) {
  const compact = String(text || "").replace(/\s+/g, "");
  if (!compact) return 0;
  return (compact.match(/[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]/g) || []).length / compact.length;
}

function latinRatio(text: string) {
  const compact = String(text || "").replace(/\s+/g, "");
  if (!compact) return 0;
  return (compact.match(/[A-Za-z]/g) || []).length / compact.length;
}

function normalizeUsage(usage: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } | undefined): TokenUsage {
  const promptTokens = Math.max(0, Math.round(Number(usage?.prompt_tokens || 0)));
  const completionTokens = Math.max(0, Math.round(Number(usage?.completion_tokens || 0)));
  const totalTokens = Math.max(0, Math.round(Number(usage?.total_tokens || promptTokens + completionTokens)));
  return { promptTokens, completionTokens, totalTokens };
}

async function addTokenUsage(usage: TokenUsage) {
  if (!usage.totalTokens) return;
  tokenUsageUpdateQueue = tokenUsageUpdateQueue.then(async () => {
    const settings = await getSettings();
    await saveSettings({
      tokenUsage: {
        promptTokens: settings.tokenUsage.promptTokens + usage.promptTokens,
        completionTokens: settings.tokenUsage.completionTokens + usage.completionTokens,
        totalTokens: settings.tokenUsage.totalTokens + usage.totalTokens
      }
    });
  });
  await tokenUsageUpdateQueue;
}

function normalizeChatCompletionsUrl(apiBaseUrl: string) {
  const url = new URL(apiBaseUrl);
  const pathname = url.pathname.replace(/\/$/, "");
  if (!pathname || pathname === "/") {
    url.pathname = "/chat/completions";
  } else if (!pathname.endsWith("/chat/completions")) {
    url.pathname = `${pathname}/chat/completions`;
  }
  return url.toString();
}

function redactSensitiveText(text: string) {
  return String(text || "")
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [已隐藏]")
    .replace(/sk-[A-Za-z0-9._-]{8,}/gi, "sk-[已隐藏]");
}

function isTransientStatus(status: number) {
  return [408, 409, 425, 429, 500, 502, 503, 504].includes(status);
}

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
