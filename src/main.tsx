// Typographie (01/12/2026) : Newsreader, serif fin et lisible (taille optique) pour les titres ; Inter pour le texte.
import '@fontsource-variable/newsreader/opsz.css';
import '@fontsource-variable/newsreader/opsz-italic.css';
import '@fontsource-variable/inter/opsz.css';
import './styles/index.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { boot } from './lib/boot';
import { applyTheme } from './lib/theme';
import { UpdatePrompt } from './components/UpdatePrompt';

applyTheme();
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => applyTheme());

boot()
  .catch((e) => console.error('Démarrage', e))
  .finally(() => {
    createRoot(document.getElementById('root')!).render(
      <StrictMode>
        <App />
        {import.meta.env.MODE !== 'singlefile' && <UpdatePrompt />}
      </StrictMode>,
    );
  });
