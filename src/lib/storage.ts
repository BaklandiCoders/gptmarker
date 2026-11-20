import { storage } from 'wxt/storage';
import { Marker, MarkerSchema } from '../types/marker';
import { MarkerTopic, MarkerTopicSchema, Subtopic } from '../types/topic';
import { browser } from 'wxt/browser';

const MARKERS_KEY = 'local:markers';
const TOPICS_KEY = 'local:topicCatalog';

export async function getMarkers(chatUrl?: string): Promise<Marker[]> {
  const data = await storage.getItem<Marker[]>(MARKERS_KEY);
  let markers = data || [];
  
  if (chatUrl) {
    markers = markers.filter(m => m.chatUrl === chatUrl);
  }
  
  // Validate and parse, ignoring invalid ones to prevent corruption from breaking the app
  return markers.filter(m => MarkerSchema.safeParse(m).success);
}

export async function addMarker(marker: Marker): Promise<void> {
  const current = await getMarkers();
  current.push(marker);
  await storage.setItem(MARKERS_KEY, current);
}

export async function deleteMarker(id: string): Promise<void> {
  const current = await getMarkers();
  const updated = current.filter(m => m.id !== id);
  await storage.setItem(MARKERS_KEY, updated);
}

export async function updateMarker(id: string, updates: Partial<Marker>): Promise<void> {
  const current = await getMarkers();
  const updated = current.map(m => (m.id === id ? { ...m, ...updates } : m));
  await storage.setItem(MARKERS_KEY, updated);
}

export async function updateTopicColor(topicId: string, color: string): Promise<void> {
  const topics = await getTopics();
  const topic = topics.find(item => item.id === topicId);
  const updatedTopics = topics.map(item => item.id === topicId ? { ...item, color } : item);
  await storage.setItem(TOPICS_KEY, updatedTopics);
  if (topic || topicId.startsWith('legacy:')) {
    const targetName = topic?.name || topicId.slice('legacy:'.length);
    const current = await getMarkers();
    const updated = current.map(marker => {
      const belongsToTopic = marker.topicId === topicId || (!marker.topicId && marker.topic?.trim() === targetName && (!topic?.chatUrl || marker.chatUrl.split('#')[0] === topic.chatUrl.split('#')[0]));
      if (!belongsToTopic) return marker;
      const subtopicColor = topic?.subtopics.find(subtopic => subtopic.id === marker.subtopicId || (!marker.subtopicId && subtopic.name === marker.subtopic))?.color;
      return { ...marker, topicColor: subtopicColor || color };
    });
    await storage.setItem(MARKERS_KEY, updated);
  }
}

export async function updateSubtopicColor(topicId: string, subtopicId: string, color: string): Promise<void> {
  const topics = await getTopics();
  const topic = topics.find(item => item.id === topicId);
  const subtopic = topic?.subtopics.find(item => item.id === subtopicId);
  if (!topic || !subtopic) return;
  const updatedTopic = { ...topic, subtopics: topic.subtopics.map(item => item.id === subtopicId ? { ...item, color } : item) };
  await storage.setItem(TOPICS_KEY, topics.map(item => item.id === topicId ? updatedTopic : item));
  const markers = await getMarkers();
  await storage.setItem(MARKERS_KEY, markers.map(marker => marker.subtopicId === subtopicId || (!marker.subtopicId && marker.topic === topic.name && marker.subtopic === subtopic.name)
    ? { ...marker, topicColor: color }
    : marker));
}

export function subscribeToMarkers(callback: (markers: Marker[]) => void) {
  return storage.watch<Marker[]>(MARKERS_KEY, (newMarkers) => {
    callback(newMarkers || []);
  });
}

export async function getTopics(chatUrl?: string): Promise<MarkerTopic[]> {
  const topics = await storage.getItem<MarkerTopic[]>(TOPICS_KEY);
  const valid = (topics || []).filter(topic => MarkerTopicSchema.safeParse(topic).success);
  if (!chatUrl) return valid;
  const chatKey = chatUrl.split('#')[0];
  const chatMarkers = (await getMarkers()).filter(marker => marker.chatUrl.split('#')[0] === chatKey);
  const usedIds = new Set(chatMarkers.map(marker => marker.topicId).filter(Boolean));
  const usedNames = new Set(chatMarkers.map(marker => marker.topic?.trim().toLocaleLowerCase()).filter(Boolean));
  return valid.filter(topic => topic.chatUrl
    ? topic.chatUrl.split('#')[0] === chatKey
    : usedIds.has(topic.id) || usedNames.has(topic.name.toLocaleLowerCase()));
}

export async function createTopic(name: string, chatUrl?: string | null): Promise<MarkerTopic | null> {
  const cleaned = name.trim();
  if (!cleaned) return null;
  const current = await getTopics();
  const chatKey = chatUrl?.split('#')[0];
  const existing = current.find(topic => topic.name.toLocaleLowerCase() === cleaned.toLocaleLowerCase() && (topic.chatUrl?.split('#')[0] || '') === (chatKey || ''));
  if (existing) return existing;
  const topic: MarkerTopic = { id: crypto.randomUUID(), name: cleaned, chatUrl: chatKey, subtopics: [], createdAt: Date.now() };
  await storage.setItem(TOPICS_KEY, [...current, topic]);
  return topic;
}

