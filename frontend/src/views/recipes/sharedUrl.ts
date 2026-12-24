export interface Shared {
  url?: string | null
  text?: string | null
  title?: string | null
}

const LINK = /https?:\/\/[^\s<>"“”]+/gi

/** Drops what belongs to the sentence around a link: "(see https://example.com/x)." */
function trimmed(link: string): string {
  let out = link
  for (;;) {
    const last = out.at(-1) ?? ''
    // A closing bracket is part of the link when the link opened it: /wiki/Pie_(dish)
    const stray = /[.,;:!?'’*]/.test(last) || (last === ')' && !out.includes('(')) || (last === ']' && !out.includes('['))
    if (!stray) return out
    out = out.slice(0, -1)
  }
}

/**
 * The first web link in what was shared. Android has no field for a link: Chrome and most
 * apps put it in `text`, often after the page's title. Keep in step with shared_url in
 * backend/app/routers/share.py, which does the same for shares that arrive by POST.
 */
export function sharedUrl({ url, text, title }: Shared): string | null {
  for (const field of [url, text, title]) {
    for (const match of (field ?? '').match(LINK) ?? []) {
      const link = trimmed(match)
      if (URL.canParse(link)) return link
    }
  }
  return null
}

/** The link in a box somebody typed or pasted into, where https:// is often left out. */
export function pastedUrl(value: string): string | null {
  const found = sharedUrl({ text: value })
  if (found) return found
  const bare = value.trim()
  return /^[\w-]+(\.[\w-]+)+([/?#]\S*)?$/.test(bare) ? `https://${bare}` : null
}

export function hostOf(url: string | null): string {
  return url && URL.canParse(url) ? new URL(url).hostname.replace(/^www\./, '') : ''
}
