// SPDX-License-Identifier: LicenseRef-MITNC-1.1
type ThemeChoice = 'light' | 'dark' | 'system';

const storageKey = 'animalese-theme';
const isChoice = (value: unknown): value is ThemeChoice =>
  value === 'light' || value === 'dark' || value === 'system';

export function installTheme() {
  const root = document.documentElement;
  const media = matchMedia('(prefers-color-scheme: dark)');
  const themeColor = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  const toggle = document.querySelector<HTMLButtonElement>('#themeToggle');
  const choices = document.querySelectorAll<HTMLButtonElement>('[data-theme-choice]');
  let preference: ThemeChoice = 'light';
  try {
    const saved = localStorage.getItem(storageKey);
    if (isChoice(saved)) preference = saved;
  } catch {
    // Storage may be disabled; the toggle still works for this session.
  }

  const render = () => {
    const dark = preference === 'dark' || (preference === 'system' && media.matches);
    root.dataset.theme = dark ? 'dark' : 'light';
    const background = getComputedStyle(root).getPropertyValue('--bg').trim();
    if (background) themeColor?.setAttribute('content', background);
    if (toggle) {
      toggle.setAttribute('aria-label', dark ? '切换浅色模式' : '切换深色模式');
      toggle.title = dark ? '浅色模式' : '深色模式';
      toggle.innerHTML = '<svg aria-hidden="true"><use href="#i-' + (dark ? 'sun' : 'moon') + '"/></svg>';
    }
    for (const button of choices) {
      const active = button.dataset.themeChoice === preference;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    }
  };

  const set = (choice: ThemeChoice) => {
    preference = choice;
    try { localStorage.setItem(storageKey, choice); } catch {}
    render();
  };

  toggle?.addEventListener('click', () => set(root.dataset.theme === 'dark' ? 'light' : 'dark'));
  for (const button of choices) {
    button.addEventListener('click', () => {
      const choice = button.dataset.themeChoice;
      if (isChoice(choice)) set(choice);
    });
  }
  media.addEventListener('change', () => { if (preference === 'system') render(); });
  render();
}
