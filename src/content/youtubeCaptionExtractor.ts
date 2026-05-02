import type { YoutubeCaptionTrack } from "../shared/types";
import {
  getSniffedTimedTextTracks,
  installYoutubeTimedTextSniffer,
  triggerYouTubeCaptionLoad,
  waitForSniffedTimedTextTracks
} from "./youtubeTimedTextSniffer";

type RawCaptionTrack = {
  baseUrl?: string;
  languageCode?: string;
  kind?: string;
  source?: YoutubeCaptionTrack["source"];
  name?: {
    simpleText?: string;
    runs?: Array<{ text?: string }>;
  };
};

type CaptionTrackContainer = {
  playerCaptionsTracklistRenderer?: {
    captionTracks?: RawCaptionTrack[];
  };
};

type PlayerResponse = {
  videoDetails?: {
    videoId?: string;
  };
  captions?: CaptionTrackContainer;
};

type PageCaptionSnapshot = {
  source: "yt-bilingual-caption-snapshot";
  requestId: string;
  hasInitialPlayerResponse: boolean;
  tracks: RawCaptionTrack[];
  videoId?: string;
  innertubeApiKey?: string;
  innertubeContext?: unknown;
  innertubeClientName?: string | number;
  innertubeClientVersion?: string;
  visitorData?: string;
};

type PageCaptionMessage = {
  type?: string;
  requestId?: string;
  payload?: PageCaptionSnapshot;
};

const LOG_PREFIX = "[YT Bilingual Subtitle]";
const CAPTION_LOG_PREFIX = "[YT Caption]";
const PAGE_MESSAGE_TYPE = "YT_BILINGUAL_CAPTION_SNAPSHOT";

// YouTube web client API keys (publicly visible in YouTube's page source).
// These are the keys YouTube's own web client uses to call the InnerTube API.
const FALLBACK_INNERTUBE_API_KEYS = [
  "AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8",
  "AIzaSyA8eiZmM1FaDVjRy-df2KTyQ_vz_yYM39w",
];

const ANDROID_INNERTUBE_API_KEY = "AIzaSyA8eiZmM1FaDVjRy-df2KTyQ_vz_yYM39w";
const ANDROID_INNERTUBE_CLIENT_VERSION = "20.10.38";
const IOS_INNERTUBE_API_KEY = "AIzaSyA8eiZmM1FaDVjRy-df2KTyQ_vz_yYM39w";
const IOS_INNERTUBE_CLIENT_VERSION = "20.10.4";

// Common subtitle languages to try for direct timedtext API discovery.
const COMMON_LANGUAGES = ["en", "zh-Hans", "zh-Hant", "ja", "ko", "fr", "de", "es", "pt", "ru", "ar", "hi", "th", "vi", "id", "nl", "it", "tr", "pl", "uk"];
const DIRECT_TIMED_TEXT_KINDS = ["", "asr"];

declare global {
  interface Window {
    ytInitialPlayerResponse?: PlayerResponse;
  }
}

export async function getYoutubeCaptionTracks(videoId: string): Promise<YoutubeCaptionTrack[]> {
  console.info(`${LOG_PREFIX} 当前 videoId`, videoId || "(unknown)");

  installYoutubeTimedTextSniffer(() => readCurrentVideoId() || videoId);
  const triggerPromise = triggerYouTubeCaptionLoad();
  const sniffedTracks = await waitForSniffedTimedTextTracks(videoId, 1500);
  await triggerPromise;

  const tracks: RawCaptionTrack[] = [];
  appendNormalizedTracks(tracks, sniffedTracks);
  const pageSnapshot = await readPageContextCaptionSnapshot();
  console.info(`${LOG_PREFIX} page context ytInitialPlayerResponse`, Boolean(pageSnapshot?.hasInitialPlayerResponse));
  appendRawTracks(tracks, pageSnapshot?.tracks, "page");
  appendTracks(tracks, getMoviePlayerResponse(), "player");

  appendRawTracks(tracks, extractTracksFromScripts(), "script");
  appendRawTracks(tracks, await fetchInnerTubeCaptionTracks(videoId || pageSnapshot?.videoId || "", pageSnapshot), "innertube");

  if (!tracks.length) {
    const directTracks = await tryDirectTimedTextDiscovery(videoId || pageSnapshot?.videoId || "");
    appendRawTracks(tracks, directTracks, "direct");
  }

  const lateSniffedTracks = getSniffedTimedTextTracks(videoId);
  if (lateSniffedTracks.length) {
    appendNormalizedTracks(tracks, lateSniffedTracks);
  }

  const normalized = orderCaptionTracks(
    dedupeTracks(tracks)
      .map(normalizeTrack)
      .filter(isValidTrack)
  );
  console.info(`${CAPTION_LOG_PREFIX} selected track source: ${normalized[0]?.source || "none"}`);
  logCaptionTracks(normalized);
  return normalized;
}

