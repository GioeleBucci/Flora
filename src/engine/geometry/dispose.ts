import * as THREE from 'three';

function disposeMaterial(
  mat: THREE.Material,
  seenMaterials: Set<THREE.Material>,
  seenTextures: Set<THREE.Texture>
): void {
  if (seenMaterials.has(mat)) return;
  seenMaterials.add(mat);

  const record = mat as unknown as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    const val = record[key];
    if (val && typeof val === 'object' && (val as THREE.Texture).isTexture) {
      const tex = val as THREE.Texture;
      if (!seenTextures.has(tex)) {
        seenTextures.add(tex);
        tex.dispose();
      }
    }
  }
  mat.dispose();
}

/**
 * Recursively disposes every BufferGeometry, Material, and owned Texture
 * inside a Three.js hierarchy so rapid real-time regeneration leaks zero WebGL memory.
 */
export function disposeObject3D(root: THREE.Object3D | null | undefined): void {
  if (!root) return;

  const seenGeometries = new Set<THREE.BufferGeometry>();
  const seenMaterials = new Set<THREE.Material>();
  const seenTextures = new Set<THREE.Texture>();

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry && !seenGeometries.has(mesh.geometry)) {
      seenGeometries.add(mesh.geometry);
      mesh.geometry.dispose();
    }

    if (mesh.material) {
      if (Array.isArray(mesh.material)) {
        for (const mat of mesh.material) {
          disposeMaterial(mat, seenMaterials, seenTextures);
        }
      } else {
        disposeMaterial(mesh.material, seenMaterials, seenTextures);
      }
    }
  });

  if (root.parent) {
    root.parent.remove(root);
  }
  root.clear();
}
