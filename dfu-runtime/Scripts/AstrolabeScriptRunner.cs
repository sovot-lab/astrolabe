using System;
using System.Collections.Generic;
using DaggerfallWorkshop;
using DaggerfallWorkshop.Game;
using DaggerfallWorkshop.Game.Entity;
using DaggerfallWorkshop.Game.Items;
using UnityEngine;

namespace AstrolabeRuntime
{
    /// <summary>
    /// Strictly data-driven interpreter for AstrolabeScripts/script-rules.json.
    /// Supports only five trigger events and eight actions from inert JSON, plus inert item requirements
    /// matched against the player's inventory.
    /// </summary>
    public sealed class AstrolabeScriptRunner
    {
        public static readonly string[] AllowedTriggers = new string[]
        {
            "onEnter",
            "onInteract",
            "onKill",
            "onKeyUsed",
            "onTimer"
        };

        public static readonly string[] AllowedActions = new string[]
        {
            "unlock",
            "activate",
            "spawn",
            "message",
            "grantKey",
            "completeBeat",
            "grantItem",
            "takeItem"
        };

        public const int MaxItemCount = 999;
        public const int MaxGrantPerAction = 32;

        // Weapon template indices per family; keep equal to WEAPON_FAMILIES in packages/simulation/src/itemMatch.ts.
        private static readonly Dictionary<string, int[]> WeaponFamilies = new Dictionary<string, int[]>(StringComparer.Ordinal)
        {
            { "western-sword", new int[] { 116, 118, 119, 120, 122 } },
            { "all-swords", new int[] { 116, 117, 118, 119, 120, 121, 122, 123 } },
            { "axe", new int[] { 127, 128 } },
            { "blunt", new int[] { 115, 124, 125, 126 } },
            { "bow", new int[] { 129, 130 } }
        };

        private static readonly HashSet<string> AllowedTriggerSet = new HashSet<string>(AllowedTriggers, StringComparer.Ordinal);
        private static readonly HashSet<string> AllowedActionSet = new HashSet<string>(AllowedActions, StringComparer.Ordinal);

        private struct PendingDelayedRule
        {
            public AstrolabeScriptRule rule;
            public float remainingSec;
        }

        private readonly List<AstrolabeScriptRule> rules = new List<AstrolabeScriptRule>();
        private readonly List<PendingDelayedRule> pendingDelayedRules = new List<PendingDelayedRule>();
        private readonly HashSet<string> grantedKeys = new HashSet<string>(StringComparer.Ordinal);
        private readonly HashSet<string> completedBeats = new HashSet<string>(StringComparer.Ordinal);
        private readonly HashSet<string> firedEnterRules = new HashSet<string>(StringComparer.Ordinal);
        private readonly HashSet<string> firedTimerRules = new HashSet<string>(StringComparer.Ordinal);
        private readonly HashSet<string> deliveredItemRules = new HashSet<string>(StringComparer.Ordinal);
        private readonly HashSet<string> killedEncounters = new HashSet<string>(StringComparer.Ordinal);
        private readonly HashSet<string> unmetTimerHints = new HashSet<string>(StringComparer.Ordinal);
        private float elapsedSeconds;

        public int PendingDelayedCount
        {
            get { return pendingDelayedRules.Count; }
        }

        public Action<string> OnUnlockTarget;
        public Action<string> OnActivateTarget;
        public Action<string, string> OnSpawnEntity;
        public Action<string> OnDisplayMessage;
        public Action<string> OnGrantKey;
        public Action<string> OnCompleteBeat;

        /// <summary>True the first time a rule speaks whose text the running quest also shows.</summary>
        public Func<string, bool> QuestSpeaksFor;

        /// <summary>True for a rule whose item the running quest takes itself.</summary>
        public Func<string, bool> QuestDelivers;

        public int RuleCount
        {
            get { return rules.Count; }
        }

