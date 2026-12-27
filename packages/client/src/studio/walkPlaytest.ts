import type { AstrolabeDocument, StageAmbientZone, StageLiquidPlane, Vec3 } from '@astrolabe/core';
import {
  clampLocomotionDt,
  PLAYER_EYE_HEIGHT,
  PlayerController,
  SimulationEngine,
  type LocomotionInput,
  type PortalTransitionRequest,
  type SimulationHudState,
} from '@astrolabe/simulation';
import type { SpatialWorld } from '@astrolabe/spatial';
import type { AssetSource } from './assetSource.ts';
import { AmbientSoundMixer, SoundPreviewEngine, type MusicAssetResolver } from './audio/soundEngine.ts';
import type { CameraState } from './viewport/types.ts';

export type WalkHudSnapshot = SimulationHudState;

/** Browser and camera adapter over the headless PlayerController and SimulationEngine. */
export class WalkPlaytestRuntime {
  readonly heldKeys = new Set<string>();
  readonly sim = new SimulationEngine();
  readonly player = new PlayerController();
  readonly ambientMixer = new AmbientSoundMixer();
  journalOpen = false;
  /** Moves the player to another stage when a walk-in trigger queues a portal. */
  onPortal?: (req: PortalTransitionRequest) => void;
  private readonly sfx = new SoundPreviewEngine(() => this.ambientMixer.ensureContext());
  private assetSource?: AssetSource;
  private musicResolver?: MusicAssetResolver;
  private stageLiquids: readonly StageLiquidPlane[] = [];
  private ambientZones: readonly StageAmbientZone[] = [];
  private lastEyePos: Vec3 = [0, 1.65, 0];

  setAssetSource(assets?: AssetSource): void {
    this.assetSource = assets;
  }

  setMusicResolver(resolver?: MusicAssetResolver): void {
    this.musicResolver = resolver;
  }

  setStageLiquids(liquids: readonly StageLiquidPlane[]): void {
    this.stageLiquids = liquids;
  }

  setAmbientZones(zones: readonly StageAmbientZone[]): void {
    this.ambientZones = zones;
  }

  private playerEyePos(): Vec3 {
    return [...this.lastEyePos] as Vec3;
  }

  get flyMode(): boolean {
    return this.player.flyMode;
  }

  set flyMode(on: boolean) {
    this.player.flyMode = on;
  }

  get velY(): number {
    return this.player.velY;
  }

  set velY(v: number) {
    this.player.velY = v;
  }

  get grounded(): boolean {
    return this.player.grounded;
  }

  set grounded(on: boolean) {
    this.player.grounded = on;
  }

  get collectedKeys(): Set<string> {
    return this.sim.collectedKeys;
  }

  get triggeredIds(): Set<string> {
    return this.sim.triggeredIds;
  }

  get activatedNodeIds(): Set<string> {
    return this.sim.activatedNodeIds;
  }

  get nodeAnimOffsets(): Map<string, Vec3> {
    return this.sim.nodeAnimOffsets;
  }

  get nodeAnimRotations(): Map<string, Vec3> {
    return this.sim.nodeAnimRotations;
  }

  get activeMessage(): string | null {
    return this.sim.activeMessage;
  }

  get nearestInteractable(): { nodeId: string; prompt: string } | null {
    return this.sim.nearestInteractable;
  }

  reset(): void {
    this.player.reset();
    this.heldKeys.clear();
    this.journalOpen = false;
    this.lastEyePos = [0, 1.65, 0];
    this.sim.reset();
    this.ambientMixer.stopAll();
  }

  toggleJournal(open?: boolean): boolean {
    this.journalOpen = open !== undefined ? Boolean(open) : !this.journalOpen;
    return this.journalOpen;
  }

  selectDialogueChoice(doc: AstrolabeDocument, choiceIndex: number): boolean {
    return this.sim.selectDialogueChoice(doc, choiceIndex);
  }

  closeDialogue(): void {
    this.sim.closeDialogue();
  }

  openShop(doc: AstrolabeDocument, npcNodeId: string): boolean {
    return this.sim.openShop(doc, npcNodeId);
  }

  buyShopItem(doc: AstrolabeDocument, itemId: string) {
    return this.sim.buyShopItem(doc, itemId);
  }

  closeShop(): void {
    this.sim.closeShop();
  }

  setMessage(text: string, durationSec = 4.5): void {
    this.sim.setMessage(text, durationSec);
  }

  snapshotHud(doc: AstrolabeDocument, pointerLocked: boolean): WalkHudSnapshot {
    return { ...this.sim.snapshotHud(doc, this.flyMode, pointerLocked), grounded: this.player.grounded };
  }

