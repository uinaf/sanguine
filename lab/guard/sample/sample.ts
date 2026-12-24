import { execFileSync } from "node:child_process";

export function multiply(left: number, right: number): number {
  const first = left;

  return first * right;
}

export function multiplyAgain(left: number, right: number): number {
  const first = left;

  return first * right;
}

export async function multiplyLater(left: number, right: number): Promise<number> {
  return left * right;
}

export function askAnotherProgram(): string {
  return execFileSync(process.execPath, ["--print", "2 * 3"], { encoding: "utf8" }).trim();
}

export function rounds(): number {
  return 1;
}

export function cleanUp(): void {}
