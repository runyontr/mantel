import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WallNow } from '../../api/recipes'
import type { Session } from './castChange'
import { CookBoundary } from './CookBoundary'
import { CookPage } from './CookPage'
import { getSession, getTimers, setSession, setTimers, tickId, toggleTick } from './store'
import { startTimer } from './timers'
import { useCooking } from './useCooking'

const recipe = {
  id: 1,
  status: 'ready',
  title: 'Tacos',
  servings: 4,
  image_url: null,
  ingredients: ['For the filling:', '1/2 cup beans', '2 onions'],
  steps: [
    { section: null, text: 'Chop the onions.' },
    { section: 'Filling', text: 'Simmer for 8-10 minutes.' },
    { section: null, text: 'Serve.' },
  ],
}

/** The wall endpoints as the backend behaves: `seq` only goes up on PUT, a stale one is a 409
 *  on PATCH and ignored on DELETE. */
let server: { seq: number; recipe_id: number | null; step: number; scale: number }
let requests: string[]
let deleted: number[]
const titles: Record<number, string> = { 1: 'Tacos', 2: 'Curry' }
const state = (): WallNow => ({
  ...server,
  recipe_updated_at: null,
  title: server.recipe_id === null ? null : titles[server.recipe_id],
  step_count: 3,
  keep_awake: server.recipe_id !== null,
  awake_until: null,
})
const reply = (status: number, body?: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status })

async function fakeFetch(url: string, init: RequestInit = {}) {
  const method = init.method ?? 'GET'
  const body = init.body ? JSON.parse(String(init.body)) : {}
  if (method !== 'GET') requests.push(`${method} ${url.replace('/api', '')} ${init.body ?? ''}`.trim())
  if (method === 'PUT') {
    if (deleted.includes(body.recipe_id)) return reply(404, {})
    server = { seq: server.seq + 1, recipe_id: body.recipe_id, step: 0, scale: 1 }
  }
  if (method === 'PATCH') {
    if (body.seq !== server.seq || server.recipe_id === null) return reply(409, {})
    server.step = Math.max(0, Math.min(3, body.step ?? server.step + (body.step_delta ?? 0)))
    server.scale = body.scale ?? server.scale
  }
  if (method === 'DELETE') {
    if (url.endsWith(`seq=${server.seq}`)) server.recipe_id = null
    return reply(204)
  }
  if (method === 'GET' && url.startsWith('/api/dinners')) return reply(200, [])
  if (method === 'GET' && url.startsWith('/api/recipes/')) return reply(200, recipe)
  return reply(200, state())
}

let client: QueryClient
beforeEach(() => {
  const store: Record<string, string> = { 'mantel.wall': '1' }
  vi.stubGlobal('window', { location: { search: '' } })
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store[k] ?? null,
    setItem: (k: string, v: string) => void (store[k] = v),
    removeItem: (k: string) => void delete store[k],
  })
  vi.stubGlobal('fetch', fakeFetch)
  requests = []
  deleted = []
  server = { seq: 4, recipe_id: 1, step: 2, scale: 2 }
  client = new QueryClient()
  client.setQueryData(['wallNow'], state())
  client.setQueryData(['recipes', 'one', 1], recipe)
})
afterEach(() => {
  client.clear()
  vi.unstubAllGlobals()
})

const render = (node: React.ReactNode) =>
  renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter>{node}</MemoryRouter>
    </QueryClientProvider>,
  )

/** The hook's actions, to call from outside a page. */
function actions() {
  let out!: ReturnType<typeof useCooking>
  const Probe = () => {
    out = useCooking()
    return null
  }
  render(<Probe />)
  return out
}

const tacos = () => ({ id: 1, title: 'Tacos', step: 2, scale: 2, touchedAt: Date.now() })
const curry = { id: 2, title: 'Curry', step: 0, scale: 1, touchedAt: 0 }
const cooking = (over: Partial<Session> = {}) =>
  setSession({ seq: 4, current: tacos(), other: null, ...over })
/** Somebody shares Curry while Tacos is being cooked. */
const shareCurry = () => {
  server = { seq: 5, recipe_id: 2, step: 0, scale: 1 }
  client.setQueryData(['wallNow'], state())
  setSession({ ...getSession(), asked: 5 })
}

