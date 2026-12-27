export type LightingMode = 'lit' | 'torchlight' | 'fullbright';

export const VS_MESH = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNorm;
layout(location = 2) in vec2 aUv;
layout(location = 3) in float aBlockIdx;
layout(location = 4) in vec3 aTint;
uniform mat4 uViewProj;
uniform vec3 uNodeOffset;
uniform vec3 uNodePivot;
uniform mat3 uNodeRot;
out vec3 vWorldPos;
out vec3 vNorm;
out vec2 vUv;
out float vBlockIdx;
out vec3 vTint;
void main() {
  vec3 localPos = aPos - uNodePivot;
  vec3 wp = uNodePivot + (uNodeRot * localPos) + uNodeOffset;
  vWorldPos = wp;
  vNorm = uNodeRot * aNorm;
  vUv = aUv;
  vBlockIdx = aBlockIdx;
  vTint = aTint;
  gl_Position = uViewProj * vec4(wp, 1.0);
}`;

const LIGHTING_UNIFORMS = `
uniform int uLightingMode;
uniform float uTorchFlicker;
uniform int uPointLightCount;
uniform vec4 uPointLightsPos[16];
uniform vec4 uPointLightsCol[16];
uniform float uSoloBlockIdx;
uniform vec3 uFogColor;
uniform float uFogDensity;
uniform vec3 uCamPos;
uniform float uFocusY;
uniform float uOrbitFocus;
uniform float uZoneAmbMult;
uniform float uZoneSunMult;
`;

/** Section-cut contour thickness (metres) and Direction 1 verdigris (#6E9C86). */
export const SECTION_CUT_WIDTH_M = 0.12;
export const SECTION_CUT_RGB: readonly [number, number, number] = [0.431, 0.612, 0.525];
/** Half-height of the full-brightness floor band around uFocusY, and the fade distance beyond it. */
export const FOCUS_BAND_HALF_M = 2.4;
export const FOCUS_FADE_M = 9.6;

const LIGHTING_FN = `
vec3 evalLights(vec3 wp, vec3 n, vec3 texRgb, vec3 tintColor, float heightMix, float emissive) {
  vec3 tinted = texRgb * tintColor;
  if (uLightingMode == 2) {
    return tinted + tinted * emissive * 0.65;
  }
  float diff = max(dot(n, normalize(uSunDir)), 0.0);
  float hemi = 0.42 + 0.24 * (n.y * 0.5 + 0.5);
  // Cardinal separation: +Y floors, |X| walls, |Z| walls, and -Y ceilings each read at their own level.
  vec3 n2 = n * n;
  float cardinal = (n.y >= 0.0 ? n2.y * 1.0 : n2.y * 0.6) + n2.x * 0.84 + n2.z * 0.7;
  float ambScale = (uLightingMode == 1 ? 0.14 : 1.0) * uZoneAmbMult;
  float dirScale = (uLightingMode == 1 ? 0.12 : 0.55) * uZoneSunMult;
  vec3 heightCue = mix(vec3(0.86, 0.91, 1.0), vec3(1.05, 0.99, 0.92), heightMix);

  vec3 lVec = uLightPos - wp;
  float dist = length(lVec);
  float torchF = uLightingMode == 1 ? max(0.75, uTorchFlicker) : 1.0;
  float torchRadius = uLightingMode == 1 ? (14.0 * mix(1.0, torchF, 0.55)) : 18.0;
  float torch = clamp(1.0 - dist / torchRadius, 0.0, 1.0);
  torch = torch * torch * max(dot(n, normalize(lVec)), 0.2);
  // The eye-level torch fill belongs to the Walk Mode player; orbit views drop it.
  float zoneFillScale = uZoneAmbMult < 0.75 ? mix(0.22, 1.0, clamp(uZoneAmbMult / 0.75, 0.0, 1.0)) : 1.0;
  float focusFill = uOrbitFocus > 0.5 ? 0.0 : (uLightingMode == 1 ? 0.42 * torchF : 0.55 * zoneFillScale);
  vec3 torchTint = uLightingMode == 1
    ? mix(vec3(1.0, 0.66, 0.32), vec3(1.0, 0.78, 0.44), clamp((torchF - 0.9) * 5.0, 0.0, 1.0))
    : vec3(1.0, 0.72, 0.38);

  vec3 pointAccum = vec3(0.0);
  for (int i = 0; i < 16; i++) {
    if (i >= uPointLightCount) break;
    vec4 lp = uPointLightsPos[i];
    vec4 lc = uPointLightsCol[i];
    vec3 pv = lp.xyz - wp;
    float pd = length(pv);
    float radius = max(2.0, lp.w);
    float atten = clamp(1.0 - pd / radius, 0.0, 1.0);
    atten = atten * atten * max(dot(n, normalize(pv)), 0.28);
    pointAccum += lc.rgb * (atten * lc.w);
  }

  vec3 lit = (hemi * ambScale + diff * dirScale) * cardinal * tinted * heightCue
    + torchTint * torch * focusFill * tinted
    + pointAccum * tinted;
  if (uFogDensity > 0.00001 && uLightingMode == 0) {
    vec3 trilight = n.y >= 0.0
      ? mix(vec3(0.06, 0.05, 0.04), vec3(0.04, 0.07, 0.12), n.y)
      : mix(vec3(0.06, 0.05, 0.04), vec3(0.08, 0.06, 0.04), -n.y);
    lit += trilight * tinted * 0.45;
  }
  lit += tinted * emissive;
  if (uOrbitFocus > 0.5) {
    float bandDist = max(abs(wp.y - uFocusY) - ${FOCUS_BAND_HALF_M.toFixed(1)}, 0.0);
    lit *= 1.0 - 0.45 * clamp(bandDist / ${FOCUS_FADE_M.toFixed(1)}, 0.0, 1.0);
  }
  if (uFogDensity > 0.00001) {
    float camD = length(wp - uCamPos);
    float fogF = clamp(1.0 - exp(-pow(camD * uFogDensity, 1.45)), 0.0, 0.88);
    lit = mix(lit, uFogColor, fogF);
  }
  return lit;
}`;

export const FS_MESH = `#version 300 es
precision highp float;
in vec3 vWorldPos;
in vec3 vNorm;
in vec2 vUv;
in float vBlockIdx;
in vec3 vTint;
uniform sampler2D uTex;
uniform vec3 uTint;
uniform float uAlpha;
uniform float uEmissive;
uniform float uTexelUv;
uniform float uSliceEnabled;
uniform float uSliceY;
uniform float uSliceMinY;
uniform float uCutaway;
uniform vec3 uSunDir;
uniform vec3 uLightPos;
uniform float uMinY;
uniform float uHeightSpan;
${LIGHTING_UNIFORMS}
out vec4 outColor;
${LIGHTING_FN}
void main() {
  if (uSliceEnabled > 0.5 && (vWorldPos.y > uSliceY || vWorldPos.y < uSliceMinY)) discard;
  if (uCutaway > 0.5 && !gl_FrontFacing) discard;
  vec3 n = normalize(vNorm);
  if (!gl_FrontFacing) n = -n;
  vec2 sampleUv = uTexelUv > 0.5 ? vUv / max(vec2(textureSize(uTex, 0)), vec2(1.0)) : vUv;
  vec4 texel = texture(uTex, sampleUv);
  if (texel.a < 0.35) discard;
  float hNorm = clamp((vWorldPos.y - uMinY) / max(1.0, uHeightSpan), 0.0, 1.0);
  vec3 tintColor = vTint * uTint;
  vec3 lit = evalLights(vWorldPos, n, texel.rgb, tintColor, hNorm, uEmissive);
  if (uSliceEnabled > 0.5) {
    float cutDist = uSliceY - vWorldPos.y;
    if (cutDist >= 0.0 && cutDist < ${SECTION_CUT_WIDTH_M.toFixed(2)}) {
      lit = mix(lit, vec3(${SECTION_CUT_RGB.map((v) => v.toFixed(3)).join(', ')}), 0.9 * (1.0 - abs(n.y)));
    }
  }
  float finalAlpha = texel.a * uAlpha;
  if (uSoloBlockIdx >= -0.5 && abs(vBlockIdx - uSoloBlockIdx) > 0.5) {
    lit *= 0.35;
    finalAlpha *= 0.16;
  }
  outColor = vec4(lit, finalAlpha);
}`;

export const VS_BILLBOARD = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aQuadPos;
layout(location = 1) in vec2 aQuadUv;
layout(location = 2) in vec4 iCenterSize;
layout(location = 3) in vec4 iHeightBlock;
layout(location = 4) in vec3 iTint;
uniform mat4 uViewProj;
uniform vec3 uCamRight;
out vec3 vWorldPos;
out vec2 vUv;
out float vBlockIdx;
out float vEmissive;
out float vAlpha;
out vec3 vTint;
void main() {
  vec3 wp = iCenterSize.xyz + uCamRight * (aQuadPos.x * iCenterSize.w) + vec3(0.0, aQuadPos.y * iHeightBlock.x, 0.0);
  vWorldPos = wp;
  vUv = aQuadUv;
  vBlockIdx = iHeightBlock.y;
  vEmissive = iHeightBlock.z;
  vAlpha = iHeightBlock.w;
  vTint = iTint;
  gl_Position = uViewProj * vec4(wp, 1.0);
}`;

