import type { StageEnvironment, StageSkyboxPreset, StageWeatherKind, Vec3 } from '@astrolabe/core';
import { linkProgram } from './shaders.ts';

export interface AtmosphereVisuals {
  drawSky: boolean;
  sunDir: Vec3;
  zenith: Vec3;
  horizon: Vec3;
  ground: Vec3;
  sunColor: Vec3;
  fogColor: Vec3;
  fogDensity: number;
  starIntensity: number;
  clearColor: Vec3;
}

interface SkyPalette {
  zenith: Vec3;
  horizon: Vec3;
  ground: Vec3;
  sunColor: Vec3;
  stars: number;
}

const SKY_PALETTES: Record<StageSkyboxPreset, SkyPalette> = {
  temperate: {
    zenith: [0.16, 0.42, 0.78],
    horizon: [0.64, 0.80, 0.94],
    ground: [0.18, 0.24, 0.16],
    sunColor: [1.0, 0.95, 0.84],
    stars: 0.0,
  },
  desert: {
    zenith: [0.24, 0.48, 0.80],
    horizon: [0.90, 0.82, 0.64],
    ground: [0.54, 0.42, 0.26],
    sunColor: [1.0, 0.94, 0.76],
    stars: 0.0,
  },
  mountain: {
    zenith: [0.14, 0.31, 0.58],
    horizon: [0.66, 0.75, 0.86],
    ground: [0.22, 0.25, 0.29],
    sunColor: [0.98, 0.96, 0.92],
    stars: 0.05,
  },
  swamp: {
    zenith: [0.22, 0.30, 0.26],
    horizon: [0.46, 0.54, 0.46],
    ground: [0.14, 0.18, 0.13],
    sunColor: [0.85, 0.88, 0.72],
    stars: 0.0,
  },
  night_stars: {
    zenith: [0.02, 0.04, 0.10],
    horizon: [0.07, 0.12, 0.22],
    ground: [0.03, 0.04, 0.06],
    sunColor: [0.76, 0.84, 1.0],
    stars: 1.0,
  },
  aurbic: {
    zenith: [0.14, 0.16, 0.36],
    horizon: [0.62, 0.56, 0.78],
    ground: [0.18, 0.16, 0.26],
    sunColor: [0.96, 0.88, 1.0],
    stars: 0.45,
  },
  abyss_void: {
    zenith: [0.03, 0.02, 0.06],
    horizon: [0.14, 0.10, 0.24],
    ground: [0.04, 0.03, 0.07],
    sunColor: [0.68, 0.56, 0.96],
    stars: 0.75,
  },
  crimson_storm: {
    zenith: [0.18, 0.05, 0.07],
    horizon: [0.46, 0.18, 0.14],
    ground: [0.10, 0.05, 0.05],
    sunColor: [1.0, 0.46, 0.28],
    stars: 0.1,
  },
  dungeon_dark: {
    zenith: [0.05, 0.05, 0.07],
    horizon: [0.08, 0.08, 0.10],
    ground: [0.04, 0.04, 0.05],
    sunColor: [0.9, 0.85, 0.75],
    stars: 0.0,
  },
  custom_dome: {
    zenith: [0.16, 0.38, 0.68],
    horizon: [0.60, 0.74, 0.86],
    ground: [0.18, 0.21, 0.22],
    sunColor: [1.0, 0.94, 0.82],
    stars: 0.1,
  },
};

function lerp3(a: Vec3, b: Vec3, t: number): Vec3 {
  const k = Math.max(0, Math.min(1, t));
  return [
    a[0] + (b[0] - a[0]) * k,
    a[1] + (b[1] - a[1]) * k,
    a[2] + (b[2] - a[2]) * k,
  ];
}

/** Maps classic ARENA2 worldClimate codes (223..232) to a matching Astrolabe skybox preset. */
export function skyboxFromWorldClimate(worldClimate?: number): StageSkyboxPreset {
  if (worldClimate === 224 || worldClimate === 225 || worldClimate === 229) return 'desert';
  if (worldClimate === 226 || worldClimate === 230) return 'mountain';
  if (worldClimate === 223 || worldClimate === 227 || worldClimate === 228) return 'swamp';
  return 'temperate';
}

function weatherFogFactor(weather: StageWeatherKind): number {
  switch (weather) {
    case 'fog': return 0.0046;
    case 'rain': return 0.0022;
    case 'thunder': return 0.0028;
    case 'snow': return 0.0032;
    case 'sandstorm': return 0.0038;
    case 'overcast': return 0.0014;
    case 'cloudy': return 0.00075;
    default: return 0.00032;
  }
}

