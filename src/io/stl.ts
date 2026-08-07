import { type TriangleMesh } from '../core/mesh';

/** Encode a mesh as an ASCII STL string. */
export function meshToStlAscii(mesh: TriangleMesh, name = 'shadow-picture'): string {
  const lines: string[] = [`solid ${name}`];
  const triCount = mesh.positions.length / 9;
  for (let t = 0; t < triCount; t++) {
    const off = t * 9;
    // Normal: one entry per vertex; take the first vertex's.
    const nx = mesh.normals[off] ?? 0;
    const ny = mesh.normals[off + 1] ?? 0;
    const nz = mesh.normals[off + 2] ?? 0;
    lines.push(`  facet normal ${fmt(nx)} ${fmt(ny)} ${fmt(nz)}`);
    lines.push('    outer loop');
    for (let v = 0; v < 3; v++) {
      const vx = mesh.positions[off + v * 3] ?? 0;
      const vy = mesh.positions[off + v * 3 + 1] ?? 0;
      const vz = mesh.positions[off + v * 3 + 2] ?? 0;
      lines.push(`      vertex ${fmt(vx)} ${fmt(vy)} ${fmt(vz)}`);
    }
    lines.push('    endloop');
    lines.push('  endfacet');
  }
  lines.push(`endsolid ${name}`);
  return lines.join('\n');
}

function fmt(n: number): string {
  return n.toFixed(6);
}

/**
 * Encode a mesh as a binary STL `ArrayBuffer`.
 *
 * `headerText` (if provided) is written into the 80-byte binary header — a useful
 * place to embed scene metadata (light position, wall size) so the recipient knows
 * how to set up the physical scene. Any prefix of "solid" is replaced to avoid
 * confusing parsers that auto-detect ASCII STL.
 */
export function meshToStlBinary(mesh: TriangleMesh, headerText?: string): ArrayBuffer {
  const triCount = mesh.positions.length / 9;
  const buffer = new ArrayBuffer(84 + triCount * 50);
  const view = new DataView(buffer);
  if (headerText !== undefined && headerText.length > 0) {
    const safe = headerText.replace(/^solid/i, 'binary');
    const encoded = new TextEncoder().encode(safe);
    const headerBytes = new Uint8Array(buffer, 0, 80);
    headerBytes.set(encoded.subarray(0, Math.min(encoded.length, 80)));
  }
  view.setUint32(80, triCount, true);
  let offset = 84;
  for (let t = 0; t < triCount; t++) {
    const off = t * 9;
    view.setFloat32(offset, mesh.normals[off] ?? 0, true);
    view.setFloat32(offset + 4, mesh.normals[off + 1] ?? 0, true);
    view.setFloat32(offset + 8, mesh.normals[off + 2] ?? 0, true);
    for (let v = 0; v < 3; v++) {
      const base = offset + 12 + v * 12;
      view.setFloat32(base, mesh.positions[off + v * 3] ?? 0, true);
      view.setFloat32(base + 4, mesh.positions[off + v * 3 + 1] ?? 0, true);
      view.setFloat32(base + 8, mesh.positions[off + v * 3 + 2] ?? 0, true);
    }
    // Attribute byte count: 2 bytes, zeroed.
    offset += 50;
  }
  return buffer;
}
