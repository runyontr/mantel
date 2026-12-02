/**
 * Per-device roles. The kitchen wall is marked once by opening the app with `?wall=1`
 * (`?wall=0` undoes it); the flag lives in that browser's localStorage.
 *
 * On the wall, nothing can be deleted and Settings is not reachable: it is a shared
 * touchscreen at child height, and a stray tap should never remove anything. Deleting and
 * configuring happen from a phone or computer.
 */
const WALL_KEY = 'mantel.wall'

export function isWall(): boolean {
  try {
    const flag = new URLSearchParams(window.location.search).get('wall')
    if (flag === '1') localStorage.setItem(WALL_KEY, '1')
    if (flag === '0') localStorage.removeItem(WALL_KEY)
    return localStorage.getItem(WALL_KEY) === '1'
  } catch {
    return false
  }
}

/** Whether delete buttons are shown on this device. */
export const canDelete = (): boolean => !isWall()
