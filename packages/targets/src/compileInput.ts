import {
  AUTHORING_SCHEMA_VERSION_V4,
  migrateDocumentToV4,
  viewStage,
  type AstrolabeDocument,
  type AstrolabeProjectV4,
} from '@astrolabe/core';
import type { CompileInput, CompileOptions } from './types.ts';

export function isProjectInput(input: CompileInput): input is AstrolabeProjectV4 {
  return input.schema === AUTHORING_SCHEMA_VERSION_V4;
}

/** The owning project and compiled stage. A v4 input is used as is; a document input migrates only without options.project. */
export function resolveCompileProject(input: CompileInput, options?: CompileOptions): { project: AstrolabeProjectV4; stageId: string } {
  const project = isProjectInput(input) ? input : (options?.project ?? migrateDocumentToV4(input));
  const stageId = options?.stageId ?? project.entryStageId;
  if (!Object.hasOwn(project.stages, stageId)) {
    throw new Error(`Compile stageId '${stageId}' is not a stage of project '${project.id}'`);
  }
  return { project, stageId };
}

/** The read-only single-stage view the built-in compilers lower; document inputs pass through untouched. */
export function compileView(input: CompileInput, options?: CompileOptions): AstrolabeDocument {
  if (!isProjectInput(input)) return input;
  const { project, stageId } = resolveCompileProject(input, options);
  return viewStage(project, stageId, options?.assetMode ?? 'fallback');
}
