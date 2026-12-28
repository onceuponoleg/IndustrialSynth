import type { AudioEngine } from "../../core/AudioEngine";

interface ParamReadout {
  module: string;
  label: string;
  valueText: string;
  expiresAt: number;
}

interface ScopePalette {
  bg: string;
  grid: string;
  axis: string;
  wave: string;
  waveGlow: string;
  runText: string;
  idleText: string;
  metaText: string;
  bpmText: string;
  readoutBg: string;
  readoutBorder: string;
  readoutSub: string;
  readoutVal: string;
  barBg: string;
  barTurnBg: string;
  barActive: string;
  barTurnActive: string;
  barText: string;
  barTextActive: string;
  stepBg: string;
  stepQuarter: string;
  stepActive: string;
  stepTurnActive: string;
}

const DARK_PALETTE: ScopePalette = {
  bg: "#06090d",
  grid: "rgba(110, 200, 255, 0.08)",
  axis: "rgba(188, 230, 255, 0.14)",
  wave: "#7ad0ff",
  waveGlow: "rgba(110, 200, 255, 0.6)",
  runText: "#6ec8ff",
  idleText: "#526173",
  metaText: "#798a9e",
  bpmText: "#bce6ff",
  readoutBg: "rgba(10, 14, 20, 0.92)",
  readoutBorder: "#6ec8ff",
  readoutSub: "#798a9e",
  readoutVal: "#bce6ff",
  barBg: "#161d26",
  barTurnBg: "#29151a",
  barActive: "#6ec8ff",
  barTurnActive: "#ff2e43",
  barText: "#798a9e",
  barTextActive: "#06090d",
  stepBg: "#151c24",
  stepQuarter: "#2d3948",
  stepActive: "#6ec8ff",
  stepTurnActive: "#ff2e43",
};

const LIGHT_PALETTE: ScopePalette = {
  bg: "#d7e1ec",
  grid: "rgba(18, 42, 68, 0.09)",
  axis: "rgba(18, 42, 68, 0.2)",
  wave: "#0068bd",
  waveGlow: "rgba(0, 104, 189, 0.28)",
  runText: "#0068bd",
  idleText: "#66788c",
  metaText: "#435568",
  bpmText: "#121c27",
  readoutBg: "rgba(236, 242, 248, 0.95)",
  readoutBorder: "#0072cc",
  readoutSub: "#435568",
  readoutVal: "#0c1622",
  barBg: "#c0cddb",
  barTurnBg: "#e1c5cb",
  barActive: "#0072cc",
  barTurnActive: "#d91c34",
  barText: "#435568",
  barTextActive: "#ffffff",
  stepBg: "#c2cedb",
  stepQuarter: "#99abbe",
  stepActive: "#0072cc",
  stepTurnActive: "#d91c34",
};

export class DisplayCanvas {
  readonly element: HTMLDivElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx2d: CanvasRenderingContext2D;
  private readonly waveBuffer = new Float32Array(2048);

  private rafId: number | null = null;
  private readout: ParamReadout | null = null;
  private unsubscribeFocus: () => void;

  constructor(private readonly engine: AudioEngine) {
    this.element = document.createElement("div");
    this.element.className = "display-wrap";

    this.canvas = document.createElement("canvas");
    this.element.append(this.canvas);

    const ctx2d = this.canvas.getContext("2d");
    if (!ctx2d) {
      throw new Error("2D canvas context unavailable");
    }
    this.ctx2d = ctx2d;

    this.unsubscribeFocus = this.engine.bus.on("ui:paramFocus", (payload) => {
      this.readout = {
        ...payload,
        expiresAt: performance.now() + 1400,
      };
    });

    this.startLoop();
  }

  dispose(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.unsubscribeFocus();
  }

  private startLoop(): void {
    const frame = (now: number): void => {
      this.draw(now);
      this.rafId = requestAnimationFrame(frame);
    };
    this.rafId = requestAnimationFrame(frame);
  }