/** Computes sun vector, sky dome gradient, and fog parameters from StageEnvironment. */
export function computeAtmosphereVisuals(env?: StageEnvironment | null): AtmosphereVisuals {
  const atmo = env?.atmosphere;
  if (!atmo || atmo.skybox === 'dungeon_dark') {
    return {
      drawSky: false,
      sunDir: [0.45, 0.85, 0.35],
      zenith: [0.07, 0.07, 0.09],
      horizon: [0.08, 0.08, 0.1],
      ground: [0.05, 0.05, 0.06],
      sunColor: [1.0, 0.92, 0.8],
      fogColor: [0.08, 0.08, 0.1],
      fogDensity: 0,
      starIntensity: 0,
      clearColor: [0.085, 0.078, 0.072],
    };
  }

  const pal = SKY_PALETTES[atmo.skybox] ?? SKY_PALETTES.temperate;
  const hour = typeof atmo.timeOfDayHours === 'number' && Number.isFinite(atmo.timeOfDayHours)
    ? ((atmo.timeOfDayHours % 24) + 24) % 24
    : atmo.skybox === 'night_stars'
      ? 23.0
      : 12.0;

  // Arc the sun cleanly from East (+X) at 6:00 through zenith at 12:00 to West (-X) at 18:00.
  const solarPhase = ((hour - 6) / 12) * Math.PI;
  const sunEl = Math.sin(solarPhase);
  const rawX = Math.cos(solarPhase) * 0.72;
  const rawY = sunEl >= -0.08 ? Math.max(0.12, sunEl) : Math.max(0.22, -sunEl * 0.7);
  const rawZ = 0.42;
  const len = Math.hypot(rawX, rawY, rawZ) || 1;
  const sunDir: Vec3 = [rawX / len, rawY / len, rawZ / len];

  const isNight = atmo.skybox === 'night_stars' || atmo.skybox === 'abyss_void' || hour < 5.5 || hour > 19.5;
  const isDawnDusk = !isNight && (hour < 7.5 || hour > 17.0);
  let zenith = pal.zenith;
  let horizon = pal.horizon;
  let ground = pal.ground;
  let sunColor = pal.sunColor;
  let starIntensity = pal.stars;

  if (isNight) {
    zenith = lerp3(pal.zenith, [0.02, 0.03, 0.08], 0.7);
    horizon = lerp3(pal.horizon, [0.08, 0.12, 0.22], 0.65);
    ground = lerp3(pal.ground, [0.03, 0.04, 0.06], 0.65);
    starIntensity = Math.max(starIntensity, 0.9);
  } else if (isDawnDusk) {
    zenith = lerp3(pal.zenith, [0.22, 0.20, 0.42], 0.45);
    horizon = lerp3(pal.horizon, [0.95, 0.56, 0.34], 0.62);
    sunColor = [1.0, 0.72, 0.44];
  }

  const overcastMix =
    atmo.weather === 'thunder' ? 0.72
      : atmo.weather === 'fog' || atmo.weather === 'overcast' ? 0.55
        : atmo.weather === 'rain' || atmo.weather === 'snow' ? 0.48
          : atmo.weather === 'sandstorm' ? 0.58
            : atmo.weather === 'cloudy' ? 0.24
              : 0;
  if (overcastMix > 0) {
    const hazeTarget: Vec3 =
      atmo.weather === 'sandstorm' ? [0.76, 0.62, 0.42]
        : atmo.weather === 'thunder' ? [0.18, 0.20, 0.26]
          : atmo.weather === 'snow' ? [0.74, 0.78, 0.84]
            : [0.56, 0.60, 0.66];
    zenith = lerp3(zenith, hazeTarget, overcastMix);
    horizon = lerp3(horizon, hazeTarget, overcastMix);
    starIntensity *= Math.max(0, 1 - overcastMix * 1.4);
  }

  const cfgFogDensity = atmo.fog?.mode && atmo.fog.mode !== 'off' && atmo.fog.density > 0 ? atmo.fog.density : 0;
  const fogDensity = Math.max(weatherFogFactor(atmo.weather), cfgFogDensity);
  const fogColor = atmo.fog?.mode && atmo.fog.mode !== 'off'
    ? lerp3(horizon, atmo.fog.color, 0.5)
    : horizon;

  return {
    drawSky: true,
    sunDir,
    zenith,
    horizon,
    ground,
    sunColor,
    fogColor,
    fogDensity,
    starIntensity,
    clearColor: horizon,
  };
}

const VS_SKY = `#version 300 es
precision highp float;
out vec2 vNdc;
void main() {
  vec2 pos = gl_VertexID == 0 ? vec2(-1.0, -1.0)
    : gl_VertexID == 1 ? vec2(3.0, -1.0)
    : vec2(-1.0, 3.0);
  vNdc = pos;
  gl_Position = vec4(pos, 0.9999, 1.0);
}`;

