// M9: Persistent per-browser Settings (volume sliders, text/hover size, color-blind mode, shortcuts).

export interface UserSettings {
  soundVolume: number;   // 0..1 master
  musicVolume: number;   // 0..1 music
  effectsVolume: number; // 0..1 sfx
  textSize: 'normal' | 'large' | 'xlarge';
  hoverSize: 'normal' | 'large';
  colorBlindMode: boolean;
  reduceMotion: boolean;
}

const STORAGE_KEY = 'hollowhearth.settings.v1';

export const DEFAULT_SETTINGS: UserSettings = {
  soundVolume: 0.75,
  musicVolume: 0.45,
  effectsVolume: 0.75,
  textSize: 'normal',
  hoverSize: 'normal',
  colorBlindMode: false,
  reduceMotion: false
};

export const KEYBOARD_SHORTCUTS = [
  { key: 'D', label: 'Draw 1 card' },
  { key: 'E', label: 'Explore mode (click fog tile)' },
  { key: 'B', label: 'Build mode (with ghost preview)' },
  { key: 'A', label: 'Attack mode (click monster/boss)' },
  { key: 'S', label: 'Use Signature Action' },
  { key: 'Space', label: 'End Turn' },
  { key: 'C', label: 'Toggle Chat' },
  { key: 'O', label: 'Toggle Hunter Overview' },
  { key: 'Esc', label: 'Cancel current targeting mode' },
  { key: 'Drag Map', label: 'Pan camera across the Hollow' },
  { key: 'Drag Card', label: 'Drag card from hand onto a map tile' }
];

export function loadSettings(): UserSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw);
    return { ...DEFAULT_SETTINGS, ...parsed };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: UserSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage errors
  }
  applySettingsToDom(settings);
}

export function applySettingsToDom(settings: UserSettings): void {
  const root = document.documentElement;
  const uiScale = settings.textSize === 'xlarge' ? 1.2 : settings.textSize === 'large' ? 1.1 : 1;
  const hoverScale = settings.hoverSize === 'large' ? 1.18 : 1;
  root.style.setProperty('--ui-scale', String(uiScale));
  root.style.setProperty('--hover-scale', String(hoverScale));
  document.body.classList.toggle('color-blind-mode', settings.colorBlindMode);
  document.body.classList.toggle('reduce-motion', settings.reduceMotion);
}
