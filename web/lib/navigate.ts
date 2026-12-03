/** Full-page navigation, in one place so tests can replace it (jsdom cannot navigate). */
export function hardNavigate(url: string): void {
  window.location.assign(url);
}
