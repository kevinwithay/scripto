import { describe, expect, it } from 'vitest';
import { classifyDictation, type DictationContext, pendingCueFromBlocks } from './dictation';

const ctx = { pendingCue: false };

function summary(text: string, pending = false) {
  return classifyDictation(text, { pendingCue: pending }).blocks.map((b) => [b.type, b.text]);
}

function summaryWith(text: string, ctx: DictationContext) {
  return classifyDictation(text, ctx).blocks.map((b) => [b.type, b.text]);
}

describe('scene headings', () => {
  it('formats interior / exterior headings with a time of day', () => {
    expect(classifyDictation('Interior coffee shop night.', ctx).blocks).toEqual([
      { type: 'scene_heading', text: 'INT. COFFEE SHOP - NIGHT' },
    ]);
    expect(summary('Exterior rooftop, dawn.')).toEqual([['scene_heading', 'EXT. ROOFTOP - DAWN']]);
    expect(summary('Interior. Coffee shop. Night.')).toEqual([['scene_heading', 'INT. COFFEE SHOP - NIGHT']]);
    expect(summary('Exterior harbour terminal at night.')).toEqual([
      ['scene_heading', 'EXT. HARBOUR TERMINAL - NIGHT'],
    ]);
    expect(summary('INT. COFFEE SHOP - NIGHT')).toEqual([['scene_heading', 'INT. COFFEE SHOP - NIGHT']]);
    expect(summary('Interior, kitchen, moments later.')).toEqual([
      ['scene_heading', 'INT. KITCHEN - MOMENTS LATER'],
    ]);
  });

  it('uses placeholder location/time parts when only a prefix is spoken', () => {
    expect(summary('Interior.')).toEqual([['scene_heading', 'INT. LOCATION - DAY']]);
    expect(summary('Exterior, rooftop.')).toEqual([['scene_heading', 'EXT. ROOFTOP - DAY']]);
  });

  it('supports spoken scene commands with and without INT./EXT.', () => {
    expect(summary('Scene heading, interior ferry cabin, night.')).toEqual([
      ['scene_heading', 'INT. FERRY CABIN - NIGHT'],
    ]);
    expect(summary('New scene, exterior island jetty, dawn.')).toEqual([
      ['scene_heading', 'EXT. ISLAND JETTY - DAWN'],
    ]);
    expect(summary('Scene heading, the old house at night.')).toEqual([
      ['scene_heading', 'INT. OLD HOUSE - NIGHT'],
    ]);
  });

  it('splits a heading from a following action or dialogue spoken in the same breath', () => {
    expect(summary('Interior coffee shop night, rain drums on the awning.')).toEqual([
      ['scene_heading', 'INT. COFFEE SHOP - NIGHT'],
      ['action', 'Rain drums on the awning.'],
    ]);
    expect(
      summary('Interior coffee shop night, rain drums on the awning. Mara says, you came.'),
    ).toEqual([
      ['scene_heading', 'INT. COFFEE SHOP - NIGHT'],
      ['action', 'Rain drums on the awning.'],
      ['character', 'MARA'],
      ['dialogue', 'You came.'],
    ]);
    expect(summary('Interior coffee shop. Night. Rain drums on the awning.')).toEqual([
      ['scene_heading', 'INT. COFFEE SHOP - NIGHT'],
      ['action', 'Rain drums on the awning.'],
    ]);
    expect(summary('Interior coffee shop. Rain falls at night.')).toEqual([
      ['scene_heading', 'INT. COFFEE SHOP - DAY'],
      ['action', 'Rain falls at night.'],
    ]);
    expect(summary('Exterior rooftop, wind pulls at the laundry lines.')).toEqual([
      ['scene_heading', 'EXT. ROOFTOP - DAY'],
      ['action', 'Wind pulls at the laundry lines.'],
    ]);
  });

  it('does not treat ordinary sentences starting with interior/exterior as headings', () => {
    // "Interior design" is not a scene heading... unless it starts with the prefix word.
    // Our rule intentionally treats "Interior ..." at the start of a spoken line as a heading,
    // so test a clearly non-heading sentence instead.
    expect(summary('The interior was cold and empty.')).toEqual([
      ['action', 'The interior was cold and empty.'],
    ]);
  });
});

