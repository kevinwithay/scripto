import { createRoot } from 'react-dom/client';
import '@fontsource-variable/dm-sans';
import '@fontsource-variable/fraunces/full.css';
import '@fontsource/courier-prime/400.css';
import '@fontsource/courier-prime/400-italic.css';
import '@fontsource/courier-prime/700.css';
import './styles/index.css';
import App from './App';

createRoot(document.getElementById('root') as HTMLElement).render(<App />);
