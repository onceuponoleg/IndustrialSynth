import type { ClockTick } from "./types";

interface VisualStepEvent {
  step: number;
  bar: number;
  time: number;
}

export class ClockScheduler {
  private readonly lookaheadMs = 25;
  private readonly scheduleAheadSec = 0.1;

  private ctx: AudioContext | null = null;
  private timerId: number | null = null;
  private bpm = 138;
  private nextStepTime = 0;
  private currentStep = 0;
  private currentBar = 0;
  private running = false;

  private visualStep = -1;
  private visualBar = 0;
  private readonly visualQueue: VisualStepEvent[] = [];

  constructor(private readonly onTick: (tick: ClockTick) => void) {}

  attach(ctx: AudioContext): void {
    this.ctx = ctx;
  }

  setBpm(bpm: number): void {
    this.bpm = Math.min(200, Math.max(80, bpm));
  }

  getBpm(): number {
    return this.bpm;
  }

  isRunning(): boolean {
    return this.running;
  }

  start(): void {
    if (this.running || !this.ctx) return;
    this.running = true;
    this.currentStep = 0;
    this.currentBar = 0;
    this.visualStep = -1;
    this.visualBar = 0;
    this.visualQueue.length = 0;
    this.nextStepTime = this.ctx.currentTime + 0.04;

    this.timerId = window.setInterval(() => this.scheduler(), this.lookaheadMs);
  }

  stop(): void {
    if (!this.running) return;
    this.running = false;
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
    this.visualStep = -1;
    this.visualBar = 0;
    this.visualQueue.length = 0;
  }

  getVisualStep(): number {
    this.syncVisualQueue();
    return this.visualStep;
  }

  getVisualBar(): number {
    this.syncVisualQueue();
    return this.visualBar;
  }

  private syncVisualQueue(): void {
    if (!this.running || !this.ctx) return;
    const now = this.ctx.currentTime;
    while (this.visualQueue.length > 0 && this.visualQueue[0].time <= now) {
      const ev = this.visualQueue.shift();
      if (ev) {
        this.visualStep = ev.step;
        this.visualBar = ev.bar;
      }
    }
  }

  private scheduler(): void {
    if (!this.ctx || !this.running) return;
    const stepDuration = 60 / this.bpm / 4;

    while (this.nextStepTime < this.ctx.currentTime + this.scheduleAheadSec) {
      const tick: ClockTick = {
        step: this.currentStep,
        bar: this.currentBar,
        time: this.nextStepTime,
        stepDuration,
      };

      this.visualQueue.push({
        step: this.currentStep,
        bar: this.currentBar,
        time: this.nextStepTime,
      });
      this.onTick(tick);

      this.nextStepTime += stepDuration;
      this.currentStep = (this.currentStep + 1) % 16;
      if (this.currentStep === 0) {
        this.currentBar += 1;
      }
    }
  }
}
