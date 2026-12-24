import { MAX_BOUQUET_FLOWERS } from '../engine/bouquet/layout';
import { clamp } from '../engine/geometry/color';
import { getSpeciesById, getSpeciesByNumericId } from '../engine/registry';
import type { FlowerState, ParameterValues, SpeciesDefinition } from '../engine/types';
import {
  DEFAULT_FILTER_ID,
  getFilterIdByNumericId,
  getFilterNumericId,
  type FilterId,
} from '../scene/filters';

const FORMAT_VERSION_V1 = 1;
const FORMAT_VERSION_V2 = 2;
const BOUQUET_FORMAT_VERSION_V1 = 1;
const BOUQUET_FORMAT_VERSION_V2 = 2;
const BOUQUET_FORMAT_VERSION_V3 = 3;
const LETTER_CODEC_UTF8 = 0;
const LETTER_CODEC_PACK6 = 1;
const QUERY_PARAM = 'f';
const BOUQUET_QUERY_PARAM = 'b';

/**
 * Maximum character length for a bouquet letter note (optimized for crisp mobile
 * stationery readability and compact shareable URLs).
 */
export const MAX_BOUQUET_LETTER_LENGTH = 160;

// Exact 64-character stationery alphabet packed at 6 bits/char (25% smaller than UTF-8)
const STATIONERY_ALPHABET =
  " abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ.,!?'\n-:()\"";

const STATIONERY_INDEX = new Map<string, number>();
for (let i = 0; i < STATIONERY_ALPHABET.length; i++) {
  STATIONERY_INDEX.set(STATIONERY_ALPHABET[i], i);
}

export interface SharedFlowerPayload {
  flower: FlowerState;
  filterId: FilterId;
}

export interface SharedBouquetPayload {
  flowers: FlowerState[];
  filterId: FilterId;
  letter?: string;
}

/**
 * Normalizes a bouquet letter note: unifies line endings, strips non-printable
 * control characters, caps at MAX_BOUQUET_LETTER_LENGTH code points, and returns
 * an empty string if zero printable characters remain.
 */
export function normalizeBouquetLetter(raw: string | null | undefined): string {
  if (!raw) return '';
  const cleaned = raw
    .replace(/\r\n?/g, '\n')
    .replace(/\t/g, ' ')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
    .trim();

  if (!cleaned || !/\S/.test(cleaned)) {
    return '';
  }

  const chars = Array.from(cleaned);
  const capped =
    chars.length > MAX_BOUQUET_LETTER_LENGTH
      ? chars.slice(0, MAX_BOUQUET_LETTER_LENGTH).join('').trim()
      : cleaned;

  return /\S/.test(capped) ? capped : '';
}

function xorMaskBytes(bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) {
    out[i] = bytes[i] ^ ((0xa5 + i * 37) & 0xff);
  }
  return out;
}

function encodeLetterPayload(normalized: string): {
  codec: number;
  lengthHeader: number;
  bytes: Uint8Array;
} {
  // Prefer lossless 6-bit stationery packing when every character fits the 64-char set
  let canPack6 = true;
  for (let i = 0; i < normalized.length; i++) {
    if (!STATIONERY_INDEX.has(normalized[i])) {
      canPack6 = false;
      break;
    }
  }

  if (canPack6) {
    const charCount = normalized.length;
    const byteCount = Math.ceil((charCount * 6) / 8);
    const packed = new Uint8Array(byteCount);
    let bitPos = 0;

    for (let i = 0; i < charCount; i++) {
      const code = STATIONERY_INDEX.get(normalized[i]) ?? 0;
      for (let b = 5; b >= 0; b--) {
        if ((code >> b) & 1) {
          packed[bitPos >> 3] |= 1 << (7 - (bitPos & 7));
        }
        bitPos++;
      }
    }

    return {
      codec: LETTER_CODEC_PACK6,
      lengthHeader: charCount,
      bytes: xorMaskBytes(packed),
    };
  }

  const utf8 = new TextEncoder().encode(normalized);
  return {
    codec: LETTER_CODEC_UTF8,
    lengthHeader: utf8.length,
    bytes: xorMaskBytes(utf8),
  };
}

