using System;
using System.Collections.Generic;
using System.Globalization;
using UnityEngine;

namespace AstrolabeRuntime
{
    public static class AstrolabeRuntimeConstants
    {
        public const string ExpectedManifestFormat = "astrolabe-runtime/1";
        public const string ExpectedStageLinksFormat = "astrolabe-stage-links/1";
        public const string SidecarFolderName = "AstrolabeScripts";
        public const string ManifestFileName = "manifest.json";
        public const float BindingToleranceMeters = 1.5f;
        public const float LooseBindingToleranceMeters = 0.35f;
        // How far from its marker a foe may stand when it is first matched, in height.
        public const float FoeHeightToleranceMeters = 4f;
        public const float EyeHeightMeters = 1.65f;
        public const float MaxTimerDelaySeconds = 86400f;
    }

    /// <summary>
    /// Deterministic binding hint for one authored node: its stage-space position (meters, left-handed, Y up,
    /// the DFU dungeon root's local frame), RDB block name, and classic model or billboard identity.
    /// </summary>
    public sealed class AstrolabeBindingHint
    {
        public string nodeId;
        public Vector3 position;
        public bool hasPosition;
        public string blockName;
        public int modelId = -1;
        public int textureArchive = -1;
        public int textureRecord = -1;
    }

    [Serializable]
    public class AstrolabeRuntimeManifest
    {
        public string format;
        public string target;
        public string stageName;
        // Name of the installed Daggerfall Unity location; it can differ from the stage name.
        public string locationName;
        public string questFile;
        public AstrolabeQuestSite quest;
        public string[] sidecars;
    }

    /// <summary>The generated quest, the place it names, and the authored nodes its symbols stand for.</summary>
    [Serializable]
    public class AstrolabeQuestSite
    {
        public string questName;
        public string placeName;
        public int locationId;
        public AstrolabeQuestLink[] foes;
        public AstrolabeQuestLink[] people;
        public AstrolabeQuestRule[] rules;
    }

    [Serializable]
    public class AstrolabeQuestLink
    {
        public string nodeId;
        public string symbol;
    }

    [Serializable]
    public class AstrolabeQuestRule
    {
        public string nodeId;
        public string task;
        public bool delivery;
    }

    [Serializable]
    public class AstrolabeCustomEncountersFile
    {
        public AstrolabeCustomEncounter[] encounters;
    }

    [Serializable]
    public class AstrolabeCustomEncounter
    {
        public string nodeId;
        public int enemyId;
        public string displayName;
        public int count;
        public int levelTier;
        public bool respawn;
        public int hp;
        public int damageMin;
        public int damageMax;
        public float speed;
        public string behavior;
        public string dropsKeyId;
        public string patrolPathId;
        public string[] customTags;
        public string blockName;
        public int textureArchive;
        public int textureRecord;

        [NonSerialized]
        public Vector3 parsedPosition;

        [NonSerialized]
        public bool hasPosition;

        // Where each foe marker of the encounter was placed.
        [NonSerialized]
        public Vector3[] parsedFoePositions;
    }

    [Serializable]
    public class AstrolabePatrolPathsFile
    {
        public AstrolabePatrolPath[] patrols;
    }

    [Serializable]
    public class AstrolabePatrolPath
    {
        public string nodeId;
        public string name;
        public bool loop;
        public float waitSec;
        public float speed;
        public string blockName;

        [NonSerialized]
        public Vector3[] parsedPoints;

        [NonSerialized]
        public Vector3 parsedPosition;

        [NonSerialized]
        public bool hasPosition;
    }

    [Serializable]
    public class AstrolabeScriptRulesFile
    {
        public AstrolabeScriptRule[] rules;
    }

    [Serializable]
    public class AstrolabeScriptRule
    {
        public string nodeId;
        public string name;
        public string triggerEvent;
        public string sourceNodeId;
        public string conditionKeyId;
        // Seconds after dungeon entry before an onTimer rule may fire; each rule keeps its own delay.
        public float delaySec;
        public string blockName;
        public int modelId;
        public AstrolabeScriptAction[] actions;
        // Items the player must carry before the rule fires; an empty matchMode means no requirement.
        public AstrolabeItemRequirement itemRequirement;
        // Preserved as inert data only. Never compiled, evaluated, or executed.
        public string inertTargetScript;

