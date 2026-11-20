export type GotoMessage = {
  type: 'GOTO_MARKER';
  id: string;
};

export type EditMarkerMessage = {
  type: 'EDIT_MARKER';
  id: string;
};

export type CancelMarkerEditMessage = {
  type: 'CANCEL_MARKER_EDIT';
};

export type MarkerSavedMessage = {
  type: 'MARKER_SAVED';
  id: string;
};

export type GotoResponse = {
  ok: boolean;
};

export type OpenSidePanelMessage = {
  type: 'OPEN_SIDE_PANEL';
};

export type ExtensionMessage = GotoMessage | EditMarkerMessage | CancelMarkerEditMessage | MarkerSavedMessage | OpenSidePanelMessage;
