// The renderer: owns the shader programs, draws the shadow pass, then the
// sky, the lit world and the transparent bits on top.
//
// Matrices are column-major throughout, the layout WebGL expects, and every
// transform comes from math.js so the car, the wheels and the scenery all
// agree on which way is up.

import { CAMERA, LIGHT } from './config.js';
import { MeshBuilder } from './mesh.js';
import {
  mat4,
  mat4identity,
  mat4invert,
  mat4lookAt,
  mat4multiply,
  mat4ortho,
  mat4perspective,
  vec3,
  v3normalize,
} from './math.js';
import {
  depthFragment,
  depthVertex,
  particleFragment,
  particleVertex,
  sceneFragment,
  sceneVertex,
  skyFragment,
  skyVertex,
} from './shaders.js';

const SCENE_UNIFORMS = [
  'uProjection',
  'uView',
  'uModel',
  'uLightMatrix',
  'uSunDirection',
  'uSunColour',
  'uSkyColour',
  'uGroundColour',
  'uFogColour',
  'uCamera',
  'uFogDensity',
  'uOpacity',
  'uEmissive',
  'uShadowMap',
  'uShadowTexel',
];

export class Renderer {
  constructor(gl) {
    this.gl = gl;
    this.scene = gl.program(sceneVertex, sceneFragment, SCENE_UNIFORMS);
    this.depth = gl.program(depthVertex, depthFragment, ['uProjection', 'uView', 'uModel']);
    this.sky = gl.program(skyVertex, skyFragment, [
      'uInverseViewProjection',
      'uCamera',
      'uSunDirection',
      'uSunColour',
      'uZenith',
      'uHorizon',
      'uBelow',
    ]);
    this.particle = gl.program(particleVertex, particleFragment, [
      'uProjection',
      'uView',
      'uRight',
      'uUp',
    ]);
    this.projection = mat4();
    this.view = mat4();
    this.model = mat4();
    this.identity = mat4identity(mat4());
    this.lightMatrix = mat4();
    this.temporary = mat4();
    this.sunDirection = v3normalize(vec3(), vec3(...LIGHT.direction));
    this.shadowExtent = 150;
    this.camera = { position: [0, 5, 0], target: [0, 0, 0], fov: CAMERA.fov };
    this.buildHelpers();
  }

  // A full-screen triangle pair for the sky.
  buildHelpers() {
    const sky = new MeshBuilder();
    sky.quad([-1, -1], [1, -1], [1, 1], [-1, 1], [1, 1, 1, 1]);
    this.skyMesh = this.gl.uploadMesh(sky);
  }

  // Set up the camera matrices for this frame.
  setCamera(camera, aspect) {
    mat4perspective(this.projection, (camera.fov * Math.PI) / 180, aspect, CAMERA.near, CAMERA.far);
    mat4lookAt(this.view, camera.position, camera.target, [0, 1, 0]);
    this.camera = camera;
    this.aspect = aspect;
  }

  // The sun's orthographic view, used for the shadow map. It follows the
  // player so the shadow detail is spent where the camera is looking.
  lightMatrixAround(target) {
    const eye = [
      target[0] + this.sunDirection[0] * 260,
      target[1] + this.sunDirection[1] * 260,
      target[2] + this.sunDirection[2] * 260,
    ];
    const lightView = mat4();
    mat4lookAt(lightView, eye, target, [0, 1, 0]);
    const lightProjection = mat4();
    const extent = this.shadowExtent;
    mat4ortho(lightProjection, -extent, extent, -extent, extent, 1, 560);
    mat4multiply(this.lightMatrix, lightProjection, lightView);
    return this.lightMatrix;
  }

