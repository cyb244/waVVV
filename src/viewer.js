/**
 * viewer.js  –  GaussianSplats3D wrapper
 *
 * Responsibilities:
 *  - Initialize and manage the @mkkellogg/gaussian-splats-3d Viewer
 *  - Load .splat / .ply / .ksplat files from a File object
 *  - Toggle "annotation placement" mode and fire a callback with the 3-D world
 *    coordinate of the click (estimated via ray cast to the OrbitControls target
 *    plane – good enough for annotation pinning without requiring splat geometry
 *    intersection)
 *  - Project world positions to 2-D canvas coordinates for HTML label overlay
 */

import * as GaussianSplats3D from '@mkkellogg/gaussian-splats-3d';
import * as THREE from 'three';

export class SplatViewer {
  /** @param {HTMLElement} container */
  constructor(container) {
    this._container  = container;
    this._viewer     = null;
    this._objUrl     = null;
    this._loaded     = false;
    this._annotMode  = false;

    /** Called with { x, y, z } when user clicks in annotation mode */
    this.onAnnotationPlace = null;

    this._mouseDownPos = { x: 0, y: 0 };
    this._dragging     = false;

    this._init();
  }

  // ──────────────────────────────────────────────────────────────────────────
  // Private helpers
  // ──────────────────────────────────────────────────────────────────────────

  _init() {
    this._viewer = new GaussianSplats3D.Viewer({
      rootElement:             this._container,
      sharedMemoryForWorkers:  false,
      selfDrivenMode:          true,
      // Start with a reasonable camera
      initialCameraPosition:  [0, 0, 5],
      initialCameraLookAt:    [0, 0, 0],
    });

    // Pointer-down to detect drag vs. click
    this._container.addEventListener('mousedown', (e) => {
      this._mouseDownPos = { x: e.clientX, y: e.clientY };
      this._dragging = false;
    });
    this._container.addEventListener('mousemove', (e) => {
      const dx = e.clientX - this._mouseDownPos.x;
      const dy = e.clientY - this._mouseDownPos.y;
      if (Math.abs(dx) > 4 || Math.abs(dy) > 4) this._dragging = true;
    });
    this._container.addEventListener('click', (e) => {
      if (!this._annotMode || !this._loaded || this._dragging) return;
      e.preventDefault();
      this._handleAnnotationClick(e);
    });
  }

  _handleAnnotationClick(event) {
    const rect   = this._container.getBoundingClientRect();
    const ndcX   = ((event.clientX - rect.left) / rect.width)  * 2 - 1;
    const ndcY   = -((event.clientY - rect.top)  / rect.height) * 2 + 1;

    const camera    = this._viewer.camera;
    if (!camera) return;

    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), camera);

    // Depth: distance from camera to the OrbitControls target
    let depth = 5;
    try {
      const target = this._viewer.controls?.target;
      if (target) depth = camera.position.distanceTo(target);
    } catch (_) { /* ignore */ }
    depth = Math.max(depth, 0.5);

    const worldPos = new THREE.Vector3();
    raycaster.ray.at(depth, worldPos);

    this.onAnnotationPlace?.({ x: worldPos.x, y: worldPos.y, z: worldPos.z });
  }

  // ──────────────────────────────────────────────────────────────────────────
  // Public API
  // ──────────────────────────────────────────────────────────────────────────

  /** Load a 3DGS file. Returns a Promise that resolves when ready. */
  async loadFile(file) {
    // Release previous object URL
    if (this._objUrl) {
      URL.revokeObjectURL(this._objUrl);
      this._objUrl = null;
    }

    this._loaded = false;
    this._objUrl = URL.createObjectURL(file);

    await this._viewer.addSplatScene(this._objUrl, {
      splatAlphaRemovalThreshold: 5,
    });

    this._viewer.start();
    this._loaded = true;
  }

  /** Enable / disable annotation-placement cursor mode */
  setAnnotationMode(enabled) {
    this._annotMode = enabled;
    this._container.style.cursor = enabled ? 'crosshair' : '';
  }

  get annotationMode() { return this._annotMode; }
  get isLoaded()       { return this._loaded; }

  /**
   * Project a 3-D world coordinate to 2-D canvas-relative coordinates.
   * Returns null when the point is behind the camera.
   *
   * @param {{ x:number, y:number, z:number }} worldPos
   * @returns {{ x:number, y:number } | null}
   */
  projectToScreen(worldPos) {
    const camera = this._viewer?.camera;
    if (!camera) return null;

    const vec = new THREE.Vector3(worldPos.x, worldPos.y, worldPos.z);
    vec.project(camera);

    // Behind camera: NDC z > 1
    if (vec.z > 1) return null;

    // Is the point actually in front of the camera?
    const cameraDir = new THREE.Vector3();
    camera.getWorldDirection(cameraDir);
    const toPoint = new THREE.Vector3(worldPos.x, worldPos.y, worldPos.z).sub(camera.position);
    if (toPoint.dot(cameraDir) < 0) return null;

    const rect = this._container.getBoundingClientRect();
    return {
      x: (vec.x + 1) / 2 * rect.width,
      y: -(vec.y - 1) / 2 * rect.height,
    };
  }

  /** Clean up GPU resources */
  dispose() {
    if (this._objUrl) URL.revokeObjectURL(this._objUrl);
    try { this._viewer?.dispose?.(); } catch (_) { /* ignore */ }
  }
}
