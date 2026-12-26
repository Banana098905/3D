/* GLSL ES 3.00 シェーダ生成。プログラムは defines の組み合わせごとに遅延生成される。 */
export const MAX_DIR = 2, MAX_POINT = 8;

export function vertexSource(f) {
  return `#version 300 es
precision highp float;
layout(location=0) in vec3 a_position;
layout(location=1) in vec3 a_normal;
layout(location=2) in vec2 a_uv;
layout(location=3) in vec3 a_color;
${f.TANGENT ? 'layout(location=10) in vec4 a_tangent;' : ''}
${f.INSTANCED ? `layout(location=4) in vec4 a_i0;
layout(location=5) in vec4 a_i1;
layout(location=6) in vec4 a_i2;
layout(location=7) in vec4 a_i3;
layout(location=8) in vec4 a_icolor;` : ''}
${f.MORPH ? 'layout(location=9) in float a_morph; uniform vec3 u_morphCam; uniform vec2 u_morph;' : ''}
uniform mat4 u_viewProj;
uniform mat4 u_model;
uniform mat3 u_normalMat;
uniform float u_time;
uniform float u_spin;
${f.SHADOW_RECV && !f.CSM ? 'uniform mat4 u_shadowMat; uniform float u_normalBias; out vec4 v_shadow;' : ''}
${f.DEPTH_ONLY ? '' : 'out vec3 v_normal; out vec3 v_world; out vec2 v_uv; out vec3 v_color;' + (f.TANGENT ? ' out vec4 v_tangent;' : '')}
void main(){
  vec3 lp = a_position;
${f.MORPH ? `  { vec4 w0 = u_model * vec4(lp, 1.0); float mt = smoothstep(u_morph.x, u_morph.y, length(w0.xz - u_morphCam.xz)); lp.y += a_morph * mt; }` : ''}
  vec3 ln = a_normal;
${f.INSTANCED ? `  mat4 im = mat4(a_i0, a_i1, a_i2, a_i3);
  if (u_spin != 0.0) {
    float a = u_spin * (u_time * (0.25 + fract(a_icolor.w) * 0.5) + a_icolor.w);
    float c = cos(a), s = sin(a);
    mat3 r = mat3(c,0.0,-s, 0.0,1.0,0.0, s,0.0,c);
    lp = r * lp; ln = r * ln;
  }
  vec4 wp = u_model * (im * vec4(lp, 1.0));
  vec3 wn = mat3(u_model) * (mat3(im) * ln);` : `  vec4 wp = u_model * vec4(lp, 1.0);
  vec3 wn = u_normalMat * ln;`}
  gl_Position = u_viewProj * wp;
${f.DEPTH_ONLY ? '' : `  v_world = wp.xyz;
  v_normal = wn;
  v_uv = a_uv;
  v_color = ${f.INSTANCED ? (f.VCOLOR ? 'a_icolor.rgb * a_color' : 'a_icolor.rgb') : (f.VCOLOR ? 'a_color' : 'vec3(1.0)')};
${f.TANGENT ? `  v_tangent = vec4(${f.INSTANCED ? 'mat3(u_model) * (mat3(im) * a_tangent.xyz)' : 'u_normalMat * a_tangent.xyz'}, a_tangent.w);` : ''}`}
${f.SHADOW_RECV && !f.CSM ? '  v_shadow = u_shadowMat * vec4(wp.xyz + normalize(wn) * u_normalBias, 1.0);' : ''}
}`;
}