        [NonSerialized]
        public Vector3 parsedPosition;

        [NonSerialized]
        public bool hasPosition;
    }

    [Serializable]
    public class AstrolabeScriptAction
    {
        public string type;
        public string targetNodeId;
        public string value;
        // Item description for grantItem and takeItem actions.
        public AstrolabeItemRequirement itemSpec;
    }

    /// <summary>
    /// Inert item matching data: 'exact' (item ID), 'template' (item group, template index, and material), or
    /// 'family' (a fixed list of weapon template indices and material). A material below zero means any.
    /// </summary>
    [Serializable]
    public class AstrolabeItemRequirement
    {
        public string matchMode;
        public string itemId;
        public string itemGroup;
        public int templateId = -1;
        public string familyId;
        public int material = -1;
        public bool allowEnchanted;
        public bool allowDamaged = true;
        public bool allowQuestItems;
        public bool consume = true;
        public int count = 1;
        public string label;

        public bool IsActive
        {
            get
            {
                return string.Equals(matchMode, "exact", StringComparison.Ordinal) ||
                    string.Equals(matchMode, "template", StringComparison.Ordinal) ||
                    string.Equals(matchMode, "family", StringComparison.Ordinal);
            }
        }
    }

    [Serializable]
    public class AstrolabeActionLinksFile
    {
        public AstrolabeActionLink[] crossBlockActionLinks;
    }

    [Serializable]
    public class AstrolabeActionLink
    {
        public string sourceNodeId;
        public string targetNodeId;
        public string sourceBlockKey;
        public string targetBlockKey;
        public int actionFlag;
        public int triggerFlag;
        public string blockName;
        public int modelId;
        public string targetBlockName;
        public int targetModelId;

        [NonSerialized]
        public Vector3 parsedPosition;

        [NonSerialized]
        public bool hasPosition;

        [NonSerialized]
        public Vector3 parsedTargetPosition;

        [NonSerialized]
        public bool hasTargetPosition;
    }

    [Serializable]
    public class AstrolabeBindingsFile
    {
        public AstrolabeBinding[] bindings;
    }

    /// <summary>Where to find a node that a rule, trigger, or NPC line names.</summary>
    [Serializable]
    public class AstrolabeBinding
    {
        public string nodeId;
        public string blockName;
        public int modelId = -1;
        public int textureArchive = -1;
        public int textureRecord = -1;

        [NonSerialized]
        public Vector3 parsedPosition;

        [NonSerialized]
        public bool hasPosition;
    }

    [Serializable]
    public class AstrolabeTriggersFile
    {
        public AstrolabeTrigger[] triggers;
    }

    [Serializable]
    public class AstrolabeTrigger
    {
        public string nodeId;
        public string shape;
        public float radius;
        public string requiredKeyId;
        public AstrolabeTriggerAction action;

        [NonSerialized]
        public Vector3 parsedPosition;

        [NonSerialized]
        public Vector3 parsedHalfExtents = Vector3.one;
    }

    [Serializable]
    public class AstrolabeTriggerAction
    {
        public string kind;
        public float duration;
        public float magnitude = 15f;
        public string targetNodeId;
        public string message;
    }

    [Serializable]
    public class AstrolabeScaleOverridesFile
    {
        public AstrolabeScaleOverride[] scaleOverrides;
    }

    [Serializable]
    public class AstrolabeScaleOverride
    {
        public string nodeId;
        public string blockName;
        public int modelId;

        [NonSerialized]
        public Vector3 parsedScale = Vector3.one;

        [NonSerialized]
        public Vector3 parsedPosition;

        [NonSerialized]
        public bool hasPosition;
    }

    [Serializable]
    public class AstrolabeAmbientSoundsFile
    {
        public AstrolabeAmbientSound[] ambientSounds;
    }

