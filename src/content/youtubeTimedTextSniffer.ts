import type { YoutubeCaptionTrack } from "../shared/types";

type TimedTextMessage = {
  source?: string;
  type?: string;
  url?: string;
};

type MoviePlayerWithCaptionApi = HTMLElement & {
  getOption?: (namespace: string, name: string) => unknown;
  setOption?: (namespace: string, name: string, value: unknown) => unknown;
  toggleSubtitles?: () => unknown;
};

const LOG_PREFIX = "[YT Caption]";
const MESSAGE_SOURCE = "YT_BILINGUAL_SUBTITLE";
const MESSAGE_TYPE = "TIMEDTEXT_URL_FOUND";
const INSTALLED_MESSAGE_TYPE = "SNIFFER_INSTALLED";
const SNIFFED_TRACKS_EVENT = "yt-bilingual-subtitle-sniffed-tracks";
const sniffedUrlsByVideoId = new Map<string, Set<string>>();
let currentVideoIdReader: (() => string) | null = null;
let listenerInstalled = false;
let pageHookInstallStarted = false;
let pageHookInstallAcknowledged = false;

export function installYoutubeTimedTextSniffer(getCurrentVideoId: () => string) {
  currentVideoIdReader = getCurrentVideoId;
  installMessageListener();
  injectPageHook();
}

export function getSniffedTimedTextTracks(videoId: string): YoutubeCaptionTrack[] {
  return timedTextUrlsToTracks(videoId, Array.from(sniffedUrlsByVideoId.get(videoId) || []));
}

export async function waitForSniffedTimedTextTracks(videoId: string, timeoutMs: number): Promise<YoutubeCaptionTrack[]> {
  const existing = getSniffedTimedTextTracks(videoId);
  if (existing.length) return existing;

  return new Promise((resolve) => {
    const timeout = window.setTimeout(() => {
      window.removeEventListener(SNIFFED_TRACKS_EVENT, onTracks);
      resolve(getSniffedTimedTextTracks(videoId));
    }, timeoutMs);

    function onTracks() {
      const tracks = getSniffedTimedTextTracks(videoId);
      if (!tracks.length) return;
      window.clearTimeout(timeout);
      window.removeEventListener(SNIFFED_TRACKS_EVENT, onTracks);
      resolve(tracks);
    }

    window.addEventListener(SNIFFED_TRACKS_EVENT, onTracks);
  });
}

export async function triggerYouTubeCaptionLoad() {
  const initialButtonState = readCaptionButtonState();
  const moviePlayerSuccess = triggerByMoviePlayerApi();
  if (moviePlayerSuccess) await restoreCaptionButtonState(initialButtonState);
  console.info(`${LOG_PREFIX} trigger caption load by movie_player api ${moviePlayerSuccess ? "success" : "fail"}`);
  if (moviePlayerSuccess) return true;

  const buttonSuccess = await triggerByCaptionButton();
  console.info(`${LOG_PREFIX} trigger caption load by button click ${buttonSuccess ? "success" : "fail"}`);
  if (buttonSuccess) return true;

  triggerByKeyboard();
  return false;
}

function installMessageListener() {
  if (listenerInstalled) return;
  listenerInstalled = true;
  window.addEventListener("message", (event: MessageEvent<TimedTextMessage>) => {
    if (event.source !== window) return;
    const data = event.data;
    if (data?.source !== MESSAGE_SOURCE) return;
    if (data.type === INSTALLED_MESSAGE_TYPE) {
      if (!pageHookInstallAcknowledged) console.info(`${LOG_PREFIX} sniffer installed`);
      pageHookInstallAcknowledged = true;
      return;
    }
    if (data.type !== MESSAGE_TYPE || typeof data.url !== "string") return;
    rememberTimedTextUrl(data.url);
  });
}

function injectPageHook() {
  if (pageHookInstallStarted) return;
  pageHookInstallStarted = true;
  let attempts = 0;

  const tryInject = () => {
    if (pageHookInstallAcknowledged) return;
    attempts += 1;
    injectPageHookOnce();
    if (!pageHookInstallAcknowledged && attempts < 12) window.setTimeout(tryInject, 250);
  };

  tryInject();
}