function decodeLetterPayload(
  bytes: Uint8Array,
  offset: number
): { letter: string; nextOffset: number } | null {
  if (offset + 3 > bytes.length) return null;

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const codec = view.getUint8(offset);
  const lengthHeader = view.getUint16(offset + 1, false);
  const dataStart = offset + 3;

  if (lengthHeader < 1) return null;

  if (codec === LETTER_CODEC_PACK6) {
    if (lengthHeader > MAX_BOUQUET_LETTER_LENGTH) return null;
    const byteCount = Math.ceil((lengthHeader * 6) / 8);
    if (dataStart + byteCount > bytes.length) return null;

    const unmasked = xorMaskBytes(bytes.subarray(dataStart, dataStart + byteCount));
    let text = '';
    let bitPos = 0;

    for (let i = 0; i < lengthHeader; i++) {
      let code = 0;
      for (let b = 0; b < 6; b++) {
        const bit = (unmasked[bitPos >> 3] >> (7 - (bitPos & 7))) & 1;
        code = (code << 1) | bit;
        bitPos++;
      }
      if (code >= STATIONERY_ALPHABET.length) return null;
      text += STATIONERY_ALPHABET[code];
    }

    const normalized = normalizeBouquetLetter(text);
    if (!normalized) return null;
    return { letter: normalized, nextOffset: dataStart + byteCount };
  }

  if (codec === LETTER_CODEC_UTF8) {
    if (lengthHeader > MAX_BOUQUET_LETTER_LENGTH * 4) return null;
    if (dataStart + lengthHeader > bytes.length) return null;

    const unmasked = xorMaskBytes(bytes.subarray(dataStart, dataStart + lengthHeader));
    try {
      const decoded = new TextDecoder('utf-8', { fatal: true }).decode(unmasked);
      const normalized = normalizeBouquetLetter(decoded);
      if (!normalized) return null;
      return { letter: normalized, nextOffset: dataStart + lengthHeader };
    } catch {
      return null;
    }
  }

  return null;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(token: string): Uint8Array | null {
  if (!token || !/^[A-Za-z0-9_-]+$/.test(token)) {
    return null;
  }
  const base64 = token.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (base64.length % 4)) % 4;
  const padded = base64 + '='.repeat(padLen);
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

function flowerPayloadByteLength(species: SpeciesDefinition): number {
  let len = 5; // speciesId(1) + seed(4)
  for (const def of species.parameters) {
    len += def.kind === 'range' ? 2 : 1;
  }
  return len;
}

function writeFlowerPayload(
  view: DataView,
  offset: number,
  species: SpeciesDefinition,
  state: FlowerState
): number {
  let cursor = offset;
  view.setUint8(cursor++, species.numericId);
  view.setUint32(cursor, state.seed >>> 0, false);
  cursor += 4;

  for (const def of species.parameters) {
    const raw = state.params[def.key] ?? def.default;
    if (def.kind === 'range') {
      const clamped = clamp(raw, def.min, def.max);
      const span = def.max - def.min;
      const norm = span > 0 ? (clamped - def.min) / span : 0;
      const quantized = Math.round(clamp(norm, 0, 1) * 65535);
      view.setUint16(cursor, quantized, false);
      cursor += 2;
    } else {
      const maxIdx = Math.max(0, def.swatches.length - 1);
      const idx = clamp(Math.round(raw), 0, maxIdx);
      view.setUint8(cursor++, idx);
    }
  }
  return cursor;
}

function readFlowerPayload(
  view: DataView,
  offset: number,
  byteLength: number
): { state: FlowerState; nextOffset: number } | null {
  if (offset + 5 > byteLength) return null;

  let cursor = offset;
  const speciesNumericId = view.getUint8(cursor++);
  const species = getSpeciesByNumericId(speciesNumericId);
  if (!species || !species.implemented) return null;

  const payloadBytes = flowerPayloadByteLength(species);
  if (offset + payloadBytes > byteLength) return null;

  const seed = view.getUint32(cursor, false);
  cursor += 4;

  const params: ParameterValues = {};
  for (const def of species.parameters) {
    if (def.kind === 'range') {
      const quantized = view.getUint16(cursor, false);
      cursor += 2;
      const value = def.min + (quantized / 65535) * (def.max - def.min);
      const snapped =
        def.step > 0 ? Math.round((value - def.min) / def.step) * def.step + def.min : value;
      const precision = def.precision ?? 2;
      const rounded = Number(snapped.toFixed(precision));
      params[def.key] = clamp(rounded, def.min, def.max);
    } else {
      const rawIdx = view.getUint8(cursor++);
      const maxIdx = Math.max(0, def.swatches.length - 1);
      params[def.key] = clamp(rawIdx, 0, maxIdx);
    }
  }

  return {
    state: {
      species: species.id,
      seed,
      params,
    },
    nextOffset: cursor,
  };
}

/**
 * Serializes a FlowerState and active shader filter into a compact, deterministic,
 * URL-safe Base64 token.
 * v2 schema: [version=2:u8][filterId:u8][speciesId:u8][seed:u32be][params...] (18 bytes -> 24 chars)
 */
export function encodeFlowerState(
  state: FlowerState,
  filterId: FilterId = DEFAULT_FILTER_ID
): string {
  const species = getSpeciesById(state.species);
  if (!species || !species.implemented) {
    throw new Error(`Cannot encode unknown or unimplemented species: ${state.species}`);
  }

  const totalBytes = 2 + flowerPayloadByteLength(species); // version(1) + filterId(1) + payload
  const buffer = new ArrayBuffer(totalBytes);
  const view = new DataView(buffer);
  view.setUint8(0, FORMAT_VERSION_V2);
  view.setUint8(1, getFilterNumericId(filterId));
  writeFlowerPayload(view, 2, species, state);

  return toBase64Url(new Uint8Array(buffer));
}

/**
 * Decodes and validates a compact `?f=` token into both its FlowerState and shader filterId.
 * Backward-compatible with v1 links (which default cleanly to filterId: 'normal').
 */
export function decodeFlowerPayload(token: string | null | undefined): SharedFlowerPayload | null {
  if (!token) return null;
  const bytes = fromBase64Url(token.trim());
  if (!bytes || bytes.length < 6) return null;

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = view.getUint8(0);

  let filterId: FilterId = DEFAULT_FILTER_ID;
  let payloadOffset = 1;

  if (version === FORMAT_VERSION_V2) {
    if (bytes.length < 7) return null;
    const decodedFilter = getFilterIdByNumericId(view.getUint8(1));
    if (!decodedFilter) return null;
    filterId = decodedFilter;
    payloadOffset = 2;
  } else if (version !== FORMAT_VERSION_V1) {
    return null;
  }

  const parsed = readFlowerPayload(view, payloadOffset, bytes.length);
  if (!parsed || parsed.nextOffset !== bytes.length) return null;

  return {
    flower: parsed.state,
    filterId,
  };
}

export function decodeFlowerPayloadFromSearch(search: string): SharedFlowerPayload | null {
  const query = new URLSearchParams(search);
  const token = query.get(QUERY_PARAM);
  return decodeFlowerPayload(token);
}

/**
 * Decodes a `?f=` token into just its botanical FlowerState (ignoring any exported
 * shader style — used by Bouquet Mode imports so imported flowers inherit the bouquet's style).
 */
export function decodeFlowerToken(token: string | null | undefined): FlowerState | null {
  const payload = decodeFlowerPayload(token);
  return payload ? payload.flower : null;
}

export function decodeFlowerStateFromSearch(search: string): FlowerState | null {
  const payload = decodeFlowerPayloadFromSearch(search);
  return payload ? payload.flower : null;
}

/**
 * Parses a user-pasted flower link in any reasonable form:
 * - Full share URL (`https://example.github.io/flowers/?f=...`)
 * - Query string (`?f=...` or `f=...`)
 * - Raw compact flower token (`Ag...` / `AQ...`)
 *
 * Intentionally returns ONLY the botanical FlowerState (stripping any shader filter)
 * so flowers imported into a bouquet always adopt the bouquet's cohesive visual style.
 */
export function parseFlowerFromUserInput(rawInput: string): FlowerState | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  // 1. Try parsing as full URL (http/https/relative with query)
  try {
    const parsedUrl = new URL(trimmed);
    const token = parsedUrl.searchParams.get(QUERY_PARAM);
    if (token) {
      return decodeFlowerToken(token);
    }
  } catch {
    // Not a full URL; fall through to query string / raw token checks
  }

  // 2. Try extracting ?f= from a partial URL or query fragment
  const qIndex = trimmed.indexOf('?');
  if (qIndex >= 0) {
    const decoded = decodeFlowerStateFromSearch(trimmed.slice(qIndex));
    if (decoded) return decoded;
  }

  if (trimmed.startsWith(`${QUERY_PARAM}=`) || trimmed.includes(`&${QUERY_PARAM}=`)) {
    const decoded = decodeFlowerStateFromSearch(`?${trimmed}`);
    if (decoded) return decoded;
  }

  // 3. Finally try decoding as a raw base64url token
  return decodeFlowerToken(trimmed);
}

