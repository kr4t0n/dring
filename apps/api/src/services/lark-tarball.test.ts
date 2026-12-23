import { describe, expect, it } from 'vitest';
import {
  buildLarkIngestionManifest,
  buildLarkS3Key,
  deriveLarkArtifactUuid,
  deriveLarkModelLabel,
  deriveShortTaskTitle,
  parseJpegDimensions,
  parsePackageRefVersion,
  selectLarkRollouts,
  type LarkRolloutRecord,
} from './lark-tarball.js';

function makeRecord(overrides: Partial<LarkRolloutRecord> = {}): LarkRolloutRecord {
  return {
    id: 'larkcli-slide-create-000c2d8c-c8a9a5cd__bo01',
    package_id: 'larkcli-slide-create-000c2d8c',
    package_uri: 'hdfs://cluster/data/larkcli-slide-create-000c2d8c',
    package_ref: 'posttrain-work/train/larkcli-slide-create-000c2d8c/v1',
    dataset: 'lark-slides-single-creation-train-b1v2',
    source_uid: '3744170e33651140f237bb5a5e3019c26936ddfd',
    source_uuid: '000c2d8c-2715-469b-bef3-154fdfb90563',
    source_shard: 'p2',
    source_row: 1,
    prompt: '您好，麻烦帮我制作一页独立的slide，用在瑞幸咖啡西安市场加盟推介会上，包含核心卖点。',
    model_name: 'auto_model/m15-20b-work-auto',
    model_alias: 'EGOPD-S50',
    reasoning_effort: 'medium',
    category: 'marketing',
    slide_category: 'marketing',
    source_category: 'create',
    job_id: 'e66f1e0a54ce7b3b',
    trial_id: '480422013',
    instance_id: 'larkcli-slide-create-000c2d8c-c8a9a5cd',
    repeat: 1,
    worker: 'w01',
    archive_entry_id: 'larkcli-slide-create-000c2d8c-c8a9a5cd__bo01__c29dca86',
    handoff_matched: true,
    slide_count: 1,
    screenshots: ['rollouts/larkcli-slide-create-000c2d8c-c8a9a5cd__bo01/screenshots/page_0001.jpg'],
    sha256: {
      'rollouts/larkcli-slide-create-000c2d8c-c8a9a5cd__bo01/screenshots/page_0001.jpg': 'abc123',
    },
    ...overrides,
  };
}

