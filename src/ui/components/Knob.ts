import type { ParamDescriptor } from "../../core/types";

export interface KnobOptions {
  descriptor: ParamDescriptor;
  initialValue: number;
  onChange: (value: number, formatted: string) => void;
}

export class Knob {
  private static uid = 0;

  readonly element: HTMLDivElement;

  private readonly descriptor: ParamDescriptor;
  private readonly onChange: (value: number, formatted: string) => void;
  private readonly valueEl: HTMLDivElement;
  private readonly pointerEl: SVGLineElement;
  private readonly arcEl: SVGPathElement;

  private norm = 0;
  private dragging = false;
  private lastX = 0;

  constructor(options: KnobOptions) {
    this.descriptor = options.descriptor;
    this.onChange = options.onChange;

    this.element = document.createElement("div");
    this.element.className = "knob";
    this.element.title =
      "Drag left/right • Shift: fine adjust • Double-click: reset";

    const svgNS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("viewBox", "0 0 64 64");
    svg.setAttribute("class", "knob-dial");

    const gradId = `steel-cap-${++Knob.uid}`;
    const defs = document.createElementNS(svgNS, "defs");
    const grad = document.createElementNS(svgNS, "radialGradient");
    grad.setAttribute("id", gradId);
    grad.setAttribute("cx", "36%");
    grad.setAttribute("cy", "28%");
    grad.setAttribute("r", "72%");

    const stop1 = document.createElementNS(svgNS, "stop");
    stop1.setAttribute("offset", "0%");
    stop1.setAttribute("class", "knob-stop-1");

    const stop2 = document.createElementNS(svgNS, "stop");
    stop2.setAttribute("offset", "62%");
    stop2.setAttribute("class", "knob-stop-2");

    const stop3 = document.createElementNS(svgNS, "stop");
    stop3.setAttribute("offset", "100%");
    stop3.setAttribute("class", "knob-stop-3");

    grad.append(stop1, stop2, stop3);
    defs.append(grad);

    // 11 instrument tick marks around the dial
    const ticksGroup = document.createElementNS(svgNS, "g");
    const tickCount = 11;
    for (let i = 0; i < tickCount; i++) {
      const deg = -135 + (i * 270) / (tickCount - 1);
      const rad = ((deg - 90) * Math.PI) / 180;
      const isCenter = i === 5;
      const isEnd = i === 0 || i === tickCount - 1;
      const rInner = isCenter || isEnd ? 27.6 : 28.4;
      const rOuter = 31.0;

      const tick = document.createElementNS(svgNS, "line");
      tick.setAttribute("x1", (32 + rInner * Math.cos(rad)).toFixed(2));
      tick.setAttribute("y1", (32 + rInner * Math.sin(rad)).toFixed(2));
      tick.setAttribute("x2", (32 + rOuter * Math.cos(rad)).toFixed(2));
      tick.setAttribute("y2", (32 + rOuter * Math.sin(rad)).toFixed(2));
      tick.setAttribute(
        "class",
        isCenter && this.descriptor.bipolar
          ? "knob-tick-center"
          : isEnd || isCenter
            ? "knob-tick-major"
            : "knob-tick",
      );
      ticksGroup.append(tick);
    }

    const track = document.createElementNS(svgNS, "path");
    track.setAttribute("d", this.describeArc(32, 32, 23.5, -135, 135));
    track.setAttribute("class", "knob-track");

    this.arcEl = document.createElementNS(svgNS, "path");
    this.arcEl.setAttribute("class", "knob-arc");

    const shadow = document.createElementNS(svgNS, "circle");
    shadow.setAttribute("cx", "32");
    shadow.setAttribute("cy", "33");
    shadow.setAttribute("r", "18.5");
    shadow.setAttribute("class", "knob-shadow");

    const cap = document.createElementNS(svgNS, "circle");
    cap.setAttribute("cx", "32");
    cap.setAttribute("cy", "32");
    cap.setAttribute("r", "18");
    cap.setAttribute("fill", `url(#${gradId})`);
    cap.setAttribute("class", "knob-cap");

    const innerRing = document.createElementNS(svgNS, "circle");
    innerRing.setAttribute("cx", "32");
    innerRing.setAttribute("cy", "32");
    innerRing.setAttribute("r", "14.5");
    innerRing.setAttribute("class", "knob-inner-ring");

    this.pointerEl = document.createElementNS(svgNS, "line");
    this.pointerEl.setAttribute("x1", "32");
    this.pointerEl.setAttribute("y1", "30");
    this.pointerEl.setAttribute("x2", "32");
    this.pointerEl.setAttribute("y2", "15.5");
    this.pointerEl.setAttribute("class", "knob-pointer");

    svg.append(
      defs,
      ticksGroup,
      track,
      this.arcEl,
      shadow,
      cap,
      innerRing,
      this.pointerEl,
    );

    const labelEl = document.createElement("div");
    labelEl.className = "knob-label";
    labelEl.textContent = this.descriptor.label;

    this.valueEl = document.createElement("div");
    this.valueEl.className = "knob-value";

    this.element.append(svg, labelEl, this.valueEl);

    this.setValue(options.initialValue, false);
    this.bindEvents();
  }