  // Draw every shadow caster from the sun's point of view.
  beginShadowPass(target) {
    const gl = this.gl.gl;
    this.lightMatrixAround(target);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.gl.shadowFramebuffer);
    gl.viewport(0, 0, this.gl.shadowSize, this.gl.shadowSize);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LESS);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.FRONT);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    // The shadow map is attached to this framebuffer, so it must not stay
    // bound to a texture unit while it is being drawn into: a texture that
    // is sampled and rendered into at the same time is a feedback loop, and
    // the driver drops the draw, which leaves the map empty and the scene
    // with no cast shadows at all.
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.useProgram(this.depth.handle);
    gl.uniformMatrix4fv(this.depth.uniforms.uProjection, false, this.lightMatrix);
    // The light matrix already carries the view from the sun, so the view
    // the depth shader multiplies by has to be the identity. Left unset it
    // is a zero matrix, and nothing is ever drawn into the shadow map.
    gl.uniformMatrix4fv(this.depth.uniforms.uView, false, this.identity);
    return gl;
  }

  // One shadow caster, in its own model space.
  drawShadowCaster(mesh, model) {
    const gl = this.gl.gl;
    gl.uniformMatrix4fv(this.depth.uniforms.uModel, false, model);
    gl.bindVertexArray(mesh.vao);
    gl.drawElements(gl.TRIANGLES, mesh.count, gl.UNSIGNED_INT, 0);
  }

  endShadowPass() {
    const gl = this.gl.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.cullFace(gl.BACK);
  }

  // The lit pass: sky first, then every solid surface.
  beginScenePass(width, height) {
    const gl = this.gl.gl;
    gl.viewport(0, 0, width, height);
    gl.clearColor(LIGHT.below[0], LIGHT.below[1], LIGHT.below[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    this.drawSky();
  }

  drawSky() {
    const gl = this.gl.gl;
    const inverse = mat4();
    mat4invert(inverse, mat4multiply(this.temporary, this.projection, this.view));
    gl.useProgram(this.sky.handle);
    gl.uniformMatrix4fv(this.sky.uniforms.uInverseViewProjection, false, inverse);
    gl.uniform3f(this.sky.uniforms.uCamera, this.camera.position[0], this.camera.position[1], this.camera.position[2]);
    gl.uniform3f(this.sky.uniforms.uSunDirection, this.sunDirection[0], this.sunDirection[1], this.sunDirection[2]);
    gl.uniform3f(this.sky.uniforms.uSunColour, LIGHT.colour[0], LIGHT.colour[1], LIGHT.colour[2]);
    gl.uniform3f(this.sky.uniforms.uZenith, LIGHT.zenith[0], LIGHT.zenith[1], LIGHT.zenith[2]);
    gl.uniform3f(this.sky.uniforms.uHorizon, LIGHT.horizon[0], LIGHT.horizon[1], LIGHT.horizon[2]);
    gl.uniform3f(this.sky.uniforms.uBelow, LIGHT.below[0], LIGHT.below[1], LIGHT.below[2]);
    gl.depthMask(false);
    gl.bindVertexArray(this.skyMesh.vao);
    gl.drawElements(gl.TRIANGLES, this.skyMesh.count, gl.UNSIGNED_INT, 0);
    gl.depthMask(true);
  }

  // One lit surface. The model matrix places it in the world.
  drawSurface(mesh, model, options = {}) {
    const gl = this.gl.gl;
    gl.useProgram(this.scene.handle);
    const u = this.scene.uniforms;
    gl.uniformMatrix4fv(u.uProjection, false, this.projection);
    gl.uniformMatrix4fv(u.uView, false, this.view);
    gl.uniformMatrix4fv(u.uModel, false, model);
    gl.uniformMatrix4fv(u.uLightMatrix, false, this.lightMatrix);
    gl.uniform3f(u.uSunDirection, this.sunDirection[0], this.sunDirection[1], this.sunDirection[2]);
    gl.uniform3f(u.uSunColour, LIGHT.colour[0], LIGHT.colour[1], LIGHT.colour[2]);
    gl.uniform3f(u.uSkyColour, LIGHT.ambientSky[0], LIGHT.ambientSky[1], LIGHT.ambientSky[2]);
    gl.uniform3f(u.uGroundColour, LIGHT.ambientGround[0], LIGHT.ambientGround[1], LIGHT.ambientGround[2]);
    gl.uniform3f(u.uFogColour, LIGHT.fogColour[0], LIGHT.fogColour[1], LIGHT.fogColour[2]);
    gl.uniform3f(u.uCamera, this.camera.position[0], this.camera.position[1], this.camera.position[2]);
    gl.uniform1f(u.uFogDensity, LIGHT.fogDensity);
    gl.uniform1f(u.uOpacity, options.opacity ?? 1);
    gl.uniform1f(u.uEmissive, options.emissive ?? 0);
    gl.uniform2f(u.uShadowTexel, 1 / this.gl.shadowSize, 1 / this.gl.shadowSize);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.gl.shadowTexture);
    gl.uniform1i(u.uShadowMap, 0);
    if (options.polygonOffset) {
      gl.enable(gl.POLYGON_OFFSET_FILL);
      gl.polygonOffset(-1.6, -2.4);
    } else {
      gl.disable(gl.POLYGON_OFFSET_FILL);
    }
    if (options.doubleSide) gl.disable(gl.CULL_FACE);
    gl.bindVertexArray(mesh.vao);
    gl.drawElements(gl.TRIANGLES, mesh.count, gl.UNSIGNED_INT, 0);
    if (options.doubleSide) gl.enable(gl.CULL_FACE);
    gl.disable(gl.POLYGON_OFFSET_FILL);
  }

  // Draw a surface that is already in world space, with no transform.
  drawWorld(mesh, options = {}) {
    this.drawSurface(mesh, this.identity, options);
  }

  // Transparent surfaces: skid marks left on the tarmac.
  beginTransparentPass() {
    const gl = this.gl.gl;
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
  }

  // Soft billboard particles, such as tyre smoke.
  drawParticles(mesh, right, up) {
    const gl = this.gl.gl;
    gl.useProgram(this.particle.handle);
    gl.uniformMatrix4fv(this.particle.uniforms.uProjection, false, this.projection);
    gl.uniformMatrix4fv(this.particle.uniforms.uView, false, this.view);
    gl.uniform3f(this.particle.uniforms.uRight, right[0], right[1], right[2]);
    gl.uniform3f(this.particle.uniforms.uUp, up[0], up[1], up[2]);
    gl.bindVertexArray(mesh.vao);
    gl.drawElements(gl.TRIANGLES, mesh.count, gl.UNSIGNED_INT, 0);
  }

  endTransparentPass() {
    const gl = this.gl.gl;
    gl.depthMask(true);
    gl.disable(gl.BLEND);
  }

  // The camera's own right and up vectors, for billboarding particles.
  cameraBasis() {
    const view = this.view;
    const right = [view[0], view[4], view[8]];
    const up = [view[1], view[5], view[9]];
    return { right, up };
  }
}
