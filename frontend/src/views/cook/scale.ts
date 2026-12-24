/** Scaling the amounts in ingredient lines, which are free text from any website. */

const UNICODE: Record<string, number> = {
  '½': 1 / 2, '⅓': 1 / 3, '⅔': 2 / 3, '¼': 1 / 4, '¾': 3 / 4,
  '⅕': 1 / 5, '⅖': 2 / 5, '⅗': 3 / 5, '⅘': 4 / 5, '⅙': 1 / 6, '⅚': 5 / 6,
  '⅛': 1 / 8, '⅜': 3 / 8, '⅝': 5 / 8, '⅞': 7 / 8,
}
const GLYPHS = Object.keys(UNICODE).join('')

/** One amount: 1 1/2, 1-1/2, 1 and 1/2, 1½, 1/2, ½, 1,000, 1.5 or 2. No capture groups. */
export const AMOUNT = [
  String.raw`\d+(?:\s+(?:and\s+|&\s*)?|-)\d+[/⁄]\d+`,
  String.raw`\d+\s*(?:and\s+|&\s*)?[${GLYPHS}]`,
  String.raw`\d+[/⁄]\d+`,
  `[${GLYPHS}]`,
  String.raw`\d{1,3}(?:,\d{3})+(?!\d)`,
  String.raw`\d+(?:[.,]\d+)?`,
].join('|')

/** Between the two ends of a range: 2-3, 2 – 3, 2 to 3, 2 or 3. */
export const RANGE = String.raw`\s*[-–—]\s*|\s+(?:to|or)\s+`

/** The value of text that matched AMOUNT; NaN for a fraction no recipe means ("80/20"). */
export function amountValue(text: string): number {
  const ascii = /(\d+)[/⁄](\d+)$/.exec(text)
  if (ascii) {
    const bottom = Number(ascii[2])
    if (![2, 3, 4, 5, 6, 8, 10, 16].includes(bottom)) return NaN
    return (parseInt(text.slice(0, ascii.index), 10) || 0) + Number(ascii[1]) / bottom
  }
  const glyph = UNICODE[text.at(-1) ?? '']
  if (glyph !== undefined) return (parseInt(text, 10) || 0) + glyph
  if (/^\d{1,3}(?:,\d{3})+$/.test(text)) return Number(text.replaceAll(',', ''))
  return Number(text.replace(',', '.'))
}

/** What a measuring cup or spoon can measure, as [value, unicode, ascii]. */
const PARTS: [number, string, string][] = [
  [0, '', ''],
  [1 / 4, '¼', '1/4'],
  [1 / 3, '⅓', '1/3'],
  [1 / 2, '½', '1/2'],
  [2 / 3, '⅔', '2/3'],
  [3 / 4, '¾', '3/4'],
  [1, '', ''],
]

function decimal(value: number): string {
  if (value < 0.1) return String(Number(value.toPrecision(2)))
  return String(Number(value.toFixed(value >= 100 ? 0 : value >= 10 ? 1 : 2)))
}

/** Grams and millilitres, as kitchen scales and jugs show them. */
function wholeUnits(value: number): string {
  const rounded = value > 100 ? Math.round(value / 5) * 5 : Math.round(value)
  return rounded > 0 ? String(rounded) : decimal(value)
}

/** Cups, spoons and counts. */
function kitchen(value: number, ascii: boolean): string {
  if (value > 10) return String(Math.round(value))
  // The one smaller spoon there is. Rounding it to a quarter would double it.
  if (Math.abs(value - 1 / 8) < 0.005) return ascii ? '1/8' : '⅛'
  const whole = Math.floor(value)
  const off = (part: number) => Math.abs(value - whole - part)
  // The margin makes a tie go to the smaller one, whatever the floating point says.
  const best = PARTS.reduce((a, b) => (off(b[0]) < off(a[0]) - 1e-9 ? b : a))
  const [part, glyph, slashed] = best
  if (whole === 0 && part === 0) return decimal(value) // never "0 tsp"
  if (!glyph) return String(whole + part)
  if (!whole) return ascii ? slashed : glyph
  return ascii ? `${whole} ${slashed}` : `${whole}${glyph}`
}

const LEADING = new RegExp(`^(\\s*)(${AMOUNT})(?:(${RANGE})(${AMOUNT}))?`, 'i')
// "2% milk", "9-inch pie crust": a number, but not how much of it.
const NOT_AMOUNT = /^\s*(?:%|-?\s*(?:inch(?:es)?\b|in\.|["”″]|cm\b|mm\b))/i
const GRAMS_OR_ML = /^\s*(?:gm?s?|grams?|mls?|millilit(?:er|re)s?)\b/i
// Kept to two decimals: a quarter of a kilo is far too coarse a step.
const OTHER_METRIC = /^\s*(?:kgs?|mg|l|cl|dl|kilo(?:gram)?s?|lit(?:er|re)s?)\b/i
// "1-14 oz can" is one can, not one to fourteen ounces.
const PACK_SIZE =
  /^\s*-?\s*(?:oz|ounces?|lbs?|pounds?|g|grams?)\.?\s+(?:cans?|tins?|jars?|packages?|packets?|pkgs?|bags?|box(?:es)?|bottles?|cartons?)\b/i
// The second part of "1 cup plus 2 tablespoons" and "1 lb 2 oz".
const SECOND = new RegExp(
  `^(\\s*(?:[a-z]+\\.?\\s+){1,3}(?:plus|and|\\+|&)\\s+)(${AMOUNT})|` +
    `^(\\s*(?:lbs?|pounds?)\\.?,?\\s+)(${AMOUNT})(?=\\s*(?:oz|ounces?)\\b)`,
  'i',
)

/** The line with its leading amount multiplied. Lines that don't start with one come back
 *  as they are. */
export function scaleLine(line: string, factor: number): string {
  if (factor === 1) return line
  const match = LEADING.exec(line)
  if (!match) return line
  const [, indent, first, separator, last] = match
  let rest = line.slice(match[0].length)
  if (/^0\d/.test(first) || NOT_AMOUNT.test(rest)) return line

  const from = amountValue(first)
  const to = last === undefined ? null : amountValue(last)
  if (!(from > 0) || Number.isNaN(to)) return line

  // `text` is the amount as written: "1 1/2" stays "1 1/2" style, anything else gets "1½".
  const write = (text: string, value: number, after: string) => {
    const scaled = value * factor
    if (GRAMS_OR_ML.test(after)) return wholeUnits(scaled)
    if (OTHER_METRIC.test(after)) return decimal(scaled)
    return kitchen(scaled, /[/⁄]/.test(text))
  }

  if (to !== null && (to <= from || PACK_SIZE.test(rest))) {
    return `${indent}${write(first, from, '')}${separator}${last}${rest}`
  }

  const second = SECOND.exec(rest)
  if (second) {
    const [joiner, text] = second[2] ? [second[1], second[2]] : [second[3], second[4]]
    const value = amountValue(text)
    const after = rest.slice(second[0].length)
    if (value > 0) rest = joiner + write(text, value, after) + after
  }
  if (to === null) return indent + write(first, from, rest) + rest
  const both = first + last // one style for the two ends
  const [low, high] = [write(both, from, rest), write(both, to, rest)]
  return indent + (low === high ? low : low + separator + high) + rest
}

/** Saved recipes keep section names ("For the sauce:") as ordinary ingredient lines. */
export const isHeading = (line: string) => /:\s*$/.test(line)
