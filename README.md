<div align="center">

# Flora

**A minimal, browser-based generative 3D botanical studio.**

Every stem, petal, sepal, stamen, and bouquet is synthesized mathematically in real time with WebGL — zero stock 3D models, zero static flower textures, zero backend.

[Open Live Studio](https://gioelebucci.github.io/Flora/) · [Spin This Bouquet Live](https://gioelebucci.github.io/Flora/?b=AgAIAgAAEG_MzIuil19XCm58AAQAAAwlehd8V1Hra4VuFAAAAAAHMnh4g3Vus4zMeAAAAwAAFY2FsHaieZl5mfCjAAIAACJ1mZlsm6S6a4Vz3wEBAAAKmof_g-CJPEccXCkDBQAAGPaGGIOocACwMFwpAgEAABzth_-D4Ik8RxxcKQI)

<br />

<img src="docs/media/spinning-bouquet.gif" alt="Spinning 3D procedural bouquet of eight flowers spanning all six species" width="480" />

</div>

---

## Studio Mode

Flora is designed as a quiet, dark-studio generative art instrument. The 3D bloom occupies the viewport under balanced 3-point lighting and procedural softbox reflections, anchored above a low-profile control dock where every slider deforms the live geometry in place.

<p align="center">
  <img src="docs/media/studio-rose.png" alt="Flora Studio Mode showing a procedurally generated Velvet Crimson Rose above the minimal parameter dock" width="100%" />
</p>

- **Real-time parametric sculpting** — Five species-specific structural sliders plus six botanical color palettes per flower, updated in place with zero geometry/material reallocations and zero shader recompiles.
- **Deterministic seeding** — Powered by a seeded PRNG (`SeededRNG`): adjusting a slider smoothly deforms the current bloom without random jitter, and any `(species, seed, params)` tuple reproduces the exact same flower.
- **Preserved inspection framing** — Smooth damped `OrbitControls` with subtle idle rotation that pauses during interaction and preserves your zoom level when switching species.

---

## Six Procedural Species

Each species uses its own dedicated mathematical construction rather than sharing a single generic radial loop:

| Species | Mathematical Technique | Interactive Controls (+ 6 Palettes) |
| :--- | :--- | :--- |
| **Sunflower** | Golden-angle phyllotaxis seed disk (`InstancedMesh`) + multi-ring parametric ray florets | Petal Count · Petal Length · Petal Width · Petal Curvature · Center Radius |
| **Tulip** | Six individual parametric curved goblet surfaces (3 inner, 3 outer whorls) + clasping foliage | Petal Length · Petal Width · Cup Depth · Bloom Openness · Tip Shape |
| **Rose** | Continuous rose-centered cylindrical spiral shells (4–9 layers, 18–60 petals) with arc-length tangent-angle spine integration & urn receptacle anchoring | Petal Layers · Petal Size · Curl Intensity · Edge Ruffling · Bloom Openness |
| **Orchid** | Asymmetric bicubic Bézier surface patches for dorsal/lateral sepals, broad lateral petals, folded sculptural labellum, and central column | Lateral Petal Width · Sepal Length · Labellum Size · Labellum Curvature · Overall Symmetry |
| **Stargazer** | Sculpted 6-tepal recurved lily perianth (3 inner, 3 outer) with raised papillose spots, nectar groove, arching stamens, and trilobed stigma | Tepal Length · Tepal Width · Tepal Recurve · Edge Ruffling · Bloom Openness |
| **Chrysanthemum** | Dense multi-tier concentric instancing of curled narrow florets with organic irregularity | Total Petals · Petal Length · Petal Width · Curl Intensity · Irregularity |

---

## Bouquet Mode

Switch to **Bouquet Mode** from the top-left toggle to compose hand-tied 3D arrangements of up to 15 flowers:

- **Stage, re-roll, or import** — Click any species icon in the lower dock to preview a freshly seeded bloom (re-click to re-roll before committing), or paste any single-flower `?f=` share URL to bring a custom creation into the bouquet.
- **Collision-free 3D dome packing** — A deterministic sequential solver measures each bloom's exact 3D bounding box and combines 3D Oriented Bounding Box (SAT) + rounded-ellipsoid clearance checks to nest heterogeneous species tightly without petal clipping.
- **Hand-tied stems & unified styling** — Smooth curved stems converge cleanly into a matte wrapped grip, and imported flowers automatically adopt the bouquet's active visual filter so the whole arrangement stays cohesive.

---

## Real-Time WebGL Post-Processing Filters

Cycle through four pure-WebGL GPU filters from the top-right pill button:

- **`normal`** — Physically shaded dark-studio render (`MeshPhysicalMaterial` sheen, subtle radiating micro-venation, and backlit thin-petal subsurface glow).
- **`ascii`** — High-density glyph-atlas rasterizer mapping luminance and color onto a fine character grid.
- **`etch`** — Dark-ground silverpoint / copperplate botanical engraving using Sobel edge contours, nib wobble, form-warped cross-hatching, and stippling.
- **`film`** — Warm vintage 35mm analog film with halation, subtle lens chromatic aberration, organic multi-scale grain, intermittent vertical scratches, and dust flecks.

---

## Compact URL Sharing & Viewer Mode

Clicking **Share** encodes the full creation—species, seed, quantized parameters, and active visual filter—into a single compact, URL-safe Base64 query parameter:

- **Single flower (`?f=...`)** — Encodes a complete flower in ~24 URL-safe characters.
- **Bouquet (`?b=...`)** — Packs an ordered 1–15 flower arrangement and its unified filter into one deterministic link.
- **Zero-chrome Viewer Mode** — Opening a shared `?f=` or `?b=` link hides all editing chrome and centers the flower or bouquet in the full viewport with interactive orbit, zoom, and idle rotation. Invalid or corrupted tokens fall back gracefully to Studio Mode.

---

## Tech Stack & Architecture

- **Core**: [Vite](https://vite.dev/) + TypeScript + [Three.js](https://threejs.org/) (`WebGLRenderer` only — no WebGPU/TSL, no framework overhead).
- **Memory hygiene**: Persistent materials and in-place `BufferGeometry` mutations during live edits, with explicit `.dispose()` cleanup whenever species or bouquets are swapped.
- **Static deployment**: Configured with relative asset paths (`base: './'`) and query-parameter routing for zero-config hosting on GitHub Pages via [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml).

```text
src/
├── engine/
│   ├── bouquet/          # 3D OBB bounds, deterministic dome packer, BouquetAssembly
│   ├── geometry/         # Parametric surfaces, Bézier patches, botanical shader, stems, disposal
│   └── species/          # Dedicated modules + palettes for all 6 species
├── scene/
│   ├── StudioScene.ts    # WebGLRenderer, 3-point lighting, procedural PMREM softboxes, OrbitControls
│   └── filters/          # Pure-WebGL normal, ascii, etch, and film post-processing passes
├── ui/                   # Minimal dark studio dock, bouquet dock, mode & filter controls
└── utils/
    └── share.ts          # Compact binary v2 ?f= and ?b= URL codecs (v1 backward-compatible)
```

---

## Getting Started

```bash
# Install dependencies
npm install

# Start the local development server
npm run dev

# Run the unit test suite (determinism, geometry invariants, packing, share codecs)
npm test

# Type-check and build the static dist/ bundle
npm run build
```

---

## Deployment

Every push to `main` runs `npm ci`, `npm test`, and `npm run build`, then publishes the self-contained static `dist/` directory to GitHub Pages via [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml).
