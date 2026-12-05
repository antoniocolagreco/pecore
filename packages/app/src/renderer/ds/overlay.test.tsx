import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { ToastProvider, ToastViewport, usePersistentErrorToast, useToastMessages } from "./overlay";
import type { ToastMessage } from "./overlay";

function Providers({ children }: { children: ReactNode }) {
  return <ToastProvider>{children}<ToastViewport /></ToastProvider>;
}

function Messages({ messages }: { messages: ToastMessage[] }) {
  useToastMessages(messages);
  return null;
}

afterEach(cleanup);

it("shows a toast added during the first mount", async () => {
  render(<Providers><Messages messages={[{ id: "first", title: "First toast", tone: "success" }]} /></Providers>);
  expect(await screen.findByText("First toast")).toBeTruthy();
});

it("shows a persistent error toast added during the first mount", async () => {
  function Persistent() {
    usePersistentErrorToast("Settings not saved", "The value is invalid.");
    return null;
  }
  render(<Providers><Persistent /></Providers>);
  expect(await screen.findByText("Settings not saved")).toBeTruthy();
  expect(screen.getByText("The value is invalid.")).toBeTruthy();
});

function Updating() {
  const [count, setCount] = useState(0);
  return <>
    <Messages messages={[{ id: "count", title: `Count ${count}`, tone: "warning" }]} />
    <button onClick={() => setCount((value) => value + 1)}>Change</button>
  </>;
}

it("updates one toast in place instead of adding another", async () => {
  const user = userEvent.setup();
  render(<Providers><Updating /></Providers>);
  expect(await screen.findByText("Count 0")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Change" }));
  expect(await screen.findByText("Count 1")).toBeTruthy();
  expect(screen.queryByText("Count 0")).toBeNull();
  expect(screen.getAllByText(/^Count /)).toHaveLength(1);
});

it("runs the action of a persistent toast", async () => {
  const onClick = vi.fn();
  render(<Providers><Messages messages={[{
    id: "action", title: "Interrupted", tone: "warning", timeout: 0,
    action: { label: "Play", onClick },
  }]} /></Providers>);
  const toast: HTMLElement = await screen.findByRole("dialog", { name: "Interrupted" });
  await userEvent.setup().click(within(toast).getByRole("button", { name: "Play" }));
  expect(onClick).toHaveBeenCalledTimes(1);
});

function Toggle() {
  const [shown, setShown] = useState(true);
  return <>
    <Messages messages={shown ? [{ id: "gone", title: "Remove me", timeout: 0 }] : []} />
    <button onClick={() => setShown(false)}>Remove</button>
  </>;
}

it("removes a toast when its message disappears", async () => {
  const user = userEvent.setup();
  render(<Providers><Toggle /></Providers>);
  expect(await screen.findByText("Remove me")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Remove" }));
  await waitFor(() => expect(screen.queryByText("Remove me")).toBeNull());
});

function TwoMessages() {
  const [other, setOther] = useState(0);
  return <>
    <Messages messages={[
      { id: "first", title: `First ${other}`, timeout: 0 },
      { id: "second", title: "Second toast", timeout: 0 },
    ]} />
    <button onClick={() => setOther((value) => value + 1)}>Change first</button>
  </>;
}

it("keeps a dismissed toast dismissed when another message changes", async () => {
  const user = userEvent.setup();
  render(<Providers><TwoMessages /></Providers>);
  const second: HTMLElement = await screen.findByRole("dialog", { name: "Second toast" });
  fireEvent.click(within(second).getByRole("button", { hidden: true }));
  await waitFor(() => expect(screen.queryByText("Second toast")).toBeNull());
  await user.click(screen.getByRole("button", { name: "Change first" }));
  expect(await screen.findByText("First 1")).toBeTruthy();
  expect(screen.queryByText("Second toast")).toBeNull();
});
