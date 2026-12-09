import { expect, test } from "vitest";
import { clampFtp, ftpDigits, isValidFtp, parseFtp, workoutFtp } from "./ftp";

test("an FTP is a whole number from 50 to 600 W", () => {
  expect([50, 205, 600].every(isValidFtp)).toBe(true);
  expect([49, 601, 205.5, Number.NaN, "205", null].some(isValidFtp)).toBe(false);
});

test("typing keeps digits only, three at most", () => {
  expect(ftpDigits("210 W")).toBe("210");
  expect(ftpDigits("2a1.0")).toBe("210");
  expect(ftpDigits("12345")).toBe("123");
});

test("nothing typed is no number", () => {
  expect(parseFtp("")).toBeNull();
  expect(parseFtp("205")).toBe(205);
  expect(parseFtp("007")).toBe(7);
});

test("stepping stays inside the limits", () => {
  expect(clampFtp(49)).toBe(50);
  expect(clampFtp(601)).toBe(600);
  expect(clampFtp(205)).toBe(205);
});

test("a workout's watts come from its own FTP, or from the Profile's without one", () => {
  expect(workoutFtp(220, 205)).toBe(220);
  expect(workoutFtp(undefined, 205)).toBe(205);
});
