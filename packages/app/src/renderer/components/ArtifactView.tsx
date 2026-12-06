import { CodeReviewArtifact, PullRequestArtifact } from "@pecore/schemas";
import type { Artifact, RiskSnippet } from "@pecore/schemas";
import { call } from "../api/client";
import { useData } from "../api/hooks";
import { useConnected } from "../api/live";
import { ArtifactChanged, ArtifactLoading, ArtifactStack, ArtifactView } from "../ds/artifacts";
import type { ReviewLine } from "../ds/artifacts";
import { ErrorText } from "../ds/feedback";
import { useArtifactViewState } from "./useArtifactViewState";
import { useDelayedLoading } from "./useDelayedLoading";

export { diffFiles } from "../ds/diff";
export type { ReviewLine } from "../ds/artifacts";

export function artifactKey({ jobId, run, name, type }: Artifact): string {
  return JSON.stringify([jobId, run, name, type]);
}

export async function readArtifact({ jobId, run, name }: Artifact) {
  return call("getArtifact", { params: { job: jobId, run, name } });
}

function json(content: string): unknown {
  try {
    return JSON.parse(content);
  } catch {
    return undefined;
  }
}

export function useDelivery(artifacts: Artifact[]) {
  const requests: Artifact[] = artifacts.filter((artifact) => artifact.type === "pull_request");
  return useData(async () => {
    for (const artifact of requests.toReversed()) {
      const request = PullRequestArtifact.safeParse(json((await readArtifact(artifact)).content));
      if (request.success && request.data.url) return request.data.url;
    }
    return null;
  }, [requests.map((artifact) => artifact.sha256).join()]);
}

export function latestCodeReview(artifacts: Artifact[], filesHash: string | null = null): Artifact | undefined {
  return artifacts.findLast((artifact) => artifact.type === "code_review" && (filesHash === null || artifact.filesHash === filesHash));
}

export function ArtifactLoader({ artifact, review, onComment, scope = "" }: { artifact: Artifact; review?: Artifact | undefined; onComment?: ((line: ReviewLine) => void) | undefined; scope?: string }) {
  return <ArtifactLoaderContent key={artifactKey(artifact)} artifact={artifact} review={review} onComment={onComment} scope={scope} />;
}

function ArtifactLoaderContent({ artifact, review, onComment, scope = "" }: { artifact: Artifact; review?: Artifact | undefined; onComment?: ((line: ReviewLine) => void) | undefined; scope?: string }) {
  const connected: boolean = useConnected();
  const key: string = artifactKey(artifact);
  const view: string = `${scope}:${key}`;
  const state = useArtifactViewState(view);
  const file = useData(async () => {
    const r = await readArtifact(artifact);
    const bytes: Uint8Array<ArrayBuffer> = r.encoding === "base64" ? Uint8Array.from(atob(r.content), (char) => char.charCodeAt(0)) : new TextEncoder().encode(r.content);
    const digest: Uint8Array = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    return { ...r, sha256: [...digest].map((b) => b.toString(16).padStart(2, "0")).join("") };
  }, [key, artifact.sha256]);
  const risk = useData<readonly RiskSnippet[] | undefined>(async () => {
    if (artifact.type !== "diff" || !review) return undefined;
    const result = await readArtifact(review);
    const parsed = CodeReviewArtifact.safeParse(json(result.content));
    return parsed.success ? parsed.data.riskSnippets : undefined;
  }, [artifact.type, review && artifactKey(review), review?.sha256]);
  const current = file.data && artifactKey(file.data.artifact) === key ? file.data : undefined;
  const changed = current && current.sha256 !== artifact.sha256;
  const showLoading = useDelayedLoading(file.loading && !current);
  const error = file.loading ? null : file.error;
  const riskError = risk.loading ? null : risk.error;
  return (
    <ArtifactStack>
      <ErrorText error={error ?? riskError} />
      {changed ? <ArtifactChanged /> : null}
      {current
        ? <ArtifactView key={artifact.sha256} view={view}
            artifact={artifact} content={current.content} risk={risk.data} linked={connected} onComment={onComment}
            state={state} />
        : showLoading && file.loading && <ArtifactLoading />}
    </ArtifactStack>
  );
}
