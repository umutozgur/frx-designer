import { useRef, useState, type DragEvent, type PointerEvent as ReactPointerEvent } from 'react';
import type { Messages } from './messages';
import { MM, fmt, isObject, isSquareBarcode, num, orderedBands, pageSize, type FrxNode } from './model';
import { boxStyle, cssColor, imageUrl, textStyle } from './style';

export interface Move { id: string; bandId: string; left: number; top: number; width: number; height: number }

interface Props {
  page: FrxNode;
  selection: string[];
  zoom: number;
  t: Messages;
  onSelect: (ids: string[]) => void;
  onMove: (moves: Move[]) => void;
  onBandHeight: (id: string, height: number) => void;
  onText: (id: string, text: string) => void;
  onDropItem: (payload: string, bandId: string, left: number, top: number) => void;
}

const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as const;
type Handle = (typeof HANDLES)[number];
interface Drag { ids: string[]; handle?: Handle; bandId?: string; dx: number; dy: number }

export const DRAG_TYPE = 'application/x-frx-item';
const snap = (value: number, free: boolean) => (free ? value : Math.round(value / MM) * MM);

/** Bant rengini belirler (styles.css). */
export const bandKind = (tag: string) => (tag.startsWith('Group') ? 'group' : tag === 'DataBand' ? 'data' : /^(Data|Column)/.test(tag) ? 'columns'
  : tag === 'ReportTitleBand' ? 'title' : tag === 'ReportSummaryBand' ? 'summary' : tag.startsWith('Page') ? 'page' : 'other');

