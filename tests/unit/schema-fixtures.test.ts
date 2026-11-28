import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

interface SchemaIndex {
  schemaVersion: string;
  schemas: Array<{
    id: string;
    uri?: string;
    path: string;
    status: string;
    owner: string;
    notes: string;
  }>;
}

function readJson<T>(filePath: string): T {
  return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
}

describe('schema fixtures', () => {
  it('keeps the schema index aligned with parseable JSON Schema fixtures', () => {
    const root = process.cwd();
    const index = readJson<SchemaIndex>(path.join(root, 'src', 'schemas', 'schema-index.json'));

    expect(index.schemaVersion).toBe('hadara.schema.index.v1');
    expect(index.schemas.map((entry) => entry.id).sort()).toEqual([
      'hadara.active_run.projection.v1',
      'hadara.active_run.resume.v1',
      'hadara.actor_context.v1',
      'hadara.capsule.edit.v1',
      'hadara.cleanCheckoutSmoke.v1',
      'hadara.cli.error.v1',
      'hadara.closeSource.v1',
      'hadara.codeIndex.v1',
      'hadara.command_help.v1',
      'hadara.command_portfolio_audit.v1',
      'hadara.commands.registry.v1',
      'hadara.context.cacheRecord.v1',
      'hadara.context.cacheStatus.v1',
      'hadara.context.cacheWarm.v1',
      'hadara.context.export.v1',
      'hadara.context.sourceManifest.v1',
      'hadara.contextGraph.v1',
      'hadara.contextPack.v1',
      'hadara.contextSlice.v1',
      'hadara.dev.docker_check.v1',
      'hadara.docs.add.v1',
      'hadara.docs.completeSpec.v1',
      'hadara.docs.doctor.v1',
      'hadara.docs.explain.v1',
      'hadara.docs.inbox.v1',
      'hadara.docs.list.v1',
      'hadara.docs.mark.v1',
      'hadara.docs.patchPlan.v1',
      'hadara.docs.readMap.v1',
      'hadara.docs.register.v1',
      'hadara.docs.registryMutation.v1',
      'hadara.docs.requiredReading.v1',
      'hadara.docsRegistry.v3',
      'hadara.documents.v1',
      'hadara.event.v1',
      'hadara.evidence.lint.v1',
      'hadara.evidence.list.v1',
      'hadara.evidence.migration_preview.v1',
      'hadara.evidence.projection.v1',
      'hadara.featureSmoke.v1',
      'hadara.init.adoption.v1',
      'hadara.init.plan.v1',
      'hadara.init.report.v1',
      'hadara.install.plan.v1',
      'hadara.lifecycle.guide.v1',
      'hadara.next_action.v1',
      'hadara.packageRecycle.v1',
      'hadara.packageSmoke.v1',
      'hadara.plan_context.v1',
      'hadara.privateEvidence.v1',
      'hadara.privateEvidence.v2',
      'hadara.project.v1',
      'hadara.project.workflow.v1',
      'hadara.protocol.consistency.v1',
      'hadara.protocol.migration.v1',
      'hadara.protocol.remediation.v1',
      'hadara.provider.call.v1',
      'hadara.provider.config.v1',
      'hadara.publicLifecycleAcceptance.v1',
      'hadara.releaseArtifact.manifest.v1',
      'hadara.releaseArtifact.v1',
      'hadara.releaseCloseout.v1',
      'hadara.releaseCurrentStateProjection.v1',
      'hadara.releaseDryRun.v1',
      'hadara.releaseGate.v1',
      'hadara.releaseOperatorPublication.v1',
      'hadara.releasePublicVerification.v1',
      'hadara.releasePublish.v1',
      'hadara.runtime.version.v1',
      'hadara.schema.vocabulary.v1',
      'hadara.sessionStart.v1',
      'hadara.slice.report.v1',
      'hadara.smokeEvidenceSummary.v1',
      'hadara.stateProjection.v1',
      'hadara.store.apply_edit.v1',
      'hadara.store.backup.manifest.v1',
      'hadara.store.backup.v1',
      'hadara.store.backup_inspect.v1',
      'hadara.store.cutover.v1',
      'hadara.store.development.v1',
      'hadara.store.document.v1',
      'hadara.store.edit.request.v1',
      'hadara.store.edit.v1',
      'hadara.store.exchange.report.v1',
      'hadara.store.exchange.v1',
      'hadara.store.export.v1',
      'hadara.store.import.operation.v1',
      'hadara.store.import.request.v1',
      'hadara.store.import_legacy.v1',
      'hadara.store.inspect.v1',
      'hadara.store.read.v1',
      'hadara.store.recovery.policy.request.v1',
      'hadara.store.recovery_policy.v1',
      'hadara.store.render.v1',
      'hadara.store.request.v1',
      'hadara.store.restore.v1',
      'hadara.store.workspace.v1',
      'hadara.task.audit_close.v1',
      'hadara.task.close.v1',
      'hadara.task.close.v3',
      'hadara.task.create.v1',
      'hadara.task.selection.v1',
      'hadara.task.status.v1',
      'hadara.task.status.v2',
      'hadara.task.workbench.v1',
      'hadara.taskContext.v1',
      'hadara.taskSelection.status.v2',
      'hadara.tools.list.v1',
      'hadara.tui.store.snapshot.v1',
      'hadara.validation.run.v1',
      'hadara.validation.run.v2',
      'hadara.write.preflight.v1'
    ]);

    for (const entry of index.schemas) {
      const schemaPath = path.join(root, entry.path);
      expect(fs.existsSync(schemaPath), `${entry.path} should exist`).toBe(true);
      const schema = readJson<Record<string, any>>(schemaPath);
      expect(schema.$schema).toBe('https://json-schema.org/draft/2020-12/schema');
      expect(schema.$id).toBe(entry.uri ?? entry.id);
      expect(schema['x-hadara-schema-id']).toBe(entry.id);
      expect(schema.properties?.schemaVersion?.const).toBe(entry.id);
      expect(schema.required).toContain('schemaVersion');
      if (schema.properties?.command?.const) {
        expect(schema.required).toContain('command');
        if (entry.id === 'hadara.tui.store.snapshot.v1') {
          expect(schema.required).toContain('readModel');
          expect(schema.properties.readModel.$ref).toBe('urn:hadara:schema:store.read.v1');
        } else expect(schema.required).toContain('issues');
      }
      expect(entry.status).toBe('fixture');
      expect(entry.owner).toMatch(/^[a-z-]+\/[a-z-]+/);
    }
  });
});
