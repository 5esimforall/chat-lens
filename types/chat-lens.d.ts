export type MessageKind = "chat" | "roll" | "usage" | "notice";

export type AudienceMode = "public" | "gm" | "blind" | "self" | "whisper";

export type AudienceFilter = "all" | "nonpublic" | "gm" | "blind" | "whisper";

export type MessageStyle = "other" | "ooc" | "ic" | "emote";

export interface RecordEnvironment {
  systemId: string;
  user: (id: string) => { name: string } | undefined;
  gmIds: string[];
  textOf: (html: string) => string;
  unknownUser: string;
}

export interface RawChatMessage {
  id: string;
  timestamp?: number;
  style?: number;
  alias?: string | null;
  isRoll?: boolean;
  isContentVisible?: boolean;
  blind?: boolean;
  whisper?: ReadonlyArray<string | null> | null;
  flavor?: string | null;
  content?: string | null;
  author?: { id?: string | null; name?: string | null } | null;
  speaker?: {
    actor?: string | null;
    token?: string | null;
    scene?: string | null;
    alias?: string | null;
  } | null;
  speakerActor?: { name?: string | null } | null;
  rolls?: ReadonlyArray<{ formula?: unknown; total?: unknown }> | null;
  flags?: Record<string, Record<string, unknown> | undefined> | null;
}

export interface ChatMessageLike extends Omit<RawChatMessage, "id"> {
  id: string | null;
  visible?: boolean;
  _stats?: { modifiedTime?: number | null } | null;
}

export interface MessageAudience {
  mode: AudienceMode;
  recipients: Array<{ id: string; name: string | null }>;
}

export interface MessageRecord {
  id: string;
  timestamp: number;
  kind: MessageKind;
  style: MessageStyle;
  alias: string;
  author: { id: string | null; name: string };
  speaker: { actor: string | null; token: string | null; scene: string | null; alias: string | null };
  actorName: string | null;
  audience: MessageAudience;
  contentVisible: boolean;
  rolls: Array<{ formula: string; total: number | null }>;
  flagScopes: string[];
  text: string;
  signature: string | null;
  haystack: string;
}

export interface LensState {
  kinds: Set<MessageKind>;
  excludeNotice: boolean;
  query: string;
  audience: AudienceFilter;
  merge: boolean;
  expanded: Set<string>;
}

export interface PeerJumpAction {
  peerId: "rule-lens" | "event-trace" | "runtime-monitor";
  label: string;
  icon: string;
  payload: Record<string, string>;
}

export interface PeerEnvironment {
  systemId: string;
  isModuleActive: (id: string) => boolean;
  hasModule: (id: string) => boolean;
  getPeerApi: (id: string) => { open?: (payload: Record<string, string>) => unknown } | null | undefined;
}

export interface RepeatGroup {
  signature: string;
  ids: string[];
  first: number;
  last: number;
  latestId: string;
}

export interface LensEntry {
  shown: boolean;
  group: RepeatGroup | null;
  collapsed: boolean;
}

export interface LensModel {
  entries: Map<string, LensEntry>;
  counts: Record<string, number>;
  total: number;
  matched: number;
  shown: number;
  merged: number;
}

export interface ChatLensModel {
  list: MessageRecord[];
  records: Map<string, MessageRecord>;
  index: Map<string, number>;
  repeats: Map<string, RepeatGroup>;
  lens: LensModel;
}

export interface ChatClock {
  clock: (ts: number) => string;
  full: (ts: number) => string;
  section: (ts: number) => string;
  day: (ts: number) => string;
  iso: (ts: number) => string;
}
