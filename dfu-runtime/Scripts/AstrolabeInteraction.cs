using System;
using System.Collections.Generic;
using DaggerfallWorkshop;
using DaggerfallWorkshop.Game;
using DaggerfallWorkshop.Game.UserInterfaceWindows;
using UnityEngine;

namespace AstrolabeRuntime
{
    /// <summary>What the player walks into, clicks, and talks to.</summary>
    public sealed partial class AstrolabeRuntimeMod
    {
        private enum TalkStep
        {
            None,
            ShowText,
            ShowChoices,
            AwaitChoice
        }

        private readonly HashSet<string> firedTriggers = new HashSet<string>(StringComparer.Ordinal);
        private readonly HashSet<string> gatedTriggers = new HashSet<string>(StringComparer.Ordinal);
        private readonly Dictionary<string, float> trapCooldowns = new Dictionary<string, float>(StringComparer.Ordinal);
        private AstrolabeNpcEntry talkNpc;
        private AstrolabeNpcDialogueNode talkNode;
        private TalkStep talkStep;

        /// <summary>Fires the trigger volumes that contain the player's feet, with the same tolerances as Walk Mode.</summary>
        private void UpdateTriggers(Vector3 feet, float deltaTime)
        {
            if (triggers == null || triggers.triggers == null)
            {
                return;
            }

            for (int i = 0; i < triggers.triggers.Length; i++)
            {
                AstrolabeTrigger trigger = triggers.triggers[i];
                if (trigger == null || string.IsNullOrEmpty(trigger.nodeId) || trigger.action == null)
                {
                    continue;
                }

                bool repeats = IsTrap(trigger) && trigger.action.duration > 0f;
                float cooldown;
                if (repeats && trapCooldowns.TryGetValue(trigger.nodeId, out cooldown) && cooldown > 0f)
                {
                    trapCooldowns[trigger.nodeId] = cooldown - deltaTime;
                    continue;
                }

                if (!repeats && firedTriggers.Contains(trigger.nodeId))
                {
                    continue;
                }

                if (!InsideTrigger(trigger, feet))
                {
                    gatedTriggers.Remove(trigger.nodeId);
                    continue;
                }

                FireTrigger(trigger, repeats);
            }
        }

        private static bool IsTrap(AstrolabeTrigger trigger)
        {
            return string.Equals(trigger.action.kind, "trap", StringComparison.Ordinal);
        }

        private static bool InsideTrigger(AstrolabeTrigger trigger, Vector3 feet)
        {
            Vector3 d = feet - trigger.parsedPosition;
            if (string.Equals(trigger.shape, "sphere", StringComparison.Ordinal))
            {
                return d.magnitude <= trigger.radius + 0.4f;
            }

            return Mathf.Abs(d.y) <= Mathf.Max(1.8f, trigger.parsedHalfExtents.y + 0.6f) &&
                Mathf.Abs(d.x) <= trigger.parsedHalfExtents.x + 0.4f &&
                Mathf.Abs(d.z) <= trigger.parsedHalfExtents.z + 0.4f;
        }

