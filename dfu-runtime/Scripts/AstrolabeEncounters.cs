using System;
using System.Collections.Generic;
using System.Reflection;
using DaggerfallWorkshop;
using DaggerfallWorkshop.Game;
using DaggerfallWorkshop.Game.Entity;
using DaggerfallWorkshop.Utility;
using UnityEngine;

namespace AstrolabeRuntime
{
    /// <summary>Encounters: finds the live foes, applies authored values, and handles spawns, deaths, and key drops.</summary>
    public sealed partial class AstrolabeRuntimeMod
    {
        private sealed class BoundEncounter
        {
            public AstrolabeCustomEncounter data;
            public readonly List<DaggerfallEntityBehaviour> foes = new List<DaggerfallEntityBehaviour>();
            public bool waiting;
            public bool defeated;
        }

        private struct FoeMatch
        {
            public DaggerfallEnemy enemy;
            public BoundEncounter encounter;
            public float distance;
        }

        // Daggerfall Unity has no setter for a foe's attack damage.
        private static readonly FieldInfo MobileEnemyField = typeof(EnemyEntity).GetField("mobileEnemy", BindingFlags.Instance | BindingFlags.NonPublic);

        private readonly HashSet<string> encounterIds = new HashSet<string>(StringComparer.Ordinal);
        private readonly HashSet<string> spawnedTargets = new HashSet<string>(StringComparer.Ordinal);
        private readonly Dictionary<string, BoundEncounter> boundEncounters = new Dictionary<string, BoundEncounter>(StringComparer.Ordinal);
        // Save id of each foe to its encounter. Foes move, so a loaded foe cannot be found by position.
        private readonly Dictionary<ulong, string> foeEncounters = new Dictionary<ulong, string>();
        private readonly List<Action> killUnsubscribers = new List<Action>();

        private void BindEncounters(bool fromSave)
        {
            UnbindEncounters();
            if (customEncounters == null || customEncounters.encounters == null)
            {
                return;
            }

            for (int i = 0; i < customEncounters.encounters.Length; i++)
            {
                AstrolabeCustomEncounter data = customEncounters.encounters[i];
                if (data != null && !string.IsNullOrEmpty(data.nodeId))
                {
                    boundEncounters[data.nodeId] = new BoundEncounter { data = data };
                }
            }

            List<DaggerfallEnemy> unclaimed = new List<DaggerfallEnemy>();
            foreach (DaggerfallEnemy enemy in dungeonRoot.GetComponentsInChildren<DaggerfallEnemy>(true))
            {
                string savedEncounter;
                BoundEncounter owner;
                if (enemy.QuestSpawn)
                {
                    continue;
                }

                if (fromSave && foeEncounters.TryGetValue(enemy.LoadID, out savedEncounter) && boundEncounters.TryGetValue(savedEncounter, out owner))
                {
                    owner.foes.Add(enemy.GetComponent<DaggerfallEntityBehaviour>());
                }
                else
                {
                    unclaimed.Add(enemy);
                }
            }

            // A save made before this mod was installed has no foe ids, so its foes are matched by position too.
            if (!fromSave || foeEncounters.Count == 0)
            {
                ClaimByPosition(unclaimed);
            }

            foeEncounters.Clear();
            HashSet<string> spawnTargets = SpawnTargets();
            foreach (BoundEncounter encounter in boundEncounters.Values)
            {
                SetUpEncounter(encounter, fromSave, spawnTargets.Contains(encounter.data.nodeId));
            }
        }

        /// <summary>Pairs foes with encounters, closest pair first, by kind of foe and distance to the authored markers.</summary>
        private void ClaimByPosition(List<DaggerfallEnemy> enemies)
        {
            List<FoeMatch> matches = new List<FoeMatch>();
            foreach (DaggerfallEnemy enemy in enemies)
            {
                DaggerfallEntityBehaviour behaviour = enemy.GetComponent<DaggerfallEntityBehaviour>();
                EnemyEntity entity = behaviour != null ? behaviour.Entity as EnemyEntity : null;
                if (entity == null)
                {
                    continue;
                }

                Vector3 local = dungeonRoot.InverseTransformPoint(enemy.transform.position);
                foreach (BoundEncounter encounter in boundEncounters.Values)
                {
                    float distance = DistanceToMarkers(encounter.data, local);
                    if (entity.MobileEnemy.ID == encounter.data.enemyId && distance <= AstrolabeRuntimeConstants.BindingToleranceMeters)
                    {
                        matches.Add(new FoeMatch { enemy = enemy, encounter = encounter, distance = distance });
                    }
                }
            }

            matches.Sort((a, b) => a.distance.CompareTo(b.distance));
            HashSet<DaggerfallEnemy> claimed = new HashSet<DaggerfallEnemy>();
            foreach (FoeMatch match in matches)
            {
                Vector3[] markers = match.encounter.data.parsedFoePositions;
                int limit = markers != null && markers.Length > 0 ? markers.Length : Mathf.Max(1, match.encounter.data.count);
                if (match.encounter.foes.Count < limit && claimed.Add(match.enemy))
                {
                    match.encounter.foes.Add(match.enemy.GetComponent<DaggerfallEntityBehaviour>());
                }
            }
        }

