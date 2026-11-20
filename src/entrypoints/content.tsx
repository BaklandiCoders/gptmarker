import { defineContentScript } from 'wxt/sandbox';
import { createShadowRootUi } from 'wxt/client';
import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { browser } from 'wxt/browser';
import { Marker } from '../types/marker';
import { MarkerTopic } from '../types/topic';
import { ExtensionMessage, GotoResponse } from '../lib/messaging';
import { createAnchor, findAnchorChain, getScrollContainer } from '../lib/anchoring';
import { getTopics } from '../lib/storage';

export default defineContentScript({
  matches: ['https://chatgpt.com/*'],
  cssInjectionMode: 'ui',
  async main(ctx) {
    const ui = await createShadowRootUi(ctx, {
      name: 'chat-marker-ui',
      position: 'inline',
      anchor: 'body',
      append: 'last',
      onMount: (container: HTMLElement) => {
        const root = createRoot(container);
        root.render(<FloatingButton />);
        return root;
      },
      onRemove: (root: any) => {
        root?.unmount();
      },
    });

    ui.mount();

    browser.runtime.onMessage.addListener(async (message: ExtensionMessage, sender, sendResponse) => {
      if (message.type === 'GOTO_MARKER') {
        const res = await handleGotoMarker(message.id);
        return res;
      }
      if (message.type === 'EDIT_MARKER') {
        const res = await handleGotoMarker(message.id);
        if (res.ok) window.dispatchEvent(new CustomEvent('chat-marker-edit-mode', { detail: { id: message.id } }));
        return res;
      }
      if (message.type === 'CANCEL_MARKER_EDIT') {
        window.dispatchEvent(new CustomEvent('chat-marker-edit-mode', { detail: { id: null } }));
      }
    });

    window.addEventListener('message', async (e) => {
      if (e.data?.type === 'CM_DEBUG_LIST') {
        const markers = await getMarkers();
        const table = markers.map(m => ({
          id: m.id,
          text40: m.text.slice(0, 40),
          hasNorm: !!m.textNorm,
          hasTurn: m.turnIndex !== undefined,
          hasMsgId: !!m.messageId,
          scrollRatio: m.scrollRatio,
          absTop: m.absoluteTop
        }));
        console.table(table);
      } else if (e.data?.type === 'CM_DEBUG_GOTO' && e.data.id) {
        await handleGotoMarker(e.data.id);
      }
    });
  },
});

// WXT's storage helper strips the `local:` prefix before writing to Chrome.
// Use the same physical key so the content script and side panel see one list.
const STORAGE_KEY = 'markers';
const LEGACY_STORAGE_KEY = 'local:markers';

async function getMarkers(): Promise<Marker[]> {
  const data = await browser.storage.local.get([STORAGE_KEY, LEGACY_STORAGE_KEY]);
  const current = (data[STORAGE_KEY] as Marker[] | undefined) || [];
  const legacy = (data[LEGACY_STORAGE_KEY] as Marker[] | undefined) || [];
  if (legacy.length) {
    const byId = new Map([...current, ...legacy].map(marker => [marker.id, marker]));
    const migrated = [...byId.values()];
    await browser.storage.local.set({ [STORAGE_KEY]: migrated });
    await browser.storage.local.remove(LEGACY_STORAGE_KEY);
    return migrated;
  }
  return current;
}

async function addMarker(marker: Marker) {
  const current = await getMarkers();
  current.push(marker);
  await browser.storage.local.set({ [STORAGE_KEY]: current });
}

async function saveMarkerUpdates(id: string, updates: Partial<Marker>) {
  const current = await getMarkers();
  const next = current.map(marker => marker.id === id ? { ...marker, ...updates } : marker);
  await browser.storage.local.set({ [STORAGE_KEY]: next });
}

const delay = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

async function waitForChatRender() {
  // Two frames cover layout and paint after a scroll; a short delay gives
  // ChatGPT's virtualized turn renderer a chance to update without pausing for
  // hundreds of milliseconds on every search step.
  await delay(60);
  await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
}