        private void FireTrigger(AstrolabeTrigger trigger, bool repeats)
        {
            AstrolabePortalLink portal = string.Equals(trigger.action.kind, "portal", StringComparison.Ordinal) ? FindPortal(trigger.action.targetNodeId) : null;
            string neededKey = !string.IsNullOrEmpty(trigger.requiredKeyId) && !scriptRunner.HasKey(trigger.requiredKeyId) ? trigger.requiredKeyId
                : portal != null && !string.IsNullOrEmpty(portal.lockKeyId) && !scriptRunner.HasKey(portal.lockKeyId) ? portal.lockKeyId : null;
            if (neededKey != null)
            {
                if (gatedTriggers.Add(trigger.nodeId))
                {
                    HandleDisplayMessage("Requires key '" + neededKey + "'.");
                }

                return;
            }

            if (repeats)
            {
                trapCooldowns[trigger.nodeId] = Mathf.Max(1f, trigger.action.duration);
            }
            else
            {
                firedTriggers.Add(trigger.nodeId);
            }

            HandleDisplayMessage(trigger.action.message);
            if (IsTrap(trigger))
            {
                GameManager.Instance.PlayerEntity.DecreaseHealth(Mathf.Max(1, Mathf.RoundToInt(Mathf.Abs(trigger.action.magnitude))));
            }
            else if (string.Equals(trigger.action.kind, "door", StringComparison.Ordinal))
            {
                HandleActivateTarget(trigger.action.targetNodeId);
            }
            else if (portal != null)
            {
                ReachPortal(portal);
            }

            scriptRunner.RaiseEvent("onEnter", trigger.nodeId);
        }

        private AstrolabePortalLink FindPortal(string nodeId)
        {
            if (stageLinks != null && stageLinks.portals != null)
            {
                foreach (AstrolabePortalLink portal in stageLinks.portals)
                {
                    if (portal != null && string.Equals(portal.nodeId, nodeId, StringComparison.Ordinal))
                    {
                        return portal;
                    }
                }
            }

            return null;
        }

        /// <summary>
        /// Watches DFU's activate input and mirrors PlayerActivate's center ray; DFU's own activation still runs.
        /// </summary>
        private void UpdateActivationInput()
        {
            GameManager gm = GameManager.Instance;
            if (talkStep != TalkStep.None || gm.MainCamera == null || !InputManager.Instance.ActionComplete(InputManager.Actions.ActivateCenterObject))
            {
                return;
            }

            Camera cam = gm.MainCamera;
            Ray ray = gm.PlayerMouseLook != null && gm.PlayerMouseLook.cursorActive
                ? cam.ScreenPointToRay(Input.mousePosition)
                : new Ray(cam.transform.position, cam.transform.forward);
            int playerLayerMask = ~(1 << LayerMask.NameToLayer("Player"));
            RaycastHit hit;
            bool hasHit = Physics.Raycast(ray, out hit, PlayerActivate.DefaultActivationDistance, playerLayerMask);

            string best = null;
            float bestDistance = float.MaxValue;
            foreach (string nodeId in InteractNodeIds())
            {
                float distance = InteractDistance(nodeId, ray, hasHit, hit);
                if (distance < bestDistance)
                {
                    best = nodeId;
                    bestDistance = distance;
                }
            }

            if (best != null)
            {
                Interact(best);
            }
        }

        private void Interact(string nodeId)
        {
            bool questSpeaks = ClickQuestPerson(nodeId);
            scriptRunner.RaiseEvent("onInteract", nodeId);
            ShowNpcLines(nodeId, questSpeaks);
        }

        /// <summary>Distance along the ray to a node, or MaxValue when the ray misses it.</summary>
        private float InteractDistance(string nodeId, Ray ray, bool hasHit, RaycastHit hit)
        {
            if (string.IsNullOrEmpty(nodeId))
            {
                return float.MaxValue;
            }

            GameObject bound = FindBoundTarget(nodeId);
            if (bound != null && bound.activeInHierarchy)
            {
                if (hasHit && (hit.transform == bound.transform || hit.transform.IsChildOf(bound.transform)))
                {
                    return hit.distance;
                }

                // Most sprites have no collider, so the ray is tested against what is drawn, unless a wall is closer.
                Renderer drawn = bound.GetComponent<Collider>() == null ? bound.GetComponentInChildren<Renderer>() : null;
                float reach = hasHit ? hit.distance : PlayerActivate.DefaultActivationDistance;
                float distance;
                return drawn != null && drawn.bounds.IntersectRay(ray, out distance) && distance <= reach ? distance : float.MaxValue;
            }

            // Daggerfall Unity merges plain models into one mesh, so those nodes are found by where the ray lands.
            AstrolabeBindingHint hint;
            if (hasHit && !encounterIds.Contains(nodeId) && bindingHints.TryGetValue(nodeId, out hint) && hint.hasPosition &&
                Vector3.Distance(dungeonRoot.InverseTransformPoint(hit.point), hint.position) <= AstrolabeRuntimeConstants.BindingToleranceMeters)
            {
                return hit.distance;
            }

            return float.MaxValue;
        }

