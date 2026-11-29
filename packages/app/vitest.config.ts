import { defineProject } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineProject({
  plugins: [react()],
  test: { name: "app", environment: "jsdom", setupFiles: ["test/setup.ts"], css: { include: [/AssistantChat\.module\.css/, /ProjectManager\.module\.css/, /Projects\.module\.css/, /Editors\.module\.css/, /ds\/tokens\.css/] } },
});
