import { Component, type ReactNode } from 'react'
import { useCooking } from './useCooking'

/** The wall has no address bar or reload button, so a page that fails to draw needs its own
 *  way out. */
export class CookBoundary extends Component<{ children: ReactNode }, { broken: boolean }> {
  state = { broken: false }

  static getDerivedStateFromError() {
    return { broken: true }
  }

  render() {
    return this.state.broken ? <Broken /> : this.props.children
  }
}

function Broken() {
  const { abandon } = useCooking()
  return (
    <div className="cookempty" role="alert">
      <p>Something went wrong with this recipe</p>
      <button className="cookbtn cookbtn--primary" onClick={() => void abandon()}>
        Done
      </button>
    </div>
  )
}
