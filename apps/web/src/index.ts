/**
 * Application Entry Point
 */

import { KonaApp } from './app.js';

let initialized = false;

window.addEventListener('DOMContentLoaded', () => {
  if (initialized) return;
  initialized = true;

  try {
    new KonaApp();
    console.log('[Kona] Visual Chip Designer initialized.');
  } catch (err) {
    console.error('[Kona] Failed to initialize:', err);
  }
});
