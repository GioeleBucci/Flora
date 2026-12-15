import type { PaletteSwatch } from '../../types';

export interface TulipPalette {
  id: number;
  name: string;
  base: string;
  body: string;
  edge: string;
  flame: string;
  subsurface: string;
  stamen: string;
  stemTop: string;
  stemBottom: string;
}

export const TULIP_PALETTES: readonly TulipPalette[] = [
  {
    id: 0,
    name: 'Scarlet Emperor',
    base: '#2e0812',
    body: '#c91c28',
    edge: '#f04e32',
    flame: '#ff8a3d',
    subsurface: '#ff5247',
    stamen: '#241a24',
    stemTop: '#64854a',
    stemBottom: '#3a542d',
  },
  {
    id: 1,
    name: 'Queen of Night',
    base: '#12081a',
    body: '#3b1138',
    edge: '#6b225c',
    flame: '#8f367a',
    subsurface: '#912a78',
    stamen: '#221426',
    stemTop: '#587848',
    stemBottom: '#344c2c',
  },
  {
    id: 2,
    name: 'Rembrandt Flame',
    base: '#6b0f26',
    body: '#f5ece1',
    edge: '#c71e46',
    flame: '#b8163b',
    subsurface: '#ff9eb5',
    stamen: '#2e1d26',
    stemTop: '#62804a',
    stemBottom: '#3b522c',
  },
  {
    id: 3,
    name: 'Apricot Parrot',
    base: '#d97b1e',
    body: '#f28c6b',
    edge: '#ffc9a6',
    flame: '#e85d52',
    subsurface: '#ffab85',
    stamen: '#3b241c',
    stemTop: '#67854b',
    stemBottom: '#3d542d',
  },
  {
    id: 4,
    name: 'Golden Apeldoorn',
    base: '#b85a08',
    body: '#f2b818',
    edge: '#ffe666',
    flame: '#de7e0d',
    subsurface: '#ffd147',
    stamen: '#302114',
    stemTop: '#688749',
    stemBottom: '#3d572a',
  },
  {
    id: 5,
    name: 'Blush Angelique',
    base: '#d9d49c',
    body: '#f2adc0',
    edge: '#fff2f6',
    flame: '#d96c8e',
    subsurface: '#ffc7d9',
    stamen: '#5c4b34',
    stemTop: '#6b8a52',
    stemBottom: '#405931',
  },
];

export const TULIP_SWATCHES: readonly PaletteSwatch[] = TULIP_PALETTES.map((p) => ({
  id: p.id,
  name: p.name,
  primary: p.body,
  accent: p.edge,
}));