function scrollableElements(): Element[] {
  const found: Element[] = [];
  const all = [document.scrollingElement, ...Array.from(document.querySelectorAll('main, [role="main"], body *'))].filter(Boolean) as Element[];
  for (const el of all) {
    if (el === document.body || el === document.documentElement) continue;
    const style = getComputedStyle(el);
    if (/(auto|scroll|overlay)/.test(style.overflowY) && el.scrollHeight > el.clientHeight + 80) found.push(el);
  }
  found.sort((a, b) => b.clientHeight - a.clientHeight);
  const page = document.scrollingElement || document.documentElement;
  if (!found.includes(page) && page.scrollHeight > page.clientHeight + 80) found.push(page);
  if (!found.length) found.push(page);
  found.sort((a, b) => b.clientHeight - a.clientHeight);
  return found;
}

function scrollPosition(el: Element): number {
  return el === document.documentElement || el === document.body || el === document.scrollingElement ? window.scrollY : el.scrollTop;
}

function setScrollPosition(el: Element, top: number) {
  if (el === document.documentElement || el === document.body || el === document.scrollingElement) window.scrollTo({ top, behavior: 'instant' as ScrollBehavior });
  else el.scrollTop = top;
}

async function handleGotoMarker(id: string): Promise<GotoResponse> {
  const markers = await getMarkers();
  const marker = markers.find(m => m.id === id);
  if (!marker) return { ok: false };

  let range: Range | null = null;
  const hasStableMessageAnchor = !!marker.messageId || marker.turnIndex !== undefined;
  const check = (scopeOnly = false) => {
    const res = findAnchorChain(document.body, marker, scopeOnly);
    if (res) {
      range = res.range;
      return true;
    }
    return false;
  };

  if (!check()) {
    // Walk the active ChatGPT scroll surface in both directions. Each move
    // gives the app time to materialize older/newer virtualized turns.
    const containers = scrollableElements();
    const primary = containers[0] || document.scrollingElement || document.documentElement;
    const max = Math.max(0, primary.scrollHeight - primary.clientHeight);
    if (marker.scrollRatio !== undefined && max) {
      setScrollPosition(primary, Math.max(0, Math.min(max, marker.scrollRatio * max)));
      await waitForChatRender();
      check(hasStableMessageAnchor);
    }
    const origin = scrollPosition(primary);
    const stepSize = Math.max(300, primary.clientHeight * 0.82);
    let topReached = false, bottomReached = false;
    const directions: Array<1 | -1> = origin / Math.max(1, primary.scrollHeight - primary.clientHeight) > 0.5 ? [-1, 1] : [1, -1];
    for (let radius = 1; radius <= 60 && !range && !(topReached && bottomReached); radius++) {
      for (const direction of directions) {
        if (direction < 0 && topReached || direction > 0 && bottomReached || range) continue;
        const maxNow = Math.max(0, primary.scrollHeight - primary.clientHeight);
        const target = Math.max(0, Math.min(maxNow, origin + direction * radius * stepSize));
        setScrollPosition(primary, target);
        await waitForChatRender();
        if (check(hasStableMessageAnchor)) break;
        const actual = scrollPosition(primary);
        if (direction < 0 && actual <= 0 || direction > 0 && actual >= Math.max(0, primary.scrollHeight - primary.clientHeight)) {
          // History can be fetched at a boundary. Give it a brief chance, then
          // keep the other direction moving if the conversation did not grow.
          const oldHeight = primary.scrollHeight;
          await delay(220);
          await waitForChatRender();
          if (check(hasStableMessageAnchor)) break;
          if (primary.scrollHeight <= oldHeight + 2) {
            if (direction < 0) topReached = true;
            else bottomReached = true;
          }
        }
      }
    }
  }

  if (!range) {
    return { ok: false };
  }

  // Positioning Strategy P3
  let activeRange: Range = range;
  let passes = 0;

  while (passes < 5) {
    passes++;
    const rect = activeRange.getBoundingClientRect();
    const c = getScrollContainer((activeRange.commonAncestorContainer.nodeType === Node.ELEMENT_NODE ? activeRange.commonAncestorContainer : activeRange.commonAncestorContainer.parentElement) as Element || document.body);

    const viewportCenter = window.innerHeight / 2;
    const rectCenter = rect.top + (rect.height / 2);
    const diff = rectCenter - viewportCenter;

    if (Math.abs(diff) < 40) {
      break;
    }

    if (c === document.documentElement || c === document.body) {
      window.scrollBy({ top: diff, behavior: passes === 1 ? 'smooth' : 'auto' });
    } else {
      c.scrollBy({ top: diff, behavior: passes === 1 ? 'smooth' : 'auto' });
    }

    // Wait for layout and scroll to settle
    await waitForChatRender();

    // Re-resolve range because DOM might have shifted or re-rendered
    if (check()) activeRange = range!;
  }

  flashHighlight(activeRange, marker.color || marker.topicColor || '#d8c8ed');
  return { ok: true };
}