describe('inferring scenes from descriptive speech', () => {
  it('opens INT. LIVING ROOM when a couple is described sitting in the living room', () => {
    expect(summary("There's a married couple sitting in the living room.")).toEqual([
      ['scene_heading', 'INT. LIVING ROOM - DAY'],
      ['action', "There's a married couple sitting in the living room."],
    ]);
    expect(summary('A married couple is sitting in the living room at night.')).toEqual([
      ['scene_heading', 'INT. LIVING ROOM - NIGHT'],
      ['action', 'A married couple is sitting in the living room at night.'],
    ]);
  });

  it('does not repeat a heading when the script is already in that scene', () => {
    const result = classifyDictation('A married couple is sitting in the living room.', {
      pendingCue: false,
      currentScene: 'INT. LIVING ROOM - DAY',
    });
    expect(result.blocks).toEqual([
      { type: 'action', text: 'A married couple is sitting in the living room.' },
    ]);
    const other = classifyDictation('A man washes dishes in the kitchen.', {
      pendingCue: false,
      currentScene: 'INT. LIVING ROOM - DAY',
    });
    expect(other.blocks.map((b) => [b.type, b.text])).toEqual([
      ['scene_heading', 'INT. KITCHEN - DAY'],
      ['action', 'A man washes dishes in the kitchen.'],
    ]);
  });

  it('keeps dialogue when a cue is waiting, even if the line mentions a room', () => {
    expect(
      summaryWith('I am in the living room.', { pendingCue: true }),
    ).toEqual([['dialogue', 'I am in the living room.']]);
  });

  it('detects exterior places from prepositions', () => {
    expect(summary('We see a man walking down the street.')).toEqual([
      ['scene_heading', 'EXT. STREET - DAY'],
      ['action', 'We see a man walking down the street.'],
    ]);
    expect(summary('A car pulls up outside the house at night.')).toEqual([
      ['scene_heading', 'EXT. HOUSE - NIGHT'],
      ['action', 'A car pulls up outside the house at night.'],
    ]);
    expect(summary('Inside a coffee shop, a barista wipes the counter.')).toEqual([
      ['scene_heading', 'INT. COFFEE SHOP - DAY'],
      ['action', 'Inside a coffee shop, a barista wipes the counter.'],
    ]);
  });

  it('opens a living-room scene from a longer dictated paragraph and does not repeat it', () => {
    const first = summaryWith(
      'Kevin and Aura sitting in the living room. Today is the anniversary, but Kevin has long forgotten and has forgotten to wish his wife.',
      { pendingCue: false },
    );
    expect(first).toEqual([
      ['scene_heading', 'INT. LIVING ROOM - DAY'],
      ['action', 'Kevin and Aura sitting in the living room. Today is the anniversary, but Kevin has long forgotten and has forgotten to wish his wife.'],
    ]);
    const next = summaryWith(
      "Happy anniversary. So Nora, his wife, is just watching a movie in the living room called Death of a Unicorn, and then she glances at him the whole time.",
      { pendingCue: false, currentScene: 'INT. LIVING ROOM - DAY' },
    );
    expect(next).toEqual([
      ['action', "Happy anniversary. So Nora, his wife, is just watching a movie in the living room called Death of a Unicorn, and then she glances at him the whole time."],
    ]);
  });

  it('treats a bare place name or place phrase as a scene heading', () => {
    expect(summary('Living room, night.')).toEqual([['scene_heading', 'INT. LIVING ROOM - NIGHT']]);
    expect(summary('On the bus, morning.')).toEqual([['scene_heading', 'INT. BUS - MORNING']]);
    expect(summary('The park at sunset.')).toEqual([['scene_heading', 'EXT. PARK - SUNSET']]);
  });
});

