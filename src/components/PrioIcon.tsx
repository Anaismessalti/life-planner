import { Flame, Hourglass, Zap } from 'lucide-react';
import type { Priority } from '../db/types';

/** Une icône par priorité, pour la reconnaître sans lire : flamme (absolument), éclair (rapidement), sablier (peut attendre). */
export function PrioIcon({ p, size = 13, className }: { p: Priority; size?: number; className?: string }) {
  const Icon = p === 'must' ? Flame : p === 'should' ? Zap : Hourglass;
  return <Icon size={size} strokeWidth={2.4} className={className} aria-hidden />;
}
