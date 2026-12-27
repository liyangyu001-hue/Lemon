import { useState } from 'react';

interface AgentAvatarProps {
  src?: string;
  name: string;
  size?: 'sm' | 'md' | 'lg';
}

const SIZE_CLASSES = {
  sm: 'w-8 h-8 text-xs',
  md: 'w-10 h-10 text-sm',
  lg: 'w-12 h-12 text-base',
};

export function AgentAvatar({ src, name, size = 'md' }: AgentAvatarProps) {
  const [failed, setFailed] = useState(false);
  const initial = (name || 'A').trim().slice(0, 1).toUpperCase();

  if (!src || failed) {
    return (
      <div
        aria-hidden="true"
        className={`${SIZE_CLASSES[size]} shrink-0 rounded-full bg-slate-900 text-white font-semibold flex items-center justify-center select-none`}
      >
        {initial}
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
