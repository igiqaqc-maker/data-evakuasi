import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import {initPwaAutoUpdate} from './lib/pwaAutoUpdate';

// Activate automatic background updates across all installed PWA devices
initPwaAutoUpdate();

createRoot(document.getElementById('root')!).render(<App />);
