/**
 * Stock stand-in models (vector silhouettes) the writer can drop into any
 * layered shot as movable, recolourable layers. They are drawn on transparent
 * backgrounds and stored as tiny SVG data URLs.
 */

export interface StandInModel {
  id: string;
  name: string;
  kind: 'person' | 'object';
  /** width / height of the SVG viewBox. */
  aspect: number;
  /** Default placement as percentages of the 16:9 frame. */
  x: number;
  y: number;
  width: number;
}

export interface StandInColor {
  id: string;
  name: string;
  value: string;
}

export const STAND_IN_COLORS: StandInColor[] = [
  { id: 'terracotta', name: 'Terracotta', value: '#d8572a' },
  { id: 'moss', name: 'Moss', value: '#3f6b58' },
  { id: 'ocean', name: 'Ocean', value: '#3d5a80' },
  { id: 'gold', name: 'Gold', value: '#b1842c' },
  { id: 'plum', name: 'Plum', value: '#7a567a' },
  { id: 'rose', name: 'Rose', value: '#a3485a' },
  { id: 'olive', name: 'Olive', value: '#5c6b3f' },
  { id: 'charcoal', name: 'Charcoal', value: '#3a3632' },
  { id: 'sky', name: 'Sky', value: '#6a93b0' },
  { id: 'sand', name: 'Sand', value: '#c19a6b' },
];

type ColourSet = { c: string; d: string; dd: string; l: string };

function hexToRgb(hex: string): [number, number, number] {
  const clean = /^#[0-9a-fA-F]{6}$/.test(hex) ? hex.slice(1) : '3a3632';
  return [parseInt(clean.slice(0, 2), 16), parseInt(clean.slice(2, 4), 16), parseInt(clean.slice(4, 6), 16)];
}

function toHex(n: number): string {
  return Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
}

function mix(hex: string, target: number, amount: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `#${toHex(r + (target - r) * amount)}${toHex(g + (target - g) * amount)}${toHex(b + (target - b) * amount)}`;
}

function colours(color: string): ColourSet {
  return {
    c: color,
    d: mix(color, 0, 0.24),
    dd: mix(color, 0, 0.45),
    l: mix(color, 255, 0.18),
  };
}

function svg(viewBox: string, body: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" fill="none">${body}</svg>`;
}