export const FS_BILLBOARD = `#version 300 es
precision highp float;
in vec3 vWorldPos;
in vec2 vUv;
in float vBlockIdx;
in float vEmissive;
in float vAlpha;
in vec3 vTint;
uniform sampler2D uTex;
uniform float uSliceEnabled;
uniform float uSliceY;
uniform float uSliceMinY;
uniform vec3 uSunDir;
uniform vec3 uLightPos;
uniform float uMinY;
uniform float uHeightSpan;
${LIGHTING_UNIFORMS}
out vec4 outColor;
${LIGHTING_FN}
void main() {
  if (uSliceEnabled > 0.5 && (vWorldPos.y > uSliceY || vWorldPos.y < uSliceMinY)) discard;
  vec4 texel = texture(uTex, vUv);
  if (texel.a < 0.35) discard;
  float hNorm = clamp((vWorldPos.y - uMinY) / max(1.0, uHeightSpan), 0.0, 1.0);
  vec3 lit = evalLights(vWorldPos, vec3(0.0, 1.0, 0.0), texel.rgb, vTint, hNorm, vEmissive);
  float finalAlpha = texel.a * vAlpha;
  if (uSoloBlockIdx >= -0.5 && abs(vBlockIdx - uSoloBlockIdx) > 0.5) {
    lit *= 0.35;
    finalAlpha *= 0.16;
  }
  outColor = vec4(lit, finalAlpha);
}`;

export const VS_LINE = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec4 aCol;
uniform mat4 uViewProj;
out vec4 vCol;
void main() {
  vCol = aCol;
  gl_Position = uViewProj * vec4(aPos, 1.0);
}`;

export const FS_LINE = `#version 300 es
precision highp float;
in vec4 vCol;
out vec4 outColor;
void main() {
  outColor = vCol;
}`;

export function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type);
  if (!sh) throw new Error('Failed to create shader');
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh) ?? 'unknown shader error';
    gl.deleteShader(sh);
    throw new Error(log);
  }
  return sh;
}

export function linkProgram(gl: WebGL2RenderingContext, vsSrc: string, fsSrc: string): WebGLProgram {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
  const prog = gl.createProgram();
  if (!prog) throw new Error('Failed to create program');
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(prog) ?? 'link failed');
  }
  return prog;
}
