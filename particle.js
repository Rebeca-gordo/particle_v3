/* particles-webflow.js — Noir Comet (Webflow + Three.js + GSAP)
   - Arranque: núcleo brillante + cola (concentrado en un lado, pantalla limpia)
   - Idle: micro-movimiento (respira), pero no “viaja”
   - Click + drag: activación, el cometa fluye siguiendo el cursor (sin zoom / sin kick al soltar)
*/
(() => {
  console.log("particles-webflow.js loaded (noir-comet)");

  const params = {
    // Densidad / look
    particleCount: 22000,
    baseSize: 1.12,
    opacity: 0.62,

    // “Escena” (el radio solo para límites suaves)
    radius: 260,              // límite global suave (no es el “tamaño visible”)
    maxRadiusFactor: 1.35,

    // Cámara
    cameraRadius: 360,
    cameraHeight: 200,
    cameraOrbitSpeed: 0.00006, // MUY sutil (casi fijo)

    // Idle motion (muy suave)
    damping: 0.9925,          // alto = conserva forma
    noise: 0.00010,           // muy bajo = “noir clean”
    idleSwirl: 0.00055,       // micro curvatura interna
    idleBreath: 0.012,        // respiración sutil (0..)

    // Distribución inicial (look imagen)
    // Núcleo a la derecha (como tu referencia). Ajusta nucleusBiasX si lo quieres más a la derecha/izquierda.
    nucleusBiasX: 0.58,       // 0..1 en ancho del canvas -> convertido a mundo
    nucleusBiasY: 0.52,       // 0..1 (0 arriba, 1 abajo)
    nucleusTightness: 0.26,   // menor = núcleo más compacto
    tailLength: 280,          // largo de la cola (mundo)
    tailSpread: 0.22,         // grosor de la cola
    tailNoise: 0.10,          // irregularidad de la cola
    cleanEdgeFalloff: 0.82,   // “limpia” bordes (más alto = más limpio)

    // Interacción (click + drag)
    brushRadius: 150,
    pull: 0.062,              // atrae hacia el cursor (compacta)
    flow: 0.070,              // empuja en la dirección del drag (cola/forma)
    swirl: 0.004,             // casi nada (evita remolino circular fuerte)
    turbulence: 0.010,        // orgánico

    downIn: 0.18,             // entrada al click
    upOut: 0.48,              // salida al soltar (sin kick)
    cursorLerp: 0.14
  };

  // ====== CHECKS ======
  if (typeof THREE === "undefined") {
    console.error("THREE is not loaded. Add three.min.js before this script.");
    return;
  }
  if (typeof gsap === "undefined") {
    console.error("GSAP is not loaded. Add gsap.min.js before this script.");
    return;
  }

  const canvas = document.getElementById("bg");
  if (!canvas) {
    console.error('Canvas #bg not found. Add: <canvas id="bg"></canvas>');
    return;
  }

  // ====== THREE GLOBALS ======
  let scene, camera, renderer, points;
  let positions, velocities;
  let raycaster, plane;

  const mouseNdc = new THREE.Vector2(0, 0);
  const targetCursor = new THREE.Vector3();
  const cursor3D = new THREE.Vector3();

  // Brush único (solo activo mientras mantienes click)
  const brush = {
    pos: new THREE.Vector3(),
    dir: new THREE.Vector3(1, 0, 0),
    strength: 0,
    isDown: false
  };
  const prevBrushPos = new THREE.Vector3();

  // ====== Helpers ======
  function setRendererSize() {
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(1, rect.width);
    const h = Math.max(1, rect.height);

    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();

    const area = w * h;
    const isSmall = area < 900 * 300;
    const dpr = window.devicePixelRatio || 1;
    renderer.setPixelRatio(Math.min(dpr, isSmall ? 1 : 1.5));
  }

  function worldFromScreenBias(bx, by) {
    // Convierte un “bias” 0..1 a un punto en mundo (en el plano z=0)
    // usando raycaster y NDC
    const ndc = new THREE.Vector2(bx * 2 - 1, -(by * 2 - 1));
    raycaster.setFromCamera(ndc, camera);
    const out = new THREE.Vector3();
    raycaster.ray.intersectPlane(plane, out);
    return out;
  }

  function randn() {
    // normal approx (Box-Muller)
    let u = 0, v = 0;
    while (u === 0) u = Math.random();
    while (v === 0) v = Math.random();
    return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
  }

  // ====== Partículas (distribución tipo imagen) ======
  function createParticles() {
    const count = params.particleCount;

    const geom = new THREE.BufferGeometry();
    positions = new Float32Array(count * 3);
    velocities = new Float32Array(count * 3);

    // Definimos “nucleus” y “tail” en mundo, después de que cámara/plane existan
    const nucleus = worldFromScreenBias(params.nucleusBiasX, params.nucleusBiasY);

    // Cola hacia arriba-derecha (como tu referencia). Ajusta si quieres otra dirección.
    const tailDir = new THREE.Vector3(0.95, 0.25, 0.10).normalize();
    const up = new THREE.Vector3(0, 1, 0);
    const side = new THREE.Vector3().crossVectors(tailDir, up).normalize();
    const bin = new THREE.Vector3().crossVectors(side, tailDir).normalize();

    for (let i = 0; i < count; i++) {
      const i3 = i * 3;

      // Mezcla: núcleo denso + cola larga + poco “haze” alrededor del flujo
      // Esto evita que haya puntos “por todo”
      const r = Math.random();

      // t: posición a lo largo de la cola (0 núcleo, 1 extremo)
      // usamos una distribución sesgada: muchos cerca del núcleo, algunos lejos (cola difusa)
      const t = Math.pow(Math.random(), 0.55);

      // ancho de cola crece con t (más difusa al final)
      const spread = (params.tailSpread * params.tailLength) * (0.12 + 0.95 * t);

      // offset lateral (gaussiano) en la sección transversal
      const ox = randn() * spread;
      const oy = randn() * spread * 0.70;

      // “haze” mínimo (muy controlado)
      const haze = Math.pow(Math.random(), 2.6) * params.tailLength * 0.12;
      const hazeSide = (Math.random() - 0.5) * haze;
      const hazeUp = (Math.random() - 0.5) * haze * 0.55;

      // Núcleo: más compacto y brillante (muchos puntos cerca)
      // Cola: a lo largo de tailDir
      const coreTight = params.nucleusTightness * params.tailLength;
      const coreX = randn() * coreTight;
      const coreY = randn() * coreTight * 0.65;
      const coreZ = randn() * coreTight * 0.35;

      // Elegimos si el punto pertenece al núcleo o a la cola (sin “rellenar toda la pantalla”)
      // r < 0.55: núcleo+zona cercana
      // else: cola
      let px, py, pz;

      if (r < 0.58) {
        // núcleo (muy denso)
        px = nucleus.x + coreX;
        py = nucleus.y + coreY;
        pz = nucleus.z + coreZ;
      } else {
        // cola (desde el núcleo hacia fuera)
        const along = (t * params.tailLength);
        // irregularidad “noir” (pequeña)
        const wob = (Math.random() - 0.5) * params.tailNoise * params.tailLength * (0.15 + 0.6 * t);

        const alongVec = new THREE.Vector3().copy(tailDir).multiplyScalar(along + wob);
        const offVec =
          new THREE.Vector3().copy(side).multiplyScalar(ox + hazeSide)
            .add(new THREE.Vector3().copy(bin).multiplyScalar(oy + hazeUp));

        const pos = new THREE.Vector3().copy(nucleus).add(alongVec).add(offVec);

        // “limpieza” de bordes: empuja puntos demasiado extremos hacia dentro
        // para que la pantalla quede limpia
        const fall = params.cleanEdgeFalloff;
        pos.x = nucleus.x + (pos.x - nucleus.x) * (fall + (1 - fall) * (1 - t * 0.25));
        pos.y = nucleus.y + (pos.y - nucleus.y) * (fall + (1 - fall) * (1 - t * 0.20));

        px = pos.x; py = pos.y; pz = pos.z;
      }

      positions[i3] = px;
      positions[i3 + 1] = py;
      positions[i3 + 2] = pz;

      velocities[i3] = velocities[i3 + 1] = velocities[i3 + 2] = 0;
    }

    geom.setAttribute("position", new THREE.BufferAttribute(positions, 3));

    // hard-edge circle sprite
    const sprite = document.createElement("canvas");
    sprite.width = 48; sprite.height = 48;
    const ctx = sprite.getContext("2d");
    ctx.clearRect(0, 0, 48, 48);
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = "white";
    ctx.beginPath();
    ctx.arc(24, 24, 18, 0, Math.PI * 2);
    ctx.fill();

    const tex = new THREE.CanvasTexture(sprite);
    tex.minFilter = THREE.NearestFilter;
    tex.magFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;

    const mat = new THREE.PointsMaterial({
      size: params.baseSize,
      sizeAttenuation: true,
      map: tex,
      transparent: true,
      opacity: params.opacity,
      blending: THREE.AdditiveBlending,
      depthTest: false,
      depthWrite: false
    });
    mat.alphaTest = 0.05;

    points = new THREE.Points(geom, mat);
    points.frustumCulled = false;
    scene.add(points);
  }

  // ====== Init ======
  function init() {
    scene = new THREE.Scene();

    camera = new THREE.PerspectiveCamera(45, 1, 0.1, 4000);
    camera.position.set(0, params.cameraHeight, params.cameraRadius);

    renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
    renderer.setClearAlpha(0);
    if (THREE.SRGBColorSpace) renderer.outputColorSpace = THREE.SRGBColorSpace;

    raycaster = new THREE.Raycaster();
    plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);

    setRendererSize();

    // IMPORTANT: crea partículas después de setRendererSize y con plane/raycaster listos
    createParticles();

    try {
      const ro = new ResizeObserver(() => setRendererSize());
      ro.observe(canvas);
    } catch {
      window.addEventListener("resize", setRendererSize);
    }

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerdown", onPointerDown, { passive: true });
    window.addEventListener("pointerup", onPointerUp, { passive: true });
    window.addEventListener("pointercancel", onPointerUp, { passive: true });

    // cursor inicial
    mouseNdc.set(0, 0);
    raycaster.setFromCamera(mouseNdc, camera);
    raycaster.ray.intersectPlane(plane, targetCursor);
    cursor3D.copy(targetCursor);

    brush.pos.copy(cursor3D);
    prevBrushPos.copy(cursor3D);

    animate();
  }

  function updateTargetFromEvent(e) {
    const rect = canvas.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width;
    const y = (e.clientY - rect.top) / rect.height;

    mouseNdc.x = x * 2 - 1;
    mouseNdc.y = -(y * 2 - 1);

    raycaster.setFromCamera(mouseNdc, camera);
    raycaster.ray.intersectPlane(plane, targetCursor);
  }

  function onPointerMove(e) {
    updateTargetFromEvent(e);
  }

  function onPointerDown(e) {
    updateTargetFromEvent(e);

    brush.isDown = true;
    cursor3D.copy(targetCursor);

    brush.pos.copy(cursor3D);
    prevBrushPos.copy(cursor3D);

    gsap.killTweensOf(brush);
    gsap.to(brush, { strength: 1, duration: params.downIn, ease: "power2.out" });
  }

  function onPointerUp() {
    brush.isDown = false;

    gsap.killTweensOf(brush);
    gsap.to(brush, { strength: 0, duration: params.upOut, ease: "power2.out" });
  }

  // ====== Loop ======
  let time = 0;
  const tmp = new THREE.Vector3();
  const relaxDir = new THREE.Vector3(1, 0, 0);

  function animate() {
    requestAnimationFrame(animate);
    time += 0.016;

    // Cámara: orbit mínimo (casi imperceptible)
    const ang = time * params.cameraOrbitSpeed;
    camera.position.x = Math.sin(ang) * params.cameraRadius;
    camera.position.z = Math.cos(ang) * params.cameraRadius;
    camera.position.y = params.cameraHeight;
    camera.lookAt(0, 0, 0);

    cursor3D.lerp(targetCursor, params.cursorLerp);

    // Brush sigue cursor solo si está down
    if (brush.isDown) {
      brush.pos.lerp(cursor3D, 0.38);

      // Dirección según el drag
      const dx = brush.pos.x - prevBrushPos.x;
      const dy = brush.pos.y - prevBrushPos.y;
      const dz = brush.pos.z - prevBrushPos.z;
      const dlen = Math.sqrt(dx * dx + dy * dy + dz * dz);

      if (dlen > 0.001) {
        brush.dir.set(dx / dlen, dy / dlen, dz / dlen);
      } else {
        brush.dir.lerp(relaxDir, 0.03).normalize();
      }
      prevBrushPos.copy(brush.pos);
    } else {
      // idle: dirección se relaja
      brush.dir.lerp(relaxDir, 0.006).normalize();
    }

    const posAttr = points.geometry.attributes.position;
    const p = posAttr.array;

    const maxR = params.radius * params.maxRadiusFactor;
    const breath = 1 + Math.sin(time * 0.35) * params.idleBreath;

    for (let i = 0; i < p.length; i += 3) {
      let x = p[i], y = p[i + 1], z = p[i + 2];
      let vx = velocities[i], vy = velocities[i + 1], vz = velocities[i + 2];

      // Idle micro motion (no viaja, solo textura interna)
      vx += (Math.random() - 0.5) * params.noise;
      vy += (Math.random() - 0.5) * params.noise;
      vz += (Math.random() - 0.5) * (params.noise * 0.7);

      // Micro curvatura interna (no remolino grande)
      // (pequeña rotación alrededor del eje z)
      const isw = params.idleSwirl * breath;
      vx += (-y) * isw * 0.0008;
      vy += ( x) * isw * 0.0008;

      // Interacción solo si strength > 0
      const s = brush.strength;
      if (s > 0.0008) {
        const bx = brush.pos.x, by = brush.pos.y, bz = brush.pos.z;
        const dx = bx - x, dy = by - y, dz = bz - z;
        const dist = Math.sqrt(dx * dx + dy * dy + dz * dz) + 1e-6;

        if (dist < params.brushRadius) {
          const influence = 1 - (dist / params.brushRadius);
          const inf2 = influence * influence;

          // Pull (compacta hacia el cursor)
          const pull = params.pull * s * inf2;
          vx += (dx / dist) * pull;
          vy += (dy / dist) * pull;
          vz += (dz / dist) * pull;

          // Flow (cola direccional según drag)
          const flow = params.flow * s * inf2;
          vx += brush.dir.x * flow;
          vy += brush.dir.y * flow;
          vz += brush.dir.z * flow;

          // Swirl mínimo (solo textura, evita remolinos)
          const swirl = params.swirl * s * inf2;
          vx += (-dy / dist) * swirl;
          vy += ( dx / dist) * swirl;

          // Turbulencia suave
          const turb = params.turbulence * s * inf2;
          vx += (Math.random() - 0.5) * turb;
          vy += (Math.random() - 0.5) * turb;
          vz += (Math.random() - 0.5) * (turb * 0.7);
        }
      }

      // Damping
      vx *= params.damping;
      vy *= params.damping;
      vz *= params.damping;

      // Integración
      x += vx; y += vy; z += vz;

      // Bound suave
      const len = Math.sqrt(x * x + y * y + z * z);
      if (len > maxR) {
        const sc = maxR / (len + 1e-6);
        x *= sc; y *= sc; z *= sc;
        vx *= 0.35; vy *= 0.35; vz *= 0.35;
      }

      p[i] = x; p[i + 1] = y; p[i + 2] = z;
      velocities[i] = vx; velocities[i + 1] = vy; velocities[i + 2] = vz;
    }

    posAttr.needsUpdate = true;
    renderer.render(scene, camera);
  }

  if (document.readyState === "loading") {
    window.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
