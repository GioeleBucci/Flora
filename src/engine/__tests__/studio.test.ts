import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import {
  buildBezierPatchGeometry,
  evaluateBezierPatchPoint,
  type BezierControlGrid,
} from '../geometry/bezierPatch';
import { disposeObject3D } from '../geometry/dispose';
import { SeededRNG } from '../prng';
import { getDefaultParams, SPECIES_LIST } from '../registry';
import { createOrchidInstance, generateOrchid, orchidSpecies } from '../species/orchid';
import { createRoseInstance, roseSpecies } from '../species/rose';
import { BouquetAssembly } from '../bouquet/BouquetAssembly';
import { computeEllipsoidOverlap, computeObbPenetration } from '../bouquet/bounds';
import { MAX_BOUQUET_FLOWERS } from '../bouquet/layout';
import {
  buildBouquetShareUrl,
  buildShareUrl,
  decodeBouquetPayload,
  decodeBouquetPayloadFromSearch,
  decodeBouquetStateFromSearch,
  decodeBouquetToken,
  decodeFlowerPayloadFromSearch,
  decodeFlowerStateFromSearch,
  decodeFlowerToken,
  encodeBouquetState,
  encodeFlowerState,
  MAX_BOUQUET_LETTER_LENGTH,
  normalizeBouquetLetter,
  parseFlowerFromUserInput,
} from '../../utils/share';
import { createStudioFilters, getNextFilterIndex } from '../../scene/filters';
import { computeAsciiCellSize } from '../../scene/filters/asciiFilter';

describe('SeededRNG determinism', () => {
  it('produces identical sequences for identical seeds and independent forks', () => {
    const a = new SeededRNG(123456);
    const b = new SeededRNG(123456);
    const c = new SeededRNG(654321);

    const seqA = Array.from({ length: 12 }, () => a.next());
    const seqB = Array.from({ length: 12 }, () => b.next());
    const seqC = Array.from({ length: 12 }, () => c.next());

    expect(seqA).toEqual(seqB);
    expect(seqA).not.toEqual(seqC);

    const fork1 = new SeededRNG(42).fork('labellum');
    const fork2 = new SeededRNG(42).fork('labellum');
    const forkOther = new SeededRNG(42).fork('sepal');
    expect(fork1.next()).toBe(fork2.next());
    expect(fork1.next()).not.toBe(forkOther.next());
  });
});

describe('Bicubic Bézier surface patch builder', () => {
  const makeFlatGrid = (): BezierControlGrid => [
    [
      new THREE.Vector3(-1, 0, 0),
      new THREE.Vector3(-0.33, 0, 0),
      new THREE.Vector3(0.33, 0, 0),
      new THREE.Vector3(1, 0, 0),
    ],
    [
      new THREE.Vector3(-1, 0.33, 0),
      new THREE.Vector3(-0.33, 0.33, 0.1),
      new THREE.Vector3(0.33, 0.33, 0.1),
      new THREE.Vector3(1, 0.33, 0),
    ],
    [
      new THREE.Vector3(-1, 0.66, 0),
      new THREE.Vector3(-0.33, 0.66, 0.1),
      new THREE.Vector3(0.33, 0.66, 0.1),
      new THREE.Vector3(1, 0.66, 0),
    ],
    [
      new THREE.Vector3(-1, 1, 0),
      new THREE.Vector3(-0.33, 1, 0),
      new THREE.Vector3(0.33, 1, 0),
      new THREE.Vector3(1, 1, 0),
    ],
  ];

  it('interpolates exact corner control points and computes +Z normals for both original and mirrored patches', () => {
    const grid = makeFlatGrid();
    const p00 = evaluateBezierPatchPoint(grid, 0, 0);
    const p11 = evaluateBezierPatchPoint(grid, 1, 1);
    expect(p00.toArray()).toEqual([-1, 0, 0]);
    expect(p11.toArray()).toEqual([1, 1, 0]);

    const orig = buildBezierPatchGeometry(grid, { uSegments: 8, vSegments: 8 });
    const mirrored = buildBezierPatchGeometry(grid, {
      uSegments: 8,
      vSegments: 8,
      mirrorX: true,
    });

    const origNormals = orig.getAttribute('normal') as THREE.BufferAttribute;
    const mirNormals = mirrored.getAttribute('normal') as THREE.BufferAttribute;

    let sumOrigZ = 0;
    let sumMirZ = 0;
    for (let i = 0; i < origNormals.count; i++) {
      const nz1 = origNormals.getZ(i);
      const nz2 = mirNormals.getZ(i);
      expect(Number.isFinite(nz1)).toBe(true);
      expect(Number.isFinite(nz2)).toBe(true);
      sumOrigZ += nz1;
      sumMirZ += nz2;
    }
    expect(sumOrigZ / origNormals.count).toBeGreaterThan(0.8);
    expect(sumMirZ / mirNormals.count).toBeGreaterThan(0.8);

    orig.dispose();
    mirrored.dispose();
  });
});

