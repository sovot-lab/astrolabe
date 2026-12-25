/**
 * A dynamic vertex buffer with a copy of its contents, so each frame uploads only the span that differs.
 * Overlay geometry is mostly static between frames; only the chevron vertices at the end move.
 */
export class ShadowBuffer {
  private shadow = new Float32Array(0);

  constructor(
    private readonly gl: WebGL2RenderingContext,
    readonly buffer: WebGLBuffer,
  ) {}

  /** Makes the buffer start with `data[0, floats)`. The buffer must be bound to `ARRAY_BUFFER`. */
  write(data: Float32Array, floats: number): void {
    const gl = this.gl;
    if (floats > this.shadow.length) {
      this.shadow = new Float32Array(data.length);
      gl.bufferData(gl.ARRAY_BUFFER, this.shadow.byteLength, gl.DYNAMIC_DRAW);
    }
    const old = this.shadow;
    let first = 0;
    while (first < floats && data[first] === old[first]) first++;
    if (first === floats) return;
    let end = floats;
    while (data[end - 1] === old[end - 1]) end--;
    gl.bufferSubData(gl.ARRAY_BUFFER, first * 4, data, first, end - first);
    old.set(data.subarray(first, end), first);
  }
}