const MODEL_SVGS: Record<string, (p: ColourSet) => string> = {
  'person-standing': (p) =>
    svg(
      '0 0 160 340',
      `<circle cx="80" cy="40" r="23" fill="${p.c}"/>
       <rect x="69" y="58" width="22" height="18" rx="7" fill="${p.d}"/>
       <rect x="45" y="72" width="70" height="116" rx="26" fill="${p.c}"/>
       <path d="M80 72h35v116H80z" fill="${p.d}" opacity=".45"/>
       <rect x="27" y="86" width="19" height="104" rx="9.5" fill="${p.c}" transform="rotate(6 36.5 96)"/>
       <rect x="114" y="86" width="19" height="104" rx="9.5" fill="${p.d}" transform="rotate(-6 123.5 96)"/>
       <rect x="55" y="180" width="24" height="146" rx="11" fill="${p.c}"/>
       <rect x="82" y="180" width="24" height="146" rx="11" fill="${p.d}"/>
       <ellipse cx="65" cy="326" rx="20" ry="10" fill="${p.dd}"/>
       <ellipse cx="96" cy="326" rx="20" ry="10" fill="${p.dd}"/>`,
    ),
  'person-walking': (p) =>
    svg(
      '0 0 210 340',
      `<circle cx="122" cy="40" r="23" fill="${p.c}"/>
       <rect x="108" y="56" width="22" height="18" rx="7" fill="${p.d}" transform="rotate(10 119 65)"/>
       <path d="M112 78 L100 170" stroke="${p.c}" stroke-width="56" stroke-linecap="round"/>
       <path d="M110 80 L96 166" stroke="${p.d}" stroke-width="24" stroke-linecap="round" opacity=".4"/>
       <path d="M110 92 L84 150 L68 196" stroke="${p.d}" stroke-width="19" stroke-linecap="round" stroke-linejoin="round"/>
       <path d="M116 92 L146 132 L168 118" stroke="${p.c}" stroke-width="19" stroke-linecap="round" stroke-linejoin="round"/>
       <path d="M102 176 L150 236 L144 316" stroke="${p.c}" stroke-width="25" stroke-linecap="round" stroke-linejoin="round"/>
       <path d="M96 176 L66 246 L28 312" stroke="${p.d}" stroke-width="25" stroke-linecap="round" stroke-linejoin="round"/>
       <ellipse cx="155" cy="322" rx="21" ry="9" fill="${p.dd}" transform="rotate(4 155 322)"/>
       <ellipse cx="22" cy="318" rx="21" ry="9" fill="${p.dd}" transform="rotate(-34 22 318)"/>`,
    ),
  'person-seated': (p) =>
    svg(
      '0 0 210 250',
      `<rect x="26" y="96" width="20" height="122" rx="8" fill="${p.dd}"/>
       <rect x="26" y="148" width="128" height="17" rx="8" fill="${p.dd}"/>
       <rect x="138" y="164" width="16" height="66" rx="7" fill="${p.dd}"/>
       <rect x="40" y="164" width="14" height="66" rx="7" fill="${p.dd}"/>
       <circle cx="126" cy="42" r="23" fill="${p.c}"/>
       <rect x="112" y="58" width="22" height="18" rx="7" fill="${p.d}" transform="rotate(10 123 67)"/>
       <path d="M116 82 L98 156" stroke="${p.c}" stroke-width="52" stroke-linecap="round"/>
       <path d="M110 96 L154 142" stroke="${p.d}" stroke-width="19" stroke-linecap="round" stroke-linejoin="round"/>
       <path d="M102 156 L166 160" stroke="${p.c}" stroke-width="30" stroke-linecap="round"/>
       <path d="M156 164 L150 226" stroke="${p.d}" stroke-width="25" stroke-linecap="round"/>
       <ellipse cx="162" cy="230" rx="21" ry="9" fill="${p.dd}"/>`,
    ),
  child: (p) =>
    svg(
      '0 0 140 240',
      `<circle cx="42" cy="40" r="12" fill="${p.d}"/>
       <circle cx="98" cy="40" r="12" fill="${p.d}"/>
       <circle cx="70" cy="42" r="25" fill="${p.c}"/>
       <rect x="60" y="64" width="20" height="14" rx="6" fill="${p.d}"/>
       <rect x="36" y="74" width="68" height="80" rx="24" fill="${p.c}"/>
       <path d="M70 74h34v80H70z" fill="${p.d}" opacity=".4"/>
       <rect x="19" y="84" width="17" height="68" rx="8.5" fill="${p.c}" transform="rotate(9 27.5 92)"/>
       <rect x="104" y="84" width="17" height="68" rx="8.5" fill="${p.d}" transform="rotate(-9 112.5 92)"/>
       <rect x="46" y="150" width="22" height="76" rx="10" fill="${p.c}"/>
       <rect x="73" y="150" width="22" height="76" rx="10" fill="${p.d}"/>
       <ellipse cx="56" cy="228" rx="18" ry="9" fill="${p.dd}"/>
       <ellipse cx="85" cy="228" rx="18" ry="9" fill="${p.dd}"/>`,
    ),
  chair: (p) =>
    svg(
      '0 0 180 240',
      `<rect x="38" y="14" width="104" height="132" rx="20" fill="${p.c}"/>
       <rect x="56" y="32" width="68" height="92" rx="12" fill="${p.d}" opacity=".55"/>
       <rect x="24" y="138" width="132" height="26" rx="11" fill="${p.c}"/>
       <rect x="24" y="152" width="132" height="12" rx="6" fill="${p.d}"/>
       <rect x="34" y="164" width="18" height="68" rx="8" fill="${p.d}"/>
       <rect x="128" y="164" width="18" height="68" rx="8" fill="${p.d}"/>
       <rect x="56" y="164" width="13" height="62" rx="6" fill="${p.dd}" opacity=".55"/>`,
    ),
  table: (p) =>
    svg(
      '0 0 300 170',
      `<rect x="8" y="34" width="284" height="22" rx="9" fill="${p.c}"/>
       <rect x="8" y="48" width="284" height="8" rx="4" fill="${p.d}"/>
       <rect x="30" y="56" width="20" height="104" rx="8" fill="${p.d}"/>
       <rect x="250" y="56" width="20" height="104" rx="8" fill="${p.d}"/>
       <rect x="50" y="98" width="200" height="10" rx="5" fill="${p.dd}" opacity=".5"/>`,
    ),
  car: (p) =>
    svg(
      '0 0 360 140',
      `<path d="M18 94 Q20 68 58 63 L104 60 L140 25 Q150 16 174 16 L232 16 Q253 16 266 30 L292 60 L328 66 Q346 70 346 94 L346 104 Q346 112 337 112 L23 112 Q14 112 14 102 Z" fill="${p.c}"/>
       <path d="M148 60 L172 28 Q178 24 190 24 L228 24 Q240 24 248 34 L268 60 Z" fill="${p.d}" opacity=".75"/>
       <path d="M206 26v34h62l-20-27q-8-7-20-7z" fill="${p.dd}" opacity=".55"/>
       <rect x="185" y="76" width="30" height="6" rx="3" fill="${p.d}"/>
       <circle cx="88" cy="110" r="21" fill="#1d1a17"/>
       <circle cx="88" cy="110" r="9" fill="${p.d}"/>
       <circle cx="272" cy="110" r="21" fill="#1d1a17"/>
       <circle cx="272" cy="110" r="9" fill="${p.d}"/>`,
    ),
  door: (p) =>
    svg(
      '0 0 140 260',
      `<rect x="12" y="8" width="116" height="244" rx="8" fill="${p.d}"/>
       <rect x="26" y="20" width="88" height="224" rx="5" fill="${p.c}"/>
       <rect x="42" y="38" width="56" height="76" rx="5" fill="${p.d}" opacity=".55"/>
       <rect x="42" y="130" width="56" height="94" rx="5" fill="${p.d}" opacity=".55"/>
       <circle cx="102" cy="132" r="5.5" fill="${p.dd}"/>`,
    ),
  tree: (p) =>
    svg(
      '0 0 240 300',
      `<rect x="107" y="168" width="26" height="124" rx="10" fill="${p.dd}"/>
       <circle cx="120" cy="102" r="72" fill="${p.c}"/>
       <circle cx="70" cy="136" r="49" fill="${p.c}"/>
       <circle cx="172" cy="138" r="52" fill="${p.d}"/>
       <circle cx="118" cy="150" r="54" fill="${p.c}"/>
       <path d="M120 88a50 50 0 0 1 46 45 55 55 0 0 0-46-45z" fill="${p.l}" opacity=".6"/>`,
    ),
  crate: (p) =>
    svg(
      '0 0 160 160',
      `<rect x="10" y="14" width="140" height="136" rx="10" fill="${p.c}"/>
       <rect x="24" y="28" width="112" height="108" rx="5" stroke="${p.d}" stroke-width="6"/>
       <path d="M26 31l108 102M134 31L26 133" stroke="${p.d}" stroke-width="7" stroke-linecap="round"/>`,
    ),
};

