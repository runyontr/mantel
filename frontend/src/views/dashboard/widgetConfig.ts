type Config = Record<string, unknown>

/**
 * A widget hands back its whole config after a change (a tick, a settings edit). Saving
 * that as-is lets a screen holding an out-of-date copy undo changes made elsewhere -- the
 * wall once put back calendar ids that had been fixed through the API, just by saving a
 * tick. So only the keys this widget actually changed (or removed) are laid over the
 * latest copy from the server.
 */
export function mergeConfig(base: Config, edited: Config, latest: Config): Config {
  const out: Config = { ...latest }
  for (const k of new Set([...Object.keys(base), ...Object.keys(edited)])) {
    if (JSON.stringify(base[k]) === JSON.stringify(edited[k])) continue
    if (k in edited) out[k] = edited[k]
    else delete out[k]
  }
  return out
}
