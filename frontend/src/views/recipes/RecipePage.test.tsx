import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Recipe } from '../../api/recipes'
import { RecipePage } from './RecipePage'
import { RecipeStatusNote } from './RecipeStatus'
import { RecipesPage } from './RecipesPage'
import { SharePage } from './SharePage'

let wall = false
vi.mock('../../device', () => ({ isWall: () => wall, canDelete: () => !wall }))
afterEach(() => {
  wall = false
})

const recipe: Recipe = {
  id: 7,
  status: 'ready',
  title: 'Tacos',
  source_url: 'https://www.example.com/tacos',
  site_name: 'Example Kitchen',
  image_url: null,
  yield_text: '4 servings',
  servings: 4,
  total_minutes: 75,
  error: null,
  created_at: '2026-12-24T10:00:00Z',
  updated_at: '2026-12-24T10:00:00Z',
  ingredients: ['8 tortillas', '1 onion'],
  steps: [
    { section: null, text: 'Chop' },
    { section: 'Salsa', text: 'Stir' },
  ],
  page_text: null,
}
const unread: Partial<Recipe> = { title: 'example.com', site_name: 'example.com', ingredients: [], steps: [] }

function render(path: string, changes: Partial<Recipe> = {}) {
  const client = new QueryClient()
  client.setQueryData(['recipes', 'one', 7], { ...recipe, ...changes })
  client.setQueryData(['recipes', 'list', '', ''], [{ ...recipe, ...changes }])
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/recipes" element={<RecipesPage />} />
          <Route path="/recipes/share" element={<SharePage />} />
          <Route path="/recipes/:id" element={<RecipePage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return html.replaceAll('&#x27;', "'")
}

describe('RecipePage', () => {
  it('shows a recipe with its sections, numbering steps straight through', () => {
    const html = render('/recipes/7')
    for (const text of ['Tacos', '8 tortillas', 'Salsa', '1 h 15 min', '4 servings', 'Show on the wall']) {
      expect(html).toContain(text)
    }
    expect(html).toContain('<ol class="recipe__steps" start="2"><li>Stir</li></ol>')
    expect(html).toContain('href="https://www.example.com/tacos"')
  })

  it('on the wall says Start cooking, and offers no delete or link away', () => {
    expect(render('/recipes/7')).toContain('Delete')
    wall = true
    const html = render('/recipes/7')
    expect(html).toContain('Start cooking')
    expect(html).not.toContain('Show on the wall')
    expect(html).not.toContain('Delete')
    expect(html).not.toContain('Open original')
  })

  it('says why a link failed and offers another try or the form', () => {
    const html = render('/recipes/7', { ...unread, status: 'failed', error: "Couldn't find the site example.com." })
    expect(html).toContain("Couldn't read this one. Couldn't find the site example.com.")
    expect(html).toContain('Try again')
    expect(html).toContain('Add by hand')
    expect(html).not.toContain('Show on the wall')
  })

  it('says when the page had no recipe on it', () => {
    const html = render('/recipes/7', { ...unread, status: 'needs_parsing', page_text: 'Tacos…' })
    expect(html).toContain("we couldn't find a recipe on it")
    expect(html).toContain('Add by hand')
  })

  it('says it is getting the recipe', () => {
    expect(render('/recipes/7', { ...unread, status: 'fetching' })).toContain(
      'Getting the recipe from example.com…',
    )
  })

  it('says so when the address is not a recipe', () => {
    expect(render('/recipes/nonsense')).toContain("This recipe isn't here any more.")
  })
})

describe('RecipeStatusNote', () => {
  it('stops promising after a while, and says the link is safe', () => {
    const html = renderToStaticMarkup(<RecipeStatusNote recipe={{ ...recipe, status: 'fetching' }} slow />)
    expect(html).toContain('taking longer than usual. The link is saved')
  })
})

describe('RecipesPage', () => {
  it('marks a recipe that could not be read', () => {
    expect(render('/recipes', { ...unread, status: 'needs_parsing' })).toContain("Couldn't read this one")
    expect(render('/recipes')).not.toContain("Couldn't read this one")
  })
})

describe('SharePage', () => {
  it('says what it is getting from the first moment', () => {
    const html = render('/recipes/share?title=Tacos&text=Tacos%20https%3A%2F%2Fwww.example.com%2Ftacos')
    expect(html).toContain('Getting the recipe from example.com…')
  })

  it('offers the form, with what was shared, when there is no link', () => {
    const html = render('/recipes/share?title=Tacos&text=Chop%20an%20onion')
    expect(html).toContain('There was no link in what you shared.')
    expect(html).toContain('value="Tacos"')
    expect(html).toContain('Chop an onion')
  })
})
