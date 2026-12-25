using System;
using System.Collections.Generic;
using System.IO;
using DaggerfallConnect;
using DaggerfallWorkshop;
using DaggerfallWorkshop.Game;
using DaggerfallWorkshop.Game.Serialization;
using DaggerfallWorkshop.Game.Utility;
using DaggerfallWorkshop.Game.Utility.ModSupport;
using UnityEngine;

namespace AstrolabeRuntime
{
    /// <summary>
    /// Static Daggerfall Unity companion mod that reads inert AstrolabeScripts
    /// JSON sidecars produced by Astrolabe. Never executes per-dungeon code.
    /// </summary>
    public sealed partial class AstrolabeRuntimeMod : MonoBehaviour
    {
        private static Mod mod;
        private static AstrolabeRuntimeMod instance;

        private readonly AstrolabeScriptRunner scriptRunner = new AstrolabeScriptRunner();
        private readonly List<GameObject> activeRuntimeObjects = new List<GameObject>();
        private readonly Dictionary<string, AstrolabePatrolPath> patrolLookup = new Dictionary<string, AstrolabePatrolPath>(StringComparer.Ordinal);
        private readonly Dictionary<string, AstrolabeBindingHint> bindingHints = new Dictionary<string, AstrolabeBindingHint>(StringComparer.Ordinal);
        private readonly Dictionary<string, GameObject> boundTargets = new Dictionary<string, GameObject>(StringComparer.Ordinal);
        private readonly Dictionary<string, AstrolabeNpcEntry> npcLookup = new Dictionary<string, AstrolabeNpcEntry>(StringComparer.Ordinal);
        private readonly HashSet<string> activeZoneKeys = new HashSet<string>(StringComparer.Ordinal);
        private readonly HashSet<string> reachedPortals = new HashSet<string>(StringComparer.Ordinal);
        private Transform[] dungeonTransforms = new Transform[0];
        private Transform dungeonRoot;
        private readonly HashSet<string> unsupportedLogged = new HashSet<string>(StringComparer.Ordinal);

        private AstrolabeRuntimeManifest manifest;
        private AstrolabeCustomEncountersFile customEncounters;
        private AstrolabePatrolPathsFile patrolPaths;
        private AstrolabeScriptRulesFile scriptRules;
        private AstrolabeActionLinksFile actionLinks;
        private AstrolabeScaleOverridesFile scaleOverrides;
        private AstrolabeAmbientSoundsFile ambientSounds;
        private AstrolabeStageLinksFile stageLinks;
        private AstrolabeNpcsFile npcs;
        private AstrolabeLiquidsFile liquids;
        private AstrolabeAmbientZonesFile ambientZones;
        private AstrolabeBindingsFile bindings;
        private AstrolabeTriggersFile triggers;
        // Things done to the dungeon that Daggerfall Unity undoes when the player leaves it.
        private readonly HashSet<string> unlockedTargets = new HashSet<string>(StringComparer.Ordinal);
        private readonly HashSet<string> movedTargets = new HashSet<string>(StringComparer.Ordinal);
        private bool insideManagedDungeon;
        // Counts down after entry or load, so every object in the dungeon has started before it is changed.
        private int settleFrames;
        private bool runActive;
        private bool runFromSave;
        private string activeScriptsDir;
        private float liquidDamageCarry;

        public static AstrolabeRuntimeMod Instance
        {
            get { return instance; }
        }

        [Invoke(StateManager.StateTypes.Start, 0)]
        public static void Init(InitParams initParams)
        {
            mod = initParams.Mod;
            GameObject host = new GameObject("AstrolabeRuntimeMod");
            DontDestroyOnLoad(host);
            instance = host.AddComponent<AstrolabeRuntimeMod>();
            instance.Bootstrap();
            mod.SaveDataInterface = new AstrolabeSaveInterface(instance);
            mod.IsReady = true;
        }

        public AstrolabeScriptRunner ScriptRunner
        {
            get { return scriptRunner; }
        }

        /// <summary>Raised when the player reaches a stage-links portal: (portal nodeId, targetStageId, targetSpawnTag).</summary>
        public Action<string, string, string> OnPortalReached;

        private void Bootstrap()
        {
            WireScriptRunnerCallbacks();
            RegisterLifecycleHooks();

            activeScriptsDir = ResolveScriptsDirectory();
            if (string.IsNullOrEmpty(activeScriptsDir) || !Directory.Exists(activeScriptsDir))
            {
                Debug.Log("[AstrolabeRuntime] No AstrolabeScripts directory found. Standing by.");
                return;
            }

            LoadSidecarsFromDirectory(activeScriptsDir);
        }

        private string ResolveScriptsDirectory()
        {
            string streamingPath = Path.Combine(Application.streamingAssetsPath, AstrolabeRuntimeConstants.SidecarFolderName);
            if (Directory.Exists(streamingPath))
            {
                return streamingPath;
            }

            if (mod != null && !string.IsNullOrEmpty(mod.DirPath))
            {
                string modLocalPath = Path.Combine(mod.DirPath, AstrolabeRuntimeConstants.SidecarFolderName);
                if (Directory.Exists(modLocalPath))
                {
                    return modLocalPath;
                }
            }

            return streamingPath;
        }

        private void WireScriptRunnerCallbacks()
        {
            scriptRunner.OnUnlockTarget = HandleUnlockTarget;
            scriptRunner.OnActivateTarget = HandleActivateTarget;
            scriptRunner.OnSpawnEntity = HandleSpawnEntity;
            scriptRunner.OnDisplayMessage = HandleDisplayMessage;
            scriptRunner.OnGrantKey = HandleGrantKey;
            scriptRunner.OnCompleteBeat = HandleCompleteBeat;
            scriptRunner.QuestSpeaksFor = QuestSpeaksFor;
            scriptRunner.QuestDelivers = QuestDelivers;
        }

