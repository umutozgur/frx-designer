import type { Messages } from './messages';
import type { FrxNode, ReportSchema } from './model';
import { num } from './model';
import { boxStyle } from './style';

const COLORS = ['#257de0', '#f47230', '#00b894'];
const SAMPLE = [0.55, 0.9, 0.4, 0.7];

/** Temsili çizim: gerçek grafik, veriyle birlikte sunucuda üretilir. */
export function ChartPreview({ item, schema, t }: { item: FrxNode; schema: ReportSchema; t: Messages }) {
  const { attrs } = item;
  const width = num(item, 'Width', 378); const height = num(item, 'Height', 226.8);
  const top = attrs.Title ? 26 : 8;
  const area = { left: 28, top: top + 6, right: width - 10, bottom: height - 28 };
  const w = Math.max(1, area.right - area.left); const h = Math.max(1, area.bottom - area.top);
  const name = (expression = '') => schema.dataSources.flatMap((source) => source.fields.map((field) => ({ path: `[${source.name}.${field.name}]`, label: field.label })))
    .find((field) => field.path === expression)?.label ?? (expression || '—');
  const caption = `${name(attrs.Category)} · ${attrs.Aggregate === 'Count' ? t.Count : name(attrs.Value)} (${t.sample})`;
  const type = attrs.ChartType ?? 'Column';
  const slice = (from: number, to: number) => {
    const radius = Math.min(w, h) / 2; const x = area.left + w / 2; const y = area.top + h / 2;
    const at = (part: number) => `${x + radius * Math.sin(part * 2 * Math.PI)} ${y - radius * Math.cos(part * 2 * Math.PI)}`;
    return `M${x} ${y}L${at(from)}A${radius} ${radius} 0 ${to - from > 0.5 ? 1 : 0} 1 ${at(to)}Z`;
  };
  return (
    <svg className="frx-chart" width={width} height={height} style={boxStyle(item)}>
      {attrs.Title && <text x="8" y="19" fontWeight="bold" fontSize="13">{attrs.Title}</text>}
      {type === 'Pie' ? [[0, 0.45], [0.45, 0.78], [0.78, 1]].map(([from, to], index) => <path key={from} d={slice(from, to)} fill={COLORS[index]} stroke="#fff" strokeWidth="1.5" />) : (
        <>
          {[0, 0.5, 1].map((part) => (type === 'Bar'
            ? <line key={part} x1={area.left + w * part} x2={area.left + w * part} y1={area.top} y2={area.bottom} stroke={part ? '#e3e3e3' : '#555'} />
            : <line key={part} x1={area.left} x2={area.right} y1={area.bottom - h * part} y2={area.bottom - h * part} stroke={part ? '#e3e3e3' : '#555'} />))}
          {type === 'Line' && <polyline fill="none" stroke={COLORS[0]} strokeWidth="2" points={SAMPLE.map((value, index) => `${area.left + (w * (index + 0.5)) / 4},${area.bottom - h * value}`).join(' ')} />}
          {type === 'Column' && SAMPLE.map((value, index) => <rect key={index} x={area.left + (w * (index + 0.5)) / 4 - Math.min(24, w * 0.16) / 2} width={Math.min(24, w * 0.16)} y={area.bottom - h * value} height={h * value} fill={COLORS[0]} />)}
          {type === 'Bar' && SAMPLE.map((value, index) => <rect key={index} x={area.left} width={w * value} y={area.top + (h * (index + 0.5)) / 4 - Math.min(24, h * 0.16) / 2} height={Math.min(24, h * 0.16)} fill={COLORS[0]} />)}
        </>
      )}
      <text x={width / 2} y={height - 9} textAnchor="middle" fontSize="11" fill="#666">{caption}</text>
    </svg>
  );
}
