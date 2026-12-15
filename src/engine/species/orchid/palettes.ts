import type { PaletteSwatch } from '../../types';

export interface OrchidPalette {
  id: number;
  name: string;
  petalBase: string;
  petalMid: string;
  petalEdge: string;
  sepalBase: string;
  sepalEdge: string;
  throat: string;
  labellumMid: string;
  labellumEdge: string;
  callus: string;
  spot: string;
  vein: string;
  column: string;
  antherCap: string;
  subsurface: string;
  stemTop: string;
  stemBottom: string;
}

export const ORCHID_PALETTES: readonly OrchidPalette[] = [
  {
    id: 0,
    name: 'Phalaenopsis Blush',
    petalBase: '#f7dce7',
    petalMid: '#fcf7f9',
    petalEdge: '#fffcfd',
    sepalBase: '#f4d6e3',
    sepalEdge: '#faf5f7',
    throat: '#c72c6b',
    labellumMid: '#b51d5b',
    labellumEdge: '#df4d82',
    callus: '#f0b63a',
    spot: '#7d0f3e',
    vein: '#d97ba3',
    column: '#f8edf2',
    antherCap: '#fffaf0',
    subsurface: '#ff9ec4',
    stemTop: '#5b7247',
    stemBottom: '#35482b',
  },
  {
    id: 1,
    name: 'Royal Cattleya',
    petalBase: '#c087db',
    petalMid: '#d5a8eb',
    petalEdge: '#e8ccf7',
    sepalBase: '#b278cf',
    sepalEdge: '#d9b5eb',
    throat: '#5c1456',
    labellumMid: '#6e165f',
    labellumEdge: '#9e2a82',
    callus: '#f2b830',
    spot: '#3d083b',
    vein: '#8c3fa6',
    column: '#e5cef0',
    antherCap: '#fff2cc',
    subsurface: '#df8cff',
    stemTop: '#566d46',
    stemBottom: '#314229',
  },
  {
    id: 2,
    name: 'Golden Oncidium',
    petalBase: '#e89b24',
    petalMid: '#f6c343',
    petalEdge: '#fce078',
    sepalBase: '#dd8e1c',
    sepalEdge: '#f3c64c',
    throat: '#8c2614',
    labellumMid: '#c44a16',
    labellumEdge: '#f2a424',
    callus: '#ffd954',
    spot: '#69150b',
    vein: '#b85016',
    column: '#fae5a0',
    antherCap: '#fff6d6',
    subsurface: '#ffb838',
    stemTop: '#647842',
    stemBottom: '#3b4a26',
  },
  {
    id: 3,
    name: 'Midnight Vanda',
    petalBase: '#4f469e',
    petalMid: '#6d62c7',
    petalEdge: '#958de0',
    sepalBase: '#453d8c',
    sepalEdge: '#8078cc',
    throat: '#26144d',
    labellumMid: '#591b6b',
    labellumEdge: '#8f3094',
    callus: '#d89ce6',
    spot: '#1d1245',
    vein: '#332b7a',
    column: '#cfcbf2',
    antherCap: '#edeaff',
    subsurface: '#988cff',
    stemTop: '#475e4a',
    stemBottom: '#29382c',
  },
  {
    id: 4,
    name: 'Coral Sunset',
    petalBase: '#ed7d68',
    petalMid: '#f7ab8d',
    petalEdge: '#ffd2ba',
    sepalBase: '#e57460',
    sepalEdge: '#f7b99e',
    throat: '#b3243e',
    labellumMid: '#c92e4b',
    labellumEdge: '#f06c59',
    callus: '#f7bf3e',
    spot: '#7a1026',
    vein: '#d6524b',
    column: '#fde4d8',
    antherCap: '#fff4e0',
    subsurface: '#ff967a',
    stemTop: '#5e7346',
    stemBottom: '#384729',
  },
  {
    id: 5,
    name: 'Alba Ivory',
    petalBase: '#e8eed8',
    petalMid: '#f7f7f0',
    petalEdge: '#ffffff',
    sepalBase: '#e1ebd0',
    sepalEdge: '#f6f7f2',
    throat: '#9ab054',
    labellumMid: '#d5df9e',
    labellumEdge: '#f7f8eb',
    callus: '#e6be4c',
    spot: '#7a8f38',
    vein: '#b8c78a',
    column: '#f8faee',
    antherCap: '#fffbe6',
    subsurface: '#d8f0a8',
    stemTop: '#607a49',
    stemBottom: '#384c2b',
  },
];

export const ORCHID_SWATCHES: readonly PaletteSwatch[] = ORCHID_PALETTES.map((p) => ({
  id: p.id,
  name: p.name,
  primary: p.petalMid,
  accent: p.labellumMid,
}));
