import { RDB_MODEL_REF_SLOTS, UNUSED_MODEL_DESCRIPTION, UNUSED_MODEL_ID, type RdbBlockData } from '@astrolabe/core';

export function emptyRdbBlock(): RdbBlockData {
  return {
    width: 1,
    height: 1,
    modelRefs: Array.from({ length: RDB_MODEL_REF_SLOTS }, () => ({
      modelId: UNUSED_MODEL_ID,
      modelIdNum: 0,
      description: UNUSED_MODEL_DESCRIPTION,
    })),
    roots: [{ offset: 0, objects: [] }],
  };
}
