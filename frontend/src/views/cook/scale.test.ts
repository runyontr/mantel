import { describe, expect, it } from 'vitest'
import { isHeading, scaleLine } from './scale'

describe('scaleLine', () => {
  it.each([
    // whole numbers
    ['2 eggs', 2, '4 eggs'],
    ['400g flour', 2, '800g flour'],
    ['1,000 g flour', 2, '2000 g flour'],
    // decimals
    ['1.5 cups milk', 2, '3 cups milk'],
    ['0.25 l stock', 3, '0.75 l stock'],
    ['1,5 l water', 2, '3 l water'],
    // fractions, in ascii, unicode and with a fraction slash
    ['1/2 cup sugar', 2, '1 cup sugar'],
    ['½ cup sugar', 3, '1½ cup sugar'],
    ['1⁄2 cup sugar', 0.5, '1/4 cup sugar'],
    ['1/3 cup oil', 2, '2/3 cup oil'],
    ['½ cup sugar', 1.5, '¾ cup sugar'],
    ['⅓ cup oil', 2, '⅔ cup oil'],
    // mixed numbers
    ['1 1/2 cups flour', 2, '3 cups flour'],
    ['1½ cups flour', 1.5, '2¼ cups flour'],
    ['1 ½ cups flour', 0.5, '¾ cups flour'],
    ['1 and 1/2 cups flour', 2, '3 cups flour'],
    // ranges
    ['2-3 carrots', 2, '4-6 carrots'],
    ['2 – 3 carrots', 0.5, '1 – 1½ carrots'],
    ['1/2 to 1 tsp salt', 2, '1 to 2 tsp salt'],
  ])('%s × %d is %s', (line, factor, expected) => {
    expect(scaleLine(line, factor)).toBe(expected)
  })

  it('leaves lines without a leading amount alone', () => {
    for (const line of ['Salt and pepper', 'A pinch of salt', 'Juice of 1 lemon', '', 'For the sauce:']) {
      expect(scaleLine(line, 2)).toBe(line)
    }
  })

  it('leaves numbers that are not an amount alone', () => {
    for (const line of ['2% milk', '80/20 ground beef', '9-inch pie crust', '00 flour']) {
      expect(scaleLine(line, 2), line).toBe(line)
    }
  })

  it('scales the amount and not the size of the can', () => {
    expect(scaleLine('1 (14 oz) can tomatoes', 2)).toBe('2 (14 oz) can tomatoes')
    expect(scaleLine('1 14-oz can tomatoes', 2)).toBe('2 14-oz can tomatoes')
  })

  it('scales both halves of an amount in two parts', () => {
    expect(scaleLine('1 cup plus 2 tablespoons flour', 2)).toBe('2 cup plus 4 tablespoons flour')
    expect(scaleLine('1 lb 2 oz beef', 2)).toBe('2 lb 4 oz beef')
  })

  describe('rounds to what a cook can measure', () => {
    // 12 servings to 13, the smallest change and the ugliest numbers.
    const more = 13 / 12

    it.each([
      // spoons, cups and counts: quarters and thirds, whole above 10
      ['2 large eggs', more, '2¼ large eggs'],
      ['1 tbsp sunflower oil', more, '1 tbsp sunflower oil'],
      ['1 1/2 cups milk', more, '1 2/3 cups milk'],
      ['1.5 cups milk', 1.5, '2¼ cups milk'],
      ['12 olives', 1.2, '14 olives'],
      ['1/2-1 tsp salt', 1.5, '3/4-1 1/2 tsp salt'],
      // grams and millilitres: whole, then nearest 5 above 100
      ['100g plain flour', more, '110g plain flour'],
      ['300 ml milk', more, '325 ml milk'],
      ['25 g butter', 1.5, '38 g butter'],
      ['50-55 g butter', more, '54-60 g butter'],
      // kilos and litres are too big for either
      ['1 kg potatoes', more, '1.08 kg potatoes'],
    ])('%s × %d is %s', (line, factor, expected) => {
      expect(scaleLine(line, factor)).toBe(expected)
    })

    it('never rounds a small amount down to nothing', () => {
      expect(scaleLine('1/8 tsp cloves', 0.2)).toBe('0.025 tsp cloves')
      expect(scaleLine('¼ tsp cloves', 0.5)).toBe('⅛ tsp cloves')
      expect(scaleLine('1 g saffron', 0.25)).toBe('0.25 g saffron')
    })

    it('shows one amount when both ends of a range round to the same', () => {
      expect(scaleLine('100-102 g butter', more)).toBe('110 g butter')
    })
  })

  it('returns the line exactly as written at 1', () => {
    expect(scaleLine('1,000 g flour', 1)).toBe('1,000 g flour')
  })
})

describe('isHeading', () => {
  it('knows a section name from an ingredient', () => {
    expect(isHeading('For the sauce:')).toBe(true)
    expect(isHeading('2 eggs')).toBe(false)
  })
})
