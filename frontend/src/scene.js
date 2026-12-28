import {
  BufferGeometry, CanvasTexture, DoubleSide, Float32BufferAttribute, Group, Mesh, MeshBasicMaterial,
  PerspectiveCamera, PlaneGeometry, Points, PointsMaterial, Scene, SRGBColorSpace, TorusGeometry,
  CylinderGeometry, CircleGeometry, WebGLRenderer,
} from "three";

const PAGES = 14;
const DUST = 220;

/** A sheet of paper with ruled "ink" lines, drawn on a canvas so no image file is needed. */
function pageTexture(paper, ink) {
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 176;
  const g = c.getContext("2d");
  g.fillStyle = paper;
  g.fillRect(0, 0, c.width, c.height);
  g.strokeStyle = ink;
  g.lineWidth = 3;
  g.strokeRect(1.5, 1.5, c.width - 3, c.height - 3);
  g.globalAlpha = 0.6;
  g.lineWidth = 5;
  for (let y = 30; y < 156; y += 18) {
    g.beginPath();
    g.moveTo(18, y);
    g.lineTo(y % 36 ? 110 : 84, y);
    g.stroke();
  }
  const texture = new CanvasTexture(c);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

export function mountScene(host) {
  const renderer = new WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  host.appendChild(renderer.domElement);

  const scene = new Scene();
  const camera = new PerspectiveCamera(40, 1, 0.1, 100);
  camera.position.set(0, 0, 9);
  const root = new Group();
  scene.add(root);

  // Lens: rim, glass and handle.
  const accent = new MeshBasicMaterial();
  const glass = new MeshBasicMaterial({ transparent: true, opacity: 0.1, side: DoubleSide, depthWrite: false });
  const lens = new Group();
  const handle = new Mesh(new CylinderGeometry(0.1, 0.13, 1.1, 20), accent);
  handle.position.set(0.93, -0.93, 0);
  handle.rotation.z = Math.PI / 4;
  lens.add(new Mesh(new TorusGeometry(0.8, 0.085, 20, 80), accent), new Mesh(new CircleGeometry(0.78, 64), glass), handle);
  root.add(lens);

  const sheet = new PlaneGeometry(0.56, 0.77);
  const paper = new MeshBasicMaterial({ side: DoubleSide });
  const pages = Array.from({ length: PAGES }, (_, i) => {
    const mesh = new Mesh(sheet, paper);
    root.add(mesh);
    return { mesh, angle: (i / PAGES) * Math.PI * 2, lift: Math.sin(i * 2.4) * 0.55, spin: i * 0.7 };
  });

  // Ink motes scattered behind the pages (fixed pattern, so it looks the same every visit).
  const dots = [];
  for (let i = 0; i < DUST; i++) {
    dots.push(Math.sin(i * 12.9898) * 7, Math.sin(i * 78.233) * 2.2, Math.sin(i * 37.719) * 2.5 - 1.5);
  }
  const dustGeometry = new BufferGeometry();
  dustGeometry.setAttribute("position", new Float32BufferAttribute(dots, 3));
  const dustMaterial = new PointsMaterial({ size: 0.035, transparent: true, opacity: 0.55 });
  const dust = new Points(dustGeometry, dustMaterial);
  scene.add(dust);

  const applyTheme = () => {
    const css = getComputedStyle(document.documentElement);
    const color = (name) => css.getPropertyValue(name).trim();
    accent.color.set(color("--brand-accent"));
    glass.color.set(color("--brand-accent"));
    dustMaterial.color.set(color("--warm"));
    paper.map?.dispose();
    paper.map = pageTexture(color("--sheet-elev"), color("--brand-accent"));
    paper.needsUpdate = true;
  };

  const pointer = { x: 0, y: 0 };
  const draw = (ms) => {
    const t = ms / 1000;
    for (const { mesh, angle, lift, spin } of pages) {
      const a = angle + t * 0.18;
      mesh.position.set(Math.cos(a) * 3.3, lift + Math.sin(t * 0.8 + spin) * 0.18, Math.sin(a) * 1.5);
      mesh.rotation.set(Math.sin(t * 0.5 + spin) * 0.3, -a * 0.6 + spin, Math.sin(spin) * 0.25);
    }
    lens.rotation.y = Math.sin(t * 0.5) * 0.45;
    lens.position.y = Math.sin(t * 0.9) * 0.1;
    dust.rotation.z = Math.sin(t * 0.05) * 0.08;
    root.rotation.y += (pointer.x * 0.35 - root.rotation.y) * 0.05;
    root.rotation.x += (pointer.y * 0.2 - root.rotation.x) * 0.05;
    renderer.render(scene, camera);
  };

  const still = window.matchMedia("(prefers-reduced-motion: reduce)");
  let visible = true;
  const run = () => {
    const animate = visible && !document.hidden && !still.matches;
    renderer.setAnimationLoop(animate ? draw : null);
    if (!animate) draw(2000);
  };

  const resize = new ResizeObserver(() => {
    const { clientWidth: w, clientHeight: h } = host;
    if (!w || !h) return;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    // Pull back on narrow screens so the whole orbit stays in view.
    camera.position.z = Math.max(7, 11 / camera.aspect);
    camera.updateProjectionMatrix();
    draw(performance.now());
  });
  const seen = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    run();
  });
  const theme = new MutationObserver(() => {
    applyTheme();
    run();
  });
  const onPointer = (e) => {
    pointer.x = e.clientX / window.innerWidth - 0.5;
    pointer.y = e.clientY / window.innerHeight - 0.5;
  };

  applyTheme();
  resize.observe(host);
  seen.observe(host);
  theme.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  window.addEventListener("pointermove", onPointer, { passive: true });
  document.addEventListener("visibilitychange", run);
  still.addEventListener("change", run);
  run();

  return () => {
    renderer.setAnimationLoop(null);
    resize.disconnect();
    seen.disconnect();
    theme.disconnect();
    window.removeEventListener("pointermove", onPointer);
    document.removeEventListener("visibilitychange", run);
    still.removeEventListener("change", run);
    scene.traverse((o) => o.geometry?.dispose());
    paper.map?.dispose();
    [accent, glass, paper, dustMaterial].forEach((m) => m.dispose());
    renderer.dispose();
    renderer.domElement.remove();
  };
}