function readableHighlightColor(hexColor: string): string {
  const hex = /^#[0-9a-f]{6}$/i.test(hexColor) ? hexColor.slice(1) : 'd8c8ed';
  const channel = (start: number) => Math.round(parseInt(hex.slice(start, start + 2), 16) * 0.38 + 255 * 0.62);
  return `rgb(${channel(0)}, ${channel(2)}, ${channel(4)})`;
}

function flashHighlight(range: Range, color = '#d8c8ed') {
  try {
    const root = range.commonAncestorContainer.nodeType === Node.TEXT_NODE
      ? range.commonAncestorContainer.parentNode!
      : range.commonAncestorContainer;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    const nodesToWrap: Text[] = [];
    let node;
    while ((node = walker.nextNode())) {
      if (range.intersectsNode(node)) nodesToWrap.push(node as Text);
    }
    if (nodesToWrap.length === 0) return;
    if (nodesToWrap.length === 1) {
      const textNode = nodesToWrap[0];
      const startOffset = range.startContainer === textNode ? range.startOffset : 0;
      const endOffset = range.endContainer === textNode ? range.endOffset : textNode.length;
      const middle = textNode.splitText(startOffset);
      middle.splitText(endOffset - startOffset);
      nodesToWrap[0] = middle;
    } else {
      if (nodesToWrap[0] === range.startContainer) nodesToWrap[0] = nodesToWrap[0].splitText(range.startOffset);
      const lastNode = nodesToWrap[nodesToWrap.length - 1];
      if (lastNode === range.endContainer) lastNode.splitText(range.endOffset);
    }

    const marks: HTMLElement[] = [];
    for (const textNode of nodesToWrap) {
      if (!textNode.textContent?.trim()) continue;
      const mark = document.createElement('mark');
      mark.style.backgroundColor = readableHighlightColor(color);
      mark.style.color = '#201c24';
      mark.style.borderRadius = '4px';
      mark.style.padding = '1px 3px';
      mark.style.fontWeight = '700';
      mark.style.outline = `2px solid ${color}`;
      mark.style.outlineOffset = '1px';
      mark.style.boxShadow = `0 0 0 4px ${color}66, inset 0 -3px 0 ${color}`;
      mark.style.transition = 'background-color 900ms ease-out, box-shadow 900ms ease-out, outline-color 900ms ease-out';
      textNode.parentNode?.insertBefore(mark, textNode);
      mark.appendChild(textNode);
      marks.push(mark);
    }
    // Keep the passage strongly highlighted long enough to spot, then fade it.
    setTimeout(() => {
      marks.forEach(mark => {
        mark.style.backgroundColor = 'transparent';
        mark.style.boxShadow = 'none';
        mark.style.outlineColor = 'transparent';
      });
    }, 2800);
    setTimeout(() => {
      marks.forEach(mark => {
        const parent = mark.parentNode;
        if (parent) {
          while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
          parent.removeChild(mark);
        }
      });
    }, 3900);
  } catch (e) {
    console.error(e);
  }
}

