import { depthPoints } from "./depth.js";
import { MAX_LIGHTS } from "./lights.js";
import { spotGeometry } from "./gizmos.js";
import { capturePose, registerInverseDepth, registerPoints } from "./view-registration.js";

// Only color-only layers use this flat rectangle (u, v, displacement).
const plane = new Float32Array([0, 0, 0, 0, 1, 0, 1, 0, 0, 1, 1, 0]);
const identityBasis = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const rootEye = [0, 0, 0];
const vert = `#version 300 es
precision highp float;
in vec2 uv; in float displacement;
uniform float layerD, strength, imageAspect, viewportAspect, fit, focus, pointSize;
uniform vec2 angles, pan, framebufferSize;
uniform float halfHeight;
uniform mat3 sourceBasis;
uniform vec3 sourceEye;
uniform float sourceHalfHeight, sourceOrthoDistance, overlapBias;
uniform highp int registeredSource;
uniform highp int pointCloud, orthoMode;
out vec2 texUv; out float distanceFromSource; out vec3 surfacePosition; out float viewDepth;
void main(){
  float d=layerD*exp(strength*displacement);
  d=registeredSource==1?clamp(d,.026,199.):clamp(d,.12,90.);
  float rayScale=sourceOrthoDistance>0.?sourceOrthoDistance:d;
  vec2 xy=vec2((uv.x*2.-1.)*imageAspect,1.-uv.y*2.)*rayScale*sourceHalfHeight;
  surfacePosition=sourceEye+sourceBasis*vec3(xy,-d);
  vec3 p=surfacePosition+vec3(-pan,focus);
  float cy=cos(angles.x),sy=sin(angles.x),cp=cos(angles.y),sp=sin(angles.y);
  vec3 v=vec3(cy*p.x-sy*p.z,p.y,sy*p.x+cy*p.z);
  v=vec3(v.x,cp*v.y-sp*v.z,sp*v.y+cp*v.z-focus);
  const float nearZ=0.025,farZ=200.;
  gl_Position=vec4(v.x*fit/(halfHeight*viewportAspect),v.y*fit/halfHeight,
    -(farZ+nearZ)/(farZ-nearZ)*v.z-2.*farZ*nearZ/(farZ-nearZ),-v.z);
  if(orthoMode==1){
    gl_Position=vec4(v.x*fit/(halfHeight*viewportAspect*focus),v.y*fit/(halfHeight*focus),
      (-2.*v.z-farZ-nearZ)/(farZ-nearZ),1.);
  }
  viewDepth=-v.z;
  // Give the older view the depth test at near-coincident surfaces. This
  // subpixel tie break never shifts the XY projection or recorded camera Z.
  float dz=overlapBias*min(.025,.005*max(.0,viewDepth));
  if(viewDepth>nearZ) gl_Position.z+=orthoMode==1
    ? 2.*dz/(farZ-nearZ)
    : (2.*farZ*nearZ/(farZ-nearZ))*dz/(viewDepth+dz);
  gl_PointSize=pointSize;
  if(pointCloud==1 && gl_Position.w>0.){
    // Align the point footprint to whole framebuffer pixels to preserve the source alpha.
    vec2 windowCenter=(gl_Position.xy/gl_Position.w*.5+.5)*framebufferSize;
    vec2 pixelCenter=floor(windowCenter-.5*pointSize+.5)+.5*pointSize;
    gl_Position.xy=(2.*pixelCenter/framebufferSize-1.)*gl_Position.w;
  }
  texUv=uv*d;distanceFromSource=d;
}`;
const frag = `#version 300 es
precision highp float;
precision highp int;
in vec2 texUv; in float distanceFromSource; in vec3 surfacePosition; in float viewDepth;
uniform sampler2D colorMap,normalMap,glossMap,albedoMap;
uniform int depthMode,transparentPass,lightCount,hasNormal,hasGloss,hasAlbedo;
uniform highp int pointCloud,orthoMode;
uniform vec4 lightData[${MAX_LIGHTS}];
uniform vec3 lightColor[${MAX_LIGHTS}], eye;
uniform vec4 spotData[${MAX_LIGHTS}];
uniform float spotInner[${MAX_LIGHTS}];
uniform vec3 viewAxis;
uniform mat3 sourceBasis;
out vec4 outColor;
vec4 sampleMap(sampler2D image, vec2 uv){
  if(pointCloud==1){
    ivec2 size=textureSize(image,0);
    ivec2 texel=clamp(ivec2(uv*vec2(size)),ivec2(0),size-1);
    return texelFetch(image,texel,0);
  }
  return texture(image,uv);
}
vec3 unitVector(vec3 v){return v*inversesqrt(max(dot(v,v),1e-8));}
vec3 toLinear(vec3 v){
  return mix(v/12.92,pow((v+.055)/1.055,vec3(2.4)),greaterThan(v,vec3(.04045)));
}
vec3 toDisplay(vec3 v){
  return mix(12.92*v,1.055*pow(v,vec3(1./2.4))-.055,greaterThan(v,vec3(.0031308)));
}
vec3 illuminate(vec3 albedo, vec2 uv){
  vec3 normal=vec3(0.,0.,1.);
  if(hasNormal==1){
    vec4 sampleN=sampleMap(normalMap,uv);
    if(sampleN.a>.004){
      // Gemini encodes camera-space X as (1 - Nx) / 2; Y is up and Z faces the lens.
      vec3 n=(2.*sampleN.rgb/sampleN.a-1.)*vec3(-1.,1.,1.);
      if(dot(n,n)>.0001) normal=unitVector(mix(normal,unitVector(n),sampleN.a));
    }
  }
  normal=unitVector(sourceBasis*normal);
  float gloss=0.;
  if(hasGloss==1){
    vec4 g=sampleMap(glossMap,uv);
    if(g.a>.004) gloss=dot(g.rgb/g.a,vec3(.2126,.7152,.0722));
  }
  vec3 view=orthoMode==1?viewAxis:unitVector(eye-surfacePosition);
  vec3 lit=albedo*.22;
  for(int i=0;i<${MAX_LIGHTS};i++){
    if(i>=lightCount) break;
    vec3 ray=lightData[i].xyz-surfacePosition;
    float distance2=dot(ray,ray);
    vec3 light=unitVector(ray);
    float beam=1.;
    if(spotData[i].w>=0.)
      beam=smoothstep(spotData[i].w,spotInner[i],dot(-light,spotData[i].xyz));
    float diffuse=max(dot(normal,light),0.);
    float specular=0.;
    if(diffuse>0. && gloss>0.){
      vec3 halfway=unitVector(light+view);
      specular=.6*gloss*pow(max(dot(normal,halfway),0.),mix(8.,128.,gloss*gloss));
    }
    vec3 radiance=lightColor[i]*lightData[i].w*beam/(1.+.12*distance2);
    lit+=radiance*(albedo*diffuse+specular);
  }
  return toDisplay(lit);
}
void main(){
  vec2 uv=texUv/distanceFromSource;
  vec4 c=sampleMap(colorMap,uv);
  if(depthMode==2){
    if(c.a<.1) discard;
    int z=int(round(clamp(viewDepth/200.,0.,1.)*16777215.));
    outColor=vec4(vec3(z&255,(z>>8)&255,(z>>16)&255)/255.,1.);
    return;
  }
  if(c.a<0.004 || (transparentPass==0 && c.a<0.995) || (transparentPass==1 && c.a>=0.995)) discard;
  if(depthMode==1){float z=clamp(1.-log(max(1.,viewDepth))/log(12.),0.,1.);c.rgb=vec3(z)*c.a;}
  else if(lightCount>0){
    vec3 base=c.rgb/c.a;
    if(hasAlbedo==1){
      vec4 a=sampleMap(albedoMap,uv);
      if(a.a>.004) base=a.rgb/a.a;
    }
    c.rgb=clamp(illuminate(toLinear(base),uv),0.,1.)*c.a;
  }
  outColor=c;
}`;
export const defaultCamera = () => ({
  yaw: 0,
  pitch: 0,
  x: 0,
  y: 0,
  zoom: 1,
  focus: 4,
  ortho: false,
});
export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = canvas.getContext("webgl2", {
      alpha: true,
      antialias: true,
      premultipliedAlpha: true,
      preserveDrawingBuffer: false,
    });
    if (!gl) throw Error("WebGL 2 is unavailable. Enable hardware acceleration and reopen the page.");
    this.gl = gl;
    this.camera = defaultCamera();
    this.halfHeight = 0.45;
    this.dataTextures = new WeakMap();
    this.colorTextures = new WeakMap();
    this.lights = [];
    this.lightPositions = new Float32Array(MAX_LIGHTS * 4);
    this.lightColors = new Float32Array(MAX_LIGHTS * 3);
    this.spotData = new Float32Array(MAX_LIGHTS * 4);
    this.spotInner = new Float32Array(MAX_LIGHTS);
    const shader = (type, source) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, source);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS))
        throw Error(gl.getShaderInfoLog(s));
      return s;
    };
    const program = gl.createProgram();
    gl.attachShader(program, shader(gl.VERTEX_SHADER, vert));
    gl.attachShader(program, shader(gl.FRAGMENT_SHADER, frag));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS))
      throw Error(gl.getProgramInfoLog(program));
    this.p = program;
    gl.useProgram(program);
    this.u = Object.fromEntries(
      "layerD strength imageAspect viewportAspect fit focus halfHeight angles pan depthMode transparentPass pointSize pointCloud framebufferSize eye lightCount hasNormal hasGloss hasAlbedo orthoMode viewAxis sourceBasis sourceEye sourceHalfHeight sourceOrthoDistance registeredSource overlapBias"
        .split(" ")
        .map((n) => [n, gl.getUniformLocation(program, n)]),
    );
    this.u.lightData = gl.getUniformLocation(program, "lightData[0]");
    this.u.lightColor = gl.getUniformLocation(program, "lightColor[0]");
    this.u.spotData = gl.getUniformLocation(program, "spotData[0]");
    this.u.spotInner = gl.getUniformLocation(program, "spotInner[0]");
    for (const [unit, name] of ["colorMap", "normalMap", "glossMap", "albedoMap"].entries())
      gl.uniform1i(gl.getUniformLocation(program, name), unit);
    this.uv = gl.getAttribLocation(program, "uv");
    this.disp = gl.getAttribLocation(program, "displacement");
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }
  texture(image, material = false) {
    const gl = this.gl;
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, material ? gl.NONE : gl.BROWSER_DEFAULT_WEBGL);
    const limit = Math.min(4096, gl.getParameter(gl.MAX_TEXTURE_SIZE));
    let source = image;
    if (Math.max(image.naturalWidth, image.naturalHeight) > limit) {
      source = document.createElement("canvas");
      const scale = limit / Math.max(image.naturalWidth, image.naturalHeight);
      source.width = Math.max(1, Math.round(image.naturalWidth * scale));
      source.height = Math.max(1, Math.round(image.naturalHeight * scale));
      source.getContext("2d").drawImage(image, 0, 0, source.width, source.height);
    }
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.generateMipmap(gl.TEXTURE_2D);
    return texture;
  }
  build(layer) {
    const gl = this.gl;
    const registered = layer.registration;
    let vertices = layer.map ? depthPoints(layer.map, layer.encoding, !!registered) : plane;
    if (registered && layer.map) registerPoints(vertices, registered, layer.encoding);
    gl.activeTexture(gl.TEXTURE0);
    const tex = layer.gpu?.tex || this.texture(layer.color.image);
    const materials = layer.gpu?.materials || {};
    if (layer.gpu) this.dispose(layer, true);
    const vao = gl.createVertexArray(),
      vb = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vb);
    gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(this.uv);
    gl.vertexAttribPointer(this.uv, 2, gl.FLOAT, false, 12, 0);
    gl.enableVertexAttribArray(this.disp);
    gl.vertexAttribPointer(this.disp, 1, gl.FLOAT, false, 12, 8);
    gl.bindVertexArray(null);
    layer.gpu = {
      vao,
      vb,
      tex,
      materials,
      count: layer.requireDepth && !layer.map ? 0 : vertices.length / 3,
      primitive: layer.map ? gl.POINTS : gl.TRIANGLE_STRIP,
    };
  }
  dispose(layer, keepTexture = false) {
    const g = layer.gpu;
    if (!g) return;
    const gl = this.gl;
    gl.deleteVertexArray(g.vao);
    gl.deleteBuffer(g.vb);
    if (!keepTexture) {
      gl.deleteTexture(g.tex);
      for (const map of Object.values(g.materials)) this.releaseMaterial(map);
    }
    layer.gpu = null;
  }
  frameFit(viewportAspect, sceneAspect) {
    return Math.min(0.85, (0.87 * viewportAspect) / sceneAspect) * this.camera.zoom;
  }
  eyePosition() {
    const cam = this.camera, radius = cam.focus * Math.cos(cam.pitch);
    return [
      cam.x + radius * Math.sin(cam.yaw),
      cam.y + cam.focus * Math.sin(cam.pitch),
      -cam.focus + radius * Math.cos(cam.yaw),
    ];
  }
  cameraFrame() {
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const cam = this.camera, aspect = rect.width / rect.height;
    const fit = this.frameFit(aspect, this.sceneAspect || 1);
    const cy = Math.cos(cam.yaw), sy = Math.sin(cam.yaw);
    const cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
    const eye = this.eyePosition();
    const right = [cy, 0, -sy], up = [-sy*sp, cp, -cy*sp], back = [sy*cp, sp, cy*cp];
    const scale = rect.height * fit / (2 * this.halfHeight);
    return {
      rect,
      project(point) {
        const [x,y,z] = point.map((v,i) => v-eye[i]);
        const depth = -(x*back[0]+y*back[1]+z*back[2]);
        if (depth <= .025 || depth >= 200) return null;
        const s = scale / (cam.ortho ? cam.focus : depth);
        return { x:rect.width/2+s*(x*right[0]+z*right[2]),
          y:rect.height/2-s*(x*up[0]+y*up[1]+z*up[2]), depth };
      },
      ray(clientX,clientY) {
        const x = (clientX-rect.left-rect.width/2)/scale;
        const y = (rect.height/2-clientY+rect.top)/scale;
        const offset = right.map((v,i) => v*x+up[i]*y);
        return cam.ortho
          ? { origin:eye.map((v,i)=>v+cam.focus*offset[i]), direction:back.map(v=>-v) }
          : { origin:eye, direction:offset.map((v,i)=>v-back[i]) };
      },
    };
  }
  lightPositionAt(clientX, clientY) {
    const frame = this.cameraFrame();
    if (!frame) return null;
    const {origin,direction} = frame.ray(clientX,clientY), cam = this.camera;
    const hit = (-cam.focus - origin[2]) / direction[2];
    // Edge-on views can miss the source-aligned plane. Use the focus plane facing the viewer then.
    const distance = hit > .2 && hit <= cam.focus * 3 ? hit : cam.focus;
    const t = distance - Math.min(.9 / Math.hypot(...direction), distance * .3);
    return origin.map((value, i) => value + t * direction[i]);
  }
  updateLights(depthMode) {
    const gl = this.gl;
    const count = depthMode ? 0 : Math.min(this.lights.length, MAX_LIGHTS);
    gl.uniform1i(this.u.lightCount, count);
    if (!count) return false;
    gl.uniform3fv(this.u.eye, this.eyePosition());
    const {yaw,pitch} = this.camera;
    gl.uniform3f(this.u.viewAxis, Math.sin(yaw)*Math.cos(pitch), Math.sin(pitch), Math.cos(yaw)*Math.cos(pitch));
    for (let i = 0; i < count; i++) {
      const light = this.lights[i];
      this.lightPositions.set([light.x, light.y, light.z, light.intensity], i * 4);
      if (light.type === "spot") {
        const {axis,halfAngle} = spotGeometry(light);
        this.spotData.set([...axis, Math.cos(halfAngle)], i*4);
        this.spotInner[i] = Math.cos(halfAngle*.8);
      } else this.spotData[i*4+3] = -1;
      const rgb = parseInt(light.color.slice(1), 16);
      for (let k = 0; k < 3; k++) {
        const v = ((rgb >> (16 - 8 * k)) & 255) / 255;
        this.lightColors[i * 3 + k] = v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;
      }
    }
    gl.uniform4fv(this.u.lightData, this.lightPositions);
    gl.uniform3fv(this.u.lightColor, this.lightColors);
    gl.uniform4fv(this.u.spotData, this.spotData);
    gl.uniform1fv(this.u.spotInner, this.spotInner);
    return true;
  }
  releaseMaterial(entry) {
    if (--entry.users > 0) return;
    entry.cache.delete(entry.asset);
    this.gl.deleteTexture(entry.texture);
  }
  material(layer, key, unit, lit) {
    const gl = this.gl, gpu = layer.gpu;
    let entry = gpu.materials[key];
    if (entry && entry.asset !== layer[key]) {
      this.releaseMaterial(entry);
      delete gpu.materials[key];
      entry = null;
    }
    gl.activeTexture(unit);
    if (lit && layer[key] && !entry) {
      const asset = layer[key], data = key !== "albedo";
      const cache = data ? this.dataTextures : this.colorTextures;
      entry = cache.get(asset);
      if (!entry) {
        entry = { asset, texture: this.texture(asset.image, data), cache, users: 0 };
        cache.set(asset, entry);
      }
      entry.users++;
      gpu.materials[key] = entry;
    }
    gl.bindTexture(gl.TEXTURE_2D, entry?.texture || gpu.tex);
    return !!entry;
  }
  captureRegistration(layers, sceneAspect, width, height) {
    const gl = this.gl;
    const framebuffer = gl.createFramebuffer();
    const color = gl.createRenderbuffer(), zbuffer = gl.createRenderbuffer();
    const oldTarget = gl.getParameter(gl.FRAMEBUFFER_BINDING);
    const oldBuffer = gl.getParameter(gl.RENDERBUFFER_BINDING);
    const viewport = gl.getParameter(gl.VIEWPORT);
    const dither = gl.isEnabled(gl.DITHER);
    const rgba = new Uint8Array(width * height * 4);
    const pose = capturePose(this.camera, this.halfHeight, width / height);
    try {
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      gl.bindRenderbuffer(gl.RENDERBUFFER, color);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, width, height);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, color);
      gl.bindRenderbuffer(gl.RENDERBUFFER, zbuffer);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, width, height);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, zbuffer);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
        throw Error("Could not capture the source geometry at this resolution.");
      // Avoid multisample resolves or dithering changing the packed depth bytes.
      gl.disable(gl.DITHER);
      this.draw(layers, "anchors", sceneAspect, {width, height});
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
    } finally {
      gl.bindFramebuffer(gl.FRAMEBUFFER, oldTarget);
      gl.bindRenderbuffer(gl.RENDERBUFFER, oldBuffer);
      gl.viewport(...viewport);
      if (dither) gl.enable(gl.DITHER);
      gl.deleteFramebuffer(framebuffer);
      gl.deleteRenderbuffer(color);
      gl.deleteRenderbuffer(zbuffer);
    }
    const depth = new Float32Array(width * height);
    for (let y = 0; y < height; y++) {
      let j = (height - 1 - y) * width * 4;
      for (let x = 0; x < width; x++, j += 4) {
        if (rgba[j + 3]) depth[y * width + x] =
          (rgba[j] + rgba[j + 1] * 256 + rgba[j + 2] * 65536) * (200 / 16777215);
      }
    }
    return {width, height, depth, pose};
  }
  registerView(anchors, map) {
    return registerInverseDepth(anchors, map);
  }
  draw(layers, mode, sceneAspect, capture = null) {
    this.sceneAspect = sceneAspect;
    const gl = this.gl,
      c = this.canvas,
      ratio = Math.min(devicePixelRatio || 1, 2);
    const w = capture?.width ?? Math.max(1, Math.round(c.clientWidth * ratio)),
      h = capture?.height ?? Math.max(1, Math.round(c.clientHeight * ratio));
    const anchors = mode === "anchors";
    if (!anchors && (c.width !== w || c.height !== h)) {
      c.width = w;
      c.height = h;
    }
    gl.viewport(0, 0, w, h);
    gl.depthMask(true);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const u = this.u,
      cam = this.camera;
    gl.useProgram(this.p);
    gl.uniform2f(u.angles, cam.yaw, cam.pitch);
    gl.uniform2f(u.pan, cam.x, cam.y);
    gl.uniform1f(u.focus, cam.focus);
    gl.uniform1f(u.halfHeight, this.halfHeight);
    gl.uniform1i(u.orthoMode, cam.ortho ? 1 : 0);
    gl.uniform1f(u.viewportAspect, w / h);
    // At the source aspect ratio the image fills the capture, without editor margins.
    gl.uniform1f(u.fit, capture ? cam.zoom : this.frameFit(w / h, sceneAspect));
    gl.uniform1i(u.depthMode, anchors ? 2 : mode === "depth" ? 1 : 0);
    const lit = this.updateLights(mode !== "scene");
    gl.uniform2f(u.framebufferSize, w, h);
    gl.uniform1f(u.pointSize, Math.max(1, Math.round(ratio)));
    const visible = layers.filter(l => l.visible && l.gpu && (mode !== "depth" || l.map));
    // Layer arrays retain view creation order even when the source view is hidden.
    const priorities = new Map();
    if (visible.some(l => !l.registration)) priorities.set(null, 0);
    for (const l of visible) {
      const view = l.registration || null;
      if (!priorities.has(view)) priorities.set(view, priorities.size);
    }
    const sorted = visible.sort((a, b) => b.distance - a.distance);
    for (let pass = 0; pass < (anchors ? 1 : 2); pass++) {
      if (pass) {
        gl.enable(gl.BLEND);
        gl.depthMask(false);
      } else {
        gl.disable(gl.BLEND);
        gl.depthMask(true);
      }
      gl.uniform1i(u.transparentPass, pass);
      for (const l of sorted) {
        const registration = l.registration, pose = registration?.pose;
        gl.uniform1i(u.registeredSource, pose ? 1 : 0);
        gl.uniformMatrix3fv(u.sourceBasis, false, pose?.basis || identityBasis);
        gl.uniform3fv(u.sourceEye, pose?.eye || rootEye);
        gl.uniform1f(u.sourceHalfHeight, pose ? pose.halfHeight / pose.camera.zoom : this.halfHeight);
        gl.uniform1f(u.sourceOrthoDistance, pose?.camera.ortho ? pose.camera.focus : 0);
        const priority = priorities.get(registration || null);
        gl.uniform1f(u.overlapBias, priority ? 1 - 1 / (priority + 1) : 0);
        gl.uniform1f(u.layerD, registration ? registration.median * l.distance / 4 : l.distance);
        gl.uniform1f(u.strength, l.strength);
        gl.uniform1f(u.imageAspect, l.color.width / l.color.height);
        gl.uniform1i(u.hasNormal, this.material(l, "normal", gl.TEXTURE1, lit));
        gl.uniform1i(u.hasGloss, this.material(l, "gloss", gl.TEXTURE2, lit));
        gl.uniform1i(u.hasAlbedo, this.material(l, "albedo", gl.TEXTURE3, lit));
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, l.gpu.tex);
        gl.bindVertexArray(l.gpu.vao);
        gl.uniform1i(u.pointCloud, l.map ? 1 : 0);
        gl.drawArrays(l.gpu.primitive, 0, l.gpu.count);
      }
    }
    gl.bindVertexArray(null);
    gl.depthMask(true);
    if (mode === "scene" && !capture) this.drawGizmos?.();
  }
}