        private void RegisterLifecycleHooks()
        {
            PlayerEnterExit.OnTransitionDungeonInterior += HandleDungeonEnter;
            PlayerEnterExit.OnTransitionDungeonExterior += HandleDungeonExit;
            PlayerEnterExit.OnTransitionInterior += HandleDungeonExit;
            SaveLoadManager.OnStartLoad += HandleLoadStarted;
            SaveLoadManager.OnLoad += HandleLoadFinished;
            StartGameBehaviour.OnNewGame += HandleNewGame;
        }

        private void OnDestroy()
        {
            PlayerEnterExit.OnTransitionDungeonInterior -= HandleDungeonEnter;
            PlayerEnterExit.OnTransitionDungeonExterior -= HandleDungeonExit;
            PlayerEnterExit.OnTransitionInterior -= HandleDungeonExit;
            SaveLoadManager.OnStartLoad -= HandleLoadStarted;
            SaveLoadManager.OnLoad -= HandleLoadFinished;
            StartGameBehaviour.OnNewGame -= HandleNewGame;
            Deactivate();
        }

        private void Update()
        {
            if (!insideManagedDungeon || !runActive)
            {
                return;
            }

            // Recall, death, and other jumps can leave the dungeon without raising its exit event.
            if (dungeonRoot == null || !GameManager.Instance.PlayerEnterExit.IsPlayerInsideDungeon)
            {
                Deactivate();
                return;
            }

            if (settleFrames > 0)
            {
                settleFrames--;
                if (settleFrames == 0)
                {
                    SettleRun();
                }

                return;
            }

            UpdateDialogue();
            if (GameManager.IsGamePaused)
            {
                return;
            }

            UpdateQuest(Time.deltaTime);
            scriptRunner.Tick(Time.deltaTime);
            UpdateActivationInput();

            Vector3 feet;
            if (TryGetPlayerFeet(out feet))
            {
                UpdateAmbientZones(feet + new Vector3(0f, AstrolabeRuntimeConstants.EyeHeightMeters, 0f));
                UpdateLiquidDamage(feet, Time.deltaTime);
                UpdatePortals(feet);
                UpdateTriggers(feet, Time.deltaTime);
            }
        }

        public bool LoadSidecarsFromDirectory(string scriptsDir)
        {
            string manifestPath = Path.Combine(scriptsDir, AstrolabeRuntimeConstants.ManifestFileName);
            if (!File.Exists(manifestPath))
            {
                Debug.LogWarning("[AstrolabeRuntime] Missing manifest file: " + manifestPath);
                return false;
            }

            string manifestJson = File.ReadAllText(manifestPath);
            manifest = JsonUtility.FromJson<AstrolabeRuntimeManifest>(manifestJson);
            if (manifest == null || !string.Equals(manifest.format, AstrolabeRuntimeConstants.ExpectedManifestFormat, StringComparison.Ordinal))
            {
                string foundFormat = manifest == null ? "<null>" : manifest.format;
                Debug.LogError("[AstrolabeRuntime] Unsupported manifest format '" + foundFormat + "'. Expected '" + AstrolabeRuntimeConstants.ExpectedManifestFormat + "'.");
                manifest = null;
                return false;
            }

            string encountersJson;
            customEncounters = LoadSidecarWithRaw<AstrolabeCustomEncountersFile>(scriptsDir, "custom-encounters.json", out encountersJson);
            AstrolabeJsonHelpers.HydrateCustomEncounters(encountersJson, customEncounters);

            string patrolsJson;
            patrolPaths = LoadSidecarWithRaw<AstrolabePatrolPathsFile>(scriptsDir, "patrol-paths.json", out patrolsJson);
            AstrolabeJsonHelpers.HydratePatrolPoints(patrolsJson, patrolPaths);
            RebuildPatrolLookup();

            string rulesJson;
            scriptRules = LoadSidecarWithRaw<AstrolabeScriptRulesFile>(scriptsDir, "script-rules.json", out rulesJson);
            AstrolabeJsonHelpers.HydrateScriptRules(rulesJson, scriptRules);

            string actionLinksJson;
            actionLinks = LoadSidecarWithRaw<AstrolabeActionLinksFile>(scriptsDir, "action-links.json", out actionLinksJson);
            AstrolabeJsonHelpers.HydrateActionLinks(actionLinksJson, actionLinks);

            string scalesJson;
            scaleOverrides = LoadSidecarWithRaw<AstrolabeScaleOverridesFile>(scriptsDir, "scale-overrides.json", out scalesJson);
            AstrolabeJsonHelpers.HydrateScaleOverrides(scalesJson, scaleOverrides);

            string soundsJson;
            ambientSounds = LoadSidecarWithRaw<AstrolabeAmbientSoundsFile>(scriptsDir, "ambient-sounds.json", out soundsJson);
            AstrolabeJsonHelpers.HydrateAmbientSounds(soundsJson, ambientSounds);

            string stageLinksJson;
            stageLinks = LoadSidecarWithRaw<AstrolabeStageLinksFile>(scriptsDir, "stage-links.json", out stageLinksJson);
            if (stageLinks != null && !string.IsNullOrEmpty(stageLinks.format) &&
                !string.Equals(stageLinks.format, AstrolabeRuntimeConstants.ExpectedStageLinksFormat, StringComparison.Ordinal))
            {
                Debug.LogWarning("[AstrolabeRuntime] Ignored stage-links.json with unsupported format '" + stageLinks.format + "'.");
                stageLinks = null;
            }
            AstrolabeJsonHelpers.HydrateStageLinks(stageLinksJson, stageLinks);

            string npcsJson;
            npcs = LoadSidecarWithRaw<AstrolabeNpcsFile>(scriptsDir, "npcs.json", out npcsJson);
            AstrolabeJsonHelpers.HydrateNpcs(npcsJson, npcs);

            string liquidsJson;
            liquids = LoadSidecarWithRaw<AstrolabeLiquidsFile>(scriptsDir, "liquids.json", out liquidsJson);
            AstrolabeJsonHelpers.HydrateLiquids(liquidsJson, liquids);

            string zonesJson;
            ambientZones = LoadSidecarWithRaw<AstrolabeAmbientZonesFile>(scriptsDir, "ambient-zones.json", out zonesJson);
            AstrolabeJsonHelpers.HydrateAmbientZones(zonesJson, ambientZones);

            string bindingsJson;
            bindings = LoadSidecarWithRaw<AstrolabeBindingsFile>(scriptsDir, "bindings.json", out bindingsJson);
            AstrolabeJsonHelpers.HydrateBindings(bindingsJson, bindings);

            string triggersJson;
            triggers = LoadSidecarWithRaw<AstrolabeTriggersFile>(scriptsDir, "triggers.json", out triggersJson);
            AstrolabeJsonHelpers.HydrateTriggers(triggersJson, triggers);

            RegisterQuestPlace();
            RebuildBindingHints();
            scriptRunner.Initialize(scriptRules);
            Debug.Log("[AstrolabeRuntime] Loaded inert sidecars for format '" + manifest.format + "' with " + scriptRunner.RuleCount + " valid rule(s) and " + bindingHints.Count + " binding hint(s).");
            return true;
        }