  private syncSize(): { w: number; h: number } {
    const dpr = window.devicePixelRatio || 1;
    const w = this.canvas.clientWidth || 600;
    const h = this.canvas.clientHeight || 300;
    const targetW = Math.floor(w * dpr);
    const targetH = Math.floor(h * dpr);

    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
    }
    this.ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { w, h };
  }

  private getPalette(): ScopePalette {
    return document.documentElement.dataset.theme === "light"
      ? LIGHT_PALETTE
      : DARK_PALETTE;
  }

  private draw(now: number): void {
    const { w, h } = this.syncSize();
    const g = this.ctx2d;
    const pal = this.getPalette();

    g.fillStyle = pal.bg;
    g.fillRect(0, 0, w, h);

    const scopeH = h - 38;
    const midY = scopeH / 2;

    g.strokeStyle = pal.grid;
    g.lineWidth = 1;
    const cols = 12;
    const rows = 6;
    for (let i = 1; i < cols; i++) {
      const x = (w / cols) * i;
      g.beginPath();
      g.moveTo(x, 0);
      g.lineTo(x, scopeH);
      g.stroke();
    }
    for (let j = 1; j < rows; j++) {
      const y = (scopeH / rows) * j;
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(w, y);
      g.stroke();
    }

    g.strokeStyle = pal.axis;
    g.beginPath();
    g.moveTo(0, midY);
    g.lineTo(w, midY);
    g.stroke();

    const analyser = this.engine.getAnalyser();

    g.strokeStyle = pal.wave;
    g.lineWidth = 2;
    g.shadowColor = pal.waveGlow;
    g.shadowBlur = 8;
    g.beginPath();

    if (analyser && this.engine.clock.isRunning()) {
      analyser.getFloatTimeDomainData(this.waveBuffer);
      const triggerIndex = this.findZeroCrossing(this.waveBuffer);
      const windowSamples = 768;

      for (let i = 0; i < windowSamples; i++) {
        const sample = this.waveBuffer[triggerIndex + i] ?? 0;
        const x = (i / (windowSamples - 1)) * w;
        const y = midY - sample * (scopeH * 0.42);
        if (i === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
    } else {
      g.moveTo(0, midY);
      g.lineTo(w, midY);
    }

    g.stroke();
    g.shadowBlur = 0;

    // Telemetry header along the top edge
    const running = this.engine.clock.isRunning();
    const stateLabel = running ? "RUN" : "IDLE";
    const seedLabel = this.engine.patterns.getSeedLabel();
    const scaleLabel = this.engine.patterns.getScale().toUpperCase();
    const modeLabel = this.engine.patterns.getMode().toUpperCase();
    const layerLabel = this.engine.patterns.getLayerMode().toUpperCase();

    g.font = "bold 11px Consolas, monospace";
    g.fillStyle = running ? pal.runText : pal.idleText;
    g.fillText(stateLabel, 12, 20);

    g.font = "11px Consolas, monospace";
    g.fillStyle = pal.metaText;
    g.fillText(
      ` // ${modeLabel} // ${scaleLabel} // S2:${layerLabel} // ${seedLabel}`,
      running ? 36 : 42,
      20,
    );

    g.fillStyle = pal.bpmText;
    g.fillText(`${this.engine.clock.getBpm().toFixed(0)} BPM`, w - 72, 20);

    // Transient readout overlay for the active knob
    if (this.readout && now < this.readout.expiresAt) {
      const boxW = 300;
      const boxH = 54;
      const bx = (w - boxW) / 2;
      const by = 22;

      g.fillStyle = pal.readoutBg;
      g.strokeStyle = pal.readoutBorder;
      g.lineWidth = 1;
      g.fillRect(bx, by, boxW, boxH);
      g.strokeRect(bx, by, boxW, boxH);

      g.fillStyle = pal.readoutSub;
      g.font = "10px Consolas, monospace";
      g.fillText(
        `${this.readout.module} // ${this.readout.label}`,
        bx + 12,
        by + 18,
      );

      g.fillStyle = pal.readoutVal;
      g.font = "bold 20px Consolas, monospace";
      g.fillText(this.readout.valueText, bx + 12, by + 42);
    }

    this.drawSteps(g, w, h, pal);
  }

  private drawSteps(
    g: CanvasRenderingContext2D,
    w: number,
    h: number,
    pal: ScopePalette,
  ): void {
    const running = this.engine.clock.isRunning();
    const activeStep = this.engine.clock.getVisualStep();
    const activePhraseBar = running ? this.engine.clock.getVisualBar() % 4 : -1;

    const padX = 12;
    const y = h - 22;

    const barW = 24;
    const barGap = 4;
    const barLabels = ["A1", "A2", "A3", "B4"];

    g.font = "bold 9px Consolas, monospace";
    for (let b = 0; b < 4; b++) {
      const bx = padX + b * (barW + barGap);
      const isCurrent = b === activePhraseBar;
      const isTurnaround = b === 3;

      if (isCurrent) {
        g.fillStyle = isTurnaround ? pal.barTurnActive : pal.barActive;
      } else {
        g.fillStyle = isTurnaround ? pal.barTurnBg : pal.barBg;
      }
      g.fillRect(bx, y - 2, barW, 14);

      g.fillStyle = isCurrent ? pal.barTextActive : pal.barText;
      g.fillText(barLabels[b], bx + 6, y + 8);
    }

    const stepsStartX = padX + 4 * (barW + barGap) + 10;
    const gap = 4;
    const stepW = (w - stepsStartX - padX - gap * 15) / 16;

    for (let i = 0; i < 16; i++) {
      const x = stepsStartX + i * (stepW + gap);
      const isQuarter = i % 4 === 0;
      const isActive = i === activeStep;

      if (isActive) {
        g.fillStyle =
          activePhraseBar === 3 && i >= 12
            ? pal.stepTurnActive
            : pal.stepActive;
      } else if (isQuarter) {
        g.fillStyle = pal.stepQuarter;
      } else {
        g.fillStyle = pal.stepBg;
      }

      g.fillRect(x, y, stepW, 10);
    }
  }

  private findZeroCrossing(buf: Float32Array<ArrayBuffer>): number {
    const limit = buf.length - 800;
    for (let i = 1; i < limit; i++) {
      if (buf[i - 1] <= 0 && buf[i] > 0) {
        return i;
      }
    }
    return 0;
  }
}
