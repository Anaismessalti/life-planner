/** Ivoire (clair bordeaux), Velours (sombre bordeaux), Framboise (rose-framboise tirant vers le violet), Auto. */
export type Theme = 'light' | 'dark' | 'framboise' | 'auto';
export function getTheme(): Theme {
  try {
    return (localStorage.getItem('theme') as Theme) || 'light';
  } catch {
    return 'light';
  }
}
export function applyTheme(t: Theme = getTheme()) {
  try {
    localStorage.setItem('theme', t);
  } catch {}
  const dark = t === 'dark' || (t === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  const framboise = t === 'framboise';
  document.documentElement.classList.toggle('dark', dark);
  document.documentElement.classList.toggle('framboise', framboise);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#2A0811' : framboise ? '#FFF8FC' : '#F6EEE3');
}