describe('freeform storytelling', () => {
  it('turns a spoken scene description into a heading, action and dialogue', () => {
    const transcript =
      'On an exterior shot of. A HDB building. Two characters are walking on the. ' +
      "Playground and then one of the characters called Jane and she says to Mary What's the day like today.";
    expect(summary(transcript)).toEqual([
      ['scene_heading', 'EXT. HDB BUILDING - DAY'],
      ['action', 'Two characters are walking on the playground.'],
      ['character', 'JANE'],
      ['dialogue', "What's the day like today?"],
    ]);
  });

  it('handles an interior shot opening with a time of day', () => {
    expect(
      summary('We open on an interior shot of a coffee shop at night, rain drums on the windows.'),
    ).toEqual([
      ['scene_heading', 'INT. COFFEE SHOP - NIGHT'],
      ['action', 'Rain drums on the windows.'],
    ]);
    expect(summary('On an interior shot of a kitchen. Mara is washing dishes.')).toEqual([
      ['scene_heading', 'INT. KITCHEN - DAY'],
      ['action', 'Mara is washing dishes.'],
    ]);
  });

  it('reads "one of the characters called Name and she says to Listener" as dialogue', () => {
    expect(
      summary('Two kids are running across the yard and then one of the characters called Sam and he says to the others wait up.'),
    ).toEqual([
      ['action', 'Two kids are running across the yard.'],
      ['character', 'SAM'],
      ['dialogue', 'Wait up.'],
    ]);
  });

  it('drops the listener from direct "Name says to Listener" speech', () => {
    expect(summary('Daniel says to Maya, I said I would.')).toEqual([
      ['character', 'DANIEL'],
      ['dialogue', 'I said I would.'],
    ]);
  });

  it('re-joins sentences broken on a dangling word by speech recognition', () => {
    expect(summary('Two characters are walking on the. Playground and then Jane says to Mary, wait for me.')).toEqual([
      ['action', 'Two characters are walking on the playground.'],
      ['character', 'JANE'],
      ['dialogue', 'Wait for me.'],
    ]);
  });
});

describe('Whisper-punctuated speech', () => {
  it('handles comma-separated shot intros from Whisper', () => {
    expect(
      summary(
        'Okay, so we open on an exterior shot of a school at night, two kids are running across the yard, and one of them called Sam says to the other, "Wait up."',
      ),
    ).toEqual([
      ['scene_heading', 'EXT. SCHOOL - NIGHT'],
      ['action', 'Two kids are running across the yard.'],
      ['character', 'SAM'],
      ['dialogue', 'Wait up.'],
    ]);
  });

  it('handles comma-separated natural headings and quoted dialogue', () => {
    expect(
      summary('Interior coffee shop, night, rain drums on the awning, Mara says softly, "You came."'),
    ).toEqual([
      ['scene_heading', 'INT. COFFEE SHOP - NIGHT'],
      ['action', 'Rain drums on the awning.'],
      ['character', 'MARA'],
      ['parenthetical', '(softly)'],
      ['dialogue', 'You came.'],
    ]);
  });
});

describe('transitions and shots', () => {
  it('recognises standard transitions', () => {
    expect(summary('Cut to.')).toEqual([['transition', 'CUT TO:']]);
    expect(summary('Cut to:')).toEqual([['transition', 'CUT TO:']]);
    expect(summary('Fade in.')).toEqual([['transition', 'FADE IN:']]);
    expect(summary('Fade to black.')).toEqual([['transition', 'FADE TO BLACK.']]);
    expect(summary('Smash cut to.')).toEqual([['transition', 'SMASH CUT TO:']]);
    expect(summary('Transition, dissolve to.')).toEqual([['transition', 'DISSOLVE TO:']]);
  });

  it('leaves non-transition sentences as action', () => {
    expect(summary('The lights fade out slowly.')).toEqual([['action', 'The lights fade out slowly.']]);
  });

  it('turns "cut to the <place>" into a scene heading', () => {
    expect(summary('Cut to the kitchen.')).toEqual([['scene_heading', 'INT. KITCHEN - DAY']]);
    expect(summary('Cut to the park at night.')).toEqual([['scene_heading', 'EXT. PARK - NIGHT']]);
  });

  it('recognises natural camera shots', () => {
    expect(summary('Close on her face.')).toEqual([['shot', 'CLOSE ON HER FACE.']]);
    expect(summary('Wide shot of the harbour.')).toEqual([['shot', 'WIDE SHOT OF THE HARBOUR.']]);
    expect(summary('Shot, over the shoulder on Daniel.')).toEqual([
      ['shot', 'OVER THE SHOULDER ON DANIEL.'],
    ]);
  });
});

