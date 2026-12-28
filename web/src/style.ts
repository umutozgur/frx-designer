import type { CSSProperties } from 'react';
import { type FrxNode, num } from './model';

export interface FrxFont { family: string; size: number; bold: boolean; italic: boolean; underline: boolean; strikeout: boolean }

export function parseFont(value = 'Arial, 10pt'): FrxFont {
  const [main, styles = ''] = value.split(/,\s*style=/i);
  const [family, size] = main.split(',');
  const has = (name: string) => new RegExp(`\\b${name}\\b`, 'i').test(styles);
  return {
    family: family.trim() || 'Arial', size: Number.parseFloat(size) || 10,
    bold: has('Bold'), italic: has('Italic'), underline: has('Underline'), strikeout: has('Strikeout'),
  };
}

export function formatFont(font: FrxFont): string {
  const styles = [font.bold && 'Bold', font.italic && 'Italic', font.underline && 'Underline', font.strikeout && 'Strikeout'].filter(Boolean);
  return `${font.family}, ${font.size}pt${styles.length ? `, style=${styles.join(', ')}` : ''}`;
}

/** .NET renk yazımını (ad, "R, G, B" veya "A, R, G, B") CSS rengine çevirir. */
export function cssColor(value: string | undefined, fallback: string): string {
  if (!value) return fallback;
  const parts = value.split(',').map((part) => Number(part.trim()));
  if (parts.length === 3) return `rgb(${parts.join(',')})`;
  if (parts.length === 4) return `rgba(${parts.slice(1).join(',')},${parts[0] / 255})`;
  return value;
}

/** Renk seçici için #rrggbb; saydam veya boş ise undefined. */
export function toHex(value: string | undefined): string | undefined {
  if (!value || value === 'Transparent') return undefined;
  if (/^#[0-9a-f]{6}$/i.test(value)) return value;
  const context = document.createElement('canvas').getContext('2d');
  if (!context) return undefined;
  context.fillStyle = '#000000';
  context.fillStyle = cssColor(value, '#000000').replace(/^rgba\((.*),[^,]*\)$/, 'rgb($1)');
  return String(context.fillStyle);
}

export const fromHex = (hex: string) =>
  [1, 3, 5].map((index) => Number.parseInt(hex.slice(index, index + 2), 16)).join(', ');

const LINES = ['Left', 'Top', 'Right', 'Bottom'] as const;

export function boxStyle(item: FrxNode): CSSProperties {
  const { attrs } = item;
  const lines = attrs['Border.Lines'] ?? 'None';
  const border = `${num(item, 'Border.Width', 1)}px ${attrs['Border.Style']?.toLowerCase() === 'dash' ? 'dashed' : 'solid'} ${cssColor(attrs['Border.Color'], '#000')}`;
  const style: CSSProperties = { backgroundColor: cssColor(attrs['Fill.Color'], 'transparent') };
  for (const side of LINES) {
    if (lines === 'All' || lines.split(/,\s*/).includes(side)) style[`border${side}`] = border;
  }
  return style;
}

export function textStyle(item: FrxNode): CSSProperties {
  const font = parseFont(item.attrs.Font);
  const padding = (item.attrs.Padding ?? '2, 0, 2, 0').split(',').map(Number);
  return {
    fontFamily: `"${font.family}", "Liberation Sans", sans-serif`,
    fontSize: `${(font.size * 96) / 72}px`,
    fontWeight: font.bold ? 700 : 400,
    fontStyle: font.italic ? 'italic' : 'normal',
    textDecoration: [font.underline && 'underline', font.strikeout && 'line-through'].filter(Boolean).join(' ') || 'none',
    color: cssColor(item.attrs['TextFill.Color'], '#000'),
    textAlign: ({ Center: 'center', Right: 'right', Justify: 'justify' } as const)[item.attrs.HorzAlign as 'Center'] ?? 'left',
    justifyContent: ({ Center: 'center', Bottom: 'flex-end' } as const)[item.attrs.VertAlign as 'Center'] ?? 'flex-start',
    whiteSpace: item.attrs.WordWrap === 'false' ? 'pre' : 'pre-wrap',
    padding: `${padding[1] || 0}px ${padding[2] || 0}px ${padding[3] || 0}px ${padding[0] || 0}px`,
  };
}

export function imageUrl(base64: string | undefined): string | undefined {
  if (!base64) return undefined;
  const mime = base64.startsWith('/9j/') ? 'jpeg' : base64.startsWith('R0lG') ? 'gif' : base64.startsWith('Qk') ? 'bmp' : 'png';
  return `data:image/${mime};base64,${base64}`;
}
