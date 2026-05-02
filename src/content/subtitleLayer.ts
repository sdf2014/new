import { DEFAULT_SETTINGS } from "../shared/constants";
import type { ExtensionSettings } from "../shared/types";

export class SubtitleLayer {
  private root: HTMLDivElement | null = null;
  private box: HTMLDivElement | null = null;
  private annotation: HTMLDivElement | null = null;
  private original: HTMLDivElement | null = null;
  private translation: HTMLDivElement | null = null;
  private settings: ExtensionSettings = DEFAULT_SETTINGS;
  private hideTimer = 0;

  constructor(private readonly player: HTMLElement) {}

  mount() {
    if (this.root && document.contains(this.root)) return;
    ensureLayerStyle();
    if (getComputedStyle(this.player).position === "static") this.player.style.position = "relative";

    const root = document.createElement("div");
    root.id = "yt-bilingual-subtitle-layer";
    root.style.opacity = "0";

    const box = document.createElement("div");
    box.className = "yt-bilingual-subtitle-box";

    const annotation = document.createElement("div");
    annotation.className = "yt-subtitle-annotation";
    annotation.hidden = true;

    const original = document.createElement("div");
    original.className = "yt-subtitle-original";

    const translation = document.createElement("div");
    translation.className = "yt-subtitle-translation";

    box.append(original, translation);
    root.append(annotation, box);
    this.player.appendChild(root);

    this.root = root;
    this.box = box;
    this.annotation = annotation;
    this.original = original;
    this.translation = translation;
    this.applySettings(this.settings);
  }

  applySettings(settings: Partial<ExtensionSettings>) {
    this.settings = { ...this.settings, ...settings };
    this.mount();
    this.root?.style.setProperty("--subtitle-bottom", `${this.settings.bottomOffsetPercent}%`);
    this.root?.style.setProperty("--subtitle-bg-opacity", String(this.settings.backgroundOpacity));
    this.root?.style.setProperty("--subtitle-font-scale", String(this.settings.fontScale));
    this.root?.style.setProperty("--subtitle-max-width", `${this.settings.maxWidthPercent}%`);
    this.root?.style.setProperty("--annotation-top", `${this.settings.annotationTopOffsetPercent}%`);
    this.root?.style.setProperty("--annotation-bg-opacity", String(this.settings.annotationBackgroundOpacity));
    this.root?.style.setProperty("--annotation-font-scale", String(this.settings.annotationFontScale));
    this.root?.style.setProperty("--annotation-max-width", `${this.settings.annotationMaxWidthPercent}%`);
  }

  show(originalText: string, translatedText = "", annotationText = "") {
    this.mount();
    window.clearTimeout(this.hideTimer);

    const first = this.settings.originalFirst ? this.original : this.translation;
    const second = this.settings.originalFirst ? this.translation : this.original;
    if (first && second && this.box) this.box.append(first, second);

    if (this.original) {
      this.original.textContent = originalText;
      this.original.hidden = !this.settings.showOriginal || !originalText;
    }

    if (this.translation) {
      this.translation.textContent = translatedText;
      this.translation.hidden = !this.settings.showTranslation || !translatedText;
    }

    if (this.annotation) {
      this.annotation.textContent = annotationText;
      this.annotation.hidden = !this.settings.annotationsEnabled || !annotationText;
    }

    if (this.root) {
      this.root.style.transition = "opacity 80ms linear";
      this.root.style.opacity = (originalText || translatedText || (this.settings.annotationsEnabled && annotationText)) ? "1" : "0";
    }
  }

  showMessage(message: string, durationMs = 3000) {
    this.show("", message);
    this.hideTimer = window.setTimeout(() => this.hide(), durationMs);
  }

  hide() {
    if (!this.root) return;
    this.root.style.transition = "opacity 120ms linear";
    this.root.style.opacity = "0";
  }

  clear() {
    window.clearTimeout(this.hideTimer);
    if (this.original) this.original.textContent = "";
    if (this.translation) this.translation.textContent = "";
    if (this.annotation) this.annotation.textContent = "";
    this.hide();
  }

  remove() {
    window.clearTimeout(this.hideTimer);
    this.root?.remove();
    this.root = null;
    this.box = null;
    this.annotation = null;
    this.original = null;
    this.translation = null;
  }
}

let styleElement: HTMLStyleElement | null = null;

function ensureLayerStyle() {
  if (styleElement && document.contains(styleElement)) return;
  styleElement = document.createElement("style");
  styleElement.textContent = `
    #yt-bilingual-subtitle-layer {
      position: absolute;
      left: 0;
      right: 0;
      bottom: var(--subtitle-bottom, 9%);
      top: 0;
      z-index: 999999;
      pointer-events: none;
      display: block;
      padding: 0 12%;
      box-sizing: border-box;
    }

    .yt-bilingual-subtitle-box {
      position: absolute;
      left: 50%;
      bottom: 0;
      transform: translateX(-50%);
      width: var(--subtitle-max-width, 90%);
      max-width: 100%;
      background: rgba(0, 0, 0, var(--subtitle-bg-opacity, 0.58));
      border-radius: 8px;
      padding: 6px 12px 8px;
      text-align: center;
      font-family: Arial, "Microsoft YaHei", sans-serif;
      line-height: 1.35;
      text-shadow: 0 1px 2px rgba(0,0,0,0.8);
      backdrop-filter: blur(2px);
      box-sizing: border-box;
      overflow-wrap: anywhere;
    }

    .yt-subtitle-annotation {
      position: absolute;
      left: 50%;
      top: var(--annotation-top, 10%);
      transform: translateX(-50%);
      width: var(--annotation-max-width, 76%);
      max-width: 100%;
      background: rgba(17, 24, 39, var(--annotation-bg-opacity, 0.72));
      border: 1px solid rgba(255, 255, 255, 0.22);
      border-left: 4px solid rgba(68, 180, 255, 0.95);
      border-radius: 8px;
      padding: 8px 12px;
      color: #f8fbff;
      text-align: left;
      font-family: Arial, "Microsoft YaHei", sans-serif;
      font-size: calc(clamp(13px, 1.35vw, 20px) * var(--annotation-font-scale, 1));
      font-weight: 600;
      line-height: 1.42;
      text-shadow: 0 1px 2px rgba(0, 0, 0, 0.65);
      backdrop-filter: blur(3px);
      box-shadow: 0 4px 18px rgba(0, 0, 0, 0.26);
      box-sizing: border-box;
      overflow-wrap: anywhere;
      white-space: pre-wrap;
    }

    .yt-subtitle-original {
      color: #fff;
      font-size: calc(clamp(14px, 1.75vw, 24px) * var(--subtitle-font-scale, 1));
      font-weight: 500;
      white-space: pre-wrap;
    }

    .yt-subtitle-translation {
      color: #fff;
      font-size: calc(clamp(15px, 1.95vw, 27px) * var(--subtitle-font-scale, 1));
      font-weight: 600;
      margin-top: 2px;
      white-space: pre-wrap;
    }
  `;
  document.documentElement.appendChild(styleElement);
}
