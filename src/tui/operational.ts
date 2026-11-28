import { readOperationalReadModel, type OperationalReadModel, type OperationalStoreSelection } from '../services/operational-read-model';
import { renderOperationalDocument } from '../services/operational-render';
import { divider, fit } from './layout';
import { renderMarkdownDocument } from './markdown';
import { decodeTuiInput, type TuiTerminalInput, type TuiTerminalOutput } from './terminal';
import { tuiFg, type TuiThemeName } from './theme';

export type OperationalTuiView = 'BOARD' | 'TASK' | 'HANDOFF' | 'EVIDENCE';
const VIEWS: OperationalTuiView[] = ['BOARD', 'TASK', 'HANDOFF', 'EVIDENCE'];

export interface OperationalTuiOptions {
  width?: number;
  height?: number;
  theme?: TuiThemeName;
  view?: OperationalTuiView;
  selectedIndex?: number;
  scroll?: number;
}

/** Final Board and selected task always come from the same read transaction. */
export function loadOperationalTuiModel(projectRoot: string, selection: OperationalStoreSelection, taskId?: string): OperationalReadModel {
  const model = readOperationalReadModel(projectRoot, { ...selection, taskId, limit: 100 });
  if (taskId || !model.ok || !model.inspection?.tasks.length) return model;
  return readOperationalReadModel(projectRoot, { ...selection, taskId: model.inspection.tasks[0].identity.id, limit: 100 });
}

export function renderOperationalTuiSnapshot(model: OperationalReadModel, options: OperationalTuiOptions = {}) {
  const width = Math.min(300, Math.max(20, Math.floor(options.width ?? 100)));
  const height = Math.min(120, Math.max(10, Math.floor(options.height ?? 32)));
  const view = options.view ?? 'BOARD';
  const tasks = model.inspection?.tasks ?? [];
  const selected = tasks[options.selectedIndex ?? Math.max(0, tasks.findIndex((task) => task.identity.id === (model.snapshot ?? model.historical)?.identity.id))];
  const displayed = view === 'BOARD' ? selected : model.snapshot ?? model.historical;
  const theme = options.theme ?? 'none';
  const header = [
    `HADARA Work Console | READ ONLY | ${model.authority === 'project' ? 'PROJECT STORE' : 'DEVELOPMENT STORE'}`,
    `${model.store?.projectId ?? 'Store unavailable'} | Snapshot ${model.inspection?.commitSequence ?? '?'} | Public view`,
    `[1] BOARD  [2] TASK  [3] HANDOFF  [4] EVIDENCE | ${view}`,
    displayed ? `${displayed.identity.alias} | revision ${displayed.contentRevision.revision} | ${displayed.lifecycle.recordedStatus}` : 'No selected capsule',
    divider(width)
  ];
  let content: string[];
  if (!model.ok) {
    content = ['The selected store could not be read. No legacy fallback was attempted.',
      ...model.issues.map((issue) => `${issue.code}: ${issue.message}`)];
  } else if (view === 'BOARD') {
    content = [
      `Capsules ${tasks.length}/${model.inspection?.taskCount ?? 0}${model.inspection?.truncated ? ' (bounded list; use --task for a specific capsule)' : ''}`,
      ...tasks.map((task, index) => `${task === selected ? '>' : ' '} ${task.identity.alias ?? task.identity.id} | r${task.contentRevision.revision} | ${task.lifecycle.recordedStatus} | ${task.title}`),
      ...(tasks.length === 0 ? ['No capsules in this store.'] : []),
      ...model.issues.map((issue) => `${issue.code}: ${issue.message}`)
    ];
  } else if (!model.snapshot && !model.historical) {
    content = ['Select a capsule on the Board to inspect its generated documents.'];
  } else {
    content = renderMarkdownDocument(terminalText(renderOperationalDocument(model, view).content), width);
  }
  const bodyHeight = height - header.length - 2;
  const maxScroll = Math.max(0, content.length - bodyHeight);
  const selectionScroll = view === 'BOARD' ? Math.max(0, (options.selectedIndex ?? 0) - bodyHeight + 2) : 0;
  const scroll = Math.min(maxScroll, Math.max(0, options.scroll ?? selectionScroll));
  const body = content.slice(scroll, scroll + bodyHeight);
  const footer = ['[arrows] select/scroll  [Enter] open  [Tab] views  [r] refresh  [q] quit',
    `${model.ok ? 'Read-only; no domain writes' : 'READ FAILED'} | ${scroll + 1}-${Math.min(scroll + bodyHeight, content.length)}/${content.length}`];
  const lines = [...header, ...body, ...Array.from({ length: Math.max(0, bodyHeight - body.length) }, () => ''), ...footer]
    .map((line) => fit(terminalText(line).replace(/\n/g, ' '), width));
  lines[0] = tuiFg(theme, 'gold', lines[0]);
  return { schemaVersion: 'hadara.tui.store.snapshot.v1' as const, command: 'tui.snapshot' as const, ok: model.ok,
    authority: model.authority, domainWrites: false as const, readEffects: model.readEffects,
    view, text: lines.join('\n') + '\n', readModel: model, maxScroll, scroll };
}

