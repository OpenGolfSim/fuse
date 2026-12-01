import * as THREE from 'three';
import EventEmitter from 'eventemitter3';
import styles from '@/css/ui.module.css';
import { Hole } from '@/courses/types';
import { UnitConversions, type UnitsAware } from '@/utils/units';
import { colors } from '@/utils/colors';
import { UIDropDownMenu } from '@/ui/UIDropDownMenu';
import { CourseHole, CourseHoleMap, CourseMapSource } from '@/courses/loader';
import caretUpIcon from "@phosphor-icons/core/assets/regular/caret-up.svg?raw";
import caretDownIcon from "@phosphor-icons/core/assets/regular/caret-down.svg?raw";
import handIcon from "@phosphor-icons/core/assets/regular/hand.svg?raw";

type UICourseMapOptions = {
  map: CourseMapSource;
  worldSize: number;
  mapWidthPercent?: number;
  units?: OpenGolfSim.MeasurementUnits;
  holes?: CourseHoleMap;
}
interface UICourseMapsEvents {
  updateAim: (position: THREE.Vector3) => void;
  updateStart: (position: THREE.Vector3) => void;
  holeChange: (hole: Hole) => void;
}

export class UICourseMap extends EventEmitter<UICourseMapsEvents> implements UnitsAware {
  mapWidthPercent: number;
  // camera: THREE.OrthographicCamera;
  // renderer: THREE.WebGLRenderer;
  view: { cx: number; cz: number; halfW: number; halfH: number; angle: number };
  container: HTMLElement;
  canvasContainer: HTMLElement;
  header: HTMLElement;
  holeText: HTMLElement;
  parText: HTMLElement;
  distText: HTMLElement;
  expandIcon: HTMLElement;
  placeBallButton: HTMLElement;
  units: OpenGolfSim.MeasurementUnits;
  holes: CourseHoleMap;
  canvas: HTMLCanvasElement;
  overlayCanvas: HTMLCanvasElement;
  
  holeDropdown: UIDropDownMenu;

  aspect: number;
  width: number;
  height: number;
  mapSource: CourseMapSource;
  worldSize: number;

  expanded: boolean;
  expandedScale = 2;
  placeBallMode = false;
  #lastStart?: THREE.Vector3;
  #lastEnd?: THREE.Vector3;
  #lastHole?: Hole;

  #crop?: ImageBitmap;
  #cropRect?: { x0: number; z0: number; x1: number; z1: number };
  #cropPending = false;

  #frameCount = 0;
  #renderInterval = 6; // render every 6th frame


  constructor(options: UICourseMapOptions) {
    super();
    // this.width = width;
    // this.height = height;
    // this.course = course;
    this.expanded = false;
    this.worldSize = options.worldSize;
    this.mapSource = options.map;
    this.units = options.units ?? 'metric';
    this.mapWidthPercent = options.mapWidthPercent ?? 0.25;
    this.holes = options.holes || new Map();

    this.aspect = 3 / 2;
    this.width = window.innerHeight * this.mapWidthPercent; // 10%
    // const scale = this.expanded ? this.expandedScale : 1;
    // this.width = window.innerHeight * this.mapWidthPercent * scale;
    this.height = this.width * this.aspect; // 10%    

    this.view = { cx: 0, cz: 0, halfW: 100, halfH: 100, angle: 0 };

    this.container = document.createElement('div');
    this.container.className = styles.mapContainer;
    
    this.header = document.createElement('div');
    this.header.className = styles.mapHeader;
    
    this.holeText = document.createElement('div');
    this.holeText.className = styles.mapHoleText;
    this.holeText.textContent = 'Hole 1';

    this.parText = document.createElement('div');
    this.parText.className = styles.mapParText;
    this.parText.textContent = 'Par 5';
    
    this.distText = document.createElement('div');
    this.distText.className = styles.mapDistText;
    this.distText.textContent = '225 yd';
    
    this.expandIcon = document.createElement('a');
    this.expandIcon.classList.add(styles.mapIcon, styles.clickableArea);
    this.expandIcon.innerHTML = caretUpIcon;
    this.expandIcon.addEventListener('click', (e) => this.toggleMap());


    this.header.append(this.holeText, this.parText, this.distText, this.expandIcon);

    this.canvas = document.createElement('canvas');
    this.canvas.className = styles.mapCanvas;
    
    this.canvasContainer = document.createElement('div');
    this.canvasContainer.className = styles.canvasContainer;

    this.overlayCanvas = document.createElement('canvas');
    // this.canvas.style = 'position: absolute; left: 10px; bottom: 10px;'
    this.overlayCanvas.className = styles.overlayCanvas;
    
    // this.canvasContainer.append(this.canvas, this.overlayCanvas);

    this.placeBallButton = document.createElement('a');
    this.placeBallButton.classList.add(styles.mapPlaceBallButton, styles.clickableArea);
    const placeBallIcon = document.createElement('span');
    const placeBallText = document.createElement('span');
    placeBallIcon.innerHTML = handIcon;
    placeBallIcon.classList.add(styles.mapPlaceBallButtonIcon);
    placeBallText.textContent = 'Place Ball';
    placeBallText.classList.add(styles.mapPlaceBallButtonText);
    this.placeBallButton.append(placeBallIcon, placeBallText);
    this.placeBallButton.addEventListener('click', () => this._togglePlaceBallMode());

    this.canvasContainer.append(this.canvas, this.overlayCanvas, this.placeBallButton);

    this.container.append(this.header, this.canvasContainer);

    this.overlayCanvas.addEventListener('click', this._handleCanvasClick.bind(this))

    document.body.append(this.container);

    // this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true });
    // this.renderer.setPixelRatio(0.5);
    // this.renderer.setSize(this.width, this.height);

    this._handleResize();
    window.addEventListener('resize', this._handleResize.bind(this));

    this.holeDropdown = new UIDropDownMenu({
      anchor: this.holeText,
      placement: 'top',
      menuItems: [...this.holes.values()].map(hole => ({
        label: `Hole ${hole.number}`,
        secondary: `Par ${hole.par}`,
        action: () => this.emit('holeChange', hole)
      })),
    });
  }

