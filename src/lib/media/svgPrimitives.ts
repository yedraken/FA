// An SVG as an <img> source, drawn straight away or when it is first needed.

export function svgToDataUrl(svg: string): string {
  if (typeof Buffer !== "undefined") {
    return `data:image/svg+xml;base64,${Buffer.from(svg, "utf8").toString("base64")}`;
  }
  const bytes = new TextEncoder().encode(svg);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return `data:image/svg+xml;base64,${btoa(bin)}`;
}

export interface Drawn {
  dataUrl: string;
  width: number;
  height: number;
}

/** A listed figure whose picture is only drawn when something first asks for it, then kept. */
export function drawnOnDemand<T extends object>(item: T, draw: () => Drawn): T & Drawn {
  const keys = ["dataUrl", "width", "height"] as const;
  const settle = (): Drawn => {
    const drawn = draw();
    for (const k of keys) Object.defineProperty(item, k, { value: drawn[k], enumerable: true, configurable: true, writable: true });
    return drawn;
  };
  for (const k of keys) Object.defineProperty(item, k, { get: () => settle()[k], enumerable: true, configurable: true });
  return item as T & Drawn;
}