        private T LoadSidecarWithRaw<T>(string scriptsDir, string fileName, out string rawJson) where T : class
        {
            rawJson = null;
            string path = Path.Combine(scriptsDir, fileName);
            if (!File.Exists(path))
            {
                return null;
            }

            rawJson = File.ReadAllText(path);
            if (string.IsNullOrEmpty(rawJson))
            {
                return null;
            }

            return JsonUtility.FromJson<T>(rawJson);
        }

        private void RebuildPatrolLookup()
        {
            patrolLookup.Clear();
            if (patrolPaths == null || patrolPaths.patrols == null)
            {
                return;
            }

            for (int i = 0; i < patrolPaths.patrols.Length; i++)
            {
                AstrolabePatrolPath patrol = patrolPaths.patrols[i];
                if (patrol != null && !string.IsNullOrEmpty(patrol.nodeId))
                {
                    patrolLookup[patrol.nodeId] = patrol;
                }
            }
        }

        private void AddHint(string nodeId, bool hasPosition, Vector3 position, string blockName, int modelId, int textureArchive, int textureRecord)
        {
            if (string.IsNullOrEmpty(nodeId))
            {
                return;
            }

            AstrolabeBindingHint hint;
            if (!bindingHints.TryGetValue(nodeId, out hint))
            {
                hint = new AstrolabeBindingHint { nodeId = nodeId };
                bindingHints[nodeId] = hint;
            }

            if (hasPosition && !hint.hasPosition)
            {
                hint.position = position;
                hint.hasPosition = true;
            }

            if (string.IsNullOrEmpty(hint.blockName) && !string.IsNullOrEmpty(blockName))
            {
                hint.blockName = blockName;
            }

            if (hint.modelId <= 0 && modelId > 0)
            {
                hint.modelId = modelId;
            }

            if (hint.textureArchive < 0 && textureArchive > 0)
            {
                hint.textureArchive = textureArchive;
                hint.textureRecord = textureRecord;
            }
        }

        /// <summary>
        /// Indexes every sidecar entry's deterministic binding fields by nodeId so any action target can be
        /// resolved by block, model, and position instead of by GameObject name alone.
        /// </summary>
        private void RebuildBindingHints()
        {
            bindingHints.Clear();
            npcLookup.Clear();
            encounterIds.Clear();
            if (bindings != null && bindings.bindings != null)
            {
                foreach (AstrolabeBinding b in bindings.bindings)
                {
                    if (b != null) AddHint(b.nodeId, b.hasPosition, b.parsedPosition, b.blockName, b.modelId, b.textureArchive, b.textureRecord);
                }
            }

            if (customEncounters != null && customEncounters.encounters != null)
            {
                foreach (AstrolabeCustomEncounter e in customEncounters.encounters)
                {
                    if (e == null) continue;
                    AddHint(e.nodeId, e.hasPosition, e.parsedPosition, e.blockName, -1, -1, -1);
                    if (!string.IsNullOrEmpty(e.nodeId)) encounterIds.Add(e.nodeId);
                }
            }

            if (patrolPaths != null && patrolPaths.patrols != null)
            {
                foreach (AstrolabePatrolPath p in patrolPaths.patrols)
                {
                    if (p != null) AddHint(p.nodeId, p.hasPosition, p.parsedPosition, p.blockName, -1, -1, -1);
                }
            }

            if (scriptRules != null && scriptRules.rules != null)
            {
                foreach (AstrolabeScriptRule r in scriptRules.rules)
                {
                    if (r != null) AddHint(r.nodeId, r.hasPosition, r.parsedPosition, r.blockName, r.modelId, -1, -1);
                }
            }

            if (actionLinks != null && actionLinks.crossBlockActionLinks != null)
            {
                foreach (AstrolabeActionLink l in actionLinks.crossBlockActionLinks)
                {
                    if (l == null) continue;
                    AddHint(l.sourceNodeId, l.hasPosition, l.parsedPosition, l.blockName, l.modelId, -1, -1);
                    AddHint(l.targetNodeId, l.hasTargetPosition, l.parsedTargetPosition, l.targetBlockName, l.targetModelId, -1, -1);
                }
            }

            if (scaleOverrides != null && scaleOverrides.scaleOverrides != null)
            {
                foreach (AstrolabeScaleOverride s in scaleOverrides.scaleOverrides)
                {
                    if (s != null) AddHint(s.nodeId, s.hasPosition, s.parsedPosition, s.blockName, s.modelId, -1, -1);
                }
            }

            if (ambientSounds != null && ambientSounds.ambientSounds != null)
            {
                foreach (AstrolabeAmbientSound a in ambientSounds.ambientSounds)
                {
                    if (a != null) AddHint(a.nodeId, a.hasPosition, a.parsedPosition, a.blockName, -1, -1, -1);
                }
            }

            if (npcs != null && npcs.npcs != null)
            {
                foreach (AstrolabeNpcEntry n in npcs.npcs)
                {
                    if (n == null) continue;
                    AddHint(n.nodeId, n.hasPosition, n.parsedPosition, n.blockName, -1, n.textureArchive, n.textureRecord);
                    if (!string.IsNullOrEmpty(n.nodeId)) npcLookup[n.nodeId] = n;
                }
            }

            if (stageLinks != null && stageLinks.portals != null)
            {
                foreach (AstrolabePortalLink p in stageLinks.portals)
                {
                    if (p != null) AddHint(p.nodeId, true, p.parsedPosition, null, -1, -1, -1);
                }
            }
        }

