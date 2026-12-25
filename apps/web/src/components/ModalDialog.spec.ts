// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AttachModal } from "./AttachModal";
import { ModalDialog } from "./ModalDialog";
import { ExportModal } from "./workspace/ExportModal";
import { ShareModal } from "./workspace/ShareModal";
import { useAppStore } from "../store/app-store";

describe("ModalDialog and refactored web modals", () => {
  let container: HTMLDivElement;
  let trigger: HTMLButtonElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    trigger = document.createElement("button");
    trigger.id = "modal-trigger";
    trigger.textContent = "Open modal";
    document.body.appendChild(trigger);

    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    useAppStore.setState({
      attachModalOpen: false,
      exportModalOpen: false,
      shareModalOpen: false,
      references: [],
    });
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    trigger.remove();
  });

  it("ModalDialog moves focus inside, traps Tab/Shift+Tab, closes on Escape, and restores focus", () => {
    let closed = 0;
    const render = (open: boolean) => {
      act(() => {
        root.render(
          createElement(
            ModalDialog,
            {
              open,
              titleId: "sample-dialog-title",
              onClose: () => {
                closed += 1;
              },
            },
            createElement("h2", { id: "sample-dialog-title" }, "Sample Dialog"),
            createElement("button", { id: "btn-first", type: "button" }, "First"),
            createElement("button", { id: "btn-last", type: "button" }, "Last"),
          ),
        );
      });
    };

    trigger.focus();
    render(true);

    const dialog = container.querySelector("dialog");
    expect(dialog).not.toBeNull();
    expect(dialog?.getAttribute("aria-labelledby")).toBe("sample-dialog-title");
    expect(dialog?.hasAttribute("open")).toBe(true);
    expect(document.activeElement?.id).toBe("btn-first");

    const last = document.getElementById("btn-last") as HTMLButtonElement;
    const first = document.getElementById("btn-first") as HTMLButtonElement;
    last.focus();
    act(() => {
      dialog?.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
    });
    expect(document.activeElement).toBe(first);

    act(() => {
      dialog?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true }),
      );
    });
    expect(document.activeElement).toBe(last);

    act(() => {
      dialog?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(closed).toBe(1);

    render(false);
    expect(container.querySelector("dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("AttachModal uses native dialog with aria-labelledby, Escape dismissal, and focus restoration", () => {
    trigger.focus();
    act(() => {
      useAppStore.getState().setAttachModalOpen(true);
      root.render(createElement(AttachModal));
    });

    const dialog = container.querySelector("dialog");
    expect(dialog?.getAttribute("aria-labelledby")).toBe("attach-title");
    expect(dialog?.contains(document.activeElement)).toBe(true);

    act(() => {
      dialog?.querySelector("input[type=file]")?.dispatchEvent(new Event("cancel", { bubbles: true }));
    });
    expect(useAppStore.getState().attachModalOpen).toBe(true);

    act(() => {
      dialog?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(useAppStore.getState().attachModalOpen).toBe(false);
    expect(document.activeElement).toBe(trigger);
  });

  it("ExportModal uses native dialog with aria-labelledby, Escape dismissal, and focus restoration", () => {
    trigger.focus();
    act(() => {
      useAppStore.getState().setExportModalOpen(true);
      root.render(createElement(ExportModal));
    });

    const dialog = container.querySelector("dialog");
    expect(dialog?.getAttribute("aria-labelledby")).toBe("export-title");
    expect(dialog?.contains(document.activeElement)).toBe(true);

    act(() => {
      dialog?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(useAppStore.getState().exportModalOpen).toBe(false);
    expect(document.activeElement).toBe(trigger);
  });

  it("ShareModal uses native dialog with aria-labelledby, Escape dismissal, and focus restoration", () => {
    trigger.focus();
    act(() => {
      useAppStore.getState().setShareModalOpen(true);
      root.render(createElement(ShareModal));
    });

    const dialog = container.querySelector("dialog");
    expect(dialog?.getAttribute("aria-labelledby")).toBe("share-title");
    expect(dialog?.contains(document.activeElement)).toBe(true);

    act(() => {
      dialog?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(useAppStore.getState().shareModalOpen).toBe(false);
    expect(document.activeElement).toBe(trigger);
  });
});
