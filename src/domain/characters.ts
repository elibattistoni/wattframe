const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/**
 * The characters of a text as a reader sees them. An emoji or an accented letter can take
 * several units in a JavaScript string; cutting or counting by unit can leave half of one.
 */
export function characters(text: string): string[] {
  return Array.from(segmenter.segment(text), (part) => part.segment);
}