    [Serializable]
    public class AstrolabeAmbientSound
    {
        public string nodeId;
        public string name;
        public int soundIndex;
        public string soundName;
        public float radius;
        public float volume;
        public bool loop;
        public string blockName;

        [NonSerialized]
        public Vector3 parsedPosition;

        [NonSerialized]
        public bool hasPosition;
    }

    [Serializable]
    public class AstrolabeStageLinksFile
    {
        public string format;
        public AstrolabeExteriorBlockLink[] exteriorBlocks;
        public AstrolabePortalLink[] portals;
        public AstrolabeMeshAssetLink[] meshAssets;
    }

    [Serializable]
    public class AstrolabeExteriorBlockLink
    {
        public string nodeId;
        public string blockName;
        public int bsaIndex;
        public int gridX;
        public int gridZ;

        [NonSerialized]
        public Vector3 parsedPosition;

        [NonSerialized]
        public Vector3 parsedRotation;
    }

    [Serializable]
    public class AstrolabePortalLink
    {
        public string nodeId;
        public string portalKind;
        public string targetStageId;
        public string targetSpawnTag;
        public bool bidirectional;
        public string lockKeyId;
        public int buildingIndex;

        [NonSerialized]
        public Vector3 parsedPosition;
    }

    [Serializable]
    public class AstrolabeMeshAssetLink
    {
        public string nodeId;
        public string assetHash;
        public string physicsShape;
        public bool doubleSided;

        [NonSerialized]
        public Vector3 parsedPosition;

        [NonSerialized]
        public Vector3 parsedRotation;

        [NonSerialized]
        public Vector3 parsedScale = Vector3.one;
    }

    [Serializable]
    public class AstrolabeNpcsFile
    {
        public AstrolabeNpcEntry[] npcs;
    }

    [Serializable]
    public class AstrolabeNpcEntry
    {
        public string nodeId;
        public string name;
        public int textureArchive;
        public int textureRecord;
        public string[] lines;
        public string routeNodeId;
        public float heightM;
        public float yawDeg;
        public string blockName;
        public AstrolabeNpcConditionalLine[] conditionalLines;
        public AstrolabeNpcDialogueNode[] dialogueNodes;

        [NonSerialized]
        public Vector3 parsedPosition;

        [NonSerialized]
        public bool hasPosition;
    }

    [Serializable]
    public class AstrolabeNpcDialogueChoice
    {
        public string label;
        public string nextNodeId;
        public string whenKeyId;
        public string whenBeatId;
        public AstrolabeItemRequirement whenItem;
        public AstrolabeItemRequirement takeItem;
        public AstrolabeItemRequirement grantItem;
        public string grantKeyId;
        public string completeBeatId;
    }

    [Serializable]
    public class AstrolabeNpcDialogueNode
    {
        public string id;
        public string text;
        public AstrolabeNpcDialogueChoice[] choices;
    }

    [Serializable]
    public class AstrolabeNpcConditionalLine
    {
        public string whenKeyId;
        public string whenBeatId;
        public string whenKilledId;
        public string[] lines;
    }

    [Serializable]
    public class AstrolabeLiquidsFile
    {
        public AstrolabeLiquidPlane[] liquids;
    }

    [Serializable]
    public class AstrolabeLiquidPlane
    {
        public string key;
        public string name;
        public string kind;
        public float depth;
        public float fogDensity;
        public float damagePerSec;
        public string damageElement;
        public bool swimmable;

        [NonSerialized]
        public Vector3 parsedPosition;

        [NonSerialized]
        public Vector2 parsedSize;

        [NonSerialized]
        public Color parsedColor = Color.blue;

        [NonSerialized]
        public Vector3 parsedFogColor;

        [NonSerialized]
        public Vector2 parsedFlowUv;
    }

    [Serializable]
    public class AstrolabeAmbientZonesFile
    {
        public AstrolabeAmbientZone[] ambientZones;
    }

    [Serializable]
    public class AstrolabeAmbientZone
    {
        public string key;
        public string shape;
        public float radius;
        public float falloffMeters;
        public string musicTrack;
        public string ambientSound;
        // DAGGER.SND record id of ambientSound, or -1 when the name is unknown.
        public int ambientSoundIndex = -1;
        public AstrolabeZoneFog fogOverride;

