import { useState } from 'react';
import { ExpressionDialog } from './Expression';
import type { Messages } from './messages';
import { highlightsOf, setAttrs, setHighlights, type FrxNode, type ReportSchema } from './model';
import { Commit } from './Properties';
import { fromHex, toHex } from './style';

/**
 * Görünme koşulu ve koşullu renkler. Birden çok nesne seçiliyken değişiklik hepsine uygulanır;
 * bir satırın tamamını renklendirmek için o satırdaki nesneler birlikte seçilir.
 */
export function Conditions({ items, root, schema, t, onChange }: {
  items: FrxNode[]; root: FrxNode; schema: ReportSchema; t: Messages; onChange: (root: FrxNode) => void;
}) {
  // Açık pencere: 'visible' görünme koşulu, sayı renk kuralının sırası.
  const [editing, setEditing] = useState<'visible' | number>();
  const visible = items[0].attrs.VisibleExpression;
  const canColor = items.every((item) => item.tag === 'TextObject' || item.tag === 'TableCell');
  const rules = canColor ? highlightsOf(items[0]) : [];
  const setVisible = (value?: string) => onChange(items.reduce((tree, item) => setAttrs(tree, item.id, { VisibleExpression: value }), root));
  const setRules = (next: Record<string, string>[]) => onChange(items.reduce((tree, item) => setHighlights(tree, item.id, next), root));
  const change = (index: number, values: Record<string, string | undefined>) => setRules(rules.map((rule, i) => (i !== index ? rule
    : Object.fromEntries(Object.entries({ ...rule, ...values }).filter((entry): entry is [string, string] => entry[1] !== undefined)))));

  const apply = (expression: string) => {
    if (editing === 'visible') setVisible(expression);
    else if (editing! < rules.length) change(editing!, { Expression: expression });
    else setRules([...rules, { Expression: expression, 'TextFill.Color': 'Red' }]);
    setEditing(undefined);
  };

  return (
    <>
      <h4>{t.conditions}</h4>
      <div className="frx-field">
        <span>{t.showWhen}</span>
        <span className="frx-row">
          <button type="button" className="frx-condition" title={visible} onClick={() => setEditing('visible')}>{visible || t.always}</button>
          {visible && <button type="button" aria-label={`${t.delete}: ${t.showWhen}`} title={t.delete} onClick={() => setVisible(undefined)}>×</button>}
        </span>
      </div>
      {rules.map((rule, index) => (
        // Kuralların kendi kimliği yoktur; sıraları kimlikleridir.
        // eslint-disable-next-line react/no-array-index-key
        <div key={index} className="frx-rule">
          <span className="frx-row">
            <button type="button" className="frx-condition" title={rule.Expression} onClick={() => setEditing(index)}>{rule.Expression}</button>
            <button type="button" aria-label={`${t.delete}: ${rule.Expression}`} title={t.delete} onClick={() => setRules(rules.filter((_, i) => i !== index))}>×</button>
          </span>
          <span className="frx-row">
            <label>
              <input type="checkbox" checked={rule.ApplyTextFill !== 'false'} onChange={(event) => change(index, { ApplyTextFill: event.target.checked ? undefined : 'false' })} />{t.color}
            </label>
            {rule.ApplyTextFill !== 'false' && <Commit type="color" label={t.color} value={toHex(rule['TextFill.Color']) ?? '#ff0000'} onCommit={(value) => change(index, { 'TextFill.Color': fromHex(value) })} />}
          </span>
          <span className="frx-row">
            <label>
              <input type="checkbox" checked={rule.ApplyFill === 'true'} onChange={(event) => change(index, event.target.checked
                ? { ApplyFill: 'true', 'Fill.Color': rule['Fill.Color'] ?? fromHex('#ffe2e2') } : { ApplyFill: undefined })} />{t.fill}
            </label>
            {rule.ApplyFill === 'true' && <Commit type="color" label={t.fill} value={toHex(rule['Fill.Color']) ?? '#ffffff'} onCommit={(value) => change(index, { 'Fill.Color': fromHex(value) })} />}
          </span>
        </div>
      ))}
      {canColor && <button type="button" onClick={() => setEditing(rules.length)}>{t.addRule}</button>}
      {rules.length > 1 && <p className="frx-muted">{t.ruleOrder}</p>}
      {editing !== undefined && (
        <ExpressionDialog title={editing === 'visible' ? t.showWhen : t.colorWhen} example={t.conditionExample} root={root} schema={schema} t={t}
          value={(editing === 'visible' ? visible : rules[editing]?.Expression) ?? ''} onApply={apply} onClose={() => setEditing(undefined)} />
      )}
    </>
  );
}
