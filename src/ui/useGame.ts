import { useSyncExternalStore } from 'react';
import type { GameSession } from '../application/gameSession';
export const useGame = (session: GameSession) => useSyncExternalStore(session.subscribe, session.getSnapshot);