        public void Initialize(AstrolabeScriptRulesFile file)
        {
            ResetState();
            rules.Clear();

            if (file == null || file.rules == null)
            {
                return;
            }

            for (int i = 0; i < file.rules.Length; i++)
            {
                AstrolabeScriptRule rule = file.rules[i];
                if (rule == null)
                {
                    continue;
                }

                if (string.IsNullOrEmpty(rule.triggerEvent) || !AllowedTriggerSet.Contains(rule.triggerEvent))
                {
                    Debug.LogWarning("[AstrolabeRuntime] Ignored rule '" + rule.nodeId + "' with unsupported triggerEvent '" + rule.triggerEvent + "'.");
                    continue;
                }

                if (!string.IsNullOrEmpty(rule.inertTargetScript))
                {
                    Debug.Log("[AstrolabeRuntime] Rule '" + rule.nodeId + "' carries inertTargetScript text, which is never executed.");
                }

                List<AstrolabeScriptAction> validActions = new List<AstrolabeScriptAction>();
                if (rule.actions != null)
                {
                    for (int j = 0; j < rule.actions.Length; j++)
                    {
                        AstrolabeScriptAction action = rule.actions[j];
                        if (action == null)
                        {
                            continue;
                        }

                        if (string.IsNullOrEmpty(action.type) || !AllowedActionSet.Contains(action.type))
                        {
                            Debug.LogWarning("[AstrolabeRuntime] Ignored unsupported action '" + action.type + "' in rule '" + rule.nodeId + "'.");
                            continue;
                        }

                        if (string.Equals(action.type, "grantItem", StringComparison.Ordinal) ||
                            string.Equals(action.type, "takeItem", StringComparison.Ordinal))
                        {
                            action.itemSpec = SanitizeItemSpec(action.itemSpec);
                            if (action.itemSpec == null)
                            {
                                Debug.LogWarning("[AstrolabeRuntime] Ignored " + action.type + " without a valid itemSpec in rule '" + rule.nodeId + "'.");
                                continue;
                            }
                        }

                        validActions.Add(action);
                    }
                }

                AstrolabeScriptRule sanitized = new AstrolabeScriptRule
                {
                    nodeId = rule.nodeId,
                    name = rule.name,
                    triggerEvent = rule.triggerEvent,
                    sourceNodeId = rule.sourceNodeId,
                    conditionKeyId = rule.conditionKeyId,
                    delaySec = SanitizeDelay(rule.delaySec),
                    blockName = rule.blockName,
                    modelId = rule.modelId,
                    parsedPosition = rule.parsedPosition,
                    hasPosition = rule.hasPosition,
                    actions = validActions.ToArray(),
                    itemRequirement = SanitizeItemSpec(rule.itemRequirement),
                    inertTargetScript = null
                };
                rules.Add(sanitized);
            }
        }

        /// <summary>
        /// Clamps an authored delay to [0, MaxTimerDelaySeconds]; NaN, infinite, and negative values become 0.
        /// </summary>
        public static float SanitizeDelay(float delaySec)
        {
            if (float.IsNaN(delaySec) || float.IsInfinity(delaySec) || delaySec <= 0f)
            {
                return 0f;
            }

            return Mathf.Min(delaySec, AstrolabeRuntimeConstants.MaxTimerDelaySeconds);
        }

        /// <summary>
        /// Seconds until an onTimer rule becomes due, or -1 when the rule is unknown or already fired.
        /// </summary>
        public float SecondsUntilTimer(string nodeId)
        {
            for (int i = 0; i < rules.Count; i++)
            {
                AstrolabeScriptRule rule = rules[i];
                if (!string.Equals(rule.triggerEvent, "onTimer", StringComparison.Ordinal) ||
                    !string.Equals(rule.nodeId, nodeId, StringComparison.Ordinal))
                {
                    continue;
                }

                if (firedTimerRules.Contains(TimerKey(rule, i)))
                {
                    return -1f;
                }

                return Mathf.Max(0f, rule.delaySec - elapsedSeconds);
            }

            return -1f;
        }

        public float ElapsedSeconds
        {
            get { return elapsedSeconds; }
        }

        private static string TimerKey(AstrolabeScriptRule rule, int index)
        {
            return (string.IsNullOrEmpty(rule.nodeId) ? "timer" : rule.nodeId) + "#" + index;
        }

