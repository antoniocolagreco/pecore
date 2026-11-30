import { CodeAnalysisArtifact, PullRequestArtifact } from "@pecore/schemas";
import type { Artifact } from "@pecore/schemas";
import { call } from "../api/client";
import { useData } from "../api/hooks";
import { useConnected } from "../api/live";
import { ArtifactChanged, ArtifactLoading, ArtifactStack, ArtifactView } from "../ds/artifacts";
import type { ReviewLine } from "../ds/artifacts";
import { ErrorText } from "./ui";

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

export function PullRequestLink({ url }: { url: string }) {
  const connected: boolean = useConnected();
  return connected && url.startsWith("https://") ? <a href={url} target="_blank" rel="noreferrer">{url}</a> : <span>{url}</span>;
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

export function latestAnalysis(artifacts: Artifact[], filesHash: string | null): Artifact | undefined {
  return artifacts.findLast((artifact) => artifact.type === "code_analysis" && filesHash !== null && artifact.filesHash === filesHash);
}

export function ArtifactLoader({ artifact, analysis, onComment, scope = "" }: { artifact: Artifact; analysis?: Artifact | undefined; onComment?: ((line: ReviewLine) => void) | undefined; scope?: string }) {
  const connected: boolean = useConnected();
  const key: string = artifactKey(artifact);
  const file = useData(async () => {
    const r = await readArtifact(artifact);
    const bytes: Uint8Array<ArrayBuffer> = r.encoding === "base64" ? Uint8Array.from(atob(r.content), (char) => char.charCodeAt(0)) : new TextEncoder().encode(r.content);
    const digest: Uint8Array = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    return { ...r, sha256: [...digest].map((b) => b.toString(16).padStart(2, "0")).join("") };
  }, [key, artifact.sha256]);
  const analysisFile = useData(async () => {
    if (artifact.type !== "diff" || !analysis) return undefined;
    const result = await readArtifact(analysis);
    return CodeAnalysisArtifact.parse(json(result.content));
  }, [artifact.type, analysis && artifactKey(analysis), analysis?.sha256]);
  const changed = file.data && file.data.sha256 !== artifact.sha256;
  return (
    <ArtifactStack>
      <ErrorText error={file.error ?? analysisFile.error} />
      {changed ? <ArtifactChanged /> : null}
      {file.data && artifactKey(file.data.artifact) === key
        ? <ArtifactView key={artifact.sha256} view={`${scope}:${key}`} artifact={artifact} content={file.data.content} analysis={analysisFile.data} linked={connected} onComment={onComment} />
        : file.loading && <ArtifactLoading />}
    </ArtifactStack>
  );
}
