import type { FlatComponent, ItemRequirementSpec, NpcDialogueChoice, NpcDialogueNode } from '@astrolabe/core';
import { el } from '../app/dom.ts';
import type { StudioPanelHost } from './types.ts';

type NpcProfile = NonNullable<FlatComponent['npcProfile']>;

function exactItemId(spec?: ItemRequirementSpec): string {
  return spec?.matchMode === 'exact' ? (spec.itemId ?? '') : '';
}

function makeExactItem(rawId: string): ItemRequirementSpec | undefined {
  const id = rawId.trim();
  if (!id) return undefined;
  return { matchMode: 'exact', itemId: id, consume: true, label: id };
}

function makeLabeledInput(
  label: string,
  value: string,
  placeholder: string,
  onCommit: (next: string) => void,
  className?: string,
): HTMLElement {
  const wrap = el('label', className ? `npc-tree-field ${className}` : 'npc-tree-field');
  wrap.appendChild(el('span', 'field-label', label));
  const inp = document.createElement('input');
  inp.type = 'text';
  inp.value = value;
  inp.placeholder = placeholder;
  inp.onchange = () => onCommit(inp.value.trim());
  wrap.appendChild(inp);
  return wrap;
}

/** Builds the Branching Dialogue Tree editor mounted inside the NPC Profile Inspector section. */
export function buildNpcDialogueTreeControls(
  host: StudioPanelHost,
  getLatestNpc: () => NpcProfile,
  updateNpc: (patch: Partial<NpcProfile>, msg: string) => void,
): HTMLElement {
  const wrap = el('div', 'npc-tree-wrap');
  const getNodes = (): NpcDialogueNode[] =>
    (getLatestNpc().dialogueNodes ?? []).map((n) => ({
      id: n.id,
      text: n.text,
      choices: n.choices.map((c) => ({ ...c })),
    }));

  const nodes = getNodes();
  wrap.appendChild(el('div', 'vec3-group-label', `Branching Dialogue Tree (${nodes.length} nodes)`));
  const listEl = el('div', 'npc-tree-list');

  const allIds = nodes.map((n) => n.id);
  nodes.forEach((node, ni) => {
    const card = el('div', 'npc-tree-card');
    card.dataset.dialogueNodeId = node.id;

    const head = el('div', 'npc-tree-card-head');
    const idIn = document.createElement('input');
    idIn.type = 'text';
    idIn.className = 'npc-tree-id-input';
    idIn.value = node.id;
    idIn.setAttribute('aria-label', `Dialogue node ID ${node.id}`);
    idIn.onchange = () => {
      const nextId = idIn.value.trim();
      if (!nextId) {
        idIn.value = node.id;
        return;
      }
      const nextNodes = getNodes();
      if (nextNodes.some((n, i) => i !== ni && n.id === nextId)) {
        idIn.value = nextNodes[ni]!.id;
        host.showToast(`Another dialogue node already uses the ID '${nextId}'.`, 'warn');
        return;
      }
      const oldId = nextNodes[ni]!.id;
      nextNodes[ni]!.id = nextId;
      for (const dn of nextNodes) {
        for (const ch of dn.choices) {
          if (ch.nextNodeId === oldId) ch.nextNodeId = nextId;
        }
      }
      updateNpc({ dialogueNodes: nextNodes }, 'Rename dialogue node');
      host.syncUi();
    };
    const rmBtn = document.createElement('button');
    rmBtn.type = 'button';
    rmBtn.className = 'solid mini-btn';
    rmBtn.textContent = 'Remove';
    rmBtn.onclick = () => {
      const nextNodes = getNodes();
      const [removed] = nextNodes.splice(ni, 1);
      let cleared = 0;
      if (removed && !nextNodes.some((n) => n.id === removed.id)) {
        for (const choice of nextNodes.flatMap((n) => n.choices)) {
          if (choice.nextNodeId !== removed.id) continue;
          delete choice.nextNodeId;
          cleared++;
        }
      }
      if (cleared > 0) host.showToast(`Choices that led to '${removed!.id}' now end the conversation (${cleared}).`);
      updateNpc({ dialogueNodes: nextNodes.length > 0 ? nextNodes : undefined }, 'Remove dialogue node');
      host.syncUi();
    };
    head.append(el('span', 'field-label', ni === 0 ? 'Root' : `Node ${ni + 1}`), idIn, rmBtn);

    const textArea = document.createElement('textarea');
    textArea.rows = 2;
    textArea.className = 'npc-tree-text';
    textArea.placeholder = 'Speaker text shown in Walk Mode dialogue...';
    textArea.value = node.text;
    textArea.onchange = () => {
      const nextNodes = getNodes();
      if (!nextNodes[ni]) return;
      nextNodes[ni]!.text = textArea.value;
      updateNpc({ dialogueNodes: nextNodes }, 'Edit dialogue node text');
    };

    const choicesBox = el('div', 'npc-tree-choices');
    node.choices.forEach((choice, ci) => {
      const cCard = el('div', 'npc-tree-choice');
      cCard.dataset.dialogueChoiceIdx = String(ci);

      const cHead = el('div', 'npc-tree-choice-head');
      const lblIn = document.createElement('input');
      lblIn.type = 'text';
      lblIn.className = 'npc-tree-choice-label';
      lblIn.placeholder = 'Choice text...';
      lblIn.value = choice.label;
      lblIn.onchange = () => {
        const nextNodes = getNodes();
        const target = nextNodes[ni]?.choices[ci];
        if (!target) return;
        target.label = lblIn.value;
        updateNpc({ dialogueNodes: nextNodes }, 'Edit dialogue choice label');
      };
      const rmChoice = document.createElement('button');
      rmChoice.type = 'button';
      rmChoice.className = 'solid mini-btn';
      rmChoice.textContent = '×';
      rmChoice.setAttribute('aria-label', `Remove choice ${ci + 1}`);
      rmChoice.onclick = () => {
        const nextNodes = getNodes();
        nextNodes[ni]?.choices.splice(ci, 1);
        updateNpc({ dialogueNodes: nextNodes }, 'Remove dialogue choice');
        host.syncUi();
      };
      cHead.append(el('span', 'npc-tree-num', `[${ci + 1}]`), lblIn, rmChoice);

      const patchChoice = (mut: (ch: NpcDialogueChoice) => void, msg: string) => {
        const nextNodes = getNodes();
        const target = nextNodes[ni]?.choices[ci];
        if (!target) return;
        mut(target);
        updateNpc({ dialogueNodes: nextNodes }, msg);
      };

      const nextRow = el('label', 'npc-tree-field');
      nextRow.appendChild(el('span', 'field-label', 'Next'));
      const nextSel = document.createElement('select');
      const endOpt = document.createElement('option');
      endOpt.value = '';
      endOpt.textContent = '(End conversation)';
      if (!choice.nextNodeId) endOpt.selected = true;
      nextSel.appendChild(endOpt);
      for (const id of allIds) {
        const opt = document.createElement('option');
        opt.value = id;
        opt.textContent = id;
        if (choice.nextNodeId === id) opt.selected = true;
        nextSel.appendChild(opt);
      }
      nextSel.onchange = () => {
        patchChoice((ch) => {
          ch.nextNodeId = nextSel.value || undefined;
        }, 'Set dialogue choice target');
      };
      nextRow.appendChild(nextSel);

      const grid = el('div', 'npc-tree-grid');
      grid.append(
        makeLabeledInput('Req Key', choice.whenKeyId ?? '', 'key-id', (v) => patchChoice((ch) => { ch.whenKeyId = v || undefined; }, 'Edit dialogue key condition')),
        makeLabeledInput('Req Beat', choice.whenBeatId ?? '', 'beat-id', (v) => patchChoice((ch) => { ch.whenBeatId = v || undefined; }, 'Edit dialogue beat condition')),
        makeLabeledInput('Req Item', exactItemId(choice.whenItem), 'item-id', (v) => patchChoice((ch) => { ch.whenItem = makeExactItem(v); }, 'Edit dialogue item condition')),
        makeLabeledInput('Grant Key', choice.grantKeyId ?? '', 'key-id', (v) => patchChoice((ch) => { ch.grantKeyId = v || undefined; }, 'Edit dialogue grant key')),
        makeLabeledInput('Complete', choice.completeBeatId ?? '', 'beat-id', (v) => patchChoice((ch) => { ch.completeBeatId = v || undefined; }, 'Edit dialogue beat effect')),
        makeLabeledInput('Take Item', exactItemId(choice.takeItem), 'item-id', (v) => patchChoice((ch) => { ch.takeItem = makeExactItem(v); }, 'Edit dialogue take item')),
        makeLabeledInput('Give Item', exactItemId(choice.grantItem), 'item-id', (v) => patchChoice((ch) => { ch.grantItem = makeExactItem(v); }, 'Edit dialogue grant item')),
      );

      cCard.append(cHead, nextRow, grid);
      choicesBox.appendChild(cCard);
    });

    const addChoiceBtn = document.createElement('button');
    addChoiceBtn.type = 'button';
    addChoiceBtn.className = 'solid mini-btn';
    addChoiceBtn.textContent = 'Add Choice';
    addChoiceBtn.onclick = () => {
      const nextNodes = getNodes();
      nextNodes[ni]?.choices.push({ label: 'Continue' });
      updateNpc({ dialogueNodes: nextNodes }, 'Add dialogue choice');
      host.syncUi();
    };

    card.append(head, textArea, choicesBox, addChoiceBtn);
    listEl.appendChild(card);
  });

  const addNodeBtn = document.createElement('button');
  addNodeBtn.type = 'button';
  addNodeBtn.id = 'npc-add-dialogue-node-btn';
  addNodeBtn.className = 'solid teal-on';
  addNodeBtn.textContent = 'Add Dialogue Node';
  addNodeBtn.onclick = () => {
    const nextNodes = getNodes();
    let idx = nextNodes.length + 1;
    let id = idx === 1 ? 'start' : `node-${idx}`;
    while (nextNodes.some((n) => n.id === id)) id = `node-${++idx}`;
    nextNodes.push({ id, text: '', choices: [{ label: 'Farewell.' }] });
    updateNpc({ dialogueNodes: nextNodes }, 'Add dialogue node');
    host.syncUi();
  };

  wrap.append(listEl, addNodeBtn);
  return wrap;
}