        private IEnumerable<string> InteractNodeIds()
        {
            if (scriptRules != null && scriptRules.rules != null)
            {
                for (int i = 0; i < scriptRules.rules.Length; i++)
                {
                    AstrolabeScriptRule rule = scriptRules.rules[i];
                    if (rule != null && string.Equals(rule.triggerEvent, "onInteract", StringComparison.Ordinal))
                    {
                        // A rule without a source still listens to clicks on its own node.
                        yield return AstrolabeScriptRunner.RuleSource(rule) ?? rule.nodeId;
                    }
                }
            }

            foreach (string npcId in npcLookup.Keys)
            {
                yield return npcId;
            }
        }

        /// <summary>
        /// Starts an NPC's dialogue tree. An NPC without one says its lines, preferring the first conditional block
        /// whose key, beat, or kill condition holds. When the quest has just shown the same text, only replies follow.
        /// </summary>
        public void ShowNpcLines(string nodeId, bool alreadySaid = false)
        {
            AstrolabeNpcEntry npc;
            if (string.IsNullOrEmpty(nodeId) || !npcLookup.TryGetValue(nodeId, out npc))
            {
                return;
            }

            if (npc.dialogueNodes != null && npc.dialogueNodes.Length > 0 && npc.dialogueNodes[0] != null)
            {
                talkNpc = npc;
                talkNode = npc.dialogueNodes[0];
                // The quest shows the plain lines when there are any, and otherwise the first text of the tree.
                bool treeSaid = alreadySaid && string.Join(string.Empty, npc.lines ?? new string[0]).Length == 0;
                talkStep = treeSaid ? TalkStep.ShowChoices : TalkStep.ShowText;
                return;
            }

            string[] lines = npc.lines;
            if (npc.conditionalLines != null)
            {
                for (int i = 0; i < npc.conditionalLines.Length; i++)
                {
                    AstrolabeNpcConditionalLine c = npc.conditionalLines[i];
                    if (c == null || c.lines == null || c.lines.Length == 0)
                    {
                        continue;
                    }

                    bool keyOk = string.IsNullOrEmpty(c.whenKeyId) || scriptRunner.HasKey(c.whenKeyId);
                    bool beatOk = string.IsNullOrEmpty(c.whenBeatId) || scriptRunner.IsBeatComplete(c.whenBeatId);
                    bool killedOk = string.IsNullOrEmpty(c.whenKilledId) || scriptRunner.HasKilled(c.whenKilledId);
                    if (keyOk && beatOk && killedOk)
                    {
                        lines = c.lines;
                        alreadySaid = false;
                        break;
                    }
                }
            }

            for (int i = 0; !alreadySaid && lines != null && i < lines.Length; i++)
            {
                HandleDisplayMessage((string.IsNullOrEmpty(npc.name) ? string.Empty : npc.name + ": ") + lines[i]);
            }
        }

        private void EndDialogue()
        {
            talkNpc = null;
            talkNode = null;
            talkStep = TalkStep.None;
        }