        [NonSerialized]
        public Vector3 parsedCenter;

        [NonSerialized]
        public Vector3 parsedHalfExtents = Vector3.one;

        [NonSerialized]
        public Vector3 parsedFogColor = Vector3.zero;

        [NonSerialized]
        public bool hasFogOverride;
    }

    [Serializable]
    public class AstrolabeZoneFog
    {
        public string mode;
        public float start;
        public float end;
        public float density;
        public bool excludeSky;
    }

    /// <summary>
    /// Deterministic pure-string helpers that supplement Unity JsonUtility for
    /// nested numeric tuples (such as Vector3 arrays and color arrays).
    /// </summary>
    public static class AstrolabeJsonHelpers
    {
        public static void HydratePatrolPoints(string rawJson, AstrolabePatrolPathsFile file)
        {
            if (string.IsNullOrEmpty(rawJson) || file == null || file.patrols == null)
            {
                return;
            }

            List<string> blocks = ExtractObjectBlocks(rawJson, "patrols");
            for (int i = 0; i < file.patrols.Length && i < blocks.Count; i++)
            {
                file.patrols[i].parsedPoints = ParseVector3List(blocks[i], "points");
                file.patrols[i].hasPosition = TryParseVector3Field(blocks[i], "position", out file.patrols[i].parsedPosition);
            }
        }

        public static void HydrateCustomEncounters(string rawJson, AstrolabeCustomEncountersFile file)
        {
            if (string.IsNullOrEmpty(rawJson) || file == null || file.encounters == null)
            {
                return;
            }

            List<string> blocks = ExtractObjectBlocks(rawJson, "encounters");
            for (int i = 0; i < file.encounters.Length && i < blocks.Count; i++)
            {
                file.encounters[i].hasPosition = TryParseVector3Field(blocks[i], "position", out file.encounters[i].parsedPosition);
                file.encounters[i].parsedFoePositions = ParseVector3List(blocks[i], "foePositions");
            }
        }

        public static void HydrateBindings(string rawJson, AstrolabeBindingsFile file)
        {
            if (string.IsNullOrEmpty(rawJson) || file == null || file.bindings == null)
            {
                return;
            }

            List<string> blocks = ExtractObjectBlocks(rawJson, "bindings");
            for (int i = 0; i < file.bindings.Length && i < blocks.Count; i++)
            {
                file.bindings[i].hasPosition = TryParseVector3Field(blocks[i], "position", out file.bindings[i].parsedPosition);
            }
        }

        public static void HydrateTriggers(string rawJson, AstrolabeTriggersFile file)
        {
            if (string.IsNullOrEmpty(rawJson) || file == null || file.triggers == null)
            {
                return;
            }

            List<string> blocks = ExtractObjectBlocks(rawJson, "triggers");
            for (int i = 0; i < file.triggers.Length && i < blocks.Count; i++)
            {
                file.triggers[i].parsedPosition = ParseVector3Field(blocks[i], "position", Vector3.zero);
                file.triggers[i].parsedHalfExtents = ParseVector3Field(blocks[i], "halfExtents", Vector3.one);
            }
        }

        public static void HydrateScriptRules(string rawJson, AstrolabeScriptRulesFile file)
        {
            if (string.IsNullOrEmpty(rawJson) || file == null || file.rules == null)
            {
                return;
            }

            List<string> blocks = ExtractObjectBlocks(rawJson, "rules");
            for (int i = 0; i < file.rules.Length && i < blocks.Count; i++)
            {
                file.rules[i].hasPosition = TryParseVector3Field(blocks[i], "position", out file.rules[i].parsedPosition);
            }
        }