/** Stored prose never supplies terminal control bytes (CSI, OSC, DCS, or C1). */
function terminalText(value: string): string {
  return value.replace(/\r\n?/g, '\n').replace(/\t/g, '  ').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '');
}

export interface OperationalTuiSessionOptions extends OperationalTuiOptions {
  projectRoot: string;
  selection: OperationalStoreSelection;
  taskId?: string;
  input: TuiTerminalInput;
  output: TuiTerminalOutput;
  onStop?: () => void;
}

/** A DB session has no legacy task reader, cache writer, worker, or mutation route. */
export class OperationalTuiSession {
  private model: OperationalReadModel;
  private view: OperationalTuiView;
  private selectedIndex = 0;
  private scroll = 0;
  private running = false;
  private rawMode = false;
  private readonly onData = (chunk: Buffer | string): void => {
    for (const key of decodeTuiInput(chunk)) { if (this.running) this.handleKey(key); }
  };
  private readonly onResize = (): void => { if (this.running) this.render(); };

  constructor(private readonly options: OperationalTuiSessionOptions) {
    this.model = loadOperationalTuiModel(options.projectRoot, options.selection, options.taskId);
    this.view = options.view ?? (options.taskId ? 'TASK' : 'BOARD');
    this.reconcileSelection();
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    if (this.options.input.isTTY && this.options.input.setRawMode) {
      this.options.input.setRawMode(true); this.rawMode = true;
    }
    this.options.input.on('data', this.onData);
    this.options.output.on('resize', this.onResize);
    this.options.input.resume();
    this.options.output.write('\x1b[?25l');
    this.render();
  }

  stop(): void {
    if (!this.running) return;
    this.running = false;
    this.options.input.off('data', this.onData);
    this.options.output.off('resize', this.onResize);
    if (this.rawMode) this.options.input.setRawMode?.(false);
    this.rawMode = false;
    this.options.input.pause();
    this.options.output.write('\x1b[?25h');
    this.options.onStop?.();
  }

  getModel(): OperationalReadModel { return this.model; }

  handleKey(key: string): void {
    if (!this.running) return;
    if (key === 'q' || key === 'ctrl-c') { this.stop(); return; }
    const rows = this.model.inspection?.tasks ?? [];
    const taskId = rows[this.selectedIndex]?.identity.id ?? (this.model.snapshot ?? this.model.historical)?.identity.id ?? this.options.taskId;
    if (key === 'r' || (key === 'enter' && this.view === 'BOARD')) {
      this.model = loadOperationalTuiModel(this.options.projectRoot, this.options.selection, taskId);
      this.reconcileSelection();
      if (key === 'enter') this.view = 'TASK';
      this.scroll = 0;
    } else if (VIEWS[Number(key) - 1] || ['tab', 'right', 'left', 'shift-tab'].includes(key)) {
      const next = VIEWS[Number(key) - 1] ?? VIEWS[(VIEWS.indexOf(this.view) + (key === 'left' || key === 'shift-tab' ? 3 : 1)) % VIEWS.length];
      if (this.view === 'BOARD' && next !== 'BOARD' && taskId !== (this.model.snapshot ?? this.model.historical)?.identity.id) {
        this.model = loadOperationalTuiModel(this.options.projectRoot, this.options.selection, taskId);
        this.reconcileSelection();
      }
      this.view = next; this.scroll = 0;
    } else if (this.view === 'BOARD') {
      if (key === 'up') this.selectedIndex = Math.max(0, this.selectedIndex - 1);
      if (key === 'down') this.selectedIndex = Math.min(Math.max(0, rows.length - 1), this.selectedIndex + 1);
      if (key === 'home') this.selectedIndex = 0;
      if (key === 'end') this.selectedIndex = Math.max(0, rows.length - 1);
    } else {
      if (key === 'up') this.scroll = Math.max(0, this.scroll - 1);
      if (key === 'down') this.scroll += 1;
      if (key === 'pageup') this.scroll = Math.max(0, this.scroll - 8);
      if (key === 'pagedown') this.scroll += 8;
      if (key === 'home') this.scroll = 0;
      if (key === 'end') this.scroll = Number.MAX_SAFE_INTEGER;
    }
    this.render();
  }

  private reconcileSelection(): void {
    this.selectedIndex = Math.max(0, this.model.inspection?.tasks.findIndex((task) => task.identity.id === (this.model.snapshot ?? this.model.historical)?.identity.id) ?? 0);
  }

  private render(): void {
    const report = renderOperationalTuiSnapshot(this.model, { ...this.options,
      width: this.options.width ?? this.options.output.columns, height: this.options.height ?? this.options.output.rows,
      view: this.view, selectedIndex: this.selectedIndex, ...(this.view === 'BOARD' ? {} : { scroll: this.scroll }) });
    this.scroll = report.scroll;
    this.options.output.write('\x1b[H\x1b[2J' + report.text);
  }
}
