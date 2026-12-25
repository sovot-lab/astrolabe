using System;
using System.Collections.Generic;
using DaggerfallWorkshop;
using DaggerfallWorkshop.Game;
using DaggerfallWorkshop.Game.Entity;
using DaggerfallWorkshop.Game.Questing;
using UnityEngine;

namespace AstrolabeRuntime
{
    /// <summary>Points the generated quest at this dungeon, and joins its foes and people to the authored ones.</summary>
    public sealed partial class AstrolabeRuntimeMod
    {
        private const float QuestCheckSeconds = 0.5f;

        private readonly HashSet<string> questSpoken = new HashSet<string>(StringComparer.Ordinal);
        private Quest runningQuest;
        private float questCheckTimer;
        // The quest answers a click a moment later, so the mod's own dialogue waits for that window.
        private float talkHoldUntil;

        private AstrolabeQuestSite QuestSite
        {
            get { return manifest != null && manifest.quest != null && !string.IsNullOrEmpty(manifest.quest.placeName) ? manifest.quest : null; }
        }

        /// <summary>
        /// The places table row of the exported dungeon. Daggerfall Unity reads an id one above a location's own id
        /// as that location's dungeon.
        /// </summary>
        public static string QuestPlaceRow(AstrolabeQuestSite site)
        {
            return site.placeName + ", 0x" + site.locationId.ToString("x") + ", 0xfa01, -1";
        }

        /// <summary>Adds the dungeon to the places table, which quests are checked against when they start.</summary>
        private void RegisterQuestPlace()
        {
            AstrolabeQuestSite site = QuestSite;
            QuestMachine machine = QuestMachine.Instance;
            if (site == null || machine == null || machine.PlacesTable == null || machine.PlacesTable.HasValue(site.placeName))
            {
                return;
            }

            machine.PlacesTable.AddIntoTable(new string[] { QuestPlaceRow(site) });
        }

        private static Quest FindRunningQuest(AstrolabeQuestSite site)
        {
            foreach (ulong uid in QuestMachine.Instance.GetAllActiveQuests())
            {
                Quest quest = QuestMachine.Instance.GetQuest(uid);
                if (quest != null && string.Equals(quest.QuestName, site.questName, StringComparison.OrdinalIgnoreCase))
                {
                    return quest;
                }
            }

            return null;
        }

        /// <summary>Notices a quest that starts or ends while the player is in the dungeon, and finished deliveries.</summary>
        private void UpdateQuest(float deltaTime)
        {
            questCheckTimer -= deltaTime;
            if (QuestSite == null || questCheckTimer > 0f)
            {
                return;
            }

            questCheckTimer = QuestCheckSeconds;
            if (FindRunningQuest(QuestSite) != runningQuest)
            {
                LinkQuest();
            }

            if (runningQuest == null || QuestSite.rules == null)
            {
                return;
            }

            foreach (AstrolabeQuestRule rule in QuestSite.rules)
            {
                Task task = rule.delivery ? runningQuest.GetTask(new Symbol(rule.task)) : null;
                if (task != null && task.IsTriggered)
                {
                    scriptRunner.CompleteDelivery(rule.nodeId);
                }
            }
        }

        private void LinkQuest()
        {
            runningQuest = QuestSite != null ? FindRunningQuest(QuestSite) : null;
            if (runningQuest == null)
            {
                return;
            }

            if (!TakesPlaceHere(runningQuest))
            {
                LogUnsupportedOnce("quest", "'" + runningQuest.QuestName + "' does not take place in '" + DungeonName + "'. Another installed dungeon may use the same dungeon number.");
                return;
            }

            foreach (AstrolabeQuestLink link in QuestSite.foes ?? new AstrolabeQuestLink[0])
            {
                LinkFoes(link);
            }

            foreach (AstrolabeQuestLink link in QuestSite.people ?? new AstrolabeQuestLink[0])
            {
                Person person = runningQuest.GetPerson(new Symbol(link.symbol));
                GameObject actor = person != null ? FindBoundTarget(link.nodeId) : null;
                if (actor != null)
                {
                    RemoveQuestCopies(person);
                    LinkResource(actor, person);
                }
            }
        }