function injectPageHookOnce() {
  const script = document.createElement("script");
  const nonce = document.querySelector("script[nonce]")?.getAttribute("nonce");
  if (nonce) script.setAttribute("nonce", nonce);
  script.textContent = `;(() => {
    const flag = "__YT_BILINGUAL_TIMEDTEXT_SNIFFER_INSTALLED__";
    const source = ${JSON.stringify(MESSAGE_SOURCE)};
    const messageType = ${JSON.stringify(MESSAGE_TYPE)};
    const installedMessageType = ${JSON.stringify(INSTALLED_MESSAGE_TYPE)};
    function reportInstalled() {
      window.postMessage({ source, type: installedMessageType }, "*");
    }
    if (window[flag]) {
      reportInstalled();
      return;
    }
    window[flag] = true;
    const seen = new Set();
    function isTimedTextUrl(value) {
      const url = String(value || "");
      return url.includes("youtube.com/api/timedtext") || url.includes("/api/timedtext?") || url.includes("timedtext?");
    }
    function isInnerTubePlayerUrl(value) {
      const url = String(value || "");
      return url.includes("youtubei/v1/player") || url.includes("/youtubei/v1/player");
    }
    function readUrl(input) {
      if (typeof input === "string") return input;
      if (input && typeof input.url === "string") return input.url;
      if (input && typeof input.href === "string") return input.href;
      try { return String(input || ""); } catch (_) { return ""; }
    }
    function normalizeUrl(input) {
      const raw = readUrl(input);
      if (!raw) return "";
      try { return new URL(raw, location.href).toString(); } catch (_) { return raw; }
    }
    function report(input) {
      const url = normalizeUrl(input);
      if (!isTimedTextUrl(url) || seen.has(url)) return;
      seen.add(url);
      window.postMessage({ source, type: messageType, url }, "*");
    }
    function extractCaptionTracksFromPlayerResponse(json) {
      const tracks = json?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
      if (!Array.isArray(tracks)) return;
      for (const track of tracks) {
        if (track?.baseUrl) report(track.baseUrl);
      }
    }
    const originalFetch = window.fetch;
    if (typeof originalFetch === "function") {
      window.fetch = function patchedFetch(input, init) {
        try { report(input); } catch (_) {}
        // Intercept InnerTube player responses to extract caption track URLs
        const requestUrl = normalizeUrl(input);
        if (isInnerTubePlayerUrl(requestUrl)) {
          return originalFetch.apply(this, arguments).then(function(response) {
            try { report(response?.url); } catch (_) {}
            try {
              var cloned = response.clone();
              cloned.json().then(function(json) {
                extractCaptionTracksFromPlayerResponse(json);
              }).catch(function() {});
            } catch (_) {}
            return response;
          });
        }
        return originalFetch.apply(this, arguments);
      };
    }
    const proto = window.XMLHttpRequest && window.XMLHttpRequest.prototype;
    if (proto) {
      var originalOpen = proto.open;
      var originalSend = proto.send;
      proto.open = function patchedOpen(method, url) {
        try {
          this.__ytBilingualTimedTextUrl = url;
          report(url);
        } catch (_) {}
        this.__ytBilingualIsInnerTube = isInnerTubePlayerUrl(normalizeUrl(url));
        return originalOpen.apply(this, arguments);
      };
      proto.send = function patchedSend() {
        try { report(this.__ytBilingualTimedTextUrl); } catch (_) {}
        if (this.__ytBilingualIsInnerTube) {
          var self = this;
          var onLoadHandler = function() {
            try { report(self.responseURL); } catch (_) {}
            try {
              var json = JSON.parse(self.responseText);
              extractCaptionTracksFromPlayerResponse(json);
            } catch (_) {}
          };
          this.addEventListener("load", onLoadHandler);
        }
        return originalSend.apply(this, arguments);
      };
    }
    reportInstalled();
  })();`;
  (document.documentElement || document.head).appendChild(script);
  script.remove();
}

function rememberTimedTextUrl(rawUrl: string) {
  const videoId = readVideoIdFromTimedTextUrl(rawUrl) || currentVideoIdReader?.() || "";
  if (!videoId) return;
  let urls = sniffedUrlsByVideoId.get(videoId);
  if (!urls) {
    urls = new Set();
    sniffedUrlsByVideoId.set(videoId, urls);
  }
  if (urls.has(rawUrl)) return;
  urls.add(rawUrl);
  console.info(`${LOG_PREFIX} timedtext url found: ${rawUrl}`);
  window.dispatchEvent(new CustomEvent(SNIFFED_TRACKS_EVENT, { detail: { videoId } }));
}

function reportTimedTextUrlsFromValue(value: unknown, visited = new WeakSet<object>(), depth = 0) {
  if (!value || depth > 8) return;
  if (typeof value === "string") {
    if (isTimedTextUrl(value)) rememberTimedTextUrl(value);
    return;
  }
  if (typeof value !== "object") return;
  if (visited.has(value)) return;
  visited.add(value);

  if (Array.isArray(value)) {
    value.forEach((item) => reportTimedTextUrlsFromValue(item, visited, depth + 1));
    return;
  }

  const record = value as Record<string, unknown>;
  for (const key of ["baseUrl", "base_url", "url", "captionUrl", "caption_url"]) {
    const candidate = record[key];
    if (typeof candidate === "string" && isTimedTextUrl(candidate)) rememberTimedTextUrl(candidate);
  }
  for (const item of Object.values(record)) reportTimedTextUrlsFromValue(item, visited, depth + 1);
}

