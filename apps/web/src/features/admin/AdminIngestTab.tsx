import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Upload } from 'lucide-react';
import { useState } from 'react';
import { Alert } from '../../components/nodex/alert/component';
import { Button } from '../../components/nodex/button/component';
import { Card, CardBody, CardSubtitle, CardTitle } from '../../components/nodex/card/component';
import { Switch } from '../../components/nodex/switch/component';
import { Textarea } from '../../components/nodex/textarea/component';
import { apiRequest, type IngestManifestResponse } from '../../lib/api';

const SAMPLE_MANIFEST = JSON.stringify(
  {
    items: [
      {
        uuid: '8f1c9a0e-0001-4a00-8000-000000000099',
        category: 'slides',
        domain: 'Product Strategy',
        task_id: 'task-q4-roadmap',
        task_title: 'Q4 Product Strategy Deck',
        prompt_id: 'prompt-q4-roadmap-v1',
        prompt_text:
          'Create a 4-slide executive product strategy presentation covering market positioning, Q4 priorities, metrics, and risks.',
        model: 'Canvas-Pro-3',
        model_provider: 'dring-internal',
        model_version: '3.1',
        trial: 1,
        generated_at: new Date().toISOString(),
        source_s3_key: 'artifacts/8f1c9a0e-0001-4a00-8000-000000000099/source.pptx',
        source_mime_type:
          'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        preview_manifest: {
          kind: 'slides',
          slideCount: 2,
          aspectRatio: '16:9',
          slides: [
            {
              index: 0,
              imageS3Key: 'artifacts/8f1c9a0e-0001-4a00-8000-000000000099/slides/slide-001.png',
              width: 1280,
              height: 720,
            },
            {
              index: 1,
              imageS3Key: 'artifacts/8f1c9a0e-0001-4a00-8000-000000000099/slides/slide-002.png',
              width: 1280,
              height: 720,
            },
          ],
        },
      },
    ],
  },
  null,
  2,
);

export function AdminIngestTab() {
  const queryClient = useQueryClient();
  const [rawJson, setRawJson] = useState('');
  const [verifyS3, setVerifyS3] = useState(true);
  const [result, setResult] = useState<IngestManifestResponse | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const ingestMutation = useMutation({
    mutationFn: async () => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(rawJson);
      } catch {
        throw new Error('Invalid JSON syntax in manifest payload.');
      }
      return apiRequest<IngestManifestResponse>(
        `/api/admin/ingest?verifyS3=${verifyS3 ? 'true' : 'false'}`,
        {
          method: 'POST',
          body: JSON.stringify(parsed),
        },
      );
    },
    onSuccess: (res) => {
      setErrorMsg(null);
      setResult(res);
      void queryClient.invalidateQueries({ queryKey: ['artifact-filters'] });
      void queryClient.invalidateQueries({ queryKey: ['gallery-artifacts'] });
    },
    onError: (err) => {
      setResult(null);
      setErrorMsg(err instanceof Error ? err.message : 'Manifest ingestion failed.');
    },
  });

  return (
    <Card>
      <CardTitle>Ingest Design Artifacts</CardTitle>
      <CardSubtitle>
        Upsert models, tasks, prompts, and S3-backed slide deck manifests idempotently by artifact UUID.
      </CardSubtitle>

      <CardBody className="mt-4 space-y-4">
        {errorMsg && (
          <Alert severity="important" title="Ingestion error">
            {errorMsg}
          </Alert>
        )}
        {result && (
          <Alert severity="note" title="Ingestion complete">
            Ingested {result.ingested} artifacts ({result.modelsUpserted} models,{' '}
            {result.tasksUpserted} tasks, {result.promptsUpserted} prompts upserted).
          </Alert>
        )}

        <Textarea
          label="Manifest JSON"
          rows={14}
          placeholder='Paste JSON matching { "items": [ { "uuid": "...", "category": "slides", ... } ] }'
          value={rawJson}
          onChange={(e) => setRawJson(e.target.value)}
          className="font-mono text-[11px]"
        />

        <div className="flex flex-wrap items-center justify-between gap-4">
          <Switch
            label="Verify S3 objects exist via HEAD before ingesting"
            checked={verifyS3}
            onChange={(e) => setVerifyS3(e.target.checked)}
          />

          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={() => setRawJson(SAMPLE_MANIFEST)}>
              Load Sample Schema
            </Button>
            <Button
              variant="solid"
              disabled={!rawJson.trim() || ingestMutation.isPending}
              onClick={() => ingestMutation.mutate()}
            >
              <Upload className="h-3.5 w-3.5" />
              {ingestMutation.isPending ? 'Ingesting...' : 'Ingest Manifest'}
            </Button>
          </div>
        </div>
      </CardBody>
    </Card>
  );
}
