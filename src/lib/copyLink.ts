/** Copies a link to a page in the app. False when the browser refuses. */
export async function copyLink(path: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(`${window.location.origin}${path}`)
    return true
  } catch {
    return false
  }
}
