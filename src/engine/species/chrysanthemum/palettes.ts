import type { PaletteSwatch } from '../../types';

export interface ChrysanthemumPalette {
  id: number;
  name: string;
  core: string;
  mid: string;
  tip: string;
  vein: string;
  subsurface: string;
  stemTop: string;
  stemBottom: string;
}

export const CHRYSANTHEMUM_PALETTES: readonly ChrysanthemumPalette[] = [
  {
    id: 0,
    name: 'Imperial Gold',
    core: '#9c4e06',
    mid: '#eb9d17',
    tip: '#ffe169',
    vein: '#b8680a',
    subsurface: '#ffc43d',
    stemTop: '#56733c',
    stemBottom: '#314722',
  },
  {
    id: 1,
    name: 'Autumn Rust',
    core: '#54120b',
    mid: '#b5381b',
    tip: '#eb873b',
    vein: '#751c10',
    subsurface: '#e35c2b',
    stemTop: '#546b39',
    stemBottom: '#304220',
  },
  {
    id: 2,
    name: 'Kyoto Ivory',
    core: '#b8c474',
    mid: '#f2f0e4',
    tip: '#ffffff',
    vein: '#d6d4be',
    subsurface: '#f5f5dc',
    stemTop: '#5c7a44',
    stemBottom: '#364d27',
  },
  {
    id: 3,
    name: 'Sakura Mauve',
    core: '#6e1d4a',
    mid: '#cc6c9d',
    tip: '#f7c8df',
    vein: '#943b6b',
    subsurface: '#f29bc6',
    stemTop: '#577344',
    stemBottom: '#324727',
  },
  {
    id: 4,
    name: 'Ruby Garnet',
    core: '#2b0510',
    mid: '#82102d',
    tip: '#cf385b',
    vein: '#4d081a',
    subsurface: '#d62954',
    stemTop: '#4c6638',
    stemBottom: '#2b3d20',
  },
  {
    id: 5,
    name: 'Citrus Jade',
    core: '#4c7519',
    mid: '#a8d444',
    tip: '#e3f792',
    vein: '#749e26',
    subsurface: '#c8f065',
    stemTop: '#4f7337',
    stemBottom: '#2e4720',
  },
];

export const CHRYSANTHEMUM_SWATCHES: readonly PaletteSwatch[] = CHRYSANTHEMUM_PALETTES.map(
  (p) => ({
    id: p.id,
    name: p.name,
    primary: p.mid,
    accent: p.core,
  })
);
