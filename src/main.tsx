import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

// Register PWA Service Worker with automatic refresh when a newly deployed version is detected
const updateSW = registerSW({
  immediate: true,
  onNeedRefresh() {
    void updateSW(true);
  },
  onRegisteredSW(_swUrl, registration) {
    if (registration) {
      void registration.update();
    }
  },
  onOfflineReady() {
    console.info('Data Evakuasi siap digunakan dalam mode offline.');
  },
});

createRoot(document.getElementById('root')!).render(<App />);