export function Canvas({ page, selection, zoom, t, onSelect, onMove, onBandHeight, onText, onDropItem }: Props) {
  const [drag, setDrag] = useState<Drag>();
  const [editing, setEditing] = useState<string>();
  const bandElements = useRef(new Map<string, HTMLElement>());
  const size = pageSize(page);
  const bands = orderedBands(page);

  const resized = (item: FrxNode, state: Drag) => {
    let left = num(item, 'Left'); let top = num(item, 'Top');
    let width = num(item, 'Width', 100); let height = num(item, 'Height', 18.9);
    const { handle, dx, dy } = state;
    if (!handle) return { left: left + dx, top: top + dy, width, height };
    const min = item.tag === 'LineObject' ? 0 : MM;
    if (handle.includes('e')) width = Math.max(min, width + dx);
    if (handle.includes('s')) height = Math.max(min, height + dy);
    if (handle.includes('w')) { const change = Math.min(dx, width - min); left += change; width -= change; }
    if (handle.includes('n')) { const change = Math.min(dy, height - min); top += change; height -= change; }
    return { left, top, width, height };
  };

  /** Fare bırakılana kadar yalnızca görüntü değişir; ağaç tek adımda güncellenir (tek geri alma). */
  const track = (event: ReactPointerEvent, initial: Drag, commit: (state: Drag, event: PointerEvent) => void) => {
    const start = { x: event.clientX, y: event.clientY };
    let state = initial;
    const move = (next: PointerEvent) => {
      const dx = (next.clientX - start.x) / zoom; const dy = (next.clientY - start.y) / zoom;
      if (state === initial && Math.hypot(dx, dy) < 3) return;
      state = { ...initial, dx: snap(dx, next.altKey), dy: snap(dy, next.altKey) };
      setDrag(state);
    };
    const finish = (next: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      setDrag(undefined);
      if (state !== initial && next.type === 'pointerup') commit(state, next);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
  };

  const startObject = (event: ReactPointerEvent, item: FrxNode, handle?: Handle) => {
    if (event.button !== 0 || editing === item.id) return;
    event.stopPropagation();
    if (event.shiftKey || event.ctrlKey || event.metaKey) {
      onSelect(selection.includes(item.id) ? selection.filter((id) => id !== item.id) : [...selection, item.id]);
      return;
    }
    const ids = handle || !selection.includes(item.id) ? [item.id] : selection;
    if (ids !== selection) onSelect(ids);
    track(event, { ids, handle, dx: 0, dy: 0 }, (state, end) => {
      const target = bands.find(({ band }) => {
        const rect = bandElements.current.get(band.id)?.getBoundingClientRect();
        return rect && end.clientY >= rect.top && end.clientY < rect.bottom;
      })?.band;
      onMove(bands.flatMap(({ band }) => band.children.filter((child) => state.ids.includes(child.id)).map((child) => {
        const box = resized(child, state);
        const from = bandElements.current.get(band.id)!.getBoundingClientRect().top;
        const destination = handle || !target ? band : target;
        const to = bandElements.current.get(destination.id)!.getBoundingClientRect().top;
        const top = box.top + (from - to) / zoom;
        return {
          id: child.id, bandId: destination.id, ...box, left: Math.max(0, box.left),
          top: Math.max(0, destination === band ? top : snap(top, end.altKey)),
        };
      })));
    });
  };

  const drop = (event: DragEvent, bandId: string) => {
    const payload = event.dataTransfer.getData(DRAG_TYPE);
    if (!payload) return;
    event.preventDefault();
    const rect = bandElements.current.get(bandId)!.getBoundingClientRect();
    onDropItem(payload, bandId, snap(Math.max(0, (event.clientX - rect.left) / zoom), false), snap(Math.max(0, (event.clientY - rect.top) / zoom), false));
  };

  const renderObject = (item: FrxNode) => {
    const active = drag?.ids.includes(item.id) ? drag : undefined;
    const box = active ? resized(item, active) : resized(item, { ids: [], dx: 0, dy: 0 });
    const selected = selection.includes(item.id);
    return (
      <div
        key={item.id}
        className={`frx-object${selected ? ' is-selected' : ''}${active ? ' is-dragging' : ''}`}
        style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
        data-name={item.attrs.Name}
        onPointerDown={(event) => startObject(event, item)}
        onDoubleClick={(event) => {
          event.stopPropagation();
          if (item.tag === 'TextObject') setEditing(item.id);
          const cell = (event.target as HTMLElement).closest<HTMLElement>('[data-cell]')?.dataset.cell;
          if (cell) onSelect([cell]);
        }}
      >
        {editing === item.id ? (
          <textarea
            className="frx-inline"
            style={textStyle(item)}
            defaultValue={item.attrs.Text ?? ''}
            autoFocus
            onFocus={(event) => event.target.select()}
            onPointerDown={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              event.stopPropagation();
              if (event.key === 'Escape') setEditing(undefined);
              if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) event.currentTarget.blur();
            }}
            onBlur={(event) => {
              setEditing(undefined);
              if (event.target.value !== (item.attrs.Text ?? '')) onText(item.id, event.target.value);
            }}
          />
        ) : <ObjectBody item={item} selection={selection} />}
        {selected && selection.length === 1 && editing !== item.id && HANDLES.map((handle) => (
          <span key={handle} className={`frx-handle is-${handle}`} onPointerDown={(event) => startObject(event, item, handle)} />
        ))}
      </div>
    );
  };

  return (
    <div className="frx-stage" onPointerDown={() => onSelect([page.id])}>
      <div style={{ width: size.width * MM * zoom + 130, margin: '0 auto' }}>
        <div
          className={`frx-paper${selection.includes(page.id) ? ' is-selected' : ''}`}
          style={{
            zoom, width: size.width * MM, minHeight: size.height * MM,
            padding: `${size.top * MM}px ${size.right * MM}px ${size.bottom * MM}px ${size.left * MM}px`,
          }}
        >
          {bands.map(({ band, depth }) => {
            const extra = drag?.bandId === band.id ? drag.dy : 0;
            return (
              <section
                key={band.id}
                className={`frx-band is-${bandKind(band.tag)}${selection.includes(band.id) ? ' is-selected' : ''}`}
                ref={(element) => { if (element) bandElements.current.set(band.id, element); else bandElements.current.delete(band.id); }}
                style={{ width: size.contentWidth, height: Math.max(MM, num(band, 'Height', 37.8) + extra), background: cssColor(band.attrs['Fill.Color'], '') }}
                onPointerDown={(event) => { event.stopPropagation(); onSelect([band.id]); }}
                onDragOver={(event) => { if (event.dataTransfer.types.includes(DRAG_TYPE)) event.preventDefault(); }}
                onDrop={(event) => drop(event, band.id)}
              >
                <button type="button" className="frx-band-tag" style={{ right: `calc(100% + ${size.left * MM + 4}px)`, width: 100 - depth * 8 }} title={band.attrs.Name}>
                  {t[band.tag as 'DataBand'] ?? band.tag}
                </button>
                {band.children.filter(isObject).map(renderObject)}
                <span
                  className="frx-band-grip"
                  onPointerDown={(event) => {
                    event.stopPropagation();
                    onSelect([band.id]);
                    track(event, { ids: [], bandId: band.id, dx: 0, dy: 0 },
                      (state) => onBandHeight(band.id, Math.max(MM, num(band, 'Height', 37.8) + state.dy)));
                  }}
                />
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
}

const SAMPLE_BARS = Array.from({ length: 24 }, (_, index) => `M${index * 4} 0h${1 + ((index * 7) % 5) / 2}v10H${index * 4}z`).join('');
const SAMPLE_QR = [[0, 0], [14, 0], [0, 14]].map(([x, y]) => `M${x} ${y}h7v7h-7zM${x + 1} ${y + 1}h5v5h-5zM${x + 2} ${y + 2}h3v3h-3z`).join('')
  + Array.from({ length: 441 }, (_, index) => [index % 21, Math.floor(index / 21)])
    .filter(([x, y]) => !((x < 8 && y < 8) || (x > 12 && y < 8) || (x < 8 && y > 12)) && (x * 5 + y * 3 + x * y) % 7 < 3)
    .map(([x, y]) => `M${x} ${y}h1v1h-1z`).join('');

function ObjectBody({ item, selection }: { item: FrxNode; selection: string[] }) {
  switch (item.tag) {
    case 'TextObject':
      return <div className="frx-text" style={{ ...boxStyle(item), ...textStyle(item) }}><span>{item.attrs.Text}</span></div>;
    case 'LineObject':
      return (
        <svg className="frx-line" preserveAspectRatio="none">
          <line x1="0" y1={item.attrs.Diagonal === 'true' ? '100%' : '0'} x2="100%" y2={item.attrs.Diagonal === 'true' || num(item, 'Width') >= num(item, 'Height') ? '0' : '100%'}
            stroke={cssColor(item.attrs['Border.Color'], '#000')} strokeWidth={num(item, 'Border.Width', 1)} />
        </svg>
      );
    case 'ShapeObject':
      return (
        <div className="frx-fill" style={{
          border: `${num(item, 'Border.Width', 1)}px solid ${cssColor(item.attrs['Border.Color'], '#000')}`,
          background: cssColor(item.attrs['Fill.Color'], 'transparent'),
          borderRadius: item.attrs.Shape === 'Ellipse' ? '50%' : item.attrs.Shape === 'RoundRectangle' ? 8 : 0,
        }} />
      );
    case 'PictureObject': {
      const url = imageUrl(item.attrs.Image);
      return <div className={`frx-fill${url ? '' : ' frx-placeholder'}`} style={boxStyle(item)}>{url && <img src={url} alt="" draggable={false} />}</div>;
    }
    case 'BarcodeObject': {
      // Temsili çizim: gerçek kod, veriyle birlikte sunucuda üretilir.
      const color = cssColor(item.attrs['Barcode.Color'], '#000');
      return (
        <div className="frx-barcode" style={{ ...boxStyle(item), color }}>
          {isSquareBarcode(item) ? <svg viewBox="0 0 21 21" fill="currentColor"><path d={SAMPLE_QR} fillRule="evenodd" /></svg>
            : <svg viewBox="0 0 95 10" preserveAspectRatio="none" fill="currentColor"><path d={SAMPLE_BARS} /></svg>}
          {(item.attrs.ShowText !== 'false' || item.attrs.Text?.includes('[')) && <span>{item.attrs.Text}</span>}
        </div>
      );
    }
    case 'TableObject': {
      const columns = item.children.filter((child) => child.tag === 'TableColumn');
      const rows = item.children.filter((child) => child.tag === 'TableRow');
      // Birleştirilmiş hücrenin altında kalanlar dosyada durur ama basılmaz.
      const covered = new Set(rows.flatMap((row, y) => row.children.flatMap((cell, x) =>
        Array.from({ length: num(cell, 'RowSpan', 1) }, (_, dy) => Array.from({ length: num(cell, 'ColSpan', 1) }, (_, dx) => (dx || dy ? `${y + dy}/${x + dx}` : ''))).flat())));
      return (
        <div className="frx-grid" style={{
          gridTemplateColumns: columns.map((column) => `${num(column, 'Width', 66.15)}px`).join(' '),
          gridTemplateRows: rows.map((row) => `${num(row, 'Height', 18.9)}px`).join(' '),
        }}>
          {rows.flatMap((row, rowIndex) => row.children.map((cell, columnIndex) => !covered.has(`${rowIndex}/${columnIndex}`) && (
            <div
              key={cell.id}
              data-cell={cell.id}
              className={`frx-text${selection.includes(cell.id) ? ' is-cell-selected' : ''}`}
              style={{
                ...boxStyle(cell), ...textStyle(cell),
                gridArea: `${rowIndex + 1} / ${columnIndex + 1} / span ${num(cell, 'RowSpan', 1)} / span ${num(cell, 'ColSpan', 1)}`,
              }}
            ><span>{cell.attrs.Text}</span></div>
          )))}
        </div>
      );
    }
    default:
      return <div className="frx-fill frx-placeholder">{item.tag.replace(/Object$/, '')}</div>;
  }
}

export const toMm = (value: number) => Number(fmt(value / MM));
