/** Stroke SVGs from the pinned KanjiVG bundle (W03-7 AC 2). Pure: text in, text out. */

const KANJI = /<kanji id="kvg:kanji_([0-9a-f]+)">\n([\s\S]*?)\n<\/kanji>/g;

/** The `<kanji>` bodies of the bundle by character. */
export function kanjivgBodies(xml: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of xml.matchAll(KANJI)) out.set(String.fromCodePoint(parseInt(m[1]!, 16)), m[2]!);
  return out;
}

/** One standalone SVG. KanjiVG's attribution stays in every file (CC BY-SA 3.0). */
export function strokeSvg(body: string, kanjivgVersion: string): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!--',
    `Stroke data from KanjiVG (http://kanjivg.tagaini.net), version ${kanjivgVersion}.`,
    'Copyright (C) 2009-2013 Ulrich Apel. Licence: Creative Commons Attribution-Share Alike 3.0',
    '(https://creativecommons.org/licenses/by-sa/3.0/). This file is a modified extract and stays',
    'under the same licence.',
    '-->',
    '<svg xmlns="http://www.w3.org/2000/svg" xmlns:kvg="http://kanjivg.tagaini.net" width="109" height="109" viewBox="0 0 109 109">',
    body,
    '</svg>',
    '',
  ].join('\n');
}
