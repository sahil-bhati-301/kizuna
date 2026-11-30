/** Five-kanji fixture shared by the authoring tests (W03-6 golden test). */
import type { DraftEntry } from './drafts.ts';
import type { PacketInputs } from './packets.ts';

export const INPUTS: PacketInputs = {
  kanji: [
    { literal: '木', freqRank: 300, isJoyo: true, meanings: ['tree', 'wood'] },
    { literal: '日', freqRank: 1, isJoyo: true, meanings: ['day', 'sun', 'Japan'] },
    { literal: '森', freqRank: 900, isJoyo: true, meanings: ['forest'] },
    { literal: '林', freqRank: 700, isJoyo: true, meanings: ['copse', 'grove'] },
    { literal: '𠀋', freqRank: null, isJoyo: false, meanings: ['not joyo'] },
    { literal: '本', freqRank: 20, isJoyo: true, meanings: ['book', 'origin', 'true'] },
  ],
  components: new Map([
    ['木', ['木']],
    ['日', ['日']],
    ['森', ['木']],
    ['林', ['木']],
    ['本', ['木', '一']],
  ]),
  keywords: new Map([['木', 'tree']]),
  words: [
    { entSeq: 1, headword: '日本', reading: 'にほん', gloss: 'Japan', isCommon: true, freqRank: 1 },
    {
      entSeq: 2,
      headword: '日曜日',
      reading: 'にちようび',
      gloss: 'Sunday',
      isCommon: true,
      freqRank: 5,
    },
    { entSeq: 3, headword: '木', reading: 'き', gloss: 'tree; wood', isCommon: true, freqRank: 3 },
    { entSeq: 4, headword: '本', reading: 'ほん', gloss: 'book', isCommon: true, freqRank: 2 },
    {
      entSeq: 5,
      headword: '日本語',
      reading: 'にほんご',
      gloss: 'Japanese',
      isCommon: true,
      freqRank: 4,
    },
    {
      entSeq: 6,
      headword: '森林',
      reading: 'しんりん',
      gloss: 'forest',
      isCommon: true,
      freqRank: 9,
    },
    { entSeq: 7, headword: '日記', reading: 'にっき', gloss: 'diary', isCommon: true, freqRank: 6 },
    {
      entSeq: 8,
      headword: '休日',
      reading: 'きゅうじつ',
      gloss: 'holiday',
      isCommon: true,
      freqRank: 7,
    },
    {
      entSeq: 9,
      headword: '日々',
      reading: 'ひび',
      gloss: 'every day',
      isCommon: false,
      freqRank: null,
    },
  ],
};

export const prov = {
  drafted_by: 'claude-code',
  model: 'claude-sonnet-5-5',
  packet: '001',
  prompt_version: '1',
  date: '2026-11-30',
  status: 'draft',
};

export const DRAFTS: DraftEntry[] = [
  { kanji: '日', keyword: 'sun', reason: 'KANJIDIC2 meaning is the best fit', ...prov },
  { kanji: '木', keyword: 'tree', reason: 'plain', ...prov },
  { kanji: '森', keyword: 'deep forest', ...prov },
  { kanji: '林', keyword: 'tree', ...prov },
  { kanji: '本', keyword: 'book origin of', ...prov },
];
