import type { SubtitleCue, YoutubeCaptionTrack } from "../shared/types";

type Json3Event = {
  tStartMs?: number;
  dDurationMs?: number;
  segs?: Array<{ utf8?: string }>;
};

type CaptionFormat = "json3" | "vtt" | "srv3" | "xml";

const LOG_PREFIX = "[YT Bilingual Subtitle]";
const CAPTION_LOG_PREFIX = "[YT Caption]";
const MIN_DISPLAY_SECONDS = 1.2;
const MAX_DISPLAY_SECONDS = 8;
const NEXT_CUE_GAP_SECONDS = 0.03;
const STRONG_BOUNDARY_RE = /[.!?。！？]["')\]）】』」”’]*$/;

export async function fetchCaptionTrack(track: YoutubeCaptionTrack): Promise<SubtitleCue[]> {
  const errors: string[] = [];

  for (const format of ["json3", "vtt", "srv3", "xml"] as const) {
    try {
      const cues = await fetchCaptionTrackFormat(track.baseUrl, format);
      console.info(`${LOG_PREFIX} ${format} cue 数量`, cues.length);
      if (cues.length) return mergeCloseCues(cues);
      errors.push(`${format}: 0 cues`);
    } catch (error) {
      errors.push(`${format}: ${error instanceof Error ? error.message : String(error)}`);
      console.warn(`${LOG_PREFIX} ${format} 字幕解析失败`, error);
    }
  }

  throw new Error(`当前字幕轨道无法解析：${errors.join("；")}`);
}

export function normalizeAndMergeCues(cues: SubtitleCue[], maxTextLength = 0): SubtitleCue[] {
  const output: SubtitleCue[] = [];
  let bucket: SubtitleCue[] = [];
  const lengthLimit = Math.max(0, Math.round(maxTextLength || 0));

  for (const cue of cues) {
    if (!bucket.length) {
      bucket.push(cue);
      continue;
    }

    const previous = bucket[bucket.length - 1];
    const gap = cue.start - previous.end;
    const bucketText = joinTexts([...bucket.map((item) => item.text), cue.text]);
    const canMerge = shouldMergeReadableCue(bucket, cue, gap, bucketText, lengthLimit);

    if (canMerge) {
      bucket.push(cue);
      continue;
    }

    output.push(mergeBucket(bucket, output.length));
    bucket = [cue];
  }

  if (bucket.length) output.push(mergeBucket(bucket, output.length));
  return normalizeLongCueTiming(output, lengthLimit);
}

async function fetchCaptionTrackFormat(rawUrl: string, format: CaptionFormat) {
  const url = buildCaptionUrl(rawUrl, format);
  console.info(`${CAPTION_LOG_PREFIX} fetch timedtext url: ${url}`);
  const response = await fetch(url, { credentials: "include", cache: "no-store" });
  console.info(`${CAPTION_LOG_PREFIX} response status: ${response.status}`);
  console.info(`${LOG_PREFIX} 下载字幕接口状态码`, { format, status: response.status, url: url.slice(0, 180) });
  if (!response.ok) throw new Error(`字幕请求失败：${response.status}`);

  let cues: SubtitleCue[];
  if (format === "json3") {
    cues = parseJson3((await response.json()) as { events?: Json3Event[] });
  } else {
    const text = await response.text();
    cues = format === "vtt" ? parseVtt(text) : parseXml(text);
  }

  console.info(`${CAPTION_LOG_PREFIX} parsed cues count: ${cues.length}`);
  return cues;
}

function buildCaptionUrl(rawUrl: string, format: CaptionFormat) {
  const url = new URL(decodeCaptionUrl(rawUrl), location.href);
  if (format === "xml") {
    url.searchParams.delete("fmt");
  } else {
    url.searchParams.set("fmt", format);
  }
  return url.toString();
}

function parseJson3(data: { events?: Json3Event[] }) {
  const raw = (Array.isArray(data.events) ? data.events : [])
    .map((event, index) => {
      const start = Number(event.tStartMs || 0) / 1000;
      const duration = Number(event.dDurationMs || 0) / 1000;
      return {
        id: String(index),
        start,
        end: duration > 0 ? start + duration : start,
        text: normalizeText(event.segs?.map((seg) => seg.utf8 || "").join("") || ""),
        sourceIds: [String(index)]
      };
    })
    .filter((cue) => cue.text);

  return finalizeCueTimes(raw);
}

function parseVtt(text: string) {
  const cues: SubtitleCue[] = [];
  const blocks = text.replace(/\r/g, "").split(/\n{2,}/);

  for (const block of blocks) {
    const lines = block.split("\n").map((line) => line.trim()).filter(Boolean);
    if (!lines.length || /^WEBVTT/i.test(lines[0])) continue;

    const timingIndex = lines.findIndex((line) => line.includes("-->"));
    if (timingIndex === -1) continue;

    const [startText, endText] = lines[timingIndex].split("-->").map((part) => part.trim().split(/\s+/)[0]);
    const start = parseTimestamp(startText);
    const end = parseTimestamp(endText);
    const cueText = normalizeText(lines.slice(timingIndex + 1).join(" "));
    if (!Number.isFinite(start) || !Number.isFinite(end) || !cueText) continue;

    cues.push({
      id: String(cues.length),
      start,
      end,
      text: cueText,
      sourceIds: [String(cues.length)]
    });
  }

  return finalizeCueTimes(cues);
}

function parseXml(text: string) {
  const document = new DOMParser().parseFromString(text, "text/xml");
  const parseError = document.querySelector("parsererror");
  if (parseError) throw new Error("XML 字幕解析失败");

  const srv3Cues = parseSrv3Xml(document);
  if (srv3Cues.length) return srv3Cues;

  const nodes = Array.from(document.querySelectorAll("text"));
  const cues = nodes
    .map((node, index) => {
      const start = Number(node.getAttribute("start"));
      const duration = Number(node.getAttribute("dur") || 0);
      return {
        id: String(index),
        start,
        end: duration > 0 ? start + duration : start,
        text: normalizeText(node.textContent || ""),
        sourceIds: [String(index)]
      };
    })
    .filter((cue) => Number.isFinite(cue.start) && cue.text);

  return finalizeCueTimes(cues);
}

function parseSrv3Xml(document: Document) {
  const nodes = Array.from(document.querySelectorAll("p"));
  const cues = nodes
    .map((node, index) => {
      const startMs = Number(node.getAttribute("t"));
      const durationMs = Number(node.getAttribute("d") || 0);
      return {
        id: String(index),
        start: startMs / 1000,
        end: durationMs > 0 ? (startMs + durationMs) / 1000 : startMs / 1000,
        text: readSrv3Text(node),
        sourceIds: [String(index)]
      };
    })
    .filter((cue) => Number.isFinite(cue.start) && cue.text);

  return finalizeCueTimes(cues);
}

function readSrv3Text(node: Element) {
  const segments = Array.from(node.querySelectorAll("s"))
    .map((segment) => segment.textContent || "")
    .join("");
  return normalizeText(segments || node.textContent || "");
}

function parseTimestamp(value: string) {
  const match = value.match(/^(?:(\d+):)?(\d{2}):(\d{2})[.,](\d{3})$/);
  if (!match) return Number.NaN;
  const hours = Number(match[1] || 0);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const milliseconds = Number(match[4]);
  return hours * 3600 + minutes * 60 + seconds + milliseconds / 1000;
}

function finalizeCueTimes(raw: SubtitleCue[]) {
  return raw.map((cue, index) => {
    const next = raw[index + 1];
    const inferredEnd = cue.end > cue.start ? cue.end : (next ? next.start : cue.start + 3);
    const maxEnd = cue.start + MAX_DISPLAY_SECONDS;
    const minEnd = cue.start + MIN_DISPLAY_SECONDS;
    const naturalEnd = Math.min(maxEnd, Math.max(cue.start, inferredEnd));
    const readableEnd = !next || minEnd <= next.start - NEXT_CUE_GAP_SECONDS
      ? Math.max(naturalEnd, minEnd)
      : naturalEnd;
    const nextSafeEnd = next ? Math.max(cue.start, next.start - NEXT_CUE_GAP_SECONDS) : readableEnd;
    return {
      ...cue,
      start: roundTime(cue.start),
      end: roundTime(Math.min(readableEnd, nextSafeEnd))
    };
  });
}

function mergeCloseCues(cues: SubtitleCue[]) {
  const output: SubtitleCue[] = [];
  for (const cue of cues) {
    const previous = output[output.length - 1];
    const mergedText = previous ? joinTexts([previous.text, cue.text]) : "";
    if (
      previous &&
      cue.start - previous.end < 0.25 &&
      !hasStrongBoundary(previous.text) &&
      withinMergedLength(mergedText)
    ) {
      output[output.length - 1] = mergeCuePair(previous, cue, previous.id);
    } else {
      output.push(cue);
    }
  }
  return output.map((cue, index) => ({ ...cue, id: String(index) }));
}

function normalizeLongCueTiming(cues: SubtitleCue[], maxTextLength: number) {
  if (!maxTextLength) return cues;
  const output: SubtitleCue[] = [];

  for (const cue of cues) {
    const chunks = splitTextAtNaturalBoundaries(cue.text, maxTextLength);
    if (chunks.length <= 1) {
      output.push(cue);
      continue;
    }

    const duration = Math.max(0.3, cue.end - cue.start);
    const totalWeight = chunks.reduce((sum, chunk) => sum + textWeight(chunk), 0) || 1;
    let cursor = cue.start;

    chunks.forEach((chunk, index) => {
      const isLast = index === chunks.length - 1;
      const chunkDuration = isLast ? cue.end - cursor : duration * (textWeight(chunk) / totalWeight);
      const end = isLast ? cue.end : Math.min(cue.end, cursor + chunkDuration);
      output.push({
        ...cue,
        start: roundTime(cursor),
        end: roundTime(Math.max(cursor + 0.2, end)),
        text: chunk,
        rawSourceIds: cue.rawSourceIds || cue.sourceIds || [cue.id]
      });
      cursor = end;
    });
  }

  return output.map((cue, index) => ({
    ...cue,
    id: String(index),
    sourceIds: [String(index)],
    rawSourceIds: cue.rawSourceIds || cue.sourceIds || [cue.id]
  }));
}

function splitTextAtNaturalBoundaries(text: string, maxTextLength: number) {
  const normalized = normalizeText(text);
  if (textWeight(normalized) <= maxTextLength) return [normalized];
  const sentences = splitSentences(normalized);

  const chunks: string[] = [];
  let current = "";

  for (const sentence of sentences) {
    const separator = needsSpaceBetween(current, sentence) ? " " : "";
    const next = `${current}${separator}${sentence}`;
    if (current && textWeight(next) > maxTextLength) {
      chunks.push(current);
      current = sentence;
    } else {
      current = next;
    }
  }
  if (current) chunks.push(current);
  return chunks.length ? chunks : [normalized];
}

function splitSentences(text: string) {
  const matches = text.match(/[^.!?。！？]+[.!?。！？]+["')\]）】』」”’]*|[^.!?。！？]+$/g);
  return (matches || [text]).map((part) => normalizeText(part)).filter(Boolean);
}

function needsSpaceBetween(left: string, right: string) {
  return Boolean(left && right && /[A-Za-z0-9]$/.test(left) && /^[A-Za-z0-9]/.test(right));
}

function textWeight(text: string) {
  return text.replace(/\s+/g, "").length;
}

function shouldMergeReadableCue(bucket: SubtitleCue[], cue: SubtitleCue, gap: number, mergedText: string, maxTextLength: number) {
  const previous = bucket[bucket.length - 1];
  const previousText = previous.text.trim();
  const cueText = cue.text.trim();
  const mergedWeight = textWeight(mergedText);
  const lengthLimit = Math.max(0, Math.round(maxTextLength || 0));
  const underLimit = lengthLimit ? mergedWeight <= Math.round(lengthLimit * 1.15) : withinMergedLength(mergedText);
  if (!underLimit) return false;
  if (gap < -0.05) return false;
  if (gap > 0.65) return false;
  if (hasStrongBoundary(previousText)) return false;
  if (textWeight(previousText) < 8 || textWeight(cueText) < 8) return gap < 0.45;
  return true;
}

function hasStrongBoundary(text: string) {
  return STRONG_BOUNDARY_RE.test(text.trim());
}

function mergeBucket(bucket: SubtitleCue[], index: number): SubtitleCue {
  if (bucket.length === 1) {
    return {
      ...bucket[0],
      id: String(index),
      rawSourceIds: bucket[0].rawSourceIds || bucket[0].sourceIds || [bucket[0].id]
    };
  }
  return {
    id: String(index),
    start: bucket[0].start,
    end: bucket[bucket.length - 1].end,
    text: joinTexts(bucket.map((cue) => cue.text)),
    rawSourceIds: bucket.flatMap((cue) => cue.rawSourceIds || cue.sourceIds || [cue.id])
  };
}

function mergeCuePair(first: SubtitleCue, second: SubtitleCue, id: string): SubtitleCue {
  return {
    id,
    start: first.start,
    end: second.end,
    text: joinTexts([first.text, second.text]),
    rawSourceIds: [
      ...(first.rawSourceIds || first.sourceIds || [first.id]),
      ...(second.rawSourceIds || second.sourceIds || [second.id])
    ]
  };
}

function decodeCaptionUrl(url: string) {
  return url.replace(/\\u0026/g, "&").replace(/&amp;/g, "&");
}

function normalizeText(text: string) {
  return cleanupPunctuationSpacing(text.replace(/<[^>]+>/g, "").replace(/\n+/g, " ").replace(/\s+/g, " ").trim());
}

function joinTexts(texts: string[]) {
  return normalizeText(texts.filter(Boolean).join(" "));
}

function withinMergedLength(text: string) {
  const compact = text.replace(/\s+/g, "");
  const cjkLength = (compact.match(/[\u3400-\u9fff]/g) || []).length;
  if (cjkLength > 0) return compact.length <= 70;
  return text.length <= 140;
}

function roundTime(value: number) {
  return Math.round(value * 1000) / 1000;
}

function cleanupPunctuationSpacing(text: string) {
  return text
    .replace(/\s+([,.;:!?%。，、；：！？])/g, "$1")
    .replace(/([（【「『“‘])\s+/g, "$1")
    .replace(/\s+([）】」』”’])/g, "$1")
    .replace(/([\u3400-\u9fff])\s+([\u3400-\u9fff])/g, "$1$2")
    .replace(/([\u3400-\u9fff])\s+([,.;:!?%。，、；：！？])/g, "$1$2")
    .replace(/([,.;:!?%。，、；：！？])\s+([\u3400-\u9fff])/g, "$1$2")
    .trim();
}
