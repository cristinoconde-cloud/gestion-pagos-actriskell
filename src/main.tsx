import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

if (typeof window !== 'undefined' && window.location.search[1] === '/') {
  const decoded = window.location.search
    .slice(1)
    .split('&')
    .map(segment => segment.replace(/~and~/g, '&'))
    .join('?');
  window.history.replaceState(
    null,
    '',
    window.location.pathname.slice(0, -1) + decoded + window.location.hash
  );
}

createRoot(document.getElementById('root')!).render(<App />);

