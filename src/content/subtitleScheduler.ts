import type { SubtitleCue } from "../shared/types";
import { SubtitleLayer } from "./subtitleLayer";

export class SubtitleScheduler {
  private running = false;
  private frameId = 0;
  private currentCueId: string | null = null;
  private lastCueEnd = 0;
  private forceRefresh = false;
  private readonly onSeeked = () => {
    this.forceRefresh = true;
  };
  private readonly onEnded = () => {
    this.layer.hide();
    this.currentCueId = null;
  };

  constructor(
    private readonly video: HTMLVideoElement,
    private cues: SubtitleCue[],
    private readonly layer: SubtitleLayer
  ) {}

  start() {
    if (this.running) return;
    this.running = true;
    this.video.addEventListener("seeked", this.onSeeked);
    this.video.addEventListener("ended", this.onEnded);
    this.frameId = requestAnimationFrame(this.tick);
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.frameId);
    this.video.removeEventListener("seeked", this.onSeeked);
    this.video.removeEventListener("ended", this.onEnded);
  }

  updateCues(cues: SubtitleCue[]) {
    this.cues = cues;
    this.forceRefresh = true;
  }

  private readonly tick = () => {
    if (!this.running) return;
    const currentTime = Number(this.video.currentTime || 0);
    const cue = findCueByTime(this.cues, currentTime);

    if (cue) {
      if (cue.id !== this.currentCueId || this.forceRefresh) {
        this.layer.show(cue.text, cue.translatedText || "", cue.annotationText || "");
        this.currentCueId = cue.id;
      }
      this.lastCueEnd = cue.end;
    } else if (currentTime - this.lastCueEnd > 0.15) {
      this.layer.hide();
      this.currentCueId = null;
    }

    this.forceRefresh = false;
    this.frameId = requestAnimationFrame(this.tick);
  };
}

function findCueByTime(cues: SubtitleCue[], currentTime: number): SubtitleCue | null {
  let left = 0;
  let right = cues.length - 1;

  while (left <= right) {
    const middle = Math.floor((left + right) / 2);
    const cue = cues[middle];
    if (currentTime < cue.start) {
      right = middle - 1;
    } else if (currentTime > cue.end) {
      left = middle + 1;
    } else {
      return cue;
    }
  }

  return null;
}