        /// <summary>Opens the next dialogue window once every other window, such as DFU's own talk window, is closed.</summary>
        private void UpdateDialogue()
        {
            if (talkStep == TalkStep.None || Time.realtimeSinceStartup < talkHoldUntil)
            {
                return;
            }

            var top = DaggerfallUI.UIManager.TopWindow;
            if (top != null && !(top is DaggerfallHUD))
            {
                return;
            }

            bool hasChoices = talkNode.choices != null && talkNode.choices.Length > 0;
            if (talkStep == TalkStep.ShowText)
            {
                talkStep = TalkStep.ShowChoices;
                if (!string.IsNullOrEmpty(talkNode.text))
                {
                    DaggerfallMessageBox box = new DaggerfallMessageBox(DaggerfallUI.UIManager, null, true);
                    box.SetText((string.IsNullOrEmpty(talkNpc.name) ? string.Empty : talkNpc.name + ": ") + talkNode.text);
                    box.ClickAnywhereToClose = true;
                    box.Show();
                }
            }
            else if (talkStep == TalkStep.ShowChoices && hasChoices)
            {
                talkStep = TalkStep.AwaitChoice;
                DaggerfallListPickerWindow picker = new DaggerfallListPickerWindow(DaggerfallUI.UIManager);
                for (int i = 0; i < talkNode.choices.Length; i++)
                {
                    AstrolabeNpcDialogueChoice choice = talkNode.choices[i];
                    string label = string.IsNullOrEmpty(choice.label) ? "Option " + (i + 1) : choice.label;
                    string locked = ChoiceLock(choice);
                    picker.ListBox.AddItem(locked == null ? label : label + " (" + locked + ")");
                }

                picker.OnItemPicked += (index, text) =>
                {
                    picker.CloseWindow();
                    ChooseReply(index);
                };
                DaggerfallUI.UIManager.PushWindow(picker);
            }
            else
            {
                // The last text has no replies, or the player closed the list without picking one.
                EndDialogue();
            }
        }

        /// <summary>Why a reply cannot be picked yet, or null when it can.</summary>
        private string ChoiceLock(AstrolabeNpcDialogueChoice choice)
        {
            if (!string.IsNullOrEmpty(choice.whenKeyId) && !scriptRunner.HasKey(choice.whenKeyId))
            {
                return "needs key '" + choice.whenKeyId + "'";
            }

            if (!string.IsNullOrEmpty(choice.whenBeatId) && !scriptRunner.IsBeatComplete(choice.whenBeatId))
            {
                return "not yet";
            }

            if (!AstrolabeScriptRunner.PlayerHasItems(choice.whenItem))
            {
                return "needs " + AstrolabeScriptRunner.DescribeItemSpec(choice.whenItem);
            }

            return AstrolabeScriptRunner.PlayerHasItems(choice.takeItem) ? null : "needs " + AstrolabeScriptRunner.DescribeItemSpec(choice.takeItem);
        }

        /// <summary>Applies a reply in Walk Mode's order: take, give, key, beat, then the next text.</summary>
        private void ChooseReply(int index)
        {
            if (talkNode == null || index < 0 || index >= talkNode.choices.Length)
            {
                EndDialogue();
                return;
            }

            AstrolabeNpcDialogueChoice choice = talkNode.choices[index];
            if (ChoiceLock(choice) != null || !AstrolabeScriptRunner.TakePlayerItems(choice.takeItem))
            {
                talkStep = TalkStep.ShowChoices;
                return;
            }

            AstrolabeScriptRunner.GivePlayerItems(choice.grantItem);
            scriptRunner.GrantKey(choice.grantKeyId);
            scriptRunner.CompleteBeat(choice.completeBeatId);

            AstrolabeNpcDialogueNode next = null;
            for (int i = 0; !string.IsNullOrEmpty(choice.nextNodeId) && i < talkNpc.dialogueNodes.Length; i++)
            {
                if (talkNpc.dialogueNodes[i] != null && string.Equals(talkNpc.dialogueNodes[i].id, choice.nextNodeId, StringComparison.Ordinal))
                {
                    next = talkNpc.dialogueNodes[i];
                    break;
                }
            }

            if (next == null)
            {
                EndDialogue();
                return;
            }

            talkNode = next;
            talkStep = TalkStep.ShowText;
        }
    }
}
