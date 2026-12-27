import { copyText } from '../app/copyText.ts';
import { el } from '../app/dom.ts';
import { createIconButton } from './icons.ts';
import type { StudioPanelHost } from './types.ts';

let agentTokenVisible = false;

export function renderAgentPanel(host: StudioPanelHost, panelEl: HTMLElement): void {
  panelEl.hidden = !host.agentPanelOpen;
  if (!host.agentPanelOpen) return;

  panelEl.replaceChildren();
  const head = document.createElement('div');
  head.className = 'drawer-head';
  const headLeft = el('div', 'drawer-head-left');
  headLeft.appendChild(el('span', 'drawer-head-title', 'Agent Live Bridge'));
  const closeBtn = createIconButton('x', {
    title: 'Close Agent Bridge',
    className: 'icon-btn sm',
    iconSize: 14,
  });
  closeBtn.onclick = () => {
    host.agentPanelOpen = false;
    host.syncUi();
  };
  head.append(headLeft, closeBtn);

  const body = document.createElement('div');
  body.className = 'agent-panel-body';

  const STATUS_LABELS: Record<StudioPanelHost['liveStatus'], string> = {
    connected: 'Connected',
    disconnected: 'Disconnected',
    closed: 'Connection closed',
    error: 'Connection error',
  };
  const statusLine = document.createElement('div');
  statusLine.className = 'agent-status-line';
  statusLine.textContent = STATUS_LABELS[host.liveStatus];

  const urlRow = document.createElement('div');
  urlRow.className = 'agent-url-row';
  const urlInput = document.createElement('input');
  urlInput.id = 'agent-url-input';
  urlInput.type = agentTokenVisible ? 'text' : 'password';
  urlInput.autocomplete = 'off';
  urlInput.spellcheck = false;
  urlInput.value = host.agentUrlInput;
  urlInput.placeholder = 'ws://127.0.0.1:8787/?token=...';
  urlInput.onchange = () => {
    host.agentUrlInput = urlInput.value.trim();
  };

  const revealBtn = document.createElement('button');
  revealBtn.type = 'button';
  revealBtn.id = 'agent-token-toggle';
  revealBtn.className = 'solid';
  revealBtn.textContent = agentTokenVisible ? 'Hide' : 'Show';
  revealBtn.onclick = () => {
    host.agentUrlInput = urlInput.value.trim();
    agentTokenVisible = !agentTokenVisible;
    renderAgentPanel(host, panelEl);
  };

  const copyUrlBtn = document.createElement('button');
  copyUrlBtn.type = 'button';
  copyUrlBtn.id = 'agent-url-copy';
  copyUrlBtn.className = 'solid';
  copyUrlBtn.textContent = 'Copy';
  copyUrlBtn.onclick = () => void copyText(host, urlInput.value.trim(), 'Bridge URL copied');

  const connectBtn = document.createElement('button');
  connectBtn.id = 'agent-connect-btn';
  connectBtn.className = host.liveStatus === 'connected' ? 'solid' : 'primary';
  connectBtn.textContent = host.liveStatus === 'connected' ? 'Disconnect' : 'Connect';
  connectBtn.onclick = () => {
    host.agentUrlInput = urlInput.value.trim();
    if (host.liveStatus === 'connected') {
      host.disconnectLiveBridge();
    } else {
      try {
        host.connectLiveBridge(host.agentUrlInput);
      } catch (err) {
        host.showToast(err instanceof Error ? err.message : 'Invalid loopback WS URL');
      }
    }
  };
  urlRow.append(urlInput, revealBtn, copyUrlBtn, connectBtn);

  const toolsRow = document.createElement('div');
  toolsRow.className = 'pin-btn-row';
  const auditBtn = createIconButton('check-circle', {
    id: 'agent-audit-btn',
    label: 'Run Playability Audit',
    className: 'solid',
    iconSize: 13,
  });
  auditBtn.onclick = () => host.runInlineAudit();

  const undoTurnBtn = createIconButton('undo', {
    id: 'agent-undo-btn',
    label: 'Undo Turn',
    className: 'solid',
    iconSize: 13,
  });
  undoTurnBtn.disabled = host.store.getHistoryEntries().at(-1)?.origin !== 'agent';
  undoTurnBtn.onclick = () => host.undoLastAgentTurn();

  const followBtn = createIconButton('eye', {
    id: 'agent-follow-toggle',
    label: host.followAgentCamera ? 'Follow: On' : 'Follow: Off',
    className: host.followAgentCamera ? 'teal-on' : 'solid',
    iconSize: 13,
  });
  followBtn.onclick = () => {
    host.followAgentCamera = !host.followAgentCamera;
    host.syncUi();
  };

  const copyMcpBtn = createIconButton('copy', {
    id: 'agent-copy-mcp-btn',
    label: 'Copy MCP Config',
    className: 'solid',
    iconSize: 13,
  });
  copyMcpBtn.onclick = () => {
    copyMcpBtn.disabled = true;
    void import('../promptBuilder.ts')
      .then(({ buildMcpClientConfigJson }) => {
        const cfg = buildMcpClientConfigJson(host.agentUrlInput || 'ws://127.0.0.1:8787');
        host.mcpConfigPreview = cfg;
        host.markPromptBuilt('Generated MCP client JSON configuration');
        host.syncUi();
        return copyText(host, cfg, 'MCP client config copied');
      })
      .finally(() => {
        copyMcpBtn.disabled = false;
      });
  };
  toolsRow.append(auditBtn, undoTurnBtn, followBtn, copyMcpBtn);

  body.append(statusLine, urlRow, toolsRow);

  if (host.mcpConfigPreview) {
    const cfgBox = document.createElement('pre');
    cfgBox.id = 'agent-mcp-config-preview';
    cfgBox.className = 'agent-mcp-preview';
    cfgBox.textContent = host.mcpConfigPreview;
    body.appendChild(cfgBox);
  }

  if (host.auditSummary) {
    const auditBox = document.createElement('div');
    auditBox.id = 'agent-audit-result';
    auditBox.className = 'agent-audit-box';
    auditBox.textContent = host.auditSummary;
    body.appendChild(auditBox);
  }

  const history = host.store.getHistoryEntries();
  const logTitle = document.createElement('div');
  logTitle.className = 'insp-label';
  logTitle.textContent = history.length > 0 ? `Activity (${history.length})` : 'Activity';
  const logList = document.createElement('div');
  logList.id = 'agent-activity-log';
  logList.className = 'agent-log-list';
  if (history.length === 0 && host.agentLog.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'agent-log-empty';
    empty.textContent = 'No edits yet.';
    logList.appendChild(empty);
  } else {
    for (const h of [...history].reverse().slice(0, 12)) {
      const matchMeta = host.agentLog.find((a) => a.label === h.label);
      const row = document.createElement('button');
      row.className = 'agent-log-item';
      row.title = matchMeta?.nodeIds?.length ? 'Click to focus touched node(s)' : h.label;
      const tag = el('span', h.origin === 'agent' ? 'origin-tag is-agent' : 'origin-tag is-human', h.origin.toUpperCase());
      row.append(el('span', undefined, h.label), tag);
      row.onclick = () => {
        const ids = matchMeta?.nodeIds?.filter((id) => Boolean(host.store.activeDoc.nodes[id])) ?? [];
        if (ids.length > 0) {
          host.selectNodes(ids);
          const first = host.store.activeDoc.nodes[ids[0]!]!;
          host.renderer.focusOnNode(first);
          host.renderer.render(host.store.activeDoc, host.compileResult);
        }
      };
      logList.appendChild(row);
    }
  }

  body.append(logTitle, logList);
  panelEl.append(head, body);
}
