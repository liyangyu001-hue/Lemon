import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  Box,
  FolderOpen,
  Layers,
  Play,
  RotateCcw,
  Sparkles,
  Square,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { AgentAvatar } from './AgentAvatar';
import {
  ACTION_LABELS,
  EXPRESSION_LABELS,
  getModelArchetypeMeta,
  getPersonalityMeta,
  getSceneTemplateMeta,
  getThinkingStyleMeta,
  resolveAgentArchetype,
  resolveAgentPersonality,
  resolveAgentThinkingStyle,
  STUDIO_SCENE_TEMPLATES,
} from '../utils/studio3dLogic';
import type {
  AgentActionState,
  AgentConfig,
  AgentExpression,
  AgentModelArchetype,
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

function drawFaceCanvas(
  canvas: HTMLCanvasElement,
  expression: AgentExpression,
  colorHex: number,
  isDarkArchetype: boolean
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const bg = isDarkArchetype ? '#0f172a' : `#${colorHex.toString(16).padStart(6, '0')}`;
  const fg = isDarkArchetype ? '#38bdf8' : '#1e293b';
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Subtle rosy cheeks on warm characters
  if (!isDarkArchetype && (expression === 'happy' || expression === 'excited')) {
    ctx.fillStyle = 'rgba(255, 130, 150, 0.55)';
    ctx.beginPath();
    ctx.arc(38, 92, 12, 0, Math.PI * 2);
    ctx.arc(122, 92, 12, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.strokeStyle = fg;
  ctx.fillStyle = fg;
  ctx.lineWidth = 7;
  ctx.lineCap = 'round';

  // Eyes
  if (expression === 'slacking') {
    // Sleepy curved eyes
    ctx.beginPath();
    ctx.moveTo(40, 68);
    ctx.quadraticCurveTo(54, 78, 68, 68);
    ctx.moveTo(92, 68);
    ctx.quadraticCurveTo(106, 78, 120, 68);
    ctx.stroke();
  } else if (expression === 'happy') {
    // Smiling arc eyes
    ctx.beginPath();
    ctx.arc(54, 70, 12, Math.PI, 0);
    ctx.moveTo(94, 70);
    ctx.arc(106, 70, 12, Math.PI, 0);
    ctx.stroke();
  } else if (expression === 'excited') {
    // Sparkle star eyes
    ctx.beginPath();
    ctx.arc(54, 66, 12, 0, Math.PI * 2);
    ctx.arc(106, 66, 12, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(58, 62, 4, 0, Math.PI * 2);
    ctx.arc(110, 62, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = fg;
  } else if (expression === 'focused') {
    // Sharp eyes + angled brows
    ctx.beginPath();
    ctx.moveTo(38, 50);
    ctx.lineTo(66, 56);
    ctx.moveTo(122, 50);
    ctx.lineTo(94, 56);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(54, 68, 8, 0, Math.PI * 2);
    ctx.arc(106, 68, 8, 0, Math.PI * 2);
    ctx.fill();
  } else if (expression === 'thinking') {
    // Looking up-right
    ctx.beginPath();
    ctx.arc(58, 62, 8, 0, Math.PI * 2);
    ctx.arc(110, 62, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(40, 46);
    ctx.lineTo(64, 48);
    ctx.moveTo(94, 44);
    ctx.lineTo(120, 40);
    ctx.stroke();
  } else {
    // Calm round eyes
    ctx.beginPath();
    ctx.arc(54, 66, 9, 0, Math.PI * 2);
    ctx.arc(106, 66, 9, 0, Math.PI * 2);
    ctx.fill();
  }

  // Mouth
  ctx.beginPath();
  if (expression === 'happy') {
    ctx.arc(80, 88, 22, 0.15 * Math.PI, 0.85 * Math.PI);
  } else if (expression === 'excited') {
    ctx.fillStyle = isDarkArchetype ? '#34d399' : '#e11d48';
    ctx.arc(80, 92, 16, 0, Math.PI);
    ctx.fill();
    return;
  } else if (expression === 'thinking') {
    ctx.moveTo(64, 102);
    ctx.quadraticCurveTo(80, 96, 96, 104);
  } else if (expression === 'slacking') {
    ctx.arc(80, 104, 10, 0, Math.PI * 2);
  } else if (expression === 'focused') {
    ctx.moveTo(66, 100);
    ctx.lineTo(94, 100);
  } else {
    ctx.arc(80, 90, 14, 0.2 * Math.PI, 0.8 * Math.PI);
  }
  ctx.stroke();
}

function makeNameSprite(
  text: string,
  subText: string,
  bg: string,
  fg: string
): { sprite: THREE.Sprite; canvas: HTMLCanvasElement; tex: THREE.CanvasTexture } {
  const canvas = document.createElement('canvas');
  canvas.width = 360;
  canvas.height = 104;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = bg;
    ctx.strokeStyle = 'rgba(148,163,184,0.45)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(10, 10, canvas.width - 20, canvas.height - 20, 20);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = fg;
    ctx.font = 'bold 28px "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text.slice(0, 16), canvas.width / 2, 38);

    ctx.fillStyle = fg === '#f8fafc' || fg === '#fdf4ff' ? '#cbd5e1' : '#64748b';
    ctx.font = '19px "Segoe UI", system-ui, sans-serif';
    ctx.fillText(subText.slice(0, 24), canvas.width / 2, 70);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(2.35, 0.68, 1);
  sprite.renderOrder = 10;
  return { sprite, canvas, tex };
}

function makeEmojiBadgeSprite(label: string, bg: string, fg: string): {
  sprite: THREE.Sprite;
  tex: THREE.CanvasTexture;
} {
  const canvas = document.createElement('canvas');
  canvas.width = 160;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.roundRect(8, 8, 144, 48, 24);
    ctx.fill();
    ctx.fillStyle = fg;
    ctx.font = 'bold 26px "Segoe UI Emoji", "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, 80, 34);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(1.05, 0.42, 1);
  sprite.renderOrder = 12;
  return { sprite, tex };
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

function addPottedPlant(parent: THREE.Group, x: number, z: number, foliageColor = 0x34d399): void {
  const group = new THREE.Group();
  const pot = new THREE.Mesh(
    new THREE.CylinderGeometry(0.28, 0.22, 0.42, 14),
    new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.7 })
  );
  pot.position.y = 0.21;
  pot.castShadow = true;
  group.add(pot);

  const foliage = new THREE.Mesh(
    new THREE.DodecahedronGeometry(0.38, 1),
    new THREE.MeshStandardMaterial({ color: foliageColor, roughness: 0.75 })
  );
  foliage.position.y = 0.72;
  foliage.castShadow = true;
  group.add(foliage);
  group.position.set(x, 0, z);
  parent.add(group);
}

function buildSceneDecor(
  sceneTemplate: StudioSceneTemplate,
  propsGroup: THREE.Group,
  wallColor: number,
  disposables: Array<{ dispose: () => void }>
): void {
  // Back wall common base
  const wallMat = new THREE.MeshStandardMaterial({ color: wallColor, roughness: 0.9 });
  const backWall = new THREE.Mesh(new THREE.BoxGeometry(8.8, 3.4, 0.18), wallMat);
  backWall.position.set(0, 1.7, -6.35);
  backWall.receiveShadow = true;
  propsGroup.add(backWall);

  // Pixel Lemon emblem framed on back wall across all scenes (brand anchor)
  const frameColor = sceneTemplate === 'cyber' ? 0x38bdf8 : sceneTemplate === 'pixel' ? 0xec4899 : 0xd6c7b2;
  const emblemFrame = new THREE.Mesh(
    new THREE.BoxGeometry(2.05, 2.05, 0.08),
    new THREE.MeshStandardMaterial({ color: frameColor, roughness: 0.4, metalness: sceneTemplate === 'cyber' ? 0.5 : 0.05 })
  );
  emblemFrame.position.set(0, 1.9, -6.22);
  propsGroup.add(emblemFrame);

  const emblemMat = new THREE.MeshBasicMaterial({ color: 0xfef3c7, transparent: true });
  const emblemPlane = new THREE.Mesh(new THREE.PlaneGeometry(1.78, 1.78), emblemMat);
  emblemPlane.position.set(0, 1.9, -6.16);
  propsGroup.add(emblemPlane);
  new THREE.TextureLoader().load(
    '/pwa-192x192.png',
    (tex) => {
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.magFilter = THREE.NearestFilter;
      tex.minFilter = THREE.NearestFilter;
      tex.needsUpdate = true;
      emblemMat.color.setHex(0xffffff);
      emblemMat.map = tex;
      emblemMat.needsUpdate = true;
      disposables.push(tex);
    },
    undefined,
    () => {}
  );

  if (sceneTemplate === 'cyber') {
    // Glowing server racks & neon conduit bars
    for (const rx of [-3.1, 3.1]) {
      const rack = new THREE.Mesh(
        new THREE.BoxGeometry(1.1, 2.6, 0.7),
        new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.35, metalness: 0.6 })
      );
      rack.position.set(rx, 1.3, -5.8);
      rack.castShadow = true;
      propsGroup.add(rack);
      for (let row = 0; row < 4; row += 1) {
        const ledColor = row % 2 === 0 ? 0x38bdf8 : 0x10b981;
        const bar = new THREE.Mesh(
          new THREE.BoxGeometry(0.84, 0.08, 0.05),
          new THREE.MeshStandardMaterial({ color: ledColor, emissive: ledColor, emissiveIntensity: 1.4 })
        );
        bar.position.set(rx, 0.65 + row * 0.52, -5.42);
        propsGroup.add(bar);
      }
    }
    const strip = new THREE.Mesh(
      new THREE.BoxGeometry(8.6, 0.07, 0.07),
      new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x38bdf8, emissiveIntensity: 1.5 })
    );
    strip.position.set(0, 3.3, -6.22);
    propsGroup.add(strip);
  } else if (sceneTemplate === 'garden') {
    // Cafe umbrellas + lush trees
    for (const [tx, tz] of [[-5.7, -4.4], [5.7, -4.4], [-6.1, 3.3], [6.1, 3.3]]) {
      addPottedPlant(propsGroup, tx, tz, 0x22c55e);
    }
    for (const ux of [-3.1, 3.1]) {
      const pole = new THREE.Mesh(
        new THREE.CylinderGeometry(0.05, 0.05, 2.4, 8),
        new THREE.MeshStandardMaterial({ color: 0x78350f })
      );
      pole.position.set(ux, 1.2, -5.1);
      propsGroup.add(pole);
      const canopy = new THREE.Mesh(
        new THREE.ConeGeometry(1.3, 0.5, 8),
        new THREE.MeshStandardMaterial({ color: ux < 0 ? 0xf59e0b : 0x10b981, roughness: 0.7 })
      );
      canopy.position.set(ux, 2.45, -5.1);
      canopy.castShadow = true;
      propsGroup.add(canopy);
    }
  } else if (sceneTemplate === 'gallery') {
    // Framed minimalist art canvases
    const artColors = [0x6366f1, 0xf43f5e, 0x0ea5e9, 0x10b981];
    [-3.1, 3.1].forEach((ax, i) => {
      const frame = new THREE.Mesh(
        new THREE.BoxGeometry(1.5, 1.8, 0.08),
        new THREE.MeshStandardMaterial({ color: 0x27272a, roughness: 0.4 })
      );
      frame.position.set(ax, 1.85, -6.22);
      propsGroup.add(frame);
      const art = new THREE.Mesh(
        new THREE.PlaneGeometry(1.26, 1.56),
        new THREE.MeshStandardMaterial({ color: artColors[i % artColors.length], roughness: 0.65 })
      );
      art.position.set(ax, 1.85, -6.17);
      propsGroup.add(art);
    });
    addPottedPlant(propsGroup, -5.6, -4.3, 0x4ade80);
    addPottedPlant(propsGroup, 5.6, -4.3, 0x4ade80);
  } else if (sceneTemplate === 'pixel') {
    // Voxel arcade cabinets & glowing pixel cubes
    for (const ax of [-3.15, 3.15]) {
      const cab = new THREE.Mesh(
        new THREE.BoxGeometry(1.0, 2.0, 0.8),
        new THREE.MeshStandardMaterial({ color: ax < 0 ? 0x7c3aed : 0xbe185d, roughness: 0.4 })
      );
      cab.position.set(ax, 1.0, -5.7);
      cab.castShadow = true;
      propsGroup.add(cab);
      const scr = new THREE.Mesh(
        new THREE.PlaneGeometry(0.7, 0.52),
        new THREE.MeshStandardMaterial({
          color: ax < 0 ? 0x22d3ee : 0xfde047,
          emissive: ax < 0 ? 0x06b6d4 : 0xeab308,
          emissiveIntensity: 0.9,
        })
      );
      scr.position.set(ax, 1.45, -5.29);
      propsGroup.add(scr);
    }
    const neonTop = new THREE.Mesh(
      new THREE.BoxGeometry(8.6, 0.1, 0.1),
      new THREE.MeshStandardMaterial({ color: 0xf472b6, emissive: 0xec4899, emissiveIntensity: 1.4 })
    );
    neonTop.position.set(0, 3.3, -6.2);
    propsGroup.add(neonTop);
  } else {
    // Default warm creative workshop
    addPottedPlant(propsGroup, -5.8, -4.4);
    addPottedPlant(propsGroup, 5.8, -4.4);
    addPottedPlant(propsGroup, -6.1, 3.6);
    addPottedPlant(propsGroup, 6.1, 3.6);
  }
}

interface CharacterRig {
  group: THREE.Group;
  bodyGroup: THREE.Group;
  headGroup: THREE.Group;
  leftArm: THREE.Mesh;
  rightArm: THREE.Mesh;
  thoughtOrbs: THREE.Group;
  halo: THREE.Mesh;
  haloMat: THREE.MeshBasicMaterial;
  faceCanvas: HTMLCanvasElement;
  faceTex: THREE.CanvasTexture;
  currentExpr: AgentExpression;
  isDarkArchetype: boolean;
  slackBadge: THREE.Sprite;
  sparkBadge: THREE.Sprite;
  baseOffset: number;
  energy: number;
  archetype: AgentModelArchetype;
}

function buildCharacterRig(
  agent: AgentConfig,
  archetype: AgentModelArchetype,
  colorHex: number,
  idx: number,
  energy: number,
  initialExpr: AgentExpression,
  disposables: Array<{ dispose: () => void }>
): CharacterRig {
  const group = new THREE.Group();
  const bodyGroup = new THREE.Group();
  const headGroup = new THREE.Group();
  group.add(bodyGroup);
  bodyGroup.add(headGroup);

  const isDarkArchetype = archetype === 'cyber_bot' || archetype === 'astronaut';
  const primaryMat = new THREE.MeshStandardMaterial({
    color: archetype === 'astronaut' ? 0xf8fafc : colorHex,
    roughness: archetype === 'cyber_bot' ? 0.25 : 0.4,
    metalness: archetype === 'cyber_bot' ? 0.65 : 0.08,
  });
  const accentMat = new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.35 });

  // Torso by archetype
  if (archetype === 'cyber_bot') {
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.58, 0.42), primaryMat);
    torso.position.y = 0.58;
    torso.castShadow = true;
    torso.userData = { agentId: agent.id };
    bodyGroup.add(torso);
    const chest = new THREE.Mesh(
      new THREE.BoxGeometry(0.28, 0.14, 0.06),
      new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x0ea5e9, emissiveIntensity: 0.9 })
    );
    chest.position.set(0, 0.62, 0.22);
    bodyGroup.add(chest);
  } else if (archetype === 'pixel_voxel') {
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.62, 0.42), primaryMat);
    torso.position.y = 0.6;
    torso.castShadow = true;
    torso.userData = { agentId: agent.id };
    bodyGroup.add(torso);
  } else if (archetype === 'astronaut') {
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.28, 0.28, 8, 16), primaryMat);
    torso.position.y = 0.58;
    torso.castShadow = true;
    torso.userData = { agentId: agent.id };
    bodyGroup.add(torso);
    const pack = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.46, 0.22), accentMat);
    pack.position.set(0, 0.62, -0.26);
    bodyGroup.add(pack);
  } else {
    // fruit_mascot / studio_cat
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.29, 0.3, 10, 18), primaryMat);
    torso.position.y = 0.56;
    torso.castShadow = true;
    torso.userData = { agentId: agent.id };
    bodyGroup.add(torso);
    if (archetype === 'studio_cat') {
      const tail = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.06, 0.46, 8), accentMat);
      tail.position.set(0, 0.45, -0.34);
      tail.rotation.x = -0.6;
      bodyGroup.add(tail);
    }
  }

  // Articulated arms
  const armGeo =
    archetype === 'pixel_voxel' || archetype === 'cyber_bot'
      ? new THREE.BoxGeometry(0.14, 0.42, 0.14)
      : new THREE.CapsuleGeometry(0.075, 0.28, 6, 10);
  const leftArm = new THREE.Mesh(armGeo, primaryMat);
  leftArm.position.set(-0.39, 0.62, 0.08);
  leftArm.castShadow = true;
  bodyGroup.add(leftArm);

  const rightArm = new THREE.Mesh(armGeo, primaryMat);
  rightArm.position.set(0.39, 0.62, 0.08);
  rightArm.castShadow = true;
  bodyGroup.add(rightArm);

  // Head + procedural expression face canvas
  headGroup.position.set(0, 1.18, 0);
  const faceCanvas = document.createElement('canvas');
  faceCanvas.width = 160;
  faceCanvas.height = 140;
  drawFaceCanvas(faceCanvas, initialExpr, colorHex, isDarkArchetype);
  const faceTex = new THREE.CanvasTexture(faceCanvas);
  faceTex.colorSpace = THREE.SRGBColorSpace;
  disposables.push(faceTex);

  const faceMat = new THREE.MeshBasicMaterial({ map: faceTex });

  if (archetype === 'cyber_bot' || archetype === 'pixel_voxel') {
    const headMesh = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.52, 0.52), primaryMat);
    headMesh.castShadow = true;
    headMesh.userData = { agentId: agent.id };
    headGroup.add(headMesh);
    const facePlane = new THREE.Mesh(new THREE.PlaneGeometry(0.52, 0.42), faceMat);
    facePlane.position.set(0, 0, 0.27);
    facePlane.userData = { agentId: agent.id };
    headGroup.add(facePlane);
    if (archetype === 'cyber_bot') {
      const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.24, 6), accentMat);
      ant.position.set(0, 0.36, 0);
      headGroup.add(ant);
      const bulb = new THREE.Mesh(
        new THREE.SphereGeometry(0.06, 10, 10),
        new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x38bdf8, emissiveIntensity: 1.4 })
      );
      bulb.position.set(0, 0.5, 0);
      headGroup.add(bulb);
    }
  } else {
    const headSphere = new THREE.Mesh(new THREE.SphereGeometry(0.34, 20, 20), primaryMat);
    headSphere.castShadow = true;
    headSphere.userData = { agentId: agent.id };
    headGroup.add(headSphere);
    const facePlane = new THREE.Mesh(new THREE.CircleGeometry(0.28, 22), faceMat);
    facePlane.position.set(0, 0, 0.31);
    facePlane.userData = { agentId: agent.id };
    headGroup.add(facePlane);

    if (archetype === 'fruit_mascot') {
      const leaf = new THREE.Mesh(
        new THREE.SphereGeometry(0.11, 10, 10),
        new THREE.MeshStandardMaterial({ color: 0x22c55e, roughness: 0.6 })
      );
      leaf.scale.set(1.4, 0.5, 0.8);
      leaf.position.set(0.14, 0.36, 0);
      leaf.rotation.z = 0.4;
      headGroup.add(leaf);
    } else if (archetype === 'studio_cat') {
      const earGeo = new THREE.ConeGeometry(0.12, 0.22, 4);
      const earL = new THREE.Mesh(earGeo, accentMat);
      earL.position.set(-0.2, 0.32, 0);
      earL.rotation.z = 0.25;
      const earR = new THREE.Mesh(earGeo, accentMat);
      earR.position.set(0.2, 0.32, 0);
      earR.rotation.z = -0.25;
      headGroup.add(earL, earR);
    }
  }

  // Orbiting glowing thought spheres (visible when thinking)
  const thoughtOrbs = new THREE.Group();
  thoughtOrbs.position.set(0, 1.82, 0);
  thoughtOrbs.visible = false;
  for (let i = 0; i < 3; i += 1) {
    const orb = new THREE.Mesh(
      new THREE.SphereGeometry(0.08, 12, 12),
      new THREE.MeshStandardMaterial({ color: 0x60a5fa, emissive: 0x3b82f6, emissiveIntensity: 1.5 })
    );
    const ang = (i / 3) * Math.PI * 2;
    orb.position.set(Math.cos(ang) * 0.48, 0, Math.sin(ang) * 0.48);
    thoughtOrbs.add(orb);
  }
  group.add(thoughtOrbs);

  // Floating Zzz / 💡 personality badges
  const slackData = makeEmojiBadgeSprite('Zzz 摸鱼', 'rgba(51,65,85,0.9)', '#e2e8f0');
  slackData.sprite.position.set(0.55, 1.78, 0);
  slackData.sprite.visible = false;
  group.add(slackData.sprite);
  disposables.push(slackData.tex);

  const sparkData = makeEmojiBadgeSprite('💡 灵感!', 'rgba(254,243,199,0.95)', '#92400e');
  sparkData.sprite.position.set(0.55, 1.85, 0);
  sparkData.sprite.visible = false;
  group.add(sparkData.sprite);
  disposables.push(sparkData.tex);

  // Ground halo
  const haloMat = new THREE.MeshBasicMaterial({
    color: colorHex,
    transparent: true,
    opacity: 0.2,
    side: THREE.DoubleSide,
  });
  const halo = new THREE.Mesh(new THREE.RingGeometry(0.46, 0.62, 28), haloMat);
  halo.rotation.x = -Math.PI / 2;
  halo.position.y = 0.03;
  group.add(halo);

  return {
    group,
    bodyGroup,
    headGroup,
    leftArm,
    rightArm,
    thoughtOrbs,
    halo,
    haloMat,
    faceCanvas,
    faceTex,
    currentExpr: initialExpr,
    isDarkArchetype,
    slackBadge: slackData.sprite,
    sparkBadge: sparkData.sprite,
    baseOffset: idx * 1.17,
    energy,
    archetype,
  };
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
  agentLiveStates = {},
  sceneTemplate: controlledScene,
  onSceneTemplateChange,
  tasks,
  spaceSummaries,
  onOpenAgentSpace,
  onToggleParticipant,
}: VisualOfficeStageProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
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
  const [webglError, setWebglError] = useState(false);

  const resetCamRef = useRef<(() => void) | null>(null);
  const targetsRef = useRef<Record<string, THREE.Vector3>>({});
  const stateRef = useRef({
    activeCoworkAgentIds,
    layoutMode,
    coworkRunning,
    activeSpeakerAgentId,
    selectedAgentId,
    agentLiveStates,
    demoActions,
  });

  stateRef.current = {
    activeCoworkAgentIds,
    layoutMode,
    coworkRunning,
    activeSpeakerAgentId,
    selectedAgentId,
    agentLiveStates,
    demoActions,
  };

  const selectedAgent = useMemo(
    () => agents.find((a) => a.id === selectedAgentId) || agents[0],
    [agents, selectedAgentId]
  );

  const positions = useMemo(() => {
    const count = Math.max(agents.length, 1);
    const deskRadius = count <= 4 ? 5.1 : count <= 7 ? 5.8 : 6.4;
    const seatRadius = count <= 5 ? 1.95 : 2.45;
    const desks: Record<string, { x: number; z: number; angle: number }> = {};
    const seats: Record<string, { x: number; z: number; angle: number }> = {};

    agents.forEach((a, idx) => {
      const baseAngle =
        count === 1
          ? Math.PI / 2
          : count === 2
            ? idx === 0 ? Math.PI * 0.75 : Math.PI * 0.25
            : (idx / count) * Math.PI * 2 - Math.PI * 0.75;
      desks[a.id] = { x: Math.cos(baseAngle) * deskRadius, z: Math.sin(baseAngle) * deskRadius, angle: baseAngle };
      seats[a.id] = { x: Math.cos(baseAngle) * seatRadius, z: Math.sin(baseAngle) * seatRadius, angle: baseAngle };
    });
    return { desks, seats };
  }, [agents]);

  useEffect(() => {
    const nextTargets: Record<string, THREE.Vector3> = {};
    agents.forEach((a) => {
      const inMeeting =
        layoutMode === 'meeting' ||
        (layoutMode === 'live' && activeCoworkAgentIds.includes(a.id));
      const p = inMeeting ? positions.seats[a.id] : positions.desks[a.id];
      if (p) {
        nextTargets[a.id] = inMeeting
          ? new THREE.Vector3(p.x, 0, p.z)
          : new THREE.Vector3(p.x * 0.84, 0, p.z * 0.84);
      }
    });
    targetsRef.current = nextTargets;
  }, [agents, activeCoworkAgentIds, layoutMode, positions]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const cfg = getSceneTemplateMeta(sceneTemplate);
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    } catch {
      setWebglError(true);
      return;
    }
    setWebglError(false);

    const width = container.clientWidth || 720;
    const height = container.clientHeight || 380;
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
    scene.fog = new THREE.Fog(cfg.bg, 17, 36);

    const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 100);
    const defaultCamPos = new THREE.Vector3(0, 9.4, 12.2);
    camera.position.copy(defaultCamPos);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.target.set(0, 0.7, 0);
    controls.minDistance = 5.2;
    controls.maxDistance = 22;
    controls.maxPolarAngle = Math.PI * 0.46;
    controls.update();

    resetCamRef.current = () => {
      camera.position.copy(defaultCamPos);
      controls.target.set(0, 0.7, 0);
      controls.update();
    };

    scene.add(new THREE.AmbientLight(0xffffff, cfg.ambient));
    scene.add(new THREE.HemisphereLight(cfg.hemiSky, cfg.hemiGround, 0.58));
    const dirLight = new THREE.DirectionalLight(0xffffff, 1.15);
    dirLight.position.set(8, 14, 9);
    dirLight.castShadow = true;
    dirLight.shadow.mapSize.set(1024, 1024);
    const d = 11;
    dirLight.shadow.camera.left = -d;
    dirLight.shadow.camera.right = d;
    dirLight.shadow.camera.top = d;
    dirLight.shadow.camera.bottom = -d;
    scene.add(dirLight);

    const floorRadius = Math.max(7.8, agents.length > 6 ? 8.8 : 7.8);
    const floor = new THREE.Mesh(
      new THREE.CylinderGeometry(floorRadius, floorRadius + 0.2, 0.3, 48),
      new THREE.MeshStandardMaterial({ color: cfg.floor, roughness: 0.9 })
    );
    floor.position.y = -0.15;
    floor.receiveShadow = true;
    scene.add(floor);

    const grid = new THREE.GridHelper(floorRadius * 1.7, 14, cfg.grid1, cfg.grid2);
    grid.position.y = 0.01;
    scene.add(grid);

    const disposables: Array<{ dispose: () => void }> = [];
    const propsGroup = new THREE.Group();
    buildSceneDecor(sceneTemplate, propsGroup, cfg.wall, disposables);
    scene.add(propsGroup);

    // Central Roundtable
    const tableGroup = new THREE.Group();
    const tableTop = new THREE.Mesh(
      new THREE.CylinderGeometry(1.42, 1.42, 0.14, 36),
      new THREE.MeshStandardMaterial({ color: cfg.tableTop, roughness: 0.45 })
    );
    tableTop.position.y = 0.72;
    tableTop.castShadow = true;
    tableTop.receiveShadow = true;
    tableGroup.add(tableTop);

    const tableBase = new THREE.Mesh(
      new THREE.CylinderGeometry(0.42, 0.7, 0.7, 24),
      new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.6, metalness: 0.25 })
    );
    tableBase.position.y = 0.35;
    tableBase.castShadow = true;
    tableGroup.add(tableBase);

    const holoRingMat = new THREE.MeshStandardMaterial({
      color: cfg.accentHex,
      emissive: cfg.accentHex,
      emissiveIntensity: 0.85,
      transparent: true,
      opacity: 0.82,
      roughness: 0.2,
    });
    const holoRing = new THREE.Mesh(new THREE.TorusGeometry(0.64, 0.04, 12, 48), holoRingMat);
    holoRing.rotation.x = Math.PI / 2;
    holoRing.position.y = 0.84;
    tableGroup.add(holoRing);
    scene.add(tableGroup);

    const clickableObjects: THREE.Object3D[] = [];
    const rigs: Record<string, CharacterRig & { colorHex: number; defaultIdle: AgentActionState; defaultExpr: AgentExpression; isClever: boolean }> = {};

    agents.forEach((agent, idx) => {
      const colorHex = pickAgentColor(agent, idx);
      const archetype = resolveAgentArchetype(agent, idx);
      const personalityId = resolveAgentPersonality(agent, idx);
      const pMeta = getPersonalityMeta(personalityId);
      const deskPos = positions.desks[agent.id];
      const seatPos = positions.seats[agent.id];

      if (seatPos) {
        const stool = new THREE.Mesh(
          new THREE.CylinderGeometry(0.28, 0.24, 0.36, 16),
          new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.55, opacity: 0.86, transparent: true })
        );
        stool.position.set(seatPos.x, 0.18, seatPos.z);
        stool.castShadow = true;
        scene.add(stool);
      }

      if (deskPos) {
        const deskGroup = new THREE.Group();
        deskGroup.position.set(deskPos.x, 0, deskPos.z);
        deskGroup.lookAt(0, 0, 0);

        const rug = new THREE.Mesh(
          new THREE.CylinderGeometry(1.12, 1.12, 0.025, 24),
          new THREE.MeshStandardMaterial({ color: colorHex, transparent: true, opacity: 0.16, roughness: 0.95 })
        );
        rug.position.y = 0.015;
        deskGroup.add(rug);

        const top = new THREE.Mesh(
          new THREE.BoxGeometry(1.48, 0.1, 0.78),
          new THREE.MeshStandardMaterial({ color: cfg.deskTop, roughness: 0.5 })
        );
        top.position.set(0, 0.72, -0.2);
        top.castShadow = true;
        top.receiveShadow = true;
        top.userData = { agentId: agent.id };
        deskGroup.add(top);
        clickableObjects.push(top);

        const screenTex = makeScreenTexture(agent.name, colorHex);
        disposables.push(screenTex);
        const monitor = new THREE.Mesh(
          new THREE.BoxGeometry(0.72, 0.42, 0.05),
          new THREE.MeshStandardMaterial({ map: screenTex, emissive: colorHex, emissiveIntensity: 0.22 })
        );
        monitor.position.set(0, 1.06, -0.32);
        monitor.rotation.x = 0.08;
        monitor.userData = { agentId: agent.id };
        deskGroup.add(monitor);
        clickableObjects.push(monitor);
        scene.add(deskGroup);
      }

      const rig = buildCharacterRig(
        agent,
        archetype,
        colorHex,
        idx,
        pMeta.energyLevel,
        pMeta.defaultExpression,
        disposables
      );

      // Nameplate including personality emoji & short role
      const sum = spaceSummaries[agent.id];
      const subText = `${pMeta.emoji} ${pMeta.label} · 记${sum?.memoryCount ?? 0}`;
      const labelObj = makeNameSprite(agent.name, subText, cfg.labelBg, cfg.labelText);
      labelObj.sprite.position.set(0, 2.2, 0);
      rig.group.add(labelObj.sprite);
      disposables.push(labelObj.tex);

      // Register clickable meshes
      rig.bodyGroup.traverse((o) => {
        if ((o as THREE.Mesh).isMesh && o.userData?.agentId) {
          clickableObjects.push(o);
        }
      });

      const initialTarget = targetsRef.current[agent.id] || new THREE.Vector3(0, 0, 0);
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

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(entry.contentRect.width, 240);
        const h = Math.max(entry.contentRect.height, 240);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      }
    });
    ro.observe(container);

    const demoCycle: AgentActionState[] = ['typing', 'thinking', 'talking', 'celebrating', 'slacking'];
    let rafId = 0;
    const clock = new THREE.Clock();

    const animate = () => {
      rafId = window.requestAnimationFrame(animate);
      const t = clock.getElapsedTime();
      const s = stateRef.current;

      holoRing.rotation.z = t * (s.coworkRunning ? 1.5 : 0.35);
      holoRingMat.emissiveIntensity = (s.coworkRunning ? 1.2 : 0.6) + Math.sin(t * (s.coworkRunning ? 5.2 : 1.8)) * 0.3;

      Object.entries(rigs).forEach(([id, r]) => {
        const target = targetsRef.current[id];
        let moving = false;
        if (target) {
          const dx = target.x - r.group.position.x;
          const dz = target.z - r.group.position.z;
          const dist = Math.hypot(dx, dz);
          if (dist > 0.08) {
            moving = true;
            r.group.position.x = THREE.MathUtils.lerp(r.group.position.x, target.x, 0.08);
            r.group.position.z = THREE.MathUtils.lerp(r.group.position.z, target.z, 0.08);
          }
        }

        // Face center or camera gently
        r.bodyGroup.lookAt(0, r.bodyGroup.position.y, 0);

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

        if (expr !== r.currentExpr) {
          r.currentExpr = expr;
          drawFaceCanvas(r.faceCanvas, expr, r.colorHex, r.isDarkArchetype);
          r.faceTex.needsUpdate = true;
        }

        // Reset transforms then apply personality-scaled animation
        r.headGroup.rotation.set(0, 0, 0);
        r.bodyGroup.rotation.z = 0;
        r.leftArm.rotation.set(0, 0, 0.15);
        r.rightArm.rotation.set(0, 0, -0.15);
        r.thoughtOrbs.visible = action === 'thinking';
        r.slackBadge.visible = action === 'slacking' && !(r.isClever && Math.sin(t * 1.1 + r.baseOffset) > 0.45);
        r.sparkBadge.visible = action === 'slacking' && r.isClever && Math.sin(t * 1.1 + r.baseOffset) > 0.45;

        const e = r.energy;
        if (action === 'walking') {
          r.group.position.y = Math.abs(Math.sin(t * 8 + r.baseOffset)) * 0.1;
          r.leftArm.rotation.x = Math.sin(t * 8) * 0.6;
          r.rightArm.rotation.x = -Math.sin(t * 8) * 0.6;
        } else if (action === 'typing') {
          r.group.position.y = Math.abs(Math.sin(t * 3 * e + r.baseOffset)) * 0.035;
          r.leftArm.rotation.x = -0.7 + Math.sin(t * 11 * e) * 0.22;
          r.rightArm.rotation.x = -0.7 - Math.sin(t * 11 * e) * 0.22;
          r.headGroup.rotation.x = 0.1;
        } else if (action === 'thinking') {
          r.group.position.y = Math.sin(t * 2 + r.baseOffset) * 0.03 + 0.03;
          r.headGroup.rotation.z = Math.sin(t * 1.6) * 0.16;
          r.thoughtOrbs.rotation.y = t * 2.4;
          r.rightArm.rotation.x = -0.9;
        } else if (action === 'talking') {
          r.group.position.y = Math.abs(Math.sin(t * 5 * e + r.baseOffset)) * 0.09;
          r.leftArm.rotation.z = 0.4 + Math.sin(t * 7) * 0.35;
          r.rightArm.rotation.z = -0.4 - Math.sin(t * 7) * 0.35;
        } else if (action === 'celebrating') {
          r.group.position.y = Math.abs(Math.sin(t * 7.5 + r.baseOffset)) * 0.24;
          r.leftArm.rotation.z = 2.4;
          r.rightArm.rotation.z = -2.4;
        } else if (action === 'slacking') {
          // Relaxed slouch sway
          r.group.position.y = 0;
          r.bodyGroup.rotation.z = Math.sin(t * 1.2 + r.baseOffset) * 0.14;
          r.headGroup.rotation.x = 0.22;
        } else {
          r.group.position.y = Math.abs(Math.sin(t * 2.1 * e + r.baseOffset)) * 0.03;
        }

        const isFocused = s.activeSpeakerAgentId === id || live?.action === 'thinking' || live?.action === 'talking';
        const isSelected = s.selectedAgentId === id;
        r.haloMat.opacity = isFocused ? 0.72 + Math.sin(t * 6) * 0.2 : isSelected ? 0.58 : 0.14;
        const sc = isFocused ? 1.18 + Math.sin(t * 6) * 0.08 : isSelected ? 1.14 : 1.0;
        r.halo.scale.set(sc, sc, 1);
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
  }, [agents, positions, sceneTemplate, spaceSummaries]);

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
  const selectedSummary = selectedAgent ? spaceSummaries[selectedAgent.id] : undefined;
  const selectedSnippet = selectedAgent ? latestSnippetsByAgent[selectedAgent.id] : undefined;
  const selectedInMeeting = selectedAgent ? activeCoworkAgentIds.includes(selectedAgent.id) : false;
  const selectedTaskCount = selectedAgent
    ? tasks.filter(
        (t) => t.assigneeAgentId === selectedAgent.id && t.status !== 'completed' && t.status !== 'archived'
      ).length
    : 0;
  const activeSceneMeta = getSceneTemplateMeta(sceneTemplate);

  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      {/* Top Toolbar */}
      <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <Box className="w-4 h-4 text-[#2563EB] shrink-0" />
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-slate-900 truncate">
              3D 可视化协作工作室 · {activeSceneMeta.name}
            </h3>
            <p className="text-[11px] text-slate-500 truncate">
              {coworkTopic || '自由协作'} · {MODE_LABELS[coworkMode]} · {agents.length} 位独立模型角色（点击角色看思考与进度）
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {/* 5 Scene Templates Switcher */}
          <div className="inline-flex p-0.5 bg-slate-100 rounded-lg text-[11px] overflow-x-auto max-w-full">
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
            {demoActions ? <Square className="w-3 h-3 fill-current" /> : <Play className="w-3 h-3" />}
            {demoActions ? '停止演练' : '动作演练'}
          </button>

          <button
            type="button"
            aria-label={quietMode ? '开启发言气泡' : '切换静默模式'}
            onClick={() => setQuietMode((prev) => !prev)}
            className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-lg border transition-colors ${
              quietMode
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-[#F8FAFC] text-slate-600 border-slate-200 hover:text-slate-900'
            }`}
          >
            {quietMode ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
            {quietMode ? '静默' : '气泡'}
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
      <div className="relative h-[320px] sm:h-[390px] w-full bg-[#F4F0E8]">
        {webglError ? (
          <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center space-y-2">
            <Layers className="w-8 h-8 text-slate-400" />
            <p className="text-sm font-medium text-slate-700">当前环境不支持 WebGL 3D 渲染</p>
            <p className="text-xs text-slate-500">仍可通过下方角色卡片与群聊窗口协同创作。</p>
          </div>
        ) : (
          <div ref={mountRef} className="w-full h-full cursor-grab active:cursor-grabbing" />
        )}

        {/* Top-left floating status badge */}
        <div className="pointer-events-none absolute top-3 left-3 flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium backdrop-blur-md border shadow-xs ${
              coworkRunning
                ? 'bg-blue-600/90 text-white border-blue-400'
                : 'bg-white/90 text-slate-700 border-slate-200'
            }`}
          >
            <Sparkles className="w-3 h-3" />
            {coworkRunning
              ? '群聊流式协作进行中…'
              : `${activeCoworkAgentIds.length} 人在群聊席 · ${activeSceneMeta.tagline.slice(0, 18)}`}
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
            <div className="hidden sm:flex absolute top-3 right-3 max-w-xs items-start gap-2 px-3 py-2 rounded-xl bg-white/95 backdrop-blur-md border border-blue-200 shadow-sm">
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
          <div className="absolute bottom-3 left-3 right-3 sm:right-auto sm:max-w-lg bg-white/94 backdrop-blur-md border border-slate-200 rounded-xl p-3 shadow-sm flex items-start gap-3">
            <AgentAvatar src={selectedAgent.avatar} name={selectedAgent.name} size="md" />
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-semibold text-slate-900">{selectedAgent.name}</span>
                <span className="text-[10px] text-slate-500">{selectedAgent.role}</span>
                {selectedPersonality && (
                  <span className={`text-[10px] px-1.5 py-0.5 rounded border font-medium ${selectedPersonality.chipClass}`}>
                    {selectedPersonality.emoji} {selectedPersonality.label}
                  </span>
                )}
                {selectedThinking && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                    {selectedThinking.label}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-600 truncate">
                模型：{selectedArchetype?.label} · 动作：{ACTION_LABELS[selectedLive?.action || selectedPersonality?.defaultIdleAction || 'idle']} · 表情：{EXPRESSION_LABELS[selectedLive?.expression || selectedPersonality?.defaultExpression || 'calm']}
              </p>
              <p className="text-[11px] text-slate-500 truncate">
                {selectedLive?.currentActivity
                  ? `${selectedLive.stepLabel ? `[${selectedLive.stepLabel}] ` : ''}${selectedLive.currentActivity}`
                  : selectedSnippet
                    ? `最近发言：${selectedSnippet}`
                    : selectedSummary
                      ? `记忆 ${selectedSummary.memoryCount} · 技能 ${selectedSummary.enabledSkillCount} · 任务 ${selectedTaskCount}`
                      : '点击上方「动作演练」或发起群聊，观看实时思考与互动'}
              </p>
              {selectedLive && selectedLive.progressPct > 0 && (
                <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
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
                  className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md"
                >
                  <FolderOpen className="w-3 h-3" />
                  专属空间
                </button>
                {onToggleParticipant && (
                  <button
                    type="button"
                    onClick={() => onToggleParticipant(selectedAgent.id)}
                    className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md"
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
    </div>
  );
}
