import type { JSONSchema7, JSONSchema7Object } from "json-schema";

declare global {
  interface Window {
    Yancy: {
      base?: string;
      allowOrigins?: Array<string | RegExp>;
      editorPort?: MessagePort;
    };
  }
}

type YancyExtra = {
  "x-id-field"?: string | Array<string>;
  "x-list-columns"?: Array<string>;
  "x-view-url"?: string;
  "x-view-item-url"?: string;
  "x-html-field"?: string;
  "x-hidden"?: boolean;
  "x-foreign-key"?: string;
  "x-display-field"?: string;
  "x-order"?: number;
  "x-mime-type"?: string | Array<string>;
  properties?: { [key: string]: YancySchema };
  items?: YancySchema;
};
export type YancySchema = Omit<JSONSchema7, "properties", "items"> & YancyExtra;

export type YancyListQuery = {
  $page?: number;
  $limit?: number;
  $order_by?: string;
  [key: string]: string;
};

export type YancyIframeMessage = {
  version?: number;
  name: string;
  location: string;
};
export type YancyReadyMessage = YancyIframeMessage & {
  name: "ready";
  title: string;
  areas: Array<{ name: string; index: number }>;
};
export type YancyAreaFocusMessage = {
  name: "focus_area";
  index: number;
};
export type YancyNotFoundMessage = YancyIframeMessage & {
  name: "not_found";
};
export type YancyBlock = {
  block_id?: number | string;
  name: string;
  path: string;
  content: string;
};
export type YancyInputMessage = {
  name: "input";
  block: YancyBlock;
  revision: number;
};
export type YancySaveStateMessage = {
  name: "save_state";
  dirty: boolean;
  revision: number;
};
export type YancyCanNavigateMessage = {
  name: "can_navigate";
  requestId: number;
};
export type YancyNavigationStateMessage = {
  name: "navigation_state";
  requestId: number;
  dirty: boolean;
};
export type YancyNavigationBlockedMessage = {
  name: "navigation_blocked";
};
export type YancyEditMessage = YancyIframeMessage & {
  name: "edit";
  schema: any;
};
export type YancyEnableMessage = YancyIframeMessage & {
  name: "enable";
  storage: string;
  /** The Skeleton theme of the editor page, so the iframe toolbar matches. */
  theme?: string;
};
export type YancyNode = [string, { [key: string]: any }?];
export type YancyFocusMessage = YancyIframeMessage & {
  name: "focus";
  stack: YancyNode[];
  marks: string[];
};
export type YancyCommand = string | [string, ...any];
export type YancyCommandMessage = YancyIframeMessage & {
  name: "command";
  command: YancyCommand | YancyCommand[];
};
export type YancyUpdateMessage = YancyIframeMessage & {
  name: "update";
  block?: YancyBlock;
};

export type Page = {
  page_id: number;
  name: string;
  pattern: string;
  title: string;
  template: string;
  layout: string;
  method: string;
  schema?: string;
  params: string | { [key: string]: any };
};