        public static void HydrateActionLinks(string rawJson, AstrolabeActionLinksFile file)
        {
            if (string.IsNullOrEmpty(rawJson) || file == null || file.crossBlockActionLinks == null)
            {
                return;
            }

            List<string> blocks = ExtractObjectBlocks(rawJson, "crossBlockActionLinks");
            for (int i = 0; i < file.crossBlockActionLinks.Length && i < blocks.Count; i++)
            {
                AstrolabeActionLink link = file.crossBlockActionLinks[i];
                link.hasPosition = TryParseVector3Field(blocks[i], "position", out link.parsedPosition);
                link.hasTargetPosition = TryParseVector3Field(blocks[i], "targetPosition", out link.parsedTargetPosition);
            }
        }

        public static void HydrateAmbientZones(string rawJson, AstrolabeAmbientZonesFile file)
        {
            if (string.IsNullOrEmpty(rawJson) || file == null || file.ambientZones == null)
            {
                return;
            }

            List<string> blocks = ExtractObjectBlocks(rawJson, "ambientZones");
            for (int i = 0; i < file.ambientZones.Length && i < blocks.Count; i++)
            {
                AstrolabeAmbientZone zone = file.ambientZones[i];
                Vector3 center;
                if (!TryParseVector3Field(blocks[i], "center", out center))
                {
                    TryParseVector3Field(blocks[i], "position", out center);
                }

                zone.parsedCenter = center;
                zone.parsedHalfExtents = ParseVector3Field(blocks[i], "halfExtents", Vector3.one);
                zone.hasFogOverride = blocks[i].IndexOf("\"fogOverride\"", StringComparison.Ordinal) >= 0 && zone.fogOverride != null && !string.IsNullOrEmpty(zone.fogOverride.mode);
                zone.parsedFogColor = ParseVector3Field(blocks[i], "color", Vector3.zero);
            }
        }

        public static void HydrateScaleOverrides(string rawJson, AstrolabeScaleOverridesFile file)
        {
            if (string.IsNullOrEmpty(rawJson) || file == null || file.scaleOverrides == null)
            {
                return;
            }

            List<string> blocks = ExtractObjectBlocks(rawJson, "scaleOverrides");
            for (int i = 0; i < file.scaleOverrides.Length && i < blocks.Count; i++)
            {
                file.scaleOverrides[i].parsedScale = ParseVector3Field(blocks[i], "scale", Vector3.one);
                file.scaleOverrides[i].hasPosition = TryParseVector3Field(blocks[i], "position", out file.scaleOverrides[i].parsedPosition);
            }
        }

        public static void HydrateAmbientSounds(string rawJson, AstrolabeAmbientSoundsFile file)
        {
            if (string.IsNullOrEmpty(rawJson) || file == null || file.ambientSounds == null)
            {
                return;
            }

            List<string> blocks = ExtractObjectBlocks(rawJson, "ambientSounds");
            for (int i = 0; i < file.ambientSounds.Length && i < blocks.Count; i++)
            {
                file.ambientSounds[i].hasPosition = TryParseVector3Field(blocks[i], "position", out file.ambientSounds[i].parsedPosition);
            }
        }

        public static void HydrateStageLinks(string rawJson, AstrolabeStageLinksFile file)
        {
            if (string.IsNullOrEmpty(rawJson) || file == null)
            {
                return;
            }

            if (file.exteriorBlocks != null)
            {
                List<string> blocks = ExtractObjectBlocks(rawJson, "exteriorBlocks");
                for (int i = 0; i < file.exteriorBlocks.Length && i < blocks.Count; i++)
                {
                    file.exteriorBlocks[i].parsedPosition = ParseVector3Field(blocks[i], "t", Vector3.zero);
                    file.exteriorBlocks[i].parsedRotation = ParseVector3Field(blocks[i], "r", Vector3.zero);
                }
            }

            if (file.portals != null)
            {
                List<string> blocks = ExtractObjectBlocks(rawJson, "portals");
                for (int i = 0; i < file.portals.Length && i < blocks.Count; i++)
                {
                    file.portals[i].parsedPosition = ParseVector3Field(blocks[i], "t", Vector3.zero);
                }
            }

            if (file.meshAssets != null)
            {
                List<string> blocks = ExtractObjectBlocks(rawJson, "meshAssets");
                for (int i = 0; i < file.meshAssets.Length && i < blocks.Count; i++)
                {
                    file.meshAssets[i].parsedPosition = ParseVector3Field(blocks[i], "t", Vector3.zero);
                    file.meshAssets[i].parsedRotation = ParseVector3Field(blocks[i], "r", Vector3.zero);
                    file.meshAssets[i].parsedScale = ParseVector3Field(blocks[i], "s", Vector3.one);
                }
            }
        }