describe('All six procedural flower species', () => {
  it('registers all 6 species with exactly 5 range parameters + 1 color palette each', () => {
    expect(SPECIES_LIST).toHaveLength(6);
    for (const species of SPECIES_LIST) {
      expect(species.implemented).toBe(true);
      const ranges = species.parameters.filter((p) => p.kind === 'range');
      const palettes = species.parameters.filter((p) => p.kind === 'palette');
      expect(ranges).toHaveLength(5);
      expect(palettes).toHaveLength(1);
    }
  });

  for (const species of SPECIES_LIST) {
    it(`${species.name}: builds finite geometry, updates in-place with zero reallocation, round-trips ?f=, and disposes cleanly`, () => {
      const defaults = getDefaultParams(species);
      const instance = species.createInstance(defaults, 4207);

      const meshes: THREE.Mesh[] = [];
      const initialGeos = new Map<string, THREE.BufferGeometry>();
      const initialMats = new Map<string, THREE.Material | THREE.Material[]>();
      instance.group.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          meshes.push(m);
          initialGeos.set(m.name, m.geometry);
          initialMats.set(m.name, m.material);
        }
      });

      expect(meshes.length).toBeGreaterThanOrEqual(4);

      // Verify all generated vertices are finite
      for (const mesh of meshes) {
        const pos = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
        for (let i = 0; i < pos.array.length; i++) {
          expect(Number.isFinite(pos.array[i])).toBe(true);
        }
      }

      // Live update every parameter & palette via randomizeParams -> verify 0 geometry/material reallocations
      const nextParams = species.randomizeParams
        ? species.randomizeParams(9001)
        : { ...defaults, colorPalette: 2 };
      instance.update(nextParams, 9001);

      for (const mesh of meshes) {
        expect(mesh.geometry).toBe(initialGeos.get(mesh.name));
        expect(mesh.material).toBe(initialMats.get(mesh.name));
      }

      // Compact ?f= share codec round-trip
      const state = { species: species.id, seed: 9001, params: nextParams };
      const token = encodeFlowerState(state);
      expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
      expect(token.length).toBeLessThanOrEqual(24);
      const url = buildShareUrl(state, 'https://example.github.io/flower-studio/');
      const decoded = decodeFlowerStateFromSearch(new URL(url).search);
      expect(decoded).not.toBeNull();
      expect(decoded!.species).toBe(species.id);
      expect(decoded!.seed).toBe(9001);
      expect(decoded!.params).toEqual(nextParams);

      // Verify clean GPU disposal
      const uniqueGeos = new Set(meshes.map((m) => m.geometry));
      const uniqueMats = new Set<THREE.Material>();
      for (const m of meshes) {
        if (Array.isArray(m.material)) {
          m.material.forEach((mat) => uniqueMats.add(mat));
        } else {
          uniqueMats.add(m.material);
        }
      }
      const geoSpies = Array.from(uniqueGeos).map((g) => vi.spyOn(g, 'dispose'));
      const matSpies = Array.from(uniqueMats).map((m) => vi.spyOn(m, 'dispose'));

      instance.dispose();

      geoSpies.forEach((s) => expect(s).toHaveBeenCalledTimes(1));
      matSpies.forEach((s) => expect(s).toHaveBeenCalledTimes(1));
    });
  }
});

