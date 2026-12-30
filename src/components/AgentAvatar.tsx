import { useEffect, useState } from 'react';
import { FRUIT_SPECIES_META, resolveFruitSpecies } from '../utils/studio3dLogic';
import type { FruitSpecies } from '../types';

interface AgentAvatarProps {
  src?: string;
  name: string;
  fruitSpecies?: FruitSpecies;
  size?: 'sm' | 'md' | 'lg';
}

const SIZE_CLASSES = {
  sm: 'w-8 h-8',
  md: 'w-10 h-10',
  lg: 'w-12 h-12',
};

const SVG_SIZE_CLASSES = {
  sm: 'w-5 h-5',
  md: 'w-6 h-6',
  lg: 'w-7 h-7',
};

interface FruitMarkPalette {
  body: string;
  shade: string;
  highlight: string;
  stroke: string;
  accent?: string;
  leaf?: string;
}

const FRUIT_MARK_PALETTE: Record<FruitSpecies, FruitMarkPalette> = {
  lemon: { body: '#FDE047', shade: '#F59E0B', highlight: '#FEF9C3', stroke: '#C28A04', leaf: '#22C55E' },
  peach: { body: '#FDBA9B', shade: '#FB7185', highlight: '#FFF1F2', stroke: '#BE123C', leaf: '#4ADE80' },
  blueberry: { body: '#3B82F6', shade: '#2563EB', highlight: '#93C5FD', stroke: '#1E3A8A', accent: '#1E1B4B' },
  avocado: { body: '#D9F99D', shade: '#BEF264', highlight: '#F7FEE7', stroke: '#166534', accent: '#78350F' },
  strawberry: { body: '#F43F5E', shade: '#E11D48', highlight: '#FECDD3', stroke: '#9F1239', accent: '#FDE047', leaf: '#22C55E' },
  orange: { body: '#FB923C', shade: '#EA580C', highlight: '#FFEDD5', stroke: '#C2410C', leaf: '#22C55E' },
  watermelon: { body: '#F43F5E', shade: '#E11D48', highlight: '#BEF264', stroke: '#14532D', accent: '#1E293B', leaf: '#16A34A' },
  mango: { body: '#FBBF24', shade: '#EA580C', highlight: '#FEF9C3', stroke: '#B45309', accent: '#FB7185', leaf: '#22C55E' },
};

function MiniPixelFruitMark({ species, className }: { species: FruitSpecies; className: string }) {
  const p = FRUIT_MARK_PALETTE[species];
  return (
    <svg
      viewBox="0 0 16 16"
      shapeRendering="crispEdges"
      className={className}
      aria-hidden="true"
    >
      {/* Stem & leaf */}
      {species === 'blueberry' ? (
        <>
          <rect x="5" y="1" width="2" height="2" fill={p.accent} />
          <rect x="8" y="1" width="2" height="2" fill={p.accent} />
          <rect x="6" y="2" width="4" height="1" fill={p.stroke} />
        </>
      ) : species === 'strawberry' ? (
        <>
          <rect x="4" y="1" width="8" height="2" fill={p.leaf} />
          <rect x="7" y="0" width="2" height="2" fill="#78350F" />
        </>
      ) : (
        <>
          <rect x="7" y="1" width="2" height="2" fill="#78350F" />
          {p.leaf && <rect x="8" y="1" width="4" height="2" fill={p.leaf} />}
        </>
      )}

      {/* Outer silhouette / rind */}
      {species === 'watermelon' ? (
        <>
          <rect x="3" y="3" width="10" height="1" fill={p.stroke} />
          <rect x="2" y="4" width="12" height="8" fill={p.leaf} />
          <rect x="3" y="12" width="10" height="1" fill={p.stroke} />
          <rect x="3" y="4" width="10" height="8" fill={p.highlight} />
          <rect x="4" y="5" width="8" height="6" fill={p.body} />
          <rect x="5" y="9" width="6" height="2" fill={p.shade} />
          <rect x="6" y="7" width="1" height="1" fill={p.accent} />
          <rect x="9" y="7" width="1" height="1" fill={p.accent} />
          <rect x="7" y="10" width="2" height="1" fill={p.accent} />
        </>
      ) : (
        <>
          <rect x="4" y="3" width="8" height="1" fill={p.stroke} />
          <rect x="2" y="4" width="12" height="8" fill={p.stroke} />
          <rect x="4" y="12" width="8" height="1" fill={p.stroke} />
          <rect x="3" y="4" width="10" height="8" fill={p.body} />
          <rect x="4" y="10" width="8" height="2" fill={p.shade} />
          <rect x="4" y="4" width="3" height="2" fill={p.highlight} />
          {species === 'avocado' && (
            <>
              <rect x="6" y="8" width="4" height="4" fill={p.accent} />
              <rect x="7" y="9" width="1" height="1" fill="#B45309" />
            </>
          )}
          {species === 'strawberry' && (
            <>
              <rect x="5" y="6" width="1" height="1" fill={p.accent} />
              <rect x="10" y="7" width="1" height="1" fill={p.accent} />
              <rect x="7" y="9" width="1" height="1" fill={p.accent} />
            </>
          )}
          {species === 'mango' && p.accent && (
            <rect x="9" y="5" width="3" height="4" fill={p.accent} />
          )}
        </>
      )}

      {/* Subtle cute pixel eyes on non-avocado fruits */}
      {species !== 'avocado' && (
        <>
          <rect x="5" y="7" width="1" height="2" fill={species === 'blueberry' ? '#FFFFFF' : '#1E293B'} />
          <rect x="10" y="7" width="1" height="2" fill={species === 'blueberry' ? '#FFFFFF' : '#1E293B'} />
        </>
      )}
    </svg>
  );
}

export function AgentAvatar({ src, name, fruitSpecies, size = 'md' }: AgentAvatarProps) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (!src || failed) {
    const resolved = resolveFruitSpecies({ id: '', name: name || 'lemon', fruitSpecies });
    const meta = FRUIT_SPECIES_META[resolved];
    return (
      <div
        role="img"
        aria-label={`${name} (${meta.label})`}
        className={`${SIZE_CLASSES[size]} shrink-0 rounded-full bg-gradient-to-br ${meta.bgClass} border flex items-center justify-center select-none shadow-2xs`}
      >
        <MiniPixelFruitMark species={resolved} className={SVG_SIZE_CLASSES[size]} />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={name}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`${SIZE_CLASSES[size]} shrink-0 rounded-full object-cover border border-slate-200 bg-slate-100`}
    />
  );
}
