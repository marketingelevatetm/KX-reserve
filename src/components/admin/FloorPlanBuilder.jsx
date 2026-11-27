"use client";
import React, { useState, useRef, useEffect } from 'react';
import { doc, updateDoc } from 'firebase/firestore';
import { db } from '../../firebase';
import {
  FLOORPLAN_IMAGES,
  FLOORPLAN_PRESETS,
  suggestPresetForFranchise,
  getAllTablesFromFloorPlan
} from '../../lib/floorPlanPresets';
import {
  Plus,
  Trash2,
  Save,
  Sparkles,
  Square,
  Circle,
  Diamond,
  Layers,
  Eye,
  EyeOff,
  Check,
  Copy
} from 'lucide-react';

export default function FloorPlanBuilder({ branchId, franchiseDoc }) {
  const [enabled, setEnabled] = useState(true);
  const [zones, setZones] = useState([
    { id: 'zone_main', name: 'Main Dining', backgroundImage: '', showBackground: false, elements: [] }
  ]);
  const [activeZoneId, setActiveZoneId] = useState('zone_main');
  const [selectedElId, setSelectedElId] = useState(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedToast, setSavedToast] = useState('');

  // Pointer drag state (1:1 direct manipulation per Apple Design §2)
  const canvasRef = useRef(null);
  const dragRef = useRef(null);

  useEffect(() => {
    const fp = franchiseDoc?.floorPlan;
    if (fp && Array.isArray(fp.zones) && fp.zones.length > 0) {
      setEnabled(fp.enabled !== false);
      setZones(fp.zones);
      setActiveZoneId(fp.zones[0].id);
      setSelectedElId(null);
      setDirty(false);
    } else {
      setEnabled(false);
      setZones([{ id: 'zone_main', name: 'Main Dining', backgroundImage: '', showBackground: false, elements: [] }]);
      setActiveZoneId('zone_main');
      setSelectedElId(null);
      setDirty(false);
    }
  }, [branchId, franchiseDoc?.id]);

  const activeZone = zones.find((z) => z.id === activeZoneId) || zones[0];
  const selectedEl = activeZone?.elements?.find((el) => el.id === selectedElId) || null;
  const suggestedPreset = suggestPresetForFranchise(franchiseDoc?.name || '');

  const showToast = (msg) => {
    setSavedToast(msg);
    setTimeout(() => setSavedToast(''), 3000);
  };

  const updateZone = (zoneId, updater) => {
    setZones((prev) => prev.map((z) => (z.id === zoneId ? updater(z) : z)));
    setDirty(true);
  };

  const updateSelectedElement = (patch) => {
    if (!activeZone || !selectedElId) return;
    updateZone(activeZone.id, (z) => ({
      ...z,
      elements: z.elements.map((el) => (el.id === selectedElId ? { ...el, ...patch } : el)),
    }));
  };

  const loadPreset = (presetObj) => {
    if (!presetObj) return;
    if (activeZone.elements.length > 0 && !confirm(`Replace current canvas with the "${presetObj.name}" layout?`)) return;
    const clonedZones = JSON.parse(JSON.stringify(presetObj.zones));
    setZones(clonedZones);
    setActiveZoneId(clonedZones[0].id);
    setEnabled(true);
    setSelectedElId(null);
    setDirty(true);
    showToast(`Loaded ${presetObj.name}. Click Save Floor Plan to publish.`);
  };

  const addElement = (kind, shape, defaults = {}) => {
    const existingTables = getAllTablesFromFloorPlan({ zones });
    const nextNum = existingTables.length + 1;
    const id = `${kind}_${Date.now()}_${Math.floor(Math.random() * 1000)}`;

    const newEl =
      kind === 'table'
        ? {
            id,
            kind: 'table',
            label: String(nextNum),
            shape,
            x: 42,
            y: 42,
            w: shape === 'rect' ? 14 : 9,
            h: shape === 'rect' ? 11 : 13,
            seats: shape === 'rect' ? 6 : 4,
            combinable: shape !== 'circle',
            ...defaults,
          }
        : {
            id,
            kind: 'fixture',
            label: defaults.label || 'COUNTER',
            shape,
            x: 35,
            y: 40,
            w: defaults.w || 18,
            h: defaults.h || 10,
            ...defaults,
          };

    updateZone(activeZone.id, (z) => ({
      ...z,
      elements: [...z.elements, newEl],
    }));
    setSelectedElId(id);
  };

  const duplicateSelected = () => {
    if (!selectedEl) return;
    const id = `${selectedEl.kind}_${Date.now()}`;
    const copy = {
      ...selectedEl,
      id,
      x: Math.min(90, selectedEl.x + 4),
      y: Math.min(90, selectedEl.y + 4),
      label: selectedEl.kind === 'table' ? `${selectedEl.label}-B` : selectedEl.label,
    };
    updateZone(activeZone.id, (z) => ({
      ...z,
      elements: [...z.elements, copy],
    }));
    setSelectedElId(id);
  };

  const deleteSelected = () => {
    if (!selectedElId) return;
    updateZone(activeZone.id, (z) => ({
      ...z,
      elements: z.elements.filter((el) => el.id !== selectedElId),
    }));
    setSelectedElId(null);
  };

  const handleAddZone = () => {
    const name = prompt('Enter Dining Area name (e.g. "Dining Area 2", "Patio"):');
    if (!name || !name.trim()) return;
    const id = 'zone_' + Date.now();
    setZones([...zones, { id, name: name.trim(), backgroundImage: '', showBackground: false, elements: [] }]);
    setActiveZoneId(id);
    setSelectedElId(null);
    setDirty(true);
  };

  const handleRenameZone = (zone) => {
    const name = prompt('Rename area:', zone.name);
    if (!name || !name.trim()) return;
    updateZone(zone.id, (z) => ({ ...z, name: name.trim() }));
  };

  const handleDeleteZone = (zoneId) => {
    if (zones.length <= 1) return alert('A branch needs at least one dining zone.');
    if (!confirm('Delete this dining area and all its tables?')) return;
    const next = zones.filter((z) => z.id !== zoneId);
    setZones(next);
    setActiveZoneId(next[0].id);
    setSelectedElId(null);
    setDirty(true);
  };

  // Pointer drag / resize logic (smooth 1:1 tracking)
  const onElementPointerDown = (e, el, mode = 'move') => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setSelectedElId(el.id);

    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;

    dragRef.current = {
      id: el.id,
      mode,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startX: el.x,
      startY: el.y,
      startW: el.w,
      startH: el.h,
      canvasW: rect.width,
      canvasH: rect.height,
    };
  };

  const onCanvasPointerMove = (e) => {
    const d = dragRef.current;
    if (!d) return;

    const dxPct = ((e.clientX - d.startClientX) / d.canvasW) * 100;
    const dyPct = ((e.clientY - d.startClientY) / d.canvasH) * 100;

    setZones((prev) =>
      prev.map((z) => {
        if (z.id !== activeZoneId) return z;
        return {
          ...z,
          elements: z.elements.map((el) => {
            if (el.id !== d.id) return el;
            if (d.mode === 'move') {
              const nx = Math.max(0, Math.min(100 - el.w, Math.round(d.startX + dxPct)));
              const ny = Math.max(0, Math.min(100 - el.h, Math.round(d.startY + dyPct)));
              return { ...el, x: nx, y: ny };
            } else {
              const nw = Math.max(2, Math.min(100 - el.x, Math.round(d.startW + dxPct)));
              const nh = Math.max(3, Math.min(100 - el.y, Math.round(d.startH + dyPct)));
              return { ...el, w: nw, h: nh };
            }
          }),
        };
      })
    );
    setDirty(true);
  };

  const onCanvasPointerUp = () => {
    dragRef.current = null;
  };

  const handleSaveFloorPlan = async () => {
    if (!branchId) return alert('Select a branch first.');
    setSaving(true);
    try {
      await updateDoc(doc(db, 'franchises', branchId), {
        floorPlan: {
          enabled,
          zones,
          updatedAt: new Date().toISOString(),
        },
      });
      setDirty(false);
      showToast('Floor plan saved successfully!');
    } catch (err) {
      console.error(err);
      alert('Failed saving floor plan: ' + err.message);
    } finally {
      setSaving(false);
    }
  };

  const allTables = getAllTablesFromFloorPlan({ zones });
  const totalSeats = allTables.reduce((sum, t) => sum + (Number(t.seats) || 0), 0);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
      {savedToast && (
        <div
          className="animate-fade-in"
          style={{
            background: 'rgba(52, 199, 89, 0.14)',
            border: '1px solid rgba(52, 199, 89, 0.35)',
            color: 'var(--color-success)',
            padding: '0.65rem 1rem',
            borderRadius: '10px',
            fontSize: '0.88rem',
            fontWeight: 600,
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem'
          }}
        >
          <Check size={16} /> {savedToast}
        </div>
      )}

      {/* Top Controls Strip */}
      <div
        className="glass-panel"
        style={{
          padding: '0.9rem 1.2rem',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '0.75rem'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.9rem', flexWrap: 'wrap' }}>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer', fontSize: '0.88rem', fontWeight: 600 }}>
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => {
                setEnabled(e.target.checked);
                setDirty(true);
              }}
              style={{ width: '1.1rem', height: '1.1rem', accentColor: 'var(--color-primary)' }}
            />
            <span>Enable Floor Plan in Reservations</span>
          </label>

          {suggestedPreset && (
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => loadPreset(suggestedPreset)}
              style={{ fontSize: '0.8rem', padding: '0.38rem 0.75rem', borderColor: 'rgba(255,65,6,0.4)', color: 'var(--color-primary)' }}
            >
              <Sparkles size={14} /> Load {suggestedPreset.name}
            </button>
          )}

          <select
            className="form-control"
            style={{ width: 'auto', padding: '0.35rem 0.65rem', fontSize: '0.8rem' }}
            value=""
            onChange={(e) => {
              const p = FLOORPLAN_PRESETS[e.target.value];
              if (p) loadPreset(p);
            }}
          >
            <option value="">Load Any Branch Preset...</option>
            {Object.values(FLOORPLAN_PRESETS).map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
          <span style={{ fontSize: '0.8rem', color: 'var(--color-text-muted)' }}>
            {allTables.length} Tables • {totalSeats} Seats
          </span>
          <button
            type="button"
            className="btn btn-primary"
            disabled={saving}
            onClick={handleSaveFloorPlan}
            style={{ padding: '0.48rem 1rem', fontSize: '0.85rem' }}
          >
            <Save size={15} /> {saving ? 'Saving...' : dirty ? 'Save Floor Plan *' : 'Saved'}
          </button>
        </div>
      </div>

      {/* Zone Tabs + Image Guide Strip */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
        <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap', alignItems: 'center' }}>
          {zones.map((z) => (
            <div key={z.id} style={{ display: 'inline-flex', alignItems: 'center', gap: '0.2rem' }}>
              <button
                type="button"
                className={`btn ${activeZoneId === z.id ? 'btn-primary' : 'btn-outline'}`}
                style={{ padding: '0.38rem 0.8rem', fontSize: '0.82rem' }}
                onClick={() => {
                  setActiveZoneId(z.id);
                  setSelectedElId(null);
                }}
                onDoubleClick={() => handleRenameZone(z)}
              >
                <Layers size={13} /> {z.name} ({(z.elements || []).filter((e) => e.kind === 'table').length})
              </button>
              {activeZoneId === z.id && zones.length > 1 && (
                <button
                  type="button"
                  onClick={() => handleDeleteZone(z.id)}
                  style={{ background: 'none', border: 'none', color: 'var(--color-text-muted)', cursor: 'pointer', padding: '0.2rem' }}
                  title="Delete Area"
                >
                  <Trash2 size={13} />
                </button>
              )}
            </div>
          ))}
          <button
            type="button"
            className="btn btn-outline"
            style={{ padding: '0.35rem 0.7rem', fontSize: '0.8rem' }}
            onClick={handleAddZone}
          >
            <Plus size={14} /> Add Dining Area
          </button>
        </div>

        {/* Blueprint Underlay Controls */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
          <button
            type="button"
            className={`btn ${activeZone?.showBackground ? 'btn-primary' : 'btn-outline'}`}
            style={{ padding: '0.35rem 0.7rem', fontSize: '0.78rem' }}
            onClick={() =>
              updateZone(activeZone.id, (z) => ({ ...z, showBackground: !z.showBackground }))
            }
          >
            {activeZone?.showBackground ? <Eye size={14} /> : <EyeOff size={14} />} Blueprint Image Guide
          </button>
          <select
            className="form-control"
            style={{ width: 'auto', padding: '0.32rem 0.55rem', fontSize: '0.78rem' }}
            value={activeZone?.backgroundImage || ''}
            onChange={(e) =>
              updateZone(activeZone.id, (z) => ({
                ...z,
                backgroundImage: e.target.value,
                showBackground: Boolean(e.target.value),
              }))
            }
          >
            <option value="">No Image Underlay</option>
            {FLOORPLAN_IMAGES.map((img) => (
              <option key={img.id} value={img.src}>
                {img.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Main Editor Flex (Responsive Desktop Side-by-Side, Mobile Stack) */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '1rem', alignItems: 'start' }}>
        {/* Left/Center Canvas Container */}
        <div style={{ flex: '2 1 520px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
          {/* Quick Shape Adder Bar */}
          <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap', padding: '0.55rem 0.75rem', background: 'var(--color-surface)', borderRadius: '10px', border: '1px solid var(--color-border)' }}>
            <span style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--color-text-muted)', alignSelf: 'center', marginRight: '0.25rem' }}>ADD TABLE:</span>
            <button type="button" className="btn btn-outline" style={{ fontSize: '0.76rem', padding: '0.28rem 0.6rem' }} onClick={() => addElement('table', 'square')}>
              <Square size={13} /> Square (4)
            </button>
            <button type="button" className="btn btn-outline" style={{ fontSize: '0.76rem', padding: '0.28rem 0.6rem' }} onClick={() => addElement('table', 'rect')}>
              ▭ Rect (6-8)
            </button>
            <button type="button" className="btn btn-outline" style={{ fontSize: '0.76rem', padding: '0.28rem 0.6rem' }} onClick={() => addElement('table', 'circle')}>
              <Circle size={13} /> Round (4)
            </button>
            <button type="button" className="btn btn-outline" style={{ fontSize: '0.76rem', padding: '0.28rem 0.6rem' }} onClick={() => addElement('table', 'diamond')}>
              <Diamond size={13} /> Diamond (4)
            </button>

            <span style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--color-text-muted)', alignSelf: 'center', margin: '0 0.25rem 0 0.6rem' }}>FIXTURES:</span>
            <button type="button" className="btn btn-outline" style={{ fontSize: '0.74rem', padding: '0.25rem 0.5rem' }} onClick={() => addElement('fixture', 'zone', { label: 'HOST', w: 9, h: 10 })}>+ Host</button>
            <button type="button" className="btn btn-outline" style={{ fontSize: '0.74rem', padding: '0.25rem 0.5rem' }} onClick={() => addElement('fixture', 'counter', { label: 'BAR', w: 12, h: 25 })}>+ Bar</button>
            <button type="button" className="btn btn-outline" style={{ fontSize: '0.74rem', padding: '0.25rem 0.5rem' }} onClick={() => addElement('fixture', 'counter', { label: 'COUNTER', w: 28, h: 9 })}>+ Counter</button>
            <button type="button" className="btn btn-outline" style={{ fontSize: '0.74rem', padding: '0.25rem 0.5rem' }} onClick={() => addElement('fixture', 'zone', { label: 'WASHROOM', w: 16, h: 14 })}>+ Washroom</button>
            <button type="button" className="btn btn-outline" style={{ fontSize: '0.74rem', padding: '0.25rem 0.5rem' }} onClick={() => addElement('fixture', 'wall', { label: '', w: 24, h: 3 })}>+ Wall</button>
          </div>

          {/* 16:10 Interactive Floor Canvas */}
          <div
            ref={canvasRef}
            onPointerMove={onCanvasPointerMove}
            onPointerUp={onCanvasPointerUp}
            onClick={() => setSelectedElId(null)}
            style={{
              position: 'relative',
              width: '100%',
              aspectRatio: '16 / 10',
              backgroundColor: 'var(--color-surface)',
              backgroundImage:
                'radial-gradient(circle, rgba(150,150,160,0.18) 1px, transparent 1px)',
              backgroundSize: '20px 20px',
              border: '1px solid var(--color-border)',
              borderRadius: '16px',
              overflow: 'hidden',
              userSelect: 'none',
              touchAction: 'none',
              boxShadow: 'inset 0 2px 12px rgba(0,0,0,0.12)'
            }}
          >
            {activeZone?.showBackground && activeZone?.backgroundImage && (
              <img
                src={activeZone.backgroundImage}
                alt="Floorplan guide"
                draggable={false}
                style={{
                  position: 'absolute',
                  inset: 0,
                  width: '100%',
                  height: '100%',
                  objectFit: 'fill',
                  opacity: 0.32,
                  pointerEvents: 'none',
                  filter: 'contrast(1.08)'
                }}
              />
            )}

            {(activeZone?.elements || []).map((el) => {
              const isSelected = el.id === selectedElId;
              const isTable = el.kind === 'table';
              const isCircle = el.shape === 'circle';
              const isDiamond = el.shape === 'diamond';
              const isWall = el.shape === 'wall';

              return (
                <div
                  key={el.id}
                  onPointerDown={(e) => onElementPointerDown(e, el, 'move')}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedElId(el.id);
                  }}
                  style={{
                    position: 'absolute',
                    left: `${el.x}%`,
                    top: `${el.y}%`,
                    width: `${el.w}%`,
                    height: `${el.h}%`,
                    borderRadius: isCircle ? '9999px' : isWall ? '3px' : '10px',
                    transform: isDiamond ? 'rotate(45deg)' : 'none',
                    background: isWall
                      ? '#3a3a3c'
                      : isTable
                      ? isSelected
                        ? 'rgba(255, 65, 6, 0.18)'
                        : 'var(--glass-bg)'
                      : 'rgba(134, 134, 139, 0.14)',
                    border: isSelected
                      ? '2px solid var(--color-primary)'
                      : isTable
                      ? '1.5px solid rgba(255,255,255,0.28)'
                      : el.shape === 'zone'
                      ? '1.5px dashed rgba(150,150,160,0.5)'
                      : '1.5px solid rgba(150,150,160,0.45)',
                    boxShadow: isSelected ? '0 0 0 4px rgba(255,65,6,0.18)' : 'var(--shadow-sm)',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: 'grab',
                    backdropFilter: isTable ? 'blur(8px)' : 'none',
                    zIndex: isSelected ? 20 : isTable ? 10 : 5,
                    transition: 'box-shadow 120ms ease'
                  }}
                >
                  <div
                    style={{
                      transform: isDiamond ? 'rotate(-45deg)' : 'none',
                      textAlign: 'center',
                      pointerEvents: 'none',
                      lineHeight: 1.1
                    }}
                  >
                    {el.label && (
                      <div style={{ fontWeight: 700, fontSize: isTable ? '0.88rem' : '0.68rem', color: isTable ? 'var(--color-text)' : 'var(--color-text-muted)' }}>
                        {el.label}
                      </div>
                    )}
                    {isTable && (
                      <div style={{ fontSize: '0.62rem', color: 'var(--color-text-muted)', marginTop: '2px' }}>
                        {el.seats}p
                      </div>
                    )}
                  </div>

                  {/* Corner Resize Handle */}
                  {isSelected && (
                    <div
                      onPointerDown={(e) => onElementPointerDown(e, el, 'resize')}
                      title="Drag to resize"
                      style={{
                        position: 'absolute',
                        right: '-5px',
                        bottom: '-5px',
                        width: '12px',
                        height: '12px',
                        borderRadius: '50%',
                        background: 'var(--color-primary)',
                        border: '2px solid white',
                        cursor: 'nwse-resize',
                        transform: isDiamond ? 'rotate(-45deg)' : 'none'
                      }}
                    />
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Right Element Inspector */}
        <div
          style={{
            flex: '1 1 260px',
            background: 'var(--color-surface)',
            border: '1px solid var(--color-border)',
            borderRadius: '14px',
            padding: '1.1rem',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.9rem'
          }}
        >
          {selectedEl ? (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid var(--color-border)', paddingBottom: '0.6rem' }}>
                <strong style={{ fontSize: '0.95rem' }}>
                  {selectedEl.kind === 'table' ? `Table ${selectedEl.label}` : 'Room Fixture'}
                </strong>
                <div style={{ display: 'flex', gap: '0.35rem' }}>
                  <button type="button" className="btn btn-outline" style={{ padding: '0.28rem 0.45rem' }} onClick={duplicateSelected} title="Duplicate">
                    <Copy size={13} />
                  </button>
                  <button type="button" className="btn btn-outline" style={{ padding: '0.28rem 0.45rem', color: 'var(--color-error)' }} onClick={deleteSelected} title="Delete">
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>

              <div className="form-group" style={{ margin: 0 }}>
                <label className="form-label" style={{ fontSize: '0.78rem' }}>
                  {selectedEl.kind === 'table' ? 'Table Number / Label' : 'Fixture Label'}
                </label>
                <input
                  type="text"
                  className="form-control"
                  value={selectedEl.label || ''}
                  onChange={(e) => updateSelectedElement({ label: e.target.value })}
                  placeholder="e.g. 1-A, 12-6, VIP"
                />
              </div>

              {selectedEl.kind === 'table' && (
                <>
                  <div className="form-group" style={{ margin: 0 }}>
                    <label className="form-label" style={{ fontSize: '0.78rem' }}>Seating Capacity</label>
                    <input
                      type="number"
                      min="1"
                      max="24"
                      className="form-control"
                      value={selectedEl.seats || 4}
                      onChange={(e) => updateSelectedElement({ seats: Number(e.target.value) })}
                    />
                  </div>

                  <div className="form-group" style={{ margin: 0 }}>
                    <label className="form-label" style={{ fontSize: '0.78rem' }}>Shape</label>
                    <select
                      className="form-control"
                      value={selectedEl.shape || 'square'}
                      onChange={(e) => updateSelectedElement({ shape: e.target.value })}
                    >
                      <option value="square">Square</option>
                      <option value="rect">Rectangle</option>
                      <option value="circle">Round</option>
                      <option value="diamond">Diamond</option>
                    </select>
                  </div>

                  <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.82rem', cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={selectedEl.combinable !== false}
                      onChange={(e) => updateSelectedElement({ combinable: e.target.checked })}
                      style={{ accentColor: 'var(--color-primary)' }}
                    />
                    <span>Allow manual 2-table combine</span>
                  </label>
                </>
              )}

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem' }}>
                <div>
                  <label className="form-label" style={{ fontSize: '0.72rem' }}>Width (%)</label>
                  <input
                    type="number"
                    min="2"
                    max="90"
                    className="form-control"
                    style={{ padding: '0.35rem 0.5rem' }}
                    value={selectedEl.w}
                    onChange={(e) => updateSelectedElement({ w: Number(e.target.value) })}
                  />
                </div>
                <div>
                  <label className="form-label" style={{ fontSize: '0.72rem' }}>Height (%)</label>
                  <input
                    type="number"
                    min="2"
                    max="90"
                    className="form-control"
                    style={{ padding: '0.35rem 0.5rem' }}
                    value={selectedEl.h}
                    onChange={(e) => updateSelectedElement({ h: Number(e.target.value) })}
                  />
                </div>
              </div>
            </>
          ) : (
            <div style={{ color: 'var(--color-text-muted)', fontSize: '0.84rem', lineHeight: 1.55 }}>
              <div style={{ fontWeight: 700, color: 'var(--color-text)', marginBottom: '0.4rem' }}>Floor Plan Studio</div>
              <p style={{ margin: '0 0 0.6rem' }}>
                • Drag any table or fixture to move it smoothly across the room.
              </p>
              <p style={{ margin: '0 0 0.6rem' }}>
                • Click any item to edit its label (e.g. <code>1-A</code>, <code>12-6</code>), seat count, or drag its bottom-right dot to resize.
              </p>
              <p style={{ margin: 0 }}>
                • Toggle <strong>Blueprint Image Guide</strong> to trace directly over your attached floor plan images.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
