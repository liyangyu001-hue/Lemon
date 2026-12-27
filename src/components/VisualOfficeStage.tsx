import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Box, FolderOpen, Layers, RotateCcw, Sparkles, Users, Volume2, VolumeX } from 'lucide-react';
import { AgentAvatar } from './AgentAvatar';
import type { AgentConfig, AgentSpaceSummary, CompanyTask, CoworkMode } from '../types';

type StudioTheme = 'warm' | 'minimal' | 'cyber';
type StudioLayoutMode = 'live' | 'solo' | 'meeting';

interface VisualOfficeStageProps {
  agents: AgentConfig[];
  activeCoworkAgentIds: string[];
  coworkTopic: string;
  coworkMode: CoworkMode;
  coworkRunning: boolean;
  activeSpeakerAgentId?: string | null;
  latestSnippetsByAgent?: Record<string, string>;
  tasks: CompanyTask[];
  spaceSummaries: Record<string, AgentSpaceSummary>;
  onOpenAgentSpace: (agentId: string) => void;
  onToggleParticipant?: (agentId: string) => void;
}

const THEME_CONFIG: Record<
  StudioTheme,
  {
    label: string;
    bg: number;
    floor: number;
    grid1: number;
    grid2: number;
    wall: number;
    deskTop: number;
    tableTop: number;
    ambient: number;
    hemiSky: number;
    hemiGround: number;
    labelBg: string;
    labelText: string;
  }
> = {
  warm: {
    label: '日光创意工坊',
    bg: 0xf4f0e8,
    floor: 0xe9e1d2,
    grid1: 0xd5c8b2,
    grid2: 0xe1d7c5,
    wall: 0xf8f4ec,
    deskTop: 0xc89d6c,
    tableTop: 0xb98956,
    ambient: 0.78,
    hemiSky: 0xfff8eb,
    hemiGround: 0xd6c7b2,
    labelBg: 'rgba(255,252,245,0.92)',
    labelText: '#1e293b',
  },
  minimal: {
    label: '清爽极简白模',
    bg: 0xf1f5f9,
    floor: 0xf8fafc,
    grid1: 0xcbd5e1,
    grid2: 0xe2e8f0,
    wall: 0xffffff,
    deskTop: 0xe2e8f0,
    tableTop: 0xdbeafe,
    ambient: 0.85,
    hemiSky: 0xffffff,
    hemiGround: 0xe2e8f0,
    labelBg: 'rgba(255,255,255,0.94)',
    labelText: '#0f172a',
  },
  cyber: {
    label: '暗夜算力空间',
    bg: 0x0f172a,
    floor: 0x1e293b,
    grid1: 0x334155,
    grid2: 0x1e293b,
    wall: 0x0b1220,
    deskTop: 0x334155,
    tableTop: 0x1e3a5f,
    ambient: 0.6,
    hemiSky: 0x93c5fd,
    hemiGround: 0x0f172a,
    labelBg: 'rgba(15,23,42,0.88)',
    labelText: '#f8fafc',
  },
};

const FRUIT_COLORS = [0xf59e0b, 0xfb7185, 0x3b82f6, 0x10b981, 0x8b5cf6, 0x14b8a6, 0xf97316, 0x6366f1];

function pickAgentColor(agent: AgentConfig, index: number): number {
  const id = agent.id.toLowerCase();
  const nm = agent.name.toLowerCase();
  if (id.includes('chief') || nm.includes('lemon')) return 0xf59e0b;
  if (id.includes('cpo') || nm.includes('peach')) return 0xfb7185;
  if (id.includes('cto') || nm.includes('blueberry')) return 0x3b82f6;
  if (id.includes('ops') || nm.includes('avocado')) return 0x10b981;
  return FRUIT_COLORS[index % FRUIT_COLORS.length];
}

