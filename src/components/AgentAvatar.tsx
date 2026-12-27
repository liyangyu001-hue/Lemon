import { useState } from 'react';
import { FRUIT_SPECIES_META, resolveFruitSpecies } from '../utils/studio3dLogic';
import type { FruitSpecies } from '../types';

interface AgentAvatarProps {
  src?: string;
  name: string;
  fruitSpecies?: FruitSpecies;
  size?: 'sm' | 'md' | 'lg';
}

const SIZE_CLASSES = {
  sm: 'w-8 h-8 text-sm',
  md: 'w-10 h-10 text-lg',
  lg: 'w-12 h-12 text-xl',
};

export function AgentAvatar({ src, name, fruitSpecies, size = 'md' }: AgentAvatarProps) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    const resolved = resolveFruitSpecies({ id: '', name: name || 'lemon', fruitSpecies });
    const meta = FRUIT_SPECIES_META[resolved];
    return (
      <div
        role="img"
        aria-label={`${name} (${meta.label})`}
        className={`${SIZE_CLASSES[size]} shrink-0 rounded-full bg-gradient-to-br ${meta.bgClass} border flex items-center justify-center select-none shadow-2xs`}
      >
        <span className="leading-none">{meta.emoji}</span>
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
