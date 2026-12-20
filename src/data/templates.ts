export interface TemplateDef {
  id: string;
  name: string;
  blurb: string;
  length: string;
  targetPages: number;
  accent: string;
  credit: string;
}

export const ACCENTS = [
  { name: 'Ember', value: '#d8572a' },
  { name: 'Moss', value: '#3f6b58' },
  { name: 'Ocean', value: '#3d5a80' },
  { name: 'Plum', value: '#7a567a' },
  { name: 'Ochre', value: '#b1842c' },
  { name: 'Rosewood', value: '#a3485a' },
];

export const TEMPLATES: TemplateDef[] = [
  {
    id: 'feature',
    name: 'Feature film',
    blurb: 'A full-length story for the big screen.',
    length: '90–120 pages',
    targetPages: 100,
    accent: '#d8572a',
    credit: 'Written by',
  },
  {
    id: 'short',
    name: 'Short film',
    blurb: 'One idea, told cleanly and fast.',
    length: '5–30 pages',
    targetPages: 15,
    accent: '#3f6b58',
    credit: 'Written by',
  },
  {
    id: 'tv',
    name: 'TV pilot',
    blurb: 'A first episode that opens a bigger world.',
    length: '25–65 pages',
    targetPages: 45,
    accent: '#3d5a80',
    credit: 'Written by',
  },
  {
    id: 'stage',
    name: 'Stage play',
    blurb: 'A story built for the room and the voice.',
    length: '60–100 pages',
    targetPages: 80,
    accent: '#b1842c',
    credit: 'A play by',
  },
  {
    id: 'blank',
    name: 'Blank script',
    blurb: 'No assumptions. Start with an empty page.',
    length: 'Any length',
    targetPages: 30,
    accent: '#7a567a',
    credit: 'Written by',
  },
];

export function getTemplate(id: string): TemplateDef {
  return TEMPLATES.find((t) => t.id === id) ?? TEMPLATES[0];
}