export async function createSubtopic(topicId: string, name: string): Promise<{ topic: MarkerTopic; subtopic: Subtopic } | null> {
  const cleaned = name.trim();
  if (!cleaned) return null;
  const current = await getTopics();
  const topic = current.find(item => item.id === topicId);
  if (!topic) return null;
  const existing = topic.subtopics.find(item => item.name.toLocaleLowerCase() === cleaned.toLocaleLowerCase());
  if (existing) return { topic, subtopic: existing };
  const subtopic: Subtopic = { id: crypto.randomUUID(), name: cleaned };
  const updated = { ...topic, subtopics: [...topic.subtopics, subtopic] };
  await storage.setItem(TOPICS_KEY, current.map(item => item.id === topicId ? updated : item));
  return { topic: updated, subtopic };
}

export async function renameTopic(topicId: string, name: string): Promise<boolean> {
  const cleaned = name.trim();
  if (!cleaned) return false;
  const topics = await getTopics();
  const topic = topics.find(item => item.id === topicId);
  if (!topic) return false;
  if (topics.some(item => item.id !== topicId && item.name.toLocaleLowerCase() === cleaned.toLocaleLowerCase() && (item.chatUrl?.split('#')[0] || '') === (topic.chatUrl?.split('#')[0] || ''))) return false;
  const updatedTopic = { ...topic, name: cleaned };
  await storage.setItem(TOPICS_KEY, topics.map(item => item.id === topicId ? updatedTopic : item));
  const markers = await getMarkers();
  await storage.setItem(MARKERS_KEY, markers.map(marker => marker.topicId === topicId || marker.topic?.trim() === topic.name ? { ...marker, topic: cleaned } : marker));
  const defaultData = await browser.storage.local.get('marker-default-topic');
  const defaults = defaultData['marker-default-topic'] as Record<string, string> | undefined;
  if (defaults?.topicId === topicId || defaults?.topic === topic.name) {
    await browser.storage.local.set({ 'marker-default-topic': { ...defaults, topic: cleaned } });
  }
  return true;
}

export async function deleteTopic(topicId: string): Promise<void> {
  const topics = await getTopics();
  const topic = topics.find(item => item.id === topicId);
  if (!topic) return;
  await storage.setItem(TOPICS_KEY, topics.filter(item => item.id !== topicId));
  const markers = await getMarkers();
  await storage.setItem(MARKERS_KEY, markers.map(marker => marker.topicId === topicId || marker.topic?.trim() === topic.name
    ? { ...marker, topic: undefined, topicId: undefined, subtopic: undefined, subtopicId: undefined, topicColor: undefined }
    : marker));
  const defaultData = await browser.storage.local.get('marker-default-topic');
  const defaults = defaultData['marker-default-topic'] as Record<string, string> | undefined;
  if (defaults?.topicId === topicId || defaults?.topic === topic.name) await browser.storage.local.remove('marker-default-topic');
}

export async function renameSubtopic(topicId: string, subtopicId: string, name: string): Promise<boolean> {
  const cleaned = name.trim();
  if (!cleaned) return false;
  const topics = await getTopics();
  const topic = topics.find(item => item.id === topicId);
  const subtopic = topic?.subtopics.find(item => item.id === subtopicId);
  if (!topic || !subtopic) return false;
  if (topic.subtopics.some(item => item.id !== subtopicId && item.name.toLocaleLowerCase() === cleaned.toLocaleLowerCase())) return false;
  const updatedTopic = { ...topic, subtopics: topic.subtopics.map(item => item.id === subtopicId ? { ...item, name: cleaned } : item) };
  await storage.setItem(TOPICS_KEY, topics.map(item => item.id === topicId ? updatedTopic : item));
  const markers = await getMarkers();
  await storage.setItem(MARKERS_KEY, markers.map(marker => marker.subtopicId === subtopicId || (!marker.subtopicId && marker.topic === topic.name && marker.subtopic === subtopic.name)
    ? { ...marker, subtopic: cleaned }
    : marker));
  const defaultData = await browser.storage.local.get('marker-default-topic');
  const defaults = defaultData['marker-default-topic'] as Record<string, string> | undefined;
  if (defaults?.subtopicId === subtopicId || (defaults?.topic === topic.name && defaults?.subtopic === subtopic.name)) {
    await browser.storage.local.set({ 'marker-default-topic': { ...defaults, subtopic: cleaned } });
  }
  return true;
}

export async function deleteSubtopic(topicId: string, subtopicId: string): Promise<void> {
  const topics = await getTopics();
  const topic = topics.find(item => item.id === topicId);
  const subtopic = topic?.subtopics.find(item => item.id === subtopicId);
  if (!topic || !subtopic) return;
  const updatedTopic = { ...topic, subtopics: topic.subtopics.filter(item => item.id !== subtopicId) };
  await storage.setItem(TOPICS_KEY, topics.map(item => item.id === topicId ? updatedTopic : item));
  const markers = await getMarkers();
  await storage.setItem(MARKERS_KEY, markers.map(marker => marker.subtopicId === subtopicId || (!marker.subtopicId && marker.topic === topic.name && marker.subtopic === subtopic.name)
    ? { ...marker, subtopic: undefined, subtopicId: undefined }
    : marker));
  const defaultData = await browser.storage.local.get('marker-default-topic');
  const defaults = defaultData['marker-default-topic'] as Record<string, string> | undefined;
  if (defaults?.subtopicId === subtopicId || (defaults?.topic === topic.name && defaults?.subtopic === subtopic.name)) {
    const { subtopic: _subtopic, subtopicId: _subtopicId, ...topicDefaults } = defaults;
    await browser.storage.local.set({ 'marker-default-topic': topicDefaults });
  }
}

export function subscribeToTopics(callback: (topics: MarkerTopic[]) => void) {
  return storage.watch<MarkerTopic[]>(TOPICS_KEY, topics => {
    callback((topics || []).filter(topic => MarkerTopicSchema.safeParse(topic).success));
  });
}