function makeNameSprite(text: string, subText: string, bg: string, fg: string): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 320;
  canvas.height = 96;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    // Rounded pill background
    ctx.fillStyle = bg;
    ctx.strokeStyle = 'rgba(148,163,184,0.45)';
    ctx.lineWidth = 3;
    const r = 20;
    ctx.beginPath();
    ctx.roundRect(10, 12, canvas.width - 20, canvas.height - 24, r);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = fg;
    ctx.font = 'bold 30px "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text.slice(0, 14), canvas.width / 2, 38);

    ctx.fillStyle = fg === '#f8fafc' ? '#94a3b8' : '#64748b';
    ctx.font = '20px "Segoe UI", system-ui, sans-serif';
    ctx.fillText(subText.slice(0, 20), canvas.width / 2, 68);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(2.2, 0.66, 1);
  sprite.renderOrder = 10;
  return sprite;
}

function makeScreenTexture(title: string, colorHex: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 144;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, 256, 144);
    ctx.fillStyle = `#${colorHex.toString(16).padStart(6, '0')}`;
    ctx.fillRect(0, 0, 256, 18);
    ctx.fillStyle = '#e2e8f0';
    ctx.font = 'bold 20px monospace';
    ctx.fillText(title.slice(0, 12), 14, 52);
    ctx.fillStyle = '#475569';
    ctx.fillRect(14, 72, 160, 10);
    ctx.fillRect(14, 92, 210, 10);
    ctx.fillRect(14, 112, 120, 10);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeAvatarDiscTexture(agent: AgentConfig, colorHex: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 160;
  canvas.height = 160;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = `#${colorHex.toString(16).padStart(6, '0')}`;
    ctx.beginPath();
    ctx.arc(80, 80, 78, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 64px "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText((agent.name || '?').slice(0, 1).toUpperCase(), 80, 84);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function addPottedPlant(parent: THREE.Group, x: number, z: number): void {
  const group = new THREE.Group();
  const pot = new THREE.Mesh(
    new THREE.CylinderGeometry(0.28, 0.22, 0.42, 14),
    new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.7 })
  );
  pot.position.y = 0.21;
  pot.castShadow = true;
  group.add(pot);

  const foliage = new THREE.Mesh(
    new THREE.DodecahedronGeometry(0.36, 1),
    new THREE.MeshStandardMaterial({ color: 0x34d399, roughness: 0.75 })
  );
  foliage.position.y = 0.68;
  foliage.castShadow = true;
  group.add(foliage);

  group.position.set(x, 0, z);
  parent.add(group);
}

const MODE_LABELS: Record<CoworkMode, string> = {
  relay: 'SOP 接力',
  debate: '多视角审辩',
  pair: '深度共创',
};

