export type ElementType =
  | 'scene_heading'
  | 'action'
  | 'character'
  | 'dialogue'
  | 'parenthetical'
  | 'transition'
  | 'shot'
  | 'general';

export interface Block {
  id: string;
  type: ElementType;
  text: string;
}

export interface SceneMeta {
  synopsis: string;
}

export interface TitlePageData {
  author: string;
  credit: string;
  basedOn: string;
  draftDate: string;
  contact: string;
}

/**
 * One movable element of a layered concept visual. The background layer sits
 * locked under the stage; foreground layers (people, objects) can be dragged,
 * resized, reordered, hidden or removed.
 */
export interface ShotLayer {
  id: string;
  kind: 'background' | 'person' | 'object';
  name: string;
  /** Data URL: JPEG for the background, transparent WebP/PNG for cutouts. */
  image: string;
  /** Left edge as a percentage of the frame width. */
  x: number;
  /** Top edge as a percentage of the frame height. */
  y: number;
  /** Width as a percentage of the frame width. */
  width: number;
  /** Initial placement, restored by Reset layout. */
  homeX: number;
  homeY: number;
  homeWidth: number;
  hidden?: boolean;
  /** Stock stand-in model id when this layer came from the model library. */
  model?: string;
  /** Tint colour for stand-in models. */
  color?: string;
}

/** One planned camera setup in the shot list. */
export interface Shot {
  id: string;
  /** Block id of the scene heading this shot belongs to, or null when unassigned. */
  sceneId: string | null;
  shotType: string;
  angle: string;
  movement: string;
  lens: string;
  equipment: string;
  cast: string;
  description: string;
  notes: string;
  /** Editable text-to-image prompt for the concept visual. */
  prompt: string;
  /** Compact data URL of a flat generated concept visual (empty when layered or none). */
  visual: string;
  /** Layered concept visual: background plate plus movable cutout layers. */
  layers: ShotLayer[];
  visualModel: string;
  done: boolean;
}

export interface Project {
  id: string;
  title: string;
  template: string;
  accent: string;
  logline: string;
  titlePage: TitlePageData;
  includeTitlePage: boolean;
  blocks: Block[];
  sceneMeta: Record<string, SceneMeta>;
  shots: Shot[];
  production: ProductionData;
  createdAt: string;
  updatedAt: string;
  schemaVersion: 1;
}

export type SaveStatus = 'saved' | 'saving' | 'error';
export type ProjectTab = 'write' | 'outline' | 'breakdown' | 'shots' | 'produce';
export type Theme = 'light' | 'dark';

/* ------------------------------------------------------------------ */
/* Producer sheet, stripboard and call sheet                           */
/* ------------------------------------------------------------------ */

export type ProducerCategory =
  | 'cast'
  | 'locations'
  | 'props'
  | 'wardrobe'
  | 'makeup'
  | 'vehicles'
  | 'animals'
  | 'extras'
  | 'stunts'
  | 'vfx'
  | 'sound';

export const PRODUCER_CATEGORIES: { id: ProducerCategory; label: string; short: string }[] = [
  { id: 'cast', label: 'Cast', short: 'Cast' },
  { id: 'locations', label: 'Locations', short: 'Locations' },
  { id: 'props', label: 'Props', short: 'Props' },
  { id: 'wardrobe', label: 'Wardrobe', short: 'Wardrobe' },
  { id: 'makeup', label: 'Makeup & hair', short: 'Makeup' },
  { id: 'vehicles', label: 'Vehicles', short: 'Vehicles' },
  { id: 'animals', label: 'Animals', short: 'Animals' },
  { id: 'extras', label: 'Extras & atmosphere', short: 'Extras' },
  { id: 'stunts', label: 'Stunts & safety', short: 'Stunts' },
  { id: 'vfx', label: 'VFX', short: 'VFX' },
  { id: 'sound', label: 'Sound & playback', short: 'Sound' },
];

export interface ProductionItem {
  id: string;
  category: ProducerCategory;
  name: string;
  notes: string;
  /** Scene heading block ids where the item is needed. */
  sceneIds: string[];
  /** Ticked when the item is sorted / ready. */
  done: boolean;
}

export interface ShootingDay {
  id: string;
  label: string;
  /** ISO date (YYYY-MM-DD) or empty. */
  date: string;
  /** 24-hour call time (HH:MM). */
  callTime: string;
  sceneIds: string[];
  notes: string;
}

export interface CallSheetInfo {
  productionCompany: string;
  director: string;
  producer: string;
  firstAD: string;
  locationContact: string;
  hospital: string;
  weatherNotes: string;
  generalNotes: string;
}