        /// <summary>
        /// Returns a clamped copy of an item spec, or null when its matchMode is missing or unknown.
        /// </summary>
        public static AstrolabeItemRequirement SanitizeItemSpec(AstrolabeItemRequirement spec)
        {
            if (spec == null || !spec.IsActive)
            {
                return null;
            }

            return new AstrolabeItemRequirement
            {
                matchMode = spec.matchMode,
                itemId = spec.itemId,
                itemGroup = spec.itemGroup,
                templateId = spec.templateId,
                familyId = spec.familyId,
                material = spec.material,
                allowEnchanted = spec.allowEnchanted,
                allowDamaged = spec.allowDamaged,
                allowQuestItems = spec.allowQuestItems,
                consume = spec.consume,
                count = Mathf.Clamp(spec.count, 1, MaxItemCount),
                label = spec.label
            };
        }

        public void ResetState()
        {
            grantedKeys.Clear();
            completedBeats.Clear();
            firedEnterRules.Clear();
            firedTimerRules.Clear();
            unmetTimerHints.Clear();
            deliveredItemRules.Clear();
            killedEncounters.Clear();
            pendingDelayedRules.Clear();
            elapsedSeconds = 0f;
        }

        /// <summary>Copies the progress of this run into save data.</summary>
        public void SaveState(AstrolabeSaveData data)
        {
            data.elapsedSeconds = elapsedSeconds;
            data.grantedKeys = new List<string>(grantedKeys);
            data.completedBeats = new List<string>(completedBeats);
            data.killedEncounters = new List<string>(killedEncounters);
            data.firedEnterRules = new List<string>(firedEnterRules);
            data.firedTimerRules = new List<string>(firedTimerRules);
            data.deliveredItemRules = new List<string>(deliveredItemRules);
            data.pendingRules = new List<string>();
            data.pendingSeconds = new List<float>();
            for (int i = 0; i < pendingDelayedRules.Count; i++)
            {
                AstrolabeScriptRule rule = pendingDelayedRules[i].rule;
                data.pendingRules.Add(TimerKey(rule, rules.IndexOf(rule)));
                data.pendingSeconds.Add(pendingDelayedRules[i].remainingSec);
            }
        }

        /// <summary>Replaces the progress of this run with saved progress.</summary>
        public void RestoreState(AstrolabeSaveData data)
        {
            ResetState();
            if (data == null)
            {
                return;
            }

            elapsedSeconds = data.elapsedSeconds;
            AddAll(grantedKeys, data.grantedKeys);
            AddAll(completedBeats, data.completedBeats);
            AddAll(killedEncounters, data.killedEncounters);
            AddAll(firedEnterRules, data.firedEnterRules);
            AddAll(firedTimerRules, data.firedTimerRules);
            AddAll(deliveredItemRules, data.deliveredItemRules);
            if (data.pendingRules == null || data.pendingSeconds == null)
            {
                return;
            }

            for (int p = 0; p < data.pendingRules.Count && p < data.pendingSeconds.Count; p++)
            {
                for (int i = 0; i < rules.Count; i++)
                {
                    if (string.Equals(TimerKey(rules[i], i), data.pendingRules[p], StringComparison.Ordinal))
                    {
                        pendingDelayedRules.Add(new PendingDelayedRule { rule = rules[i], remainingSec = data.pendingSeconds[p] });
                        break;
                    }
                }
            }
        }

        public static void AddAll(HashSet<string> target, List<string> values)
        {
            if (values != null)
            {
                target.UnionWith(values);
            }
        }

        public void GrantKey(string keyId)
        {
            if (string.IsNullOrEmpty(keyId))
            {
                return;
            }

            grantedKeys.Add(keyId);
            if (OnGrantKey != null)
            {
                OnGrantKey(keyId);
            }
        }

        public void CompleteBeat(string beatId)
        {
            if (string.IsNullOrEmpty(beatId))
            {
                return;
            }

            completedBeats.Add(beatId);
            if (OnCompleteBeat != null)
            {
                OnCompleteBeat(beatId);
            }
        }

        /// <summary>True when the player carries enough items for the spec; no spec means no requirement.</summary>
        public static bool PlayerHasItems(AstrolabeItemRequirement spec)
        {
            AstrolabeItemRequirement req = SanitizeItemSpec(spec);
            return req == null || StackTotal(CollectMatches(PlayerItems(), req)) >= req.count;
        }

