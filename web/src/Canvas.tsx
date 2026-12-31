import { useRef, useState, type CSSProperties, type DragEvent, type PointerEvent as ReactPointerEvent } from 'react';
import type { Messages } from './messages';
import { ChartPreview } from './ChartPreview';
import { MM, cellRange, fmt, highlightsOf, isObject, isSquareBarcode, num, orderedBands, pageSize, tableGrid, type FrxNode, type ReportSchema } from './model';
import { boxStyle, cssColor, imageUrl, textStyle } from './style';

export interface Move { id: string; bandId: string; left: number; top: number; width: number; height: number }

interface Props {
  page: FrxNode;
  selection: string[];
  zoom: number;
  t: Messages;
  schema: ReportSchema;
  images: { value: string; label: string }[];
  onSelect: (ids: string[]) => void;
  onMove: (moves: Move[]) => void;
  onBandHeight: (id: string, height: number) => void;
  onText: (id: string, text: string) => void;
  onDropItem: (payload: string, bandId: string, left: number, top: number) => void;
  onDropCell: (payload: string, cellId: string) => void;
  onLineSize: (table: FrxNode, lineId: string, size: number) => void;
}

const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as const;
type Handle = (typeof HANDLES)[number];
/** `x` ve `y` hizalama kılavuzlarıdır: x yazı alanına, y `guideBand` bandına göre. `line` boyutu değişen sütun ya da satırdır. */
interface Drag { ids: string[]; handle?: Handle; bandId?: string; line?: string; dx: number; dy: number; x?: number; y?: number; guideBand?: string }
interface Box { left: number; top: number; width: number; height: number }

export const DRAG_TYPE = 'application/x-frx-item';
const snap = (value: number, free: boolean) => (free ? value : Math.round(value / MM) * MM);

/** Bant rengini belirler (styles.css). */
export const bandKind = (tag: string) => (tag.startsWith('Group') ? 'group' : tag === 'DataBand' ? 'data' : /^(Data|Column)/.test(tag) ? 'columns'
  : tag === 'ReportTitleBand' ? 'title' : tag === 'ReportSummaryBand' ? 'summary' : tag.startsWith('Page') ? 'page' : 'other');

