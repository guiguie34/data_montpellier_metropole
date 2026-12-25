// Air entre la caméra et la ville : brume teintée par le ciel, plus chaude du côté du soleil.
import { Color, ShaderChunk, Vector3 } from '../vendor/three/three.module.min.js';

export const air = {
  sunView: { value: new Vector3(0, 0, 1) }, // direction du soleil dans le repère de la caméra
  sunHaze: { value: new Color() },
};

ShaderChunk.fog_pars_fragment = /* glsl */ `
#ifdef USE_FOG
  uniform vec3 fogColor;
  uniform float fogNear;
  uniform float fogFar;
  uniform vec3 sunView;
  uniform vec3 sunHaze;
  varying float vFogDepth;
#endif`;

ShaderChunk.fog_fragment = /* glsl */ `
#ifdef USE_FOG
  float airDepth = max(vFogDepth - fogNear, 0.0) / fogFar;
  float haze = 1.0 - exp(-airDepth * (0.8 + 2.2 * airDepth));
  float facing = pow(max(dot(normalize(-vViewPosition), sunView), 0.0), 5.0);
  gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor + sunHaze * facing * 0.45, haze);
#endif`;

/** Branche la brume sur une matière ; `extend` peut compléter son programme. */
export function breathe(material, key, extend = () => {}) {
  material.customProgramCacheKey = () => key;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, air);
    extend(shader);
  };
  return material;
}