        private bool TakesPlaceHere(Quest quest)
        {
            foreach (QuestResource resource in quest.GetAllResources(typeof(Place)))
            {
                if (string.Equals(((Place)resource).SiteDetails.locationName, DungeonName, StringComparison.OrdinalIgnoreCase))
                {
                    return true;
                }
            }

            return false;
        }

        /// <summary>Makes kills of the authored foes count for the quest. Daggerfall Unity's own copy stays when none is left alive.</summary>
        private void LinkFoes(AstrolabeQuestLink link)
        {
            Foe foe = runningQuest.GetFoe(new Symbol(link.symbol));
            BoundEncounter encounter;
            if (foe == null || foe.KillCount >= foe.SpawnCount || !boundEncounters.TryGetValue(link.nodeId, out encounter) || !AnyAlive(encounter))
            {
                return;
            }

            RemoveQuestCopies(foe);
            foreach (DaggerfallEntityBehaviour body in encounter.foes)
            {
                if (body != null && body.Entity != null && body.Entity.CurrentHealth > 0)
                {
                    LinkResource(body.gameObject, foe);
                }
            }
        }

        /// <summary>Removes what Daggerfall Unity placed for a quest resource whose authored object is already here.</summary>
        private void RemoveQuestCopies(QuestResource resource)
        {
            foreach (QuestResourceBehaviour copy in dungeonRoot.GetComponentsInChildren<QuestResourceBehaviour>(true))
            {
                DaggerfallEnemy enemy = copy.GetComponent<DaggerfallEnemy>();
                bool placedByGame = enemy != null ? enemy.QuestSpawn : copy.GetComponent<StaticNPC>() != null && copy.CompareTag(QuestMachine.questPersonTag);
                if (placedByGame && copy.QuestUID == resource.ParentQuest.UID && copy.TargetSymbol.Equals(resource.Symbol))
                {
                    copy.gameObject.SetActive(false);
                    Destroy(copy.gameObject);
                }
            }
        }

        private static void LinkResource(GameObject target, QuestResource resource)
        {
            QuestResourceBehaviour behaviour = target.GetComponent<QuestResourceBehaviour>();
            if (behaviour != null && behaviour.QuestUID == resource.ParentQuest.UID)
            {
                return;
            }

            if (behaviour != null)
            {
                Destroy(behaviour);
            }

            behaviour = target.AddComponent<QuestResourceBehaviour>();
            behaviour.AssignResource(resource);
            resource.QuestResourceBehaviour = behaviour;
        }

        /// <summary>Tells the quest that the player clicked an authored person. Returns true when the quest answers with the same text.</summary>
        private bool ClickQuestPerson(string nodeId)
        {
            if (runningQuest == null || QuestSite.people == null)
            {
                return false;
            }

            foreach (AstrolabeQuestLink link in QuestSite.people)
            {
                Person person = string.Equals(link.nodeId, nodeId, StringComparison.Ordinal) ? runningQuest.GetPerson(new Symbol(link.symbol)) : null;
                if (person != null)
                {
                    person.SetPlayerClicked();
                    talkHoldUntil = Time.realtimeSinceStartup + QuestCheckSeconds;
                    return questSpoken.Add(nodeId);
                }
            }

            return false;
        }

        private AstrolabeQuestRule FindQuestRule(string nodeId)
        {
            if (runningQuest != null && QuestSite.rules != null && !string.IsNullOrEmpty(nodeId))
            {
                foreach (AstrolabeQuestRule rule in QuestSite.rules)
                {
                    if (string.Equals(rule.nodeId, nodeId, StringComparison.Ordinal))
                    {
                        return rule;
                    }
                }
            }

            return null;
        }

        private bool QuestSpeaksFor(string nodeId)
        {
            return FindQuestRule(nodeId) != null && questSpoken.Add(nodeId);
        }

        private bool QuestDelivers(string nodeId)
        {
            AstrolabeQuestRule rule = FindQuestRule(nodeId);
            return rule != null && rule.delivery;
        }
    }
}
