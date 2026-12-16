import type { PaletteSwatch } from '../../types';

export interface SunflowerPalette {
  id: number;
  name: string;
  petalBase: string;
  petalMid: string;
  petalTip: string;
  petalVein: string;
  subsurface: string;
  diskCenter: string;
  diskMid: string;
  diskPollen: string;
  stemTop: string;
  stemBottom: string;
}

export const SUNFLOWER_PALETTES: readonly SunflowerPalette[] = [
  {
    id: 0,
    name: 'Classic Helianthus',
    petalBase: '#9e3804',
    petalMid: '#f5b20a',
    petalTip: '#fff176',
    petalVein: '#7a2502',
    subsurface: '#ffaa14',
    diskCenter: '#120804',
    diskMid: '#5c2d10',
    diskPollen: '#f0a61a',
    stemTop: '#56753d',
    stemBottom: '#354c25',
  },
  {
    id: 1,
    name: 'Autumn Beauty',
    petalBase: '#7a1912',
    petalMid: '#c74214',
    petalTip: '#f2a92c',
    petalVein: '#5c120d',
    subsurface: '#e85b22',
    diskCenter: '#1f100b',
    diskMid: '#3d1c12',
    diskPollen: '#b55618',
    stemTop: '#556b38',
    stemBottom: '#344522',
  },
  {
    id: 2,
    name: 'Lemon Queen',
    petalBase: '#d6ae2c',
    petalMid: '#f2e079',
    petalTip: '#fcf5b8',
    petalVein: '#bfa034',
    subsurface: '#f7ea88',
    diskCenter: '#332214',
    diskMid: '#593b1d',
    diskPollen: '#cfa236',
    stemTop: '#5f7a44',
    stemBottom: '#3a4f28',
  },
  {
    id: 3,
    name: 'Velvet Queen',
    petalBase: '#3b0912',
    petalMid: '#6e1120',
    petalTip: '#b83228',
    petalVein: '#2b060d',
    subsurface: '#b52432',
    diskCenter: '#1a0b0b',
    diskMid: '#361315',
    diskPollen: '#a3481c',
    stemTop: '#4c6137',
    stemBottom: '#2d3d20',
  },
  {
    id: 4,
    name: 'Saffron Sun',
    petalBase: '#c94c0c',
    petalMid: '#f28518',
    petalTip: '#ffbe3b',
    petalVein: '#a83c08',
    subsurface: '#ff962e',
    diskCenter: '#29150b',
    diskMid: '#4f2812',
    diskPollen: '#d6821c',
    stemTop: '#58703b',
    stemBottom: '#364723',
  },
  {
    id: 5,
    name: 'Italian White',
    petalBase: '#8c5616',
    petalMid: '#ebe3c7',
    petalTip: '#ffffff',
    petalVein: '#967236',
    subsurface: '#d9bc7a',
    diskCenter: '#100805',
    diskMid: '#3d2010',
    diskPollen: '#dea020',
    stemTop: '#5b7343',
    stemBottom: '#384a28',
  },
];

export const SUNFLOWER_SWATCHES: readonly PaletteSwatch[] = SUNFLOWER_PALETTES.map((p) => ({
  id: p.id,
  name: p.name,
  primary: p.petalMid,
  accent: p.diskMid,
}));
