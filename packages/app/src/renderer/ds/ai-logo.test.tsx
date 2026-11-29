import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { AiLogo } from "./ai-logo";

afterEach(cleanup);

it("renders colour logos as images and one-colour logos as masks", () => {
  const { container } = render(<>
    <AiLogo logo="claude" />
    <AiLogo logo="deepseek" />
    <AiLogo logo="zhipu" />
    <AiLogo logo="openai" />
    <AiLogo logo="opencode" />
    <AiLogo logo="pi" />
  </>);
  for (const logo of ["claude", "deepseek", "zhipu"]) expect(container.querySelector(`img[data-ai-logo="${logo}"]`)).toBeTruthy();
  for (const logo of ["openai", "pi"]) expect(container.querySelector(`span[data-ai-logo="${logo}"]`)).toBeTruthy();
});

it("renders AWS inline with its orange arrow and a theme-coloured word", () => {
  const { container } = render(<AiLogo logo="aws" />);
  const icon = container.querySelector('svg[data-ai-logo="aws"]');
  expect(icon).toBeTruthy();
  expect(icon!.querySelector('path[fill="currentColor"]')).toBeTruthy();
  expect(icon!.querySelector('path[fill="#F90"]')).toBeTruthy();
});

it("renders OpenCode inline with a lighter inner square that follows the theme colour", () => {
  const { container } = render(<AiLogo logo="opencode" />);
  const icon = container.querySelector('svg[data-ai-logo="opencode"]');
  expect(icon).toBeTruthy();
  expect(icon!.querySelectorAll('path[fill="currentColor"]')).toHaveLength(2);
  expect(icon!.querySelector('path[fill-opacity="0.25"]')).toBeTruthy();
});

it("renders Kimi inline so the letter follows the theme colour", () => {
  const { container } = render(<AiLogo logo="kimi" />);
  const icon = container.querySelector('svg[data-ai-logo="kimi"]');
  expect(icon).toBeTruthy();
  expect(icon!.innerHTML).toContain('fill="currentColor"');
  expect(icon!.innerHTML).toContain('fill="#1783FF"');
});