export interface ProductionData {
  items: ProductionItem[];
  days: ShootingDay[];
  callSheet: CallSheetInfo;
}

export const DEFAULT_CALL_SHEET: CallSheetInfo = {
  productionCompany: '',
  director: '',
  producer: '',
  firstAD: '',
  locationContact: '',
  hospital: '',
  weatherNotes: '',
  generalNotes: '',
};

export function createEmptyProduction(): ProductionData {
  return { items: [], days: [], callSheet: { ...DEFAULT_CALL_SHEET } };
}

export const ELEMENT_TYPES: ElementType[] = [
  'scene_heading',
  'action',
  'character',
  'dialogue',
  'parenthetical',
  'transition',
  'shot',
  'general',
];

export const ELEMENT_META: Record<
  ElementType,
  { label: string; short: string; placeholder: string; color: string }
> = {
  scene_heading: {
    label: 'Scene heading',
    short: 'Scene',
    placeholder: 'INT. LOCATION - DAY',
    color: '#e95932',
  },
  action: {
    label: 'Action',
    short: 'Action',
    placeholder: 'Describe what we see…',
    color: '#847a6d',
  },
  character: {
    label: 'Character',
    short: 'Character',
    placeholder: 'CHARACTER',
    color: '#3f6b58',
  },
  dialogue: {
    label: 'Dialogue',
    short: 'Dialogue',
    placeholder: 'What do they say?',
    color: '#2f3540',
  },
  parenthetical: {
    label: 'Parenthetical',
    short: 'Paren.',
    placeholder: '(beat)',
    color: '#b1842c',
  },
  transition: {
    label: 'Transition',
    short: 'Transition',
    placeholder: 'CUT TO:',
    color: '#4e6788',
  },
  shot: {
    label: 'Shot',
    short: 'Shot',
    placeholder: 'CLOSE ON — HER FACE',
    color: '#7a567a',
  },
  general: {
    label: 'General text',
    short: 'General',
    placeholder: 'General text…',
    color: '#847a6d',
  },
};

/* ------------------------------------------------------------------ */
/* Voice, AI and app settings                                          */
/* ------------------------------------------------------------------ */

export interface VoiceAiSettings {
  enabled: boolean;
  apiKey: string;
  baseUrl: string;
  model: string;
}

/** Image model used for concept visuals. Reuses the API key above. */
export interface ImageAiSettings {
  baseUrl: string;
  model: string;
  size: string;
}

export interface AppSettings {
  voiceAi: VoiceAiSettings;
  imageAi: ImageAiSettings;
  autoUpdate: boolean;
  sessionId: string;
}

export interface VoiceEngineStatus {
  id: string;
  installed: boolean;
  sizeBytes: number;
  version: string;
}

export interface VoiceStatus {
  modelInstalled: boolean;
  modelDir: string;
  active: boolean;
  supported: boolean;
  modelVersion: string;
  engine: string;
  engines: VoiceEngineStatus[];
}

export const DEFAULT_AI_BASE_URL = 'https://opencode.ai/inference/go/openai/v1';
export const DEFAULT_AI_MODEL = 'deepseek-v4.1-flash';
export const DEFAULT_IMAGE_BASE_URL = 'https://opencode.ai/inference/openai/v1';
export const DEFAULT_IMAGE_MODEL = 'gpt-image-2.5-sunburst';
export const DEFAULT_IMAGE_SIZE = '1536x1024';

export const IMAGE_SIZE_OPTIONS = [
  { value: '1536x1024', label: 'Landscape · 1536 × 1024' },
  { value: '1024x1024', label: 'Square · 1024 × 1024' },
  { value: '1024x1536', label: 'Portrait · 1024 × 1536' },
] as const;

export const DEFAULT_SETTINGS: AppSettings = {
  voiceAi: {
    enabled: true,
    apiKey: '',
    baseUrl: DEFAULT_AI_BASE_URL,
    model: DEFAULT_AI_MODEL,
  },
  imageAi: {
    baseUrl: DEFAULT_IMAGE_BASE_URL,
    model: DEFAULT_IMAGE_MODEL,
    size: DEFAULT_IMAGE_SIZE,
  },
  autoUpdate: true,
  sessionId: '',
};

export type UpdatePhase =
  | 'idle'
  | 'checking'
  | 'available'
  | 'downloading'
  | 'ready'
  | 'up-to-date'
  | 'error';

export interface UpdateState {
  phase: UpdatePhase;
  currentVersion: string;
  version?: string;
  notes?: string;
  percent?: number;
  message?: string;
}
