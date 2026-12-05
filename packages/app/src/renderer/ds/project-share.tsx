import { ProjectId } from "@pecore/schemas";
import type { ArchiveReview, ExportFinding, ImportProjectPreview, ImportProjectSelection } from "@pecore/schemas";
import { useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import { Notice } from "./feedback";
import { TextField } from "./field";
import { Disclosure, Stack } from "./layout";
import { Select } from "./select";
import { BulletList, Text } from "./text";

const reviewStates: Record<ArchiveReview["model"], string> = {
  complete: "Model review complete",
  partial: "Model reviewed part of the text",
  unavailable: "Model review unavailable",
  failed: "Model review failed",
};

export function ProjectSecurityReview({ review }: { review: ArchiveReview }) {
  const [showDetails, setShowDetails] = useState<boolean>(false);
  const findings: number = review.files.reduce((count, file) => count + file.findings.length, 0);
  const unreadFiles: number = review.files.filter(({ content }) => content === "binary" || content === "too_large").length;
  const modelReviewed: number = review.files.filter(({ modelReviewed }) => modelReviewed).length;
  return (
    <Stack>
      <Notice tone="warning" title="Review every script and prompt before importing">
        Scripts can contain malicious code and prompts can contain hidden instructions. This report cannot guarantee the project is safe.
      </Notice>
      <Text>{findings} {findings === 1 ? "finding" : "findings"} · {reviewStates[review.model]}</Text>
      <Text>Static review checked {review.files.length - unreadFiles} files. The model reviewed {modelReviewed}. {unreadFiles > 0 && `${unreadFiles} binary or very large files could not be analyzed.`}</Text>
      <Disclosure summary="Files and findings" open={showDetails} onOpenChange={setShowDetails}>
        {showDetails && <BulletList>{review.files.map((file) => (
          <li key={file.path}>
            <bdi>{file.path}</bdi> · {file.content === "binary" ? "Binary, not reviewed" : file.content === "too_large" ? "Too large, not reviewed" : file.modelReviewed ? "Static and model review" : "Static review"}
            {file.findings.length > 0 && <BulletList>{file.findings.map(({ line, risk, source }) => (
              <li key={`${line}:${risk}:${source}`}>Line {line} · {risk.replaceAll("_", " ")} ({source})</li>
            ))}</BulletList>}
          </li>
        ))}</BulletList>}
      </Disclosure>
    </Stack>
  );
}

export function ImportSelectionFields({ preview, fields, disabled }: {
  preview: ImportProjectPreview;
  fields: {
    value: ImportProjectSelection;
    selection: ImportProjectSelection;
    setSelection: Dispatch<SetStateAction<ImportProjectSelection>>;
    valid: boolean;
  };
  disabled: boolean;
}) {
  return (
    <Stack>
      {preview.suggestedId !== null && <TextField label="New project ID" mono disabled={disabled} value={fields.selection.id ?? preview.suggestedId}
        description={`Project ${preview.review.projectId} already exists.`}
        error={!ProjectId.safeParse(fields.value.id).success ? "Use up to 24 lower-case letters, digits and dashes. Start with a letter." : fields.value.id === preview.review.projectId ? "Choose a different ID." : undefined}
        onValueChange={(id) => fields.setSelection((previous) => ({ ...previous, id }))} />}
      {preview.accounts.map((account) => (
        <Select key={account.id} label={<>Local forge account for <bdi>{account.id}</bdi></>} disabled={disabled || account.choices.length <= 1}
          value={Object.hasOwn(fields.value.accounts, account.id) ? fields.value.accounts[account.id] : null}
          options={account.choices.map(({ id, label }) => ({ value: id, label }))}
          error={account.choices.length === 0 ? "Add a compatible forge account in Settings, then review the source again." : undefined}
          onValueChange={(value) => fields.setSelection((previous) => ({ ...previous, accounts: { ...previous.accounts, [account.id]: value ?? "" } }))} />
      ))}
    </Stack>
  );
}

export function ExportFindings({ findings }: { findings: ExportFinding[] }) {
  return (
    <Stack>
      <Notice tone="warning" title="Possible secrets in job artifacts">
        Review these findings before sharing the export.
      </Notice>
      <BulletList>{findings.map(({ file, line, rule, fingerprint }) => <li key={fingerprint}><bdi>{file}</bdi> · Line {line} · {rule}</li>)}</BulletList>
    </Stack>
  );
}