const FS_SKY = `#version 300 es
precision highp float;
in vec2 vNdc;
uniform vec3 uCamForward;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform float uTanHalfFov;
uniform float uAspect;
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uGround;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uStars;
out vec4 outColor;

float starHash(vec3 p) {
  vec3 q = fract(p * vec3(443.897, 441.423, 437.195));
  q += dot(q, q.yzx + 19.19);
  return fract((q.x + q.y) * q.z);
}

void main() {
  vec3 ray = normalize(uCamForward + uCamRight * (vNdc.x * uTanHalfFov * uAspect) + uCamUp * (vNdc.y * uTanHalfFov));
  float y = ray.y;
  vec3 col;
  if (y >= 0.0) {
    float k = pow(clamp(y, 0.0, 1.0), 0.52);
    col = mix(uHorizon, uZenith, k);
  } else {
    float k = pow(clamp(-y * 2.4, 0.0, 1.0), 0.65);
    col = mix(uHorizon, uGround, k);
  }

  float sunCos = max(dot(ray, normalize(uSunDir)), 0.0);
  float glow = pow(sunCos, 10.0) * 0.34 + pow(sunCos, 64.0) * 0.42;
  float disc = smoothstep(0.9988, 0.9996, sunCos) * 1.4;
  col += uSunColor * (glow + disc) * smoothstep(-0.08, 0.08, y);

  if (uStars > 0.01 && y > 0.04) {
    vec3 cell = floor(ray * 190.0);
    float h = starHash(cell);
    if (h > 0.9945) {
      float twinkle = (h - 0.9945) / 0.0055;
      col += vec3(0.85, 0.90, 1.0) * (twinkle * uStars * smoothstep(0.04, 0.35, y));
    }
  }

  outColor = vec4(col, 1.0);
}`;

/** Fullscreen WebGL2 procedural atmospheric skybox dome pass. */
export class SkyPassRenderer {
  private readonly prog: WebGLProgram;
  private readonly vao: WebGLVertexArrayObject;
  private readonly loc: {
    uCamForward: WebGLUniformLocation | null;
    uCamRight: WebGLUniformLocation | null;
    uCamUp: WebGLUniformLocation | null;
    uTanHalfFov: WebGLUniformLocation | null;
    uAspect: WebGLUniformLocation | null;
    uZenith: WebGLUniformLocation | null;
    uHorizon: WebGLUniformLocation | null;
    uGround: WebGLUniformLocation | null;
    uSunDir: WebGLUniformLocation | null;
    uSunColor: WebGLUniformLocation | null;
    uStars: WebGLUniformLocation | null;
  };

  constructor(gl: WebGL2RenderingContext) {
    this.prog = linkProgram(gl, VS_SKY, FS_SKY);
    this.vao = gl.createVertexArray()!;
    this.loc = {
      uCamForward: gl.getUniformLocation(this.prog, 'uCamForward'),
      uCamRight: gl.getUniformLocation(this.prog, 'uCamRight'),
      uCamUp: gl.getUniformLocation(this.prog, 'uCamUp'),
      uTanHalfFov: gl.getUniformLocation(this.prog, 'uTanHalfFov'),
      uAspect: gl.getUniformLocation(this.prog, 'uAspect'),
      uZenith: gl.getUniformLocation(this.prog, 'uZenith'),
      uHorizon: gl.getUniformLocation(this.prog, 'uHorizon'),
      uGround: gl.getUniformLocation(this.prog, 'uGround'),
      uSunDir: gl.getUniformLocation(this.prog, 'uSunDir'),
      uSunColor: gl.getUniformLocation(this.prog, 'uSunColor'),
      uStars: gl.getUniformLocation(this.prog, 'uStars'),
    };
  }

  dispose(gl: WebGL2RenderingContext): void {
    gl.deleteVertexArray(this.vao);
    gl.deleteProgram(this.prog);
  }

  render(
    gl: WebGL2RenderingContext,
    cam: { forward: Vec3; right: Vec3; up: Vec3 },
    fovYRad: number,
    aspect: number,
    atmo: AtmosphereVisuals,
  ): void {
    if (!atmo.drawSky) return;
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.disable(gl.CULL_FACE);

    gl.useProgram(this.prog);
    gl.uniform3fv(this.loc.uCamForward, cam.forward);
    gl.uniform3fv(this.loc.uCamRight, cam.right);
    gl.uniform3fv(this.loc.uCamUp, cam.up);
    gl.uniform1f(this.loc.uTanHalfFov, Math.tan(fovYRad * 0.5));
    gl.uniform1f(this.loc.uAspect, Math.max(0.1, aspect));
    gl.uniform3fv(this.loc.uZenith, atmo.zenith);
    gl.uniform3fv(this.loc.uHorizon, atmo.horizon);
    gl.uniform3fv(this.loc.uGround, atmo.ground);
    gl.uniform3fv(this.loc.uSunDir, atmo.sunDir);
    gl.uniform3fv(this.loc.uSunColor, atmo.sunColor);
    gl.uniform1f(this.loc.uStars, atmo.starIntensity);

    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);

    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
  }
}
