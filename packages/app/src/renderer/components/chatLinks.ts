export function projectChatActionLink(projectId: string, actionId: string): string {
  return `/projects/${encodeURIComponent(projectId)}?chatAction=${encodeURIComponent(actionId)}`;
}

export function projectChatQuestionLink(projectId: string, itemId: string): string {
  return `/projects/${encodeURIComponent(projectId)}?chatQuestion=${encodeURIComponent(itemId)}`;
}