  _handleResize() {
    const scale = this.expanded ? this.expandedScale : 1;
    this.width = window.innerHeight * this.mapWidthPercent * scale;    
    // this.width = window.innerHeight * this.mapWidthPercent; // 10%
    this.height = this.width * this.aspect; // 10%    

    this.container.style.display = this.width < 120 ? 'none' : 'block';

    this.canvas.width = this.width;
    this.canvas.height = this.height;
    if (this.#lastStart && this.#lastEnd) {
      this.updatePosition(this.#lastStart, this.#lastEnd);
    }
  }


  updateHole(currentHole: Hole) {
    this.#lastHole = currentHole;
    this.holeText.textContent = `Hole ${currentHole.number}`;
    this.parText.textContent = `Par ${currentHole.par}`;
    const tee = currentHole.waypoints.get('tee');
    const pin = currentHole.waypoints.get('pin');

    const unitText = this.units === 'imperial' ? 'YD' : 'm';
    
    if (tee && pin) {
      const dist = tee.distanceTo(pin);
      let distanceValue = dist;
      if (this.units === 'imperial') {
        distanceValue = UnitConversions.metersToYards(distanceValue);
      }
      this.distText.textContent = `${distanceValue.toFixed(0)} ${unitText}`;
    } else {
      this.distText.textContent = '';
    }
  }

  /** Switches units in place and refreshes the hole distance label. */
  setUnits(units: OpenGolfSim.MeasurementUnits) {
    if (!units || units === this.units) return;
    this.units = units;
    if (this.#lastHole) this.updateHole(this.#lastHole);
  }

  render(scene: THREE.Scene, currentHole: Hole, currentPositions: { ball?: THREE.Vector3, aim?: THREE.Vector3 } = {}) {
    this.#frameCount++;
    if (this.#frameCount % this.#renderInterval !== 0) return;

    const ctx = this.overlayCanvas.getContext('2d');
    if (!ctx) throw new Error('Unable to get map overlay canvas context');

    this.overlayCanvas.width = this.width;
    this.overlayCanvas.height = this.height;
    ctx.clearRect(0, 0, this.width, this.height);
    ctx.fillStyle = '#343e18';
    ctx.fillRect(0, 0, this.width, this.height);

    // Draw the map image using canvas transforms
    const { cx, cz, halfW, halfH, angle } = this.view;

    const p00 = this._worldToMinimap(new THREE.Vector3(0, 0, 0));
    const pX  = this._worldToMinimap(new THREE.Vector3(this.worldSize, 0, 0));
    const pZ  = this._worldToMinimap(new THREE.Vector3(0, 0, this.worldSize));

    // const imgW = this.mapImage.width;
    // const imgH = this.mapImage.height;

    // ctx.save();
    // ctx.setTransform(
    //   (pX.x - p00.x) / imgW, (pX.y - p00.y) / imgW,
    //   (pZ.x - p00.x) / imgH, (pZ.y - p00.y) / imgH,
    //   p00.x, p00.y
    // );
    // ctx.drawImage(this.mapImage, 0, 0);
    // ctx.restore();
    if (this.#crop && this.#cropRect && this.#viewInsideCrop()) {
      this.#drawRegion(ctx, this.#crop, this.#cropRect);
    } else {
      this.#drawRegion(ctx, this.mapSource.overview,
        { x0: 0, z0: 0, x1: this.worldSize, z1: this.worldSize });
    }

    // Overlays
    const ballPosition = currentPositions.ball ?? currentHole?.waypoints?.get('tee');
    const aimPosition = currentPositions.aim ?? currentHole?.waypoints?.get('aim');
    const pinPosition = currentHole?.waypoints?.get('pin');

    if (ballPosition) this.#drawDot(ctx, ballPosition, colors.white);
    if (aimPosition) {
      const aimDist = ballPosition ? aimPosition.distanceTo(ballPosition) : 0;
      this.#drawDot(ctx, aimPosition, colors.yellow, aimDist);
    }
    if (pinPosition) {
      const pinDist = ballPosition ? pinPosition.distanceTo(ballPosition) : 0;
      this.#drawDot(ctx, pinPosition, colors.red, pinDist);
    }
  }

  #drawDot(ctx: CanvasRenderingContext2D, position: THREE.Vector3, color: string = '#e9c834', distanceMeters = 0) {
    const startXY = this._worldToMinimap(position);

    if (distanceMeters) {
      // this._drawDistance(ctx, position, 'rgba(0, 0, 0, 0.6)', distanceMeters, [1, 12]);
      this.#drawDistanceLabel(ctx, position, '#fff', distanceMeters);
    }

    // tee marker
    ctx.beginPath();
    const viewHeight = window.innerHeight * 0.006;
    ctx.arc(startXY.x, startXY.y, viewHeight, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    
  }

  #drawDistanceLabel(ctx: CanvasRenderingContext2D, position: THREE.Vector3, color: string, distanceMeters: number) {
    const startXY = this._worldToMinimap(position);
    const viewHeight = window.innerHeight * 0.012;
    const padding = viewHeight * 1.005; // 10% extra padding
    const offsetY = window.innerHeight * 0.01;

    ctx.font = `normal ${viewHeight}px Rubik,Arial,Helvetica,sans-serif`;
    let distanceUnits = 'm';
    if (this.units === 'imperial') {
      distanceMeters = UnitConversions.metersToYards(distanceMeters);
      distanceUnits = '';
    }
    const text = `${distanceMeters.toFixed(0)} ${distanceUnits}`;
    const metrics = ctx.measureText(text);
    const textWidth = Math.ceil(metrics.width + padding);
    const textHeight = metrics.actualBoundingBoxAscent + metrics.actualBoundingBoxDescent + padding;


    ctx.beginPath();
    ctx.roundRect(startXY.x - (textWidth/2), startXY.y + offsetY - (padding/2), textWidth, textHeight, 4);
    ctx.fillStyle = colors.background;
    ctx.fill();

    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = "top";
    ctx.fillText(text, startXY.x, startXY.y + offsetY, textWidth);
  }

  _worldToMinimap(position: THREE.Vector3) {
    const { cx, cz, halfW, halfH, angle } = this.view;

    const rx = position.x - cx;
    const rz = position.z - cz;

    const cos = Math.cos(-angle);
    const sin = Math.sin(-angle);
    const vx = rx * cos - rz * sin;
    const vz = rx * sin + rz * cos;

    return {
    x: (-vx / halfW * 0.5 + 0.5) * this.width,
    y: (-vz / halfH * 0.5 + 0.5) * this.height,
    };
  }
  _minimapToWorld(event: PointerEvent): THREE.Vector3 {
    const { cx, cz, halfW, halfH, angle } = this.view;
    const rect = this.overlayCanvas.getBoundingClientRect();

    const vx = -((event.clientX - rect.left) / rect.width - 0.5) * 2 * halfW;
    const vz = -((event.clientY - rect.top) / rect.height - 0.5) * 2 * halfH;

    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    return new THREE.Vector3(
      vx * cos - vz * sin + cx,
      0,
      vx * sin + vz * cos + cz,
    );
  }

  _handleCanvasClick(event: PointerEvent) {
    const pos = this._minimapToWorld(event);
    if (event.shiftKey || this.placeBallMode) {
      this.emit('updateStart', pos);
      this._setPlaceBallMode(false);
    } else {
      this.emit('updateAim', pos);
    }
  }

  updatePosition(startPoint: THREE.Vector3, endPoint: THREE.Vector3) {
    this.#lastStart = startPoint;
    this.#lastEnd = endPoint;
    const cx = (startPoint.x + endPoint.x) / 2;
    const cz = (startPoint.z + endPoint.z) / 2;

    const dx = endPoint.x - startPoint.x;
    const dz = endPoint.z - startPoint.z;
    let dist = Math.sqrt(dx * dx + dz * dz);
    if (dist < 20) dist = 20;

    const angle = Math.atan2(-dx, dz);
    const padding = 1.2;
    const aspect = this.width / this.height;
    
    // minimum visible range in world units
    const minHalfH = 40;
    const halfH = Math.max((dist / 2) * padding, minHalfH);
    const halfW = halfH * aspect;

    this.view = { cx, cz, halfW, halfH, angle };
    void this.#ensureCrop();
  }

/** Draw a bitmap that represents the world rect [x0,z0]→[x1,z1] */
  #drawRegion(ctx: CanvasRenderingContext2D, img: ImageBitmap,
              r: { x0: number; z0: number; x1: number; z1: number }) {
    const p00 = this._worldToMinimap(new THREE.Vector3(r.x0, 0, r.z0));
    const pX  = this._worldToMinimap(new THREE.Vector3(r.x1, 0, r.z0));
    const pZ  = this._worldToMinimap(new THREE.Vector3(r.x0, 0, r.z1));
    ctx.save();
    ctx.setTransform(
      (pX.x - p00.x) / img.width,  (pX.y - p00.y) / img.width,
      (pZ.x - p00.x) / img.height, (pZ.y - p00.y) / img.height,
      p00.x, p00.y
    );
    ctx.drawImage(img, 0, 0);
    ctx.restore();
  }