        /// <summary>Takes the items of the spec from the player, or takes nothing and returns false.</summary>
        public static bool TakePlayerItems(AstrolabeItemRequirement spec)
        {
            AstrolabeItemRequirement req = SanitizeItemSpec(spec);
            if (req == null)
            {
                return true;
            }

            ItemCollection items = PlayerItems();
            List<DaggerfallUnityItem> matches = CollectMatches(items, req);
            if (StackTotal(matches) < req.count)
            {
                return false;
            }

            TakeMatches(items, matches, req.count);
            return true;
        }

        public static int GivePlayerItems(AstrolabeItemRequirement spec)
        {
            AstrolabeItemRequirement req = SanitizeItemSpec(spec);
            return req == null ? 0 : GrantItems(req);
        }

        /// <summary>The node a rule listens to. A delivery without a source belongs to the rule's own node.</summary>
        public static string RuleSource(AstrolabeScriptRule rule)
        {
            if (!string.IsNullOrEmpty(rule.sourceNodeId))
            {
                return rule.sourceNodeId;
            }

            bool delivery = string.Equals(rule.triggerEvent, "onInteract", StringComparison.Ordinal) &&
                rule.itemRequirement != null && rule.itemRequirement.IsActive;
            return delivery ? rule.nodeId : null;
        }

        public bool HasKey(string keyId)
        {
            return !string.IsNullOrEmpty(keyId) && grantedKeys.Contains(keyId);
        }

        public bool IsBeatComplete(string beatId)
        {
            return !string.IsNullOrEmpty(beatId) && completedBeats.Contains(beatId);
        }

        public bool HasKilled(string encounterId)
        {
            return !string.IsNullOrEmpty(encounterId) && killedEncounters.Contains(encounterId);
        }

        public void Tick(float deltaTime)
        {
            if (deltaTime <= 0f || rules.Count == 0)
            {
                return;
            }

            elapsedSeconds += deltaTime;
            StepPendingDelayedRules(deltaTime);
            for (int i = 0; i < rules.Count; i++)
            {
                AstrolabeScriptRule rule = rules[i];
                if (!string.Equals(rule.triggerEvent, "onTimer", StringComparison.Ordinal))
                {
                    continue;
                }

                string ruleKey = TimerKey(rule, i);
                if (firedTimerRules.Contains(ruleKey))
                {
                    continue;
                }

                // Each onTimer rule waits for its own delaySec since dungeon entry; rules never share one interval.
                if (elapsedSeconds < rule.delaySec)
                {
                    continue;
                }

                if (!MeetsKeyCondition(rule, null))
                {
                    continue;
                }

                if (!SettleItemRequirement(rule, i, ruleKey))
                {
                    continue;
                }

                firedTimerRules.Add(ruleKey);
                ExecuteActions(rule);
            }
        }

        public int RaiseEvent(string triggerEvent, string sourceNodeId, string keyId = null)
        {
            if (string.IsNullOrEmpty(triggerEvent) || !AllowedTriggerSet.Contains(triggerEvent))
            {
                Debug.LogWarning("[AstrolabeRuntime] Ignored unsupported triggerEvent '" + triggerEvent + "'.");
                return 0;
            }

            if (string.Equals(triggerEvent, "onKill", StringComparison.Ordinal) && !string.IsNullOrEmpty(sourceNodeId))
            {
                killedEncounters.Add(sourceNodeId);
            }

            int firedCount = 0;
            for (int i = 0; i < rules.Count; i++)
            {
                AstrolabeScriptRule rule = rules[i];
                if (!string.Equals(rule.triggerEvent, triggerEvent, StringComparison.Ordinal))
                {
                    continue;
                }

                string source = RuleSource(rule);
                if (!string.IsNullOrEmpty(source) && !string.Equals(source, sourceNodeId, StringComparison.Ordinal))
                {
                    continue;
                }

                // An onEnter rule runs once for each place that raises it, also after the player leaves and returns.
                bool entering = string.Equals(triggerEvent, "onEnter", StringComparison.Ordinal);
                string enterKey = TimerKey(rule, i) + ":" + sourceNodeId;
                if (entering && firedEnterRules.Contains(enterKey))
                {
                    continue;
                }

                if (!MeetsKeyCondition(rule, keyId))
                {
                    continue;
                }

                if (!SettleItemRequirement(rule, i))
                {
                    continue;
                }

                if (entering)
                {
                    firedEnterRules.Add(enterKey);
                }

                if (!string.Equals(triggerEvent, "onTimer", StringComparison.Ordinal) && rule.delaySec > 0f)
                {
                    pendingDelayedRules.Add(new PendingDelayedRule
                    {
                        rule = rule,
                        remainingSec = rule.delaySec
                    });
                }
                else
                {
                    ExecuteActions(rule);
                }
                firedCount++;
            }

            return firedCount;
        }

