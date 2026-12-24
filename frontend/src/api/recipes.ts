import { useQuery, useQueryClient } from '@tanstack/react-query'
import { isWall } from '../device'
import { api } from './client'
import { useEntityMutation } from './hooks'

export type RecipeStatus = 'fetching' | 'ready' | 'needs_parsing' | 'failed'

export interface RecipeStep {
  section: string | null
  text: string
}

export interface RecipeSummary {
  id: number
  status: RecipeStatus
  title: string
  source_url: string | null
  site_name: string | null
  image_url: string | null
  yield_text: string | null
  servings: number | null
  total_minutes: number | null
  /** Why a `failed` link couldn't be read, in words to show. */
  error: string | null
  created_at: string
  updated_at: string
}

export interface Recipe extends RecipeSummary {
  ingredients: string[]
  steps: RecipeStep[]
  /** Only while `needs_parsing`: the page's own text, to fill the recipe in from. */
  page_text: string | null
}

type StepInput = { section?: string | null; text: string }

/** A link, or a typed recipe; never both. */
export type SaveRecipeInput = (
  | { url: string }
  | {
      title: string
      ingredients: string[]
      steps: StepInput[]
      servings?: number | null
      source_url?: string | null
    }
) & {
  /** Also show it on the wall, without waiting for the page to be read. */
  show_now?: boolean
}

export interface UpdateRecipeInput {
  id: number
  title?: string
  ingredients?: string[]
  steps?: StepInput[]
  servings?: number | null
  yield_text?: string | null
  total_minutes?: number | null
  /** Rejects with a 409 ApiError if the recipe no longer has this status. */
  expected_status?: RecipeStatus
}

export interface GroceriesResult {
  list_id: number
  list_name: string
  added: number
  /** Lines already on the list and not yet bought. */
  skipped: number
}

export interface WallNow {
  /** Goes up every time a recipe is shown, even the same one again. */
  seq: number
  /** Null when nothing is showing, or it has expired. */
  recipe_id: number | null
  /** Changes when the recipe does, e.g. once its page has been read. */
  recipe_updated_at: string | null
  title: string | null
  /** 0 is the ingredients page, 1 the first step. */
  step: number
  step_count: number
  scale: number
  keep_awake: boolean
  awake_until: string | null
}

/** Rejects with a 409 ApiError when `seq` is no longer what the wall is showing. */
export type UpdateWallNowInput = {
  seq: number
  scale?: number
  /** At most 720. Never shortens the time that is left. */
  keep_awake_minutes?: number
} & ({ step?: number; step_delta?: never } | { step?: never; step_delta?: number })

export interface PlannedDinner {
  day: string // YYYY-MM-DD, local
  text: string
  recipe_id: number | null
}

export interface SetDinnerInput {
  day: string
  text: string
  /** Left out, an existing link stays only if the text is unchanged. Null removes it. */
  recipe_id?: number | null
}

// A link is read in the background, so look again soon while one is loading.
const FETCHING_POLL_MS = 1500
const IDLE_POLL_MS = 60_000
// No page takes this long to read, so a recipe still loading by then is stuck.
const FETCHING_LIMIT_MS = 2 * 60_000

export function pollMs(recipes: Pick<Recipe, 'status' | 'updated_at'>[], now = Date.now()): number {
  // updated_at moves when a link is retried, so a retry is watched closely again.
  const loading = recipes.some(
    (r) => r.status === 'fetching' && now - Date.parse(r.updated_at) < FETCHING_LIMIT_MS,
  )
  return loading ? FETCHING_POLL_MS : IDLE_POLL_MS
}

/** Newest first, without ingredients and steps. */
export function useRecipes(filter: { q?: string; status?: RecipeStatus } = {}) {
  const q = filter.q?.trim() ?? ''
  const status = filter.status ?? ''
  return useQuery({
    queryKey: ['recipes', 'list', q, status],
    queryFn: () => {
      const params = new URLSearchParams()
      if (q) params.set('q', q)
      if (status) params.set('status', status)
      return api.get<RecipeSummary[]>(`/recipes?${params}`)
    },
    refetchInterval: (query) => pollMs(query.state.data ?? []),
  })
}

/** One recipe; null waits. The `id` that comes back differs from the one asked for when
 *  that recipe turned out to be a duplicate of another. */
export function useRecipe(id: number | null) {
  return useQuery({
    queryKey: ['recipes', 'one', id],
    queryFn: () => api.get<Recipe>(`/recipes/${id}`),
    enabled: id !== null,
    refetchInterval: (query) => pollMs(query.state.data ? [query.state.data] : []),
  })
}

/** Puts an answer where `useRecipe` reads it, so the page that opens next starts from it
 *  and not from an older copy, such as the failure this save just retried. */
function useKeepRecipe() {
  const qc = useQueryClient()
  return (recipe: Recipe, ...ids: number[]) => {
    for (const id of [recipe.id, ...ids]) qc.setQueryData(['recipes', 'one', id], recipe)
    return recipe
  }
}

export function useSaveRecipe() {
  const keep = useKeepRecipe()
  return useEntityMutation(
    async (input: SaveRecipeInput) => keep(await api.post<Recipe>('/recipes', input)),
    ['recipes', 'wallNow'],
  )
}

export function useUpdateRecipe() {
  const keep = useKeepRecipe()
  return useEntityMutation(
    async ({ id, ...patch }: UpdateRecipeInput) =>
      keep(await api.patch<Recipe>(`/recipes/${id}`, patch), id),
    ['recipes', 'wallNow'],
  )
}

/** Also takes it off the wall and unlinks dinners, which keep their text. */
export const useDeleteRecipe = () =>
  useEntityMutation(
    (id: number) => api.del<void>(`/recipes/${id}`),
    ['recipes', 'wallNow', 'dinners'],
  )

/** Without `items`, adds every ingredient. */
export const useAddToGroceries = () =>
  useEntityMutation(
    ({ id, items }: { id: number; items?: string[] }) =>
      api.post<GroceriesResult>(`/recipes/${id}/groceries`, { items }),
    ['lists'],
  )

/** What is planned for one night, asked now rather than read from a cached list. */
export async function getDinner(day: string): Promise<PlannedDinner | undefined> {
  const dinners = await api.get<PlannedDinner[]>(`/dinners?start=${day}&end=${day}`)
  return dinners.find((d) => d.day === day)
}

export const useSetDinner = () =>
  useEntityMutation(
    ({ day, ...dinner }: SetDinnerInput) => api.put<PlannedDinner>(`/dinners/${day}`, dinner),
    ['dinners'],
  )

/** What the wall is showing. Only the wall asks; on any other device `data` stays undefined. */
export function useWallNow() {
  return useQuery({
    queryKey: ['wallNow'],
    queryFn: () => api.get<WallNow>('/wall/now'),
    enabled: isWall(),
    refetchInterval: 1000,
    // The kiosk browser can count as in the background while its screen is asleep.
    refetchIntervalInBackground: true,
    // The next poll is the retry.
    retry: false,
  })
}

export const useShowOnWall = () =>
  useEntityMutation(
    (recipe_id: number) => api.put<WallNow>('/wall/now', { recipe_id }),
    ['wallNow'],
  )

export const useUpdateWallNow = () =>
  useEntityMutation(
    (input: UpdateWallNowInput) => api.patch<WallNow>('/wall/now', input),
    ['wallNow'],
  )

/** Takes `seq`. If something else has been shown since, that stays. */
export const useDismissWallNow = () =>
  useEntityMutation((seq: number) => api.del<void>(`/wall/now?seq=${seq}`), ['wallNow'])