        public static void HydrateNpcs(string rawJson, AstrolabeNpcsFile file)
        {
            if (string.IsNullOrEmpty(rawJson) || file == null || file.npcs == null)
            {
                return;
            }

            List<string> blocks = ExtractObjectBlocks(rawJson, "npcs");
            for (int i = 0; i < file.npcs.Length && i < blocks.Count; i++)
            {
                Vector3 pos;
                bool found = TryParseVector3Field(blocks[i], "position", out pos) || TryParseVector3Field(blocks[i], "t", out pos);
                file.npcs[i].parsedPosition = pos;
                file.npcs[i].hasPosition = found;
            }
        }

        public static void HydrateLiquids(string rawJson, AstrolabeLiquidsFile file)
        {
            if (string.IsNullOrEmpty(rawJson) || file == null || file.liquids == null)
            {
                return;
            }

            List<string> blocks = ExtractObjectBlocks(rawJson, "liquids");
            for (int i = 0; i < file.liquids.Length && i < blocks.Count; i++)
            {
                string block = blocks[i];
                Vector3 pos;
                if (!TryParseVector3Field(block, "position", out pos))
                {
                    pos = ParseVector3Field(block, "t", Vector3.zero);
                }

                file.liquids[i].parsedPosition = pos;
                file.liquids[i].parsedSize = ParseVector2Field(block, "size", Vector2.one);
                file.liquids[i].parsedColor = ParseColor4Field(block, "color", new Color(0.15f, 0.35f, 0.55f, 0.65f));
                file.liquids[i].parsedFogColor = ParseVector3Field(block, "fogColor", Vector3.zero);
                file.liquids[i].parsedFlowUv = ParseVector2Field(block, "flowUv", Vector2.zero);
            }
        }

        private static List<string> ExtractObjectBlocks(string json, string arrayFieldName)
        {
            List<string> result = new List<string>();
            int arrayStart = FindBracketValueStart(json, arrayFieldName, '[');
            if (arrayStart < 0)
            {
                return result;
            }

            int depth = 0;
            bool inString = false;
            bool escaped = false;
            int objectStart = -1;

            for (int i = arrayStart + 1; i < json.Length; i++)
            {
                char ch = json[i];
                if (inString)
                {
                    if (escaped)
                    {
                        escaped = false;
                    }
                    else if (ch == '\\')
                    {
                        escaped = true;
                    }
                    else if (ch == '"')
                    {
                        inString = false;
                    }

                    continue;
                }

                if (ch == '"')
                {
                    inString = true;
                }
                else if (ch == '{')
                {
                    if (depth == 0)
                    {
                        objectStart = i;
                    }

                    depth++;
                }
                else if (ch == '}')
                {
                    depth--;
                    if (depth == 0 && objectStart >= 0)
                    {
                        result.Add(json.Substring(objectStart, i - objectStart + 1));
                        objectStart = -1;
                    }
                }
                else if (ch == ']' && depth == 0)
                {
                    break;
                }
            }

            return result;
        }

        private static int FindBracketValueStart(string json, string fieldName, char openBracket)
        {
            string token = "\"" + fieldName + "\"";
            int keyIndex = json.IndexOf(token, StringComparison.Ordinal);
            while (keyIndex >= 0)
            {
                int pos = keyIndex + token.Length;
                while (pos < json.Length && char.IsWhiteSpace(json[pos]))
                {
                    pos++;
                }

                if (pos < json.Length && json[pos] == ':')
                {
                    pos++;
                    while (pos < json.Length && char.IsWhiteSpace(json[pos]))
                    {
                        pos++;
                    }

                    if (pos < json.Length && json[pos] == openBracket)
                    {
                        return pos;
                    }
                }

                keyIndex = json.IndexOf(token, keyIndex + token.Length, StringComparison.Ordinal);
            }

            return -1;
        }