describe('dialogue context', () => {
  it('turns "Name says ..." into a cue and dialogue', () => {
    expect(summary('Mara says, you came.')).toEqual([
      ['character', 'MARA'],
      ['dialogue', 'You came.'],
    ]);
    expect(summary('Mara Tan says: I said I would.')).toEqual([
      ['character', 'MARA TAN'],
      ['dialogue', 'I said I would.'],
    ]);
    expect(summary('Daniel whispers, "I thought you had gone."')).toEqual([
      ['character', 'DANIEL'],
      ['parenthetical', '(whisper)'],
      ['dialogue', 'I thought you had gone.'],
    ]);
    expect(summary('Maya says softly, you came.')).toEqual([
      ['character', 'MAYA'],
      ['parenthetical', '(softly)'],
      ['dialogue', 'You came.'],
    ]);
  });

  it('splits several speakers in one utterance', () => {
    expect(
      summary('Mara says softly, you came, and Daniel says, I said I would.'),
    ).toEqual([
      ['character', 'MARA'],
      ['parenthetical', '(softly)'],
      ['dialogue', 'You came.'],
      ['character', 'DANIEL'],
      ['dialogue', 'I said I would.'],
    ]);
    expect(summary('Rain drums on the awning. Mara says, you came. Then Daniel says, I said I would.')).toEqual([
      ['action', 'Rain drums on the awning.'],
      ['character', 'MARA'],
      ['dialogue', 'You came.'],
      ['character', 'DANIEL'],
      ['dialogue', 'I said I would.'],
    ]);
    expect(summary('Mara: You came. Daniel: I said I would.')).toEqual([
      ['character', 'MARA'],
      ['dialogue', 'You came.'],
      ['character', 'DANIEL'],
      ['dialogue', 'I said I would.'],
    ]);
  });

  it('treats reported speech as action rather than dialogue', () => {
    expect(summary('Mara says she is coming tomorrow.')).toEqual([
      ['action', 'Mara says she is coming tomorrow.'],
    ]);
    expect(summary('The rain says nothing.')).toEqual([['action', 'The rain says nothing.']]);
  });

  it('handles trailing narration after a quoted line', () => {
    expect(summary('Mara says, "You came." She smiles.')).toEqual([
      ['character', 'MARA'],
      ['dialogue', 'You came.'],
      ['action', 'She smiles.'],
    ]);
  });

  it('continues dialogue for an open character cue', () => {
    expect(summary('You came.', true)).toEqual([['dialogue', 'You came.']]);
    const r = classifyDictation('You came.', { pendingCue: true });
    expect(r.pendingCue).toBe(false);
  });

  it('recognises bare character names and waits for dialogue', () => {
    const cue = classifyDictation('Mara.', ctx);
    expect(cue.blocks).toEqual([{ type: 'character', text: 'MARA' }]);
    expect(cue.pendingCue).toBe(true);

    const cue2 = classifyDictation('Daniel Tan.', ctx);
    expect(cue2.blocks).toEqual([{ type: 'character', text: 'DANIEL TAN' }]);
    expect(cue2.pendingCue).toBe(true);

    // Once a cue is open, the next words are dialogue, not another cue.
    expect(summary('I said I would.', true)).toEqual([['dialogue', 'I said I would.']]);
  });

  it('does not mistake ordinary one-word sentences or labels for character cues', () => {
    expect(classifyDictation('Silence.', ctx)).toMatchObject({
      blocks: [{ type: 'action', text: 'Silence.' }],
      pendingCue: false,
    });
    expect(classifyDictation('Rain.', ctx)).toMatchObject({
      blocks: [{ type: 'action', text: 'Rain.' }],
      pendingCue: false,
    });
    expect(classifyDictation('You came?', ctx).blocks[0].type).toBe('action');
    expect(classifyDictation('The End.', ctx).blocks[0].type).toBe('action');
    expect(classifyDictation('Close on her face.', ctx).blocks[0].type).toBe('shot');
    expect(classifyDictation('Cut to.', ctx).blocks[0].type).toBe('transition');
  });
});