describe('Orchid dirty-organ live update performance & determinism', () => {
  it('surgically updates only dirty organs, matches cold generation bit-for-bit, and sustains fast live drags', () => {
    const defaults = getDefaultParams(orchidSpecies);
    const instance = createOrchidInstance(defaults, 4207);

    const meshByName = new Map<string, THREE.Mesh>();
    instance.group.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        meshByName.set(obj.name, obj as THREE.Mesh);
      }
    });

    const posVersion = (name: string) =>
      (meshByName.get(name)!.geometry.getAttribute('position') as THREE.BufferAttribute).version;
    const colVersion = (name: string) =>
      (meshByName.get(name)!.geometry.getAttribute('color') as THREE.BufferAttribute).version;

    // Lateral Petal Width touches only the 2 lateral petals; sepals, labellum, stem untouched
    const sepalBefore = posVersion('orchid-dorsal-sepal');
    const labellumBefore = posVersion('orchid-labellum');
    const stemBefore = posVersion('orchid-stem');
    const petalBefore = posVersion('orchid-lateral-petal-right');
    instance.update({ ...defaults, lateralPetalWidth: 1.44 }, 4207);
    expect(posVersion('orchid-lateral-petal-right')).toBeGreaterThan(petalBefore);
    expect(posVersion('orchid-dorsal-sepal')).toBe(sepalBefore);
    expect(posVersion('orchid-labellum')).toBe(labellumBefore);
    expect(posVersion('orchid-stem')).toBe(stemBefore);

    // Color Palette updates only vertex colors & uniforms (0 position recomputations)
    const petalPosBefore = posVersion('orchid-lateral-petal-right');
    const petalColBefore = colVersion('orchid-lateral-petal-right');
    const targetParams = { ...defaults, lateralPetalWidth: 1.44, colorPalette: 2 };
    instance.update(targetParams, 4207);
    expect(posVersion('orchid-lateral-petal-right')).toBe(petalPosBefore);
    expect(colVersion('orchid-lateral-petal-right')).toBeGreaterThan(petalColBefore);

    // Bit-identical match vs cold generateOrchid()
    const fresh = generateOrchid(targetParams, 4207);
    const freshPetal = fresh.getObjectByName('orchid-lateral-petal-right') as THREE.Mesh;
    const livePetal = meshByName.get('orchid-lateral-petal-right')!;
    expect(
      Array.from((livePetal.geometry.getAttribute('position') as THREE.BufferAttribute).array)
    ).toEqual(
      Array.from((freshPetal.geometry.getAttribute('position') as THREE.BufferAttribute).array)
    );

    // Benchmark 50 consecutive live slider drags
    const start = performance.now();
    for (let i = 0; i < 50; i++) {
      instance.update(
        { ...targetParams, lateralPetalWidth: 0.7 + (i / 50) * 0.8 },
        4207
      );
    }
    const avgMs = (performance.now() - start) / 50;
    expect(avgMs).toBeLessThan(8);

    instance.dispose();
    disposeObject3D(fresh);
  });
});

describe('Rose continuous spiral model & receptacle attachment invariant', () => {
  it('keeps every petal basal claw physically anchored inside the rose hip across all layer counts and openness extremes', () => {
    const defaults = getDefaultParams(roseSpecies);
    const instance = createRoseInstance(defaults, 4207);

    const petalsMesh = instance.group.getObjectByName('rose-petals') as THREE.Mesh;
    const hipMesh = instance.group.getObjectByName('rose-receptacle') as THREE.Mesh;
    expect(petalsMesh).toBeTruthy();
    expect(hipMesh).toBeTruthy();

    const configs = [
      { ...defaults, petalLayers: 4, bloomOpenness: 1.0, petalSize: 1.38, curlIntensity: 1.25 },
      { ...defaults, petalLayers: 4, bloomOpenness: 0.05, petalSize: 0.72, curlIntensity: 0.1 },
      { ...defaults, petalLayers: 5, bloomOpenness: 0.85, petalSize: 1.15, curlIntensity: 0.95 },
      { ...defaults, petalLayers: 6, bloomOpenness: 0.44, petalSize: 1.04, curlIntensity: 0.72 },
      { ...defaults, petalLayers: 7, bloomOpenness: 1.0, petalSize: 1.38, curlIntensity: 1.25 },
      { ...defaults, petalLayers: 9, bloomOpenness: 0.55, petalSize: 1.15, curlIntensity: 0.95 },
      { ...defaults, petalLayers: 9, bloomOpenness: 1.0, petalSize: 1.38, curlIntensity: 1.25 },
    ];

    const uStride = 13;
    const vStride = 12;
    const vertsPerPetal = uStride * vStride;
    const indicesPerPetal = 12 * 11 * 6;

    for (const cfg of configs) {
      instance.update(cfg, 4207);

      // Measure actual receptacle outer radius from hip geometry
      const hipPos = hipMesh.geometry.getAttribute('position') as THREE.BufferAttribute;
      let hipMaxR = 0;
      for (let i = 0; i < hipPos.count; i++) {
        const r = Math.hypot(hipPos.getX(i), hipPos.getZ(i));
        if (r > hipMaxR) hipMaxR = r;
      }

      const activePetals = petalsMesh.geometry.drawRange.count / indicesPerPetal;
      expect(activePetals).toBeGreaterThanOrEqual(18);

      const pos = petalsMesh.geometry.getAttribute('position') as THREE.BufferAttribute;
      for (let p = 0; p < activePetals; p++) {
        const baseVert = p * vertsPerPetal;
        // Every vertex along the petal basal claw (iv = 0, iu = 0..12) must sit inside the hip rim
        for (let iu = 0; iu < uStride; iu++) {
          const x = pos.getX(baseVert + iu);
          const y = pos.getY(baseVert + iu);
          const z = pos.getZ(baseVert + iu);
          const r = Math.hypot(x, z);
          expect(r).toBeLessThan(hipMaxR * 0.96);
          expect(y).toBeGreaterThanOrEqual(-0.04);
          expect(y).toBeLessThanOrEqual(0.06);
        }
      }
    }

    // Verify fast real-time slider drags across 50 consecutive updates
    const start = performance.now();
    for (let i = 0; i < 50; i++) {
      instance.update(
        {
          ...defaults,
          petalLayers: 6,
          bloomOpenness: 0.05 + (i / 50) * 0.95,
          curlIntensity: 0.2 + (i / 50) * 1.0,
        },
        4207
      );
    }
    const avgMs = (performance.now() - start) / 50;
    expect(avgMs).toBeLessThan(8);

    instance.dispose();
  });
});

