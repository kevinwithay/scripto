import { describe, expect, it } from 'vitest';
import { parseAiClassification } from './aiFormat';

describe('AI classification parsing', () => {
  it('parses strict JSON blocks', () => {
    const parsed = parseAiClassification(
      '{"blocks":[{"type":"scene_heading","text":"INT. FERRY CABIN - NIGHT"},{"type":"action","text":"rain drums on the roof"}],"pendingCue":false}',
      { pendingCue: false },
    );
    expect(parsed).toEqual({
      blocks: [
        { type: 'scene_heading', text: 'INT. FERRY CABIN - NIGHT' },
        { type: 'action', text: 'Rain drums on the roof.' },
      ],
      pendingCue: false,
    });
  });

  it('reads JSON wrapped in markdown fences or chatty text', () => {
    const content = 'Here is the result:\n```json\n{"blocks":[{"type":"character","text":"mara"},{"type":"parenthetical","text":"softly"},{"type":"dialogue","text":"\\"You came.\\""}],"pendingCue":false}\n```';
    const parsed = parseAiClassification(content, { pendingCue: false });
    expect(parsed?.blocks).toEqual([
      { type: 'character', text: 'MARA' },
      { type: 'parenthetical', text: '(softly)' },
      { type: 'dialogue', text: 'You came.' },
    ]);
  });

  it('normalises transitions, shots and cue suffixes', () => {
    const parsed = parseAiClassification(
      JSON.stringify({
        blocks: [
          { type: 'transition', text: 'cut to' },
          { type: 'shot', text: 'close on her face' },
          { type: 'character', text: 'Mara (CONT\'D)' },
          { type: 'parenthetical', text: 'barely audible' },
        ],
      }),
      { pendingCue: false },
    );
    expect(parsed?.blocks).toEqual([
      { type: 'transition', text: 'CUT TO:' },
      { type: 'shot', text: 'CLOSE ON HER FACE.' },
      { type: 'character', text: 'MARA' },
      { type: 'parenthetical', text: '(barely audible)' },
    ]);
    // A cue followed only by a parenthetical stays open.
    expect(parsed?.pendingCue).toBe(true);
  });

  it('falls back to the context for pendingCue and drops invalid entries', () => {
    const parsed = parseAiClassification(
      JSON.stringify({
        blocks: [
          { type: 'bogus', text: 'nope' },
          { type: 'dialogue', text: '  ' },
          { type: 'dialogue', text: 'You came.' },
        ],
      }),
      { pendingCue: true },
    );
    expect(parsed?.blocks).toEqual([{ type: 'dialogue', text: 'You came.' }]);
    expect(parsed?.pendingCue).toBe(false);
  });

  it('returns null for answers that cannot be trusted', () => {
    expect(parseAiClassification('not json at all', { pendingCue: false })).toBeNull();
    expect(parseAiClassification('{"blocks":[]}', { pendingCue: false })).toBeNull();
    expect(parseAiClassification('{"pendingCue":false}', { pendingCue: false })).toBeNull();
    expect(parseAiClassification('{"blocks":[{"type":"unknown","text":"x"}]}', { pendingCue: false })).toBeNull();
  });
});
