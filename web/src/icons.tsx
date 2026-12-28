import type { ReactNode } from 'react';

const BLUE = '#1f6fd0'; const ORANGE = '#e07b00'; const GREEN = '#2f9145'; const RED = '#cf3a30'; const PURPLE = '#7a4fc0'; const GRAY = '#64748b';

/** Bu proje için çizilmiş iki renkli ikonlar; dışarıdan ikon kütüphanesi gerekmez. */
const SHAPES = {
  save: <><path fill={BLUE} d="M4 3h13l4 4v14H3V4z" /><path fill="#fff" d="M7 3h9v6H7zM6 13h12v8H6z" /><path fill={BLUE} d="M12.500 4h2v4h-2zM8 15h8v1.500H8zM8 18h8v1.500H8z" /></>,
  preview: <><path fill="#fff" stroke={GRAY} strokeWidth="1.500" d="M4 2.500h10l4 4V21H4z" /><path stroke={ORANGE} strokeWidth="1.500" d="M7 9h8M7 12h4" /><circle cx="15" cy="15" r="4" fill="#d6e8ff" stroke={BLUE} strokeWidth="1.800" /><path stroke={BLUE} strokeWidth="2.400" strokeLinecap="round" d="m18.200 18.200 3 3" /></>,
  open: <><path fill="#e0a021" d="M2 5h7l2 2h9v3H2z" /><path fill="#ffcf5c" d="M2 20 5 10h18l-3 10z" /></>,
  download: <><path stroke={GREEN} strokeWidth="2.600" strokeLinecap="round" strokeLinejoin="round" d="M12 3v11m-5-4.500 5 5 5-5" /><path stroke={GRAY} strokeWidth="2.200" strokeLinecap="round" d="M4 17v4h16v-4" /></>,
  undo: <path stroke={BLUE} strokeWidth="2.400" strokeLinecap="round" strokeLinejoin="round" d="M8 4 3.500 8.500 8 13M4 8.500h10a5.500 5.500 0 0 1 0 11H9" />,
  redo: <path stroke={BLUE} strokeWidth="2.400" strokeLinecap="round" strokeLinejoin="round" d="m16 4 4.500 4.500L16 13m4-4.500H10a5.500 5.500 0 0 0 0 11h5" />,
  duplicate: <><path fill="#fff" stroke={GRAY} strokeWidth="1.600" d="M3 3h12v13H3z" /><path fill="#d6e8ff" stroke={BLUE} strokeWidth="1.600" d="M9 8h12v13H9z" /></>,
  delete: <path stroke={RED} strokeWidth="3" strokeLinecap="round" d="m5 5 14 14M19 5 5 19" />,
  left: <><path stroke={GRAY} strokeWidth="2" d="M3 2v20" /><path fill={BLUE} d="M6 5h14v5H6z" /><path fill="#8dbcf2" d="M6 14h8v5H6z" /></>,
  center: <><path fill={BLUE} d="M4 5h16v5H4z" /><path fill="#8dbcf2" d="M7 14h10v5H7z" /><path stroke={GRAY} strokeWidth="2" d="M12 2v20" /></>,
  right: <><path stroke={GRAY} strokeWidth="2" d="M21 2v20" /><path fill={BLUE} d="M4 5h14v5H4z" /><path fill="#8dbcf2" d="M10 14h8v5h-8z" /></>,
  top: <><path stroke={GRAY} strokeWidth="2" d="M2 3h20" /><path fill={BLUE} d="M5 6h5v14H5z" /><path fill="#8dbcf2" d="M14 6h5v8h-5z" /></>,
  bottom: <><path stroke={GRAY} strokeWidth="2" d="M2 21h20" /><path fill={BLUE} d="M5 4h5v14H5z" /><path fill="#8dbcf2" d="M14 10h5v8h-5z" /></>,
  width: <><path fill={BLUE} d="M4 3h16v5H4z" /><path fill="#8dbcf2" d="M4 16h16v5H4z" /><path stroke={ORANGE} strokeWidth="1.800" strokeLinecap="round" strokeLinejoin="round" d="M4 12h16M7 10l-3 2 3 2M17 10l3 2-3 2" /></>,
  front: <><path fill="#cbd5e1" d="M9 9h12v12H9z" /><path fill={BLUE} d="M3 3h12v12H3z" /></>,
  back: <><path fill={BLUE} d="M9 9h12v12H9z" /><path fill="#cbd5e1" stroke="#fff" d="M3 3h12v12H3z" /></>,
  text: <path stroke={BLUE} strokeWidth="2.600" strokeLinecap="round" strokeLinejoin="round" d="m5 20 7-16 7 16M8 14.500h8" />,
  line: <><path stroke={RED} strokeWidth="2.400" d="M5 19 19 5" /><circle cx="5" cy="19" r="2.500" fill={GRAY} /><circle cx="19" cy="5" r="2.500" fill={GRAY} /></>,
  shape: <rect x="3" y="5" width="18" height="14" rx="2" fill="#d5efd8" stroke={GREEN} strokeWidth="2" />,
  picture: <><rect x="2.500" y="4" width="19" height="16" rx="1.500" fill="#d9ecff" stroke={GRAY} strokeWidth="1.500" /><circle cx="8" cy="9" r="2" fill="#f5b417" /><path fill={GREEN} d="m4 18.500 5-6 3.500 4 3-3.500 4.500 5.500z" /></>,
  table: <><path fill="#fff" stroke={PURPLE} strokeWidth="1.600" d="M3 4h18v16H3z" /><path fill={PURPLE} d="M3 4h18v5H3z" /><path stroke={PURPLE} strokeWidth="1.400" d="M9 9v11M15 9v11M3 14.500h18" /></>,
  qr: <><path fill="#1d2530" d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM13 13h3v3h-3zM18 13h3v3h-3zM13 18h3v3h-3zM18 18h3v3h-3z" /><path fill="#fff" d="M5 5h3v3H5zM16 5h3v3h-3zM5 16h3v3H5z" /></>,
  chart: <><path fill={BLUE} d="M4 11h4v9H4z" /><path fill="#f47230" d="M10 5h4v15h-4z" /><path fill="#00b894" d="M16 8h4v12h-4z" /></>,
  calc: <><path fill={BLUE} d="M4 3h16v18H4z" /><path fill="#fff" d="M6 5h12v4H6zM6 11h3v3H6zM10.500 11h3v3h-3zM15 11h3v3h-3zM6 16h3v3H6zM10.500 16h3v3h-3zM15 16h3v3h-3z" /></>,
  barcode: <path fill="#1d2530" d="M2 5h2v14H2zM6 5h1v14H6zM9 5h3v14H9zM14 5h1v14h-1zM17 5h2v14h-2zM21 5h1v14h-1z" />,
  source: <><path fill="#ffcf5c" stroke="#b97a00" strokeWidth="1.500" d="M4 6v12c0 4 16 4 16 0V6" /><ellipse cx="12" cy="6" rx="8" ry="3" fill="#ffe6a6" stroke="#b97a00" strokeWidth="1.500" /><path stroke="#b97a00" strokeWidth="1.500" d="M4 12c0 4 16 4 16 0" /></>,
  system: <><circle cx="12" cy="12" r="9" fill="#e8dffa" stroke={PURPLE} strokeWidth="1.800" /><path stroke={PURPLE} strokeWidth="2" strokeLinecap="round" d="M12 7v5l3.500 2" /></>,
  string: <path stroke={BLUE} strokeWidth="2.400" strokeLinecap="round" d="M5 6V4h14v2M12 4v16M9 20h6" />,
  number: <path stroke={GREEN} strokeWidth="2.200" strokeLinecap="round" d="M9 4 7 20M17 4l-2 16M4 9h17M3 15h17" />,
  date: <><rect x="3" y="4.500" width="18" height="16.500" rx="2" fill="#fff" stroke={RED} strokeWidth="1.600" /><path fill={RED} d="M3 5h18v5H3z" /><path fill={GRAY} d="M7 13h3v3H7zM14 13h3v3h-3z" /></>,
  alignTextLeft: <path stroke={GRAY} strokeWidth="2.2" strokeLinecap="round" d="M3 5h18M3 10h11M3 15h18M3 20h11" />,
  alignTextCenter: <path stroke={GRAY} strokeWidth="2.2" strokeLinecap="round" d="M3 5h18M6.500 10h11M3 15h18M6.500 20h11" />,
  alignTextRight: <path stroke={GRAY} strokeWidth="2.2" strokeLinecap="round" d="M3 5h18M10 10h11M3 15h18M10 20h11" />,
  allBorders: <path stroke={BLUE} strokeWidth="2.2" d="M4 4h16v16H4zM12 4v16M4 12h16" />,
  noBorders: <path stroke={GRAY} strokeWidth="1.8" strokeDasharray="2 2.500" d="M4 4h16v16H4zM12 4v16M4 12h16" />,
  total: <path stroke={ORANGE} strokeWidth="2.400" strokeLinecap="round" strokeLinejoin="round" d="M18 7V4H6l7 8-7 8h12v-3" />,
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof SHAPES;

export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  return <svg className="frx-icon" width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">{SHAPES[name]}</svg>;
}
