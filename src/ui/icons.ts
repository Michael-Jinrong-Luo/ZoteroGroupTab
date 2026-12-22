const SVG_NS = "http://www.w3.org/2000/svg";

/**
 * Small stroke icon set (16px grid, currentColor). Kept as raw path data so
 * every UI module can render crisp SVG icons without external assets.
 */
export const ICON_PATHS: Record<string, string> = {
  plus: "M8 3.25v9.5M3.25 8h9.5",
  minus: "M3.25 8h9.5",
  x: "M4 4l8 8M12 4l-8 8",
  check: "M3.5 8.5l3 3 6-7",
  undo: "M3.5 6.5h6a3 3 0 010 6H6M3.5 6.5L6 4M3.5 6.5L6 9",
  search: "M7 12A5 5 0 107 2a5 5 0 000 10zm3.6-.6L13.5 14",
  "chevron-right": "M6 3.5L10.5 8 6 12.5",
  "chevron-down": "M3.5 6L8 10.5 12.5 6",
  "chevron-left": "M10 3.5L5.5 8l4.5 4.5",
  edit: "M3 13l.6-2.7L10.8 3.1a1 1 0 011.4 0l.7.7a1 1 0 010 1.4L5.7 12.4 3 13zM9.8 4.2l2 2",
  trash: "M3.5 4.5h9M6.5 4.5V3h3v1.5M4.8 4.5l.6 8h5.2l.6-8M6.8 7v3.2M9.2 7v3.2",
  lock: "M5 7V5.4a3 3 0 016 0V7M3.8 7h8.4v6H3.8V7z",
  unlock: "M5 7V5.4a3 3 0 015.7-1.2M3.8 7h8.4v6H3.8V7z",
  target: "M8 13.5a5.5 5.5 0 100-11 5.5 5.5 0 000 11zM8 10a2 2 0 100-4 2 2 0 000 4zM8 1.5v1.8M8 12.7v1.8M1.5 8h1.8M12.7 8h1.8",
  "panel-right": "M2.5 3.2h11v9.6h-11V3.2zM9.5 3.2v9.6",
  settings:
    "M8 10.2a2.2 2.2 0 100-4.4 2.2 2.2 0 000 4.4zM12.6 9.4l1.1.8-1 1.7-1.3-.5a4.8 4.8 0 01-1.1.6l-.2 1.4H8.3l-.2-1.4a4.8 4.8 0 01-1.1-.6l-1.3.5-1-1.7 1.1-.8a4.6 4.6 0 010-1.3l-1.1-.8 1-1.7 1.3.5a4.8 4.8 0 011.1-.6l.2-1.4h2.2l.2 1.4a4.8 4.8 0 011.1.6l1.3-.5 1 1.7-1.1.8a4.6 4.6 0 010 1.3z",
  layers: "M8 2.2l5.5 2.9L8 8 2.5 5.1 8 2.2zM2.5 8L8 10.9 13.5 8M2.5 10.9L8 13.8l5.5-2.9",
  book: "M3 3.2h3.6c.8 0 1.4.6 1.4 1.4v8.2c0-.7-.6-1.3-1.4-1.3H3V3.2zM13 3.2H9.4C8.6 3.2 8 3.8 8 4.6v8.2c0-.7.6-1.3 1.4-1.3H13V3.2z",
  grid: "M2.8 2.8h4.2v4.2H2.8V2.8zM9 2.8h4.2v4.2H9V2.8zM2.8 9h4.2v4.2H2.8V9zM9 9h4.2v4.2H9V9z",
  command: "M6 2.8a1.7 1.7 0 11-1.7 1.7H6V2.8zM10 2.8a1.7 1.7 0 101.7 1.7H10V2.8zM6 13.2a1.7 1.7 0 10-1.7-1.7H6v1.7zM10 13.2a1.7 1.7 0 111.7-1.7H10v1.7zM6 4.5h4v7H6v-7z",
  "file-text": "M4 2.2h5l3 3v8.6H4V2.2zM9 2.2v3h3M5.8 8h4.4M5.8 10.2h4.4",
  note: "M4 2.5h8v11l-2.2-1.6-1.8 1.6-1.8-1.6L4 13.5v-11zM6 5.6h4M6 7.9h3",
  library: "M2.8 3h2.6v10H2.8V3zM6.9 3h2.2v10H6.9V3zM11 3.3l1.9-.5 1.7 9.7-1.9.4L11 3.3z",
  history: "M3 8a5 5 0 105-5H5.2M3 8H1.8M3 8l1.6-1.6M3.3 3.4L5.2 3M8 5.4V8l1.9 1.2",
  archive: "M2.5 3.5h11v3h-11v-3zM3.6 6.5h8.8v6H3.6v-6zM6 9h4",
  sync: "M13 6.5A5.2 5.2 0 003.4 5.4M3 9.5a5.2 5.2 0 009.6 1.1M3.4 3.2v2.6h2.6M12.6 12.8v-2.6H10",
  sliders: "M2.5 4.5h6M11 4.5h2.5M2.5 11.5H5M9.5 11.5h4M8.5 4.5a1.5 1.5 0 103 0 1.5 1.5 0 00-3 0zM6.5 11.5a1.5 1.5 0 103 0 1.5 1.5 0 00-3 0z",
  wand: "M3 13l7.5-7.5M9.5 4.5l2 2M11.8 2.2v2.2M10.7 3.3h2.2M13 6.6v1.8M12.1 7.5h1.8M5.2 2.6v1.6M4.4 3.4h1.6",
  copy: "M5.2 5.2h7.6v7.6H5.2V5.2zM3.2 10.6V3.2h7.4",
  stack: "M8 2.2l5.5 2.6L8 7.4 2.5 4.8 8 2.2zM2.5 7.6L8 10.2l5.5-2.6M2.5 10.4L8 13l5.5-2.6",
  activity: "M1.8 8h2.7l1.4-4 2.4 8 1.6-4h3.3",
  eye: "M1.8 8S4.2 4.2 8 4.2 14.2 8 14.2 8 11.8 11.8 8 11.8 1.8 8 1.8 8zM8 9.8a1.8 1.8 0 100-3.6 1.8 1.8 0 000 3.6z",
  "eye-off": "M2.2 2.2l11.6 11.6M6.2 4.5A6 6 0 018 4.2c3.8 0 6.2 3.8 6.2 3.8a10.6 10.6 0 01-2.3 2.6M9.7 11.5c-.5.2-1.1.3-1.7.3-3.8 0-6.2-3.8-6.2-3.8a10.7 10.7 0 012.5-2.8",
  folder: "M2.2 4h4.2l1.4 1.5h6v7H2.2V4z",
  tag: "M2.6 2.6h5.1l5.7 5.7-5.1 5.1-5.7-5.7V2.6zM5 5.4h.01",
  external: "M6.2 3.2H3.2v9.6h9.6V9.8M9 3.2h3.8V7M12.8 3.2L7.4 8.6",
  more: "M3.2 8h.01M8 8h.01M12.8 8h.01",
  "arrow-right": "M3 8h9.5M9 4.5L12.5 8 9 11.5",
  dot: "M8 10.5a2.5 2.5 0 100-5 2.5 2.5 0 000 5z",
};

export type IconName = keyof typeof ICON_PATHS;

export function createIcon(doc: Document, name: string, size = 16): SVGSVGElement {
  const svg = doc.createElementNS(SVG_NS, "svg") as SVGSVGElement;
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.5");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  svg.classList.add("gt-icon", `gt-icon-${name}`);
  const path = doc.createElementNS(SVG_NS, "path") as SVGPathElement;
  path.setAttribute("d", ICON_PATHS[name] ?? ICON_PATHS.dot ?? "");
  svg.appendChild(path);
  return svg;
}