        /// <summary>
        /// Registers an explicit nodeId to GameObject binding; explicit bindings win over every other lookup.
        /// </summary>
        public void RegisterBoundTarget(string nodeId, GameObject target)
        {
            if (!string.IsNullOrEmpty(nodeId) && target != null)
            {
                boundTargets[nodeId] = target;
            }
        }

        /// <summary>Resolves a node by id using the binding hints indexed from the loaded sidecars.</summary>
        public GameObject FindBoundTarget(string nodeId)
        {
            AstrolabeBindingHint hint;
            if (!string.IsNullOrEmpty(nodeId) && bindingHints.TryGetValue(nodeId, out hint))
            {
                return FindBoundTarget(nodeId, hint.hasPosition ? hint.position : Vector3.zero, hint.hasPosition, hint.blockName, hint.modelId, hint.textureArchive, hint.textureRecord);
            }

            return FindBoundTarget(nodeId, Vector3.zero, false, null, -1, -1, -1);
        }

        /// <summary>
        /// Deterministic target resolution: the explicit nodeId map first, then the closest object inside the named
        /// RDB block whose model id matches within tolerance, then a tight proximity match, and only then GameObject
        /// name matching. Positions are stage-space meters in the dungeon root's local frame.
        /// </summary>
        public GameObject FindBoundTarget(string nodeId, Vector3 position, string blockName, int modelId)
        {
            return FindBoundTarget(nodeId, position, position != Vector3.zero, blockName, modelId, -1, -1);
        }

        public GameObject FindBoundTarget(string nodeId, Vector3 position, bool hasPosition, string blockName, int modelId, int textureArchive, int textureRecord)
        {
            GameObject explicitTarget;
            if (!string.IsNullOrEmpty(nodeId) && boundTargets.TryGetValue(nodeId, out explicitTarget))
            {
                if (explicitTarget != null)
                {
                    return explicitTarget;
                }

                boundTargets.Remove(nodeId);
            }

            // Encounters bind to live foes only; the marker at their position is a hidden editor sprite.
            if (!string.IsNullOrEmpty(nodeId) && encounterIds.Contains(nodeId))
            {
                return null;
            }

            if (hasPosition)
            {
                Transform chosen = FindNearest(position, blockName, modelId, textureArchive, textureRecord, AstrolabeRuntimeConstants.BindingToleranceMeters, AstrolabeRuntimeConstants.LooseBindingToleranceMeters);
                if (chosen != null)
                {
                    RegisterBoundTarget(nodeId, chosen.gameObject);
                    return chosen.gameObject;
                }
            }

            if (string.IsNullOrEmpty(nodeId))
            {
                return null;
            }

            GameObject byName = GameObject.Find(nodeId);
            if (byName != null)
            {
                RegisterBoundTarget(nodeId, byName);
            }

            return byName;
        }

        /// <summary>
        /// The nearest object with the authored model or sprite, else the nearest single object within the loose
        /// tolerance. A loose tolerance of zero accepts only the authored model or sprite.
        /// </summary>
        private Transform FindNearest(Vector3 position, string blockName, int modelId, int textureArchive, int textureRecord, float tolerance, float looseTolerance)
        {
            if (dungeonRoot == null)
            {
                return null;
            }

            string modelToken = modelId > 0 ? "ID=" + modelId + "]" : null;
            string flatToken = textureArchive > 0 ? "TEXTURE." + textureArchive.ToString("000") + ", Index=" + textureRecord + "]" : null;
            Transform best = null;
            float bestDist = float.MaxValue;
            Transform loose = null;
            float looseDist = float.MaxValue;
            for (int i = 0; i < dungeonTransforms.Length; i++)
            {
                Transform t = dungeonTransforms[i];
                if (t == null || t == dungeonRoot || (!string.IsNullOrEmpty(blockName) && !IsInsideBlock(t, blockName)))
                {
                    continue;
                }

                float dist = Vector3.Distance(dungeonRoot.InverseTransformPoint(t.position), position);
                bool identityMatch = (modelToken != null && t.name.IndexOf(modelToken, StringComparison.Ordinal) >= 0) ||
                    (flatToken != null && t.name.IndexOf(flatToken, StringComparison.Ordinal) >= 0);
                if (identityMatch && dist <= tolerance && dist < bestDist)
                {
                    best = t;
                    bestDist = dist;
                }
                else if (dist <= looseTolerance && dist < looseDist && IsSingleObject(t))
                {
                    loose = t;
                    looseDist = dist;
                }
            }

            return best != null ? best : loose;
        }

        /// <summary>False for block roots, grouping nodes, merged room meshes, hidden markers, and foes.</summary>
        private static bool IsSingleObject(Transform t)
        {
            return t.gameObject.activeInHierarchy &&
                (t.GetComponent<Renderer>() != null || t.GetComponent<Collider>() != null) &&
                t.name.IndexOf("CombinedModels", StringComparison.Ordinal) < 0 &&
                t.GetComponent<DaggerfallRDBBlock>() == null &&
                t.GetComponentInParent<DaggerfallEnemy>() == null;
        }

        private static bool IsInsideBlock(Transform t, string blockName)
        {
            for (Transform cur = t; cur != null; cur = cur.parent)
            {
                if (cur.name.IndexOf(blockName, StringComparison.OrdinalIgnoreCase) >= 0)
                {
                    return true;
                }
            }

            return false;
        }

        private void CacheDungeonTransforms()
        {
            DaggerfallDungeon dungeon = FindObjectOfType<DaggerfallDungeon>();
            dungeonRoot = dungeon != null ? dungeon.transform : null;
            dungeonTransforms = dungeonRoot != null ? dungeonRoot.GetComponentsInChildren<Transform>(true) : new Transform[0];
        }

