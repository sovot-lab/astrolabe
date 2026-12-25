import type { AstrolabeProjectV4, DocNode, StageScene } from '@astrolabe/core';

const isInteriorOf = (stage: StageScene | undefined, building: DocNode): boolean =>
  stage?.interior?.rmbBlockName === building.meta?.rmbBlockName && stage?.interior?.buildingIndex === building.meta?.buildingIndex;

/** Doors and return spawns a pasted building brought along, which still belong to the stage it was copied from. */
export function copiedDoorNodeIds(project: AstrolabeProjectV4, parent: StageScene, building: DocNode): string[] {
  const children = (parent.children[building.id] ?? []).map((id) => parent.nodes[id]!);
  const doors = children.filter((n) =>
    n.components.some((c) => {
      if (c.kind !== 'portalLink' || c.portalKind !== 'building_door') return false;
      const target = project.stages[c.targetStageId];
      return isInteriorOf(target, building) && target!.interior!.parentStageId !== parent.id;
    }),
  );
  if (doors.length === 0) return [];
  const returns = children.filter((n) => n.components.some((c) => c.kind === 'spawn' && c.tag.startsWith('building-exit-')));
  return [...doors, ...returns].map((n) => n.id);
}

/** The interior a building's door leads to. Without a door, only a building with no twin can claim one by number. */
export function findBuildingInterior(project: AstrolabeProjectV4, parent: StageScene, building: DocNode): string | null {
  const own = (stage: StageScene | undefined): boolean => isInteriorOf(stage, building) && stage!.interior!.parentStageId === parent.id;
  for (const childId of parent.children[building.id] ?? []) {
    for (const c of parent.nodes[childId]!.components) {
      if (c.kind === 'portalLink' && own(project.stages[c.targetStageId])) return c.targetStageId;
    }
  }
  const twins = Object.values(parent.nodes).filter(
    (n) => n.meta?.rmbBlockName === building.meta?.rmbBlockName && n.meta?.buildingIndex === building.meta?.buildingIndex,
  );
  return twins.length > 1 ? null : project.stageOrder.find((id) => own(project.stages[id])) ?? null;
}
