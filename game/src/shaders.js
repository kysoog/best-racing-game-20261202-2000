// The three shader programs the game draws with: lit geometry with a shadow
// map, the sky gradient, and soft billboard particles for tyre smoke.

export const sceneVertex = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPosition;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec4 aColour;
uniform mat4 uProjection;
uniform mat4 uView;
uniform mat4 uModel;
uniform mat4 uLightMatrix;
out vec3 vNormal;
out vec3 vWorld;
out vec4 vColour;
out vec4 vLightPosition;
void main() {
  vec4 world = uModel * vec4(aPosition, 1.0);
  vWorld = world.xyz;
  vNormal = mat3(uModel) * aNormal;
  vColour = aColour;
  vLightPosition = uLightMatrix * world;
  gl_Position = uProjection * uView * world;
}
`;

export const sceneFragment = `#version 300 es
precision highp float;
precision highp sampler2DShadow;
in vec3 vNormal;
in vec3 vWorld;
in vec4 vColour;
in vec4 vLightPosition;
uniform vec3 uSunDirection;
uniform vec3 uSunColour;
uniform vec3 uSkyColour;
uniform vec3 uGroundColour;
uniform vec3 uFogColour;
uniform vec3 uCamera;
uniform float uFogDensity;
uniform float uOpacity;
uniform float uEmissive;
uniform sampler2DShadow uShadowMap;
uniform vec2 uShadowTexel;
out vec4 outColour;
float sunShadow() {
  vec3 projected = vLightPosition.xyz / vLightPosition.w;
  projected = projected * 0.5 + 0.5;
  if (projected.z > 1.0 || projected.x < 0.0 || projected.x > 1.0 || projected.y < 0.0 || projected.y > 1.0) {
    return 1.0;
  }
  float total = 0.0;
  for (int y = -1; y <= 1; y += 1) {
    for (int x = -1; x <= 1; x += 1) {
      total += texture(uShadowMap, vec3(projected.xy + vec2(float(x), float(y)) * uShadowTexel, projected.z - 0.0016));
    }
  }
  return total / 9.0;
}
void main() {
  vec3 normal = normalize(vNormal);
  float sunlight = max(dot(normal, uSunDirection), 0.0);
  float shadow = sunShadow();
  float hemisphere = normal.y * 0.5 + 0.5;
  vec3 ambient = mix(uGroundColour, uSkyColour, hemisphere);
  vec3 lit = vColour.rgb * (ambient * 0.62 + uSunColour * sunlight * shadow);
  lit += vColour.rgb * uEmissive;
  float distance = length(vWorld - uCamera);
  float fog = 1.0 - exp(-uFogDensity * distance * distance);
  vec3 colour = mix(lit, uFogColour, clamp(fog, 0.0, 1.0));
  outColour = vec4(colour, vColour.a * uOpacity);
}
`;

export const depthVertex = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPosition;
uniform mat4 uProjection;
uniform mat4 uView;
uniform mat4 uModel;
void main() {
  gl_Position = uProjection * uView * uModel * vec4(aPosition, 1.0);
}
`;

export const depthFragment = `#version 300 es
precision highp float;
void main() {
}
`;

export const skyVertex = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aCorner;
out vec2 vCorner;
void main() {
  vCorner = aCorner;
  gl_Position = vec4(aCorner, 1.0, 1.0);
}
`;

export const skyFragment = `#version 300 es
precision highp float;
in vec2 vCorner;
uniform mat4 uInverseViewProjection;
uniform vec3 uCamera;
uniform vec3 uSunDirection;
uniform vec3 uSunColour;
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uBelow;
out vec4 outColour;
void main() {
  vec4 far = uInverseViewProjection * vec4(vCorner, 1.0, 1.0);
  vec3 direction = normalize(far.xyz / far.w - uCamera);
  float height = direction.y;
  vec3 sky = mix(uHorizon, uZenith, pow(clamp(height, 0.0, 1.0), 0.55));
  vec3 colour = mix(uBelow, sky, smoothstep(-0.16, 0.03, height));
  float sun = max(dot(direction, uSunDirection), 0.0);
  colour += uSunColour * pow(sun, 1400.0) * 5.0;
  colour += uSunColour * pow(sun, 14.0) * 0.32;
  outColour = vec4(colour, 1.0);
}
`;

export const particleVertex = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aCentre;
layout(location = 1) in vec2 aOffset;
layout(location = 2) in float aSize;
layout(location = 3) in float aAlpha;
layout(location = 4) in vec3 aColour;
uniform mat4 uProjection;
uniform mat4 uView;
uniform vec3 uRight;
uniform vec3 uUp;
out vec2 vOffset;
out float vAlpha;
out vec3 vColour;
void main() {
  vec3 world = aCentre + uRight * aOffset.x * aSize + uUp * aOffset.y * aSize;
  vOffset = aOffset;
  vAlpha = aAlpha;
  vColour = aColour;
  gl_Position = uProjection * uView * vec4(world, 1.0);
}
`;

export const particleFragment = `#version 300 es
precision highp float;
in vec2 vOffset;
in float vAlpha;
in vec3 vColour;
out vec4 outColour;
void main() {
  float falloff = smoothstep(1.0, 0.15, length(vOffset));
  float alpha = falloff * vAlpha;
  if (alpha < 0.004) discard;
  outColour = vec4(vColour, alpha);
}
`;
