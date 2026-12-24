import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { hostOf, pastedUrl, sharedUrl } from './sharedUrl'

describe('sharedUrl', () => {
  it('finds the link inside text, where Android puts it', () => {
    expect(sharedUrl({ url: null, text: 'https://example.com/x', title: 'Tacos' })).toBe('https://example.com/x')
    expect(sharedUrl({ text: 'Title https://example.com/x' })).toBe('https://example.com/x')
    expect(sharedUrl({ text: 'Tacos\nhttps://example.com/x\nSent from my phone' })).toBe('https://example.com/x')
  })

  it('finds the link in url or in title', () => {
    expect(sharedUrl({ url: 'https://example.com/x' })).toBe('https://example.com/x')
    expect(sharedUrl({ title: 'Tacos https://example.com/x' })).toBe('https://example.com/x')
  })

  it('looks in url, then text, then title', () => {
    const [url, text, title] = ['https://a.com/1', 'https://b.com/2', 'https://c.com/3']
    expect(sharedUrl({ url, text, title })).toBe(url)
    expect(sharedUrl({ url: '', text, title })).toBe(text)
    expect(sharedUrl({ url: 'not a link', text: 'nor this', title })).toBe(title)
  })

  it('takes the first of several links', () => {
    expect(sharedUrl({ text: 'https://a.com/1 https://b.com/2' })).toBe('https://a.com/1')
  })

  it('leaves out the punctuation of the sentence around a link', () => {
    expect(sharedUrl({ text: 'Try this (https://example.com/x).' })).toBe('https://example.com/x')
    expect(sharedUrl({ text: '“https://example.com/x”' })).toBe('https://example.com/x')
    expect(sharedUrl({ text: 'https://example.com/x, it is good' })).toBe('https://example.com/x')
  })

  it('keeps punctuation that belongs to the link', () => {
    expect(sharedUrl({ text: 'https://example.com/Pie_(dish)' })).toBe('https://example.com/Pie_(dish)')
    expect(sharedUrl({ text: 'https://example.com/x?a=1&b=2#top' })).toBe('https://example.com/x?a=1&b=2#top')
  })

  it('is null when there is no web link', () => {
    expect(sharedUrl({})).toBeNull()
    expect(sharedUrl({ url: 'javascript:alert(1)', text: 'ftp://example.com', title: 'https://' })).toBeNull()
  })
})

describe('pastedUrl', () => {
  it('accepts an address typed without https://', () => {
    expect(pastedUrl(' example.com/tacos ')).toBe('https://example.com/tacos')
    expect(pastedUrl('Tacos https://example.com/x')).toBe('https://example.com/x')
  })

  it('is null for words', () => {
    expect(pastedUrl('tacos')).toBeNull()
    expect(pastedUrl('taco soup')).toBeNull()
  })
})

describe('hostOf', () => {
  it('drops www.', () => {
    expect(hostOf('https://www.example.com/x')).toBe('example.com')
    expect(hostOf('nonsense')).toBe('')
  })
})

describe('the manifest', () => {
  // The server reads the names the manifest declares; if they part, every share arrives empty.
  // POST, because a GET would put what people share in addresses and the access log.
  it('posts shares to the address that reads them', () => {
    const path = fileURLToPath(new URL('../../../public/manifest.webmanifest', import.meta.url))
    expect(JSON.parse(readFileSync(path, 'utf8')).share_target).toEqual({
      action: '/recipes/share',
      method: 'POST',
      enctype: 'multipart/form-data',
      params: { title: 'title', text: 'text', url: 'url' },
    })
  })
})