  isKeyDown(code: string): boolean {
    return this.heldKeys.has(code);
  }

  hasMovementHeld(): boolean {
    return (
      this.heldKeys.has('KeyW') || this.heldKeys.has('ArrowUp') ||
      this.heldKeys.has('KeyS') || this.heldKeys.has('ArrowDown') ||
      this.heldKeys.has('KeyA') || this.heldKeys.has('ArrowLeft') ||
      this.heldKeys.has('KeyD') || this.heldKeys.has('ArrowRight') ||
      this.heldKeys.has('Space') || this.heldKeys.has('KeyQ') || this.heldKeys.has('KeyC')
    );
  }

  dropFromOrbitEye(
    eye: Vec3,
    yaw: number,
    pitch: number,
    spatial: SpatialWorld,
    doc: AstrolabeDocument,
    orbitTarget: Vec3,
    sliceOpts: { sliceEnabled: boolean; sliceY: number },
    cam: CameraState,
    preferStartingSpawn = true,
  ): void {
    const spawn = spatial.findWalkSpawn(doc, eye, orbitTarget, {
      sliceEnabled: sliceOpts.sliceEnabled,
      sliceY: sliceOpts.sliceY,
      eyeHeight: 1.65,
      preferStartingSpawn,
    });
    cam.walkPos = [...spawn.pos];
    this.lastEyePos = [...spawn.pos];
    cam.walkYaw = yaw;
    cam.walkPitch = Math.max(-1.1, Math.min(1.1, pitch));
    this.player.velY = 0;
    this.player.grounded = spawn.grounded;
  }

  tryStep(
    forwardDist: number,
    strafeDist: number,
    spatial: SpatialWorld,
    doc: AstrolabeDocument,
    cam: CameraState,
  ): void {
    const poses = this.sim.nodeMotions(doc);
    cam.walkPos = this.player.tryStep(cam.walkPos, cam.walkYaw, forwardDist, strafeDist, spatial, this.sim.openNodeIds(), poses);
    this.lastEyePos = [...cam.walkPos];
    this.sim.evaluateProximity(doc, cam.walkPos, this.flyMode);
    this.takePendingPortal();
  }

  /** Hands a queued portal to the stage owner. Returns true when the stage was left. */
  private takePendingPortal(): boolean {
    if (!this.onPortal) return false;
    const req = this.sim.consumePendingPortal();
    if (req) this.onPortal(req);
    return Boolean(req);
  }

  /** The held keys as locomotion axes; zeroed while a branching NPC dialogue overlay is open. */
  heldInput(): LocomotionInput {
    if (this.sim.activeDialogue || this.sim.activeShop) {
      return { forward: 0, strafe: 0, up: 0, sprint: false };
    }
    const held = (...codes: string[]) => codes.some((c) => this.heldKeys.has(c));
    const axis = (pos: boolean, neg: boolean) => (pos ? 1 : 0) - (neg ? 1 : 0);
    return {
      forward: axis(held('KeyW', 'ArrowUp'), held('KeyS', 'ArrowDown')),
      strafe: axis(held('KeyD', 'ArrowRight'), held('KeyA', 'ArrowLeft')),
      up: this.flyMode ? axis(held('Space'), held('KeyQ', 'KeyC')) : 0,
      sprint: held('ShiftLeft', 'ShiftRight'),
    };
  }