export function selectDefaultCaptionTrack(tracks: YoutubeCaptionTrack[], sourceLang: string) {
  const preferred = normalizeLanguagePreference(sourceLang);
  if (preferred) {
    const exact = tracks.find((track) => sameLanguage(track.languageCode, preferred));
    if (exact) return exact;
  }
  return tracks[0] || null;
}

function readPageContextCaptionSnapshot(): Promise<PageCaptionSnapshot | null> {
  const requestId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;

  return new Promise((resolve) => {
    const timeout = window.setTimeout(() => {
      window.removeEventListener("message", onMessage);
      resolve(null);
    }, 900);

    function onMessage(event: MessageEvent<PageCaptionMessage>) {
      if (event.source !== window) return;
      const data = event.data;
      if (data?.type !== PAGE_MESSAGE_TYPE || data.requestId !== requestId) return;
      window.clearTimeout(timeout);
      window.removeEventListener("message", onMessage);
      resolve(data.payload || null);
    }

    window.addEventListener("message", onMessage);
    injectPageSnapshotScript(requestId);
  });
}

function injectPageSnapshotScript(requestId: string) {
  const script = document.createElement("script");
  const nonce = document.querySelector("script[nonce]")?.getAttribute("nonce");
  if (nonce) script.setAttribute("nonce", nonce);
  script.textContent = `;(() => {
    const requestId = ${JSON.stringify(requestId)};
    const messageType = ${JSON.stringify(PAGE_MESSAGE_TYPE)};
    function readLabel(track) {
      return track?.name?.simpleText || (Array.isArray(track?.name?.runs) ? track.name.runs.map((run) => run?.text || "").join("").trim() : "") || track?.languageCode || "";
    }
    function normalizeTrack(track) {
      if (!track || typeof track !== "object") return null;
      return {
        baseUrl: typeof track.baseUrl === "string" ? track.baseUrl : "",
        languageCode: typeof track.languageCode === "string" ? track.languageCode : "",
        kind: typeof track.kind === "string" ? track.kind : "",
        name: { simpleText: readLabel(track) }
      };
    }
    function appendTracks(output, value, seen) {
      const tracks = value?.captions?.playerCaptionsTracklistRenderer?.captionTracks
        || value?.playerCaptionsTracklistRenderer?.captionTracks
        || value?.captionTracks;
      if (!Array.isArray(tracks)) return;
      for (const track of tracks) {
        const normalized = normalizeTrack(track);
        if (!normalized?.baseUrl) continue;
        const key = normalized.baseUrl || normalized.languageCode + ":" + normalized.kind + ":" + readLabel(normalized);
        if (seen.has(key)) continue;
        seen.add(key);
        output.push(normalized);
      }
    }
    function parsePlayerResponse(value) {
      if (!value) return null;
      if (typeof value === "string") {
        try { return JSON.parse(value); } catch (_) { return null; }
      }
      return typeof value === "object" ? value : null;
    }
    function findCaptionContainers(value, output, seen, visited, depth = 0) {
      if (!value || typeof value !== "object" || depth > 8) return;
      if (visited.has(value)) return;
      visited.add(value);
      appendTracks(output, value, seen);
      if (Array.isArray(value)) {
        for (const item of value) findCaptionContainers(item, output, seen, visited, depth + 1);
        return;
      }
      for (const key of Object.keys(value)) {
        if (key === "responseContext" || key === "streamingData") continue;
        findCaptionContainers(value[key], output, seen, visited, depth + 1);
      }
    }
    function ytcfgGet(key) {
      try { return window.ytcfg?.get?.(key); } catch (_) { return undefined; }
    }
    const tracks = [];
    const seen = new Set();
    const initialPlayerResponse = window.ytInitialPlayerResponse;
    const playerResponse = parsePlayerResponse(window.ytplayer?.config?.args?.player_response);
    const playerVars = ytcfgGet("PLAYER_VARS");
    const playerConfig = ytcfgGet("PLAYER_CONFIG");
    appendTracks(tracks, initialPlayerResponse, seen);
    appendTracks(tracks, playerResponse, seen);
    appendTracks(tracks, parsePlayerResponse(playerVars?.player_response), seen);
    appendTracks(tracks, parsePlayerResponse(playerConfig?.args?.player_response), seen);
    findCaptionContainers(window.ytInitialData, tracks, seen, new WeakSet());
    window.postMessage({
      type: messageType,
      requestId,
      payload: {
        source: "yt-bilingual-caption-snapshot",
        requestId,
        hasInitialPlayerResponse: Boolean(initialPlayerResponse),
        tracks,
        videoId: initialPlayerResponse?.videoDetails?.videoId || playerResponse?.videoDetails?.videoId || window.ytplayer?.config?.args?.video_id || playerVars?.video_id,
        innertubeApiKey: ytcfgGet("INNERTUBE_API_KEY"),
        innertubeContext: ytcfgGet("INNERTUBE_CONTEXT"),
        innertubeClientName: ytcfgGet("INNERTUBE_CLIENT_NAME"),
        innertubeClientVersion: ytcfgGet("INNERTUBE_CLIENT_VERSION"),
        visitorData: ytcfgGet("VISITOR_DATA")
      }
    }, "*");
  })();`;
  (document.head || document.documentElement).appendChild(script);
  script.remove();
}

