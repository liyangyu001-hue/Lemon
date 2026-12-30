import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  Box,
  Camera,
  FolderOpen,
  Layers,
  Maximize2,
  MessageCircle,
  Minimize2,
  Play,
  RotateCcw,
  Sparkles,
  Square,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';
import { AgentAvatar } from './AgentAvatar';
import {
  buildAgentWorkstation,
  buildChibiAgentRig,
  buildStudioDiorama,
  drawPixelFruitFaceCanvas,
  type ChibiCharacterRig,
} from '../utils/studio3dBuilders';
import {
  ACTION_LABELS,
  computeStudioWorkstationSlots,
  EXPRESSION_LABELS,
  FRUIT_SPECIES_META,
  getModelArchetypeMeta,
  getPersonalityMeta,
  getSceneTemplateMeta,
  getThinkingStyleMeta,
  resolveAgentArchetype,
  resolveAgentPersonality,
  resolveAgentThinkingStyle,
  resolveFruitSpecies,
  STUDIO_SCENE_TEMPLATES,
} from '../utils/studio3dLogic';
import type {
  AgentActionState,
  AgentConfig,
  AgentExpression,
  AgentSpaceSummary,
  CompanyTask,
  CoworkMode,
  StudioSceneTemplate,
} from '../types';

export interface AgentLiveState {
  action: AgentActionState;
  expression: AgentExpression;
  currentActivity: string;
  stepLabel: string;
  progressPct: number;
}

type StudioLayoutMode = 'live' | 'solo' | 'meeting';

interface VisualOfficeStageProps {
  agents: AgentConfig[];
  activeCoworkAgentIds: string[];
  coworkTopic: string;
  coworkMode: CoworkMode;
  coworkRunning: boolean;
  activeSpeakerAgentId?: string | null;
  latestSnippetsByAgent?: Record<string, string>;
  agentLiveStates?: Record<string, AgentLiveState>;
  sceneTemplate?: StudioSceneTemplate;
  onSceneTemplateChange?: (scene: StudioSceneTemplate) => void;
  tasks: CompanyTask[];
  spaceSummaries: Record<string, AgentSpaceSummary>;
  onOpenAgentSpace: (agentId: string) => void;
  onToggleParticipant?: (agentId: string) => void;
  onDirectChatAgent?: (agentName: string) => void;
  onCaptureSnapshot?: (dataUrl: string) => void;
}

const FALLBACK_COLORS = [0xf59e0b, 0xfb7185, 0x3b82f6, 0x10b981, 0x8b5cf6, 0x14b8a6, 0xf97316, 0x6366f1];

function parseHexColor(hex: string | undefined, fallback: number): number {
  if (!hex) return fallback;
  const clean = hex.replace('#', '').trim();
  if (/^[0-9a-fA-F]{6}$/.test(clean)) return parseInt(clean, 16);
  return fallback;
}

function pickAgentColor(agent: AgentConfig, index: number): number {
  if (agent.accentColor) return parseHexColor(agent.accentColor, FALLBACK_COLORS[index % FALLBACK_COLORS.length]);
  const id = agent.id.toLowerCase();
  const nm = agent.name.toLowerCase();
  if (id.includes('chief') || nm.includes('lemon')) return 0xf59e0b;
  if (id.includes('cpo') || nm.includes('peach')) return 0xfb7185;
  if (id.includes('cto') || nm.includes('blueberry')) return 0x3b82f6;
  if (id.includes('ops') || nm.includes('avocado')) return 0x10b981;
  return FALLBACK_COLORS[index % FALLBACK_COLORS.length];
}

const MODE_LABELS: Record<CoworkMode, string> = {
  relay: 'SOP 接力',
  debate: '多视角审辩',
  pair: '深度共创',
};

const SCENE_BACKDROP_CSS: Record<StudioSceneTemplate, string> = {
  warm: 'radial-gradient(circle at 30% 20%, #fffaf0 0%, #ede4d3 100%)',
  cyber: 'radial-gradient(circle at 50% 15%, #162a4a 0%, #090e1a 100%)',
  garden: 'radial-gradient(circle at 35% 15%, #effdf5 0%, #c8e6cf 100%)',
  gallery: 'radial-gradient(circle at 50% 10%, #ffffff 0%, #e4e4e7 100%)',
  pixel: 'radial-gradient(circle at 50% 15%, #2f1f59 0%, #140f24 100%)',
};