        private void StepPendingDelayedRules(float deltaTime)
        {
            if (pendingDelayedRules.Count == 0)
            {
                return;
            }

            List<AstrolabeScriptRule> dueRules = null;
            for (int i = pendingDelayedRules.Count - 1; i >= 0; i--)
            {
                PendingDelayedRule entry = pendingDelayedRules[i];
                entry.remainingSec -= deltaTime;
                if (entry.remainingSec <= 0f)
                {
                    if (dueRules == null)
                    {
                        dueRules = new List<AstrolabeScriptRule>();
                    }
                    dueRules.Add(entry.rule);
                    pendingDelayedRules.RemoveAt(i);
                }
                else
                {
                    pendingDelayedRules[i] = entry;
                }
            }

            if (dueRules == null)
            {
                return;
            }

            for (int i = dueRules.Count - 1; i >= 0; i--)
            {
                ExecuteActions(dueRules[i]);
            }
        }

        private bool MeetsKeyCondition(AstrolabeScriptRule rule, string eventKeyId)
        {
            if (string.IsNullOrEmpty(rule.conditionKeyId))
            {
                return true;
            }

            if (string.Equals(rule.conditionKeyId, eventKeyId, StringComparison.Ordinal))
            {
                return true;
            }

            return grantedKeys.Contains(rule.conditionKeyId);
        }

        /// <summary>
        /// Checks a rule's item requirement against the player's inventory. A delivery happens once: missing items
        /// show a hint and leave the rule armed; a match removes the items when consume is true.
        /// </summary>
        private bool SettleItemRequirement(AstrolabeScriptRule rule, int index, string hintOnceKey = null)
        {
            AstrolabeItemRequirement req = rule.itemRequirement;
            if (req == null || !req.IsActive)
            {
                return true;
            }

            string deliveryKey = DeliveryKey(rule, index);
            if (deliveredItemRules.Contains(deliveryKey) || (QuestDelivers != null && QuestDelivers(rule.nodeId)))
            {
                return false;
            }

            ItemCollection items = PlayerItems();
            List<DaggerfallUnityItem> matches = CollectMatches(items, req);
            int available = StackTotal(matches);
            if (available < req.count)
            {
                // Timer rules re-check every tick, so the unmet hint shows once per rule.
                bool hintDue = hintOnceKey == null || unmetTimerHints.Add(hintOnceKey);
                if (hintDue && OnDisplayMessage != null)
                {
                    OnDisplayMessage("Requires " + DescribeItemSpec(req) + " (" + available + " of " + req.count + ").");
                }

                return false;
            }

            if (req.consume)
            {
                TakeMatches(items, matches, req.count);
            }

            deliveredItemRules.Add(deliveryKey);
            return true;
        }

        private static string DeliveryKey(AstrolabeScriptRule rule, int index)
        {
            return (string.IsNullOrEmpty(rule.nodeId) ? "rule" : rule.nodeId) + ":item:" + index;
        }

        /// <summary>Runs a delivery rule once, after the quest has taken the item from the player.</summary>
        public void CompleteDelivery(string nodeId)
        {
            for (int i = 0; i < rules.Count; i++)
            {
                AstrolabeScriptRule rule = rules[i];
                if (string.Equals(rule.nodeId, nodeId, StringComparison.Ordinal) && rule.itemRequirement != null && deliveredItemRules.Add(DeliveryKey(rule, i)))
                {
                    ExecuteActions(rule);
                }
            }
        }

        private static ItemCollection PlayerItems()
        {
            if (GameManager.Instance == null || GameManager.Instance.PlayerEntity == null)
            {
                return null;
            }

            return GameManager.Instance.PlayerEntity.Items;
        }