export function buildShareUrl(
  state: FlowerState,
  baseUrl: string = window.location.href,
  filterId: FilterId = DEFAULT_FILTER_ID
): string {
  const url = new URL(baseUrl);
  url.search = '';
  url.hash = '';
  url.searchParams.set(QUERY_PARAM, encodeFlowerState(state, filterId));
  return url.toString();
}

/**
 * Serializes an ordered bouquet of FlowerStates, the bouquet's single cohesive
 * shader filter, and an optional letter note into a compact, deterministic,
 * URL-safe Base64 token for `?b=...`.
 * - Without letter (v2): [version=2:u8][filterId:u8][count:u8][flowerPayloads...]
 * - With letter    (v3): [version=3:u8][filterId:u8][count:u8][flowerPayloads...][codec:u8][len:u16be][maskedLetterBytes...]
 */
export function encodeBouquetState(
  flowers: readonly FlowerState[],
  filterId: FilterId = DEFAULT_FILTER_ID,
  letter?: string
): string {
  if (flowers.length < 1 || flowers.length > MAX_BOUQUET_FLOWERS) {
    throw new Error(
      `Bouquet must contain between 1 and ${MAX_BOUQUET_FLOWERS} flowers (received ${flowers.length})`
    );
  }

  const normalizedLetter = normalizeBouquetLetter(letter);
  const letterEncoded = normalizedLetter ? encodeLetterPayload(normalizedLetter) : null;

  const resolved: Array<{ species: SpeciesDefinition; state: FlowerState }> = [];
  let totalBytes = 3; // version(1) + filterId(1) + count(1)

  for (const state of flowers) {
    const species = getSpeciesById(state.species);
    if (!species || !species.implemented) {
      throw new Error(`Cannot encode unknown or unimplemented species: ${state.species}`);
    }
    resolved.push({ species, state });
    totalBytes += flowerPayloadByteLength(species);
  }

  if (letterEncoded) {
    totalBytes += 3 + letterEncoded.bytes.length; // codec(1) + lengthHeader(2) + maskedBytes
  }

  const buffer = new ArrayBuffer(totalBytes);
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  let cursor = 0;

  view.setUint8(cursor++, letterEncoded ? BOUQUET_FORMAT_VERSION_V3 : BOUQUET_FORMAT_VERSION_V2);
  view.setUint8(cursor++, getFilterNumericId(filterId));
  view.setUint8(cursor++, resolved.length);

  for (const item of resolved) {
    cursor = writeFlowerPayload(view, cursor, item.species, item.state);
  }

  if (letterEncoded) {
    view.setUint8(cursor++, letterEncoded.codec);
    view.setUint16(cursor, letterEncoded.lengthHeader, false);
    cursor += 2;
    bytes.set(letterEncoded.bytes, cursor);
    cursor += letterEncoded.bytes.length;
  }

  return toBase64Url(bytes);
}