function FloatingButton() {
  const [range, setRange] = useState<Range | null>(null);
  const [saveState, setSaveState] = useState<'ready' | 'saving' | 'saved' | 'error'>('ready');
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);
  const [editingMarkerId, setEditingMarkerId] = useState<string | null>(null);
  const [topics, setTopics] = useState<MarkerTopic[]>([]);
  const [selectedTopicId, setSelectedTopicId] = useState('');
  const [selectedSubtopicId, setSelectedSubtopicId] = useState('');
  const [chatMarkers, setChatMarkers] = useState<Marker[]>([]);
  const [markersOpen, setMarkersOpen] = useState(false);

  const refreshTopicOptions = async () => {
    const [storedTopics, data] = await Promise.all([
      getTopics(window.location.href),
      browser.storage.local.get('marker-default-topic')
    ]);
    const defaults = data['marker-default-topic'] as Pick<Marker, 'topicId' | 'subtopicId'> | undefined;
    setTopics(storedTopics);
    const defaultTopic = storedTopics.find(topic => topic.id === defaults?.topicId);
    setSelectedTopicId(defaultTopic?.id || '');
    setSelectedSubtopicId(defaultTopic?.subtopics.some(subtopic => subtopic.id === defaults?.subtopicId) ? defaults?.subtopicId || '' : '');
  };

  useEffect(() => {
    let cancelled = false;
    const refreshMarkers = async () => {
      const all = await getMarkers();
      if (!cancelled) {
        const chatUrl = window.location.href.split('#')[0];
        setChatMarkers(all.filter(marker => marker.chatUrl.split('#')[0] === chatUrl).sort((a, b) => b.createdAt - a.createdAt));
      }
    };
    void refreshMarkers().catch(console.error);
    const onStorageChanged = (changes: Record<string, { newValue?: unknown }>, area: string) => {
      if (area === 'local' && (changes.markers || changes['local:markers'])) void refreshMarkers().catch(console.error);
    };
    browser.storage.onChanged.addListener(onStorageChanged);
    return () => {
      cancelled = true;
      browser.storage.onChanged.removeListener(onStorageChanged);
    };
  }, []);

  useEffect(() => {
    void refreshTopicOptions().catch(console.error);
    const onStorageChanged = (changes: Record<string, { newValue?: unknown }>, area: string) => {
      if (area === 'local' && (changes.topicCatalog || changes.markers || changes['marker-default-topic'])) {
        void refreshTopicOptions().catch(console.error);
      }
    };
    browser.storage.onChanged.addListener(onStorageChanged);
    return () => {
      browser.storage.onChanged.removeListener(onStorageChanged);
    };
  }, []);

  const saveTopicChoice = async (topicId: string, subtopicId = '') => {
    setSelectedTopicId(topicId);
    setSelectedSubtopicId(subtopicId);
    const topic = topics.find(item => item.id === topicId);
    const subtopic = topic?.subtopics.find(item => item.id === subtopicId);
    if (!topic) {
      await browser.storage.local.remove('marker-default-topic');
      return;
    }
    const defaults: Record<string, string> = { topic: topic.name, topicId: topic.id };
    if (subtopic?.color || topic.color) defaults.topicColor = subtopic?.color || topic.color!;
    if (subtopic) {
      defaults.subtopic = subtopic.name;
      defaults.subtopicId = subtopic.id;
    }
    await browser.storage.local.set({ 'marker-default-topic': defaults });
  };

  useEffect(() => {
    const onEditMode = (event: Event) => {
      const detail = (event as CustomEvent<{ id: string | null }>).detail;
      setEditingMarkerId(detail?.id || null);
      setSaveState('ready');
    };
    const handleMouseUp = () => {
      setTimeout(() => {
        const selection = window.getSelection();
        if (selection && selection.rangeCount > 0 && !selection.isCollapsed) {
          const text = selection.toString().trim();
          if (!text) return;
          void refreshTopicOptions().catch(console.error);
          const r = selection.getRangeAt(0);
          const rect = r.getBoundingClientRect();
          setRange(r);
          setSaveState('ready');
          setPosition({ top: rect.top - 40, left: rect.left + rect.width / 2 });
        }
      }, 0);
    };
    const handleSelectionChange = () => {
      setTimeout(() => {
        const selection = window.getSelection();
        if (!selection || selection.isCollapsed) {
          setRange(null);
          setPosition(null);
        }
      }, 0);
    };
    document.addEventListener('mouseup', handleMouseUp);
    document.addEventListener('selectionchange', handleSelectionChange);
    window.addEventListener('chat-marker-edit-mode', onEditMode);
    return () => {
      document.removeEventListener('mouseup', handleMouseUp);
      document.removeEventListener('selectionchange', handleSelectionChange);
      window.removeEventListener('chat-marker-edit-mode', onEditMode);
    };
  }, []);

  const handleMark = async () => {
    if (saveState === 'saving') return;
    try {
      if (!range) return;
      setSaveState('saving');
      const partial = createAnchor(range);
      const topic = topics.find(item => item.id === selectedTopicId);
      const subtopic = topic?.subtopics.find(item => item.id === selectedSubtopicId);
      const topicDefaults: Pick<Marker, 'topic' | 'topicId' | 'subtopic' | 'subtopicId' | 'topicColor'> = topic ? {
        topic: topic.name,
        topicId: topic.id,
        topicColor: subtopic?.color || topic.color,
        subtopic: subtopic?.name,
        subtopicId: subtopic?.id
      } : {};
      const marker: Marker = {
        id: crypto.randomUUID(),
        chatUrl: window.location.href,
        createdAt: Date.now(),
        color: '#d8c8ed',
        ...(topicDefaults || {}),
        ...partial
      } as Marker;
      if (editingMarkerId) {
        await saveMarkerUpdates(editingMarkerId, partial);
        setEditingMarkerId(null);
        window.dispatchEvent(new CustomEvent('chat-marker-edit-mode', { detail: { id: null } }));
      } else {
        await addMarker(marker);
        await browser.storage.local.set({ 'pending-marker-open': marker.id });
      }
      setSaveState('saved');
      browser.runtime.sendMessage({ type: 'OPEN_SIDE_PANEL' }).catch(console.error);
      if (!editingMarkerId) browser.runtime.sendMessage({ type: 'MARKER_SAVED', id: marker.id }).catch(console.error);
      flashHighlight(range, marker.color || marker.topicColor || '#d8c8ed');
      setRange(null);
      setPosition(null);
      window.getSelection()?.removeAllRanges();
    } catch (err: any) {
      console.error(err);
      setSaveState('error');
      window.setTimeout(() => setSaveState('ready'), 2500);
    }
  };

  return (
    <>
      {editingMarkerId && (
        <div style={{ position: 'fixed', left: 16, bottom: 16, zIndex: 2147483646, padding: '10px 12px', borderRadius: 10, background: '#12251d', color: '#e9f7ee', boxShadow: '0 8px 26px #0004', font: '13px system-ui, sans-serif' }}>
          Select replacement text, then click <b>Replace passage</b>.
          <button onClick={() => { setEditingMarkerId(null); window.dispatchEvent(new CustomEvent('chat-marker-edit-mode', { detail: { id: null } })); }} style={{ marginLeft: 10, color: '#b9e4c9', background: 'transparent', border: 0, cursor: 'pointer' }}>Cancel</button>
        </div>
      )}
      {position && <div style={{ position: 'fixed', top: position.top, left: position.left, transform: 'translateX(-50%)', zIndex: 2147483647, display: 'flex', alignItems: 'center', gap: 5, padding: 4, border: '1px solid #e4e8e5', borderRadius: 10, background: '#fff', boxShadow: '0 5px 16px #092b1c44' }}>
        {!editingMarkerId && <>
          <select value={selectedTopicId} onMouseDown={event => event.stopPropagation()} onChange={event => void saveTopicChoice(event.target.value)} aria-label="Choose topic for passage" title="Choose topic for passage" style={{ maxWidth: 115, border: '1px solid #dce4df', borderRadius: 6, padding: '6px 5px', color: '#34443b', background: '#fff', font: '12px system-ui, sans-serif' }}>
            <option value="">No topic</option>
            {topics.map(topic => <option key={topic.id} value={topic.id}>{topic.name}</option>)}
          </select>
          {!!topics.find(topic => topic.id === selectedTopicId)?.subtopics.length && <select value={selectedSubtopicId} onMouseDown={event => event.stopPropagation()} onChange={event => void saveTopicChoice(selectedTopicId, event.target.value)} aria-label="Choose subtopic for passage" title="Choose subtopic for passage" style={{ maxWidth: 100, border: '1px solid #dce4df', borderRadius: 6, padding: '6px 5px', color: '#34443b', background: '#fff', font: '12px system-ui, sans-serif' }}>
            <option value="">No subtopic</option>
            {topics.find(topic => topic.id === selectedTopicId)?.subtopics.map(subtopic => <option key={subtopic.id} value={subtopic.id}>{subtopic.name}</option>)}
          </select>}
        </>}
        <button
        onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
        onClick={handleMark}
        style={{
          background: '#176b45', color: '#ffffff', border: 'none',
          borderRadius: '8px', padding: '7px 12px', cursor: 'pointer',
          fontSize: '13px', fontWeight: '650', boxShadow: '0 5px 16px #092b1c66'
        }}
        disabled={saveState === 'saving'}
        title={saveState === 'error' ? 'Could not save. Click to retry.' : undefined}
        >{saveState === 'saving' ? 'Saving…' : saveState === 'saved' ? 'Saved' : saveState === 'error' ? 'Try again' : editingMarkerId ? 'Replace passage' : 'Mark'}</button>
      </div>}
      <div style={{ position: 'fixed', right: 18, bottom: 18, zIndex: 2147483647, font: '13px system-ui, sans-serif' }}>
        {markersOpen && <div role="dialog" aria-label="Marked passages in this conversation" style={{ position: 'absolute', right: 0, bottom: 44, width: 280, maxHeight: '60vh', overflowY: 'auto', border: '1px solid #e4e0e9', borderRadius: 12, background: '#fff', boxShadow: '0 10px 30px #17102033', color: '#29272f' }}>
          <div style={{ position: 'sticky', top: 0, padding: '10px 12px', borderBottom: '1px solid #eeeaf1', background: '#fff', fontWeight: 700, fontSize: 12 }}>Marked passages <span style={{ color: '#8c8492', fontWeight: 500 }}>({chatMarkers.length})</span></div>
          {chatMarkers.length === 0 ? <div style={{ padding: 14, color: '#89838e', fontSize: 12 }}>No passages marked in this conversation yet.</div> : chatMarkers.map(marker => <button key={marker.id} type="button" onClick={async () => { const result = await handleGotoMarker(marker.id); setMarkersOpen(false); if (!result.ok) console.warn('Could not locate marked passage', marker.id); }} style={{ display: 'block', width: '100%', padding: '10px 12px', border: 0, borderBottom: '1px solid #f0edf2', background: '#fff', color: '#38343e', textAlign: 'left', cursor: 'pointer' }} onMouseEnter={event => { event.currentTarget.style.background = '#f8f6fa'; }} onMouseLeave={event => { event.currentTarget.style.background = '#fff'; }}>
            <span style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 12, fontWeight: 650 }}>{marker.heading?.trim() || marker.text.replace(/\s+/g, ' ').slice(0, 58)}</span>
            <span style={{ display: 'block', marginTop: 3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: '#89828f', fontSize: 10 }}>{[marker.topic, marker.subtopic].filter(Boolean).join(' › ') || marker.text.replace(/\s+/g, ' ').slice(0, 72)}</span>
          </button>)}
        </div>}
        <button type="button" onClick={() => setMarkersOpen(open => !open)} aria-label={markersOpen ? 'Hide marked passages' : 'Show marked passages'} aria-expanded={markersOpen} title="Show all marked passages" style={{ display: 'flex', alignItems: 'center', gap: 7, padding: '9px 12px', border: '1px solid #dcd5e4', borderRadius: 22, background: '#fff', color: '#57466d', boxShadow: '0 4px 14px #17102026', cursor: 'pointer', font: '600 12px system-ui, sans-serif' }}>
          <span>{chatMarkers.length} marked</span><span aria-hidden="true" style={{ fontSize: 11, transform: markersOpen ? 'rotate(180deg)' : 'none', transition: 'transform 120ms ease' }}>▾</span>
        </button>
      </div>
    </>
  );
}
