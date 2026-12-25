import { useMemo, useState, type FormEvent } from 'react';
import { Check, Copy, FileDown, Plus, Trash2 } from 'lucide-react';
import { PRODUCER_CATEGORIES, type ProducerCategory, type ProductionItem } from '../../types';
import type { SceneRow } from '../../lib/screenplay';
import { itemSceneLabels, sceneNumberLookup, sortProductionItems } from '../../lib/producer';
import { uid } from '../../lib/id';
import { CATEGORY_ICONS } from './categoryIcons';

interface ProducerSheetPanelProps {
  items: ProductionItem[];
  sceneRows: SceneRow[];
  onChangeItems: (items: ProductionItem[]) => void;
  onOpenScene: (sceneId: string) => void;
  onCopy: () => void;
  onExport: () => void;
}

export function ProducerSheetPanel({
  items,
  sceneRows,
  onChangeItems,
  onOpenScene,
  onCopy,
  onExport,
}: ProducerSheetPanelProps) {
  const [filter, setFilter] = useState<'all' | ProducerCategory>('all');
  const [addCategory, setAddCategory] = useState<ProducerCategory>('props');
  const [addName, setAddName] = useState('');
  const [justAddedId, setJustAddedId] = useState<string | null>(null);

  const lookup = useMemo(() => sceneNumberLookup(sceneRows), [sceneRows]);
  const scenesById = useMemo(() => new Map(sceneRows.map((scene) => [scene.id, scene])), [sceneRows]);
  const categoriesWithItems = useMemo(
    () => PRODUCER_CATEGORIES.filter((category) => items.some((item) => item.category === category.id)),
    [items],
  );
  const activeFilter = filter === 'all' || categoriesWithItems.some((category) => category.id === filter) ? filter : 'all';
  const visibleCategories = PRODUCER_CATEGORIES.filter(
    (category) => (activeFilter === 'all' || category.id === activeFilter) && items.some((item) => item.category === category.id),
  );

  const patchItem = (id: string, patch: Partial<ProductionItem>) => {
    onChangeItems(items.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  };

  const removeItem = (id: string) => {
    onChangeItems(items.filter((item) => item.id !== id));
  };

  const handleAdd = (event: FormEvent) => {
    event.preventDefault();
    const name = addName.replace(/\s+/g, ' ').trim();
    if (!name) return;
    const item: ProductionItem = {
      id: uid('item'),
      category: addCategory,
      name,
      notes: '',
      sceneIds: [],
      done: false,
    };
    onChangeItems([...items, item]);
    setAddName('');
    setJustAddedId(item.id);
    setFilter(addCategory);
  };

  return (
    <div className="produce-sheet">
      <div className="produce-subbar">
        <div className="produce-filters" role="group" aria-label="Filter producer sheet by category">
          <button
            type="button"
            className={`produce-filter ${activeFilter === 'all' ? 'is-active' : ''}`}
            onClick={() => setFilter('all')}
            aria-pressed={activeFilter === 'all'}
          >
            All <span>{items.length}</span>
          </button>
          {categoriesWithItems.map((category) => {
            const Icon = CATEGORY_ICONS[category.id];
            const count = items.filter((item) => item.category === category.id).length;
            return (
              <button
                key={category.id}
                type="button"
                className={`produce-filter ${activeFilter === category.id ? 'is-active' : ''}`}
                onClick={() => setFilter(category.id)}
                aria-pressed={activeFilter === category.id}
              >
                <Icon size={13} /> {category.short} <span>{count}</span>
              </button>
            );
          })}
        </div>
        <div className="produce-subbar-actions">
          <button type="button" className="btn btn-quiet btn-sm" onClick={onCopy}>
            <Copy size={15} /> Copy sheet
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onExport}>
            <FileDown size={15} /> Export .md
          </button>
        </div>
      </div>

      <form className="produce-add-bar" onSubmit={handleAdd}>
        <label className="sr-only" htmlFor="produce-add-category">
          Category for the new item
        </label>
        <select
          id="produce-add-category"
          className="text-input produce-add-category"
          value={addCategory}
          onChange={(e) => setAddCategory(e.target.value as ProducerCategory)}
        >
          {PRODUCER_CATEGORIES.map((category) => (
            <option key={category.id} value={category.id}>
              {category.label}
            </option>
          ))}
        </select>
        <label className="sr-only" htmlFor="produce-add-name">
          New item name
        </label>
        <input
          id="produce-add-name"
          className="text-input produce-add-name"
          value={addName}
          onChange={(e) => setAddName(e.target.value)}
          placeholder="Add a prop, costume, location, note…"
          autoComplete="off"
        />
        <button type="submit" className="btn btn-secondary btn-sm produce-add-btn" disabled={!addName.trim()}>
          <Plus size={15} /> Add item
        </button>
      </form>

      <div className={`produce-groups ${activeFilter === 'all' ? '' : 'is-filtered'}`}>
        {visibleCategories.map((category) => {
          const Icon = CATEGORY_ICONS[category.id];
          const list = sortProductionItems(items.filter((item) => item.category === category.id));
          return (
            <section key={category.id} className="produce-group" aria-label={category.label}>
              <header className="produce-group-head">
                <span className="produce-group-icon" aria-hidden="true">
                  <Icon size={16} />
                </span>
                <h3>{category.label}</h3>
                <span className="count-pill">{list.length}</span>
              </header>
              <ul className="produce-items">
                {list.map((item) => {
                  const labels = itemSceneLabels(item, lookup);
                  const chips = labels
                    .map((label) => {
                      const id = item.sceneIds.find((sceneId) => lookup.get(sceneId) === Number(label));
                      const scene = id ? scenesById.get(id) : undefined;
                      return scene ? { id: scene.id, label, heading: scene.heading } : null;
                    })
                    .filter((entry): entry is { id: string; label: string; heading: string } => Boolean(entry));
                  return (
                    <li key={item.id} className={`produce-item ${item.done ? 'is-done' : ''}`}>
                      <button
                        type="button"
                        className={`produce-check ${item.done ? 'is-done' : ''}`}
                        onClick={() => patchItem(item.id, { done: !item.done })}
                        aria-pressed={item.done}
                        aria-label={item.done ? `Mark ${item.name} as not ready` : `Mark ${item.name} as ready`}
                        title={item.done ? 'Ready — click to reopen' : 'Mark ready'}
                      >
                        {item.done && <Check size={12} strokeWidth={3} />}
                      </button>
                      <div className="produce-item-body">
                        <input
                          className="produce-item-name"
                          value={item.name}
                          onChange={(e) => patchItem(item.id, { name: e.target.value })}
                          placeholder="Name"
                          aria-label={`${category.label} item name`}
                          autoFocus={justAddedId === item.id}
                          onFocus={(e) => {
                            if (justAddedId === item.id) {
                              setJustAddedId(null);
                              e.currentTarget.select();
                            }
                          }}
                        />
                        <input
                          className="produce-item-notes"
                          value={item.notes}
                          onChange={(e) => patchItem(item.id, { notes: e.target.value })}
                          placeholder="Notes — quantity, scene use, special needs…"
                          aria-label={`${category.label} notes for ${item.name}`}
                        />
                        {chips.length > 0 && (
                          <div className="produce-item-scenes">
                            {chips.map((chip) => (
                              <button
                                key={`${item.id}-${chip.id}`}
                                type="button"
                                className="produce-scene-chip"
                                onClick={() => onOpenScene(chip.id)}
                                title={`Open ${chip.heading}`}
                              >
                                Sc {chip.label}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        className="icon-btn produce-item-delete"
                        onClick={() => removeItem(item.id)}
                        aria-label={`Delete ${item.name || 'item'}`}
                        title="Delete item"
                      >
                        <Trash2 size={15} />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}