  #viewInsideCrop() {
    const r = this.#cropRect!;
    const { cx, cz, halfW, halfH } = this.view;
    const rad = Math.hypot(halfW, halfH); // circumradius covers any rotation
    return cx - rad >= r.x0 && cx + rad <= r.x1 && cz - rad >= r.z0 && cz + rad <= r.z1;
  }

  async #ensureCrop() {
    const { cx, cz, halfW, halfH } = this.view;
    const rad = Math.hypot(halfW, halfH) * 1.4; // pad so per-shot view shifts stay covered
    // Zoomed out far enough that the overview's density suffices — skip cropping
    if (rad * 2 > this.worldSize * 0.6) return;
    if (this.#cropPending || (this.#crop && this.#cropRect && this.#viewInsideCrop())) return;

    const x0 = Math.max(0, cx - rad), x1 = Math.min(this.worldSize, cx + rad);
    const z0 = Math.max(0, cz - rad), z1 = Math.min(this.worldSize, cz + rad);
    const { blob, fullW, fullH } = this.mapSource;
    const sx = (x0 / this.worldSize) * fullW;
    const sy = (z0 / this.worldSize) * fullH;
    const sw = ((x1 - x0) / this.worldSize) * fullW;
    const sh = ((z1 - z0) / this.worldSize) * fullH;

    this.#cropPending = true;
    try {
      const crop = await window.createImageBitmap(blob, sx, sy, sw, sh,
        { premultiplyAlpha: 'none', resizeQuality: 'high' });
      this.#crop?.close();
      this.#crop = crop;
      this.#cropRect = { x0, z0, x1, z1 };
    } finally {
      this.#cropPending = false;
    }
  }

  toggleMap() {
    this.expanded = !this.expanded;
    this.expandIcon.innerHTML = this.expanded ? caretDownIcon : caretUpIcon;
    this.placeBallButton.classList.toggle(styles.mapPlaceBallButtonVisible, this.expanded);
    if (!this.expanded) this._setPlaceBallMode(false);
    this._handleResize();
  }

  _togglePlaceBallMode() {
    this._setPlaceBallMode(!this.placeBallMode);
  }

  _setPlaceBallMode(active: boolean) {
    this.placeBallMode = active;
    this.placeBallButton.classList.toggle(styles.mapPlaceBallButtonActive, active);
  }

}