export function VisualOfficeStage({
  agents,
  activeCoworkAgentIds,
  coworkTopic,
  coworkMode,
  coworkRunning,
  activeSpeakerAgentId,
  latestSnippetsByAgent = {},
  tasks,
  spaceSummaries,
  onOpenAgentSpace,
  onToggleParticipant,
}: VisualOfficeStageProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [theme, setTheme] = useState<StudioTheme>('warm');
  const [layoutMode, setLayoutMode] = useState<StudioLayoutMode>('live');
  const [selectedAgentId, setSelectedAgentId] = useState<string>(agents[0]?.id || '');
  const [quietMode, setQuietMode] = useState(false);
  const [webglError, setWebglError] = useState(false);

  const resetCamRef = useRef<(() => void) | null>(null);
  const targetsRef = useRef<Record<string, THREE.Vector3>>({});
  const stateRef = useRef({
    activeCoworkAgentIds,
    layoutMode,
    coworkRunning,
    activeSpeakerAgentId,
    selectedAgentId,
  });

  stateRef.current = {
    activeCoworkAgentIds,
    layoutMode,
    coworkRunning,
    activeSpeakerAgentId,
    selectedAgentId,
  };

  const selectedAgent = useMemo(
    () => agents.find((a) => a.id === selectedAgentId) || agents[0],
    [agents, selectedAgentId]
  );

  // Compute solo desk positions (perimeter) & meeting seats (around central roundtable)
  const positions = useMemo(() => {
    const count = Math.max(agents.length, 1);
    const deskRadius = count <= 4 ? 5.1 : 5.8;
    const seatRadius = 1.95;
    const desks: Record<string, { x: number; z: number; angle: number }> = {};
    const seats: Record<string, { x: number; z: number; angle: number }> = {};

    agents.forEach((a, idx) => {
      // Spread desks evenly on a cozy semi-circle/ring facing inward
      const baseAngle =
        count === 1
          ? Math.PI / 2
          : count === 2
          ? idx === 0 ? Math.PI * 0.75 : Math.PI * 0.25
          : ((idx / count) * Math.PI * 2) - Math.PI * 0.75;
      desks[a.id] = {
        x: Math.cos(baseAngle) * deskRadius,
        z: Math.sin(baseAngle) * deskRadius,
        angle: baseAngle,
      };
      seats[a.id] = {
        x: Math.cos(baseAngle) * seatRadius,
        z: Math.sin(baseAngle) * seatRadius,
        angle: baseAngle,
      };
    });

    return { desks, seats };
  }, [agents]);

  // Update target positions whenever layout or participants change
  useEffect(() => {
    const nextTargets: Record<string, THREE.Vector3> = {};
    agents.forEach((a) => {
      const inMeeting =
        layoutMode === 'meeting' ||
        (layoutMode === 'live' && activeCoworkAgentIds.includes(a.id));
      const p = inMeeting ? positions.seats[a.id] : positions.desks[a.id];
      if (p) {
        if (inMeeting) {
          nextTargets[a.id] = new THREE.Vector3(p.x, 0, p.z);
        } else {
          // Sit slightly inward at their solo desk facing the monitor
          nextTargets[a.id] = new THREE.Vector3(p.x * 0.84, 0, p.z * 0.84);
        }
      }
    });
    targetsRef.current = nextTargets;
  }, [agents, activeCoworkAgentIds, layoutMode, positions]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const cfg = THEME_CONFIG[theme];
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    } catch {
      setWebglError(true);
      return;
    }
    setWebglError(false);

    const width = container.clientWidth || 720;
    const height = container.clientHeight || 360;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(cfg.bg);
    scene.fog = new THREE.Fog(cfg.bg, 16, 34);

    const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 100);
    const defaultCamPos = new THREE.Vector3(0, 9.6, 11.8);
    camera.position.copy(defaultCamPos);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.target.set(0, 0.6, 0);
    controls.minDistance = 5.5;
    controls.maxDistance = 21;
    controls.maxPolarAngle = Math.PI * 0.45;
    controls.update();

    resetCamRef.current = () => {
      camera.position.copy(defaultCamPos);
      controls.target.set(0, 0.6, 0);
      controls.update();
    };

    // Lights
    scene.add(new THREE.AmbientLight(0xffffff, cfg.ambient));
    scene.add(new THREE.HemisphereLight(cfg.hemiSky, cfg.hemiGround, 0.55));
    const dirLight = new THREE.DirectionalLight(0xffffff, 1.15);
    dirLight.position.set(8, 14, 9);
    dirLight.castShadow = true;
    dirLight.shadow.mapSize.set(1024, 1024);
    dirLight.shadow.camera.near = 1;
    dirLight.shadow.camera.far = 36;
    const d = 10;
    dirLight.shadow.camera.left = -d;
    dirLight.shadow.camera.right = d;
    dirLight.shadow.camera.top = d;
    dirLight.shadow.camera.bottom = -d;
    scene.add(dirLight);

    // Diorama floor slab + grid
    const floor = new THREE.Mesh(
      new THREE.CylinderGeometry(7.6, 7.8, 0.3, 48),
      new THREE.MeshStandardMaterial({ color: cfg.floor, roughness: 0.9 })
    );
    floor.position.y = -0.15;
    floor.receiveShadow = true;
    scene.add(floor);

    const grid = new THREE.GridHelper(13, 13, cfg.grid1, cfg.grid2);
    grid.position.y = 0.01;
    scene.add(grid);

    // Decorative corner plants
    const propsGroup = new THREE.Group();
    addPottedPlant(propsGroup, -5.8, -4.4);
    addPottedPlant(propsGroup, 5.8, -4.4);
    addPottedPlant(propsGroup, -6.1, 3.6);
    addPottedPlant(propsGroup, 6.1, 3.6);

    // Studio back wall + crisp Pixel-Art Lemon Emblem (same asset as top bar)
    const wallMat = new THREE.MeshStandardMaterial({
      color: cfg.wall,
      roughness: 0.9,
      metalness: 0.02,
    });
    const backWall = new THREE.Mesh(new THREE.BoxGeometry(8.2, 3.2, 0.18), wallMat);
    backWall.position.set(0, 1.6, -6.3);
    backWall.receiveShadow = true;
    propsGroup.add(backWall);

    const frameMat = new THREE.MeshStandardMaterial({
      color: theme === 'cyber' ? 0x334155 : 0xd6c7b2,
      roughness: 0.5,
    });
    const emblemFrame = new THREE.Mesh(new THREE.BoxGeometry(2.15, 2.15, 0.08), frameMat);
    emblemFrame.position.set(0, 1.85, -6.17);
    propsGroup.add(emblemFrame);

    const emblemLoader = new THREE.TextureLoader();
    const emblemMat = new THREE.MeshBasicMaterial({
      color: 0xfef3c7,
      transparent: true,
    });
    const emblemPlane = new THREE.Mesh(new THREE.PlaneGeometry(1.85, 1.85), emblemMat);
    emblemPlane.position.set(0, 1.85, -6.11);
    propsGroup.add(emblemPlane);
    emblemLoader.load(
      '/pwa-192x192.png',
      (tex) => {
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.magFilter = THREE.NearestFilter;
        tex.minFilter = THREE.NearestFilter;
        tex.needsUpdate = true;
        emblemMat.color.setHex(0xffffff);
        emblemMat.map = tex;
        emblemMat.needsUpdate = true;
      },
      undefined,
      () => {
        // Leave warm backing panel quietly
      }
    );

    scene.add(propsGroup);

    // Central Collaboration Roundtable
    const tableGroup = new THREE.Group();
    const tableTop = new THREE.Mesh(
      new THREE.CylinderGeometry(1.38, 1.38, 0.14, 36),
      new THREE.MeshStandardMaterial({ color: cfg.tableTop, roughness: 0.45, metalness: 0.08 })
    );
    tableTop.position.y = 0.72;
    tableTop.castShadow = true;
    tableTop.receiveShadow = true;
    tableGroup.add(tableTop);

    const tableBase = new THREE.Mesh(
      new THREE.CylinderGeometry(0.42, 0.68, 0.7, 24),
      new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.6, metalness: 0.25 })
    );
    tableBase.position.y = 0.35;
    tableBase.castShadow = true;
    tableGroup.add(tableBase);

    const holoRingMat = new THREE.MeshStandardMaterial({
      color: 0x3b82f6,
      emissive: 0x2563eb,
      emissiveIntensity: 0.85,
      transparent: true,
      opacity: 0.8,
      roughness: 0.2,
    });
    const holoRing = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.04, 12, 48), holoRingMat);
    holoRing.rotation.x = Math.PI / 2;
    holoRing.position.y = 0.84;
    tableGroup.add(holoRing);

    const centerPad = new THREE.Mesh(
      new THREE.CylinderGeometry(0.28, 0.34, 0.08, 24),
      new THREE.MeshStandardMaterial({
        color: 0x60a5fa,
        emissive: 0x2563eb,
        emissiveIntensity: 0.6,
        roughness: 0.25,
      })
    );
    centerPad.position.y = 0.83;
    tableGroup.add(centerPad);

    scene.add(tableGroup);

    // Build Solo Desks + Meeting Stools + Agent Meshes
    const clickableObjects: THREE.Object3D[] = [];
    const agentMeshes: Record<
      string,
      {
        group: THREE.Group;
        halo: THREE.Mesh;
        haloMat: THREE.MeshBasicMaterial;
        baseOffset: number;
      }
    > = {};
    const disposables: Array<{ dispose: () => void }> = [];
    const texLoader = new THREE.TextureLoader();

    agents.forEach((agent, idx) => {
      const colorHex = pickAgentColor(agent, idx);
      const deskPos = positions.desks[agent.id];
      const seatPos = positions.seats[agent.id];

      // Meeting stool around roundtable
      if (seatPos) {
        const stool = new THREE.Mesh(
          new THREE.CylinderGeometry(0.28, 0.24, 0.38, 16),
          new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.55, opacity: 0.88, transparent: true })
        );
        stool.position.set(seatPos.x, 0.19, seatPos.z);
        stool.castShadow = true;
        scene.add(stool);
      }

      // Solo Desk Group
      if (deskPos) {
        const deskGroup = new THREE.Group();
        deskGroup.position.set(deskPos.x, 0, deskPos.z);
        deskGroup.lookAt(0, 0, 0);

        // Desk rug tinted with agent color
        const rug = new THREE.Mesh(
          new THREE.CylinderGeometry(1.18, 1.18, 0.025, 24),
          new THREE.MeshStandardMaterial({ color: colorHex, transparent: true, opacity: 0.18, roughness: 0.95 })
        );
        rug.position.y = 0.015;
        deskGroup.add(rug);

        // Desk surface
        const top = new THREE.Mesh(
          new THREE.BoxGeometry(1.55, 0.1, 0.82),
          new THREE.MeshStandardMaterial({ color: cfg.deskTop, roughness: 0.5 })
        );
        top.position.set(0, 0.72, -0.2);
        top.castShadow = true;
        top.receiveShadow = true;
        top.userData = { agentId: agent.id };
        deskGroup.add(top);
        clickableObjects.push(top);

        // Desk legs
        const legGeo = new THREE.BoxGeometry(0.08, 0.7, 0.08);
        const legMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.6 });
        for (const [lx, lz] of [
          [-0.66, -0.5],
          [0.66, -0.5],
          [-0.66, 0.1],
          [0.66, 0.1],
        ]) {
          const leg = new THREE.Mesh(legGeo, legMat);
          leg.position.set(lx, 0.35, lz);
          deskGroup.add(leg);
        }

        // Monitor
        const screenTex = makeScreenTexture(agent.name, colorHex);
        disposables.push(screenTex);
        const monitor = new THREE.Mesh(
          new THREE.BoxGeometry(0.76, 0.44, 0.05),
          new THREE.MeshStandardMaterial({
            map: screenTex,
            emissive: colorHex,
            emissiveIntensity: 0.22,
            roughness: 0.25,
          })
        );
        monitor.position.set(0, 1.08, -0.34);
        monitor.rotation.x = 0.08;
        monitor.castShadow = true;
        monitor.userData = { agentId: agent.id };
        deskGroup.add(monitor);
        clickableObjects.push(monitor);

        // Status LED orb
        const statusColor =
          agent.status === 'active' ? 0x10b981 : agent.status === 'paused' ? 0x94a3b8 : 0xf59e0b;
        const led = new THREE.Mesh(
          new THREE.SphereGeometry(0.08, 12, 12),
          new THREE.MeshStandardMaterial({
            color: statusColor,
            emissive: statusColor,
            emissiveIntensity: 1.0,
          })
        );
        led.position.set(0.58, 0.85, -0.18);
        deskGroup.add(led);

        scene.add(deskGroup);
      }

      // Stylized 3D Fruit Agent Character
      const charGroup = new THREE.Group();
      const body = new THREE.Mesh(
        new THREE.CapsuleGeometry(0.32, 0.36, 10, 18),
        new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.35, metalness: 0.05 })
      );
      body.position.y = 0.62;
      body.castShadow = true;
      body.userData = { agentId: agent.id };
      charGroup.add(body);
      clickableObjects.push(body);

      // Head badge with fruit avatar image (fallback monogram canvas)
      const fallbackTex = makeAvatarDiscTexture(agent, colorHex);
      disposables.push(fallbackTex);
      const headMat = new THREE.MeshBasicMaterial({ map: fallbackTex });
      const headDisc = new THREE.Mesh(new THREE.CircleGeometry(0.36, 28), headMat);
      headDisc.position.y = 1.32;
      headDisc.userData = { agentId: agent.id };
      charGroup.add(headDisc);
      clickableObjects.push(headDisc);

      if (agent.avatar) {
        texLoader.load(
          agent.avatar,
          (loadedTex) => {
            loadedTex.colorSpace = THREE.SRGBColorSpace;
            headMat.map = loadedTex;
            headMat.needsUpdate = true;
            disposables.push(loadedTex);
          },
          undefined,
          () => {
            // Keep monogram fallback quietly
          }
        );
      }

      // Selection / speaking halo on ground
      const haloMat = new THREE.MeshBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity: 0.35,
        side: THREE.DoubleSide,
      });
      const halo = new THREE.Mesh(new THREE.RingGeometry(0.46, 0.6, 28), haloMat);
      halo.rotation.x = -Math.PI / 2;
      halo.position.y = 0.03;
      charGroup.add(halo);

      // Floating sprite nameplate
      const sum = spaceSummaries[agent.id];
      const subText = sum
        ? `记${sum.memoryCount} · 技${sum.enabledSkillCount} · 档${sum.fileCount}`
        : agent.role.slice(0, 10);
      const label = makeNameSprite(agent.name, subText, cfg.labelBg, cfg.labelText);
      label.position.set(0, 2.02, 0);
      charGroup.add(label);

      const initialTarget = targetsRef.current[agent.id] || new THREE.Vector3(0, 0, 0);
      charGroup.position.copy(initialTarget);
      scene.add(charGroup);

      agentMeshes[agent.id] = {
        group: charGroup,
        halo,
        haloMat,
        baseOffset: idx * 1.17,
      };
    });

    // Raycaster click selection
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let pointerDownPos = { x: 0, y: 0 };

    const onPointerDown = (e: PointerEvent) => {
      pointerDownPos = { x: e.clientX, y: e.clientY };
    };
    const onPointerUp = (e: PointerEvent) => {
      const dist = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
      if (dist > 6) return; // Ignore drags
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(clickableObjects, false);
      if (hits.length > 0) {
        const hitId = hits[0].object.userData?.agentId as string | undefined;
        if (hitId) setSelectedAgentId(hitId);
      }
    };
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    // ResizeObserver
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(entry.contentRect.width, 240);
        const h = Math.max(entry.contentRect.height, 220);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      }
    });
    ro.observe(container);

    // Animation loop
    let rafId = 0;
    const clock = new THREE.Clock();
    const animate = () => {
      rafId = window.requestAnimationFrame(animate);
      const t = clock.getElapsedTime();
      const s = stateRef.current;

      // Pulse roundtable hologram when running
      const pulseSpeed = s.coworkRunning ? 5.2 : 1.8;
      holoRing.rotation.z = t * (s.coworkRunning ? 1.4 : 0.3);
      holoRingMat.emissiveIntensity = (s.coworkRunning ? 1.15 : 0.6) + Math.sin(t * pulseSpeed) * 0.3;

      Object.entries(agentMeshes).forEach(([id, entry]) => {
        const target = targetsRef.current[id];
        if (target) {
          entry.group.position.x = THREE.MathUtils.lerp(entry.group.position.x, target.x, 0.08);
          entry.group.position.z = THREE.MathUtils.lerp(entry.group.position.z, target.z, 0.08);
        }
        const isFocusedSpeaker = s.coworkRunning && s.activeSpeakerAgentId === id;
        const isInActiveMeeting = s.coworkRunning && !s.activeSpeakerAgentId && s.activeCoworkAgentIds.includes(id);
        const isSpeaking = isFocusedSpeaker || isInActiveMeeting;
        const isSelected = s.selectedAgentId === id;
        const bobAmp = isFocusedSpeaker ? 0.1 : isInActiveMeeting ? 0.065 : 0.03;
        entry.group.position.y = Math.abs(Math.sin(t * (isFocusedSpeaker ? 4.5 : 2.1) + entry.baseOffset)) * bobAmp;

        // Billboard avatar disc toward camera
        const disc = entry.group.children[1];
        if (disc) disc.lookAt(camera.position);

        // Focused single-speaker halo (reduces visual noise per Council Audit #2)
        entry.haloMat.opacity = isFocusedSpeaker
          ? 0.72 + Math.sin(t * 6) * 0.2
          : isInActiveMeeting
          ? 0.42
          : isSelected
          ? 0.6
          : 0.12;
        const haloScale = isFocusedSpeaker ? 1.18 + Math.sin(t * 6) * 0.08 : isSelected ? 1.16 : 1.0;
        entry.halo.scale.set(haloScale, haloScale, 1);
      });

      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    return () => {
      window.cancelAnimationFrame(rafId);
      ro.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      controls.dispose();
      disposables.forEach((d) => d.dispose());
      scene.traverse((obj) => {
        if ((obj as THREE.Mesh).geometry) (obj as THREE.Mesh).geometry.dispose();
        const m = (obj as THREE.Mesh).material;
        if (Array.isArray(m)) m.forEach((mm) => mm.dispose());
        else if (m) m.dispose();
      });
      renderer.dispose();
    };
  }, [agents, positions, theme, spaceSummaries]);

  const selectedSummary = selectedAgent ? spaceSummaries[selectedAgent.id] : undefined;
  const selectedSnippet = selectedAgent ? latestSnippetsByAgent[selectedAgent.id] : undefined;
  const selectedInMeeting = selectedAgent ? activeCoworkAgentIds.includes(selectedAgent.id) : false;
  const selectedTaskCount = selectedAgent
    ? tasks.filter(
        (t) => t.assigneeAgentId === selectedAgent.id && t.status !== 'completed' && t.status !== 'archived'
      ).length
    : 0;

  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      {/* Top Bar */}
      <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <Box className="w-4 h-4 text-[#2563EB] shrink-0" />
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-slate-900 truncate">
              3D 可视化协作工作室（Three.js）
            </h3>
            <p className="text-[11px] text-slate-500 truncate">
              当前议题：{coworkTopic || '自由协作'} · 模式：{MODE_LABELS[coworkMode]} · 拖拽旋转 / 滚轮缩放 / 点击角色查看工位与空间
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {/* Layout Mode */}
          <div className="inline-flex p-0.5 bg-slate-100 rounded-lg text-[11px]">
            {(
              [
                { id: 'live', label: '实时联动' },
                { id: 'solo', label: '各自工位' },
                { id: 'meeting', label: '圆桌开会' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setLayoutMode(opt.id)}
                className={`px-2 py-1 rounded-md font-medium transition-colors ${
                  layoutMode === opt.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Theme */}
          <select
            aria-label="切换 3D 工作室主题"
            value={theme}
            onChange={(e) => setTheme(e.target.value as StudioTheme)}
            className="px-2 py-1 text-[11px] bg-[#F8FAFC] border border-slate-200 rounded-lg text-slate-700"
          >
            <option value="warm">日光创意工坊</option>
            <option value="minimal">清爽极简白模</option>
            <option value="cyber">暗夜算力空间</option>
          </select>

          <button
            type="button"
            aria-label={quietMode ? '开启发言气泡' : '切换静默模式'}
            title={quietMode ? '开启实时发言气泡' : '静默模式：隐藏发言气泡'}
            onClick={() => setQuietMode((prev) => !prev)}
            className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-lg border transition-colors ${
              quietMode
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-[#F8FAFC] text-slate-600 border-slate-200 hover:text-slate-900'
            }`}
          >
            {quietMode ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
            {quietMode ? '静默中' : '气泡开'}
          </button>

          <button
            type="button"
            aria-label="重置 3D 视角"
            onClick={() => resetCamRef.current?.()}
            className="p-1.5 text-slate-500 hover:text-slate-900 bg-[#F8FAFC] border border-slate-200 rounded-lg"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* 3D Canvas Stage */}
      <div className="relative h-[300px] sm:h-[360px] w-full bg-[#F4F0E8]">
        {webglError ? (
          <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center space-y-2">
            <Layers className="w-8 h-8 text-slate-400" />
            <p className="text-sm font-medium text-slate-700">当前环境不支持 WebGL 3D 渲染</p>
            <p className="text-xs text-slate-500">仍可通过下方角色卡片快速切换参会状态或打开智能体专属空间。</p>
          </div>
        ) : (
          <div ref={mountRef} className="w-full h-full cursor-grab active:cursor-grabbing" />
        )}

        {/* Top-left floating status badge */}
        <div className="pointer-events-none absolute top-3 left-3 flex items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium backdrop-blur-md border shadow-xs ${
              coworkRunning
                ? 'bg-blue-600/90 text-white border-blue-400'
                : 'bg-white/90 text-slate-700 border-slate-200'
            }`}
          >
            <Sparkles className="w-3 h-3" />
            {coworkRunning
              ? '圆桌协作推演中…'
              : `${activeCoworkAgentIds.length} 位成员在圆桌席 · ${Math.max(0, agents.length - activeCoworkAgentIds.length)} 位独立工位`}
          </span>
        </div>

        {/* Focused Single-Speaker Live Speech Bubble (hidden in quietMode per Audit #2) */}
        {!quietMode && (() => {
          const speakerId = activeSpeakerAgentId || (coworkRunning ? activeCoworkAgentIds[0] : undefined);
          const speaker = speakerId ? agents.find((a) => a.id === speakerId) : undefined;
          const bubbleText = speaker ? latestSnippetsByAgent[speaker.id] : undefined;
          if (!speaker || !bubbleText) return null;
          return (
            <div className="hidden sm:flex absolute top-3 right-3 max-w-xs items-start gap-2 px-3 py-2 rounded-xl bg-white/95 backdrop-blur-md border border-blue-200 shadow-sm">
              <AgentAvatar src={speaker.avatar} name={speaker.name} size="sm" />
              <div className="min-w-0">
                <p className="text-[10px] font-semibold text-blue-700 truncate">
                  {speaker.name} · 正在发言
                </p>
                <p className="text-[11px] text-slate-700 line-clamp-2 leading-snug mt-0.5">
                  {bubbleText}
                </p>
              </div>
            </div>
          );
        })()}

        {/* Bottom Selected Agent HUD */}
        {selectedAgent && (
          <div className="absolute bottom-3 left-3 right-3 sm:right-auto sm:max-w-md bg-white/92 backdrop-blur-md border border-slate-200 rounded-xl p-3 shadow-sm flex items-start gap-3">
            <AgentAvatar src={selectedAgent.avatar} name={selectedAgent.name} size="md" />
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-semibold text-slate-900">{selectedAgent.name}</span>
                <span className="text-[10px] text-slate-500">{selectedAgent.role}</span>
                <span
                  className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${
                    selectedInMeeting ? 'bg-blue-50 text-blue-700' : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {selectedInMeeting ? '圆桌协作中' : '独立工位'}
                </span>
              </div>
              <p className="text-[11px] text-slate-500 truncate">
                {selectedSnippet
                  ? `最新发言：${selectedSnippet}`
                  : selectedSummary
                  ? `专属空间：记忆 ${selectedSummary.memoryCount} · 技能 ${selectedSummary.enabledSkillCount} · 文件 ${selectedSummary.fileCount} · 待办 ${selectedTaskCount}`
                  : `当前待办 ${selectedTaskCount} 项 · 点击打开专属记忆与技能空间`}
              </p>
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <button
                  type="button"
                  onClick={() => onOpenAgentSpace(selectedAgent.id)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md"
                >
                  <FolderOpen className="w-3 h-3" />
                  打开专属空间
                </button>
                {onToggleParticipant && (
                  <button
                    type="button"
                    onClick={() => onToggleParticipant(selectedAgent.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md"
                  >
                    <Users className="w-3 h-3" />
                    {selectedInMeeting ? '回到工位' : '召唤上圆桌'}
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Touch-friendly Agent Quick Strip */}
      <div className="px-3 py-2.5 bg-[#F8FAFC] border-t border-slate-200 flex items-center gap-2 overflow-x-auto">
        {agents.map((a) => {
          const isSel = a.id === selectedAgent?.id;
          const inMeeting = activeCoworkAgentIds.includes(a.id);
          const sum = spaceSummaries[a.id];
          return (
            <button
              key={a.id}
              type="button"
              onClick={() => setSelectedAgentId(a.id)}
              className={`inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg border text-xs whitespace-nowrap shrink-0 transition-colors ${
                isSel
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300'
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  inMeeting ? 'bg-blue-400' : a.status === 'active' ? 'bg-emerald-400' : 'bg-slate-300'
                }`}
              />
              <span className="font-medium">{a.name}</span>
              {sum && (
                <span className={`text-[10px] font-mono ${isSel ? 'text-slate-300' : 'text-slate-400'}`}>
                  {sum.memoryCount}/{sum.enabledSkillCount}/{sum.fileCount}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
