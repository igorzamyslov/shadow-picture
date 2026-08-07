import { describe, it, expect } from 'vitest';
import { meshToStlAscii, meshToStlBinary } from './stl';
import { type TriangleMesh } from '../core/mesh';

const oneTriangle: TriangleMesh = {
  positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
  normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
};

describe('meshToStlAscii', () => {
  it('emits a single facet with three vertices for a one-triangle mesh', () => {
    const stl = meshToStlAscii(oneTriangle, 'test');
    expect(stl).toContain('solid test');
    expect(stl).toContain('endsolid test');
    expect(stl).toMatch(/facet normal 0\.000000 0\.000000 1\.000000/);
    expect(stl).toMatch(/vertex 0\.000000 0\.000000 0\.000000/);
    expect(stl).toMatch(/vertex 1\.000000 0\.000000 0\.000000/);
    expect(stl).toMatch(/vertex 0\.000000 1\.000000 0\.000000/);
    expect(stl.match(/facet normal/g)?.length).toBe(1);
  });

  it('handles empty mesh', () => {
    const empty: TriangleMesh = { positions: new Float32Array(), normals: new Float32Array() };
    const stl = meshToStlAscii(empty);
    expect(stl).toContain('solid shadow-picture');
    expect(stl).toContain('endsolid shadow-picture');
    expect(stl.match(/facet/g)).toBeNull();
  });
});

describe('meshToStlBinary', () => {
  it('produces a buffer of 84 + 50 * triangles bytes', () => {
    const buf = meshToStlBinary(oneTriangle);
    expect(buf.byteLength).toBe(84 + 50);
  });

  it('writes triangle count at offset 80 as little-endian uint32', () => {
    const buf = meshToStlBinary(oneTriangle);
    const view = new DataView(buf);
    expect(view.getUint32(80, true)).toBe(1);
  });

  it('round-trips vertex positions through the binary buffer', () => {
    const buf = meshToStlBinary(oneTriangle);
    const view = new DataView(buf);
    // First triangle: offset 84, normal at 84..96, then vertices.
    expect(view.getFloat32(84, true)).toBeCloseTo(0); // normal x
    expect(view.getFloat32(88, true)).toBeCloseTo(0); // normal y
    expect(view.getFloat32(92, true)).toBeCloseTo(1); // normal z
    // First vertex at offset 96.
    expect(view.getFloat32(96, true)).toBeCloseTo(0);
    expect(view.getFloat32(100, true)).toBeCloseTo(0);
    expect(view.getFloat32(104, true)).toBeCloseTo(0);
    // Second vertex at 108.
    expect(view.getFloat32(108, true)).toBeCloseTo(1);
    expect(view.getFloat32(112, true)).toBeCloseTo(0);
    expect(view.getFloat32(116, true)).toBeCloseTo(0);
    // Third vertex at 120.
    expect(view.getFloat32(120, true)).toBeCloseTo(0);
    expect(view.getFloat32(124, true)).toBeCloseTo(1);
    expect(view.getFloat32(128, true)).toBeCloseTo(0);
    // Attribute count at 132 (two zero bytes).
    expect(view.getUint16(132, true)).toBe(0);
  });

  it('handles empty mesh (header + 0 triangles)', () => {
    const empty: TriangleMesh = { positions: new Float32Array(), normals: new Float32Array() };
    const buf = meshToStlBinary(empty);
    expect(buf.byteLength).toBe(84);
    expect(new DataView(buf).getUint32(80, true)).toBe(0);
  });

  it('writes the header text into the first 80 bytes', () => {
    const buf = meshToStlBinary(oneTriangle, 'L=(40,40,140) W=100x100');
    const header = new TextDecoder().decode(new Uint8Array(buf, 0, 80));
    expect(header.startsWith('L=(40,40,140) W=100x100')).toBe(true);
  });

  it('rewrites a "solid"-prefixed header so binary parsers stay reliable', () => {
    const buf = meshToStlBinary(oneTriangle, 'solid actually-binary');
    const header = new TextDecoder().decode(new Uint8Array(buf, 0, 80));
    expect(header.startsWith('solid')).toBe(false);
    expect(header.startsWith('binary')).toBe(true);
  });

  it('truncates overlong headers to 80 bytes', () => {
    const buf = meshToStlBinary(oneTriangle, 'x'.repeat(200));
    const view = new DataView(buf);
    // Triangle count must still be at offset 80, unaffected by the header.
    expect(view.getUint32(80, true)).toBe(1);
  });
});