describe('CookPage', () => {
  it('shows the step, its timer, the next step and scaled ingredients', () => {
    cooking()
    const html = render(<CookPage />)
    expect(html).toContain('Step 2 of 3 · Filling')
    expect(html).toContain('Start ⏱ 8 min')
    expect(html).toContain('Next: Serve.')
    expect(html).toContain('1 cup beans')
    expect(html).toContain('Serves 8')
    expect(html).toContain('Steps keep the original amounts')
  })

  it('starts on the ingredients page', () => {
    cooking({ current: { ...tacos(), step: 0, scale: 1 } })
    const html = render(<CookPage />)
    expect(html).toContain('Start cooking')
    expect(html).toContain('Add to Groceries')
    expect(html).toContain('Tonight&#x27;s dinner')
    expect(html).not.toContain('Step 1')
    expect(html).not.toContain('>Back<')
  })

  it('keeps ticks, and ticking counts as cooking', () => {
    cooking({ current: { ...tacos(), touchedAt: 0 } })
    toggleTick(1, tickId(2, '2 onions'))
    expect(render(<CookPage />).match(/aria-pressed="true"/g)).toHaveLength(1)
    expect(getSession().current?.touchedAt).toBeGreaterThan(0)
  })

  it('offers a timer again once it has rung', () => {
    cooking()
    const start = (at: number) =>
      setTimers(startTimer({}, { recipeId: 1, title: 'Tacos', step: 2, seconds: 480 }, at))
    start(Date.now())
    expect(render(<CookPage />)).toContain('⏱ 8 min started')
    start(Date.now() - 481_000)
    const html = render(<CookPage />)
    expect(html).toContain('8 min is up')
    expect(html).toMatch(/<button class="cookbtn cookbtn--timer">Start ⏱ 8 min/)
  })

  it('shows a way out when a recipe breaks the page', () => {
    const page = new CookBoundary({ children: 'the page' })
    expect(render(page.render())).toBe('the page')
    page.state = CookBoundary.getDerivedStateFromError()
    const html = render(page.render())
    expect(html).toContain('Something went wrong with this recipe')
    expect(html).toContain('Done')
  })

  it('says so when nothing is up', () => {
    setSession({ seq: 4, current: null, other: null })
    expect(render(<CookPage />)).toContain('No recipe on the wall.')
  })
})

describe('while a new recipe waits for an answer', () => {
  it('never moves the new recipe when the cook taps Next', async () => {
    cooking()
    shareCurry()
    await actions().change({ step_delta: 1 }, 3)
    expect(server).toMatchObject({ recipe_id: 2, step: 0 })
    expect(getSession().current).toMatchObject({ id: 1, step: 3 })
  })

  it('"Not now" puts the old recipe back at the same step and scale', async () => {
    cooking()
    shareCurry()
    await actions().showAgain(getSession().current!, curry)
    expect(server).toEqual({ seq: 6, recipe_id: 1, step: 2, scale: 2 })
    expect(getSession()).toMatchObject({ seq: 6, current: { id: 1, step: 2 }, other: { id: 2 } })
    expect(getSession().asked).toBeUndefined()
  })

  it('Done leaves the new recipe up', async () => {
    cooking()
    shareCurry()
    await actions().done()
    expect(server.recipe_id).toBe(2)
    expect(getSession()).toMatchObject({ current: null, asked: 5 })
  })
})

describe('Done', () => {
  it('takes the recipe down and forgets its timers', async () => {
    cooking()
    setTimers(startTimer({}, { recipeId: 1, title: 'Tacos', step: 2, seconds: 60 }, Date.now()))
    await actions().done()
    expect(requests).toEqual(['DELETE /wall/now?seq=4'])
    expect(getSession().current).toBeNull()
    expect(getTimers()).toEqual({})
    expect(client.getQueryData<WallNow>(['wallNow'])?.keep_awake).toBe(false)
  })

  it('puts back the other dish that is being cooked, but not one that was only shown', async () => {
    cooking({ other: { ...curry, step: 2, touchedAt: Date.now() - 60_000 } })
    await actions().done()
    expect(server).toMatchObject({ recipe_id: 2, step: 2 })

    server = { seq: 9, recipe_id: 1, step: 0, scale: 1 }
    client.setQueryData(['wallNow'], state())
    cooking({ seq: 9, other: curry })
    await actions().done()
    expect(server.recipe_id).toBeNull()
  })
})

describe('Done on a broken page', () => {
  it('clears the session and takes the recipe down', async () => {
    cooking({ other: { ...curry, step: 2, touchedAt: Date.now() } })
    await actions().abandon()
    expect(server.recipe_id).toBeNull()
    expect(getSession()).toEqual({ seq: 4, current: null, other: null })
  })

  it('clears the session even when the server is down', async () => {
    cooking()
    vi.stubGlobal('fetch', () => Promise.reject(new Error('down')))
    await actions().abandon()
    // Keeps seq, or the wall would see a new recipe and open the broken page again.
    expect(getSession()).toEqual({ seq: 4, current: null, other: null })
  })

  it('leaves a new recipe waiting for its answer', async () => {
    cooking()
    shareCurry()
    await actions().abandon()
    expect(server.recipe_id).toBe(2)
    expect(getSession()).toEqual({ seq: 4, asked: 5, current: null, other: null })
  })
})

describe('changes to what is showing', () => {
  it('sends the step to the server and uses its answer', async () => {
    cooking()
    await actions().change({ step_delta: 1 }, 3)
    expect(requests).toEqual(['PATCH /wall/now {"seq":4,"step_delta":1}'])
    expect(client.getQueryData<WallNow>(['wallNow'])?.step).toBe(3)
  })

  it('leaves everything alone when it was too late (409)', async () => {
    cooking()
    server = { seq: 5, recipe_id: 2, step: 0, scale: 1 } // the wall hasn't heard yet
    await actions().change({ step_delta: 1 }, 3)
    expect(server.step).toBe(0)
    expect(getSession().current?.step).toBe(2)
  })

  it('drops a recipe that was deleted instead of offering it again', async () => {
    cooking({ other: curry })
    deleted = [2]
    await actions().showAgain(curry, tacos())
    expect(getSession()).toMatchObject({ current: { id: 1 }, other: null })
  })
})
