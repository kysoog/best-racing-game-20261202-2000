// The WebGL2 layer: one place that knows how to make a program, upload a mesh
// and own the shadow map. Everything above this file draws with these calls.

export class Gl {
  constructor(canvas) {
    const options = { antialias: true, alpha: false, depth: true, stencil: false, preserveDrawingBuffer: true };
    const gl = canvas.getContext('webgl2', options);
    if (!gl) throw new Error('this browser has no WebGL2, so the game cannot draw');
    this.gl = gl;
    this.canvas = canvas;
    this.shadowSize = 2048;
    this.meshes = new Set();
    this.createShadowMap();
  }

  // Compile one shader and report the log when it fails.
  compile(type, source) {
    const gl = this.gl;
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(shader);
      gl.deleteShader(shader);
      throw new Error(`shader did not compile: ${log}`);
    }
    return shader;
  }

  // Link a program and collect the uniforms the renderer uses.
  program(vertexSource, fragmentSource, uniformNames) {
    const gl = this.gl;
    const vertex = this.compile(gl.VERTEX_SHADER, vertexSource);
    const fragment = this.compile(gl.FRAGMENT_SHADER, fragmentSource);
    const handle = gl.createProgram();
    gl.attachShader(handle, vertex);
    gl.attachShader(handle, fragment);
    gl.linkProgram(handle);
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    if (!gl.getProgramParameter(handle, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(handle);
      gl.deleteProgram(handle);
      throw new Error(`program did not link: ${log}`);
    }
    const uniforms = {};
    for (const name of uniformNames) uniforms[name] = gl.getUniformLocation(handle, name);
    return { handle, uniforms };
  }

  // Upload a built mesh and remember it so the renderer can redraw it.
  uploadMesh(builder, dynamic = false) {
    const gl = this.gl;
    const { data, indices, vertexCount } = builder.toBuffer();
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const vertexBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vertexBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, dynamic ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW);
    const stride = 10 * 4;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, stride, 12);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, stride, 24);
    const indexBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, dynamic ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    const mesh = { vao, vertexBuffer, indexBuffer, count: indices.length, vertexCount, capacity: data.length };
    this.meshes.add(mesh);
    return mesh;
  }

  // Replace the contents of a dynamic mesh, growing it when it needs more room.
  updateMesh(mesh, builder) {
    const gl = this.gl;
    const { data, indices } = builder.toBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.vertexBuffer);
    if (data.length > mesh.capacity) {
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
      mesh.capacity = data.length;
    } else {
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, data);
    }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.indexBuffer);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.DYNAMIC_DRAW);
    mesh.count = indices.length;
  }

  // A depth texture the sun's view is drawn into, so things cast shadows.
  createShadowMap() {
    const gl = this.gl;
    const size = this.shadowSize;
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, size, size, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
    const framebuffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, texture, 0);
    gl.drawBuffers([gl.NONE]);
    gl.readBuffer(gl.NONE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.shadowTexture = texture;
    this.shadowFramebuffer = framebuffer;
  }

  // Resize the drawing buffer to the element's size, keeping it in step with
  // the device's pixel ratio but never going past the limits of the card.
  resize() {
    const gl = this.gl;
    const ratio = Math.min(globalThis.devicePixelRatio || 1, 2);
    const width = Math.max(320, Math.floor(this.canvas.clientWidth * ratio));
    const height = Math.max(240, Math.floor(this.canvas.clientHeight * ratio));
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    gl.viewport(0, 0, width, height);
    return { width, height };
  }
}