export function fragmentSource(f) {
  if (f.DEPTH_ONLY) return `#version 300 es
precision highp float;
out vec4 outColor;
void main(){ outColor = vec4(1.0); }`;
  return `#version 300 es
${f.TANGENT ? '#define USE_TANGENT' : ''}
precision highp float;
precision highp sampler2DShadow;
in vec3 v_normal; in vec3 v_world; in vec2 v_uv; in vec3 v_color;
${f.TANGENT ? 'in vec4 v_tangent;' : ''}
out vec4 outColor;
uniform vec3 u_color; uniform float u_opacity; uniform vec3 u_emissive;
uniform float u_specular; uniform float u_shininess; uniform float u_alphaTest;
uniform vec3 u_ambient; uniform vec3 u_cam;
${f.FOG ? 'uniform vec3 u_fogColor; uniform vec2 u_fogRange; uniform float u_fogDensity; uniform float u_fogHeightFalloff; uniform float u_fogBaseHeight;' : ''}
${f.FADE ? `uniform float u_fade; uniform float u_fadeOut;
float bayer4(vec2 p){ ivec2 q = ivec2(mod(p, 4.0)); int i = q.x + q.y * 4; float m[16] = float[16](0.0,8.0,2.0,10.0, 12.0,4.0,14.0,6.0, 3.0,11.0,1.0,9.0, 15.0,7.0,13.0,5.0); return (m[i] + 0.5) / 16.0; }` : ''}
uniform int u_numDir; uniform vec3 u_dirDir[${MAX_DIR}]; uniform vec3 u_dirColor[${MAX_DIR}];
uniform int u_numPoint; uniform vec3 u_pointPos[${MAX_POINT}]; uniform vec4 u_pointColor[${MAX_POINT}];
${f.MAP ? 'uniform sampler2D u_map;' : ''}
${f.NORMALMAP ? 'uniform sampler2D u_normalMap; uniform float u_normalScale;' : ''}
${f.PBR ? 'uniform float u_metallic; uniform float u_roughness; const float PI = 3.14159265359;' : ''}
${f.SHADOW_RECV && f.CSM ? `precision highp sampler2DArrayShadow;
uniform sampler2DArrayShadow u_shadowMap; uniform mat4 u_shadowMats[4]; uniform vec4 u_cascadeSplits; uniform vec4 u_cascadeScale; uniform int u_numCascades; uniform float u_shadowTexel; uniform float u_shadowBias; uniform float u_normalBias;
float shadowFactor(vec3 N){
  float dist = length(v_world - u_cam); int ci = u_numCascades - 1;
  for (int i = 0; i < 4; i++) { if (i >= u_numCascades - 1) break; if (dist < u_cascadeSplits[i]) { ci = i; break; } }
  float far = u_cascadeSplits[u_numCascades - 1]; if (dist >= far) return 1.0;
  float sc0 = u_cascadeScale[ci];
  vec4 sp = u_shadowMats[ci] * vec4(v_world + N * u_normalBias * sc0, 1.0); vec3 sc = sp.xyz / sp.w;
  if (sc.x < 0.0 || sc.x > 1.0 || sc.y < 0.0 || sc.y > 1.0 || sc.z > 1.0) return 1.0;
  float s = 0.0;
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++)
    s += texture(u_shadowMap, vec4(sc.xy + vec2(float(x), float(y)) * u_shadowTexel, float(ci), sc.z - u_shadowBias * sc0));
  s /= 9.0; return mix(s, 1.0, smoothstep(far * 0.88, far, dist));
}` : ''}
${f.SHADOW_RECV && !f.CSM ? `uniform sampler2DShadow u_shadowMap; uniform float u_shadowTexel; uniform float u_shadowBias; in vec4 v_shadow;
float shadowFactor(){
  vec3 sc = v_shadow.xyz / v_shadow.w;
  if (sc.x < 0.0 || sc.x > 1.0 || sc.y < 0.0 || sc.y > 1.0 || sc.z > 1.0) return 1.0;
  float s = 0.0;
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++)
    s += texture(u_shadowMap, vec3(sc.xy + vec2(float(x), float(y)) * u_shadowTexel, sc.z - u_shadowBias));
  return s / 9.0;
}` : ''}
${f.NORMALMAP ? `
// 接線空間へ変換（TANGENT 属性があればそれ、無ければ画面微分から cotangent frame）
vec3 perturbNormal(vec3 N) {
  vec3 nm = texture(u_normalMap, v_uv).xyz * 2.0 - 1.0;
  nm.xy *= u_normalScale;
  if (length(nm) < 1e-4) return N;
  vec3 T, B;
#ifdef USE_TANGENT
  T = normalize(v_tangent.xyz - N * dot(N, v_tangent.xyz));
  B = cross(N, T) * v_tangent.w;
#else
  vec3 dp1 = dFdx(v_world), dp2 = dFdy(v_world);
  vec2 duv1 = dFdx(v_uv), duv2 = dFdy(v_uv);
  vec3 dp2perp = cross(dp2, N), dp1perp = cross(N, dp1);
  T = dp2perp * duv1.x + dp1perp * duv2.x;
  B = dp2perp * duv1.y + dp1perp * duv2.y;
  float invmax = inversesqrt(max(dot(T, T), dot(B, B)) + 1e-12);
  T *= invmax; B *= invmax;
#endif
  return normalize(mat3(T, B, N) * normalize(nm));
}` : ''}
${f.PBR ? `
float D_GGX(float NoH, float a) { float a2 = a * a; float d = (NoH * a2 - NoH) * NoH + 1.0; return a2 / (PI * d * d + 1e-7); }
float V_SmithGGXCorrelated(float NoV, float NoL, float a) { float a2 = a * a; float lv = NoL * sqrt(NoV * NoV * (1.0 - a2) + a2); float ll = NoV * sqrt(NoL * NoL * (1.0 - a2) + a2); return 0.5 / max(lv + ll, 1e-5); }
vec3 F_Schlick(vec3 f0, float u) { return f0 + (vec3(1.0) - f0) * pow(1.0 - u, 5.0); }
vec3 pbrLight(vec3 N, vec3 V, vec3 L, vec3 radiance, vec3 f0, vec3 diffCol, float a) {
  vec3 H = normalize(V + L);
  float NoL = max(dot(N, L), 0.0), NoV = max(dot(N, V), 1e-4), NoH = max(dot(N, H), 0.0), VoH = max(dot(V, H), 0.0);
  vec3 F = F_Schlick(f0, VoH);
  vec3 spec = D_GGX(NoH, a) * V_SmithGGXCorrelated(NoV, NoL, a) * F;
  vec3 diff = diffCol / PI * (vec3(1.0) - F);
  return (diff + spec) * radiance * NoL;
}` : ''}
${f.IBL ? `
uniform sampler2D u_envMap; uniform vec3 u_envSh[9]; uniform float u_envIntensity; uniform float u_envMipCount;
vec3 shEval(vec3 n) {
  return u_envSh[0] * 0.282095
    + u_envSh[1] * (0.488603 * n.y) + u_envSh[2] * (0.488603 * n.z) + u_envSh[3] * (0.488603 * n.x)
    + u_envSh[4] * (1.092548 * n.x * n.y) + u_envSh[5] * (1.092548 * n.y * n.z) + u_envSh[6] * (0.315392 * (3.0 * n.z * n.z - 1.0))
    + u_envSh[7] * (1.092548 * n.x * n.z) + u_envSh[8] * (0.546274 * (n.x * n.x - n.y * n.y));
}
vec2 envUV(vec3 d) { return vec2(atan(d.z, d.x) / 6.2831853 + 0.5, 1.0 - acos(clamp(d.y, -1.0, 1.0)) / 3.1415927); }
vec3 envSample(vec3 d, float lod) { vec4 t = textureLod(u_envMap, envUV(d), lod); return t.rgb * (255.0 / 256.0) * exp2(t.a * 255.0 - 128.0); }
vec3 envBRDF(vec3 f0, float rough, float NoV) {
  const vec4 c0 = vec4(-1.0, -0.0275, -0.572, 0.022);
  const vec4 c1 = vec4(1.0, 0.0425, 1.04, -0.04);
  vec4 r = rough * c0 + c1;
  float a004 = min(r.x * r.x, exp2(-9.28 * NoV)) * r.x + r.y;
  vec2 AB = vec2(-1.04, 1.04) * a004 + r.zw;
  return f0 * AB.x + AB.y;
}` : ''}
void main(){
  vec4 base = vec4(u_color * v_color, 1.0);
${f.MAP ? '  base *= texture(u_map, v_uv);' : ''}
${f.FADE ? '  { float th = bayer4(gl_FragCoord.xy); if (u_fadeOut > 0.5 ? (th < u_fade) : (th >= u_fade)) discard; }' : ''}
  float alpha = u_opacity * base.a;
${f.ALPHATEST ? '  if (alpha < u_alphaTest) discard;' : ''}
${f.UNLIT ? '  outColor = vec4(base.rgb + u_emissive, alpha);' : `  vec3 N = normalize(v_normal);
  if (!gl_FrontFacing) N = -N;