export function Canvas({ schema, images, page, selection, zoom, t, onSelect, onMove, onBandHeight, onText, onDropItem, onDropCell, onLineSize }: Props) {
  const [drag, setDrag] = useState<Drag>();
  const [editing, setEditing] = useState<string>();
  const [marquee, setMarquee] = useState<Box>();
  const stage = useRef<HTMLDivElement>(null);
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

  /** Sürüklenen kenarları diğer nesnelerin ve sayfanın kenar ve ortalarına yapıştırır. */
  const align = (state: Drag): Drag => {
    const home = bands.find(({ band }) => band.children.some((child) => state.ids.includes(child.id)))?.band;
    if (!home) return state;
    const boxes = home.children.filter((child) => state.ids.includes(child.id)).map((child) => resized(child, state));
    const left = Math.min(...boxes.map((box) => box.left)); const right = Math.max(...boxes.map((box) => box.left + box.width));
    const top = Math.min(...boxes.map((box) => box.top)); const bottom = Math.max(...boxes.map((box) => box.top + box.height));
    const others = (band: FrxNode) => band.children.filter((child) => isObject(child) && !state.ids.includes(child.id)).map((child) => resized(child, { ids: [], dx: 0, dy: 0 }));
    const { handle } = state;
    const nearest = (moving: number[], fixed: number[]) => moving.flatMap((from) => fixed.map((to) => ({ to, change: to - from })))
      .filter(({ change }) => Math.abs(change) <= 5 / zoom).sort((a, b) => Math.abs(a.change) - Math.abs(b.change))[0];
    const everywhere = bands.flatMap(({ band }) => others(band));
    const x = [
      nearest(handle ? [...(handle.includes('w') ? [left] : []), ...(handle.includes('e') ? [right] : [])] : [left, right],
        [0, size.contentWidth, ...everywhere.flatMap((box) => [box.left, box.left + box.width])]),
      handle ? undefined : nearest([(left + right) / 2], [size.contentWidth / 2, ...everywhere.map((box) => box.left + box.width / 2)]),
    ].filter((item) => item !== undefined).sort((a, b) => Math.abs(a.change) - Math.abs(b.change))[0];
    const near = others(home);
    const y = nearest(handle ? [...(handle.includes('n') ? [top] : []), ...(handle.includes('s') ? [bottom] : [])] : [top, bottom],
      [0, ...near.flatMap((box) => [box.top, box.top + box.height])]);
    return { ...state, dx: x ? state.dx + x.change : snap(state.dx, false), dy: y ? state.dy + y.change : snap(state.dy, false), x: x?.to, y: y?.to, guideBand: home.id };
  };

  /** Fare bırakılana kadar yalnızca görüntü değişir; ağaç tek adımda güncellenir (tek geri alma). */
  const track = (event: ReactPointerEvent, initial: Drag, commit: (state: Drag, event: PointerEvent) => void, onClick?: () => void) => {
    const start = { x: event.clientX, y: event.clientY };
    let state = initial;
    const move = (next: PointerEvent) => {
      const dx = (next.clientX - start.x) / zoom; const dy = (next.clientY - start.y) / zoom;
      if (state === initial && Math.hypot(dx, dy) < 3) return;
      state = next.altKey ? { ...initial, dx, dy } : initial.ids.length ? align({ ...initial, dx, dy }) : { ...initial, dx: snap(dx, false), dy: snap(dy, false) };
      setDrag(state);
    };
    const finish = (next: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      setDrag(undefined);
      if (next.type !== 'pointerup') return;
      if (state !== initial) commit(state, next); else onClick?.();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
  };

  /** Boş yerden sürükleyince değdiği nesneler seçilir. */
  const startMarquee = (event: ReactPointerEvent) => {
    if (event.button !== 0) return;
    const start = { x: event.clientX, y: event.clientY };
    const area = (next: PointerEvent) => ({
      left: Math.min(start.x, next.clientX), top: Math.min(start.y, next.clientY),
      width: Math.abs(next.clientX - start.x), height: Math.abs(next.clientY - start.y),
    });
    let started = false;
    const move = (next: PointerEvent) => {
      const box = area(next);
      if (!started && Math.hypot(box.width, box.height) < 4) return;
      started = true;
      const { left, top } = stage.current!.getBoundingClientRect();
      setMarquee({ ...box, left: box.left - left + stage.current!.scrollLeft, top: box.top - top + stage.current!.scrollTop });
    };
    const finish = (next: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      setMarquee(undefined);
      if (!started || next.type !== 'pointerup') return;
      const box = area(next);
      const ids = [...stage.current!.querySelectorAll<HTMLElement>('[data-object]')].filter((element) => {
        const rect = element.getBoundingClientRect();
        return rect.left < box.left + box.width && rect.right > box.left && rect.top < box.top + box.height && rect.bottom > box.top;
      }).map((element) => element.dataset.object!);
      if (ids.length) onSelect(ids);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
  };

  const startObject = (event: ReactPointerEvent, item: FrxNode, handle?: Handle) => {
    if (event.button !== 0 || editing === item.id) return;
    event.stopPropagation();
    const cell = handle ? undefined : (event.target as HTMLElement).closest<HTMLElement>('[data-cell]')?.dataset.cell;
    const inCell = item.tag === 'TableObject' && tableGrid(item).cells.flat().some(({ id }) => id === selection[0]);
    if (cell && inCell && event.shiftKey) {
      onSelect(cellRange(item, selection[0], cell));
      return;
    }
    if (event.shiftKey || event.ctrlKey || event.metaKey) {
      onSelect(selection.includes(item.id) ? selection.filter((id) => id !== item.id) : [...selection, item.id]);
      return;
    }
    const ids = handle || !selection.includes(item.id) ? [item.id] : selection;
    // Tablo zaten seçiliyken tıklanan hücre seçilir; ilk tıklama tablonun kendisini seçer.
    const pickCell = cell && (inCell || (selection.length === 1 && selection[0] === item.id)) ? () => onSelect([cell]) : undefined;
    if (ids !== selection && !pickCell) onSelect(ids);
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
      if (pickCell) onSelect(ids);
    }, pickCell);
  };

  const drop = (event: DragEvent, bandId: string) => {
    const payload = event.dataTransfer.getData(DRAG_TYPE);
    if (!payload) return;
    event.preventDefault();
    const cell = (event.target as HTMLElement).closest<HTMLElement>('[data-cell]')?.dataset.cell;
    if (cell && payload.startsWith('token:')) { onDropCell(payload, cell); return; }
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
        className={`frx-object${selected ? ' is-selected' : ''}${active ? ' is-dragging' : ''}${isConditional(item) ? ' is-conditional' : ''}`}
        style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
        data-name={item.attrs.Name}
        data-object={item.id}
        onPointerDown={(event) => startObject(event, item)}
        onDoubleClick={(event) => {
          event.stopPropagation();
          if (item.tag === 'TextObject') setEditing(item.id);
          const cell = (event.target as HTMLElement).closest<HTMLElement>('[data-cell]')?.dataset.cell;
          if (cell) { onSelect([cell]); setEditing(cell); }
        }}
      >
        {editing === item.id ? (
          <InlineText item={item} onClose={() => setEditing(undefined)} onText={onText} />
        ) : (
          <ObjectBody item={item} schema={schema} images={images} t={t} selection={selection} editing={editing} onText={onText} onEdit={(id) => { setEditing(id); if (id) onSelect([id]); }} />
        )}
        {selected && selection.length === 1 && editing !== item.id && HANDLES.map((handle) => (
          <span key={handle} className={`frx-handle is-${handle}`} onPointerDown={(event) => startObject(event, item, handle)} />
        ))}
        {item.tag === 'TableObject' && (selected || tableGrid(item).cells.flat().some(({ id }) => id === selection[0])) && <TableLines item={item} drag={drag} onStart={(event, line, tag, value) => {
          event.stopPropagation();
          track(event, { ids: [], line, dx: 0, dy: 0 }, (state) => onLineSize(item, line, value + (tag === 'TableColumn' ? state.dx : state.dy)));
        }} />}
      </div>
    );
  };

  return (
    <div className="frx-stage" ref={stage} onPointerDown={(event) => { onSelect([page.id]); startMarquee(event); }}>
      {marquee && <div className="frx-marquee" style={marquee} />}
      <div style={{ width: size.width * MM * zoom + 130, margin: '0 auto' }}>
        <div
          className={`frx-paper${selection.includes(page.id) ? ' is-selected' : ''}`}
          style={{
            zoom, width: size.width * MM, minHeight: size.height * MM,
            padding: `${size.top * MM}px ${size.right * MM}px ${size.bottom * MM}px ${size.left * MM}px`,
          }}
        >
          {drag?.x !== undefined && <i className="frx-guide is-x" style={{ left: size.left * MM + drag.x }} />}
          {bands.map(({ band, depth }) => {
            const extra = drag?.bandId === band.id ? drag.dy : 0;
            return (
              <section
                key={band.id}
                className={`frx-band is-${bandKind(band.tag)}${selection.includes(band.id) ? ' is-selected' : ''}`}
                ref={(element) => { if (element) bandElements.current.set(band.id, element); else bandElements.current.delete(band.id); }}
                style={{ width: size.contentWidth, height: Math.max(MM, num(band, 'Height', 37.8) + extra), background: cssColor(band.attrs['Fill.Color'], '') }}
                onPointerDown={(event) => { event.stopPropagation(); onSelect([band.id]); startMarquee(event); }}
                onDragOver={(event) => { if (event.dataTransfer.types.includes(DRAG_TYPE)) event.preventDefault(); }}
                onDrop={(event) => drop(event, band.id)}
              >
                <button type="button" className="frx-band-tag" style={{ right: `calc(100% + ${size.left * MM + 4}px)`, width: 100 - depth * 8 }} title={band.attrs.Name}>
                  {t[band.tag as 'DataBand'] ?? band.tag}
                </button>
                {band.children.filter(isObject).map(renderObject)}
                {drag?.y !== undefined && drag.guideBand === band.id && <i className="frx-guide is-y" style={{ top: drag.y }} />}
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

/** Metin nesnesi ve tablo hücresi için yerinde düzenleme. */
function InlineText({ item, onClose, onText, onTab }: { item: FrxNode; onClose: () => void; onText: (id: string, text: string) => void; onTab?: (back: boolean) => void }) {
  const cancelled = useRef(false);
  return (
    <textarea
      className="frx-inline"
      style={textStyle(item)}
      defaultValue={item.attrs.Text ?? ''}
      autoFocus
      onFocus={(event) => event.target.select()}
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Escape') { cancelled.current = true; onClose(); }
        if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) event.currentTarget.blur();
        if (event.key === 'Tab' && onTab) { event.preventDefault(); event.currentTarget.blur(); onTab(event.shiftKey); }
      }}
      onBlur={(event) => {
        if (cancelled.current) return;
        onClose();
        if (event.target.value !== (item.attrs.Text ?? '')) onText(item.id, event.target.value);
      }}
    />
  );
}

/** Seçili tablonun sütun ve satır kenarları; sürüklenerek boyut değişir. */
function TableLines({ item, drag, onStart }: { item: FrxNode; drag?: Drag; onStart: (event: ReactPointerEvent, id: string, tag: string, size: number) => void }) {
  const { columns, rows, cells, covered } = tableGrid(item);
  const ends = (lines: FrxNode[], name: string, fallback: number) => {
    let position = 0;
    return lines.map((line) => { const size = num(line, name, fallback); position += size; return { line, size, position }; });
  };
  const x = ends(columns, 'Width', 66.15); const y = ends(rows, 'Height', 18.9);
  const grip = (axis: 'x' | 'y', end: (typeof x)[number], key: string, box: CSSProperties) => {
    const active = drag?.line === end.line.id;
    const position = end.position + (active ? Math.max(MM - end.size, axis === 'x' ? drag.dx : drag.dy) : 0);
    return (
      <span key={key} className={`frx-line-grip is-${axis}${active ? ' is-active' : ''}`} style={{ ...box, [axis === 'x' ? 'left' : 'top']: position }}
        onPointerDown={(event) => onStart(event, end.line.id, end.line.tag, end.size)} />
    );
  };
  // Tutamaçlar hücrelerin görünen kenarlarındadır; birleşik hücrenin içinden geçmez.
  return cells.flatMap((line, row) => line.flatMap((cell, column) => {
    if (covered.has(cell.id)) return [];
    const right = x[Math.min(x.length, column + num(cell, 'ColSpan', 1)) - 1]; const bottom = y[Math.min(y.length, row + num(cell, 'RowSpan', 1)) - 1];
    const left = x[column].position - x[column].size; const top = y[row].position - y[row].size;
    return [
      grip('x', right, `${cell.id}x`, { top, height: bottom.position - top }),
      grip('y', bottom, `${cell.id}y`, { left, width: right.position - left }),
    ];
  }));
}

/** Koşula bağlı nesne köşesinden işaretlenir; tasarımda her zaman görünür. */
const isConditional = (item: FrxNode) => !!item.attrs.VisibleExpression || highlightsOf(item).length > 0;

function ObjectBody({ item, schema, images, t, selection, editing, onText, onEdit }: {
  item: FrxNode; schema: ReportSchema; images: Props['images']; t: Messages; selection: string[]; editing?: string; onText: (id: string, text: string) => void; onEdit: (id?: string) => void;
}) {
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
      return <div className={`frx-fill${url ? '' : ' frx-placeholder'}`} style={boxStyle(item)}>{url ? <img src={url} alt="" draggable={false} /> : images.find((field) => field.value === item.attrs.DataColumn)?.label}</div>;
    }
    case 'ChartObject':
      return <ChartPreview item={item} schema={schema} t={t} />;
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
      const { columns, rows, cells, covered } = tableGrid(item);
      const visible = cells.flat().filter((cell) => !covered.has(cell.id));
      return (
        <div className="frx-grid" style={{
          gridTemplateColumns: columns.map((column) => `${num(column, 'Width', 66.15)}px`).join(' '),
          gridTemplateRows: rows.map((row) => `${num(row, 'Height', 18.9)}px`).join(' '),
        }}>
          {cells.flatMap((line, rowIndex) => line.map((cell, columnIndex) => !covered.has(cell.id) && (
            <div
              key={cell.id}
              data-cell={cell.id}
              className={`frx-text${selection.includes(cell.id) ? ' is-cell-selected' : ''}${isConditional(cell) ? ' is-conditional' : ''}`}
              style={{
                ...boxStyle(cell), ...textStyle(cell),
                gridArea: `${rowIndex + 1} / ${columnIndex + 1} / span ${num(cell, 'RowSpan', 1)} / span ${num(cell, 'ColSpan', 1)}`,
              }}
            >
              <span>{cell.attrs.Text}</span>
              {editing === cell.id && (
                <InlineText item={cell} onClose={() => onEdit(undefined)} onText={onText}
                  onTab={(back) => onEdit(visible[visible.findIndex(({ id }) => id === cell.id) + (back ? -1 : 1)]?.id)} />
              )}
            </div>
          )))}
        </div>
      );
    }
    default:
      return <div className="frx-fill frx-placeholder">{item.tag.replace(/Object$/, '')}</div>;
  }
}

export const toMm = (value: number) => Number(fmt(value / MM));