function appendTracks(output: RawCaptionTrack[], response: PlayerResponse | null | undefined, source?: YoutubeCaptionTrack["source"]) {
  const captionTracks = response?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
  appendRawTracks(output, captionTracks, source);
}

function appendRawTracks(output: RawCaptionTrack[], tracks: RawCaptionTrack[] | null | undefined, source?: YoutubeCaptionTrack["source"]) {
  if (!Array.isArray(tracks)) return;
  output.push(...tracks.map((track) => ({ ...track, source: track.source || source })));
}

function appendNormalizedTracks(output: RawCaptionTrack[], tracks: YoutubeCaptionTrack[]) {
  appendRawTracks(
    output,
    tracks.map((track) => ({
      baseUrl: track.baseUrl,
      languageCode: track.languageCode,
      kind: track.isAutoGenerated ? "asr" : "",
      source: track.source,
      name: { simpleText: track.label },
    })),
  );
}

function getMoviePlayerResponse(): PlayerResponse | null {
  const player = document.querySelector("#movie_player") as { getPlayerResponse?: () => PlayerResponse } | null;
  try {
    return player?.getPlayerResponse?.() || null;
  } catch (_) {
    return null;
  }
}

function extractTracksFromScripts() {
  const tracks: RawCaptionTrack[] = [];
  for (const script of document.scripts) {
    const text = script.textContent || "";
    if (!text.includes("captionTracks") && !text.includes("playerCaptionsTracklistRenderer") && !text.includes("baseUrl")) {
      continue;
    }
    for (const response of extractPlayerResponsesFromText(text)) appendTracks(tracks, response, "script");
    if (tracks.length) break;
  }
  return tracks;
}

function extractPlayerResponsesFromText(text: string): PlayerResponse[] {
  const responses: PlayerResponse[] = [];
  let index = 0;
  while (index < text.length) {
    const marker = text.indexOf("ytInitialPlayerResponse", index);
    if (marker === -1) break;
    const start = text.indexOf("{", marker);
    if (start === -1) break;
    const end = findBalancedJsonEnd(text, start);
    if (end === -1) {
      index = start + 1;
      continue;
    }
    try {
      responses.push(JSON.parse(text.slice(start, end + 1)) as PlayerResponse);
    } catch (_) {
      // Keep scanning; YouTube can keep several script-shaped values around.
    }
    index = end + 1;
  }
  return responses;
}