        private static string ExtractMatchingBracket(string json, int openIndex, char openChar, char closeChar)
        {
            if (openIndex < 0 || openIndex >= json.Length || json[openIndex] != openChar)
            {
                return null;
            }

            int depth = 0;
            bool inString = false;
            bool escaped = false;
            for (int i = openIndex; i < json.Length; i++)
            {
                char ch = json[i];
                if (inString)
                {
                    if (escaped)
                    {
                        escaped = false;
                    }
                    else if (ch == '\\')
                    {
                        escaped = true;
                    }
                    else if (ch == '"')
                    {
                        inString = false;
                    }

                    continue;
                }

                if (ch == '"')
                {
                    inString = true;
                }
                else if (ch == openChar)
                {
                    depth++;
                }
                else if (ch == closeChar)
                {
                    depth--;
                    if (depth == 0)
                    {
                        return json.Substring(openIndex + 1, i - openIndex - 1);
                    }
                }
            }

            return null;
        }

        private static float[] ParseFloatTuple(string content)
        {
            if (string.IsNullOrEmpty(content))
            {
                return new float[0];
            }

            string[] parts = content.Split(',');
            List<float> values = new List<float>(parts.Length);
            for (int i = 0; i < parts.Length; i++)
            {
                float parsed;
                if (float.TryParse(parts[i].Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out parsed))
                {
                    values.Add(parsed);
                }
            }

            return values.ToArray();
        }

        private static Vector2 ParseVector2Field(string block, string fieldName, Vector2 fallback)
        {
            int start = FindBracketValueStart(block, fieldName, '[');
            string inner = ExtractMatchingBracket(block, start, '[', ']');
            float[] vals = ParseFloatTuple(inner);
            if (vals.Length < 2)
            {
                return fallback;
            }

            return new Vector2(vals[0], vals[1]);
        }

        private static bool TryParseVector3Field(string block, string fieldName, out Vector3 value)
        {
            int start = FindBracketValueStart(block, fieldName, '[');
            string inner = ExtractMatchingBracket(block, start, '[', ']');
            float[] vals = ParseFloatTuple(inner);
            if (vals.Length < 3)
            {
                value = Vector3.zero;
                return false;
            }

            value = new Vector3(vals[0], vals[1], vals[2]);
            return true;
        }

        private static Vector3 ParseVector3Field(string block, string fieldName, Vector3 fallback)
        {
            int start = FindBracketValueStart(block, fieldName, '[');
            string inner = ExtractMatchingBracket(block, start, '[', ']');
            float[] vals = ParseFloatTuple(inner);
            if (vals.Length < 3)
            {
                return fallback;
            }

            return new Vector3(vals[0], vals[1], vals[2]);
        }

        private static Color ParseColor4Field(string block, string fieldName, Color fallback)
        {
            int start = FindBracketValueStart(block, fieldName, '[');
            string inner = ExtractMatchingBracket(block, start, '[', ']');
            float[] vals = ParseFloatTuple(inner);
            if (vals.Length < 4)
            {
                return fallback;
            }

            return new Color(vals[0], vals[1], vals[2], vals[3]);
        }

        private static Vector3[] ParseVector3List(string block, string fieldName)
        {
            int start = FindBracketValueStart(block, fieldName, '[');
            string outer = ExtractMatchingBracket(block, start, '[', ']');
            if (string.IsNullOrEmpty(outer))
            {
                return new Vector3[0];
            }

            List<Vector3> result = new List<Vector3>();
            int cursor = 0;
            while (cursor < outer.Length)
            {
                int open = outer.IndexOf('[', cursor);
                if (open < 0)
                {
                    break;
                }

                string inner = ExtractMatchingBracket(outer, open, '[', ']');
                if (inner == null)
                {
                    break;
                }

                float[] vals = ParseFloatTuple(inner);
                if (vals.Length >= 3)
                {
                    result.Add(new Vector3(vals[0], vals[1], vals[2]));
                }

                cursor = open + inner.Length + 2;
            }

            return result.ToArray();
        }
    }
}