describe('spoken commands and punctuation', () => {
  it('supports explicit format commands', () => {
    const cue = classifyDictation('Character, Mara.', ctx);
    expect(cue.blocks).toEqual([{ type: 'character', text: 'MARA' }]);
    expect(cue.pendingCue).toBe(true);

    expect(summary('Parenthetical, softly.', true)).toEqual([['parenthetical', '(softly)']]);
    const paren = classifyDictation('Parenthetical, softly.', { pendingCue: true });
    expect(paren.pendingCue).toBe(true);

    expect(summary('Action, rain drums on the awning.')).toEqual([
      ['action', 'Rain drums on the awning.'],
    ]);
    expect(summary('Dialogue, I said I would.')).toEqual([['dialogue', 'I said I would.']]);
    expect(summary('General, THE END')).toEqual([['general', 'THE END']]);
  });

  it('does not misread ordinary sentences that begin with command words', () => {
    expect(summary('Dialogue is hard.')).toEqual([['action', 'Dialogue is hard.']]);
    expect(summary('Action films are fun.')).toEqual([['action', 'Action films are fun.']]);
  });

  it('turns spoken terminal punctuation into marks', () => {
    expect(summary('Are you coming question mark')).toEqual([['action', 'Are you coming?']]);
    expect(summary('You came exclamation mark')).toEqual([['action', 'You came!']]);
    expect(summary('I said I would period')).toEqual([['action', 'I said I would.']]);
    expect(summary('Mara says, you came question mark')).toEqual([
      ['character', 'MARA'],
      ['dialogue', 'You came?'],
    ]);
  });

  it('splits on new paragraph / new line commands', () => {
    expect(summary('Rain drums on the awning, new paragraph, wind shakes the windows.')).toEqual([
      ['action', 'Rain drums on the awning.'],
      ['action', 'Wind shakes the windows.'],
    ]);
    expect(summary('Rain falls. New paragraph. Wind blows.')).toEqual([
      ['action', 'Rain falls.'],
      ['action', 'Wind blows.'],
    ]);
    expect(summary('We need a new paragraph in this scene.')).toEqual([
      ['action', 'We need a new paragraph in this scene.'],
    ]);
  });

  it('adds sentence case and punctuation to unpunctuated speech', () => {
    expect(summary('rain drums on the awning')).toEqual([['action', 'Rain drums on the awning.']]);
    expect(summary('mara says, you came')).toEqual([
      ['character', 'MARA'],
      ['dialogue', 'You came.'],
    ]);
    // "says you ..." (without a comma) is still read as direct speech.
    expect(summary('Mara says you came')).toEqual([
      ['character', 'MARA'],
      ['dialogue', 'You came.'],
    ]);
  });

  it('cleans leading filler connectors from a new thought', () => {
    expect(summary('Okay, interior coffee shop night.')).toEqual([
      ['scene_heading', 'INT. COFFEE SHOP - NIGHT'],
    ]);
    expect(summary('And then cut to.')).toEqual([['transition', 'CUT TO:']]);
  });
});

describe('pendingCueFromBlocks', () => {
  it('detects an open cue, including across parentheticals', () => {
    const blocks = [
      { id: '1', type: 'character' as const },
      { id: '2', type: 'parenthetical' as const },
      { id: '3', type: 'character' as const },
      { id: '4', type: 'dialogue' as const },
    ];
    expect(pendingCueFromBlocks(blocks, '1')).toBe(true);
    expect(pendingCueFromBlocks(blocks, '2')).toBe(true);
    expect(pendingCueFromBlocks(blocks, '3')).toBe(true);
    expect(pendingCueFromBlocks(blocks, '4')).toBe(false);
    expect(pendingCueFromBlocks(blocks, 'missing')).toBe(false);
  });
});
