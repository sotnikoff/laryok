import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createGameSession } from './application/gameSession';
import { createLocalStorageSaveStorage } from './adapters/localStorageSaveStorage';
import { App } from './ui/App';
const session = createGameSession(createLocalStorageSaveStorage(() => window.localStorage));
void session.initialize();
createRoot(document.getElementById('root')!).render(<StrictMode><App session={session} /></StrictMode>);
