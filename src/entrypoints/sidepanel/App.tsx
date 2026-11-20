import React, { useEffect, useMemo, useState } from 'react';
import { useStore } from './store';
import { browser } from 'wxt/browser';
import { GotoMessage, GotoResponse, EditMarkerMessage } from '../../lib/messaging';

type EditableField = 'heading' | 'topic' | 'note';
const topicColors = ['#e6b42d', '#8b5cf6', '#e56b7a', '#3588bd', '#28a17d', '#e88b45', '#5871c9'];
const markerColors = [
  '#f6c7c7', '#ef9a9a', '#e57373', '#d94f70', '#c62855', '#8f1d45',
  '#ffddb8', '#ffbd80', '#f59b48', '#e9782f', '#bd5725', '#853b22',
  '#fff0ad', '#ffe16b', '#f6c945', '#dba91e', '#aa8318', '#755b16',
  '#d9edb5', '#b9dc86', '#8fbe5d', '#619640', '#397439', '#245b37',
  '#bde9dc', '#82cfb8', '#48ad98', '#21877f', '#17696a', '#124d57',
  '#c4e7f5', '#8dcbe7', '#52a6d2', '#327eb5', '#285c91', '#203e6e',
  '#d7d0f6', '#afa1e5', '#8877cc', '#6d58ad', '#563f8a', '#3c2d64',
  '#eed0eb', '#dba8d2', '#c17ab2', '#a75591', '#853f72', '#642f57',
] as const;

type HslColor = { h: number; s: number; l: number };

function hexToHsl(hex: string): HslColor {
  const value = hex.replace('#', '');
  const r = parseInt(value.slice(0, 2), 16) / 255;
  const g = parseInt(value.slice(2, 4), 16) / 255;
  const b = parseInt(value.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), delta = max - min;
  let h = 0;
  const l = (max + min) / 2;
  let s = 0;
  if (delta) {
    s = delta / (1 - Math.abs(2 * l - 1));
    if (max === r) h = 60 * (((g - b) / delta) % 6);
    else if (max === g) h = 60 * ((b - r) / delta + 2);
    else h = 60 * ((r - g) / delta + 4);
  }
  return { h: (h + 360) % 360, s: Math.round(s * 100), l: Math.round(l * 100) };
}

function hslToHex({ h, s, l }: HslColor): string {
  const saturation = s / 100, lightness = l / 100;
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const x = chroma * (1 - Math.abs((h / 60) % 2 - 1));
  const m = lightness - chroma / 2;
  const [r, g, b] = h < 60 ? [chroma, x, 0] : h < 120 ? [x, chroma, 0] : h < 180 ? [0, chroma, x] : h < 240 ? [0, x, chroma] : h < 300 ? [x, 0, chroma] : [chroma, 0, x];
  return `#${[r, g, b].map(channel => Math.round((channel + m) * 255).toString(16).padStart(2, '0')).join('')}`;
}