        /// <summary>
        /// True when one inventory item satisfies the spec's identity and condition filters; count is checked by
        /// the caller over stack sizes.
        /// </summary>
        public static bool MatchesItem(DaggerfallUnityItem item, AstrolabeItemRequirement req)
        {
            if (item == null || req == null)
            {
                return false;
            }

            if (!req.allowEnchanted && item.IsEnchanted)
            {
                return false;
            }

            if (!req.allowQuestItems && item.IsQuestItem)
            {
                return false;
            }

            if (!req.allowDamaged && item.currentCondition < item.maxCondition)
            {
                return false;
            }

            switch (req.matchMode)
            {
                case "exact":
                    if (string.IsNullOrEmpty(req.itemId))
                    {
                        return false;
                    }

                    return string.Equals(item.UID.ToString(), req.itemId, StringComparison.Ordinal) ||
                        string.Equals(item.ItemName, req.itemId, StringComparison.OrdinalIgnoreCase) ||
                        string.Equals(item.LongName, req.itemId, StringComparison.OrdinalIgnoreCase);

                case "template":
                    if (!string.IsNullOrEmpty(req.itemGroup) &&
                        !string.Equals(item.ItemGroup.ToString(), req.itemGroup, StringComparison.OrdinalIgnoreCase))
                    {
                        return false;
                    }

                    return item.TemplateIndex == req.templateId && MaterialMatches(item, req);

                case "family":
                    int[] templates;
                    if (string.IsNullOrEmpty(req.familyId) || !WeaponFamilies.TryGetValue(req.familyId, out templates))
                    {
                        return false;
                    }

                    if (item.ItemGroup != ItemGroups.Weapons)
                    {
                        return false;
                    }

                    return Array.IndexOf(templates, item.TemplateIndex) >= 0 && MaterialMatches(item, req);
            }

            return false;
        }

        private static bool MaterialMatches(DaggerfallUnityItem item, AstrolabeItemRequirement req)
        {
            // For weapons nativeMaterialValue holds the WeaponMaterialTypes value (Iron = 0 .. Daedric = 9).
            return req.material < 0 || item.nativeMaterialValue == req.material;
        }

        private static List<DaggerfallUnityItem> CollectMatches(ItemCollection items, AstrolabeItemRequirement req)
        {
            List<DaggerfallUnityItem> matches = new List<DaggerfallUnityItem>();
            if (items == null)
            {
                return matches;
            }

            int spares = 0;
            for (int i = 0; i < items.Count; i++)
            {
                DaggerfallUnityItem item = items.GetItem(i);
                if (MatchesItem(item, req))
                {
                    // Worn and wielded items go last, so a spare is taken first.
                    matches.Insert(item.IsEquipped ? matches.Count : spares++, item);
                }
            }

            return matches;
        }

        private static int StackTotal(List<DaggerfallUnityItem> matches)
        {
            int total = 0;
            for (int i = 0; i < matches.Count; i++)
            {
                total += Mathf.Max(1, matches[i].stackCount);
            }

            return total;
        }

        /// <summary>
        /// Removes count matched items in list order; partial stacks shrink and whole items go through
        /// Items.RemoveItem.
        /// </summary>
        private static int TakeMatches(ItemCollection items, List<DaggerfallUnityItem> matches, int count)
        {
            int left = count;
            for (int i = 0; i < matches.Count && left > 0; i++)
            {
                DaggerfallUnityItem matched = matches[i];
                int stack = Mathf.Max(1, matched.stackCount);
                if (stack > left)
                {
                    matched.stackCount = stack - left;
                    left = 0;
                }
                else
                {
                    Unequip(matched);
                    items.RemoveItem(matched);
                    left -= stack;
                }
            }

            return count - left;
        }

        /// <summary>RemoveItem leaves a worn item in the equipment table, where the player would keep using it.</summary>
        private static void Unequip(DaggerfallUnityItem item)
        {
            if (!item.IsEquipped)
            {
                return;
            }

            PlayerEntity player = GameManager.Instance.PlayerEntity;
            if (player.ItemEquipTable.UnequipItem(item.EquipSlot) != null)
            {
                player.UpdateEquippedArmorValues(item, false);
            }
        }

