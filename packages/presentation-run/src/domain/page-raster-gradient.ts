/**
 * In-page SVG gradient sampler for the rendered-layout contrast check: the color and opacity an SVG gradient paints
 * at one screen point, so a mark that is opaque at one end and transparent at the other is judged where the glyph is.
 *
 * `installSvgGradientSampler` runs inside the raster page (Playwright serializes its source), so it stays
 * self-contained: no imports and no module-level references. It installs `window.__dshSvgGradientPaint`.
 */

export type GradientPaint = { r: number; g: number; b: number; a: number };

/** The color a gradient paints at screen point (x, y) on `element`. Opacity is the stops' alone (no fill-opacity). */
export type SvgGradientSampler = (gradient: Element, element: Element, x: number, y: number) => GradientPaint;

export function installSvgGradientSampler(): void {
  type Stop = GradientPaint & { offset: number };
  type Point = { x: number; y: number };
  type Axes = { w: number; h: number };
  const clamp01 = (value: number): number => Math.max(0, Math.min(1, value));
  const parseColor = (value: string): GradientPaint | undefined => {
    const match = value.match(/rgba?\(\s*([\d.]+)[, ]+\s*([\d.]+)[, ]+\s*([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)/i);
    if (!match) return undefined;
    const a = match[4] === undefined ? 1 : Number(match[4]);
    return { r: Number(match[1]), g: Number(match[2]), b: Number(match[3]), a };
  };
  /** The gradient and the gradients its href chain points to, nearest first. */
  const chainOf = (gradient: Element): Element[] => {
    const chain: Element[] = [];
    let current: Element | null = gradient;
    while (current && chain.length < 8 && !chain.includes(current)) {
      chain.push(current);
      const href: string = current.getAttribute("href") ?? current.getAttribute("xlink:href") ?? "";
      current = href.startsWith("#") ? document.getElementById(href.slice(1)) : null;
    }
    return chain;
  };
  /** An attribute the gradient sets or inherits through its href chain. */
  const attr = (chain: readonly Element[], name: string): string | undefined => {
    for (const element of chain) {
      const value = element.getAttribute(name)?.trim();
      if (value) return value;
    }
    return undefined;
  };
  const isStop = (child: Element) => child.tagName.toLowerCase() === "stop";
  /** Stops of the nearest gradient in the chain that has any, with offsets clamped and never decreasing. */
  const stopsOf = (chain: readonly Element[]): Stop[] => {
    const owner = chain.find((element) => Array.from(element.children).some(isStop));
    let previous = 0;
    return Array.from(owner?.children ?? [])
      .filter(isStop)
      .flatMap((stop) => {
        const raw = stop.getAttribute("offset")?.trim() ?? "0";
        const parsed = Number.parseFloat(raw) / (raw.endsWith("%") ? 100 : 1);
        previous = Math.max(previous, clamp01(Number.isFinite(parsed) ? parsed : 0));
        const style = getComputedStyle(stop);
        const color = parseColor(style.stopColor);
        if (!color) return [];
        return [{ ...color, a: clamp01(color.a * clamp01(Number.parseFloat(style.stopOpacity))), offset: previous }];
      });
  };
  /** When the point cannot be placed: the mean color at the most opaque stop's opacity, so no cover is missed. */
  const conservative = (stops: readonly Stop[]): GradientPaint => {
    const mean = (key: "r" | "g" | "b") => stops.reduce((sum, stop) => sum + stop[key], 0) / stops.length;
    return { r: mean("r"), g: mean("g"), b: mean("b"), a: Math.max(...stops.map((stop) => stop.a)) };
  };
  const colorAt = (stops: readonly Stop[], t: number): GradientPaint => {
    const index = stops.findIndex((stop) => stop.offset >= t);
    if (index < 0) return stops[stops.length - 1]!;
    const hi = stops[index]!;
    const lo = stops[index - 1];
    if (!lo || hi.offset <= lo.offset) return hi;
    const f = (t - lo.offset) / (hi.offset - lo.offset);
    const mix = (key: "r" | "g" | "b" | "a") => lo[key] + (hi[key] - lo[key]) * f;
    return { r: mix("r"), g: mix("g"), b: mix("b"), a: mix("a") };
  };
  const spread = (t: number, method: string | undefined): number => {
    if (method === "reflect") {
      const folded = Math.abs(t) % 2;
      return folded > 1 ? 2 - folded : folded;
    }
    if (method === "repeat") return t - Math.floor(t);
    return clamp01(t);
  };
  /** A gradient length in gradient units; a percentage is of `axis` (1 under objectBoundingBox). */
  const lengthOf = (raw: string, axis: number): number => {
    const value = Number.parseFloat(raw);
    return raw.endsWith("%") ? (value / 100) * axis : value;
  };
  /** The user-space viewport of `element`, for userSpaceOnUse percentages. */
  const viewportOf = (element: SVGGraphicsElement): Axes => {
    const svg = element.ownerSVGElement;
    const box = svg?.viewBox.baseVal;
    if (box && box.width > 0 && box.height > 0) return { w: box.width, h: box.height };
    return { w: svg?.width.baseVal.value ?? 0, h: svg?.height.baseVal.value ?? 0 };
  };
  /** Screen point (x, y) in the gradient's own coordinates: user space, bounding box, then inverse gradientTransform. */
  const gradientPoint = (
    chain: readonly Element[],
    element: SVGGraphicsElement,
    x: number,
    y: number,
    bbox: boolean,
  ) => {
    const screen = element.getScreenCTM();
    if (!screen) return undefined;
    let point = new DOMPoint(x, y).matrixTransform(screen.inverse());
    if (bbox) {
      const box = element.getBBox();
      if (!(box.width > 0 && box.height > 0)) return undefined;
      point = new DOMPoint((point.x - box.x) / box.width, (point.y - box.y) / box.height);
    }
    const owner = chain.find((gradient) => gradient.hasAttribute("gradientTransform"));
    const transform = owner instanceof SVGGradientElement ? owner.gradientTransform.baseVal.consolidate() : null;
    if (transform) point = point.matrixTransform(DOMMatrix.fromMatrix(transform.matrix).inverse());
    return Number.isFinite(point.x) && Number.isFinite(point.y) ? point : undefined;
  };
  /** Gradient parameter of a point; null paints the last stop (a degenerate vector), NaN cannot be placed. */
  const linearT = (chain: readonly Element[], point: Point, axes: Axes): number | null => {
    const x1 = lengthOf(attr(chain, "x1") ?? "0%", axes.w);
    const y1 = lengthOf(attr(chain, "y1") ?? "0%", axes.h);
    const dx = lengthOf(attr(chain, "x2") ?? "100%", axes.w) - x1;
    const dy = lengthOf(attr(chain, "y2") ?? "0%", axes.h) - y1;
    const length = dx * dx + dy * dy;
    if (length === 0) return null;
    return ((point.x - x1) * dx + (point.y - y1) * dy) / length;
  };
  /** The t whose circle (center f + t(c - f), radius t r) passes through the point. */
  const radialT = (chain: readonly Element[], point: Point, axes: Axes): number | null => {
    const cxRaw = attr(chain, "cx") ?? "50%";
    const cyRaw = attr(chain, "cy") ?? "50%";
    const r = lengthOf(attr(chain, "r") ?? "50%", Math.sqrt((axes.w * axes.w + axes.h * axes.h) / 2));
    if (r === 0) return null;
    const fx = lengthOf(attr(chain, "fx") ?? cxRaw, axes.w);
    const fy = lengthOf(attr(chain, "fy") ?? cyRaw, axes.h);
    const [cdx, cdy] = [lengthOf(cxRaw, axes.w) - fx, lengthOf(cyRaw, axes.h) - fy];
    const [dx, dy] = [point.x - fx, point.y - fy];
    const a = cdx * cdx + cdy * cdy - r * r;
    const b = dx * cdx + dy * cdy;
    const c = dx * dx + dy * dy;
    if (Math.abs(a) < 1e-12) return b > 0 ? c / (2 * b) : Number.NaN;
    const root = Math.sqrt(b * b - a * c);
    return Math.max((b + root) / a, (b - root) / a);
  };
  const sampler: SvgGradientSampler = (gradient, element, x, y) => {
    const chain = chainOf(gradient);
    const stops = stopsOf(chain);
    // A gradient without stops paints nothing.
    if (stops.length === 0) return { r: 0, g: 0, b: 0, a: 0 };
    const bbox = attr(chain, "gradientUnits") !== "userSpaceOnUse";
    const point = element instanceof SVGGraphicsElement ? gradientPoint(chain, element, x, y, bbox) : undefined;
    if (!point || !(element instanceof SVGGraphicsElement)) return conservative(stops);
    const axes = bbox ? { w: 1, h: 1 } : viewportOf(element);
    const radial = gradient.tagName.toLowerCase() === "radialgradient";
    const t = radial ? radialT(chain, point, axes) : linearT(chain, point, axes);
    if (t !== null && !Number.isFinite(t)) return conservative(stops);
    const { r, g, b, a } =
      t === null ? stops[stops.length - 1]! : colorAt(stops, spread(t, attr(chain, "spreadMethod")));
    return { r, g, b, a };
  };
  (window as unknown as { __dshSvgGradientPaint?: SvgGradientSampler }).__dshSvgGradientPaint = sampler;
}
