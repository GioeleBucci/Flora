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
    petalBase: '#cf5d90',
    petalMid: '#f6d2e2',
    petalEdge: '#ffffff',
    sepalBase: '#ba467b',
    sepalEdge: '#f2d3e2',
    throat: '#870b42',
    labellumMid: '#9e114e',
    labellumEdge: '#e63e7c',
    callus: '#ffbe1a',
    spot: '#590528',
    vein: '#a3265e',
    column: '#f5dfe9',
    antherCap: '#fff8e3',
    subsurface: '#ff7fb5',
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
    name: 'Burgundy Velvet',
    petalBase: '#5e0c26',
    petalMid: '#9e1942',
    petalEdge: '#e887a3',
    sepalBase: '#4d081e',
    sepalEdge: '#c95d7e',
    throat: '#26030d',
    labellumMid: '#54081e',
    labellumEdge: '#c92854',
    callus: '#ffbe2e',
    spot: '#24030d',
    vein: '#4a071b',
    column: '#f2d0dc',
    antherCap: '#fff4d6',
    subsurface: '#ff477e',
    stemTop: '#526b3f',
    stemBottom: '#2e4223',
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
    petalBase: '#9ab85e',
    petalMid: '#f2f4e8',
    petalEdge: '#ffffff',
    sepalBase: '#7fa143',
    sepalEdge: '#e2ebd0',
    throat: '#366312',
    labellumMid: '#c4830e',
    labellumEdge: '#ffe073',
    callus: '#ffaa00',
    spot: '#244509',
    vein: '#4d7020',
    column: '#eef4dc',
    antherCap: '#fff7d4',
    subsurface: '#c4e87d',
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