        /// <summary>Horizontal distance to the nearest marker on the same floor. Foes are dropped to the ground, so height varies.</summary>
        private static float DistanceToMarkers(AstrolabeCustomEncounter data, Vector3 local)
        {
            Vector3[] markers = data.parsedFoePositions != null && data.parsedFoePositions.Length > 0 ? data.parsedFoePositions : new Vector3[] { data.parsedPosition };
            float best = float.MaxValue;
            for (int i = 0; i < markers.Length; i++)
            {
                Vector3 d = local - markers[i];
                if (Mathf.Abs(d.y) <= AstrolabeRuntimeConstants.FoeHeightToleranceMeters)
                {
                    best = Mathf.Min(best, new Vector2(d.x, d.z).magnitude);
                }
            }

            return best;
        }

        private void SetUpEncounter(BoundEncounter encounter, bool fromSave, bool spawnedByRule)
        {
            AstrolabeCustomEncounter data = encounter.data;
            if (encounter.foes.Count == 0)
            {
                LogUnsupportedOnce("encounter", "no foe with enemy id " + data.enemyId + " found at '" + data.nodeId + "'.");
                return;
            }

            // Daggerfall Unity brings every foe back when the player returns; only a respawning encounter keeps them.
            if (!fromSave && !data.respawn && scriptRunner.HasKilled(data.nodeId))
            {
                foreach (DaggerfallEntityBehaviour foe in encounter.foes)
                {
                    Destroy(foe.gameObject);
                }

                encounter.foes.Clear();
                encounter.defeated = true;
                return;
            }

            encounter.waiting = spawnedByRule && !spawnedTargets.Contains(data.nodeId);
            encounter.defeated = !AnyAlive(encounter);
            RegisterBoundTarget(data.nodeId, encounter.foes[0].gameObject);
            AstrolabePatrolPath route = null;
            if (!string.IsNullOrEmpty(data.patrolPathId))
            {
                patrolLookup.TryGetValue(data.patrolPathId, out route);
            }

            foreach (DaggerfallEntityBehaviour foe in encounter.foes)
            {
                DaggerfallEnemy enemy = foe.GetComponent<DaggerfallEnemy>();
                EnemyEntity entity = foe.Entity as EnemyEntity;
                if (enemy.LoadID != 0)
                {
                    foeEncounters[enemy.LoadID] = data.nodeId;
                }

                if (entity == null || entity.CurrentHealth <= 0)
                {
                    continue;
                }

                ApplyFoeValues(entity, data, fromSave);
                if (route != null)
                {
                    AttachPatrol(foe.gameObject, route, data.speed > 0f ? data.speed : route.speed, data.parsedPosition);
                }

                BoundEncounter owner = encounter;
                DaggerfallEntity.OnDeathHandler onDeath = dead => HandleFoeDeath(owner);
                entity.OnDeath += onDeath;
                killUnsubscribers.Add(() => entity.OnDeath -= onDeath);
                if (encounter.waiting)
                {
                    foe.gameObject.SetActive(false);
                }
            }
        }

        private void ApplyFoeValues(EnemyEntity entity, AstrolabeCustomEncounter data, bool fromSave)
        {
            if (!string.IsNullOrEmpty(data.displayName))
            {
                entity.Name = data.displayName;
            }

            // A save already holds the foe's maximum and remaining health.
            if (data.hp > 0 && !fromSave)
            {
                entity.MaxHealth = data.hp;
                entity.SetHealth(data.hp);
            }

            if (data.damageMin <= 0 && data.damageMax <= 0)
            {
                return;
            }

            if (entity.EntityType != EntityTypes.EnemyMonster || MobileEnemyField == null)
            {
                LogUnsupportedOnce("damage", "'" + data.nodeId + "' keeps its own damage; human foes hit with their weapon or bare hands.");
                return;
            }

            // Monsters can strike up to three times. The first strike takes the authored range and the others stop.
            MobileEnemy mobile = entity.MobileEnemy;
            mobile.MinDamage = Mathf.Max(1, data.damageMin > 0 ? data.damageMin : Mathf.Min(mobile.MinDamage, data.damageMax));
            mobile.MaxDamage = Mathf.Max(mobile.MinDamage, data.damageMax > 0 ? data.damageMax : mobile.MaxDamage);
            mobile.MinDamage2 = 0;
            mobile.MaxDamage2 = 0;
            mobile.MinDamage3 = 0;
            mobile.MaxDamage3 = 0;
            MobileEnemyField.SetValue(entity, mobile);
        }