${f.NORMALMAP ? '  N = perturbNormal(N);' : ''}
  vec3 V = normalize(u_cam - v_world);
${f.PBR ? `  float a = max(0.04, u_roughness * u_roughness);
  vec3 F0 = mix(vec3(0.04), base.rgb, u_metallic);
  vec3 diffCol = base.rgb * (1.0 - u_metallic);
  vec3 Lo = vec3(0.0);` : ''}
  vec3 light = u_ambient; vec3 spec = vec3(0.0);
  for (int i = 0; i < ${MAX_DIR}; i++) {
    if (i >= u_numDir) break;
    vec3 L = u_dirDir[i]; float nl = max(dot(N, L), 0.0);
    float sh = 1.0;
${f.SHADOW_RECV ? `    if (i == 0) sh = shadowFactor(${f.CSM ? 'N' : ''});` : ''}
${f.PBR ? '    Lo += pbrLight(N, V, L, u_dirColor[i] * sh, F0, diffCol, a);' : `    light += u_dirColor[i] * nl * sh;
    if (nl > 0.0) spec += u_dirColor[i] * sh * pow(max(dot(N, normalize(L + V)), 0.0), u_shininess);`}
  }
  for (int i = 0; i < ${MAX_POINT}; i++) {
    if (i >= u_numPoint) break;
    vec3 d = u_pointPos[i] - v_world; float dist = length(d); vec3 L = d / max(dist, 1e-4);
    float w = clamp(1.0 - (dist * dist) / (u_pointColor[i].w * u_pointColor[i].w), 0.0, 1.0);
    float att = w * w; float nl = max(dot(N, L), 0.0);
${f.PBR ? '    Lo += pbrLight(N, V, L, u_pointColor[i].rgb * att, F0, diffCol, a);' : `    light += u_pointColor[i].rgb * nl * att;
    if (nl > 0.0) spec += u_pointColor[i].rgb * att * pow(max(dot(N, normalize(L + V)), 0.0), u_shininess);`}
  }
${f.IBL ? '  { vec3 irr = max(shEval(N), vec3(0.0)) * u_envIntensity; Lo += diffCol / PI * irr; vec3 R = reflect(-V, N); vec3 pre = envSample(R, u_roughness * (u_envMipCount - 1.0)) * u_envIntensity; Lo += pre * envBRDF(F0, u_roughness, max(dot(N, V), 1e-4)); }' : ''}
${f.PBR ? '  outColor = vec4(Lo + base.rgb * u_ambient + u_emissive, alpha);' : '  outColor = vec4(base.rgb * light + spec * u_specular + u_emissive, alpha);'}`}
${f.FOG ? '  { float dist=length(v_world-u_cam); float linearFog=clamp((u_fogRange.y-dist)/max(0.001,u_fogRange.y-u_fogRange.x),0.0,1.0); float avgHeight=(v_world.y+u_cam.y)*0.5; float heightDensity=u_fogDensity*exp(clamp(-u_fogHeightFalloff*(avgHeight-u_fogBaseHeight),-20.0,20.0)); float expFog=exp(-heightDensity*dist); float fog=min(linearFog,expFog); outColor.rgb=mix(u_fogColor,outColor.rgb,fog); }' : ''}
}`;
}
