// Le motif de l'appli : une graine, une pousse puis un tournesol, posés sur une courbe qui monte.
// Même dessin que l'icône, en version légère (couleur = currentColor, cœur du tournesol bordeaux).

const PETALS = 14;
const petal = (r: number, len: number, w: number) =>
  `M0 ${-r}C${w} ${-r - len * 0.4} ${w * 0.4} ${-r - len * 0.85} 0 ${-r - len}C${-w * 0.4} ${-r - len * 0.85} ${-w} ${-r - len * 0.4} 0 ${-r}z`;
const SEEDS = Array.from({ length: 40 }, (_, i) => {
  const a = (i * 137.5 * Math.PI) / 180;
  const r = 2.8 * Math.sqrt(i);
  return [r * Math.cos(a), r * Math.sin(a)];
});

export function Sunflower({ x = 0, y = 0, s = 1 }: { x?: number; y?: number; s?: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      {Array.from({ length: PETALS }, (_, i) => (
        <path key={`b${i}`} d={petal(16, 30, 9)} transform={`rotate(${(i * 360) / PETALS + 12.8})`} fill="currentColor" opacity={0.7} />
      ))}
      {Array.from({ length: PETALS }, (_, i) => (
        <path key={`f${i}`} d={petal(16, 32, 9)} transform={`rotate(${(i * 360) / PETALS})`} fill="currentColor" />
      ))}
      <circle r={20} fill="#3A0A12" />
      {SEEDS.map(([cx, cy], i) => (
        <circle key={i} cx={cx.toFixed(1)} cy={cy.toFixed(1)} r={1.6} fill="#8A4A3A" />
      ))}
    </g>
  );
}

const leaf = (x: number, y: number, rot: number, s: number) => (
  <path d="M0 0C10-20 38-30 62-22 52 4 26 16 0 0z" transform={`translate(${x} ${y}) rotate(${rot}) scale(${s})`} fill="currentColor" />
);

/** La courbe « de la graine à la fleur », pour décorer un bloc héros ou un en-tête. */
export default function BrandMark({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="80 90 360 340" className={className} aria-hidden="true" focusable="false">
      <g fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
        <path d="M96 420C200 410 300 360 400 300" strokeWidth={5} opacity={0.5} />
        <path d="M246 386c0-26 2-48 6-66" strokeWidth={9} />
        <path d="M360 330C352 270 362 230 360 196" strokeWidth={10} />
      </g>
      <ellipse cx={150} cy={406} rx={13} ry={9} fill="currentColor" transform="rotate(-18 150 406)" />
      {leaf(252, 324, -140, 0.78)}
      {leaf(252, 320, -40, 0.7)}
      {leaf(357, 300, -140, 0.95)}
      {leaf(362, 262, -40, 0.85)}
      <Sunflower x={360} y={152} s={1.6} />
    </svg>
  );
}
