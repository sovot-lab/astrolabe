export interface DfuQrcDiagnostic {
  severity: 'error' | 'warn';
  line: number;
  code: string;
  message: string;
}

export interface DfuQrcValidationResult {
  ok: boolean;
  errors: DfuQrcDiagnostic[];
  warnings: DfuQrcDiagnostic[];
  symbols: { messages: number[]; variables: string[]; tasks: string[] };
}

/** Quest symbols and the authored nodes they stand for. The companion mod joins them in the running game. */
export interface DfuQuestLinks {
  foes: Array<{ nodeId: string; symbol: string }>;
  people: Array<{ nodeId: string; symbol: string }>;
  /** Rules whose text or items the quest handles; `delivery` marks an exact item handed to an NPC. */
  rules: Array<{ nodeId: string; task: string; delivery: boolean }>;
}

export interface DfuQrcGenerationResult {
  questId: string;
  /** Row name of the authored dungeon in the DFU places table. */
  placeName: string;
  links: DfuQuestLinks;
  filePath: string;
  source: string;
  messageCount: number;
  symbolCount: number;
  warnings: DfuQrcDiagnostic[];
  /** Node ids of script rules that have no DFU quest trigger. */
  omittedRules: string[];
}

export interface DfuQrcValidateOptions {
  /** Hand-written quests may use any DFU action, so unlisted actions and symbols become warnings. */
  userAuthored?: boolean;
}
