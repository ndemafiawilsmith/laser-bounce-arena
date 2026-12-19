import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-500.css';
import '@fontsource/inter/latin-600.css';
import '@fontsource/inter/latin-700.css';
import '@fontsource/inter/latin-800.css';
import '@fontsource/barlow-condensed/latin-600.css';
import '@fontsource/barlow-condensed/latin-700.css';
import '@fontsource/barlow-condensed/latin-800.css';
import '@fontsource/barlow-condensed/latin-800-italic.css';
import { App } from './App';
import './styles.css';

// Canvas text needs the faces decoded before first use, or it silently falls back.
void Promise.all(
  ['800 20px "Barlow Condensed"', 'italic 800 20px "Barlow Condensed"', '700 16px Inter', '600 16px Inter'].map((f) =>
    document.fonts?.load(f),
  ),
).catch(() => undefined);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