describe('Share URL clamping & invalid payload fallback', () => {
  it('clamps out-of-range values and rejects corrupted/missing tokens', () => {
    const clampedToken = encodeFlowerState({
      species: 'orchid',
      seed: 7,
      params: {
        lateralPetalWidth: 99,
        sepalLength: -5,
        labellumSize: 1.0,
        labellumCurvature: 1.0,
        overallSymmetry: 1.0,
        colorPalette: 99,
      },
    });
    const decoded = decodeFlowerToken(clampedToken);
    expect(decoded).not.toBeNull();
    expect(decoded!.params.lateralPetalWidth).toBe(1.55);
    expect(decoded!.params.sepalLength).toBe(0.68);
    expect(decoded!.params.colorPalette).toBe(5);

    expect(decodeFlowerToken(null)).toBeNull();
    expect(decodeFlowerToken('')).toBeNull();
    expect(decodeFlowerToken('not!valid!base64')).toBeNull();
    expect(decodeFlowerToken('AAAA')).toBeNull();
    expect(decodeFlowerStateFromSearch('')).toBeNull();
    expect(decodeFlowerStateFromSearch('?f=corrupted_token_xyz')).toBeNull();
  });
});

describe('Studio visual filter registry & cycling', () => {
  it('defaults to normal, cycles through ascii, etch, and film, and wraps cleanly', () => {
    const filters = createStudioFilters();
    expect(filters.map((f) => f.label)).toEqual(['normal', 'ascii', 'etch', 'film']);

    let idx = 0;
    expect(filters[idx].label).toBe('normal');
    idx = getNextFilterIndex(idx, filters.length);
    expect(filters[idx].label).toBe('ascii');
    idx = getNextFilterIndex(idx, filters.length);
    expect(filters[idx].label).toBe('etch');
    idx = getNextFilterIndex(idx, filters.length);
    expect(filters[idx].label).toBe('film');
    idx = getNextFilterIndex(idx, filters.length);
    expect(filters[idx].label).toBe('normal');

    // Verify N=10 filter cycle takes exactly 10 clicks to return to index 0
    let multiIdx = 0;
    for (let click = 1; click < 10; click++) {
      multiIdx = getNextFilterIndex(multiIdx, 10);
      expect(multiIdx).toBe(click);
    }
    multiIdx = getNextFilterIndex(multiIdx, 10);
    expect(multiIdx).toBe(0);

    filters.forEach((f) => f.dispose?.());
  });

  it('increases ASCII character density smoothly as camera distance zooms out while staying readable', () => {
    const close = computeAsciiCellSize(3.2, 2);
    const mid = computeAsciiCellSize(6.2, 2);
    const far = computeAsciiCellSize(13.5, 2);
    const veryFar = computeAsciiCellSize(20.0, 2);

    // Zooming out produces smaller cells -> more characters across the viewport
    expect(close.width).toBeGreaterThan(mid.width);
    expect(mid.width).toBeGreaterThan(far.width);
    expect(far.width).toBeGreaterThan(veryFar.width);

    // Physical pixel floor prevents unreadable sub-pixel noise even on 1x displays
    const farDpr1 = computeAsciiCellSize(18.0, 1);
    expect(farDpr1.width).toBeGreaterThanOrEqual(2.9);
    expect(farDpr1.height / farDpr1.width).toBeCloseTo(7.8 / 5.0, 3);
  });
});