  step(
    dtSec: number,
    spatial: SpatialWorld,
    doc: AstrolabeDocument,
    cam: CameraState,
    assets?: AssetSource,
    liquids?: readonly StageLiquidPlane[],
    ambientZones?: readonly StageAmbientZone[],
  ): void {
    const dt = clampLocomotionDt(dtSec);
    const activeLiquids = liquids ?? this.stageLiquids;
    const prevEyeY = cam.walkPos[1];
    const prevVelY = this.player.velY;
    const wasSwimming = Boolean(this.sim.currentLiquid?.swimmable && !this.flyMode);

    const poses = this.sim.nodeMotions(doc);
    this.player.step(dt, this.heldInput(), cam.walkPos, cam.walkYaw, cam.walkPitch, spatial, doc, this.sim.openNodeIds(), poses);

    const liquidCheckFoot: Vec3 = [
      cam.walkPos[0],
      wasSwimming ? prevEyeY - PLAYER_EYE_HEIGHT : cam.walkPos[1] - PLAYER_EYE_HEIGHT,
      cam.walkPos[2],
    ];
    const { inLiquid } = this.sim.stepLiquids(activeLiquids, liquidCheckFoot, this.flyMode ? 0 : dt);

    if (inLiquid?.swimmable && !this.flyMode) {
      const swimPlane = activeLiquids.find((p) => p.key === inLiquid.key);
      const wantUp = this.heldKeys.has('Space');
      const wantDown = this.heldKeys.has('KeyC');
      const verticalInput = (wantUp ? 1 : 0) - (wantDown ? 1 : 0);
      const targetVelY = verticalInput !== 0 ? verticalInput * 2.4 : inLiquid.submerged ? 0.35 : 0;
      const damping = 1 - Math.exp(-8 * dt);
      const baseVelY = wasSwimming ? prevVelY : prevVelY * 0.25;
      this.player.velY = baseVelY + (targetVelY - baseVelY) * damping;

      let nextEyeY = prevEyeY + this.player.velY * dt;
      let hitFloor = false;
      if (swimPlane) {
        const floorSample = spatial.floorsAt(cam.walkPos[0], cam.walkPos[2], {
          maxY: prevEyeY - PLAYER_EYE_HEIGHT + 0.65,
          includeShell: true,
          poses,
        })[0];
        const minFootY = floorSample ? floorSample.y : swimPlane.t[1] - Math.max(0, swimPlane.depth);
        const minEyeY = minFootY + PLAYER_EYE_HEIGHT;
        const surfaceEyeY = swimPlane.t[1] + 0.12;
        if (nextEyeY <= minEyeY) {
          nextEyeY = minEyeY;
          if (this.player.velY < 0) this.player.velY = 0;
          hitFloor = Boolean(floorSample);
        } else if (nextEyeY > surfaceEyeY && !wantUp) {
          nextEyeY = surfaceEyeY;
          if (this.player.velY > 0) this.player.velY = 0;
        }
      }
      cam.walkPos[1] = nextEyeY;
      this.player.grounded = hitFloor;
    }

    this.lastEyePos = [...cam.walkPos];
    const hpBefore = this.sim.playerHp;
    this.sim.step(dt, doc, cam.walkPos, this.flyMode);
    // The rest of this frame belongs to the stage just left.
    if (this.takePendingPortal()) return;
    const activeAssets = assets ?? this.assetSource;
    if (this.sim.playerHp < hpBefore) {
      const audio = this.ambientMixer.getAudioSettings();
      if (!audio.muted && audio.volume > 0) {
        this.sfx.play(80, activeAssets, 0.38 * audio.volume);
      }
    }
    this.applyPendingTeleport(spatial, cam, activeAssets);
    const activeZones = ambientZones ?? this.ambientZones;
    const activeZone = this.sim.stepAmbientZones(activeZones, cam.walkPos);
    this.ambientMixer.update(doc, cam.walkPos, activeAssets);
    this.ambientMixer.setZoneAudio(activeZone, activeAssets, this.musicResolver);
  }

  evaluateTriggersAndInteractables(doc: AstrolabeDocument, eyePos: Vec3): void {
    this.lastEyePos = [...eyePos];
    this.sim.evaluateProximity(doc, eyePos, this.flyMode);
  }

  applyPendingTeleport(spatial: SpatialWorld, cam: CameraState, assets?: AssetSource): boolean {
    const req = this.sim.consumePendingTeleport();
    if (!req) return false;
    cam.walkPos = spatial.teleportEyePos(req.targetPos, PLAYER_EYE_HEIGHT);
    this.lastEyePos = [...cam.walkPos];
    this.player.velY = 0;
    this.player.grounded = true;
    const audio = this.ambientMixer.getAudioSettings();
    if (!audio.muted && audio.volume > 0) {
      this.sfx.play(34, assets ?? this.assetSource, 0.45 * audio.volume);
    }
    return true;
  }

  interact(doc: AstrolabeDocument): boolean {
    const ok = this.sim.interact(doc);
    if (!ok && this.sim.nearestInteractable?.locked) {
      const audio = this.ambientMixer.getAudioSettings();
      if (!audio.muted && audio.volume > 0) {
        this.sfx.play(3, this.assetSource, 0.3 * audio.volume);
      }
    }
    return ok;
  }

  attack(doc: AstrolabeDocument, eyePos?: Vec3) {
    return this.sim.attackNearestEncounter(doc, eyePos ?? this.playerEyePos());
  }

  simulateKill(doc: AstrolabeDocument, eyePos: Vec3) {
    return this.sim.simulateKill(doc, undefined, eyePos);
  }

  simulateTrigger(doc: AstrolabeDocument, eyePos: Vec3) {
    const result = this.sim.simulateTrigger(doc, undefined, eyePos);
    this.takePendingPortal();
    return result;
  }
}