        /// <summary>The player's feet in the dungeon root frame, the point Walk Mode tests volumes against.</summary>
        private bool TryGetPlayerFeet(out Vector3 feet)
        {
            feet = Vector3.zero;
            CharacterController body = GameManager.Instance != null ? GameManager.Instance.PlayerController : null;
            if (body == null || dungeonRoot == null)
            {
                return false;
            }

            Vector3 world = body.transform.position + body.center - new Vector3(0f, body.height * 0.5f, 0f);
            feet = dungeonRoot.InverseTransformPoint(world);
            return true;
        }

        /// <summary>Tracks an object this mod made and puts it in the dungeon, which removes it on every kind of exit.</summary>
        private void AddRuntimeObject(GameObject obj)
        {
            obj.transform.SetParent(dungeonRoot, true);
            activeRuntimeObjects.Add(obj);
        }

        private Vector3 LocalToWorld(Vector3 local)
        {
            return dungeonRoot != null ? dungeonRoot.TransformPoint(local) : local;
        }

        private void HandleDungeonEnter(PlayerEnterExit.TransitionEventArgs args)
        {
            Deactivate();
            if (manifest == null || !MatchesManifestDungeon(args))
            {
                return;
            }

            CacheDungeonTransforms();
            insideManagedDungeon = true;

            // On a load, movers and doors still stand where they were authored at this point.
            BindReferencedTargets();
            ApplyScaleOverrides();
            SpawnAmbientSounds();
            ApplyNpcs();
            ApplyActionLinks();
            ApplyStageLinks();
            ApplyLiquids();
            ApplyAmbientZones();
            ReportUnsupportedTriggers();

            // On a load, saved foes and saved progress arrive later, so the run starts in HandleLoadFinished.
            if (!SaveLoadManager.Instance.LoadInProgress)
            {
                BeginRun(false);
            }
        }

        private void BeginRun(bool fromSave)
        {
            runActive = true;
            runFromSave = fromSave;
            settleFrames = 2;
        }

        /// <summary>Runs once the dungeon is ready: binds foes, repeats earlier changes, and raises the entry event.</summary>
        private void SettleRun()
        {
            BindEncounters(runFromSave);
            LinkQuest();
            if (!runFromSave)
            {
                RepeatDungeonChanges();
            }

            scriptRunner.RaiseEvent("onEnter", "dungeon");
        }

        /// <summary>Daggerfall Unity rebuilds a dungeon on each entry, so doors opened by finished rules open again.</summary>
        private void RepeatDungeonChanges()
        {
            foreach (string nodeId in unlockedTargets)
            {
                UnlockTarget(nodeId);
            }

            foreach (string nodeId in movedTargets)
            {
                GameObject target = FindBoundTarget(nodeId);
                if (target != null)
                {
                    ActivateObject(target);
                }
            }
        }

        private void HandleLoadStarted(SaveData_v1 saveData)
        {
            RegisterQuestPlace();
            Deactivate();
        }

        private void HandleLoadFinished(SaveData_v1 saveData)
        {
            if (insideManagedDungeon)
            {
                CacheDungeonTransforms();
                BeginRun(true);
            }
        }

        private void HandleNewGame()
        {
            RegisterQuestPlace();
            RestoreProgress(null);
        }

        private string DungeonName
        {
            get { return manifest == null ? null : !string.IsNullOrEmpty(manifest.locationName) ? manifest.locationName : manifest.stageName; }
        }

        /// <summary>Progress for the save file, or null when no Astrolabe dungeon is installed.</summary>
        public AstrolabeSaveData CaptureProgress()
        {
            if (manifest == null)
            {
                return null;
            }

            AstrolabeSaveData data = new AstrolabeSaveData { dungeon = DungeonName };
            scriptRunner.SaveState(data);
            data.firedTriggers = new List<string>(firedTriggers);
            data.reachedPortals = new List<string>(reachedPortals);
            data.unlockedTargets = new List<string>(unlockedTargets);
            data.movedTargets = new List<string>(movedTargets);
            data.spawnedTargets = new List<string>(spawnedTargets);
            data.questSpoken = new List<string>(questSpoken);
            foreach (KeyValuePair<ulong, string> foe in foeEncounters)
            {
                data.foeLoadIds.Add(foe.Key.ToString());
                data.foeEncounters.Add(foe.Value);
            }

            return data;
        }

        /// <summary>Replaces all progress. Data from another dungeon, or null, starts the scenario over.</summary>
        public void RestoreProgress(AstrolabeSaveData data)
        {
            if (data != null && !string.Equals(data.dungeon, DungeonName, StringComparison.OrdinalIgnoreCase))
            {
                data = null;
            }

            scriptRunner.RestoreState(data);
            firedTriggers.Clear();
            reachedPortals.Clear();
            unlockedTargets.Clear();
            movedTargets.Clear();
            spawnedTargets.Clear();
            questSpoken.Clear();
            foeEncounters.Clear();
            if (data == null)
            {
                return;
            }

            AstrolabeScriptRunner.AddAll(firedTriggers, data.firedTriggers);
            AstrolabeScriptRunner.AddAll(reachedPortals, data.reachedPortals);
            AstrolabeScriptRunner.AddAll(unlockedTargets, data.unlockedTargets);
            AstrolabeScriptRunner.AddAll(movedTargets, data.movedTargets);
            AstrolabeScriptRunner.AddAll(spawnedTargets, data.spawnedTargets);
            AstrolabeScriptRunner.AddAll(questSpoken, data.questSpoken);
            for (int i = 0; data.foeLoadIds != null && data.foeEncounters != null && i < data.foeLoadIds.Count && i < data.foeEncounters.Count; i++)
            {
                ulong loadId;
                if (ulong.TryParse(data.foeLoadIds[i], out loadId))
                {
                    foeEncounters[loadId] = data.foeEncounters[i];
                }
            }
        }

