import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './App.css';
import { loadLanguage } from './language';
import { startTheme } from './theme';

startTheme();

void loadLanguage()
  .catch(console.warn)
  .then(() =>
    createRoot(document.getElementById('root')!).render(
      <StrictMode>
        <App />
      </StrictMode>,
    ),
  );
