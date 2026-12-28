import { useEffect, useRef } from "react";

/** Decorative header art: loose pages circling a magnifying lens. Three.js loads after the page does. */
export default function Scene3D() {
  const host = useRef(null);

  useEffect(() => {
    let cancelled = false;
    let dispose = () => {};
    import("./scene.js")
      .then(({ mountScene }) => {
        if (!cancelled && host.current) dispose = mountScene(host.current);
      })
      .catch(() => {}); // No WebGL or a failed download: the page works without the art.
    return () => {
      cancelled = true;
      dispose();
    };
  }, []);

  return <div ref={host} className="scene-3d" aria-hidden="true" />;
}
