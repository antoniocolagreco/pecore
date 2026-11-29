import { defineProject } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineProject({
  plugins: [react()],
  test: { name: "app", environment: "jsdom", setupFiles: ["test/setup.ts"], css: { include: [/ds\/chat\.module\.css/, /ds\/data\.module\.css/, /ds\/tokens\.css/] } },
});
