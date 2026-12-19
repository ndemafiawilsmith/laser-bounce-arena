import { useSyncExternalStore } from 'react';
import { AppState, controller } from './controller';

/** Subscribe to a slice of app state. Selectors must return existing references (no new objects). */
export function useGame<T>(select: (s: AppState) => T): T {
  return useSyncExternalStore(controller.subscribe, () => select(controller.getState()));
}