        private static bool AnyAlive(BoundEncounter encounter)
        {
            foreach (DaggerfallEntityBehaviour foe in encounter.foes)
            {
                if (foe != null && foe.Entity != null && foe.Entity.CurrentHealth > 0)
                {
                    return true;
                }
            }

            return false;
        }

        /// <summary>An encounter counts as killed when its last foe dies.</summary>
        private void HandleFoeDeath(BoundEncounter encounter)
        {
            if (encounter.defeated || AnyAlive(encounter))
            {
                return;
            }

            encounter.defeated = true;
            string nodeId = encounter.data.nodeId;
            if (!string.IsNullOrEmpty(encounter.data.dropsKeyId))
            {
                scriptRunner.GrantKey(encounter.data.dropsKeyId);
                HandleDisplayMessage("Found key: " + encounter.data.dropsKeyId);
            }

            scriptRunner.RaiseEvent("onKill", nodeId);
        }

        private void UnbindEncounters()
        {
            for (int i = 0; i < killUnsubscribers.Count; i++)
            {
                killUnsubscribers[i]();
            }

            killUnsubscribers.Clear();
            boundEncounters.Clear();
        }

        /// <summary>Encounters that a rule spawns; they stay hidden until it does.</summary>
        private HashSet<string> SpawnTargets()
        {
            HashSet<string> targets = new HashSet<string>(StringComparer.Ordinal);
            if (scriptRules == null || scriptRules.rules == null)
            {
                return targets;
            }

            foreach (AstrolabeScriptRule rule in scriptRules.rules)
            {
                if (rule == null || rule.actions == null)
                {
                    continue;
                }

                foreach (AstrolabeScriptAction action in rule.actions)
                {
                    if (action != null && string.Equals(action.type, "spawn", StringComparison.Ordinal) && !string.IsNullOrEmpty(action.targetNodeId))
                    {
                        targets.Add(action.targetNodeId);
                    }
                }
            }

            return targets;
        }

        private void HandleSpawnEntity(string targetNodeId, string entityValue)
        {
            BoundEncounter encounter;
            if (!string.IsNullOrEmpty(targetNodeId) && boundEncounters.TryGetValue(targetNodeId, out encounter) && encounter.foes.Count > 0)
            {
                spawnedTargets.Add(targetNodeId);
                if (encounter.waiting)
                {
                    encounter.waiting = false;
                    foreach (DaggerfallEntityBehaviour foe in encounter.foes)
                    {
                        if (foe != null && foe.Entity != null && foe.Entity.CurrentHealth > 0)
                        {
                            foe.gameObject.SetActive(true);
                        }
                    }
                }

                return;
            }

            int enemyId;
            if (!insideManagedDungeon || dungeonRoot == null || !int.TryParse(entityValue, out enemyId) || !Enum.IsDefined(typeof(MobileTypes), enemyId))
            {
                LogUnsupportedOnce("spawn", "entity '" + entityValue + "' at '" + targetNodeId + "' is not a Daggerfall enemy id.");
                return;
            }

            AstrolabeBindingHint hint;
            Vector3 local;
            if (!string.IsNullOrEmpty(targetNodeId) && bindingHints.TryGetValue(targetNodeId, out hint) && hint.hasPosition)
            {
                local = hint.position + Vector3.up;
            }
            else if (!TryGetPlayerFeet(out local))
            {
                return;
            }

            MobileTypes mobileType = (MobileTypes)enemyId;
            GameObject spawned = GameObjectHelper.CreateEnemy(mobileType.ToString(), mobileType, local, MobileGender.Unspecified, dungeonRoot);
            if (spawned != null)
            {
                // A save id makes Daggerfall Unity store the foe with the game.
                DaggerfallEnemy enemy = spawned.GetComponent<DaggerfallEnemy>();
                if (enemy != null)
                {
                    enemy.LoadID = DaggerfallUnity.NextUID;
                }

                activeRuntimeObjects.Add(spawned);
            }
        }
    }
}
