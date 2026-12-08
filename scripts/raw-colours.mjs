// Finds raw colour values in a source file. Used by scripts/check-tokens.mjs.
//
// It reads text with patterns, not with a CSS or TypeScript parser. What it finds:
//   - hex colours (#abc, #abcd, #aabbcc, #aabbccdd) and colour functions, in every file
//   - named colours (red, white, ...) in CSS declaration values
//   - named colours in colour attributes and style properties of .tsx files
// Comments are ignored.

const NAMED = new Set(
  `aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet
  brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan
  darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta
  darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue
  darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey
  dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray
  green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush
  lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen
  lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey
  lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue
  mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise
  mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive
  olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred
  papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue
  saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray
  slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white
  whitesmoke yellow yellowgreen`.split(/\s+/),
);

const HEX = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![0-9a-zA-Z_-])/g;
const FUNCTION = /(?<![\w-])(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color-mix|color|device-cmyk)\(/g;
const CSS_DECLARATION = /(?<![\w-])([a-zA-Z-]+)\s*:\s*([^;{}]+)(?=[;}])/g;
const CSS_WORD = /(?<![\w-])[a-zA-Z]+(?![\w-])/g;
const JSX_COLOUR =
  /(?<![\w-])(?:fill|stroke|color|background|backgroundColor|borderColor|outlineColor|stopColor|floodColor)\s*[=:]\s*\{?\s*["'`]([a-zA-Z]+)["'`]/g;

/** Replaces comments with spaces, keeping every line break, so positions stay the same. */
function blankComments(text, isCss) {
  const blank = (match) => match.replace(/[^\n]/g, " ");
  const withoutBlocks = text.replace(/\/\*[\s\S]*?\*\//g, blank);
  if (isCss) return withoutBlocks;
  // Line comments, but not the "//" of an address such as https://example.org.
  return withoutBlocks.replace(/(?<![:"'`\w])\/\/[^\n]*/g, blank);
}

/**
 * @param {string} fileName used to tell CSS from TypeScript
 * @param {string} text the file's content
 * @returns {{ line: number, value: string }[]} the raw colour values, in file order
 */
export function findRawColours(fileName, text) {
  const isCss = fileName.endsWith(".css");
  const source = blankComments(text, isCss);
  const found = [];
  const add = (index, value) => found.push({ index, value });

  for (const match of source.matchAll(HEX)) add(match.index, match[0]);
  for (const match of source.matchAll(FUNCTION)) add(match.index, match[0]);

  if (isCss) {
    for (const declaration of source.matchAll(CSS_DECLARATION)) {
      // Only the value is checked: a property's name may contain a colour word.
      const value = declaration[2];
      const valueStart = declaration.index + declaration[0].length - value.length;
      for (const word of value.matchAll(CSS_WORD)) {
        if (NAMED.has(word[0].toLowerCase())) add(valueStart + word.index, word[0]);
      }
    }
  } else if (fileName.endsWith(".tsx")) {
    for (const match of source.matchAll(JSX_COLOUR)) {
      const name = match[1];
      if (NAMED.has(name.toLowerCase())) add(match.index, name);
    }
  }

  return found
    .sort((a, b) => a.index - b.index)
    .map(({ index, value }) => ({
      line: source.slice(0, index).split("\n").length,
      value,
    }));
}
