import type { Mood, ThemeName } from '../shared/ipc';

export interface ThemePalette {
  name: ThemeName;
  label: string;
  bgBase: string;
  bgTint: string;
  accent: string;
  accentGlow: string;
  divider: string;
}

export const THEMES: Record<ThemeName, ThemePalette> = {
  obsidian: {
    name: 'obsidian',
    label: 'Obsidian',
    bgBase: '#090b0f',
    bgTint: 'rgba(130, 175, 255, 0.06)',
    accent: '#dce8ff',
    accentGlow: 'rgba(147, 197, 253, 0.35)',
    divider: '#1d222b',
  },
  midnight: {
    name: 'midnight',
    label: 'Midnight',
    bgBase: '#070b14',
    bgTint: 'rgba(56, 139, 253, 0.11)',
    accent: '#7dd3fc',
    accentGlow: 'rgba(56, 189, 248, 0.4)',
    divider: '#172338',
  },
  emerald: {
    name: 'emerald',
    label: 'Emerald',
    bgBase: '#070e0c',
    bgTint: 'rgba(16, 185, 129, 0.09)',
    accent: '#6ee7b7',
    accentGlow: 'rgba(52, 211, 153, 0.36)',
    divider: '#162923',
  },
  amber: {
    name: 'amber',
    label: 'Amber',
    bgBase: '#0f0c07',
    bgTint: 'rgba(245, 158, 11, 0.09)',
    accent: '#fcd34d',
    accentGlow: 'rgba(251, 191, 36, 0.36)',
    divider: '#2b2316',
  },
  crimson: {
    name: 'crimson',
    label: 'Crimson',
    bgBase: '#0f080a',
    bgTint: 'rgba(244, 63, 94, 0.1)',
    accent: '#fda4af',
    accentGlow: 'rgba(251, 113, 133, 0.4)',
    divider: '#2d1820',
  },
  violet: {
    name: 'violet',
    label: 'Violet',
    bgBase: '#0b0812',
    bgTint: 'rgba(139, 92, 246, 0.1)',
    accent: '#c4b5fd',
    accentGlow: 'rgba(167, 139, 250, 0.38)',
    divider: '#231b35',
  },
  slate: {
    name: 'slate',
    label: 'Slate',
    bgBase: '#0c0e12',
    bgTint: 'rgba(148, 163, 184, 0.08)',
    accent: '#e2e8f0',
    accentGlow: 'rgba(203, 213, 225, 0.3)',
    divider: '#242933',
  },
};

export const MOOD_ACCENT_OVERRIDE: Partial<Record<Mood, { color: string; glow: string }>> = {
  angry: {
    color: '#ff6b7a',
    glow: 'rgba(255, 77, 98, 0.48)',
  },
  happy: {
    color: '#a7f3d0',
    glow: 'rgba(110, 231, 183, 0.42)',
  },
  focused: {
    color: '#93c5fd',
    glow: 'rgba(96, 165, 250, 0.44)',
  },
};
