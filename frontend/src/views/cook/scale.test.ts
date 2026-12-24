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
    ['1⁄2 cup sugar', 0.5, '¼ cup sugar'],
    ['1/3 cup oil', 2, '⅔ cup oil'],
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

  it('shows a decimal when no kitchen fraction is close', () => {
    expect(scaleLine('1/3 cup oil', 1.25)).toBe('0.42 cup oil')
  })

  it('never rounds a small amount down to nothing', () => {
    expect(scaleLine('1/8 tsp cloves', 0.2)).toBe('0.025 tsp cloves')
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