        /// <summary>Finds every node that rules and triggers name, and logs the ones the dungeon does not have.</summary>
        private void BindReferencedTargets()
        {
            if (bindings == null || bindings.bindings == null)
            {
                return;
            }

            foreach (AstrolabeBinding b in bindings.bindings)
            {
                if (b == null || string.IsNullOrEmpty(b.nodeId) || encounterIds.Contains(b.nodeId))
                {
                    continue;
                }

                if (FindBoundTarget(b.nodeId) == null && (b.modelId > 0 || b.textureArchive > 0))
                {
                    Debug.LogWarning("[AstrolabeRuntime] No separate object found for '" + b.nodeId + "'. Clicks near its position still count.");
                }
            }
        }

        /// <summary>The manifest carries the installed location's name, which identifies the entered dungeon.</summary>
        private bool MatchesManifestDungeon(PlayerEnterExit.TransitionEventArgs args)
        {
            DaggerfallDungeon dungeon = args != null ? args.DaggerfallDungeon : null;
            if (dungeon == null)
            {
                dungeon = FindObjectOfType<DaggerfallDungeon>();
            }

            return dungeon != null &&
                !string.IsNullOrEmpty(DungeonName) &&
                string.Equals(dungeon.Summary.LocationName, DungeonName, StringComparison.OrdinalIgnoreCase);
        }

        private void LogUnsupportedOnce(string topic, string detail)
        {
            if (unsupportedLogged.Add(topic + "|" + detail))
            {
                Debug.LogWarning("[AstrolabeRuntime] " + topic + ": " + detail);
            }
        }

        /// <summary>Daggerfall Unity exposes no scenario-key use event, so onKeyUsed rules cannot fire here.</summary>
        private void ReportUnsupportedTriggers()
        {
            if (scriptRules == null || scriptRules.rules == null)
            {
                return;
            }

            for (int i = 0; i < scriptRules.rules.Length; i++)
            {
                AstrolabeScriptRule rule = scriptRules.rules[i];
                if (rule != null && string.Equals(rule.triggerEvent, "onKeyUsed", StringComparison.Ordinal))
                {
                    LogUnsupportedOnce("onKeyUsed", "no Daggerfall Unity key-use hook; rule '" + rule.nodeId + "' will not fire.");
                }
            }
        }

        private void HandleDungeonExit(PlayerEnterExit.TransitionEventArgs args)
        {
            Deactivate();
        }

        /// <summary>Stops everything in the current dungeon. Progress stays for the next visit and for saves.</summary>
        private void Deactivate()
        {
            UnbindEncounters();
            runningQuest = null;
            insideManagedDungeon = false;
            runActive = false;
            settleFrames = 0;
            RestoreFog();
            StopZoneAudio();
            EndDialogue();
            activeZoneKeys.Clear();
            trapCooldowns.Clear();
            gatedTriggers.Clear();
            liquidDamageCarry = 0f;
            boundTargets.Clear();
            CleanupRuntimeObjects();
            dungeonRoot = null;
            dungeonTransforms = new Transform[0];
        }

        private void ApplyScaleOverrides()
        {
            if (scaleOverrides == null || scaleOverrides.scaleOverrides == null)
            {
                return;
            }

            for (int i = 0; i < scaleOverrides.scaleOverrides.Length; i++)
            {
                AstrolabeScaleOverride entry = scaleOverrides.scaleOverrides[i];
                if (entry == null || string.IsNullOrEmpty(entry.nodeId))
                {
                    continue;
                }

                Transform target = entry.hasPosition && entry.modelId > 0
                    ? FindNearest(entry.parsedPosition, entry.blockName, entry.modelId, -1, -1, AstrolabeRuntimeConstants.BindingToleranceMeters, 0f)
                    : null;
                if (target == null)
                {
                    Debug.LogWarning("[AstrolabeRuntime] Scale of '" + entry.nodeId + "' not applied: its model is not a separate object in this dungeon.");
                    continue;
                }

                target.localScale = entry.parsedScale;
                RegisterBoundTarget(entry.nodeId, target.gameObject);
            }
        }

        private void SpawnAmbientSounds()
        {
            if (ambientSounds == null || ambientSounds.ambientSounds == null)
            {
                return;
            }

            for (int i = 0; i < ambientSounds.ambientSounds.Length; i++)
            {
                AstrolabeAmbientSound entry = ambientSounds.ambientSounds[i];
                if (entry == null)
                {
                    continue;
                }

                GameObject emitter = new GameObject("AstrolabeAmbient_" + (entry.nodeId ?? i.ToString()));
                emitter.transform.position = LocalToWorld(entry.parsedPosition);
                AudioSource audio = emitter.AddComponent<AudioSource>();
                audio.spatialBlend = 1f;
                audio.rolloffMode = AudioRolloffMode.Linear;
                audio.minDistance = 1f;
                audio.maxDistance = entry.radius > 1f ? entry.radius : 12f;
                audio.volume = Mathf.Clamp01(entry.volume > 0f ? entry.volume : 0.7f) * DaggerfallUnity.Settings.SoundVolume;
                audio.loop = entry.loop;
                audio.playOnAwake = false;

                AudioClip clip = SoundById(entry.soundIndex);
                if (clip != null)
                {
                    audio.clip = clip;
                    audio.Play();
                }

                AddRuntimeObject(emitter);
            }
        }

        /// <summary>Binds every NPC billboard, applies its authored yaw, and attaches its patrol route when present.</summary>
        private void ApplyNpcs()
        {
            if (npcs == null || npcs.npcs == null)
            {
                return;
            }

            for (int i = 0; i < npcs.npcs.Length; i++)
            {
                AstrolabeNpcEntry npc = npcs.npcs[i];
                if (npc == null || string.IsNullOrEmpty(npc.nodeId))
                {
                    continue;
                }

                GameObject actor = FindBoundTarget(npc.nodeId, npc.parsedPosition, npc.hasPosition, npc.blockName, -1, npc.textureArchive, npc.textureRecord);
                if (actor == null)
                {
                    Debug.LogWarning("[AstrolabeRuntime] NPC '" + npc.nodeId + "' has no bound billboard.");
                    continue;
                }

                if (Mathf.Abs(npc.yawDeg) > 0.001f)
                {
                    actor.transform.localRotation = Quaternion.Euler(0f, npc.yawDeg, 0f);
                }

                AstrolabePatrolPath pathData;
                if (!string.IsNullOrEmpty(npc.routeNodeId) && patrolLookup.TryGetValue(npc.routeNodeId, out pathData))
                {
                    AttachPatrol(actor, pathData, pathData.speed, npc.parsedPosition);
                }
            }
        }

