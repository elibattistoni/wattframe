import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { App } from "./App";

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
  render(<App />);

  expect(currentDestination()).toBe("Workouts");
  expect(screen.getByRole("tab", { name: "Planned 0" }).getAttribute("aria-selected")).toBe("true");
  expect(screen.getByRole("heading", { name: "No planned workouts yet" })).toBeTruthy();
});

test("the bottom bar has the four destinations of the design, in order", () => {
  render(<App />);

  const nav = screen.getByRole("navigation", { name: "Main" });
  expect(
    within(nav)
      .getAllByRole("button")
      .map((button) => button.textContent),
  ).toEqual(["Workouts", "Builder", "Ride", "Profile"]);
});

test("the bottom bar switches the view", () => {
  render(<App />);

  goTo("Profile");
  expect(currentDestination()).toBe("Profile");
  expect(screen.getByRole("heading", { level: 1, name: "Profile" })).toBeTruthy();

  goTo("Builder");
  expect(screen.getByRole("heading", { level: 1, name: "Builder" })).toBeTruthy();
});

test("the Completed tab shows its empty state, and Go to Ride opens Ride", () => {
  render(<App />);

  fireEvent.click(screen.getByRole("tab", { name: "Completed 0" }));
  expect(screen.getByRole("heading", { name: "No completed rides yet" })).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "Go to Ride" }));
  expect(currentDestination()).toBe("Ride");
});

test("Open the Builder opens the Builder", () => {
  render(<App />);

  fireEvent.click(screen.getByRole("button", { name: "Open the Builder" }));
  expect(currentDestination()).toBe("Builder");
});

test("arrow keys move between the two tabs", () => {
  render(<App />);

  fireEvent.keyDown(screen.getByRole("tab", { name: "Planned 0" }), { key: "ArrowRight" });
  const completed = screen.getByRole("tab", { name: "Completed 0" });
  expect(completed.getAttribute("aria-selected")).toBe("true");
  expect(document.activeElement).toBe(completed);
});

test.each(["Builder", "Ride", "Profile"])("system back from %s goes to Workouts", (name) => {
  render(<App />);
  goTo(name);

  pressBack();

  expect(currentDestination()).toBe("Workouts");
});

test("system back keeps the Workouts tab that was open", () => {
  render(<App />);
  fireEvent.click(screen.getByRole("tab", { name: "Completed 0" }));
  goTo("Profile");

  pressBack();

  expect(screen.getByRole("tab", { name: "Completed 0" }).getAttribute("aria-selected")).toBe(
    "true",
  );
});

test("system back on Workouts stays on Workouts in a browser (on Android it leaves the app)", () => {
  render(<App />);

  pressBack();

  expect(currentDestination()).toBe("Workouts");
});
