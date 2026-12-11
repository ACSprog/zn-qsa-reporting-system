/**
 * Entry point: mounts the React application into the #root element of index.html.
 */
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

/**
 * Keep the first-load engine (drawn by index.html) on screen for at least this long, so
 * it is actually seen: on a fast connection the app would otherwise replace it in a blink.
 */
const MIN_LOADING_SCREEN_MS = 1200;

const startApp = () => createRoot(document.getElementById('root')!).render(<App />);
const wait = Math.max(0, MIN_LOADING_SCREEN_MS - performance.now());
if (wait > 0) setTimeout(startApp, wait);
else startApp();