        /// <summary>Chains cross-block action links through native DaggerfallAction NextObject and PreviousObject fields.</summary>
        private void ApplyActionLinks()
        {
            if (actionLinks == null || actionLinks.crossBlockActionLinks == null)
            {
                return;
            }

            for (int i = 0; i < actionLinks.crossBlockActionLinks.Length; i++)
            {
                AstrolabeActionLink link = actionLinks.crossBlockActionLinks[i];
                if (link == null || string.IsNullOrEmpty(link.sourceNodeId) || string.IsNullOrEmpty(link.targetNodeId))
                {
                    continue;
                }

                GameObject source = FindBoundTarget(link.sourceNodeId, link.parsedPosition, link.hasPosition, link.blockName, link.modelId, -1, -1);
                GameObject target = FindBoundTarget(link.targetNodeId, link.parsedTargetPosition, link.hasTargetPosition, link.targetBlockName, link.targetModelId, -1, -1);
                if (source == null || target == null)
                {
                    Debug.LogWarning("[AstrolabeRuntime] Action link '" + link.sourceNodeId + "' -> '" + link.targetNodeId + "' could not bind both ends.");
                    continue;
                }

                DaggerfallAction sourceAction = source.GetComponent<DaggerfallAction>();
                DaggerfallAction targetAction = target.GetComponent<DaggerfallAction>();
                if (sourceAction != null)
                {
                    sourceAction.NextObject = target;
                }

                if (targetAction != null)
                {
                    targetAction.PreviousObject = source;
                }
            }
        }

        /// <summary>Binds portal markers; exterior blocks and mesh assets are logged because vanilla DFU cannot place them.</summary>
        private void ApplyStageLinks()
        {
            if (stageLinks == null)
            {
                return;
            }

            int portalCount = stageLinks.portals != null ? stageLinks.portals.Length : 0;
            int blockCount = stageLinks.exteriorBlocks != null ? stageLinks.exteriorBlocks.Length : 0;
            int meshCount = stageLinks.meshAssets != null ? stageLinks.meshAssets.Length : 0;
            for (int i = 0; i < portalCount; i++)
            {
                AstrolabePortalLink portal = stageLinks.portals[i];
                if (portal == null || string.IsNullOrEmpty(portal.nodeId))
                {
                    continue;
                }

                GameObject marker = new GameObject("AstrolabePortal_" + portal.nodeId);
                marker.transform.position = LocalToWorld(portal.parsedPosition);
                AddRuntimeObject(marker);
                RegisterBoundTarget(portal.nodeId, marker);
            }

            if (blockCount + meshCount > 0)
            {
                Debug.Log("[AstrolabeRuntime] stage-links.json lists " + blockCount + " exterior block(s) and " + meshCount + " mesh asset(s); vanilla DFU keeps them as data only.");
            }
        }

        private void UpdatePortals(Vector3 feet)
        {
            if (stageLinks == null || stageLinks.portals == null)
            {
                return;
            }

            for (int i = 0; i < stageLinks.portals.Length; i++)
            {
                AstrolabePortalLink portal = stageLinks.portals[i];
                if (portal == null || string.IsNullOrEmpty(portal.nodeId) || reachedPortals.Contains(portal.nodeId))
                {
                    continue;
                }

                if (Vector3.Distance(feet, portal.parsedPosition) > AstrolabeRuntimeConstants.BindingToleranceMeters)
                {
                    continue;
                }

                if (!string.IsNullOrEmpty(portal.lockKeyId) && !scriptRunner.HasKey(portal.lockKeyId))
                {
                    continue;
                }

                ReachPortal(portal);
            }
        }

        private void ReachPortal(AstrolabePortalLink portal)
        {
            reachedPortals.Add(portal.nodeId);
            HandleDisplayMessage("Passage to " + portal.targetStageId);
            if (OnPortalReached != null)
            {
                OnPortalReached(portal.nodeId, portal.targetStageId, portal.targetSpawnTag);
            }
        }

        /// <summary>Builds one trigger volume per liquid plane at its authored position and size.</summary>
        private void ApplyLiquids()
        {
            if (liquids == null || liquids.liquids == null)
            {
                return;
            }

            for (int i = 0; i < liquids.liquids.Length; i++)
            {
                AstrolabeLiquidPlane liquid = liquids.liquids[i];
                if (liquid == null)
                {
                    continue;
                }

                float depth = liquid.depth > 0f ? liquid.depth : 1f;
                GameObject plane = GameObject.CreatePrimitive(PrimitiveType.Cube);
                plane.name = "AstrolabeLiquid_" + (liquid.key ?? i.ToString());
                plane.transform.position = LocalToWorld(liquid.parsedPosition - new Vector3(0f, depth * 0.5f, 0f));
                plane.transform.localScale = new Vector3(Mathf.Max(0.1f, liquid.parsedSize.x), depth, Mathf.Max(0.1f, liquid.parsedSize.y));
                Collider collider = plane.GetComponent<Collider>();
                if (collider != null)
                {
                    collider.isTrigger = true;
                }

                Renderer renderer = plane.GetComponent<Renderer>();
                if (renderer != null)
                {
                    renderer.material.color = liquid.parsedColor;
                }

                AddRuntimeObject(plane);
            }
        }

