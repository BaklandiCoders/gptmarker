import { create } from 'zustand';
import { Marker } from '../../types/marker';
import { MarkerTopic } from '../../types/topic';
import { getMarkers, subscribeToMarkers, deleteMarker, updateMarker, updateTopicColor, updateSubtopicColor, getTopics, subscribeToTopics, createTopic as persistTopic, createSubtopic as persistSubtopic, renameTopic as persistRenameTopic, deleteTopic as persistDeleteTopic, renameSubtopic as persistRenameSubtopic, deleteSubtopic as persistDeleteSubtopic } from '../../lib/storage';
import { browser } from 'wxt/browser';

interface SidePanelState {
  markers: Marker[];
  topics: MarkerTopic[];
  activeChatUrl: string | null;
  init: () => () => void;
  removeMarker: (id: string) => Promise<void>;
  editMarker: (id: string, updates: Partial<Pick<Marker, 'heading' | 'topic' | 'topicId' | 'subtopic' | 'subtopicId' | 'note' | 'color' | 'topicColor'>>) => Promise<void>;
  setTopicColor: (topicId: string, color: string) => Promise<void>;
  setSubtopicColor: (topicId: string, subtopicId: string, color: string) => Promise<void>;
  createTopic: (name: string, chatUrl?: string | null) => Promise<MarkerTopic | null>;
  createSubtopic: (topicId: string, name: string) => Promise<{ topic: MarkerTopic; subtopic: MarkerTopic['subtopics'][number] } | null>;
  renameTopic: (topicId: string, name: string) => Promise<boolean>;
  deleteTopic: (topicId: string) => Promise<void>;
  renameSubtopic: (topicId: string, subtopicId: string, name: string) => Promise<boolean>;
  deleteSubtopic: (topicId: string, subtopicId: string) => Promise<void>;
}

export const useStore = create<SidePanelState>((set, get) => {
  const updateMarkers = async () => {
    const { activeChatUrl } = get();
    const allMarkers = await getMarkers();
    if (!activeChatUrl) {
      set({ markers: [] });
      return;
    }
    const baseActiveUrl = activeChatUrl.split('#')[0];
    const markers = allMarkers.filter(m => m.chatUrl.split('#')[0] === baseActiveUrl);
    markers.sort((a, b) => b.createdAt - a.createdAt);
    set({ markers });
  };

  const updateTopics = async () => set({ topics: await getTopics(get().activeChatUrl || undefined) });

  const updateActiveTab = async () => {
    try {
      const tabs = await browser.tabs.query({ active: true, currentWindow: true });
      const tab = tabs[0];
      if (tab && tab.url && tab.url.startsWith('https://chatgpt.com')) {
        set({ activeChatUrl: tab.url });
      } else {
        set({ activeChatUrl: null });
      }
    } catch (e) {
      set({ activeChatUrl: null });
    }
    await Promise.all([updateMarkers(), updateTopics()]);
  };

  return {
    markers: [],
    topics: [],
    activeChatUrl: null,

    init: () => {
      updateActiveTab();
      const onActivated = () => updateActiveTab();
      const onUpdated = (tabId: number, changeInfo: any) => {
        if (changeInfo.url) updateActiveTab();
      };
      
      browser.tabs.onActivated.addListener(onActivated);
      browser.tabs.onUpdated.addListener(onUpdated);

      const unwatch = subscribeToMarkers(() => { void updateMarkers(); void updateTopics(); });
      const unwatchTopics = subscribeToTopics(() => updateTopics());

      return () => {
        browser.tabs.onActivated.removeListener(onActivated);
        browser.tabs.onUpdated.removeListener(onUpdated);
        unwatch();
        unwatchTopics();
      };
    },

    removeMarker: async (id: string) => {
      await deleteMarker(id);
    },

    editMarker: async (id: string, updates) => {
      await updateMarker(id, updates);
    },

    setTopicColor: async (topic, color) => {
      await updateTopicColor(topic, color);
    },

    setSubtopicColor: async (topicId, subtopicId, color) => {
      await updateSubtopicColor(topicId, subtopicId, color);
      await updateTopics();
      await updateMarkers();
    },

    createTopic: async (name, chatUrl) => {
      const topic = await persistTopic(name, chatUrl);
      await updateTopics();
      return topic;
    },

    createSubtopic: async (topicId, name) => {
      const result = await persistSubtopic(topicId, name);
      await updateTopics();
      return result;
    },

    renameTopic: async (topicId, name) => {
      const renamed = await persistRenameTopic(topicId, name);
      await Promise.all([updateTopics(), updateMarkers()]);
      return renamed;
    },

    deleteTopic: async topicId => {
      await persistDeleteTopic(topicId);
      await Promise.all([updateTopics(), updateMarkers()]);
    },

    renameSubtopic: async (topicId, subtopicId, name) => {
      const renamed = await persistRenameSubtopic(topicId, subtopicId, name);
      await Promise.all([updateTopics(), updateMarkers()]);
      return renamed;
    },

    deleteSubtopic: async (topicId, subtopicId) => {
      await persistDeleteSubtopic(topicId, subtopicId);
      await Promise.all([updateTopics(), updateMarkers()]);
    },
  };
});
