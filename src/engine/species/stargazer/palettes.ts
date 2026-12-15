import type { PaletteSwatch } from '../../types';

export interface StargazerPalette {
  id: number;
  name: string;
  throat: string;
  center: string;
  mid: string;
  margin: string;
  spot: string;
  anther: string;
  filament: string;
  subsurface: string;
  stemTop: string;
  stemBottom: string;
}

export const STARGAZER_PALETTES: readonly StargazerPalette[] = [
  {
    id: 0,
    name: 'Classic Stargazer',
    throat: '#9ac447',
    center: '#9e0e45',
    mid: '#d42668',
    margin: '#fffafd',
    spot: '#4a051f',
    anther: '#7d2f14',
    filament: '#f2e8eb',
    subsurface: '#ff5c99',
    stemTop: '#56783d',
    stemBottom: '#304a21',
  },
  {
    id: 1,
    name: 'Casablanca White',
    throat: '#9ec74a',
    center: '#f0f2e6',
    mid: '#fafaf7',
    margin: '#ffffff',
    spot: '#d4dbba',
    anther: '#b85c14',
    filament: '#eef5e4',
    subsurface: '#e8f5d5',
    stemTop: '#597a41',
    stemBottom: '#334d24',
  },
  {
    id: 2,
    name: 'Sorbonne Blush',
    throat: '#b4d169',
    center: '#cf487d',
    mid: '#f094b8',
    margin: '#ffffff',
    spot: '#7d1742',
    anther: '#b0481e',
    filament: '#f7edf2',
    subsurface: '#ff8cb8',
    stemTop: '#587842',
    stemBottom: '#334a25',
  },
  {
    id: 3,
    name: 'Black Beauty',
    throat: '#8fb83d',
    center: '#590822',
    mid: '#8c1238',
    margin: '#f5e9ee',
    spot: '#26030e',
    anther: '#8f2c12',
    filament: '#d9b8c4',
    subsurface: '#c41d52',
    stemTop: '#4c6b37',
    stemBottom: '#2a401d',
  },
  {
    id: 4,
    name: 'Golden Stargazer',
    throat: '#8cb839',
    center: '#d97b0b',
    mid: '#f5b82e',
    margin: '#fffcf0',
    spot: '#6e2308',
    anther: '#9e3610',
    filament: '#f5eed8',
    subsurface: '#ffc947',
    stemTop: '#5c7c3e',
    stemBottom: '#364f22',
  },
  {
    id: 5,
    name: 'Tiger Sunset',
    throat: '#a6ba3f',
    center: '#d43d15',
    mid: '#f57c3b',
    margin: '#ffe9d6',
    spot: '#3d0c08',
    anther: '#7d240d',
    filament: '#f7dfd4',
    subsurface: '#ff7040',
    stemTop: '#59753c',
    stemBottom: '#334a21',
  },
];

export const STARGAZER_SWATCHES: readonly PaletteSwatch[] = STARGAZER_PALETTES.map((p) => ({
  id: p.id,
  name: p.name,
  primary: p.mid,
  accent: p.margin,
}));