        private void UpdateLiquidDamage(Vector3 feet, float deltaTime)
        {
            if (liquids == null || liquids.liquids == null || deltaTime <= 0f)
            {
                return;
            }

            float dps = 0f;
            for (int i = 0; i < liquids.liquids.Length; i++)
            {
                AstrolabeLiquidPlane liquid = liquids.liquids[i];
                if (liquid == null || liquid.damagePerSec <= 0f)
                {
                    continue;
                }

                Vector3 d = feet - liquid.parsedPosition;
                float depth = liquid.depth > 0f ? liquid.depth : 1f;
                bool inside = Mathf.Abs(d.x) <= liquid.parsedSize.x * 0.5f && Mathf.Abs(d.z) <= liquid.parsedSize.y * 0.5f && d.y <= 0.1f && d.y >= -depth;
                if (inside)
                {
                    dps = Mathf.Max(dps, liquid.damagePerSec);
                }
            }

            if (dps <= 0f)
            {
                liquidDamageCarry = 0f;
                return;
            }

            liquidDamageCarry += dps * deltaTime;
            int whole = Mathf.FloorToInt(liquidDamageCarry);
            if (whole > 0 && GameManager.Instance != null && GameManager.Instance.PlayerEntity != null)
            {
                liquidDamageCarry -= whole;
                GameManager.Instance.PlayerEntity.DecreaseHealth(whole);
            }
        }

        /// <summary>The route keeps the actor's height above its authored position, since sprites and foes pivot at their middle.</summary>
        private void AttachPatrol(GameObject actor, AstrolabePatrolPath pathData, float speed, Vector3 authoredPosition)
        {
            AstrolabePatrolController controller = actor.GetComponent<AstrolabePatrolController>();
            if (controller == null)
            {
                controller = actor.AddComponent<AstrolabePatrolController>();
            }

            CharacterController body = actor.GetComponent<CharacterController>();
            float lift = body != null ? body.height * 0.5f : actor.transform.position.y - LocalToWorld(authoredPosition).y;
            Vector3[] points = PatrolWorldPoints(pathData.parsedPoints);
            for (int i = 0; points != null && i < points.Length; i++)
            {
                points[i].y += lift;
            }

            controller.Configure(pathData.nodeId, points, speed, pathData.waitSec, pathData.loop);
        }

        /// <summary>Patrol points are authored in the dungeon root frame, so they move to world space first.</summary>
        private Vector3[] PatrolWorldPoints(Vector3[] local)
        {
            if (local == null)
            {
                return null;
            }

            Vector3[] world = new Vector3[local.Length];
            for (int i = 0; i < local.Length; i++)
            {
                world[i] = LocalToWorld(local[i]);
            }

            return world;
        }

        private void CleanupRuntimeObjects()
        {
            for (int i = 0; i < activeRuntimeObjects.Count; i++)
            {
                GameObject obj = activeRuntimeObjects[i];
                if (obj != null)
                {
                    Destroy(obj);
                }
            }

            activeRuntimeObjects.Clear();
        }

        private void HandleUnlockTarget(string targetNodeId)
        {
            if (UnlockTarget(targetNodeId))
            {
                unlockedTargets.Add(targetNodeId);
            }
            else
            {
                LogUnsupportedOnce("unlock", "no door found for '" + targetNodeId + "'.");
            }
        }

        private bool UnlockTarget(string targetNodeId)
        {
            GameObject target = FindBoundTarget(targetNodeId);
            DaggerfallActionDoor door = target != null ? target.GetComponent<DaggerfallActionDoor>() : null;
            if (door == null)
            {
                return false;
            }

            door.CurrentLockValue = 0;
            return true;
        }

        private void HandleActivateTarget(string targetNodeId)
        {
            GameObject target = FindBoundTarget(targetNodeId);
            if (target == null || !ActivateObject(target))
            {
                LogUnsupportedOnce("activate", "nothing to activate at '" + targetNodeId + "'.");
                return;
            }

            DaggerfallAction action = target.GetComponent<DaggerfallAction>();
            if (action == null)
            {
                movedTargets.Add(targetNodeId);
            }
            else if (OnlyMoves(action) && !movedTargets.Remove(targetNodeId))
            {
                // A second activation moves the object back, so only odd counts are kept.
                movedTargets.Add(targetNodeId);
            }
        }

        /// <summary>Runs an object's action whatever its own trigger type is, or opens a plain door.</summary>
        private bool ActivateObject(GameObject target)
        {
            DaggerfallAction action = target.GetComponent<DaggerfallAction>();
            if (action != null)
            {
                action.Receive(gameObject, DaggerfallAction.TriggerTypes.ActionObject);
                return true;
            }

            DaggerfallActionDoor door = target.GetComponent<DaggerfallActionDoor>();
            if (door == null)
            {
                return false;
            }

            door.SetOpen(true, false, true);
            return true;
        }

        /// <summary>True when an action and its chain only move objects, so repeating it cannot hurt or teleport the player.</summary>
        private static bool OnlyMoves(DaggerfallAction action)
        {
            for (int i = 0; i < 32 && action != null; i++)
            {
                bool safe = action.ActionFlag <= DFBlock.RdbActionFlags.Rotation ||
                    action.ActionFlag == DFBlock.RdbActionFlags.Activate ||
                    action.ActionFlag == DFBlock.RdbActionFlags.UnlockDoor ||
                    action.ActionFlag == DFBlock.RdbActionFlags.OpenDoor;
                if (!safe)
                {
                    return false;
                }

                action = action.NextObject != null ? action.NextObject.GetComponent<DaggerfallAction>() : null;
            }

            return true;
        }

        private void HandleDisplayMessage(string messageText)
        {
            if (!string.IsNullOrEmpty(messageText))
            {
                DaggerfallUI.AddHUDText(messageText);
            }
        }

        private void HandleGrantKey(string keyId)
        {
            if (!string.IsNullOrEmpty(keyId))
            {
                Debug.Log("[AstrolabeRuntime] Granted runtime key '" + keyId + "'.");
            }
        }

        private void HandleCompleteBeat(string beatId)
        {
            if (!string.IsNullOrEmpty(beatId))
            {
                Debug.Log("[AstrolabeRuntime] Completed scenario beat '" + beatId + "'.");
            }
        }
    }
}