/**
 * Decodes and validates a compact `?b=` bouquet token into its flowers, unified filterId,
 * and optional attached letter note.
 * Backward-compatible with v1 and v2 bouquet links.
 */
export function decodeBouquetPayload(
  token: string | null | undefined
): SharedBouquetPayload | null {
  if (!token) return null;
  const bytes = fromBase64Url(token.trim());
  if (!bytes || bytes.length < 3) return null;

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let cursor = 0;

  const version = view.getUint8(cursor++);
  let filterId: FilterId = DEFAULT_FILTER_ID;
  const hasLetterSection = version === BOUQUET_FORMAT_VERSION_V3;

  if (version === BOUQUET_FORMAT_VERSION_V2 || version === BOUQUET_FORMAT_VERSION_V3) {
    if (bytes.length < 4) return null;
    const decodedFilter = getFilterIdByNumericId(view.getUint8(cursor++));
    if (!decodedFilter) return null;
    filterId = decodedFilter;
  } else if (version !== BOUQUET_FORMAT_VERSION_V1) {
    return null;
  }

  const count = view.getUint8(cursor++);
  if (count < 1 || count > MAX_BOUQUET_FLOWERS) return null;

  const flowers: FlowerState[] = [];
  for (let i = 0; i < count; i++) {
    const parsed = readFlowerPayload(view, cursor, bytes.length);
    if (!parsed) return null;
    flowers.push(parsed.state);
    cursor = parsed.nextOffset;
  }

  let letter: string | undefined;
  if (hasLetterSection) {
    const parsedLetter = decodeLetterPayload(bytes, cursor);
    if (!parsedLetter) return null;
    letter = parsedLetter.letter;
    cursor = parsedLetter.nextOffset;
  }

  // Reject trailing garbage bytes
  if (cursor !== bytes.length) return null;

  return letter !== undefined
    ? { flowers, filterId, letter }
    : { flowers, filterId };
}

export function decodeBouquetPayloadFromSearch(search: string): SharedBouquetPayload | null {
  const query = new URLSearchParams(search);
  const token = query.get(BOUQUET_QUERY_PARAM);
  return decodeBouquetPayload(token);
}

export function decodeBouquetToken(token: string | null | undefined): FlowerState[] | null {
  const payload = decodeBouquetPayload(token);
  return payload ? payload.flowers : null;
}

export function decodeBouquetStateFromSearch(search: string): FlowerState[] | null {
  const payload = decodeBouquetPayloadFromSearch(search);
  return payload ? payload.flowers : null;
}

export function buildBouquetShareUrl(
  flowers: readonly FlowerState[],
  baseUrl: string = window.location.href,
  filterId: FilterId = DEFAULT_FILTER_ID,
  letter?: string
): string {
  const url = new URL(baseUrl);
  url.search = '';
  url.hash = '';
  url.searchParams.set(BOUQUET_QUERY_PARAM, encodeBouquetState(flowers, filterId, letter));
  return url.toString();
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to legacy textarea copy
    }
  }

  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    ta.style.pointerEvents = 'none';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}
