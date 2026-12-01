import type { RickyAPI } from '../shared/ipc';

declare global {
  interface Window {
    ricky: RickyAPI;
  }
}

export {};
