import React from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/atkinson-hyperlegible/latin-400.css';
import '@fontsource/atkinson-hyperlegible/latin-700.css';
import './styles.css';
import App from './App.jsx';
import { watchForUpdates } from './update.js';

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

// Lets phones install the app from the browser ("Add to Home screen" or "Install").
// Only in the built app, so the development server is never cached.
if (import.meta.env.PROD) watchForUpdates();

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      /* the app works the same without it */
    });
  });
}