function isTimedTextUrl(value: string) {
  const url = decodeCaptionUrl(value);
  return url.includes("youtube.com/api/timedtext") || url.includes("/api/timedtext?") || url.includes("timedtext?");
}

function timedTextUrlsToTracks(videoId: string, urls: string[]): YoutubeCaptionTrack[] {
  const seen = new Set<string>();
  const tracks: YoutubeCaptionTrack[] = [];
  for (const rawUrl of urls) {
    const track = timedTextUrlToTrack(rawUrl, videoId);
    if (!track || seen.has(track.baseUrl)) continue;
    seen.add(track.baseUrl);
    tracks.push(track);
  }
  console.info(`${LOG_PREFIX} sniffed tracks count: ${tracks.length}`);
  return tracks;
}

function timedTextUrlToTrack(rawUrl: string, fallbackVideoId: string): YoutubeCaptionTrack | null {
  try {
    const url = new URL(decodeCaptionUrl(rawUrl), location.href);
    url.searchParams.delete("fmt");
    url.searchParams.delete("tlang");
    if (!url.searchParams.get("v") && fallbackVideoId) url.searchParams.set("v", fallbackVideoId);

    const lang = url.searchParams.get("lang") || "unknown";
    const name = url.searchParams.get("name") || "";
    const kind = url.searchParams.get("kind") || "";
    return {
      baseUrl: url.toString(),
      languageCode: lang,
      label: name || lang || "Captured subtitle",
      isAutoGenerated: kind === "asr",
      source: "sniffed"
    };
  } catch (_) {
    return null;
  }
}

function triggerByMoviePlayerApi() {
  const player = document.querySelector("#movie_player") as MoviePlayerWithCaptionApi | null;
  if (!player) return false;
  let success = false;
  try {
    reportTimedTextUrlsFromValue(player.getOption?.("captions", "tracklist"));
    success = true;
  } catch (_) {
    // Ignore YouTube private API drift.
  }
  try {
    reportTimedTextUrlsFromValue(player.getOption?.("captions", "translationLanguages"));
    success = true;
  } catch (_) {
    // Ignore YouTube private API drift.
  }
  try {
    player.setOption?.("captions", "reload", true);
    success = true;
  } catch (_) {
    // Ignore YouTube private API drift.
  }
  try {
    player.toggleSubtitles?.();
    success = true;
  } catch (_) {
    // Ignore YouTube private API drift.
  }
  return success;
}

async function triggerByCaptionButton() {
  const button = findCaptionButton();
  if (!button) return false;

  const wasPressed = readCaptionButtonState(button);
  button.click();
  await delay(500);
  const isPressed = readCaptionButtonState(button);
  if (isPressed !== wasPressed) button.click();
  return true;
}

function findCaptionButton() {
  const direct = document.querySelector("button.ytp-subtitles-button");
  if (direct instanceof HTMLButtonElement) return direct;

  const buttons = Array.from(document.querySelectorAll("button"));
  return buttons.find((button) => {
    const title = button.getAttribute("title") || "";
    const shortcuts = button.getAttribute("aria-keyshortcuts") || "";
    return shortcuts.toLowerCase() === "c" || /Subtitles|captions|字幕/i.test(title);
  }) as HTMLButtonElement | undefined;
}

async function restoreCaptionButtonState(initialState: boolean | null) {
  if (initialState === null) return;
  await delay(500);
  const button = findCaptionButton();
  if (!button) return;
  if (readCaptionButtonState(button) !== initialState) button.click();
}

function readCaptionButtonState(button = findCaptionButton()) {
  if (!button) return null;
  return button.getAttribute("aria-pressed") === "true" || button.classList.contains("ytp-button-active");
}

function triggerByKeyboard() {
  const eventInit: KeyboardEventInit = {
    key: "c",
    code: "KeyC",
    keyCode: 67,
    which: 67,
    bubbles: true,
    cancelable: true
  };
  document.dispatchEvent(new KeyboardEvent("keydown", eventInit));
  document.dispatchEvent(new KeyboardEvent("keyup", eventInit));
  const video = document.querySelector("video");
  video?.dispatchEvent(new KeyboardEvent("keydown", eventInit));
  video?.dispatchEvent(new KeyboardEvent("keyup", eventInit));
}

function readVideoIdFromTimedTextUrl(rawUrl: string) {
  try {
    return new URL(decodeCaptionUrl(rawUrl), location.href).searchParams.get("v") || "";
  } catch (_) {
    return "";
  }
}

function decodeCaptionUrl(url: string) {
  return url.replace(/\\u0026/g, "&").replace(/&amp;/g, "&");
}

function delay(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}
