using System;
using System.Collections.Generic;
using DaggerfallWorkshop.Game.Utility.ModSupport;

namespace AstrolabeRuntime
{
    /// <summary>Scenario progress stored in each Daggerfall Unity save.</summary>
    public class AstrolabeSaveData
    {
        // Location name of the dungeon this progress belongs to.
        public string dungeon;
        public float elapsedSeconds;
        public List<string> grantedKeys = new List<string>();
        public List<string> completedBeats = new List<string>();
        public List<string> killedEncounters = new List<string>();
        public List<string> firedEnterRules = new List<string>();
        public List<string> firedTimerRules = new List<string>();
        public List<string> deliveredItemRules = new List<string>();
        public List<string> pendingRules = new List<string>();
        public List<float> pendingSeconds = new List<float>();
        public List<string> firedTriggers = new List<string>();
        public List<string> reachedPortals = new List<string>();
        public List<string> unlockedTargets = new List<string>();
        public List<string> movedTargets = new List<string>();
        public List<string> spawnedTargets = new List<string>();
        // Rules and people whose text the quest has shown.
        public List<string> questSpoken = new List<string>();
        // Two lists of equal length: the save id of each foe, and the encounter it belongs to. The ids are text
        // because Daggerfall Unity's serializer fails on unsigned numbers above the signed range.
        public List<string> foeLoadIds = new List<string>();
        public List<string> foeEncounters = new List<string>();
    }

    /// <summary>Passes scenario progress to and from Daggerfall Unity's save system.</summary>
    public sealed class AstrolabeSaveInterface : IHasModSaveData
    {
        private readonly AstrolabeRuntimeMod owner;

        public AstrolabeSaveInterface(AstrolabeRuntimeMod owner)
        {
            this.owner = owner;
        }

        public Type SaveDataType
        {
            get { return typeof(AstrolabeSaveData); }
        }

        public object NewSaveData()
        {
            return new AstrolabeSaveData();
        }

        public object GetSaveData()
        {
            return owner.CaptureProgress();
        }

        public void RestoreSaveData(object saveData)
        {
            owner.RestoreProgress(saveData as AstrolabeSaveData);
        }
    }
}
