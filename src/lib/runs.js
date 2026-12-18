// Shared display helpers for resort runs.

import { terrainBadgeClass, terrainSymbol } from './format.js';

export function humanizeRunValue(value) {
  return String(value || '')
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\b\w/g, (letter) => letter.toUpperCase())
    .trim();
}

export function runDifficultyBadge(run) {
  if (['green', 'blue', 'black', 'double_black'].includes(run?.difficulty)) {
    return {
      symbol: terrainSymbol(run.difficulty),
      className: terrainBadgeClass(run.difficulty),
      label: run.difficulty_label || humanizeRunValue(run.difficulty),
    };
  }
  if (run?.difficulty === 'terrain_park' || run?.difficulty === 'gate') {
    return {
      symbol: '✦',
      className: 'border-line bg-modfill text-modtext',
      label: run.difficulty_label || humanizeRunValue(run.difficulty),
    };
  }
  return { symbol: '•', className: 'border border-line bg-canvas text-muted', label: run?.difficulty_label || 'Unrated' };
}

export function runGroomedLabel(run) {
  if (run?.groomed === true) return 'Groomed';
  if (run?.groomed === false) return 'Not groomed';
  return null;
}

export function runStatusClass(status) {
  if (status === 'open') return 'bg-walkon text-walkontext';
  if (status === 'closed') return 'bg-surface text-muted ring-1 ring-inset ring-line';
  return 'bg-modfill text-modtext';
}
