import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { App } from "./App";
import { leaveApp } from "./platform/systemBack";
import { memoryFileStore } from "./storage/fileStore";

// Leaving the app does nothing in a browser, so the tests watch whether it was asked for.
vi.mock("./platform/systemBack", async (original) => ({
  ...(await original<typeof import("./platform/systemBack")>()),
  leaveApp: vi.fn(),
}));
afterEach(() => vi.mocked(leaveApp).mockClear());

const renderApp = () =>
  render(<App store={memoryFileStore()} initialProfile={{ ftp: 205, name: null }} />);

function currentDestination() {
  const nav = screen.getByRole("navigation", { name: "Main" });
  return within(nav)
    .getAllByRole("button")
    .find((button) => button.getAttribute("aria-current") === "page")?.textContent;
}

function goTo(name: string) {
  const nav = screen.getByRole("navigation", { name: "Main" });
  fireEvent.click(within(nav).getByRole("button", { name }));
}

const pressBack = () => fireEvent.keyDown(window, { key: "Escape" });

test("opens on the Planned workouts list, which is empty", () => {
  renderApp();

  expect(currentDestination()).toBe("Workouts");
  expect(screen.getByRole("tab", { name: "Planned 0" }).getAttribute("aria-selected")).toBe("true");
  expect(screen.getByRole("heading", { name: "No planned workouts yet" })).toBeTruthy();
});

test("the bottom bar has the four destinations of the design, in order", () => {
  renderApp();

  const nav = screen.getByRole("navigation", { name: "Main" });
  expect(
    within(nav)
      .getAllByRole("button")
      .map((button) => button.textContent),
  ).toEqual(["Workouts", "Builder", "Ride", "Profile"]);
});

test("the bottom bar switches the view", () => {
  renderApp();

  goTo("Profile");
  expect(currentDestination()).toBe("Profile");
  expect(screen.getByRole("heading", { level: 1, name: "Profile" })).toBeTruthy();

  goTo("Builder");
  expect(screen.getByRole("heading", { level: 1, name: "New workout" })).toBeTruthy();
});

test("the Completed tab shows its empty state, and Go to Ride opens Ride", async () => {
  renderApp();

  // The count is known once the engine listed the rides: none here.
  fireEvent.click(await screen.findByRole("tab", { name: "Completed 0" }));
  expect(screen.getByRole("heading", { name: "No completed rides yet" })).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "Go to Ride" }));
  expect(currentDestination()).toBe("Ride");
});

test("Open the Builder opens the Builder", () => {
  renderApp();

  fireEvent.click(screen.getByRole("button", { name: "Open the Builder" }));
  expect(currentDestination()).toBe("Builder");
});

test("arrow keys move between the two tabs", () => {
  renderApp();

  fireEvent.keyDown(screen.getByRole("tab", { name: "Planned 0" }), { key: "ArrowRight" });
  const completed = screen.getByRole("tab", { name: /^Completed/ });
  expect(completed.getAttribute("aria-selected")).toBe("true");
  expect(document.activeElement).toBe(completed);
});

test.each(["Builder", "Ride", "Profile"])("system back from %s goes to Workouts", (name) => {
  renderApp();
  goTo(name);

  pressBack();

  expect(currentDestination()).toBe("Workouts");
});

test("system back keeps the Workouts tab that was open", () => {
  renderApp();
  fireEvent.click(screen.getByRole("tab", { name: /^Completed/ }));
  goTo("Profile");

  pressBack();

  expect(screen.getByRole("tab", { name: /^Completed/ }).getAttribute("aria-selected")).toBe(
    "true",
  );
});

test("system back on Workouts leaves the app, and only there", () => {
  renderApp();
  goTo("Profile");
  pressBack();
  expect(leaveApp).not.toHaveBeenCalled();

  pressBack();

  expect(leaveApp).toHaveBeenCalledOnce();
  expect(currentDestination()).toBe("Workouts");
});

test("each tab controls its own panel, and only the selected panel is shown", () => {
  renderApp();

  const planned = screen.getByRole("tab", { name: "Planned 0" });
  const completed = screen.getByRole("tab", { name: /^Completed/ });
  const plannedPanel = screen.getByRole("tabpanel", { name: "Planned 0" });
  expect(planned.getAttribute("aria-controls")).toBe(plannedPanel.id);
  expect(
    within(plannedPanel).getByRole("heading", { name: "No planned workouts yet" }),
  ).toBeTruthy();
  expect(screen.queryByRole("tabpanel", { name: /^Completed/ })).toBeNull();

  fireEvent.click(completed);

  const completedPanel = screen.getByRole("tabpanel", { name: /^Completed/ });
  expect(completed.getAttribute("aria-controls")).toBe(completedPanel.id);
  expect(completedPanel.id).not.toBe(plannedPanel.id);
  expect(completedPanel.tabIndex).toBe(0);
  expect(screen.queryByRole("tabpanel", { name: "Planned 0" })).toBeNull();
});

test("the focus is left alone at the start and when only the tab changes", () => {
  renderApp();
  expect(document.activeElement).toBe(document.body);

  const completed = screen.getByRole("tab", { name: /^Completed/ });
  completed.focus();
  fireEvent.click(completed);

  expect(document.activeElement).toBe(completed);
});

test("after a change of view the focus is on the title of the new view", () => {
  renderApp();

  const open = screen.getByRole("button", { name: "Open the Builder" });
  open.focus();
  fireEvent.click(open);
  expect(document.activeElement).toBe(
    screen.getByRole("heading", { level: 1, name: "New workout" }),
  );

  pressBack();
  expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1, name: "Workouts" }));

  goTo("Profile");
  expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1, name: "Profile" }));
});
