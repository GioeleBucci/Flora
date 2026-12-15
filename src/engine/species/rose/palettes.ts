import type { PaletteSwatch } from '../../types';

export interface RosePalette {
  id: number;
  name: string;
  core: string;
  mid: string;
  edge: string;
  vein: string;
  subsurface: string;
  stemTop: string;
  stemBottom: string;
}

export const ROSE_PALETTES: readonly RosePalette[] = [
  {
    id: 0,
    name: 'Velvet Crimson',
    core: '#4a0614',
    mid: '#9e0e29',
    edge: '#d62744',
    vein: '#6e081c',
    subsurface: '#e82e4d',
    stemTop: '#516e3c',
    stemBottom: '#2d4222',
  },
  {
    id: 1,
    name: 'Juliet Peach',
    core: '#d9694a',
    mid: '#f5a584',
    edge: '#ffe2d1',
    vein: '#d9785d',
    subsurface: '#ffb899',
    stemTop: '#5c7845',
    stemBottom: '#364a28',
  },
  {
    id: 2,
    name: 'Porcelain Ivory',
    core: '#e8d8b7',
    mid: '#f7f2e6',
    edge: '#ffffff',
    vein: '#d9ccb2',
    subsurface: '#faf2dc',
    stemTop: '#5d7a49',
    stemBottom: '#374d29',
  },
  {
    id: 3,
    name: 'Dusty Mauve',
    core: '#6e3455',
    mid: '#b8769c',
    edge: '#e3bed4',
    vein: '#85466a',
    subsurface: '#d68fb8',
    stemTop: '#567047',
    stemBottom: '#33452a',
  },
  {
    id: 4,
    name: 'Honey Gold',
    core: '#c46a0e',
    mid: '#f2b138',
    edge: '#ffe38a',
    vein: '#c97b18',
    subsurface: '#ffc94d',
    stemTop: '#5c783f',
    stemBottom: '#364a24',
  },
  {
    id: 5,
    name: 'Black Baccara',
    core: '#1c0409',
    mid: '#4d0817',
    edge: '#7d142a',
    vein: '#2e050d',
    subsurface: '#961530',
    stemTop: '#475e38',
    stemBottom: '#283820',
  },
];

export const ROSE_SWATCHES: readonly PaletteSwatch[] = ROSE_PALETTES.map((p) => ({
  id: p.id,
  name: p.name,
  primary: p.mid,
  accent: p.core,
}));