describe('lark-tarball helpers', () => {
  it('generates deterministic RFC 4122 v5 UUIDs from archive_entry_id', () => {
    const a = deriveLarkArtifactUuid('entry-1');
    const b = deriveLarkArtifactUuid('entry-1');
    const c = deriveLarkArtifactUuid('entry-2');
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it('parses package_ref version suffixes and derives readable model labels', () => {
    expect(parsePackageRefVersion('posttrain-work/foo/bar/v1')).toBe(1);
    expect(parsePackageRefVersion('posttrain-work/foo/bar/v3')).toBe(3);
    expect(parsePackageRefVersion('no-version-here')).toBe(1);

    expect(
      deriveLarkModelLabel({
        model_name: 'auto_model/m15',
        model_alias: 'EGOPD-S50',
        reasoning_effort: 'medium',
      }),
    ).toBe('EGOPD-S50 (medium)');
    expect(
      deriveLarkModelLabel(
        {
          model_name: 'auto_model/m15',
          model_alias: 'EGOPD-S50',
          reasoning_effort: 'medium',
        },
        'Custom-Run-A',
      ),
    ).toBe('Custom-Run-A');
  });

  it('derives concise short task titles by stripping Chinese lead-in boilerplate', () => {
    const title = deriveShortTaskTitle(
      '您好，麻烦帮我制作一页独立的slide，用在瑞幸咖啡西安市场加盟推介会上，包含核心卖点。',
      'pkg-1',
    );
    expect(title).toBe('瑞幸咖啡西安市场加盟推介会上，包含核心卖点');
  });

  it('parses JPEG SOF0 dimensions cleanly', () => {
    // Minimal SOI + SOF0 segment with height=540 (0x021C), width=960 (0x03C0)
    const buf = Buffer.from([
      0xff, 0xd8, // SOI
      0xff, 0xc0, // SOF0
      0x00, 0x0b, // length = 11
      0x08, // precision
      0x02, 0x1c, // height = 540
      0x03, 0xc0, // width = 960
      0x03, 0x01, 0x11, 0x00,
    ]);
    expect(parseJpegDimensions(buf)).toEqual({ width: 960, height: 540 });
  });

  it('samples N packages per category while keeping all repeats of each selected package', () => {
    const records: LarkRolloutRecord[] = [
      makeRecord({ package_id: 'pkg-biz-1', slide_category: 'business', category: 'business', repeat: 1, archive_entry_id: 'e1' }),
      makeRecord({ package_id: 'pkg-biz-1', slide_category: 'business', category: 'business', repeat: 2, archive_entry_id: 'e2' }),
      makeRecord({ package_id: 'pkg-biz-2', slide_category: 'business', category: 'business', repeat: 1, archive_entry_id: 'e3' }),
      makeRecord({ package_id: 'pkg-mkt-1', slide_category: 'marketing', category: 'marketing', repeat: 1, archive_entry_id: 'e4' }),
      makeRecord({ package_id: 'pkg-mkt-1', slide_category: 'marketing', category: 'marketing', repeat: 2, archive_entry_id: 'e5', handoff_matched: false }),
      makeRecord({ package_id: 'pkg-empty', slide_category: 'education', category: 'education', slide_count: 0, screenshots: [], archive_entry_id: 'e6' }),
    ];

    const selected = selectLarkRollouts(records, { perCategory: 1 });
    expect(selected.map((r) => r.archive_entry_id)).toEqual(['e1', 'e2', 'e4']);

    const withUnmatched = selectLarkRollouts(records, { perCategory: 1, includeUnmatched: true });
    expect(withUnmatched.map((r) => r.archive_entry_id)).toEqual(['e1', 'e2', 'e4', 'e5']);
  });

  it('builds a valid screenshot-only IngestionManifest preserving dataset and lineage', () => {
    const r1 = makeRecord({ repeat: 1, archive_entry_id: 'entry-a' });
    const r2 = makeRecord({ repeat: 2, archive_entry_id: 'entry-b', package_ref: 'org/ds/pkg/v3' });
    const key1 = buildLarkS3Key(r1, 0, r1.screenshots[0]!);
    const dims = new Map([[key1, { width: 960, height: 540 }]]);

    const manifest = buildLarkIngestionManifest([r1, r2], dims, {
      fallbackTimestampIso: '2026-12-21T00:00:00.000Z',
    });

    expect(manifest.models).toHaveLength(1);
    expect(manifest.models[0]?.alias).toBe('EGOPD-S50');
    expect(manifest.models[0]?.reasoningEffort).toBe('medium');
    expect(manifest.tasks).toHaveLength(1);
    expect(manifest.tasks[0]?.dataset).toBe('lark-slides-single-creation-train-b1v2');
    expect(manifest.tasks[0]?.taskType).toBe('create');
    expect(manifest.prompts).toHaveLength(2); // v1 and v3
    expect(manifest.artifacts).toHaveLength(2);
    expect(manifest.artifacts[0]?.sourceS3Key).toBeNull();
    expect(manifest.artifacts[0]?.jobId).toBe('e66f1e0a54ce7b3b');
    expect(manifest.artifacts[0]?.trialRunId).toBe('480422013');
    expect(manifest.artifacts[0]?.previewManifest.kind).toBe('slides');
    if (manifest.artifacts[0]?.previewManifest.kind === 'slides') {
      expect(manifest.artifacts[0].previewManifest.slides[0]?.sha256).toBe('abc123');
    }
  });
});
