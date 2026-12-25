using System;
using DaggerfallWorkshop;
using DaggerfallWorkshop.Game;
using UnityEngine;

namespace AstrolabeRuntime
{
    /// <summary>Ambient zones: fog, one looping sound, and one song while the player is inside.</summary>
    public sealed partial class AstrolabeRuntimeMod
    {
        private const float SongRetrySeconds = 5f;

        private AudioSource zoneVoice;
        private int zoneSoundId = -1;
        private SongManager heldSongs;
        private SongFiles zoneSong = SongFiles.song_none;
        private float songRetryAt;
        private bool fogOverridden;
        private bool savedFogEnabled;
        private Color savedFogColor;
        private FogMode savedFogMode;
        private float savedFogDensity;
        private float savedFogStart;
        private float savedFogEnd;

        private static AudioClip SoundById(int soundId)
        {
            // Sidecars carry DAGGER.SND record ids, which differ from Daggerfall Unity's sound indices.
            return soundId < 0 ? null : DaggerfallUnity.Instance.SoundReader.GetAudioClip((uint)soundId);
        }

        private void ApplyAmbientZones()
        {
            if (ambientZones != null && ambientZones.ambientZones != null)
            {
                Debug.Log("[AstrolabeRuntime] Tracking " + ambientZones.ambientZones.Length + " ambient zone(s).");
            }
        }

        private static bool InsideZone(AstrolabeAmbientZone zone, Vector3 p)
        {
            Vector3 d = p - zone.parsedCenter;
            if (string.Equals(zone.shape, "sphere", StringComparison.Ordinal))
            {
                return d.magnitude <= Mathf.Max(0f, zone.radius);
            }

            return Mathf.Abs(d.x) <= zone.parsedHalfExtents.x && Mathf.Abs(d.y) <= zone.parsedHalfExtents.y && Mathf.Abs(d.z) <= zone.parsedHalfExtents.z;
        }

        private void UpdateAmbientZones(Vector3 playerLocal)
        {
            if (ambientZones == null || ambientZones.ambientZones == null)
            {
                return;
            }

            AstrolabeAmbientZone fogZone = null;
            int soundId = -1;
            SongFiles song = SongFiles.song_none;
            for (int i = 0; i < ambientZones.ambientZones.Length; i++)
            {
                AstrolabeAmbientZone zone = ambientZones.ambientZones[i];
                if (zone == null || string.IsNullOrEmpty(zone.key))
                {
                    continue;
                }

                if (!InsideZone(zone, playerLocal))
                {
                    activeZoneKeys.Remove(zone.key);
                    continue;
                }

                if (activeZoneKeys.Add(zone.key))
                {
                    ReportZoneAudio(zone);
                }

                if (zone.hasFogOverride && fogZone == null)
                {
                    fogZone = zone;
                }

                if (soundId < 0)
                {
                    soundId = zone.ambientSoundIndex;
                }

                if (song == SongFiles.song_none)
                {
                    TryParseSong(zone.musicTrack, out song);
                }
            }

            if (fogZone != null)
            {
                ApplyFog(fogZone);
            }
            else
            {
                RestoreFog();
            }

            PlayZoneSound(soundId);
            PlayZoneSong(song);
        }

        private void ReportZoneAudio(AstrolabeAmbientZone zone)
        {
            SongFiles song;
            if (!string.IsNullOrEmpty(zone.musicTrack) && !TryParseSong(zone.musicTrack, out song))
            {
                LogUnsupportedOnce("music", "'" + zone.musicTrack + "' is not a Daggerfall Unity song name.");
            }

            if (!string.IsNullOrEmpty(zone.ambientSound) && zone.ambientSoundIndex < 0)
            {
                LogUnsupportedOnce("sound", "'" + zone.ambientSound + "' is not a known sound name.");
            }
        }

        /// <summary>Accepts a Daggerfall Unity song name with or without its song_ prefix and .mid suffix.</summary>
        private static bool TryParseSong(string track, out SongFiles song)
        {
            song = SongFiles.song_none;
            if (string.IsNullOrEmpty(track))
            {
                return false;
            }

            string name = track.Trim();
            if (name.EndsWith(".mid", StringComparison.OrdinalIgnoreCase))
            {
                name = name.Substring(0, name.Length - 4);
            }

            if (!name.StartsWith("song_", StringComparison.OrdinalIgnoreCase))
            {
                name = "song_" + name;
            }

            foreach (string known in Enum.GetNames(typeof(SongFiles)))
            {
                if (string.Equals(known, name, StringComparison.OrdinalIgnoreCase))
                {
                    song = (SongFiles)Enum.Parse(typeof(SongFiles), known);
                    return song != SongFiles.song_none;
                }
            }

            return false;
        }

