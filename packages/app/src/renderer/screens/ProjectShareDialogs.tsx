import { appName } from "@pecore/schemas";
import type { ExportFinding, ExportProjectResult, ImportProjectPreview } from "@pecore/schemas";
import { useState } from "react";
import { call } from "../api/client";
import { useAction } from "../api/hooks";
import { useConnected } from "../api/live";
import { useImportSelection } from "../components/ProjectShare";
import { ExportFindings, ImportSelectionFields, ProjectSecurityReview } from "../ds/project-share";
import { ErrorText } from "../ds/feedback";
import { Text } from "../ds/text";
import { Button } from "../ds/button";
import { Checkbox } from "../ds/choice";
import { Alert } from "../ds/feedback";
import { Inline } from "../ds/layout";
import { Dialog } from "../ds/overlay";

type ReviewedSource = { path: string; preview: ImportProjectPreview };

export function ProjectImportDialog({ onClose, onImported }: { onClose(): void; onImported(id: string): void }) {
  const connected: boolean = useConnected();
  const [source, setSource] = useState<ReviewedSource | null>(null);
  const [imported, setImported] = useState<{ id: string; differences: string[] } | null>(null);
  const fields = useImportSelection(source?.preview ?? null);
  const complete = useAction(async () => {
    if (!source || !fields.valid) return;
    const { id, differences } = await call("completeProjectImport", { body: { path: source.path, digest: source.preview.digest, ...fields.value } });
    if (differences?.length) setImported({ id, differences });
    else onImported(id);
  });
  const review = useAction(async (choice: "archive" | "folder" | "again") => {
    const path: string | null = choice === "again" ? source?.path ?? null : await window.pecore.pickProjectExport(choice);
    if (path === null) return;
    setSource(null);
    fields.setSelection({ accounts: {} });
    complete.clear();
    const preview: ImportProjectPreview = await call("previewProjectImport", { body: { path } });
    setSource({ path, preview });
  });
  const busy: boolean = review.busy || complete.busy;
  const disabled: boolean = !connected || busy;
  if (imported) return (
    <Dialog open onOpenChange={(open) => { if (!open) onImported(imported.id); }} title="Project imported" width={600}
      footer={<Button variant="primary" onClick={() => onImported(imported.id)}>Open project</Button>}>
      <Alert tone="accent">These definitions differ from the archive. The project uses the versions already in Nodes and Workflows.</Alert>
      <ul>{imported.differences.map((path) => <li key={path}>{path}</li>)}</ul>
    </Dialog>
  );
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }} title="Import project" width={600}
      description={`Choose a ${appName} export file or the folder where you extracted it.`}
      footer={<>
        <Button disabled={busy} onClick={onClose}>Cancel</Button>
        <Button variant="primary" disabled={disabled || !fields.valid} loading={complete.busy} onClick={() => void complete.run()}>Import</Button>
      </>}>
      <Inline>
        <Button disabled={disabled} onClick={() => void review.run("archive")}>Choose archive…</Button>
        <Button disabled={disabled} onClick={() => void review.run("folder")}>Choose folder…</Button>
        {source && <Button disabled={disabled} onClick={() => void review.run("again")}>Review again</Button>}
      </Inline>
      {review.busy && <Alert tone="accent">Reviewing shared project…</Alert>}
      <ErrorText error={review.error ?? complete.error} />
      {source && <>
        <strong>Project {source.preview.review.projectId}</strong>
        <Text><bdi>{source.path}</bdi></Text>
        <ProjectSecurityReview review={source.preview.review} />
        <ImportSelectionFields preview={source.preview} fields={fields} disabled={disabled} />
      </>}
    </Dialog>
  );
}

export function ProjectExportDialog({ id, onClose }: { id: string; onClose(): void }) {
  const connected: boolean = useConnected();
  const [history, setHistory] = useState<boolean>(false);
  const [path, setPath] = useState<string | null>(null);
  const [result, setResult] = useState<ExportProjectResult | null>(null);
  const findings: ExportFinding[] = result?.state === "findings" ? result.findings : [];
  const run = useAction(async (decision: "choose" | "approve") => {
    const destination: string | null = decision === "choose" ? await window.pecore.saveProjectExport(id) : path;
    if (destination === null) return;
    setPath(destination);
    setResult(await call("exportProject", { params: { id }, body: {
      path: destination,
      history,
      acceptFindings: decision === "approve" ? findings.map(({ fingerprint }) => fingerprint) : [],
    } }));
  });
  const written: boolean = result?.state === "written";
  const disabled: boolean = !connected || run.busy;
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !run.busy) onClose(); }} title="Export project" width={520}
      footer={written ? <Button variant="primary" onClick={onClose}>Close</Button> : <>
        <Button disabled={run.busy} onClick={onClose}>Cancel</Button>
        {findings.length > 0 && run.error && <Button disabled={disabled} onClick={() => void run.run("choose")}>Choose another location</Button>}
        <Button variant="primary" disabled={disabled} loading={run.busy} onClick={() => void run.run(findings.length > 0 ? "approve" : "choose")}>
          {findings.length > 0 ? "Export anyway" : "Export…"}
        </Button>
      </>}>
      {result?.state === "written" ? <Alert tone="success">Saved to <bdi>{result.path}</bdi></Alert> : <>
        <Checkbox label="Include job history" checked={history} onCheckedChange={setHistory} disabled={disabled || findings.length > 0} />
        {findings.length > 0 && <ExportFindings findings={findings} />}
        <ErrorText error={run.error} />
      </>}
    </Dialog>
  );
}