export function VisualOfficeStage({
  agents,
  activeCoworkAgentIds,
  coworkTopic,
  coworkMode,
  coworkRunning,
  activeSpeakerAgentId,
  latestSnippetsByAgent = {},
  agentLiveStates = {},
  sceneTemplate: controlledScene,
  onSceneTemplateChange,
  tasks,
  spaceSummaries,
  onOpenAgentSpace,
  onToggleParticipant,
  onDirectChatAgent,
  onCaptureSnapshot,
}: VisualOfficeStageProps) {
  const { t } = useI18n();
  const mountRef = useRef<HTMLDivElement | null>(null);
  const labelRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const badgeTextRefs = useRef<Record<string, HTMLSpanElement | null>>({});
  const canvasElRef = useRef<HTMLCanvasElement | null>(null);
  const [localScene, setLocalScene] = useState<StudioSceneTemplate>('warm');
  const sceneTemplate = controlledScene ?? localScene;
  const setSceneTemplate = (next: StudioSceneTemplate) => {
    setLocalScene(next);
    onSceneTemplateChange?.(next);
  };

  const [layoutMode, setLayoutMode] = useState<StudioLayoutMode>('live');
  const [selectedAgentId, setSelectedAgentId] = useState<string>(agents[0]?.id || '');
  const [quietMode, setQuietMode] = useState(false);
  const [demoActions, setDemoActions] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [webglError, setWebglError] = useState(false);
  const [isMobile, setIsMobile] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.matchMedia('(max-width: 639px)').matches : false
  );
  const [forceMobile3d, setForceMobile3d] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(max-width: 639px)');
    const handler = (e: MediaQueryListEvent) => setIsMobile(e.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);

  const showLightweightMobile = isMobile && !forceMobile3d;

  const handleSnapshot = () => {
    const canvas = canvasElRef.current;
    if (!canvas) return;
    try {
      const dataUrl = canvas.toDataURL('image/png');
      onCaptureSnapshot?.(dataUrl);
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = `lemon-studio-${sceneTemplate}.png`;
      a.click();
    } catch {
      // ignore tainted/unavailable canvas
    }
  };

  const resetCamRef = useRef<(() => void) | null>(null);
  const targetsRef = useRef<Record<string, { pos: THREE.Vector3; inMeeting: boolean }>>({});
  const stateRef = useRef({
    activeCoworkAgentIds,
    layoutMode,
    coworkRunning,
    activeSpeakerAgentId,
    selectedAgentId,
    agentLiveStates,
    demoActions,
    quietMode,
  });

  stateRef.current = {
    activeCoworkAgentIds,
    layoutMode,
    coworkRunning,
    activeSpeakerAgentId,
    selectedAgentId,
    agentLiveStates,
    demoActions,
    quietMode,
  };

  const selectedAgent = useMemo(
    () => agents.find((a) => a.id === selectedAgentId) || agents[0],
    [agents, selectedAgentId]
  );

  const agentIdsKey = useMemo(() => agents.map((a) => a.id).join('|'), [agents]);

  const positions = useMemo(
    () => computeStudioWorkstationSlots(agents.map((a) => a.id)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [agentIdsKey]
  );

  useEffect(() => {
    const nextTargets: Record<string, { pos: THREE.Vector3; inMeeting: boolean }> = {};
    let chillIdx = 0;
    const chillSpots = [
      new THREE.Vector3(-2.75, 0, 3.65), // Cozy lounge sofa
      new THREE.Vector3(3.95, 0, -4.55), // Espresso coffee bar
    ];
    agents.forEach((a, idx) => {
      const inMeeting =
        layoutMode === 'meeting' ||
        (layoutMode === 'live' && activeCoworkAgentIds.includes(a.id));
      const personality = resolveAgentPersonality(a, idx);
      const isSlacker = personality === 'lazy_slacker' || personality === 'clever_slacker';
      const p = inMeeting ? positions.seats[a.id] : positions.desks[a.id];
      if (inMeeting && p) {
        nextTargets[a.id] = { pos: new THREE.Vector3(p.x, 0, p.z), inMeeting: true };
      } else if (layoutMode === 'live' && !inMeeting && isSlacker && chillIdx < chillSpots.length) {
        // Slackers stroll over to the sofa lounge or coffee bar with their 3D mug!
        nextTargets[a.id] = { pos: chillSpots[chillIdx].clone(), inMeeting: false };
        chillIdx += 1;
      } else if (p) {
        nextTargets[a.id] = {
          pos: new THREE.Vector3(
            p.x - Math.cos(p.angle) * 0.44,
            0,
            p.z - Math.sin(p.angle) * 0.44
          ),
          inMeeting: false,
        };
      }
    });
    targetsRef.current = nextTargets;
  }, [agents, activeCoworkAgentIds, layoutMode, positions]);

  useEffect(() => {
    if (showLightweightMobile) return;
    const container = mountRef.current;
    if (!container) return;

    const cfg = getSceneTemplateMeta(sceneTemplate);
    const isDark = sceneTemplate === 'cyber' || sceneTemplate === 'pixel';

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        preserveDrawingBuffer: true,
        powerPreference: 'high-performance',
      });
      canvasElRef.current = renderer.domElement;
    } catch {
      setWebglError(true);
      return;
    }
    setWebglError(false);

    const width = container.clientWidth || 760;
    const height = container.clientHeight || 460;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = isDark ? 1.12 : 1.02;
    renderer.setClearColor(0x000000, 0);
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.fog = new THREE.Fog(cfg.bg, 30, 62);

    // Physical PBR studio reflections via RoomEnvironment
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envRT.texture;
    scene.environmentIntensity = isDark ? 0.55 : 0.54;

    // Blender / Spline-style narrow isometric perspective camera framing the entire plinth
    const camera = new THREE.PerspectiveCamera(29, width / height, 0.1, 100);
    const defaultCamPos = new THREE.Vector3(14.4, 12.2, 15.2);
    camera.position.copy(defaultCamPos);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.target.set(-0.35, 0.65, -0.35);
    controls.minDistance = 7.5;
    controls.maxDistance = 30;
    controls.maxPolarAngle = Math.PI * 0.44;
    controls.minPolarAngle = Math.PI * 0.16;
    controls.update();

    resetCamRef.current = () => {
      camera.position.copy(defaultCamPos);
      controls.target.set(-0.35, 0.65, -0.35);
      controls.update();
    };

    // 3-point + warm pendant studio lighting
    scene.add(new THREE.HemisphereLight(cfg.hemiSky, cfg.hemiGround, isDark ? 0.48 : 0.62));
    scene.add(new THREE.AmbientLight(0xffffff, isDark ? 0.25 : 0.22));

    const keyLight = new THREE.DirectionalLight(isDark ? 0xdbeafe : 0xfff8eb, isDark ? 1.18 : 1.18);
    keyLight.position.set(-10, 15, 10);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(2048, 2048);
    keyLight.shadow.bias = -0.0004;
    keyLight.shadow.normalBias = 0.025;
    const d = 11.5;
    keyLight.shadow.camera.left = -d;
    keyLight.shadow.camera.right = d;
    keyLight.shadow.camera.top = d;
    keyLight.shadow.camera.bottom = -d;
    keyLight.shadow.camera.near = 2;
    keyLight.shadow.camera.far = 36;
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(isDark ? 0x38bdf8 : 0xdbeafe, isDark ? 0.55 : 0.42);
    fillLight.position.set(12, 7, 8);
    scene.add(fillLight);

    const warmPendantLight = new THREE.PointLight(
      isDark ? cfg.accentHex : 0xffe4b5,
      isDark ? 2.4 : 2.1,
      14,
      1.6
    );
    warmPendantLight.position.set(0, 3.65, 0);
    scene.add(warmPendantLight);

    const disposables: Array<{ dispose: () => void }> = [];
    const clickableObjects: THREE.Object3D[] = [];

    // Full L-walled Isometric Studio Diorama
    const { root: dioramaRoot, holoRing, holoRingMat } = buildStudioDiorama(
      sceneTemplate,
      cfg,
      disposables
    );
    scene.add(dioramaRoot);

    // Workstations & Chibi Vinyl-Toy Character Rigs
    const rigs: Record<
      string,
      ChibiCharacterRig & {
        colorHex: number;
        defaultIdle: AgentActionState;
        defaultExpr: AgentExpression;
        isClever: boolean;
      }
    > = {};

    agents.forEach((agent, idx) => {
      const colorHex = pickAgentColor(agent, idx);
      const archetype = resolveAgentArchetype(agent, idx);
      const personalityId = resolveAgentPersonality(agent, idx);
      const pMeta = getPersonalityMeta(personalityId);
      const deskPos = positions.desks[agent.id];
      const seatPos = positions.seats[agent.id];

      if (deskPos) {
        const ws = buildAgentWorkstation(
          agent,
          colorHex,
          cfg,
          deskPos,
          seatPos,
          disposables,
          clickableObjects
        );
        scene.add(ws);
      }

      const fruitSpecies = resolveFruitSpecies(agent, idx);
      const rig = buildChibiAgentRig(
        agent,
        archetype,
        fruitSpecies,
        colorHex,
        idx,
        pMeta.energyLevel,
        pMeta.defaultExpression,
        disposables
      );

      rig.bodyGroup.traverse((o) => {
        if ((o as THREE.Mesh).isMesh && o.userData?.agentId) {
          clickableObjects.push(o);
        }
      });

      const initialTarget = targetsRef.current[agent.id]?.pos || new THREE.Vector3(0, 0, 0);
      rig.group.position.copy(initialTarget);
      scene.add(rig.group);

      rigs[agent.id] = {
        ...rig,
        colorHex,
        defaultIdle: pMeta.defaultIdleAction,
        defaultExpr: pMeta.defaultExpression,
        isClever: personalityId === 'clever_slacker',
      };
    });

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let pointerDownPos = { x: 0, y: 0 };
    const onPointerDown = (e: PointerEvent) => {
      pointerDownPos = { x: e.clientX, y: e.clientY };
    };
    const onPointerUp = (e: PointerEvent) => {
      if (Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y) > 6) return;
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(clickableObjects, false);
      const hitId = hits[0]?.object.userData?.agentId as string | undefined;
      if (hitId) setSelectedAgentId(hitId);
    };
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    let viewW = width;
    let viewH = height;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        viewW = Math.max(entry.contentRect.width, 240);
        viewH = Math.max(entry.contentRect.height, 240);
        camera.aspect = viewW / viewH;
        camera.updateProjectionMatrix();
        renderer.setSize(viewW, viewH);
      }
    });
    ro.observe(container);

    const demoCycle: AgentActionState[] = ['typing', 'thinking', 'talking', 'celebrating', 'slacking'];
    const tmpVec = new THREE.Vector3();
    let rafId = 0;
    const clock = new THREE.Clock();

    const animate = () => {
      rafId = window.requestAnimationFrame(animate);
      const t = clock.getElapsedTime();
      const s = stateRef.current;

      holoRing.rotation.z = t * (s.coworkRunning ? 1.5 : 0.35);
      holoRingMat.emissiveIntensity =
        (s.coworkRunning ? 1.25 : 0.7) + Math.sin(t * (s.coworkRunning ? 5.2 : 1.8)) * 0.28;

      Object.entries(rigs).forEach(([id, r]) => {
        const targetInfo = targetsRef.current[id];
        let moving = false;
        if (targetInfo) {
          const dx = targetInfo.pos.x - r.group.position.x;
          const dz = targetInfo.pos.z - r.group.position.z;
          const dist = Math.hypot(dx, dz);
          if (dist > 0.06) {
            moving = true;
            r.group.position.x = THREE.MathUtils.lerp(r.group.position.x, targetInfo.pos.x, 0.08);
            r.group.position.z = THREE.MathUtils.lerp(r.group.position.z, targetInfo.pos.z, 0.08);
          }
        }

        const live = s.agentLiveStates[id];
        const demoAction = s.demoActions
          ? demoCycle[(Math.floor(t / 2.2) + Math.round(r.baseOffset)) % demoCycle.length]
          : null;
        const action: AgentActionState = moving
          ? 'walking'
          : live?.action || demoAction || (s.activeSpeakerAgentId === id ? 'talking' : r.defaultIdle);
        const expr: AgentExpression =
          live?.expression ||
          (action === 'thinking'
            ? 'thinking'
            : action === 'celebrating'
              ? 'excited'
              : action === 'talking'
                ? 'happy'
                : action === 'slacking'
                  ? 'slacking'
                  : r.defaultExpr);

        // Pure YXZ yaw calculation (prevents Euler lookAt() upside-down flip at z > 0!)
        let lookX = camera.position.x * 0.45;
        let lookZ = camera.position.z * 0.45;
        if (moving && targetInfo) {
          lookX = targetInfo.pos.x;
          lookZ = targetInfo.pos.z;
        } else if (action === 'typing' && targetInfo && !targetInfo.inMeeting) {
          const desk = positions.desks[id];
          if (desk) {
            lookX = desk.x;
            lookZ = desk.z;
          }
        } else if (targetInfo?.inMeeting && (action === 'talking' || action === 'thinking')) {
          // Gently angle toward center AND viewer so cute pixel faces always read!
          lookX = camera.position.x * 0.35;
          lookZ = camera.position.z * 0.35;
        }
        const yaw = Math.atan2(lookX - r.group.position.x, lookZ - r.group.position.z);

        if (expr !== r.currentExpr) {
          r.currentExpr = expr;
          drawPixelFruitFaceCanvas(r.faceCanvas, expr, r.isDarkVisor, r.isDarkSkin, r.isRedFlesh);
          r.faceTex.needsUpdate = true;
        }

        // Rest atop low round meeting cushion (0.14) when seated at roundtable
        const baseY = targetInfo?.inMeeting && !moving ? 0.14 : 0;

        // Reset joints
        r.headGroup.rotation.set(0, 0, 0);
        r.leftArm.rotation.set(0, 0, 0.14);
        r.rightArm.rotation.set(0, 0, -0.14);
        r.leftLeg.rotation.set(0, 0, 0);
        r.rightLeg.rotation.set(0, 0, 0);
        r.coffeeProp.visible = action === 'slacking';
        r.thoughtBubbles.visible = action === 'thinking';
        const showSpark =
          (action === 'slacking' && r.isClever && Math.sin(t * 1.3 + r.baseOffset) > 0.35) ||
          action === 'celebrating';
        r.sparkStar.visible = showSpark;

        const e = r.energy;
        let tiltZ = 0;
        if (action === 'walking') {
          r.group.position.y = baseY + Math.abs(Math.sin(t * 9 + r.baseOffset)) * 0.09;
          r.leftLeg.rotation.x = Math.sin(t * 9 + r.baseOffset) * 0.52;
          r.rightLeg.rotation.x = -Math.sin(t * 9 + r.baseOffset) * 0.52;
          r.leftArm.rotation.x = -Math.sin(t * 9 + r.baseOffset) * 0.48;
          r.rightArm.rotation.x = Math.sin(t * 9 + r.baseOffset) * 0.48;
        } else if (action === 'typing') {
          r.group.position.y = baseY + Math.abs(Math.sin(t * 3.2 * e + r.baseOffset)) * 0.035;
          r.leftArm.rotation.x = -0.82 + Math.sin(t * 12 * e) * 0.22;
          r.rightArm.rotation.x = -0.82 - Math.sin(t * 12 * e) * 0.22;
          r.headGroup.rotation.x = 0.09;
        } else if (action === 'thinking') {
          r.group.position.y = baseY + Math.sin(t * 2 + r.baseOffset) * 0.025 + 0.025;
          r.headGroup.rotation.z = Math.sin(t * 1.7) * 0.12;
          r.rightArm.rotation.x = -1.05;
          r.thoughtBubbles.position.y = Math.sin(t * 2.5 + r.baseOffset) * 0.06;
        } else if (action === 'talking') {
          r.group.position.y = baseY + Math.abs(Math.sin(t * 5 * e + r.baseOffset)) * 0.08;
          r.leftArm.rotation.z = 0.36 + Math.sin(t * 7.2) * 0.32;
          r.rightArm.rotation.z = -0.36 - Math.sin(t * 7.2) * 0.32;
        } else if (action === 'celebrating') {
          r.group.position.y = baseY + Math.abs(Math.sin(t * 7.5 + r.baseOffset)) * 0.22;
          r.leftArm.rotation.z = 2.4;
          r.rightArm.rotation.z = -2.4;
          r.sparkStar.rotation.y = t * 4.5;
        } else if (action === 'slacking') {
          r.group.position.y = baseY;
          tiltZ = Math.sin(t * 1.2 + r.baseOffset) * 0.1;
          r.rightArm.rotation.x = -0.82 + Math.sin(t * 1.4 + r.baseOffset) * 0.12;
          r.headGroup.rotation.x = 0.14;
          if (showSpark) r.sparkStar.rotation.y = t * 3.8;
        } else {
          r.group.position.y = baseY + Math.abs(Math.sin(t * 2.1 * e + r.baseOffset)) * 0.03;
        }
        r.bodyGroup.rotation.set(0, yaw, tiltZ);

        const isFocused =
          s.activeSpeakerAgentId === id || live?.action === 'thinking' || live?.action === 'talking';
        const isSelected = s.selectedAgentId === id;
        r.haloMat.opacity = isFocused ? 0.72 + Math.sin(t * 6) * 0.2 : isSelected ? 0.52 : 0.12;
        const sc = isFocused ? 1.15 + Math.sin(t * 6) * 0.06 : isSelected ? 1.1 : 1.0;
        r.halo.scale.set(sc, sc, 1);
      });

      controls.update();
      renderer.render(scene, camera);

      // Update crisp screen-space projected DOM nameplates (zero perspective blow-up!)
      Object.entries(rigs).forEach(([id, r]) => {
        const el = labelRefs.current[id];
        if (!el) return;
        const isSelected = s.selectedAgentId === id;
        const isSpeaker = s.activeSpeakerAgentId === id;
        const hideForQuiet = s.quietMode && !isSelected && !isSpeaker;

        tmpVec.set(r.group.position.x, r.group.position.y + 1.88, r.group.position.z);
        tmpVec.project(camera);
        const sx = (tmpVec.x * 0.5 + 0.5) * viewW;
        const sy = (-tmpVec.y * 0.5 + 0.5) * viewH;

        const outOfBounds =
          tmpVec.z > 1 ||
          sx < 46 ||
          sx > viewW - 46 ||
          sy < 26 ||
          sy > viewH - 36;
        const hitsTopLeftBadge = sx < 245 && sy < 56;
        const hitsBottomCard = viewW >= 640 ? sx < 445 && sy > viewH - 146 : sy > viewH - 135;

        if (hideForQuiet || outOfBounds || hitsTopLeftBadge || hitsBottomCard) {
          el.style.opacity = '0';
          el.style.pointerEvents = 'none';
          return;
        }

        el.style.opacity = '1';
        el.style.pointerEvents = 'auto';
        el.style.transform = `translate3d(${Math.round(sx)}px, ${Math.round(sy)}px, 0) translate(-50%, -100%)`;

        const badgeEl = badgeTextRefs.current[id];
        if (badgeEl) {
          const live = s.agentLiveStates[id];
          const demoAction = s.demoActions
            ? demoCycle[(Math.floor(t / 2.2) + Math.round(r.baseOffset)) % demoCycle.length]
            : null;
          const act = live?.action || demoAction || (isSpeaker ? 'talking' : '');
          if (act === 'thinking') badgeEl.textContent = '思考中';
          else if (act === 'talking') badgeEl.textContent = '发言中';
          else if (act === 'slacking') badgeEl.textContent = r.isClever ? '灵感摸鱼' : '摸鱼中';
          else if (act === 'celebrating') badgeEl.textContent = '完成!';
          else badgeEl.textContent = '';
        }
      });
    };
    animate();

    return () => {
      window.cancelAnimationFrame(rafId);
      ro.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      controls.dispose();
      envRT.dispose();
      pmrem.dispose();
      disposables.forEach((d) => d.dispose());
      scene.traverse((obj) => {
        if ((obj as THREE.Mesh).geometry) (obj as THREE.Mesh).geometry.dispose();
        const m = (obj as THREE.Mesh).material;
        if (Array.isArray(m)) m.forEach((mm) => mm.dispose());
        else if (m) m.dispose();
      });
      renderer.dispose();
      container.innerHTML = '';
      canvasElRef.current = null;
    };
  }, [agents, positions, sceneTemplate, showLightweightMobile]);

  const selectedIdx = agents.findIndex((a) => a.id === selectedAgent?.id);
  const selectedLive = selectedAgent ? agentLiveStates[selectedAgent.id] : undefined;
  const selectedPersonality = selectedAgent
    ? getPersonalityMeta(resolveAgentPersonality(selectedAgent, Math.max(0, selectedIdx)))
    : null;
  const selectedThinking = selectedAgent
    ? getThinkingStyleMeta(resolveAgentThinkingStyle(selectedAgent, Math.max(0, selectedIdx)))
    : null;
  const selectedArchetype = selectedAgent
    ? getModelArchetypeMeta(resolveAgentArchetype(selectedAgent, Math.max(0, selectedIdx)))
    : null;
  const selectedFruitMeta = selectedAgent
    ? FRUIT_SPECIES_META[resolveFruitSpecies(selectedAgent, Math.max(0, selectedIdx))]
    : null;
  const selectedSummary = selectedAgent ? spaceSummaries[selectedAgent.id] : undefined;
  const selectedSnippet = selectedAgent ? latestSnippetsByAgent[selectedAgent.id] : undefined;
  const selectedInMeeting = selectedAgent ? activeCoworkAgentIds.includes(selectedAgent.id) : false;
  const selectedTaskCount = selectedAgent
    ? tasks.filter(
        (t) => t.assigneeAgentId === selectedAgent.id && t.status !== 'completed' && t.status !== 'archived'
      ).length
    : 0;
  const activeSceneMeta = getSceneTemplateMeta(sceneTemplate);
  const isDarkScene = sceneTemplate === 'cyber' || sceneTemplate === 'pixel';

  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
      {/* Top Toolbar */}
      <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <Box className="w-4 h-4 text-[#2563EB] shrink-0" />
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-slate-900 truncate">
              {t('studio.title')} · {activeSceneMeta.name}
            </h3>
            <p className="text-[11px] text-slate-500 truncate">
              {coworkTopic || t('collab.tabs.cowork')} · {MODE_LABELS[coworkMode]} · {agents.length}
            </p>
          </div>
        </div>

        {!showLightweightMobile && (
        <div className="flex flex-wrap items-center gap-1.5 min-w-0 max-w-full">
          {/* 5 Scene Templates Switcher */}
          <div className="inline-flex p-0.5 bg-slate-100 rounded-lg text-[11px] overflow-x-auto no-scrollbar max-w-full">
            {STUDIO_SCENE_TEMPLATES.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                onClick={() => setSceneTemplate(tpl.id)}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md font-medium whitespace-nowrap transition-colors ${
                  sceneTemplate === tpl.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: tpl.swatch }} />
                {tpl.badge}
              </button>
            ))}
          </div>

          <div className="inline-flex p-0.5 bg-slate-100 rounded-lg text-[11px]">
            {(
              [
                { id: 'live', label: '联动' },
                { id: 'solo', label: '工位' },
                { id: 'meeting', label: '圆桌' },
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

          <button
            type="button"
            onClick={() => setDemoActions((prev) => !prev)}
            className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-lg border transition-colors ${
              demoActions
                ? 'bg-amber-500 text-white border-amber-500'
                : 'bg-[#F8FAFC] text-slate-600 border-slate-200 hover:text-slate-900'
            }`}
          >
            {demoActions ? <Square className="w-3.5 h-3.5 fill-current" /> : <Play className="w-3.5 h-3.5" />}
            {demoActions ? '停止演练' : '动作演练'}
          </button>

          <button
            type="button"
            aria-label={quietMode ? '显示全部姓名标签' : '切换静默模式'}
            onClick={() => setQuietMode((prev) => !prev)}
            className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-lg border transition-colors ${
              quietMode
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-[#F8FAFC] text-slate-600 border-slate-200 hover:text-slate-900'
            }`}
          >
            {quietMode ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
            {quietMode ? '静默' : '标签'}
          </button>

          <button
            type="button"
            aria-label="拍摄 3D 工作室快照"
            title="导出 3D 工作室 PNG 快照"
            onClick={handleSnapshot}
            className="p-1.5 text-slate-500 hover:text-slate-900 bg-[#F8FAFC] border border-slate-200 rounded-lg"
          >
            <Camera className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            aria-label={expanded ? t('common.close') : t('studio.fullscreen')}
            onClick={() => setExpanded((prev) => !prev)}
            className="p-1.5 text-slate-500 hover:text-slate-900 bg-[#F8FAFC] border border-slate-200 rounded-lg"
          >
            {expanded ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>

          <button
            type="button"
            aria-label={t('studio.resetCamera')}
            onClick={() => resetCamRef.current?.()}
            className="p-1.5 text-slate-500 hover:text-slate-900 bg-[#F8FAFC] border border-slate-200 rounded-lg"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>
        )}
        {showLightweightMobile && (
          <button
            type="button"
            onClick={() => setForceMobile3d(true)}
            className="px-2.5 py-1.5 text-[11px] font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-lg shrink-0 whitespace-nowrap"
          >
            3D 预览
          </button>
        )}
      </div>

      {/* Mobile Portrait Graceful Fruit Squad View (zero overlap, zero horizontal scroll) */}
      {showLightweightMobile ? (
        <div key="mobile-fruit-view" className="p-4 space-y-3 bg-[#F8FAFC] overflow-hidden">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-slate-600">
              移动端已自动切换为轻量水果视图（省电且零重叠）
            </p>
          </div>
          <div className="grid grid-cols-1 gap-2.5">
            {agents.map((agent, idx) => {
              const pMeta = getPersonalityMeta(resolveAgentPersonality(agent, idx));
              const fMeta = FRUIT_SPECIES_META[resolveFruitSpecies(agent, idx)];
              const live = agentLiveStates[agent.id];
              const inMeeting = activeCoworkAgentIds.includes(agent.id);
              return (
                <div
                  key={agent.id}
                  className="p-3 rounded-xl bg-white border border-slate-200 flex items-center gap-3"
                >
                  <AgentAvatar src={agent.avatar} name={agent.name} fruitSpecies={agent.fruitSpecies} size="md" />
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-semibold text-slate-900">
                        {fMeta.emoji} {agent.name}
                      </span>
                      <span className={`text-[10px] px-1.5 py-0.5 rounded border ${pMeta.chipClass}`}>
                        {pMeta.emoji} {pMeta.label}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 truncate">
                      {live?.currentActivity || `${ACTION_LABELS[pMeta.defaultIdleAction]} · ${inMeeting ? '在群聊席' : '工位待命'}`}
                    </p>
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      <button
                        type="button"
                        onClick={() => onOpenAgentSpace(agent.id)}
                        className="px-2 py-1 text-[10px] font-medium text-white bg-slate-900 rounded-md"
                      >
                        专属空间
                      </button>
                      {onDirectChatAgent && (
                        <button
                          type="button"
                          onClick={() => onDirectChatAgent(agent.name)}
                          className="px-2 py-1 text-[10px] font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-md"
                        >
                          @私聊
                        </button>
                      )}
                      {onToggleParticipant && (
                        <button
                          type="button"
                          onClick={() => onToggleParticipant(agent.id)}
                          className="px-2 py-1 text-[10px] font-medium text-slate-700 bg-slate-100 rounded-md"
                        >
                          {inMeeting ? '移出群聊' : '拉入群聊'}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
      /* 3D Canvas Stage */
      <div
        key="desktop-3d-view"
        className={`relative w-full transition-[height] duration-300 ${
          expanded ? 'h-[600px]' : 'h-[390px] sm:h-[470px]'
        }`}
        style={{ background: SCENE_BACKDROP_CSS[sceneTemplate] }}
      >
        {webglError ? (
          <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center space-y-2">
            <Layers className="w-8 h-8 text-slate-400" />
            <p className="text-sm font-medium text-slate-700">当前环境不支持 WebGL 3D 渲染</p>
            <p className="text-xs text-slate-500">仍可通过下方角色卡片与群聊窗口协同创作。</p>
          </div>
        ) : (
          <div ref={mountRef} className="w-full h-full cursor-grab active:cursor-grabbing" />
        )}

        {/* Crisp Screen-Space Projected DOM Nameplates (Zero Perspective Blow-Up!) */}
        {!webglError && (
          <div className="pointer-events-none absolute inset-0 overflow-hidden z-10">
            {agents.map((agent, idx) => {
              const pMeta = getPersonalityMeta(resolveAgentPersonality(agent, idx));
              const isSelected = selectedAgent?.id === agent.id;
              const isSpeaker = activeSpeakerAgentId === agent.id;
              const dotHex = `#${pickAgentColor(agent, idx).toString(16).padStart(6, '0')}`;
              return (
                <button
                  key={agent.id}
                  ref={(el) => {
                    labelRefs.current[agent.id] = el;
                  }}
                  type="button"
                  onClick={() => setSelectedAgentId(agent.id)}
                  style={{ opacity: 0, left: 0, top: 0, willChange: 'transform' }}
                  className={`absolute inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-medium whitespace-nowrap backdrop-blur-md shadow-xs border transition-opacity duration-150 ${
                    isSpeaker
                      ? 'bg-blue-600 text-white border-blue-400 ring-2 ring-blue-300/60'
                      : isSelected
                        ? isDarkScene
                          ? 'bg-slate-900/95 text-white border-amber-400'
                          : 'bg-white/95 text-slate-900 border-amber-500 ring-1 ring-amber-200'
                        : isDarkScene
                          ? 'bg-slate-900/82 text-slate-100 border-slate-600/70 hover:bg-slate-800'
                          : 'bg-white/88 text-slate-800 border-slate-200/90 hover:bg-white'
                  }`}
                >
                  <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: dotHex }} />
                  <span className="text-[10px] leading-none">{pMeta.emoji}</span>
                  <span>{agent.name}</span>
                  <span
                    ref={(el) => {
                      badgeTextRefs.current[agent.id] = el;
                    }}
                    className={`text-[9px] font-semibold empty:hidden ${
                      isSpeaker ? 'text-blue-100' : isDarkScene ? 'text-sky-300' : 'text-blue-600'
                    }`}
                  />
                </button>
              );
            })}
          </div>
        )}

        {/* Top-left floating status badge */}
        <div className="pointer-events-none absolute top-3 left-3 z-20 flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium backdrop-blur-md border shadow-xs ${
              coworkRunning
                ? 'bg-blue-600/90 text-white border-blue-400'
                : isDarkScene
                  ? 'bg-slate-900/82 text-slate-100 border-slate-700'
                  : 'bg-white/88 text-slate-700 border-slate-200'
            }`}
          >
            <Sparkles className="w-3 h-3 text-amber-500" />
            {coworkRunning
              ? '群聊流式协作进行中…'
              : `${activeCoworkAgentIds.length} 人在圆桌 · ${agents.length - activeCoworkAgentIds.length >= 0 ? Math.max(0, agents.length - activeCoworkAgentIds.length) : 0} 人在工位`}
          </span>
        </div>

        {/* Focused Single-Speaker Live Speech Bubble */}
        {!quietMode && (() => {
          const speakerId = activeSpeakerAgentId || (coworkRunning ? activeCoworkAgentIds[0] : undefined);
          const speaker = speakerId ? agents.find((a) => a.id === speakerId) : undefined;
          const live = speaker ? agentLiveStates[speaker.id] : undefined;
          const bubbleText = live?.currentActivity || (speaker ? latestSnippetsByAgent[speaker.id] : undefined);
          if (!speaker || !bubbleText) return null;
          return (
            <div className="hidden sm:flex absolute top-3 right-3 z-20 max-w-xs items-start gap-2 px-3 py-2 rounded-xl bg-white/95 backdrop-blur-md border border-blue-200 shadow-sm">
              <AgentAvatar src={speaker.avatar} name={speaker.name} size="sm" />
              <div className="min-w-0">
                <p className="text-[10px] font-semibold text-blue-700 truncate">
                  {speaker.name} · {live?.stepLabel || '正在发言'}
                </p>
                <p className="text-[11px] text-slate-700 line-clamp-2 leading-snug mt-0.5">
                  {bubbleText}
                </p>
              </div>
            </div>
          );
        })()}

        {/* Bottom Selected Agent Rich HUD Card */}
        {selectedAgent && (
          <div
            className={`absolute bottom-3 left-3 right-3 sm:right-auto sm:max-w-[420px] z-20 backdrop-blur-md border rounded-xl p-2.5 shadow-sm flex items-start gap-2.5 ${
              isDarkScene
                ? 'bg-slate-900/88 border-slate-700/80 text-slate-100'
                : 'bg-white/92 border-slate-200/90 text-slate-900'
            }`}
          >
            <AgentAvatar src={selectedAgent.avatar} name={selectedAgent.name} size="md" />
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className={`text-xs font-semibold ${isDarkScene ? 'text-white' : 'text-slate-900'}`}>
                  {selectedAgent.name}
                </span>
                <span className={`text-[10px] ${isDarkScene ? 'text-slate-400' : 'text-slate-500'}`}>
                  {selectedAgent.role}
                </span>
                {selectedPersonality && (
                  <span className={`text-[10px] px-1.5 py-0.5 rounded border font-medium ${selectedPersonality.chipClass}`}>
                    {selectedPersonality.emoji} {selectedPersonality.label}
                  </span>
                )}
                {selectedThinking && (
                  <span
                    className={`text-[10px] px-1.5 py-0.5 rounded ${
                      isDarkScene ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {selectedThinking.label}
                  </span>
                )}
              </div>
              <p className={`text-[11px] truncate ${isDarkScene ? 'text-slate-300' : 'text-slate-600'}`}>
                水果：{selectedFruitMeta?.emoji} {selectedFruitMeta?.label} · 造型：{selectedArchetype?.label} · 动作：{ACTION_LABELS[selectedLive?.action || selectedPersonality?.defaultIdleAction || 'idle']} · 表情：{EXPRESSION_LABELS[selectedLive?.expression || selectedPersonality?.defaultExpression || 'calm']}
              </p>
              <p className={`text-[11px] truncate ${isDarkScene ? 'text-slate-400' : 'text-slate-500'}`}>
                {selectedLive?.currentActivity
                  ? `${selectedLive.stepLabel ? `[${selectedLive.stepLabel}] ` : ''}${selectedLive.currentActivity}`
                  : selectedSnippet
                    ? `最近发言：${selectedSnippet}`
                    : selectedSummary
                      ? `记忆 ${selectedSummary.memoryCount} · 技能 ${selectedSummary.enabledSkillCount} · 任务 ${selectedTaskCount}`
                      : '点击上方「动作演练」或发起群聊，观看实时思考与互动'}
              </p>
              {selectedLive && selectedLive.progressPct > 0 && (
                <div className={`h-1.5 rounded-full overflow-hidden ${isDarkScene ? 'bg-slate-800' : 'bg-slate-100'}`}>
                  <div
                    className="h-full bg-[#2563EB] transition-all duration-300"
                    style={{ width: `${Math.min(100, selectedLive.progressPct)}%` }}
                  />
                </div>
              )}
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                <button
                  type="button"
                  onClick={() => onOpenAgentSpace(selectedAgent.id)}
                  className={`inline-flex items-center gap-1 px-2 py-1 text-[10px] font-medium rounded-md ${
                    isDarkScene
                      ? 'text-slate-900 bg-white hover:bg-slate-100'
                      : 'text-white bg-slate-900 hover:bg-slate-800'
                  }`}
                >
                  <FolderOpen className="w-3 h-3" />
                  专属空间
                </button>
                {onDirectChatAgent && (
                  <button
                    type="button"
                    onClick={() => onDirectChatAgent(selectedAgent.name)}
                    className={`inline-flex items-center gap-1 px-2 py-1 text-[10px] font-medium rounded-md ${
                      isDarkScene
                        ? 'text-sky-200 bg-sky-900/60 hover:bg-sky-800/70'
                        : 'text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200'
                    }`}
                  >
                    <MessageCircle className="w-3 h-3" />
                    @私聊
                  </button>
                )}
                {onToggleParticipant && (
                  <button
                    type="button"
                    onClick={() => onToggleParticipant(selectedAgent.id)}
                    className={`inline-flex items-center gap-1 px-2 py-1 text-[10px] font-medium rounded-md ${
                      isDarkScene
                        ? 'text-slate-200 bg-slate-800 hover:bg-slate-700'
                        : 'text-slate-700 bg-slate-100 hover:bg-slate-200'
                    }`}
                  >
                    <Users className="w-3 h-3" />
                    {selectedInMeeting ? '移出群聊' : '拉入群聊'}
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
      )}
    </div>
  );
}