        private void PlayZoneSound(int soundId)
        {
            if (soundId == zoneSoundId)
            {
                return;
            }

            zoneSoundId = soundId;
            AudioClip clip = SoundById(soundId);
            if (clip == null)
            {
                if (zoneVoice != null)
                {
                    zoneVoice.Stop();
                }

                return;
            }

            if (zoneVoice == null)
            {
                GameObject host = new GameObject("AstrolabeZoneSound");
                AddRuntimeObject(host);
                zoneVoice = host.AddComponent<AudioSource>();
                zoneVoice.spatialBlend = 0f;
                zoneVoice.loop = true;
                zoneVoice.volume = 0.7f * DaggerfallUnity.Settings.SoundVolume;
            }

            zoneVoice.clip = clip;
            zoneVoice.Play();
        }

        /// <summary>Pauses DFU's own song choice while a zone song plays, because DFU would replace it.</summary>
        private void PlayZoneSong(SongFiles song)
        {
            if (song == SongFiles.song_none)
            {
                ReleaseSongs();
                return;
            }

            if (heldSongs == null)
            {
                SongManager songs = FindObjectOfType<SongManager>();
                if (songs == null || songs.SongPlayer == null)
                {
                    return;
                }

                heldSongs = songs;
                heldSongs.enabled = false;
                zoneSong = SongFiles.song_none;
            }

            if (song == zoneSong && (heldSongs.SongPlayer.IsPlaying || Time.realtimeSinceStartup < songRetryAt))
            {
                return;
            }

            zoneSong = song;
            songRetryAt = Time.realtimeSinceStartup + SongRetrySeconds;
            heldSongs.SongPlayer.Song = song;
            heldSongs.SongPlayer.Play(song);
        }

        private void ReleaseSongs()
        {
            SongManager songs = heldSongs;
            heldSongs = null;
            zoneSong = SongFiles.song_none;
            if (songs == null)
            {
                return;
            }

            songs.enabled = true;
            if (songs.gameObject.activeInHierarchy)
            {
                songs.StartPlaying();
            }
            else if (songs.SongPlayer != null)
            {
                songs.SongPlayer.Stop();
            }
        }

        private void StopZoneAudio()
        {
            ReleaseSongs();
            zoneSoundId = -1;
            zoneVoice = null;
        }

        private void ApplyFog(AstrolabeAmbientZone zone)
        {
            if (!fogOverridden)
            {
                savedFogEnabled = RenderSettings.fog;
                savedFogColor = RenderSettings.fogColor;
                savedFogMode = RenderSettings.fogMode;
                savedFogDensity = RenderSettings.fogDensity;
                savedFogStart = RenderSettings.fogStartDistance;
                savedFogEnd = RenderSettings.fogEndDistance;
                fogOverridden = true;
            }

            string mode = zone.fogOverride.mode;
            bool off = string.Equals(mode, "off", StringComparison.Ordinal);
            RenderSettings.fog = !off;
            if (off)
            {
                return;
            }

            RenderSettings.fogColor = new Color(zone.parsedFogColor.x, zone.parsedFogColor.y, zone.parsedFogColor.z, 1f);
            RenderSettings.fogDensity = Mathf.Clamp(zone.fogOverride.density, 0f, 1f);
            RenderSettings.fogMode = string.Equals(mode, "linear", StringComparison.Ordinal) ? FogMode.Linear
                : string.Equals(mode, "exp2", StringComparison.Ordinal) ? FogMode.ExponentialSquared : FogMode.Exponential;
            RenderSettings.fogStartDistance = Mathf.Max(0f, zone.fogOverride.start);
            RenderSettings.fogEndDistance = Mathf.Max(zone.fogOverride.start + 0.01f, zone.fogOverride.end);
        }

        private void RestoreFog()
        {
            if (!fogOverridden)
            {
                return;
            }

            fogOverridden = false;
            RenderSettings.fog = savedFogEnabled;
            GameManager game = GameManager.Instance;
            if (game == null || game.PlayerEnterExit == null || !game.PlayerEnterExit.IsPlayerInsideDungeon)
            {
                // Daggerfall Unity has already set the fog for the place outside; the saved values belong to the dungeon.
                return;
            }

            RenderSettings.fogColor = savedFogColor;
            RenderSettings.fogMode = savedFogMode;
            RenderSettings.fogDensity = savedFogDensity;
            RenderSettings.fogStartDistance = savedFogStart;
            RenderSettings.fogEndDistance = savedFogEnd;
        }
    }
}
