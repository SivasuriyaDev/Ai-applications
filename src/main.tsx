import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import {installAndroidApiFetchShim} from './utils/androidBridge';

installAndroidApiFetchShim();

createRoot(document.getElementById('root')!).render(<App />);