  setValue(value: number, emit = true): void {
    this.norm = this.valueToNorm(value);
    const actual = this.normToValue(this.norm);
    const text = this.formatValue(actual);
    this.render(text);
    if (emit) {
      this.onChange(actual, text);
    }
  }

  private bindEvents(): void {
    this.element.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      this.dragging = true;
      this.lastX = e.clientX;
      this.element.setPointerCapture(e.pointerId);
    });

    this.element.addEventListener("pointermove", (e) => {
      if (!this.dragging) return;
      const dx = e.clientX - this.lastX;
      this.lastX = e.clientX;
      const sensitivity = e.shiftKey ? 720 : 180;
      this.setNorm(this.norm + dx / sensitivity);
    });

    const endDrag = (e: PointerEvent): void => {
      if (!this.dragging) return;
      this.dragging = false;
      if (this.element.hasPointerCapture(e.pointerId)) {
        this.element.releasePointerCapture(e.pointerId);
      }
    };

    this.element.addEventListener("pointerup", endDrag);
    this.element.addEventListener("pointercancel", endDrag);

    this.element.addEventListener("dblclick", () => {
      this.setValue(this.descriptor.defaultValue, true);
    });

    this.element.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        const step = e.shiftKey ? 0.008 : 0.03;
        const dir = e.deltaY < 0 ? 1 : -1;
        this.setNorm(this.norm + dir * step);
      },
      { passive: false },
    );
  }

  private setNorm(next: number): void {
    this.norm = Math.min(1, Math.max(0, next));
    const value = this.normToValue(this.norm);
    const text = this.formatValue(value);
    this.render(text);
    this.onChange(value, text);
  }

  private render(text: string): void {
    const angle = -135 + this.norm * 270;
    this.pointerEl.setAttribute("transform", `rotate(${angle} 32 32)`);

    if (this.descriptor.bipolar) {
      if (Math.abs(angle) < 1.5) {
        this.arcEl.setAttribute("d", "");
      } else if (angle < 0) {
        this.arcEl.setAttribute("d", this.describeArc(32, 32, 23.5, angle, 0));
      } else {
        this.arcEl.setAttribute("d", this.describeArc(32, 32, 23.5, 0, angle));
      }
    } else {
      this.arcEl.setAttribute(
        "d",
        this.norm > 0.002 ? this.describeArc(32, 32, 23.5, -135, angle) : "",
      );
    }

    this.valueEl.textContent = text;
  }

  private normToValue(n: number): number {
    const { min, max, curve, step } = this.descriptor;
    let raw: number;
    if (curve === "log" && min > 0) {
      raw = min * Math.pow(max / min, n);
    } else if (curve === "exp") {
      raw = min + Math.pow(n, 2) * (max - min);
    } else {
      raw = min + n * (max - min);
    }
    if (curve === "stepped" && step) {
      raw = Math.round(raw / step) * step;
    }
    return Math.min(max, Math.max(min, raw));
  }

  private valueToNorm(v: number): number {
    const { min, max, curve } = this.descriptor;
    const clamped = Math.min(max, Math.max(min, v));
    if (curve === "log" && min > 0) {
      return Math.log(clamped / min) / Math.log(max / min);
    }
    if (curve === "exp") {
      return Math.sqrt((clamped - min) / (max - min));
    }
    return (clamped - min) / (max - min);
  }

  private formatValue(v: number): string {
    if (this.descriptor.format) return this.descriptor.format(v);
    const unit = this.descriptor.unit ? ` ${this.descriptor.unit}` : "";
    return `${v.toFixed(1)}${unit}`;
  }

  private describeArc(
    cx: number,
    cy: number,
    r: number,
    startDeg: number,
    endDeg: number,
  ): string {
    const toRad = (deg: number) => ((deg - 90) * Math.PI) / 180;
    const x1 = cx + r * Math.cos(toRad(startDeg));
    const y1 = cy + r * Math.sin(toRad(startDeg));
    const x2 = cx + r * Math.cos(toRad(endDeg));
    const y2 = cy + r * Math.sin(toRad(endDeg));
    const largeArc = endDeg - startDeg > 180 ? 1 : 0;
    return `M ${x1} ${y1} A ${r} ${r} 0 ${largeArc} 1 ${x2} ${y2}`;
  }
}