describe('Bouquet Mode: 3D bounding-box packing solver, URL parser, and ?b= share codec', () => {
  it('starts empty, packs heterogeneous species with zero overlap, stays deterministic, and disposes cleanly', () => {
    const bouquet = new BouquetAssembly();
    expect(bouquet.getCommittedCount()).toBe(0);
    expect(bouquet.hasAnyFlower()).toBe(false);

    // Stage and re-roll the same species in-place before committing
    const sunflower = SPECIES_LIST[0];
    const stagedA = {
      species: sunflower.id,
      seed: 101,
      params: sunflower.randomizeParams!(101),
    };
    const stagedB = {
      species: sunflower.id,
      seed: 202,
      params: sunflower.randomizeParams!(202),
    };
    expect(bouquet.setStagedFlower(stagedA)).toBe(true);
    expect(bouquet.getCommittedCount()).toBe(0);
    expect(bouquet.getStagedState()?.seed).toBe(101);

    expect(bouquet.setStagedFlower(stagedB)).toBe(true);
    expect(bouquet.getStagedState()?.seed).toBe(202);
    expect(bouquet.commitStagedFlower()).toBe(true);
    expect(bouquet.getCommittedCount()).toBe(1);
    expect(bouquet.getStagedState()).toBeNull();

    // Commit 8 more flowers across all 6 species (9 flowers total)
    const recipe = [stagedB];
    for (let i = 0; i < 8; i++) {
      const sp = SPECIES_LIST[(i + 1) % SPECIES_LIST.length];
      const seed = 300 + i * 77;
      const flowerState = {
        species: sp.id,
        seed,
        params: sp.randomizeParams!(seed),
      };
      recipe.push(flowerState);
      expect(bouquet.setStagedFlower(flowerState)).toBe(true);
      expect(bouquet.commitStagedFlower()).toBe(true);
    }

    expect(bouquet.getCommittedCount()).toBe(9);

    // Verify EVERY pair of placed blooms has zero rounded-OBB overlap (minimal clipping/z-fighting)
    const placements = bouquet.getPlacements(false);
    expect(placements).toHaveLength(9);
    for (let i = 0; i < placements.length; i++) {
      for (let j = i + 1; j < placements.length; j++) {
        const sat = computeObbPenetration(placements[i].obb, placements[j].obb, 0.05);
        const ellip = computeEllipsoidOverlap(placements[i].obb, placements[j].obb, 0.05);
        const effectiveOverlap = Math.min(sat, ellip);
        expect(effectiveOverlap).toBeLessThanOrEqual(0.01);
      }
    }

    // Verify determinism: reconstructing from the same recipe yields identical transforms
    const replay = new BouquetAssembly();
    for (const f of recipe) {
      expect(replay.addCommittedFlower(f)).toBe(true);
    }
    const replayPlacements = replay.getPlacements(false);
    for (let i = 0; i < placements.length; i++) {
      expect(replayPlacements[i].headOrigin.distanceTo(placements[i].headOrigin)).toBeLessThan(1e-5);
      expect(replayPlacements[i].headQuaternion.angleTo(placements[i].headQuaternion)).toBeLessThan(1e-5);
    }

    // Verify clean GPU disposal on bouquet teardown
    const geos = new Set<THREE.BufferGeometry>();
    bouquet.group.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        geos.add((obj as THREE.Mesh).geometry);
      }
    });
    const geoSpies = Array.from(geos).map((g) => vi.spyOn(g, 'dispose'));
    bouquet.dispose();
    replay.dispose();
    geoSpies.forEach((spy) => expect(spy).toHaveBeenCalledTimes(1));
  });

  it('parses pasted single-flower URLs and round-trips compact ?b= bouquet links with strict validation', () => {
    const flowers = SPECIES_LIST.map((sp, idx) => {
      const seed = 1000 + idx * 1337;
      return {
        species: sp.id,
        seed,
        params: sp.randomizeParams!(seed),
      };
    });

    // Test pasted URL parsing in full URL, query-only, and raw token forms
    const singleUrl = buildShareUrl(flowers[3], 'https://example.github.io/flower-studio/');
    const singleToken = encodeFlowerState(flowers[3]);
    expect(parseFlowerFromUserInput(singleUrl)).toEqual(flowers[3]);
    expect(parseFlowerFromUserInput(`?f=${singleToken}`)).toEqual(flowers[3]);
    expect(parseFlowerFromUserInput(singleToken)).toEqual(flowers[3]);
    expect(parseFlowerFromUserInput('https://example.com/?f=bad_token')).toBeNull();
    expect(parseFlowerFromUserInput('')).toBeNull();

    // Test full ?b= bouquet serialization round-trip
    const bouquetToken = encodeBouquetState(flowers);
    expect(bouquetToken).toMatch(/^[A-Za-z0-9_-]+$/);
    const bouquetUrl = buildBouquetShareUrl(flowers, 'https://example.github.io/flower-studio/');
    const decoded = decodeBouquetStateFromSearch(new URL(bouquetUrl).search);
    expect(decoded).toEqual(flowers);

    // Verify 15-flower max cap token stays compact and valid
    const fullBouquet = Array.from({ length: MAX_BOUQUET_FLOWERS }, (_, i) => flowers[i % flowers.length]);
    const fullToken = encodeBouquetState(fullBouquet);
    expect(fullToken.length).toBeLessThanOrEqual(340);
    expect(decodeBouquetToken(fullToken)).toEqual(fullBouquet);

    // Reject corrupted, empty, or truncated bouquet tokens
    expect(decodeBouquetToken(null)).toBeNull();
    expect(decodeBouquetToken('')).toBeNull();
    expect(decodeBouquetToken('corrupted!!')).toBeNull();
    expect(decodeBouquetToken(bouquetToken.slice(0, -4))).toBeNull();
    expect(decodeBouquetStateFromSearch('?b=AAAA')).toBeNull();
  });

  it('exports active shader style in ?f= and ?b= URLs, preserves v1 compatibility, and disregards imported flower style in bouquets', () => {
    const orchid = SPECIES_LIST[3];
    const rose = SPECIES_LIST[2];
    const orchidState = {
      species: orchid.id,
      seed: 4242,
      params: orchid.randomizeParams!(4242),
    };
    const roseState = {
      species: rose.id,
      seed: 7777,
      params: rose.randomizeParams!(7777),
    };

    // Single flower exported in ASCII mode round-trips both flower and 'ascii' filterId
    const asciiFlowerUrl = buildShareUrl(
      orchidState,
      'https://example.github.io/flower-studio/',
      'ascii'
    );
    const decodedSingle = decodeFlowerPayloadFromSearch(new URL(asciiFlowerUrl).search);
    expect(decodedSingle).toEqual({
      flower: orchidState,
      filterId: 'ascii',
    });

    // Importing an ASCII-exported flower URL into a bouquet strips its filter style, returning only FlowerState
    const importedForBouquet = parseFlowerFromUserInput(asciiFlowerUrl);
    expect(importedForBouquet).toEqual(orchidState);
    expect('filterId' in (importedForBouquet as object)).toBe(false);

    // Bouquet exported in ASCII mode round-trips all flowers with a single cohesive 'ascii' filterId
    const asciiBouquetUrl = buildBouquetShareUrl(
      [orchidState, roseState],
      'https://example.github.io/flower-studio/',
      'ascii'
    );
    const decodedBouquet = decodeBouquetPayloadFromSearch(new URL(asciiBouquetUrl).search);
    expect(decodedBouquet).toEqual({
      flowers: [orchidState, roseState],
      filterId: 'ascii',
    });

    // Etch and Film styles also round-trip cleanly in ?f= and ?b= URLs
    const etchFlowerUrl = buildShareUrl(
      roseState,
      'https://example.github.io/flower-studio/',
      'etch'
    );
    expect(decodeFlowerPayloadFromSearch(new URL(etchFlowerUrl).search)).toEqual({
      flower: roseState,
      filterId: 'etch',
    });

    const filmBouquetUrl = buildBouquetShareUrl(
      [orchidState, roseState],
      'https://example.github.io/flower-studio/',
      'film'
    );
    expect(decodeBouquetPayloadFromSearch(new URL(filmBouquetUrl).search)).toEqual({
      flowers: [orchidState, roseState],
      filterId: 'film',
    });

    // Backward compatibility: v1 links (captured before v2 filter header) still decode as 'normal'
    const legacyV1Flower = decodeFlowerPayloadFromSearch('?f=AQNQP7nMNguDH5ZmQACZmQQ');
    expect(legacyV1Flower).not.toBeNull();
    expect(legacyV1Flower!.filterId).toBe('normal');
    expect(legacyV1Flower!.flower.species).toBe('orchid');

    const legacyV1Bouquet = decodeBouquetPayloadFromSearch(
      '?b=AQcCQ-e40wAAui7MzHCjsdoAAC7a3Wbh4Y3WxTB93SwAAAFBGdZcTABouk8tfScZmgQEwDFL07UrPiw4UqZmsKMEBfrOreDnni-LdmZb3EAAAgKqutxfqqqLosYego9DXgIDUD-5zDYLgx-WZkAAmZkE'
    );
    expect(legacyV1Bouquet).not.toBeNull();
    expect(legacyV1Bouquet!.filterId).toBe('normal');
    expect(legacyV1Bouquet!.flowers).toHaveLength(7);
  });

  it('compactly embeds and validates optional bouquet letter notes in ?b= URLs', () => {
    const roseState = {
      species: roseSpecies.id,
      seed: 1991,
      params: getDefaultParams(roseSpecies),
    };
    const orchidState = {
      species: orchidSpecies.id,
      seed: 2026,
      params: getDefaultParams(orchidSpecies),
    };

    // Empty or whitespace-only letters emit the exact same compact v2 token with no letter field
    const baseToken = encodeBouquetState([roseState], 'ascii');
    const blankToken = encodeBouquetState([roseState], 'ascii', '   \n\t  ');
    expect(blankToken).toBe(baseToken);
    expect(decodeBouquetPayload(blankToken)?.letter).toBeUndefined();

    // Multiline stationery English note packs tightly with 6-bit codec & masks plaintext in the URL
    const note = "If I could give you one thing,\nI'd let you see yourself\nthe way I do.";
    const letterUrl = buildBouquetShareUrl(
      [roseState, orchidState],
      'https://example.github.io/Flora/',
      'ascii',
      note
    );
    const letterToken = new URL(letterUrl).searchParams.get('b')!;
    expect(letterToken.includes('give')).toBe(false);
    expect(letterToken.length).toBeLessThan(180);

    const decoded = decodeBouquetPayloadFromSearch(new URL(letterUrl).search);
    expect(decoded).toEqual({
      flowers: [roseState, orchidState],
      filterId: 'ascii',
      letter: note,
    });

    // Full Unicode + accented Italian + emoji note automatically selects UTF-8 codec losslessly
    const unicodeNote = 'Per te, sempre ❤️\nUn piccolo bouquet 🌹 (2026)';
    const unicodeUrl = buildBouquetShareUrl(
      [roseState],
      'https://example.github.io/Flora/',
      'film',
      unicodeNote
    );
    const decodedUnicode = decodeBouquetPayloadFromSearch(new URL(unicodeUrl).search);
    expect(decodedUnicode).toEqual({
      flowers: [roseState],
      filterId: 'film',
      letter: unicodeNote,
    });

    // Over-long text is safely clamped to MAX_BOUQUET_LETTER_LENGTH and control chars stripped
    const noisyLong = `\u0007${'a'.repeat(MAX_BOUQUET_LETTER_LENGTH + 40)}\u0000`;
    expect(normalizeBouquetLetter(noisyLong)).toHaveLength(MAX_BOUQUET_LETTER_LENGTH);
    const cappedToken = encodeBouquetState([roseState], 'normal', noisyLong);
    expect(decodeBouquetPayload(cappedToken)?.letter).toHaveLength(MAX_BOUQUET_LETTER_LENGTH);

    // Corrupted/truncated v3 letter tokens fail safely to null
    expect(decodeBouquetPayload(letterToken.slice(0, -4))).toBeNull();
  });
});
