/**
 * Maps an uppercase PascalCase DFU classic-writer RDB block JSON document into the camelCase
 * classic block struct consumed by Bunnyfall mainline's `worldDataJson` / `dungeonLayout`.
 */
export function dfuBlockToClassic(dfu: {
  Name: string;
  Position?: number;
  Index?: number;
  RdbBlock: {
    Position?: number;
    ModelReferenceList: Array<{ ModelId: string; ModelIdNum: number; Description: string }>;
    ObjectRootList: Array<{
      RdbObjects: Array<{
        Position: number;
        Index: number;
        XPos: number;
        YPos: number;
        ZPos: number;
        Type: 'Model' | 'Light' | 'Flat';
        Resources: {
          ModelResource?: {
            XRotation: number;
            YRotation: number;
            ZRotation: number;
            ModelIndex: number;
            TriggerFlag_StartingLock: number;
            SoundIndex: number;
            ActionResource: {
              Position: number;
              Axis: number;
              Duration: number;
              Magnitude: number;
              NextObjectOffset: number;
              PreviousObjectOffset: number;
              NextObjectIndex: number;
              Flags: number;
            };
          };
          LightResource?: {
            Unknown1: number;
            Unknown2: number;
            Radius: number;
          };
          FlatResource?: {
            Position: number;
            TextureArchive: number;
            TextureRecord: number;
            Flags: number;
            Magnitude: number;
            SoundIndex: number;
            FactionOrMobileId: number;
            NextObjectOffset: number;
            Action: number;
          };
        };
      }> | null;
    }>;
  };
}) {
  return {
    type: 2,
    position: dfu.Position ?? 0,
    index: dfu.Index ?? 0,
    name: dfu.Name,
    rdbBlock: {
      position: dfu.RdbBlock.Position ?? 0,
      modelReferenceList: dfu.RdbBlock.ModelReferenceList.map((m) => ({
        modelId: m.ModelId,
        modelIdNum: m.ModelIdNum,
        description: m.Description,
      })),
      objectRootList: dfu.RdbBlock.ObjectRootList.map((root) => ({
        rdbObjects: root.RdbObjects
          ? root.RdbObjects.map((o) => ({
          position: o.Position,
          index: o.Index,
          xPos: o.XPos,
          yPos: o.YPos,
          zPos: o.ZPos,
          type: o.Type === 'Model' ? 1 : o.Type === 'Light' ? 2 : 3,
          resources: {
            modelResource: o.Resources.ModelResource
              ? {
                  xRotation: o.Resources.ModelResource.XRotation,
                  yRotation: o.Resources.ModelResource.YRotation,
                  zRotation: o.Resources.ModelResource.ZRotation,
                  modelIndex: o.Resources.ModelResource.ModelIndex,
                  triggerFlagStartingLock: o.Resources.ModelResource.TriggerFlag_StartingLock,
                  soundIndex: o.Resources.ModelResource.SoundIndex,
                  actionResource: {
                    position: o.Resources.ModelResource.ActionResource.Position,
                    axis: o.Resources.ModelResource.ActionResource.Axis,
                    duration: o.Resources.ModelResource.ActionResource.Duration,
                    magnitude: o.Resources.ModelResource.ActionResource.Magnitude,
                    nextObjectOffset: o.Resources.ModelResource.ActionResource.NextObjectOffset,
                    previousObjectOffset: o.Resources.ModelResource.ActionResource.PreviousObjectOffset,
                    nextObjectIndex: o.Resources.ModelResource.ActionResource.NextObjectIndex,
                    flags: o.Resources.ModelResource.ActionResource.Flags,
                  },
                }
              : undefined,
            lightResource: o.Resources.LightResource
              ? {
                  unknown1: o.Resources.LightResource.Unknown1,
                  unknown2: o.Resources.LightResource.Unknown2,
                  radius: o.Resources.LightResource.Radius,
                }
              : undefined,
            flatResource: o.Resources.FlatResource
              ? {
                  position: o.Resources.FlatResource.Position,
                  textureArchive: o.Resources.FlatResource.TextureArchive,
                  textureRecord: o.Resources.FlatResource.TextureRecord,
                  flags: o.Resources.FlatResource.Flags,
                  magnitude: o.Resources.FlatResource.Magnitude,
                  soundIndex: o.Resources.FlatResource.SoundIndex,
                  factionOrMobileId: o.Resources.FlatResource.FactionOrMobileId,
                  nextObjectOffset: o.Resources.FlatResource.NextObjectOffset,
                  action: o.Resources.FlatResource.Action,
                }
              : undefined,
          },
        }))
          : null,
      })),
    },
  };
}