export default function App() {
  const { markers, topics: topicCatalog, activeChatUrl, init, removeMarker, editMarker, setTopicColor, setSubtopicColor, createTopic, createSubtopic, renameTopic, deleteTopic, renameSubtopic, deleteSubtopic } = useStore();
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [workingId, setWorkingId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedTopicId, setSelectedTopicId] = useState('all');
  const [selectedSubtopicId, setSelectedSubtopicId] = useState<string | null>(null);
  const [collapsedTopicIds, setCollapsedTopicIds] = useState<Set<string>>(() => new Set());
  const [collapsedSubtopicIds, setCollapsedSubtopicIds] = useState<Set<string>>(() => new Set());
  const [generalCollapsed, setGeneralCollapsed] = useState(false);
  const [manageMenu, setManageMenu] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ kind: 'topic' | 'subtopic'; id: string; topicId?: string } | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [colorPickerOpen, setColorPickerOpen] = useState<string | null>(null);
  const [colorPickerTarget, setColorPickerTarget] = useState<'marker' | 'topic' | 'subtopic'>('marker');
  const [pickerHsl, setPickerHsl] = useState<HslColor>({ h: 270, s: 45, l: 80 });
  const [pickerColor, setPickerColor] = useState('#d8c8ed');
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [creatingTopic, setCreatingTopic] = useState(false);
  const [creatingSubtopicFor, setCreatingSubtopicFor] = useState<string | null>(null);
  const [newTopicName, setNewTopicName] = useState('');
  const [newSubtopicName, setNewSubtopicName] = useState('');

  useEffect(() => init(), [init]);

  useEffect(() => {
    const onMarkerSaved = (message: { type?: string; id?: string }) => {
      if (message?.type === 'MARKER_SAVED' && message.id) setSelectedId(message.id);
    };
    browser.runtime.onMessage.addListener(onMarkerSaved);
    return () => browser.runtime.onMessage.removeListener(onMarkerSaved);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const openPendingMarker = async () => {
      const data = await browser.storage.local.get('pending-marker-open');
      const id = data['pending-marker-open'] as string | undefined;
      if (!cancelled && id && markers.some(marker => marker.id === id)) {
        setSelectedId(id);
        await browser.storage.local.remove('pending-marker-open');
      }
    };
    void openPendingMarker();
    return () => { cancelled = true; };
  }, [markers]);

  const topics = useMemo(() => {
    const entries = topicCatalog.map(topic => ({ id: topic.id, name: topic.name, color: topic.color, subtopics: topic.subtopics, legacy: false }));
    const names = new Set(entries.map(topic => topic.name.toLocaleLowerCase()));
    for (const marker of markers) {
      const name = marker.topic?.trim();
      if (name && !names.has(name.toLocaleLowerCase())) {
        names.add(name.toLocaleLowerCase());
        entries.push({ id: `legacy:${name}`, name, color: marker.topicColor, subtopics: [], legacy: true });
      }
    }
    return entries.sort((a, b) => a.name.localeCompare(b.name));
  }, [topicCatalog, markers]);
  useEffect(() => {
    if (selectedTopicId !== 'all' && selectedTopicId !== 'general' && !topics.some(topic => topic.id === selectedTopicId)) {
      setSelectedTopicId('all');
      setSelectedSubtopicId(null);
      setSelectedId(null);
    }
  }, [activeChatUrl, topics, selectedTopicId]);
  const activeTopicEntry = topics.find(topic => topic.id === selectedTopicId);
  const activeTopic = selectedTopicId === 'all' ? 'All markers' : selectedTopicId === 'general' ? 'Unassigned' : activeTopicEntry?.name || 'All markers';
  const unassignedMarkers = markers.filter(marker => !marker.topic?.trim());
  const visibleMarkers = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return markers.filter(marker => {
      const topic = marker.topic?.trim() || 'General';
      if (selectedTopicId === 'general' && !!marker.topic?.trim()) return false;
      if (selectedTopicId !== 'all' && selectedTopicId !== 'general' && topic !== activeTopic) return false;
      if (selectedSubtopicId && marker.subtopicId !== selectedSubtopicId && marker.subtopic !== activeTopicEntry?.subtopics.find(item => item.id === selectedSubtopicId)?.name) return false;
      if (!needle) return true;
      return [marker.heading, marker.topic, marker.subtopic, marker.note, marker.text].some(value => value?.toLocaleLowerCase().includes(needle));
    });
  }, [markers, query, selectedTopicId, activeTopic, selectedSubtopicId, activeTopicEntry]);
  const selectedMarker = markers.find(marker => marker.id === selectedId);
  const activeIndex = Math.max(0, topics.findIndex(topic => topic.name === activeTopic));
  const topicColor = topicColors[activeIndex % topicColors.length];
  const selectedTopicName = selectedMarker?.topic?.trim() || 'General';
  const selectedTopicIndex = Math.max(0, topics.findIndex(topic => topic.name === selectedTopicName));
  const selectedTopicColor = topics.find(topic => topic.name === selectedTopicName)?.color || markers.find(marker => (marker.topic?.trim() || 'General') === selectedTopicName)?.topicColor || topicColors[selectedTopicIndex % topicColors.length];
  const selectedMarkerTopic = selectedMarker
    ? topics.find(topic => topic.id === selectedMarker.topicId) || topics.find(topic => topic.name === selectedMarker.topic?.trim())
    : undefined;
  const selectedMarkerSubtopic = selectedMarkerTopic?.subtopics.find(item => item.id === selectedMarker?.subtopicId)
    || selectedMarkerTopic?.subtopics.find(item => item.name === selectedMarker?.subtopic);
  const selectedSubtopicColor = selectedMarkerSubtopic?.color || selectedMarker?.topicColor || selectedMarkerTopic?.color || selectedTopicColor;

  const saveField = async (id: string, field: EditableField) => {
    const value = drafts[`${id}:${field}`]?.trim() || '';
    if (field === 'topic') {
      const inheritedColor = markers.find(marker => marker.id !== id && (marker.topic?.trim() || 'General') === (value || 'General'))?.topicColor;
      await editMarker(id, { topic: value || undefined, topicColor: inheritedColor });
      return;
    }
    const patch = field === 'heading'
      ? { heading: value || undefined }
      : { note: value || undefined };
    await editMarker(id, patch);
  };
  const updateDraft = (id: string, field: EditableField, value: string) => setDrafts(current => ({ ...current, [`${id}:${field}`]: value }));
  const valueFor = (id: string, field: EditableField, value?: string) => drafts[`${id}:${field}`] ?? value ?? '';

  const saveDefaultTopic = async (topic?: typeof topics[number], subtopic?: { id: string; name: string }) => {
    if (!topic) {
      await browser.storage.local.remove('marker-default-topic');
      return;
    }
    const value: Record<string, string> = { topic: topic.name };
    if (!topic.legacy) value.topicId = topic.id;
    if (topic.color) value.topicColor = topic.color;
    if (subtopic) { value.subtopicId = subtopic.id; value.subtopic = subtopic.name; }
    await browser.storage.local.set({ 'marker-default-topic': value });
  };

  const chooseTopic = async (topic?: typeof topics[number], subtopic?: { id: string; name: string }) => {
    setSelectedTopicId(topic?.id || 'all');
    setSelectedSubtopicId(subtopic?.id || null);
    setSelectedId(null);
    await saveDefaultTopic(topic, subtopic);
  };

  const chooseGeneral = async () => {
    setSelectedTopicId('general');
    setSelectedSubtopicId(null);
    setSelectedId(null);
    await saveDefaultTopic();
  };

  const beginRenameTopic = (topic: typeof topics[number]) => {
    setRenaming({ kind: 'topic', id: topic.id });
    setRenameValue(topic.name);
    setManageMenu(null);
  };

  const beginRenameSubtopic = (topicId: string, subtopic: { id: string; name: string }) => {
    setRenaming({ kind: 'subtopic', id: subtopic.id, topicId });
    setRenameValue(subtopic.name);
    setManageMenu(null);
  };

  const saveRename = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!renaming) return;
    const succeeded = renaming.kind === 'topic'
      ? await renameTopic(renaming.id, renameValue)
      : await renameSubtopic(renaming.topicId!, renaming.id, renameValue);
    if (!succeeded) {
      setErrorMsg('That name is empty or already in use.');
      return;
    }
    setErrorMsg(null);
    setRenaming(null);
    setRenameValue('');
  };

  const confirmDeleteTopic = async (topic: typeof topics[number]) => {
    const confirmed = window.confirm(`Delete “${topic.name}”? Its passages will stay saved under Unassigned.`);
    setManageMenu(null);
    if (!confirmed) return;
    await deleteTopic(topic.id);
    if (selectedTopicId === topic.id) await chooseGeneral();
  };

  const confirmDeleteSubtopic = async (topic: typeof topics[number], subtopic: { id: string; name: string }) => {
    const confirmed = window.confirm(`Delete “${subtopic.name}”? Its passages will stay saved directly under ${topic.name}.`);
    setManageMenu(null);
    if (!confirmed) return;
    await deleteSubtopic(topic.id, subtopic.id);
    if (selectedTopicId === topic.id && selectedSubtopicId === subtopic.id) setSelectedSubtopicId(null);
  };

  const saveNewTopic = async () => {
    const created = await createTopic(newTopicName, activeChatUrl);
    if (!created) return;
    const entry = topics.find(topic => topic.id === created.id) || { id: created.id, name: created.name, color: created.color, subtopics: created.subtopics, legacy: false };
    setNewTopicName('');
    setCreatingTopic(false);
    await chooseTopic(entry);
  };

  const saveNewSubtopic = async (topic: typeof topics[number]) => {
    const created = await createSubtopic(topic.id, newSubtopicName);
    if (!created) return;
    setNewSubtopicName('');
    setCreatingSubtopicFor(null);
    const updatedTopic = { ...topic, subtopics: created.topic.subtopics, legacy: false };
    await chooseTopic(updatedTopic, created.subtopic);
  };

  const assignMarkerTopic = async (markerId: string, topicId: string) => {
    const topic = topics.find(item => item.id === topicId);
    if (!topic) {
      await editMarker(markerId, { topic: undefined, topicId: undefined, subtopic: undefined, subtopicId: undefined, topicColor: undefined });
      await saveDefaultTopic();
      return;
    }
    const topicColorForMarker = topic.color || markers.find(marker => (marker.topic?.trim() || 'General') === topic.name)?.topicColor;
    await editMarker(markerId, { topic: topic.name, topicId: topic.legacy ? undefined : topic.id, subtopic: undefined, subtopicId: undefined, topicColor: topicColorForMarker });
    await saveDefaultTopic(topic);
  };

  const assignMarkerSubtopic = async (markerId: string, subtopicId: string) => {
    const marker = markers.find(item => item.id === markerId);
    const markerTopic = marker ? topics.find(item => item.id === marker.topicId) || topics.find(item => item.name === marker.topic?.trim()) : undefined;
    const subtopic = markerTopic?.subtopics.find(item => item.id === subtopicId);
    await editMarker(markerId, { subtopic: subtopic?.name, subtopicId: subtopic?.id, topicColor: subtopic?.color || markerTopic?.color });
    await saveDefaultTopic(markerTopic, subtopic);
  };

  const openColorPicker = (target: 'marker' | 'topic' | 'subtopic') => {
    if (!selectedMarker) return;
    if (colorPickerOpen === selectedMarker.id && colorPickerTarget === target) {
      setColorPickerOpen(null);
      return;
    }
    const color = target === 'topic' ? selectedMarkerTopic?.color || selectedTopicColor : target === 'subtopic' ? selectedSubtopicColor : selectedMarker.color || '#d8c8ed';
    setPickerColor(color);
    setPickerHsl(hexToHsl(color));
    setColorPickerTarget(target);
    setColorPickerOpen(selectedMarker.id);
  };

  const applyColor = async (color: string) => {
    if (!selectedMarker) return;
    if (colorPickerTarget === 'marker') {
      await editMarker(selectedMarker.id, { color });
    } else if (colorPickerTarget === 'topic') {
      if (selectedMarkerTopic) await setTopicColor(selectedMarkerTopic.id, color);
    } else if (selectedMarkerTopic && selectedMarker.subtopicId) {
      await setSubtopicColor(selectedMarkerTopic.id, selectedMarker.subtopicId, color);
    }
    setColorPickerOpen(null);
  };

  const markerAction = async (id: string, mode: 'goto' | 'edit') => {
    setErrorMsg(null);
    setWorkingId(id);
    try {
      const tabs = await browser.tabs.query({ active: true, currentWindow: true });
      if (!tabs[0]?.id) throw new Error('No active tab');
      const message: GotoMessage | EditMarkerMessage = mode === 'edit' ? { type: 'EDIT_MARKER', id } : { type: 'GOTO_MARKER', id };
      const response = await browser.tabs.sendMessage(tabs[0].id, message) as GotoResponse;
      if (!response?.ok) setErrorMsg('Couldn’t locate that passage. Try reopening the chat, then try again.');
      else if (mode === 'edit') setEditingId(id);
    } catch {
      setErrorMsg('Reload the ChatGPT tab once, then try again.');
    } finally { setWorkingId(null); }
  };

  const cancelPassageEdit = async () => {
    setEditingId(null);
    try { await browser.runtime.sendMessage({ type: 'CANCEL_MARKER_EDIT' }); } catch { /* tab may have closed */ }
  };

  const topicButton = (topic: typeof topics[number], index: number) => {
    const color = topic.color || markers.find(marker => (marker.topic?.trim() || 'General') === topic.name)?.topicColor || topicColors[index % topicColors.length];
    const topicMarkers = markers.filter(marker => (marker.topic?.trim() || 'General') === topic.name);
    const count = topicMarkers.length;
    const selected = selectedTopicId === topic.id && !selectedSubtopicId;
    const expanded = !collapsedTopicIds.has(topic.id);
    const directMarkers = topicMarkers.filter(marker => !marker.subtopicId && !marker.subtopic);
    const markerLabel = (marker: typeof markers[number]) => marker.heading?.trim() || marker.text.replace(/\s+/g, ' ').slice(0, 28) || 'Untitled passage';
    const markerRow = (marker: typeof markers[number], depth = 1) => <button key={marker.id} title={markerLabel(marker)} onClick={() => { setSelectedTopicId(topic.id); setSelectedSubtopicId(null); setSelectedId(marker.id); }} className={`flex w-full min-w-0 items-center gap-1.5 py-1.5 pr-1 text-left text-[11px] ${selectedId === marker.id ? 'rounded bg-[#f0ebfa] font-semibold text-[#49365d]' : 'text-[#4f4955] hover:bg-[#f1eef4]'}`} style={{ paddingLeft: depth === 1 ? 22 : 30 }}>
      <svg className="h-3 w-3 shrink-0" viewBox="0 0 16 16" aria-hidden="true" style={{ color: marker.color && marker.color !== '#d8c8ed' ? marker.color : marker.topicColor || topic.color || marker.color || color }}><path fill="currentColor" d="M4 2.25A1.25 1.25 0 0 1 5.25 1h5.5A1.25 1.25 0 0 1 12 2.25V15l-4-2.5L4 15V2.25Z" /></svg><span className="min-w-0 flex-1 truncate">{markerLabel(marker)}</span>
    </button>;
    return <div key={topic.id} className="relative">
      <div className="flex items-center pr-1">
        <button onClick={() => setCollapsedTopicIds(current => { const next = new Set(current); if (next.has(topic.id)) next.delete(topic.id); else next.add(topic.id); return next; })} aria-label={`${expanded ? 'Collapse' : 'Expand'} ${topic.name}`} className="grid h-8 w-6 shrink-0 place-items-center text-[11px] text-[#68616f] hover:text-[#49365d]">{expanded ? '▾' : '▸'}</button>
        <button onClick={() => void chooseTopic(topic)} className={`group relative flex min-w-0 flex-1 items-center gap-2 pl-3 pr-1 py-2 text-left text-[13px] transition ${selected ? 'bg-[#f0ebfa] text-[#34264b]' : 'text-[#35313b] hover:bg-[#f5f3f8]'}`}>
          <span className="absolute bottom-1.5 left-0 top-1.5 w-[4px] rounded-r" style={{ background: color }} />
          <span className="min-w-0 flex-1 truncate">{topic.name}</span>
          <span className={`text-[11px] ${selected ? 'text-[#635875]' : 'text-[#6f6976]'}`}>{count}</span>
        </button>
        {!topic.legacy && <button onClick={() => { setCreatingSubtopicFor(topic.id); setNewSubtopicName(''); setSelectedTopicId(topic.id); setSelectedSubtopicId(null); }} aria-label={`Add subtopic to ${topic.name}`} title="Add subtopic" className="grid h-8 w-7 shrink-0 place-items-center rounded text-[17px] text-[#6e5c80] hover:bg-[#eee8f4] hover:text-[#49345e]">+</button>}
        {!topic.legacy && <button onClick={() => setManageMenu(current => current === topic.id ? null : topic.id)} aria-label={`Manage ${topic.name}`} title={`Manage ${topic.name}`} className="grid h-8 w-6 shrink-0 place-items-center rounded text-[17px] text-[#68616f] hover:bg-[#eee8f4]">⋯</button>}
      </div>
      {manageMenu === topic.id && <div className="absolute right-1 top-8 z-20 w-28 rounded-md border border-[#ded8e4] bg-white p-1 shadow-lg">
        <button onClick={() => beginRenameTopic(topic)} className="w-full rounded px-2 py-1.5 text-left text-[11px] text-[#39343f] hover:bg-[#f3eff7]">Rename topic</button>
        <button onClick={() => void confirmDeleteTopic(topic)} className="w-full rounded px-2 py-1.5 text-left text-[11px] text-[#923e36] hover:bg-[#fff1ef]">Delete topic</button>
      </div>}
      {renaming?.kind === 'topic' && renaming.id === topic.id && <form onSubmit={saveRename} className="space-y-1.5 px-2 py-2">
        <input autoFocus value={renameValue} onChange={event => setRenameValue(event.target.value)} aria-label="Rename topic" className="w-full rounded border border-[#d2cbd9] px-2 py-1.5 text-[11px] text-[#302b35] outline-none focus:border-[#765f91]" />
        <div className="flex gap-1"><button type="submit" className="flex-1 rounded bg-[#6c4c8d] py-1 text-[10px] font-semibold text-white">Save</button><button type="button" onClick={() => setRenaming(null)} className="px-1.5 text-[10px] text-[#625b68]">Cancel</button></div>
      </form>}
      {expanded && <div className="ml-4 border-l border-[#e7e1ec] pl-1">
        {directMarkers.map(marker => markerRow(marker))}
        {topic.subtopics.map(subtopic => {
          const subCount = markers.filter(marker => marker.subtopicId === subtopic.id || (!marker.subtopicId && marker.subtopic === subtopic.name && marker.topic === topic.name)).length;
          const isSelected = selectedSubtopicId === subtopic.id;
          const subtopicKey = `${topic.id}:${subtopic.id}`;
          const subtopicExpanded = !collapsedSubtopicIds.has(subtopicKey);
          const subtopicMarkers = topicMarkers.filter(marker => marker.subtopicId === subtopic.id || (!marker.subtopicId && marker.subtopic === subtopic.name));
          const subtopicMenuKey = `subtopic:${topic.id}:${subtopic.id}`;
          return <div key={subtopic.id} className="relative">
            <div className="flex items-center">
              <button onClick={() => setCollapsedSubtopicIds(current => { const next = new Set(current); if (next.has(subtopicKey)) next.delete(subtopicKey); else next.add(subtopicKey); return next; })} aria-label={`${subtopicExpanded ? 'Collapse' : 'Expand'} ${subtopic.name}`} className="grid h-8 w-6 shrink-0 place-items-center text-[10px] text-[#797180]">{subtopicExpanded ? '▾' : '▸'}</button>
              <button onClick={() => void chooseTopic(topic, subtopic)} title={subtopic.name} className={`flex min-w-0 flex-1 items-center gap-1.5 px-1 py-2 text-left text-[11px] ${isSelected ? 'rounded bg-[#f0ebfa] font-semibold text-[#49365d]' : 'text-[#4f4955] hover:text-[#302b35]'}`}>
                <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: subtopic.color || topic.color || color }} /><span className="min-w-0 flex-1 truncate">{subtopic.name}</span><span className="text-[10px] text-[#6f6976]">{subCount}</span>
              </button>
              <button onClick={() => setManageMenu(current => current === subtopicMenuKey ? null : subtopicMenuKey)} aria-label={`Manage ${subtopic.name}`} title={`Manage ${subtopic.name}`} className="grid h-8 w-6 shrink-0 place-items-center rounded text-[16px] text-[#68616f] hover:bg-[#eee8f4]">⋯</button>
            </div>
            {manageMenu === subtopicMenuKey && <div className="absolute right-0 top-7 z-20 w-32 rounded-md border border-[#ded8e4] bg-white p-1 shadow-lg">
              <button onClick={() => beginRenameSubtopic(topic.id, subtopic)} className="w-full rounded px-2 py-1.5 text-left text-[11px] text-[#39343f] hover:bg-[#f3eff7]">Rename subtopic</button>
              <button onClick={() => void confirmDeleteSubtopic(topic, subtopic)} className="w-full rounded px-2 py-1.5 text-left text-[11px] text-[#923e36] hover:bg-[#fff1ef]">Delete subtopic</button>
            </div>}
            {renaming?.kind === 'subtopic' && renaming.id === subtopic.id && <form onSubmit={saveRename} className="space-y-1.5 px-2 py-2">
              <input autoFocus value={renameValue} onChange={event => setRenameValue(event.target.value)} aria-label="Rename subtopic" className="w-full rounded border border-[#d2cbd9] px-2 py-1.5 text-[11px] text-[#302b35] outline-none focus:border-[#765f91]" />
              <div className="flex gap-1"><button type="submit" className="flex-1 rounded bg-[#6c4c8d] py-1 text-[10px] font-semibold text-white">Save</button><button type="button" onClick={() => setRenaming(null)} className="px-1.5 text-[10px] text-[#625b68]">Cancel</button></div>
            </form>}
            {subtopicExpanded && subtopicMarkers.map(marker => markerRow(marker, 2))}
          </div>;
        })}
        {creatingSubtopicFor === topic.id && <form onSubmit={event => { event.preventDefault(); void saveNewSubtopic(topic); }} className="space-y-1.5 px-2 py-2">
          <input autoFocus value={newSubtopicName} onChange={event => setNewSubtopicName(event.target.value)} placeholder="Subtopic name" aria-label="New subtopic name" className="w-full rounded border border-[#d2cbd9] px-2 py-1.5 text-[11px] text-[#302b35] outline-none placeholder:text-[#716b77] focus:border-[#765f91]" />
          <div className="flex gap-1"><button type="submit" className="flex-1 rounded bg-[#6c4c8d] py-1.5 text-[10px] font-semibold text-white">Create</button><button type="button" onClick={() => setCreatingSubtopicFor(null)} className="px-1.5 text-[10px] text-[#625b68]">Cancel</button></div>
        </form>}
      </div>}
    </div>;
  };

  return (
    <main className="flex h-screen min-h-[320px] flex-col overflow-hidden bg-[#fbfafc] text-[#29272f]">
      <header className="z-10 shrink-0 border-b border-[#e6e3e9] bg-white">
        <div className="flex h-[48px] items-center gap-2 px-3">
          <button onClick={() => setSelectedId(null)} aria-label="Back to marker list" className="grid h-7 w-7 place-items-center rounded-md text-[#706b78] hover:bg-[#f2eff5]">‹</button>
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-[13px] font-semibold tracking-tight">Chat Markers</h1>
          </div>
          <span className="text-[10px] text-[#88838f]">{markers.length}</span>
          <button onClick={() => { setSearchOpen(open => !open); if (searchOpen) setQuery(''); }} aria-label="Search markers" className="grid h-7 w-7 place-items-center rounded-md text-[#6e5a8a] hover:bg-[#f2eff5]">
            <svg width="15" height="15" viewBox="0 0 20 20" fill="none" aria-hidden="true"><circle cx="8.8" cy="8.8" r="5.8" stroke="currentColor" strokeWidth="1.7"/><path d="m13.2 13.2 4 4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"/></svg>
          </button>
        </div>
        {searchOpen && <div className="border-t border-[#f0edf2] px-3 py-2">
          <input autoFocus value={query} onChange={event => setQuery(event.target.value)} placeholder="Search titles, passages, notes…" aria-label="Search markers"
            className="w-full rounded-md border border-[#ddd7e4] bg-[#fcfbfd] px-2.5 py-2 text-xs outline-none placeholder:text-[#aaa5af] focus:border-[#8c70aa]" />
        </div>}
        {editingId && <div className="flex items-center justify-between gap-2 border-t border-[#e6e3e9] bg-[#f3eff8] px-3 py-2 text-[11px] text-[#4c3c62]">
          <span>Select replacement text in ChatGPT, then click <b>Replace passage</b>.</span>
          <button onClick={cancelPassageEdit} className="shrink-0 font-semibold text-[#745b91] hover:text-[#38264e]">Cancel</button>
        </div>}
        {errorMsg && <div role="alert" className="border-t border-[#f0d6d2] bg-[#fff2f0] px-3 py-2 text-[11px] text-[#923e36]">{errorMsg}</div>}
      </header>

      {!activeChatUrl ? (
        <div className="grid flex-1 place-items-center p-5 text-center">
          <div><div className="mb-2 text-2xl">💬</div><p className="text-sm font-medium">Open a ChatGPT conversation</p><p className="mt-1 text-xs text-[#8d8993]">Markers are available on chatgpt.com.</p></div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1">
          <aside className="w-[39%] min-w-[132px] max-w-[190px] shrink-0 overflow-y-auto border-r border-[#e3e0e6] bg-[#f8f7f9] pb-4">
            <div className="flex items-center justify-between px-3 pb-2 pt-3">
              <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#6d6673]">Topics</span>
              <button onClick={() => { setCreatingTopic(value => !value); setNewTopicName(''); }} aria-label="Create topic" title="Create topic" className="grid h-7 w-7 place-items-center rounded-md bg-[#eee8f4] text-[18px] leading-none text-[#57416e] hover:bg-[#e2d6ee]">+</button>
            </div>
            {creatingTopic && <form onSubmit={event => { event.preventDefault(); void saveNewTopic(); }} className="space-y-1.5 px-2 pb-2">
              <input autoFocus value={newTopicName} onChange={event => setNewTopicName(event.target.value)} placeholder="Topic name" aria-label="New topic name" className="w-full rounded border border-[#d2cbd9] px-2 py-1.5 text-[11px] text-[#302b35] outline-none placeholder:text-[#716b77] focus:border-[#765f91]" />
              <div className="flex gap-1"><button type="submit" className="flex-1 rounded bg-[#6c4c8d] py-1.5 text-[10px] font-semibold text-white">Create topic</button><button type="button" onClick={() => setCreatingTopic(false)} className="px-1.5 text-[10px] text-[#625b68]">Cancel</button></div>
            </form>}
            <button onClick={() => void chooseTopic()} className={`group relative flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-[13px] transition ${selectedTopicId === 'all' ? 'bg-[#f0ebfa] text-[#34264b]' : 'text-[#35313b] hover:bg-[#f5f3f8]'}`}>
              <span className="absolute bottom-1.5 left-0 top-1.5 w-[4px] rounded-r bg-[#8b5cf6]" />
              <span className="min-w-0 flex-1 truncate">All markers</span><span className="text-[11px] text-[#6f6976]">{markers.length}</span>
            </button>
            {unassignedMarkers.length > 0 && <div>
              <div className={`flex items-center pr-1 ${selectedTopicId === 'general' ? 'bg-[#f0ebfa]' : ''}`}>
                <button onClick={() => setGeneralCollapsed(value => !value)} aria-label={`${generalCollapsed ? 'Expand' : 'Collapse'} unassigned passages`} className="grid h-8 w-6 shrink-0 place-items-center text-[11px] text-[#68616f]">{generalCollapsed ? '▸' : '▾'}</button>
                <button onClick={() => void chooseGeneral()} className={`flex min-w-0 flex-1 items-center gap-2 pl-3 pr-1 py-2 text-left text-[13px] ${selectedTopicId === 'general' ? 'font-medium text-[#34264b]' : 'text-[#35313b] hover:bg-[#f5f3f8]'}`}>
                  <span className="min-w-0 flex-1 truncate">Unassigned</span><span className="text-[11px] text-[#6f6976]">{unassignedMarkers.length}</span>
                </button>
              </div>
              {!generalCollapsed && <div className="ml-4 border-l border-[#e7e1ec] pl-1">
                {unassignedMarkers.map(marker => <button key={marker.id} title={marker.heading?.trim() || marker.text} onClick={() => { setSelectedTopicId('general'); setSelectedSubtopicId(null); setSelectedId(marker.id); }} className={`flex w-full min-w-0 items-center gap-1.5 py-1.5 pr-1 pl-[22px] text-left text-[11px] ${selectedId === marker.id ? 'rounded bg-[#f0ebfa] font-semibold text-[#49365d]' : 'text-[#4f4955] hover:bg-[#f1eef4]'}`}>
                  <svg className="h-3 w-3 shrink-0" viewBox="0 0 16 16" aria-hidden="true" style={{ color: marker.color && marker.color !== '#d8c8ed' ? marker.color : marker.topicColor || marker.color || '#8b5cf6' }}><path fill="currentColor" d="M4 2.25A1.25 1.25 0 0 1 5.25 1h5.5A1.25 1.25 0 0 1 12 2.25V15l-4-2.5L4 15V2.25Z" /></svg><span className="min-w-0 flex-1 truncate">{marker.heading?.trim() || marker.text.replace(/\s+/g, ' ').slice(0, 28) || 'Untitled passage'}</span>
                </button>)}
              </div>}
            </div>}
            {topics.map((topic, index) => topicButton(topic, index))}
            {markers.length === 0 && <p className="px-3 pt-3 text-[11px] leading-4 text-[#96919c]">Select text in ChatGPT and click Mark to add your first passage.</p>}
          </aside>

          <section className="flex min-w-0 flex-1 flex-col bg-white">
            {selectedMarker ? (
              <div className="min-h-0 flex-1 overflow-y-auto">
                <div className="sticky top-0 z-[1] flex items-center gap-2 border-b border-[#ece9ef] bg-white px-3 py-2">
                  <button onClick={() => setSelectedId(null)} className="text-[12px] font-medium text-[#62477f] hover:text-[#38264e]">‹ Back</button>
                  <span className="truncate text-[12px] text-[#625b68]">{[selectedMarker.topic?.trim() || 'General', selectedMarker.subtopic].filter(Boolean).join(' › ')}</span>
                </div>
                <div className="space-y-2.5 p-3">
                  <input value={valueFor(selectedMarker.id, 'heading', selectedMarker.heading)} onChange={event => updateDraft(selectedMarker.id, 'heading', event.target.value)} onBlur={() => saveField(selectedMarker.id, 'heading')}
                    placeholder="Add a title" aria-label="Marker title" className="w-full border-0 border-b border-[#ddd7e3] bg-transparent px-0 py-1 text-base font-semibold text-[#27242d] outline-none placeholder:font-normal placeholder:text-[#77717d] focus:border-[#765f91]" />
                  <p className="whitespace-pre-wrap rounded-lg border border-[#e5e0e9] bg-[#faf9fb] p-3 text-[13px] leading-[1.55] text-[#39343f]">“{selectedMarker.text}”</p>
                  <label className="block"><span className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-[#625b68]">Topic</span>
                    <select value={selectedMarkerTopic && !selectedMarkerTopic.legacy ? selectedMarkerTopic.id : selectedMarkerTopic?.id || ''} onChange={event => void assignMarkerTopic(selectedMarker.id, event.target.value)}
                      aria-label="Assign topic" className="w-full rounded-md border border-[#d8d2de] bg-white px-2.5 py-2 text-[12px] text-[#302b35] outline-none focus:border-[#765f91]">
                      <option value="">No topic</option>{topics.map(topic => <option key={topic.id} value={topic.id}>{topic.name}</option>)}
                    </select>
                  </label>
                  {!!selectedMarkerTopic?.subtopics.length && <label className="block"><span className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-[#625b68]">Subtopic</span>
                    <select value={selectedMarker.subtopicId || ''} onChange={event => void assignMarkerSubtopic(selectedMarker.id, event.target.value)} aria-label="Assign subtopic" className="w-full rounded-md border border-[#d8d2de] bg-white px-2.5 py-2 text-[12px] text-[#302b35] outline-none focus:border-[#765f91]">
                      <option value="">No subtopic</option>{selectedMarkerTopic.subtopics.map(subtopic => <option key={subtopic.id} value={subtopic.id}>{subtopic.name}</option>)}
                    </select>
                  </label>}
                  <div>
                    <span className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-[#625b68]">Colors</span>
                    <p className="mb-1.5 text-[10px] leading-4 text-[#625b68]">Passage changes one marker; topic or subtopic color labels its assigned passages.</p>
                    <div className="grid grid-cols-2 gap-1.5">
                      {(['marker', 'topic', ...(selectedMarkerSubtopic ? ['subtopic' as const] : [])] as const).map(target => {
                        const color = target === 'marker' ? selectedMarker.color || '#d8c8ed' : target === 'topic' ? selectedMarkerTopic?.color || selectedTopicColor : selectedSubtopicColor;
                        const open = colorPickerOpen === selectedMarker.id && colorPickerTarget === target;
                        return <button key={target} type="button" onClick={() => openColorPicker(target)} aria-expanded={open} aria-label={`Choose ${target} color`}
                          className="flex min-w-0 items-center gap-1.5 rounded-md border border-[#d8d2de] bg-[#fbf9fc] px-2 py-2 text-left text-[11px] font-medium text-[#39343f] hover:border-[#a895bb] hover:bg-[#f7f3fa]">
                          <span className="h-3.5 w-3.5 shrink-0 rounded-full border border-black/10" style={{ backgroundColor: color }} />
                          <span className="truncate">{target === 'marker' ? 'Passage' : target === 'topic' ? 'Topic' : 'Subtopic'}</span>
                          <span className="ml-auto text-[9px] text-[#625b68]">{open ? 'Close' : 'Color'}</span>
                        </button>;
                      })}
                    </div>
                    {colorPickerOpen === selectedMarker.id && <div className="mt-2 rounded-lg border border-[#e7e1eb] bg-[#faf8fb] p-2">
                      <div className="mb-2 flex items-center justify-between"><span className="text-[10px] font-semibold uppercase tracking-wider text-[#625b68]">{colorPickerTarget === 'topic' ? `Color for ${selectedTopicName}` : colorPickerTarget === 'subtopic' ? `Color for ${selectedMarkerSubtopic?.name || 'subtopic'}` : 'Passage color'}</span><span className="font-mono text-[10px] text-[#625b68]">{pickerColor.toUpperCase()}</span></div>
                      {colorPickerTarget !== 'marker' && <p className="mb-2 text-[10px] leading-4 text-[#625b68]">This color labels markers assigned to this {colorPickerTarget}.</p>}
                      <div className="grid grid-cols-6 gap-1.5" role="group" aria-label="Marker color palette">
                        {[...new Set([pickerColor, ...markerColors])].map(color => <button key={color} type="button" onClick={() => { setPickerColor(color); setPickerHsl(hexToHsl(color)); void applyColor(color); }}
                          aria-label={`Set ${colorPickerTarget} color ${color}`} aria-pressed={pickerColor === color}
                          className={`aspect-square min-w-0 rounded-md border transition hover:scale-105 ${pickerColor === color ? 'border-[#51445f] ring-2 ring-[#dcd1e8] ring-offset-1' : 'border-black/10'}`} style={{ backgroundColor: color }} />)}
                      </div>
                      <div className="mt-3 border-t border-[#e8e2ec] pt-2.5">
                        <div className="mb-2 flex items-center justify-between gap-2">
                          <span className="text-[9px] font-semibold uppercase tracking-wider text-[#89818f]">Custom color</span>
                          <span className="rounded border border-[#e2dce7] bg-white px-1.5 py-0.5 font-mono text-[9px] text-[#62586d]">{pickerColor.toUpperCase()}</span>
                        </div>
                        <label className="mb-2 block text-[9px] text-[#77717d]">Hue <span className="float-right">{Math.round(pickerHsl.h)}°</span>
                          <input type="range" min="0" max="359" value={pickerHsl.h} onChange={event => {
                            const next = { ...pickerHsl, h: Number(event.target.value) };
                            setPickerHsl(next); setPickerColor(hslToHex(next));
                          }} aria-label="Hue" className="mt-1 block h-3 w-full cursor-pointer accent-[#765f91]" style={{ background: 'linear-gradient(90deg, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)' }} />
                        </label>
                        <label className="mb-2 block text-[9px] text-[#77717d]">Saturation <span className="float-right">{pickerHsl.s}%</span>
                          <input type="range" min="0" max="100" value={pickerHsl.s} onChange={event => {
                            const next = { ...pickerHsl, s: Number(event.target.value) };
                            setPickerHsl(next); setPickerColor(hslToHex(next));
                          }} aria-label="Saturation" className="mt-1 block h-3 w-full cursor-pointer accent-[#765f91]" style={{ background: `linear-gradient(90deg, hsl(${pickerHsl.h} 0% ${pickerHsl.l}%), hsl(${pickerHsl.h} 100% ${pickerHsl.l}%))` }} />
                        </label>
                        <label className="block text-[9px] text-[#77717d]">Lightness <span className="float-right">{pickerHsl.l}%</span>
                          <input type="range" min="12" max="94" value={pickerHsl.l} onChange={event => {
                            const next = { ...pickerHsl, l: Number(event.target.value) };
                            setPickerHsl(next); setPickerColor(hslToHex(next));
                          }} aria-label="Lightness" className="mt-1 block h-3 w-full cursor-pointer accent-[#765f91]" style={{ background: `linear-gradient(90deg, hsl(${pickerHsl.h} ${pickerHsl.s}% 5%), hsl(${pickerHsl.h} ${pickerHsl.s}% 50%), hsl(${pickerHsl.h} ${pickerHsl.s}% 95%))` }} />
                        </label>
                        <div className="mt-2.5 flex items-center justify-between gap-2">
                          <span className="h-6 flex-1 rounded border border-black/10" style={{ backgroundColor: pickerColor }} aria-label="Color preview" />
                          <button type="button" onClick={() => { void applyColor(pickerColor); }} className="rounded-md bg-[#6c4c8d] px-3 py-1.5 text-[10px] font-semibold text-white hover:bg-[#583a78]">Apply {colorPickerTarget} color</button>
                        </div>
                      </div>
                    </div>}
                  </div>
                  <label className="block"><span className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-[#625b68]">Note</span>
                    <textarea value={valueFor(selectedMarker.id, 'note', selectedMarker.note)} onChange={event => updateDraft(selectedMarker.id, 'note', event.target.value)} onBlur={() => saveField(selectedMarker.id, 'note')}
                      placeholder="Add a note…" aria-label="Marker note" rows={3} className="w-full resize-y rounded-md border border-[#d8d2de] bg-white px-2.5 py-2 text-[12px] leading-[1.55] text-[#302b35] outline-none placeholder:text-[#77717d] focus:border-[#765f91]" />
                  </label>
                  <p className="text-[10px] text-[#625b68]">Saved {new Date(selectedMarker.createdAt).toLocaleDateString()}</p>
                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <button onClick={() => markerAction(selectedMarker.id, 'goto')} disabled={workingId === selectedMarker.id} className="rounded-md bg-[#6c4c8d] px-2 py-2 text-[11px] font-semibold text-white hover:bg-[#583a78] disabled:opacity-60">{workingId === selectedMarker.id ? 'Finding…' : 'Go to passage'}</button>
                    <button onClick={() => markerAction(selectedMarker.id, 'edit')} disabled={workingId === selectedMarker.id} className="rounded-md border border-[#d0c6db] px-2 py-2 text-[11px] font-semibold text-[#503b68] hover:bg-[#f6f2f9] disabled:opacity-60">Edit passage</button>
                    <button onClick={async () => { await removeMarker(selectedMarker.id); setSelectedId(null); }} className="col-span-2 rounded-md px-2 py-1.5 text-[11px] text-[#625b68] hover:bg-[#fff1ef] hover:text-[#923e36]">Delete marker</button>
                  </div>
                </div>
              </div>
            ) : (
              <>
                <div className="flex h-[42px] shrink-0 items-center justify-between border-b border-[#eeeaf0] px-3">
                  <h2 className="truncate text-[13px] font-semibold" style={{ color: topicColor }}>{activeTopic}</h2>
                  <span className="text-[11px] text-[#625b68]">{visibleMarkers.length}</span>
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto">
                  {visibleMarkers.length === 0 ? <p className="px-3 py-5 text-[12px] leading-5 text-[#625b68]">{query ? 'No markers match this search.' : selectedSubtopicId ? 'No passages in this subtopic yet. Select text in ChatGPT and click Mark.' : selectedTopicId !== 'all' ? 'No passages in this topic yet. Select text in ChatGPT and click Mark.' : markers.length ? 'No markers match this search.' : 'No passages saved in this conversation yet.'}</p> : <div className="space-y-2.5 p-2.5">{visibleMarkers.map(marker => {
                    const preview = marker.heading?.trim() || marker.text.replace(/\s+/g, ' ').slice(0, 42) || 'Untitled passage';
                    const markerTopic = topics.find(topic => topic.id === marker.topicId) || topics.find(topic => topic.name === marker.topic?.trim());
                    const markerSubtopic = markerTopic?.subtopics.find(subtopic => subtopic.id === marker.subtopicId) || markerTopic?.subtopics.find(subtopic => subtopic.name === marker.subtopic);
                    const markerColor = marker.color && marker.color !== '#d8c8ed' ? marker.color : markerSubtopic?.color || marker.topicColor || markerTopic?.color || '#8b5cf6';
                    return <button key={marker.id} onClick={() => setSelectedId(marker.id)} className="group flex w-full items-start gap-2.5 rounded-lg border border-[#e7e2eb] bg-white px-3 py-3 text-left shadow-[0_1px_2px_#2416320a] transition hover:border-[#cfc3dc] hover:bg-[#fcfbfd]">
                      <span className="mt-0.5 h-8 w-1 shrink-0 rounded-full" style={{ background: markerColor }} />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-start justify-between gap-2">
                          <span className="min-w-0 truncate text-[13px] font-semibold text-[#302b35]">{preview}</span>
                          <span className="shrink-0 text-[10px] text-[#6f6976]">{new Date(marker.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span>
                        </span>
                        <span className="mt-1.5 flex flex-wrap gap-1.5">
                          {marker.topic && <span className="rounded-full bg-[#f2eef6] px-2 py-0.5 text-[10px] font-medium text-[#57466d]">{marker.topic}</span>}
                          {marker.subtopic && <span className="rounded-full px-2 py-0.5 text-[10px] font-medium" style={{ backgroundColor: `${markerSubtopic?.color || marker.topicColor || '#8b5cf6'}20`, color: markerSubtopic?.color || marker.topicColor || '#6b4c8d' }}>{marker.subtopic}</span>}
                          {!marker.topic && <span className="rounded-full bg-[#f2eef6] px-2 py-0.5 text-[10px] font-medium text-[#57466d]">Unassigned</span>}
                        </span>
                        <span className="mt-2 block line-clamp-2 text-[12px] leading-[1.5] text-[#514b57]">{marker.text.replace(/\s+/g, ' ')}</span>
                        {marker.note?.trim() && <span className="mt-1.5 block line-clamp-1 text-[11px] italic text-[#6f6976]">Note: {marker.note}</span>}
                      </span>
                    </button>;
                  })}</div>}
                </div>
              </>
            )}
          </section>
        </div>
      )}
    </main>
  );
}
