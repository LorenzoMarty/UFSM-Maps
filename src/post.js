import * as THREE from 'three';
import {
  EffectComposer, RenderPass, EffectPass, BloomEffect, SMAAEffect, SMAAPreset, ToneMappingEffect, ToneMappingMode, VignetteEffect,
  HueSaturationEffect, BrightnessContrastEffect, DepthOfFieldEffect, Effect, BlendFunction, KernelSize, NormalPass, SSAOEffect,
} from 'postprocessing';

// Post-processing chain (pmndrs/postprocessing) for the high/ultra tiers:
//   RenderPass -> NormalPass -> [SSAO, exposure, bloom, radial motion blur, optional depth of field] (HDR)
//   -> [ACES tone mapping, grading, vignette] -> SMAA.   The target is multisampled (msaa samples) and half-float.
// (N8AO was tried first: it renders into targets that three r187 rejects, so SSAO from this library is used instead.)
class ExposureEffect extends Effect {
  constructor(value = 1) { super('ExposureEffect', 'uniform float uExposure; void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) { outputColor = vec4(inputColor.rgb * uExposure, inputColor.a); }', { blendFunction: BlendFunction.NORMAL, uniforms: new Map([['uExposure', new THREE.Uniform(value)]]) }); }
  set value(v) { this.uniforms.get('uExposure').value = v; }
}
// Cheap "speed" blur: 10 taps toward the screen center, strength follows vehicle speed.
class RadialBlurEffect extends Effect {
  constructor() {
    super('RadialBlurEffect', `uniform float uStrength;
void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  if (uStrength < 0.002) { outputColor = inputColor; return; }
  vec2 d = (uv - 0.5); float edge = smoothstep(0.12, 0.7, length(d)); vec3 sum = inputColor.rgb; float w = 1.0;
  for (int i = 1; i < 10; i++) { float k = float(i) / 10.0; sum += texture2D(inputBuffer, uv - d * uStrength * edge * k).rgb; w += 1.0; }
  outputColor = vec4(sum / w, inputColor.a);
}`, { blendFunction: BlendFunction.NORMAL, uniforms: new Map([['uStrength', new THREE.Uniform(0)]]) });
  }
  set strength(v) { this.uniforms.get('uStrength').value = v; }
}

export function createPost({ renderer, scene, camera, env }) {
  let comp = null, parts = null, built = null;
  const dispose = () => { comp?.dispose(); comp = parts = built = null; };
  function build() {
    const Q = env.Q;
    comp = new EffectComposer(renderer, { multisampling: window.__msaa ?? Q.msaa, frameBufferType: THREE.HalfFloatType });
    comp.addPass(new RenderPass(scene, camera));
    const exposure = new ExposureEffect(env.exposure ?? 0.7), blur = new RadialBlurEffect();
    const bloom = new BloomEffect({ intensity: Q.bloom, luminanceThreshold: 0.85, luminanceSmoothing: 0.2, mipmapBlur: true, kernelSize: KernelSize.MEDIUM });
    const dof = new DepthOfFieldEffect(camera, { focusDistance: 0.02, focalLength: 0.05, bokehScale: 2.2, height: 360 }); dof.blendMode.opacity.value = 0;
    const fx = [];
    if (Q.ao !== 'none' && !window.__noao) {
      const normals = new NormalPass(scene, camera); comp.addPass(normals);
      fx.push(new SSAOEffect(camera, normals.texture, { blendFunction: BlendFunction.MULTIPLY, distanceScaling: true, depthAwareUpsampling: true, samples: Q.ao === 'high' ? 24 : 12, rings: 5, distanceThreshold: 0.6, distanceFalloff: 0.1, rangeThreshold: 0.0006, rangeFalloff: 0.0004, luminanceInfluence: 0.6, minRadiusScale: 0.33, radius: 0.045, intensity: 1.7, bias: 0.04, fade: 0.01, resolutionScale: Q.ao === 'high' ? 1 : 0.5 }));
    }
    comp.addPass(new EffectPass(camera, ...fx, exposure, bloom, blur, dof));
    const grade = new HueSaturationEffect({ saturation: 0.06 }), contrast = new BrightnessContrastEffect({ brightness: 0, contrast: 0.05 }), vig = new VignetteEffect({ offset: 0.32, darkness: 0.42 });
    comp.addPass(new EffectPass(camera, new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC }), grade, contrast, vig));
    comp.addPass(new EffectPass(camera, new SMAAEffect({ preset: Q.msaa >= 8 ? SMAAPreset.ULTRA : SMAAPreset.HIGH })));
    parts = { exposure, blur, dof, grade, vig, bloom }; built = env.quality; comp.setSize(innerWidth, innerHeight, false);
  }
  return {
    get active() { return !!env.Q.post; },
    // speed01: 0..1 vehicle speed (motion blur); night: lowers saturation / adds darker vignette; dof: depth of field on/off + focus distance in meters
    render(dt, { speed01 = 0, night = false, dof = false, focus = 30 } = {}) {
      if (!comp || built !== env.quality) { dispose(); build(); }
      const p = parts; p.exposure.value = env.exposure ?? 0.7; p.blur.strength = env.Q.motionBlur ? speed01 * 0.08 : 0;
      p.grade.saturation = night ? -0.12 : 0.06; p.vig.darkness = night ? 0.6 : 0.42;
      p.dof.blendMode.opacity.value = dof ? 1 : 0; if (dof) p.dof.circleOfConfusionMaterial.worldFocusDistance = focus;
      comp.render(dt);
    },
    setSize() { comp?.setSize(innerWidth, innerHeight, false); },
    dispose,
  };
}