function findBalancedJsonEnd(text: string, start: number) {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === "\"") inString = false;
      continue;
    }
    if (char === "\"") inString = true;
    else if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

function extractInnertubeApiKey(): string {
  // Strategy 1: ytcfg (most reliable when available)
  try {
    const w = window as unknown as Record<string, unknown>;
    const ytcfg = (w as { ytcfg?: { get?: (key: string) => unknown } }).ytcfg;
    const key = ytcfg?.get?.("INNERTUBE_API_KEY");
    if (typeof key === "string" && key.startsWith("AIza")) return key;
  } catch (_) { /* keep scanning */ }

  // Strategy 2: Search all script tags for the key
  for (const script of document.scripts) {
    const text = script.textContent || "";
    // Match JSON assignment: "INNERTUBE_API_KEY":"AIza..."
    const match = text.match(/["']INNERTUBE_API_KEY["']\s*:\s*["'](AIza[^"']+)/);
    if (match) return match[1];
    // Match ytcfg.set or similar patterns
    const match2 = text.match(/INNERTUBE_API_KEY[^A-Za-z0-9]+(AIza[^"'\s,;]+)/);
    if (match2) return match2[1];
  }

  // Strategy 3: Hardcoded fallback keys
  return FALLBACK_INNERTUBE_API_KEYS[0];
}

function readPageInnertubeContext(snapshot: PageCaptionSnapshot | null): Record<string, unknown> | null {
  // Use the context from the page snapshot if available
  const snapshotContext = snapshot?.innertubeContext;
  if (snapshotContext && typeof snapshotContext === "object" && Object.keys(snapshotContext as object).length > 0) {
    return snapshotContext as Record<string, unknown>;
  }

  // Try to get context from ytcfg
  try {
    const w = window as unknown as Record<string, unknown>;
    const ytcfg = (w as { ytcfg?: { get?: (key: string) => unknown } }).ytcfg;
    const ctx = ytcfg?.get?.("INNERTUBE_CONTEXT");
    if (ctx && typeof ctx === "object" && Object.keys(ctx as object).length > 0) {
      return ctx as Record<string, unknown>;
    }
  } catch (_) { /* build minimal context below */ }

  return null;
}

function buildWebInnertubeContext(snapshot: PageCaptionSnapshot | null): Record<string, unknown> {
  const pageContext = readPageInnertubeContext(snapshot);
  if (pageContext) return pageContext;

  return {
    client: {
      hl: (document.documentElement.lang || "en").split("-")[0],
      gl: "US",
      clientName: "WEB",
      clientVersion: snapshot?.innertubeClientVersion || "2.20250428.00.00",
      clientFormFactor: "UNKNOWN",
      visitorData: snapshot?.visitorData,
    },
    user: {},
    request: {},
  };
}

function buildAndroidInnertubeContext(snapshot: PageCaptionSnapshot | null): Record<string, unknown> {
  return {
    client: {
      hl: (document.documentElement.lang || "en").split("-")[0],
      gl: "US",
      clientName: "ANDROID",
      clientVersion: ANDROID_INNERTUBE_CLIENT_VERSION,
      androidSdkVersion: 35,
      visitorData: snapshot?.visitorData,
    },
    user: {},
    request: {},
  };
}

function buildIosInnertubeContext(snapshot: PageCaptionSnapshot | null): Record<string, unknown> {
  return {
    client: {
      hl: (document.documentElement.lang || "en").split("-")[0],
      gl: "US",
      clientName: "IOS",
      clientVersion: IOS_INNERTUBE_CLIENT_VERSION,
      deviceMake: "Apple",
      deviceModel: "iPhone16,2",
      platform: "MOBILE",
      osName: "iOS",
      osVersion: "17.5.1.21F90",
      visitorData: snapshot?.visitorData,
    },
    user: {},
    request: {},
  };
}

type InnerTubeClientCandidate = {
  label: string;
  apiKey: string;
  context: Record<string, unknown>;
  headers: Record<string, string>;
};

function buildInnertubeClientCandidates(snapshot: PageCaptionSnapshot | null): InnerTubeClientCandidate[] {
  const pageApiKey = snapshot?.innertubeApiKey || extractInnertubeApiKey();
  const candidates: InnerTubeClientCandidate[] = [
    {
      label: "web-page",
      apiKey: pageApiKey,
      context: buildWebInnertubeContext(snapshot),
      headers: {
        "Content-Type": "application/json",
        "X-YouTube-Client-Name": String(snapshot?.innertubeClientName || "1"),
        "X-YouTube-Client-Version": snapshot?.innertubeClientVersion || "2.20250428.00.00",
      },
    },
    {
      label: "android",
      apiKey: ANDROID_INNERTUBE_API_KEY,
      context: buildAndroidInnertubeContext(snapshot),
      headers: {
        "Content-Type": "application/json",
        "X-YouTube-Client-Name": "3",
        "X-YouTube-Client-Version": ANDROID_INNERTUBE_CLIENT_VERSION,
      },
    },
    {
      label: "ios",
      apiKey: IOS_INNERTUBE_API_KEY,
      context: buildIosInnertubeContext(snapshot),
      headers: {
        "Content-Type": "application/json",
        "X-YouTube-Client-Name": "5",
        "X-YouTube-Client-Version": IOS_INNERTUBE_CLIENT_VERSION,
      },
    },
  ];

  for (const apiKey of FALLBACK_INNERTUBE_API_KEYS) {
    if (candidates.some((candidate) => candidate.apiKey === apiKey && candidate.label !== "android")) continue;
    candidates.push({
      label: "web-fallback",
      apiKey,
      context: buildWebInnertubeContext(snapshot),
      headers: {
        "Content-Type": "application/json",
        "X-YouTube-Client-Name": "1",
        "X-YouTube-Client-Version": snapshot?.innertubeClientVersion || "2.20250428.00.00",
      },
    });
  }

  return candidates;
}

async function fetchInnerTubeCaptionTracks(videoId: string, snapshot: PageCaptionSnapshot | null) {
  if (!videoId) return [];

  const tracks: RawCaptionTrack[] = [];

  for (const candidate of buildInnertubeClientCandidates(snapshot)) {
    try {
      const response = await fetch(
        `https://www.youtube.com/youtubei/v1/player?key=${encodeURIComponent(candidate.apiKey)}`,
        {
          method: "POST",
          credentials: "include",
          cache: "no-store",
          headers: candidate.headers,
          body: JSON.stringify({
            context: candidate.context,
            videoId,
            contentCheckOk: true,
            racyCheckOk: true,
          }),
        }
      );
      console.info(`${LOG_PREFIX} InnerTube player 状态码`, response.status, "client:", candidate.label, "key prefix:", candidate.apiKey.slice(0, 8) + "...");
      if (!response.ok) continue;

      const data = (await response.json()) as PlayerResponse;
      const candidateTracks: RawCaptionTrack[] = [];
      appendTracks(candidateTracks, data, "innertube");
      if (candidateTracks.length) {
        console.info(`${LOG_PREFIX} InnerTube ${candidate.label} captionTracks`, candidateTracks.length);
        appendRawTracks(tracks, candidateTracks, "innertube");
      }
    } catch (error) {
      console.warn(`${LOG_PREFIX} InnerTube player 字幕兜底失败 (${candidate.label}, key ${candidate.apiKey.slice(0, 8)}...)`, error);
    }
  }

  return tracks;
}

async function tryDirectTimedTextDiscovery(videoId: string) {
  if (!videoId) return [];

  console.info(`${LOG_PREFIX} trying direct timedtext discovery for video`, videoId);

  // First, try to get the list of available caption languages by calling the
  // timedtext API without a lang parameter. YouTube returns an XML listing.
  try {
    const listUrl = `https://www.youtube.com/api/timedtext?v=${encodeURIComponent(videoId)}`;
    const listResponse = await fetch(listUrl, { credentials: "include", cache: "no-store" });
    if (listResponse.ok) {
      const xml = await listResponse.text();
      const tracks = parseTimedTextTrackList(xml, videoId);
      if (tracks.length) {
        console.info(`${LOG_PREFIX} direct timedtext discovery found ${tracks.length} tracks`);
        return tracks;
      }
    }
  } catch (_) {
    console.warn(`${LOG_PREFIX} direct timedtext list request failed, trying individual languages`);
  }

  // Fallback: try common languages directly
  const tracks: RawCaptionTrack[] = [];
  const seen = new Set<string>();

  const probes = COMMON_LANGUAGES.flatMap((lang) =>
    DIRECT_TIMED_TEXT_KINDS.map(async (kind) => {
      try {
        const probeUrl = buildDirectTimedTextUrl(videoId, lang, { kind, format: "json3" });
        const response = await fetch(probeUrl, { credentials: "include", cache: "no-store" });
        if (!response.ok) return;
        const data = await response.json();
        if (!hasJson3CaptionEvents(data)) return;

        const trackUrl = buildDirectTimedTextUrl(videoId, lang, { kind });
        const langCode = lang.split("-")[0];
        const key = `${videoId}:${lang}:${kind || "manual"}`;
        if (seen.has(key)) return;
        seen.add(key);
        tracks.push({
          baseUrl: trackUrl,
          languageCode: langCode,
          kind: kind || undefined,
          source: "direct",
          name: { simpleText: kind === "asr" ? `${lang} 自动字幕` : lang },
        });
      } catch (_) {
        // Language/kind pair not available.
      }
    })
  );

  await Promise.all(probes);
  console.info(`${LOG_PREFIX} direct language probe found ${tracks.length} tracks`);
  return tracks;
}

function parseTimedTextTrackList(xml: string, videoId: string): RawCaptionTrack[] {
  try {
    const doc = new DOMParser().parseFromString(xml, "text/xml");
    if (doc.querySelector("parsererror")) return [];

    const tracks: RawCaptionTrack[] = [];
    const trackNodes = doc.querySelectorAll("track");
    for (const node of Array.from(trackNodes)) {
      const langCode = node.getAttribute("lang_code") || "";
      const langOriginal = node.getAttribute("lang_original") || "";
      const kind = node.getAttribute("kind") || "";
      const name = node.getAttribute("name") || langOriginal || langCode;

      if (!langCode) continue;
      const url = buildDirectTimedTextUrl(videoId, langCode, {
        kind,
        name: node.getAttribute("name") || undefined,
      });
      tracks.push({
        baseUrl: url,
        languageCode: langCode,
        kind: kind || undefined,
        source: "direct",
        name: { simpleText: name || langCode },
      });
    }
    return tracks;
  } catch (_) {
    return [];
  }
}

function buildDirectTimedTextUrl(
  videoId: string,
  languageCode: string,
  options: { kind?: string; name?: string; format?: "json3" | "vtt" | "srv3" } = {}
) {
  const url = new URL("https://www.youtube.com/api/timedtext");
  url.searchParams.set("v", videoId);
  url.searchParams.set("lang", languageCode);
  if (options.kind) url.searchParams.set("kind", options.kind);
  if (options.name) url.searchParams.set("name", options.name);
  if (options.format) url.searchParams.set("fmt", options.format);
  return url.toString();
}

function hasJson3CaptionEvents(data: unknown) {
  const events = (data as { events?: unknown[] })?.events;
  return Array.isArray(events) && events.some((event) => {
    const segments = (event as { segs?: Array<{ utf8?: string }> })?.segs;
    return Array.isArray(segments) && segments.some((segment) => String(segment?.utf8 || "").trim());
  });
}

function dedupeTracks(tracks: RawCaptionTrack[]) {
  const seen = new Set<string>();
  const unique: RawCaptionTrack[] = [];
  for (const track of tracks) {
    const decodedBaseUrl = decodeCaptionUrl(track.baseUrl || "");
    const key = decodedBaseUrl || `${track.languageCode || ""}:${track.kind || ""}:${readTrackLabel(track)}`;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    unique.push({ ...track, baseUrl: decodedBaseUrl || track.baseUrl });
  }
  return unique;
}

function normalizeTrack(track: RawCaptionTrack): YoutubeCaptionTrack {
  return {
    baseUrl: decodeCaptionUrl(track.baseUrl || ""),
    languageCode: track.languageCode || "",
    label: readTrackLabel(track),
    isAutoGenerated: track.kind === "asr",
    source: track.source
  };
}

function isValidTrack(track: YoutubeCaptionTrack) {
  return Boolean(track.baseUrl && track.languageCode);
}

function readTrackLabel(track: RawCaptionTrack) {
  return (
    track.name?.simpleText ||
    track.name?.runs?.map((run) => run.text || "").join("").trim() ||
    track.languageCode ||
    "字幕"
  );
}

function orderCaptionTracks(tracks: YoutubeCaptionTrack[]) {
  const manualNonChinese = sortByTrackReliability(tracks.filter((track) => !isChinese(track) && !track.isAutoGenerated));
  const autoNonChinese = sortByTrackReliability(tracks.filter((track) => !isChinese(track) && track.isAutoGenerated));
  const manualAny = sortByTrackReliability(tracks.filter((track) => !track.isAutoGenerated));
  const autoAny = sortByTrackReliability(tracks.filter((track) => track.isAutoGenerated));
  return dedupeNormalizedTracks([...manualNonChinese, ...autoNonChinese, ...manualAny, ...autoAny, ...tracks]);
}

function sortByTrackReliability(tracks: YoutubeCaptionTrack[]) {
  return [...tracks].sort((first, second) => scoreTrack(second) - scoreTrack(first));
}

function scoreTrack(track: YoutubeCaptionTrack) {
  let score = 0;
  if (track.source === "sniffed") score += 50;
  if (track.source === "innertube") score += 70;
  if (track.source === "page" || track.source === "player" || track.source === "script") score += 20;
  if (track.source === "direct") score -= 20;

  try {
    const url = new URL(track.baseUrl, location.href);
    if (url.searchParams.has("signature") || url.searchParams.has("sig")) score += 20;
    if (url.searchParams.has("expire")) score += 10;
    if (url.searchParams.has("key")) score += 5;
    if (url.searchParams.has("pot")) score += 15;
  } catch (_) {
    score -= 10;
  }

  return score;
}

function dedupeNormalizedTracks(tracks: YoutubeCaptionTrack[]) {
  const seen = new Set<string>();
  const output: YoutubeCaptionTrack[] = [];
  for (const track of tracks) {
    const key = track.baseUrl || `${track.languageCode}:${track.label}:${track.isAutoGenerated}`;
    if (seen.has(key)) continue;
    seen.add(key);
    output.push(track);
  }
  return output;
}

function normalizeLanguagePreference(sourceLang: string) {
  const value = sourceLang.trim();
  if (!value || /^auto$/i.test(value)) return "";
  return value.toLowerCase();
}

function sameLanguage(languageCode: string, preferred: string) {
  const normalizedCode = languageCode.toLowerCase();
  return normalizedCode === preferred || normalizedCode.startsWith(`${preferred}-`) || preferred.startsWith(`${normalizedCode}-`);
}

function isChinese(track: YoutubeCaptionTrack) {
  return /^zh(?:-|$)/i.test(track.languageCode) || /中文|简体|繁体|Chinese/i.test(track.label);
}

function decodeCaptionUrl(url: string) {
  return url.replace(/\\u0026/g, "&").replace(/&amp;/g, "&");
}

function logCaptionTracks(tracks: YoutubeCaptionTrack[]) {
  console.info(`${LOG_PREFIX} captionTracks 数量`, tracks.length);
  tracks.forEach((track, index) => {
    console.info(`${LOG_PREFIX} track ${index + 1}`, {
      languageCode: track.languageCode,
      kind: track.isAutoGenerated ? "asr" : "manual",
      source: track.source || "unknown",
      label: track.label,
      baseUrl: track.baseUrl.slice(0, 120)
    });
  });
}

function readCurrentVideoId() {
  const url = new URL(location.href);
  const watchId = url.searchParams.get("v");
  if (watchId) return watchId;

  const pathParts = url.pathname.split("/").filter(Boolean);
  if ((pathParts[0] === "shorts" || pathParts[0] === "embed") && pathParts[1]) return pathParts[1];

  const flexy = document.querySelector("ytd-watch-flexy");
  return flexy?.getAttribute("video-id") || "";
}
