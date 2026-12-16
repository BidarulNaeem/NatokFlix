import {createRoot} from 'react-dom/client';
import App from './App';
import './index.css';

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register('/sw.js').catch(() => {
    // Service worker registration optional on restricted environments
  });
}

createRoot(document.getElementById('root')!).render(<App />);