        /// <summary>
        /// Creates and adds items for a grantItem spec. Template and family specs build weapons through ItemBuilder;
        /// an exact spec can only be granted when it also names a template.
        /// </summary>
        private static int GrantItems(AstrolabeItemRequirement spec)
        {
            ItemCollection items = PlayerItems();
            if (items == null || spec == null)
            {
                return 0;
            }

            int templateId = spec.templateId;
            if (string.Equals(spec.matchMode, "family", StringComparison.Ordinal))
            {
                int[] templates;
                templateId = !string.IsNullOrEmpty(spec.familyId) && WeaponFamilies.TryGetValue(spec.familyId, out templates) ? templates[0] : -1;
            }

            if (templateId < 0)
            {
                Debug.LogWarning("[AstrolabeRuntime] grantItem needs a template or family to build '" + DescribeItemSpec(spec) + "'.");
                return 0;
            }

            bool weapon = string.IsNullOrEmpty(spec.itemGroup) ||
                string.Equals(spec.itemGroup, "Weapons", StringComparison.OrdinalIgnoreCase) ||
                string.Equals(spec.matchMode, "family", StringComparison.Ordinal);
            int material = spec.material < 0 ? 0 : spec.material;
            int made = 0;
            for (int i = 0; i < Mathf.Min(spec.count, MaxGrantPerAction); i++)
            {
                DaggerfallUnityItem item = null;
                if (weapon)
                {
                    item = ItemBuilder.CreateWeapon((Weapons)templateId, (WeaponMaterialTypes)material);
                }
                else
                {
                    ItemGroups group;
                    if (TryParseItemGroup(spec.itemGroup, out group))
                    {
                        item = ItemBuilder.CreateItem(group, templateId);
                    }
                }

                if (item == null)
                {
                    break;
                }

                items.AddItem(item);
                made++;
            }

            return made;
        }

        private static bool TryParseItemGroup(string name, out ItemGroups group)
        {
            group = default(ItemGroups);
            if (string.IsNullOrEmpty(name))
            {
                return false;
            }

            foreach (ItemGroups candidate in Enum.GetValues(typeof(ItemGroups)))
            {
                if (string.Equals(candidate.ToString(), name, StringComparison.OrdinalIgnoreCase))
                {
                    group = candidate;
                    return true;
                }
            }

            return false;
        }

        public static string DescribeItemSpec(AstrolabeItemRequirement spec)
        {
            if (spec == null)
            {
                return "an item";
            }

            if (!string.IsNullOrEmpty(spec.label))
            {
                return spec.label;
            }

            if (string.Equals(spec.matchMode, "exact", StringComparison.Ordinal))
            {
                return "item '" + spec.itemId + "'";
            }

            string what = string.Equals(spec.matchMode, "family", StringComparison.Ordinal) ? spec.familyId : ("template " + spec.templateId);
            return spec.material < 0 ? what + " (any material)" : (((WeaponMaterialTypes)spec.material).ToString() + " " + what);
        }

        private void ExecuteActions(AstrolabeScriptRule rule)
        {
            if (rule.actions == null)
            {
                return;
            }

            bool muted = QuestSpeaksFor != null && QuestSpeaksFor(rule.nodeId);
            for (int i = 0; i < rule.actions.Length; i++)
            {
                AstrolabeScriptAction action = rule.actions[i];
                switch (action.type)
                {
                    case "unlock":
                        if (OnUnlockTarget != null)
                        {
                            OnUnlockTarget(action.targetNodeId);
                        }
                        break;

                    case "activate":
                        if (OnActivateTarget != null)
                        {
                            OnActivateTarget(action.targetNodeId);
                        }
                        break;

                    case "spawn":
                        if (OnSpawnEntity != null)
                        {
                            OnSpawnEntity(action.targetNodeId, action.value);
                        }
                        break;

                    case "message":
                        if (!muted && OnDisplayMessage != null)
                        {
                            OnDisplayMessage(action.value);
                        }
                        break;

                    case "grantKey":
                        GrantKey(action.value);
                        break;

                    case "completeBeat":
                        CompleteBeat(!string.IsNullOrEmpty(action.targetNodeId) ? action.targetNodeId : !string.IsNullOrEmpty(action.value) ? action.value : rule.nodeId);
                        break;

                    case "grantItem":
                        GrantItems(action.itemSpec);
                        break;

                    case "takeItem":
                        if (!TakePlayerItems(action.itemSpec))
                        {
                            Debug.LogWarning("[AstrolabeRuntime] takeItem found too few " + DescribeItemSpec(action.itemSpec) + ".");
                        }
                        break;
                }
            }
        }
    }
}
