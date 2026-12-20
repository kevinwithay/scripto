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
  createdAt: string;
  updatedAt: string;
  schemaVersion: 1;
}

export type SaveStatus = 'saved' | 'saving' | 'error';
export type ProjectTab = 'write' | 'outline' | 'breakdown';
export type Theme = 'light' | 'dark';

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

export interface AppSettings {
  voiceAi: VoiceAiSettings;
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

export const DEFAULT_SETTINGS: AppSettings = {
  voiceAi: {
    enabled: true,
    apiKey: '',
    baseUrl: DEFAULT_AI_BASE_URL,
    model: DEFAULT_AI_MODEL,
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