export const STAND_IN_MODELS: StandInModel[] = [
  { id: 'person-standing', name: 'Person standing', kind: 'person', aspect: 160 / 340, x: 40, y: 15, width: 20 },
  { id: 'person-walking', name: 'Person walking', kind: 'person', aspect: 210 / 340, x: 38, y: 15, width: 24 },
  { id: 'person-seated', name: 'Person seated', kind: 'person', aspect: 210 / 250, x: 38, y: 40, width: 25 },
  { id: 'child', name: 'Child', kind: 'person', aspect: 140 / 240, x: 43, y: 46, width: 14 },
  { id: 'chair', name: 'Chair', kind: 'object', aspect: 180 / 240, x: 41, y: 48, width: 18 },
  { id: 'table', name: 'Table', kind: 'object', aspect: 300 / 170, x: 33, y: 55, width: 34 },
  { id: 'car', name: 'Car', kind: 'object', aspect: 360 / 140, x: 30, y: 57, width: 40 },
  { id: 'door', name: 'Door', kind: 'object', aspect: 140 / 260, x: 41, y: 21, width: 18 },
  { id: 'tree', name: 'Tree', kind: 'object', aspect: 240 / 300, x: 37, y: 26, width: 26 },
  { id: 'crate', name: 'Crate', kind: 'object', aspect: 160 / 160, x: 42, y: 60, width: 15 },
];

export function findStandInModel(id: string | undefined): StandInModel | undefined {
  return id ? STAND_IN_MODELS.find((model) => model.id === id) : undefined;
}

export function standInSvg(modelId: string, color: string): string | null {
  const draw = MODEL_SVGS[modelId];
  if (!draw) return null;
  return draw(colours(color));
}

/** SVG data URL ready for an <img> tag or a layer's `image` field. */
export function standInDataUrl(modelId: string, color: string): string {
  const svgText = standInSvg(modelId, color) ?? standInSvg('person-standing', color) ?? '';
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgText)}`;
}
